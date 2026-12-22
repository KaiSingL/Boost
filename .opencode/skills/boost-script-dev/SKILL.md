---
name: boost-script-dev
description: Build, test, and install custom per-site JavaScript/CSS scripts for the Boost browser extension using the bundled boostdev agent tool. Use when asked to create or customize a Boost script for a website, restyle or enhance a page, automate interactions, debug script injection, or install a script into Boost's per-hostname storage and verify it in the browser.
---

# Boost script development

Workflow for creating a Boost script (one JS + one CSS snippet for one
hostname) and proving it live in the browser through `tools/boostdev`.

`boostdev <cmd>` below means `node tools/boostdev/boostdev.mjs <cmd>`. Read
`tools/boostdev/README.md` for bridge internals if something misbehaves.

## Prerequisites (once per machine/browser)

1. Start the local relay (writes `bridge-config.json` next to the extension's
   `manifest.json`): `boostdev serve`. Keep it running.
2. Reload Boost at `chrome://extensions` if this is the first run or if
   `bridge.js`, the manifest or `bridge-config.json` changed.
3. Enable **Allow User Scripts** for Boost on its details page. Needed for
   Boost's own JS injection on strict-CSP sites (e.g. x.com); CSS injection
   never needs it.
4. `boostdev status --full` must print the page outline and Boost storage.

## The dev tab

`boostdev open <url>` opens the agent's dev tab: inactive, in the user's
window, inside a grey tab group titled **agent** — it never steals the active
tab or focus, and the user can click it to watch. All other commands act on
that tab (`--target SUBSTR` selects another open tab). `boostdev close`
closes it.

## Know the Boost model

- Scripts are stored **per exact hostname** — `x.com`, not `www.x.com` or a
  redirecting alias. `--host` defaults to the dev tab's hostname.
- Storage keys (in `chrome.storage.local`, written by `push`): `<host>_enabled`,
  `<host>_modified`, `<host>_js_chunks` + `<host>_js_<n>`, `<host>_css_chunks` +
  `<host>_css_<n>` — UTF-8 base64 in 7000-character chunks.
- CSS is injected with `chrome.scripting.insertCSS` (CSP-exempt, always works).
- JS injection ladder in `background.js` runs at navigation commit
  (`webNavigation.onCommitted`, NOT `document_start`):
  1. `chrome.userScripts.execute` in MAIN world — CSP-exempt, needs the Allow
     User Scripts toggle;
  2. `blob:` URL script — works only where the site's `script-src` allows `blob:`;
  3. inline `<script>` — silently blocked when CSP has a nonce.
  Check the site's CSP first; on strict sites only path 1 works.
- Injection lands after the native page's first paint: expect a brief flash.
  Install your own anti-flash cover (CSS hides the page behind a boot class;
  JS removes it when ready; a timed failsafe removes it even if JS throws).

## 1. Recon the target

- `boostdev open <url>`, then `boostdev page --full` for a DOM outline and
  `boostdev eval "<expr>"` to probe in the page MAIN world (CDP
  `Runtime.evaluate`: CSP-exempt, returns JSON values).
- Prefer stable hooks: `data-testid`, ARIA roles/labels, href patterns,
  semantic containers. Class names churn (x.com dropped all `data-testid`).
  Verify selectors against the live DOM before writing parsers.
- Test the interactions you depend on and note their nature: SPA route change
  (same document, e.g. `history.pushState` + synthetic `popstate`) vs hard
  navigation (new document). Don't assume — observe.
- Never copy authenticated API calls or forge signed GraphQL. Drive the site's
  own UI (clicks, history) and read its DOM; persist derived state locally.

## 2. Author the script

Keep source in its own folder (e.g. `my-script/script.js`, `style.css`) —
outside the Boost repo.

- One self-contained IIFE, singleton guard (`if (window.__MYAPP__) return`),
  subsystems in try/catch. On boot failure log `[myapp]` to console and remove
  the cover so the native page never stays trapped.
- Prefix all CSS classes/variables (`myapp-*`); build DOM with
  `createElement`/`textContent` for anything scraped from the page (never
  `innerHTML` remote text).
- No `requestAnimationFrame` batching for background tabs (rAF pauses when
  hidden) — use `setTimeout`.
- If the site hard-navigates, flush a `localStorage` cache on interaction so
  the next document's injection restores context (folder, selection).
- Expose a cleanup hook for the dev loop:
  `window.__MYAPP__ = { stop() { /* clear timers, remove own DOM */ } }`.

## 3. Fast dev loop (in-memory injection)

```
boostdev open https://example.com/
boostdev inject my-script/script.js my-script/style.css --shot
boostdev eval "document.querySelectorAll('.myapp-row').length"
```

- `inject` evaluates the JS over CDP (CSP-exempt on any site) and swaps the
  `<style id="boostdev-style">` element — no reload. Works even where Boost's
  own injection would need the userScripts toggle.
- Re-inject cleanly:
  `boostdev eval "window.__MYAPP__ && window.__MYAPP__.stop(); delete window.__MYAPP__"`
  then `boostdev inject ...` again (or make the script idempotent itself).
- Inspect: `boostdev eval` (MAIN world), `boostdev ext` (Boost isolated
  world), `boostdev logs [n]`, `--shot` (PNG path; CDP screenshot — times out
  only while the whole browser window is minimized/occluded).
- One-shot `inject` dies on hard navigation; re-inject after navigating, or
  use `push` below for the production path.

## 4. Install through Boost's real path and verify

```
boostdev push my-script/script.js my-script/style.css --host example.com
```

`push` writes the chunked storage format (same as the popup), enables the host
and reloads the tab; thereafter Boost injects the script on every navigation —
exactly what users get.

Verify:
- boots after reload and after an in-site hard navigation (state restored),
- `boostdev status` shows the host, chunk counts and bytes; `boostdev logs`
  shows the injection result,
- if JS doesn't run on a strict-CSP site, Boost fell through its ladder —
  enable Allow User Scripts for Boost, reload the extension, retry.

Exercise it off the happy path (strict-CSP page, background tab, error
failsafe) and re-push after fixes. To remove: `boostdev clear --host <host>`.

## Pitfalls

- Wrong host key = script never runs: confirm `location.hostname` on the page
  that finally loads (`www.` and redirects matter).
- Don't pipe a live boostdev run through `Select-Object -First` in PowerShell
  (cutting the pipe can hang node); use `Out-String` or `Select-Object -Last N`.
- `bridge-config.json` and `tools/boostdev/state/` are machine-local (auth
  token): never commit them, never copy their token into a script.
- If `boostdev` says the bridge is not connected: start `boostdev serve`;
  after a Boost reload run `boostdev open <url>` to re-associate the tab.
- The user's "agent" tab group is their window into the work — leave it open
  and visible rather than minimizing the browser window.