"use strict";

importScripts('storage.js');

// boostdev bridge: agent-tooling relay (tools/boostdev/). Dormant in normal
// installs — it activates only when the locally generated bridge-config.json
// exists (git-ignored, excluded from release zips).
importScripts('bridge.js');

const isMobileDevice = /Android|iPhone|iPad|iPod|Macintosh.*(iPhone|iPad)/i.test(navigator.userAgent);

// Shared storage layer: chrome.storage.local for every browser (see storage.js).
const { isOrionBrowser, storageApi, STORAGE_TYPE, ensureStorageMigrated } = self.BoostStorage;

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

// Strict base64 decoder: returns { ok, value, error } so corrupt data never executes as code.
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
    return { ok: true, value: bin }; // Backward-compatible Latin-1 btoa fallback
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

// --- JS injection strategies -------------------------------------------------
// Page CSP does not apply to code Chrome compiles for us (content scripts,
// chrome.scripting, userScripts). It DOES apply to <script> elements we create
// in the page, so an inline script tag is refused silently on strict-CSP sites
// (e.g. threads.com: script-src has a nonce, no 'unsafe-inline'). We therefore
// try, in order: userScripts API (CSP-exempt), blob: URL script (allowed by many
// strict CSPs, including threads.com), then the legacy inline <script> tag.

// Detect environments where iPadOS Desktop-mode UA spoofs Macintosh so content.js
// may also run (non-Chrome WebKit on Macintosh). Desktop Chrome/Edge never match.
const mayOverlapContentScript = isOrionBrowser ||
  (!navigator.userAgent.includes('Chrome') && /Macintosh/i.test(navigator.userAgent));

async function claimBackgroundOwnership(target) {
  try {
    const [res] = await chrome.scripting.executeScript({
      target,
      world: 'ISOLATED',
      func: function() {
        const root = document.documentElement;
        if (!root) return true;
        if (root.dataset.boostOwner === 'content' || root.dataset.boostInjected === '1') {
          return false;
        }
        root.dataset.boostOwner = 'background';
        return true;
      }
    });
    return res?.result !== false;
  } catch (e) {
    return true;
  }
}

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
      func: function(code) {
        return new Promise((resolve) => {
          const root = document.documentElement;
          if (root && root.dataset.boostJs === "1") {
            resolve("already");
            return;
          }
          const parent = document.head || root;
          if (!parent) {
            resolve(false);
            return;
          }
          let url = null;
          const script = document.createElement("script");
          let settled = false;
          let timer = null;
          const finish = (ok) => {
            if (settled) return;
            settled = true;
            if (timer !== null) {
              clearTimeout(timer);
              timer = null;
            }
            script.onload = null;
            script.onerror = null;
            if (url) {
              try { URL.revokeObjectURL(url); } catch (e) {}
              url = null;
            }
            if (ok) {
              if (root) root.dataset.boostJs = "1";
            } else {
              try { script.remove(); } catch (e) {}
            }
            resolve(ok);
          };
          try {
            url = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
            script.dataset.boost = "js";
            script.onload = () => finish(true);
            script.onerror = () => finish(false);
            script.src = url;
            timer = setTimeout(() => finish(false), 5000);
            parent.appendChild(script);
          } catch (e) {
            finish(false);
          }
        });
      },
      args: [jsCode]
    });
    if (res?.result === true || res?.result === "already") {
      if (res.result === true) {
        styledLog(`%cBoost ✅ JS injected via blob URL on ${hostname}`, 'color: #0d6efd; font-weight: bold;');
      }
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
    const [res] = await chrome.scripting.executeScript({
      target,
      world: "MAIN",
      func: function(code, host) {
        const root = document.documentElement;
        if (root && root.dataset.boostJs === "1") return "already";
        const parent = document.head || root;
        if (!parent) return false;
        const script = document.createElement("script");
        script.textContent = code;
        script.dataset.boost = "js";
        parent.appendChild(script);
        if (root) root.dataset.boostJs = "1";
        console.log(`%cBoost ⚠️ JS injected via inline <script> on ${host} (blocked silently if the page CSP forbids 'unsafe-inline')`, 'color: #b58900; font-weight: bold;');
        return true;
      },
      args: [jsCode, hostname]
    });
    if (res?.result === true) {
      styledLog(`%cBoost ⚠️ JS injected via inline <script> fallback on ${hostname}`, 'color: #b58900; font-weight: bold;');
      return true;
    }
    return res?.result === "already";
  } catch (e) {
    log('background', `Inline injection error on ${hostname}: ${e?.message || e}`);
    return false;
  }
}

async function injectBoost(tabId, frameId, jsCode = '', cssCode = '', hostname = 'unknown') {
  const target = { tabId, frameIds: [frameId] };
  const tasks = [];
  let hadError = false;

  if (cssCode.trim()) {
    // chrome.scripting.insertCSS is CSP-exempt.
    tasks.push(
      chrome.scripting.insertCSS({ target, css: cssCode })
        .then(() => styledLog(`%cBoost ✅ CSS injected (full CSP bypass) on ${hostname}`, 'color: #0d6efd; font-weight: bold;'))
        .catch(err => {
          hadError = true;
          console.error(`%cBoost ❌ CSS injection failed on ${hostname}`, 'color: red;', err);
          log('background', `CSS injection failed on ${hostname}: ${err?.message || err}`);
        })
    );
  }

  if (jsCode.trim()) {
    tasks.push((async () => {
      if (await tryUserScriptsInject(target, jsCode, hostname)) return;
      if (await tryBlobInject(target, jsCode, hostname)) return;
      if (await tryInlineInject(target, jsCode, hostname)) return;
      hadError = true;
      styledLog(`%cBoost ❌ JS injection failed on ${hostname}`, 'color: red; font-weight: bold;');
    })());
  }

  await Promise.all(tasks);
  if (!hadError) {
    styledLog(`%cBoost 🚀 Injection complete on ${hostname}`, 'background: #0d6efd; color: white; font-weight: bold; padding: 5px 10px; border-radius: 6px;');
  }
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
      return { configured: true, enabled: false, jsCode: '', cssCode: '', errors: [] };
    }

    const rawJsCount = meta[jsCountKey];
    const rawCssCount = meta[cssCountKey];
    const jsCount = rawJsCount === undefined ? 0 : rawJsCount;
    const cssCount = rawCssCount === undefined ? 0 : rawCssCount;

    const chunkKeys = [];
    const jsCountValid = Number.isInteger(jsCount) && jsCount >= 0;
    const cssCountValid = Number.isInteger(cssCount) && cssCount >= 0;
    if (jsCountValid) {
      for (let i = 0; i < jsCount; i++) chunkKeys.push(`${hostname}_js_${i}`);
    }
    if (cssCountValid) {
      for (let i = 0; i < cssCount; i++) chunkKeys.push(`${hostname}_css_${i}`);
    }

    const chunks = chunkKeys.length > 0 ? await storageApi.get(chunkKeys) : {};

    const jsRes = reconstructAndDecode(chunks, `${hostname}_js`, jsCount);
    const cssRes = reconstructAndDecode(chunks, `${hostname}_css`, cssCount);

    // If chunked data is incomplete (e.g. interrupted migration) and intact legacy data still exists,
    // fall back to legacy data instead of skipping injection or running truncated code.
    const oldData = meta[hostname];
    if ((!jsRes.ok || !cssRes.ok) && oldData && typeof oldData === 'object' && !Array.isArray(oldData)) {
      if (!oldData.enabled) {
        return { configured: true, enabled: false, jsCode: '', cssCode: '', errors: [] };
      }
      return {
        configured: true,
        enabled: true,
        jsCode: typeof oldData.js === 'string' ? oldData.js : '',
        cssCode: typeof oldData.css === 'string' ? oldData.css : '',
        errors: []
      };
    }

    const errors = [];
    if (!jsRes.ok) errors.push(`JS ${jsRes.error}`);
    if (!cssRes.ok) errors.push(`CSS ${cssRes.error}`);

    return {
      configured: true,
      enabled: true,
      jsCode: jsRes.ok ? jsRes.value : '',
      cssCode: cssRes.ok ? cssRes.value : '',
      errors
    };
  }

  const oldData = meta[hostname];
  if (oldData && typeof oldData === 'object') {
    if (!oldData.enabled) {
      return { configured: true, enabled: false, jsCode: '', cssCode: '', errors: [] };
    }
    return {
      configured: true,
      enabled: true,
      jsCode: typeof oldData.js === 'string' ? oldData.js : '',
      cssCode: typeof oldData.css === 'string' ? oldData.css : '',
      errors: []
    };
  }

  return { configured: false, enabled: false, jsCode: '', cssCode: '', errors: [] };
}

// Track latest navigation per tab and already-injected documents to prevent races / double-inject
const latestNavByTab = new Map();
const injectedDocs = new Set();
const MAX_INJECTED_DOCS = 500;
let navSeqCounter = 0;

function recordInjectedDoc(docKey) {
  if (injectedDocs.has(docKey)) return false;
  injectedDocs.add(docKey);
  if (injectedDocs.size > MAX_INJECTED_DOCS) {
    const oldest = injectedDocs.values().next().value;
    injectedDocs.delete(oldest);
  }
  return true;
}

if (chrome.tabs && chrome.tabs.onRemoved) {
  chrome.tabs.onRemoved.addListener((tabId) => {
    latestNavByTab.delete(tabId);
  });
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

  const docKey = details.documentId || `${details.tabId}:${details.frameId}:${details.timeStamp}`;
  if (!recordInjectedDoc(docKey)) return;

  const navSeq = ++navSeqCounter;
  latestNavByTab.set(details.tabId, navSeq);

  // Make sure legacy sync data has been copied into local before reading.
  await ensureStorageMigrated();

  // Abort if tab navigated again while migration was in flight
  if (latestNavByTab.get(details.tabId) !== navSeq) return;

  let data;
  try {
    data = await loadHostForInjection(hostname);
  } catch (e) {
    log('background', `LOAD ERROR for ${hostname}: ${e?.message || e}`);
    return;
  }

  // Abort if tab navigated again while storage read was in flight
  if (latestNavByTab.get(details.tabId) !== navSeq) return;

  if (!data.configured) return;

  if (data.errors && data.errors.length > 0) {
    log('background', `CORRUPT DATA for ${hostname} (${data.errors.join('; ')}) — skipping corrupt component(s)`);
  }

  if (!data.enabled || (!data.jsCode.trim() && !data.cssCode.trim())) {
    log('background', `Skipping injection: disabled, empty, or corrupt for ${hostname}`);
    return;
  }

  if (mayOverlapContentScript) {
    const claimed = await claimBackgroundOwnership({ tabId: details.tabId, frameIds: [details.frameId] });
    if (!claimed || latestNavByTab.get(details.tabId) !== navSeq) {
      log('background', `Skipping injection on ${hostname}: already handled by content script`);
      return;
    }
  }

  log('background', `Loaded for ${hostname}: JS ${data.jsCode.length}, CSS ${data.cssCode.length} chars`);
  await injectBoost(details.tabId, details.frameId, data.jsCode, data.cssCode, hostname);
});