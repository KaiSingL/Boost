// popup.js
"use strict";

// Mobile Detection Script - Runs immediately, no layout flash
(function () {
  const isMobileDevice = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) ||
    (/Macintosh/i.test(navigator.userAgent) && 'ontouchend' in document); // iPadOS

  if (isMobileDevice) {
    document.documentElement.classList.add('mobile');
    document.body.classList.add('mobile');
  }

  window.isMobileDevice = isMobileDevice;

  // Orion Browser Detection - Add class for CSS targeting
  const isOrionBrowser = /Orion/i.test(navigator.userAgent) ||
    (navigator.userAgent.includes('AppleWebKit') && !navigator.userAgent.includes('Chrome') &&
     /iPhone|iPad|iPod|Macintosh/i.test(navigator.userAgent));

  if (isOrionBrowser) {
    document.documentElement.classList.add('orion');
    document.body.classList.add('orion');
  }

  window.isOrionBrowser = isOrionBrowser;
})();

// Shared storage layer (loaded via popup.html): chrome.storage.local.
// Desktop previously used chrome.storage.sync, which is capped at ~100KB total
// and produced "quota exceeded" failures for large scripts.
const { isOrionBrowser, storageApi, STORAGE_TYPE, ensureStorageMigrated } = window.BoostStorage;

console.log(`Boost: Using ${STORAGE_TYPE} storage${isOrionBrowser ? ' (Orion detected)' : ''}`);

// CodeMirror editor instances
let jsEditor = null;
let cssEditor = null;
let editorsInitialized = false;

// State variables
let currentHost = null;
let currentTabId = null;
let originalHost = null;
let originalTabId = null;
let isEnabled = false;
let hasContent = false;
let currentView = 'landing';
let returnView = 'landing';
let lastModified = null;
let currentTheme = 'system';
let pendingJs = '';
let pendingCss = '';
// Track last saved/loaded chunked state per host to skip redundant re-encoding/writes
let lastSavedSnapshot = null;
let knownChunkCounts = null;
let isSaving = false;

// DOM elements
const landing = document.getElementById('landing');
const editorView = document.getElementById('editor-view');
const logView = document.getElementById('log-view');
const scriptsListView = document.getElementById('scripts-list-view');
const toolBar = document.getElementById('toolbar');
const statusBanner = document.getElementById('status-banner');
const statusBannerText = document.getElementById('status-banner-text');
const statusBannerClose = document.getElementById('status-banner-close');
const backBtn = document.getElementById('back-btn');
const saveBtn = document.getElementById('save-btn');
const reloadBtn = document.getElementById('reload-btn');
const enableReloadBtn = document.getElementById('enable-reload-btn');
const clearBtn = document.getElementById('clear-btn');
const selectAllBtn = document.getElementById('select-all-btn');
const logPre = document.getElementById('log-pre');
const logBtn = document.getElementById('log-btn');
const manageBtn = document.getElementById('manage-btn');
const reloadExtBtn = document.getElementById('reload-ext-btn');

// Scripts list elements
const scriptsList = document.getElementById('scripts-list');
const scriptsCount = document.getElementById('scripts-count');
const scriptsEmpty = document.getElementById('scripts-empty');

// Delete dialog elements
const deleteDialog = document.getElementById('delete-dialog');
const deleteDialogMessage = document.getElementById('delete-dialog-message');
const deleteCancelBtn = document.getElementById('delete-cancel-btn');
const deleteConfirmBtn = document.getElementById('delete-confirm-btn');

let deleteTargetHost = null;

// Status elements
const mainLed = document.getElementById('main-led');
const mainStatusText = document.getElementById('main-status-text');
const toolbarLed = document.getElementById('toolbar-led');
const toolbarStatusText = document.getElementById('toolbar-status-text');
const toolbarStatus = document.getElementById('toolbar-status');
const domainText = document.getElementById('domain-text');
const emptyDomain = document.getElementById('empty-domain');
const sizeText = document.getElementById('size-text');
const modifiedText = document.getElementById('modified-text');
const componentsText = document.getElementById('components-text');

// Panels
const emptyState = document.getElementById('empty-state');
const actionPanel = document.getElementById('action-panel');
const createPanel = document.getElementById('create-panel');

// Action buttons
const toggleBtn = document.getElementById('toggle-btn');
const toggleText = document.getElementById('toggle-text');
const editBtn = document.getElementById('edit-btn');
const createBtn = document.getElementById('create-btn');

// Version display
const versionText = document.getElementById('version-text');

// Constants
const CHUNK_SIZE = 7000;
const MAX_LOGS = 500;
const DISPLAY_LOGS = 100;
const LOG_FLUSH_DELAY_MS = 80;
const LOG_BATCH_LIMIT = 25;
const THEMES = ['system', 'light', 'dark'];
const THEME_STORAGE_KEY = 'boost_theme';

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

// Helpers
function utf8ByteLength(str) {
  return str ? utf8Encoder.encode(str).byteLength : 0;
}

function encodeScript(script) {
  if (!script) return '';
  try {
    const bytes = utf8Encoder.encode(script);
    let bin = '';
    const STEP = 0x8000;
    for (let i = 0; i < bytes.length; i += STEP) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + STEP));
    }
    return btoa(bin);
  } catch (e) {
    console.error('Encode failed:', e);
    return btoa(script);
  }
}

function decodeScriptStrict(encoded) {
  if (!encoded) return { ok: true, value: '' };
  let bin;
  try {
    bin = atob(encoded);
  } catch (e) {
    return { ok: false, value: '', error: `invalid base64 (${e.message || e})` };
  }
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  try {
    return { ok: true, value: utf8Decoder.decode(bytes) };
  } catch (e) {
    return { ok: true, value: bin }; // Legacy Latin-1 fallback
  }
}

function reconstructAndDecode(chunks, baseKey, expectedCount) {
  if (!Number.isInteger(expectedCount) || expectedCount < 0) {
    return { ok: false, value: '', error: `invalid chunk count (${expectedCount})` };
  }
  if (expectedCount === 0) return { ok: true, value: '' };

  let encoded = '';
  const missing = [];
  for (let i = 0; i < expectedCount; i++) {
    const chunk = chunks[`${baseKey}_${i}`];
    if (typeof chunk !== 'string' || chunk.length === 0) {
      missing.push(i);
    } else {
      encoded += chunk;
    }
  }
  if (missing.length > 0) {
    return {
      ok: false,
      value: '',
      error: `missing ${missing.length}/${expectedCount} chunks (${missing.join(', ')})`
    };
  }
  return decodeScriptStrict(encoded);
}

function isLegacyRecord(val) {
  return Boolean(
    val &&
    typeof val === 'object' &&
    !Array.isArray(val) &&
    ('js' in val || 'css' in val || 'enabled' in val)
  );
}

function formatStorageError(action, err) {
  const msg = (err && err.message) ? err.message : String(err || 'Unknown storage error');
  if (/MAX_WRITE_OPERATIONS|kMaxWriteOperations/i.test(msg)) {
    return `${action} failed: storage write rate limit reached. Wait a few seconds and retry — your edits are still in the editor.`;
  }
  if (/QUOTA_BYTES_PER_ITEM|kQuotaBytesPerItem/i.test(msg)) {
    return `${action} failed: item exceeded storage per-item quota — your edits are still in the editor.`;
  }
  if (/QUOTA_BYTES|kQuotaBytes|quota exceeded/i.test(msg)) {
    return `${action} failed: extension local storage quota is full. Delete unused scripts or shorten this script — your edits are still in the editor.`;
  }
  return `${action} failed: ${msg}`;
}

function showBanner(message, type = 'error') {
  if (!statusBanner || !statusBannerText) return;
  statusBannerText.textContent = message;
  statusBanner.classList.toggle('warning', type === 'warning');
  statusBanner.style.display = 'flex';
}

function hideBanner() {
  if (!statusBanner) return;
  statusBanner.style.display = 'none';
}

if (statusBannerClose) {
  statusBannerClose.addEventListener('click', hideBanner);
}

function reloadTabSafe(tabId) {
  if (!tabId) return;
  chrome.tabs.reload(tabId, () => {
    if (chrome.runtime.lastError) {
      log('popup', `Tab reload warning (${tabId}): ${chrome.runtime.lastError.message}`);
    }
  });
}

// Returns the numeric chunk keys (`<host>_js_<n>`, `<host>_css_<n>`) that exist
// in storage for a host. Used to clean up leftovers from a previous save.
function collectChunkKeys(allItems, host) {
  const jsPrefix = `${host}_js_`;
  const cssPrefix = `${host}_css_`;

  return Object.keys(allItems).filter((key) => {
    let suffix;
    if (key.startsWith(jsPrefix)) suffix = key.slice(jsPrefix.length);
    else if (key.startsWith(cssPrefix)) suffix = key.slice(cssPrefix.length);
    else return false;
    return /^\d+$/.test(suffix);
  });
}

// Approximate how Chrome accounts for an item: UTF-8 bytes of key + value.
function estimateStoredBytes(items) {
  let total = 0;
  for (const [key, value] of Object.entries(items)) {
    total += utf8ByteLength(key) + utf8ByteLength(String(value));
  }
  return total;
}

function getStorageBytesInUse() {
  return new Promise((resolve) => {
    if (typeof chrome.storage.local.getBytesInUse !== 'function') {
      resolve(0);
      return;
    }
    chrome.storage.local.getBytesInUse(null, (bytes) => resolve(bytes || 0));
  });
}

function formatBytes(bytes) {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

function formatDate(isoString) {
  if (!isoString) return 'Never';
  const date = new Date(isoString);
  const now = new Date();
  const diff = now - date;
  
  // Less than 1 minute
  if (diff < 60000) return 'Just now';
  // Less than 1 hour
  if (diff < 3600000) return Math.floor(diff / 60000) + ' min ago';
  // Less than 24 hours
  if (diff < 86400000) return Math.floor(diff / 3600000) + ' hr ago';
  // Less than 7 days
  if (diff < 604800000) return Math.floor(diff / 86400000) + ' days ago';
  
  return date.toLocaleDateString();
}

function getEffectiveTheme(theme) {
  if (theme === 'system') {
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    return prefersDark ? 'dark' : 'light';
  }
  return theme;
}

function applyTheme(theme) {
  const effectiveTheme = getEffectiveTheme(theme);

  document.body.classList.remove('light-theme', 'dark-theme', 'system-theme');
  document.body.classList.add(theme + '-theme');

  const lightLink = document.getElementById('cm-theme-light');
  const darkLink = document.getElementById('cm-theme-dark');

  if (effectiveTheme === 'light') {
    lightLink.style.display = 'block';
    darkLink.style.display = 'none';
  } else if (effectiveTheme === 'dark') {
    lightLink.style.display = 'none';
    darkLink.style.display = 'block';
  }

  const cmTheme = effectiveTheme === 'dark' ? 'one-dark' : 'tomorrow-light';
  if (jsEditor) jsEditor.setOption('theme', cmTheme);
  if (cssEditor) cssEditor.setOption('theme', cmTheme);

  if (jsEditor) jsEditor.refresh();
  if (cssEditor) cssEditor.refresh();
}

function updateThemeUI(theme, persist = true) {
  currentTheme = theme;

  document.querySelectorAll('.theme-option-btn').forEach(btn => {
    const isActive = btn.dataset.theme === theme;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-pressed', isActive);
  });

  applyTheme(theme);
  if (persist) {
    storageApi.set({ [THEME_STORAGE_KEY]: theme }, () => {
      if (chrome.runtime.lastError) {
        log('popup', `Theme save error: ${chrome.runtime.lastError.message}`);
      }
    });
  }
}

function createEditorOptions(mode, cmTheme) {
  return {
    mode,
    theme: cmTheme,
    lineNumbers: true,
    lineWrapping: true,
    tabSize: 2,
    indentUnit: 2,
    indentWithTabs: false,
    smartIndent: true,
    undoDepth: 200,
    historyEventDelay: 400,
    spellcheck: false,
    autocorrect: false,
    autocapitalize: false,
    // Render the entire document into contenteditable on mobile (Orion iOS / WKWebView).
    // With the default viewportMargin (10), CodeMirror virtualizes offscreen lines so
    // native iOS Select All only sees visible lines AND ContentEditableInput.pollContent()
    // rejects replacements spanning outside viewFrom..viewTo.
    viewportMargin: window.isMobileDevice ? Infinity : 10,
    inputStyle: 'contenteditable',
    extraKeys: {
      'Tab': function(cm) {
        if (cm.somethingSelected()) {
          const sel = cm.listSelections()[0];
          if (sel && sel.anchor.line !== sel.head.line) {
            cm.execCommand('indentMore');
            return;
          }
        }
        cm.replaceSelection('  ', 'end');
      },
      'Shift-Tab': function(cm) {
        cm.execCommand('indentLess');
      }
    }
  };
}

function initCodeMirror(theme) {
  if (editorsInitialized || typeof CodeMirror === 'undefined') return;

  const effectiveTheme = theme ? getEffectiveTheme(theme) : 'light';
  const cmTheme = effectiveTheme === 'dark' ? 'one-dark' : 'tomorrow-light';

  // Initialize JS editor
  const jsContainer = document.getElementById('js-editor');
  if (jsContainer && !jsEditor) {
    jsEditor = CodeMirror(jsContainer, createEditorOptions('javascript', cmTheme));
  }

  // Initialize CSS editor
  const cssContainer = document.getElementById('css-editor');
  if (cssContainer && !cssEditor) {
    cssEditor = CodeMirror(cssContainer, createEditorOptions('css', cmTheme));
  }

  editorsInitialized = true;
  console.log('CodeMirror editors initialized with theme:', cmTheme);
}

function getActiveEditor() {
  const activePane = document.querySelector('.code-editor.active');
  if (activePane && activePane.id === 'css-editor') return cssEditor;
  return jsEditor;
}

function selectAllInEditor(cm) {
  if (!cm) return;

  // Ensure every line is mounted in the contenteditable DOM so native WebKit
  // copy/cut/replace and ContentEditableInput.pollContent() see the entire doc.
  if (cm.getOption('viewportMargin') !== Infinity) {
    cm.setOption('viewportMargin', Infinity);
    cm.refresh();
  }

  cm.focus();
  cm.execCommand('selectAll');

  // Synchronize the native DOM Selection with CodeMirror's full-doc range so
  // iOS WKWebView's Copy/Cut/Replace callout operates on the entire script.
  const input = cm.display && cm.display.input;
  if (input && typeof input.showPrimarySelection === 'function') {
    input.showPrimarySelection();
  }

  if (cm.getValue().length > 0 && cm.display && cm.display.lineDiv) {
    const sel = window.getSelection();
    const div = cm.display.lineDiv;
    if (sel && (!sel.rangeCount || sel.isCollapsed || !div.contains(sel.anchorNode))) {
      try {
        const range = document.createRange();
        range.selectNodeContents(div);
        sel.removeAllRanges();
        sel.addRange(range);
        if (input && typeof input.rememberSelection === 'function') {
          input.rememberSelection();
        }
      } catch (e) {
        // CodeMirror logical selection is still active as fallback
      }
    }
  }
}

// LED Status Updates
function updateStatusLED(enabled, hasScript) {
  if (!hasScript) {
    // No script state
    mainLed.classList.remove('active');
    mainStatusText.textContent = 'NO SCRIPT';
    if (toolbarLed) {
      toolbarLed.classList.remove('active');
      toolbarStatusText.textContent = 'NO SCRIPT';
    }
  } else if (enabled) {
    // Active state
    mainLed.classList.add('active');
    mainStatusText.textContent = 'ACTIVE';
    if (toolbarLed) {
      toolbarLed.classList.add('active');
      toolbarStatusText.textContent = 'ACTIVE';
    }
  } else {
    // Paused state
    mainLed.classList.remove('active');
    mainStatusText.textContent = 'PAUSED';
    if (toolbarLed) {
      toolbarLed.classList.remove('active');
      toolbarStatusText.textContent = 'PAUSED';
    }
  }
}

function updateToggleButton(enabled) {
  if (enabled) {
    toggleBtn.classList.add('active');
    toggleText.textContent = 'ENABLED';
  } else {
    toggleBtn.classList.remove('active');
    toggleText.textContent = 'DISABLED';
  }
}

function updateTechnicalInfo(jsCode, cssCode) {
  const jsSize = utf8ByteLength(jsCode);
  const cssSize = utf8ByteLength(cssCode);
  const totalSize = jsSize + cssSize;

  sizeText.textContent = formatBytes(totalSize);
  componentsText.textContent = `JS: ${formatBytes(jsSize)} | CSS: ${formatBytes(cssSize)}`;

  if (lastModified) {
    modifiedText.textContent = formatDate(lastModified);
  }
}

async function showLanding() {
  landing.classList.add('active');
  editorView.classList.remove('active');
  logView.classList.remove('active');
  scriptsListView.classList.remove('active');
  toolBar.style.display = 'none';
  backBtn.style.display = 'none';
  saveBtn.style.display = 'none';
  reloadBtn.style.display = 'none';
  enableReloadBtn.style.display = 'none';
  clearBtn.style.display = 'none';
  toolbarStatus.style.display = 'none';
  currentView = 'landing';

  // Restore current domain context
  if (originalHost) {
    currentHost = originalHost;
    currentTabId = originalTabId;
    domainText.textContent = currentHost;
    emptyDomain.textContent = currentHost;
  }

  // Reload current domain's data to refresh all state
  if (currentHost) {
    loadData(currentHost, () => {});
  } else {
    updateLandingVisibility();
  }
}

function updateLandingVisibility() {
  if (hasContent) {
    emptyState.style.display = 'none';
    createPanel.style.display = 'none';
    actionPanel.style.display = 'flex';
  } else {
    emptyState.style.display = 'flex';
    createPanel.style.display = 'flex';
    actionPanel.style.display = 'none';
  }
}

function showEditor() {
  landing.classList.remove('active');
  editorView.classList.add('active');
  logView.classList.remove('active');
  scriptsListView.classList.remove('active');
  toolBar.style.display = 'flex';
  backBtn.style.display = 'flex';
  saveBtn.style.display = 'flex';
  clearBtn.style.display = 'none';
  toolbarStatus.style.display = 'flex';

  if (isEnabled) {
    reloadBtn.style.display = 'flex';
    enableReloadBtn.style.display = 'none';
  } else {
    reloadBtn.style.display = 'none';
    enableReloadBtn.style.display = 'flex';
  }

  const applyEditorValues = () => {
    if (jsEditor) {
      jsEditor.setValue(pendingJs);
      jsEditor.clearHistory();
      jsEditor.refresh();
    }
    if (cssEditor) {
      cssEditor.setValue(pendingCss);
      cssEditor.clearHistory();
      cssEditor.refresh();
    }
  };

  // Initialize editors synchronously (codemirror.js is loaded before popup.js)
  if (!editorsInitialized) {
    initCodeMirror(currentTheme);
  }
  applyEditorValues();

  currentView = 'editor';
}

function showLog() {
  hideBanner();
  landing.classList.remove('active');
  editorView.classList.remove('active');
  logView.classList.remove('active');
  scriptsListView.classList.remove('active');
  logView.classList.add('active');
  toolBar.style.display = 'flex';
  backBtn.style.display = 'flex';
  clearBtn.style.display = 'flex';
  saveBtn.style.display = 'none';
  reloadBtn.style.display = 'none';
  enableReloadBtn.style.display = 'none';
  toolbarStatus.style.display = 'none';

  loadLogs();
  currentView = 'log';
}

function showScriptsList() {
  hideBanner();
  landing.classList.remove('active');
  editorView.classList.remove('active');
  logView.classList.remove('active');
  scriptsListView.classList.add('active');
  toolBar.style.display = 'flex';
  backBtn.style.display = 'flex';
  clearBtn.style.display = 'none';
  saveBtn.style.display = 'none';
  reloadBtn.style.display = 'none';
  enableReloadBtn.style.display = 'none';
  toolbarStatus.style.display = 'none';

  loadAllScripts();
  currentView = 'scripts-list';
}

// Tab switching
document.querySelectorAll('.tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    tab.classList.add('active');
    document.querySelectorAll('.code-editor').forEach(e => e.classList.remove('active'));
    document.getElementById(tab.dataset.target).classList.add('active');

    if (editorsInitialized) {
      const active = getActiveEditor();
      if (active) {
        active.refresh();
        requestAnimationFrame(() => active.refresh());
      }
    }
  });
});

if (selectAllBtn) {
  // Prevent desktop mouse click from stealing focus away from CodeMirror before selectAll runs
  selectAllBtn.addEventListener('mousedown', (e) => {
    e.preventDefault();
  });
  selectAllBtn.addEventListener('click', () => {
    selectAllInEditor(getActiveEditor());
  });
}

backBtn.addEventListener('click', () => {
  if (currentView === 'editor') {
    if (returnView === 'scripts-list') { showScriptsList(); return; }
    showLanding();
    return;
  }
  showLanding();
});

editBtn.addEventListener('click', () => { returnView = 'landing'; showEditor(); });
createBtn.addEventListener('click', () => { returnView = 'landing'; showEditor(); });
logBtn.addEventListener('click', showLog);
manageBtn.addEventListener('click', showScriptsList);

// Restart the whole extension (service worker + extension pages). The popup
// is torn down by the reload, so flush queued logs before reloading.
reloadExtBtn.addEventListener('click', () => {
  log('popup', 'Reloading extension');
  flushPopupLogs().then(() => chrome.runtime.reload());
});
clearBtn.addEventListener('click', clearLogs);

toggleBtn.addEventListener('click', () => {
  hideBanner();
  toggleScript(currentHost, isEnabled, (err, newState) => {
    if (err) {
      log('popup', `Toggle failed for ${currentHost}: ${err.message}`);
      showBanner(formatStorageError('Toggle', err), 'error');
      return;
    }
    isEnabled = newState;
    updateStatusLED(isEnabled, hasContent);
    updateToggleButton(isEnabled);
    reloadTabSafe(currentTabId);
  });
});

let saveFlashTimer = null;

function flashSaveButton(text, className, duration) {
  const label = saveBtn.querySelector('span');
  if (!label) return;
  if (!saveBtn.dataset.baseLabel) saveBtn.dataset.baseLabel = label.textContent;

  clearTimeout(saveFlashTimer);
  saveBtn.classList.add(className);
  label.textContent = text;

  saveFlashTimer = setTimeout(() => {
    saveBtn.classList.remove('saved', 'save-failed');
    label.textContent = saveBtn.dataset.baseLabel;
  }, duration);
}

saveBtn.addEventListener('click', () => {
  if (isSaving || !currentHost) return;
  isSaving = true;
  saveBtn.disabled = true;
  hideBanner();

  const jsCode = jsEditor ? jsEditor.getValue() : '';
  const cssCode = cssEditor ? cssEditor.getValue() : '';

  saveData(currentHost, { js: jsCode, css: cssCode, enabled: isEnabled }, (err) => {
    isSaving = false;
    saveBtn.disabled = false;

    if (err) {
      log('popup', `Save failed for ${currentHost}: ${err.message}`);
      showBanner(formatStorageError('Save', err), 'error');
      flashSaveButton('SAVE FAILED', 'save-failed', 2500);
    } else {
      log('popup', `Saved script for ${currentHost}`);
      hasContent = jsCode.trim().length > 0 || cssCode.trim().length > 0;
      updateLandingVisibility();
      updateStatusLED(isEnabled, hasContent);
      updateTechnicalInfo(jsCode, cssCode);

      // Visual feedback - show "SAVED ✓" for 1.5 seconds
      flashSaveButton('SAVED \u2713', 'saved', 1500);
    }
  });
});

reloadBtn.addEventListener('click', () => {
  if (currentTabId) {
    reloadTabSafe(currentTabId);
    log('popup', `Reloaded tab ${currentTabId}`);
  }
});

enableReloadBtn.addEventListener('click', () => {
  hideBanner();
  log('popup', `Enabling script for ${currentHost}...`);
  toggleScript(currentHost, isEnabled, (err, newState) => {
    if (err) {
      log('popup', `Enable failed for ${currentHost}: ${err.message}`);
      showBanner(formatStorageError('Enable', err), 'error');
      return;
    }
    isEnabled = newState;
    enableReloadBtn.style.display = 'none';
    reloadBtn.style.display = 'flex';
    updateStatusLED(isEnabled, hasContent);
    updateToggleButton(isEnabled);
    log('popup', `Script enabled for ${currentHost}, reloading page...`);
    reloadTabSafe(currentTabId);
  });
});

// Chunk functions
function chunkIntoSets(baseKey, encodedValue, sets) {
  const chunkCountKey = `${baseKey}_chunks`;

  if (encodedValue.length === 0) {
    sets[chunkCountKey] = 0;
    return 0;
  }

  let count = 0;
  for (let i = 0; i < encodedValue.length; i += CHUNK_SIZE) {
    sets[`${baseKey}_${count++}`] = encodedValue.substring(i, i + CHUNK_SIZE);
  }
  sets[chunkCountKey] = count;
  return count;
}

async function saveData(host, data, cb, options = {}) {
  try {
    const js = data.js || '';
    const css = data.css || '';
    const enabled = data.enabled === true;
    const forceAll = options.forceAll === true || !lastSavedSnapshot || lastSavedSnapshot.host !== host;

    const jsChanged = forceAll || js !== lastSavedSnapshot.js;
    const cssChanged = forceAll || css !== lastSavedSnapshot.css;

    const sets = {};
    sets[`${host}_enabled`] = enabled;
    sets[`${host}_modified`] = new Date().toISOString();

    let newJsChunks = lastSavedSnapshot && lastSavedSnapshot.host === host ? lastSavedSnapshot.jsChunks : 0;
    let newCssChunks = lastSavedSnapshot && lastSavedSnapshot.host === host ? lastSavedSnapshot.cssChunks : 0;
    const prevJsChunks = knownChunkCounts && knownChunkCounts.host === host ? knownChunkCounts.jsChunks : newJsChunks;
    const prevCssChunks = knownChunkCounts && knownChunkCounts.host === host ? knownChunkCounts.cssChunks : newCssChunks;
    const staleTrailingKeys = [];

    if (jsChanged) {
      const encodedJs = encodeScript(js);
      newJsChunks = chunkIntoSets(`${host}_js`, encodedJs, sets);
      for (let i = newJsChunks; i < prevJsChunks; i++) {
        staleTrailingKeys.push(`${host}_js_${i}`);
      }
    }

    if (cssChanged) {
      const encodedCss = encodeScript(css);
      newCssChunks = chunkIntoSets(`${host}_css`, encodedCss, sets);
      for (let i = newCssChunks; i < prevCssChunks; i++) {
        staleTrailingKeys.push(`${host}_css_${i}`);
      }
    }

    // Pre-flight quota check against chrome.storage.local.QUOTA_BYTES.
    // Fast path skips scanning all storage when plenty of headroom remains.
    const quota = chrome.storage.local.QUOTA_BYTES || 10485760;
    const bytesInUse = await getStorageBytesInUse();
    const newBytes = estimateStoredBytes(sets);
    let leftovers = staleTrailingKeys;

    if (forceAll || bytesInUse + newBytes > quota) {
      const allItems = await storageApi.get(null);
      const existingChunks = collectChunkKeys(allItems, host);
      const keysBeingReplaced = new Set(Object.keys(sets));
      const staleKeys = existingChunks.filter((key) => {
        if (key in sets) return true;
        if (jsChanged && key.startsWith(`${host}_js_`)) return true;
        if (cssChanged && key.startsWith(`${host}_css_`)) return true;
        return false;
      });
      if (allItems[host]) staleKeys.push(host);

      const staleItems = {};
      staleKeys.forEach((key) => { staleItems[key] = allItems[key]; });
      const freedBytes = estimateStoredBytes(staleItems);
      const projectedBytes = bytesInUse - freedBytes + newBytes;

      if (projectedBytes > quota) {
        const freeBytes = Math.max(quota - bytesInUse + freedBytes, 0);
        throw new Error(
          `storage is full - this save needs ${formatBytes(newBytes)} but only ` +
          `${formatBytes(freeBytes)} of ${formatBytes(quota)} is free. Delete unused scripts to free space.`
        );
      }

      leftovers = staleKeys.filter((key) => !keysBeingReplaced.has(key));
    }

    const numKeys = Object.keys(sets).length;

    // Write first, clean up second: a failed write never leaves the host
    // without a script (the old chunks stay intact).
    await storageApi.set(sets);

    lastModified = sets[`${host}_modified`];
    lastSavedSnapshot = { host, js, css, jsChunks: newJsChunks, cssChunks: newCssChunks };
    knownChunkCounts = { host, jsChunks: newJsChunks, cssChunks: newCssChunks };
    pendingJs = js;
    pendingCss = css;

    if (leftovers.length > 0) {
      try {
        await storageApi.remove(leftovers);
      } catch (cleanupErr) {
        log('popup', `SAVE WARNING: Error removing stale keys for ${host}: ${cleanupErr?.message || cleanupErr}`);
      }
    }

    log('popup', `SAVE: Complete for ${host} (${numKeys} keys written, ${leftovers.length} stale removed)`);
    if (cb) cb();
  } catch (err) {
    log('popup', `SAVE ERROR for ${host}: ${err?.message || err}`);
    console.error('Boost save error:', err);
    if (cb) cb(err instanceof Error ? err : new Error(String(err)));
  }
}

function applyLoadedState(host, js, css, enabled, snapshot) {
  pendingJs = js;
  pendingCss = css;
  hasContent = js.trim().length > 0 || css.trim().length > 0;
  lastSavedSnapshot = snapshot;
  updateStatusLED(isEnabled = enabled, hasContent);
  updateToggleButton(enabled);
  updateTechnicalInfo(js, css);
  updateLandingVisibility();
}

function migrateLegacyInPopup(host, oldData, callback) {
  const js = typeof oldData.js === 'string' ? oldData.js : '';
  const css = typeof oldData.css === 'string' ? oldData.css : '';
  const enabled = oldData.enabled === true;

  saveData(host, { js, css, enabled }, (err) => {
    if (err) {
      log('popup', `Migration failed for ${host}: ${err.message}`);
      showBanner(formatStorageError('Legacy script migration', err), 'warning');
      applyLoadedState(host, js, css, enabled, null);
      callback({ js, css, enabled });
      return;
    }
    storageApi.remove(host, () => {
      if (chrome.runtime.lastError) {
        log('popup', `Migration cleanup warning for ${host}: ${chrome.runtime.lastError.message}`);
      } else {
        log('popup', `Migrated legacy script for ${host}`);
      }
      applyLoadedState(host, js, css, enabled, lastSavedSnapshot);
      callback({ js, css, enabled });
    });
  }, { forceAll: true });
}

function loadData(host, callback) {
  hideBanner();
  const enabledKey = `${host}_enabled`;
  const modifiedKey = `${host}_modified`;
  const jsCountKey = `${host}_js_chunks`;
  const cssCountKey = `${host}_css_chunks`;

  // Batch 1: Get all metadata + chunk counts + legacy key in one call
  storageApi.get([host, enabledKey, modifiedKey, jsCountKey, cssCountKey], items => {
    if (chrome.runtime.lastError) {
      const msg = chrome.runtime.lastError.message;
      console.error('Boost load error:', msg);
      showBanner(formatStorageError('Load', chrome.runtime.lastError), 'error');
      callback({ js: '', css: '', enabled: false });
      return;
    }

    const legacyData = isLegacyRecord(items[host]) ? items[host] : null;

    // Prefer chunked format if already present (idempotent against mid-migration close)
    if (enabledKey in items) {
      const enabled = items[enabledKey] === true;
      lastModified = items[modifiedKey] || null;
      const jsChunkCount = items[jsCountKey] === undefined ? 0 : items[jsCountKey];
      const cssChunkCount = items[cssCountKey] === undefined ? 0 : items[cssCountKey];

      const chunkKeys = [];
      if (Number.isInteger(jsChunkCount) && jsChunkCount > 0) {
        for (let i = 0; i < jsChunkCount; i++) chunkKeys.push(`${host}_js_${i}`);
      }
      if (Number.isInteger(cssChunkCount) && cssChunkCount > 0) {
        for (let i = 0; i < cssChunkCount; i++) chunkKeys.push(`${host}_css_${i}`);
      }

      const finishChunked = (chunks) => {
        const jsRes = reconstructAndDecode(chunks, `${host}_js`, jsChunkCount);
        const cssRes = reconstructAndDecode(chunks, `${host}_css`, cssChunkCount);

        if ((!jsRes.ok || !cssRes.ok) && legacyData) {
          // Recover from incomplete prior migration using intact legacy record
          migrateLegacyInPopup(host, legacyData, callback);
          return;
        }

        if (legacyData) {
          // Chunked format is intact; clean up leftover legacy key safely
          storageApi.remove(host, () => {
            if (chrome.runtime.lastError) {
              log('popup', `Legacy key cleanup warning for ${host}: ${chrome.runtime.lastError.message}`);
            }
          });
        }

        const issues = [];
        if (!jsRes.ok) issues.push(`JS (${jsRes.error})`);
        if (!cssRes.ok) issues.push(`CSS (${cssRes.error})`);

        if (issues.length > 0) {
          log('popup', `CORRUPT DATA for ${host}: ${issues.join('; ')}`);
          showBanner(`Stored script data for ${host} is incomplete or corrupted: ${issues.join('; ')}. Injection is skipped for corrupt parts until re-saved.`, 'warning');
        }

        const js = jsRes.ok ? jsRes.value : '';
        const css = cssRes.ok ? cssRes.value : '';
        const safeJsCount = Number.isInteger(jsChunkCount) && jsChunkCount > 0 ? jsChunkCount : 0;
        const safeCssCount = Number.isInteger(cssChunkCount) && cssChunkCount > 0 ? cssChunkCount : 0;
        knownChunkCounts = { host, jsChunks: safeJsCount, cssChunks: safeCssCount };
        const snapshot = issues.length === 0
          ? { host, js, css, jsChunks: safeJsCount, cssChunks: safeCssCount }
          : null;

        applyLoadedState(host, js, css, enabled, snapshot);
        callback({ js, css, enabled });
      };

      if (chunkKeys.length === 0) {
        finishChunked({});
        return;
      }

      // Batch 2: Get ALL JS+CSS chunks in one call
      storageApi.get(chunkKeys, chunks => {
        if (chrome.runtime.lastError) {
          const msg = chrome.runtime.lastError.message;
          console.error('Boost load error:', msg);
          showBanner(formatStorageError('Load', chrome.runtime.lastError), 'error');
          callback({ js: '', css: '', enabled: false });
          return;
        }
        finishChunked(chunks);
      });
      return;
    }

    if (legacyData) {
      migrateLegacyInPopup(host, legacyData, callback);
      return;
    }

    lastModified = null;
    knownChunkCounts = { host, jsChunks: 0, cssChunks: 0 };
    applyLoadedState(host, '', '', false, { host, js: '', css: '', jsChunks: 0, cssChunks: 0 });
    callback({ js: '', css: '', enabled: false });
  });
}

let pendingPopupLogs = [];
let popupLogFlushTimer = null;
let popupLogFlushChain = Promise.resolve();

function flushPopupLogs() {
  if (popupLogFlushTimer !== null) {
    clearTimeout(popupLogFlushTimer);
    popupLogFlushTimer = null;
  }
  if (pendingPopupLogs.length === 0) return popupLogFlushChain;

  const batch = pendingPopupLogs;
  pendingPopupLogs = [];

  popupLogFlushChain = popupLogFlushChain.then(async () => {
    try {
      const { boost_logs: logs = [] } = await chrome.storage.local.get('boost_logs');
      logs.push(...batch);
      const trimmed = logs.length > MAX_LOGS ? logs.slice(-MAX_LOGS) : logs;
      await chrome.storage.local.set({ boost_logs: trimmed });
    } catch (e) {
      console.error(`Log flush failed: ${e}`);
    }
  });

  return popupLogFlushChain;
}

function log(source, message) {
  console.log(`[${source}] ${message}`);
  pendingPopupLogs.push({ timestamp: new Date().toISOString(), source, message });
  if (pendingPopupLogs.length >= LOG_BATCH_LIMIT) {
    return flushPopupLogs();
  }
  if (popupLogFlushTimer === null) {
    popupLogFlushTimer = setTimeout(() => {
      flushPopupLogs();
    }, LOG_FLUSH_DELAY_MS);
  }
  return popupLogFlushChain;
}

window.addEventListener('pagehide', () => {
  flushPopupLogs();
});

async function loadLogs() {
  await flushPopupLogs();
  chrome.storage.local.get('boost_logs', (res) => {
    if (chrome.runtime.lastError) {
      logPre.textContent = `Error loading logs: ${chrome.runtime.lastError.message}`;
      return;
    }
    const logs = (res && res.boost_logs) || [];
    const recent = logs.slice(-DISPLAY_LOGS).map(l => `[${new Date(l.timestamp).toLocaleString()}] ${l.source}: ${l.message}`).join('\n');
    logPre.textContent = recent || 'No logs yet. Perform actions to generate logs.';
    logPre.scrollTop = logPre.scrollHeight;
  });
}

async function clearLogs() {
  await flushPopupLogs();
  pendingPopupLogs = [];
  chrome.storage.local.set({ boost_logs: [] }, () => {
    if (chrome.runtime.lastError) {
      console.error('Failed to clear logs:', chrome.runtime.lastError.message);
      return;
    }
    logPre.textContent = 'Logs cleared.';
    log('popup', 'Cleared all logs');
  });
}

// Scripts List View
function deleteScript(host, cb) {
  storageApi.get(null, (allItems) => {
    if (chrome.runtime.lastError) {
      cb(new Error(chrome.runtime.lastError.message));
      return;
    }

    const keysToDelete = [];
    for (const key of Object.keys(allItems)) {
      if (key === host ||
          key === `${host}_enabled` ||
          key === `${host}_modified` ||
          key.startsWith(`${host}_js_`) ||
          key.startsWith(`${host}_css_`)) {
        keysToDelete.push(key);
      }
    }

    if (keysToDelete.length === 0) {
      cb();
      return;
    }

    storageApi.remove(keysToDelete, () => {
      if (chrome.runtime.lastError) {
        cb(new Error(chrome.runtime.lastError.message));
        return;
      }
      if (lastSavedSnapshot && lastSavedSnapshot.host === host) {
        lastSavedSnapshot = null;
      }
      if (knownChunkCounts && knownChunkCounts.host === host) {
        knownChunkCounts = null;
      }
      log('popup', `Deleted all data for ${host} (${keysToDelete.length} keys)`);
      cb();
    });
  });
}

function toggleScript(host, currentState, cb) {
  const newState = !currentState;
  const enabledKey = `${host}_enabled`;

  // Guard against toggling an unmigrated legacy single-key record (writing only
  // `${host}_enabled` without migrating would shadow the legacy js/css fields).
  storageApi.get([host, enabledKey], (items) => {
    if (chrome.runtime.lastError) {
      cb(new Error(chrome.runtime.lastError.message));
      return;
    }

    if (!(enabledKey in items) && isLegacyRecord(items[host])) {
      const legacy = items[host];
      saveData(host, {
        js: typeof legacy.js === 'string' ? legacy.js : '',
        css: typeof legacy.css === 'string' ? legacy.css : '',
        enabled: newState
      }, (err) => {
        if (err) {
          cb(err);
          return;
        }
        storageApi.remove(host, () => {
          void chrome.runtime.lastError;
          log('popup', `${host} migrated and ${newState ? 'enabled' : 'disabled'}`);
          cb(null, newState);
        });
      }, { forceAll: true });
      return;
    }

    storageApi.set({ [enabledKey]: newState }, () => {
      if (chrome.runtime.lastError) {
        cb(new Error(chrome.runtime.lastError.message));
        return;
      }
      log('popup', `${host} ${newState ? 'enabled' : 'disabled'}`);
      cb(null, newState);
    });
  });
}

function createScriptRow(host, enabled, modified, jsSize, cssSize) {
  const row = document.createElement('div');
  row.className = 'script-row';
  row.dataset.host = host;

  const totalSize = jsSize + cssSize;

  const statusClass = enabled ? 'active' : '';
  const statusText = enabled ? 'ACTIVE' : 'PAUSED';

  row.innerHTML = `
    <div class="script-row-info">
      <span class="script-row-domain"></span>
      <div class="script-row-meta">
        <span>${formatBytes(totalSize)}</span>
        <span>JS: ${formatBytes(jsSize)}</span>
        <span>CSS: ${formatBytes(cssSize)}</span>
        <span>${formatDate(modified)}</span>
      </div>
    </div>
    <div class="script-row-status">
      <span class="led ${statusClass}"></span>
      <span>${statusText}</span>
    </div>
    <div class="script-row-actions">
      <button class="script-action-btn edit-script" title="Edit">
        <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4Z"/>
        </svg>
      </button>
      <button class="script-action-btn toggle-script ${enabled ? 'toggle-active' : ''}" title="${enabled ? 'Disable' : 'Enable'}">
        <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M18.36 6.64a9 9 0 1 1-12.73 0"/><line x1="12" y1="2" x2="12" y2="12"/>
        </svg>
      </button>
      <button class="script-action-btn delete-script" title="Delete">
        <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>
        </svg>
      </button>
    </div>
  `;
  row.querySelector('.script-row-domain').textContent = host;

  // Edit handler
  row.querySelector('.edit-script').addEventListener('click', (e) => {
    e.stopPropagation();
    editScriptFromList(host);
  });

  // Toggle handler
  row.querySelector('.toggle-script').addEventListener('click', (e) => {
    e.stopPropagation();
    const btn = e.currentTarget;
    const led = row.querySelector('.script-row-status .led');
    const statusLabel = row.querySelector('.script-row-status span:last-child');

    toggleScript(host, enabled, (err, newState) => {
      if (err) {
        log('popup', `Toggle failed for ${host}: ${err.message}`);
        showBanner(formatStorageError('Toggle', err), 'error');
        return;
      }
      enabled = newState;
      led.classList.toggle('active', newState);
      statusLabel.textContent = newState ? 'ACTIVE' : 'PAUSED';
      btn.classList.toggle('toggle-active', newState);
      btn.title = newState ? 'Disable' : 'Enable';
    });
  });

  // Delete handler
  row.querySelector('.delete-script').addEventListener('click', (e) => {
    e.stopPropagation();
    showDeleteDialog(host);
  });

  return row;
}

function editScriptFromList(host) {
  currentHost = host;
  currentTabId = null;
  domainText.textContent = host;
  emptyDomain.textContent = host;
  returnView = 'scripts-list';

  loadData(host, () => {
    showEditor();
  });
}

// Single storage.get(null) builds the entire All Scripts view (was 1 + 5*N serial gets)
function loadAllScripts() {
  storageApi.get(null, (allItems) => {
    if (chrome.runtime.lastError) {
      console.error('Failed to scan storage:', chrome.runtime.lastError.message);
      showBanner(formatStorageError('Load scripts list', chrome.runtime.lastError), 'error');
      return;
    }

    const domainSet = new Set();
    for (const [key, val] of Object.entries(allItems)) {
      const match = key.match(/^(.+?)_(js|css)_chunks$/);
      if (match) {
        domainSet.add(match[1]);
      } else if (key !== 'boost_logs' && key !== THEME_STORAGE_KEY && isLegacyRecord(val)) {
        domainSet.add(key);
      }
    }
    const domains = Array.from(domainSet).sort();

    scriptsList.innerHTML = '';
    scriptsCount.textContent = `${domains.length} domain${domains.length !== 1 ? 's' : ''}`;

    if (domains.length === 0) {
      scriptsList.appendChild(scriptsEmpty);
      scriptsEmpty.style.display = 'flex';
      return;
    }

    scriptsEmpty.style.display = 'none';
    const frag = document.createDocumentFragment();

    for (const host of domains) {
      let enabled = false;
      let modified = null;
      let jsSize = 0;
      let cssSize = 0;

      if (`${host}_enabled` in allItems || `${host}_js_chunks` in allItems || `${host}_css_chunks` in allItems) {
        enabled = allItems[`${host}_enabled`] === true;
        modified = allItems[`${host}_modified`] || null;
        const jsRes = reconstructAndDecode(allItems, `${host}_js`, allItems[`${host}_js_chunks`] || 0);
        const cssRes = reconstructAndDecode(allItems, `${host}_css`, allItems[`${host}_css_chunks`] || 0);
        jsSize = jsRes.ok ? utf8ByteLength(jsRes.value) : 0;
        cssSize = cssRes.ok ? utf8ByteLength(cssRes.value) : 0;
      } else if (isLegacyRecord(allItems[host])) {
        const legacy = allItems[host];
        enabled = legacy.enabled === true;
        jsSize = typeof legacy.js === 'string' ? utf8ByteLength(legacy.js) : 0;
        cssSize = typeof legacy.css === 'string' ? utf8ByteLength(legacy.css) : 0;
      }

      frag.appendChild(createScriptRow(host, enabled, modified, jsSize, cssSize));
    }

    scriptsList.appendChild(frag);
  });
}

// Delete dialog
function showDeleteDialog(host) {
  deleteTargetHost = host;
  deleteDialogMessage.textContent = '';
  deleteDialogMessage.append('Delete script for ');
  const strong = document.createElement('strong');
  strong.textContent = host;
  deleteDialogMessage.append(strong, '?');
  deleteDialog.style.display = 'flex';
}

function hideDeleteDialog() {
  deleteTargetHost = null;
  deleteDialog.style.display = 'none';
}

deleteCancelBtn.addEventListener('click', hideDeleteDialog);

deleteConfirmBtn.addEventListener('click', () => {
  if (!deleteTargetHost) return;

  const host = deleteTargetHost;
  hideDeleteDialog();

  deleteScript(host, (err) => {
    if (err) {
      log('popup', `Delete failed for ${host}: ${err.message}`);
      showBanner(formatStorageError('Delete', err), 'error');
      return;
    }

    const row = scriptsList.querySelector(`.script-row[data-host="${CSS.escape(host)}"]`);
    if (row) {
      row.style.opacity = '0';
      row.style.transform = 'translateX(20px)';
      row.style.transition = 'opacity 0.2s ease, transform 0.2s ease';
      setTimeout(() => {
        row.remove();
        const remaining = scriptsList.querySelectorAll('.script-row').length;
        scriptsCount.textContent = `${remaining} domain${remaining !== 1 ? 's' : ''}`;
        if (remaining === 0) {
          scriptsEmpty.style.display = 'flex';
          scriptsList.appendChild(scriptsEmpty);
        }
      }, 200);
    }
  });
});

// Load data for current domain
function loadSiteData() {
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    if (chrome.runtime.lastError) {
      log('popup', `Tab query error: ${chrome.runtime.lastError.message}`);
      return;
    }
    const tab = tabs && tabs[0];

    if (!tab || !tab.url || tab.url.startsWith('chrome://') || tab.url.startsWith('chrome-extension://')) {
      domainText.textContent = 'N/A';
      emptyDomain.textContent = 'this browser page';
      emptyState.style.display = 'flex';
      createPanel.style.display = 'none';
      actionPanel.style.display = 'none';
      updateStatusLED(false, false);
      return;
    }

    currentTabId = tab.id;
    try {
      currentHost = new URL(tab.url).hostname;
    } catch (e) {
      currentHost = 'this site';
    }

    originalHost = currentHost;
    originalTabId = currentTabId;

    domainText.textContent = currentHost;
    emptyDomain.textContent = currentHost;

    loadData(currentHost, () => {
      // Data already loaded by loadData — just show the view
      landing.classList.add('active');
      editorView.classList.remove('active');
      logView.classList.remove('active');
      scriptsListView.classList.remove('active');
      toolBar.style.display = 'none';
      backBtn.style.display = 'none';
      saveBtn.style.display = 'none';
      reloadBtn.style.display = 'none';
      enableReloadBtn.style.display = 'none';
      clearBtn.style.display = 'none';
      toolbarStatus.style.display = 'none';
      currentView = 'landing';
    });
  });
}

// Load version from manifest
function loadVersion() {
  try {
    const manifest = chrome.runtime.getManifest();
    if (manifest && manifest.version) {
      versionText.textContent = 'v' + manifest.version;
    }
  } catch (e) {
    console.log('Could not load version:', e);
  }
}

loadVersion();

// Initialize theme toggle
document.querySelectorAll('.theme-option-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    updateThemeUI(btn.dataset.theme);
  });
});

// Copy any legacy chrome.storage.sync data, then load theme and page data.
// Migration must finish before the first read so old scripts stay visible.
ensureStorageMigrated().then(() => {
  loadSiteData();

  // Load saved theme or default to system (without writing back to storage on startup)
  storageApi.get(THEME_STORAGE_KEY, (res) => {
    if (chrome.runtime.lastError) {
      updateThemeUI('system', false);
      return;
    }
    const theme = (res && res[THEME_STORAGE_KEY]) || 'system';
    updateThemeUI(theme, false);
  });
});

// Keyboard shortcuts (works on desktop and iPad/mobile hardware keyboards)
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault();
    if (currentView === 'editor') {
      saveBtn.click();
    }
  }

  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'r') {
    e.preventDefault();
    if (currentView === 'editor') {
      reloadBtn.click();
    }
  }
});
