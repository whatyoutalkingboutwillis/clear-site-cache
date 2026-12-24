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
├── tests/
│   ├── test_origins.mjs  unit suites (origins, popup flow, toolbar theme)
│   └── cachefixture.py   cacheable fixture server used by the load test
├── tools/              verify.sh (gate) · load-test.mjs · make-icons.sh
└── package.json        dev-only test deps (jsdom, ws) — never shipped
```

## Install

No build step — it's plain files:

1. Open `chrome://extensions` (or `vivaldi://extensions`, `edge://extensions`)
2. Enable **Developer mode** (top right)
3. **Load unpacked** → select this folder

Works in Chrome, Edge, Brave and Vivaldi. After editing code, press the ↻ reload icon on the extensions page.

## Tests

Everything the tests need lives in this repo (`tests/` + the dev-only deps in
`package.json`); `node_modules` is never committed. The gate installs `jsdom`
and `ws` itself with `npm install --no-save` the first time it runs, so a fresh
clone needs no setup:

```bash
bash tools/verify.sh
```

It checks the syntax, the manifest (permissions stay minimal), and the unit
suites in `tests/test_origins.mjs` — origin/port/public-suffix math, the popup
permission flow, and the toolbar-theme path — and exits 0 only when everything
passes.

The end-to-end load test drives a real headless Chromium browser (Vivaldi by
default) against two local fixture servers and proves that clearing a site
really drops that site's cache — and nothing else. It needs `python3` and a
Chromium-family browser:

```bash
TMPDIR=/tmp node tools/load-test.mjs                  # Vivaldi is the default
TMPDIR=/tmp node tools/load-test.mjs google-chrome    # or name another browser
```

It loads the extension into a throwaway profile, clicks the popup with a real
trusted mouse event (so the permission grant is genuine), and inspects the
fixture servers' request logs before and after.

## Privacy

No telemetry, no accounts, no servers. The extension only ever talks to your own browser's cache APIs.
