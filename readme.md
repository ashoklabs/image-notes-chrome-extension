# Image Notes

A Chrome extension (Manifest V3) that lives in the toolbar popup. Keep images, styled notes with checkboxes, calculators and custom blocks on a free-form board you can drag and resize. Everything is saved locally in `chrome.storage` — no network, no account.

![Image Notes popup over a TradingView chart](screenshot.webp)

## Load in Chrome (unpacked)

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and select this folder (the one containing `manifest.json`).
4. Pin it via the puzzle-piece icon, then click **Image Notes** in the toolbar.

After editing the code, click the reload icon on the extension's card in `chrome://extensions`.

## Files

- `manifest.json` – extension config
- `popup.html` / `popup.js` – the UI and logic
