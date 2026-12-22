# Working with Threads — Boost script

Turns **www.threads.com** into a quiet, classic desktop mail reader — a Boost
port of the Chrome extension [threads-outlook](https://github.com/derekloomo/threads-outlook)
("Working with Threads") by derekloomo, v1.7.3 (MIT).

Three-pane Outlook-style workspace: Favorites / folders (For You, Following,
Liked, Saved, Direct Messages beta), focused/other mail list, and a reading
pane with reply threading, media blur privacy, tab disguise and bilingual UI.

## Install

Option A — from this page in Boost:

1. Open https://www.threads.com/ and click the Boost toolbar icon.
2. Paste `script.js` into the JavaScript editor and `script.css` into the
   CSS editor.
3. Save and refresh the page.

Option B — with the boostdev tool:

```
node tools/boostdev/boostdev.mjs push script.js script.css --host www.threads.com
```

Boost injects scripts per exact hostname — the script must be saved for
`www.threads.com` (the canonical host after the redirect). If you also browse
`threads.net`, push the same files for that host separately.

**Allow User Scripts**: threads.com sends a strict CSP. Boost's JS ladder needs
the *Allow User Scripts* toggle on Boost's details page for JS to run there
(CSS injection works without it). If the overlay doesn't appear after refresh,
check that toggle and reload the extension.

## Settings

- **Gear button** (bottom-right of the page) opens the settings panel.
- **Alt+Shift+O** toggles the workspace on/off (in-page; the tab must be focused).

Options: workspace enabled, blur images/videos, hover-peek, disguise browser
tab title & icon, blank reading pane at start, Direct Messages (Beta), mailbox
identity (account email, display name, custom tab title), language
(English / 繁體中文), appearance (Light / Dark).

Settings persist in `localStorage` on threads.com and sync live across open
threads.com tabs via the `storage` event.

## What changed from the Chrome extension

| Extension | Boost port |
|---|---|
| 21 content scripts at `document_end` + `net-tap.js` in MAIN world + `preload.js` | One concatenated `script.js` in the page MAIN world (same DAG order) |
| `chrome.storage.sync` config | `localStorage` on the threads.com origin |
| Popup settings UI (`popup/`) | In-page settings panel (gear button) |
| Background worker: `Alt+Shift+O` browser command + config broadcast | In-page `Alt+Shift+O` + `storage` event cross-tab sync |
| `app/styles.css` content-script CSS | `script.css` via Boost's CSP-exempt `insertCSS` |
| Install/uninstall | Toggle the script per host in Boost |

Kept as-is: net-tap (passive GraphQL/Relay + `data-sjs` SSG tap), relay
parser, store, all views, DM beta, i18n, tab disguise, the 10s boot-cover
failsafe.

### Known limitations vs. the extension

- Boost injects at navigation commit (`webNavigation.onCommitted`), slightly
  later than `document_start` — the very first visit can flash the native
  Threads UI before the boot cover; repeat visits are covered by the preload
  cache. Some very early GraphQL responses can be missed on first boot; the
  `data-sjs` scan covers the server-rendered feed.
- `Alt+Shift+O` works only while the threads.com tab is focused (no global
  browser command).
- No cross-device settings sync; no migration from the extension's synced
  config (defaults are used on first run).

## Dev loop

```
boostdev open https://www.threads.com/
boostdev inject script.js script.css --shot
# clean re-inject:
boostdev eval "window.__tcoBoostDev && window.__tcoBoostDev.stop()"
boostdev inject script.js script.css
```

`window.__tcoBoostDev` exposes `stop()`, `open()`, `close()` for the dev loop.
`TCO.Runtime` exposes `getConfig()`, `applyConfigPatch(patch)`, `setEnabled()`,
`setOption()` for scripted checks.

## Attribution

Original extension: https://github.com/derekloomo/threads-outlook (v1.7.3, MIT
License, Copyright (c) 2026 derekloomo). This Boost port modifies only how the
script is packaged, configured and controlled (see table above).
