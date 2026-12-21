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

// Centralized log function
async function log(source, message) {
  try {
    const { boost_logs: logs = [] } = await chrome.storage.local.get('boost_logs');
    logs.push({ timestamp: new Date().toISOString(), source, message });
    if (logs.length > MAX_LOGS) logs.shift();
    await chrome.storage.local.set({ boost_logs: logs });
  } catch (e) {
    console.error(`Background log failed: ${e}`);
  }
}

// Helper for styled console logs while capturing plain message
function styledLog(...args) {
  console.log(...args); // Preserve original styled output
  const message = args.slice(1).join(' '); // Strip style arg
  log('background', message);
}

// Helpers for base64 encoding/decoding to avoid escaping issues
function decodeScript(encoded) {
  try {
    return decodeURIComponent(escape(atob(encoded)));
  } catch (e) {
    console.warn('Decode failed, using raw (possible corruption):', e);
    try {
      return atob(encoded);
    } catch (e2) {
      console.error('Raw decode failed:', e2);
      return encoded; // Ultimate fallback
    }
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

async function loadCode(baseKey) {
  const countKey = `${baseKey}_chunks`;
  const { [countKey]: count = 0 } = await storageApi.get(countKey);

  if (chrome.runtime.lastError) {
    const errorMsg = chrome.runtime.lastError.message;
    log('background', `LOAD ERROR for ${countKey}: ${errorMsg}`);
    console.error('Boost background load error:', errorMsg);
    return '';
  }

  if (count === 0) return '';

  const keys = Array.from({ length: count }, (_, i) => `${baseKey}_${i}`);
  const chunks = await storageApi.get(keys);

  if (chrome.runtime.lastError) {
    const errorMsg = chrome.runtime.lastError.message;
    log('background', `LOAD ERROR for ${baseKey} chunks: ${errorMsg}`);
    console.error('Boost background load error:', errorMsg);
    return '';
  }

  let encoded = keys.reduce((acc, key) => acc + (chunks[key] ?? ''), '');
  const decoded = decodeScript(encoded);
  log('background', `LOAD: Decoded ${baseKey} (${decoded.length} chars) from ${count} chunks`);
  return decoded;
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

  log('background', `Injection check for ${hostname} (enabled key: ${hostname}_enabled)`);

  // Make sure legacy sync data has been copied into local before reading.
  await ensureStorageMigrated();

  const enabledKey = `${hostname}_enabled`;
  const enabledRes = await storageApi.get(enabledKey);

  if (chrome.runtime.lastError) {
    log('background', `LOAD ERROR for ${enabledKey}: ${chrome.runtime.lastError.message}`);
    return;
  }

  let jsCode = '';
  let cssCode = '';
  let enabled = false;

  if (enabledKey in enabledRes) {
    // New chunked format
    enabled = enabledRes[enabledKey] === true;

    if (enabled) {
      jsCode = await loadCode(`${hostname}_js`);
      cssCode = await loadCode(`${hostname}_css`);
      log('background', `Loaded enabled chunks: JS ${jsCode.length}, CSS ${cssCode.length} chars`);
    }
  } else {
    // Fallback to old single-object format
    const oldRes = await storageApi.get([hostname]);

    if (chrome.runtime.lastError) {
      log('background', `LOAD ERROR for old format ${hostname}: ${chrome.runtime.lastError.message}`);
    } else {
      const oldData = oldRes[hostname];

      if (oldData?.enabled) {
        enabled = true;
        jsCode = oldData.js || '';
        cssCode = oldData.css || '';
        log('background', `Loaded old format: JS ${jsCode.length}, CSS ${cssCode.length} chars`);
      }
    }
  }

  if (!enabled || (!jsCode.trim() && !cssCode.trim())) {
    log('background', `Skipping injection: disabled or empty for ${hostname}`);
    return;
  }

  await injectBoost(details.tabId, details.frameId, jsCode, cssCode, hostname);
});