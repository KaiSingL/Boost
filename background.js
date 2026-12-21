"use strict";

importScripts('storage.js');

const isMobileDevice = /Android|iPhone|iPad|iPod|Macintosh.*(iPhone|iPad)/i.test(navigator.userAgent);

// Shared storage layer: chrome.storage.local for every browser (see storage.js).
const { storageApi, STORAGE_TYPE, ensureStorageMigrated } = self.BoostStorage;

console.log(`Boost background: Using ${STORAGE_TYPE} storage`);

// Migrate legacy chrome.storage.sync data on install/update and browser startup.
chrome.runtime.onInstalled.addListener(() => {
  ensureStorageMigrated().then((migrated) => {
    if (migrated) log('background', 'Migrated legacy sync storage to local storage');
  });
});

chrome.runtime.onStartup.addListener(() => {
  ensureStorageMigrated();
});

const MAX_LOGS = 500;
const LOG_FLUSH_DELAY_MS = 150;
const LOG_BATCH_LIMIT = 25;

let pendingLogs = [];
let logFlushTimer = null;
let logFlushChain = Promise.resolve();

function flushLogs() {
  if (logFlushTimer !== null) {
    clearTimeout(logFlushTimer);
    logFlushTimer = null;
  }
  if (pendingLogs.length === 0) return logFlushChain;

  const batch = pendingLogs;
  pendingLogs = [];

  // Serialize storage read-modify-write flushes so rapid logs never overwrite each other
  logFlushChain = logFlushChain.then(async () => {
    try {
      const { boost_logs: logs = [] } = await chrome.storage.local.get('boost_logs');
      logs.push(...batch);
      const trimmed = logs.length > MAX_LOGS ? logs.slice(-MAX_LOGS) : logs;
      await chrome.storage.local.set({ boost_logs: trimmed });
    } catch (e) {
      console.error(`Background log flush failed: ${e}`);
    }
  });

  return logFlushChain;
}

// Centralized log function (batched + serialized to avoid write amplification and lost logs)
function log(source, message) {
  pendingLogs.push({ timestamp: new Date().toISOString(), source, message });
  if (pendingLogs.length >= LOG_BATCH_LIMIT) {
    return flushLogs();
  }
  if (logFlushTimer === null) {
    logFlushTimer = setTimeout(() => {
      flushLogs();
    }, LOG_FLUSH_DELAY_MS);
  }
  return logFlushChain;
}

// Helper for styled console logs while capturing plain message
function styledLog(...args) {
  console.log(...args); // Preserve original styled output
  const message = args.slice(1).join(' '); // Strip style arg
  log('background', message);
}

const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

// Helpers for base64 encoding/decoding to avoid escaping issues
function decodeScript(encoded) {
  if (!encoded) return '';
  try {
    const bin = atob(encoded);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    try {
      return utf8Decoder.decode(bytes);
    } catch (e) {
      return bin; // Legacy Latin-1 btoa fallback
    }
  } catch (e) {
    console.warn('Decode failed, using raw (possible corruption):', e);
    return encoded;
  }
}

// --- JS injection strategies -------------------------------------------------
// Page CSP does not apply to code Chrome compiles for us (content scripts,
// chrome.scripting, userScripts). It DOES apply to <script> elements we create
// in the page, so an inline script tag is refused silently on strict-CSP sites
// (e.g. threads.com: script-src has a nonce, no 'unsafe-inline'). We therefore
// try, in order: userScripts API (CSP-exempt), blob: URL script (allowed by many
// strict CSPs, including threads.com), then the legacy inline <script> tag.

async function userScriptsReady() {
  if (!chrome.userScripts) return false;
  try {
    // Throws when the "userScripts" permission or the Allow User Scripts toggle is missing.
    await chrome.userScripts.getScripts();
    return true;
  } catch (e) {
    return false;
  }
}

async function tryUserScriptsInject(target, jsCode, hostname) {
  if (typeof chrome.userScripts?.execute !== 'function') return false;
  if (!(await userScriptsReady())) return false;
  try {
    const results = await chrome.userScripts.execute({
      target,
      world: "MAIN",
      injectImmediately: true,
      js: [{ code: jsCode }]
    });
    const failure = (results || []).find(r => r && r.error);
    if (failure) throw new Error(failure.error);
    styledLog(`%cBoost ✅ JS injected via userScripts on ${hostname}`, 'color: #0d6efd; font-weight: bold;');
    return true;
  } catch (e) {
    log('background', `userScripts injection failed on ${hostname}: ${e?.message || e}`);
    return false;
  }
}

async function tryBlobInject(target, jsCode, hostname) {
  try {
    const [res] = await chrome.scripting.executeScript({
      target,
      world: "MAIN",
      func: function(code, host) {
        return new Promise((resolve) => {
          const script = document.createElement("script");
          const url = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
          let settled = false;
          const finish = (ok) => {
            if (settled) return;
            settled = true;
            try { URL.revokeObjectURL(url); } catch (e) {}
            resolve(ok);
          };
          script.dataset.boost = "js";
          script.onload = () => finish(true);
          script.onerror = () => finish(false);
          script.src = url;
          (document.head || document.documentElement).appendChild(script);
          setTimeout(() => finish(false), 5000);
        });
      },
      args: [jsCode, hostname]
    });
    if (res?.result === true) {
      styledLog(`%cBoost ✅ JS injected via blob URL on ${hostname}`, 'color: #0d6efd; font-weight: bold;');
      return true;
    }
    log('background', `Blob URL injection blocked by CSP on ${hostname}, trying inline fallback`);
    return false;
  } catch (e) {
    log('background', `Blob injection error on ${hostname}: ${e?.message || e}`);
    return false;
  }
}

async function tryInlineInject(target, jsCode, hostname) {
  try {
    await chrome.scripting.executeScript({
      target,
      world: "MAIN",
      func: function(code, host) {
        const script = document.createElement("script");
        script.textContent = code;
        script.dataset.boost = "js";
        (document.head || document.documentElement).appendChild(script);
        console.log(`%cBoost ⚠️ JS injected via inline <script> on ${host} (blocked silently if the page CSP forbids 'unsafe-inline')`, 'color: #b58900; font-weight: bold;');
      },
      args: [jsCode, hostname]
    });
    return true;
  } catch (e) {
    log('background', `Inline injection error on ${hostname}: ${e?.message || e}`);
    return false;
  }
}

async function injectBoost(tabId, frameId, jsCode = '', cssCode = '', hostname = 'unknown') {
  const target = { tabId, frameIds: [frameId] };
  const tasks = [];

  if (cssCode.trim()) {
    // chrome.scripting.insertCSS is CSP-exempt.
    tasks.push(
      chrome.scripting.insertCSS({ target, css: cssCode })
        .then(() => styledLog(`%cBoost ✅ CSS injected (full CSP bypass) on ${hostname}`, 'color: #0d6efd; font-weight: bold;'))
        .catch(err => console.error(`%cBoost ❌ CSS injection failed on ${hostname}`, 'color: red;', err))
    );
  }

  if (jsCode.trim()) {
    tasks.push((async () => {
      if (await tryUserScriptsInject(target, jsCode, hostname)) return;
      if (await tryBlobInject(target, jsCode, hostname)) return;
      if (await tryInlineInject(target, jsCode, hostname)) return;
      styledLog(`%cBoost ❌ JS injection failed on ${hostname}`, 'color: red; font-weight: bold;');
    })());
  }

  await Promise.all(tasks);
  styledLog(`%cBoost 🚀 Injection complete on ${hostname}`, 'background: #0d6efd; color: white; font-weight: bold; padding: 5px 10px; border-radius: 6px;');
}

// Batched host loader: 1 storage.get for unconfigured/disabled/legacy hosts,
// 2 storage.get calls total for configured chunked hosts (was 2-5 serial calls).
async function loadHostForInjection(hostname) {
  const enabledKey = `${hostname}_enabled`;
  const jsCountKey = `${hostname}_js_chunks`;
  const cssCountKey = `${hostname}_css_chunks`;

  const meta = await storageApi.get([hostname, enabledKey, jsCountKey, cssCountKey]);

  if (enabledKey in meta) {
    if (meta[enabledKey] !== true) {
      return { configured: true, enabled: false, jsCode: '', cssCode: '' };
    }

    const jsCount = meta[jsCountKey] || 0;
    const cssCount = meta[cssCountKey] || 0;
    const chunkKeys = [];
    for (let i = 0; i < jsCount; i++) chunkKeys.push(`${hostname}_js_${i}`);
    for (let i = 0; i < cssCount; i++) chunkKeys.push(`${hostname}_css_${i}`);

    if (chunkKeys.length === 0) {
      return { configured: true, enabled: true, jsCode: '', cssCode: '' };
    }

    const chunks = await storageApi.get(chunkKeys);

    let jsEncoded = '';
    for (let i = 0; i < jsCount; i++) jsEncoded += chunks[`${hostname}_js_${i}`] ?? '';
    let cssEncoded = '';
    for (let i = 0; i < cssCount; i++) cssEncoded += chunks[`${hostname}_css_${i}`] ?? '';

    const jsCode = decodeScript(jsEncoded);
    const cssCode = decodeScript(cssEncoded);
    return { configured: true, enabled: true, jsCode, cssCode };
  }

  const oldData = meta[hostname];
  if (oldData && typeof oldData === 'object') {
    if (!oldData.enabled) {
      return { configured: true, enabled: false, jsCode: '', cssCode: '' };
    }
    return {
      configured: true,
      enabled: true,
      jsCode: oldData.js || '',
      cssCode: oldData.css || ''
    };
  }

  return { configured: false, enabled: false, jsCode: '', cssCode: '' };
}

// Listen for log messages from content.js
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.type === 'log') {
    log(request.source, request.message);
    sendResponse({ success: true });
  }
  return true; // Keep message channel open for async
});

chrome.webNavigation.onCommitted.addListener(async (details) => {
  if (details.frameId !== 0) return;
  if (!details.url?.startsWith('http')) return;
  if (isMobileDevice) return;

  let hostname;
  try {
    hostname = new URL(details.url).hostname;
  } catch (e) {
    return;
  }

  // Make sure legacy sync data has been copied into local before reading.
  await ensureStorageMigrated();

  let data;
  try {
    data = await loadHostForInjection(hostname);
  } catch (e) {
    log('background', `LOAD ERROR for ${hostname}: ${e?.message || e}`);
    return;
  }

  if (!data.configured) return;

  if (!data.enabled || (!data.jsCode.trim() && !data.cssCode.trim())) {
    log('background', `Skipping injection: disabled or empty for ${hostname}`);
    return;
  }

  log('background', `Loaded for ${hostname}: JS ${data.jsCode.length}, CSS ${data.cssCode.length} chars`);
  await injectBoost(details.tabId, details.frameId, data.jsCode, data.cssCode, hostname);
});