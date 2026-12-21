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

  // Shared storage layer (loaded via content_scripts): chrome.storage.local.
  const { storageApi, STORAGE_TYPE, isOrionBrowser, ensureStorageMigrated } = window.BoostStorage;

  // Send log via message to background
  function sendLog(source, message) {
    chrome.runtime.sendMessage({ type: 'log', source, message }, () => {
      // Optional: Handle response if needed
    });
    console.log(`[${source}] ${message}`); // Still log to page console
  }

  sendLog('content', `Proceeding with injection for ${hostname} (using ${STORAGE_TYPE} storage${isOrionBrowser ? ', Orion detected' : ''})`);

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
      return btoa(script); // Fallback
    }
  }

  function decodeScript(encoded) {
    if (!encoded) return '';
    try {
      const bin = atob(encoded);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      try {
        return utf8Decoder.decode(bytes);
      } catch (e) {
        return bin; // Legacy Latin-1 fallback
      }
    } catch (e) {
      console.warn('Decode failed, using raw (possible corruption):', e);
      return encoded;
    }
  }

  // Batched loadData: 1 storage.get for unconfigured/disabled/legacy hosts,
  // 2 storage.get calls total for enabled chunked hosts (was 4-6 serial calls).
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

      if (enabledKey in items) {
        const enabled = items[enabledKey] === true;
        if (!enabled) {
          callback({ js: '', css: '', enabled: false });
          return;
        }

        const jsCount = items[jsCountKey] || 0;
        const cssCount = items[cssCountKey] || 0;
        const chunkKeys = [];
        for (let i = 0; i < jsCount; i++) chunkKeys.push(`${host}_js_${i}`);
        for (let i = 0; i < cssCount; i++) chunkKeys.push(`${host}_css_${i}`);

        if (chunkKeys.length === 0) {
          callback({ js: '', css: '', enabled: true });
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

          let encodedJs = '';
          for (let i = 0; i < jsCount; i++) {
            const chunk = chunks[`${host}_js_${i}`];
            if (chunk) encodedJs += chunk;
            else sendLog('content', `LOAD WARNING: Missing chunk ${host}_js_${i}`);
          }

          let encodedCss = '';
          for (let i = 0; i < cssCount; i++) {
            const chunk = chunks[`${host}_css_${i}`];
            if (chunk) encodedCss += chunk;
            else sendLog('content', `LOAD WARNING: Missing chunk ${host}_css_${i}`);
          }

          callback({
            js: decodeScript(encodedJs),
            css: decodeScript(encodedCss),
            enabled: true
          });
        });
        return;
      }

      if (items[host] && typeof items[host] === 'object') {
        // Old single-key format: migrate to chunked + encoded
        const oldData = items[host];
        sendLog('content', `Old format found, migrating to chunks + base64 for ${host}`);
        const encodedJs = encodeScript(oldData.js || '');
        const encodedCss = encodeScript(oldData.css || '');
        const sets = {};
        sets[enabledKey] = oldData.enabled === true;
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
            callback(oldData);
            return;
          }
          storageApi.remove(host, () => {
            if (chrome.runtime.lastError) {
              sendLog('content', `MIGRATION WARNING: Failed to remove old format for ${host}: ${chrome.runtime.lastError.message}`);
            }
            sendLog('content', `Migration complete for ${host}`);
            callback(oldData);
          });
        });
        return;
      }

      callback({ js: '', css: '', enabled: false });
    });
  }

  // Load and inject (exact old approach)
  ensureStorageMigrated().then(() => {
    loadData(hostname, (data) => {
      sendLog('content', `Data loaded for ${hostname}`);
      if (!data.enabled) return;
      const jsCode = data.js || '';
      const cssCode = data.css || '';
      if (!jsCode.trim() && !cssCode.trim()) return;

      const head = document.head || document.documentElement;
      let injected = false;

      if (cssCode.trim()) {
        const style = document.createElement('style');
        style.dataset.boost = 'css';
        style.textContent = cssCode;
        head.appendChild(style);
        sendLog('content', `CSS injected on ${hostname}`);
        injected = true;
      }

      if (jsCode.trim()) {
        // Inline <script> is blocked by strict page CSP (nonce, no 'unsafe-inline').
        // Try a blob: URL first (allowed by many strict CSPs), fall back to inline.
        const script = document.createElement('script');
        const url = URL.createObjectURL(new Blob([jsCode], { type: 'text/javascript' }));
        script.dataset.boost = 'js';
        script.src = url;
        script.onload = () => {
          try { URL.revokeObjectURL(url); } catch (e) {}
          sendLog('content', `JS injected via blob URL on ${hostname}`);
        };
        script.onerror = () => {
          try { URL.revokeObjectURL(url); } catch (e) {}
          script.remove();
          const inline = document.createElement('script');
          inline.dataset.boost = 'js';
          inline.textContent = jsCode;
          head.appendChild(inline);
          sendLog('content', `Blob JS blocked by CSP, fell back to inline on ${hostname}`);
        };
        head.appendChild(script);
        injected = true;
      }

      if (injected) {
        sendLog('content', `JS and CSS injected successfully on ${hostname}`);
      }
    });
  });
})();