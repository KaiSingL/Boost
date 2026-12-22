# boostdev

Agent tool for Boost in your browser.

This is an agent tool, not a developer-only helper: an AI agent uses it to
observe a page and act through the Boost extension. It inspects the page,
reaches Boost's storage, injects script/CSS directly, installs script+style
into Boost, reloads the tab, and reads Boost logs. No popup clicking, no
hand-written automation glue.

Step-by-step workflow for agents building Boost scripts:
`.opencode/skills/boost-script-dev/SKILL.md`.

## Drivers

| Driver | How | Selected by |
| --- | --- | --- |
| `bridge` | **Recommended.** Lives inside Boost's own service worker (`bridge.js` in the extension root). It dials out over WebSocket to a local relay (`tools/boostdev/serve.mjs`) and drives the agent's dev tab through `chrome.debugger` CDP. No launch flags, no profile copies, nothing shared with browse's relay. | automatic when the relay is running, or `--driver bridge` |
| `ego` | drives ego lite through `ego-browser nodejs`; keeps a persistent ego task space `boostdev` with one dev tab | `--driver ego` |
| `cdp` | attaches to any Chromium DevTools endpoint (browser-use, Playwright, `chrome --remote-debugging-port`, ...) | `--cdp http://127.0.0.1:9222` or `BOOSTDEV_CDP=...` |

## Setup (bridge driver)

1. `boostdev serve` — starts the local relay on
   `ws://127.0.0.1:19989/bridge` and writes `bridge-config.json` into the
   extension root. Keep it running (Ctrl-C stops it).
2. Reload Boost once on `chrome://extensions` when `bridge.js`, the manifest or
   `bridge-config.json` changed. (Later `bridge.js` edits can be hot-applied
   with the `runtime.reload` op — no manual reload needed.)
3. `boostdev status` — inspect the page and Boost's storage.

`boostdev open <url>` opens the dev tab **inactive** in the user's window,
inside a grey tab group titled **agent** — the user can click it to watch
work, and commands never activate it or focus the window. Close it with
`boostdev close` (or close the group).

### From a release zip

Release zips include `tools/boostdev/` (and the dormant bridge inside
Boost), so any user can let an agent build their own scripts: unzip, run
`node tools/boostdev/boostdev.mjs serve` once (writes `bridge-config.json`
next to `manifest.json`), reload Boost in `chrome://extensions`, and point
the agent at `tools/boostdev/README.md`. Keep Boost's **Allow User Scripts**
toggle on when the agent installs scripts for strict-CSP sites (e.g. x.com).
The zip never contains `bridge-config.json` or `tools/boostdev/state/`, so
every machine generates its own token on first `serve`.

## How the dev tab stays alive (browse's model)

Chrome freezes and discards inactive tabs; script calls into a frozen tab
never answer (both `userScripts.execute` and `Runtime.evaluate` hang). The
bridge therefore uses `chrome.debugger`, like browse's cdp-extension driver:

- **Debugger attached = never frozen/discarded.** The bridge keeps a
  `chrome.debugger` session attached to the dev tab (re-attached after worker
  eviction, and `autoDiscardable: false` is set too). Only one debugger can
  hold a tab: if another tool (e.g. browse) has it, attach fails with a
  clear error. The browser shows its "started debugging this browser" bar on
  the dev tab while attached; pressing its Cancel button detaches, and the
  bridge respects that (`canceled_by_user`) instead of fighting it.
- **Focus emulation.** `Emulation.setFocusEmulationEnabled { enabled: true }`
  keeps the hidden tab reporting `visible`/`focused`, so timers are not
  throttled and visibility-driven disconnects don't happen.
- **CDP eval & screenshots.** `Runtime.evaluate` is CSP-exempt (DevTools
  semantics) and needs no "Allow User Scripts" toggle — that toggle remains
  a Boost-injection concern on strict-CSP sites such as x.com. `Page` is
  enabled on attach so `Page.captureScreenshot` works on the hidden tab
  (`captureVisibleTab` cannot: it needs the tab visible in an unoccluded
  window). Screenshots still time out if the whole browser window is
  minimized — Chrome produces no compositor frames then — and come back with
  a clear error in that case.
- **Worker lifetime.** The relay sends an app-level JSON ping every 15s
  (keeps the MV3 service worker alive; Chrome 116+) and the bridge keeps a
  30s alarm so an awoken worker reconnects. On worker start it re-attaches to
  the remembered dev tab. `runtime.reload` restarts Boost's worker to pick
  up a patched `bridge.js` (session storage is cleared — call
  `dev.remember <tabId>` or `boostdev open` again afterwards).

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

Direct relay ops (POST `/cmd` `{ op, args }`): `tabs.list`, `tabs.open`,
`tabs.close`, `dev.resolve`, `dev.remember`, `page.goto`, `page.reload`,
`page.evalMain`, `page.evalIsolated`, `page.injectFiles`, `page.shot`,
`boost.hostStatus`, `boost.push`, `boost.clear`, `boost.logs`,
`runtime.reload`, and the dev diagnostics `debug.win` / `debug.capture`.

## Storage format written by `push`

Same as the popup: `<host>_enabled`, `<host>_modified`, `<host>_js_chunks`,
`<host>_js_<n>`, `<host>_css_chunks`, `<host>_css_<n>`, UTF-8 base64 in
7000-character chunks, in `chrome.storage.local`. Stale trailing chunks from
an older, longer script are removed.

## Notes

- `scripts/boostdev` symlink: `ln -sf "$PWD/tools/boostdev/boostdev.mjs" ~/.local/bin/boostdev`.
- The relay is dependency-free (node:http + a hand-rolled RFC 6455 server in
  `serve.mjs`; it reassembles fragmented client frames — Chrome fragments
  large replies such as screenshots, which a naive parser drops silently).
  It binds 127.0.0.1 only; the token lives in `tools/boostdev/state/token`
  (or is written into `bridge-config.json`); both are git-ignored, and
  `bridge-config.json` is excluded from release zips.
- Boost manifest additions for the bridge: `alarms`, `tabGroups`,
  `debugger` (bridge is dormant unless `bridge-config.json` exists).
