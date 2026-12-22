/* ============================================================
 * Boost settings panel — replaces the extension's popup UI.
 * Gear button (bottom-right) + full config + Alt+Shift+O toggle.
 * Attaches to <html>: the tco-ready CSS hides body children
 * other than #tco-app-root, so body-attached UI would vanish.
 * ============================================================ */
(() => {
  'use strict';

  const CFG_KEY = (window.__tcoBoost && window.__tcoBoost.CONFIG_KEY) || 'tco-config-boost-v1';
  const TCO = window.TCO;
  const state = { btn: null, root: null, open: false, lang: 'en', toggleBound: false };

  const GEAR_SVG = '<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="10" cy="10" r="2.6"/><path d="M10 1.8v2.4M10 15.8v2.4M1.8 10h2.4M15.8 10h2.4M4.2 4.2l1.7 1.7M14.1 14.1l1.7 1.7M15.8 4.2l-1.7 1.7M5.9 14.1l-1.7 1.7"/></svg>';

  const STR = {
    en: {
      title: 'Working with Threads — Settings',
      close: 'Close',
      workspace: 'Workspace',
      master: 'Classic mail workspace enabled',
      privacy: 'Privacy & display',
      blur: 'Blur images & videos by default',
      peek: 'Reveal blurred media on hover',
      disguise: 'Disguise browser tab title & icon',
      blank: 'Start with blank reading pane',
      beta: 'Enable Direct Messages (Beta)',
      identity: 'Mailbox identity',
      email: 'Account email',
      name: 'Display name',
      tabTitle: 'Custom tab title',
      language: 'Language',
      scheme: 'Appearance',
      light: 'Light',
      dark: 'Dark',
      diag: 'Diagnostics',
      diagCopy: 'Copy diagnostics',
      diagCopied: 'Copied'
    },
    'zh-Hant': {
      title: 'Working with Threads — 設定',
      close: '關閉',
      workspace: '工作區',
      master: '啟用經典郵件工作區',
      privacy: '私隱與顯示',
      blur: '預設模糊圖片及影片',
      peek: '滑鼠懸停時預覽模糊媒體',
      disguise: '偽裝分頁標題及圖示',
      blank: '啟動時保持閱讀窗空白',
      beta: '啟用私訊 DM（Beta）',
      identity: '信箱身分設定',
      email: '帳號電郵',
      name: '顯示名稱',
      tabTitle: '自訂分頁標題',
      language: '語言',
      scheme: '外觀',
      light: '淺色',
      dark: '深色',
      diag: '診斷',
      diagCopy: '複製診斷資訊',
      diagCopied: '已複製'
    }
  };
  const t = () => STR[state.lang === 'zh-Hant' ? 'zh-Hant' : 'en'];

  function readCfg() {
    try { return JSON.parse(localStorage.getItem(CFG_KEY) || '{}') || {}; } catch (_) { return {}; }
  }

  function patch(patchObj) {
    try {
      TCO.Runtime?.applyConfigPatch?.(patchObj);
    } catch (err) {
      console.warn('[TCO panel] applyConfigPatch failed:', err);
      try {
        localStorage.setItem(CFG_KEY, JSON.stringify({ ...readCfg(), ...patchObj }));
      } catch (_) {}
    }
  }

  // ---- small builders (createElement/textContent only) --------------------
  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }
  function rowCheckbox(id, label, checked) {
    const row = el('div', 'tco-p-row');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.id = id;
    input.checked = Boolean(checked);
    const labelEl = el('label', null, label);
    labelEl.htmlFor = id;
    row.append(input, labelEl);
    return { row, input };
  }
  function rowText(id, label, value, placeholder) {
    const row = el('div', 'tco-p-row tco-p-text');
    const labelEl = el('label', null, label);
    labelEl.htmlFor = id;
    const input = document.createElement('input');
    input.type = 'text';
    input.id = id;
    input.value = value == null ? '' : String(value);
    if (placeholder) input.placeholder = placeholder;
    row.append(labelEl, input);
    return { row, input };
  }
  function rowSeg(label, opts, selected) {
    const row = el('div', 'tco-p-row tco-p-seg');
    if (label) row.appendChild(el('span', 'tco-p-seg-label', label));
    const btns = el('div', 'tco-p-seg-btns');
    row.appendChild(btns);
    const parts = opts.map((opt) => {
      const b = el('button', 'tco-p-seg-btn' + (opt.value === selected ? ' is-selected' : ''), opt.label);
      b.type = 'button';
      b.addEventListener('click', () => {
        parts.forEach((p) => p.b.classList.remove('is-selected'));
        b.classList.add('is-selected');
        opt.onSelect();
      });
      btns.appendChild(b);
      return { b, value: opt.value };
    });
    return { row, parts };
  }
  function sectionTitle(text) { return el('div', 'tco-p-section', text); }

  function diagSnapshot() {
    const d = window.__tcoDiag || { errors: [], taps: {}, cache: {} };
    let items = 0;
    try { items = (TCO && TCO.Runtime && TCO.Runtime.getView && TCO.Runtime.getView() && TCO.Runtime.getView().feedOrder.length) || 0; } catch (_) {}
    return {
      version: String(TCO && TCO.getBuildVersion ? TCO.getBuildVersion() : '') + ' · boost ' + String((window.__tcoBoost && window.__tcoBoost.VERSION) || ''),
      host: location.host,
      path: location.pathname,
      items: items,
      taps: Object.assign({}, d.taps || {}),
      cache: {
        hydrated: (d.cache && d.cache.hydrated) || 0,
        bytes: (d.cache && d.cache.bytes) || 0,
        saved: d.cache && d.cache.savedAt ? new Date(d.cache.savedAt).toLocaleTimeString() : '',
        lastError: (d.cache && d.cache.lastError) || ''
      },
      errors: (d.errors || []).slice(-8)
    };
  }

  function buildDiagnostics(L) {
    const wrap = el('div', 'tco-p-diag');
    const snap = diagSnapshot();
    const t = snap.taps;
    const c = snap.cache;
    const lines = [
      'items: ' + snap.items,
      'tap: scanned ' + (t.scanned || 0) + ' · emitted ' + (t.emitted || 0) + ' · received ' + (t.received || 0) + ' · parsed ' + (t.parsed || 0),
      'cache: ' + (c.hydrated || 0) + ' items · ' + Math.round((c.bytes || 0) / 1024) + ' KB' + (c.saved ? ' · saved ' + c.saved : '') + (c.lastError ? ' · ' + c.lastError : ''),
      'errors: ' + snap.errors.length
    ];
    for (const line of lines) wrap.appendChild(el('div', 'tco-p-diag-line', line));
    if (snap.errors.length) {
      const list = el('div', 'tco-p-diag-errors');
      for (const err of snap.errors) {
        const time = new Date(err.at || Date.now()).toLocaleTimeString();
        list.appendChild(el('div', 'tco-p-diag-err', time + ' ' + err.file + ': ' + err.message));
      }
      wrap.appendChild(list);
    }
    const copyBtn = el('button', 'tco-p-seg-btn tco-p-diag-copy', L.diagCopy);
    copyBtn.type = 'button';
    copyBtn.addEventListener('click', () => {
      const payload = JSON.stringify(diagSnapshot(), null, 2);
      const done = () => {
        copyBtn.textContent = L.diagCopied;
        setTimeout(() => { try { copyBtn.textContent = L.diagCopy; } catch (_) {} }, 1500);
      };
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(payload).then(done, () => {});
          return;
        }
      } catch (_) {}
      try {
        const ta = document.createElement('textarea');
        ta.value = payload;
        document.documentElement.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
        done();
      } catch (_) {}
    });
    wrap.appendChild(copyBtn);
    return wrap;
  }

  // ---- panel --------------------------------------------------------------
  function buildPanel() {
    const cfg = readCfg();
    state.lang = cfg.uiLang === 'zh-Hant' ? 'zh-Hant' : 'en';
    const L = t();

    const root = el('div', 'tco-panel-root' + (cfg.colorScheme === 'dark' ? ' is-dark' : ''));
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', L.title);
    const card = el('div', 'tco-panel-card');
    root.appendChild(card);

    const head = el('div', 'tco-p-head');
    head.appendChild(el('div', 'tco-p-h1', L.title));
    const closeBtn = el('button', 'tco-p-close', '×');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', L.close);
    closeBtn.addEventListener('click', closePanel);
    head.appendChild(closeBtn);
    card.appendChild(head);

    const body = el('div', 'tco-p-body');
    card.appendChild(body);

    // master
    body.appendChild(sectionTitle(L.workspace));
    const master = rowCheckbox('tco-p-enable', L.master, cfg.enabled !== false);
    body.appendChild(master.row);

    // privacy & display
    body.appendChild(sectionTitle(L.privacy));
    const blur = rowCheckbox('tco-p-blur', L.blur, cfg.blurMedia !== false);
    const peek = rowCheckbox('tco-p-peek', L.peek, cfg.hoverPeek !== false);
    const disguise = rowCheckbox('tco-p-disguise', L.disguise, cfg.disguiseTab !== false);
    const blank = rowCheckbox('tco-p-blank', L.blank, cfg.blankReadingOnStart !== false);
    body.append(blur.row, peek.row, disguise.row, blank.row);

    // beta (checkbox label already carries the section meaning)
    const beta = rowCheckbox('tco-p-beta', L.beta, Boolean(cfg.enableBetaFeatures));
    body.appendChild(beta.row);

    // identity
    body.appendChild(sectionTitle(L.identity));
    const email = rowText('tco-p-email', L.email, cfg.accountEmail, 'work@company.com');
    const name = rowText('tco-p-name', L.name, cfg.displayName, 'Current User');
    const tab = rowText('tco-p-title', L.tabTitle, cfg.tabTitle, 'Inbox - Mail');
    body.append(email.row, name.row, tab.row);

    // language + scheme
    body.appendChild(sectionTitle(L.language));
    body.appendChild(rowSeg(null, [
      { label: 'English', value: 'en', onSelect: () => { patch({ uiLang: 'en' }); refreshIfOpen(); } },
      { label: '繁體中文', value: 'zh-Hant', onSelect: () => { patch({ uiLang: 'zh-Hant' }); refreshIfOpen(); } }
    ], state.lang).row);

    body.appendChild(sectionTitle(L.scheme));
    body.appendChild(rowSeg(null, [
      { label: L.light, value: 'light', onSelect: () => { patch({ colorScheme: 'light' }); refreshIfOpen(); } },
      { label: L.dark, value: 'dark', onSelect: () => { patch({ colorScheme: 'dark' }); refreshIfOpen(); } }
    ], cfg.colorScheme === 'dark' ? 'dark' : 'light').row);

    body.appendChild(sectionTitle(L.diag));
    body.appendChild(buildDiagnostics(L));

    // wire inputs
    master.input.addEventListener('change', () => patch({ enabled: master.input.checked }));
    blur.input.addEventListener('change', () => patch({ blurMedia: blur.input.checked }));
    peek.input.addEventListener('change', () => patch({ hoverPeek: peek.input.checked }));
    disguise.input.addEventListener('change', () => patch({ disguiseTab: disguise.input.checked }));
    blank.input.addEventListener('change', () => patch({ blankReadingOnStart: blank.input.checked }));
    beta.input.addEventListener('change', () => patch({ enableBetaFeatures: beta.input.checked }));
    email.input.addEventListener('change', () => patch({ accountEmail: email.input.value }));
    name.input.addEventListener('change', () => patch({ displayName: name.input.value }));
    tab.input.addEventListener('change', () => patch({ tabTitle: tab.input.value }));

    // panel focus trap-lite: focus first control
    setTimeout(() => { try { master.input.focus(); } catch (_) {} }, 30);

    state.root = root;
    return root;
  }

  function openPanel() {
    if (state.open) return;
    state.open = true;
    const root = buildPanel();
    (document.documentElement || document.body).appendChild(root);
  }

  function closePanel() {
    if (!state.open) return;
    state.open = false;
    if (state.root) { state.root.remove(); state.root = null; }
  }

  // rebuild panel content when language/scheme change while open
  function refreshIfOpen() {
    if (!state.open || !state.root) return;
    const parent = state.root.parentNode;
    if (!parent) return;
    state.root.remove();
    const rebuilt = buildPanel();
    parent.appendChild(rebuilt);
  }

  // ---- gear button --------------------------------------------------------
  function ensureGear() {
    if (state.btn) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tco-gear-btn';
    btn.title = 'Working with Threads — Settings';
    btn.setAttribute('aria-label', 'Working with Threads settings');
    btn.innerHTML = GEAR_SVG;
    btn.addEventListener('click', () => { state.open ? closePanel() : openPanel(); });
    (document.documentElement || document.body).appendChild(btn);
    state.btn = btn;
  }

  function removeGear() {
    if (state.btn) { state.btn.remove(); state.btn = null; }
  }

  // gear should exist only while the overlay is active
  function syncGear() {
    // Gear stays mounted even when the overlay is paused: it is the only
    // in-page way back (the extension popup / global command don't exist here).
    ensureGear();
    if (state.btn) state.btn.classList.toggle('is-dark', document.documentElement.classList.contains('tco-dark'));
  }

  const gearObserver = new MutationObserver(() => syncGear());
  gearObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });

  // ---- keyboard: Alt+Shift+O toggles the workspace ------------------------
  function onKeydown(e) {
    if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && (e.code === 'KeyO' || e.key === 'o' || e.key === 'O')) {
      e.preventDefault();
      e.stopPropagation();
      const cfg = readCfg();
      patch({ enabled: !(cfg.enabled !== false) });
      return;
    }
    if (e.key === 'Escape' && state.open) {
      e.preventDefault();
      e.stopPropagation();
      closePanel();
    }
  }
  document.addEventListener('keydown', onKeydown, { capture: true });

  // rebuild the open panel when config changes elsewhere (menu, another tab)
  function onStorage(ev) {
    if (!ev || ev.key !== CFG_KEY) return;
    syncGear();
    refreshIfOpen();
  }
  window.addEventListener('storage', onStorage);

  // ---- dev/cleanup hook ---------------------------------------------------
  window.__tcoBoostDev = {
    // Full teardown for the dev loop; keeps net-tap installed so the next
    // inject still receives network payloads.
    stop() {
      closePanel();
      removeGear();
      gearObserver.disconnect();
      document.removeEventListener('keydown', onKeydown, { capture: true });
      window.removeEventListener('storage', onStorage);
      // Unmount the view directly — do NOT go through setEnabled(false),
      // which would persist enabled:false and keep the next inject paused.
      try { TCO.Runtime?.getView?.()?.unmount?.(); } catch (_) {}
      try {
        const root = document.getElementById('tco-app-root');
        if (root) root.remove();
      } catch (_) {}
      const html = document.documentElement;
      html.classList.remove('tco-boot', 'tco-ready', 'tco-lang-zh', 'tco-dark');
      delete window.TCO;
      delete window.__tcoBoost;
      delete window.__tcoBoostDev;
    },
    open() { openPanel(); },
    close() { closePanel(); }
  };

  syncGear();
})();
