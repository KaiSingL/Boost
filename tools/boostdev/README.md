# boostdev

Agent tool for Boost in your browser.

This is an agent tool, not a developer-only helper: an AI agent uses it to
observe a page and act through the Boost extension. It inspects the page,
reaches Boost's storage on that page through the extension's isolated
content-script world (`chrome.storage.local` / `chrome.runtime`), injects
script/CSS directly, installs script+style into Boost, reloads the tab, and
reads Boost logs. No popup clicking, no hand-written automation glue.

## Drivers

The tool does not assume a particular browser controller. Pick the one you
have:

| Driver | How | Selected by |
| --- | --- | --- |
| `ego` | drives ego lite through `ego-browser nodejs`; keeps a persistent ego task space `boostdev` with one dev tab | default, or `--driver ego` |
| `cdp` | attaches to any Chromium DevTools endpoint (browser-use, Playwright, `chrome --remote-debugging-port`, opencode browse, ...) | `--cdp http://127.0.0.1:9222` or `BOOSTDEV_CDP=...` |

Both drivers need the Boost extension loaded in that browser and enabled for
the host, because storage access happens inside Boost's isolated world. The
page target itself is ordinary (ego's extension-target restriction does not
block content-script worlds).

Env vars: `BOOSTDEV_DRIVER=ego|cdp`, `BOOSTDEV_CDP`, `BOOSTDEV_TARGET`
(tab URL substring), `BOOSTDEV_URL` (default dev URL, `https://www.threads.com/`).

## Commands

```bash
boostdev status [--full] [--shot]            # page + Boost extension state
boostdev page [--full] [--shot]              # DOM outline for script work
boostdev eval <js-expression>                # evaluate in the page (main world)
boostdev ext <js-expression>                 # evaluate in Boost's isolated world
boostdev logs [n]                            # last n Boost logs
boostdev inject <script.js> [style.css]      # inject files directly (fast loop)
boostdev push <script.js> <style.css>        # write files into Boost storage + reload
boostdev open <url>                          # navigate the dev tab
boostdev reload [--wait ms]                  # reload the dev tab
boostdev clear [--host H]                    # remove the Boost script for the host
boostdev close                                # close the dev tab (ego space) / detach
```

Flags: `--host H` (default: hostname of the page URL), `--json`,
`--driver ego|cdp`, `--cdp URL`, `--target SUBSTR`, `--wait MS`.

## Storage format written by `push`

Same as the popup: `<host>_enabled`, `<host>_modified`, `<host>_js_chunks`,
`<host>_js_<n>`, `<host>_css_chunks`, `<host>_css_<n>`, UTF-8 base64 in
7000-character chunks, in `chrome.storage.local`. Stale trailing chunks from
an older, longer script are removed.

## Notes

- `scripts/boostdev` symlink: `ln -sf "$PWD/tools/boostdev/boostdev.mjs" ~/.local/bin/boostdev`.
- Extension-code changes still need a manual reload of Boost on
  `chrome://extensions`; script-only changes are handled by `push`.
- The CDP driver needs a Node with a global `WebSocket` (Node 22+), which
  current Boost dev machines have.
