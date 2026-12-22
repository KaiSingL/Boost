# Boost Browser Extension - Agent Guidelines

## Project Overview

This is a **Chrome Extension (Manifest V3)** that allows users to inject custom JavaScript and CSS per domain. It's a vanilla JavaScript project with no build tools or dependencies.

## Build/Test Commands

### Build/Packaging
```powershell
# Create distribution zip (excludes examples, .gitignore, README.md)
./zipper.ps1
```

### Manual Testing
1. **Load extension in Chrome:**
   - Go to `chrome://extensions`
   - Enable "Developer mode"
   - Click "Load unpacked" and select this folder

2. **Test on a website:**
   - Navigate to any website (e.g., example.com)
   - Click the Boost extension icon
   - Add test JavaScript/CSS and verify injection

3. **Debug:**
   - Right-click extension icon → "Inspect popup" for popup.js debugging
   - Open page DevTools for content.js debugging
   - Background script logs: `chrome://extensions` → "service worker" link

## Code Style Guidelines

### JavaScript

**General:**
- Use `"use strict"`; at the top of all JS files
- Use ES6+ features (const/let, arrow functions, async/await)
- Prefer `const` for variables that don't change, `let` for those that do

**Naming Conventions:**
- camelCase for variables and functions: `currentHost`, `loadData()`
- PascalCase for constructors/classes (rare in this codebase)
- UPPER_SNAKE_CASE for constants: `CHUNK_SIZE`, `MAX_LOGS`
- Descriptive names: `isEnabled`, `hasContent`, `encodedJs`

**Functions:**
- Use async/await for asynchronous operations
- Callback pattern for storage APIs where needed
- Early returns for guard clauses

```javascript
// Good
async function loadCode(baseKey) {
  const countKey = `${baseKey}_chunks`;
  const { [countKey]: count = 0 } = await storageApi.get(countKey);
  if (count === 0) return '';
  // ... rest
}

// Good - callback style for storage
function loadField(baseKey, cb) {
  storageApi.get(`${baseKey}_chunks`, items => {
    const numChunks = items[`${baseKey}_chunks`] || 0;
    if (numChunks === 0) {
      cb('');
      return;
    }
    // ... rest
  });
}
```

**Error Handling:**
- Check `chrome.runtime.lastError` on every Chrome callback API and wrap `await chrome.*` Promise calls in `try/catch`.
- Surface storage errors (local quota exhaustion, pre-flight quota checks, write/load errors) to the user via the inline status banner in `popup.js` rather than failing silently.
- Validate chunk completeness and Base64 decoding strictly (`reconstructAndDecode` / `decodeScriptStrict`) so missing chunks or corrupt encodings never silently truncate or execute raw Base64.

### Storage & Data Handling

**Chunked Storage Pattern:**
Scripts are split into chunks so a single oversized value never blocks a save:
```javascript
const CHUNK_SIZE = 7000;

// Keys: `${host}_js_chunks`, `${host}_js_0`, `${host}_js_1`, etc.
// CSS: `${host}_css_chunks`, `${host}_css_0`, etc.
// Enabled: `${host}_enabled`
// Modified: `${host}_modified`
```
- Reads are batched: 1 `storage.get` for unconfigured/disabled/legacy hosts and 2 total for enabled chunked hosts (`background.js` `loadHostForInjection`, `content.js` `loadData`, `popup.js` `loadData`); `All Scripts` uses a single `storage.get(null)`.
- Writes skip unchanged JS/CSS chunks using `lastSavedSnapshot`, write new chunks before removing only stale trailing chunks, and keep legacy-to-chunked migration idempotent against mid-migration closes.

**Base64 Encoding:**
All scripts are UTF-8 Base64 encoded via `TextEncoder` + `btoa` and strictly decoded via `atob` + `TextDecoder('utf-8', { fatal: true })` (with Latin-1 fallback for older `btoa`-encoded scripts). Invalid Base64 or missing chunks return `{ ok: false, error }` so corrupt data is surfaced in the popup and skipped during injection.

**Storage Strategy — `chrome.storage.local` only:**
All script data, enabled flags and the theme live in `chrome.storage.local` (10MB in Chrome 114+). `storage.js` is the single shared storage layer, loaded by `popup.html`, `background.js` (`importScripts`) and the content script (`content_scripts.js`):

```javascript
const { storageApi, STORAGE_TYPE, ensureStorageMigrated } = self.BoostStorage;
```

Never call `chrome.storage.sync` directly for script data. Desktop builds used to store scripts in sync, which is capped at ~100KB total and fails large saves with `Resource::kQuotaBytes quota exceeded`. `storage.js` performs a one-time migration that copies any legacy sync data into local (skipping logs) and records `boost_storage_migrated_v1` in local. The old sync copy is deliberately left intact as a backup (so rollback/other devices don't lose data and a wiped local store re-imports it); it is never read again once the marker is set. Every context must `await ensureStorageMigrated()` before its first read.

**Why local-only:** local storage has no per-item or write-operation quota, and it is the only safe choice on Orion (iOS), where `storage.sync` and `storage.local` share one physical space. The tradeoff is that scripts no longer sync across devices.

**Quota-aware saves:** `saveData()` removes only the stale chunk keys that actually exist for the host, writes the new data first, then deletes leftovers, and checks `getBytesInUse()` + `chrome.storage.local.QUOTA_BYTES` before writing so a failed save never deletes existing data.

**Orion iOS / WKWebView Editor Selection:**
- CodeMirror 5 uses `inputStyle: 'contenteditable'` with `viewportMargin: Infinity` on mobile (`10` on desktop) so offscreen lines are never virtualized out of the DOM during native iOS Select All or `ContentEditableInput.pollContent()` full-document replacements.
- Mobile CSS scopes `-webkit-user-select: text` strictly to `.CodeMirror-code` / `.CodeMirror-line` (never gutters/wrappers) and keeps `font-size: 16px` to prevent iOS focus zoom.
- A `SELECT ALL` control in the editor tabs bar focuses the active editor, forces `viewportMargin: Infinity`, runs `selectAll`, and syncs the native DOM `Selection` for copy/cut/replace.

### Chrome Extension APIs

**Script Injection (background.js):**
```javascript
// CSS injection
chrome.scripting.insertCSS({ target, css: cssCode })

// JS injection ladder (background.js injectBoost):
//   1. chrome.userScripts.execute({ target, world: "MAIN", js: [{ code }] })
//      -> CSP-exempt, needs the Allow User Scripts toggle; skipped if unavailable
//   2. blob: URL <script> via chrome.scripting.executeScript (world MAIN)
//      -> works when the page CSP allows blob:; onerror falls through
//   3. inline <script> tag (legacy) -> only when the page CSP allows 'unsafe-inline'
// NEVER rely on an inline <script> first: strict CSP refuses it with no error,
// so the old code logged "JS injected" while nothing ran (threads.com).
```

The content script (mobile path, content.js) uses blob first, inline fallback. Both paths revoke blob URLs on load/error/timeout/pagehide, clear fallback timers, and coordinate via `document.documentElement.dataset` ownership/injected flags plus `documentId` tracking in `background.js` to prevent double-injection (including iPadOS desktop-mode UA).

**Message Passing:**
```javascript
// Sending
chrome.runtime.sendMessage({ type: 'log', source, message })

// Listening
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.type === 'log') {
    log(request.source, request.message);
    sendResponse({ success: true });
  }
  return true; // Keep channel open for async
});
```

### Logging

Logs are buffered in memory and flushed in serialized batches (`flushLogs` in `background.js`, `flushPopupLogs` in `popup.js` with `pagehide` flush) to avoid per-call `storage.local` read-modify-write amplification and lost-update races.

Log sources: `'popup'`, `'background'`, `'content'`

### HTML/CSS

**Mobile-First Responsiveness:**
- Desktop: Fixed width `600px`
- Mobile: Full viewport with `body.mobile` class
- Mobile detection runs immediately in `<script>` before layout

```javascript
// Mobile detection (place at top of popup.js)
(function () {
  const isMobileDevice = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) ||
    (/Macintosh/i.test(navigator.userAgent) && 'ontouchend' in document);
  if (isMobileDevice) {
    document.documentElement.classList.add('mobile');
    document.body.classList.add('mobile');
  }
  window.isMobileDevice = isMobileDevice;
})();
```

### File Organization

```
/
├── manifest.json          # Extension manifest (v3)
├── storage.js             # Shared storage layer + legacy sync migration
├── background.js          # Service worker - desktop injection
├── bridge.js               # boostdev bridge (dormant agent-tooling relay; see tools/boostdev/)
├── content.js            # Content script - mobile injection
├── popup.html            # Popup UI
├── popup.css             # Popup styles
├── popup.js              # Popup logic
├── lib/codemirror/       # Code editor library
├── icons/                # Extension icons (16, 48, 128px)
├── examples/             # Example scripts (not in zip)
├── .opencode/skills/     # Agent skills (boost-script-dev: Boost script workflow; ships in release zips)
├── zipper.ps1            # Windows build script
├── zipper.zsh            # macOS/Linux build script
├── AGENTS.md             # Agent guidelines
└── README.md             # Project documentation
```

### Code Comments

- Use comments to explain WHY, not WHAT
- Document complex logic and workarounds
- Keep comments concise

```javascript
// CSP bypass: Inject script in MAIN world to access page context
// See: https://developer.chrome.com/docs/extensions/mv3/content_scripts/
```

## Release Process

The version lives in `manifest.json` (semver: minor for new features, patch
for fixes since the last release). The popup footer label reads it at runtime
via `chrome.runtime.getManifest()` — never hardcode it. Do not bump the
version in feature/fix commits; the release commit is the only place it changes.

Release steps (matching commits `v2.5.6`, `v2.6.0`):
1. Set `"version"` in `manifest.json` — the only file the release commit touches
2. Commit with the exact message `vX.Y.Z` (no type/scope, manifest-only)
3. Annotated tag with a one-line summary of what ships:
   ```powershell
   git tag -a vX.Y.Z -m "vX.Y.Z: <one-line summary>"
   ```
4. Push the branch and the tag together:
   ```powershell
   git push origin main vX.Y.Z
   ```

The tag push triggers `.github/workflows/package.yml`, which:
- Fails if the tag doesn't match the `manifest.json` version
- Builds `Boost-vX.Y.Z.zip` via `zipper.zsh` (manifest at zip root; `docs/`, `examples/`, `bridge-config.json` and the local relay state `tools/boostdev/state/` are excluded; the `tools/boostdev` agent tooling ships so users can let an agent build their own scripts)
- Uploads the artifact and creates the GitHub Release with auto-generated notes

Smoke-test the workflow without releasing: `gh workflow run Package --ref main`
(empty tag builds HEAD as an artifact only; filling a tag re-packages that release).

Verify with:
```powershell
gh run watch <run-id> --exit-status
gh release view vX.Y.Z
```

## Testing Checklist

Before releasing:
- [ ] Extension loads without errors
- [ ] JS injection works on test sites
- [ ] CSS injection works on test sites
- [ ] Mobile detection works (test in mobile viewport)
- [ ] Large scripts (>100KB) save/load correctly
- [ ] Update from a version that used `chrome.storage.sync` keeps existing scripts (migration)
- [ ] Release tag matches manifest.json version and workflow run is green
- [ ] Toggle enable/disable works
- [ ] Logs appear in log view
- [ ] Zip file created by `zipper.ps1` loads correctly
