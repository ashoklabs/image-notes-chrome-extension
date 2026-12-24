const $ = (id) => document.getElementById(id);
const MAX = 1200; // longest side in px; bigger photos are shrunk before saving
// items: { id, type: 'img'|'note', x, y, w, h, src?, html? }
let state = { items: [] };

// Debounced: drag/resize fire many times a second.
let saveTimer;
const flush = () => { clearTimeout(saveTimer); chrome.storage.local.set({ items: state.items }); };
const save = () => { clearTimeout(saveTimer); saveTimer = setTimeout(flush, 150); };
// The popup closes the moment you click elsewhere: write pending changes immediately.
addEventListener('pagehide', flush);
document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });

// Would a box at (x,y,w,h) touch any other item?
const GAP = 6;
const hit = (it, x, y, w, h) => state.items.some((o) => o !== it &&
  x < o.x + o.w + GAP && x + w + GAP > o.x && y < o.y + o.h + GAP && y + h + GAP > o.y);
const uid = () => Math.random().toString(36).slice(2);

function render() {
  $('canvas').replaceChildren(...state.items.map(build));
  fit();
}

// Size the canvas (and popup width) to the content: bottom/right-most item plus a margin.
let fitQueued = false;
function fit() {
  if (fitQueued) return;
  fitQueued = true;
  requestAnimationFrame(() => { fitQueued = false; fitNow(); }); // one layout change per frame keeps it smooth
}
function fitNow() {
  const bottom = Math.max(0, ...state.items.map((i) => i.y + i.h));
  const right = Math.max(0, ...state.items.map((i) => i.x + i.w));
  $('canvas').style.height = Math.max(160, bottom + 20) + 'px';
  document.body.style.width = Math.min(780, Math.max(700, right + 40)) + 'px'; // Chrome caps popups at 800px
}

function build(it) {
  const el = document.createElement('div');
  el.className = 'item';
  Object.assign(el.style, { left: it.x + 'px', top: it.y + 'px', width: it.w + 'px', height: it.h + 'px' });
  el.innerHTML = '<div class="grip"><b title="Delete">×</b></div>';
  const grip = el.firstChild;

  if (it.type === 'img') {
    const img = document.createElement('img');
    img.src = it.src;
    el.append(img);
  } else if (it.type === 'calc') {
    el.append(buildCalc(it));
  } else if (it.type === 'custom') {
    el.append(buildCustom(it));
  } else {
    const n = document.createElement('div');
    n.className = 'note';
    n.contentEditable = 'true';
    n.innerHTML = it.html;
    n.oninput = () => { it.html = n.innerHTML; save(); };
    el.append(n);
  }

  grip.firstChild.onclick = () => {
    const at = state.items.indexOf(it);
    state.items.splice(at, 1); save(); render();
    toast(it.type === 'img' ? 'Image deleted' : 'Note deleted', () => {
      if (hit(it, it.x, it.y, it.w, it.h)) it.y = nextY(); // spot got taken meanwhile
      state.items.splice(at, 0, it); save(); render();
    });
  };

  // Drag by the grey bar.
  grip.onpointerdown = (e) => {
    if (e.target.tagName === 'B') return;
    grip.setPointerCapture(e.pointerId);
    const dx = e.clientX - it.x, dy = e.clientY - it.y;
    grip.onpointermove = (m) => {
      const nx = Math.max(0, m.clientX - dx), ny = Math.max(0, m.clientY - dy);
      // Never overlap: if blocked, slide along one axis, else stay put.
      if (!hit(it, nx, ny, it.w, it.h)) { it.x = nx; it.y = ny; }
      else if (!hit(it, nx, it.y, it.w, it.h)) it.x = nx;
      else if (!hit(it, it.x, ny, it.w, it.h)) it.y = ny;
      el.style.left = it.x + 'px'; el.style.top = it.y + 'px'; fit();
    };
    grip.onpointerup = () => { grip.onpointermove = grip.onpointerup = null; save(); };
  };

  // Native CSS resize handle; record the new size.
  new ResizeObserver(() => {
    const w = el.offsetWidth, h = el.offsetHeight;
    if (!w || (w === it.w && h === it.h)) return;
    if (hit(it, it.x, it.y, w, h)) { el.style.width = it.w + 'px'; el.style.height = it.h + 'px'; return; } // blocked by a neighbour
    it.w = w; it.h = h; save(); fit();
  }).observe(el);
  return el;
}

// Bottom toast with an Undo button; disappears after 6s.
let toastTimer;
function toast(msg, undo) {
  const t = $('toast');
  t.firstChild.textContent = msg + ' ';
  t.lastChild.hidden = !undo;
  t.lastChild.onclick = () => { clearTimeout(toastTimer); t.hidden = true; undo(); };
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 6000);
}

// Dark canvas (items stay light); choice is remembered.
const setDark = (on) => { $('canvas').classList.toggle('dark', on); chrome.storage.local.set({ dark: on }); };
$('dark').onclick = () => setDark(!$('canvas').classList.contains('dark'));

// Lock layout: no drag, resize or delete, so stray clicks can't move things. Remembered.
const setLock = (on) => {
  $('canvas').classList.toggle('locked', on);
  $('lock').textContent = on ? '🔒' : '🔓';
  chrome.storage.local.set({ locked: on });
};
$('lock').onclick = () => setLock(!$('canvas').classList.contains('locked'));

// Backup: export everything to a JSON file / import it back (replaces current layout).
$('export').onclick = async () => {
  const data = await chrome.storage.local.get(['items', 'dark', 'locked']);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
  a.download = 'image-notes-backup.json';
  a.click();
  URL.revokeObjectURL(a.href);
};
$('import').onclick = () => $('backup').click();
$('backup').onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try {
    const d = JSON.parse(await f.text());
    const num = (v) => Number.isFinite(v);
    const items = d.items.filter((i) => num(i.x) && num(i.y) && num(i.w) && num(i.h) &&
      ((i.type === 'img' && /^data:image\//.test(i.src)) || (i.type === 'note' && typeof i.html === 'string') || (i.type === 'calc' && i.v && typeof i.v === 'object') || (i.type === 'custom' && Array.isArray(i.v?.inputs) && Array.isArray(i.v?.results))));
    if (!items.length) throw 0;
    if (!confirm(`Replace the current board with ${items.length} items from the backup?`)) return;
    items.forEach((i) => {
      i.id = uid();
      if (i.type === 'note') { // drop scripts and on* handlers from imported HTML
        const doc = new DOMParser().parseFromString(i.html, 'text/html');
        doc.querySelectorAll('script,iframe,object,embed').forEach((n) => n.remove());
        doc.querySelectorAll('*').forEach((n) => [...n.attributes].forEach((a) => a.name.startsWith('on') && n.removeAttribute(a.name)));
        i.html = doc.body.innerHTML;
      }
    });
    state.items = items;
    separate(); save(); render();
    $('canvas').classList.toggle('dark', !!d.dark); chrome.storage.local.set({ dark: !!d.dark });
    setLock(!!d.locked);
  } catch { alert('That file is not a valid Image Notes backup.'); }
};

// Position-size calculator card: Lots = floor( Capital × Risk% ÷ (SL points × Lot size) ).
const CALC_FIELDS = [['cap', 'Capital ₹'], ['risk', 'Risk %'], ['delta', 'Delta (0–1)'], ['fut', 'Futures SL pts'], ['sl', 'SL points'], ['lot', 'Lot size']];
function buildCalc(it) {
  const c = document.createElement('div');
  c.className = 'calc';
  c.innerHTML = CALC_FIELDS.map(([k, l]) => `<label>${l}<input data-k="${k}" type="number" min="0" step="any"></label>`).join('') +
    '<div class="out"></div>';
  const out = c.lastChild, slInput = c.querySelector('[data-k=sl]');
  const show = () => {
    const { cap, risk, delta, fut, lot, ...v } = Object.fromEntries(CALC_FIELDS.map(([k]) => [k, parseFloat(it.v[k])]));
    // SL points = delta × futures SL points when both are filled; otherwise the typed SL points.
    const auto = delta > 0 && fut > 0;
    if (auto && delta > 1) { out.textContent = 'Delta should be between 0 and 1'; return; }
    const sl = auto ? Math.round(delta * fut * 100) / 100 : v.sl;
    slInput.disabled = auto;
    if (auto) slInput.value = sl;
    else slInput.value = it.v.sl ?? '';
    const perLot = sl * lot, amt = cap * risk / 100;
    if (!(amt > 0 && perLot > 0)) { out.textContent = 'Enter all four values'; return; }
    const lots = Math.floor(amt / perLot + 1e-9);
    const f = (n) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 });
    out.innerHTML = `<b>${lots} lot${lots === 1 ? '' : 's'}</b><br>Risk ₹${f(amt)} · ₹${f(perLot)} per lot` +
      (lots ? `<br>Actual risk ₹${f(lots * perLot)} (${f(lots * perLot / cap * 100)}%)` +
        [2, 3].map((r) => `<br>1:${r} → ${f(sl * r)} pts · <b class="g">+₹${f(lots * perLot * r)}</b> (${f(lots * perLot * r / cap * 100)}%)`).join('')
        : '<br>Does not fit your risk limit');
  };
  c.querySelectorAll('input').forEach((i) => {
    i.value = it.v[i.dataset.k] ?? '';
    i.oninput = () => { it.v[i.dataset.k] = i.value; save(); show(); };
  });
  show();
  return c;
}
$('addCalc').onclick = () => add({ type: 'calc', w: 250, h: 320, v: {} });

// ---- Custom calculator: user-defined inputs + typed formulas. Own arithmetic parser, no eval. ----
const FUNCS = { floor: Math.floor, ceil: Math.ceil, round: Math.round, abs: Math.abs, sqrt: Math.sqrt, min: Math.min, max: Math.max };
class Missing extends Error {} // an input the formula needs is still empty
function calc(src, scope) {
  const toks = [...src.matchAll(/\s*(?:(\d+\.?\d*|\.\d+)|([A-Za-z_]\w*)|(\S))/g)]
    .map((m) => (m[1] !== undefined ? { n: +m[1] } : m[2] ? { id: m[2] } : { op: m[3] }));
  let p = 0;
  const op = (c) => toks[p]?.op === c && ++p;
  const expr = () => { let v = term(); for (;;) { if (op('+')) v += term(); else if (op('-')) v -= term(); else return v; } };
  const term = () => { let v = unary(); for (;;) { if (op('*')) v *= unary(); else if (op('/')) v /= unary(); else if (op('%')) v %= unary(); else return v; } };
  const unary = () => (op('-') ? -unary() : op('+') ? unary() : pow());
  const pow = () => { const b = atom(); return op('^') ? b ** unary() : b; };
  const atom = () => {
    const t = toks[p++];
    if (!t) throw new Error('unfinished formula');
    if (t.n !== undefined) return t.n;
    if (t.op === '(') { const v = expr(); if (!op(')')) throw new Error('missing )'); return v; }
    if (t.id) {
      if (op('(')) {
        if (!Object.hasOwn(FUNCS, t.id)) throw new Error('unknown function ' + t.id);
        const args = [];
        if (!op(')')) { do args.push(expr()); while (op(',')); if (!op(')')) throw new Error('missing )'); }
        return FUNCS[t.id](...args);
      }
      if (!(t.id in scope)) throw new Error('unknown name ' + t.id);
      if (Number.isNaN(scope[t.id])) throw new Missing(t.id);
      return scope[t.id];
    }
    throw new Error('unexpected ' + t.op);
  };
  const v = expr();
  if (p < toks.length) throw new Error('unexpected ' + (toks[p].op ?? 'text'));
  if (!Number.isFinite(v)) throw new Error('not a number (÷0?)');
  return v;
}

const editing = new Set(); // ids of custom cards currently in edit mode (not saved)
const NAME = /^[A-Za-z_]\w*$/;
const el$ = (tag, props, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
function buildCustom(it) {
  const v = it.v;
  v.inputs ??= []; v.results ??= [];
  const c = el$('div', { className: 'cust' });
  const text = (obj, key, placeholder, className = '') => el$('input', {
    value: obj[key] ?? '', placeholder, className, oninput(e) { obj[key] = e.target.value; save(); },
  });
  const btn = (label, onclick, className = '') => el$('button', { textContent: label, onclick, className });
  const draw = () => (editing.has(it.id) ? drawEdit() : drawView());
  const change = (fn) => () => { fn(); save(); draw(); };

  function drawEdit() {
    c.replaceChildren(
      el$('h4', { textContent: 'Inputs' }),
      ...v.inputs.map((x, i) => el$('div', { className: 'r' }, text(x, 'label', 'Label'), text(x, 'name', 'name', 'nm'), btn('×', change(() => v.inputs.splice(i, 1)), 'x'))),
      btn('+ input', change(() => v.inputs.push({ label: '', name: '', val: '' }))),
      el$('h4', { textContent: 'Results: name = formula (+ − * / % ^ ( ), floor ceil round abs sqrt min max)' }),
      ...v.results.map((x, i) => el$('div', { className: 'res2' },
        el$('div', { className: 'r' }, text(x, 'label', 'Label'), text(x, 'name', 'name (optional)', 'nm'), btn('×', change(() => v.results.splice(i, 1)), 'x')),
        text(x, 'formula', 'e.g. floor(capital * risk / 100 / (sl * lot))'))),
      btn('+ result', change(() => v.results.push({ label: '', name: '', formula: '' }))),
      btn('Done', change(() => editing.delete(it.id)), 'done'));
  }

  function drawView() {
    const outs = v.results.map(() => el$('b'));
    const compute = () => {
      const scope = Object.create(null);
      v.inputs.forEach((x) => { if (NAME.test(x.name)) scope[x.name] = parseFloat(x.val); });
      v.results.forEach((x, i) => {
        let n = NaN, t = '—', err = false;
        if ((x.formula ?? '').trim()) {
          try { n = calc(x.formula, scope); t = n.toLocaleString('en-IN', { maximumFractionDigits: 2 }); }
          catch (e) { if (!(e instanceof Missing)) { t = e.message; err = true; } }
        }
        outs[i].textContent = t; outs[i].className = err ? 'err' : '';
        if (NAME.test(x.name)) scope[x.name] = n; // later results can use this one
      });
    };
    c.replaceChildren(
      ...v.inputs.map((x) => el$('label', {}, x.label || x.name || '?', el$('input', {
        type: 'number', step: 'any', value: x.val ?? '', oninput(e) { x.val = e.target.value; save(); compute(); },
      }))),
      ...v.results.map((x, i) => el$('div', { className: 'res' }, el$('span', { textContent: x.label || x.name || 'Result' }), outs[i])),
      btn('✎ Edit', change(() => editing.add(it.id)), 'edit'));
    compute();
  }
  draw();
  return c;
}
$('addCustom').onclick = () => add({
  type: 'custom', w: 300, h: 360,
  v: { // starts as an editable example (the lot-size formula)
    inputs: [{ label: 'Capital ₹', name: 'capital', val: '' }, { label: 'Risk %', name: 'risk', val: '' }, { label: 'SL points', name: 'sl', val: '' }, { label: 'Lot size', name: 'lot', val: '' }],
    results: [
      { label: 'Risk amount', name: 'amount', formula: 'capital * risk / 100' },
      { label: 'Loss per lot', name: 'per_lot', formula: 'sl * lot' },
      { label: 'Lots', name: '', formula: 'floor(amount / per_lot)' },
    ],
  },
});

// Next free spot: just below the lowest item.
const nextY = () => state.items.reduce((m, i) => Math.max(m, i.y + i.h + 10), 10);

function add(it) {
  state.items.push({ id: uid(), x: 10, y: nextY(), ...it });
  save(); render();
}

// Read an image file, shrink if large, return its data URL and size.
function load(file) {
  return new Promise((res) => {
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, MAX / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = img.width * s; c.height = img.height * s;
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      res({ src: c.toDataURL(file.type === 'image/png' ? 'image/png' : 'image/jpeg', 0.85), w: c.width, h: c.height });
    };
    img.src = URL.createObjectURL(file);
  });
}

async function addFiles(files) {
  for (const f of files) {
    if (!f.type.startsWith('image/')) continue;
    const { src, w, h } = await load(f);
    const k = Math.min(1, 300 / w); // start at most 300px wide, keep aspect
    add({ type: 'img', src, w: Math.round(w * k), h: Math.round(h * k) + 16 });
  }
}

$('addImg').onclick = () => $('file').click();
$('file').onchange = (e) => { addFiles(e.target.files); e.target.value = ''; };
$('addNote').onclick = () => add({ type: 'note', html: '', w: 260, h: 140 });
document.addEventListener('paste', (e) => {
  const files = [...e.clipboardData.files];
  if (files.length) { e.preventDefault(); addFiles(files); }
});

// Re-flow all items in a column or a row.
function arrange(vertical) {
  let p = 10;
  for (const it of state.items) {
    if (vertical) { it.x = 10; it.y = p; p += it.h + 10; } else { it.y = 10; it.x = p; p += it.w + 10; }
  }
  save(); render();
}
$('arrV').onclick = () => arrange(true);
$('arrH').onclick = () => arrange(false);

// Toolbar. Dropdown/colour pickers steal focus, so remember the last selection inside a note and restore it.
let saved = null;
const noteEdited = () => document.activeElement?.dispatchEvent(new Event('input'));
document.addEventListener('selectionchange', () => {
  const s = getSelection();
  if (s.rangeCount && s.anchorNode?.parentElement?.closest('.note')) saved = s.getRangeAt(0).cloneRange();
  showActive();
});
function restore() {
  if (!saved) return false;
  saved.startContainer.parentElement.closest('.note').focus();
  const s = getSelection(); s.removeAllRanges(); s.addRange(saved);
  return true;
}
document.querySelectorAll('[data-cmd]').forEach((b) => {
  b.onmousedown = (e) => e.preventDefault();
  b.onclick = () => {
    const cmd = b.dataset.cmd;
    const wasOn = document.queryCommandState(cmd);
    document.execCommand(cmd);
    // Fallback: if the style refused to switch off, strip formatting from the selection.
    if (wasOn && document.queryCommandState(cmd)) document.execCommand('removeFormat');
    noteEdited(); showActive();
  };
});
$('size').onchange = (e) => {
  const px = e.target.value; e.target.value = '';
  if (!px || !restore()) return;
  // execCommand only knows sizes 1-7: apply 7, then swap those <font> tags for exact px spans.
  document.execCommand('fontSize', false, '7');
  const spans = [...document.querySelectorAll('.note font[size="7"]')].map((f) => {
    const s = document.createElement('span');
    s.style.fontSize = px + 'px';
    s.append(...f.childNodes);
    f.replaceWith(s);
    return s;
  });
  // Keep the text selected so a colour or another size can follow.
  if (spans.length) {
    const r = document.createRange();
    r.setStartBefore(spans[0]); r.setEndAfter(spans.at(-1));
    getSelection().removeAllRanges(); getSelection().addRange(r);
  }
  noteEdited();
};
$('color').oninput = (e) => { if (restore()) { document.execCommand('foreColor', false, e.target.value); noteEdited(); } };

// Highlight B/I/U while the caret or selection is inside styled text.
function showActive() {
  document.querySelectorAll('[data-cmd]').forEach((b) =>
    b.classList.toggle('on', !!document.activeElement?.closest?.('.note') && document.queryCommandState(b.dataset.cmd)));
}
$('check').onmousedown = (e) => e.preventDefault();
$('check').onclick = () => { document.execCommand('insertHTML', false, '<input type="checkbox">&nbsp;'); noteEdited(); };

// Checked state is a property; mirror it to the attribute so innerHTML keeps it.
$('canvas').addEventListener('change', (e) => {
  if (e.target.type !== 'checkbox') return;
  e.target.toggleAttribute('checked', e.target.checked);
  e.target.closest('.note').dispatchEvent(new Event('input'));
});

// Fix layouts saved before overlap was blocked: push each item below whatever it touches.
function separate() {
  const done = [];
  for (const it of state.items) {
    let o;
    while ((o = done.find((d) => it.x < d.x + d.w + GAP && it.x + it.w + GAP > d.x && it.y < d.y + d.h + GAP && it.y + it.h + GAP > d.y))) it.y = o.y + o.h + 10;
    done.push(it);
  }
}

chrome.storage.local.get(['items', 'images', 'notes', 'dark']).then((s) => {
  $('canvas').classList.toggle('dark', !!s.dark);
  setLock(!!s.locked);
  chrome.storage.local.remove('ai'); // wipe any API key saved by the removed screenshot feature
  state.items = s.items || [];
  separate();
  // Migrate v1 data (separate images list + single note).
  if (!s.items && (s.images?.length || s.notes)) {
    state.items = [{ id: uid(), type: 'note', x: 10, y: 10, w: 260, h: 140, html: s.notes || '' }];
    (s.images || []).forEach((src) => state.items.push({ id: uid(), type: 'img', src, x: 10, y: nextY(), w: 300, h: 200 }));
    save();
  }
  render();
});
