<p align="center"><img src="icons/white-128.png" width="96" alt="Clear Site Cache icon"></p>

<h1 align="center">Clear Site Cache</h1>

<p align="center"><strong>Clear the browser cache for a whole site — every page, not just the one you are looking at.</strong></p>

<p align="center">
<img alt="Manifest V3" src="https://img.shields.io/badge/Manifest-V3-4285F4?logo=googlechrome&logoColor=white">
<img alt="Chromium" src="https://img.shields.io/badge/Chromium-Chrome%20%C2%B7%20Edge%20%C2%B7%20Brave%20%C2%B7%20Vivaldi-blue">
<img alt="License" src="https://img.shields.io/badge/license-PolyForm%20Noncommercial-blue">
</p>

## License

[PolyForm Noncommercial 1.0.0](LICENSE) — free to read, learn from, and use for **noncommercial** purposes. **Commercial use is not permitted** without a separate license from the author.

## What it does

- **Whole-site scope** — clears the cache for the entire origin (scheme + host): every page, asset and cache entry under it, not only the URL in your current tab
- **One click** — hit the toolbar icon and it is done
- **Nothing leaves the machine** — it uses the browser’s own cache APIs; no external service is involved
- **Popup UI** — a small panel shows what is about to be cleared before you confirm

## Permissions — and why

| Permission | Why it's needed |
|---|---|
| `activeTab` | Know which site the current tab is on, so the right origin is cleared |
| `storage` | Remember your settings |

## Layout

```
clear-site-cache/
├── manifest.json      MV3, minimal permissions
├── background.js      service worker — performs the cache clears
├── popup.html/.css/.js  the toolbar panel
├── lib/
│   ├── browser-api.js  cross-browser API shim
│   └── origins.js      origin math (scheme + host handling)
└── tools/              verify.sh (gate) · load-test.mjs · make-icons.sh
```

## Install

No build step — it's plain files:

1. Open `chrome://extensions` (or `vivaldi://extensions`, `edge://extensions`)
2. Enable **Developer mode** (top right)
3. **Load unpacked** → select this folder

Works in Chrome, Edge, Brave and Vivaldi. After editing code, press the ↻ reload icon on the extensions page.

## Privacy

No telemetry, no accounts, no servers. The extension only ever talks to your own browser's cache APIs.
