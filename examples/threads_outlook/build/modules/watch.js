/* ============================================================
 * Boost build: data-source watchdog (new).
 * If the overlay is ready but the store still has zero items after
 * 20s, show a banner instead of a silently empty mailbox — Meta may
 * have changed the Relay/GraphQL shape the tap depends on.
 * ============================================================ */
(() => {
  'use strict';
  const TCO = (window.TCO = window.TCO || {});
  if (window.__tcoWatch) return;
  window.__tcoWatch = true;

  const EMPTY_MS = 20000;
  const POLL_MS = 2000;
  let emptySince = 0;
  let banner = null;
  let dismissed = false;

  function itemCount() {
    try {
      const view = TCO.Runtime && TCO.Runtime.getView && TCO.Runtime.getView();
      if (view && typeof view.feedOrder !== 'undefined') return view.feedOrder.length;
      const store = TCO.Store && TCO.Store.getActive && TCO.Store.getActive();
      if (!store) return 0;
      return store.getFolderFeedIds(store.folder).length;
    } catch (_) {
      return 0;
    }
  }

  function removeBanner() {
    if (banner) {
      try { banner.remove(); } catch (_) {}
      banner = null;
    }
  }

  function showBanner() {
    if (banner || dismissed) return;
    const root = document.documentElement;
    if (!root) return;
    banner = document.createElement('div');
    banner.className = 'tco-watch-banner';
    banner.setAttribute('role', 'alert');

    const text = document.createElement('span');
    text.className = 'tco-watch-text';
    const d = window.__tcoDiag;
    let detail = '';
    if (d) {
      detail = ' (tap ' + d.taps.scanned + '/' + d.taps.emitted + '/' + d.taps.parsed + ', cache ' + d.cache.hydrated + ')';
    }
    text.textContent = 'Feed source may have changed — folders are still empty' + detail + '.';

    const reloadBtn = document.createElement('button');
    reloadBtn.type = 'button';
    reloadBtn.className = 'tco-watch-btn';
    reloadBtn.textContent = 'Reload';
    reloadBtn.addEventListener('click', () => { try { location.reload(); } catch (_) {} });

    const nativeBtn = document.createElement('button');
    nativeBtn.type = 'button';
    nativeBtn.className = 'tco-watch-btn';
    nativeBtn.textContent = 'Switch to native Threads';
    nativeBtn.addEventListener('click', () => {
      removeBanner();
      try { TCO.Runtime && TCO.Runtime.setEnabled && TCO.Runtime.setEnabled(false); } catch (_) {}
    });

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'tco-watch-close';
    closeBtn.textContent = '×';
    closeBtn.setAttribute('aria-label', 'Dismiss');
    closeBtn.addEventListener('click', () => { dismissed = true; removeBanner(); });

    banner.append(text, reloadBtn, nativeBtn, closeBtn);
    root.appendChild(banner);
  }

  function markOnce(name) {
    try {
      const d = window.__tcoDiag;
      if (d && d.marks && d.marks[name] == null) d.marks[name] = Math.round(performance.now());
    } catch (_) {}
  }

  function tick() {
    try {
      markPrecise();
      const dd = window.__tcoDiag;
      if (dd && dd.taps.emitted > 0) markOnce('firstEmitted');
      if (dd && dd.taps.received > 0) markOnce('firstReceived');
      const ready = document.documentElement && document.documentElement.classList.contains('tco-ready');
      if (!ready) { emptySince = 0; removeBanner(); return; }
      markOnce('ready');
      if (itemCount() > 0) {
        markOnce('firstItems');
        emptySince = 0;
        removeBanner();
        return;
      }
      if (!emptySince) emptySince = Date.now();
      const timeout = Number(window.__tcoWatchMs) > 0 ? Number(window.__tcoWatchMs) : EMPTY_MS;
      if (Date.now() - emptySince >= timeout) showBanner();
    } catch (_) {}
  }

  // precise boot marks: class observer for tco-ready, rAF watch for first rendered rows
  function markPrecise() {
    try {
      if (document.documentElement.classList.contains('tco-ready')) markOnce('ready');
      const d = window.__tcoDiag;
      if (d && d.marks.firstItems == null && itemCount() > 0) markOnce('firstItems');
      if (d && d.marks.rows == null && document.querySelector('#tco-app-root .tco-row')) markOnce('rows');
    } catch (_) {}
    if (window.__tcoDiag && window.__tcoDiag.marks.rows != null) return false;
    return true;
  }
  try {
    new MutationObserver(() => markPrecise()).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  } catch (_) {}
  function rafLoop() {
    if (markPrecise() && performance.now() < 30000) requestAnimationFrame(rafLoop);
  }
  requestAnimationFrame(rafLoop);

  // fast poll for the first 20s, then settle to POLL_MS
  let fastTicks = 0;
  const fastTimer = setInterval(() => {
    tick();
    fastTicks++;
    if (fastTicks >= 80) clearInterval(fastTimer);
  }, 250);
  setInterval(tick, POLL_MS);
})();
