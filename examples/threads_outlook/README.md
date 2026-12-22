# Working with Threads — Boost script

Turns **www.threads.com** into a quiet, classic desktop mail reader — a Boost
port of the Chrome extension [threads-outlook](https://github.com/derekloomo/threads-outlook)
("Working with Threads") by derekloomo, v1.7.3 (MIT). Build tag:
`1.7.3-boost.2`.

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

- **Gear button** (bottom-right of the page; stays visible even when the
  workspace is paused) opens the settings panel.
- **Alt+Shift+O** toggles the workspace on/off (in-page; the tab must be focused).

Options: workspace enabled, blur images/videos, hover-peek, disguise browser
tab title & icon, blank reading pane at start, Direct Messages (Beta), mailbox
identity (account email, display name, custom tab title), language
(English / 繁體中文), appearance (Light / Dark), plus a **Diagnostics** section
(see below).

Settings persist in `localStorage` on threads.com and sync live across open
threads.com tabs via the `storage` event.

## Performance & robustness (boost.2)

- **Warm-boot cache.** A trimmed store snapshot (feed heads to 80 items per
  folder, referenced posts/users only, ~30–125 KB) is saved to
  `localStorage['tco-cache-v1']` 5 s after feed changes and on
  `pagehide`/`visibilitychange`, then hydrated inside the Store constructor at
  the next boot — before any network data lands. Live payloads merge on top.
  Measured (3 cold / 3 warm reloads, same machine): first rendered feed row
  **5.0–6.1 s cold vs 1.5–1.7 s warm (median ~5.4 s → ~1.6 s, ≈3.4×)**;
  hydrated 7–20 items at boot. Cache failures never block boot: corrupt JSON
  falls back to a cold start, oversized snapshots are trimmed to 40/folder and
  retried once, and empty stores never overwrite a good snapshot.
- **Single-pass tap filter.** The tap's 35 sequential `String.includes` scans
  per payload became one precompiled RegExp test: negative (noise) payloads
  **8.57 ms → 3.14 ms (~2.7×)** on a 558 KB sample; positive payloads unchanged.
  Same matched payloads, verified by tap counters.
- **Module isolation.** Every module in the bundle is wrapped in try/catch;
  a module that throws is reported to `window.__tcoDiag` (last 30 errors) and
  the remaining modules still run — one broken module no longer kills the app.
- **Data-source watchdog.** If the overlay is ready but the store still has
  zero items after 20 s, a banner appears: *"Feed source may have changed"*
  with **Reload**, **Switch to native Threads** and dismiss. It disappears by
  itself as soon as items arrive (tested by emptying the store live).
- **Diagnostics panel.** Settings → Diagnostics shows item count, tap counters
  (scanned / emitted / received / parsed), cache state (hydrated / bytes /
  saved) and the module-error log, with **Copy diagnostics** for issue reports.

## What changed from the Chrome extension

| Extension | Boost port |
|---|---|
| 21 content scripts at `document_end` + `net-tap.js` in MAIN world + `preload.js` | One concatenated `script.js` in the page MAIN world (same DAG order) |
| `chrome.storage.sync` config | `localStorage` on the threads.com origin |
| Popup settings UI (`popup/`) | In-page settings panel (gear button) |
| Background worker: `Alt+Shift+O` browser command + config broadcast | In-page `Alt+Shift+O` + `storage` event cross-tab sync |
| `app/styles.css` content-script CSS | `script.css` via Boost's CSP-exempt `insertCSS` |
| Install/uninstall | Toggle the script per host in Boost |
| — (new in Boost) | Warm-boot store cache, tap RegExp, module isolation, watchdog, diagnostics |

Kept as-is: net-tap (passive GraphQL/Relay + `data-sjs` SSG tap), relay
parser, store, all views, DM beta, i18n, tab disguise, the 10s boot-cover
failsafe.

### Patch summary (vs. upstream v1.7.3)

1. `app/runtime.js` — config storage → `localStorage`; `storage` event
   replaces `chrome.storage.onChanged`; `TCO.Runtime.applyConfigPatch()` /
   `getConfig()` added.
2. `app/net-tap.js` — `hasInterestingToken` → one RegExp; tap counters.
3. `app/core/store.js` — constructor calls `TCO.StoreCache.hydrateInto(this)`.
4. `app/extractors/feed-adapter.js` — tap counters on the message listener.
5. New modules: `header.js` (guard + `__tcoDiag`), `cache.js`, `watch.js`,
   `panel.js`, `panel.css`.

### Known limitations vs. the extension

- Boost injects at navigation commit (`webNavigation.onCommitted`), slightly
  later than `document_start` — the very first visit can flash the native
  Threads UI before the boot cover; repeat visits are covered by the preload
  cache. Initial feed data comes from the `data-sjs` SSR scan and GraphQL
  tap; the warm cache bridges the gap on reloads.
- `Alt+Shift+O` works only while the threads.com tab is focused (no global
  browser command).
- No cross-device settings sync; no migration from the extension's synced
  config (defaults are used on first run).

## Build

```
cd build
node build.mjs
```

Downloads the upstream `v1.7.3` sources into `build/.src` (cached, gitignored),
applies the patch hunks in `build/patches.json`, concatenates the modules in
the original DAG order with the Boost modules in `build/modules/`, wraps every
module in try/catch, and writes `../script.js` + `../script.css`. The output is
byte-identical to the committed files. To sync with a newer upstream release,
bump `UPSTREAM_REF` in `build.mjs`, re-derive `patches.json` against the new
sources, delete `build/.src` and rebuild.

## Dev loop

```
boostdev open https://www.threads.com/
boostdev inject script.js script.css --shot
# clean re-inject:
boostdev eval "window.__tcoBoostDev && window.__tcoBoostDev.stop()"
boostdev inject script.js script.css
```

- `window.__tcoBoostDev` — `stop()`, `open()`, `close()`.
- `window.__tcoDiag` — `errors[]`, `taps {scanned, emitted, received, parsed}`,
  `cache {hydrated, bytes, savedAt, lastError}`, `marks` (boot timings:
  `eval`, `ready`, `firstEmitted`, `firstReceived`, `firstItems`, `rows`).
- `TCO.StoreCache` — `flush()`, `clear()`, `hydrateInto(store)`.
- `window.__tcoWatchMs` — shrink the watchdog timeout for testing.
- `__tcoDiag.cache.skipSave = true` — skip epoch flush to benchmark a cold boot.
- `TCO.Runtime` — `getConfig()`, `applyConfigPatch(patch)`, `setEnabled()`,
  `setOption()`.

## Attribution

Original extension: https://github.com/derekloomo/threads-outlook (v1.7.3, MIT
License, Copyright (c) 2026 derekloomo). This Boost port modifies only how the
script is packaged, configured and controlled (see table above).
