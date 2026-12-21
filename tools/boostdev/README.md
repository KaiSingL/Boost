# boostdev

Agent tool for Boost in your browser.

This is an agent tool, not a developer-only helper: an AI agent uses it to
observe a page and act through the Boost extension. It inspects the page,
reaches Boost's storage, injects script/CSS directly, installs script+style
into Boost, reloads the tab, and reads Boost logs. No popup clicking, no
hand-written automation glue.

## Drivers

The tool does not assume a particular browser controller. Pick the one you
have:

| Driver | How | Selected by |
| --- | --- | --- |
| `bridge` | **Recommended.** The bridge lives inside Boost itself (`bridge.js` in the extension root, loaded by `background.js`). Boost's service worker dials out over WebSocket to a local relay and serves commands — the same transport approach as browse, with Boost's own relay. MAIN-world eval uses `chrome.userScripts` (the same CSP-exempt path Boost injects real scripts with); storage ops run directly in the worker; screenshots via `chrome.tabs.captureVisibleTab`. No `chrome.debugger`, so no debugging banner and no one-debugger-per-tab conflicts with other CDP users. | automatic when the relay is running (`boostdev serve`), or `--driver bridge` |
| `ego` | drives ego lite through `ego-browser nodejs`; keeps a persistent ego task space `boostdev` with one dev tab | `--driver ego` |
| `cdp` | attaches to any Chromium DevTools endpoint (browser-use, Playwright, `chrome --remote-debugging-port`, ...) | `--cdp http://127.0.0.1:9222` or `BOOSTDEV_CDP=...` |

All drivers need the Boost extension loaded in that browser. The bridge and
cdp drivers are tab-scoped: `boostdev open <url>` opens a dev tab and every
other command targets it (`--target SUBSTR` switches to a tab whose URL
contains SUBSTR; `close` closes the dev tab).

## Setup (bridge driver)

1. `boostdev serve` — starts the local relay on
   `ws://127.0.0.1:19989/bridge` and writes `bridge-config.json` into the
   extension folder. Keep it running (Ctrl-C stops it).
2. Reload Boost once in `chrome://extensions` (the bridge code is new).
3. `boostdev status` — should now report the page and Boost's storage.

Notes:

- The bridge is **dormant in normal installs**: it activates only when
  `bridge-config.json` exists. That file is git-ignored and excluded from
  release zips (`zipper.zsh` / `zipper.ps1`), so shipped builds never
  include it. The relay binds to 127.0.0.1 only and the bridge authenticates
  with the generated token.
- MAIN-world eval goes through `chrome.userScripts`, so the
  **"Allow User Scripts" toggle** must be enabled for Boost — the same
  requirement as running scripts on strict-CSP sites (e.g. x.com, where blob
  and inline injection are both refused).
- The service worker stays alive while the relay keeps the WebSocket active
  (pings every 20s); a 30s alarm reconnects after eviction or browser
  restart, so a sleeping worker joins within ~30s of the relay starting.
- Extension-code changes (Boost or `bridge.js`) need a manual reload on
  `chrome://extensions`; script-only changes are handled by `boostdev push`.

## Commands

```bash
boostdev serve                            # run the local bridge relay (foreground)
boostdev stop                             # stop the relay
boostdev status [--full] [--shot]         # page + Boost extension state
boostdev page [--full] [--shot]           # DOM outline for script work
boostdev eval <js-expression>             # evaluate in the page (main world)
boostdev ext <js-expression>              # evaluate in Boost's isolated world
boostdev logs [n]                         # last n Boost logs
boostdev inject <script.js> [style.css]   # inject files directly (fast loop)
boostdev push <script.js> <style.css>     # write files into Boost storage + reload
boostdev open <url>                       # open/create the dev tab at a URL
boostdev reload [--wait ms]               # reload the dev tab
boostdev clear [--host H]                 # remove the Boost script for the host
boostdev close                            # close the dev tab (ego: end the session)
```

Flags: `--host H` (default: hostname of the page URL), `--json`, `--driver`,
`--cdp URL`, `--target SUBSTR`, `--wait MS`.

## Storage format written by `push`

Same as the popup: `<host>_enabled`, `<host>_modified`, `<host>_js_chunks`,
`<host>_js_<n>`, `<host>_css_chunks`, `<host>_css_<n>`, UTF-8 base64 in
7000-character chunks, in `chrome.storage.local`. Stale trailing chunks from
an older, longer script are removed.

## Notes

- `scripts/boostdev` symlink: `ln -sf "$PWD/tools/boostdev/boostdev.mjs" ~/.local/bin/boostdev`.
- The relay state lives in `tools/boostdev/state/` (git-ignored): `token`;
  `bridge-config.json` in the extension root is generated, never commit it.
