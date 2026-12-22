/* ============================================================
 * Working with Threads — Classic Mail workspace for threads.com
 * Boost build · converted from threads-outlook v1.7.3 (MIT)
 * Source: https://github.com/derekloomo/threads-outlook
 *
 * Bundle layout (single MAIN-world script, original DAG order):
 *   1. this shim            — host guard + install guard + diagnostics
 *   2. net-tap.js           — passive GraphQL/Relay + data-sjs tap (regex fast path)
 *   3. preload.js           — pre-paint boot cover / tab disguise
 *   4. 21 app modules       — config…shell (store patched to hydrate cache)
 *   5. store-cache.js       — warm-boot feed snapshot (localStorage)
 *   6. runtime.js           — config storage swapped to localStorage
 *   7. watchdog.js          — empty-feed banner (data-source drift guard)
 *   8. settings panel       — replaces the extension popup UI + diagnostics
 *
 * Each module is wrapped in try/catch by the build (module isolation).
 * Settings: gear button (bottom-right) or Alt+Shift+O (in-page).
 * Dev loop: window.__tcoBoostDev.stop() before re-injecting.
 * ============================================================ */
(() => {
  'use strict';
  const THREADS_HOST_RE = /^(www\.)?threads\.(com|net)$/i;
  if (!THREADS_HOST_RE.test(String(location.hostname || ''))) return;
  if (window.__tcoBoost) return; // already installed in this document
  window.__tcoBoost = {
    VERSION: '1.7.3-boost.2',
    CONFIG_KEY: 'tco-config-boost-v1',
    SOURCE: 'https://github.com/derekloomo/threads-outlook'
  };

  // Diagnostics registry: module errors, tap counters, cache state.
  // Read by the settings panel + the watchdog banner.
  const diag = {
    errors: [],
    taps: { scanned: 0, emitted: 0, received: 0, parsed: 0 },
    cache: { hydrated: 0, savedAt: 0, bytes: 0, lastError: '' },
    marks: {},
    startedAt: Date.now()
  };
  diag.report = (file, err) => {
    const message = err && err.message ? String(err.message) : String(err);
    diag.errors.push({ file: String(file || ''), message: message.slice(0, 240), at: Date.now() });
    if (diag.errors.length > 30) diag.errors.splice(0, diag.errors.length - 30);
    try { console.warn('[TCO] module failed (' + file + '):', err); } catch (_) {}
  };
  diag.marks.eval = Math.round(performance.now());
  window.__tcoDiag = diag;
})();
