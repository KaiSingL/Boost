"use strict";
(() => {
  // Skip non-HTTP/HTTPS
  if (!['http:', 'https:'].includes(location.protocol)) return;
  const hostname = location.hostname;
  if (!hostname) return;

  // Mobile detection (full check since in page context)
  const isMobileDevice = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) ||
                         (/Macintosh/i.test(navigator.userAgent) && 'ontouchend' in document);
  if (!isMobileDevice) return;

  // Prevent double-injection if background script already claimed this document (e.g. iPadOS)
  const docRoot = document.documentElement;
  if (docRoot) {
    if (docRoot.dataset.boostOwner === 'background' || docRoot.dataset.boostOwner === 'content') {
      return;
    }
    docRoot.dataset.boostOwner = 'content';
  }

  // Shared storage layer (loaded via content_scripts): chrome.storage.local.
  const { storageApi, STORAGE_TYPE, isOrionBrowser, ensureStorageMigrated } = window.BoostStorage;

  // Send log via message to background (always read lastError to avoid unchecked console noise)
  function sendLog(source, message) {
    try {
      chrome.runtime.sendMessage({ type: 'log', source, message }, () => {
        void chrome.runtime.lastError;
      });
    } catch (e) {}
    console.log(`[${source}] ${message}`);
  }

  const utf8Encoder = new TextEncoder();
  const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

  // Helpers for base64 encoding/decoding to avoid escaping issues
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

  function migrateLegacy(host, oldData, callback) {
    const enabledKey = `${host}_enabled`;
    sendLog('content', `Migrating legacy format to chunks + base64 for ${host}`);
    const js = typeof oldData.js === 'string' ? oldData.js : '';
    const css = typeof oldData.css === 'string' ? oldData.css : '';
    const enabled = oldData.enabled === true;

    const encodedJs = encodeScript(js);
    const encodedCss = encodeScript(css);
    const sets = {};
    sets[enabledKey] = enabled;
    sets[`${host}_modified`] = new Date().toISOString();
    const CHUNK_SIZE = 7000;
    function chunkAndSet(baseKey, value) {
      if (value.length === 0) {
        sets[`${baseKey}_chunks`] = 0;
        return;
      }
      let n = 0;
      for (let i = 0; i < value.length; i += CHUNK_SIZE) {
        sets[`${baseKey}_${n++}`] = value.substring(i, i + CHUNK_SIZE);
      }
      sets[`${baseKey}_chunks`] = n;
    }
    chunkAndSet(`${host}_js`, encodedJs);
    chunkAndSet(`${host}_css`, encodedCss);

    storageApi.set(sets, () => {
      if (chrome.runtime.lastError) {
        sendLog('content', `MIGRATION ERROR for ${host}: ${chrome.runtime.lastError.message}`);
        callback({ js, css, enabled });
        return;
      }
      storageApi.remove(host, () => {
        if (chrome.runtime.lastError) {
          sendLog('content', `MIGRATION WARNING: Failed to remove old format for ${host}: ${chrome.runtime.lastError.message}`);
        } else {
          sendLog('content', `Migration complete for ${host}`);
        }
        callback({ js, css, enabled });
      });
    });
  }

  // Batched loadData with idempotent migration & strict chunk validation
  function loadData(host, callback) {
    const enabledKey = `${host}_enabled`;
    const jsCountKey = `${host}_js_chunks`;
    const cssCountKey = `${host}_css_chunks`;

    storageApi.get([host, enabledKey, jsCountKey, cssCountKey], items => {
      if (chrome.runtime.lastError) {
        const errorMsg = chrome.runtime.lastError.message;
        sendLog('content', `LOAD ERROR for ${host}: ${errorMsg}`);
        console.error('Boost content load error:', errorMsg);
        callback({ js: '', css: '', enabled: false });
        return;
      }

      const legacyData = isLegacyRecord(items[host]) ? items[host] : null;

      if (enabledKey in items) {
        const enabled = items[enabledKey] === true;
        if (!enabled) {
          // If a stale legacy key was left behind by a mid-migration close, clean it up safely
          if (legacyData) {
            storageApi.remove(host, () => { void chrome.runtime.lastError; });
          }
          callback({ js: '', css: '', enabled: false });
          return;
        }

        const jsCount = items[jsCountKey] === undefined ? 0 : items[jsCountKey];
        const cssCount = items[cssCountKey] === undefined ? 0 : items[cssCountKey];
        const chunkKeys = [];
        if (Number.isInteger(jsCount) && jsCount > 0) {
          for (let i = 0; i < jsCount; i++) chunkKeys.push(`${host}_js_${i}`);
        }
        if (Number.isInteger(cssCount) && cssCount > 0) {
          for (let i = 0; i < cssCount; i++) chunkKeys.push(`${host}_css_${i}`);
        }

        const finishChunked = (chunks) => {
          const jsRes = reconstructAndDecode(chunks, `${host}_js`, jsCount);
          const cssRes = reconstructAndDecode(chunks, `${host}_css`, cssCount);

          if ((!jsRes.ok || !cssRes.ok) && legacyData) {
            // Recover from incomplete migration using intact legacy record
            migrateLegacy(host, legacyData, callback);
            return;
          }

          if (legacyData) {
            // Chunked data is intact; finish removing leftover legacy key
            storageApi.remove(host, () => { void chrome.runtime.lastError; });
          }

          if (!jsRes.ok) {
            sendLog('content', `CORRUPT DATA for ${host} JS (${jsRes.error}) — skipping JS injection`);
          }
          if (!cssRes.ok) {
            sendLog('content', `CORRUPT DATA for ${host} CSS (${cssRes.error}) — skipping CSS injection`);
          }

          callback({
            js: jsRes.ok ? jsRes.value : '',
            css: cssRes.ok ? cssRes.value : '',
            enabled: true
          });
        };

        if (chunkKeys.length === 0) {
          finishChunked({});
          return;
        }

        storageApi.get(chunkKeys, chunks => {
          if (chrome.runtime.lastError) {
            const errorMsg = chrome.runtime.lastError.message;
            sendLog('content', `LOAD ERROR for ${host} chunks: ${errorMsg}`);
            console.error('Boost content load error:', errorMsg);
            callback({ js: '', css: '', enabled: false });
            return;
          }
          finishChunked(chunks);
        });
        return;
      }

      if (legacyData) {
        migrateLegacy(host, legacyData, callback);
        return;
      }

      callback({ js: '', css: '', enabled: false });
    });
  }

  function injectNow(jsCode, cssCode) {
    const root = document.documentElement;
    const parent = document.head || root;
    if (!parent) {
      document.addEventListener('DOMContentLoaded', () => injectNow(jsCode, cssCode), { once: true });
      return;
    }

    if (cssCode.trim() && (!root || root.dataset.boostCss !== '1')) {
      const style = document.createElement('style');
      style.dataset.boost = 'css';
      style.textContent = cssCode;
      parent.appendChild(style);
      if (root) root.dataset.boostCss = '1';
      sendLog('content', `CSS injected on ${hostname} (${STORAGE_TYPE}${isOrionBrowser ? ', Orion' : ''})`);
    }

    if (jsCode.trim() && (!root || root.dataset.boostJs !== '1')) {
      // Inline <script> is blocked by strict page CSP (nonce, no 'unsafe-inline').
      // Try a blob: URL first (allowed by many strict CSPs), fall back to inline.
      let url = null;
      const script = document.createElement('script');
      let settled = false;
      let timer = null;

      const cleanup = () => {
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        script.onload = null;
        script.onerror = null;
        window.removeEventListener('pagehide', onPageHide);
        if (url) {
          try { URL.revokeObjectURL(url); } catch (e) {}
          url = null;
        }
      };

      const onPageHide = () => {
        if (!settled) {
          settled = true;
          cleanup();
        }
      };

      const fallbackToInline = (reason) => {
        if (settled) return;
        settled = true;
        cleanup();
        try { script.remove(); } catch (e) {}
        if (root && root.dataset.boostJs === '1') return;
        const targetParent = document.head || document.documentElement;
        if (!targetParent) return;
        const inline = document.createElement('script');
        inline.dataset.boost = 'js';
        inline.textContent = jsCode;
        targetParent.appendChild(inline);
        if (root) root.dataset.boostJs = '1';
        sendLog('content', `Blob JS ${reason}, fell back to inline on ${hostname}`);
      };

      try {
        url = URL.createObjectURL(new Blob([jsCode], { type: 'text/javascript' }));
        script.dataset.boost = 'js';
        script.src = url;
        script.onload = () => {
          if (settled) return;
          settled = true;
          cleanup();
          if (root) root.dataset.boostJs = '1';
          sendLog('content', `JS injected via blob URL on ${hostname}`);
        };
        script.onerror = () => fallbackToInline('blocked by CSP');
        window.addEventListener('pagehide', onPageHide, { once: true });
        timer = setTimeout(() => fallbackToInline('timed out'), 5000);
        parent.appendChild(script);
      } catch (e) {
        fallbackToInline(`failed (${e.message || e})`);
      }
    }
  }

  // Ensure any legacy sync data has migrated into local before loading & injecting
  ensureStorageMigrated().then(() => {
    loadData(hostname, (data) => {
      if (!data.enabled) return;
      const jsCode = data.js || '';
      const cssCode = data.css || '';
      if (!jsCode.trim() && !cssCode.trim()) return;
      injectNow(jsCode, cssCode);
    });
  });
})();