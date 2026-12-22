/* Boost-module-isolation: each module below is wrapped in try/catch; failures go to window.__tcoDiag. */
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

/* ===== app/net-tap.js ===== */
try {
(() => {
  'use strict';

  if (window.__tcoNetTapInstalled) return;
  window.__tcoNetTapInstalled = true;

  const SOURCE_TAG = 'tco-net-tap';
  const READY_TAG = 'tco-net-tap-ready';
  const MAX_BUFFER_SIZE = 30;
  const GRAPHQL_RE = /\/(?:api\/graphql|graphql\/query)(?:\/|\?|$)/i;
  const DIRECT_API_RE = /\/(?:api\/v1\/direct_v2|direct_v2)(?:\/|\?|$)/i;
  const RELEVANT_FRIENDLY_RE = /LikeMutation|UnlikeMutation|CreateReplyMutation|ReplyMutation|Feed|Timeline|Following|Liked|BarcelonaLikedPageViewerQuery|LikedPageViewer|BarcelonaSavedPageViewerQuery|BarcelonaSaved|SavedPageViewer|SavedPosts|saved_posts|saved_media|xdt_api__v1__feed__saved|Saved|PostPage|Thread|Replies|Search|Profile|Direct|Inbox|Message|BarcelonaMessages|SlideMailbox|SlideThread|SlideMessage|THMessaging|THViewer|Messaging/i;
  const NOISE_FRIENDLY_RE = /Logger|Logging|Telemetry|Analytics|QPL|Falco|Heartbeat|Presence|Typing|Experiment|Bootloader|WebBloks/i;
  const seenScripts = new WeakSet();
  const ringBuffer = [];
  let bridgeReady = false;

    // Boost build: single-pass relevance probe (was 35 sequential String.includes scans per payload).
  const INTERESTING_TOKEN_RE = new RegExp("\"thread_items\"|\"edges\"|\"media\"|\"taken_at\"|\"direct_v2\"|\"thread_v2_id\"|\"inbox\"|\"thread_title\"|\"viewer_id\"|\"reply_control\"|\"text_post_app_info\"|\"quoted_post\"|\"xdt_create_reply\"|xdt_|Following|Liked|BarcelonaLikedPageViewerQuery|LikedPageViewer|Saved|saved_posts|saved_media|BarcelonaSaved|SavedPageViewer|SavedPosts|xdt_api__v1__feed__saved|ForYou|Timeline|BarcelonaMessages|slide_mailbox|SlideThread|SlideMessage|THMessaging|THViewer|threads_by_folder|/messages");
  function hasInterestingToken(text) {
    return typeof text === 'string' && INTERESTING_TOKEN_RE.test(text);
  }

  function hasSlidePayloadKeys(obj) {
    if (!obj || typeof obj !== 'object') return false;
    const targets = [obj, obj.data];
    for (const target of targets) {
      if (!target || typeof target !== 'object') continue;
      if (target.threads_by_folder) return true;
      for (const k of Object.keys(target)) {
        if (k.startsWith('get_slide_mailbox_')) return true;
      }
    }
    return false;
  }

  function isRelevantTapPayload(payload, meta, rawText = '') {
    if (meta && meta.ok === false) return true;
    if (meta?.url && (DIRECT_API_RE.test(meta.url) || /\/messages(?:\/|\?|$)/i.test(meta.url))) return true;
    const fname = String(meta?.friendlyName || '');
    if (fname && RELEVANT_FRIENDLY_RE.test(fname)) return true;
    if (fname && NOISE_FRIENDLY_RE.test(fname)) {
      return Boolean(rawText && hasInterestingToken(rawText));
    }
    if (rawText) return hasInterestingToken(rawText);
    return Boolean(
      payload &&
      (
        payload.errors ||
        payload.inbox ||
        payload.direct_inbox ||
        payload.thread ||
        payload.direct_thread ||
        payload.thread_items ||
        hasSlidePayloadKeys(payload)
      )
    );
  }

  function emitRaw(rawText, meta = null) {
    if (typeof rawText !== 'string' || !rawText) return;
    if (window.__tcoDiag) window.__tcoDiag.taps.emitted++;
    if (!bridgeReady) {
      ringBuffer.push({ rawText, meta });
      if (ringBuffer.length > MAX_BUFFER_SIZE) {
        ringBuffer.shift();
      }
      return;
    }
    try {
      window.postMessage({ source: SOURCE_TAG, rawText, meta }, '*');
    } catch (_) {}
  }

  if (typeof window.addEventListener === 'function') {
    window.addEventListener('message', (event) => {
      if (event.source !== window || event.data?.source !== READY_TAG) return;
      bridgeReady = true;
      while (ringBuffer.length) {
        const item = ringBuffer.shift();
        if (!item || typeof item.rawText !== 'string') continue;
        try {
          window.postMessage({ source: SOURCE_TAG, rawText: item.rawText, meta: item.meta }, '*');
        } catch (_) {}
      }
    });
  }

  function extractGraphqlMeta(body) {
    const empty = { friendlyName: '', docId: '', variables: null, lsd: '', fbDtsg: '' };
    if (!body) return empty;
    try {
      let getter = null;
      if (typeof FormData === 'function' && body instanceof FormData) {
        getter = (k) => body.get(k);
      } else if (typeof URLSearchParams === 'function' && body instanceof URLSearchParams) {
        getter = (k) => body.get(k);
      } else if (typeof body === 'string' && typeof URLSearchParams === 'function') {
        const params = new URLSearchParams(body);
        getter = (k) => params.get(k);
      }
      if (!getter) return empty;

      const friendlyName = String(getter('fb_api_req_friendly_name') || getter('fb_friendly_name') || '').trim();
      const docId = String(getter('doc_id') || '').trim();
      const lsd = String(getter('lsd') || '').trim();
      const fbDtsg = String(getter('fb_dtsg') || '').trim();
      let variables = null;
      const rawVars = getter('variables');
      if (typeof rawVars === 'string' && rawVars.trim()) {
        try {
          variables = JSON.parse(rawVars);
        } catch (_) {
          variables = null;
        }
      }
      return { friendlyName, docId, variables, lsd, fbDtsg };
    } catch (_) {
      return empty;
    }
  }

  function tryFilterAndEmit(rawText, meta = null) {
    if (window.__tcoDiag) window.__tcoDiag.taps.scanned++;
    if (!rawText || typeof rawText !== 'string') {
      if (meta && !meta.ok) {
        emitRaw(JSON.stringify({ errors: [{ message: `HTTP ${meta.status || 0}` }] }), meta);
      }
      return;
    }
    if (!meta && !hasInterestingToken(rawText)) return;
    if (meta && meta.ok !== false && !isRelevantTapPayload(null, meta, rawText)) return;
    if (!rawText.trim()) {
      if (meta && !meta.ok) {
        emitRaw(JSON.stringify({ errors: [{ message: `HTTP ${meta.status || 0}` }] }), meta);
      }
      return;
    }
    emitRaw(rawText, meta);
  }

  function scanScriptNode(el) {
    if (!el || seenScripts.has(el)) return;
    seenScripts.add(el);
    tryFilterAndEmit(el.textContent || '', null);
  }

  function scanSjsScripts(root) {
    const scope = root && typeof root.querySelectorAll === 'function' ? root : document;
    if (!scope || typeof scope.querySelectorAll !== 'function') return;
    const scripts = scope.querySelectorAll('script[type="application/json"][data-sjs]');
    for (const el of scripts) {
      scanScriptNode(el);
    }
  }

  function isSameOriginTapUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return false;
    try {
      const u = new URL(rawUrl, location.origin);
      return u.origin === location.origin && (GRAPHQL_RE.test(u.pathname) || DIRECT_API_RE.test(u.pathname));
    } catch (_) {
      return false;
    }
  }

  if (typeof window.fetch === 'function') {
    const origFetch = window.fetch;
    window.fetch = function tcoWrappedFetch(input, init) {
      let reqUrl = '';
      let reqMeta = null;
      try {
        reqUrl = typeof input === 'string' ? input : (input && typeof input.url === 'string' ? input.url : '');
        if (isSameOriginTapUrl(reqUrl)) {
          reqMeta = { ...extractGraphqlMeta(init?.body), url: reqUrl };
        }
      } catch (_) {}
      const promise = origFetch.apply(this, arguments);
      if (reqMeta && promise && typeof promise.then === 'function') {
        promise.then((resp) => {
          const meta = {
            ...reqMeta,
            ok: Boolean(resp?.ok),
            status: Number(resp?.status || 0)
          };
          if (!resp || typeof resp.clone !== 'function') {
            if (!meta.ok) emitRaw(JSON.stringify({ errors: [{ message: `HTTP ${meta.status}` }] }), meta);
            return;
          }
          resp.clone().text().then((txt) => tryFilterAndEmit(txt, meta)).catch(() => {
            if (!meta.ok) emitRaw(JSON.stringify({ errors: [{ message: `HTTP ${meta.status}` }] }), meta);
          });
        }).catch(() => {
          emitRaw(JSON.stringify({ errors: [{ message: 'Network error' }] }), { ...reqMeta, ok: false, status: 0 });
        });
      }
      return promise;
    };
  }

  if (typeof XMLHttpRequest === 'function' && XMLHttpRequest.prototype) {
    const origOpen = XMLHttpRequest.prototype.open;
    const origSend = XMLHttpRequest.prototype.send;

    XMLHttpRequest.prototype.open = function tcoWrappedOpen(method, url) {
      try {
        this.__tcoUrl = typeof url === 'string' ? url : '';
      } catch (_) {}
      return origOpen.apply(this, arguments);
    };

    XMLHttpRequest.prototype.send = function tcoWrappedSend(body) {
      try {
        if (isSameOriginTapUrl(this.__tcoUrl)) {
          this.__tcoMeta = { ...extractGraphqlMeta(body), url: this.__tcoUrl || '' };
          if (!this.__tcoHooked && typeof this.addEventListener === 'function') {
            this.__tcoHooked = true;
            this.addEventListener('load', () => {
              try {
                const status = Number(this.status || 0);
                const meta = {
                  ...(this.__tcoMeta || {}),
                  ok: status >= 200 && status < 300,
                  status
                };
                if (!this.responseType || this.responseType === 'text') {
                  tryFilterAndEmit(this.responseText, meta);
                } else if (!meta.ok) {
                  emitRaw(JSON.stringify({ errors: [{ message: `HTTP ${status}` }] }), meta);
                }
              } catch (_) {}
            });
            const onFail = () => {
              try {
                emitRaw(
                  JSON.stringify({ errors: [{ message: 'XHR error' }] }),
                  { ...(this.__tcoMeta || {}), ok: false, status: Number(this.status || 0) }
                );
              } catch (_) {}
            };
            this.addEventListener('error', onFail);
            this.addEventListener('timeout', onFail);
          }
        }
      } catch (_) {}
      return origSend.apply(this, arguments);
    };
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => scanSjsScripts(document), { once: true });
  } else {
    scanSjsScripts(document);
  }

  if (typeof MutationObserver === 'function') {
    try {
      const obsTarget = document.documentElement || document;
      const obs = new MutationObserver((mutations) => {
        for (const m of mutations) {
          if (!m.addedNodes || !m.addedNodes.length) continue;
          for (const node of m.addedNodes) {
            if (!node || node.nodeType !== 1) continue;
            if (node.tagName === 'SCRIPT') {
              if (
                typeof node.getAttribute === 'function' &&
                node.getAttribute('type') === 'application/json' &&
                typeof node.hasAttribute === 'function' &&
                node.hasAttribute('data-sjs')
              ) {
                scanScriptNode(node);
              }
            } else {
              scanSjsScripts(node);
            }
          }
        }
      });
      obs.observe(obsTarget, { childList: true, subtree: true });
      let disconnectScheduled = false;
      const scheduleDisconnect = () => {
        if (disconnectScheduled || typeof setTimeout !== 'function') return;
        disconnectScheduled = true;
        setTimeout(() => {
          try { obs.disconnect(); } catch (_) {}
        }, 8000);
      };
      if (document.readyState === 'complete') {
        scheduleDisconnect();
      } else {
        if (typeof window.addEventListener === 'function') {
          window.addEventListener('load', scheduleDisconnect, { once: true });
        }
        if (document.readyState === 'loading' && typeof document.addEventListener === 'function') {
          document.addEventListener('DOMContentLoaded', scheduleDisconnect, { once: true });
        }
      }
    } catch (_) {}
  }
})();

} catch (__tcoModErr) {
  try { window.__tcoDiag && window.__tcoDiag.report("app/net-tap.js", __tcoModErr); } catch (__tcoE) {}
}

/* ===== app/preload.js ===== */
try {
(() => {
  'use strict';

  const CACHE_KEY = 'tco-preload-cache';
  const SCHEME_CACHE_KEY = 'tco-color-scheme';
  const html = document.documentElement;

  let cached = {
    enabled: true,
    disguiseTab: true,
    tabTitle: 'Inbox - Mail',
    uiLang: 'en',
    colorScheme: 'light'
  };

  function resolvePreloadDark(cacheObj) {
    let rawScheme = cacheObj?.colorScheme;
    if (!rawScheme) {
      try {
        rawScheme = localStorage.getItem(SCHEME_CACHE_KEY);
      } catch (_) {}
    }
    return rawScheme === 'dark';
  }

  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (raw) cached = { ...cached, ...JSON.parse(raw) };
  } catch (_) {}

  if (!cached.enabled) return;

  html.classList.add('tco-boot');
  html.classList.toggle('tco-dark', resolvePreloadDark(cached));
  if (cached.uiLang === 'zh-Hant') html.classList.add('tco-lang-zh');

  if (cached.disguiseTab) {
    const target = cached.tabTitle || (cached.uiLang === 'zh-Hant' ? '收件匣 - 郵件' : 'Inbox - Mail');
    const keepTitle = () => {
      if (document.title !== target) document.title = target;
    };
    const obs = new MutationObserver(() => {
      if (!html.classList.contains('tco-boot')) {
        obs.disconnect();
        return;
      }
      keepTitle();
    });
    obs.observe(html, { childList: true, subtree: true, characterData: true });
    keepTitle();
  }

  // Failsafe so the cover never traps the tab if content initialization fails.
  setTimeout(() => {
    if (!html.classList.contains('tco-ready')) {
      html.classList.remove('tco-boot', 'tco-lang-zh', 'tco-dark');
    }
  }, 10000);
})();

} catch (__tcoModErr) {
  try { window.__tcoDiag && window.__tcoDiag.report("app/preload.js", __tcoModErr); } catch (__tcoE) {}
}

/* ===== app/config.js ===== */
try {
(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});

  TCO.CACHE_KEY = 'tco-preload-cache';
  TCO.VERSION = '1.7.3';
  TCO.VERSION_DISPLAY = '1.7.3';

  TCO.getBuildVersion = () => {
    try {
      const m = typeof chrome !== 'undefined' ? chrome.runtime?.getManifest?.() : null;
      if (m?.version_name) return String(m.version_name);
      if (m?.version) return String(m.version);
    } catch (_) {}
    return String(TCO.VERSION_DISPLAY || TCO.VERSION || '');
  };

  TCO.isDevBuild = () => {
    if (typeof TCO._forceDevBuild === 'boolean') return TCO._forceDevBuild;
    let manifestVer = '';
    try {
      manifestVer = typeof chrome !== 'undefined' ? String(chrome.runtime?.getManifest?.()?.version_name || '') : '';
    } catch (_) {}
    const v = String(TCO.VERSION_DISPLAY || TCO.VERSION || manifestVer || '');
    return /-dev\b/i.test(v);
  };

  TCO.isBetaActive = (cfg) => Boolean(cfg?.enableBetaFeatures);

  TCO.resolveColorScheme = (cfg) => (cfg?.colorScheme === 'dark' ? 'dark' : 'light');

  TCO.DEFAULT_CONFIG = {
    enabled: true,
    blurMedia: true,
    hoverPeek: true,
    disguiseTab: true,
    blankReadingOnStart: true,
    enableBetaFeatures: false,
    accountEmail: 'work@company.com',
    displayName: 'Current User',
    tabTitle: 'Inbox - Mail',
    uiLang: 'en',
    colorScheme: 'light'
  };

  TCO.AVATAR_PALETTE = [
    '#0f548c', '#1c5d58', '#4f4685', '#7a3b2e',
    '#2d6a4f', '#3d5a80', '#6b4c7a', '#2b579a'
  ];

  TCO.hashColor = (seed) => {
    const str = String(seed || 'u');
    let h = 0;
    for (let i = 0; i < str.length; i++) {
      h = ((h << 5) - h + str.charCodeAt(i)) | 0;
    }
    return TCO.AVATAR_PALETTE[Math.abs(h) % TCO.AVATAR_PALETTE.length];
  };

  TCO.escapeHtml = (value) =>
    String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

  TCO.linkify = (value) =>
    TCO.escapeHtml(value).replace(
      /(https?:\/\/[^\s<]+)/g,
      '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>'
    );

  TCO.formatDuration = (seconds) => {
    if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
    const whole = Math.floor(seconds);
    const mins = Math.floor(whole / 60);
    const secs = String(whole % 60).padStart(2, '0');
    return `${mins}:${secs}`;
  };

  TCO.parseCompactCount = (raw) => {
    if (!raw) return 0;
    const s = String(raw).replace(/,/g, '').trim();
    const m = s.match(/^([\d.]+)\s*([KkMm萬千]?)$/);
    if (!m) return parseInt(s, 10) || 0;
    const n = parseFloat(m[1]);
    const u = m[2].toUpperCase();
    if (u === 'K' || u === '千') return Math.round(n * 1000);
    if (u === '萬') return Math.round(n * 10000);
    if (u === 'M') return Math.round(n * 1000000);
    return Math.round(n);
  };

  TCO.computeBucket = (timestampMs) => {
    if (!timestampMs || Number.isNaN(timestampMs) || timestampMs <= 0) return 'older';
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startOfYesterday = startOfToday - 86400000;
    const startOfWeek = startOfToday - 6 * 86400000;
    if (timestampMs >= startOfToday) return 'today';
    if (timestampMs >= startOfYesterday) return 'yesterday';
    if (timestampMs >= startOfWeek) return 'week';
    return 'older';
  };

  TCO.formatTimestamp = (timestampMs, lang, fallback = '') => {
    if (!timestampMs || Number.isNaN(timestampMs)) {
      const def = fallback || (lang === 'zh-Hant' ? '剛剛' : 'Just now');
      return { short: def, full: def };
    }
    const d = new Date(timestampMs);
    const now = new Date();
    const isToday = d.toDateString() === now.toDateString();
    const sameYear = d.getFullYear() === now.getFullYear();

    if (lang === 'zh-Hant') {
      const weekdays = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'];
      const h = d.getHours();
      const period = h < 12 ? '上午' : '下午';
      const hm = `${period} ${String(h % 12 || 12).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      const ymd = `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`;
      const wd = weekdays[d.getDay()];
      return {
        short: isToday ? hm : (sameYear ? `${wd} ${hm}` : ymd),
        full: `${wd} ${ymd} ${hm}`
      };
    }

    const timeStr = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    const shortStr = isToday
      ? timeStr
      : sameYear
        ? d.toLocaleDateString('en-US', { weekday: 'short', month: 'numeric', day: 'numeric' })
        : d.toLocaleDateString('en-US', { year: 'numeric', month: 'numeric', day: 'numeric' });
    const fullStr = d.toLocaleString('en-US', {
      weekday: 'short',
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit'
    });
    return { short: shortStr, full: fullStr };
  };

  TCO.deriveSubject = (post, cfg) => {
    const zh = cfg.uiLang === 'zh-Hant';
    const lines = String(post.content?.text || '').split('\n').map((s) => s.trim()).filter(Boolean);
    let base = lines[0] || '';
    if (!base && post.content?.topicTag) {
      base = zh ? `${post.content.topicTag} 討論通知` : `${post.content.topicTag} discussion`;
    }
    const vidCount = (post.content?.media || []).filter((m) => m.type === 'video').length;
    const imgCount = (post.content?.media || []).filter((m) => m.type === 'image').length;
    if (!base && vidCount) base = zh ? `傳送了 ${vidCount} 段影片附件` : `Shared ${vidCount} video attachment(s)`;
    if (!base && imgCount) base = zh ? `傳送了 ${imgCount} 張圖片附件` : `Shared ${imgCount} image attachment(s)`;
    if (!base && post.content?.quotedPost) {
      const qa = post.content.quotedPost.author?.username || 'user';
      base = zh ? `轉寄：${qa} 的訊息` : `FW: Message from ${qa}`;
    }
    if (!base && post.content?.repostedPost) {
      const rp = post.content.repostedPost;
      const rpFirst = String(rp.content?.text || '').split('\n').map((s) => s.trim()).find(Boolean) || '';
      const ra = rp.author?.username || 'user';
      base = rpFirst || (zh ? `轉發：${ra} 的貼文` : `Reposted from ${ra}`);
    }
    if (!base) base = zh ? `來自 ${post.author.username} 的新訊息` : `New message from ${post.author.username}`;
    const trimmed = base.length > 72 ? `${base.slice(0, 72)}…` : base;
    return trimmed;
  };

  TCO.derivePreview = (post, lang) => {
    const zh = lang === 'zh-Hant';
    const lines = String(post.content?.text || '').split('\n').map((s) => s.trim()).filter(Boolean);
    const body = lines.slice(1).join(' ') || post.content?.text || '';
    if (body) return body.slice(0, 120);
    if (post.content?.quotedPost) {
      return `FW: ${post.content.quotedPost.author?.username || ''}: ${post.content.quotedPost.content?.text || ''}`.slice(0, 120);
    }
    if (post.content?.repostedPost) {
      const rp = post.content.repostedPost;
      return `${rp.author?.username ? `@${rp.author.username}: ` : ''}${rp.content?.text || ''}`.slice(0, 120);
    }
    if ((post.content?.media || []).length) {
      return zh ? '（此郵件包含多媒體附件）' : '(This message contains media attachments)';
    }
    return zh ? '點擊以檢視完整內容' : 'Click to view full message';
  };

  TCO.I18N = {
    en: {
      enableBetaFeatures: 'Enable Direct Messages (Beta)',
      betaBadge: 'BETA',
      betaDisabledNotice: 'Direct Messages are currently in Beta. Enable Direct Messages (Beta) in Settings to use them.',
      betaEnableBtn: 'Enable Beta Features',
      searchPlaceholder: 'Search',
      clearSearch: 'Clear search',
      tabs: { file: 'File', home: 'Home', sendReceive: 'Send / Receive', folder: 'Folder', view: 'View', help: 'Help' },
      ribbon: {
        grpNew: 'New',
        newEmail: ['New', 'Email'],
        newItems: ['New', 'Items'],
        grpDelete: 'Delete',
        delete: 'Delete',
        archive: 'Archive',
        ignore: 'Ignore / Mark Read',
        cleanup: 'Clean Up',
        junk: 'Junk / Filter',
        grpRespond: 'Respond',
        reply: 'Reply',
        replyAll: ['Reply', 'All'],
        forward: 'Forward',
        grpQuickSteps: 'Quick Steps',
        quickSteps: ['Quick', 'Steps'],
        grpMove: 'Move',
        move: 'Move',
        grpTags: 'Tags',
        unreadRead: ['Unread /', 'Read'],
        followUp: 'Follow Up',
        grpFind: 'Find',
        find: 'Find',
        grpSpeech: 'Speech',
        readAloud: ['Read', 'Aloud'],
        grpLanguage: 'Language',
        translate: 'Translate',
        expandRibbon: 'Expand Ribbon',
        collapseRibbon: 'Collapse Ribbon'
      },
      rail: {
        mail: 'Mail',
        dm: 'Direct Messages',
        contacts: 'Contacts',
        todo: 'To Do (Flagged)',
        people: 'People',
        tasks: 'Tasks (Flagged)',
        more: 'More Apps'
      },
      folders: {
        favorites: 'Favorites',
        inbox: 'Inbox',
        for_you: 'For You',
        following: 'Following',
        liked: 'Liked',
        saved: 'Saved',
        dm: 'Direct Messages',
        attachments: 'Attachments',
        priority: 'Priority',
        trending: 'Trending',
        suggested: 'Suggested',
        sent: 'Sent',
        drafts: 'Drafts',
        deleted: 'Deleted',
        flagged: 'Flagged Items',
        contacts: 'Contacts',
        expandPane: 'Expand Folder Pane',
        collapsePane: 'Collapse Folder Pane'
      },
      list: {
        all: 'All',
        unread: 'Unread',
        focused: 'Focused',
        other: 'Other',
        byDate: 'By Date',
        byLikes: 'By Likes',
        byReplies: 'By Replies',
        syncBtn: 'Send / Receive',
        filterBtn: 'Filter messages',
        sortBtn: 'Sort messages',
        subpageHint: 'Viewing single thread / sub-page',
        backInbox: 'Back to Inbox',
        loadMore: 'Load more messages',
        syncingMore: 'Syncing more messages…',
        returnInboxMore: 'Return to Inbox to load more',
        emptyInitial: 'Syncing messages from server…',
        emptyFolder: 'There are no items to show in this folder.',
        emptySidebar: 'No items synced yet. Return to Inbox and widen the window.',
        emptyContacts: 'No contacts synced yet.',
        emptyDm: 'No direct messages loaded yet.',
        loadingDm: 'Loading direct messages…',
        dmHint: 'Keep the browser window at desktop width so Threads loads the conversation list.',
        refreshDm: 'Refresh Messages',
        dmSub: 'Direct Message',
        dmClick: 'Click to view conversation',
        msgsUnit: 'msgs',
        following: 'Following'
      },
      buckets: { today: 'Today', yesterday: 'Yesterday', week: 'This Week', older: 'Older' },
      reading: {
        toLabel: 'To:',
        summarize: 'Summarize',
        likes: 'Likes',
        replies: 'Replies',
        reposts: 'Reposts',
        topic: 'Topic',
        openOriginalTab: 'Open original in new tab ↗',
        openOriginal: 'Open original ↗',
        noText: '(No message text)',
        blockedMsg: (parts) => `Some pictures were blocked (${parts}). Press Space or click to download.`,
        shownMsg: (parts) => `Attachments shown (${parts}).`,
        downloadPics: 'Download pictures',
        hideContent: 'Hide content',
        lightbox: 'Lightbox',
        imgUnit: (n) => `${n} image(s)`,
        vidUnit: (n) => `${n} video(s)`,
        extraMedia: 'external thumbnails / reply media',
        viewReplies: (n) => `View replies${n ? ` (${n})` : ''}`,
        hideReplies: (n) => `Hide replies (${n})`,
        loadingReplies: 'Loading replies…',
        noReplies: 'No replies available to display.',
        loadingRepliesCard: 'Retrieving conversation replies…',
        loadMoreReplies: 'Load more replies',
        loadingMoreReplies: 'Loading more…',
        replyTo: 'Reply to',
        authorBadge: 'Author',
        showSubReplies: 'Show replies',
        forwardedFrom: 'Forwarded from',
        quotedFallback: '(Quoted message)',
        repostedBy: (u) => `Reposted by @${u}`,
        replyingTo: (u) => `Replying to @${u}`,
        originalPost: 'Original post',
        viewOriginalPost: 'View original post',
        backToPreviousPost: '← Back to previous post',
        repostFallback: '(Reposted message)',
        imgBadge: (i) => `Image #${i} (Click to show)`,
        vidBadge: (i) => `Video #${i} (Muted)`,
        close: 'Close',
        newMessage: 'New Message',
        replyMessage: 'Reply',
        replyAction: 'Reply',
        discard: 'Discard',
        sending: 'Sending…',
        attachImages: 'Attach images',
        removeImage: 'Remove image',
        saveDraft: 'Save Draft',
        toField: 'To',
        ccField: 'Cc',
        subjField: 'Subject',
        toPh: 'Enter recipients…',
        ccPh: 'Optional',
        subjPh: 'Add a subject',
        composePh: 'Type your message or work notes here…',
        composeReplyPh: 'Write your reply to Threads… (Ctrl+Enter to send)',
        composeNewPh: 'Write a new Threads post… (Ctrl+Enter to send)',
        loadRelated: 'Load related messages',
        viewSenderMsgs: 'View messages from sender',
        addContact: 'Add to Contacts (Follow)',
        followingCheck: 'Following ✓',
        trendingSender: 'Trending Digest',
        suggestedSub: (n) => `Suggested Contact: ${n}`,
        dmTitle: (n) => `Direct Message — ${n}`,
        loadOlder: 'Load older',
        dmLoadingOlder: 'Loading older messages…',
        dmBeginningOfThread: 'Beginning of conversation',
        sync: 'Sync',
        dmMediaBlocked: 'Pictures and media were blocked. Press Space or click to show.',
        dmMediaShown: 'Media attachments are shown.',
        showMedia: 'Show media',
        hideMedia: 'Hide media',
        dmLoading: 'Loading conversation…',
        dmEmpty: 'No messages visible in this conversation yet.',
        you: 'You',
        unsend: 'Unsend',
        confirmUnsend: 'Confirm Unsend?',
        sharedPost: 'Shared post',
        dmReplyPh: 'Type a reply… (Enter to send, Shift+Enter for new line)',
        dmReplyTo: 'Replying to',
        dmCancelReply: 'Cancel reply',
        dmAttachImage: 'Attach image',
        send: 'Send',
        selectToRead: 'Select an item to read',
        selectToReadSub: 'Nothing is selected',
        markUnread: 'Mark as unread',
        savePost: 'Save to Threads',
        unsavePost: 'Remove from Saved',
        flagPost: 'Flag for follow up',
        clickToViewImg: 'Click to view image (auto-hides when switching posts)',
        clickToHideImg: 'Re-blur'
      },
      status: {
        items: (n) => `Items: ${n}`,
        unread: (n) => `Unread: ${n}`,
        upToDate: 'All folders are up to date.',
        updating: 'Updating this folder…',
        connected: 'Connected to: Mail Server',
        mediaUnlocked: 'Media temporarily unlocked',
        mediaReblurred: 'Media re-blurred'
      },
      menus: {
        syncAll: 'Send / Receive All Folders',
        loadMore: 'Load More Messages',
        switchNative: 'Return to Original Threads',
        optBlur: 'Blur Images & Videos by Default',
        optPeek: 'Hover to Peek Blurred Media',
        optBlankStart: 'Start with Blank Reading Pane',
        optBeta: 'Enable Direct Messages (Beta)',
        optFolders: 'Show Folder Pane',
        schemeLight: 'Appearance: Light',
        schemeDark: 'Appearance: Dark',
        newDraft: 'New E-mail Message (Draft)',
        nativeCompose: 'Switch to Original Threads Composer',
        qsSync: 'Sync / Load More Messages',
        qsBlur: 'Toggle Media Blur',
        qsDisable: 'Disable Classic Mail Mode',
        fAll: 'All Messages',
        fUnread: 'Unread Mail',
        fMedia: 'Has Attachments (Media)',
        sDate: 'By Date (Default)',
        sLikes: 'By Popularity (Likes)',
        sReplies: 'By Replies',
        shortcuts: 'Keyboard Shortcuts'
      },
      modal: {
        prev: '← Previous',
        next: 'Next →',
        closeEsc: 'Close (Esc)',
        helpTitle: 'Keyboard Shortcuts & Help',
        kNav: 'Previous / Next message',
        kSpace: 'Reveal or hide images & videos',
        kLight: 'Previous / Next image in lightbox',
        kToggle: 'Toggle Classic Mail Mode globally',
        kReply: 'Reply to selected message',
        kNew: 'Compose new message',
        gotIt: 'Got it'
      },
      toasts: {
        synced: 'All folders synced',
        markedRead: 'Marked as read',
        markedUnread: 'Marked as unread',
        allRead: 'All visible items marked as read',
        deleted: 'Moved to Deleted Items',
        restored: 'Restored to Inbox',
        flagged: 'Flagged for follow up',
        unflagged: 'Flag cleared',
        liked: 'Like synced to Threads',
        likeFail: 'Sign in to Threads to interact',
        sessionExpired: 'Threads session expired — refresh tab (F5)',
        reposted: 'Repost triggered on Threads',
        repostFail: 'Open original post or sign in to Threads',
        saved: 'Saved to Threads',
        unsaved: 'Removed from Saved',
        saveFail: 'Could not update Saved — sign in or refresh (F5)',
        copied: 'Post link copied',
        draftSaved: 'Draft saved to Drafts folder',
        replySent: 'Reply posted to Threads',
        replyFail: 'Could not post reply — sync or press Alt+Shift+O',
        postSent: 'Post published to Threads',
        postFail: 'Could not publish post — sync or press Alt+Shift+O',
        composeEmpty: 'Enter text or attach an image before sending',
        maxImages: 'You can attach up to 10 images',
        selectPostFirst: 'Select a message to reply to first',
        loadingOlder: 'Loading older messages…',
        dmSent: 'Message sent',
        dmSendFail: 'Could not locate Threads reply box — sync or press Alt+Shift+O',
        dmReplyNoTarget: 'Could not locate target message for reply',
        dmAttachFail: 'Could not attach image to native composer',
        dmWrongThread: 'Conversation changed; message was not sent',
        dmMaxImages: 'You can attach up to 10 images',
        unsending: 'Unsending message…',
        unsent: 'Message unsent',
        unsendFail: 'Could not unsend message — sync or press Alt+Shift+O',
        loadingHome: 'Returning to Inbox…',
        loadingReplies: 'Loading more replies…',
        videoMissing: 'Original video is no longer mounted — open original link',
        videoNoCapture: 'Browser does not support live stream mirroring'
      },
      feedback: {
        sending: 'Sending…',
        sent: 'Sent ✓',
        syncing: 'Syncing…',
        synced: 'Synced ✓',
        copied: 'Copied ✓',
        markedUnread: 'Marked unread ✓',
        markedRead: 'Marked read ✓',
        liked: 'Liked ✓',
        reposted: 'Reposted ✓',
        saved: 'Saved ✓',
        unsaved: 'Unsaved ✓',
        flagged: 'Flagged ✓',
        unflagged: 'Unflagged ✓',
        reblurred: 'Hidden ✓',
        revealed: 'Shown ✓',
        loadingReplies: 'Loading replies…'
      }
    },
    'zh-Hant': {
      enableBetaFeatures: '啟用私訊 DM（Beta 實驗功能）',
      betaBadge: 'BETA',
      betaDisabledNotice: '私訊（DM）目前為 Beta 實驗功能，請先於「設定」開啟後使用。',
      betaEnableBtn: '啟用 Beta 功能',
      searchPlaceholder: '搜尋',
      clearSearch: '清除搜尋',
      tabs: { file: '檔案', home: '常用', sendReceive: '傳送/接收', folder: '資料夾', view: '檢視', help: '說明' },
      ribbon: {
        grpNew: '新增',
        newEmail: ['新增', '電子郵件'],
        newItems: ['新增', '項目'],
        grpDelete: '刪除',
        delete: '刪除',
        archive: '封存',
        ignore: '略過 / 標記已讀',
        cleanup: '清除',
        junk: '垃圾郵件 / 篩選',
        grpRespond: '回應',
        reply: '回覆',
        replyAll: ['全部', '回覆'],
        forward: '轉寄',
        grpQuickSteps: '快速步驟',
        quickSteps: ['快速', '步驟'],
        grpMove: '移動',
        move: '移動',
        grpTags: '標記',
        unreadRead: ['未讀取/', '已讀取'],
        followUp: '後續追蹤',
        grpFind: '尋找',
        find: '尋找',
        grpSpeech: '語音',
        readAloud: ['大聲', '朗讀'],
        grpLanguage: '語言',
        translate: '翻譯',
        expandRibbon: '展開功能區',
        collapseRibbon: '摺疊功能區'
      },
      rail: {
        mail: '郵件',
        dm: '私訊',
        contacts: '連絡人',
        todo: '待辦（已標記旗標）',
        people: '連絡人',
        tasks: '工作（已標記旗標）',
        more: '更多應用程式'
      },
      folders: {
        favorites: '我的最愛',
        inbox: '收件匣',
        for_you: '為你推薦',
        following: '追蹤中',
        liked: '已讚好',
        saved: '已儲存',
        dm: '私訊',
        attachments: '含附件',
        priority: '重要追蹤',
        trending: '熱門趨勢',
        suggested: '推薦追蹤',
        sent: '已傳送',
        drafts: '草稿',
        deleted: '已刪除',
        flagged: '已標記旗標',
        contacts: '聯絡人清單',
        expandPane: '展開資料夾窗格',
        collapsePane: '摺疊資料夾窗格'
      },
      list: {
        all: '全部',
        unread: '未讀取',
        focused: '焦點',
        other: '其他',
        byDate: '依日期',
        byLikes: '依讚數',
        byReplies: '依回覆數',
        syncBtn: '傳送/接收',
        filterBtn: '篩選郵件',
        sortBtn: '排序方式',
        subpageHint: '目前位於單一討論串／子頁面',
        backInbox: '返回收件匣',
        loadMore: '載入更多郵件',
        syncingMore: '正在同步更多郵件…',
        returnInboxMore: '返回「收件匣」載入更多',
        emptyInitial: '正在從伺服器同步郵件中…',
        emptyFolder: '此資料夾目前沒有可顯示的項目。',
        emptySidebar: '尚未同步到項目，請返回收件匣並放寬視窗。',
        emptyContacts: '尚未同步到聯絡人。',
        emptyDm: '尚未同步到私人訊息清單。',
        loadingDm: '正在載入私人訊息…',
        dmHint: '請保持桌面視窗寬度，讓 Threads 載入左側對話清單。',
        refreshDm: '重新同步私訊',
        dmSub: '私人訊息',
        dmClick: '點擊檢視對話內容',
        msgsUnit: '封',
        following: '追蹤中'
      },
      buckets: { today: '今天', yesterday: '昨天', week: '本週', older: '更早' },
      reading: {
        toLabel: '收件者:',
        summarize: '摘要此電子郵件',
        likes: '讚數',
        replies: '回覆',
        reposts: '轉發',
        topic: '分類',
        openOriginalTab: '在新分頁開啟原文 ↗',
        openOriginal: '開啟原文 ↗',
        noText: '（此貼文無文字內容）',
        blockedMsg: (parts) => `已封鎖影像和指令碼（含 ${parts}，按空白鍵或點擊顯示）。`,
        shownMsg: (parts) => `已顯示附件內容（${parts}）。`,
        downloadPics: '顯示內容',
        hideContent: '隱藏內容',
        lightbox: '燈箱檢視',
        imgUnit: (n) => `${n} 張圖片`,
        vidUnit: (n) => `${n} 段影片`,
        extraMedia: '外部縮圖／回覆附件',
        viewReplies: (n) => `檢視回覆串${n ? ` (${n} 則)` : ''}`,
        hideReplies: (n) => `收合回覆串 (${n} 則)`,
        loadingReplies: '正在載入回覆串…',
        noReplies: '目前尚無可顯示的回覆內容。',
        loadingRepliesCard: '正在擷取郵件回覆串…',
        loadMoreReplies: '載入更多回覆',
        loadingMoreReplies: '載入中…',
        replyTo: '回覆',
        authorBadge: '作者',
        showSubReplies: '顯示回覆',
        forwardedFrom: '轉寄自',
        quotedFallback: '（引用內容）',
        repostedBy: (u) => `由 @${u} 轉發`,
        replyingTo: (u) => `回覆 @${u}`,
        originalPost: '原貼文',
        viewOriginalPost: '檢視原貼文',
        backToPreviousPost: '← 返回上一篇',
        repostFallback: '（轉發內容）',
        imgBadge: (i) => `圖片附件 #${i}（點擊顯示）`,
        vidBadge: (i) => `影片附件 #${i}（預設靜音）`,
        close: '關閉',
        newMessage: '新郵件草稿',
        replyMessage: '回覆郵件',
        replyAction: '回覆',
        discard: '捨棄',
        sending: '傳送中…',
        attachImages: '附加圖片',
        removeImage: '移除圖片',
        saveDraft: '儲存草稿',
        toField: '收件者',
        ccField: '副本',
        subjField: '主旨',
        toPh: '輸入收件者信箱…',
        ccPh: '選填',
        subjPh: '新增主旨',
        composePh: '在此輸入郵件內容或工作筆記…',
        composeReplyPh: '在此輸入回覆內容…（Ctrl+Enter 傳送）',
        composeNewPh: '在此輸入新貼文內容…（Ctrl+Enter 傳送）',
        loadRelated: '載入相關郵件',
        viewSenderMsgs: '檢視此寄件者的郵件',
        addContact: '加入連絡人 (追蹤)',
        followingCheck: '追蹤中 ✓',
        trendingSender: '趨勢摘要通知',
        suggestedSub: (n) => `連絡人建議：${n}`,
        dmTitle: (n) => `私人訊息 — ${n}`,
        loadOlder: '載入較早訊息',
        dmLoadingOlder: '載入較早訊息中…',
        dmBeginningOfThread: '已達對話起點',
        sync: '同步',
        dmMediaBlocked: '已封鎖對話中的圖片與媒體（按空白鍵或點擊顯示）。',
        dmMediaShown: '已顯示對話中的圖片／影片附件。',
        showMedia: '顯示媒體',
        hideMedia: '隱藏媒體',
        dmLoading: '正在載入對話內容…',
        dmEmpty: '目前尚未載入到此對話的訊息。',
        you: '我',
        unsend: '收回',
        confirmUnsend: '確定收回？',
        sharedPost: '分享的貼文',
        dmReplyPh: '輸入回覆內容…（Enter 傳送，Shift+Enter 換行）',
        dmReplyTo: '回覆',
        dmCancelReply: '取消回覆',
        dmAttachImage: '附加圖片',
        send: '傳送',
        selectToRead: '請選擇項目以進行閱讀',
        selectToReadSub: '尚未選取任何項目',
        markUnread: '標示為未讀',
        savePost: '儲存至 Threads',
        unsavePost: '取消儲存',
        flagPost: '加上後續追蹤旗標',
        clickToViewImg: '按一下檢視圖片（切換貼文時自動重新模糊）',
        clickToHideImg: '重新模糊'
      },
      status: {
        items: (n) => `項目: ${n}`,
        unread: (n) => `未讀取: ${n}`,
        upToDate: '所有資料夾均已更新。',
        updating: '正在更新此資料夾…',
        connected: '已連線至: 郵件伺服器',
        mediaUnlocked: '已暫時顯示媒體',
        mediaReblurred: '已重新模糊媒體'
      },
      menus: {
        syncAll: '傳送 / 接收所有資料夾',
        loadMore: '載入更多郵件',
        switchNative: '切換回原版 Threads 介面',
        optBlur: '預設模糊圖片與影片',
        optPeek: '滑鼠懸停微預覽圖片',
        optBlankStart: '啟動時保持閱讀窗空白',
        optBeta: '啟用私訊 DM（Beta）',
        optFolders: '顯示左側資料夾窗格',
        schemeLight: '外觀：淺色',
        schemeDark: '外觀：深色',
        newDraft: '開啟偽裝撰寫草稿（工作筆記）',
        nativeCompose: '切換至原版 Threads 發文',
        qsSync: '立即同步 / 載入更多貼文',
        qsBlur: '切換全部圖片模糊設定',
        qsDisable: '暫時關閉經典郵件模式',
        fAll: '全部郵件',
        fUnread: '僅顯示未讀取',
        fMedia: '僅顯示含附件 (圖片/影片)',
        sDate: '依原始時間順序',
        sLikes: '依熱門度 (讚數)',
        sReplies: '依討論度 (回覆數)',
        shortcuts: '鍵盤快速鍵說明'
      },
      modal: {
        prev: '← 上一張',
        next: '下一張 →',
        closeEsc: '關閉 (Esc)',
        helpTitle: '鍵盤快速鍵與操作說明',
        kNav: '上一封 / 下一封郵件',
        kSpace: '顯示或隱藏目前郵件的圖片與影片',
        kLight: '燈箱內切換上下張圖片',
        kToggle: '全站開關經典郵件模式',
        kReply: '回覆目前選取的郵件',
        kNew: '撰寫新貼文',
        gotIt: '知道了'
      },
      toasts: {
        synced: '已同步最新郵件',
        markedRead: '已標記為已讀取',
        markedUnread: '已標記為未讀取',
        allRead: '已將目前清單全部標記為已讀取',
        deleted: '已移至「已刪除的項目」',
        restored: '已還原至收件匣',
        flagged: '已加上後續追蹤旗標',
        unflagged: '已取消旗標',
        liked: '已同步讚狀態至 Threads',
        likeFail: '請確認已在 Threads 登入後再互動',
        sessionExpired: 'Threads 登入狀態已過期，請按 F5 重新整理分頁',
        reposted: '已觸發 Threads 轉發',
        repostFail: '請先開啟原始貼文或登入 Threads',
        saved: '已儲存至 Threads 收藏',
        unsaved: '已從 Threads 收藏移除',
        saveFail: '無法更新收藏狀態，請確認已登入或按 F5 重新整理',
        copied: '已複製貼文連結',
        draftSaved: '已將草稿儲存至「草稿」資料夾',
        replySent: '已發佈回覆至 Threads',
        replyFail: '無法發佈回覆，請重新同步或按 Alt+Shift+O',
        postSent: '已發佈新貼文至 Threads',
        postFail: '無法發佈貼文，請重新同步或按 Alt+Shift+O',
        composeEmpty: '請先輸入內容或附加圖片再傳送',
        maxImages: '最多可附加 10 張圖片',
        selectPostFirst: '請先選取要回覆的郵件',
        loadingOlder: '正在載入較早訊息…',
        dmSent: '已傳送私人訊息',
        dmSendFail: '找不到原始回覆輸入框，請重新同步或按 Alt+Shift+O',
        dmReplyNoTarget: '找不到可回覆的原始訊息',
        dmAttachFail: '無法將圖片附加至原生輸入框',
        dmWrongThread: '對話已切換，訊息未送出',
        dmMaxImages: '最多可附加 10 張圖片',
        unsending: '正在收回訊息…',
        unsent: '已收回訊息',
        unsendFail: '無法收回此訊息，請重新同步或按 Alt+Shift+O',
        loadingHome: '正在返回收件匣…',
        loadingReplies: '正在載入更多回覆…',
        videoMissing: '原始影片已不在目前頁面，請點擊原文觀看',
        videoNoCapture: '瀏覽器不支援串流鏡像播放'
      },
      feedback: {
        sending: '傳送中…',
        sent: '已傳送 ✓',
        syncing: '同步中…',
        synced: '已同步 ✓',
        copied: '已複製 ✓',
        markedUnread: '已標示未讀 ✓',
        markedRead: '已標示已讀 ✓',
        liked: '已讚好 ✓',
        reposted: '已轉發 ✓',
        saved: '已儲存 ✓',
        unsaved: '已取消儲存 ✓',
        flagged: '已加上旗標 ✓',
        unflagged: '已取消旗標 ✓',
        reblurred: '已隱藏 ✓',
        revealed: '已顯示 ✓',
        loadingReplies: '載入回覆中…'
      }
    }
  };

  TCO.I18N.register = (ns, dictByLang) => {
    if (!ns || !dictByLang || typeof dictByLang !== 'object') return;
    for (const [lang, entries] of Object.entries(dictByLang)) {
      if (!entries || typeof entries !== 'object') continue;
      if (!TCO.I18N[lang]) TCO.I18N[lang] = {};
      const existing = TCO.I18N[lang][ns];
      TCO.I18N[lang][ns] = existing && typeof existing === 'object'
        ? { ...existing, ...entries }
        : { ...entries };
    }
  };
})();

} catch (__tcoModErr) {
  try { window.__tcoDiag && window.__tcoDiag.report("app/config.js", __tcoModErr); } catch (__tcoE) {}
}

/* ===== app/schema.js ===== */
try {
(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});

  const SCHEMA_VERSION = '1.0';

  function asStr(value, fallback = '') {
    if (typeof value === 'string') return value;
    return value == null ? fallback : String(value);
  }

  function asFiniteNum(value, fallback = 0) {
    if (value === null || value === undefined || value === '') return fallback;
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  }

  function normalizeMediaItem(item) {
    if (!item || typeof item !== 'object') return null;
    const url = asStr(item.url);
    const thumbUrl = asStr(item.thumbUrl || url);
    return {
      type: asStr(item.type) || 'image',
      url,
      thumbUrl,
      poster: asStr(item.poster),
      liveKey: asStr(item.liveKey),
      isLiveStream: Boolean(item.isLiveStream),
      alt: asStr(item.alt)
    };
  }

  function normalizeLinkCard(card) {
    if (!card || typeof card !== 'object') return null;
    return {
      url: asStr(card.url),
      domain: asStr(card.domain),
      title: asStr(card.title),
      subtitle: asStr(card.subtitle),
      thumb: asStr(card.thumb)
    };
  }

  function normalizeThread(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    return {
      depth: asFiniteNum(src.depth, 0),
      parentAuthor: asStr(src.parentAuthor),
      isOp: Boolean(src.isOp),
      hasExpandReplies: Boolean(src.hasExpandReplies),
      expandRepliesLabel: asStr(src.expandRepliesLabel),
      replyToAuthor: asStr(src.replyToAuthor),
      replyToPostId: asStr(src.replyToPostId)
    };
  }

  function createUserRecord(input) {
    const src = input && typeof input === 'object' ? input : {};
    const username = asStr(src.username).trim() || 'unknown';
    return {
      username,
      fullName: asStr(src.fullName),
      email: asStr(src.email) || `${username}@threads.mail`,
      avatarUrl: asStr(src.avatarUrl),
      avatarLetter: asStr(src.avatarLetter) || (username[0] || 'U').toUpperCase(),
      avatarColor: asStr(src.avatarColor) || TCO.hashColor(username)
    };
  }

  function createPostRecord(input, depth = 0) {
    const src = input && typeof input === 'object' ? input : {};
    const authorSrc = src.author && typeof src.author === 'object' ? src.author : null;
    const contentSrc = src.content && typeof src.content === 'object' ? src.content : null;
    const metricsSrc = src.metrics && typeof src.metrics === 'object' ? src.metrics : null;
    const viewerSrc = src.viewerState && typeof src.viewerState === 'object' ? src.viewerState : null;
    const threadSrc = src.thread && typeof src.thread === 'object' ? src.thread : null;

    const username = asStr(src.username ?? authorSrc?.username) || 'unknown';
    const rawMedia = Array.isArray(src.media) ? src.media : (Array.isArray(contentSrc?.media) ? contentSrc.media : []);
    const media = rawMedia.map(normalizeMediaItem).filter(Boolean);
    const rawCards = Array.isArray(src.linkCards) ? src.linkCards : (Array.isArray(contentSrc?.linkCards) ? contentSrc.linkCards : []);
    const linkCards = rawCards.map(normalizeLinkCard).filter(Boolean);

    const rawQuoted = src.quotedPost !== undefined ? src.quotedPost : contentSrc?.quotedPost;
    const quotedPost =
      depth < 1 && rawQuoted && typeof rawQuoted === 'object'
        ? createPostRecord({ ...rawQuoted, quotedPost: null, repostedPost: null }, depth + 1)
        : null;
    const quotedPostId = asStr(src.quotedPostId ?? contentSrc?.quotedPostId ?? quotedPost?.id ?? '');

    const rawReposted = src.repostedPost !== undefined ? src.repostedPost : contentSrc?.repostedPost;
    const repostedPost =
      depth < 1 && rawReposted && typeof rawReposted === 'object'
        ? createPostRecord({ ...rawReposted, quotedPost: null, repostedPost: null }, depth + 1)
        : null;
    const repostedPostId = asStr(src.repostedPostId ?? contentSrc?.repostedPostId ?? repostedPost?.id ?? '');
    const repostedBy = asStr(src.repostedBy ?? contentSrc?.repostedBy ?? '');
    const replyToAuthor = asStr(src.replyToAuthor ?? threadSrc?.replyToAuthor ?? '');
    const replyToPostId = asStr(src.replyToPostId ?? threadSrc?.replyToPostId ?? '');

    const likesLabel = asStr(src.likesLabel ?? metricsSrc?.likesLabel);
    const repliesLabel = asStr(src.repliesLabel ?? metricsSrc?.repliesLabel);
    const repostsLabel = asStr(src.repostsLabel ?? metricsSrc?.repostsLabel);

    const thread = normalizeThread(
      threadSrc
        ? {
            ...threadSrc,
            replyToAuthor: replyToAuthor || threadSrc.replyToAuthor,
            replyToPostId: replyToPostId || threadSrc.replyToPostId
          }
        : {
            depth: src.replyDepth ?? 0,
            parentAuthor: src.parentAuthor ?? '',
            isOp: src.isOp,
            hasExpandReplies: src.hasExpandReplies,
            expandRepliesLabel: src.expandRepliesLabel ?? '',
            replyToAuthor,
            replyToPostId
          }
    );

    const pk = asStr(src.pk).split('_')[0];
    const timestamp = Math.max(0, Math.floor(asFiniteNum(src.timestamp ?? src.ts, 0)));
    const likes = Math.max(0, Math.floor(asFiniteNum(src.likes ?? metricsSrc?.likes, TCO.parseCompactCount(likesLabel))));
    const replies = Math.max(0, Math.floor(asFiniteNum(src.replies ?? metricsSrc?.replies, TCO.parseCompactCount(repliesLabel))));
    const reposts = Math.max(0, Math.floor(asFiniteNum(src.reposts ?? metricsSrc?.reposts, TCO.parseCompactCount(repostsLabel))));

    return {
      schemaVersion: SCHEMA_VERSION,
      id: String(src.id ?? ''),
      pk,
      url: asStr(src.url),
      postHref: asStr(src.postHref),
      timestamp,
      ts: timestamp,
      rawTime: asStr(src.rawTime),
      author: {
        username,
        email: asStr(authorSrc?.email) || `${username}@threads.mail`,
        avatarUrl: asStr(src.avatarUrl ?? authorSrc?.avatarUrl),
        avatarLetter: asStr(authorSrc?.avatarLetter) || (username[0] || 'U').toUpperCase(),
        avatarColor: asStr(authorSrc?.avatarColor) || TCO.hashColor(username)
      },
      content: {
        text: asStr(src.text ?? contentSrc?.text),
        topicTag: asStr(src.topicTag ?? contentSrc?.topicTag),
        firstThread: String(src.firstThread ?? contentSrc?.firstThread ?? ''),
        media,
        linkCards,
        quotedPostId,
        quotedPost,
        repostedPostId,
        repostedPost,
        repostedBy
      },
      quotedPostId,
      repostedPostId,
      repostedBy,
      replyToAuthor,
      replyToPostId,
      metrics: {
        likesLabel,
        repliesLabel,
        repostsLabel,
        likes,
        replies,
        reposts
      },
      viewerState: {
        isLiked: Boolean(src.isLiked ?? viewerSrc?.isLiked),
        isSaved: Boolean(src.isSaved ?? viewerSrc?.isSaved)
      },
      thread,
      hasMedia: media.length > 0 || Boolean(repostedPost?.hasMedia)
    };
  }

  function withThreadMeta(post, threadPatch) {
    if (!post || typeof post !== 'object') return post;
    return {
      ...post,
      thread: normalizeThread({ ...(post.thread || {}), ...(threadPatch || {}) })
    };
  }

  function createTrendingItem(input) {
    const src = input && typeof input === 'object' ? input : {};
    const title = asStr(src.title);
    return {
      id: asStr(src.id) || (title ? `tr:${title}` : ''),
      kind: 'trending',
      title,
      summary: asStr(src.summary),
      countLabel: asStr(src.countLabel)
    };
  }

  function createSuggestedItem(input) {
    const src = input && typeof input === 'object' ? input : {};
    const username = asStr(src.username);
    return {
      id: asStr(src.id) || (username ? `sg:${username}` : ''),
      kind: 'suggested',
      username,
      displayName: asStr(src.displayName),
      bio: asStr(src.bio),
      followersLabel: asStr(src.followersLabel),
      isFollowing: Boolean(src.isFollowing),
      avatarLetter: asStr(src.avatarLetter) || (username[0] || 'U').toUpperCase(),
      avatarColor: asStr(src.avatarColor) || TCO.hashColor(username || 'u')
    };
  }

  function createDmThread(input) {
    const src = input && typeof input === 'object' ? input : {};
    const id = String(src.id ?? '');
    const name = asStr(src.name) || (id ? `Thread ${id.slice(-4)}` : 'Thread');
    return {
      id,
      name,
      partnerUsername: asStr(src.partnerUsername),
      preview: asStr(src.preview),
      timeLabel: asStr(src.timeLabel),
      lastActivityAt: Math.max(0, asFiniteNum(src.lastActivityAt, 0)),
      unread: Boolean(src.unread),
      isActive: Boolean(src.isActive),
      avatarUrl: asStr(src.avatarUrl),
      avatarLetter: asStr(src.avatarLetter) || (name[0] || 'M').toUpperCase(),
      avatarColor: asStr(src.avatarColor) || TCO.hashColor(name)
    };
  }

  function createDmSharedCard(input) {
    const src = input && typeof input === 'object' ? input : {};
    return {
      url: asStr(src.url),
      author: asStr(src.author),
      text: asStr(src.text),
      thumb: asStr(src.thumb)
    };
  }

  function normalizeDmReplyRef(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const id = asStr(raw.id).trim();
    const senderName = asStr(raw.senderName).trim();
    const text = asStr(raw.text);
    const hasMedia = Boolean(raw.hasMedia);
    if (!id && !senderName && !text && !hasMedia) return null;
    return {
      id,
      senderName,
      isSelf: Boolean(raw.isSelf),
      text,
      hasMedia
    };
  }

  function normalizeDmReactions(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const r of raw) {
      if (!r || typeof r !== 'object') continue;
      const emoji = asStr(r.emoji).trim();
      if (!emoji) continue;
      out.push({
        emoji,
        count: Math.max(1, Math.floor(asFiniteNum(r.count, 1))),
        senderNames: Array.isArray(r.senderNames) ? r.senderNames.map((n) => asStr(n).trim()).filter(Boolean) : [],
        viewerReacted: Boolean(r.viewerReacted)
      });
    }
    return out;
  }

  function createDmMessage(input) {
    const src = input && typeof input === 'object' ? input : {};
    const media = (Array.isArray(src.media) ? src.media : []).map(normalizeMediaItem).filter(Boolean);
    const sharedPosts = (Array.isArray(src.sharedPosts) ? src.sharedPosts : [])
      .filter((c) => c && typeof c === 'object')
      .map(createDmSharedCard);
    return {
      id: String(src.id ?? ''),
      kind: src.kind === 'divider' ? 'divider' : 'message',
      isSelf: Boolean(src.isSelf ?? src.isMine),
      text: asStr(src.text),
      timestamp: Math.max(0, asFiniteNum(src.timestamp, 0)),
      media,
      sharedPosts,
      hasMedia: media.length > 0 || Boolean(src.hasMedia),
      isUnavailable: Boolean(src.isUnavailable),
      replyTo: normalizeDmReplyRef(src.replyTo),
      reactions: normalizeDmReactions(src.reactions)
    };
  }

  function hasPostChanged(prev, next) {
    if (!prev || !next) return true;
    return (
      prev.timestamp !== next.timestamp ||
      prev.content.text !== next.content.text ||
      prev.content.firstThread !== next.content.firstThread ||
      prev.content.media.length !== next.content.media.length ||
      prev.content.linkCards.length !== next.content.linkCards.length ||
      (prev.quotedPostId || '') !== (next.quotedPostId || '') ||
      (prev.repostedPostId || '') !== (next.repostedPostId || '') ||
      (prev.replyToPostId || '') !== (next.replyToPostId || '') ||
      (prev.replyToAuthor || '') !== (next.replyToAuthor || '') ||
      prev.metrics.likesLabel !== next.metrics.likesLabel ||
      prev.metrics.repliesLabel !== next.metrics.repliesLabel ||
      prev.metrics.repostsLabel !== next.metrics.repostsLabel ||
      prev.viewerState.isLiked !== next.viewerState.isLiked ||
      Boolean(prev.viewerState?.isSaved) !== Boolean(next.viewerState?.isSaved) ||
      prev.thread.depth !== next.thread.depth ||
      prev.thread.hasExpandReplies !== next.thread.hasExpandReplies
    );
  }

  function preserveVideoPosters(prev, next) {
    if (!prev || !next) return next;
    const patchMedia = (oldMedia, newMedia) => {
      if (!oldMedia?.length || !newMedia?.length) return newMedia;
      const byKey = new Map(oldMedia.filter((m) => m.liveKey).map((m) => [m.liveKey, m]));
      return newMedia.map((m) => {
        if (m.type !== 'video' || m.poster || !m.liveKey) return m;
        const old = byKey.get(m.liveKey);
        return old?.poster ? { ...m, poster: old.poster } : m;
      });
    };
    const media = patchMedia(prev.content.media, next.content.media);
    const quotedPost =
      next.content.quotedPost && prev.content.quotedPost
        ? preserveVideoPosters(prev.content.quotedPost, next.content.quotedPost)
        : next.content.quotedPost;
    const repostedPost =
      next.content.repostedPost && prev.content.repostedPost
        ? preserveVideoPosters(prev.content.repostedPost, next.content.repostedPost)
        : next.content.repostedPost;
    return {
      ...next,
      content: { ...next.content, media, quotedPost, repostedPost }
    };
  }

  function dmMessageSignature(msg) {
    const replySig = msg.replyTo ? `${msg.replyTo.id || ''}:${msg.replyTo.text || ''}` : '';
    const reactSig = (Array.isArray(msg.reactions) ? msg.reactions : [])
      .map((r) => `${r.emoji || ''}:${r.count || 1}:${r.viewerReacted ? '1' : '0'}`)
      .join(',');
    return [
      msg.kind,
      msg.isSelf ? '1' : '0',
      msg.isUnavailable ? '1' : '0',
      msg.text || '',
      (msg.media || []).map((m) => m.url || m.poster || '').join(','),
      (msg.sharedPosts || []).map((s) => s.url).join(','),
      replySig,
      reactSig
    ].join('\x1f');
  }

  // Threads DM mounts only a virtualized slice (~20 rows) in [role="grid"].
  // Merge each new DOM slice into the accumulated history so scrolling up to
  // load older messages preserves newer ones at the bottom, while still
  // reflecting in-window Unsend deletions and incoming messages.
  function mergeDmHistory(existing, incoming, preferPrepend) {
    if (!incoming?.length) return existing || [];
    if (!existing?.length) return incoming.slice();

    const prevKeys = existing.map(dmMessageSignature);
    const nextKeys = incoming.map(dmMessageSignature);

    // 1. Incoming slice lies inside existing history (normal re-scrape / Unsend).
    const firstMatch = prevKeys.indexOf(nextKeys[0]);
    if (firstMatch !== -1) {
      const lastMatch = prevKeys.lastIndexOf(nextKeys[nextKeys.length - 1]);
      if (lastMatch >= firstMatch && Math.abs((lastMatch - firstMatch + 1) - incoming.length) <= 4) {
        return [...existing.slice(0, firstMatch), ...incoming, ...existing.slice(lastMatch + 1)];
      }
    }

    const limit = Math.min(existing.length, incoming.length);

    // 2. Tail of incoming overlaps head of existing (scrolled up / loaded older).
    for (let k = limit; k >= 1; k--) {
      let ok = true;
      for (let i = 0; i < k; i++) {
        if (nextKeys[incoming.length - k + i] !== prevKeys[i]) {
          ok = false;
          break;
        }
      }
      if (ok) return [...incoming, ...existing.slice(k)];
    }

    // 3. Head of incoming overlaps tail of existing (new message / scrolled down).
    for (let k = limit; k >= 1; k--) {
      let ok = true;
      for (let i = 0; i < k; i++) {
        if (prevKeys[existing.length - k + i] !== nextKeys[i]) {
          ok = false;
          break;
        }
      }
      if (ok) return [...existing.slice(0, existing.length - k), ...incoming];
    }

    // 4. Longest contiguous overlap >= 2 messages.
    let bestLen = 0;
    let bestP = -1;
    let bestN = -1;
    for (let pi = 0; pi < prevKeys.length; pi++) {
      for (let ni = 0; ni < nextKeys.length; ni++) {
        if (prevKeys[pi] !== nextKeys[ni]) continue;
        let len = 0;
        while (pi + len < prevKeys.length && ni + len < nextKeys.length && prevKeys[pi + len] === nextKeys[ni + len]) {
          len++;
        }
        if (len > bestLen) {
          bestLen = len;
          bestP = pi;
          bestN = ni;
        }
      }
    }
    if (bestLen >= 2) {
      const head = bestN > bestP ? incoming.slice(0, bestN) : existing.slice(0, bestP);
      const pRemain = existing.length - (bestP + bestLen);
      const nRemain = incoming.length - (bestN + bestLen);
      const tail =
        nRemain >= pRemain
          ? incoming.slice(bestN)
          : [...incoming.slice(bestN, bestN + bestLen), ...existing.slice(bestP + bestLen)];
      return [...head, ...tail];
    }

    // 5. Disjoint slice.
    return preferPrepend ? [...incoming, ...existing] : [...existing, ...incoming];
  }

  function createStandardBatch(source = 'relay', feedKey = null) {
    return {
      schemaVersion: SCHEMA_VERSION,
      source: asStr(source) || 'relay',
      feedKey: feedKey ? asStr(feedKey) : null,
      capturedAt: Date.now(),
      entities: {
        users: Object.create(null),
        posts: Object.create(null),
        dmThreads: Object.create(null),
        dmMessages: Object.create(null)
      },
      collections: {
        feedsByKey: Object.create(null),
        repliesByPostId: Object.create(null),
        ancestorsByPostId: Object.create(null),
        replyPageInfoByPostId: Object.create(null),
        dmMessageIdsByThreadId: Object.create(null),
        dmPageInfoByThreadId: Object.create(null)
      }
    };
  }

  TCO.Schema = {
    SCHEMA_VERSION,
    createStandardBatch,
    createUserRecord,
    createPostRecord,
    withThreadMeta,
    createTrendingItem,
    createSuggestedItem,
    createDmThread,
    createDmThreadRecord: createDmThread,
    createDmSharedCard,
    normalizeDmReplyRef,
    normalizeDmReactions,
    createDmMessage,
    createDmMessageRecord: createDmMessage,
    hasPostChanged,
    preserveVideoPosters,
    dmMessageSignature,
    mergeDmHistory
  };
})();

} catch (__tcoModErr) {
  try { window.__tcoDiag && window.__tcoDiag.report("app/schema.js", __tcoModErr); } catch (__tcoE) {}
}

/* ===== app/extractors/relay-parser.js ===== */
try {
(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});
  const U = TCO.ExtractUtils;

  function getBaseOrigin() {
    if (typeof window !== 'undefined' && window.location && /^https?:$/i.test(window.location.protocol)) {
      return window.location.origin;
    }
    if (typeof location !== 'undefined' && location && /^https?:$/i.test(location.protocol)) {
      return location.origin;
    }
    return 'https://www.threads.com';
  }

  function formatApiCount(n) {
    const num = Number(n);
    if (!Number.isFinite(num) || num <= 0) return '';
    if (num < 10000) return String(Math.round(num));
    if (num < 1000000) return `${(num / 1000).toFixed(1).replace(/\.0$/, '')}K`;
    return `${(num / 1000000).toFixed(1).replace(/\.0$/, '')}M`;
  }

  function normalizeFeedKey(key) {
    if (typeof TCO.Store?.normalizeFeedKey === 'function') {
      return TCO.Store.normalizeFeedKey(key);
    }
    const k = String(key || '').trim().toLowerCase();
    if (!k || k === 'home' || k === 'for_you' || k === 'foryou') return 'for_you';
    return k;
  }

  const SAVED_COLLECTION_KEY_RE = /^(saved_posts|saved_media|saved_posts_connection|saved_media_connection|xdt_api__v1__feed__saved)$/i;

  function hasSavedPayloadKeys(payload) {
    if (!payload || typeof payload !== 'object') return false;
    const stack = [payload];
    const visited = new WeakSet();
    let steps = 0;
    const MAX_SCAN_NODES = 6000;

    while (stack.length && steps < MAX_SCAN_NODES) {
      steps++;
      const cur = stack.pop();
      if (!cur || typeof cur !== 'object' || visited.has(cur)) continue;
      visited.add(cur);

      if (Array.isArray(cur)) {
        for (let i = cur.length - 1; i >= 0; i--) {
          const item = cur[i];
          if (typeof item === 'string') {
            if (/BarcelonaSaved/i.test(item)) return true;
          } else if (item && typeof item === 'object' && !visited.has(item)) {
            stack.push(item);
          }
        }
        continue;
      }

      for (const [key, val] of Object.entries(cur)) {
        if (SAVED_COLLECTION_KEY_RE.test(key) || /BarcelonaSaved/i.test(key)) {
          return true;
        }
        if (typeof val === 'string') {
          if (/BarcelonaSaved/i.test(val)) return true;
        } else if (val && typeof val === 'object' && !visited.has(val)) {
          stack.push(val);
        }
      }
    }
    return false;
  }

  function inferFeedKey(meta = null, pathname = '', rawPayload = null) {
    const fname = String(meta?.friendlyName || '');
    if (/BarcelonaLikedPageViewerQuery|LikedPageViewer|Liked/i.test(fname)) return 'liked';
    if (/BarcelonaSavedPageViewerQuery|BarcelonaSaved|SavedPageViewer|SavedPosts|saved_posts|saved_media|xdt_api__v1__feed__saved|Saved/i.test(fname)) return 'saved';
    if (/Following/i.test(fname)) return 'following';
    if (/Search/i.test(fname)) return 'search';
    if (/ForYou/i.test(fname)) return 'for_you';
    if (/Profile|UserPosts/i.test(fname)) return 'profile';
    if (hasSavedPayloadKeys(rawPayload)) return 'saved';

    const rawPath = String(
      pathname || (typeof location !== 'undefined' && location.pathname) || '/'
    );
    if (/^\/liked(\/|$)/i.test(rawPath)) return 'liked';
    if (/^\/saved(\/|$)/i.test(rawPath)) return 'other';
    if (/^\/following(\/|$)/i.test(rawPath)) return 'following';
    if (/^\/search(\/|$)/i.test(rawPath)) return 'search';
    if (/^\/@[^/]+\/?$/i.test(rawPath)) return 'profile';
    return 'for_you';
  }

  function pickImageUrls(candidates) {
    if (!Array.isArray(candidates) || !candidates.length) {
      return { url: '', thumbUrl: '' };
    }
    const url = String(candidates[0]?.url || '').trim();
    const sized = candidates
      .filter((c) => c && c.url && Number.isFinite(Number(c.width)) && Number(c.width) >= 320)
      .sort((a, b) => Number(a.width) - Number(b.width));
    const thumbUrl = String(sized[0]?.url || url).trim();
    return { url, thumbUrl };
  }

  function extractMediaFromRelayPost(rawPost) {
    const items = Array.isArray(rawPost?.carousel_media) && rawPost.carousel_media.length
      ? rawPost.carousel_media
      : [rawPost];
    const media = [];
    const seen = new Set();

    for (const item of items) {
      if (!item || typeof item !== 'object') continue;
      if (Array.isArray(item.video_versions) && item.video_versions.length) {
        const vidUrl = item.video_versions[0]?.url || '';
        const poster = item.image_versions2?.candidates?.[0]?.url || '';
        const key = vidUrl || poster;
        if (key && !seen.has(key)) {
          seen.add(key);
          media.push({
            type: 'video',
            url: vidUrl,
            poster,
            liveKey: '',
            isLiveStream: !vidUrl,
            alt: item.accessibility_caption || rawPost.accessibility_caption || ''
          });
        }
        continue;
      }
      const candidates = item.image_versions2?.candidates;
      if (Array.isArray(candidates) && candidates.length) {
        const { url: imgUrl, thumbUrl } = pickImageUrls(candidates);
        if (imgUrl && !seen.has(imgUrl)) {
          seen.add(imgUrl);
          media.push({
            type: 'image',
            url: imgUrl,
            thumbUrl,
            alt: item.accessibility_caption || rawPost.accessibility_caption || ''
          });
        }
      }
    }
    return media;
  }

  function extractTextFromRelayPost(rawPost) {
    const cap = rawPost?.caption?.text;
    if (typeof cap === 'string' && cap.trim()) return cap.trim();
    const frags = rawPost?.text_post_app_info?.text_fragments?.fragments;
    if (Array.isArray(frags) && frags.length) {
      return frags
        .map((f) => f?.plaintext || f?.text_fragment?.plaintext || '')
        .join('')
        .trim();
    }
    return '';
  }

  function extractLinkCardsFromRelayPost(rawPost) {
    const linkAtt = rawPost?.text_post_app_info?.link_preview_attachment;
    if (!linkAtt || typeof linkAtt !== 'object' || !linkAtt.url) return [];
    const origin = getBaseOrigin();
    const parsed = U?.safeParseUrl ? U.safeParseUrl(linkAtt.url, origin) : null;
    return [{
      url: linkAtt.url,
      domain: linkAtt.display_url || parsed?.hostname?.replace(/^www\./, '') || '',
      title: linkAtt.title || '',
      subtitle: '',
      thumb: linkAtt.image_url || ''
    }];
  }

  const loggedParentShapes = new Set();
  const PARENT_SHAPE_LOG_MAX = 10;

  function maybeLogParentShape(rawPost, appInfo) {
    if (!TCO.isDevBuild?.() || loggedParentShapes.size >= PARENT_SHAPE_LOG_MAX) return;
    const hasSignal = Boolean(
      appInfo?.share_info ||
      rawPost?.is_repost ||
      rawPost?.reposted_post ||
      rawPost?.reposted_by ||
      appInfo?.reply_to_author ||
      rawPost?.reply_to_author ||
      rawPost?.reply_to_post_id ||
      rawPost?.in_reply_to
    );
    if (!hasSignal) return;
    const shareKeys = appInfo?.share_info && typeof appInfo.share_info === 'object'
      ? Object.keys(appInfo.share_info).sort().join(',')
      : '';
    const rawKeys = Object.keys(rawPost || {}).filter((k) => /repost|quote|reply|share|parent/i.test(k)).sort().join(',');
    const sig = `${shareKeys}|${rawKeys}`;
    if (!sig || loggedParentShapes.has(sig)) return;
    loggedParentShapes.add(sig);
    console.debug('[TCO-PARENT-SHAPE]', {
      rawKeys,
      shareInfoShape: appInfo?.share_info ? redactDmShape(appInfo.share_info, 0, 3) : null,
      inReplyToShape: rawPost?.in_reply_to ? redactDmShape(rawPost.in_reply_to, 0, 3) : null
    });
  }

  function relayPostToRecord(rawPost, depth = 0) {
    if (!rawPost || typeof rawPost !== 'object') return null;
    const code = typeof rawPost.code === 'string' ? rawPost.code.trim() : '';
    if (!code || !/^[A-Za-z0-9_-]+$/.test(code)) return null;
    const takenAt = Number(rawPost.taken_at);
    if (!Number.isFinite(takenAt) || takenAt <= 1000000000) return null;
    const username = typeof rawPost.user?.username === 'string' ? rawPost.user.username.trim() : '';
    if (!username) return null;

    const origin = getBaseOrigin();
    const postHref = `/@${username}/post/${code}`;
    const url = `${origin}${postHref}`;
    const rawPk = String(rawPost.pk || rawPost.id || '').split('_')[0];
    const appInfo = rawPost.text_post_app_info || {};
    const quotedRaw = depth < 1 ? (appInfo.share_info?.quoted_post || rawPost.quoted_post) : null;
    const quotedPost = quotedRaw ? relayPostToRecord(quotedRaw, depth + 1) : null;

    const repostedRaw = depth < 1 ? (appInfo.share_info?.reposted_post || rawPost.reposted_post || null) : null;
    const repostedPost = repostedRaw ? relayPostToRecord(repostedRaw, depth + 1) : null;
    const repostedPostId = String(
      repostedPost?.id ||
      appInfo.share_info?.reposted_post_id ||
      rawPost.reposted_post_id ||
      ''
    ).trim();
    const reposterFromRaw = String(
      rawPost.reposted_by?.username ||
      appInfo.share_info?.reposted_by?.username ||
      ''
    ).trim();
    const repostedBy = reposterFromRaw || ((repostedPost || rawPost.is_repost) ? username : '');

    const replyToAuthor = String(
      appInfo.reply_to_author?.username ||
      rawPost.reply_to_author?.username ||
      rawPost.in_reply_to_user?.username ||
      rawPost.in_reply_to?.user?.username ||
      ''
    ).trim();
    const rawReplyId =
      appInfo.reply_to_post_code ||
      rawPost.reply_to_post_code ||
      rawPost.in_reply_to?.code ||
      appInfo.reply_to_post_id ||
      rawPost.reply_to_post_id ||
      rawPost.in_reply_to_post_id ||
      rawPost.in_reply_to?.pk ||
      rawPost.in_reply_to?.id ||
      '';
    const replyToPostId = String(rawReplyId || '').trim().split('_')[0];

    if (depth === 0 && !quotedPost && !repostedPost && !replyToAuthor && !replyToPostId) {
      maybeLogParentShape(rawPost, appInfo);
    }

    const likeCountNum = Number(rawPost.like_count);
    const replyCountNum = Number(appInfo.direct_reply_count);
    const repostCountNum = Number(appInfo.repost_count);

    return TCO.Schema.createPostRecord({
      id: code,
      pk: rawPk,
      username,
      avatarUrl: rawPost.user?.profile_pic_url || '',
      topicTag: appInfo.related_tags?.tag_name || '',
      url,
      postHref,
      timestamp: takenAt * 1000,
      rawTime: '',
      text: extractTextFromRelayPost(rawPost),
      media: extractMediaFromRelayPost(rawPost),
      linkCards: extractLinkCardsFromRelayPost(rawPost),
      quotedPostId: quotedPost?.id || '',
      quotedPost,
      repostedPostId,
      repostedPost,
      repostedBy,
      replyToAuthor,
      replyToPostId,
      likesLabel: formatApiCount(rawPost.like_count),
      repliesLabel: formatApiCount(appInfo.direct_reply_count),
      repostsLabel: formatApiCount(appInfo.repost_count),
      likes: Number.isFinite(likeCountNum) ? likeCountNum : undefined,
      replies: Number.isFinite(replyCountNum) ? replyCountNum : undefined,
      reposts: Number.isFinite(repostCountNum) ? repostCountNum : undefined,
      isLiked: Boolean(rawPost.has_liked),
      isSaved: Boolean(rawPost.has_viewer_saved ?? rawPost.has_saved ?? rawPost.viewer_has_saved ?? rawPost.is_saved)
    });
  }

  function normalizeRelayPayload(rawPayload, metaOrOpts = null, maybeOpts = {}) {
    let meta = null;
    let opts = maybeOpts || {};
    if (typeof metaOrOpts === 'string') {
      opts = { ...opts, focalPostId: metaOrOpts };
    } else if (metaOrOpts && typeof metaOrOpts === 'object') {
      meta = metaOrOpts;
    }

    const targetPostId = String(meta?.targetPostId || opts.targetPostId || opts.focalPostId || '');
    const targetPostPk = String(meta?.targetPostPk || opts.targetPostPk || '').split('_')[0];
    const source = String(meta?.source || opts.source || 'relay');
    const isUpward = Boolean(
      opts.isUpward ||
      /BarcelonaPostPageUpwardQuery/i.test(String(meta?.friendlyName || ''))
    );
    const isPermalink = source === 'permalink_sjs' || Boolean(meta?.targetPostId || opts.targetPostId || opts.detailOnly);
    const focalPostId = targetPostId;
    const feedKey = normalizeFeedKey(opts.feedKey || inferFeedKey(meta, opts.pathname || '', rawPayload));
    const batch = TCO.Schema.createStandardBatch(source, feedKey);
    if (!rawPayload || typeof rawPayload !== 'object') return batch;

    const isRootPost = (rec) => Boolean(
      rec &&
      ((targetPostId && rec.id === targetPostId) || (targetPostPk && rec.pk && rec.pk === targetPostPk))
    );

    const stack = [rawPayload];
    const visited = new WeakSet();
    const chains = [];
    const replyChains = [];
    const orderedFeedIds = [];
    const embeddedIds = new Set();
    const explicitUnsavedIds = new Set();
    let containingChain = null;
    let replyPageInfo = null;
    let replyPageInfoPriority = 0;
    let steps = 0;
    const MAX_NODES = 40000;

    const recordAncestors = (postId, ancestorRecs) => {
      if (!postId || !Array.isArray(ancestorRecs) || !ancestorRecs.length) return;
      const pid = String(postId);
      const ids = [];
      const seen = new Set([pid]);
      for (const rec of ancestorRecs) {
        const aid = typeof rec === 'string' ? rec : rec?.id;
        if (!aid || seen.has(aid)) continue;
        seen.add(aid);
        ids.push(aid);
      }
      if (ids.length) {
        batch.collections.ancestorsByPostId[pid] = ids;
      }
    };

    const considerReplyPageInfo = (pi, priority) => {
      if (!pi || typeof pi.has_next_page !== 'boolean') return;
      const incomingHasMore = Boolean(pi.has_next_page && pi.end_cursor);
      const currentHasMore = Boolean(replyPageInfo?.has_next_page && replyPageInfo?.end_cursor);
      if (!replyPageInfo) {
        replyPageInfo = pi;
        replyPageInfoPriority = priority;
        return;
      }
      if (currentHasMore && !incomingHasMore) return;
      if (priority > replyPageInfoPriority || (!currentHasMore && incomingHasMore)) {
        replyPageInfo = pi;
        replyPageInfoPriority = priority;
      }
    };

    const addUser = (rawUser) => {
      if (!rawUser || typeof rawUser !== 'object') return;
      const uname = typeof rawUser.username === 'string' ? rawUser.username.trim() : '';
      if (!uname) return;
      const prev = batch.entities.users[uname];
      batch.entities.users[uname] = TCO.Schema.createUserRecord({
        ...(prev || {}),
        username: uname,
        fullName: rawUser.full_name || prev?.fullName || '',
        avatarUrl: rawUser.profile_pic_url || prev?.avatarUrl || ''
      });
    };

    const recordPost = (rawPost) => {
      const rec = relayPostToRecord(rawPost);
      if (!rec) return null;
      addUser(rawPost?.user);
      const qRec = rec.content?.quotedPost;
      if (qRec && qRec.id && qRec.id !== rec.id) {
        const quotedRawUser = rawPost?.text_post_app_info?.share_info?.quoted_post?.user || rawPost?.quoted_post?.user;
        addUser(quotedRawUser);
        batch.entities.posts[qRec.id] = qRec;
        embeddedIds.add(qRec.id);
      }
      const rRec = rec.content?.repostedPost;
      if (rRec && rRec.id && rRec.id !== rec.id) {
        const repostedRawUser = rawPost?.text_post_app_info?.share_info?.reposted_post?.user || rawPost?.reposted_post?.user;
        addUser(repostedRawUser);
        batch.entities.posts[rRec.id] = rRec;
        embeddedIds.add(rRec.id);
      }
      if (rawPost && (
        rawPost.has_viewer_saved === false ||
        rawPost.has_saved === false ||
        rawPost.viewer_has_saved === false ||
        rawPost.is_saved === false
      )) {
        explicitUnsavedIds.add(rec.id);
      }
      batch.entities.posts[rec.id] = rec;
      return rec;
    };

    const isRawPostLike = (obj) => Boolean(
      obj &&
      typeof obj === 'object' &&
      typeof obj.code === 'string' &&
      (typeof obj.taken_at === 'number' || typeof obj.taken_at === 'string') &&
      obj.user
    );

    const parseThreadItems = (arr) => {
      const recs = [];
      for (const item of arr) {
        const rec = recordPost(item?.post || item?.media || item);
        if (rec) recs.push(rec);
      }
      return recs;
    };

    const extractListContainer = (arr, isEdgeList = false) => {
      for (const entry of arr) {
        const item = (entry?.node && typeof entry.node === 'object') ? entry.node : entry;
        if (!item || typeof item !== 'object') continue;
        const threadItems = Array.isArray(item.thread_items) && item.thread_items.length
          ? item.thread_items
          : (Array.isArray(item.thread?.thread_items) && item.thread.thread_items.length
            ? item.thread.thread_items
            : (Array.isArray(item.text_post_app_thread?.thread_items) && item.text_post_app_thread.thread_items.length
              ? item.text_post_app_thread.thread_items
              : null));
        if (threadItems) {
          const recs = parseThreadItems(threadItems);
          if (recs.length) {
            chains.push(recs);
            if (recs[0]?.id) orderedFeedIds.push(recs[0].id);
          }
        } else if (item.media && typeof item.media === 'object') {
          const rawMedia = item.media.post && typeof item.media.post === 'object' ? item.media.post : item.media;
          const rec = recordPost(rawMedia);
          if (rec?.id) orderedFeedIds.push(rec.id);
        } else if (item.post && typeof item.post === 'object') {
          const rec = recordPost(item.post);
          if (rec?.id) orderedFeedIds.push(rec.id);
        } else if (item.saved_post && typeof item.saved_post === 'object') {
          const rec = recordPost(item.saved_post);
          if (rec?.id) orderedFeedIds.push(rec.id);
        } else if (item.saved_media && typeof item.saved_media === 'object') {
          const rec = recordPost(item.saved_media);
          if (rec?.id) orderedFeedIds.push(rec.id);
        } else if (isRawPostLike(item)) {
          const rec = recordPost(item);
          if (rec?.id) orderedFeedIds.push(rec.id);
        }
      }
    };

    while (stack.length && steps < MAX_NODES) {
      steps++;
      const cur = stack.pop();
      if (!cur || typeof cur !== 'object' || visited.has(cur)) continue;
      visited.add(cur);

      if (Array.isArray(cur)) {
        for (let i = cur.length - 1; i >= 0; i--) {
          if (cur[i] && typeof cur[i] === 'object') stack.push(cur[i]);
        }
        continue;
      }

      if (Array.isArray(cur.edges) && cur.edges.length) {
        extractListContainer(cur.edges, true);
      }
      if (Array.isArray(cur.items) && cur.items.length) {
        extractListContainer(cur.items, false);
      }
      if (Array.isArray(cur.results) && cur.results.length) {
        extractListContainer(cur.results, false);
      }
      if (Array.isArray(cur.saved_posts) && cur.saved_posts.length) {
        extractListContainer(cur.saved_posts, false);
      }
      if (Array.isArray(cur.saved_media) && cur.saved_media.length) {
        extractListContainer(cur.saved_media, false);
      }

      if (Array.isArray(cur.thread_items) && cur.thread_items.length) {
        const recs = parseThreadItems(cur.thread_items);
        if (recs.length) {
          chains.push(recs);
          if (recs[0]?.id) orderedFeedIds.push(recs[0].id);
        }
      }

      if (cur.containing_thread && Array.isArray(cur.containing_thread.thread_items)) {
        const recs = parseThreadItems(cur.containing_thread.thread_items);
        if (recs.length) containingChain = recs;
      }

      if (Array.isArray(cur.reply_threads) && cur.reply_threads.length) {
        if (cur.page_info && typeof cur.page_info.has_next_page === 'boolean') {
          considerReplyPageInfo(cur.page_info, 2);
        }
        for (const rt of cur.reply_threads) {
          if (Array.isArray(rt?.thread_items) && rt.thread_items.length) {
            const recs = parseThreadItems(rt.thread_items);
            if (recs.length) replyChains.push(recs);
          }
        }
      }

      if (cur.direct_replies?.page_info && typeof cur.direct_replies.page_info.has_next_page === 'boolean') {
        considerReplyPageInfo(cur.direct_replies.page_info, 3);
      } else if (cur.reply_threads_connection?.page_info && typeof cur.reply_threads_connection.page_info.has_next_page === 'boolean') {
        considerReplyPageInfo(cur.reply_threads_connection.page_info, 3);
      } else if (
        cur.page_info &&
        typeof cur.page_info.has_next_page === 'boolean' &&
        (Array.isArray(cur.edges) || Array.isArray(cur.reply_threads)) &&
        (focalPostId || containingChain || replyChains.length > 0)
      ) {
        considerReplyPageInfo(cur.page_info, 1);
      }

      if (cur.media && typeof cur.media === 'object') {
        recordPost(cur.media);
      } else if (cur.post && typeof cur.post === 'object') {
        recordPost(cur.post);
      } else if (isRawPostLike(cur)) {
        recordPost(cur);
      }

      const vals = Object.values(cur);
      for (let i = vals.length - 1; i >= 0; i--) {
        const val = vals[i];
        if (val && typeof val === 'object' && !visited.has(val)) {
          stack.push(val);
        }
      }
    }

    const matchFocalInEntities = () => {
      if (targetPostId && batch.entities.posts[targetPostId]) return batch.entities.posts[targetPostId];
      if (targetPostPk) {
        for (const p of Object.values(batch.entities.posts)) {
          if (p && p.pk === targetPostPk) return p;
        }
      }
      return null;
    };
    const focalRec = matchFocalInEntities() ||
      (containingChain ? (containingChain.find(isRootPost) || containingChain[containingChain.length - 1]) : null);
    const detailId = targetPostId || ((replyChains.length > 0 || containingChain) ? (focalRec?.id || '') : '');
    const replyIds = new Set();

    if (detailId && (isPermalink || isUpward || replyChains.length > 0 || containingChain || (focalPostId && chains.length > 0))) {
      const mainPost = matchFocalInEntities() || focalRec || null;
      const opAuthor = mainPost?.author?.username || String(opts.opAuthor || meta?.opAuthor || '');

      const seenIds = new Set([detailId]);
      if (mainPost?.id) seenIds.add(mainPost.id);
      const focalChain = containingChain || (detailId ? chains.find((ch) => ch.some((r) => isRootPost(r) || r?.id === detailId)) : null);
      const focalIdx = focalChain
        ? focalChain.findIndex((c) => isRootPost(c) || c?.id === detailId)
        : -1;
      if (focalChain && focalIdx >= 0) {
        if (focalIdx > 0) {
          recordAncestors(detailId, focalChain.slice(0, focalIdx));
        }
        for (let i = 0; i <= focalIdx; i++) {
          if (focalChain[i]?.id) seenIds.add(focalChain[i].id);
        }
      } else if (containingChain) {
        const anc = [];
        for (const c of containingChain) {
          if (!c?.id) continue;
          seenIds.add(c.id);
          if (c.id !== detailId && !isRootPost(c)) anc.push(c);
        }
        if (anc.length) recordAncestors(detailId, anc);
      }

      if (isUpward) {
        if (!batch.collections.ancestorsByPostId[detailId]?.length) {
          const upwardAnc = [];
          const pickUpward = (rec) => {
            if (!rec?.id || rec.id === detailId || isRootPost(rec) || embeddedIds.has(rec.id)) return;
            upwardAnc.push(rec);
          };
          for (const ch of chains) {
            if (focalChain && ch === focalChain) continue;
            for (const c of ch || []) pickUpward(c);
          }
          for (const fid of orderedFeedIds) {
            pickUpward(batch.entities.posts[fid]);
          }
          for (const rec of Object.values(batch.entities.posts)) {
            pickUpward(rec);
          }
          recordAncestors(detailId, upwardAnc);
        }
      } else {
        const targetChains = [];
        for (const ch of replyChains) {
          targetChains.push(ch);
        }
        if (isPermalink || !replyChains.length) {
          for (const ch of chains) {
            if (!Array.isArray(ch) || !ch.length) continue;
            if (focalChain && ch === focalChain) continue;
            targetChains.push(ch);
          }
        }

        const replies = [];
        const pushReply = (item, depth, parentAuthor) => {
          if (!item?.id || isRootPost(item) || seenIds.has(item.id) || embeddedIds.has(item.id)) return;
          seenIds.add(item.id);
          const isOp = Boolean(opAuthor && item.author?.username === opAuthor);
          const replyRec = TCO.Schema.withThreadMeta(item, {
            isOp,
            depth,
            parentAuthor
          });
          batch.entities.posts[replyRec.id] = replyRec;
          replies.push(replyRec);
          replyIds.add(replyRec.id);
        };

        if (focalChain && focalIdx >= 0 && focalIdx + 1 < focalChain.length) {
          for (let i = focalIdx + 1; i < focalChain.length; i++) {
            pushReply(focalChain[i], 0, '');
          }
        }

        for (const chain of targetChains) {
          const rootAuthor = chain[0]?.author?.username || '';
          for (let i = 0; i < chain.length; i++) {
            pushReply(chain[i], i === 0 ? 0 : 1, i === 0 ? '' : rootAuthor);
          }
        }

        if (isPermalink) {
          for (const fid of orderedFeedIds) {
            const rec = batch.entities.posts[fid];
            if (rec) pushReply(rec, 0, '');
          }
          for (const rec of Object.values(batch.entities.posts)) {
            pushReply(rec, 0, '');
          }
        }

        if (replies.length) {
          batch.collections.repliesByPostId[detailId] = replies.map((r) => r.id);
        }
        if (replyPageInfo) {
          batch.collections.replyPageInfoByPostId[detailId] = {
            endCursor: replyPageInfo.end_cursor ? String(replyPageInfo.end_cursor) : '',
            hasNextPage: Boolean(replyPageInfo.has_next_page && replyPageInfo.end_cursor),
            loadingMore: false
          };
        }
      }
    }

    const isDetailPayload = Boolean(isPermalink || isUpward || targetPostId || containingChain || replyChains.length > 0);
    if (!isDetailPayload) {
      for (const ch of chains) {
        if (!Array.isArray(ch) || ch.length < 2) continue;
        for (let i = 1; i < ch.length; i++) {
          const curRec = ch[i];
          const prevRec = ch[i - 1];
          if (!curRec?.id || !prevRec?.id) continue;
          recordAncestors(curRec.id, ch.slice(0, i));
          const stored = batch.entities.posts[curRec.id];
          if (stored) {
            const nextReplyAuthor = stored.replyToAuthor || prevRec.author?.username || '';
            const nextReplyId = stored.replyToPostId || prevRec.id || '';
            if (nextReplyAuthor !== stored.replyToAuthor || nextReplyId !== stored.replyToPostId) {
              batch.entities.posts[curRec.id] = {
                ...stored,
                replyToAuthor: nextReplyAuthor,
                replyToPostId: nextReplyId,
                thread: {
                  ...stored.thread,
                  replyToAuthor: nextReplyAuthor,
                  replyToPostId: nextReplyId
                }
              };
            }
          }
        }
      }

      const seenFeed = new Set();
      const feedIds = [];
      for (const id of orderedFeedIds) {
        if (!id || seenFeed.has(id) || replyIds.has(id) || embeddedIds.has(id)) continue;
        seenFeed.add(id);
        feedIds.push(id);
      }
      for (const id of Object.keys(batch.entities.posts)) {
        if (!seenFeed.has(id) && !replyIds.has(id) && !embeddedIds.has(id)) {
          seenFeed.add(id);
          feedIds.push(id);
        }
      }
      if (feedIds.length) {
        batch.collections.feedsByKey[feedKey] = feedIds;
        if (feedKey === 'saved') {
          for (const fid of feedIds) {
            const rec = batch.entities.posts[fid];
            if (rec && !explicitUnsavedIds.has(fid) && !rec.viewerState?.isSaved) {
              batch.entities.posts[fid] = {
                ...rec,
                viewerState: { ...rec.viewerState, isSaved: true }
              };
            }
          }
        }
      }
    }

    return batch;
  }

  let cachedViewerUserId = '';
  let cachedViewerFbid = '';

  function detectViewerUserId(payload) {
    if (payload && typeof payload === 'object') {
      const cand =
        payload.viewer_id ||
        payload.viewer?.pk ||
        payload.viewer?.id ||
        payload.inbox?.viewer_id ||
        payload.direct_inbox?.viewer_id ||
        payload.data?.viewer?.user?.pk ||
        payload.data?.viewer?.user?.id ||
        '';
      if (cand) {
        cachedViewerUserId = String(cand);
        return cachedViewerUserId;
      }
    }
    if (!cachedViewerUserId && typeof document !== 'undefined' && typeof document.cookie === 'string') {
      try {
        const m = document.cookie.match(/(?:^|;\s*)ds_user_id=(\d+)/);
        if (m) cachedViewerUserId = m[1];
      } catch (_) {}
    }
    return cachedViewerUserId;
  }

  function detectSlideViewerIds(payload) {
    let viewerIgid = detectViewerUserId(payload);
    let viewerFbid = cachedViewerFbid;
    if (!payload || typeof payload !== 'object') {
      return { viewerIgid, viewerFbid };
    }

    const visited = new WeakSet();
    const stack = [payload];
    const userPairs = [];
    let steps = 0;
    const MAX_STEPS = 20000;

    while (stack.length && steps < MAX_STEPS) {
      steps++;
      const cur = stack.pop();
      if (!cur || typeof cur !== 'object' || visited.has(cur)) continue;
      visited.add(cur);

      if (Array.isArray(cur)) {
        for (let i = cur.length - 1; i >= 0; i--) {
          if (cur[i] && typeof cur[i] === 'object') stack.push(cur[i]);
        }
        continue;
      }

      for (const [k, val] of Object.entries(cur)) {
        if (/^get_slide_mailbox_/i.test(k) && val && typeof val === 'object' && val.id) {
          viewerFbid = String(val.id).trim();
          if (viewerFbid) cachedViewerFbid = viewerFbid;
        }
        if (val && typeof val === 'object' && !visited.has(val)) {
          stack.push(val);
        }
      }

      const rawUser = cur.as_micg_interface && typeof cur.as_micg_interface === 'object'
        ? cur.as_micg_interface
        : cur;
      const uid = rawUser.id ? String(rawUser.id).trim() : '';
      const uIgid = String(rawUser.igid || rawUser.linked_ig_user_igid || '').trim();
      if (uid && uIgid && (cur.__typename === 'THMessagingUser' || rawUser.__typename === 'THMessagingUser' || rawUser.igid || rawUser.linked_ig_user_igid)) {
        userPairs.push({ fbid: uid, igid: uIgid });
      }
    }

    for (const pair of userPairs) {
      if (viewerIgid && pair.igid === viewerIgid && !viewerFbid) {
        viewerFbid = pair.fbid;
        cachedViewerFbid = viewerFbid;
      } else if (viewerFbid && pair.fbid === viewerFbid && !viewerIgid) {
        viewerIgid = pair.igid;
        cachedViewerUserId = viewerIgid;
      }
    }

    return { viewerIgid, viewerFbid };
  }

  function formatDmTimestampMs(raw) {
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return 0;
    if (n > 1e14) return Math.floor(n / 1000);
    if (n < 1e12) return Math.floor(n * 1000);
    return Math.floor(n);
  }

  function formatDmTimeLabel(tsMs) {
    if (!tsMs || tsMs <= 0) return '';
    if (typeof TCO.formatTimestamp === 'function') {
      const lang = TCO.Store?.getActive?.()?.lang?.() || 'en';
      return TCO.formatTimestamp(tsMs, lang)?.short || '';
    }
    return '';
  }

  function extractDmItemText(item) {
    if (!item || typeof item !== 'object') return '';
    const candidates = [
      item.text,
      item.message,
      item.action_log?.description,
      item.link?.text,
      item.placeholder?.message
    ];
    for (const c of candidates) {
      if (typeof c === 'string' && c.trim()) return c.trim();
    }
    return '';
  }

  function extractDmItemMedia(item) {
    const media = [];
    const seen = new Set();
    const pushObj = (obj) => {
      if (!obj || typeof obj !== 'object') return;
      if (Array.isArray(obj.video_versions) && obj.video_versions.length) {
        const url = obj.video_versions[0]?.url || '';
        const poster = obj.image_versions2?.candidates?.[0]?.url || '';
        const key = url || poster;
        if (key && !seen.has(key)) {
          seen.add(key);
          media.push({ type: 'video', url, poster, liveKey: '', isLiveStream: !url, alt: '' });
        }
        return;
      }
      const imgUrl = obj.image_versions2?.candidates?.[0]?.url || '';
      if (imgUrl && !seen.has(imgUrl)) {
        seen.add(imgUrl);
        media.push({ type: 'image', url: imgUrl, alt: '' });
      }
    };

    pushObj(item.media);
    pushObj(item.visual_media?.media);
    pushObj(item.raven_media);
    const gifUrl = item.animated_media?.images?.fixed_height?.url || item.animated_media?.images?.original?.url || '';
    if (gifUrl && !seen.has(gifUrl)) {
      seen.add(gifUrl);
      media.push({ type: 'image', url: gifUrl, alt: 'GIF' });
    }
    return media;
  }

  function extractDmItemSharedPosts(item) {
    const origin = getBaseOrigin();
    const cards = [];
    const seen = new Set();

    const addShare = (share) => {
      if (!share || typeof share !== 'object') return;
      const post = share.media || share.clip || share.video || share;
      const code = post.code || share.code || '';
      const author = post.user?.username || share.user?.username || share.header_title_text || '';
      const rawUrl = share.action_url || share.target_url || share.url || (author && code ? `/@${author}/post/${code}` : '');
      const parsed = rawUrl && U?.safeParseUrl ? U.safeParseUrl(rawUrl, origin) : null;
      const url = parsed?.href || rawUrl || '';
      if (!url || seen.has(url)) return;
      seen.add(url);
      const text = post.caption?.text || share.title_text || share.subtitle_text || share.preview_text || '';
      const thumb =
        post.image_versions2?.candidates?.[0]?.url ||
        share.preview_url ||
        share.header_icon_url ||
        '';
      cards.push(TCO.Schema.createDmSharedCard({ url, author, text, thumb }));
    };

    if (item.media_share) addShare(item.media_share);
    if (item.clip?.clip) addShare(item.clip.clip);
    if (item.felix_share?.video) addShare(item.felix_share.video);
    if (Array.isArray(item.xma_media_share)) {
      for (const x of item.xma_media_share) addShare(x);
    } else if (item.xma_media_share) {
      addShare(item.xma_media_share);
    }
    if (item.link?.link_context?.link_url) {
      addShare({
        url: item.link.link_context.link_url,
        title_text: item.link.link_context.link_title || '',
        preview_url: item.link.link_context.link_image_url || ''
      });
    }
    return cards;
  }

  const loggedDmShapes = new Set();
  const DM_SHAPE_LOG_MAX = 10;
  const loggedDmMetaShapes = { reactions: 0, replied_to_message: 0 };
  const DM_META_SHAPE_LOG_MAX = 5;

  function logDmMetaShape(kind, rawVal) {
    if (!TCO.isDevBuild?.()) return;
    if ((loggedDmMetaShapes[kind] || 0) >= DM_META_SHAPE_LOG_MAX) return;
    loggedDmMetaShapes[kind] = (loggedDmMetaShapes[kind] || 0) + 1;
    console.warn('[TCO-DM-META-SHAPE]', { kind, shape: redactDmShape(rawVal, 0, 4) });
  }

  function hasMeaningfulDmValue(val, depth = 0) {
    if (val === null || val === undefined || val === '' || val === false || val === 0) return false;
    if (typeof val !== 'object') return true;
    if (depth >= 3) return true;
    if (Array.isArray(val)) return val.some((item) => hasMeaningfulDmValue(item, depth + 1));
    for (const [k, v] of Object.entries(val)) {
      if (k === '__typename') continue;
      if (hasMeaningfulDmValue(v, depth + 1)) return true;
    }
    return false;
  }
  const DM_TEXT_KEYS = new Set([
    'text_body',
    'xma_text_body',
    'threads_post_share_text_body',
    'threads_post_text_body',
    'body_text',
    'text',
    'body',
    'plaintext',
    'plain_text',
    'message',
    'snippet',
    'caption',
    'title_text'
  ]);
  const DM_SKIP_TEXT_SUBTREES = new Set(['xma', 'xma_attachment', 'shared_post', 'placeholder']);
  const DM_HTTP_URL_RE = /^https?:\/\/\S+$/i;

  function collectSlideContentObjects(rawContent) {
    if (!rawContent || typeof rawContent !== 'object' || Array.isArray(rawContent)) return [];
    const objs = [];
    const seen = new Set();
    const addObj = (o) => {
      if (!o || typeof o !== 'object' || Array.isArray(o) || seen.has(o)) return;
      seen.add(o);
      objs.push(o);
    };
    addObj(rawContent);
    addObj(rawContent.as_micg_interface);
    for (const [k, v] of Object.entries(rawContent)) {
      if (!k.startsWith('as_') || !v || typeof v !== 'object' || Array.isArray(v)) continue;
      addObj(v);
      addObj(v.as_micg_interface);
    }
    return objs;
  }

  function findNestedSlideText(roots, maxDepth = 4) {
    const visited = new WeakSet();
    const walk = (node, depth) => {
      if (!node || typeof node !== 'object' || depth > maxDepth || visited.has(node)) return '';
      visited.add(node);
      if (Array.isArray(node)) {
        for (const item of node) {
          const hit = walk(item, depth + 1);
          if (hit) return hit;
        }
        return '';
      }
      const entries = Object.entries(node);
      for (const [k, v] of entries) {
        if (k === '__typename' || !DM_TEXT_KEYS.has(k) || typeof v !== 'string') continue;
        const trimmed = v.trim();
        if (trimmed && !DM_HTTP_URL_RE.test(trimmed)) return trimmed;
      }
      if (depth >= maxDepth) return '';
      for (const [k, v] of entries) {
        if (k === '__typename' || DM_SKIP_TEXT_SUBTREES.has(k) || !v || typeof v !== 'object') continue;
        const hit = walk(v, depth + 1);
        if (hit) return hit;
      }
      return '';
    };
    for (const root of roots) {
      const hit = walk(root, 0);
      if (hit) return hit;
    }
    return '';
  }

  function redactDmShape(val, depth = 0, maxDepth = 4, visited = new WeakSet()) {
    if (val === null || val === undefined) return val;
    if (typeof val === 'string') return `<str:${val.length}>`;
    if (typeof val !== 'object') return typeof val;
    if (visited.has(val)) return '<circular>';
    if (depth >= maxDepth) return Array.isArray(val) ? '[Array]' : '{Object}';
    visited.add(val);
    if (Array.isArray(val)) {
      return val.slice(0, 5).map((item) => redactDmShape(item, depth + 1, maxDepth, visited));
    }
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      if (k === '__typename' && typeof v === 'string') {
        out[k] = v;
      } else {
        out[k] = redactDmShape(v, depth + 1, maxDepth, visited);
      }
    }
    return out;
  }

  function isNonNullPlaceholder(ph) {
    return ph !== null && ph !== undefined && ph !== '' && ph !== false;
  }

  function extractSlideMessageContent(mi, rawMsg, { silent = false } = {}) {
    const origin = getBaseOrigin();
    const rawContent = mi?.content !== undefined ? mi.content : rawMsg?.content;
    const contentObjs = collectSlideContentObjects(rawContent);
    let isUnavailable = false;

    let text = '';
    if (typeof rawContent === 'string') {
      text = rawContent.trim();
    } else if (contentObjs.length) {
      for (const cObj of contentObjs) {
        const candidates = [
          cObj.text_body,
          cObj.xma_text_body,
          cObj.threads_post_share_text_body,
          cObj.threads_post_text_body,
          cObj.body_text,
          cObj.text,
          cObj.body,
          cObj.plaintext,
          cObj.plain_text,
          cObj.message,
          cObj.snippet,
          cObj.caption?.text,
          cObj.title_text,
          cObj.text_body?.text,
          cObj.xma_text_body?.text,
          cObj.threads_post_share_text_body?.text,
          cObj.threads_post_text_body?.text,
          cObj.body_text?.text,
          cObj.text?.text,
          cObj.text?.body,
          cObj.text_with_entities?.text,
          cObj.body?.text,
          cObj.message?.text,
          cObj.snippet?.text,
          cObj.rich_text?.text,
          cObj.formatted_text?.text
        ];
        for (const c of candidates) {
          if (typeof c === 'string' && c.trim()) {
            text = c.trim();
            break;
          }
        }
        if (text) break;
      }
    }
    if (!text) {
      const msgCandidates = [mi?.text_body, mi?.text, mi?.snippet, mi?.body, mi?.message, mi?.action_log?.description, mi?.link?.text];
      for (const c of msgCandidates) {
        if (typeof c === 'string' && c.trim()) {
          text = c.trim();
          break;
        }
      }
    }
    if (!text && contentObjs.length) {
      text = findNestedSlideText(contentObjs, 4);
    }

    const media = [];
    const seenMedia = new Set();
    const pushMediaItem = (m) => {
      if (!m || !m.url && !m.poster) return;
      const key = m.url || m.poster;
      if (!key || seenMedia.has(key)) return;
      seenMedia.add(key);
      media.push(m);
    };
    for (const m of extractDmItemMedia(mi)) pushMediaItem(m);
    for (const cObj of contentObjs) {
      for (const m of extractDmItemMedia(cObj)) pushMediaItem(m);
    }

    const pushSlideAttachment = (att) => {
      if (!att || typeof att !== 'object') return;
      const a = att.as_micg_interface || att;
      const webpUrl = String(a.attachment_webp_url || '').trim();
      const mp4Url = String(a.attachment_mp4_url || '').trim();
      const previewCdn = String(a.preview_cdn_url || '').trim();
      const defaultAlt = String(a.accessibility_caption || (a.is_sticker ? 'Sticker' : ((webpUrl || mp4Url) ? 'GIF' : '')));

      if (webpUrl && /^https?:/i.test(webpUrl)) {
        pushMediaItem({
          type: 'image',
          url: webpUrl,
          alt: defaultAlt
        });
        return;
      }

      const isAudioAtt = /audio|voice/i.test(String(a.__typename || a.attachment_type || ''));
      if (isAudioAtt) {
        const audioUrl = [
          a.audio_url,
          a.voice_url,
          a.playable_url,
          a.attachment_cdn_url,
          a.attachment_cdn_fallback_url
        ].find((u) => typeof u === 'string' && /^https?:/i.test(u));
        if (audioUrl) {
          pushMediaItem({ type: 'audio', url: audioUrl.trim(), alt: 'Audio' });
          return;
        }
      }

      const isVideoAtt = /video/i.test(String(a.__typename || a.attachment_type || ''));
      const vidUrl = String(
        (mp4Url && /^https?:/i.test(mp4Url) ? mp4Url : '') ||
        a.playable_url ||
        a.video_url ||
        a.video_versions?.[0]?.url ||
        (isVideoAtt ? (a.attachment_cdn_url || a.attachment_cdn_fallback_url || '') : '')
      ).trim();
      const imgUrl = String(
        vidUrl
          ? (
              previewCdn ||
              a.image_uri ||
              a.image_url ||
              a.preview_url ||
              a.image_versions2?.candidates?.[0]?.url ||
              a.uri ||
              ''
            )
          : (
              a.attachment_cdn_url ||
              a.image_uri ||
              a.image_url ||
              previewCdn ||
              a.preview_url ||
              a.image_versions2?.candidates?.[0]?.url ||
              a.attachment_cdn_fallback_url ||
              a.uri ||
              a.url ||
              ''
            )
      ).trim();
      if (vidUrl) {
        pushMediaItem({
          type: 'video',
          url: vidUrl,
          poster: imgUrl,
          liveKey: '',
          isLiveStream: false,
          alt: defaultAlt
        });
      } else if (imgUrl && /^https?:/i.test(imgUrl)) {
        const item = {
          type: 'image',
          url: imgUrl,
          alt: defaultAlt
        };
        if (previewCdn && /^https?:/i.test(previewCdn)) {
          item.thumbUrl = previewCdn;
        }
        pushMediaItem(item);
      }
    };

    const attSources = [mi?.attachments, mi?.media, mi?.images, mi?.videos, mi?.animated_media];
    for (const cObj of contentObjs) {
      attSources.push(cObj.attachments, cObj.media, cObj.images, cObj.videos, cObj.animated_media);
    }
    for (const src of attSources) {
      if (Array.isArray(src)) {
        for (const a of src) pushSlideAttachment(a);
      } else if (src && typeof src === 'object') {
        if (Array.isArray(src.nodes)) {
          for (const a of src.nodes) pushSlideAttachment(a);
        } else {
          pushSlideAttachment(src);
        }
      }
    }

    const audioNodes = [
      mi?.audio,
      mi?.voice_media?.media?.audio,
      ...contentObjs.flatMap((cObj) => [cObj?.audio, cObj?.voice_media?.media?.audio])
    ];
    for (const audioObj of audioNodes) {
      if (!audioObj || typeof audioObj !== 'object') continue;
      const audioUrl = [audioObj.audio_src, audioObj.audio_url, audioObj.playable_url]
        .find((u) => typeof u === 'string' && /^https?:/i.test(u));
      if (audioUrl) {
        pushMediaItem({ type: 'audio', url: audioUrl.trim(), alt: 'Audio' });
      }
    }

    const sharedPosts = [];
    const seenShared = new Set();
    const pushSharedCard = (sp) => {
      if (!sp || !sp.url) return;
      const postMatch = String(sp.url).match(/\/post\/([A-Za-z0-9_-]+)/);
      const dedupKey = postMatch ? `post:${postMatch[1]}` : sp.url;
      if (seenShared.has(sp.url) || seenShared.has(dedupKey)) return;
      seenShared.add(sp.url);
      seenShared.add(dedupKey);
      sharedPosts.push(sp);
    };
    for (const sp of extractDmItemSharedPosts(mi)) pushSharedCard(sp);
    for (const cObj of contentObjs) {
      for (const sp of extractDmItemSharedPosts(cObj)) pushSharedCard(sp);
    }

    for (const cObj of contentObjs) {
      if (typeof cObj.threads_post_json !== 'string' || !cObj.threads_post_json.trim()) continue;
      let parsedJson = null;
      try {
        parsedJson = JSON.parse(cObj.threads_post_json);
      } catch (_) {}
      if (!parsedJson || typeof parsedJson !== 'object') continue;
      const postObj = parsedJson.post || parsedJson.media || parsedJson;
      if (!postObj || typeof postObj !== 'object') continue;
      const code = String(postObj.code || parsedJson.code || '').trim();
      const author = String(
        postObj.user?.username ||
        parsedJson.user?.username ||
        cObj.xma?.header_title_text ||
        ''
      ).trim();
      const rawUrl = (author && code)
        ? `/@${author}/post/${code}`
        : String(cObj.xma?.action_url || cObj.xma?.target_url || cObj.xma?.url || '').trim();
      const parsedUrl = rawUrl && U?.safeParseUrl ? U.safeParseUrl(rawUrl, origin) : null;
      const url = parsedUrl?.href || rawUrl || '';
      if (!url) continue;
      const postText = extractTextFromRelayPost(postObj) || String(cObj.xma?.caption_body_text || '').trim();
      const thumb = String(
        postObj.image_versions2?.candidates?.[0]?.url ||
        postObj.carousel_media?.[0]?.image_versions2?.candidates?.[0]?.url ||
        postObj.user?.profile_pic_url ||
        ''
      ).trim();
      pushSharedCard(TCO.Schema.createDmSharedCard({
        url,
        author,
        text: postText,
        thumb
      }));
    }

    const xmaSources = [mi?.xma, mi?.xma_attachment, mi?.shared_post];
    for (const cObj of contentObjs) {
      xmaSources.push(cObj.xma, cObj.xma_attachment, cObj.shared_post);
    }
    for (const src of xmaSources) {
      const list = Array.isArray(src) ? src : (src && typeof src === 'object' ? [src] : []);
      for (const item of list) {
        const x = item?.as_micg_interface || item;
        const post = x.media || x.post || x;
        const code = post?.code || x?.code || '';
        const author = post?.user?.username || x?.author_username || x?.header_title_text || '';
        const rawUrl = x?.action_url || x?.target_url || x?.url || (author && code ? `/@${author}/post/${code}` : '');
        const parsed = rawUrl && U?.safeParseUrl ? U.safeParseUrl(rawUrl, origin) : null;
        const url = parsed?.href || rawUrl || '';
        if (!url) continue;
        pushSharedCard(TCO.Schema.createDmSharedCard({
          url,
          author,
          text: post?.caption?.text || x?.caption_body_text || x?.title_text || x?.subtitle_text || x?.preview_text || x?.header_title_text || '',
          thumb: post?.image_versions2?.candidates?.[0]?.url || x?.preview_media?.image_uri || x?.preview_url || x?.image_uri || x?.header_icon?.uri || x?.header_icon_url || ''
        }));
      }
    }

    if (!text && !media.length && !sharedPosts.length) {
      const hasPlaceholderSignal = Boolean(
        isNonNullPlaceholder(mi?.placeholder) ||
        isNonNullPlaceholder(rawMsg?.placeholder) ||
        contentObjs.some((cObj) =>
          isNonNullPlaceholder(cObj.placeholder) ||
          cObj.xma?.__typename === 'MessagePlaceholderXMALayout' ||
          cObj.xma?.as_micg_interface?.__typename === 'MessagePlaceholderXMALayout' ||
          cObj.placeholder?.__typename === 'MessageDefaultXMAPlaceholder' ||
          cObj.placeholder?.as_micg_interface?.__typename === 'MessageDefaultXMAPlaceholder'
        )
      );
      if (hasPlaceholderSignal) {
        isUnavailable = true;
        text = 'This message is unavailable.';
      }
    }

    if (!text && !media.length && !sharedPosts.length && rawContent && typeof rawContent === 'object' && Object.keys(rawContent).length > 0) {
      if (!silent && TCO.isDevBuild?.() && loggedDmShapes.size < DM_SHAPE_LOG_MAX) {
        const sig = `${rawContent.__typename || ''}|${Object.keys(rawContent).sort().join(',')}`;
        if (!loggedDmShapes.has(sig)) {
          loggedDmShapes.add(sig);
          const contentShape = redactDmShape(rawContent, 0, 4);
          console.warn('[TCO-DM-SHAPE]', { msgKeys: Object.keys(mi || {}), contentShape });
        }
      }
      const typeStr = contentObjs.map((o) => String(o.__typename || '')).join(' ') || String(rawContent.__typename || '');
      text = /video|photo|image|media|gif|sticker|audio|voice/i.test(typeStr) ? '[Media]' : '[Attachment]';
    }

    return { text, media, sharedPosts, isUnavailable };
  }

  function resolveSlideActorName(senderObj, rObj, participantMap) {
    const direct = String(
      senderObj?.name ||
      senderObj?.full_name ||
      senderObj?.username ||
      rObj?.user?.full_name ||
      rObj?.user?.username ||
      rObj?.actor?.name ||
      rObj?.actor?.username ||
      ''
    ).trim();
    if (direct) return direct;
    if (participantMap && typeof participantMap.get === 'function') {
      const candidates = [
        rObj?.sender_fbid,
        senderObj?.id,
        rObj?.sender_id,
        rObj?.user_id,
        rObj?.actor_id,
        senderObj?.igid,
        senderObj?.linked_ig_user_igid
      ];
      for (const cid of candidates) {
        const key = cid !== undefined && cid !== null ? String(cid).trim() : '';
        if (!key) continue;
        const part = participantMap.get(key);
        if (part?.displayName) return part.displayName;
      }
    }
    return '';
  }

  function extractSlideReactions(mi, rawMsg, participantMap, viewerFbid, viewerIgid, vId) {
    const rawReactions = mi?.reactions !== undefined ? mi.reactions : rawMsg?.reactions;
    if (!rawReactions || typeof rawReactions !== 'object') return [];
    const rr = (rawReactions.as_micg_interface && typeof rawReactions.as_micg_interface === 'object')
      ? rawReactions.as_micg_interface
      : rawReactions;

    const rawItems = [];
    const pushList = (list, unwrapEdge = false) => {
      if (!Array.isArray(list)) return;
      for (const entry of list) {
        const item = unwrapEdge && entry && typeof entry === 'object' ? (entry.node || entry) : entry;
        if (item && typeof item === 'object') rawItems.push(item);
      }
    };
    if (Array.isArray(rr)) pushList(rr);
    pushList(rr.nodes);
    pushList(rr.edges, true);
    pushList(rr.emojis);
    pushList(rr.likes);

    const byEmoji = new Map();
    for (const rawItem of rawItems) {
      const r = (rawItem.as_micg_interface && typeof rawItem.as_micg_interface === 'object')
        ? rawItem.as_micg_interface
        : rawItem;
      const emoji = String(
        r.reaction ||
        r.emoji ||
        r.reaction_emoji ||
        r.emoji_unicode ||
        r.text ||
        r.reaction_type ||
        ''
      ).trim();
      if (!emoji) continue;

      const senderObj = (r.sender && typeof r.sender === 'object')
        ? (r.sender.as_micg_interface || r.sender)
        : null;
      const senderId = String(r.sender_fbid || senderObj?.id || r.sender_id || r.user_id || r.actor_id || '').trim();
      const senderIgid = String(senderObj?.igid || senderObj?.linked_ig_user_igid || '').trim();
      const senderName = resolveSlideActorName(senderObj, r, participantMap);
      const isViewer = Boolean(
        r.is_viewer ||
        r.is_sent_by_viewer ||
        r.viewer_has_reacted ||
        rawItem.is_viewer ||
        (viewerFbid && senderId && senderId === viewerFbid) ||
        (viewerIgid && ((senderIgid && senderIgid === viewerIgid) || (senderId && senderId === viewerIgid))) ||
        (vId && senderId && senderId === vId)
      );
      const rawCount = Number(r.count ?? r.reaction_count);
      const addCount = Number.isFinite(rawCount) && rawCount > 0 ? Math.floor(rawCount) : 1;

      let agg = byEmoji.get(emoji);
      if (!agg) {
        agg = { emoji, count: 0, senderNames: [], _seenNames: new Set(), viewerReacted: false };
        byEmoji.set(emoji, agg);
      }
      agg.count += addCount;
      if (isViewer) agg.viewerReacted = true;
      if (senderName && !agg._seenNames.has(senderName)) {
        agg._seenNames.add(senderName);
        agg.senderNames.push(senderName);
      }
    }

    const out = Array.from(byEmoji.values()).map(({ emoji, count, senderNames, viewerReacted }) => ({
      emoji,
      count,
      senderNames,
      viewerReacted
    }));

    if (!out.length && hasMeaningfulDmValue(rawReactions)) {
      logDmMetaShape('reactions', rawReactions);
    }
    return out;
  }

  function extractSlideReplyTo(mi, rawMsg, participantMap, viewerFbid, viewerIgid, vId) {
    const rawReplied = mi?.replied_to_message !== undefined ? mi.replied_to_message : rawMsg?.replied_to_message;
    if (!rawReplied || typeof rawReplied !== 'object' || Array.isArray(rawReplied)) return null;

    let rm = rawReplied.node && typeof rawReplied.node === 'object' ? rawReplied.node : rawReplied;
    if (rm.as_micg_interface && typeof rm.as_micg_interface === 'object') rm = rm.as_micg_interface;
    if (rm.message && typeof rm.message === 'object') {
      rm = (rm.message.as_micg_interface && typeof rm.message.as_micg_interface === 'object')
        ? rm.message.as_micg_interface
        : rm.message;
    }

    const id = String(rm.message_id || rm.id || rm.offline_threading_id || rm.item_id || rawReplied.message_id || rawReplied.id || '').trim();
    const senderObj = (rm.sender && typeof rm.sender === 'object')
      ? (rm.sender.as_micg_interface || rm.sender)
      : null;
    const senderFbid = String(rm.sender_fbid || senderObj?.id || rm.sender_id || '').trim();
    const senderIgid = String(senderObj?.igid || senderObj?.linked_ig_user_igid || '').trim();
    const senderRawId = String(rm.user_id || rm.sender_id || rm.user?.pk || '').trim();

    const isSelf = typeof rm.is_sent_by_viewer === 'boolean'
      ? rm.is_sent_by_viewer
      : (typeof rawReplied.is_sent_by_viewer === 'boolean'
        ? rawReplied.is_sent_by_viewer
        : Boolean(
            (viewerFbid && senderFbid && senderFbid === viewerFbid) ||
            (viewerIgid && ((senderIgid && senderIgid === viewerIgid) || (senderFbid && senderFbid === viewerIgid))) ||
            (vId && senderRawId && senderRawId === vId)
          ));

    const senderName = resolveSlideActorName(senderObj, rm, participantMap);
    const contentRes = extractSlideMessageContent(rm, rawReplied, { silent: true });
    let text = contentRes.text;
    if (!text) {
      if (contentRes.media.length) text = '[Media]';
      else if (contentRes.sharedPosts.length) text = '[Shared Post]';
      else if (contentRes.isUnavailable) text = 'This message is unavailable.';
      else {
        const fallback = extractDmItemText(rm) || extractDmItemText(rawReplied);
        if (fallback) text = fallback;
      }
    }
    const hasMedia = Boolean(contentRes.media.length);

    if (!text && hasMeaningfulDmValue(rawReplied)) {
      logDmMetaShape('replied_to_message', rawReplied);
    }
    if (!id && !senderName && !text && !hasMedia) return null;
    return { id, senderName, isSelf, text, hasMedia };
  }

  function normalizeDmPayload(rawPayload, meta = null, opts = {}) {
    const source = String(opts.source || meta?.source || 'dm-relay');
    const batch = TCO.Schema.createStandardBatch(source, null);
    if (!rawPayload || typeof rawPayload !== 'object') return batch;

    const { viewerIgid, viewerFbid } = detectSlideViewerIds(rawPayload);
    const vId = viewerIgid;
    const activeId = opts.activeThreadId || (typeof TCO.DmAdapter?.getDmThreadId === 'function' ? TCO.DmAdapter.getDmThreadId() : null);
    const stack = [rawPayload];
    const visited = new WeakSet();
    const handledMessageContainers = new WeakSet();
    const inboxListThreads = new WeakSet();
    const INBOX_QUERY_RE = /ThreadList|Inbox|Mailbox|Folder|ThreadsByFolder|Pending|Request|Search/i;
    const payloadIsInboxList = Boolean(
      INBOX_QUERY_RE.test(String(meta?.friendlyName || '')) ||
      source === 'dm-inbox-sjs' ||
      rawPayload?.data?.threads_by_folder ||
      rawPayload?.threads_by_folder
    );
    const BACKWARD_VAR_KEYS = new Set([
      'before',
      'start_cursor',
      'prev_cursor',
      'oldest_cursor',
      'messages_before',
      'before_timestamp_ms',
      'max_timestamp_ms',
      'reference_timestamp_ms',
      'min_timestamp_ms',
      'before_time_ms'
    ]);
    const FORWARD_VAR_KEYS = new Set(['after', 'end_cursor', 'messages_after']);
    const hasNonEmptyVarValue = (val) => val !== undefined && val !== null && String(val).trim() !== '';

    const paginationDir = (() => {
      if (opts.pageDirection === 'backward' || opts.pageDirection === 'forward') {
        return opts.pageDirection;
      }
      const vars = meta?.variables;
      if (!vars || typeof vars !== 'object' || Array.isArray(vars)) return '';
      let hasBackward = false;
      let hasForward = false;
      const queue = [{ obj: vars, depth: 0 }];
      const seenVars = new WeakSet();
      while (queue.length) {
        const { obj, depth } = queue.shift();
        if (!obj || typeof obj !== 'object' || Array.isArray(obj) || seenVars.has(obj)) continue;
        seenVars.add(obj);
        for (const [k, v] of Object.entries(obj)) {
          if (BACKWARD_VAR_KEYS.has(k) && hasNonEmptyVarValue(v)) {
            hasBackward = true;
          } else if (FORWARD_VAR_KEYS.has(k) && hasNonEmptyVarValue(v)) {
            hasForward = true;
          } else if (depth < 3 && v && typeof v === 'object' && !Array.isArray(v)) {
            queue.push({ obj: v, depth: depth + 1 });
          }
        }
      }
      if (hasBackward) return 'backward';
      if (hasForward) return 'forward';
      return '';
    })();
    let steps = 0;
    const MAX_NODES = 20000;

    const extractThreadIdFromMeta = (m) => {
      const vars = m?.variables;
      if (!vars || typeof vars !== 'object' || Array.isArray(vars)) return '';
      const keys = ['thread_id', 'threadId', 'threadID', 'thread_fbid', 'threadFbid', 'slide_thread_id', 'id'];
      const queue = [{ obj: vars, depth: 0 }];
      const seenVars = new WeakSet();
      while (queue.length) {
        const { obj, depth } = queue.shift();
        if (!obj || typeof obj !== 'object' || Array.isArray(obj) || seenVars.has(obj)) continue;
        seenVars.add(obj);
        for (const k of keys) {
          const val = obj[k];
          if (val !== undefined && val !== null && String(val).trim()) {
            return String(val).trim();
          }
        }
        if (depth < 3) {
          for (const v of Object.values(obj)) {
            if (v && typeof v === 'object' && !Array.isArray(v)) {
              queue.push({ obj: v, depth: depth + 1 });
            }
          }
        }
      }
      return '';
    };

    const extractDmPageInfo = (msgContainer, rawNode, parsedMsgs, { fromInboxList = false } = {}) => {
      const pageInfo =
        msgContainer?.page_info ||
        msgContainer?.pageInfo ||
        rawNode?.messages?.page_info ||
        rawNode?.messages?.pageInfo ||
        (rawNode === msgContainer ? (rawNode?.page_info || rawNode?.pageInfo) : null) ||
        null;
      const startCandidates = [
        pageInfo?.start_cursor,
        rawNode?.oldest_cursor,
        rawNode?.prev_cursor,
        msgContainer?.oldest_cursor,
        msgContainer?.prev_cursor
      ];
      let startCursor = '';
      for (const c of startCandidates) {
        if (typeof c === 'string' && c.trim()) {
          startCursor = c.trim();
          break;
        }
      }
      const endCursor = (typeof pageInfo?.end_cursor === 'string' && pageInfo.end_cursor.trim())
        ? pageInfo.end_cursor.trim()
        : '';
      const cursor = startCursor || endCursor || '';

      let hasPreviousPage;
      if (typeof pageInfo?.has_previous_page === 'boolean') {
        hasPreviousPage = pageInfo.has_previous_page;
      } else if (typeof rawNode?.has_older === 'boolean') {
        hasPreviousPage = rawNode.has_older;
      } else if (typeof msgContainer?.has_older === 'boolean') {
        hasPreviousPage = msgContainer.has_older;
      }

      const hasNextPage = typeof pageInfo?.has_next_page === 'boolean' ? pageInfo.has_next_page : undefined;
      const hasExplicitLegacyEnd = rawNode?.has_older === false || msgContainer?.has_older === false;

      // Never mark exhausted from an inbox list preview snapshot, and never coerce single-side initial false into exhausted.
      let hasMore;
      if (!fromInboxList) {
        if (paginationDir === 'backward') {
          if (typeof hasPreviousPage === 'boolean') {
            hasMore = hasPreviousPage;
          } else if (hasExplicitLegacyEnd) {
            hasMore = false;
          }
        } else if (paginationDir === 'forward') {
          if (typeof hasNextPage === 'boolean') {
            hasMore = hasNextPage;
          } else if (hasExplicitLegacyEnd) {
            hasMore = false;
          }
        } else {
          if (hasPreviousPage === true || hasNextPage === true) {
            hasMore = true;
          } else if ((hasPreviousPage === false && hasNextPage === false) || hasExplicitLegacyEnd) {
            hasMore = false;
          }
        }
      }

      let oldestTimestampMs = 0;
      for (const pm of parsedMsgs || []) {
        const ts = Number(pm?.timestamp || 0);
        if (Number.isFinite(ts) && ts > 0 && (oldestTimestampMs === 0 || ts < oldestTimestampMs)) {
          oldestTimestampMs = ts;
        }
      }

      if (!cursor && typeof hasPreviousPage !== 'boolean' && typeof hasNextPage !== 'boolean' && !oldestTimestampMs) {
        return null;
      }
      return {
        cursor,
        startCursor,
        endCursor,
        hasPreviousPage,
        hasNextPage,
        hasMore,
        fromInboxList: Boolean(fromInboxList),
        oldestTimestampMs
      };
    };

    const mergeBatchDmPageInfo = (tid, info, parsedCount = 0) => {
      if (!tid || !info) return;
      const prev = batch.collections.dmPageInfoByThreadId[tid] || {};
      const nextStartCursor = info.startCursor || prev.startCursor || '';
      const nextEndCursor = info.endCursor || prev.endCursor || '';
      const nextCursor = nextStartCursor || nextEndCursor || info.cursor || prev.cursor || '';
      const prevFromInbox = prev.fromInboxList;
      const nextFromInbox = info.fromInboxList === false ? false : (prevFromInbox === false ? false : Boolean(info.fromInboxList));

      let nextHasPrev = prev.hasPreviousPage;
      if (typeof info.hasPreviousPage === 'boolean' && (!info.fromInboxList || typeof prev.hasPreviousPage !== 'boolean')) {
        nextHasPrev = info.hasPreviousPage;
      }
      let nextHasNext = prev.hasNextPage;
      if (typeof info.hasNextPage === 'boolean' && (!info.fromInboxList || typeof prev.hasNextPage !== 'boolean')) {
        nextHasNext = info.hasNextPage;
      }
      let nextHasMore = prev.hasMore;
      if (!info.fromInboxList && typeof info.hasMore === 'boolean') {
        if (prev.hasMore === true && info.hasMore === false && parsedCount === 0 && source !== 'dm-graphql-older') {
          nextHasMore = true;
        } else {
          nextHasMore = info.hasMore;
        }
      }
      if (nextFromInbox) {
        nextHasMore = undefined;
      }

      const prevOldest = Number(prev.oldestTimestampMs || 0);
      const nextOldest = Number(info.oldestTimestampMs || 0);
      const oldestTimestampMs = (prevOldest > 0 && nextOldest > 0)
        ? Math.min(prevOldest, nextOldest)
        : (nextOldest || prevOldest || 0);
      batch.collections.dmPageInfoByThreadId[tid] = {
        cursor: nextCursor,
        startCursor: nextStartCursor,
        endCursor: nextEndCursor,
        hasPreviousPage: nextHasPrev,
        hasNextPage: nextHasNext,
        hasMore: nextHasMore,
        fromInboxList: nextFromInbox,
        oldestTimestampMs
      };
    };

    const addParticipant = (rawUser) => {
      if (!rawUser || typeof rawUser !== 'object') return;
      const uname = typeof rawUser.username === 'string' ? rawUser.username.trim() : '';
      if (!uname) return;
      const prev = batch.entities.users[uname];
      batch.entities.users[uname] = TCO.Schema.createUserRecord({
        ...(prev || {}),
        username: uname,
        fullName: rawUser.full_name || rawUser.name || prev?.fullName || '',
        avatarUrl: rawUser.profile_pic_url || rawUser.profile_pic_uri || prev?.avatarUrl || ''
      });
    };

    const mergeThreadMessagesIntoBatch = (tid, msgs) => {
      if (!msgs.length) return [];
      const byId = new Map();
      for (const existingId of batch.collections.dmMessageIdsByThreadId[tid] || []) {
        const prevM = batch.entities.dmMessages[existingId];
        if (prevM) byId.set(prevM.id, prevM);
      }
      for (const m of msgs) {
        if (m && m.id) byId.set(m.id, m);
      }
      const combined = Array.from(byId.values());
      if (combined.length > 1) {
        combined.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
      }
      const ids = [];
      for (const m of combined) {
        batch.entities.dmMessages[m.id] = m;
        ids.push(m.id);
      }
      batch.collections.dmMessageIdsByThreadId[tid] = ids;
      return combined;
    };

    const parseSlideMessageEntry = (m, tid, idx, participantMap = null) => {
      if (!m || typeof m !== 'object') return null;
      const mi = (m.as_micg_interface && typeof m.as_micg_interface === 'object') ? m.as_micg_interface : m;
      const mid = String(mi.message_id || mi.id || m.id || mi.offline_threading_id || mi.item_id || m.item_id || `dm-${tid}-${idx}`).trim();
      const timestamp = formatDmTimestampMs(mi.timestamp_ms || m.timestamp_ms || mi.timestamp || m.created_at || 0);
      const senderFbid = String(mi.sender_fbid || mi.sender?.id || m.sender_fbid || '').trim();
      const senderIgid = String(mi.sender?.igid || mi.sender?.linked_ig_user_igid || '').trim();
      const senderRawId = String(mi.user_id || mi.sender_id || m.user_id || mi.user?.pk || '').trim();
      const isSelf = typeof mi.is_sent_by_viewer === 'boolean'
        ? mi.is_sent_by_viewer
        : (typeof m.is_sent_by_viewer === 'boolean'
          ? m.is_sent_by_viewer
          : Boolean(
              (viewerFbid && senderFbid && senderFbid === viewerFbid) ||
              (viewerIgid && senderIgid && senderIgid === viewerIgid) ||
              (vId && senderRawId && senderRawId === vId)
            ));
      let { text, media, sharedPosts, isUnavailable } = extractSlideMessageContent(mi, m);
      if (!text && !media.length && !sharedPosts.length) {
        for (const c of [m?.text, m?.message, m?.action_log?.description, m?.link?.text]) {
          if (typeof c === 'string' && c.trim()) {
            text = c.trim();
            break;
          }
        }
        media = extractDmItemMedia(m);
        sharedPosts = extractDmItemSharedPosts(m);
      }
      if (!text && !media.length && !sharedPosts.length) {
        if (isNonNullPlaceholder(mi.placeholder) || isNonNullPlaceholder(m.placeholder)) {
          isUnavailable = true;
          text = 'This message is unavailable.';
        } else {
          const actionText = String(mi.action_log?.description || m.action_log?.description || '').trim();
          if (actionText) {
            text = actionText;
          } else if (mi.is_unsent || m.is_unsent || mi.unsent_timestamp_ms || m.unsent_timestamp_ms) {
            text = '[Message unsent]';
          } else if (
            (mi.content && typeof mi.content === 'object' && Object.keys(mi.content).length > 0) ||
            (m.content && typeof m.content === 'object' && Object.keys(m.content).length > 0)
          ) {
            text = '[Attachment]';
          }
        }
      }
      if (!text && !media.length && !sharedPosts.length) return null;

      const replyTo = extractSlideReplyTo(mi, m, participantMap, viewerFbid, viewerIgid, vId);
      const reactions = extractSlideReactions(mi, m, participantMap, viewerFbid, viewerIgid, vId);

      return TCO.Schema.createDmMessageRecord({
        id: mid,
        kind: 'message',
        isSelf,
        text,
        timestamp,
        media,
        sharedPosts,
        hasMedia: media.length > 0,
        isUnavailable: Boolean(isUnavailable),
        replyTo,
        reactions
      });
    };

    const ingestSlideThread = (node, { fromInboxList = false } = {}) => {
      if (!node || typeof node !== 'object') return;
      const isInbox = Boolean(fromInboxList || payloadIsInboxList || inboxListThreads.has(node));
      if (isInbox) inboxListThreads.add(node);
      const iface = (node.as_micg_interface && typeof node.as_micg_interface === 'object')
        ? node.as_micg_interface
        : node;
      const id = String(node.id || iface.id || '').trim();
      if (!id) return;

      const rawMembers = [];
      for (const src of [iface.participants?.nodes, node.members?.nodes, node.participants?.nodes]) {
        if (Array.isArray(src)) {
          for (const entry of src) {
            if (entry && typeof entry === 'object') rawMembers.push(entry);
          }
        }
      }

      const participants = [];
      const participantMap = new Map();
      const seenPart = new Set();
      for (const entry of rawMembers) {
        const u = (entry.as_micg_interface && typeof entry.as_micg_interface === 'object')
          ? entry.as_micg_interface
          : (entry.user && typeof entry.user === 'object' ? entry.user : entry);
        const fbid = String(u.id || entry.id || '').trim();
        const igid = String(u.igid || u.linked_ig_user_igid || '').trim();
        const username = String(u.username || '').trim();
        const fullName = String(u.name || u.full_name || '').trim();
        const avatarUrl = String(u.profile_pic_uri || u.profile_pic_url || '').trim();
        const dedupKey = fbid || igid || username;
        if (!dedupKey || seenPart.has(dedupKey)) continue;
        seenPart.add(dedupKey);
        const pInfo = { fbid, igid, username, fullName, avatarUrl, displayName: fullName || username };
        participants.push(pInfo);
        if (fbid) participantMap.set(fbid, pInfo);
        if (igid) participantMap.set(igid, pInfo);
        if (username) {
          addParticipant({ username, full_name: fullName, profile_pic_url: avatarUrl });
        }
      }

      const isViewerPart = (p) => Boolean(
        (viewerFbid && p.fbid && p.fbid === viewerFbid) ||
        (viewerIgid && p.igid && p.igid === viewerIgid)
      );
      const partners = (viewerFbid || viewerIgid)
        ? participants.filter((p) => !isViewerPart(p))
        : participants;
      const primaryPartner = partners[0] || participants[0] || null;
      const partnerUsername = String(primaryPartner?.username || '').trim();
      const titleNames = partners.map((p) => p.fullName || p.username).filter(Boolean).join(', ');
      const fallbackTitle = `Thread ${id.slice(-4)}`;
      const name = String(iface.thread_title || node.thread_title || titleNames || partnerUsername || fallbackTitle).trim();
      const hasExplicitUnread =
        typeof iface.is_unread === 'boolean' ||
        typeof node.is_unread === 'boolean' ||
        iface.unread_count !== undefined ||
        node.unread_count !== undefined;
      const explicitUnread = hasExplicitUnread
        ? Boolean(iface.is_unread || node.is_unread || Number(iface.unread_count ?? node.unread_count ?? 0) > 0)
        : undefined;
      const lastActivityAt = formatDmTimestampMs(
        iface.timestamp_ms ||
        node.timestamp_ms ||
        iface.latest_snippet_activity_context?.timestamp_ms ||
        node.latest_snippet_activity_context?.timestamp_ms ||
        0
      );

      const rawMsgEntries = [];
      for (const msgBox of [node.messages, iface.messages]) {
        if (msgBox && typeof msgBox === 'object') handledMessageContainers.add(msgBox);
      }
      for (const src of [node.messages?.edges, node.messages?.nodes, iface.messages?.edges, iface.messages?.nodes]) {
        if (Array.isArray(src)) {
          for (const edge of src) {
            if (edge && typeof edge === 'object') rawMsgEntries.push(edge?.node || edge);
          }
        }
      }

      const msgs = [];
      for (let idx = 0; idx < rawMsgEntries.length; idx++) {
        const parsedMsg = parseSlideMessageEntry(rawMsgEntries[idx], id, idx, participantMap);
        if (parsedMsg) msgs.push(parsedMsg);
      }

      const mergedMsgs = mergeThreadMessagesIntoBatch(id, msgs);
      const slidePageInfo = extractDmPageInfo(
        node.messages || iface.messages,
        node.messages ? node : iface,
        mergedMsgs.length ? mergedMsgs : msgs,
        { fromInboxList: isInbox }
      );
      if (slidePageInfo) {
        mergeBatchDmPageInfo(id, slidePageInfo, msgs.length);
      }
      const newestMsg = mergedMsgs[mergedMsgs.length - 1] || null;
      const snippetText = String(
        iface.snippet ||
        iface.latest_snippet_activity_context?.snippet ||
        node.snippet ||
        ''
      ).trim();
      const preview =
        snippetText ||
        newestMsg?.text ||
        (newestMsg?.media?.length ? '[Media]' : newestMsg?.sharedPosts?.length ? '[Shared Post]' : '');
      const effectiveActivity = lastActivityAt || newestMsg?.timestamp || 0;

      const prevThread = batch.entities.dmThreads[id];
      const mergedUnread = explicitUnread !== undefined
        ? (explicitUnread || prevThread?.unread === true)
        : prevThread?.unread;
      const nextThread = TCO.Schema.createDmThreadRecord({
        id,
        name: name !== fallbackTitle ? name : (prevThread?.name || name),
        partnerUsername: partnerUsername || prevThread?.partnerUsername || '',
        preview: preview || prevThread?.preview || '',
        timeLabel: formatDmTimeLabel(effectiveActivity) || prevThread?.timeLabel || '',
        lastActivityAt: effectiveActivity || prevThread?.lastActivityAt || 0,
        unread: Boolean(mergedUnread),
        isActive: Boolean((activeId && id === activeId) || prevThread?.isActive),
        avatarUrl: primaryPartner?.avatarUrl || prevThread?.avatarUrl || '',
        avatarLetter: (name[0] || prevThread?.avatarLetter || 'M').toUpperCase(),
        avatarColor: TCO.hashColor(name)
      });
      if (mergedUnread === undefined) nextThread.unread = undefined;
      batch.entities.dmThreads[id] = nextThread;
    };

    const ingestRawThread = (raw, { fromInboxList = false } = {}) => {
      if (!raw || typeof raw !== 'object') return;
      const isInbox = Boolean(fromInboxList || payloadIsInboxList || inboxListThreads.has(raw));
      if (isInbox) inboxListThreads.add(raw);
      const id = String(raw.thread_v2_id || raw.thread_id || raw.id || '').trim();
      if (!id) return;

      const users = Array.isArray(raw.users) ? raw.users : [];
      for (const u of users) addParticipant(u);

      const partners = vId
        ? users.filter((u) => u && String(u.pk || u.id || u.interop_messaging_user_id || '') !== vId)
        : users;
      const primaryPartner = partners[0] || users[0] || null;
      const partnerUsername = String(primaryPartner?.username || '').trim();
      const titleNames = partners.map((u) => u?.full_name || u?.username).filter(Boolean).join(', ');
      const name = String(raw.thread_title || titleNames || partnerUsername || `Thread ${id.slice(-4)}`).trim();
      const lastActivityAt = formatDmTimestampMs(raw.last_activity_at || raw.last_permanent_item?.timestamp || 0);
      const preview = extractDmItemText(raw.last_permanent_item) || '';

      const hasSeenSignal = Boolean(vId && raw.last_seen_at && raw.last_permanent_item?.timestamp);
      const hasExplicitUnread =
        raw.read_state !== undefined ||
        raw.has_unread !== undefined ||
        raw.unread_count !== undefined ||
        hasSeenSignal;
      let explicitUnread = hasExplicitUnread
        ? Boolean(raw.read_state > 0 || raw.has_unread || raw.unread_count > 0)
        : undefined;
      if (explicitUnread === false && hasSeenSignal) {
        const seenTs = Number(raw.last_seen_at[vId]?.timestamp || 0);
        const lastTs = Number(raw.last_permanent_item.timestamp || 0);
        const lastSender = String(raw.last_permanent_item.user_id || '');
        if (seenTs > 0 && lastTs > seenTs && lastSender !== vId) explicitUnread = true;
      }

      const rawThreadRec = TCO.Schema.createDmThreadRecord({
        id,
        name,
        partnerUsername,
        preview,
        timeLabel: formatDmTimeLabel(lastActivityAt),
        lastActivityAt,
        unread: Boolean(explicitUnread),
        isActive: Boolean(activeId && id === activeId),
        avatarUrl: String(primaryPartner?.profile_pic_url || ''),
        avatarLetter: (name[0] || 'M').toUpperCase(),
        avatarColor: TCO.hashColor(name)
      });
      if (explicitUnread === undefined) rawThreadRec.unread = undefined;
      batch.entities.dmThreads[id] = rawThreadRec;

      if (raw.messages && typeof raw.messages === 'object') {
        handledMessageContainers.add(raw.messages);
      }
      if (Array.isArray(raw.items)) {
        handledMessageContainers.add(raw.items);
      }
      const rawItems = Array.isArray(raw.items)
        ? raw.items
        : (Array.isArray(raw.messages?.edges)
          ? raw.messages.edges.map((e) => e?.node || e)
          : (Array.isArray(raw.messages?.nodes) ? raw.messages.nodes : []));

      const msgs = [];
      for (let idx = 0; idx < rawItems.length; idx++) {
        const parsedMsg = parseSlideMessageEntry(rawItems[idx], id, idx);
        if (parsedMsg) msgs.push(parsedMsg);
      }

      const mergedRawMsgs = msgs.length ? mergeThreadMessagesIntoBatch(id, msgs) : [];
      const rawPageInfo = extractDmPageInfo(raw.messages, raw, mergedRawMsgs.length ? mergedRawMsgs : msgs, { fromInboxList: isInbox });
      if (rawPageInfo) {
        mergeBatchDmPageInfo(id, rawPageInfo, msgs.length);
      }
    };

    const isDmMessageLikeEntry = (entry) => {
      const n = entry?.node || entry;
      if (!n || typeof n !== 'object') return false;
      const mi = (n.as_micg_interface && typeof n.as_micg_interface === 'object') ? n.as_micg_interface : n;
      return Boolean(
        mi.message_id ||
        mi.item_id ||
        n.message_id ||
        n.item_id ||
        n.__typename === 'SlideMessage' ||
        mi.__typename === 'SlideMessage' ||
        n.__typename === 'TH1To1Message' ||
        mi.__typename === 'TH1To1Message'
      );
    };

    const ingestStandaloneDmMessages = (node) => {
      if (!node || typeof node !== 'object') return false;
      const iface = (node.as_micg_interface && typeof node.as_micg_interface === 'object') ? node.as_micg_interface : null;
      const explicitMsgObj =
        (node.messages && typeof node.messages === 'object' && !Array.isArray(node.messages)) ? node.messages :
        ((iface?.messages && typeof iface.messages === 'object' && !Array.isArray(iface.messages)) ? iface.messages : null);
      const isMsgConnTyped = /Message.*Connection/i.test(String(node.__typename || '')) &&
        (Array.isArray(node.edges) || Array.isArray(node.nodes));
      const hasEdgeMsg = Array.isArray(node.edges) && node.edges.length > 0 && node.edges.some(isDmMessageLikeEntry);
      const hasNodeMsg = Array.isArray(node.nodes) && node.nodes.length > 0 && node.nodes.some(isDmMessageLikeEntry);
      const msgConn = explicitMsgObj || ((isMsgConnTyped || hasEdgeMsg || hasNodeMsg) ? node : null);
      const directItems = (
        Array.isArray(node.items) &&
        !Array.isArray(node.users) &&
        node.items.length > 0 &&
        node.items.some(isDmMessageLikeEntry)
      ) ? node.items : null;
      if (!msgConn && !directItems) return false;

      const containerKey = msgConn || directItems;
      if (containerKey && handledMessageContainers.has(containerKey)) return false;

      // Do not fabricate a thread when thread metadata is absent.
      const hasThreadMeta = Boolean(
        Array.isArray(iface?.participants?.nodes) ||
        Array.isArray(node.participants?.nodes) ||
        Array.isArray(node.members?.nodes) ||
        Array.isArray(node.users) ||
        iface?.thread_title ||
        node.thread_title ||
        iface?.snippet ||
        node.snippet
      );
      if (hasThreadMeta) return false;

      const candidateTid = String(
        node.thread_v2_id ||
        node.thread_id ||
        node.thread_fbid ||
        node.slide_thread_id ||
        iface?.thread_id ||
        iface?.id ||
        (/Thread/i.test(String(node.__typename || '')) ? node.id : '') ||
        opts.targetThreadId ||
        extractThreadIdFromMeta(meta) ||
        activeId ||
        ''
      ).trim();
      if (!candidateTid) return false;

      if (containerKey) handledMessageContainers.add(containerKey);
      const rawEntries = directItems
        ? directItems
        : (Array.isArray(msgConn.edges)
          ? msgConn.edges.map((e) => e?.node || e)
          : (Array.isArray(msgConn.nodes) ? msgConn.nodes : []));

      const msgs = [];
      for (let idx = 0; idx < rawEntries.length; idx++) {
        const parsedMsg = parseSlideMessageEntry(rawEntries[idx], candidateTid, idx);
        if (parsedMsg) msgs.push(parsedMsg);
      }

      const merged = msgs.length ? mergeThreadMessagesIntoBatch(candidateTid, msgs) : [];
      const pageInfo = extractDmPageInfo(msgConn, node, merged.length ? merged : msgs, { fromInboxList: payloadIsInboxList });
      if (pageInfo) {
        mergeBatchDmPageInfo(candidateTid, pageInfo, msgs.length);
      }
      return Boolean(msgs.length || pageInfo);
    };

    while (stack.length && steps < MAX_NODES) {
      steps++;
      const cur = stack.pop();
      if (!cur || typeof cur !== 'object' || visited.has(cur)) continue;
      visited.add(cur);

      if (Array.isArray(cur)) {
        for (let i = cur.length - 1; i >= 0; i--) {
          if (cur[i] && typeof cur[i] === 'object') stack.push(cur[i]);
        }
        continue;
      }

      const inboxObj = cur.inbox || cur.direct_inbox || null;
      if (inboxObj && typeof inboxObj === 'object') {
        handledMessageContainers.add(inboxObj);
        if (Array.isArray(inboxObj.threads)) {
          for (const rt of inboxObj.threads) {
            if (rt && typeof rt === 'object') inboxListThreads.add(rt);
            ingestRawThread(rt, { fromInboxList: true });
          }
        }
      }

      if (cur.threads_by_folder && typeof cur.threads_by_folder === 'object') {
        handledMessageContainers.add(cur.threads_by_folder);
      }
      if (Array.isArray(cur.threads_by_folder?.edges)) {
        for (const edge of cur.threads_by_folder.edges) {
          const tNode = edge?.node || edge;
          if (tNode && typeof tNode === 'object') inboxListThreads.add(tNode);
          if (tNode?.as_micg_interface && typeof tNode.as_micg_interface === 'object') {
            inboxListThreads.add(tNode.as_micg_interface);
          }
          if (tNode) ingestSlideThread(tNode, { fromInboxList: true });
        }
      }
      let matchedSlideOrRawThread = false;
      if (
        cur.__typename === 'SlideThread' ||
        cur.as_micg_interface?.__isTHMessagingViewerThread ||
        (cur.as_micg_interface?.participants?.nodes && (cur.id || cur.as_micg_interface.id))
      ) {
        ingestSlideThread(cur);
        matchedSlideOrRawThread = true;
      }

      const hasRawThreadMeta = (obj) => Boolean(
        obj && typeof obj === 'object' && (
          Array.isArray(obj.users) ||
          obj.thread_title ||
          obj.last_permanent_item ||
          obj.unread_count !== undefined ||
          obj.read_state !== undefined ||
          obj.has_unread !== undefined ||
          obj.last_activity_at
        )
      );

      if (cur.thread && typeof cur.thread === 'object' && (cur.thread.thread_id || cur.thread.thread_v2_id) && hasRawThreadMeta(cur.thread)) {
        ingestRawThread(cur.thread);
        matchedSlideOrRawThread = true;
      } else if (cur.direct_thread && typeof cur.direct_thread === 'object' && hasRawThreadMeta(cur.direct_thread)) {
        ingestRawThread(cur.direct_thread);
        matchedSlideOrRawThread = true;
      } else if ((cur.thread_id || cur.thread_v2_id) && hasRawThreadMeta(cur)) {
        ingestRawThread(cur);
        matchedSlideOrRawThread = true;
      }

      if (!matchedSlideOrRawThread) {
        ingestStandaloneDmMessages(cur);
      }

      const vals = Object.values(cur);
      for (let i = vals.length - 1; i >= 0; i--) {
        const val = vals[i];
        if (val && typeof val === 'object' && !visited.has(val)) {
          stack.push(val);
        }
      }
    }

    return batch;
  }

  const tapPayloadCache = new WeakMap();

  function parseTapMessagePayloads(data) {
    if (!data || typeof data !== 'object') return [];
    if (tapPayloadCache.has(data)) return tapPayloadCache.get(data);
    const out = [];
    if (data.payload && typeof data.payload === 'object') {
      out.push(data.payload);
    } else if (typeof data.rawText === 'string' && data.rawText) {
      const stripForLoop = (s) => String(s || '').replace(/^\s*for\s*\(\s*;\s*;\s*\)\s*;\s*/, '').trim();
      const cleaned = stripForLoop(data.rawText);
      if (cleaned) {
        let parsedWhole = false;
        try {
          const parsed = JSON.parse(cleaned);
          if (parsed && typeof parsed === 'object') {
            out.push(parsed);
            parsedWhole = true;
          }
        } catch (_) {}
        if (!parsedWhole) {
          const lines = cleaned.split(/\r?\n/);
          for (const line of lines) {
            const part = stripForLoop(line);
            if (!part) continue;
            try {
              const parsedLine = JSON.parse(part);
              if (parsedLine && typeof parsedLine === 'object') {
                out.push(parsedLine);
              }
            } catch (_) {}
          }
        }
      }
    }
    tapPayloadCache.set(data, out);
    return out;
  }

  TCO.RelayParser = {
    inferFeedKey,
    hasSavedPayloadKeys,
    formatApiCount,
    parseTapMessagePayloads,
    relayPostToRecord,
    normalizeRelayPayload,
    normalizeDmPayload
  };
})();

} catch (__tcoModErr) {
  try { window.__tcoDiag && window.__tcoDiag.report("app/extractors/relay-parser.js", __tcoModErr); } catch (__tcoE) {}
}

/* ===== app/core/icons.js ===== */
try {
(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});

  const SVG = {
    app: `<svg width="18" height="18" viewBox="0 0 24 24"><path d="M2.4 10.6L12 5.2l9.6 5.4v9.2a1.8 1.8 0 0 1-1.8 1.8H4.2a1.8 1.8 0 0 1-1.8-1.8v-9.2z" fill="#0f6cbd"/><rect x="5" y="2.2" width="14" height="14.6" rx="1.6" fill="#ffffff" stroke="#cfe4f7" stroke-width="0.8"/><path d="M13.5 8.1c0-.95-.68-1.55-1.6-1.55-.98 0-1.68.72-1.68 1.7s.7 1.65 1.65 1.65c.88 0 1.5-.55 1.63-1.35v.82c0 .65.38 1.03.92 1.03.68 0 1.23-.78 1.23-2.18 0-2.08-1.58-3.62-3.75-3.62-2.25 0-3.85 1.65-3.85 3.85 0 2.22 1.62 3.75 3.92 3.75 1.12 0 2.02-.32 2.7-.88" fill="none" stroke="#111111" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"/><path d="M2.4 10.6L12 16.4l9.6-5.8v9.2a1.8 1.8 0 0 1-1.8 1.8H4.2a1.8 1.8 0 0 1-1.8-1.8v-9.2z" fill="#1490df"/><path d="M2.9 21.05L12 14.9l9.1 6.15c-.32.34-.78.55-1.3.55H4.2c-.52 0-.98-.21-1.3-.55z" fill="#28a8ea"/><path d="M3.1 20.8L12 14.9l8.9 5.9" fill="none" stroke="#7fd1fa" stroke-width="0.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
    sync: `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="var(--tco-green, #107c10)" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M13 6.5A5 5 0 0 0 4.2 4.5M13 3v3.5H9.5"/><path d="M3 9.5a5 5 0 0 0 8.8 2M3 13V9.5h3.5"/></svg>`,
    undo: `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="var(--tco-ink-faint, #8a8886)" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 4.5L3 7.2 6 10"/><path d="M3.5 7.2h5.2a3.3 3.3 0 0 1 0 6.6H7"/></svg>`,
    qatReply: `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="var(--tco-purple, #8764b8)" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 4.2L2.8 7.5l3.7 3.3"/><path d="M3.2 7.5h6.1a3.8 3.8 0 0 1 3.8 3.8v1.2"/></svg>`,
    qatReplyAll: `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="var(--tco-purple, #8764b8)" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><path d="M5.5 4.2L2 7.5l3.5 3.3M8.8 4.2L5.3 7.5l3.5 3.3"/><path d="M5.8 7.5h4.4a3.5 3.5 0 0 1 3.5 3.5v1.3"/></svg>`,
    qatMore: `<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.2"><path d="M2.5 3h7M3.5 6l2.5 2.5L8.5 6"/></svg>`,
    search: `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="7" cy="7" r="4.8"/><path d="M10.8 10.8L14 14"/></svg>`,
    winMin: `<svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.1"><path d="M2 6h8"/></svg>`,
    winMax: `<svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.1"><rect x="2" y="3.5" width="6.5" height="6.5"/><path d="M3.8 3.5V2H10v6.2H8.5"/></svg>`,
    winClose: `<svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.15"><path d="M2.2 2.2l7.6 7.6M9.8 2.2l-7.6 7.6"/></svg>`,
    newMail: `<svg width="26" height="26" viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"><rect x="3" y="6" width="22" height="16" rx="1.2" fill="var(--tco-surface, #ffffff)"/><path d="M3.5 7l10.5 7.5L24.5 7"/></svg>`,
    newItems: `<svg width="26" height="26" viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"><rect x="3" y="4" width="13" height="12" rx="1" fill="var(--tco-surface, #ffffff)"/><path d="M3 7.5h13M6.5 2.5v3M12.5 2.5v3"/><rect x="8" y="10" width="17" height="13" rx="1" fill="var(--tco-surface, #ffffff)"/><path d="M8.5 11l8 5.6 8-5.6"/></svg>`,
    miniIgnore: `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2"><rect x="1.5" y="3" width="10.5" height="8" rx="0.8"/><path d="M1.8 3.5l5 3.6 5-3.6"/><circle cx="11.8" cy="10.8" r="3" fill="var(--tco-surface, #ffffff)" stroke="var(--tco-danger, #c42b1c)" stroke-width="1.3"/><path d="M10 9l3.6 3.6" stroke="var(--tco-danger, #c42b1c)" stroke-width="1.3"/></svg>`,
    miniClean: `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2"><rect x="1.5" y="3" width="10.5" height="8" rx="0.8"/><path d="M1.8 3.5l5 3.6 5-3.6"/><path d="M10.2 9.5l3.6 3.6M13.8 9.5l-3.6 3.6" stroke="var(--tco-danger, #c42b1c)" stroke-width="1.4" stroke-linecap="round"/></svg>`,
    miniJunk: `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2"><circle cx="6.5" cy="5.2" r="2.5"/><path d="M2.2 13c0-2.2 1.9-3.6 4.3-3.6 1.2 0 2.3.4 3 1"/><circle cx="11.8" cy="11" r="2.8" fill="var(--tco-surface, #ffffff)" stroke="var(--tco-danger, #c42b1c)" stroke-width="1.3"/><path d="M10.2 9.4l3.2 3.2" stroke="var(--tco-danger, #c42b1c)" stroke-width="1.3"/></svg>`,
    delBig: `<svg width="26" height="26" viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="M6 7.5h16M10.5 7.5V5h7v2.5M8 7.5l1.1 16h9.8L20 7.5M11.5 11.5v8.5M14 11.5v8.5M16.5 11.5v8.5"/></svg>`,
    archiveBig: `<svg width="26" height="26" viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"><rect x="4.5" y="6" width="19" height="4.8" rx="0.8" fill="var(--tco-success-bg, #e6f4ea)" stroke="var(--tco-green, #107c10)"/><path d="M6 10.8v11.7h16V10.8M11 15h6" stroke="currentColor"/></svg>`,
    replyBig: `<svg width="26" height="26" viewBox="0 0 28 28" fill="none" stroke="var(--tco-purple, #8764b8)" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"><path d="M11.5 7.5L5.5 13l6 5.5"/><path d="M6.2 13h9.8a6.5 6.5 0 0 1 6.5 6.5V22"/></svg>`,
    replyAllBig: `<svg width="26" height="26" viewBox="0 0 28 28" fill="none" stroke="var(--tco-purple, #8764b8)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M10 7.5L4.5 13l5.5 5.5M14.8 7.5L9.3 13l5.5 5.5"/><path d="M10 13h7.2a5.8 5.8 0 0 1 5.8 5.8V22"/></svg>`,
    forwardBig: `<svg width="26" height="26" viewBox="0 0 28 28" fill="none" stroke="var(--tco-accent, #0f6cbd)" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"><path d="M16.5 7.5L22.5 13l-6 5.5"/><path d="M21.8 13H12a6.5 6.5 0 0 0-6.5 6.5V22"/></svg>`,
    quickSteps: `<svg width="26" height="26" viewBox="0 0 28 28" fill="#f7b731" stroke="#c87d14" stroke-width="1.2" stroke-linejoin="round"><path d="M16.2 3.5L7.5 15.2h6.3L11.8 24.5l8.7-11.7h-6.3l2-9.3z"/></svg>`,
    moveBig: `<svg width="26" height="26" viewBox="0 0 28 28" fill="none" stroke-linejoin="round"><path d="M4 8.5A1.5 1.5 0 0 1 5.5 7h5.2l2.2 2.2H22.5A1.5 1.5 0 0 1 24 10.7v11.8a1.5 1.5 0 0 1-1.5 1.5h-17A1.5 1.5 0 0 1 4 22.5v-14z" stroke="currentColor" stroke-width="1.3" fill="var(--tco-surface, #ffffff)"/><path d="M16 4v10M12.5 10.8L16 14.3l3.5-3.5" stroke="var(--tco-accent, #0f6cbd)" stroke-width="1.6" stroke-linecap="round"/></svg>`,
    markReadBig: `<svg width="26" height="26" viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"><path d="M4 10.5l10-6 10 6V22a1.2 1.2 0 0 1-1.2 1.2H5.2A1.2 1.2 0 0 1 4 22V10.5z" fill="var(--tco-surface, #ffffff)"/><path d="M4.5 11l9.5 6.2L23.5 11"/><path d="M9 12.2h10" stroke="var(--tco-accent, #0f6cbd)" stroke-width="1.4" stroke-linecap="round"/></svg>`,
    tagsBig: `<svg width="26" height="26" viewBox="0 0 28 28" fill="none"><path d="M8 5v18.5" stroke="var(--tco-danger, #c42b1c)" stroke-width="1.5" stroke-linecap="round"/><path d="M8 5.5h12.5v8.5H8z" fill="#f1707b" stroke="var(--tco-danger, #c42b1c)" stroke-width="1.3"/></svg>`,
    findBig: `<svg width="26" height="26" viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><circle cx="15.5" cy="11.5" r="6.8"/><path d="M10.5 16.5L5.5 22.5"/></svg>`,
    readAloud: `<svg width="26" height="26" viewBox="0 0 28 28" fill="none"><text x="10.5" y="21" font-size="18" font-family="'Segoe UI', Arial, sans-serif" text-anchor="middle" fill="currentColor">A</text><path d="M17.5 10.5a4 4 0 0 1 0 6M19.8 8.2a7 7 0 0 1 0 10.6M22 6a10 10 0 0 1 0 15" stroke="var(--tco-accent, #0f6cbd)" stroke-width="1.4" stroke-linecap="round"/></svg>`,
    translate: `<svg width="26" height="26" viewBox="0 0 28 28" fill="none"><rect x="4" y="9" width="11" height="12" rx="1.2" fill="var(--tco-selected-soft, #eff6fc)" stroke="var(--tco-accent, #0f6cbd)" stroke-width="1.2"/><text x="9.5" y="18.2" font-size="10" font-family="'Segoe UI', Arial, sans-serif" font-weight="600" text-anchor="middle" fill="var(--tco-accent, #0f6cbd)">a</text><rect x="13" y="5" width="11" height="11" rx="1.2" fill="var(--tco-success-bg, #e6f4ea)" stroke="var(--tco-green, #107c10)" stroke-width="1.2"/><text x="18.5" y="13.8" font-size="9.5" font-family="'Segoe UI', Arial, sans-serif" font-weight="600" text-anchor="middle" fill="var(--tco-green, #107c10)">文</text></svg>`,
    launcher: `<svg width="9" height="9" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.1"><path d="M1.5 1.5h6.5v6.5h-6.5z" opacity="0.5"/><path d="M4.5 4.5l4 4M8.5 5.5v3h-3"/></svg>`,
    chevDown: `<svg width="9" height="9" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M2.5 4.2L6 7.8l3.5-3.6"/></svg>`,
    chevUp: `<svg width="9" height="9" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M2.5 7.8L6 4.2l3.5 3.6"/></svg>`,
    chevLeft: `<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M7.5 2.5L4 6l3.5 3.5"/></svg>`,
    chevRight: `<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M4.5 2.5L8 6l-3.5 3.5"/></svg>`,
    railMail: `<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="2.5" y="4.2" width="15" height="11.6" rx="1.4"/><path d="M3 5.2l7 5 7-5"/></svg>`,
    railDm: `<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><path d="M3.2 4.2h13.6a1.2 1.2 0 0 1 1.2 1.2v8a1.2 1.2 0 0 1-1.2 1.2H7.6L3.6 17.5v-2.9H3.2A1.2 1.2 0 0 1 2 13.4v-8a1.2 1.2 0 0 1 1.2-1.2z"/><path d="M6 8.2h8M6 11.2h5.2" stroke-linecap="round"/></svg>`,
    railPeople: `<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="8" cy="7" r="2.7"/><path d="M3.2 15.5c0-2.4 2.1-4 4.8-4s4.8 1.6 4.8 4"/><circle cx="14" cy="8" r="2"/><path d="M13.5 11.4c1.9.2 3.3 1.4 3.3 3.4"/></svg>`,
    railTasks: `<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 10.5l4.2 4.2 8.8-9.2"/></svg>`,
    railNotes: `<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="4" y="3" width="12" height="14" rx="1.5"/><path d="M7 7h6M7 10.5h6M7 14h4"/></svg>`,
    railApps: `<svg width="17" height="17" viewBox="0 0 18 18" fill="currentColor"><rect x="2" y="2" width="3.5" height="3.5" rx="0.8"/><rect x="7.2" y="2" width="3.5" height="3.5" rx="0.8"/><rect x="12.5" y="2" width="3.5" height="3.5" rx="0.8"/><rect x="2" y="7.2" width="3.5" height="3.5" rx="0.8"/><rect x="7.2" y="7.2" width="3.5" height="3.5" rx="0.8"/><rect x="12.5" y="7.2" width="3.5" height="3.5" rx="0.8"/><rect x="2" y="12.5" width="3.5" height="3.5" rx="0.8"/><rect x="7.2" y="12.5" width="3.5" height="3.5" rx="0.8"/><rect x="12.5" y="12.5" width="3.5" height="3.5" rx="0.8"/></svg>`,
    inbox: `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M2 9h3.4l1.2 1.8h2.8L10.6 9H14"/></svg>`,
    for_you: `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="M2 8.8h3.3l1.1 1.7h3.2l1.1-1.7H14"/><rect x="2" y="3.5" width="12" height="9.5" rx="1.5"/><path d="M8 1.5l.5 1.3 1.3.5-1.3.5L8 5.1l-.5-1.3-1.3-.5 1.3-.5L8 1.5z" fill="currentColor" stroke="none"/></svg>`,
    following: `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><circle cx="6.2" cy="5.4" r="2.3"/><path d="M2.2 13c0-2 1.7-3.4 4-3.4 1.3 0 2.4.4 3.1 1.2"/><path d="M10.2 10.6l1.4 1.5 2.7-3"/></svg>`,
    liked: `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="M8 13.4s-5-3.2-5-6.7A2.9 2.9 0 0 1 8 4.6a2.9 2.9 0 0 1 5 2.1c0 3.5-5 6.7-5 6.7z"/></svg>`,
    saved: `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="M4 2.5h8a.8.8 0 0 1 .8.8v10.4L8 10.8l-4.8 2.9V3.3a.8.8 0 0 1 .8-.8z"/></svg>`,
    dm: `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"><path d="M2.5 3.5h11a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1H6.2L3 14v-2H2.5a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1z"/><path d="M4.8 6.8h6.4M4.8 9.2h4.2" stroke-linecap="round"/></svg>`,
    sent: `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M2.2 3l11.6 5-11.6 5 2.2-5-2.2-5zM4.4 8h4.5"/></svg>`,
    trash: `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M2.8 4.2h10.4M6 4.2V2.8h4v1.4M4.3 4.2l.6 9h6.2l.6-9"/></svg>`,
    draft: `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M11.2 2.6l2.2 2.2-6.8 6.8-2.8.6.6-2.8 6.8-6.8z"/><path d="M2.5 13.5h11"/></svg>`,
    folder: `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M2 4.2A1.2 1.2 0 0 1 3.2 3h3.2l1.4 1.5h5A1.2 1.2 0 0 1 14 5.7v6.6a1.2 1.2 0 0 1-1.2 1.2H3.2A1.2 1.2 0 0 1 2 12.3V4.2z"/></svg>`,
    folderAccent: `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="#c239b3" stroke-width="1.35"><path d="M2 4.2A1.2 1.2 0 0 1 3.2 3h3.2l1.4 1.5h5A1.2 1.2 0 0 1 14 5.7v6.6a1.2 1.2 0 0 1-1.2 1.2H3.2A1.2 1.2 0 0 1 2 12.3V4.2z"/></svg>`,
    refresh: `<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M13 8a5 5 0 1 1-1.4-3.5M13 2.8v2.7h-2.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
    filter: `<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M2.5 4h11M4.5 8h7M6.5 12h3" stroke-linecap="round"/></svg>`,
    clip: `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35"><path d="M11.8 4.8L6.2 10.4a1.8 1.8 0 0 1-2.5-2.5l6.2-6.2a3 3 0 0 1 4.2 4.2l-6.4 6.4a4.2 4.2 0 0 1-5.9-5.9l5.5-5.5"/></svg>`,
    flag: `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="var(--tco-danger, #c42b1c)" stroke-width="1.35"><path d="M3.5 2.5v11M3.5 3h8.5l-1.8 2.8 1.8 2.8H3.5"/></svg>`,
    flagOff: `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35"><path d="M3.5 2.5v11M3.5 3h8.5l-1.8 2.8 1.8 2.8H3.5"/></svg>`,
    flagOn: `<svg width="14" height="14" viewBox="0 0 16 16" fill="var(--tco-danger, #c42b1c)"><path d="M3.5 2.5v11M3.5 3h8.5l-1.8 2.8 1.8 2.8H3.5"/></svg>`,
    smile: `<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><circle cx="8" cy="8" r="6"/><circle cx="6" cy="6.6" r="0.7" fill="currentColor"/><circle cx="10" cy="6.6" r="0.7" fill="currentColor"/><path d="M5.4 9.7c.7 1.1 1.6 1.6 2.6 1.6s1.9-.5 2.6-1.6" stroke-linecap="round"/></svg>`,
    reply: `<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="var(--tco-purple, #8764b8)" stroke-width="1.4"><path d="M6.5 4L2.5 7.5 6.5 11M3 7.5h6.5a4 4 0 0 1 4 4v1"/></svg>`,
    forward: `<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="var(--tco-accent, #0f6cbd)" stroke-width="1.4"><path d="M9.5 4l4 3.5-4 3.5M13 7.5H6.5a4 4 0 0 0-4 4v1"/></svg>`,
    external: `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M9.5 2.5h4v4M13.5 2.5L7 9M6.5 3.5H3.5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-3" stroke-linecap="round"/></svg>`,
    close: `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M4 4l8 8M12 4l-8 8" stroke-linecap="round"/></svg>`,
    info: `<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35"><circle cx="8" cy="8" r="6.2"/><path d="M8 7.2v3.6M8 5v.4" stroke-linecap="round"/></svg>`,
    summary: `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><rect x="2.5" y="2.5" width="11" height="11" rx="1.5"/><path d="M5 6h6M5 8.5h6M5 11h3.8"/></svg>`,
    play: `<svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor"><path d="M4.2 2.8l9.2 5.2-9.2 5.2V2.8z"/></svg>`,
    pause: `<svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor"><rect x="3.5" y="2.8" width="3.2" height="10.4" rx="0.8"/><rect x="9.3" y="2.8" width="3.2" height="10.4" rx="0.8"/></svg>`,
    volOn: `<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M2.5 6h2.8l3.4-2.8v9.6L5.3 10H2.5V6z" fill="currentColor" stroke="none"/><path d="M11 5.6a3.5 3.5 0 0 1 0 4.8M12.8 3.8a6 6 0 0 1 0 8.4"/></svg>`,
    volOff: `<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M2.5 6h2.8l3.4-2.8v9.6L5.3 10H2.5V6z" fill="currentColor" stroke="none"/><path d="M11 6l3.4 4M14.4 6L11 10"/></svg>`,
    full: `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10"/></svg>`,
    threadsHeart: `<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M8 13.6s-5.2-3.3-5.2-7A3.1 3.1 0 0 1 8 4.4a3.1 3.1 0 0 1 5.2 2.2c0 3.7-5.2 7-5.2 7z"/></svg>`,
    threadsHeartOn: `<svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 13.6s-5.2-3.3-5.2-7A3.1 3.1 0 0 1 8 4.4a3.1 3.1 0 0 1 5.2 2.2c0 3.7-5.2 7-5.2 7z"/></svg>`,
    threadsComment: `<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M13.5 7.8a5.5 5.5 0 0 1-8 4.9L2.5 13.5l.9-2.8a5.5 5.5 0 1 1 10.1-2.9z"/></svg>`,
    threadsRepost: `<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M11.8 2.5L14 4.7l-2.2 2.2"/><path d="M3 8.2V6.7a2 2 0 0 1 2-2h9"/><path d="M4.2 13.5L2 11.3l2.2-2.2"/><path d="M13 7.8v1.5a2 2 0 0 1-2 2H2"/></svg>`,
    threadsBookmark: `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 2.5h8a.9.9 0 0 1 .9.9v10.3L8 10.7l-4.9 3V3.4a.9.9 0 0 1 .9-.9z"/></svg>`,
    threadsBookmarkOn: `<svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 2.5h8a.9.9 0 0 1 .9.9v10.3L8 10.7l-4.9 3V3.4a.9.9 0 0 1 .9-.9z"/></svg>`,
    threadsShare: `<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M13.8 2.4L2.2 6.8l4.7 2.1 2.1 4.7 4.8-11.2z"/><path d="M6.9 8.9l6.9-6.5"/></svg>`
  };

  TCO.Icons = Object.assign({}, SVG, {
    get(name) {
      return typeof SVG[name] === 'string' ? SVG[name] : '';
    }
  });
})();

} catch (__tcoModErr) {
  try { window.__tcoDiag && window.__tcoDiag.report("app/core/icons.js", __tcoModErr); } catch (__tcoE) {}
}

/* ===== app/core/dom.js ===== */
try {
(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});

  function setHtml(el, html) {
    if (!el || el.__tcoHtml === html) return false;
    el.__tcoHtml = html;
    el.innerHTML = html;
    return true;
  }

  function createKeyedNode(key, html) {
    const tpl = document.createElement('template');
    tpl.innerHTML = String(html || '').trim();
    const node = tpl.content.firstElementChild;
    if (node) {
      node.dataset.tcoKey = key;
      node.__tcoHtml = html;
    }
    return node;
  }

  function patchKeyedChildren(container, items, keyFn, renderHtmlFn) {
    if (!container) return;
    container.__tcoHtml = null;

    const getKey = typeof keyFn === 'function' ? keyFn : (it) => it?.key;
    const getHtml = typeof renderHtmlFn === 'function' ? renderHtmlFn : (it) => it?.html;

    const pool = new Map();
    for (const child of Array.from(container.children)) {
      const k = child.dataset?.tcoKey;
      if (k && !pool.has(k)) pool.set(k, child);
      else child.remove();
    }

    let cursor = container.firstElementChild;
    const list = Array.isArray(items) ? items : [];
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      const key = String(getKey(item, i) ?? i);
      const html = String(getHtml(item, i) ?? '');
      let node = pool.get(key);
      if (node) {
        pool.delete(key);
        if (node.__tcoHtml !== html) {
          const updated = createKeyedNode(key, html);
          if (!updated) continue;
          node.replaceWith(updated);
          if (cursor === node) cursor = updated;
          node = updated;
        }
      } else {
        node = createKeyedNode(key, html);
        if (!node) continue;
      }

      if (node === cursor) {
        cursor = cursor.nextElementSibling;
      } else {
        container.insertBefore(node, cursor);
      }
    }

    for (const stale of pool.values()) stale.remove();
  }

  function preserveScroll(el, mutateFn) {
    if (!el) return typeof mutateFn === 'function' ? mutateFn(el) : undefined;
    const top = el.scrollTop;
    const left = el.scrollLeft;
    const result = typeof mutateFn === 'function' ? mutateFn(el) : undefined;
    if (document.contains(el)) {
      el.scrollTop = top;
      el.scrollLeft = left;
    }
    return result;
  }

  const btnFeedbackState = new WeakMap();

  function restoreButtonState(btn) {
    if (!btn) return;
    const state = btnFeedbackState.get(btn);
    if (!state) return;
    clearTimeout(state.timer);
    btnFeedbackState.delete(btn);
    btn.classList.remove('is-feedback', 'is-success', 'is-pending');
    if (btn.isConnected) {
      btn.innerHTML = state.html;
      if (state.ariaLabel !== null) btn.setAttribute('aria-label', state.ariaLabel);
      else btn.removeAttribute('aria-label');
      btn.disabled = state.disabled;
    }
  }

  function flashButtonState(btn, label, opts = {}) {
    if (!btn || !btn.isConnected || !label) return;
    let state = btnFeedbackState.get(btn);
    if (state) {
      clearTimeout(state.timer);
      state.timer = null;
    } else {
      state = {
        html: btn.innerHTML,
        ariaLabel: btn.getAttribute('aria-label'),
        title: btn.getAttribute('title'),
        disabled: Boolean(btn.disabled),
        timer: null
      };
      btnFeedbackState.set(btn, state);
    }

    const esc = TCO.escapeHtml || ((s) => String(s));
    const rbtnLabel = btn.querySelector('.tco-rbtn-label');
    if (rbtnLabel) {
      rbtnLabel.innerHTML = `<span>${esc(label)}</span>`;
    } else {
      const svg = !opts.replaceAll ? btn.querySelector('svg') : null;
      if (svg) {
        btn.innerHTML = `${svg.outerHTML}<span class="tco-fb-text">${esc(label)}</span>`;
      } else {
        btn.textContent = label;
      }
    }

    btn.setAttribute('aria-label', label);
    btn.classList.add('is-feedback');
    const isPending = Boolean(opts.sticky || opts.variant === 'pending');
    btn.classList.toggle('is-pending', isPending);
    btn.classList.toggle('is-success', opts.variant === 'success' || !isPending);
    if (opts.disabled !== undefined) {
      btn.disabled = Boolean(opts.disabled);
    }

    if (!opts.sticky) {
      state.timer = setTimeout(() => restoreButtonState(btn), opts.duration || 1600);
    }
  }

  TCO.Dom = {
    setHtml,
    patchKeyedChildren,
    preserveScroll,
    flashButtonState,
    restoreButtonState
  };
})();

} catch (__tcoModErr) {
  try { window.__tcoDiag && window.__tcoDiag.report("app/core/dom.js", __tcoModErr); } catch (__tcoE) {}
}

/* ===== app/core/store.js ===== */
try {
(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});

  const FEED_KINDS = ['for_you', 'following', 'liked', 'saved'];
  const SLICE_NAMES = ['feed', 'reading', 'chrome', 'dm', 'contacts'];
  const MAX_KNOWN_REPLY_IDS = 2000;
  const MAX_KNOWN_POST_IDS = 2000;
  const MAX_POSTS_CACHE = 600;
  const MAX_DM_MESSAGES_CACHE = 1000;
  const MAX_PROTECTED_FEED_HEAD = 80;
  const MAX_PROTECTED_DM_TAIL = 30;
  const MAX_READ_IDS = 500;
  const MAX_READING_HISTORY = 20;
  const MAX_EARLY_OPS = 100;
  const READ_IDS_STORAGE_KEY = 'tco-read-post-ids';

  const CANONICAL_FEED_KEYS = new Set(['for_you', 'following', 'liked', 'saved', 'search', 'profile']);

  function normalizeFeedKey(key) {
    const k = String(key || '').trim().toLowerCase();
    if (!k || k === 'home' || k === 'for_you' || k === 'foryou') return 'for_you';
    return k;
  }

  function feedKeyToBucket(key) {
    return normalizeFeedKey(key);
  }

  function canUseRaf() {
    return (
      typeof requestAnimationFrame === 'function' &&
      typeof cancelAnimationFrame === 'function' &&
      !/node-verify/i.test(String(typeof navigator !== 'undefined' ? navigator.userAgent : ''))
    );
  }

  let activeStore = null;
  const earlyRelayOps = [];

  function queueEarlyOp(type, args) {
    earlyRelayOps.push({ type, args });
    if (earlyRelayOps.length > MAX_EARLY_OPS) {
      earlyRelayOps.shift();
    }
  }

  function loadPersistedReadIds() {
    try {
      const raw = localStorage.getItem(READ_IDS_STORAGE_KEY);
      if (!raw) return [];
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? arr.filter((v) => typeof v === 'string' && v).slice(-MAX_READ_IDS) : [];
    } catch (_) {
      return [];
    }
  }

  function savePersistedReadIds(set) {
    try {
      localStorage.setItem(READ_IDS_STORAGE_KEY, JSON.stringify(Array.from(set).slice(-MAX_READ_IDS)));
    } catch (_) {}
  }

  const isFallbackThreadName = (s) => !s || /^Thread\s+\S{1,8}$/i.test(String(s).trim());

  function compareDmThreads(a, b) {
    return (Number(b?.lastActivityAt || 0) - Number(a?.lastActivityAt || 0)) || String(a?.id || '').localeCompare(String(b?.id || ''));
  }

  function compareDmMessages(a, b) {
    return (Number(a?.timestamp || 0) - Number(b?.timestamp || 0)) || String(a?.id || '').localeCompare(String(b?.id || ''));
  }

  function dmThreadChanged(prev, next) {
    if (!prev || !next) return true;
    return (
      prev.name !== next.name ||
      prev.partnerUsername !== next.partnerUsername ||
      prev.preview !== next.preview ||
      prev.timeLabel !== next.timeLabel ||
      Boolean(prev.unread) !== Boolean(next.unread) ||
      Boolean(prev.isActive) !== Boolean(next.isActive) ||
      prev.avatarUrl !== next.avatarUrl ||
      Number(prev.lastActivityAt || 0) !== Number(next.lastActivityAt || 0)
    );
  }

  function dmMessageChanged(prev, next) {
    if (!prev || !next) return true;
    if (prev.id !== next.id || Number(prev.timestamp || 0) !== Number(next.timestamp || 0)) return true;
    if (TCO.Schema?.dmMessageSignature) {
      return TCO.Schema.dmMessageSignature(prev) !== TCO.Schema.dmMessageSignature(next);
    }
    return prev.text !== next.text || Boolean(prev.isSelf) !== Boolean(next.isSelf);
  }

  function mergeMediaKeepingLiveKeys(prev, incoming) {
    const prevMedia = prev?.content?.media || [];
    const nextMedia = incoming?.content?.media || [];
    if (!prevMedia.some((m) => m?.liveKey)) return incoming;
    if (!nextMedia.length || nextMedia.some((m) => m?.liveKey)) {
      return TCO.Schema?.preserveVideoPosters ? TCO.Schema.preserveVideoPosters(prev, incoming) : incoming;
    }
    const mergedMedia = nextMedia.map((m, idx) => {
      const p = prevMedia[idx];
      if (p?.liveKey && m?.type === 'video') {
        return { ...m, liveKey: p.liveKey, poster: m.poster || p.poster || '' };
      }
      return m;
    });
    const out = {
      ...incoming,
      content: {
        ...incoming.content,
        media: mergedMedia
      }
    };
    return TCO.Schema?.preserveVideoPosters ? TCO.Schema.preserveVideoPosters(prev, out) : out;
  }

  class Store {
    constructor(config = {}) {
      this.config = { ...TCO.DEFAULT_CONFIG, ...(config || {}) };

      this.readIds = new Set(loadPersistedReadIds());
      this.readPostIds = this.readIds;
      this.unlockedMediaKeys = new Set();

      this.entities = {
        users: Object.create(null),
        posts: Object.create(null),
        dmThreads: Object.create(null),
        dmMessages: Object.create(null)
      };
      this.collections = {
        feedIds: [],
        feedsByKey: {
          for_you: [],
          following: [],
          liked: [],
          saved: [],
          search: [],
          profile: []
        },
        repliesByPostId: Object.create(null),
        ancestorsByPostId: Object.create(null),
        replyPageInfoByPostId: Object.create(null),
        dmThreadIds: [],
        dmMessageIdsByThreadId: Object.create(null),
        dmPageInfoByThreadId: Object.create(null)
      };
      this._postOrder = new Set();
      this._dmMsgOrder = new Set();
      this.pending = {
        likes: Object.create(null),
        reposts: Object.create(null),
        saves: Object.create(null),
        replies: Object.create(null)
      };
      this.ui = {
        selectedId: null,
        hasUserSelectedPost: false,
        loadingReplyId: null,
        loadingReplyStartedAt: 0,
        readingOverlay: null,
        activeFolder: 'for_you',
        activeFeedKey: 'for_you',
        readPostIds: this.readIds,
        unlockedMediaKeys: this.unlockedMediaKeys
      };

      this._sliceRevs = { feed: 0, reading: 0, chrome: 0, dm: 0, contacts: 0 };
      this._sliceListeners = {
        feed: new Set(),
        reading: new Set(),
        chrome: new Set(),
        dm: new Set(),
        contacts: new Set()
      };
      this._listenerLastRev = new WeakMap();
      this._listeners = new Set();
      this._pendingSlices = new Set();
      this._rafFlushId = null;

      this.rail = 'mail';
      this.composeMode = 'new';
      this.composeTargetId = null;
      this.composeSending = false;
      this.composeDraftByKey = new Map();
      this.inboxTab = 'focused';
      this.activeRibbonTab = 'home';
      this.folderCollapsed = false;
      this.ribbonCollapsed = false;
      this.collapsedSections = new Set();
      this.navGen = 0;

      this.activeFeedKind = 'for_you';
      this.feeds = {
        for_you: [],
        following: [],
        liked: [],
        saved: []
      };
      this.postsById = new Map();

      this.knownPostIds = new Set();
      this.flaggedIds = new Set();
      this.deletedIds = new Set();
      this.sentIds = new Set();
      this.revealedIds = new Set();
      this.summaryIds = new Set();
      this.repliesOpenIds = new Set();
      this.repliesById = new Map();
      this.knownReplyIds = new Set();

      this.detailPost = null;
      this.detailReplies = [];

      this.searchQuery = '';
      this.sortOrder = 'default';
      this.unreadOnly = false;
      this.filterMode = 'all';
      this.authorScope = '';
      this.topicScope = null;

      this.sidebarTrending = [];
      this.sidebarSuggested = [];
      this.selectedSidebarId = null;

      this.dmThreads = [];
      this.dmActiveThreadId = null;
      this.dmPartner = null;
      this.dmMessages = [];
      this.dmHistoryByThread = new Map();
      this.dmChat = null;
      this.dmHasMore = false;
      this.dmOlderWindowUntil = 0;
      this.dmLoadingOlder = false;
      this.dmSending = false;
      this.dmUnsendingId = null;
      this.dmDraftByThread = new Map();
      this._dmDeletedUntil = new Map();
      this.dmLastMsgCount = 0;
      this.dmBusy = false;

      this.selectedContactHandle = null;

      this.loadingMore = false;
      this.openedDetailFromFeed = false;
      this.lastPageType = '';
      this.readingHistory = [];

      activeStore = this;
      while (earlyRelayOps.length) {
        const op = earlyRelayOps.shift();
        if (op && typeof this[op.type] === 'function') {
          try {
            this[op.type](...op.args);
          } catch (_) {}
        }
      }
      // Boost build: hydrate last session's feed snapshot before live data arrives.
      try {
        if (window.TCO && window.TCO.StoreCache && window.TCO.StoreCache.hydrateInto) {
          window.TCO.StoreCache.hydrateInto(this);
        }
      } catch (_) {}
    }

    get selectedId() { return this.ui.selectedId; }
    set selectedId(v) { this.ui.selectedId = v || null; }

    get hasUserSelectedPost() { return this.ui.hasUserSelectedPost; }
    set hasUserSelectedPost(v) { this.ui.hasUserSelectedPost = Boolean(v); }

    get loadingReplyId() { return this.ui.loadingReplyId; }
    set loadingReplyId(v) { this.ui.loadingReplyId = v || null; }

    get loadingReplyStartedAt() { return this.ui.loadingReplyStartedAt; }
    set loadingReplyStartedAt(v) { this.ui.loadingReplyStartedAt = Number(v) || 0; }

    get readingOverlay() { return this.ui.readingOverlay; }
    set readingOverlay(v) { this.ui.readingOverlay = v || null; }

    get folder() { return this.ui.activeFolder; }
    set folder(v) { this.ui.activeFolder = v || 'for_you'; }

    getActiveFeedKey() {
      return normalizeFeedKey(this.ui.activeFeedKey || this.activeFeedKind || 'for_you');
    }

    setActiveFeedKey(feedKey, { silent = false } = {}) {
      const prevKey = this.getActiveFeedKey();
      const nextKey = normalizeFeedKey(feedKey);
      if (!Array.isArray(this.collections.feedsByKey[nextKey])) {
        this.collections.feedsByKey[nextKey] = [];
      }
      this.ui.activeFeedKey = nextKey;
      this.activeFeedKind = nextKey;
      if (prevKey !== nextKey) {
        this.readingHistory = [];
      }
      const nextIds = this.collections.feedsByKey[nextKey];
      this.collections.feedIds = nextIds.slice();
      if (this.ui.selectedId && !nextIds.includes(this.ui.selectedId)) {
        this.ui.selectedId = null;
        this.ui.hasUserSelectedPost = false;
        this.readingHistory = [];
        this.detailPost = null;
        this.detailReplies = [];
      }
      if (!silent) {
        this.notifySlices(['feed', 'reading'], { immediate: true });
      }
      return nextKey;
    }

    pushReadingPost(targetPostId) {
      const nextId = String(targetPostId || '').trim();
      if (!nextId) return false;
      const curId = this.ui.selectedId ? String(this.ui.selectedId) : '';
      if (curId === nextId) return false;
      if (curId && this.readingHistory[this.readingHistory.length - 1] !== curId) {
        this.readingHistory.push(curId);
        while (this.readingHistory.length > MAX_READING_HISTORY) {
          this.readingHistory.shift();
        }
      }
      this.ui.selectedId = nextId;
      this.ui.hasUserSelectedPost = true;
      this.ui.readingOverlay = null;
      this.notifySlices(['reading', 'chrome']);
      return true;
    }

    popReadingPost() {
      if (!this.readingHistory.length) return null;
      const prevId = this.readingHistory.pop();
      this.ui.selectedId = prevId || null;
      this.ui.hasUserSelectedPost = Boolean(prevId);
      this.ui.readingOverlay = null;
      this.notifySlices(['reading', 'chrome']);
      return prevId || null;
    }

    clearReadingHistory() {
      this.readingHistory = [];
    }

    applyConfig(patch) {
      this.config = { ...this.config, ...(patch || {}) };
    }

    lang() {
      return this.config.uiLang === 'zh-Hant' ? 'zh-Hant' : 'en';
    }

    t() {
      return TCO.I18N[this.lang()] || TCO.I18N.en;
    }

    nextNavGen() {
      this.navGen += 1;
      return this.navGen;
    }

    getSliceRevision(slice) {
      return this._sliceRevs[slice] || 0;
    }

    flushPendingSlices() {
      this._rafFlushId = null;
      if (!this._pendingSlices.size) return;
      const unique = Array.from(this._pendingSlices);
      this._pendingSlices.clear();
      for (const s of unique) {
        this._sliceRevs[s] = (this._sliceRevs[s] || 0) + 1;
      }
      for (const s of unique) {
        const rev = this._sliceRevs[s];
        const subs = this._sliceListeners[s];
        if (!subs) continue;
        for (const fn of subs) {
          if (this._listenerLastRev.get(fn) === rev) continue;
          this._listenerLastRev.set(fn, rev);
          try {
            fn(this, s, rev);
          } catch (_) {}
        }
      }
    }

    notifySlices(slices, { immediate = false } = {}) {
      const list = Array.isArray(slices) ? slices : [slices];
      let added = false;
      for (const s of list) {
        if (SLICE_NAMES.includes(s)) {
          this._pendingSlices.add(s);
          added = true;
        }
      }
      if (!added) return;
      if (immediate || !canUseRaf()) {
        if (this._rafFlushId !== null && typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(this._rafFlushId);
          this._rafFlushId = null;
        }
        this.flushPendingSlices();
        return;
      }
      if (this._rafFlushId === null) {
        this._rafFlushId = requestAnimationFrame(() => this.flushPendingSlices());
      }
    }

    applyPendingLikeToPost(post) {
      if (!post?.id) return post;
      const lock = this.pending.likes[post.id];
      if (!lock) return post;
      if (lock.expiresAt <= Date.now()) {
        delete this.pending.likes[post.id];
        return post;
      }
      if (
        post.viewerState?.isLiked === lock.liked &&
        post.metrics?.likes === lock.likes &&
        post.metrics?.likesLabel === lock.likesLabel
      ) {
        return post;
      }
      return {
        ...post,
        viewerState: {
          ...post.viewerState,
          isLiked: lock.liked
        },
        metrics: {
          ...post.metrics,
          likes: lock.likes,
          likesLabel: lock.likesLabel
        }
      };
    }

    applyPendingRepostToPost(post) {
      if (!post?.id) return post;
      const lock = this.pending.reposts[post.id];
      if (!lock) return post;
      if (lock.expiresAt <= Date.now()) {
        delete this.pending.reposts[post.id];
        return post;
      }
      if (
        Boolean(post.viewerState?.isReposted) === lock.reposted &&
        post.metrics?.reposts === lock.reposts &&
        post.metrics?.repostsLabel === lock.repostsLabel
      ) {
        return post;
      }
      return {
        ...post,
        viewerState: {
          ...post.viewerState,
          isReposted: lock.reposted
        },
        metrics: {
          ...post.metrics,
          reposts: lock.reposts,
          repostsLabel: lock.repostsLabel
        }
      };
    }

    applyPendingSaveToPost(post) {
      if (!post?.id) return post;
      const lock = this.pending.saves[post.id];
      if (!lock) return post;
      if (lock.expiresAt <= Date.now()) {
        delete this.pending.saves[post.id];
        return post;
      }
      if (Boolean(post.viewerState?.isSaved) === lock.isSaved) {
        return post;
      }
      return {
        ...post,
        viewerState: {
          ...post.viewerState,
          isSaved: lock.isSaved
        }
      };
    }

    resolvePost(idOrPost) {
      const raw = typeof idOrPost === 'string'
        ? (this.entities.posts[idOrPost] || this.postsById.get(idOrPost) || (this.detailPost?.id === idOrPost ? this.detailPost : null))
        : idOrPost;
      if (!raw || !raw.id) return null;
      let post = this.entities.posts[raw.id] || raw;
      const uname = post.author?.username;
      const user = uname ? this.entities.users[uname] : null;
      if (user && user.avatarUrl && !post.author?.avatarUrl) {
        post = {
          ...post,
          author: {
            ...post.author,
            avatarUrl: user.avatarUrl
          }
        };
      }
      const qid = post.quotedPostId || post.content?.quotedPostId || '';
      if (qid && qid !== post.id && this.entities.posts[qid]) {
        let qPost = this.entities.posts[qid];
        const qUser = qPost.author?.username ? this.entities.users[qPost.author.username] : null;
        if (qUser && qUser.avatarUrl && !qPost.author?.avatarUrl) {
          qPost = { ...qPost, author: { ...qPost.author, avatarUrl: qUser.avatarUrl } };
        }
        if (!post.content?.quotedPost || post.content.quotedPost !== qPost) {
          post = {
            ...post,
            quotedPostId: qid,
            content: {
              ...post.content,
              quotedPostId: qid,
              quotedPost: qPost
            }
          };
        }
      }
      const rid = post.repostedPostId || post.content?.repostedPostId || '';
      if (rid && rid !== post.id && this.entities.posts[rid]) {
        let rPost = this.entities.posts[rid];
        const rUser = rPost.author?.username ? this.entities.users[rPost.author.username] : null;
        if (rUser && rUser.avatarUrl && !rPost.author?.avatarUrl) {
          rPost = { ...rPost, author: { ...rPost.author, avatarUrl: rUser.avatarUrl } };
        }
        if (!post.content?.repostedPost || post.content.repostedPost !== rPost) {
          post = {
            ...post,
            repostedPostId: rid,
            hasMedia: Boolean(post.hasMedia || rPost.hasMedia),
            content: {
              ...post.content,
              repostedPostId: rid,
              repostedPost: rPost
            }
          };
        }
      }
      return this.applyPendingSaveToPost(this.applyPendingRepostToPost(this.applyPendingLikeToPost(post)));
    }

    upsertEntities({ users, posts } = {}, { silent = false } = {}) {
      let changed = false;
      let readingChanged = false;
      let usersChanged = false;

      const touchPostOrder = (postId) => {
        if (!postId) return;
        if (this._postOrder.has(postId)) this._postOrder.delete(postId);
        this._postOrder.add(postId);
      };

      const userList = Array.isArray(users) ? users : Object.values(users || {});
      for (const u of userList) {
        if (!u || !u.username) continue;
        const uname = String(u.username).trim();
        if (!uname) continue;
        const prevUser = this.entities.users[uname];
        const nextUser = TCO.Schema?.createUserRecord
          ? TCO.Schema.createUserRecord({ ...(prevUser || {}), ...u, username: uname, avatarUrl: u.avatarUrl || prevUser?.avatarUrl || '', fullName: u.fullName || prevUser?.fullName || '' })
          : { ...(prevUser || {}), ...u, username: uname };
        if (!prevUser || prevUser.avatarUrl !== nextUser.avatarUrl || prevUser.fullName !== nextUser.fullName) {
          this.entities.users[uname] = nextUser;
          usersChanged = true;
        }
      }

      const postList = Array.isArray(posts) ? posts : Object.values(posts || {});
      const activeReplies = this.ui.selectedId ? (this.collections.repliesByPostId[this.ui.selectedId] || []) : [];
      const activeReplySet = new Set(activeReplies);

      for (const rawPost of postList) {
        if (!rawPost || !rawPost.id) continue;
        const id = String(rawPost.id);
        this.knownPostIds.add(id);
        if (this.knownPostIds.size > MAX_KNOWN_POST_IDS) {
          const oldest = this.knownPostIds.values().next();
          if (!oldest.done) this.knownPostIds.delete(oldest.value);
        }

        if (rawPost.author?.username) {
          const uname = rawPost.author.username;
          const prevUser = this.entities.users[uname];
          if (!prevUser || (rawPost.author.avatarUrl && !prevUser.avatarUrl)) {
            this.entities.users[uname] = TCO.Schema?.createUserRecord
              ? TCO.Schema.createUserRecord({ ...(prevUser || {}), ...rawPost.author })
              : { ...(prevUser || {}), ...rawPost.author };
            usersChanged = true;
          }
        }

        const upsertEmbedded = (ep) => {
          if (!ep || !ep.id || ep.id === id) return;
          if (ep.author?.username) {
            const eUname = ep.author.username;
            const prevEUser = this.entities.users[eUname];
            if (!prevEUser || (ep.author.avatarUrl && !prevEUser.avatarUrl)) {
              this.entities.users[eUname] = TCO.Schema?.createUserRecord
                ? TCO.Schema.createUserRecord({ ...(prevEUser || {}), ...ep.author })
                : { ...(prevEUser || {}), ...ep.author };
              usersChanged = true;
            }
          }
          const prevE = this.entities.posts[ep.id] || null;
          let mergedE = prevE ? mergeMediaKeepingLiveKeys(prevE, ep) : ep;
          if (prevE && !mergedE.pk && prevE.pk) {
            mergedE = { ...mergedE, pk: prevE.pk };
          }
          if (prevE && prevE.timestamp > 0 && (!mergedE.timestamp || mergedE.timestamp <= 0)) {
            mergedE = { ...mergedE, timestamp: prevE.timestamp, rawTime: mergedE.rawTime || prevE.rawTime };
          }
          this.entities.posts[ep.id] = this.applyPendingSaveToPost(this.applyPendingRepostToPost(this.applyPendingLikeToPost(mergedE)));
          touchPostOrder(ep.id);
        };

        const qp = rawPost.content?.quotedPost;
        upsertEmbedded(qp);
        const rp = rawPost.content?.repostedPost;
        upsertEmbedded(rp);

        const prev = this.entities.posts[id] || this.postsById.get(id) || null;
        let merged = prev ? mergeMediaKeepingLiveKeys(prev, rawPost) : rawPost;
        if (prev && !merged.pk && prev.pk) {
          merged = { ...merged, pk: prev.pk };
        }
        if (qp && qp.id && !merged.quotedPostId) {
          merged = {
            ...merged,
            quotedPostId: qp.id,
            content: { ...merged.content, quotedPostId: qp.id }
          };
        }
        if (rp && rp.id && !merged.repostedPostId) {
          merged = {
            ...merged,
            repostedPostId: rp.id,
            content: { ...merged.content, repostedPostId: rp.id }
          };
        }
        if (prev && prev.repostedPostId && !merged.repostedPostId) {
          merged = {
            ...merged,
            repostedPostId: prev.repostedPostId,
            repostedBy: merged.repostedBy || prev.repostedBy || '',
            content: {
              ...merged.content,
              repostedPostId: prev.repostedPostId,
              repostedBy: merged.content?.repostedBy || prev.repostedBy || '',
              repostedPost: merged.content?.repostedPost || prev.content?.repostedPost || null
            }
          };
        }
        if (prev && (prev.replyToAuthor || prev.replyToPostId) && (!merged.replyToAuthor || !merged.replyToPostId)) {
          const nextReplyAuthor = merged.replyToAuthor || prev.replyToAuthor || '';
          const nextReplyId = merged.replyToPostId || prev.replyToPostId || '';
          merged = {
            ...merged,
            replyToAuthor: nextReplyAuthor,
            replyToPostId: nextReplyId,
            thread: {
              ...merged.thread,
              replyToAuthor: nextReplyAuthor,
              replyToPostId: nextReplyId
            }
          };
        }
        if (prev && prev.timestamp > 0 && (!merged.timestamp || merged.timestamp <= 0)) {
          merged = {
            ...merged,
            timestamp: prev.timestamp,
            rawTime: merged.rawTime || prev.rawTime
          };
        }
        if (prev && !merged.content?.text && prev.content?.text) {
          merged = {
            ...merged,
            content: { ...merged.content, text: prev.content.text }
          };
        }
        if (prev && !merged.author?.avatarUrl && prev.author?.avatarUrl) {
          merged = {
            ...merged,
            author: { ...merged.author, avatarUrl: prev.author.avatarUrl }
          };
        }
        if (prev && prev.viewerState?.isReposted !== undefined && merged.viewerState?.isReposted === undefined) {
          merged = {
            ...merged,
            viewerState: { ...merged.viewerState, isReposted: prev.viewerState.isReposted }
          };
        }
        if (
          prev &&
          prev.viewerState?.isSaved === true &&
          !merged.viewerState?.isSaved &&
          !this.pending.saves[id] &&
          Array.isArray(this.collections.feedsByKey.saved) &&
          this.collections.feedsByKey.saved.includes(id)
        ) {
          merged = {
            ...merged,
            viewerState: { ...merged.viewerState, isSaved: true }
          };
        }
        merged = this.applyPendingSaveToPost(this.applyPendingRepostToPost(this.applyPendingLikeToPost(merged)));
        touchPostOrder(id);

        const isChanged = !prev ||
          (TCO.Schema?.hasPostChanged ? TCO.Schema.hasPostChanged(prev, merged) : prev !== merged) ||
          Boolean(prev.viewerState?.isReposted) !== Boolean(merged.viewerState?.isReposted) ||
          Boolean(prev.viewerState?.isSaved) !== Boolean(merged.viewerState?.isSaved);
        if (!prev || isChanged) {
          this.entities.posts[id] = merged;
          if (!this.knownReplyIds.has(id)) {
            this.postsById.set(id, merged);
            if (isChanged) changed = true;
          }
          if (this.ui.selectedId === id || activeReplySet.has(id)) {
            readingChanged = true;
          }
          if (this.detailPost?.id === id) {
            this.detailPost = merged;
          }
        }
      }

      const slices = [];
      if (changed) slices.push('feed');
      if (readingChanged) slices.push('reading');
      if (usersChanged || changed) slices.push('contacts');
      if (!silent && slices.length) this.notifySlices(slices);

      return { changed, readingChanged, usersChanged };
    }

    upsertDmData({ threads, messagesByThreadId, activeThreadId, preferPrepend = false, silent = false } = {}) {
      let changed = false;
      const curActiveTid = activeThreadId ? String(activeThreadId) : String(this.dmActiveThreadId || '');
      const inDmView = TCO.Nav?.getActiveViewId?.(this) === 'dm';
      const isReadingThread = (tid) => Boolean(tid && inDmView && curActiveTid && String(tid) === curActiveTid);
      const prevActivityByTid = new Map();
      for (const [tid, t] of Object.entries(this.entities.dmThreads || {})) {
        if (t) prevActivityByTid.set(tid, Number(t.lastActivityAt || 0));
      }

      if (threads !== undefined && threads !== null) {
        const rawList = Array.isArray(threads) ? threads : Object.values(threads || {});
        const nextIds = [];
        const seenIds = new Set();

        for (const rawThread of rawList) {
          if (!rawThread || !rawThread.id) continue;
          const hasExplicitUnread = typeof rawThread.unread === 'boolean';
          const norm = TCO.Schema?.createDmThread ? TCO.Schema.createDmThread(rawThread) : { ...rawThread, id: String(rawThread.id) };
          if (!norm.id || seenIds.has(norm.id)) continue;
          seenIds.add(norm.id);
          nextIds.push(norm.id);

          const prev = this.entities.dmThreads[norm.id] || null;
          const readingThis = isReadingThread(norm.id);
          let mergedUnread;
          if (prev) {
            mergedUnread = prev.unread === true
              ? !readingThis
              : Boolean(hasExplicitUnread && rawThread.unread === true && !readingThis);
          } else {
            mergedUnread = Boolean(hasExplicitUnread && rawThread.unread === true && !readingThis);
          }

          let merged;
          if (prev) {
            const prevActivity = Number(prev.lastActivityAt || 0);
            const nextActivity = Number(norm.lastActivityAt || 0);
            const mergedActivity = Math.max(prevActivity, nextActivity);
            const isNewerOrEqual = nextActivity >= prevActivity;
            const mergedName = (!isFallbackThreadName(prev.name) && isFallbackThreadName(norm.name))
              ? prev.name
              : (norm.name || prev.name || '');
            merged = {
              ...prev,
              ...norm,
              name: mergedName,
              unread: mergedUnread,
              avatarLetter: (mergedName[0] || prev.avatarLetter || norm.avatarLetter || 'M').toUpperCase(),
              avatarColor: typeof TCO.hashColor === 'function' ? TCO.hashColor(mergedName) : (prev.avatarColor || norm.avatarColor),
              partnerUsername: norm.partnerUsername || prev.partnerUsername || '',
              avatarUrl: norm.avatarUrl || prev.avatarUrl || '',
              preview: (isNewerOrEqual && norm.preview) ? norm.preview : (prev.preview || norm.preview || ''),
              timeLabel: (isNewerOrEqual && norm.timeLabel) ? norm.timeLabel : (prev.timeLabel || norm.timeLabel || ''),
              lastActivityAt: mergedActivity
            };
          } else {
            merged = { ...norm, unread: mergedUnread };
          }

          if (!prev || dmThreadChanged(prev, merged)) {
            this.entities.dmThreads[norm.id] = merged;
            changed = true;
          }
        }

        if (nextIds.length) {
          for (const existingId of this.collections.dmThreadIds) {
            if (!seenIds.has(existingId) && this.entities.dmThreads[existingId]) {
              seenIds.add(existingId);
              nextIds.push(existingId);
            }
          }
          nextIds.sort((a, b) => compareDmThreads(this.entities.dmThreads[a], this.entities.dmThreads[b]));
          const prevIds = this.collections.dmThreadIds;
          if (nextIds.length !== prevIds.length || nextIds.some((id, i) => prevIds[i] !== id)) {
            this.collections.dmThreadIds = nextIds;
            changed = true;
          }
          this.dmThreads = this.getDmThreads();
        }
      }

      if (messagesByThreadId && typeof messagesByThreadId === 'object') {
        const curActive = activeThreadId ? String(activeThreadId) : (this.dmActiveThreadId || '');
        for (const [rawTid, rawMsgs] of Object.entries(messagesByThreadId)) {
          const tid = rawTid ? String(rawTid) : '';
          if (!tid || !Array.isArray(rawMsgs)) continue;

          const nowDelCheck = Date.now();
          const incomingMsgs = [];
          for (let idx = 0; idx < rawMsgs.length; idx++) {
            const rawMsg = rawMsgs[idx];
            if (!rawMsg || typeof rawMsg !== 'object') continue;
            const id = String(rawMsg.id || `dm-${tid}-${idx}`);
            const delKey = `${tid}:${id}`;
            const delExp = this._dmDeletedUntil.get(delKey);
            if (delExp !== undefined) {
              if (delExp > nowDelCheck) continue;
              this._dmDeletedUntil.delete(delKey);
            }
            const norm = TCO.Schema?.createDmMessage
              ? TCO.Schema.createDmMessage({ ...rawMsg, id })
              : { ...rawMsg, id };
            incomingMsgs.push(norm);
          }

          const prevMsgs = this.getDmMessages(tid);
          const byId = new Map();
          for (const pm of prevMsgs) {
            if (pm && pm.id) byId.set(pm.id, pm);
          }

          const incomingRealSelf = [];
          for (const im of incomingMsgs) {
            if (!im || !im.id) continue;
            if (!String(im.id).startsWith('opt-') && im.isSelf) {
              incomingRealSelf.push(im);
            }
            const existing = byId.get(im.id);
            if (existing) {
              const nextMedia = (im.media && im.media.length) ? im.media : (existing.media || []);
              const nextShared = (im.sharedPosts && im.sharedPosts.length) ? im.sharedPosts : (existing.sharedPosts || []);
              byId.set(im.id, {
                ...existing,
                ...im,
                text: im.text || existing.text || '',
                timestamp: Number(im.timestamp || 0) || Number(existing.timestamp || 0),
                media: nextMedia,
                sharedPosts: nextShared,
                hasMedia: Boolean(nextMedia.length > 0 || im.hasMedia || existing.hasMedia)
              });
            } else {
              byId.set(im.id, im);
            }
          }

          if (incomingRealSelf.length) {
            for (const [optId, optMsg] of Array.from(byId.entries())) {
              if (!String(optId).startsWith('opt-') || !optMsg?.isSelf) continue;
              const optText = String(optMsg.text || '').trim();
              const optTs = Number(optMsg.timestamp || 0);
              const matchedReal = incomingRealSelf.some((real) => {
                const realText = String(real.text || '').trim();
                const realTs = Number(real.timestamp || 0);
                return optText && realText === optText && Math.abs(realTs - optTs) <= 30000;
              });
              if (matchedReal) {
                byId.delete(optId);
                delete this.entities.dmMessages[optId];
                this._dmMsgOrder.delete(optId);
              }
            }
          }

          const merged = Array.from(byId.values());
          if (merged.length > 1) {
            merged.sort(compareDmMessages);
          }

          let msgsChanged = merged.length !== prevMsgs.length;
          if (!msgsChanged) {
            for (let i = 0; i < merged.length; i++) {
              if (dmMessageChanged(prevMsgs[i], merged[i])) {
                msgsChanged = true;
                break;
              }
            }
          }

          const nextMsgIds = [];
          const seenMsgIds = new Set();
          for (let i = 0; i < merged.length; i++) {
            const msg = merged[i];
            if (!msg || !msg.id || seenMsgIds.has(msg.id)) continue;
            seenMsgIds.add(msg.id);
            nextMsgIds.push(msg.id);
            if (this._dmMsgOrder.has(msg.id)) this._dmMsgOrder.delete(msg.id);
            this._dmMsgOrder.add(msg.id);
            const prevStored = this.entities.dmMessages[msg.id];
            if (!prevStored || dmMessageChanged(prevStored, msg)) {
              this.entities.dmMessages[msg.id] = msg;
              msgsChanged = true;
            }
          }

          const prevIds = this.collections.dmMessageIdsByThreadId[tid] || [];
          if (!msgsChanged && (nextMsgIds.length !== prevIds.length || nextMsgIds.some((id, i) => prevIds[i] !== id))) {
            msgsChanged = true;
          }

          if (msgsChanged) {
            this.collections.dmMessageIdsByThreadId[tid] = nextMsgIds;
            this.dmHistoryByThread.set(tid, merged);
            if (tid === curActive) {
              this.dmMessages = merged;
              this.dmLastMsgCount = merged.length;
              if (this.dmChat && this.dmChat.threadId === tid) {
                this.dmChat = { ...this.dmChat, messages: merged };
              }
            }
            let minTs = 0;
            for (const m of merged) {
              const ts = Number(m?.timestamp || 0);
              if (Number.isFinite(ts) && ts > 0 && (minTs === 0 || ts < minTs)) {
                minTs = ts;
              }
            }
            if (minTs > 0) {
              this.commitDmPageInfo(tid, { oldestTimestampMs: minTs }, { silent: true });
            }
            changed = true;
          }

          const existingThread = this.entities.dmThreads[tid];
          if (existingThread && !isReadingThread(tid)) {
            const prevActivity = prevActivityByTid.has(tid)
              ? prevActivityByTid.get(tid)
              : Number(existingThread.lastActivityAt || 0);
            if (prevActivity > 0) {
              let maxPartnerTs = 0;
              for (const im of incomingMsgs) {
                if (!im || im.isSelf) continue;
                const ts = Number(im.timestamp || 0);
                if (ts > prevActivity && ts > maxPartnerTs) maxPartnerTs = ts;
              }
              if (maxPartnerTs > 0) {
                const nextActivity = Math.max(Number(existingThread.lastActivityAt || 0), maxPartnerTs);
                if (!existingThread.unread || nextActivity !== Number(existingThread.lastActivityAt || 0)) {
                  this.entities.dmThreads[tid] = {
                    ...existingThread,
                    unread: true,
                    lastActivityAt: nextActivity
                  };
                  this.dmThreads = this.getDmThreads();
                  changed = true;
                }
              }
            }
          }
        }
      }

      if (activeThreadId !== undefined && activeThreadId !== null) {
        const nextActive = activeThreadId ? String(activeThreadId) : null;
        if (nextActive && nextActive !== this.dmActiveThreadId) {
          this.dmActiveThreadId = nextActive;
          changed = true;
        }
      }

      if (!silent && changed) {
        this.notifySlices(['dm']);
      }
      return { changed };
    }

    getDmThreads() {
      const ids = this.collections.dmThreadIds || [];
      let list;
      if (ids.length) {
        list = ids.map((id) => this.entities.dmThreads[id]).filter(Boolean);
      } else {
        const vals = Object.values(this.entities.dmThreads || {});
        list = vals.length ? vals.slice() : (this.dmThreads || []).slice();
      }
      return list.sort(compareDmThreads);
    }

    getDmMessages(threadId) {
      if (!threadId) return [];
      const tid = String(threadId);
      const ids = this.collections.dmMessageIdsByThreadId[tid];
      if (Array.isArray(ids)) {
        return ids.map((id) => this.entities.dmMessages[id]).filter(Boolean);
      }
      return this.dmHistoryByThread.get(tid) || [];
    }

    removeDmMessage(threadId, msgId, { ttlMs = 10000 } = {}) {
      const tid = String(threadId || '').trim();
      const mid = String(msgId || '').trim();
      if (!tid || !mid) return false;

      const ttl = Number(ttlMs) > 0 ? Number(ttlMs) : 10000;
      this._dmDeletedUntil.set(`${tid}:${mid}`, Date.now() + ttl);

      const prevMsgs = this.getDmMessages(tid);
      const wasLast = prevMsgs.length > 0 && prevMsgs[prevMsgs.length - 1]?.id === mid;

      let removed = false;
      if (Object.prototype.hasOwnProperty.call(this.entities.dmMessages, mid)) {
        delete this.entities.dmMessages[mid];
        removed = true;
      }
      if (this._dmMsgOrder.delete(mid)) {
        removed = true;
      }

      const ids = this.collections.dmMessageIdsByThreadId[tid];
      if (Array.isArray(ids)) {
        const nextIds = ids.filter((id) => id !== mid);
        if (nextIds.length !== ids.length) {
          this.collections.dmMessageIdsByThreadId[tid] = nextIds;
          removed = true;
        }
      }

      const hist = this.dmHistoryByThread.get(tid);
      if (Array.isArray(hist)) {
        const nextHist = hist.filter((m) => m?.id !== mid);
        if (nextHist.length !== hist.length) {
          this.dmHistoryByThread.set(tid, nextHist);
          removed = true;
        }
      }

      const remaining = this.getDmMessages(tid);
      if (tid === this.dmActiveThreadId) {
        this.dmMessages = remaining;
        this.dmLastMsgCount = remaining.length;
        if (this.dmChat && this.dmChat.threadId === tid) {
          this.dmChat = { ...this.dmChat, messages: remaining };
        }
      }

      if (wasLast && this.entities.dmThreads[tid]) {
        const lastMsg = remaining.length ? remaining[remaining.length - 1] : null;
        const nextPreview = lastMsg
          ? (lastMsg.text || lastMsg.sharedPosts?.[0]?.text || (lastMsg.sharedPosts?.length ? '[Shared Post]' : (lastMsg.hasMedia ? '[Media]' : '')))
          : '';
        this.entities.dmThreads[tid] = {
          ...this.entities.dmThreads[tid],
          preview: nextPreview
        };
        this.dmThreads = this.getDmThreads();
      }

      if (removed) {
        this.notifySlices(['dm']);
      }
      return removed;
    }

    getDmPageInfo(threadId) {
      const tid = String(threadId || '').trim();
      const stored = tid ? this.collections.dmPageInfoByThreadId?.[tid] : null;
      const hasMore = typeof stored?.hasMore === 'boolean' ? stored.hasMore : undefined;
      let oldestTimestampMs = Number(stored?.oldestTimestampMs || 0);
      if (oldestTimestampMs <= 0 && tid) {
        const msgs = this.getDmMessages(tid);
        for (const m of msgs) {
          const ts = Number(m?.timestamp || 0);
          if (Number.isFinite(ts) && ts > 0 && (oldestTimestampMs === 0 || ts < oldestTimestampMs)) {
            oldestTimestampMs = ts;
          }
        }
      }
      return {
        hasMore,
        cursor: String(stored?.cursor || ''),
        startCursor: String(stored?.startCursor || ''),
        endCursor: String(stored?.endCursor || ''),
        hasPreviousPage: typeof stored?.hasPreviousPage === 'boolean' ? stored.hasPreviousPage : undefined,
        hasNextPage: typeof stored?.hasNextPage === 'boolean' ? stored.hasNextPage : undefined,
        fromInboxList: typeof stored?.fromInboxList === 'boolean' ? stored.fromInboxList : undefined,
        oldestTimestampMs,
        loadingOlder: Boolean(stored?.loadingOlder),
        exhausted: Boolean(hasMore === false)
      };
    }

    commitDmPageInfo(threadId, patch, { silent = false, source = '' } = {}) {
      const tid = String(threadId || '').trim();
      if (!tid || !patch || typeof patch !== 'object') return { changed: false, info: null };
      if (!this.collections.dmPageInfoByThreadId) {
        this.collections.dmPageInfoByThreadId = Object.create(null);
      }
      const prev = this.collections.dmPageInfoByThreadId[tid] || {
        hasMore: undefined,
        cursor: '',
        startCursor: '',
        endCursor: '',
        hasPreviousPage: undefined,
        hasNextPage: undefined,
        fromInboxList: undefined,
        oldestTimestampMs: 0,
        loadingOlder: false,
        exhausted: false
      };
      const prevOldest = Number(prev.oldestTimestampMs || 0);
      const patchOldest = Number(patch.oldestTimestampMs || 0);
      if (
        (source === 'dm-thread-sjs' || source === 'dm-inbox-sjs') &&
        prevOldest > 0 &&
        patchOldest > prevOldest
      ) {
        return { changed: false, info: prev };
      }
      const isInboxPatch = Boolean(patch.fromInboxList);
      const nextStartCursor = (typeof patch.startCursor === 'string' && patch.startCursor.trim())
        ? patch.startCursor.trim()
        : String(prev.startCursor || '');
      const nextEndCursor = (typeof patch.endCursor === 'string' && patch.endCursor.trim())
        ? patch.endCursor.trim()
        : String(prev.endCursor || '');
      const fallbackCursor = (typeof patch.cursor === 'string' && patch.cursor.trim())
        ? patch.cursor.trim()
        : String(prev.cursor || '');
      const nextCursor = nextStartCursor || nextEndCursor || fallbackCursor;

      let nextHasPrev = prev.hasPreviousPage;
      if (typeof patch.hasPreviousPage === 'boolean' && (!isInboxPatch || prev.fromInboxList !== false)) {
        nextHasPrev = patch.hasPreviousPage;
      }
      let nextHasNext = prev.hasNextPage;
      if (typeof patch.hasNextPage === 'boolean' && (!isInboxPatch || prev.fromInboxList !== false)) {
        nextHasNext = patch.hasNextPage;
      }

      // Never downgrade hasMore to false from an inbox list preview snapshot.
      let nextHasMore = prev.hasMore;
      if (!isInboxPatch && typeof patch.hasMore === 'boolean') {
        nextHasMore = patch.hasMore;
      }
      const nextFromInboxList = (!isInboxPatch && (
        typeof patch.hasMore === 'boolean' ||
        typeof patch.hasPreviousPage === 'boolean' ||
        typeof patch.hasNextPage === 'boolean' ||
        Boolean(patch.startCursor || patch.endCursor || patch.cursor) ||
        patch.fromInboxList === false
      ))
        ? false
        : (prev.fromInboxList === false ? false : (typeof patch.fromInboxList === 'boolean' ? patch.fromInboxList : prev.fromInboxList));

      const nextLoading = typeof patch.loadingOlder === 'boolean'
        ? patch.loadingOlder
        : Boolean(prev.loadingOlder);
      const nextExhausted = Boolean(nextHasMore === false);
      const nextOldest = (prevOldest > 0 && patchOldest > 0)
        ? Math.min(prevOldest, patchOldest)
        : (patchOldest > 0 ? patchOldest : prevOldest);

      const changed =
        prev.cursor !== nextCursor ||
        String(prev.startCursor || '') !== nextStartCursor ||
        String(prev.endCursor || '') !== nextEndCursor ||
        prev.hasPreviousPage !== nextHasPrev ||
        prev.hasNextPage !== nextHasNext ||
        prev.hasMore !== nextHasMore ||
        prev.fromInboxList !== nextFromInboxList ||
        Boolean(prev.loadingOlder) !== nextLoading ||
        Boolean(prev.exhausted) !== nextExhausted ||
        prevOldest !== nextOldest;

      if (!changed) {
        return { changed: false, info: prev };
      }

      const nextInfo = {
        hasMore: nextHasMore,
        cursor: nextCursor,
        startCursor: nextStartCursor,
        endCursor: nextEndCursor,
        hasPreviousPage: nextHasPrev,
        hasNextPage: nextHasNext,
        fromInboxList: nextFromInboxList,
        oldestTimestampMs: nextOldest,
        loadingOlder: nextLoading,
        exhausted: nextExhausted
      };
      this.collections.dmPageInfoByThreadId[tid] = nextInfo;
      if (tid === this.dmActiveThreadId && typeof nextHasMore === 'boolean') {
        this.dmHasMore = nextHasMore;
      }
      if (!silent) {
        this.notifySlices(['dm']);
      }
      return { changed: true, info: nextInfo };
    }

    setDmPageLoading(threadId, loading) {
      const tid = String(threadId || '').trim();
      const val = Boolean(loading);
      this.dmLoadingOlder = val;
      if (!tid) return { changed: false };
      return this.commitDmPageInfo(tid, { loadingOlder: val });
    }

    getDmUnreadCount() {
      const list = this.getDmThreads();
      let count = 0;
      for (const t of list) {
        if (t && t.unread) count++;
      }
      return count;
    }

    markDmThreadRead(threadId) {
      const tid = String(threadId || '').trim();
      if (!tid) return false;
      const prev = this.entities.dmThreads[tid];
      if (!prev || !prev.unread) return false;
      this.entities.dmThreads[tid] = { ...prev, unread: false };
      this.dmThreads = this.getDmThreads();
      this.notifySlices(['dm']);
      return true;
    }

    commitFeed(orderedIds, { append = false, feedKind = null, silent = false } = {}) {
      const rawKey = feedKind || this.getActiveFeedKey();
      const normKey = normalizeFeedKey(rawKey);
      const bucketKind = feedKeyToBucket(normKey);
      if (!Array.isArray(this.collections.feedsByKey[normKey])) {
        this.collections.feedsByKey[normKey] = [];
      }
      const existingList = this.collections.feedsByKey[normKey];
      const existingSet = new Set(existingList);
      const cleanIds = [];
      const seenIncoming = new Set();

      for (const rawId of orderedIds || []) {
        const id = rawId ? String(rawId) : '';
        if (!id || seenIncoming.has(id) || this.knownReplyIds.has(id)) continue;
        seenIncoming.add(id);
        cleanIds.push(id);
      }

      const isApiOrderFeed = normKey === 'saved' || normKey === 'liked';
      let changed = false;
      if (append) {
        for (const id of cleanIds) {
          if (!existingSet.has(id)) {
            existingList.push(id);
            existingSet.add(id);
            changed = true;
          }
        }
      } else {
        if (!isApiOrderFeed) {
          for (const existingId of existingList) {
            if (!seenIncoming.has(existingId)) {
              cleanIds.push(existingId);
            }
          }
        }
        if (cleanIds.length !== existingList.length || cleanIds.some((id, i) => existingList[i] !== id)) {
          this.collections.feedsByKey[normKey] = cleanIds;
          changed = true;
        }
      }

      const nextList = this.collections.feedsByKey[normKey];
      if (Object.prototype.hasOwnProperty.call(this.feeds, bucketKind)) {
        this.feeds[bucketKind] = nextList.slice();
      }
      if (normKey === this.getActiveFeedKey()) {
        this.collections.feedIds = nextList.slice();
      }
      if (!silent && changed) {
        this.notifySlices(['feed', 'chrome', 'contacts']);
      }
      return { changed, feedKind: bucketKind, feedKey: normKey };
    }

    commitReplies(parentId, orderedReplyIds, { merge = true, pageInfo = null, silent = false } = {}) {
      if (!parentId) return { changed: false, replies: [] };
      const pid = String(parentId);
      const seen = new Set();
      const incomingIds = [];
      for (const rawId of orderedReplyIds || []) {
        const id = rawId ? String(rawId) : '';
        if (!id || id === pid || seen.has(id)) continue;
        seen.add(id);
        incomingIds.push(id);
      }

      this.registerReplyIds(incomingIds);

      const prevIds = Array.isArray(this.collections.repliesByPostId[pid]) ? this.collections.repliesByPostId[pid] : [];
      let nextIds;
      if (merge && prevIds.length) {
        const existingSet = new Set(prevIds);
        nextIds = prevIds.slice();
        for (const id of incomingIds) {
          if (!existingSet.has(id)) {
            existingSet.add(id);
            nextIds.push(id);
          }
        }
      } else {
        nextIds = incomingIds;
      }

      const prevResolved = this.repliesById.get(pid) || [];
      const nextResolved = nextIds.map((id) => this.resolvePost(id)).filter(Boolean);
      const changed =
        nextResolved.length !== prevResolved.length ||
        nextResolved.some((r, idx) => {
          const p = prevResolved[idx];
          if (!p || p.id !== r.id) return true;
          return TCO.Schema?.hasPostChanged ? TCO.Schema.hasPostChanged(p, r) : p !== r;
        });

      this.collections.repliesByPostId[pid] = nextIds;

      let pageInfoChanged = false;
      if (pageInfo && typeof pageInfo === 'object') {
        const prevPage = this.collections.replyPageInfoByPostId[pid];
        const nextPage = {
          endCursor: pageInfo.endCursor ? String(pageInfo.endCursor) : '',
          hasNextPage: Boolean(pageInfo.hasNextPage && pageInfo.endCursor),
          loadingMore: false
        };
        if (
          !prevPage ||
          prevPage.endCursor !== nextPage.endCursor ||
          prevPage.hasNextPage !== nextPage.hasNextPage ||
          prevPage.loadingMore !== false
        ) {
          this.collections.replyPageInfoByPostId[pid] = nextPage;
          pageInfoChanged = true;
        }
      }

      const now = Date.now();
      for (const [tempId, pendingItem] of Object.entries(this.pending.replies)) {
        if (!pendingItem || pendingItem.expiresAt <= now || (pendingItem.parentId === pid && nextResolved.length > prevResolved.length)) {
          delete this.pending.replies[tempId];
        }
      }

      if (changed || pageInfoChanged || !this.repliesById.has(pid)) {
        this.repliesById.set(pid, nextResolved);
        if (this.ui.selectedId === pid) {
          this.detailReplies = nextResolved;
        }
        if (!silent && (changed || pageInfoChanged)) this.notifySlices(['reading']);
      }

      return { changed: Boolean(changed || pageInfoChanged), replies: nextResolved };
    }

    getReplyPageInfo(postId) {
      if (!postId) return null;
      return this.collections.replyPageInfoByPostId[String(postId)] || null;
    }

    setReplyPageLoading(postId, loadingMore) {
      if (!postId) return;
      const pid = String(postId);
      const prev = this.collections.replyPageInfoByPostId[pid] || {
        endCursor: '',
        hasNextPage: false,
        loadingMore: false
      };
      const flag = Boolean(loadingMore);
      if (prev.loadingMore === flag) return;
      this.collections.replyPageInfoByPostId[pid] = {
        ...prev,
        loadingMore: flag
      };
      this.notifySlices(['reading']);
    }

    commitAncestors(postId, orderedAncestorIds, { merge = true, silent = false } = {}) {
      if (!postId) return { changed: false, ancestors: [] };
      const pid = String(postId);
      const seen = new Set([pid]);
      const incomingIds = [];
      for (const rawId of orderedAncestorIds || []) {
        const id = rawId ? String(rawId) : '';
        if (!id || seen.has(id)) continue;
        seen.add(id);
        incomingIds.push(id);
      }
      if (!incomingIds.length && merge) {
        return { changed: false, ancestors: this.getAncestors(pid) };
      }

      const prevIds = Array.isArray(this.collections.ancestorsByPostId[pid])
        ? this.collections.ancestorsByPostId[pid]
        : [];
      let nextIds = incomingIds;
      if (merge && prevIds.length) {
        if (incomingIds.every((id) => prevIds.includes(id))) {
          nextIds = prevIds.slice();
        } else {
          const merged = [];
          const mSeen = new Set([pid]);
          for (const id of prevIds) {
            if (!id || mSeen.has(id)) continue;
            mSeen.add(id);
            merged.push(id);
          }
          for (const id of incomingIds) {
            if (!id || mSeen.has(id)) continue;
            mSeen.add(id);
            merged.push(id);
          }
          nextIds = merged;
        }
      }

      const changed =
        nextIds.length !== prevIds.length ||
        nextIds.some((id, i) => prevIds[i] !== id);
      if (changed) {
        this.collections.ancestorsByPostId[pid] = nextIds;
        if (!silent) this.notifySlices(['reading']);
      }
      return { changed, ancestors: this.getAncestors(pid) };
    }

    _patchPostEverywhere(id, patchFn) {
      if (!id || typeof patchFn !== 'function') return;
      const sid = String(id);
      if (this.entities.posts[sid]) {
        this.entities.posts[sid] = patchFn(this.entities.posts[sid]);
      }
      if (this.postsById.has(sid)) {
        this.postsById.set(sid, patchFn(this.postsById.get(sid)));
      }
      if (this.detailPost?.id === sid) {
        this.detailPost = patchFn(this.detailPost);
      }
      for (const [k, list] of this.repliesById.entries()) {
        if (!Array.isArray(list) || !list.some((r) => r?.id === sid)) continue;
        const patched = list.map((r) => (r?.id === sid ? patchFn(r) : r));
        this.repliesById.set(k, patched);
        if (k === this.ui.selectedId) this.detailReplies = patched;
      }
      if (Array.isArray(this.detailReplies) && this.detailReplies.some((r) => r?.id === sid)) {
        this.detailReplies = this.detailReplies.map((r) => (r?.id === sid ? patchFn(r) : r));
      }
    }

    applyOptimisticLike(postId, liked, likes, ttlMs = 4500, likesLabel = null) {
      if (!postId) return null;
      const id = String(postId);
      const target = this.getPost(id) || this.findPostById(id);
      const existingPending = this.pending.likes[id];
      const prevLiked = existingPending ? existingPending.prevLiked : Boolean(target?.viewerState?.isLiked);
      const prevLikes = existingPending ? existingPending.prevLikes : Number(target?.metrics?.likes || 0);
      const prevLikesLabel = existingPending ? existingPending.prevLikesLabel : String(target?.metrics?.likesLabel || '');
      const nextLiked = Boolean(liked);
      const nextLikes = Math.max(0, Number(likes) || 0);
      let nextLabel = likesLabel !== null && likesLabel !== undefined ? String(likesLabel) : '';
      if (likesLabel === null || likesLabel === undefined) {
        const prevLabel = String(target?.metrics?.likesLabel || '').trim();
        if (prevLabel && !/^\d[\d,]*$/.test(prevLabel)) {
          nextLabel = prevLabel;
        } else {
          nextLabel = nextLikes > 0 ? String(nextLikes) : '';
        }
      }

      this.pending.likes[id] = {
        prevLiked,
        prevLikes,
        prevLikesLabel,
        liked: nextLiked,
        likes: nextLikes,
        likesLabel: nextLabel,
        expiresAt: Date.now() + ttlMs
      };

      this._patchPostEverywhere(id, (p) => this.applyPendingLikeToPost(p));
      this.notifySlices(['feed', 'reading']);
      return this.getPost(id) || this.findPostById(id);
    }

    reconcileLikeMutation(postId, { ok, liked, likes, likesLabel } = {}) {
      if (!postId) return { rolledBack: false };
      const id = String(postId);
      const lock = this.pending.likes[id];
      delete this.pending.likes[id];

      if (!ok) {
        if (!lock) return { rolledBack: false };
        this._patchPostEverywhere(id, (p) => ({
          ...p,
          viewerState: { ...p.viewerState, isLiked: lock.prevLiked },
          metrics: { ...p.metrics, likes: lock.prevLikes, likesLabel: lock.prevLikesLabel }
        }));
        this.notifySlices(['feed', 'reading']);
        return { rolledBack: true };
      }

      if (liked !== undefined || likes !== undefined || likesLabel !== undefined) {
        this._patchPostEverywhere(id, (p) => {
          const nextLiked = liked !== undefined ? Boolean(liked) : Boolean(p.viewerState?.isLiked);
          const nextLikes = likes !== undefined ? Math.max(0, Number(likes) || 0) : Number(p.metrics?.likes || 0);
          const nextLbl = likesLabel !== undefined ? String(likesLabel) : String(p.metrics?.likesLabel || '');
          return {
            ...p,
            viewerState: { ...p.viewerState, isLiked: nextLiked },
            metrics: { ...p.metrics, likes: nextLikes, likesLabel: nextLbl }
          };
        });
      }
      this.notifySlices(['feed', 'reading']);
      return { rolledBack: false };
    }

    applyOptimisticRepost(postId, reposted, reposts, ttlMs = 4500, repostsLabel = null) {
      if (!postId) return null;
      const id = String(postId);
      const target = this.getPost(id) || this.findPostById(id);
      const existingPending = this.pending.reposts[id];
      const prevReposted = existingPending ? existingPending.prevReposted : Boolean(target?.viewerState?.isReposted);
      const prevReposts = existingPending ? existingPending.prevReposts : Number(target?.metrics?.reposts || 0);
      const prevRepostsLabel = existingPending ? existingPending.prevRepostsLabel : String(target?.metrics?.repostsLabel || '');
      const nextReposted = Boolean(reposted);
      const nextReposts = Math.max(0, Number(reposts) || 0);
      let nextLabel = repostsLabel !== null && repostsLabel !== undefined ? String(repostsLabel) : '';
      if (repostsLabel === null || repostsLabel === undefined) {
        const prevLabel = String(target?.metrics?.repostsLabel || '').trim();
        if (prevLabel && !/^\d[\d,]*$/.test(prevLabel)) {
          nextLabel = prevLabel;
        } else {
          nextLabel = nextReposts > 0 ? String(nextReposts) : '';
        }
      }

      this.pending.reposts[id] = {
        prevReposted,
        prevReposts,
        prevRepostsLabel,
        reposted: nextReposted,
        reposts: nextReposts,
        repostsLabel: nextLabel,
        expiresAt: Date.now() + ttlMs
      };

      this._patchPostEverywhere(id, (p) => this.applyPendingRepostToPost(p));
      this.notifySlices(['feed', 'reading']);
      return this.getPost(id) || this.findPostById(id);
    }

    reconcileRepostMutation(postId, { ok, reposted, reposts, repostsLabel } = {}) {
      if (!postId) return { rolledBack: false };
      const id = String(postId);
      const lock = this.pending.reposts[id];
      delete this.pending.reposts[id];

      if (!ok) {
        if (!lock) return { rolledBack: false };
        this._patchPostEverywhere(id, (p) => ({
          ...p,
          viewerState: { ...p.viewerState, isReposted: lock.prevReposted },
          metrics: { ...p.metrics, reposts: lock.prevReposts, repostsLabel: lock.prevRepostsLabel }
        }));
        this.notifySlices(['feed', 'reading']);
        return { rolledBack: true };
      }

      if (reposted !== undefined || reposts !== undefined || repostsLabel !== undefined) {
        this._patchPostEverywhere(id, (p) => {
          const nextReposted = reposted !== undefined ? Boolean(reposted) : Boolean(p.viewerState?.isReposted);
          const nextReposts = reposts !== undefined ? Math.max(0, Number(reposts) || 0) : Number(p.metrics?.reposts || 0);
          const nextLbl = repostsLabel !== undefined ? String(repostsLabel) : String(p.metrics?.repostsLabel || '');
          return {
            ...p,
            viewerState: { ...p.viewerState, isReposted: nextReposted },
            metrics: { ...p.metrics, reposts: nextReposts, repostsLabel: nextLbl }
          };
        });
      }
      this.notifySlices(['feed', 'reading']);
      return { rolledBack: false };
    }

    _syncSavedFeedMembership(postId, shouldInclude, insertIndex = 0) {
      const id = String(postId || '');
      if (!id) return;
      if (!Array.isArray(this.collections.feedsByKey.saved)) {
        this.collections.feedsByKey.saved = [];
      }
      const next = this.collections.feedsByKey.saved.filter((itemId) => itemId !== id);
      if (shouldInclude) {
        const idx = Math.max(0, Math.min(Number(insertIndex) || 0, next.length));
        next.splice(idx, 0, id);
      }
      this.collections.feedsByKey.saved = next;
      if (Object.prototype.hasOwnProperty.call(this.feeds, 'saved')) {
        this.feeds.saved = next.slice();
      }
      if (this.getActiveFeedKey() === 'saved') {
        this.collections.feedIds = next.slice();
      }
    }

    applyOptimisticSave(postId, isSaved, ttlMs = 5000) {
      if (!postId) return null;
      const id = String(postId);
      const target = this.getPost(id) || this.findPostById(id);
      const existingPending = this.pending.saves[id];
      const savedList = Array.isArray(this.collections.feedsByKey.saved) ? this.collections.feedsByKey.saved : [];
      const curIdx = savedList.indexOf(id);
      const prevSaved = existingPending ? existingPending.prevSaved : Boolean(target?.viewerState?.isSaved);
      const prevInSavedFeed = existingPending ? existingPending.prevInSavedFeed : curIdx !== -1;
      const prevSavedIndex = existingPending ? existingPending.prevSavedIndex : curIdx;
      const nextSaved = Boolean(isSaved);

      this.pending.saves[id] = {
        prevSaved,
        prevInSavedFeed,
        prevSavedIndex,
        isSaved: nextSaved,
        expiresAt: Date.now() + ttlMs
      };

      this._patchPostEverywhere(id, (p) => this.applyPendingSaveToPost(p));
      this._syncSavedFeedMembership(id, nextSaved, 0);
      this.notifySlices(['feed', 'reading', 'chrome']);
      return this.getPost(id) || this.findPostById(id);
    }

    reconcileSaveMutation(postId, { ok, isSaved } = {}) {
      if (!postId) return { rolledBack: false };
      const id = String(postId);
      const lock = this.pending.saves[id];
      delete this.pending.saves[id];

      if (!ok) {
        if (!lock) return { rolledBack: false };
        this._patchPostEverywhere(id, (p) => ({
          ...p,
          viewerState: { ...p.viewerState, isSaved: lock.prevSaved }
        }));
        this._syncSavedFeedMembership(id, lock.prevInSavedFeed, lock.prevSavedIndex >= 0 ? lock.prevSavedIndex : 0);
        this.notifySlices(['feed', 'reading', 'chrome']);
        return { rolledBack: true };
      }

      if (isSaved !== undefined) {
        const finalSaved = Boolean(isSaved);
        this._patchPostEverywhere(id, (p) => ({
          ...p,
          viewerState: { ...p.viewerState, isSaved: finalSaved }
        }));
        this._syncSavedFeedMembership(id, finalSaved, 0);
        this.notifySlices(['feed', 'reading', 'chrome']);
      }
      return { rolledBack: false };
    }

    reconcileReplyMutation(parentId, realReplyPost, { ok } = {}) {
      if (!parentId) return { rolledBack: false };
      const pid = String(parentId);
      const tempIds = [];
      for (const [tempId, pendingItem] of Object.entries(this.pending.replies)) {
        if (pendingItem && pendingItem.parentId === pid) {
          tempIds.push(tempId);
        }
      }

      if (!ok) {
        for (const tid of tempIds) {
          delete this.pending.replies[tid];
        }
        const curIds = Array.isArray(this.collections.repliesByPostId[pid]) ? this.collections.repliesByPostId[pid] : [];
        const tempSet = new Set(tempIds);
        const filteredIds = curIds.filter((id) => !tempSet.has(id));
        const removed = curIds.length - filteredIds.length;
        if (removed > 0) {
          this.collections.repliesByPostId[pid] = filteredIds;
          const resolved = filteredIds.map((id) => this.resolvePost(id)).filter(Boolean);
          this.repliesById.set(pid, resolved);
          if (this.ui.selectedId === pid) this.detailReplies = resolved;
          this._patchPostEverywhere(pid, (p) => {
            const nextCount = Math.max(0, Number(p.metrics?.replies || 0) - removed);
            const rawLbl = String(p.metrics?.repliesLabel || '').trim();
            const nextLbl = !rawLbl || /^\d+$/.test(rawLbl) ? (nextCount > 0 ? String(nextCount) : '') : rawLbl;
            return { ...p, metrics: { ...p.metrics, replies: nextCount, repliesLabel: nextLbl } };
          });
        }
        this.notifySlices(['reading', 'feed']);
        return { rolledBack: Boolean(removed > 0 || tempIds.length > 0) };
      }

      if (realReplyPost && realReplyPost.id) {
        this.upsertEntities({ posts: [realReplyPost] });
        this.registerReplyIds([realReplyPost.id]);
        const curIds = Array.isArray(this.collections.repliesByPostId[pid]) ? this.collections.repliesByPostId[pid].slice() : [];
        if (tempIds.length) {
          const replaceIdx = curIds.indexOf(tempIds[0]);
          if (replaceIdx !== -1) curIds[replaceIdx] = realReplyPost.id;
          else if (!curIds.includes(realReplyPost.id)) curIds.push(realReplyPost.id);
          for (const tid of tempIds) delete this.pending.replies[tid];
        } else if (!curIds.includes(realReplyPost.id)) {
          curIds.push(realReplyPost.id);
        }
        this.collections.repliesByPostId[pid] = curIds;
        const resolved = curIds.map((id) => this.resolvePost(id)).filter(Boolean);
        this.repliesById.set(pid, resolved);
        if (this.ui.selectedId === pid) this.detailReplies = resolved;
        this.notifySlices(['reading']);
      }
      return { rolledBack: false };
    }

    markRead(id) {
      if (!id) return false;
      const strId = String(id);
      const had = this.readIds.has(strId);
      if (had) this.readIds.delete(strId);
      this.readIds.add(strId);
      while (this.readIds.size > MAX_READ_IDS) {
        const oldest = this.readIds.values().next();
        if (oldest.done) break;
        this.readIds.delete(oldest.value);
      }
      savePersistedReadIds(this.readIds);
      return !had;
    }

    markUnread(id) {
      if (!id) return false;
      const deleted = this.readIds.delete(String(id));
      if (deleted) savePersistedReadIds(this.readIds);
      return deleted;
    }

    clearUnlockedMedia() {
      const had = this.unlockedMediaKeys.size > 0;
      this.unlockedMediaKeys.clear();
      return had;
    }

    toggleSection(sectionId) {
      if (!sectionId) return false;
      if (this.collapsedSections.has(sectionId)) {
        this.collapsedSections.delete(sectionId);
        return false;
      }
      this.collapsedSections.add(sectionId);
      return true;
    }

    evictStaleEntities() {
      if (this._postOrder.size > MAX_POSTS_CACHE) {
        const protectedPosts = new Set();
        const protectId = (id) => {
          if (!id) return;
          protectedPosts.add(String(id));
          const ent = this.entities.posts[String(id)];
          if (ent?.quotedPostId) protectedPosts.add(String(ent.quotedPostId));
          if (ent?.repostedPostId) protectedPosts.add(String(ent.repostedPostId));
          if (ent?.replyToPostId) protectedPosts.add(String(ent.replyToPostId));
        };

        protectId(this.ui.selectedId);
        protectId(this.detailPost?.id);
        for (const aid of this.collections.ancestorsByPostId[this.ui.selectedId] || []) {
          protectId(aid);
        }
        for (const rid of this.collections.repliesByPostId[this.ui.selectedId] || []) {
          protectId(rid);
        }
        for (const list of Object.values(this.collections.feedsByKey || {})) {
          for (const fid of (list || []).slice(0, MAX_PROTECTED_FEED_HEAD)) {
            protectId(fid);
          }
        }
        for (const pid of Object.keys(this.pending.likes || {})) {
          protectId(pid);
        }
        for (const pid of Object.keys(this.pending.reposts || {})) {
          protectId(pid);
        }
        for (const [tid, item] of Object.entries(this.pending.replies || {})) {
          protectId(tid);
          if (item?.parentId) protectId(item.parentId);
        }

        const evictedIds = new Set();
        for (const id of Array.from(this._postOrder)) {
          if (this._postOrder.size <= MAX_POSTS_CACHE) break;
          if (protectedPosts.has(id)) continue;
          this._postOrder.delete(id);
          delete this.entities.posts[id];
          this.postsById.delete(id);
          evictedIds.add(id);
        }
        if (evictedIds.size) {
          for (const [fk, list] of Object.entries(this.collections.feedsByKey || {})) {
            if (Array.isArray(list) && list.length > MAX_PROTECTED_FEED_HEAD) {
              this.collections.feedsByKey[fk] = list.filter((id) => !evictedIds.has(id));
            }
          }
          for (const bk of FEED_KINDS) {
            const list = this.feeds[bk];
            if (Array.isArray(list) && list.length > MAX_PROTECTED_FEED_HEAD) {
              this.feeds[bk] = list.filter((id) => !evictedIds.has(id));
            }
          }
        }
      }

      if (this._dmMsgOrder.size > MAX_DM_MESSAGES_CACHE) {
        const protectedDm = new Set();
        if (this.dmActiveThreadId) {
          for (const mid of this.collections.dmMessageIdsByThreadId[this.dmActiveThreadId] || []) {
            protectedDm.add(String(mid));
          }
        }
        for (const list of Object.values(this.collections.dmMessageIdsByThreadId || {})) {
          if (!Array.isArray(list)) continue;
          for (const mid of list.slice(-MAX_PROTECTED_DM_TAIL)) {
            protectedDm.add(String(mid));
          }
        }
        for (const mid of Array.from(this._dmMsgOrder)) {
          if (this._dmMsgOrder.size <= MAX_DM_MESSAGES_CACHE) break;
          if (protectedDm.has(mid)) continue;
          this._dmMsgOrder.delete(mid);
          delete this.entities.dmMessages[mid];
        }
      }
    }

    ingestBatch(batch, options = {}) {
      const expectedVer = TCO.Schema?.SCHEMA_VERSION || '1.0';
      if (!batch || typeof batch !== 'object' || batch.schemaVersion !== expectedVer) {
        return { ok: false, changed: false, slices: [] };
      }

      const dirtySlices = new Set();
      const entities = batch.entities || {};
      const collections = batch.collections || {};

      if (entities.users || entities.posts) {
        const entRes = this.upsertEntities({ users: entities.users, posts: entities.posts }, { silent: true });
        if (entRes.changed) dirtySlices.add('feed');
        if (entRes.readingChanged) dirtySlices.add('reading');
        if (entRes.usersChanged || entRes.changed) dirtySlices.add('contacts');
      }

      const replyMap = collections.repliesByPostId || {};
      const pageInfoMap = collections.replyPageInfoByPostId || {};
      for (const [parentId, replyIds] of Object.entries(replyMap)) {
        if (!parentId || !Array.isArray(replyIds)) continue;
        const repRes = this.commitReplies(parentId, replyIds, {
          merge: options.mergeReplies !== false,
          pageInfo: pageInfoMap[parentId] || null,
          silent: true
        });
        if (repRes.changed) dirtySlices.add('reading');
      }
      for (const [parentId, pageInfo] of Object.entries(pageInfoMap)) {
        if (!parentId || Object.prototype.hasOwnProperty.call(replyMap, parentId)) continue;
        if (!pageInfo || typeof pageInfo !== 'object') continue;
        const repRes = this.commitReplies(parentId, [], {
          merge: true,
          pageInfo,
          silent: true
        });
        if (repRes.changed) dirtySlices.add('reading');
      }

      const ancestorMap = collections.ancestorsByPostId || {};
      for (const [postId, ancestorIds] of Object.entries(ancestorMap)) {
        if (!postId || !Array.isArray(ancestorIds) || !ancestorIds.length) continue;
        const ancRes = this.commitAncestors(postId, ancestorIds, {
          merge: true,
          silent: true
        });
        if (ancRes.changed) dirtySlices.add('reading');
      }

      if (options.commitFeed !== false) {
        const feedsMap = collections.feedsByKey || {};
        for (const [rawKey, ids] of Object.entries(feedsMap)) {
          if (!Array.isArray(ids) || !ids.length) continue;
          const fRes = this.commitFeed(ids, {
            append: options.append !== undefined ? Boolean(options.append) : true,
            feedKind: rawKey,
            silent: true
          });
          if (fRes.changed) {
            dirtySlices.add('feed');
            dirtySlices.add('chrome');
            dirtySlices.add('contacts');
          }
        }
      }

      const hasDmThreads = Boolean(entities.dmThreads && Object.keys(entities.dmThreads).length);
      const hasDmMsgs = Boolean(collections.dmMessageIdsByThreadId && Object.keys(collections.dmMessageIdsByThreadId).length);
      const dmPageInfoMap = collections.dmPageInfoByThreadId || {};
      const hasDmPageInfo = Boolean(Object.keys(dmPageInfoMap).length);
      if (hasDmThreads || hasDmMsgs || options.activeThreadId) {
        const messagesByThreadId = Object.create(null);
        for (const [tid, idList] of Object.entries(collections.dmMessageIdsByThreadId || {})) {
          if (!tid || !Array.isArray(idList)) continue;
          messagesByThreadId[tid] = idList
            .map((mid) => entities.dmMessages?.[mid])
            .filter(Boolean);
        }
        const dmRes = this.upsertDmData({
          threads: hasDmThreads ? Object.values(entities.dmThreads) : undefined,
          messagesByThreadId: Object.keys(messagesByThreadId).length ? messagesByThreadId : undefined,
          activeThreadId: options.activeThreadId,
          preferPrepend: Boolean(options.preferPrepend),
          silent: true
        });
        if (dmRes.changed) dirtySlices.add('dm');
      }
      if (hasDmPageInfo) {
        for (const [tid, info] of Object.entries(dmPageInfoMap)) {
          if (!tid || !info || typeof info !== 'object') continue;
          const pRes = this.commitDmPageInfo(tid, info, { silent: true, source: batch.source || '' });
          if (pRes.changed) dirtySlices.add('dm');
        }
      }

      this.evictStaleEntities();

      const slices = Array.from(dirtySlices);
      if (slices.length) {
        this.notifySlices(slices);
      }
      return { ok: true, changed: slices.length > 0, slices };
    }

    exportStandardJson() {
      const base = TCO.Schema?.createStandardBatch
        ? TCO.Schema.createStandardBatch('store-export', normalizeFeedKey(this.activeFeedKind))
        : {
            schemaVersion: '1.0',
            source: 'store-export',
            feedKey: normalizeFeedKey(this.activeFeedKind),
            capturedAt: Date.now(),
            entities: { users: {}, posts: {}, dmThreads: {}, dmMessages: {} },
            collections: { feedsByKey: {}, repliesByPostId: {}, ancestorsByPostId: {}, replyPageInfoByPostId: {}, dmMessageIdsByThreadId: {}, dmPageInfoByThreadId: {} }
          };

      const cloneJson = (obj) => JSON.parse(JSON.stringify(obj));
      base.entities.users = cloneJson(this.entities.users || {});
      base.entities.posts = cloneJson(this.entities.posts || {});
      base.entities.dmThreads = cloneJson(this.entities.dmThreads || {});
      base.entities.dmMessages = cloneJson(this.entities.dmMessages || {});
      base.collections.feedsByKey = cloneJson(this.collections.feedsByKey || {});
      base.collections.repliesByPostId = cloneJson(this.collections.repliesByPostId || {});
      base.collections.ancestorsByPostId = cloneJson(this.collections.ancestorsByPostId || {});
      base.collections.replyPageInfoByPostId = cloneJson(this.collections.replyPageInfoByPostId || {});
      base.collections.dmMessageIdsByThreadId = cloneJson(this.collections.dmMessageIdsByThreadId || {});
      base.collections.dmPageInfoByThreadId = cloneJson(this.collections.dmPageInfoByThreadId || {});
      return base;
    }

    getPost(id) {
      if (!id) return null;
      const sid = String(id);
      const found = this.entities.posts[sid] || this.postsById.get(sid) || (this.detailPost?.id === sid ? this.detailPost : null);
      return found ? this.resolvePost(found) : null;
    }

    getFeedPosts(feedKey = null) {
      const normKey = feedKey ? normalizeFeedKey(feedKey) : this.getActiveFeedKey();
      const ids = Array.isArray(this.collections.feedsByKey[normKey])
        ? this.collections.feedsByKey[normKey]
        : [];
      return ids
        .filter((id) => !this.knownReplyIds.has(id))
        .map((id) => this.getPost(id))
        .filter(Boolean);
    }

    getReplies(parentId) {
      if (!parentId) return [];
      const pid = String(parentId);
      const normIds = this.collections.repliesByPostId[pid];
      if (Array.isArray(normIds)) {
        return normIds.map((id) => this.resolvePost(id)).filter(Boolean);
      }
      return (this.repliesById.get(pid) || []).map((r) => this.resolvePost(r)).filter(Boolean);
    }

    getAncestors(postId) {
      if (!postId) return [];
      const pid = String(postId);
      const ancIds = this.collections.ancestorsByPostId?.[pid];
      if (Array.isArray(ancIds) && ancIds.length) {
        return ancIds
          .filter((id) => id && String(id) !== pid)
          .map((id) => this.resolvePost(id))
          .filter(Boolean);
      }
      const post = this.entities.posts[pid] || this.postsById.get(pid) || null;
      const replyRef = String(post?.replyToPostId || post?.thread?.replyToPostId || '').trim();
      if (!replyRef || replyRef === pid) return [];
      let parent = this.entities.posts[replyRef] || this.postsById.get(replyRef) || null;
      if (!parent) {
        for (const cand of Object.values(this.entities.posts)) {
          if (cand && cand.pk && String(cand.pk) === replyRef && cand.id !== pid) {
            parent = cand;
            break;
          }
        }
      }
      const resolved = parent ? this.resolvePost(parent) : null;
      return resolved ? [resolved] : [];
    }

    getSelectedPost() {
      return this.getPost(this.ui.selectedId);
    }

    findPostById(id) {
      if (!id) return null;
      const sid = String(id);
      const ent = this.entities.posts[sid];
      if (ent) return this.resolvePost(ent);
      const direct = this.postsById.get(sid);
      if (direct) return this.resolvePost(direct);
      if (this.detailPost && this.detailPost.id === sid) return this.resolvePost(this.detailPost);
      const inDetail = this.detailReplies.find((r) => r && r.id === sid);
      if (inDetail) return this.resolvePost(inDetail);
      for (const list of this.repliesById.values()) {
        const hit = list?.find?.((r) => r && r.id === sid);
        if (hit) return this.resolvePost(hit);
      }
      return null;
    }

    getFolderFeedIds(folderId) {
      const rawFolder = String(folderId || '').trim().toLowerCase();
      const normKey = normalizeFeedKey(folderId);
      if (
        folderId &&
        folderId !== '__all__' &&
        CANONICAL_FEED_KEYS.has(normKey) &&
        (rawFolder === 'home' || rawFolder === 'foryou' || CANONICAL_FEED_KEYS.has(rawFolder))
      ) {
        const bucket = Array.isArray(this.collections.feedsByKey[normKey]) ? this.collections.feedsByKey[normKey] : [];
        return bucket.filter((id) => !this.knownReplyIds.has(id) && Boolean(this.entities.posts[id] || this.postsById.has(id)));
      }
      const seen = new Set();
      const combined = [];
      for (const list of Object.values(this.collections.feedsByKey || {})) {
        for (const id of list || []) {
          if (!seen.has(id) && !this.knownReplyIds.has(id) && (this.entities.posts[id] || this.postsById.has(id))) {
            seen.add(id);
            combined.push(id);
          }
        }
      }
      for (const id of this.postsById.keys()) {
        if (this.knownReplyIds.has(id)) continue;
        if (!seen.has(id)) {
          seen.add(id);
          combined.push(id);
        }
      }
      combined.sort((a, b) => {
        const pa = this.entities.posts[a] || this.postsById.get(a);
        const pb = this.entities.posts[b] || this.postsById.get(b);
        return (pb?.timestamp || 0) - (pa?.timestamp || 0);
      });
      return combined;
    }

    registerReplyIds(ids) {
      let removed = false;
      for (const rawId of ids || []) {
        const id = rawId ? String(rawId) : '';
        if (!id) continue;
        if (this.knownReplyIds.has(id)) this.knownReplyIds.delete(id);
        this.knownReplyIds.add(id);
        if (this.postsById.delete(id)) removed = true;
        for (const list of Object.values(this.collections.feedsByKey || {})) {
          if (!Array.isArray(list)) continue;
          const idx = list.indexOf(id);
          if (idx !== -1) {
            list.splice(idx, 1);
            removed = true;
          }
        }
        for (const kind of FEED_KINDS) {
          const list = this.feeds[kind];
          if (!list) continue;
          const idx = list.indexOf(id);
          if (idx !== -1) {
            list.splice(idx, 1);
            removed = true;
          }
        }
      }
      while (this.knownReplyIds.size > MAX_KNOWN_REPLY_IDS) {
        const oldest = this.knownReplyIds.values().next();
        if (oldest.done) break;
        this.knownReplyIds.delete(oldest.value);
      }
      return removed;
    }

    mergeDetailReplies(mainId, incoming) {
      const list = (incoming || []).filter((r) => r && r.id);
      if (list.length) {
        this.upsertEntities({ posts: list });
      }
      const res = this.commitReplies(mainId, list.map((r) => r.id), { merge: true });
      return { replies: res.replies, changed: res.changed };
    }

    ingestFeed(feedKind, posts) {
      const kind = Object.prototype.hasOwnProperty.call(this.feeds, feedKind) ? feedKind : 'for_you';
      const valid = [];
      let addedCount = 0;

      for (const post of posts || []) {
        if (!post || !post.id) continue;
        if (!this.postsById.has(post.id) && !this.knownReplyIds.has(post.id)) {
          addedCount += 1;
        }
        if (!this.knownReplyIds.has(post.id)) {
          valid.push(post);
        }
      }

      const entRes = this.upsertEntities({ posts: valid });
      const feedRes = this.commitFeed(valid.map((p) => p.id), { append: true, feedKind: kind });

      return {
        feedKind: kind,
        changed: Boolean(entRes.changed || feedRes.changed),
        readingChanged: Boolean(entRes.readingChanged),
        addedCount
      };
    }

    getAllCachedPosts() {
      return this.getFolderFeedIds('__all__')
        .map((id) => this.getPost(id))
        .filter(Boolean);
    }

    subscribe(sliceOrFn, maybeListener) {
      if (typeof sliceOrFn === 'string' && typeof maybeListener === 'function') {
        const set = this._sliceListeners[sliceOrFn];
        if (!set) return () => {};
        set.add(maybeListener);
        this._listenerLastRev.set(maybeListener, this._sliceRevs[sliceOrFn] || 0);
        return () => {
          set.delete(maybeListener);
        };
      }
      if (typeof sliceOrFn !== 'function') return () => {};
      this._listeners.add(sliceOrFn);
      return () => {
        this._listeners.delete(sliceOrFn);
      };
    }

    notify(dirtySet) {
      const dirty = dirtySet instanceof Set
        ? dirtySet
        : new Set(Array.isArray(dirtySet) ? dirtySet : (dirtySet ? [dirtySet] : []));
      for (const fn of this._listeners) {
        try {
          fn(dirty, this);
        } catch (_) {}
      }
    }
  }

  Store.normalizeFeedKey = normalizeFeedKey;
  Store.getActive = () => activeStore;
  Store.getActiveFeedKey = () => (activeStore ? activeStore.getActiveFeedKey() : 'for_you');
  Store.setActiveFeedKey = (feedKey, opts) => (activeStore ? activeStore.setActiveFeedKey(feedKey, opts) : 'for_you');
  Store.getPost = (id) => (activeStore ? activeStore.getPost(id) : null);
  Store.getFeedPosts = (feedKey) => (activeStore ? activeStore.getFeedPosts(feedKey) : []);
  Store.ingestBatch = (batch, opts) => (
    activeStore ? activeStore.ingestBatch(batch, opts) : queueEarlyOp('ingestBatch', [batch, opts])
  );
  Store.exportStandardJson = () => (
    activeStore ? activeStore.exportStandardJson() : null
  );
  Store.upsertEntities = (payload) => (
    activeStore ? activeStore.upsertEntities(payload) : queueEarlyOp('upsertEntities', [payload])
  );
  Store.upsertDmData = (payload) => (
    activeStore ? activeStore.upsertDmData(payload) : queueEarlyOp('upsertDmData', [payload])
  );
  Store.getDmThreads = () => (activeStore ? activeStore.getDmThreads() : []);
  Store.getDmMessages = (threadId) => (activeStore ? activeStore.getDmMessages(threadId) : []);
  Store.removeDmMessage = (threadId, msgId, opts) => (activeStore ? activeStore.removeDmMessage(threadId, msgId, opts) : false);
  Store.getDmUnreadCount = () => (activeStore ? activeStore.getDmUnreadCount() : 0);
  Store.markDmThreadRead = (threadId) => (activeStore ? activeStore.markDmThreadRead(threadId) : false);
  Store.commitFeed = (orderedIds, opts) => (
    activeStore ? activeStore.commitFeed(orderedIds, opts) : queueEarlyOp('commitFeed', [orderedIds, opts])
  );
  Store.commitReplies = (parentId, orderedReplyIds, opts) => (
    activeStore ? activeStore.commitReplies(parentId, orderedReplyIds, opts) : queueEarlyOp('commitReplies', [parentId, orderedReplyIds, opts])
  );
  Store.applyOptimisticLike = (postId, liked, likes, ttlMs, likesLabel) => (
    activeStore ? activeStore.applyOptimisticLike(postId, liked, likes, ttlMs, likesLabel) : null
  );
  Store.reconcileLikeMutation = (postId, result) => (
    activeStore ? activeStore.reconcileLikeMutation(postId, result) : { rolledBack: false }
  );
  Store.applyOptimisticRepost = (postId, reposted, reposts, ttlMs, repostsLabel) => (
    activeStore ? activeStore.applyOptimisticRepost(postId, reposted, reposts, ttlMs, repostsLabel) : null
  );
  Store.reconcileRepostMutation = (postId, result) => (
    activeStore ? activeStore.reconcileRepostMutation(postId, result) : { rolledBack: false }
  );
  Store.applyOptimisticSave = (postId, isSaved, ttlMs) => (
    activeStore ? activeStore.applyOptimisticSave(postId, isSaved, ttlMs) : null
  );
  Store.reconcileSaveMutation = (postId, result) => (
    activeStore ? activeStore.reconcileSaveMutation(postId, result) : { rolledBack: false }
  );
  Store.reconcileReplyMutation = (parentId, realReplyPost, result) => (
    activeStore ? activeStore.reconcileReplyMutation(parentId, realReplyPost, result) : { rolledBack: false }
  );
  Store.getReplyPageInfo = (postId) => (
    activeStore ? activeStore.getReplyPageInfo(postId) : null
  );
  Store.setReplyPageLoading = (postId, loadingMore) => (
    activeStore ? activeStore.setReplyPageLoading(postId, loadingMore) : undefined
  );
  Store.subscribe = (sliceOrFn, listener) => (
    activeStore ? activeStore.subscribe(sliceOrFn, listener) : () => {}
  );

  TCO.Store = Store;
})();

} catch (__tcoModErr) {
  try { window.__tcoDiag && window.__tcoDiag.report("app/core/store.js", __tcoModErr); } catch (__tcoE) {}
}

/* ===== app/core/view-registry.js ===== */
try {
(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});

  const modules = new Map();

  // Standard ViewModule shape:
  // {
  //   id: string,
  //   ingest?(snap, ctx): void,
  //   getStatusSummary?(ctx): { items: number, unread: number, updating?: boolean },
  //   renderList(ctx, el): void,
  //   renderReading(ctx, el): void,
  //   actions: { [act: string]: (ctx, el, e) => void },
  //   onKeydown?(e, ctx): boolean | void,
  //   onLeave?(ctx): void
  // }

  function register(mod) {
    if (!mod || typeof mod.id !== 'string' || !mod.id) {
      throw new Error('TCO.ViewRegistry.register requires a module with a non-empty string id');
    }
    modules.set(mod.id, mod);
    return mod;
  }

  function get(id) {
    return modules.get(id) || null;
  }

  function all() {
    return Array.from(modules.values());
  }

  function findActionOwner(act, preferredViewId) {
    if (!act) return null;
    if (preferredViewId) {
      const preferred = modules.get(preferredViewId);
      if (preferred?.actions && typeof preferred.actions[act] === 'function') {
        return { id: preferred.id, view: preferred, handler: preferred.actions[act] };
      }
    }
    for (const mod of modules.values()) {
      if (mod?.actions && typeof mod.actions[act] === 'function') {
        return { id: mod.id, view: mod, handler: mod.actions[act] };
      }
    }
    return null;
  }

  function findActionHandler(act, preferredViewId) {
    const owner = findActionOwner(act, preferredViewId);
    return owner ? owner.handler : null;
  }

  TCO.ViewRegistry = {
    register,
    get,
    all,
    findActionHandler,
    findActionOwner
  };
})();

} catch (__tcoModErr) {
  try { window.__tcoDiag && window.__tcoDiag.report("app/core/view-registry.js", __tcoModErr); } catch (__tcoE) {}
}

/* ===== app/extractors/dom-utils.js ===== */
try {
(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});
  const ROOT_ID = '#tco-app-root';

  const postNodeIndex = new Map();
  const actionIndex = new Map();
  const expandBtnIndex = actionIndex;
  const videoNodeIndex = new Map();
  const sidebarNodeIndex = new Map();
  const dmThreadIndex = new Map();
  const dmRowIndex = new Map();

  const BLOCK_ELEMS = new Set([
    'DIV', 'P', 'BR', 'LI', 'SECTION', 'ARTICLE', 'BLOCKQUOTE',
    'H1', 'H2', 'H3', 'H4', 'H5', 'H6'
  ]);

  const NOISE_ARIA = /^(Like|Unlike|Comment|Reply|Repost|Remove repost|Share|Save|Unsave|Bookmark|More|Audio|Mute|Unmute|Translate|See translation|See original|See more|View activity|讚|取消讚|留言|回覆|轉發|分享|儲存|已儲存|取消儲存|收藏|更多|翻譯|查看翻譯|顯示原文|顯示更多|查看動態)/i;
  const NOISE_LABEL = /^(Translate|翻譯|查看翻譯|顯示原文|儲存|已儲存|取消儲存|收藏|讚|留言|回覆|轉發|分享|更多|Audio is muted|已靜音|Follow|追蹤|Following|追蹤中|AI\s*內容|AI\s*info|\d+\s*\/\s*\d+|View activity|查看動態|Top|Recent|Most recent|熱門|最新)$/i;
  const EXPAND_REPLY_PAT = /^(顯示回覆|顯示更多回覆|查看回覆|顯示\s*\d+\s*則回覆|查看其他.*回覆|View replies|View more replies|Show replies|View \d+ more repl|Show \d+ more repl)/i;
  const MAIN_COL_PAT = /^(為你推薦|追蹤中|首頁|已讚好|說讚的內容|已儲存|For you|Following|Home|Liked|Saved)$/i;
  const SIDEBAR_PATS = {
    trending: /^(最新趨勢話題|趨勢話題|熱門話題|Trending( now| topics)?)$/i,
    suggested: /^(追蹤建議|推薦追蹤|Suggested for you|Suggestions for you|Follow suggestions|Who to follow)$/i
  };
  const TOPIC_COUNT_PAT = /^[\d,.]+\s*(萬|千|K|M)?\s*(則貼文|篇貼文|posts?)$/i;
  const FOLLOW_PAT = /^(追蹤|Follow|追蹤中|Following|已追蹤|已要求|Requested)$/i;
  const FOLLOWING_PAT = /^(追蹤中|Following|已追蹤|已要求|Requested)$/i;
  const FOLLOWERS_PAT = /(位粉絲|粉絲|followers?)$/i;
  const DM_TIME_PAT = /^(\d+\s*[smhdwy]|剛剛|現在|Just now|Yesterday|昨天|\d+\s*(秒|分鐘|小時|天|週|個月|年))$/i;
  const DM_CHROME_PAT = /^(Go to original message|More options|Add a reaction|React|Reply|Forward|Unsend|More|Send|Like|Audio|Mute|Unmute|前往原始訊息|更多選項|新增表情符號|回覆|轉寄|收回|更多|傳送|讚)$/i;

  const isForeign = (el) => Boolean(el && el.closest(ROOT_ID));
  const ownedBy = (node, host) => node.closest('[data-pressable-container="true"]') === host;

  function controlLabel(el) {
    const aria = el.getAttribute('aria-label');
    if (aria) return aria.trim();
    const svg = el.querySelector('svg');
    if (!svg) return '';
    return (svg.getAttribute('aria-label') || svg.querySelector('title')?.textContent || '').trim();
  }

  function plainTextNoSvg(el) {
    let acc = '';
    const visit = (n) => {
      if (n.nodeType === Node.TEXT_NODE) {
        acc += n.nodeValue || '';
        return;
      }
      if (n.nodeType !== Node.ELEMENT_NODE) return;
      const tag = n.tagName.toUpperCase();
      if (tag === 'SVG' || tag === 'STYLE' || tag === 'SCRIPT') return;
      if (n !== el && n.getAttribute('data-pressable-container') === 'true') return;
      for (const child of n.childNodes) visit(child);
    };
    visit(el);
    return acc.trim();
  }

  function extractCount(btn) {
    const text = plainTextNoSvg(btn);
    const m = text.match(/[\d,.]+\s*[KkMm萬千]?/);
    return m ? m[0].replace(/\s+/g, '') : '';
  }

  function walkVisibleText(root, skipFn) {
    let out = '';
    const walk = (n) => {
      if (n.nodeType === Node.TEXT_NODE) {
        out += n.nodeValue || '';
        return;
      }
      if (n.nodeType !== Node.ELEMENT_NODE) return;
      if (n !== root && skipFn && skipFn(n)) return;
      const tag = n.tagName.toUpperCase();
      if (tag === 'SVG' || tag === 'STYLE' || tag === 'SCRIPT' || tag === 'VIDEO' || tag === 'AUDIO') return;
      if (tag === 'BR') {
        out += '\n';
        return;
      }
      const block = BLOCK_ELEMS.has(tag);
      if (block && out && !out.endsWith('\n')) out += '\n';
      for (const c of n.childNodes) walk(c);
      if (block && out && !out.endsWith('\n')) out += '\n';
    };
    walk(root);
    return out;
  }

  function mostlyOverlaps(a, b) {
    if (!a || !b || !a.width || !a.height || !b.width || !b.height) return false;
    const x = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
    const y = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
    const minArea = Math.min(a.width * a.height, b.width * b.height);
    return minArea > 0 && (x * y) / minArea > 0.65;
  }

  function isOnScreen(el) {
    if (!el || !document.contains(el) || el.closest('[hidden]')) return false;
    if (el.offsetParent === null && getComputedStyle(el).position !== 'fixed') return false;
    const r = el.getBoundingClientRect();
    return r.width >= 100 && r.height >= 20;
  }

  const MAX_CACHE_ENTRIES = 500;

  function enforceCacheCap(map, max = MAX_CACHE_ENTRIES) {
    while (map.size > max) {
      const first = map.keys().next();
      if (first.done) break;
      map.delete(first.value);
    }
  }

  function pruneNodeMap(map) {
    for (const [key, node] of map.entries()) {
      if (!node || !(node instanceof Node) || !node.isConnected) {
        map.delete(key);
      }
    }
    enforceCacheCap(map);
  }

  function pruneCaches() {
    pruneNodeMap(postNodeIndex);
    pruneNodeMap(actionIndex);
    pruneNodeMap(dmThreadIndex);
    pruneNodeMap(dmRowIndex);

    for (const [key, ref] of videoNodeIndex.entries()) {
      const videoAlive = Boolean(ref?.video?.isConnected);
      const containerAlive = Boolean(ref?.container?.isConnected);
      const postAlive = Boolean(ref?.postId && postNodeIndex.has(ref.postId));
      if (!videoAlive && !containerAlive && !postAlive) {
        videoNodeIndex.delete(key);
      }
    }
    enforceCacheCap(videoNodeIndex);

    for (const [key, ref] of sidebarNodeIndex.entries()) {
      const openAlive = Boolean(ref?.openEl?.isConnected);
      const followAlive = Boolean(ref?.followEl?.isConnected);
      if (!openAlive && !followAlive) {
        sidebarNodeIndex.delete(key);
      }
    }
    enforceCacheCap(sidebarNodeIndex);
  }

  function safeParseUrl(rawUrl, baseOrigin = location.origin) {
    if (!rawUrl || typeof rawUrl !== 'string') return null;
    try {
      return new URL(rawUrl, baseOrigin);
    } catch (_) {
      return null;
    }
  }

  TCO.ExtractUtils = {
    ROOT_ID,
    postNodeIndex,
    actionIndex,
    expandBtnIndex,
    videoNodeIndex,
    sidebarNodeIndex,
    dmThreadIndex,
    dmRowIndex,
    BLOCK_ELEMS,
    NOISE_ARIA,
    NOISE_LABEL,
    EXPAND_REPLY_PAT,
    MAIN_COL_PAT,
    SIDEBAR_PATS,
    TOPIC_COUNT_PAT,
    FOLLOW_PAT,
    FOLLOWING_PAT,
    FOLLOWERS_PAT,
    DM_TIME_PAT,
    DM_CHROME_PAT,
    isForeign,
    ownedBy,
    controlLabel,
    plainTextNoSvg,
    extractCount,
    walkVisibleText,
    mostlyOverlaps,
    isOnScreen,
    pruneCaches,
    safeParseUrl
  };
})();

} catch (__tcoModErr) {
  try { window.__tcoDiag && window.__tcoDiag.report("app/extractors/dom-utils.js", __tcoModErr); } catch (__tcoE) {}
}

/* ===== app/extractors/feed-adapter.js ===== */
try {
(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});
  const U = TCO.ExtractUtils;

  const {
    postNodeIndex,
    expandBtnIndex,
    videoNodeIndex,
    sidebarNodeIndex,
    isForeign,
    ownedBy,
    controlLabel,
    plainTextNoSvg,
    extractCount
  } = U;

  const FEED_KINDS = new Set(['for_you', 'following', 'liked', 'saved']);
  const MAX_API_DETAIL_CACHE = 100;
  const API_DETAIL_TTL_MS = 60000;
  const PENDING_FEED_TTL_MS = 5000;
  const escapeRegex = (s) => String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  function normalizeFeedKey(key) {
    if (typeof TCO.Store?.normalizeFeedKey === 'function') {
      return TCO.Store.normalizeFeedKey(key);
    }
    const k = String(key || '').trim().toLowerCase();
    if (!k || k === 'home' || k === 'for_you' || k === 'foryou') return 'for_you';
    return k;
  }

  let pendingFeedTarget = null;
  let navSeq = 0;

  function getPendingFeedTarget() {
    if (!pendingFeedTarget) return null;
    if (Date.now() - pendingFeedTarget.ts > PENDING_FEED_TTL_MS) {
      pendingFeedTarget = null;
      return null;
    }
    return { key: pendingFeedTarget.key, ts: pendingFeedTarget.ts };
  }

  function clearPendingFeedTarget(key = '') {
    if (!pendingFeedTarget) return;
    if (!key || normalizeFeedKey(key) === pendingFeedTarget.key) {
      pendingFeedTarget = null;
    }
  }
  const apiDetailRepliesCache = new Map();
  const apiMediaPkByCode = new Map();
  const apiCodeByMediaPk = new Map();
  const apiFetchInFlight = new Map();
  const permalinkHydrateTs = new Map();
  const POST_DETAIL_PATH_RE = /^(?:\/@([^/]+))?\/(?:post|t)\/([A-Za-z0-9_-]+)(?:\/(?!(?:activity|likes|reposts|quotes)(?:\/|$)).*)?$/i;

  const DEFAULT_SAVE_QUERY = {
    friendlyName: 'useBarcelonaSaveMutationSaveMutation',
    docId: '29589152237370538',
    variables: { entry_point: 'feed_ufi', module: 'ig_text_feed_timeline' },
    idKey: 'media_id'
  };
  const DEFAULT_UNSAVE_QUERY = {
    friendlyName: 'useBarcelonaSaveMutationUnsaveMutation',
    docId: '29002350549447790',
    variables: { module: 'ig_text_feed_timeline' },
    idKey: 'media_id'
  };

  const relaySessionCache = {
    lsd: null,
    fbDtsg: null,
    postDetailQuery: null,
    replyPageQuery: null,
    likeQuery: null,
    unlikeQuery: null,
    repostQuery: null,
    unrepostQuery: null,
    saveQuery: null,
    unsaveQuery: null
  };

  function getBaseOrigin() {
    if (typeof window !== 'undefined' && window.location && /^https?:$/i.test(window.location.protocol)) {
      return window.location.origin;
    }
    if (typeof location !== 'undefined' && location && /^https?:$/i.test(location.protocol)) {
      return location.origin;
    }
    return 'https://www.threads.com';
  }

  function setBoundedMap(map, key, val, limit = 800) {
    if (!key) return;
    if (map.has(key)) map.delete(key);
    map.set(key, val);
    while (map.size > limit) {
      const oldest = map.keys().next();
      if (oldest.done) break;
      map.delete(oldest.value);
    }
  }

  function findCursorKey(vars) {
    if (!vars || typeof vars !== 'object') return '';
    for (const k of ['after', 'cursor', 'end_cursor', 'paging_cursor']) {
      if (Object.prototype.hasOwnProperty.call(vars, k)) return k;
    }
    return '';
  }

  function findPostDetailIdKey(vars) {
    if (!vars || typeof vars !== 'object') return '';
    for (const k of ['postID', 'postId', 'post_id', 'mediaID', 'mediaId', 'media_id', 'target_post_id', 'id', 'code']) {
      if (Object.prototype.hasOwnProperty.call(vars, k)) return k;
    }
    return '';
  }

  function findLikeIdKey(vars) {
    if (!vars || typeof vars !== 'object') return 'mediaID';
    for (const k of ['mediaID', 'mediaId', 'media_id', 'post_id', 'postId']) {
      if (Object.prototype.hasOwnProperty.call(vars, k)) return k;
    }
    return 'mediaID';
  }

  function getReplyQueryPriority(friendlyName) {
    const name = String(friendlyName || '');
    if (/BarcelonaPostPageDirectRepliesRefetchQuery/i.test(name)) return 3;
    if (/BarcelonaPostPageDownwardQuery/i.test(name)) return 2;
    return 1;
  }

  function updateRelaySessionCache(meta) {
    if (!meta || typeof meta !== 'object') return;
    if (meta.lsd) relaySessionCache.lsd = String(meta.lsd);
    if (meta.fbDtsg) relaySessionCache.fbDtsg = String(meta.fbDtsg);
    if (
      meta.friendlyName &&
      /BarcelonaPostPageDirectRepliesRefetchQuery|BarcelonaPostPageDownwardQuery|PostPage|Replies|Thread/i.test(meta.friendlyName) &&
      meta.docId &&
      meta.variables &&
      typeof meta.variables === 'object'
    ) {
      const detailIdKey = findPostDetailIdKey(meta.variables);
      if (detailIdKey) {
        relaySessionCache.postDetailQuery = {
          friendlyName: String(meta.friendlyName),
          docId: String(meta.docId),
          variables: meta.variables,
          idKey: detailIdKey
        };
      }
      if (/BarcelonaPostPageDirectRepliesRefetchQuery|BarcelonaPostPageDownwardQuery|PostPage.*Refetchable|Replies|Thread/i.test(meta.friendlyName)) {
        const explicitCursorKey = findCursorKey(meta.variables);
        const cursorKey = explicitCursorKey || 'after';
        const idKey = detailIdKey || 'postID';
        const nextPriority = getReplyQueryPriority(meta.friendlyName);
        const prev = relaySessionCache.replyPageQuery;
        const prevPriority = prev ? getReplyQueryPriority(prev.friendlyName) : 0;
        const shouldReplace =
          !prev ||
          nextPriority > prevPriority ||
          (nextPriority === prevPriority && (Boolean(explicitCursorKey) || !prev.hasExplicitCursor));
        if (shouldReplace) {
          relaySessionCache.replyPageQuery = {
            friendlyName: String(meta.friendlyName),
            docId: String(meta.docId),
            variables: meta.variables,
            cursorKey,
            idKey,
            hasExplicitCursor: Boolean(explicitCursorKey)
          };
        }
      }
    }
    if (meta.ok !== false && meta.friendlyName && meta.docId) {
      if (/UnlikeMutation/i.test(meta.friendlyName)) {
        relaySessionCache.unlikeQuery = {
          friendlyName: String(meta.friendlyName),
          docId: String(meta.docId),
          variables: meta.variables && typeof meta.variables === 'object' ? meta.variables : {},
          idKey: findLikeIdKey(meta.variables)
        };
      } else if (/LikeMutation/i.test(meta.friendlyName)) {
        relaySessionCache.likeQuery = {
          friendlyName: String(meta.friendlyName),
          docId: String(meta.docId),
          variables: meta.variables && typeof meta.variables === 'object' ? meta.variables : {},
          idKey: findLikeIdKey(meta.variables)
        };
      } else if (/RemoveRepostMutation|UnrepostMutation/i.test(meta.friendlyName)) {
        relaySessionCache.unrepostQuery = {
          friendlyName: String(meta.friendlyName),
          docId: String(meta.docId),
          variables: meta.variables && typeof meta.variables === 'object' ? meta.variables : {},
          idKey: findLikeIdKey(meta.variables)
        };
      } else if (/RepostMutation/i.test(meta.friendlyName)) {
        relaySessionCache.repostQuery = {
          friendlyName: String(meta.friendlyName),
          docId: String(meta.docId),
          variables: meta.variables && typeof meta.variables === 'object' ? meta.variables : {},
          idKey: findLikeIdKey(meta.variables)
        };
      } else if (/UnsaveMutation/i.test(meta.friendlyName)) {
        relaySessionCache.unsaveQuery = {
          friendlyName: String(meta.friendlyName),
          docId: String(meta.docId),
          variables: meta.variables && typeof meta.variables === 'object' ? meta.variables : {},
          idKey: findLikeIdKey(meta.variables)
        };
      } else if (/SaveMutation/i.test(meta.friendlyName)) {
        relaySessionCache.saveQuery = {
          friendlyName: String(meta.friendlyName),
          docId: String(meta.docId),
          variables: meta.variables && typeof meta.variables === 'object' ? meta.variables : {},
          idKey: findLikeIdKey(meta.variables)
        };
      }
    }
  }

  function ensureRelayTokens() {
    if (relaySessionCache.lsd && relaySessionCache.fbDtsg) return;
    if (typeof document === 'undefined') return;
    try {
      if (!relaySessionCache.fbDtsg) {
        const dtsgInput = document.querySelector?.('input[name="fb_dtsg"]');
        if (dtsgInput?.value) relaySessionCache.fbDtsg = String(dtsgInput.value);
      }
      const scripts = document.querySelectorAll?.('script[type="application/json"], script:not([src])') || [];
      for (const sc of scripts) {
        const raw = sc?.textContent || '';
        if (!raw) continue;
        if (!relaySessionCache.lsd) {
          const mLsd = raw.match(/"LSD"\s*,\s*\[\]\s*,\s*\{\s*"token"\s*:\s*"([^"]+)"/) ||
            raw.match(/"lsd"\s*:\s*"([^"]+)"/);
          if (mLsd?.[1]) relaySessionCache.lsd = String(mLsd[1]);
        }
        if (!relaySessionCache.fbDtsg) {
          const mDtsg = raw.match(/"DTSGInitialData"\s*,\s*\[\]\s*,\s*\{\s*"token"\s*:\s*"([^"]+)"/) ||
            raw.match(/"DTSGInitData"\s*,\s*\[\]\s*,\s*\{\s*"token"\s*:\s*"([^"]+)"/) ||
            raw.match(/"fb_dtsg"\s*:\s*"([^"]+)"/);
          if (mDtsg?.[1]) relaySessionCache.fbDtsg = String(mDtsg[1]);
        }
        if (relaySessionCache.lsd && relaySessionCache.fbDtsg) break;
      }
    } catch (_) {}
  }

  const FEED_ROUTES = {
    for_you: {
      path: '/',
      pathPat: /^\/(for_you\/?)?$/i,
      labelPat: /^(Home|For you|首頁|為你推薦)/i
    },
    following: {
      path: '/following',
      pathPat: /^\/following\/?$/i,
      labelPat: /^(Following|追蹤中)/i
    },
    liked: {
      path: '/liked',
      pathPat: /^\/liked\/?$/i,
      labelPat: /^(Liked|已讚好|說讚的內容|已按讚)/i
    },
    saved: {
      path: '/saved',
      pathPat: /^\/saved\/?$/i,
      labelPat: /^(Saved|已儲存|已收藏|珍藏)/i
    }
  };

  function getPageFeedKind() {
    const p = location.pathname || '/';
    if (/^\/messages(\/|$)/i.test(p)) return 'dm';
    if (POST_DETAIL_PATH_RE.test(p)) return 'detail';
    if (/^\/following\/?$/i.test(p)) return 'following';
    if (/^\/liked\/?$/i.test(p)) return 'liked';
    if (/^\/saved\/?$/i.test(p)) return 'saved';
    if (p === '/' || /^\/for_you\/?$/i.test(p)) return 'for_you';
    if (!/^https?:$/i.test(location.protocol)) return 'for_you';
    return 'other';
  }

  function isOnHomeFeed() {
    return FEED_KINDS.has(getPageFeedKind());
  }

  function getPostDetailInfo(pathname = location.pathname) {
    const m = String(pathname || '').match(POST_DETAIL_PATH_RE);
    return m ? { detailAuthor: m[1] || '', detailId: m[2] } : null;
  }

  function getPostDetailId() {
    return getPostDetailInfo()?.detailId || null;
  }

  function findPostNodeById(postId) {
    if (!postId || typeof document === 'undefined') return null;
    const cached = postNodeIndex.get(postId);
    if (cached && document.contains(cached)) return cached;
    const strictRe = new RegExp('(?:/@[^/]+)?/(?:post|t)/' + escapeRegex(postId) + '(?:/(?!(?:activity|likes|reposts|quotes)(?:/|$|\\?|#))[^?#]*)?(?:$|\\?|#)', 'i');
    for (const a of document.querySelectorAll('a[href*="/post/"], a[href*="/t/"]')) {
      if (isForeign(a) || a.closest('[hidden]')) continue;
      if (!strictRe.test(a.getAttribute('href') || '')) continue;
      const host = a.closest('[data-pressable-container="true"]');
      if (host && !isForeign(host)) {
        postNodeIndex.set(postId, host);
        return host;
      }
    }
    return null;
  }

  function readActions(container) {
    const out = {
      likesLabel: '',
      repliesLabel: '',
      repostsLabel: '',
      sharesLabel: '',
      isLiked: false,
      likeBtn: null,
      replyBtn: null,
      repostBtn: null,
      shareBtn: null
    };
    if (!container) return out;
    const btns = Array.from(container.querySelectorAll('button, [role="button"]')).filter((b) => ownedBy(b, container));
    for (const b of btns) {
      const lbl = controlLabel(b);
      if (!lbl) continue;
      const num = extractCount(b);
      if (/^(Like|Unlike|讚|取消讚|喜歡|收回讚)/i.test(lbl)) {
        out.likeBtn = b;
        out.likesLabel = num;
        out.isLiked = /^(Unlike|取消讚|收回讚)/i.test(lbl);
      } else if (/^(Comment|Reply|留言|回覆)/i.test(lbl)) {
        out.replyBtn = b;
        out.repliesLabel = num;
      } else if (/^(Repost|Remove repost|轉發|移除轉發)/i.test(lbl)) {
        out.repostBtn = b;
        out.repostsLabel = num;
      } else if (/^(Share|分享)/i.test(lbl)) {
        out.shareBtn = b;
        out.sharesLabel = num;
      }
    }
    return out;
  }

  function readFeedOrDetailSnapshot() {
    const feedKind = getPageFeedKind();
    const detailId = getPostDetailId();
    const store = TCO.Store?.getActive?.() || null;

    if (detailId) {
      let mainPost = store?.getPost?.(detailId) || null;
      if (!mainPost) {
        ensurePermalinkHydrated(detailId);
        mainPost = store?.getPost?.(detailId) || null;
      }
      const replies = store?.getReplies?.(detailId) || [];
      return {
        schemaVersion: TCO.Schema.SCHEMA_VERSION,
        pageType: mainPost ? 'detail' : 'detail-loading',
        feedKind,
        detailId,
        mainPost,
        replies,
        sidebar: { trending: store?.sidebarTrending || [], suggested: store?.sidebarSuggested || [] }
      };
    }

    const targetFeedKind = FEED_KINDS.has(feedKind)
      ? feedKind
      : (store?.getActiveFeedKey?.() || 'for_you');
    const posts = store?.getFeedPosts?.(targetFeedKind) || [];
    return {
      schemaVersion: TCO.Schema.SCHEMA_VERSION,
      pageType: 'feed',
      feedKind,
      posts,
      sidebar: { trending: store?.sidebarTrending || [], suggested: store?.sidebarSuggested || [] }
    };
  }

  function indexBatchPostPks(batch) {
    const posts = batch?.entities?.posts || {};
    for (const post of Object.values(posts)) {
      if (!post?.id || !post?.pk) continue;
      setBoundedMap(apiMediaPkByCode, post.id, post.pk, 800);
      setBoundedMap(apiCodeByMediaPk, post.pk, post.id, 800);
    }
  }

  function cacheDetailRepliesFromBatch(batch, detailId) {
    if (!detailId || !batch) return null;
    const replyIds = batch.collections?.repliesByPostId?.[detailId] || [];
    const ancIds = batch.collections?.ancestorsByPostId?.[detailId] || [];
    const mainPost = batch.entities?.posts?.[detailId] || null;
    const replies = replyIds.map((rid) => batch.entities?.posts?.[rid]).filter(Boolean);
    const ancestors = ancIds.map((aid) => batch.entities?.posts?.[aid]).filter(Boolean);
    const pageInfo = batch.collections?.replyPageInfoByPostId?.[detailId] || null;

    if (mainPost || replies.length > 0 || ancestors.length > 0 || pageInfo) {
      const prev = apiDetailRepliesCache.get(detailId);
      const mergedMap = new Map();
      for (const r of prev?.replies || []) {
        if (r?.id) mergedMap.set(r.id, r);
      }
      for (const r of replies) {
        if (r?.id) mergedMap.set(r.id, r);
      }
      const mergedReplies = Array.from(mergedMap.values());

      const ancMap = new Map();
      for (const a of prev?.ancestors || []) {
        if (a?.id) ancMap.set(a.id, a);
      }
      for (const a of ancestors) {
        if (a?.id) ancMap.set(a.id, a);
      }
      const mergedAncestors = Array.from(ancMap.values());

      const entry = {
        mainPost: mainPost || prev?.mainPost || null,
        replies: mergedReplies,
        ancestors: mergedAncestors,
        pageInfo: pageInfo || prev?.pageInfo || null,
        fetchedAt: Date.now()
      };
      setBoundedMap(apiDetailRepliesCache, detailId, entry, MAX_API_DETAIL_CACHE);
      return entry;
    }
    return null;
  }

  function ingestParsedBatch(batch, { commitFeed = true, append = true, detailId = '' } = {}) {
    if (!batch || !batch.entities) return 0;
    const count =
      Object.keys(batch.entities.posts || {}).length +
      Object.keys(batch.entities.users || {}).length;
    const hasPageInfo = Object.keys(batch.collections?.replyPageInfoByPostId || {}).length > 0;
    if (!count && !hasPageInfo) return 0;

    indexBatchPostPks(batch);
    if (detailId) {
      cacheDetailRepliesFromBatch(batch, detailId);
    }
    TCO.Store?.ingestBatch?.(batch, { commitFeed, append });
    return count;
  }

  function extractSjsScriptsFromHtml(html) {
    const texts = [];
    if (!html || typeof html !== 'string') return texts;
    const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
    let m;
    while ((m = re.exec(html)) !== null) {
      const attrs = m[1] || '';
      if (!/type\s*=\s*["']application\/json["']/i.test(attrs)) continue;
      if (m[2]) texts.push(m[2]);
    }
    return texts;
  }

  let likedHtmlInFlight = null;

  function fetchLikedFeedFromHtml() {
    if (likedHtmlInFlight) return likedHtmlInFlight;
    if (typeof fetch !== 'function') return Promise.resolve({ ok: false });

    const likedUrl = `${getBaseOrigin()}/liked`;
    const task = fetch(likedUrl, {
      credentials: 'include',
      headers: { Accept: 'text/html,application/xhtml+xml' }
    })
      .then((resp) => {
        const finalUrl = String(resp?.url || '');
        if (/\/login(?:\/|\?|$)/i.test(finalUrl) || !resp || !resp.ok) {
          return { ok: false };
        }
        return resp.text().then((html) => {
          const blocks = extractSjsScriptsFromHtml(html);
          let firstCommit = true;
          let totalLiked = 0;
          for (const raw of blocks) {
            if (!raw) continue;
            if (
              raw.includes('BarcelonaRightPanel') ||
              raw.includes('BarcelonaLoggedOutRelatedPosts') ||
              raw.includes('SuggestedUsers')
            ) {
              continue;
            }
            try {
              const json = JSON.parse(raw);
              const batch = TCO.RelayParser?.normalizeRelayPayload?.(
                json,
                { source: 'liked_sjs', friendlyName: 'BarcelonaLikedPageViewerQuery' },
                { feedKey: 'liked', pathname: '/liked', source: 'liked_sjs' }
              );
              const likedLen = batch?.collections?.feedsByKey?.liked?.length || 0;
              if (likedLen > 0) {
                ingestParsedBatch(batch, { commitFeed: true, append: !firstCommit });
                firstCommit = false;
                totalLiked += likedLen;
              }
            } catch (_) {}
          }
          if (totalLiked > 0) {
            TCO.Runtime?.resync?.();
            return { ok: true, count: totalLiked };
          }
          return { ok: false, count: 0 };
        });
      })
      .catch(() => ({ ok: false }))
      .finally(() => {
        likedHtmlInFlight = null;
      });

    likedHtmlInFlight = task;
    return task;
  }

  let savedHtmlInFlight = null;
  let savedFallbackTimer = null;

  const SAVED_SCRIPT_INCLUDE_RE = /(BarcelonaSaved|SavedPageViewer|SavedPosts|saved_posts|saved_media|xdt_api__v1__feed__saved|saved_posts_connection|saved_media_connection)/i;
  const SAVED_SCRIPT_STRONG_RE = /(saved_posts|saved_media|xdt_api__v1__feed__saved)/i;
  const SAVED_SCRIPT_EXCLUDE_RE = /(BarcelonaRightPanel|BarcelonaLoggedOutRelatedPosts|SuggestedUsers|BarcelonaFeedQuery|BarcelonaForYou|FollowingFeed|BarcelonaLiked)/i;

  function isSavedScriptBlock(raw) {
    if (!raw || typeof raw !== 'string') return false;
    if (!SAVED_SCRIPT_INCLUDE_RE.test(raw)) return false;
    if (SAVED_SCRIPT_EXCLUDE_RE.test(raw) && !SAVED_SCRIPT_STRONG_RE.test(raw)) {
      return false;
    }
    return true;
  }

  function fetchSavedFeedFromHtml() {
    if (savedHtmlInFlight) return savedHtmlInFlight;
    if (typeof fetch !== 'function') return Promise.resolve({ ok: false });

    const savedUrl = `${getBaseOrigin()}/saved`;
    const task = fetch(savedUrl, {
      credentials: 'include',
      cache: 'no-store',
      headers: { Accept: 'text/html,application/xhtml+xml' }
    })
      .then((resp) => {
        const finalUrl = String(resp?.url || '');
        if (/\/login(?:\/|\?|$)/i.test(finalUrl) || !resp || !resp.ok) {
          return { ok: false };
        }
        return resp.text().then((html) => {
          const blocks = extractSjsScriptsFromHtml(html);
          let firstCommit = true;
          let totalSaved = 0;
          for (const raw of blocks) {
            if (!isSavedScriptBlock(raw)) continue;
            try {
              const json = JSON.parse(raw);
              const batch = TCO.RelayParser?.normalizeRelayPayload?.(
                json,
                { source: 'saved_sjs', friendlyName: 'BarcelonaSavedPageViewerQuery' },
                { feedKey: 'saved', pathname: '/saved', source: 'saved_sjs' }
              );
              const savedLen = batch?.collections?.feedsByKey?.saved?.length || 0;
              if (savedLen > 0) {
                ingestParsedBatch(batch, { commitFeed: true, append: !firstCommit });
                firstCommit = false;
                totalSaved += savedLen;
              }
            } catch (_) {}
          }
          if (totalSaved > 0) {
            TCO.Runtime?.resync?.();
            return { ok: true, count: totalSaved };
          }
          return { ok: false, count: 0 };
        });
      })
      .catch(() => ({ ok: false }))
      .finally(() => {
        savedHtmlInFlight = null;
      });

    savedHtmlInFlight = task;
    return task;
  }

  function scanCurrentPageSavedScripts() {
    if (!/^\/saved(\/|$)/i.test(location.pathname || '')) return 0;
    if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return 0;
    let firstCommit = true;
    let totalSaved = 0;
    const scripts = document.querySelectorAll('script[type="application/json"]');
    for (const el of scripts) {
      const raw = el?.textContent || '';
      if (!raw || raw.length < 40) continue;
      if (!isSavedScriptBlock(raw)) continue;
      try {
        const json = JSON.parse(raw);
        const batch = TCO.RelayParser?.normalizeRelayPayload?.(
          json,
          { source: 'saved_sjs', friendlyName: 'BarcelonaSavedPageViewerQuery' },
          { feedKey: 'saved', pathname: '/saved', source: 'saved_sjs' }
        );
        const savedLen = batch?.collections?.feedsByKey?.saved?.length || 0;
        if (savedLen > 0) {
          ingestParsedBatch(batch, { commitFeed: true, append: !firstCommit });
          firstCommit = false;
          totalSaved += savedLen;
        }
      } catch (_) {}
    }
    if (totalSaved > 0) {
      TCO.Runtime?.resync?.();
    }
    return totalSaved;
  }

  function ensureSavedFeedHydrated({ delayMs = 0 } = {}) {
    const getSavedCount = () => TCO.Store?.getActive?.()?.getFeedPosts?.('saved')?.length || 0;
    if (getSavedCount() > 0) {
      return Promise.resolve({ ok: true, count: getSavedCount(), cached: true });
    }
    const runCheck = () => {
      if (getSavedCount() > 0) {
        return Promise.resolve({ ok: true, count: getSavedCount(), cached: true });
      }
      const fromDom = scanCurrentPageSavedScripts();
      if (fromDom > 0 || getSavedCount() > 0) {
        return Promise.resolve({ ok: true, count: fromDom || getSavedCount() });
      }
      return fetchSavedFeedFromHtml();
    };
    if (delayMs > 0 && typeof setTimeout === 'function') {
      if (savedFallbackTimer) {
        clearTimeout(savedFallbackTimer);
        savedFallbackTimer = null;
      }
      savedFallbackTimer = setTimeout(() => {
        savedFallbackTimer = null;
        if (getSavedCount() > 0) return;
        const store = TCO.Store?.getActive?.() || null;
        const isSavedRoute = /^\/saved(\/|$)/i.test(location.pathname || '');
        const activeKey = store?.getActiveFeedKey?.() || '';
        const pendingMatch = pendingFeedTarget?.key === 'saved' && (Date.now() - pendingFeedTarget.ts <= PENDING_FEED_TTL_MS);
        if (isSavedRoute || activeKey === 'saved' || pendingMatch) {
          runCheck().catch(() => {});
        }
      }, delayMs);
      return Promise.resolve({ ok: true, scheduled: true });
    }
    return runCheck();
  }

  function extractPreloaderQueryFromHtml(html, blocks) {
    if (typeof html === 'string' && html) {
      if (!relaySessionCache.lsd) {
        const lsdMatch =
          html.match(/\["LSD"\s*,\s*\[\]\s*,\s*\{\s*"token"\s*:\s*"([^"]+)"/) ||
          html.match(/"LSD"[^}]{0,120}"token"\s*:\s*"([^"]+)"/);
        if (lsdMatch?.[1]) relaySessionCache.lsd = String(lsdMatch[1]);
      }
      if (!relaySessionCache.fbDtsg) {
        const dtsgMatch =
          html.match(/\["DTSGInitialData"\s*,\s*\[\]\s*,\s*\{\s*"token"\s*:\s*"([^"]+)"/) ||
          html.match(/"DTSGInitialData"[^}]{0,120}"token"\s*:\s*"([^"]+)"/);
        if (dtsgMatch?.[1]) relaySessionCache.fbDtsg = String(dtsgMatch[1]);
      }
    }

    const scriptBlocks = Array.isArray(blocks) ? blocks : extractSjsScriptsFromHtml(html);
    if (!scriptBlocks.length) return null;

    let bestCandidate = null;
    const matchQueryName = (s) => {
      if (typeof s !== 'string') return '';
      if (s.includes('BarcelonaPostPageDirectRepliesRefetchQuery')) return 'BarcelonaPostPageDirectRepliesRefetchQuery';
      if (s.includes('BarcelonaPostPageDownwardQuery')) return 'BarcelonaPostPageDownwardQuery';
      return '';
    };

    for (const raw of scriptBlocks) {
      if (!raw || typeof raw !== 'string') continue;
      if (
        !raw.includes('BarcelonaPostPageDirectRepliesRefetchQuery') &&
        !raw.includes('BarcelonaPostPageDownwardQuery')
      ) {
        continue;
      }
      if (!raw.includes('queryID') && !raw.includes('doc_id') && !raw.includes('docId') && !raw.includes('variables')) {
        continue;
      }
      let json;
      try {
        json = JSON.parse(raw);
      } catch (_) {
        continue;
      }

      const visited = new WeakSet();
      const stack = [{ node: json, hintName: '' }];
      let steps = 0;
      const MAX_STEPS = 20000;

      while (stack.length && steps < MAX_STEPS) {
        steps++;
        const { node, hintName } = stack.pop();
        if (!node || typeof node !== 'object' || visited.has(node)) continue;
        visited.add(node);

        let localHint = hintName;
        if (Array.isArray(node)) {
          let tupleName = '';
          let tupleDocId = '';
          let tupleVars = null;
          for (const item of node) {
            if (typeof item === 'string') {
              const qn = matchQueryName(item);
              if (qn) tupleName = qn;
              else if (!tupleDocId && /^\d{6,}$/.test(item)) tupleDocId = item;
            } else if (item && typeof item === 'object' && !Array.isArray(item)) {
              const objName = matchQueryName(item.queryName || item.friendlyName || item.name || item.preloadID || '');
              const objDoc = String(item.queryID || item.doc_id || item.docId || '').trim();
              const objVars = item.variables && typeof item.variables === 'object' && !Array.isArray(item.variables) ? item.variables : null;
              if ((objName || tupleName || localHint) && objDoc && objVars) {
                const friendlyName = objName || tupleName || localHint;
                const priority = getReplyQueryPriority(friendlyName);
                if (!bestCandidate || priority > bestCandidate.priority) {
                  bestCandidate = { friendlyName, docId: objDoc, variables: objVars, priority };
                }
              } else if (!tupleVars && (findPostDetailIdKey(item) || findCursorKey(item) || Object.prototype.hasOwnProperty.call(item, 'first'))) {
                tupleVars = item;
              }
            }
          }
          if ((tupleName || localHint) && tupleDocId && tupleVars) {
            const friendlyName = tupleName || localHint;
            const priority = getReplyQueryPriority(friendlyName);
            if (!bestCandidate || priority > bestCandidate.priority) {
              bestCandidate = { friendlyName, docId: tupleDocId, variables: tupleVars, priority };
            }
          }
          if (tupleName) localHint = tupleName;
          for (let i = node.length - 1; i >= 0; i--) {
            const child = node[i];
            if (child && typeof child === 'object' && !visited.has(child)) {
              stack.push({ node: child, hintName: localHint });
            }
          }
          continue;
        }

        const directName =
          matchQueryName(node.queryName) ||
          matchQueryName(node.friendlyName) ||
          matchQueryName(node.name) ||
          matchQueryName(node.preloadID) ||
          matchQueryName(node.actorID);
        if (directName) localHint = directName;

        const docId = String(node.queryID || node.doc_id || node.docId || '').trim();
        const vars = node.variables && typeof node.variables === 'object' && !Array.isArray(node.variables) ? node.variables : null;
        if (localHint && docId && vars) {
          const priority = getReplyQueryPriority(localHint);
          if (!bestCandidate || priority > bestCandidate.priority) {
            bestCandidate = { friendlyName: localHint, docId, variables: vars, priority };
          }
        }

        const vals = Object.values(node);
        for (let i = vals.length - 1; i >= 0; i--) {
          const child = vals[i];
          if (child && typeof child === 'object' && !visited.has(child)) {
            stack.push({ node: child, hintName: localHint });
          }
        }
      }
    }

    if (bestCandidate) {
      const prev = relaySessionCache.replyPageQuery;
      const prevPriority = prev ? getReplyQueryPriority(prev.friendlyName) : 0;
      if (!prev || bestCandidate.priority > prevPriority) {
        const explicitCursorKey = findCursorKey(bestCandidate.variables);
        relaySessionCache.replyPageQuery = {
          friendlyName: bestCandidate.friendlyName,
          docId: bestCandidate.docId,
          variables: bestCandidate.variables,
          cursorKey: explicitCursorKey || 'after',
          idKey: findPostDetailIdKey(bestCandidate.variables) || 'postID',
          hasExplicitCursor: Boolean(explicitCursorKey)
        };
      }
    }
    return bestCandidate;
  }

  function buildCleanPostUrl(rawUrl, fallbackAuthor, postId) {
    const origin = getBaseOrigin();
    const m = String(rawUrl || '').match(/(?:\/@([^/]+))?\/(?:post|t)\/([A-Za-z0-9_-]+)/i);
    const author = m?.[1] || fallbackAuthor || '';
    const id = m?.[2] || postId || '';
    if (author && id) return `${origin}/@${author}/post/${id}`;
    if (id) return `${origin}/post/${id}`;
    if (rawUrl) {
      const parsed = U.safeParseUrl(rawUrl, origin);
      if (parsed) {
        const cleanedPath = parsed.pathname.replace(/\/(activity|likes|reposts|quotes)(?:\/.*)?$/i, '');
        return `${parsed.origin}${cleanedPath}`;
      }
    }
    return '';
  }

  function ensurePermalinkHydrated(detailId) {
    const id = String(detailId || '').trim();
    if (!id) return false;
    const store = TCO.Store?.getActive?.() || null;
    if (store?.getPost?.(id)) return true;

    if (typeof document !== 'undefined' && TCO.RelayParser?.normalizeRelayPayload) {
      const scripts = document.querySelectorAll('script[type="application/json"]');
      for (const s of scripts) {
        const raw = s.textContent || '';
        if (!raw) continue;
        if (
          raw.includes('BarcelonaRightPanel') ||
          raw.includes('BarcelonaLoggedOutRelatedPosts') ||
          raw.includes('SuggestedUsers') ||
          raw.includes('SearchTypeaheadNullstate')
        ) {
          continue;
        }
        const mentionsId = raw.includes(id);
        const isUpwardQuery = raw.includes('BarcelonaPostPageUpwardQuery');
        const isTargetQuery =
          raw.includes('BarcelonaPostPageTargetQuery') ||
          raw.includes('BarcelonaPostPageDownwardQuery') ||
          isUpwardQuery;
        if (!mentionsId && !isTargetQuery) continue;
        try {
          const json = JSON.parse(raw);
          const batch = TCO.RelayParser.normalizeRelayPayload(
            json,
            { source: 'permalink_dom', targetPostId: id },
            {
              targetPostId: id,
              focalPostId: id,
              isUpward: isUpwardQuery,
              isPermalink: true,
              pathname: typeof location !== 'undefined' ? location.pathname : ''
            }
          );
          ingestParsedBatch(batch, { commitFeed: false, detailId: id });
        } catch (_) {}
      }
    }

    if (store?.getPost?.(id)) return true;

    const now = Date.now();
    const lastAttempt = permalinkHydrateTs.get(id) || 0;
    if (now - lastAttempt < 8000 || apiFetchInFlight.has(id)) return false;
    setBoundedMap(permalinkHydrateTs, id, now, 100);

    const url = typeof location !== 'undefined' && /^https?:$/i.test(location.protocol)
      ? location.href
      : `${getBaseOrigin()}/post/${id}`;
    fetchPostDetailReplies({ id, url })
      .then((res) => {
        if (res?.ok) TCO.Runtime?.resync?.();
      })
      .catch(() => {});
    return false;
  }

  function fetchPostDetailReplies(post, opts = {}) {
    const id = post?.id;
    if (!id) return Promise.resolve({ ok: false, reason: 'missing-id' });

    const cached = apiDetailRepliesCache.get(id);
    if (!opts.refresh && cached && cached.replies.length > 0 && (Date.now() - cached.fetchedAt) < API_DETAIL_TTL_MS) {
      const batch = TCO.Schema.createStandardBatch('cache', null);
      if (cached.mainPost?.id) batch.entities.posts[cached.mainPost.id] = cached.mainPost;
      for (const r of cached.replies) {
        if (r?.id) batch.entities.posts[r.id] = r;
      }
      for (const a of cached.ancestors || []) {
        if (a?.id) batch.entities.posts[a.id] = a;
      }
      batch.collections.repliesByPostId[id] = cached.replies.map((r) => r.id);
      if (cached.ancestors?.length) {
        batch.collections.ancestorsByPostId[id] = cached.ancestors.map((a) => a.id).filter(Boolean);
      }
      if (cached.pageInfo) batch.collections.replyPageInfoByPostId[id] = cached.pageInfo;
      TCO.Store?.ingestBatch?.(batch, { commitFeed: false });
      return Promise.resolve({
        ok: true,
        mainPost: cached.mainPost,
        replies: cached.replies,
        ancestors: cached.ancestors || [],
        fromCache: true
      });
    }

    if (apiFetchInFlight.has(id)) {
      return apiFetchInFlight.get(id);
    }

    const postUrl = buildCleanPostUrl(post.url, post.author?.username, id);
    if (!postUrl || typeof fetch !== 'function') {
      return Promise.resolve({ ok: false, reason: 'unavailable' });
    }

    const pk = String(post?.pk || TCO.Store?.getPost?.(id)?.pk || '');
    const opAuthor = String(post?.author?.username || '');
    const reqMeta = { source: 'permalink_sjs', targetPostId: id, targetPostPk: pk, opAuthor };

    const tryDetailGraphqlFallback = () => {
      const dq = relaySessionCache.postDetailQuery || relaySessionCache.replyPageQuery;
      if (!dq || !dq.docId || !relaySessionCache.lsd || typeof fetch !== 'function' || typeof URLSearchParams !== 'function') {
        return Promise.resolve(false);
      }
      try {
        const nextVars = JSON.parse(JSON.stringify(dq.variables || {}));
        const idKey = dq.idKey || findPostDetailIdKey(nextVars);
        if (!idKey) return Promise.resolve(false);
        nextVars[idKey] = pk || id;
        for (const ck of ['after', 'cursor', 'end_cursor', 'paging_cursor']) {
          if (Object.prototype.hasOwnProperty.call(nextVars, ck)) {
            nextVars[ck] = null;
          }
        }
        const body = new URLSearchParams();
        body.set('lsd', relaySessionCache.lsd);
        if (relaySessionCache.fbDtsg) body.set('fb_dtsg', relaySessionCache.fbDtsg);
        body.set('doc_id', dq.docId);
        body.set('fb_api_req_friendly_name', dq.friendlyName);
        body.set('variables', JSON.stringify(nextVars));

        return fetch(`${getBaseOrigin()}/api/graphql`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: body.toString()
        })
          .then((resp) => {
            const finalUrl = String(resp?.url || '');
            if (/\/login(?:\/|\?|$)/i.test(finalUrl)) return { sessionExpired: true };
            if (!resp || !resp.ok) return { ok: false };
            return resp.text().then((raw) => {
              const cleaned = String(raw || '').replace(/^\s*for\s*\(\s*;\s*;\s*\)\s*;\s*/, '').trim();
              if (!cleaned) return { ok: false };
              const json = JSON.parse(cleaned);
              const batch = TCO.RelayParser?.normalizeRelayPayload?.(json, reqMeta, {
                focalPostId: id,
                targetPostId: id,
                targetPostPk: pk,
                opAuthor,
                detailOnly: true,
                source: 'permalink_sjs'
              });
              if (batch) ingestParsedBatch(batch, { commitFeed: false, detailId: id });
              return { ok: true };
            });
          })
          .catch(() => ({ ok: false }));
      } catch (_) {
        return Promise.resolve({ ok: false });
      }
    };

    const task = fetch(postUrl, {
      credentials: 'include',
      headers: { Accept: 'text/html,application/xhtml+xml' }
    })
      .then((resp) => {
        const status = Number(resp?.status || 0);
        const finalUrl = String(resp?.url || '');
        if (/\/login(?:\/|\?|$)/i.test(finalUrl)) {
          return { ok: false, reason: 'session_expired' };
        }
        if (!resp || !resp.ok) {
          console.debug('[TCO][replies]', { postId: id, status, matchedScripts: 0, extractedReplies: 0 });
          return { ok: false, reason: 'no_replies_found' };
        }
        return resp.text().then((html) => {
          const blocks = extractSjsScriptsFromHtml(html);
          extractPreloaderQueryFromHtml(html, blocks);
          let matchedScripts = 0;
          for (const raw of blocks) {
            if (!raw) continue;
            if (
              raw.includes('BarcelonaRightPanel') ||
              raw.includes('BarcelonaLoggedOutRelatedPosts') ||
              raw.includes('SuggestedUsers')
            ) {
              continue;
            }
            const isUpward = raw.includes('BarcelonaPostPageUpwardQuery');
            if (isUpward) {
              const hasUpwardPayload =
                raw.includes(id) ||
                (pk && raw.includes(pk)) ||
                raw.includes('containing_thread') ||
                raw.includes('thread_items') ||
                (raw.includes('edges') && raw.includes('media'));
              if (!hasUpwardPayload) continue;
            } else if (
              !raw.includes('BarcelonaPostPageDownwardQuery') &&
              !raw.includes('BarcelonaPostPageTargetQuery') &&
              !raw.includes('direct_replies') &&
              !raw.includes('reply_threads') &&
              !raw.includes('containing_thread') &&
              !raw.includes('thread_items') &&
              !raw.includes(id) &&
              !(pk && raw.includes(pk))
            ) {
              continue;
            }
            matchedScripts++;
            try {
              const json = JSON.parse(raw);
              const batch = TCO.RelayParser?.normalizeRelayPayload?.(json, reqMeta, {
                focalPostId: id,
                targetPostId: id,
                targetPostPk: pk,
                opAuthor,
                isUpward,
                detailOnly: true,
                source: 'permalink_sjs'
              });
              if (batch) {
                ingestParsedBatch(batch, { commitFeed: false, detailId: id });
              }
            } catch (_) {}
          }

          const hit = apiDetailRepliesCache.get(id);
          const store = TCO.Store?.getActive?.() || null;
          const storeAncestors = store?.getAncestors?.(id) || [];
          const resolvedPost = store?.getPost?.(id) || null;
          if (hit && hit.replies.length > 0) {
            return { ok: true, mainPost: hit.mainPost, replies: hit.replies, ancestors: storeAncestors };
          }
          if (opts.forAncestors && (storeAncestors.length > 0 || hit?.mainPost || resolvedPost?.content?.repostedPost)) {
            return {
              ok: true,
              mainPost: hit?.mainPost || resolvedPost,
              replies: hit?.replies || [],
              ancestors: storeAncestors
            };
          }

          return Promise.resolve(tryDetailGraphqlFallback()).then((fbRes) => {
            if (fbRes?.sessionExpired) {
              return { ok: false, reason: 'session_expired' };
            }
            const finalHit = apiDetailRepliesCache.get(id);
            const extractedReplies = finalHit?.replies?.length || 0;
            if (extractedReplies > 0) {
              return { ok: true, mainPost: finalHit.mainPost, replies: finalHit.replies };
            }
            console.debug('[TCO][replies]', { postId: id, status, matchedScripts, extractedReplies: 0 });
            return { ok: false, reason: 'no_replies_found' };
          });
        });
      })
      .catch((err) => {
        console.warn('[TCO] fetchPostDetailReplies failed:', err);
        console.debug('[TCO][replies]', { postId: id, status: 0, matchedScripts: 0, extractedReplies: 0 });
        return { ok: false, reason: 'no_replies_found' };
      })
      .finally(() => {
        apiFetchInFlight.delete(id);
      });

    apiFetchInFlight.set(id, task);
    return task;
  }

  const contextHydrateTs = new Map();

  function hydratePostContext(post) {
    const id = post?.id;
    if (!id) return Promise.resolve({ ok: false });
    const store = TCO.Store?.getActive?.() || null;

    const existingAnc = store?.getAncestors?.(id) || [];
    const replyRef = String(post.replyToPostId || post.thread?.replyToPostId || '').trim();
    const replyAuthor = String(post.replyToAuthor || post.thread?.replyToAuthor || '').trim();
    const needsAncestors = Boolean((replyRef || replyAuthor) && existingAnc.length === 0);
    if (needsAncestors && replyRef && store) {
      const cachedParent = store.getPost?.(replyRef);
      if (cachedParent && cachedParent.id && cachedParent.id !== id) {
        store.commitAncestors?.(id, [cachedParent.id]);
        return Promise.resolve({ ok: true, ancestors: [cachedParent] });
      }
    }

    const repostId = String(post.repostedPostId || post.content?.repostedPostId || '').trim();
    const needsRepost = Boolean(
      repostId &&
      !post.content?.repostedPost &&
      !store?.getPost?.(repostId)
    );

    if (!needsAncestors && !needsRepost) {
      return Promise.resolve({ ok: true, cached: true });
    }

    const now = Date.now();
    const lastTs = contextHydrateTs.get(id) || 0;
    if (now - lastTs < 8000 || apiFetchInFlight.has(id)) {
      return Promise.resolve({ ok: false, reason: 'cooldown' });
    }
    setBoundedMap(contextHydrateTs, id, now, 120);

    return fetchPostDetailReplies(post, { forAncestors: true })
      .then((res) => {
        if (res?.ok) {
          TCO.Runtime?.resync?.();
        }
        return res;
      })
      .catch(() => ({ ok: false }));
  }

  function fetchMorePostReplies(postId) {
    if (!postId) return Promise.resolve({ ok: false, reason: 'missing-id' });
    const pageInfo = TCO.Store?.getReplyPageInfo?.(postId);
    if (!pageInfo?.hasNextPage || !pageInfo?.endCursor) {
      return Promise.resolve({ ok: false, reason: 'no_more' });
    }

    TCO.Store?.setReplyPageLoading?.(postId, true);
    const post = TCO.Store?.getPost?.(postId);
    const pk = String(post?.pk || apiMediaPkByCode.get(postId) || '');
    const opAuthor = String(post?.author?.username || '');
    const targetIdVal = pk || postId;
    const q = relaySessionCache.replyPageQuery;

    if (!q || !q.docId || !relaySessionCache.lsd || typeof fetch !== 'function' || typeof URLSearchParams !== 'function') {
      console.debug('[TCO][replies-more]', {
        postId,
        hasQuery: Boolean(q),
        docId: q?.docId || '',
        hasLsd: Boolean(relaySessionCache.lsd),
        cursor: Boolean(pageInfo?.endCursor),
        errors: '',
        addedCount: 0
      });
      TCO.Store?.setReplyPageLoading?.(postId, false);
      return Promise.resolve({ ok: false, reason: 'no_replies_found' });
    }

    try {
      const nextVars = JSON.parse(JSON.stringify(q.variables || {}));
      nextVars[q.cursorKey || 'after'] = pageInfo.endCursor;
      const idKey = q.idKey || findPostDetailIdKey(nextVars);
      if (idKey) nextVars[idKey] = targetIdVal;
      for (const k of ['postID', 'postId', 'post_id', 'mediaID', 'mediaId', 'media_id', 'target_post_id']) {
        if (Object.prototype.hasOwnProperty.call(nextVars, k)) {
          nextVars[k] = targetIdVal;
        }
      }
      if (Object.prototype.hasOwnProperty.call(nextVars, 'first') && !nextVars.first) {
        nextVars.first = 10;
      }

      const body = new URLSearchParams();
      body.set('lsd', relaySessionCache.lsd);
      if (relaySessionCache.fbDtsg) body.set('fb_dtsg', relaySessionCache.fbDtsg);
      body.set('doc_id', q.docId);
      body.set('fb_api_req_friendly_name', q.friendlyName);
      body.set('variables', JSON.stringify(nextVars));

      const reqMeta = {
        source: 'permalink_sjs',
        targetPostId: postId,
        targetPostPk: pk,
        opAuthor
      };

      return fetch(`${getBaseOrigin()}/api/graphql`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString()
      })
        .then((resp) => {
          const finalUrl = String(resp?.url || '');
          if (/\/login(?:\/|\?|$)/i.test(finalUrl)) {
            const err = new Error('session_expired');
            err.reason = 'session_expired';
            throw err;
          }
          if (!resp || !resp.ok) throw new Error(`HTTP ${resp?.status || 0}`);
          return resp.text();
        })
        .then((raw) => {
          const cleaned = String(raw || '').replace(/^\s*for\s*\(\s*;\s*;\s*\)\s*;\s*/, '').trim();
          const json = JSON.parse(cleaned);
          const batch = TCO.RelayParser?.normalizeRelayPayload?.(json, reqMeta, {
            focalPostId: postId,
            targetPostId: postId,
            targetPostPk: pk,
            opAuthor,
            detailOnly: true,
            source: 'permalink_sjs'
          });
          const prevReplyCount = (TCO.Store?.getReplies?.(postId) || []).length;
          ingestParsedBatch(batch, { commitFeed: false, detailId: postId });
          const nextReplyCount = (TCO.Store?.getReplies?.(postId) || []).length;
          const addedCount = Math.max(0, nextReplyCount - prevReplyCount);
          const batchRepliesLen = batch?.collections?.repliesByPostId?.[postId]?.length || 0;
          const errMsg = Array.isArray(json?.errors) && json.errors.length
            ? String(json.errors[0]?.message || 'graphql_error')
            : '';
          if (errMsg || !batch || (!addedCount && !batchRepliesLen)) {
            console.debug('[TCO][replies-more]', {
              postId,
              hasQuery: true,
              docId: q.docId,
              hasLsd: true,
              cursor: true,
              errors: errMsg,
              addedCount
            });
          }
          if (!addedCount && !batchRepliesLen) {
            return { ok: false, reason: 'no_replies_found' };
          }
          return { ok: true, addedCount };
        })
        .catch((err) => {
          console.debug('[TCO][replies-more]', {
            postId,
            hasQuery: true,
            docId: q.docId,
            hasLsd: true,
            cursor: true,
            errors: String(err?.message || err || ''),
            addedCount: 0
          });
          if (err?.reason === 'session_expired') {
            return { ok: false, reason: 'session_expired' };
          }
          return { ok: false, reason: 'no_replies_found' };
        })
        .finally(() => {
          TCO.Store?.setReplyPageLoading?.(postId, false);
        });
    } catch (err) {
      console.debug('[TCO][replies-more]', {
        postId,
        hasQuery: true,
        docId: q?.docId || '',
        hasLsd: Boolean(relaySessionCache.lsd),
        cursor: true,
        errors: String(err?.message || err || ''),
        addedCount: 0
      });
    }

    TCO.Store?.setReplyPageLoading?.(postId, false);
    return Promise.resolve({ ok: false, reason: 'no_replies_found' });
  }

  function handleRelayTapMessage(data) {
    const payload = data?.payload;
    const meta = data?.meta || null;
    if (meta) updateRelaySessionCache(meta);

    const hasErrors = Boolean(Array.isArray(payload?.errors) && payload.errors.length > 0);
    const ok = meta ? (Boolean(meta.ok) && !hasErrors) : !hasErrors;
    const fname = String(meta?.friendlyName || '');

    if (/LikeMutation|UnlikeMutation/i.test(fname)) {
      const vars = meta?.variables || {};
      let targetId = String(vars.mediaID || vars.mediaId || vars.media_id || vars.postId || vars.post_id || vars.code || '');
      if (targetId && apiCodeByMediaPk.has(targetId)) {
        targetId = apiCodeByMediaPk.get(targetId);
      } else if (targetId) {
        const postsMap = TCO.Store?.getActive?.()?.entities?.posts;
        if (postsMap) {
          for (const rec of Object.values(postsMap)) {
            if (rec && rec.pk === targetId && rec.id) {
              targetId = rec.id;
              break;
            }
          }
        }
      }
      if (targetId && !/^[A-Za-z0-9_-]+$/.test(targetId)) targetId = '';
      if (!targetId) {
        const activeLikes = TCO.Store?.getActive?.()?.pending?.likes;
        const keys = activeLikes ? Object.keys(activeLikes) : [];
        if (keys.length === 1) targetId = keys[0];
      }
      if (targetId) {
        const recRes = TCO.Store?.reconcileLikeMutation?.(targetId, { ok });
        if (recRes?.rolledBack) {
          const view = TCO.Runtime?.getView?.();
          view?.toast?.(view.store?.t?.()?.toasts?.likeFail || 'Like failed');
        }
      }
    }

    if (/RepostMutation|RemoveRepostMutation|UnrepostMutation/i.test(fname)) {
      const vars = meta?.variables || {};
      let targetId = String(vars.mediaID || vars.mediaId || vars.media_id || vars.postId || vars.post_id || vars.code || '');
      if (targetId && apiCodeByMediaPk.has(targetId)) {
        targetId = apiCodeByMediaPk.get(targetId);
      } else if (targetId) {
        const postsMap = TCO.Store?.getActive?.()?.entities?.posts;
        if (postsMap) {
          for (const rec of Object.values(postsMap)) {
            if (rec && rec.pk === targetId && rec.id) {
              targetId = rec.id;
              break;
            }
          }
        }
      }
      if (targetId && !/^[A-Za-z0-9_-]+$/.test(targetId)) targetId = '';
      if (!targetId) {
        const activeReposts = TCO.Store?.getActive?.()?.pending?.reposts;
        const keys = activeReposts ? Object.keys(activeReposts) : [];
        if (keys.length === 1) targetId = keys[0];
      }
      if (targetId) {
        const recRes = TCO.Store?.reconcileRepostMutation?.(targetId, { ok });
        if (recRes?.rolledBack) {
          const view = TCO.Runtime?.getView?.();
          view?.toast?.(view.store?.t?.()?.toasts?.repostFail || 'Repost failed');
        }
      }
    }

    if (/SaveMutation|UnsaveMutation/i.test(fname)) {
      const isUnsave = /UnsaveMutation/i.test(fname);
      const vars = meta?.variables || {};
      const rawTarget = String(vars.media_id || vars.mediaID || vars.mediaId || vars.postId || vars.post_id || vars.code || '').split('_')[0];
      let targetId = rawTarget;
      if (targetId && apiCodeByMediaPk.has(targetId)) {
        targetId = apiCodeByMediaPk.get(targetId);
      } else if (targetId) {
        const postsMap = TCO.Store?.getActive?.()?.entities?.posts;
        if (postsMap) {
          for (const rec of Object.values(postsMap)) {
            if (rec && rec.pk === targetId && rec.id) {
              targetId = rec.id;
              break;
            }
          }
        }
      }
      if (targetId && !/^[A-Za-z0-9_-]+$/.test(targetId)) targetId = '';
      if (!targetId) {
        const activeSaves = TCO.Store?.getActive?.()?.pending?.saves;
        const keys = activeSaves ? Object.keys(activeSaves) : [];
        if (keys.length === 1) targetId = keys[0];
      }
      if (targetId) {
        const mediaObj = payload?.data?.data?.media || payload?.data?.media || null;
        const serverSaved = typeof mediaObj?.has_viewer_saved === 'boolean'
          ? mediaObj.has_viewer_saved
          : !isUnsave;
        const recRes = TCO.Store?.reconcileSaveMutation?.(targetId, {
          ok,
          isSaved: ok ? serverSaved : undefined
        });
        if (recRes?.rolledBack) {
          const view = TCO.Runtime?.getView?.();
          view?.toast?.(view.store?.t?.()?.toasts?.saveFail || 'Save failed');
        }
      }
      return;
    }

    const createdRaw =
      payload?.data?.xdt_create_reply?.post ||
      payload?.data?.xdt_create_reply?.reply ||
      payload?.data?.xdt_create_reply ||
      null;
    if (/CreateReplyMutation|ReplyMutation/i.test(fname) || createdRaw) {
      const vars = meta?.variables || {};
      const createdPost = createdRaw && typeof createdRaw === 'object'
        ? TCO.RelayParser?.relayPostToRecord?.(createdRaw)
        : null;
      const parentId = String(
        vars.reply_to_post_id ||
        vars.parent_post_id ||
        vars.postId ||
        vars.code ||
        TCO.Store?.getActive?.()?.selectedId ||
        ''
      );
      if ((!ok || createdPost) && parentId) {
        const recRes = TCO.Store?.reconcileReplyMutation?.(parentId, createdPost, { ok });
        if (recRes?.rolledBack) {
          const view = TCO.Runtime?.getView?.();
          view?.toast?.(view.store?.t?.()?.toasts?.replyFail || 'Reply failed');
        }
      }
    }

    if (payload && typeof payload === 'object' && TCO.RelayParser?.normalizeRelayPayload) {
      const detailId = getPostDetailId() || '';
      const isSearchPage = /^\/search(\/|$)/i.test(location.pathname);
      const isLikedQuery = /BarcelonaLikedPageViewerQuery|LikedPageViewer/i.test(fname);
      const isSavedQuery = /BarcelonaSavedPageViewerQuery|BarcelonaSaved|SavedPageViewer|SavedPosts|saved_posts|saved_media|xdt_api__v1__feed__saved|Saved/i.test(fname);
      const isSidebarNoise = /RightPanel|Suggested|LoggedOutRelated/i.test(fname);
      const isLikedRoute = /^\/liked(\/|$)/i.test(location.pathname || '');
      const isSavedRoute = /^\/saved(\/|$)/i.test(location.pathname || '');
      const freshPendingKey = pendingFeedTarget && (Date.now() - pendingFeedTarget.ts <= PENDING_FEED_TTL_MS)
        ? pendingFeedTarget.key
        : '';
      const hasExplicitTabName = /Liked|BarcelonaLikedPageViewerQuery|LikedPageViewer|BarcelonaSaved|SavedPageViewer|SavedPosts|xdt_api__v1__feed__saved|Saved|Following|Search|ForYou|Profile|UserPosts|RightPanel|Suggested|LoggedOutRelated/i.test(fname);
      const hasSavedKeys = Boolean(TCO.RelayParser?.hasSavedPayloadKeys?.(payload));
      const allowSaved = isSavedQuery || hasSavedKeys;
      if (TCO.isDevBuild?.() && isSavedRoute && (fname || payload?.data)) {
        console.debug('[TCO-SAVED-TAP]', {
          friendlyName: fname,
          dataKeys: Object.keys(payload?.data || {}),
          isSavedQuery,
          hasSavedKeys
        });
      }
      const opts = {
        targetPostId: detailId,
        focalPostId: detailId,
        isPermalink: Boolean(detailId),
        source: 'relay',
        pathname: location.pathname
      };
      if (isLikedQuery) {
        opts.feedKey = 'liked';
      } else if (allowSaved) {
        opts.feedKey = 'saved';
      } else if (freshPendingKey && freshPendingKey !== 'saved' && !hasExplicitTabName) {
        opts.feedKey = freshPendingKey;
      }
      const batch = TCO.RelayParser.normalizeRelayPayload(payload, meta, opts);
      const blockedOnSaved = (isSavedRoute || freshPendingKey === 'saved') && !allowSaved;
      const shouldCommit = !isSidebarNoise &&
        !(isLikedRoute && !isLikedQuery && hasExplicitTabName) &&
        !blockedOnSaved &&
        (isOnHomeFeed() || isSearchPage || Boolean(freshPendingKey) || isLikedQuery || allowSaved);
      ingestParsedBatch(batch, {
        commitFeed: shouldCommit,
        detailId
      });
    }
  }

  function parseFallbackTapPayloads(data) {
    if (!data || typeof data !== 'object') return [];
    if (data.payload && typeof data.payload === 'object') return [data.payload];
    if (typeof data.rawText !== 'string' || !data.rawText) return [];
    const stripForLoop = (s) => String(s || '').replace(/^\s*for\s*\(\s*;\s*;\s*\)\s*;\s*/, '').trim();
    const cleaned = stripForLoop(data.rawText);
    if (!cleaned) return [];
    try {
      const one = JSON.parse(cleaned);
      if (one && typeof one === 'object') return [one];
    } catch (_) {}
    const out = [];
    for (const line of cleaned.split(/\r?\n/)) {
      const part = stripForLoop(line);
      if (!part) continue;
      try {
        const obj = JSON.parse(part);
        if (obj && typeof obj === 'object') out.push(obj);
      } catch (_) {}
    }
    return out;
  }

  if (typeof window.addEventListener === 'function') {
    window.addEventListener('message', (event) => {
      if (event.source !== window || event.data?.source !== 'tco-net-tap') return;
      const payloads = TCO.RelayParser?.parseTapMessagePayloads
        ? TCO.RelayParser.parseTapMessagePayloads(event.data)
        : parseFallbackTapPayloads(event.data);
      if (window.__tcoDiag) {
        window.__tcoDiag.taps.received++;
        window.__tcoDiag.taps.parsed += payloads.length;
      }
      for (const payload of payloads) {
        try {
          handleRelayTapMessage({ payload, meta: event.data.meta || null });
        } catch (err) {
          console.warn('[TCO] normalizeRelayPayload error:', err);
        }
      }
    });
    try {
      window.postMessage({ source: 'tco-net-tap-ready' }, '*');
    } catch (_) {}
  }

  function dismissGuestSignInDialog() {
    const dialogs = Array.from(document.querySelectorAll('[role="dialog"]'))
      .filter((d) => !isForeign(d) && !d.closest('[hidden]'));
    for (const dlg of dialogs) {
      const txt = dlg.textContent || '';
      if (!/(sign in|log in|登入)/i.test(txt)) continue;
      const closeBtn = dlg.querySelector(
        'button[aria-label*="Close" i], button[aria-label*="關閉"], [role="button"][aria-label*="Close" i], [role="button"][aria-label*="關閉"]'
      );
      if (closeBtn) {
        try { closeBtn.click(); } catch (_) {}
      }
      return true;
    }
    return false;
  }

  function clickWithoutWindowScroll(el) {
    if (!el || typeof el.click !== 'function') return;
    const sx = window.scrollX || 0, sy = window.scrollY || 0;
    el.click();
    if (typeof window.scrollTo === 'function') {
      window.scrollTo(sx, sy);
    }
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        if (typeof window.scrollTo === 'function') window.scrollTo(sx, sy);
      });
    }
  }

  function toggleLike(postId, shouldLike) {
    if (!postId) return Promise.resolve({ ok: false, reason: 'missing_id' });
    const q = shouldLike ? relaySessionCache.likeQuery : relaySessionCache.unlikeQuery;
    const token = relaySessionCache.lsd || relaySessionCache.fbDtsg;
    if (
      q &&
      q.docId &&
      token &&
      typeof fetch === 'function' &&
      typeof URLSearchParams === 'function'
    ) {
      try {
        const nextVars = JSON.parse(JSON.stringify(q.variables || {}));
        const targetMediaId = TCO.Store?.getPost?.(postId)?.pk || apiMediaPkByCode.get(postId) || postId;
        nextVars[q.idKey || 'mediaID'] = targetMediaId;
        for (const k of ['media_id', 'post_id', 'mediaID', 'mediaId']) {
          if (Object.prototype.hasOwnProperty.call(nextVars, k)) {
            nextVars[k] = targetMediaId;
          }
        }

        const body = new URLSearchParams();
        if (relaySessionCache.lsd) body.set('lsd', relaySessionCache.lsd);
        if (relaySessionCache.fbDtsg) body.set('fb_dtsg', relaySessionCache.fbDtsg);
        body.set('doc_id', q.docId);
        body.set('fb_api_req_friendly_name', q.friendlyName);
        body.set('variables', JSON.stringify(nextVars));

        return fetch(`${getBaseOrigin()}/api/graphql`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: body.toString()
        })
          .then((resp) => {
            if (!resp || !resp.ok) throw new Error(`HTTP ${resp?.status || 0}`);
            return resp.text();
          })
          .then((raw) => {
            const cleaned = String(raw || '').replace(/^\s*for\s*\(\s*;\s*;\s*\)\s*;\s*/, '').trim();
            const json = cleaned ? JSON.parse(cleaned) : {};
            const ok = !Array.isArray(json?.errors) || json.errors.length === 0;
            TCO.Store?.reconcileLikeMutation?.(postId, { ok });
            return ok ? { ok: true, via: 'graphql' } : { ok: false, reason: 'graphql_error' };
          })
          .catch(() => {
            TCO.Store?.reconcileLikeMutation?.(postId, { ok: false });
            return { ok: false, reason: 'graphql_failed' };
          });
      } catch (_) {}
    }

    const node = findPostNodeById(postId);
    if (!node || !document.body || !document.body.contains(node)) {
      return Promise.resolve({ ok: false, reason: 'missing_node' });
    }
    const acts = readActions(node);
    const btn = acts.likeBtn;
    if (
      !btn ||
      !ownedBy(btn, node) ||
      btn.tagName === 'A' ||
      btn.closest('a[href*="login"]') ||
      (btn.getAttribute('href') || '').includes('login')
    ) {
      return Promise.resolve({ ok: false, reason: 'missing_btn' });
    }
    clickWithoutWindowScroll(btn);

    return new Promise((resolve) => {
      setTimeout(() => {
        if (dismissGuestSignInDialog()) {
          TCO.Store?.reconcileLikeMutation?.(postId, { ok: false });
          const view = TCO.Runtime?.getView?.();
          view?.toast?.(view.store?.t?.()?.toasts?.sessionExpired || 'Session expired');
          resolve({ ok: false, reason: 'session_expired' });
          return;
        }
        resolve({ ok: true, via: 'dom' });
      }, 250);
    });
  }

  function toggleRepost(postId, shouldRepost) {
    if (!postId) return Promise.resolve({ ok: false, reason: 'missing_id' });
    const q = shouldRepost ? relaySessionCache.repostQuery : relaySessionCache.unrepostQuery;
    const token = relaySessionCache.lsd || relaySessionCache.fbDtsg;
    if (
      q &&
      q.docId &&
      token &&
      typeof fetch === 'function' &&
      typeof URLSearchParams === 'function'
    ) {
      try {
        const nextVars = JSON.parse(JSON.stringify(q.variables || {}));
        const targetMediaId = TCO.Store?.getPost?.(postId)?.pk || apiMediaPkByCode.get(postId) || postId;
        nextVars[q.idKey || 'mediaID'] = targetMediaId;
        for (const k of ['media_id', 'post_id', 'mediaID', 'mediaId', 'postId']) {
          if (Object.prototype.hasOwnProperty.call(nextVars, k)) {
            nextVars[k] = targetMediaId;
          }
        }

        const body = new URLSearchParams();
        if (relaySessionCache.lsd) body.set('lsd', relaySessionCache.lsd);
        if (relaySessionCache.fbDtsg) body.set('fb_dtsg', relaySessionCache.fbDtsg);
        body.set('doc_id', q.docId);
        body.set('fb_api_req_friendly_name', q.friendlyName);
        body.set('variables', JSON.stringify(nextVars));

        return fetch(`${getBaseOrigin()}/api/graphql`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: body.toString()
        })
          .then((resp) => {
            if (!resp || !resp.ok) throw new Error(`HTTP ${resp?.status || 0}`);
            return resp.text();
          })
          .then((raw) => {
            const cleaned = String(raw || '').replace(/^\s*for\s*\(\s*;\s*;\s*\)\s*;\s*/, '').trim();
            const json = cleaned ? JSON.parse(cleaned) : {};
            const ok = !Array.isArray(json?.errors) || json.errors.length === 0;
            TCO.Store?.reconcileRepostMutation?.(postId, { ok });
            return ok ? { ok: true, via: 'graphql' } : { ok: false, reason: 'graphql_error' };
          })
          .catch(() => {
            TCO.Store?.reconcileRepostMutation?.(postId, { ok: false });
            return { ok: false, reason: 'graphql_failed' };
          });
      } catch (_) {}
    }

    const node = findPostNodeById(postId);
    if (!node || !document.body || !document.body.contains(node)) {
      return Promise.resolve({ ok: false, reason: 'missing_node' });
    }
    const trig = triggerPostAction(postId, 'repost');
    if (!trig?.ok) {
      return Promise.resolve({ ok: false, reason: 'missing_btn' });
    }

    return new Promise((resolve) => {
      setTimeout(() => {
        if (dismissGuestSignInDialog()) {
          TCO.Store?.reconcileRepostMutation?.(postId, { ok: false });
          const view = TCO.Runtime?.getView?.();
          view?.toast?.(view.store?.t?.()?.toasts?.sessionExpired || 'Session expired');
          resolve({ ok: false, reason: 'session_expired' });
          return;
        }
        resolve({ ok: true, via: 'dom' });
      }, 250);
    });
  }

  function toggleSave(postId, shouldSave) {
    if (!postId) return Promise.resolve({ ok: false, reason: 'missing_id' });
    ensureRelayTokens();
    const saveFlag = Boolean(shouldSave);
    const q = (saveFlag ? relaySessionCache.saveQuery : relaySessionCache.unsaveQuery) ||
      (saveFlag ? DEFAULT_SAVE_QUERY : DEFAULT_UNSAVE_QUERY);
    const targetMediaId = String(TCO.Store?.getPost?.(postId)?.pk || apiMediaPkByCode.get(postId) || '')
      .split('_')[0]
      .trim();
    const token = relaySessionCache.lsd || relaySessionCache.fbDtsg;
    if (
      !/^\d+$/.test(targetMediaId) ||
      !token ||
      typeof fetch !== 'function' ||
      typeof URLSearchParams !== 'function'
    ) {
      return Promise.resolve({ ok: false, reason: 'missing_pk_or_token' });
    }

    try {
      const nextVars = JSON.parse(JSON.stringify(q.variables || {}));
      delete nextVars.ranking_info_token;
      delete nextVars.nav_chain;
      nextVars.media_id = targetMediaId;
      nextVars.module = nextVars.module || 'ig_text_feed_timeline';
      if (saveFlag) {
        nextVars.entry_point = nextVars.entry_point || 'feed_ufi';
      }

      const body = new URLSearchParams();
      if (relaySessionCache.lsd) body.set('lsd', relaySessionCache.lsd);
      if (relaySessionCache.fbDtsg) body.set('fb_dtsg', relaySessionCache.fbDtsg);
      body.set('doc_id', q.docId);
      body.set('fb_api_req_friendly_name', q.friendlyName);
      body.set('variables', JSON.stringify(nextVars));

      return fetch(`${getBaseOrigin()}/api/graphql`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString()
      })
        .then((resp) => {
          const respUrl = String(resp?.url || '');
          if (respUrl && /\/login(\/|\?|$)/i.test(respUrl)) {
            TCO.Store?.reconcileSaveMutation?.(postId, { ok: false });
            return { __tcoSessionExpired: true };
          }
          if (!resp || !resp.ok) throw new Error(`HTTP ${resp?.status || 0}`);
          return resp.text();
        })
        .then((raw) => {
          if (raw && typeof raw === 'object' && raw.__tcoSessionExpired) {
            return { ok: false, reason: 'session_expired' };
          }
          const cleaned = String(raw || '').replace(/^\s*for\s*\(\s*;\s*;\s*\)\s*;\s*/, '').trim();
          const json = cleaned ? JSON.parse(cleaned) : {};
          const hasErrors = Array.isArray(json?.errors) && json.errors.length > 0;
          const mediaObj =
            json?.data?.data?.media ||
            json?.data?.media ||
            json?.data?.xdt_save_media?.media ||
            json?.data?.xdt_unsave_media?.media ||
            null;
          let stateOk = true;
          if (mediaObj && Object.prototype.hasOwnProperty.call(mediaObj, 'has_viewer_saved')) {
            const val = mediaObj.has_viewer_saved;
            stateOk = saveFlag ? val === true : (val === false || val === null || val === undefined);
          }
          const ok = !hasErrors && stateOk;
          if (ok) {
            TCO.Store?.reconcileSaveMutation?.(postId, { ok: true, isSaved: saveFlag });
            return { ok: true, via: 'graphql' };
          }
          TCO.Store?.reconcileSaveMutation?.(postId, { ok: false });
          return { ok: false, reason: 'graphql_error' };
        })
        .catch(() => {
          TCO.Store?.reconcileSaveMutation?.(postId, { ok: false });
          return { ok: false, reason: 'graphql_failed' };
        });
    } catch (_) {
      return Promise.resolve({ ok: false, reason: 'graphql_failed' });
    }
  }

  function triggerPostAction(postId, kind) {
    const node = findPostNodeById(postId);
    if (!node || !document.contains(node)) return { ok: false };
    const acts = readActions(node);
    const btn = kind === 'like' ? acts.likeBtn : kind === 'repost' ? acts.repostBtn : acts.replyBtn;
    if (!btn || !ownedBy(btn, node)) return { ok: false };
    clickWithoutWindowScroll(btn);
    return { ok: true };
  }

  function openPostDetail(post) {
    if (!post?.id) return false;
    fetchPostDetailReplies(post).catch(() => {});
    return true;
  }

  function extractAnchorPath(a) {
    const href = (a.getAttribute('href') || '').trim();
    if (!href) return '';
    if (href.startsWith('/')) {
      return href.split(/[?#]/)[0] || '/';
    }
    if (/^https?:\/\//i.test(href)) {
      try {
        const u = new URL(href);
        if (u.origin === location.origin) return u.pathname || '/';
      } catch (_) {}
    }
    return '';
  }

  function isVisibleControl(el) {
    if (!el || isForeign(el) || el.closest('[hidden]')) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  function matchesLabel(el, pat) {
    const txt = (el.innerText || el.textContent || '').trim().replace(/\s+/g, ' ');
    return pat.test(txt) || pat.test(controlLabel(el));
  }

  function normalizePath(p) {
    const clean = String(p || '/').replace(/\/+$/, '');
    return clean || '/';
  }

  async function navigateFeed(kind) {
    const canonicalKind = normalizeFeedKey(kind);
    const route = FEED_ROUTES[canonicalKind];
    if (!route) return { ok: false, reason: 'unknown_kind' };

    const seq = ++navSeq;
    pendingFeedTarget = { key: canonicalKind, ts: Date.now() };
    TCO.Store?.setActiveFeedKey?.(canonicalKind);

    const prevActive = (
      document.activeElement &&
      document.activeElement !== document.body &&
      document.activeElement.closest?.('#tco-app-root')
    ) ? document.activeElement : null;
    const restoreQuietFocus = () => {
      if (prevActive && (!document.contains || document.contains(prevActive)) && typeof prevActive.focus === 'function') {
        try { prevActive.focus({ preventScroll: true }); } catch (_) {}
      }
    };

    const allAnchors = Array.from(document.querySelectorAll('a[href]')).filter((a) => {
      if (isForeign(a)) return false;
      if (a.closest('[data-pressable-container="true"]')) return false;
      const p = extractAnchorPath(a);
      return Boolean(p) && route.pathPat.test(p);
    });

    const visibleAnchors = allAnchors.filter((a) => (
      isVisibleControl(a) && !a.closest('[role="dialog"], [aria-hidden="true"]')
    ));
    const drawerAnchors = allAnchors.filter((a) => !visibleAnchors.includes(a));
    const inNav = (a) => Boolean(a.closest('nav, [role="navigation"], [role="tablist"], header'));
    const inStrictNav = (a) => Boolean(a.closest('nav, [role="navigation"], [role="tablist"]'));
    const isColTitle = (a) => /^column title$/i.test((a.getAttribute?.('aria-label') || '').trim());

    const bestAnchor =
      visibleAnchors.find((a) => inNav(a) && !isColTitle(a) && matchesLabel(a, route.labelPat)) ||
      visibleAnchors.find((a) => !isColTitle(a) && matchesLabel(a, route.labelPat)) ||
      visibleAnchors.find((a) => matchesLabel(a, route.labelPat)) ||
      visibleAnchors.find((a) => inStrictNav(a) && !isColTitle(a)) ||
      visibleAnchors.find(inStrictNav) ||
      visibleAnchors.find((a) => !isColTitle(a)) ||
      visibleAnchors[0] ||
      drawerAnchors.find((a) => !isColTitle(a) && matchesLabel(a, route.labelPat)) ||
      drawerAnchors.find((a) => matchesLabel(a, route.labelPat)) ||
      drawerAnchors.find((a) => !isColTitle(a)) ||
      drawerAnchors[0] ||
      null;

    if (bestAnchor) {
      const via = isVisibleControl(bestAnchor) ? 'direct' : 'drawer-anchor';
      clickWithoutWindowScroll(bestAnchor);
      restoreQuietFocus();
      if (canonicalKind === 'liked') fetchLikedFeedFromHtml().catch(() => {});
      if (canonicalKind === 'saved') ensureSavedFeedHydrated({ delayMs: 650 }).catch(() => {});
      return { ok: true, via };
    }

    const tabPick = Array.from(document.querySelectorAll('[role="tab"], [role="link"], [role="menuitem"], [role="menuitemradio"]'))
      .find((el) => {
        if (!isVisibleControl(el)) return false;
        if (el.closest('[data-pressable-container="true"], [role="dialog"], [aria-hidden="true"]')) return false;
        return matchesLabel(el, route.labelPat);
      }) || null;

    if (tabPick) {
      clickWithoutWindowScroll(tabPick);
      restoreQuietFocus();
      if (canonicalKind === 'liked') fetchLikedFeedFromHtml().catch(() => {});
      if (canonicalKind === 'saved') ensureSavedFeedHydrated({ delayMs: 650 }).catch(() => {});
      return { ok: true, via: 'direct' };
    }

    const feedTriggerPat = /^(For you|Following|Liked|Saved|Feeds|Switch|為你推薦|追蹤中|已讚好|已儲存|動態|切換)/i;
    const moreTriggerPat = /^(More|Menu|更多|功能表|選單)$/i;
    const collectMenuTriggers = () => {
      const feedTriggers = [];
      const moreTriggersNav = [];
      const moreTriggersOther = [];
      const seenTriggers = new Set();
      for (const el of document.querySelectorAll('button, [role="button"]')) {
        if (!isVisibleControl(el) || el.closest('[data-pressable-container="true"]')) continue;
        if (seenTriggers.has(el)) continue;
        seenTriggers.add(el);
        if (matchesLabel(el, moreTriggerPat)) {
          if (el.closest('nav, [role="navigation"], aside, header')) moreTriggersNav.push(el);
          else moreTriggersOther.push(el);
          continue;
        }
        const hasPopup = el.getAttribute('aria-haspopup') === 'menu' || el.getAttribute('aria-expanded') !== null;
        if (hasPopup || matchesLabel(el, feedTriggerPat)) {
          feedTriggers.push(el);
        }
      }
      return [...feedTriggers, ...moreTriggersNav, ...moreTriggersOther];
    };

    const findTargetMenuItem = (excludeTrigger) => {
      const matchEl = (el) => {
        if (!isVisibleControl(el) || el === excludeTrigger) return false;
        if (el.tagName === 'A' || el.getAttribute?.('href')) {
          const p = extractAnchorPath(el);
          if (p && route.pathPat.test(p)) return true;
        }
        return matchesLabel(el, route.labelPat);
      };
      for (const box of document.querySelectorAll('[role="menu"], [role="listbox"], [role="dialog"]')) {
        if (isForeign(box) || box.closest('[hidden]')) continue;
        for (const el of box.querySelectorAll('a[href], [role="menuitem"], [role="menuitemradio"], [role="option"], [role="link"], button')) {
          if (matchEl(el)) return el;
        }
      }
      for (const el of document.querySelectorAll('a[href], [role="menuitem"], [role="menuitemradio"], [role="option"]')) {
        if (el.closest('[data-pressable-container="true"]')) continue;
        if (matchEl(el)) return el;
      }
      return null;
    };

    let triggersTried = 0;
    const candidates = collectMenuTriggers();
    for (const trigger of candidates) {
      if (seq !== navSeq) return { ok: false, reason: 'cancelled' };
      triggersTried++;
      clickWithoutWindowScroll(trigger);
      for (let attempt = 0; attempt <= 12; attempt++) {
        if (seq !== navSeq) return { ok: false, reason: 'cancelled' };
        const hit = findTargetMenuItem(trigger);
        if (hit) {
          clickWithoutWindowScroll(hit);
          restoreQuietFocus();
          if (canonicalKind === 'liked') fetchLikedFeedFromHtml().catch(() => {});
          if (canonicalKind === 'saved') ensureSavedFeedHydrated({ delayMs: 650 }).catch(() => {});
          return { ok: true, via: 'menu-sim' };
        }
        if (attempt < 12) await waitMs(50);
      }
      if (trigger.getAttribute?.('aria-expanded') === 'true' && (!document.contains || document.contains(trigger))) {
        clickWithoutWindowScroll(trigger);
      }
    }

    if (canonicalKind === 'liked' && /^\/liked(\/|$)/i.test(location.pathname || '')) {
      fetchLikedFeedFromHtml().catch(() => {});
    }
    if (canonicalKind === 'saved') {
      fetchSavedFeedFromHtml().catch(() => {});
    }
    console.debug('[TCO][nav]', { kind: canonicalKind, ok: false, triggersTried });
    restoreQuietFocus();
    return { ok: false, reason: 'not_found', triggersTried };
  }

  function navigateHome() {
    return navigateFeed('for_you');
  }

  function navigateBack() {
    const btn = Array.from(document.querySelectorAll('button, [role="button"]'))
      .find((b) => !isForeign(b) && /^(Back|返回)$/i.test(controlLabel(b)));
    if (btn) { btn.click(); return true; }
    if (history.length > 1) { history.back(); return true; }
    return navigateHome();
  }

  function scrollFeedDown() {
    window.scrollBy({ top: Math.max(window.innerHeight * 1.4, 900), behavior: 'auto' });
  }

  function openNativeComposer() {
    const controls = Array.from(document.querySelectorAll('a, button, [role="button"]'));
    const inlinePat = /^(What's new\??|Start a thread\.{0,3}|有什麼新鮮事[？?]?|開始發串文\.{0,3}|建立串文)$/i;
    const inlineTrigger = controls.find((el) => {
      if (isForeign(el) || !isVisibleControl(el)) return false;
      return inlinePat.test(plainTextNoSvg(el)) || inlinePat.test(controlLabel(el));
    });
    if (inlineTrigger) {
      clickWithoutWindowScroll(inlineTrigger);
      return true;
    }

    const createPat = /^(Create|New thread|建立|發文|新串文|發佈)$/i;
    const btn = controls.find((el) => {
      if (isForeign(el) || !isVisibleControl(el) || el.closest('[data-pressable-container="true"]')) return false;
      const svgLbl = (el.querySelector('svg[aria-label]')?.getAttribute('aria-label') || '').trim();
      return createPat.test(controlLabel(el)) || createPat.test(svgLbl) || createPat.test(plainTextNoSvg(el));
    });
    if (btn) {
      clickWithoutWindowScroll(btn);
      return true;
    }
    return false;
  }

  let replyLocked = false;

  function waitMs(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function findComposerTextbox(preferDialog = true) {
    const all = Array.from(document.querySelectorAll('[role="textbox"][contenteditable="true"], div[contenteditable="true"]'))
      .filter((el) => {
        if (isForeign(el) || el.closest('[hidden]')) return false;
        const lbl = controlLabel(el);
        if (lbl && /search|搜尋/i.test(lbl)) return false;
        const r = el.getBoundingClientRect();
        return (r.width > 0 && r.height > 0) || el === document.activeElement;
      });
    if (!all.length) return null;
    if (preferDialog) {
      const inDialog = all.filter((el) => Boolean(el.closest('[role="dialog"]')));
      if (inDialog.length) return inDialog[inDialog.length - 1];
    }
    if (document.activeElement && all.includes(document.activeElement)) {
      return document.activeElement;
    }
    return all[all.length - 1];
  }

  function findOpenDialogTextbox() {
    const inDialog = Array.from(document.querySelectorAll('[role="dialog"] [contenteditable="true"][role="textbox"], [role="dialog"] div[contenteditable="true"]'))
      .filter((el) => {
        if (isForeign(el) || el.closest('[hidden]')) return false;
        const lbl = controlLabel(el);
        if (lbl && /search|搜尋/i.test(lbl)) return false;
        const r = el.getBoundingClientRect();
        return (r.width > 0 && r.height > 0) || el === document.activeElement;
      });
    return inDialog.length ? inDialog[inDialog.length - 1] : null;
  }

  async function waitForComposerTextbox(preferDialog = true, timeoutMs = 1500, initialDelayMs = 180) {
    await waitMs(initialDelayMs);
    const deadline = Date.now() + timeoutMs;
    while (Date.now() <= deadline) {
      const box = findComposerTextbox(preferDialog);
      if (box) return box;
      await waitMs(80);
    }
    return null;
  }

  async function injectLexicalText(box, text) {
    if (!box || !document.contains(box)) return false;
    box.focus();
    const sel = window.getSelection();
    if (sel) {
      try {
        const range = document.createRange();
        range.selectNodeContents(box);
        sel.removeAllRanges();
        sel.addRange(range);
      } catch (_) {}
    }
    try { document.execCommand('insertText', false, text); } catch (_) {}
    await waitMs(70);

    if (!(box.textContent || '').trim() && typeof ClipboardEvent === 'function' && typeof DataTransfer === 'function') {
      try {
        const dt = new DataTransfer();
        dt.setData('text/plain', text);
        box.dispatchEvent(new ClipboardEvent('paste', {
          bubbles: true,
          cancelable: true,
          clipboardData: dt
        }));
      } catch (_) {}
      await waitMs(60);
    }

    if (!(box.textContent || '').trim() && typeof InputEvent === 'function') {
      try {
        box.dispatchEvent(new InputEvent('beforeinput', {
          inputType: 'insertText',
          data: text,
          bubbles: true,
          cancelable: true
        }));
        box.dispatchEvent(new InputEvent('input', {
          inputType: 'insertText',
          data: text,
          bubbles: true
        }));
      } catch (_) {}
      await waitMs(60);
    }

    return Boolean((box.textContent || '').trim());
  }

  function findComposerSubmitButton(box, labelPat) {
    if (!box || !labelPat) return null;
    const matchIn = (scope) => {
      const matches = Array.from(scope.querySelectorAll('button, [role="button"]')).filter((b) => {
        if (isForeign(b) || b === box || b.closest('[hidden]')) return false;
        if (!isVisibleControl(b)) return false;
        if (b.disabled || b.getAttribute('aria-disabled') === 'true' || b.getAttribute('tabindex') === '-1') return false;
        return labelPat.test(plainTextNoSvg(b)) || labelPat.test(controlLabel(b));
      });
      return matches.length ? matches[matches.length - 1] : null;
    };

    const dialog = box.closest('[role="dialog"]');
    if (dialog) return matchIn(dialog);

    let cur = box.parentElement;
    for (let i = 0; i < 6 && cur && cur !== document.body; i++, cur = cur.parentElement) {
      const hit = matchIn(cur);
      if (hit) return hit;
    }
    return null;
  }

  async function waitForSubmitButton(box, primaryPat, fallbackPat, timeoutMs = 560, intervalMs = 80) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() <= deadline) {
      const btn = findComposerSubmitButton(box, primaryPat)
        || (fallbackPat ? findComposerSubmitButton(box, fallbackPat) : null);
      if (btn) return btn;
      await waitMs(intervalMs);
    }
    return null;
  }

  function resolveComposerRoot(box) {
    if (!box) return document.body;
    const dialog = box.closest('[role="dialog"]');
    if (dialog) return dialog;
    let cur = box.parentElement;
    for (let i = 0; i < 6 && cur && cur !== document.body; i++, cur = cur.parentElement) {
      if (cur.querySelector('input[type="file"]') || findComposerSubmitButton(box, /^(Post|Reply|發佈|發布|回覆)$/i)) {
        return cur;
      }
    }
    return box.parentElement || document.body;
  }

  async function attachImagesToComposer(composerRoot, textbox, files) {
    const valid = Array.isArray(files) ? files.filter((f) => f && typeof f === 'object') : [];
    if (!valid.length) return true;

    const root = composerRoot || document.body;
    const dt = new DataTransfer();
    for (const f of valid) dt.items.add(f);

    const findFileInput = () => {
      const inputs = Array.from(root.querySelectorAll('input[type="file"]'))
        .filter((el) => !isForeign(el));
      return inputs.find((el) => /image/i.test(el.getAttribute('accept') || '')) || inputs[0] || null;
    };

    let fileInput = findFileInput();
    if (!fileInput) {
      const attachPat = /^(Attach media|Add photos|Media|附加媒體|新增相片|相片)/i;
      const mediaBtn = Array.from(root.querySelectorAll('button, [role="button"]')).find((b) => {
        if (isForeign(b) || b.closest('[hidden]') || !isVisibleControl(b)) return false;
        const svgLbl = (b.querySelector('svg[aria-label]')?.getAttribute('aria-label') || '').trim();
        return attachPat.test(controlLabel(b)) || attachPat.test(svgLbl) || attachPat.test(plainTextNoSvg(b));
      });
      if (mediaBtn) {
        clickWithoutWindowScroll(mediaBtn);
        await waitMs(140);
        fileInput = findFileInput();
      }
    }

    if (fileInput) {
      try {
        fileInput.files = dt.files;
        fileInput.dispatchEvent(new Event('input', { bubbles: true }));
        fileInput.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      } catch (_) {}
    }

    if (textbox && document.contains(textbox) && typeof ClipboardEvent === 'function') {
      try {
        textbox.focus();
        textbox.dispatchEvent(new ClipboardEvent('paste', {
          bubbles: true,
          cancelable: true,
          clipboardData: dt
        }));
        return true;
      } catch (_) {}
    }

    return false;
  }

  async function replyToPost(postId, text, files = []) {
    const clean = String(text || '').trim();
    const imgFiles = Array.isArray(files) ? files.filter(Boolean) : [];
    if (!clean && !imgFiles.length) return { ok: false, reason: 'empty' };
    if (replyLocked) return { ok: false, reason: 'busy' };

    replyLocked = true;
    let released = false;
    const unlock = () => {
      if (released) return;
      released = true;
      replyLocked = false;
    };

    try {
      const node = postId ? findPostNodeById(postId) : null;
      let replyBtn = null;
      if (node && document.contains(node)) {
        replyBtn = readActions(node).replyBtn
          || Array.from(node.querySelectorAll('button, [role="button"]'))
            .find((b) => ownedBy(b, node) && /^(Comment|Reply|留言|回覆)/i.test(controlLabel(b)))
          || null;
      }

      if (replyBtn) {
        clickWithoutWindowScroll(replyBtn);
      } else if (getPostDetailId()) {
        const inlineTrigger = Array.from(document.querySelectorAll('button, [role="button"]'))
          .find((b) => !isForeign(b) && isVisibleControl(b) && /^(Reply to|回覆)\s+/i.test(plainTextNoSvg(b)));
        if (inlineTrigger) {
          clickWithoutWindowScroll(inlineTrigger);
        } else if (!findComposerTextbox(false)) {
          return { ok: false, reason: 'no-reply-button' };
        }
      } else if (!findComposerTextbox(false)) {
        return { ok: false, reason: 'no-reply-button' };
      }

      const box = await waitForComposerTextbox(true, 1500);
      if (!box) return { ok: false, reason: 'no-composer' };

      if (clean) {
        const inserted = await injectLexicalText(box, clean);
        if (!inserted) return { ok: false, reason: 'insert-failed' };
      }

      if (imgFiles.length) {
        await attachImagesToComposer(resolveComposerRoot(box), box, imgFiles);
      }

      const submitBtn = await waitForSubmitButton(
        box,
        /^(Post|發佈|發布)$/i,
        /^(Reply|回覆)$/i,
        imgFiles.length ? 4500 : 560,
        imgFiles.length ? 150 : 80
      );
      if (!submitBtn) return { ok: false, reason: 'no-submit-button' };

      clickWithoutWindowScroll(submitBtn);
      await waitMs(120);
      return { ok: true };
    } catch (err) {
      console.warn('[TCO] replyToPost error:', err);
      return { ok: false, reason: 'exception' };
    } finally {
      unlock();
    }
  }

  async function createNewPost(text, files = []) {
    const clean = String(text || '').trim();
    const imgFiles = Array.isArray(files) ? files.filter(Boolean) : [];
    if (!clean && !imgFiles.length) return { ok: false, reason: 'empty' };
    if (replyLocked) return { ok: false, reason: 'busy' };

    replyLocked = true;
    let released = false;
    const unlock = () => {
      if (released) return;
      released = true;
      replyLocked = false;
    };

    try {
      let box = findOpenDialogTextbox();
      if (!box) {
        const opened = openNativeComposer();
        if (!opened && !findComposerTextbox(true)) {
          return { ok: false, reason: 'no-create-button' };
        }
        box = await waitForComposerTextbox(true, 1500, 180);
      }
      if (!box) return { ok: false, reason: 'no-composer' };

      if (clean) {
        const inserted = await injectLexicalText(box, clean);
        if (!inserted) return { ok: false, reason: 'insert-failed' };
      }

      if (imgFiles.length) {
        await attachImagesToComposer(resolveComposerRoot(box), box, imgFiles);
      }

      const submitBtn = await waitForSubmitButton(
        box,
        /^(Post|發佈|發布)$/i,
        null,
        imgFiles.length ? 4500 : 560,
        imgFiles.length ? 150 : 80
      );
      if (!submitBtn) return { ok: false, reason: 'no-submit-button' };

      clickWithoutWindowScroll(submitBtn);
      await waitMs(120);
      return { ok: true };
    } catch (err) {
      console.warn('[TCO] createNewPost error:', err);
      return { ok: false, reason: 'exception' };
    } finally {
      unlock();
    }
  }

  function expandSubReplies(replyId) {
    const cached = expandBtnIndex.get(replyId);
    if (cached && document.contains(cached)) {
      clickWithoutWindowScroll(cached);
      return { ok: true, via: 'dom' };
    }
    const store = TCO.Store?.getActive?.();
    let replyPost = store?.getPost?.(replyId) || store?.findPostById?.(replyId) || null;
    if (!replyPost && store?.repliesById) {
      const targetStr = String(replyId || '');
      for (const list of store.repliesById.values()) {
        const hit = (list || []).find((r) => r && (r.id === targetStr || r.pk === targetStr));
        if (hit) {
          replyPost = hit;
          break;
        }
      }
    }
    const lookupPost = replyPost || (replyId ? { id: String(replyId) } : null);
    if (lookupPost && lookupPost.id) {
      return fetchPostDetailReplies(lookupPost)
        .then((res) => (res?.ok
          ? { ok: true, via: 'json', replies: res.replies || [] }
          : { ok: false, via: 'json', reason: res?.reason || 'no_replies_found' }))
        .catch(() => ({ ok: false, via: 'json', reason: 'fetch_failed' }));
    }
    return { ok: false, reason: 'missing_reply' };
  }

  function loadMoreReplies() {
    if (!getPostDetailId()) return false;
    const sx = window.scrollX, sy = window.scrollY;
    const more = Array.from(document.querySelectorAll('button, [role="button"]'))
      .filter((el) => !isForeign(el) && el.tagName !== 'A' && !el.closest('a[href]'))
      .find((el) => /^(顯示更多回覆|查看其他回覆|View more replies|Show more replies|Load more replies)/i.test((el.innerText || el.textContent || '').trim()));
    if (more) {
      clickWithoutWindowScroll(more);
      requestAnimationFrame(() => window.scrollTo(sx, sy));
      return true;
    }
    return false;
  }

  function openSidebarEntry(id) {
    const ref = sidebarNodeIndex.get(id);
    if (!ref?.openEl || !document.contains(ref.openEl)) return false;
    ref.openEl.click();
    return true;
  }

  function followSidebarEntry(id) {
    const ref = sidebarNodeIndex.get(id);
    if (!ref?.followEl || !document.contains(ref.followEl)) return false;
    ref.followEl.click();
    return true;
  }

  function getLiveVideo(key) {
    const ref = videoNodeIndex.get(key);
    if (ref?.video && document.contains(ref.video)) return ref.video;
    const postId = ref?.postId || '';
    const host = (ref?.container && document.contains(ref.container))
      ? ref.container
      : (postId ? findPostNodeById(postId) : null);
    if (host && document.contains(host)) {
      const list = Array.from(host.querySelectorAll('video')).filter((v) => !postId || ownedBy(v, host));
      const fresh = list[ref?.idx || 0] || list[0] || null;
      if (fresh) {
        videoNodeIndex.set(key, { video: fresh, container: host, idx: ref?.idx || 0, postId });
        return fresh;
      }
    }
    return null;
  }

  TCO.FeedAdapter = {
    getPageFeedKind,
    isOnHomeFeed,
    getPostDetailInfo,
    getPostDetailId,
    buildCleanPostUrl,
    ensurePermalinkHydrated,
    readActions,
    readFeedOrDetailSnapshot,
    triggerPostAction,
    toggleLike,
    toggleRepost,
    toggleSave,
    ensureRelayTokens,
    handleRelayTapMessage,
    _inspectRelaySessionCache: () => ({ ...relaySessionCache }),
    normalizeRelayPayload: (payload, focalPostId = '') => TCO.RelayParser?.normalizeRelayPayload?.(payload, null, { focalPostId }),
    fetchPostDetailReplies,
    fetchMorePostReplies,
    hydratePostContext,
    fetchSavedFeedFromHtml,
    ensureSavedFeedHydrated,
    openPostDetail,
    navigateFeed,
    getPendingFeedTarget,
    clearPendingFeedTarget,
    navigateHome,
    navigateBack,
    scrollFeedDown,
    openNativeComposer,
    replyToPost,
    createNewPost,
    expandSubReplies,
    loadMoreReplies,
    openSidebarEntry,
    followSidebarEntry,
    getLiveVideo
  };
})();

} catch (__tcoModErr) {
  try { window.__tcoDiag && window.__tcoDiag.report("app/extractors/feed-adapter.js", __tcoModErr); } catch (__tcoE) {}
}

/* ===== app/extractors/dm-adapter.js ===== */
try {
(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});
  const U = TCO.ExtractUtils;

  const {
    dmThreadIndex,
    dmRowIndex,
    isForeign,
    controlLabel
  } = U;

  // ---- Direct Messages (/messages & /messages/t/<ID>) ----
  function isOnMessagesPage() {
    return /^https?:$/i.test(location.protocol) && /^\/messages(\/|$)/i.test(location.pathname);
  }

  function getDmThreadId() {
    const m = location.pathname.match(/^\/messages\/t\/([^/?#]+)/i);
    return m ? m[1] : null;
  }

  function findDmInput() {
    const boxes = Array.from(document.querySelectorAll('[role="textbox"][contenteditable="true"]'))
      .filter((el) => !isForeign(el) && !el.closest('[hidden]'));
    return boxes.find((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 40 && r.height > 10;
    }) || boxes[0] || null;
  }

  function ingestDmBatch(payload, meta = null, activeOverride = null, extraOpts = null) {
    if (!payload || typeof payload !== 'object' || !TCO.RelayParser?.normalizeDmPayload) return null;
    const activeId = activeOverride !== null ? activeOverride : getDmThreadId();
    const normOpts = {
      ...(extraOpts && typeof extraOpts === 'object' ? extraOpts : {}),
      source: extraOpts?.source || meta?.source || 'dm-relay',
      activeThreadId: activeId
    };
    const batch = TCO.RelayParser.normalizeDmPayload(payload, meta, normOpts);
    const threadsCount = Object.keys(batch.entities?.dmThreads || {}).length;
    const msgIdsByThread = batch.collections?.dmMessageIdsByThreadId || {};
    const messagesCount = Object.values(msgIdsByThread).reduce((sum, arr) => sum + (Array.isArray(arr) ? arr.length : 0), 0);
    const pageInfoCount = Object.keys(batch.collections?.dmPageInfoByThreadId || {}).length;
    if (TCO.isDevBuild?.() && pageInfoCount > 0) {
      for (const [tid, pi] of Object.entries(batch.collections?.dmPageInfoByThreadId || {})) {
        if (!tid || !pi) continue;
        console.debug('[TCO-DM-PAGE]', {
          event: 'page_info',
          friendlyName: meta?.friendlyName || meta?.source || null,
          tid,
          hasPreviousPage: pi.hasPreviousPage,
          hasNextPage: pi.hasNextPage,
          hasStartCursor: Boolean(pi.startCursor),
          hasEndCursor: Boolean(pi.endCursor),
          fromInboxList: pi.fromInboxList,
          hasMore: pi.hasMore
        });
      }
    }
    if (threadsCount > 0 || messagesCount > 0 || pageInfoCount > 0) {
      TCO.Store?.ingestBatch?.(batch, {
        commitFeed: false,
        activeThreadId: activeId || undefined,
        preferPrepend: Boolean(extraOpts?.preferPrepend)
      });
    }
    return { batch, threadsCount, messagesCount, pageInfoCount };
  }

  function getBaseOrigin() {
    if (typeof window !== 'undefined' && window.location && /^https?:$/i.test(window.location.protocol)) {
      return window.location.origin;
    }
    if (typeof location !== 'undefined' && location && /^https?:$/i.test(location.protocol)) {
      return location.origin;
    }
    return 'https://www.threads.com';
  }

  function extractJsonScriptsFromHtml(html) {
    const texts = [];
    if (!html || typeof html !== 'string') return texts;
    const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
    let m;
    while ((m = re.exec(html)) !== null) {
      const attrs = m[1] || '';
      if (!/type\s*=\s*["']application\/json["']/i.test(attrs)) continue;
      if (m[2]) texts.push(m[2]);
    }
    return texts;
  }

  let dmInboxInFlight = null;
  const dmThreadFetchInFlight = new Map();

  function fetchDmInbox() {
    if (dmInboxInFlight) return dmInboxInFlight;
    if (typeof fetch !== 'function') return Promise.resolve({ ok: false, reason: 'unavailable' });

    const inboxUrl = `${getBaseOrigin()}/messages`;
    const task = fetch(inboxUrl, {
      credentials: 'include',
      cache: 'no-store',
      headers: { Accept: 'text/html,application/xhtml+xml' }
    })
      .then((resp) => {
        const finalUrl = String(resp?.url || '');
        if (/\/login(?:\/|\?|$)/i.test(finalUrl)) {
          return { ok: false, reason: 'session_expired' };
        }
        if (!resp || !resp.ok) {
          return { ok: false, reason: 'http_error' };
        }
        return resp.text().then((html) => {
          const blocks = extractJsonScriptsFromHtml(html);
          const relevant = blocks.filter((raw) => {
            if (!raw || typeof raw !== 'string') return false;
            const hasSlideOrDm =
              raw.includes('get_slide_mailbox_') ||
              raw.includes('SlideThread') ||
              raw.includes('BarcelonaMessagesThreadListMailboxQuery') ||
              raw.includes('THMessagingViewerThread') ||
              raw.includes('threads_by_folder') ||
              raw.includes('direct_v2') ||
              raw.includes('thread_v2_id');
            if (!hasSlideOrDm) return false;
            if (
              raw.includes('SearchTypeaheadNullstate') &&
              !raw.includes('get_slide_mailbox_') &&
              !raw.includes('SlideThread')
            ) {
              return false;
            }
            return true;
          });

          relevant.sort((a, b) => {
            const pa = (a.includes('BarcelonaMessagesThreadListMailboxQuery') || a.includes('get_slide_mailbox_')) ? 1 : 0;
            const pb = (b.includes('BarcelonaMessagesThreadListMailboxQuery') || b.includes('get_slide_mailbox_')) ? 1 : 0;
            return pb - pa;
          });

          let threadsCount = 0;
          let messagesCount = 0;
          for (const raw of relevant) {
            try {
              const json = JSON.parse(raw);
              const res = ingestDmBatch(json, { source: 'dm-inbox-sjs', url: finalUrl || inboxUrl });
              if (res) {
                threadsCount += res.threadsCount;
                messagesCount += res.messagesCount;
              }
            } catch (_) {}
          }
          return { ok: true, threadsCount, messagesCount };
        });
      })
      .catch((err) => {
        console.warn('[TCO] fetchDmInbox failed:', err);
        return { ok: false, reason: 'network_error' };
      })
      .finally(() => {
        dmInboxInFlight = null;
      });

    dmInboxInFlight = task;
    return task;
  }

  function fetchDmThreadMessages(threadId) {
    const tid = String(threadId || '').trim();
    if (!tid) return Promise.resolve({ ok: false, reason: 'missing-id' });
    if (dmThreadFetchInFlight.has(tid)) return dmThreadFetchInFlight.get(tid);
    if (typeof fetch !== 'function') return Promise.resolve({ ok: false, reason: 'unavailable' });

    const origin = getBaseOrigin();
    const candidates = [
      `${origin}/messages/t/${encodeURIComponent(tid)}/`,
      `${origin}/messages/${encodeURIComponent(tid)}`
    ];

    const tryUrl = (url) =>
      fetch(url, {
        credentials: 'include',
        cache: 'no-store',
        headers: { Accept: 'text/html,application/xhtml+xml' }
      }).then((resp) => {
        const finalUrl = String(resp?.url || '');
        if (/\/login(?:\/|\?|$)/i.test(finalUrl)) {
          return { ok: false, reason: 'session_expired', messagesCount: 0 };
        }
        if (!resp || !resp.ok) {
          return { ok: false, reason: 'http_error', messagesCount: 0 };
        }
        return resp.text().then((html) => {
          const blocks = extractJsonScriptsFromHtml(html);
          let messagesCount = 0;
          let threadsCount = 0;
          for (const raw of blocks) {
            if (!raw || typeof raw !== 'string') continue;
            if (
              !raw.includes('SlideMessage') &&
              !raw.includes('TH1To1Message') &&
              !raw.includes('SlideThread') &&
              !raw.includes('get_slide_mailbox_') &&
              !raw.includes('THMessaging') &&
              !raw.includes('messages') &&
              !raw.includes(tid)
            ) {
              continue;
            }
            try {
              const json = JSON.parse(raw);
              const res = ingestDmBatch(json, { source: 'dm-thread-sjs', url: finalUrl || url }, tid);
              if (res) {
                threadsCount += res.threadsCount;
                messagesCount += res.messagesCount;
              }
            } catch (_) {}
          }
          return { ok: true, threadsCount, messagesCount };
        });
      });

    const task = tryUrl(candidates[0])
      .then((firstRes) => {
        if (firstRes?.reason === 'session_expired') return firstRes;
        if (firstRes?.ok && firstRes.messagesCount > 0) return firstRes;
        return tryUrl(candidates[1]).then((secRes) => {
          if (secRes?.reason === 'session_expired') return secRes;
          if (secRes?.ok) {
            return {
              ok: true,
              threadsCount: (firstRes?.threadsCount || 0) + (secRes.threadsCount || 0),
              messagesCount: (firstRes?.messagesCount || 0) + (secRes.messagesCount || 0)
            };
          }
          return firstRes?.ok ? firstRes : secRes;
        });
      })
      .catch((err) => {
        console.warn('[TCO] fetchDmThreadMessages failed:', err);
        return { ok: false, reason: 'network_error', messagesCount: 0 };
      })
      .finally(() => {
        dmThreadFetchInFlight.delete(tid);
      });

    dmThreadFetchInFlight.set(tid, task);
    return task;
  }

  const DM_QUERY_FRIENDLY_RE = /Slide.*Message|THMessaging.*Message|BarcelonaMessages|Direct.*Message|Thread.*Message|Message.*Pagination|MessageList/i;
  const DM_QUERY_BLACKLIST_RE = /ThreadList|Inbox|Mailbox|Folder|ThreadsByFolder|Pending|Request|Search/i;
  const DM_SEND_MUTATION_RE = /Send|Reply|Reaction|Unsend|Direct.*Mutation|Slide.*Mutation|THMessaging.*Mutation/i;
  const loggedDmSendShapes = new Set();
  const DM_THREAD_ID_KEYS = ['thread_id', 'threadId', 'threadID', 'thread_fbid', 'threadFbid', 'slide_thread_id', 'id'];
  const DM_CURSOR_KEYS = [
    'before',
    'after',
    'cursor',
    'start_cursor',
    'end_cursor',
    'prev_cursor',
    'oldest_cursor',
    'messages_before',
    'messages_after',
    'pagination_cursor'
  ];
  const DM_TS_KEYS = [
    'before_timestamp_ms',
    'max_timestamp_ms',
    'reference_timestamp_ms',
    'min_timestamp_ms',
    'timestamp_ms',
    'before_time_ms',
    'watermark_timestamp_ms'
  ];
  const DM_BACKWARD_CURSOR_RE = /^(?:before|start_cursor|prev_cursor|oldest_cursor|messages_before)$/i;
  const DM_FORWARD_CURSOR_RE = /^(?:after|end_cursor|messages_after)$/i;

  const dmRelaySessionCache = {
    lsd: '',
    fbDtsg: '',
    olderMessagesQuery: null
  };
  const dmOlderInFlight = new Map();

  function getCursorDirection(cursorKey) {
    const k = String(cursorKey || '').trim();
    if (DM_BACKWARD_CURSOR_RE.test(k)) return 'backward';
    if (DM_FORWARD_CURSOR_RE.test(k)) return 'forward';
    return 'generic';
  }

  function collectVarKeyNames(vars, maxDepth = 3) {
    if (!vars || typeof vars !== 'object' || Array.isArray(vars)) return [];
    const keys = [];
    const seen = new WeakSet();
    const walk = (obj, prefix, depth) => {
      if (!obj || typeof obj !== 'object' || Array.isArray(obj) || seen.has(obj)) return;
      seen.add(obj);
      for (const [k, v] of Object.entries(obj)) {
        const path = prefix ? `${prefix}.${k}` : k;
        if (depth < maxDepth && v && typeof v === 'object' && !Array.isArray(v)) {
          walk(v, path, depth + 1);
        } else {
          keys.push(path);
        }
      }
    };
    walk(vars, '', 0);
    return keys;
  }

  function inspectDmResponsePayloads(payloads) {
    let hasThreadsByFolder = false;
    let hasMessages = false;
    const list = Array.isArray(payloads) ? payloads : (payloads ? [payloads] : []);
    for (const root of list) {
      if (!root || typeof root !== 'object') continue;
      const stack = [root];
      const visited = new WeakSet();
      let steps = 0;
      while (stack.length && steps < 4000) {
        steps++;
        const cur = stack.pop();
        if (!cur || typeof cur !== 'object' || visited.has(cur)) continue;
        visited.add(cur);
        if (Array.isArray(cur)) {
          for (let i = cur.length - 1; i >= 0; i--) {
            if (cur[i] && typeof cur[i] === 'object') stack.push(cur[i]);
          }
          continue;
        }
        if (cur.threads_by_folder || cur.direct_inbox || Array.isArray(cur.inbox?.threads)) {
          hasThreadsByFolder = true;
        }
        if (
          Array.isArray(cur.messages?.edges) ||
          Array.isArray(cur.messages?.nodes) ||
          cur.__typename === 'SlideMessage' ||
          cur.__typename === 'TH1To1Message'
        ) {
          hasMessages = true;
        } else if (Array.isArray(cur.items) && cur.items.some((it) => it && typeof it === 'object' && (it.item_id || it.message_id || it.timestamp_ms || it.timestamp))) {
          hasMessages = true;
        } else if (Array.isArray(cur.edges) && cur.edges.some((e) => {
          const n = e?.node || e;
          const mi = n?.as_micg_interface || n;
          return Boolean(mi && (mi.message_id || mi.item_id || n?.__typename === 'SlideMessage' || mi.__typename === 'TH1To1Message'));
        })) {
          hasMessages = true;
        } else if (Array.isArray(cur.nodes) && cur.nodes.some((n) => {
          const mi = n?.as_micg_interface || n;
          return Boolean(mi && (mi.message_id || mi.item_id || n?.__typename === 'SlideMessage' || mi.__typename === 'TH1To1Message'));
        })) {
          hasMessages = true;
        }
        if (hasThreadsByFolder && hasMessages) break;
        const vals = Object.values(cur);
        for (let i = vals.length - 1; i >= 0; i--) {
          if (vals[i] && typeof vals[i] === 'object' && !visited.has(vals[i])) {
            stack.push(vals[i]);
          }
        }
      }
      if (hasThreadsByFolder && hasMessages) break;
    }
    return { hasThreadsByFolder, hasMessages };
  }

  function extractDmTokensFromDom() {
    if (dmRelaySessionCache.lsd && dmRelaySessionCache.fbDtsg) return;
    if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return;
    try {
      const scripts = document.querySelectorAll('script');
      for (const el of scripts) {
        if (isForeign(el)) continue;
        const txt = el?.textContent || '';
        if (!txt) continue;
        if (!dmRelaySessionCache.lsd && txt.includes('LSD')) {
          const m =
            txt.match(/\["LSD"\s*,\s*\[\]\s*,\s*\{\s*"token"\s*:\s*"([^"]+)"/) ||
            txt.match(/"LSD"[^}]{0,120}"token"\s*:\s*"([^"]+)"/);
          if (m?.[1]) dmRelaySessionCache.lsd = String(m[1]);
        }
        if (!dmRelaySessionCache.fbDtsg && txt.includes('DTSGInitialData')) {
          const m =
            txt.match(/\["DTSGInitialData"\s*,\s*\[\]\s*,\s*\{\s*"token"\s*:\s*"([^"]+)"/) ||
            txt.match(/"DTSGInitialData"[^}]{0,120}"token"\s*:\s*"([^"]+)"/);
          if (m?.[1]) dmRelaySessionCache.fbDtsg = String(m[1]);
        }
        if (dmRelaySessionCache.lsd && dmRelaySessionCache.fbDtsg) break;
      }
      if (!dmRelaySessionCache.fbDtsg && typeof document.querySelector === 'function') {
        const dtsgInput = document.querySelector('input[name="fb_dtsg"]');
        if (dtsgInput && !isForeign(dtsgInput) && dtsgInput.value) {
          dmRelaySessionCache.fbDtsg = String(dtsgInput.value);
        }
      }
    } catch (_) {}
  }

  const hasNonEmptyVarValue = (val) => val !== null && val !== undefined && String(val).trim() !== '';

  function findVarKey(vars, candidates, maxDepth = 3, opts = {}) {
    if (!vars || typeof vars !== 'object' || Array.isArray(vars)) return null;
    const requireNonEmpty = Boolean(opts?.requireNonEmpty);
    const queue = [{ obj: vars, pathPrefix: [], depth: 0 }];
    const seen = new WeakSet();
    while (queue.length) {
      const { obj, pathPrefix, depth } = queue.shift();
      if (!obj || typeof obj !== 'object' || Array.isArray(obj) || seen.has(obj)) continue;
      seen.add(obj);
      for (const k of candidates) {
        if (Object.prototype.hasOwnProperty.call(obj, k)) {
          if (requireNonEmpty && !hasNonEmptyVarValue(obj[k])) continue;
          return { key: k, path: [...pathPrefix, k] };
        }
      }
      if (depth < maxDepth) {
        for (const [k, v] of Object.entries(obj)) {
          if (v && typeof v === 'object' && !Array.isArray(v)) {
            queue.push({ obj: v, pathPrefix: [...pathPrefix, k], depth: depth + 1 });
          }
        }
      }
    }
    return null;
  }

  function inspectDmQueryVariables(vars, friendlyName = '') {
    const tidHit =
      findVarKey(vars, DM_THREAD_ID_KEYS, 3, { requireNonEmpty: true }) ||
      findVarKey(vars, DM_THREAD_ID_KEYS, 3);
    let curHit = findVarKey(vars, DM_CURSOR_KEYS, 3, { requireNonEmpty: true });
    const tsHit = findVarKey(vars, DM_TS_KEYS, 3, { requireNonEmpty: true });

    if (!curHit && !tsHit && /Pagination/i.test(String(friendlyName || '')) && vars && typeof vars === 'object') {
      const queue = [{ obj: vars, pathPrefix: [], depth: 0 }];
      const seen = new WeakSet();
      while (queue.length && !curHit) {
        const { obj, pathPrefix, depth } = queue.shift();
        if (!obj || typeof obj !== 'object' || Array.isArray(obj) || seen.has(obj)) continue;
        seen.add(obj);
        if (Object.prototype.hasOwnProperty.call(obj, 'after') && Number(obj.first) > 0 && obj.last == null) {
          curHit = { key: 'after', path: [...pathPrefix, 'after'] };
          break;
        }
        if (Object.prototype.hasOwnProperty.call(obj, 'before') && Number(obj.last) > 0 && obj.first == null) {
          curHit = { key: 'before', path: [...pathPrefix, 'before'] };
          break;
        }
        if (depth < 3) {
          for (const [k, v] of Object.entries(obj)) {
            if (v && typeof v === 'object' && !Array.isArray(v)) {
              queue.push({ obj: v, pathPrefix: [...pathPrefix, k], depth: depth + 1 });
            }
          }
        }
      }
    }

    return {
      threadIdKey: tidHit?.key || '',
      threadIdPath: tidHit?.path || null,
      cursorKey: curHit?.key || '',
      cursorPath: curHit?.path || null,
      timestampKey: tsHit?.key || '',
      timestampPath: tsHit?.path || null
    };
  }

  function cloneVarsWithDmParams(template, tid, cursor, oldestTs) {
    const vars = JSON.parse(JSON.stringify(template.variables || {}));
    const applyVal = (pathArr, fallbackKey, value) => {
      const path = Array.isArray(pathArr) && pathArr.length ? pathArr : (fallbackKey ? [fallbackKey] : null);
      if (!path || !path.length) return null;
      let target = vars;
      for (let i = 0; i < path.length - 1; i++) {
        const seg = path[i];
        if (!target || typeof target !== 'object') return null;
        target = target[seg];
      }
      const leaf = path[path.length - 1];
      if (!target || typeof target !== 'object') return null;
      const orig = target[leaf];
      if (typeof orig === 'number' && typeof value === 'number') {
        target[leaf] = value;
      } else if (typeof orig === 'number' && /^\d+$/.test(String(value))) {
        target[leaf] = Number(value);
      } else {
        target[leaf] = value;
      }
      return target;
    };
    applyVal(template.threadIdPath, template.threadIdKey, tid);
    if (template.cursorKey && cursor) {
      const curTarget = applyVal(template.cursorPath, template.cursorKey, cursor);
      if (curTarget) {
        if (DM_FORWARD_CURSOR_RE.test(template.cursorKey)) {
          for (const k of Object.keys(curTarget)) {
            if (DM_BACKWARD_CURSOR_RE.test(k)) curTarget[k] = null;
          }
        } else if (DM_BACKWARD_CURSOR_RE.test(template.cursorKey)) {
          for (const k of Object.keys(curTarget)) {
            if (DM_FORWARD_CURSOR_RE.test(k)) curTarget[k] = null;
          }
        }
      }
    }
    if (template.timestampKey && oldestTs > 0) {
      applyVal(template.timestampPath, template.timestampKey, oldestTs);
    }
    return vars;
  }

  function learnDmQueryFromMeta(meta, payloads = null) {
    if (!meta || typeof meta !== 'object') return false;
    if (typeof meta.lsd === 'string' && meta.lsd.trim()) {
      dmRelaySessionCache.lsd = meta.lsd.trim();
    }
    if (typeof meta.fbDtsg === 'string' && meta.fbDtsg.trim()) {
      dmRelaySessionCache.fbDtsg = meta.fbDtsg.trim();
    }
    const friendlyName = String(meta.friendlyName || '').trim();
    const docId = String(meta.docId || '').trim();
    const vars = meta.variables;
    const varKeys = collectVarKeyNames(vars);
    const { hasThreadsByFolder, hasMessages } = inspectDmResponsePayloads(payloads);

    if (
      TCO.isDevBuild?.() &&
      friendlyName &&
      DM_SEND_MUTATION_RE.test(friendlyName)
    ) {
      const shapeKey = `${friendlyName}:${docId || ''}`;
      if (!loggedDmSendShapes.has(shapeKey) && loggedDmSendShapes.size < 10) {
        loggedDmSendShapes.add(shapeKey);
        console.debug('[TCO-DM-SEND-SHAPE]', {
          friendlyName,
          docId: docId || null,
          varKeys
        });
      }
    }

    if (
      TCO.isDevBuild?.() &&
      friendlyName &&
      (DM_QUERY_FRIENDLY_RE.test(friendlyName) || DM_QUERY_BLACKLIST_RE.test(friendlyName) || hasThreadsByFolder || hasMessages)
    ) {
      console.debug('[TCO-DM-PAGE]', {
        event: 'seen',
        friendlyName,
        docId: docId || null,
        varKeys,
        hasThreadsByFolder,
        hasMessages
      });
    }

    if (!friendlyName || !docId || !vars || typeof vars !== 'object') return false;
    if (DM_QUERY_BLACKLIST_RE.test(friendlyName)) return false;
    if (hasThreadsByFolder || !hasMessages) return false;

    const info = inspectDmQueryVariables(vars, friendlyName);
    if (!info.threadIdKey || !(info.cursorKey || info.timestampKey)) return false;

    const prevQuery = dmRelaySessionCache.olderMessagesQuery;
    if (prevQuery && /Pagination/i.test(String(prevQuery.friendlyName || '')) && !/Pagination/i.test(friendlyName)) {
      return false;
    }

    try {
      dmRelaySessionCache.olderMessagesQuery = {
        friendlyName,
        docId,
        variables: JSON.parse(JSON.stringify(vars)),
        ...info
      };
      if (TCO.isDevBuild?.()) {
        console.debug('[TCO-DM-PAGE]', {
          event: 'learn',
          friendlyName,
          docId,
          threadIdKey: info.threadIdKey,
          cursorKey: info.cursorKey || null,
          timestampKey: info.timestampKey || null
        });
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  function parseGraphqlResponseChunks(rawText) {
    if (typeof rawText !== 'string' || !rawText) return [];
    if (TCO.RelayParser?.parseTapMessagePayloads) {
      return TCO.RelayParser.parseTapMessagePayloads({ rawText });
    }
    const cleaned = rawText.replace(/^\s*for\s*\(\s*;\s*;\s*\)\s*;\s*/, '').trim();
    if (!cleaned) return [];
    try {
      const obj = JSON.parse(cleaned);
      return obj && typeof obj === 'object' ? [obj] : [];
    } catch (_) {
      return [];
    }
  }

  if (typeof window.addEventListener === 'function') {
    window.addEventListener('message', (event) => {
      if (event.source !== window || event.data?.source !== 'tco-net-tap') return;
      const payloads = TCO.RelayParser?.parseTapMessagePayloads
        ? TCO.RelayParser.parseTapMessagePayloads(event.data)
        : (event.data.payload ? [event.data.payload] : []);
      const meta = event.data.meta || null;
      if (meta) learnDmQueryFromMeta(meta, payloads);
      const { hasThreadsByFolder, hasMessages } = inspectDmResponsePayloads(payloads);
      const fname = String(meta?.friendlyName || '');
      const tapUrl = String(meta?.url || '');
      const isDmPacket = Boolean(
        hasMessages ||
        hasThreadsByFolder ||
        (fname && (DM_QUERY_FRIENDLY_RE.test(fname) || DM_QUERY_BLACKLIST_RE.test(fname))) ||
        /direct_v2|\/messages(?:\/|\?|$)/i.test(tapUrl)
      );
      if (!isDmPacket) return;
      for (const payload of payloads) {
        try {
          ingestDmBatch(payload, meta);
        } catch (err) {
          console.warn('[TCO] normalizeDmPayload error:', err);
        }
      }
    });
  }

  function readDmSnapshot() {
    const activeThreadId = getDmThreadId();
    const rawThreads = TCO.Store?.getDmThreads?.() || [];
    const threads = rawThreads.map((t) => ({ ...t, isActive: t.id === activeThreadId }));

    let activeChat = null;
    if (activeThreadId) {
      const msgs = TCO.Store?.getDmMessages?.(activeThreadId) || [];
      const matched = threads.find((t) => t.id === activeThreadId) || null;
      activeChat = {
        threadId: activeThreadId,
        partnerName: matched?.name || matched?.partnerUsername || 'Direct Message',
        partnerUsername: matched?.partnerUsername || '',
        messages: msgs,
        canReply: Boolean(activeThreadId && findDmInput())
      };
    }

    return {
      schemaVersion: TCO.Schema.SCHEMA_VERSION,
      pageType: 'dm',
      feedKind: 'dm',
      sidebar: { trending: [], suggested: [] },
      dm: { activeThreadId, threads, activeChat }
    };
  }

  // ---- DM Action Drivers ----
  let dmPageNavInFlight = null;
  let dmThreadNavSeq = 0;

  const waitMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function clickWithoutWindowScroll(el) {
    if (!el || typeof el.click !== 'function') return;
    const prevActive = (
      document.activeElement &&
      document.activeElement !== document.body &&
      document.activeElement.closest?.('#tco-app-root')
    ) ? document.activeElement : null;
    const sx = window.scrollX || 0;
    const sy = window.scrollY || 0;
    try {
      el.click();
    } catch (_) {}
    if (typeof window.scrollTo === 'function') {
      window.scrollTo(sx, sy);
    }
    const restore = () => {
      if (typeof window.scrollTo === 'function') {
        window.scrollTo(sx, sy);
      }
      if (prevActive && (!document.contains || document.contains(prevActive)) && typeof prevActive.focus === 'function') {
        try { prevActive.focus({ preventScroll: true }); } catch (_) {}
      }
    };
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(restore);
    } else {
      setTimeout(restore, 0);
    }
  }

  function extractAnchorPath(a) {
    const rawHref = (a?.getAttribute?.('href') || '').trim();
    if (!rawHref) return '';
    try {
      const base = /^https?:$/i.test(location.protocol) ? location.origin : 'https://www.threads.com';
      const u = new URL(rawHref, base);
      return u.pathname || '';
    } catch (_) {
      return rawHref.split('?')[0].split('#')[0];
    }
  }

  function isVisibleNavControl(el) {
    if (!el || isForeign(el) || el.closest('[hidden], [aria-hidden="true"]')) return false;
    const r = el.getBoundingClientRect?.();
    return Boolean(r && r.width > 0 && r.height > 0);
  }

  function findMessagesNavControl() {
    const anchors = Array.from(document.querySelectorAll('a[href]'))
      .filter((a) => !isForeign(a) && !a.closest('[data-pressable-container="true"], [role="dialog"]'))
      .filter((a) => /^\/messages(?:\/|$)/i.test(extractAnchorPath(a)));

    const exactLinks = anchors.filter((a) => /^\/messages\/?$/i.test(extractAnchorPath(a)));
    const visibleExact = exactLinks.filter(isVisibleNavControl);
    const inNav = (el) => Boolean(el.closest('nav, [role="navigation"], [role="tablist"], aside, header'));
    const pick =
      visibleExact.find(inNav) ||
      visibleExact[0] ||
      exactLinks.find(inNav) ||
      exactLinks[0] ||
      anchors.find((a) => isVisibleNavControl(a) && inNav(a)) ||
      anchors.find(isVisibleNavControl) ||
      anchors.find(inNav) ||
      anchors[0] ||
      null;
    if (pick) return pick;

    const msgLabelPat = /^(Messages|Direct|Chat|Inbox|訊息|私訊|聊天室)$/i;
    return Array.from(document.querySelectorAll('button, [role="button"], [role="link"]'))
      .filter((el) => isVisibleNavControl(el) && !el.closest('[data-pressable-container="true"], [role="dialog"]'))
      .find((el) => {
        const lbl = (controlLabel(el) || el.textContent || '').trim();
        return Boolean(lbl && msgLabelPat.test(lbl));
      }) || null;
  }

  function escapeRegex(s) {
    return String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function findNativeDmThreadEl(threadId) {
    const tid = String(threadId || '').trim();
    if (!tid) return null;

    const cached = dmThreadIndex.get(tid);
    if (cached && document.contains(cached) && !isForeign(cached)) {
      return cached;
    }

    const threadPathRe = new RegExp(`^/messages/t/${escapeRegex(tid)}(?:/|$)`, 'i');
    const links = Array.from(document.querySelectorAll('a[href]'))
      .filter((a) => !isForeign(a) && !a.closest('[hidden]'))
      .filter((a) => {
        const p = extractAnchorPath(a);
        return threadPathRe.test(p) || String(a.getAttribute('href') || '').includes(`/messages/t/${tid}`);
      });
    const freshLink =
      links.find((a) => {
        const r = a.getBoundingClientRect?.();
        return Boolean(r && r.width >= 120 && r.height > 0);
      }) ||
      links.find(isVisibleNavControl) ||
      links[0] ||
      null;
    if (freshLink) {
      dmThreadIndex.set(tid, freshLink);
      return freshLink;
    }

    const rowCached = dmRowIndex?.get?.(tid);
    if (rowCached && document.contains(rowCached) && !isForeign(rowCached)) {
      return rowCached;
    }

    const threads = TCO.Store?.getDmThreads?.() || [];
    const matched = threads.find((t) => String(t?.id || '') === tid);
    const nameTargets = [matched?.name, matched?.partnerUsername]
      .map((s) => String(s || '').trim())
      .filter((s) => s.length >= 2 && !/^Thread\s+\S+$/i.test(s) && !/^Direct Message$/i.test(s));
    if (!nameTargets.length) return null;

    const scope = document.querySelector('[role="main"]') || document.body;
    const rows = Array.from(scope.querySelectorAll('[role="row"], [role="listitem"], [role="link"], [role="button"], a[href^="/messages"]'))
      .filter((el) => !isForeign(el) && !el.closest('[hidden], [role="grid"]'));
    for (const targetName of nameTargets) {
      const lower = targetName.toLowerCase();
      const hit = rows.find((el) => {
        const txt = String(el.textContent || '').trim().toLowerCase();
        if (!txt) return false;
        return txt === lower || txt.startsWith(lower) || txt.includes(lower);
      });
      if (hit) {
        dmRowIndex?.set?.(tid, hit);
        return hit;
      }
    }
    return null;
  }

  function navigateMessages() {
    if (isOnMessagesPage()) return true;
    const pick = findMessagesNavControl();
    if (pick) {
      clickWithoutWindowScroll(pick);
      return true;
    }
    return false;
  }

  function openDmThread(threadId, _opts = {}) {
    const tid = String(threadId || '').trim();
    if (!tid) return false;
    if (getDmThreadId() === tid) return true;
    const el = findNativeDmThreadEl(tid);
    if (el) {
      clickWithoutWindowScroll(el);
      return true;
    }
    return false;
  }

  async function ensureNativeDmPage({ timeoutMs = 2500 } = {}) {
    if (isOnMessagesPage()) return true;
    if (dmPageNavInFlight) return dmPageNavInFlight;

    const task = (async () => {
      const deadline = Date.now() + timeoutMs;
      let clickedAt = 0;
      const tryClick = () => {
        const ctrl = findMessagesNavControl();
        if (ctrl) {
          clickWithoutWindowScroll(ctrl);
          clickedAt = Date.now();
          return true;
        }
        return false;
      };
      tryClick();

      while (Date.now() < deadline) {
        if (isOnMessagesPage()) return true;
        if (!clickedAt || Date.now() - clickedAt >= 450) {
          tryClick();
        }
        await waitMs(80);
      }
      return isOnMessagesPage();
    })().finally(() => {
      dmPageNavInFlight = null;
    });

    dmPageNavInFlight = task;
    return task;
  }

  async function ensureNativeDmThread(threadId, { timeoutMs = 3000 } = {}) {
    const tid = String(threadId || '').trim();
    if (!tid) return ensureNativeDmPage({ timeoutMs });

    const seq = ++dmThreadNavSeq;
    if (getDmThreadId() === tid && findDmScrollTargets().targets.length > 0) {
      return true;
    }

    const onDmPage = await ensureNativeDmPage({ timeoutMs: Math.min(2500, timeoutMs) });
    if (seq !== dmThreadNavSeq || !onDmPage) return false;

    const deadline = Date.now() + timeoutMs;
    let lastClickAt = 0;
    while (Date.now() < deadline) {
      if (seq !== dmThreadNavSeq || !isOnMessagesPage()) return false;
      const curTid = getDmThreadId();
      if (curTid === tid) {
        const { targets } = findDmScrollTargets();
        if (targets.length > 0) return true;
      } else if (!lastClickAt || Date.now() - lastClickAt >= 700) {
        const el = findNativeDmThreadEl(tid);
        if (el) {
          clickWithoutWindowScroll(el);
          lastClickAt = Date.now();
        }
      }
      await waitMs(100);
    }

    return Boolean(
      seq === dmThreadNavSeq &&
      isOnMessagesPage() &&
      getDmThreadId() === tid &&
      findDmScrollTargets().targets.length > 0
    );
  }

  function dmScrollContainers(grid) {
    const list = [];
    if (!grid) return list;
    const probes = [grid, grid.firstElementChild];
    let cur = grid.parentElement;
    for (let i = 0; i < 5 && cur && cur !== document.body; i++, cur = cur.parentElement) probes.push(cur);
    for (const el of probes) {
      if (!el) continue;
      const oy = getComputedStyle(el).overflowY;
      if ((oy === 'auto' || oy === 'scroll' || el === grid) && el.scrollHeight > el.clientHeight + 10) {
        list.push(el);
      }
    }
    return list.length ? list : [grid];
  }

  function activeDmGrid() {
    return Array.from(document.querySelectorAll('[role="grid"]'))
      .filter((g) => !isForeign(g) && !g.closest('[hidden]'))
      .find((g) => g.getBoundingClientRect().height >= 80) || null;
  }

  function findDmScrollTargets() {
    const grid = activeDmGrid();
    if (grid) {
      const fromGrid = dmScrollContainers(grid).filter((el) => el && el.scrollHeight > el.clientHeight + 10);
      if (fromGrid.length) return { grid, targets: fromGrid };
    }
    const scope = document.querySelector('[role="main"]') || document.body;
    const candidates = Array.from(scope.querySelectorAll('[role="log"], [role="grid"], div'))
      .filter((el) => !isForeign(el) && !el.closest('[hidden]'))
      .filter((el) => {
        if (el.scrollHeight <= el.clientHeight + 20) return false;
        const oy = getComputedStyle(el).overflowY;
        if (oy !== 'auto' && oy !== 'scroll') return false;
        const r = el.getBoundingClientRect();
        return r.height >= 120 && r.width >= 180;
      });
    candidates.sort((a, b) => b.getBoundingClientRect().width - a.getBoundingClientRect().width);
    const targets = candidates.length ? [candidates[0]] : (grid ? dmScrollContainers(grid) : []);
    return { grid: grid || targets[0] || null, targets };
  }

  async function loadOlderViaGraphql(tid, store, pageInfo) {
    extractDmTokensFromDom();
    const q = dmRelaySessionCache.olderMessagesQuery;
    const tokenReady = Boolean(dmRelaySessionCache.lsd || dmRelaySessionCache.fbDtsg);
    if (!q || !tokenReady || typeof fetch !== 'function') return null;

    const dir = getCursorDirection(q.cursorKey);
    if (dir === 'backward' && pageInfo?.hasPreviousPage === false && pageInfo?.fromInboxList === false && pageInfo?.hasMore === false) {
      return { ok: true, via: 'exhausted', addedCount: 0, hasMore: false };
    }
    if (dir === 'forward' && pageInfo?.hasNextPage === false && pageInfo?.fromInboxList === false && pageInfo?.hasMore === false) {
      return { ok: true, via: 'exhausted', addedCount: 0, hasMore: false };
    }

    const cursor = dir === 'backward'
      ? String(pageInfo?.startCursor || pageInfo?.cursor || '').trim()
      : (dir === 'forward'
        ? String(pageInfo?.endCursor || pageInfo?.cursor || '').trim()
        : String(pageInfo?.startCursor || pageInfo?.endCursor || pageInfo?.cursor || '').trim());
    const oldestTs = Number(pageInfo?.oldestTimestampMs || 0);
    const canUseCursor = Boolean(q.cursorKey && cursor);
    const canUseTs = Boolean(q.timestampKey && oldestTs > 0);
    if (!canUseCursor && !canUseTs) return null;

    const clearMismatchedQuery = (reason, extra = {}) => {
      dmRelaySessionCache.olderMessagesQuery = null;
      if (TCO.isDevBuild?.()) {
        console.debug('[TCO-DM-PAGE]', {
          event: 'graphql-mismatch-fallback',
          reason,
          friendlyName: q.friendlyName,
          docId: q.docId,
          ...extra
        });
      }
    };

    const vars = cloneVarsWithDmParams(q, tid, canUseCursor ? cursor : '', canUseTs ? oldestTs : 0);
    const body = new URLSearchParams();
    body.set('doc_id', q.docId);
    body.set('fb_api_req_friendly_name', q.friendlyName);
    body.set('variables', JSON.stringify(vars));
    body.set('server_timestamps', 'true');
    body.set('fb_api_caller_class', 'RelayModern');
    if (dmRelaySessionCache.lsd) body.set('lsd', dmRelaySessionCache.lsd);
    if (dmRelaySessionCache.fbDtsg) body.set('fb_dtsg', dmRelaySessionCache.fbDtsg);

    const headers = {
      'Content-Type': 'application/x-www-form-urlencoded',
      'X-FB-Friendly-Name': q.friendlyName,
      'X-IG-App-ID': '238260118697367'
    };
    if (dmRelaySessionCache.lsd) headers['X-FB-LSD'] = dmRelaySessionCache.lsd;
    if (typeof document !== 'undefined' && typeof document.cookie === 'string') {
      const csrfMatch = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/);
      if (csrfMatch?.[1]) {
        try {
          headers['X-CSRFToken'] = decodeURIComponent(csrfMatch[1]);
        } catch (_) {
          headers['X-CSRFToken'] = csrfMatch[1];
        }
      }
    }

    const resp = await fetch(`${getBaseOrigin()}/api/graphql`, {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers,
      body: body.toString()
    });
    const finalUrl = String(resp?.url || '');
    if (resp?.status === 401 || resp?.status === 403 || /\/login(?:\/|\?|$)/i.test(finalUrl)) {
      return { ok: false, via: 'graphql', addedCount: 0, reason: 'session_expired' };
    }
    if (!resp || !resp.ok) {
      clearMismatchedQuery('http_error', { status: resp?.status || 0 });
      return null;
    }

    const rawText = await resp.text();
    const chunks = parseGraphqlResponseChunks(rawText);
    if (!chunks.length) {
      clearMismatchedQuery('empty_chunks');
      return null;
    }

    const hasGraphqlError = chunks.some((c) => Array.isArray(c?.errors) && c.errors.length > 0);
    const { hasThreadsByFolder, hasMessages } = inspectDmResponsePayloads(chunks);
    if (hasThreadsByFolder || (!hasMessages && hasGraphqlError) || !hasMessages) {
      clearMismatchedQuery(hasGraphqlError ? 'graphql_errors' : (hasThreadsByFolder ? 'inbox_payload' : 'no_message_connection'), {
        hasThreadsByFolder,
        hasMessages
      });
      return null;
    }

    const reqMeta = {
      friendlyName: q.friendlyName,
      docId: q.docId,
      variables: vars,
      source: 'dm-graphql-older'
    };
    const beforeCount = (store?.getDmMessages?.(tid) || []).length;
    if (store) store.dmOlderWindowUntil = Date.now() + 4500;

    const pageDirection = (dir === 'backward' || dir === 'forward')
      ? dir
      : ((!canUseCursor && canUseTs) ? 'backward' : '');
    let gotThreadOutput = false;
    for (const chunk of chunks) {
      if (!chunk || typeof chunk !== 'object') continue;
      if (chunk.errors?.length && !chunk.data) continue;
      const res = ingestDmBatch(chunk, reqMeta, null, {
        targetThreadId: tid,
        source: 'dm-graphql-older',
        preferPrepend: true,
        pageDirection
      });
      const hasTidMsgs = Boolean(res?.batch?.collections?.dmMessageIdsByThreadId?.[tid]);
      const hasTidPageInfo = Boolean(res?.batch?.collections?.dmPageInfoByThreadId?.[tid]);
      if (hasTidMsgs || hasTidPageInfo) {
        gotThreadOutput = true;
      }
    }

    if (!gotThreadOutput) {
      clearMismatchedQuery('no_thread_output');
      return null;
    }

    const afterCount = (store?.getDmMessages?.(tid) || []).length;
    const addedCount = Math.max(0, afterCount - beforeCount);
    const nextPi = store?.getDmPageInfo?.(tid);
    if (TCO.isDevBuild?.()) {
      console.debug('[TCO-DM-PAGE]', {
        event: 'load',
        via: 'graphql',
        friendlyName: q.friendlyName,
        docId: q.docId,
        threadIdKey: q.threadIdKey,
        cursorKey: q.cursorKey || null,
        timestampKey: q.timestampKey || null,
        addedCount,
        hasMore: nextPi?.hasMore
      });
    }
    return {
      ok: true,
      via: 'graphql',
      addedCount,
      hasMore: nextPi?.hasMore
    };
  }

  async function loadOlderViaSpaScroll(tid, store, beforeCount) {
    let { grid, targets } = findDmScrollTargets();
    if (!targets.length || (tid && getDmThreadId() !== tid)) {
      const ready = tid
        ? await ensureNativeDmThread(tid)
        : await ensureNativeDmPage();
      if (!ready) {
        return { ok: false, via: 'spa-scroll', addedCount: 0, hasMore: store?.getDmPageInfo?.(tid)?.hasMore };
      }
      ({ grid, targets } = findDmScrollTargets());
    }
    if (!targets.length) {
      return { ok: false, via: 'spa-scroll', addedCount: 0, hasMore: store?.getDmPageInfo?.(tid)?.hasMore };
    }

    const nudgeToOlderEdge = (el, toEdge) => {
      let colRev = false;
      try {
        const st = getComputedStyle(el);
        const childSt = el.firstElementChild ? getComputedStyle(el.firstElementChild) : null;
        colRev = st.flexDirection === 'column-reverse' || childSt?.flexDirection === 'column-reverse';
      } catch (_) {}

      const scrollable = Math.max(0, (el.scrollHeight || 0) - (el.clientHeight || 0));
      const awayDist = Math.min(360, Math.max(160, Math.floor(scrollable * 0.5)));

      if (colRev) {
        el.scrollTop = toEdge ? -el.scrollHeight : Math.min(0, -scrollable + awayDist);
      } else {
        el.scrollTop = toEdge ? 0 : Math.min(awayDist, scrollable);
      }
      el.dispatchEvent(new Event('scroll', { bubbles: true }));
      if (toEdge && typeof WheelEvent === 'function') {
        try {
          el.dispatchEvent(new WheelEvent('wheel', { deltaY: -600, bubbles: true, cancelable: true }));
        } catch (_) {}
      }
    };

    if (store) store.dmOlderWindowUntil = Date.now() + 4500;
    for (const el of targets) nudgeToOlderEdge(el, false);
    const triggerOlder = () => {
      for (const el of targets) nudgeToOlderEdge(el, true);
      const spinner = grid?.querySelector('[role="status"], [role="progressbar"]');
      if (spinner) {
        try { spinner.scrollIntoView({ block: 'start', behavior: 'instant' }); } catch (_) {}
      }
    };
    await waitMs(90);
    triggerOlder();
    setTimeout(triggerOlder, 240);

    const pollDeadline = Date.now() + 2000;
    while (Date.now() < pollDeadline) {
      await waitMs(200);
      const curLen = (store?.getDmMessages?.(tid) || []).length;
      const curPi = store?.getDmPageInfo?.(tid);
      if (curLen > beforeCount || curPi?.hasMore === false) break;
    }

    const afterCount = (store?.getDmMessages?.(tid) || []).length;
    const addedCount = Math.max(0, afterCount - beforeCount);
    const nextPi = store?.getDmPageInfo?.(tid);
    if (TCO.isDevBuild?.()) {
      console.debug('[TCO-DM-PAGE]', {
        event: 'load',
        via: 'spa-scroll',
        addedCount,
        hasMore: nextPi?.hasMore
      });
    }
    return {
      ok: true,
      via: 'spa-scroll',
      addedCount,
      hasMore: nextPi?.hasMore
    };
  }

  async function loadOlderDm(threadId) {
    const store = TCO.Store?.getActive?.() || null;
    const tid = String(
      threadId ||
      store?.dmActiveThreadId ||
      getDmThreadId() ||
      ''
    ).trim();
    if (!tid) {
      return { ok: false, via: 'none', addedCount: 0, reason: 'no_thread' };
    }

    if (dmOlderInFlight.has(tid)) {
      return dmOlderInFlight.get(tid);
    }

    const pi = store?.getDmPageInfo?.(tid);
    if (pi && pi.hasMore === false) {
      return { ok: true, via: 'exhausted', addedCount: 0, hasMore: false };
    }

    const task = (async () => {
      const beforeCount = (store?.getDmMessages?.(tid) || []).length;
      store?.setDmPageLoading?.(tid, true);
      if (store) store.dmOlderWindowUntil = Date.now() + 4500;

      // Track 1: pure GraphQL pagination (zero background SPA switch)
      try {
        const gqlRes = await loadOlderViaGraphql(tid, store, pi);
        if (gqlRes) return gqlRes;
      } catch (err) {
        if (TCO.isDevBuild?.()) {
          console.debug('[TCO-DM-PAGE]', { event: 'graphql-fallback', error: String(err?.message || err) });
        }
      }

      // Track 2: SPA cold-start fallback (learns olderMessagesQuery via net-tap)
      return loadOlderViaSpaScroll(tid, store, beforeCount);
    })()
      .catch((err) => ({ ok: false, via: 'error', addedCount: 0, reason: String(err?.message || 'error') }))
      .finally(() => {
        dmOlderInFlight.delete(tid);
        store?.setDmPageLoading?.(tid, false);
      });

    dmOlderInFlight.set(tid, task);
    return task;
  }

  function scrollDmLatest() {
    const grid = activeDmGrid();
    if (!grid) return false;
    for (const el of dmScrollContainers(grid)) {
      el.scrollTop = el.scrollHeight;
      el.dispatchEvent(new Event('scroll', { bubbles: true }));
    }
    return true;
  }

  let sendLocked = false;

  const normText = (s) => String(s || '').replace(/\s+/g, ' ').trim();

  function getAllBtnLabels(el) {
    if (!el) return [];
    const labels = new Set();
    const add = (val) => {
      const n = normText(val);
      if (n) labels.add(n);
    };
    add(controlLabel(el));
    add(el.getAttribute?.('aria-label'));
    add(el.getAttribute?.('title'));
    if (typeof el.querySelectorAll === 'function') {
      for (const svg of el.querySelectorAll('svg[aria-label]')) {
        add(svg.getAttribute?.('aria-label'));
      }
      for (const titleEl of el.querySelectorAll('svg title')) {
        add(titleEl.textContent);
      }
    }
    add(el.innerText);
    add(el.textContent);
    return Array.from(labels);
  }

  const REPLY_BTN_RE = /^(Reply|Reply to|Reply to message|回覆|回覆訊息|回复)$/i;
  const MORE_BTN_RE = /^(More|More options|更多|更多選項)$/i;
  const NON_REPLY_BTN_RE = /^(React|Emoji|Add reaction|Edit|Copy|Unsend|Delete|表情|心情|編輯|複製|收回|刪除)/i;
  const CANCEL_REPLY_RE = /^(Cancel reply|Remove reply|Cancel|Close|取消回覆|取消回复|移除回覆|取消|關閉|关闭)$/i;
  const REPLYING_TEXT_RE = /replying\s+to|正在回覆|回覆給|已選擇回覆/i;
  const PLACEHOLDER_MSG_RE = /^\[(Media|Attachment|Shared Post)\]$/i;

  function getVisibleSmallRowButtons(row) {
    if (!row || typeof row.querySelectorAll !== 'function') return [];
    return Array.from(row.querySelectorAll('button, [role="button"]'))
      .filter((b) => {
        if (isForeign(b) || b.closest?.('[hidden]')) return false;
        const r = b.getBoundingClientRect?.();
        return Boolean(r && r.width >= 16 && r.width <= 48 && r.height >= 16 && r.height <= 48);
      })
      .sort((a, b) => (a.getBoundingClientRect?.().left || 0) - (b.getBoundingClientRect?.().left || 0));
  }

  function hoverRowForToolbar(row) {
    if (!row) return;
    let bubble = row.querySelector?.('[dir="auto"]') || row.querySelector?.('a[href*="/post/"], a[href*="/t/"]') || null;
    if (!bubble && typeof row.querySelectorAll === 'function') {
      let bestArea = 0;
      for (const el of row.querySelectorAll('img, video')) {
        if (isForeign(el) || el.closest?.('[hidden]')) continue;
        const r = el.getBoundingClientRect?.();
        if (!r || r.width < 48 || r.height <= 0) continue;
        const area = r.width * r.height;
        if (area > bestArea) {
          bestArea = area;
          bubble = el;
        }
      }
    }
    if (!bubble) bubble = row;

    const hoverChain = [];
    let curHover = bubble;
    for (let depth = 0; depth < 10 && curHover; depth++) {
      hoverChain.push(curHover);
      if (curHover === row) break;
      curHover = curHover.parentElement;
    }
    if (!hoverChain.includes(row)) hoverChain.push(row);

    for (const node of hoverChain) {
      const rect = node.getBoundingClientRect?.();
      const clientX = rect ? rect.left + rect.width / 2 : 0;
      const clientY = rect ? rect.top + rect.height / 2 : 0;
      if (typeof PointerEvent === 'function') {
        for (const [evName, bubbles] of [['pointerover', true], ['pointerenter', false], ['pointermove', true]]) {
          try {
            node.dispatchEvent(new PointerEvent(evName, { bubbles, cancelable: true, clientX, clientY, pointerType: 'mouse' }));
          } catch (_) {}
        }
      }
      for (const [evName, bubbles] of [['mouseover', true], ['mouseenter', false], ['mousemove', true]]) {
        try {
          node.dispatchEvent(new MouseEvent(evName, { bubbles, cancelable: true, clientX, clientY }));
        } catch (_) {}
      }
    }
  }

  function pickRowMoreButton(row) {
    const smallBtns = getVisibleSmallRowButtons(row);
    if (!smallBtns.length) return null;

    const labeledHit = smallBtns.find((b) => getAllBtnLabels(b).some((lbl) => MORE_BTN_RE.test(lbl)));
    if (labeledHit) return labeledHit;

    const structHit = smallBtns.find((b) => {
      const popup = String(b.getAttribute?.('aria-haspopup') || '').trim().toLowerCase();
      if (popup !== 'dialog') return false;
      const svg = b.querySelector?.('svg');
      if (!svg || typeof svg.querySelectorAll !== 'function') return false;
      return svg.querySelectorAll('path, circle, line, polyline, polygon, rect').length === 1;
    });
    return structHit || null;
  }

  function pickRowReplyButton(row) {
    const smallBtns = getVisibleSmallRowButtons(row);
    if (!smallBtns.length) return null;

    const labeledHit = smallBtns.find((b) => getAllBtnLabels(b).some((lbl) => REPLY_BTN_RE.test(lbl)));
    if (labeledHit) return labeledHit;

    const candidates = smallBtns.filter((b) => {
      const labels = getAllBtnLabels(b);
      if (labels.some((lbl) => MORE_BTN_RE.test(lbl) || NON_REPLY_BTN_RE.test(lbl))) return false;
      const popup = String(b.getAttribute?.('aria-haspopup') || '').trim().toLowerCase();
      if (popup === 'dialog' || popup === 'menu') return false;
      if (!b.querySelector?.('svg')) return false;
      return true;
    });
    if (!candidates.length) return null;
    if (candidates.length === 1) return candidates[0];

    const singlePrim = candidates.filter((b) => {
      const svg = b.querySelector?.('svg');
      if (!svg || typeof svg.querySelectorAll !== 'function') return false;
      return svg.querySelectorAll('path, circle, line, polyline, polygon, rect').length === 1;
    });
    let pool = singlePrim.length ? singlePrim : candidates;
    if (pool.length === 1) return pool[0];
    const moreBtn = pickRowMoreButton(row);
    if (moreBtn) {
      const shared = pool.filter((b) =>
        (moreBtn.parentElement && b.parentElement === moreBtn.parentElement) ||
        (moreBtn.parentElement?.parentElement && b.parentElement?.parentElement === moreBtn.parentElement.parentElement)
      );
      if (shared.length) pool = shared;
      if (pool.length === 1) return pool[0];
    }
    if (smallBtns.length === 3 && pool.includes(smallBtns[1])) return smallBtns[1];
    return pool[0];
  }

  function findNativeMsgRow(msgId, fallbackText = '') {
    const isValidRow = (el) => {
      if (!el || !document.contains(el) || isForeign(el) || el.closest?.('[hidden]')) return false;
      const r = el.getBoundingClientRect?.();
      return Boolean(r && r.height >= 16);
    };

    const cached = msgId ? dmRowIndex.get(msgId) : null;
    if (isValidRow(cached)) return cached;

    const grid = activeDmGrid();
    if (!grid) return null;

    let rawRows = grid.firstElementChild ? Array.from(grid.firstElementChild.children) : [];
    if (!rawRows.length && typeof grid.querySelectorAll === 'function') {
      rawRows = Array.from(grid.querySelectorAll('[role="row"]'));
    }
    const rows = rawRows.filter(isValidRow);
    if (!rows.length) return null;

    const tid = getDmThreadId();
    const targetMsg = tid && msgId ? (TCO.Store?.getDmMessages?.(tid) || []).find((m) => m.id === msgId) : null;
    const msgTextNorm = normText(targetMsg?.text);
    const fbNorm = normText(fallbackText);
    const needle = msgTextNorm || (fbNorm && !PLACEHOLDER_MSG_RE.test(fbNorm) ? fbNorm : '');

    let matched = null;
    if (needle) {
      for (let i = rows.length - 1; i >= 0; i--) {
        const r = rows[i];
        const autoNodes = typeof r.querySelectorAll === 'function' ? Array.from(r.querySelectorAll('[dir="auto"]')) : [];
        const hasExactAuto = autoNodes.some((n) => normText(n.innerText || n.textContent) === needle);
        if (hasExactAuto || normText(r.innerText || r.textContent) === needle) {
          matched = r;
          break;
        }
      }
      if (!matched) {
        for (let i = rows.length - 1; i >= 0; i--) {
          const r = rows[i];
          if (normText(r.innerText || r.textContent).includes(needle)) {
            matched = r;
            break;
          }
        }
      }
    } else if (Array.isArray(targetMsg?.media) && targetMsg.media.length) {
      const mediaUrl = String(targetMsg.media[0]?.url || targetMsg.media[0]?.poster || '').trim();
      const basePath = mediaUrl.split(/[?#]/)[0];
      const token = basePath.split('/').pop() || '';
      if (token.length >= 10) {
        for (let i = rows.length - 1; i >= 0; i--) {
          const r = rows[i];
          const mediaEls = typeof r.querySelectorAll === 'function'
            ? Array.from(r.querySelectorAll('img[src], video[src], video[poster]'))
            : [];
          const hit = mediaEls.some((el) => {
            const src = String(el.getAttribute?.('src') || el.src || '');
            const poster = String(el.getAttribute?.('poster') || el.poster || '');
            return src.includes(token) || poster.includes(token);
          });
          if (hit) {
            matched = r;
            break;
          }
        }
      }
    }

    if (!matched && Array.isArray(targetMsg?.sharedPosts) && targetMsg.sharedPosts.length) {
      const sharedList = targetMsg.sharedPosts;
      // (a) Post code link
      for (const sp of sharedList) {
        if (!sp?.url) continue;
        const m = String(sp.url).match(/\/(?:post|t)\/([A-Za-z0-9_-]+)/i);
        const code = m?.[1] || '';
        if (!code) continue;
        for (let i = rows.length - 1; i >= 0; i--) {
          const r = rows[i];
          const links = typeof r.querySelectorAll === 'function' ? Array.from(r.querySelectorAll('a[href]')) : [];
          if (links.some((a) => {
            const href = String(a.getAttribute?.('href') || a.href || '');
            return href.includes(`/post/${code}`) || href.includes(`/t/${code}`);
          })) {
            matched = r;
            break;
          }
        }
        if (matched) break;
      }
      // (b) Truncation-tolerant summary text
      if (!matched) {
        for (const sp of sharedList) {
          const cleanSummary = normText(sp?.text).replace(/(?:…|\.\.\.)+$/g, '').trim();
          if (cleanSummary.length < 4) continue;
          const prefix24 = cleanSummary.length > 28 ? cleanSummary.slice(0, 24) : '';
          for (let i = rows.length - 1; i >= 0; i--) {
            const r = rows[i];
            const rowTxt = normText(r.innerText || r.textContent);
            if (rowTxt.includes(cleanSummary) || (prefix24 && rowTxt.includes(prefix24))) {
              matched = r;
              break;
            }
          }
          if (matched) break;
        }
      }
      // (c) Thumbnail filename token
      if (!matched) {
        for (const sp of sharedList) {
          const thumbUrl = String(sp?.thumb || '').trim();
          const token = thumbUrl.split(/[?#]/)[0].split('/').pop() || '';
          if (token.length < 10) continue;
          for (let i = rows.length - 1; i >= 0; i--) {
            const r = rows[i];
            const imgs = typeof r.querySelectorAll === 'function' ? Array.from(r.querySelectorAll('img[src]')) : [];
            if (imgs.some((img) => String(img.getAttribute?.('src') || img.src || '').includes(token))) {
              matched = r;
              break;
            }
          }
          if (matched) break;
        }
      }
      // (d) Author fallback (only when a-c all miss)
      if (!matched) {
        for (const sp of sharedList) {
          const author = String(sp?.author || '').replace(/^@+/, '').trim();
          if (author.length < 3) continue;
          const wordRe = new RegExp(`(?:^|[^A-Za-z0-9_])${escapeRegex(author)}(?:$|[^A-Za-z0-9_])`, 'i');
          for (let i = rows.length - 1; i >= 0; i--) {
            const r = rows[i];
            const rowTxt = normText(r.innerText || r.textContent);
            if (rowTxt.toLowerCase().includes(`@${author.toLowerCase()}`) || wordRe.test(rowTxt)) {
              matched = r;
              break;
            }
          }
          if (matched) break;
        }
      }
    }

    if (matched && msgId) dmRowIndex.set(msgId, matched);
    return matched;
  }

  async function armNativeReply(msgId, fallbackText = '') {
    const logDevDiag = (info) => {
      if (TCO.isDevBuild?.()) {
        console.debug('[TCO-DM-REPLY]', info);
      }
    };

    const row = findNativeMsgRow(msgId, fallbackText);
    if (!row) {
      logDevDiag({
        step: 'find-row',
        foundRow: false,
        smallBtnCount: 0,
        clickedMode: null,
        composerBtnsAfter: 0,
        newBtnCount: 0,
        textGrew: false
      });
      return { ok: false, reason: 'no-reply-target' };
    }

    const closeAnyMenu = () => {
      try {
        document.dispatchEvent(new KeyboardEvent('keydown', {
          key: 'Escape',
          code: 'Escape',
          keyCode: 27,
          which: 27,
          bubbles: true,
          cancelable: true
        }));
      } catch (_) {}
    };

    const findComposerScope = () => {
      const box = findDmInput();
      if (!box) return null;
      let best = box.parentElement || box;
      let cur = box.parentElement;
      for (let depth = 0; depth < 7 && cur && cur !== document.body && !isForeign(cur); depth++) {
        if (typeof cur.querySelector === 'function' && cur.querySelector('[role="grid"]')) break;
        best = cur;
        cur = cur.parentElement;
      }
      return best;
    };

    hoverRowForToolbar(row);

    let replyBtn = null;
    const inlineStart = Date.now();
    while (Date.now() - inlineStart < 450) {
      replyBtn = pickRowReplyButton(row);
      if (replyBtn) break;
      await new Promise((r) => setTimeout(r, 40));
    }

    const scopeBefore = findComposerScope();
    const beforeBtns = new Set(
      scopeBefore && typeof scopeBefore.querySelectorAll === 'function'
        ? Array.from(scopeBefore.querySelectorAll('button, [role="button"]'))
        : []
    );
    const beforeText = scopeBefore ? normText(scopeBefore.innerText || scopeBefore.textContent) : '';

    let clickedMode = null;
    if (replyBtn) {
      try {
        replyBtn.click();
        clickedMode = 'inline';
      } catch (_) {}
    } else {
      const smallBtns = getVisibleSmallRowButtons(row);
      const moreBtn = smallBtns.find((b) => getAllBtnLabels(b).some((lbl) => MORE_BTN_RE.test(lbl)))
        || Array.from(row.querySelectorAll('button, [role="button"]'))
          .find((b) => !isForeign(b) && !b.closest?.('[hidden]') && getAllBtnLabels(b).some((lbl) => MORE_BTN_RE.test(lbl)))
        || null;
      if (moreBtn) {
        try {
          moreBtn.click();
          const menuStart = Date.now();
          let menuReply = null;
          while (Date.now() - menuStart < 300) {
            menuReply = Array.from(document.querySelectorAll('[role="menuitem"], button, [role="button"]')).find((el) => {
              if (isForeign(el) || el.closest?.('[hidden]') || row.contains(el)) return false;
              const r = el.getBoundingClientRect?.();
              if (!r || !r.width || !r.height) return false;
              return getAllBtnLabels(el).some((lbl) => REPLY_BTN_RE.test(lbl));
            }) || null;
            if (menuReply) break;
            await new Promise((r) => setTimeout(r, 50));
          }
          if (menuReply) {
            menuReply.click();
            clickedMode = 'more-menu';
          } else {
            closeAnyMenu();
          }
        } catch (_) {}
      }
    }

    if (!clickedMode) {
      closeAnyMenu();
      logDevDiag({
        step: 'find-reply-btn',
        foundRow: true,
        smallBtnCount: getVisibleSmallRowButtons(row).length,
        clickedMode: null,
        composerBtnsAfter: 0,
        newBtnCount: 0,
        textGrew: false
      });
      return { ok: false, reason: 'no-reply-target' };
    }

    let lastAfterCount = 0;
    let lastNewCount = 0;
    let lastTextGrew = false;
    const confirmStart = Date.now();
    while (Date.now() - confirmStart < 900) {
      const scope = (scopeBefore && document.contains(scopeBefore)) ? scopeBefore : findComposerScope();
      if (scope && typeof scope.querySelectorAll === 'function') {
        const afterBtns = Array.from(scope.querySelectorAll('button, [role="button"]'))
          .filter((b) => !isForeign(b) && !b.closest?.('[hidden]'));
        lastAfterCount = afterBtns.length;
        const newBtns = afterBtns.filter((b) => !beforeBtns.has(b));
        lastNewCount = newBtns.length;
        const hasCancelBtn = afterBtns.some((b) => getAllBtnLabels(b).some((lbl) => CANCEL_REPLY_RE.test(lbl)));
        const afterText = normText(scope.innerText || scope.textContent);
        const textGrew = afterText.length > beforeText.length && REPLYING_TEXT_RE.test(afterText);
        lastTextGrew = textGrew;
        if (hasCancelBtn || newBtns.length > 0 || textGrew) {
          return { ok: true };
        }
      }
      await new Promise((r) => setTimeout(r, 60));
    }

    if (clickedMode === 'more-menu') closeAnyMenu();
    logDevDiag({
      step: 'confirm-reply',
      foundRow: true,
      smallBtnCount: getVisibleSmallRowButtons(row).length,
      clickedMode,
      composerBtnsAfter: lastAfterCount,
      newBtnCount: lastNewCount,
      textGrew: lastTextGrew
    });
    return { ok: false, reason: 'no-reply-target' };
  }

  async function attachFilesToNativeDm(files) {
    const validFiles = Array.isArray(files)
      ? files.filter((f) => f && (typeof f.type !== 'string' || !f.type || /^image\//i.test(f.type)))
      : [];
    if (!validFiles.length) return { ok: false, reason: 'no-file-input' };

    let dt;
    try {
      dt = new DataTransfer();
      for (const f of validFiles) dt.items.add(f);
    } catch (_) {
      return { ok: false, reason: 'no-file-input' };
    }

    const box = findDmInput();
    const pickFileInput = (scope) => {
      if (!scope || isForeign(scope)) return null;
      const inputs = Array.from(scope.querySelectorAll('input[type="file"]')).filter((el) => !isForeign(el));
      if (!inputs.length) return null;
      return inputs.find((el) => /image/i.test(el.getAttribute('accept') || '')) || inputs[0];
    };

    let fileInput = null;
    if (box) {
      let cur = box.parentElement;
      for (let depth = 0; depth < 6 && cur && cur !== document.body && !isForeign(cur); depth++) {
        fileInput = pickFileInput(cur);
        if (fileInput) break;
        cur = cur.parentElement;
      }
    }
    if (!fileInput) {
      const mainScope = document.querySelector('[role="main"]');
      if (mainScope && !isForeign(mainScope)) {
        fileInput = pickFileInput(mainScope);
      }
    }

    let triggered = false;
    if (fileInput) {
      try {
        fileInput.files = dt.files;
        fileInput.dispatchEvent(new Event('input', { bubbles: true }));
        fileInput.dispatchEvent(new Event('change', { bubbles: true }));
        triggered = true;
      } catch (_) {}
    }

    if (!triggered && box) {
      try {
        try { box.focus({ preventScroll: true }); } catch (_) { box.focus(); }
        box.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }));
        triggered = true;
      } catch (_) {}
    }

    if (!triggered) return { ok: false, reason: 'no-file-input' };

    await new Promise((r) => setTimeout(r, 350));
    return { ok: true };
  }

  function insertAndSubmitDmBox(box, cleanText, opts = {}) {
    const allowEmpty = Boolean(opts?.allowEmpty);
    const timeoutMs = Number(opts?.timeoutMs) > 0 ? Number(opts.timeoutMs) : 450;
    const clean = String(cleanText || '').trim();

    sendLocked = true;
    let released = false;
    let lockTimer = null;
    const unlock = () => {
      if (released) return;
      released = true;
      if (lockTimer) {
        clearTimeout(lockTimer);
        lockTimer = null;
      }
      sendLocked = false;
    };
    lockTimer = setTimeout(unlock, timeoutMs);

    let scheduled = false;
    try {
      setTimeout(() => {
        let handedOff = false;
        try {
          if (!document.contains(box)) return;
          try { box.focus({ preventScroll: true }); } catch (_) { box.focus(); }
          if (clean) {
            const sel = window.getSelection();
            if (sel) {
              const range = document.createRange();
              range.selectNodeContents(box);
              sel.removeAllRanges();
              sel.addRange(range);
            }

            try { document.execCommand('insertText', false, clean); } catch (_) {}
          }

          const submit = () => {
            let blurScheduled = false;
            try {
              if (!document.contains(box)) return;
              if (!allowEmpty && !(box.textContent || '').trim()) return;
              const br = box.getBoundingClientRect();
              const sendBtn = Array.from(document.querySelectorAll('button, [role="button"]'))
                .filter((b) => !isForeign(b) && !b.closest('[hidden]'))
                .find((b) => {
                  const r = b.getBoundingClientRect();
                  if (!r.width || !r.height || Math.abs(r.top - br.top) > 60) return false;
                  const lbl = controlLabel(b);
                  const txt = (b.innerText || b.textContent || '').trim();
                  return /^(Send|傳送|發送)$/i.test(lbl) || /^(Send|傳送|發送)$/i.test(txt);
                });

              if (sendBtn && !sendBtn.disabled && sendBtn.getAttribute('aria-disabled') !== 'true') {
                sendBtn.click();
              } else {
                box.dispatchEvent(new KeyboardEvent('keydown', {
                  key: 'Enter',
                  code: 'Enter',
                  keyCode: 13,
                  which: 13,
                  bubbles: true,
                  cancelable: true
                }));
              }

              setTimeout(() => {
                try {
                  try { box.blur(); } catch (_) {}
                  scrollDmLatest();
                } catch (err) {
                  console.warn('[TCO] sendDm error:', err);
                } finally {
                  unlock();
                }
              }, 60);
              blurScheduled = true;
            } catch (err) {
              console.warn('[TCO] sendDm error:', err);
            } finally {
              if (!blurScheduled) unlock();
            }
          };

          if (!clean && allowEmpty) {
            handedOff = true;
            submit();
          } else {
            // Wait for Lexical async DOM reconciliation before checking fallback paste.
            setTimeout(() => {
              let pasteHandedOff = false;
              try {
                if (!document.contains(box)) return;
                if (clean && !(box.textContent || '').trim()) {
                  try {
                    const dt = new DataTransfer();
                    dt.setData('text/plain', clean);
                    box.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }));
                  } catch (_) {}
                  setTimeout(submit, 60);
                  pasteHandedOff = true;
                } else {
                  pasteHandedOff = true;
                  submit();
                }
              } catch (err) {
                console.warn('[TCO] sendDm error:', err);
              } finally {
                if (!pasteHandedOff) unlock();
              }
            }, 55);
            handedOff = true;
          }
        } catch (err) {
          console.warn('[TCO] sendDm error:', err);
        } finally {
          if (!handedOff) unlock();
        }
      }, 25);
      scheduled = true;

      return { ok: true };
    } catch (err) {
      console.warn('[TCO] sendDm error:', err);
      return { ok: false, reason: 'exception' };
    } finally {
      if (!scheduled) unlock();
    }
  }

  function sendDm(text, opts = {}) {
    const clean = String(text || '').trim();
    if (!clean) return { ok: false, reason: 'empty' };
    if (opts && opts.threadId && isOnMessagesPage() && getDmThreadId() && getDmThreadId() !== String(opts.threadId)) {
      return { ok: false, reason: 'wrong_thread' };
    }
    if (sendLocked) return { ok: false, reason: 'busy' };
    const box = findDmInput();
    if (!box) return { ok: false, reason: 'no-input' };
    return insertAndSubmitDmBox(box, clean, { allowEmpty: false, timeoutMs: 450 });
  }

  async function sendDmMessage({ threadId, text = '', replyToId = '', replyToText = '', files = [] } = {}) {
    const clean = String(text || '').trim();
    const validFiles = Array.isArray(files) ? files.filter(Boolean) : [];
    if (!clean && !validFiles.length) return { ok: false, reason: 'empty' };
    if (sendLocked) return { ok: false, reason: 'busy' };

    const targetTid = threadId ? String(threadId).trim() : '';
    if (targetTid && getDmThreadId() !== targetTid) {
      await ensureNativeDmThread(targetTid);
      if (getDmThreadId() !== targetTid) {
        return { ok: false, reason: 'wrong_thread' };
      }
    }

    const box = findDmInput();
    if (!box) return { ok: false, reason: 'no-input' };

    if (replyToId) {
      const armed = await armNativeReply(replyToId, replyToText);
      if (!armed?.ok) return { ok: false, reason: 'no-reply-target' };
    }

    if (validFiles.length) {
      const attached = await attachFilesToNativeDm(validFiles);
      if (!attached?.ok) return attached;
    }

    return insertAndSubmitDmBox(box, clean, {
      allowEmpty: validFiles.length > 0,
      timeoutMs: 2500
    });
  }

  async function unsendDm(msgId, opts = {}) {
    const logUnsendDiag = (info) => {
      if (TCO.isDevBuild?.()) {
        console.debug('[TCO-DM-UNSEND]', info);
      }
    };
    const closeAnyMenu = () => {
      try {
        document.dispatchEvent(new KeyboardEvent('keydown', {
          key: 'Escape',
          code: 'Escape',
          keyCode: 27,
          which: 27,
          bubbles: true,
          cancelable: true
        }));
      } catch (_) {}
    };

    const targetTid = opts?.threadId ? String(opts.threadId).trim() : '';
    if (targetTid && getDmThreadId() !== targetTid) {
      await ensureNativeDmThread(targetTid);
      if (getDmThreadId() !== targetTid) {
        return { ok: false, reason: 'wrong_thread' };
      }
    }

    const row = findNativeMsgRow(msgId, opts?.fallbackText || '');
    if (!row) {
      logUnsendDiag({
        step: 'find-row',
        foundRow: false,
        hasMoreBtn: false,
        menuItemLabels: [],
        dialogCount: 0,
        dialogBtnLabels: []
      });
      return { ok: false, reason: 'detached' };
    }

    hoverRowForToolbar(row);
    let moreBtn = null;
    const moreStart = Date.now();
    while (Date.now() - moreStart < 450) {
      moreBtn = pickRowMoreButton(row);
      if (moreBtn) break;
      await new Promise((r) => setTimeout(r, 40));
    }
    if (!moreBtn) {
      logUnsendDiag({
        step: 'find-more',
        foundRow: true,
        hasMoreBtn: false,
        menuItemLabels: [],
        dialogCount: 0,
        dialogBtnLabels: []
      });
      return { ok: false, reason: 'no-more' };
    }

    const UNSEND_PAT = /^(Unsend|Unsend message|收回|收回訊息|取消傳送|撤回)$/i;
    const CONFIRM_PAT = /^(Unsend|Unsend message|Confirm|收回|收回訊息|確定|確認|取消傳送|撤回)$/i;

    const pickControl = (scope, pat, exclude) =>
      Array.from(scope.querySelectorAll('[role="menuitem"], [role="button"], button')).find((el) => {
        if (isForeign(el) || el.closest?.('[hidden]')) return false;
        if (exclude && (exclude === el || exclude.contains?.(el))) return false;
        const r = el.getBoundingClientRect?.();
        if (!r || !r.width || !r.height) return false;
        return getAllBtnLabels(el).some((lbl) => pat.test(lbl));
      }) || null;

    const collectVisibleLabels = (scope, exclude) =>
      Array.from(scope.querySelectorAll('[role="menuitem"], [role="button"], button'))
        .filter((el) => {
          if (isForeign(el) || el.closest?.('[hidden]')) return false;
          if (exclude && (exclude === el || exclude.contains?.(el))) return false;
          const r = el.getBoundingClientRect?.();
          return Boolean(r && r.width && r.height);
        })
        .slice(0, 12)
        .map((el) => getAllBtnLabels(el).slice(0, 2).join('/'))
        .filter(Boolean);

    try {
      moreBtn.click();
    } catch (_) {
      return { ok: false, reason: 'click-failed' };
    }

    let menuItem = null;
    const menuStart = Date.now();
    while (Date.now() - menuStart < 800) {
      menuItem = pickControl(document, UNSEND_PAT, row);
      if (menuItem) break;
      await new Promise((r) => setTimeout(r, 60));
    }

    if (!menuItem) {
      const menuItemLabels = collectVisibleLabels(document, row);
      closeAnyMenu();
      logUnsendDiag({
        step: 'find-unsend-item',
        foundRow: true,
        hasMoreBtn: true,
        menuItemLabels,
        dialogCount: 0,
        dialogBtnLabels: []
      });
      return { ok: false, reason: 'no-unsend' };
    }

    try {
      menuItem.click();
    } catch (err) {
      console.warn('[TCO] unsendDm error:', err);
      return { ok: false, reason: 'exception' };
    }

    let lastDialogs = [];
    const confirmStart = Date.now();
    while (Date.now() - confirmStart < 1200) {
      lastDialogs = Array.from(document.querySelectorAll('[role="dialog"], [role="alertdialog"]'))
        .filter((d) => !isForeign(d) && !d.closest?.('[hidden]'));
      for (const d of lastDialogs) {
        const btn = pickControl(d, UNSEND_PAT, null) || pickControl(d, CONFIRM_PAT, null);
        if (btn) {
          try {
            btn.click();
            return { ok: true };
          } catch (err) {
            console.warn('[TCO] unsendDm error:', err);
            return { ok: false, reason: 'exception' };
          }
        }
      }
      await new Promise((r) => setTimeout(r, 75));
    }

    if (!document.contains(row)) {
      return { ok: true };
    }

    const dialogBtnLabels = lastDialogs.flatMap((d) => collectVisibleLabels(d, null)).slice(0, 12);
    logUnsendDiag({
      step: 'confirm-dialog',
      foundRow: true,
      hasMoreBtn: true,
      menuItemLabels: [],
      dialogCount: lastDialogs.length,
      dialogBtnLabels
    });
    return { ok: false, reason: 'dialog-no-confirm' };
  }

  const POLL_DM_ACTIVE_MS = 8000;
  const POLL_BG_VISIBLE_MS = 30000;
  const POLL_HIDDEN_MS = 60000;
  const VISIBILITY_RESYNC_GAP_MS = 5000;

  let pollActive = false;
  let isPolling = false;
  let pollTimer = null;
  let pollScheduledMs = 0;
  let lastPollAt = 0;
  let pollStateGetter = null;
  let pollVisBound = false;

  function getPollTarget() {
    const state = typeof pollStateGetter === 'function' ? (pollStateGetter() || {}) : {};
    const visible = typeof document === 'undefined' || document.visibilityState === 'visible';
    if (!visible) {
      return { intervalMs: POLL_HIDDEN_MS, fetchThread: false, activeThreadId: '' };
    }
    if (state.isDmView) {
      const tid = String(state.activeThreadId || '').trim();
      return { intervalMs: POLL_DM_ACTIVE_MS, fetchThread: Boolean(tid), activeThreadId: tid };
    }
    return { intervalMs: POLL_BG_VISIBLE_MS, fetchThread: false, activeThreadId: '' };
  }

  function scheduleNextPoll(delayOverride = null) {
    if (pollTimer !== null) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
    if (!pollActive) {
      pollScheduledMs = 0;
      return;
    }
    const target = getPollTarget();
    const waitMs = typeof delayOverride === 'number' ? delayOverride : target.intervalMs;
    pollScheduledMs = waitMs;
    pollTimer = setTimeout(runPollTick, waitMs);
  }

  function isPollBetaEnabled() {
    if (typeof pollStateGetter === 'function') {
      const st = pollStateGetter();
      if (st && typeof st.betaActive === 'boolean') return st.betaActive;
    }
    return Boolean(TCO.isBetaActive?.(TCO.Store?.getActive?.()?.config));
  }

  function runPollTick() {
    pollTimer = null;
    if (!pollActive || !isPollBetaEnabled()) {
      stopDmPolling();
      return;
    }
    if (isPolling) {
      scheduleNextPoll();
      return;
    }

    const target = getPollTarget();
    isPolling = true;
    const tasks = [fetchDmInbox()];
    if (target.fetchThread && target.activeThreadId) {
      tasks.push(fetchDmThreadMessages(target.activeThreadId));
    }

    Promise.all(tasks.map((p) => Promise.resolve(p).catch(() => null)))
      .finally(() => {
        isPolling = false;
        lastPollAt = Date.now();
        if (pollActive) scheduleNextPoll();
      });
  }

  function onPollVisibilityChange() {
    if (!pollActive) return;
    if (document.visibilityState === 'visible') {
      if (Date.now() - lastPollAt > VISIBILITY_RESYNC_GAP_MS) {
        if (pollTimer !== null) {
          clearTimeout(pollTimer);
          pollTimer = null;
        }
        runPollTick();
      } else {
        scheduleNextPoll();
      }
      return;
    }
    scheduleNextPoll();
  }

  function startDmPolling(getState) {
    pollStateGetter = typeof getState === 'function' ? getState : null;
    if (!isPollBetaEnabled()) return false;
    if (pollActive) {
      pokeDmPolling();
      return true;
    }
    pollActive = true;
    if (!pollVisBound && typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', onPollVisibilityChange);
      pollVisBound = true;
    }
    scheduleNextPoll(1500);
    return true;
  }

  function pokeDmPolling() {
    if (!pollActive || isPolling) return;
    const { intervalMs } = getPollTarget();
    if (intervalMs !== pollScheduledMs) {
      scheduleNextPoll();
    }
  }

  function stopDmPolling() {
    pollActive = false;
    pollScheduledMs = 0;
    if (pollTimer !== null) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
    if (pollVisBound && typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', onPollVisibilityChange);
      pollVisBound = false;
    }
  }

  TCO.DmAdapter = {
    isOnMessagesPage,
    getDmThreadId,
    readDmSnapshot,
    normalizeDmRelayPayload: (payload, meta = null) => TCO.RelayParser?.normalizeDmPayload?.(payload, meta, { activeThreadId: getDmThreadId() }),
    fetchDmInbox,
    fetchDmThreadMessages,
    navigateMessages,
    ensureNativeDmPage,
    ensureNativeDmThread,
    openDmThread,
    loadOlderDm,
    scrollDmLatest,
    sendDm,
    sendDmMessage,
    unsendDm,
    startDmPolling,
    stopDmPolling,
    pokeDmPolling,
    _learnDmQueryFromMeta: learnDmQueryFromMeta,
    _pickRowReplyButton: pickRowReplyButton,
    _pickRowMoreButton: pickRowMoreButton,
    _findNativeMsgRow: findNativeMsgRow,
    _inspectPaginationCache: () => ({
      lsd: dmRelaySessionCache.lsd,
      fbDtsg: dmRelaySessionCache.fbDtsg,
      olderMessagesQuery: dmRelaySessionCache.olderMessagesQuery
        ? { ...dmRelaySessionCache.olderMessagesQuery }
        : null
    })
  };
})();

} catch (__tcoModErr) {
  try { window.__tcoDiag && window.__tcoDiag.report("app/extractors/dm-adapter.js", __tcoModErr); } catch (__tcoE) {}
}

/* ===== app/extractors/index.js ===== */
try {
(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});
  const Utils = TCO.ExtractUtils;
  const Feed = TCO.FeedAdapter;
  const Dm = TCO.DmAdapter;

  let snapshotCount = 0;

  function snapshotPage() {
    snapshotCount += 1;
    if (snapshotCount % 10 === 0) {
      Utils.pruneCaches();
    }
    if (Dm.isOnMessagesPage()) {
      return Dm.readDmSnapshot();
    }
    return Feed.readFeedOrDetailSnapshot();
  }

  TCO.Extractor = {
    snapshotPage,
    getPageFeedKind: Feed.getPageFeedKind,
    isOnHomeFeed: Feed.isOnHomeFeed,
    isOnMessagesPage: Dm.isOnMessagesPage,
    getPostDetailId: Feed.getPostDetailId,
    getDmThreadId: Dm.getDmThreadId,
    triggerPostAction: Feed.triggerPostAction,
    toggleLike: Feed.toggleLike,
    toggleSave: Feed.toggleSave,
    fetchPostDetailReplies: Feed.fetchPostDetailReplies,
    fetchMorePostReplies: Feed.fetchMorePostReplies,
    openPostDetail: Feed.openPostDetail,
    navigateFeed: Feed.navigateFeed,
    navigateHome: Feed.navigateHome,
    navigateBack: Feed.navigateBack,
    scrollFeedDown: Feed.scrollFeedDown,
    openNativeComposer: Feed.openNativeComposer,
    replyToPost: Feed.replyToPost,
    createNewPost: Feed.createNewPost,
    expandSubReplies: Feed.expandSubReplies,
    loadMoreReplies: Feed.loadMoreReplies,
    openSidebarEntry: Feed.openSidebarEntry,
    followSidebarEntry: Feed.followSidebarEntry,
    getLiveVideo: Feed.getLiveVideo,
    navigateMessages: Dm.navigateMessages,
    fetchDmInbox: Dm.fetchDmInbox,
    fetchDmThreadMessages: Dm.fetchDmThreadMessages,
    openDmThread: Dm.openDmThread,
    loadOlderDm: Dm.loadOlderDm,
    scrollDmLatest: Dm.scrollDmLatest,
    sendDm: Dm.sendDm,
    unsendDm: Dm.unsendDm
  };
})();

} catch (__tcoModErr) {
  try { window.__tcoDiag && window.__tcoDiag.report("app/extractors/index.js", __tcoModErr); } catch (__tcoE) {}
}

/* ===== app/nav/registry.js ===== */
try {
(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});

  const hasAttachments = (p) => Boolean(
    p?.hasMedia ||
    (p?.content?.media?.length || 0) > 0 ||
    (p?.content?.linkCards?.length || 0) > 0 ||
    (p?.images?.length || 0) > 0 ||
    (p?.videos?.length || 0) > 0
  );

  const isPriorityPost = (p, store) => Boolean(
    store.flaggedIds.has(p.id) ||
    (p.metrics?.likes || p.likeCount || 0) >= 50 ||
    (p.metrics?.replies || 0) >= 20
  );

  const RAIL_ITEMS = [
    {
      id: 'mail',
      viewType: 'feed',
      icon: 'railMail',
      labelKey: 'mail',
      isActive: (store) => store.rail === 'mail' && store.folder !== 'dm'
    },
    {
      id: 'dm',
      viewType: 'dm',
      icon: 'railDm',
      labelKey: 'dm',
      targetFolder: 'dm',
      isActive: (store) => store.rail === 'mail' && store.folder === 'dm'
    },
    {
      id: 'contacts',
      viewType: 'contacts',
      icon: 'railPeople',
      labelKey: 'contacts',
      isActive: (store) => store.rail === 'contacts'
    },
    {
      id: 'todo',
      viewType: 'todo',
      icon: 'railTasks',
      labelKey: 'todo',
      isActive: (store) => store.rail === 'todo'
    }
  ];

  const FOLDER_SECTIONS = [
    {
      id: 'favorites',
      labelKey: 'favorites',
      collapsible: true,
      getLabel: (store) => store.t().folders.favorites,
      items: [
        {
          id: 'for_you',
          section: 'favorites',
          icon: 'for_you',
          labelKey: 'for_you',
          viewType: 'feed',
          route: '/',
          feedKind: 'for_you',
          showInboxTabs: true,
          getBadge: (store) =>
            getVisiblePosts(store, 'for_you', { ignoreUiFilters: true }).filter((p) => !store.readIds.has(p.id)).length || ''
        },
        {
          id: 'following',
          section: 'favorites',
          icon: 'following',
          labelKey: 'following',
          viewType: 'feed',
          route: '/following',
          feedKind: 'following',
          getBadge: (store) =>
            getVisiblePosts(store, 'following', { ignoreUiFilters: true }).filter((p) => !store.readIds.has(p.id)).length || ''
        },
        {
          id: 'liked',
          section: 'favorites',
          icon: 'liked',
          labelKey: 'liked',
          viewType: 'feed',
          route: '/liked',
          feedKind: 'liked',
          getBadge: (store) =>
            getVisiblePosts(store, 'liked', { ignoreUiFilters: true }).length || ''
        },
        {
          id: 'saved',
          section: 'favorites',
          icon: 'saved',
          labelKey: 'saved',
          viewType: 'feed',
          route: '/saved',
          feedKind: 'saved',
          getBadge: (store) =>
            getVisiblePosts(store, 'saved', { ignoreUiFilters: true }).length || ''
        },
        {
          id: 'dm',
          section: 'favorites',
          icon: 'dm',
          labelKey: 'dm',
          viewType: 'dm',
          route: '/messages/',
          getBadge: (store) => {
            const threads = typeof store.getDmThreads === 'function' ? store.getDmThreads() : (store.dmThreads || []);
            const unread = threads.filter((t) => t.unread).length;
            return unread || threads.length || '';
          }
        }
      ]
    },
    {
      id: 'mailbox',
      labelKey: null,
      collapsible: true,
      getLabel: (store) => store.config.accountEmail || TCO.DEFAULT_CONFIG.accountEmail,
      items: [
        {
          id: 'attachments',
          section: 'mailbox',
          icon: 'folderAccent',
          labelKey: 'attachments',
          viewType: 'feed',
          predicate: (p) => hasAttachments(p),
          getBadge: (store) =>
            getVisiblePosts(store, 'attachments', { ignoreUiFilters: true }).length || ''
        },
        {
          id: 'priority',
          section: 'mailbox',
          icon: 'folder',
          labelKey: 'priority',
          viewType: 'feed',
          predicate: (p, store) => isPriorityPost(p, store),
          getBadge: (store) =>
            getVisiblePosts(store, 'priority', { ignoreUiFilters: true }).length || ''
        },
        {
          id: 'trending',
          section: 'mailbox',
          icon: 'folder',
          labelKey: 'trending',
          viewType: 'sidebar',
          sidebarKind: 'trending',
          getBadge: (store) => (store.sidebarTrending || []).length || ''
        },
        {
          id: 'suggested',
          section: 'mailbox',
          icon: 'folder',
          labelKey: 'suggested',
          viewType: 'sidebar',
          sidebarKind: 'suggested',
          getBadge: (store) => (store.sidebarSuggested || []).length || ''
        },
        {
          id: 'sent',
          section: 'mailbox',
          icon: 'sent',
          labelKey: 'sent',
          viewType: 'feed',
          predicate: (p, store) => store.sentIds.has(p.id),
          getBadge: (store) =>
            getVisiblePosts(store, 'sent', { ignoreUiFilters: true }).length || ''
        },
        {
          id: 'drafts',
          section: 'mailbox',
          icon: 'draft',
          labelKey: 'drafts',
          viewType: 'feed',
          isOverlay: 'compose',
          mutedBadge: true,
          getBadge: () => '[1]'
        },
        {
          id: 'deleted',
          section: 'mailbox',
          icon: 'trash',
          labelKey: 'deleted',
          viewType: 'feed',
          includeDeleted: true,
          predicate: (p, store) => store.deletedIds.has(p.id),
          getBadge: (store) =>
            getVisiblePosts(store, 'deleted', { ignoreUiFilters: true }).length || ''
        }
      ]
    }
  ];

  const ALL_FOLDERS = FOLDER_SECTIONS.flatMap((sec) => sec.items);
  const FOLDER_MAP = new Map(ALL_FOLDERS.map((item) => [item.id, item]));
  const RAIL_MAP = new Map(RAIL_ITEMS.map((item) => [item.id, item]));

  function getFolder(id) {
    return FOLDER_MAP.get(id) || null;
  }

  function getRail(id) {
    return RAIL_MAP.get(id) || null;
  }

  function getAllFolders() {
    return ALL_FOLDERS.slice();
  }

  function getFolderLabel(folderDesc, store) {
    if (!folderDesc) return '';
    const dict = store?.t?.()?.folders || TCO.I18N.en.folders;
    return dict[folderDesc.labelKey] || folderDesc.id;
  }

  function getActiveViewId(store) {
    if (!store) return 'feed';
    if (store.rail === 'contacts') return 'contacts';
    if (store.rail === 'todo') return 'todo';
    const desc = getFolder(store.folder);
    return desc?.viewType || 'feed';
  }

  function getVisiblePosts(store, folderId, options = {}) {
    if (!store) return [];
    const targetId = folderId || store.folder;
    const ignoreUiFilters = Boolean(options.ignoreUiFilters);

    let list = [];
    let desc = null;

    if (targetId === 'todo') {
      const ids = store.getFolderFeedIds('todo');
      list = ids
        .map((id) => store.postsById.get(id))
        .filter((p) => p && !store.deletedIds.has(p.id) && store.flaggedIds.has(p.id));
    } else {
      desc = getFolder(targetId);
      if (!desc || desc.viewType !== 'feed' || desc.isOverlay) return [];

      if (desc.feedKind && typeof store.getFeedPosts === 'function') {
        list = store.getFeedPosts(desc.feedKind);
        if (!ignoreUiFilters && store.topicScope?.known) {
          list = list.filter((p) => !store.topicScope.known.has(p.id));
        }
      } else {
        let ids = store.getFolderFeedIds(desc.id);
        if (!ignoreUiFilters && store.topicScope?.known) {
          ids = ids.filter((id) => !store.topicScope.known.has(id));
        }
        list = ids.map((id) => store.postsById.get(id)).filter(Boolean);
      }

      if (desc.includeDeleted) {
        if (typeof desc.predicate === 'function') {
          list = list.filter((p) => desc.predicate(p, store));
        }
      } else {
        list = list.filter((p) => !store.deletedIds.has(p.id));
        if (typeof desc.predicate === 'function') {
          list = list.filter((p) => desc.predicate(p, store));
        }
      }
    }

    if (ignoreUiFilters) return list;

    if (store.authorScope) {
      list = list.filter((p) => p.author?.username === store.authorScope);
    }

    if (store.unreadOnly || store.filterMode === 'unread' || (desc?.showInboxTabs && store.inboxTab === 'other')) {
      list = list.filter((p) => !store.readIds.has(p.id));
    } else if (store.filterMode === 'media') {
      list = list.filter((p) => hasAttachments(p));
    }

    const q = String(store.searchQuery || '').trim().toLowerCase();
    if (q) {
      list = list.filter((p) =>
        `${p.author?.username || ''} ${p.content?.topicTag || ''} ${p.content?.text || ''}`
          .toLowerCase()
          .includes(q)
      );
    }

    if (store.sortOrder === 'likes') {
      list = [...list].sort((a, b) => (b.metrics?.likes || b.likeCount || 0) - (a.metrics?.likes || a.likeCount || 0));
    } else if (store.sortOrder === 'replies') {
      list = [...list].sort((a, b) => (b.metrics?.replies || 0) - (a.metrics?.replies || 0));
    }

    return list;
  }

  TCO.Nav = {
    RAIL_ITEMS,
    FOLDER_SECTIONS,
    getFolder,
    getRail,
    getAllFolders,
    getFolderLabel,
    getActiveViewId,
    getVisiblePosts
  };
})();

} catch (__tcoModErr) {
  try { window.__tcoDiag && window.__tcoDiag.report("app/nav/registry.js", __tcoModErr); } catch (__tcoE) {}
}

/* ===== app/views/video-mirror.js ===== */
try {
(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});

  class VideoMirror {
    constructor(opts = {}) {
      this.session = null;
      this._detached = null;
      this.onToast = typeof opts.onToast === 'function' ? opts.onToast : null;
      this.getStrings = typeof opts.getStrings === 'function' ? opts.getStrings : null;
    }

    _toast(key, opts) {
      const tr = opts?.strings || this.getStrings?.() || TCO.I18N.en;
      const msg = tr?.toasts?.[key] || TCO.I18N.en.toasts?.[key] || '';
      if (!msg) return;
      if (typeof opts?.toast === 'function') opts.toast(msg);
      else if (this.onToast) this.onToast(msg);
    }

    isActive(key) {
      if (!this.session) return false;
      if (key === undefined || key === null) return true;
      return this.session.key === key;
    }

    toggle(key, wrap, opts) {
      if (!key || !wrap) return false;
      const cur = this.session;
      if (cur && cur.key === key && cur.wrap === wrap) {
        if (!cur.orig || !document.contains(cur.orig)) {
          this.stop();
        } else {
          if (cur.orig.paused || cur.orig.ended) {
            cur.wantPlay = true;
            try { cur.orig.scrollIntoView({ block: 'center', behavior: 'instant' }); } catch (_) {}
            if (cur.orig.ended) {
              try { cur.orig.currentTime = 0; } catch (_) {}
            }
            cur.attach?.();
            cur.orig.play().catch(() => {});
            cur.mirror?.play().catch(() => {});
          } else {
            cur.wantPlay = false;
            cur.orig.pause();
          }
          cur.sync?.();
          return true;
        }
      }

      this.stop();
      const orig = TCO.Extractor?.getLiveVideo?.(key);
      if (!orig) {
        this._toast('videoMissing', opts);
        return false;
      }
      this.pauseBackgroundVideos(orig);
      const cap = orig.captureStream || orig.mozCaptureStream;
      if (typeof cap !== 'function') {
        this._toast('videoNoCapture', opts);
        return false;
      }

      try { orig.scrollIntoView({ block: 'center', behavior: 'instant' }); } catch (_) {}
      orig.muted = true;
      const session = {
        key,
        orig,
        cap,
        stream: null,
        mirror: null,
        wrap: null,
        wantPlay: true,
        seeking: false,
        attach: null,
        sync: null,
        off: null
      };
      if (!this._attach(session, wrap)) {
        this.stop();
        return false;
      }
      orig.play().catch(() => {});
      session.sync?.();
      return true;
    }

    toggleMute(key, wrap, opts) {
      if (!key || !wrap) return false;
      if (!this.session || this.session.key !== key) {
        this.toggle(key, wrap, opts);
      }
      const s = this.session;
      if (!s || s.key !== key || !s.orig) return false;
      s.orig.muted = !s.orig.muted;
      if (!s.orig.muted && s.orig.volume === 0) s.orig.volume = 1;
      s.sync?.();
      return true;
    }

    toggleFullscreen(wrap) {
      if (!wrap) return;
      if (document.fullscreenElement === wrap) {
        document.exitFullscreen?.().catch(() => {});
      } else {
        wrap.requestFullscreen?.().catch(() => {});
      }
    }

    detach() {
      const s = this.session;
      if (!s) return null;
      this.session = null;
      try { s.off?.(); } catch (_) {}
      try {
        if (s.mirror) {
          s.mirror.pause();
          s.mirror.srcObject = null;
        }
      } catch (_) {}
      s.off = null;
      s.mirror = null;
      s.wrap = null;
      this._detached = s;
      return s;
    }

    reattach(container) {
      const s = this._detached;
      if (!s) return false;
      this._detached = null;
      if (!container || !s.orig || !document.contains(s.orig)) {
        this._teardown(s);
        return false;
      }
      const wrap = Array.from(container.querySelectorAll('.tco-live-video'))
        .find((n) => n.dataset.vkey === s.key);
      if (wrap && this._attach(s, wrap)) {
        return true;
      }
      this._teardown(s);
      return false;
    }

    stop() {
      const active = this.session;
      const detached = this._detached;
      this.session = null;
      this._detached = null;
      if (active) this._teardown(active);
      if (detached && detached !== active) this._teardown(detached);
    }

    _teardown(s) {
      if (!s) return;
      try { s.off?.(); } catch (_) {}
      try {
        if (s._onAddTrack) {
          s.stream?.removeEventListener?.('addtrack', s._onAddTrack);
          s._onAddTrack = null;
        }
      } catch (_) {}
      try {
        s.orig?.pause();
        if (s.orig) s.orig.muted = true;
      } catch (_) {}
      try { s.stream?.getTracks().forEach((t) => t.stop()); } catch (_) {}
      try {
        if (s.mirror) {
          s.mirror.pause();
          s.mirror.srcObject = null;
        }
      } catch (_) {}
      s.off = null;
      s.attach = null;
      s.sync = null;
      s.mirror = null;
      s.wrap = null;
      s.stream = null;
      s._lastPaused = null;
      s._lastMuted = null;
    }

    _attach(s, wrap) {
      const mirror = wrap.querySelector('.tco-live-video-el');
      if (!mirror) return false;
      const playBtn = wrap.querySelector('[data-role="play"]');
      const muteBtn = wrap.querySelector('[data-role="mute"]');
      const seek = wrap.querySelector('[data-role="seek"]');
      const time = wrap.querySelector('[data-role="time"]');
      const { orig, cap } = s;

      s.wrap = wrap;
      s.mirror = mirror;
      s._lastPaused = null;
      s._lastMuted = null;
      this.session = s;

      const onAddTrack = () => {
        s.mirror?.play?.().catch(() => {});
      };

      const attach = () => {
        const live = s.stream && s.stream.getVideoTracks().some((t) => t.readyState === 'live');
        if (live && mirror.srcObject === s.stream) {
          if (!s._onAddTrack) {
            s._onAddTrack = onAddTrack;
            s.stream.addEventListener?.('addtrack', onAddTrack);
          }
          if (mirror.paused) mirror.play().catch(() => {});
          return true;
        }
        try {
          if (s.stream && !live) {
            if (s._onAddTrack) {
              s.stream.removeEventListener?.('addtrack', s._onAddTrack);
              s._onAddTrack = null;
            }
            s.stream.getTracks().forEach((t) => t.stop());
            s.stream = null;
          }
          if (!s.stream) {
            s.stream = cap.call(orig);
            s._onAddTrack = onAddTrack;
            s.stream.addEventListener?.('addtrack', onAddTrack);
          } else if (!s._onAddTrack) {
            s._onAddTrack = onAddTrack;
            s.stream.addEventListener?.('addtrack', onAddTrack);
          }
          mirror.muted = true;
          mirror.srcObject = s.stream;
          mirror.play().catch(() => {});
          return true;
        } catch (_) {
          return false;
        }
      };

      const sync = () => {
        const isPaused = Boolean(orig.paused || orig.ended);
        if (playBtn && isPaused !== s._lastPaused) {
          s._lastPaused = isPaused;
          playBtn.innerHTML = isPaused
            ? TCO.Icons.get('play')
            : TCO.Icons.get('pause');
        }
        const isMuted = Boolean(orig.muted || orig.volume === 0);
        if (muteBtn && isMuted !== s._lastMuted) {
          s._lastMuted = isMuted;
          muteBtn.innerHTML = isMuted
            ? TCO.Icons.get('volOff')
            : TCO.Icons.get('volOn');
        }
        const dur = orig.duration;
        const cur = orig.currentTime || 0;
        const hasDur = Number.isFinite(dur) && dur > 0;
        if (seek) {
          seek.disabled = !hasDur;
          if (!s.seeking && hasDur) {
            seek.value = String(Math.min(1000, Math.max(0, Math.round((cur / dur) * 1000))));
          }
        }
        if (time) {
          time.textContent = hasDur
            ? `${TCO.formatDuration(cur)} / ${TCO.formatDuration(dur)}`
            : TCO.formatDuration(cur);
        }
      };

      const onReady = () => {
        attach();
        if (s.wantPlay && orig.paused && !orig.ended) orig.play().catch(() => {});
        sync();
      };
      const onPlay = () => { attach(); sync(); };
      const onEnd = () => { if (!orig.loop) s.wantPlay = false; sync(); };
      const onSeekStart = () => { s.seeking = true; };
      const onSeekEnd = () => { s.seeking = false; };
      const onSeek = () => {
        if (Number.isFinite(orig.duration) && orig.duration > 0) {
          try { orig.currentTime = (Number(seek.value) / 1000) * orig.duration; } catch (_) {}
        }
      };

      ['loadedmetadata', 'loadeddata', 'canplay'].forEach((ev) => orig.addEventListener(ev, onReady));
      ['playing', 'play'].forEach((ev) => orig.addEventListener(ev, onPlay));
      ['pause', 'timeupdate', 'durationchange', 'volumechange'].forEach((ev) => orig.addEventListener(ev, sync));
      orig.addEventListener('ended', onEnd);
      if (seek) {
        seek.addEventListener('pointerdown', onSeekStart);
        seek.addEventListener('pointerup', onSeekEnd);
        seek.addEventListener('input', onSeek);
        seek.addEventListener('change', onSeekEnd);
      }

      s.attach = attach;
      s.sync = sync;
      s.off = () => {
        if (s._onAddTrack) {
          s.stream?.removeEventListener?.('addtrack', s._onAddTrack);
          s._onAddTrack = null;
        }
        ['loadedmetadata', 'loadeddata', 'canplay'].forEach((ev) => orig.removeEventListener(ev, onReady));
        ['playing', 'play'].forEach((ev) => orig.removeEventListener(ev, onPlay));
        ['pause', 'timeupdate', 'durationchange', 'volumechange'].forEach((ev) => orig.removeEventListener(ev, sync));
        orig.removeEventListener('ended', onEnd);
        if (seek) {
          seek.removeEventListener('pointerdown', onSeekStart);
          seek.removeEventListener('pointerup', onSeekEnd);
          seek.removeEventListener('input', onSeek);
          seek.removeEventListener('change', onSeekEnd);
        }
      };

      const ok = attach();
      sync();
      return ok;
    }

    pauseBackgroundVideos(activeOrig = this.session?.orig || null) {
      return VideoMirror.pauseBackgroundVideos(activeOrig);
    }

    static pauseBackgroundVideos(activeOrig = null) {
      if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return 0;
      const hidden = Boolean(document.hidden);
      let pausedCount = 0;
      for (const v of document.querySelectorAll('video')) {
        if (!v || typeof v.pause !== 'function') continue;
        const inAppRoot = Boolean(v.closest?.('#tco-app-root'));
        if (!hidden) {
          if (inAppRoot) continue;
          if (activeOrig && v === activeOrig) continue;
        }
        if (!v.paused && !v.ended) {
          try {
            v.pause();
            pausedCount++;
          } catch (_) {}
        }
      }
      return pausedCount;
    }
  }

  TCO.VideoMirror = VideoMirror;
})();

} catch (__tcoModErr) {
  try { window.__tcoDiag && window.__tcoDiag.report("app/views/video-mirror.js", __tcoModErr); } catch (__tcoE) {}
}

/* ===== app/views/chrome-view.js ===== */
try {
(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});

  class ChromeView {
    constructor() {
      this.menu = null;
      this.lightbox = null;
      this.helpOpen = false;
      this.toastTimer = null;
    }

    titlebarMarkup() {
      const I = TCO.Icons;
      return `
        <header class="tco-titlebar">
          <div class="tco-qat">
            <button class="tco-app-badge" data-act="home" title="Working with Threads">${I.get('app')}</button>
            <button class="tco-qat-btn" data-act="sync" title="Send/Receive All Folders">${I.get('sync')}</button>
            <button class="tco-qat-btn" data-act="compose-reply" title="Reply">${I.get('qatReply')}</button>
            <button class="tco-qat-btn narrow" data-act="menu-view" data-dd="1" title="Customize Quick Access Toolbar">${I.get('qatMore')}</button>
          </div>
          <div class="tco-search-slot">
            <div class="tco-search-box">
              ${I.get('search')}
              <input class="tco-search-input" type="text" placeholder="Search" />
              <button class="tco-search-clear" data-act="clear-search" style="display:none">✕</button>
            </div>
          </div>
          <div class="tco-win-controls">
            <button class="tco-profile-btn" id="tco-profile" data-act="menu-file" data-dd="1">C</button>
            <button class="tco-win-btn" data-act="toggle-folders" title="Collapse / Expand Folder Pane">${I.get('winMin')}</button>
            <button class="tco-win-btn" data-act="toggle-ribbon" title="Collapse / Expand Ribbon">${I.get('winMax')}</button>
            <button class="tco-win-btn close" data-act="disable-mode" title="Return to Original Threads">${I.get('winClose')}</button>
          </div>
        </header>
      `;
    }

    updateTitlebar(store, root) {
      if (!root || !store) return;
      const tr = store.t();
      const inp = root.querySelector('.tco-search-input');
      if (inp) {
        inp.placeholder = tr.searchPlaceholder;
        if (inp.value !== store.searchQuery && document.activeElement !== inp) {
          inp.value = store.searchQuery || '';
        }
      }
      const clr = root.querySelector('.tco-search-clear');
      if (clr) {
        clr.title = tr.clearSearch;
        clr.style.display = store.searchQuery ? 'inline-block' : 'none';
      }

      const prof = root.querySelector('#tco-profile');
      if (prof) {
        const name = (store.config.displayName || '').trim();
        const acct = store.config.accountEmail || TCO.DEFAULT_CONFIG.accountEmail;
        const ch = /^[A-Za-z0-9]/.test(name) ? name[0] : (acct[0] || 'C');
        prof.textContent = ch.toUpperCase();
        prof.title = `${name || acct}\n${acct}`;
      }

      const betaCompose = Boolean(TCO.isBetaActive?.(store.config));
      root.querySelectorAll('.tco-qat-btn[data-act="compose-reply"]').forEach((btn) => {
        btn.style.display = betaCompose ? '' : 'none';
      });
    }

    renderRibbon(store, host) {
      if (!host || !store) return;
      const I = TCO.Icons;
      const tr = store.t();
      const rb = tr.ribbon;
      const sel = store.getSelectedPost();
      const hasSel = Boolean(sel);
      const betaEnabled = Boolean(TCO.isBetaActive?.(store.config));
      const canCompose = true;
      const canReply = betaEnabled && hasSel;
      const composeNewTitle = rb.newEmail.join(' ');
      const composeMenuTitle = rb.newItems.join(' ');
      const replyTitle = betaEnabled ? rb.reply : tr.betaDisabledNotice;
      const flagged = Boolean(sel && store.flaggedIds.has(sel.id));
      const esc = TCO.escapeHtml;
      const activeTab = store.activeRibbonTab || 'home';

      TCO.Dom.setHtml(host, `
        <div class="tco-tabbar">
          <button class="tco-tab ${activeTab === 'file' ? 'active' : ''}" data-act="menu-file" data-dd="1">${tr.tabs.file}</button>
          <button class="tco-tab ${activeTab === 'home' ? 'active' : ''}" data-act="home">${tr.tabs.home}</button>
          <button class="tco-tab ${activeTab === 'sendReceive' ? 'active' : ''}" data-act="sync">${tr.tabs.sendReceive}</button>
          <button class="tco-tab ${activeTab === 'folder' ? 'active' : ''}" data-act="toggle-folders">${tr.tabs.folder}</button>
          <button class="tco-tab ${activeTab === 'view' ? 'active' : ''}" data-act="menu-view" data-dd="1">${tr.tabs.view}</button>
          <button class="tco-tab ${activeTab === 'help' ? 'active' : ''}" data-act="menu-help">${tr.tabs.help}</button>
        </div>
        <div class="tco-ribbon-card ${store.ribbonCollapsed ? 'collapsed' : ''}">
          <div class="tco-group">
            <div class="tco-group-row">
              <button class="tco-rbtn" data-act="new-mail" ${canCompose ? '' : 'disabled'} title="${esc(composeNewTitle)}">
                <span class="tco-rbtn-icon">${I.get('newMail')}</span>
                <span class="tco-rbtn-label"><span>${rb.newEmail[0]}</span><span>${rb.newEmail[1]}</span></span>
              </button>
              ${betaEnabled ? `
              <button class="tco-rbtn" data-act="new-mail-menu" data-dd="1" ${canCompose ? '' : 'disabled'} title="${esc(composeMenuTitle)}">
                <span class="tco-rbtn-icon">${I.get('newItems')}</span>
                <span class="tco-rbtn-label"><span>${rb.newItems[0]}</span><span class="tco-inline-caret">${rb.newItems[1]} ${I.get('chevDown')}</span></span>
              </button>
              ` : ''}
            </div>
            <div class="tco-group-caption">${rb.grpNew}</div>
          </div>

          <div class="tco-group">
            <div class="tco-group-row">
              <button class="tco-rbtn" data-act="delete-sel" ${hasSel ? '' : 'disabled'} title="${rb.delete}">
                <span class="tco-rbtn-icon">${I.get('delBig')}</span>
                <span class="tco-rbtn-label"><span>${rb.delete}</span></span>
              </button>
            </div>
            <div class="tco-group-caption">${rb.grpDelete}</div>
          </div>

          <div class="tco-group">
            <div class="tco-group-row">
              <button class="tco-rbtn" data-act="compose-reply" data-id="${esc(sel?.id || '')}" ${canReply ? '' : 'disabled'} title="${esc(replyTitle)}">
                <span class="tco-rbtn-icon">${I.get('replyBig')}</span>
                <span class="tco-rbtn-label"><span>${rb.reply}</span></span>
              </button>
              <button class="tco-rbtn" data-act="copy-link" data-url="${esc(sel?.url || '')}" ${hasSel ? '' : 'disabled'} title="${rb.forward}">
                <span class="tco-rbtn-icon">${I.get('forwardBig')}</span>
                <span class="tco-rbtn-label"><span>${rb.forward}</span></span>
              </button>
            </div>
            <div class="tco-group-caption">${rb.grpRespond}</div>
          </div>

          <div class="tco-group">
            <div class="tco-group-row">
              <button class="tco-rbtn" data-act="quick-steps" data-dd="1" title="${rb.grpQuickSteps}">
                <span class="tco-rbtn-icon">${I.get('quickSteps')}</span>
                <span class="tco-rbtn-label"><span>${rb.quickSteps[0]}</span><span class="tco-inline-caret">${rb.quickSteps[1]} ${I.get('chevDown')}</span></span>
              </button>
            </div>
            <div class="tco-group-caption">${rb.grpQuickSteps}</div>
          </div>

          <div class="tco-group">
            <div class="tco-group-row">
              <button class="tco-rbtn" data-act="list-filter" data-dd="1" title="${rb.move}">
                <span class="tco-rbtn-icon">${I.get('moveBig')}</span>
                <span class="tco-rbtn-label"><span>${rb.move}</span><span class="tco-rbtn-caret">${I.get('chevDown')}</span></span>
              </button>
            </div>
            <div class="tco-group-caption">${rb.grpMove}</div>
          </div>

          <div class="tco-group">
            <div class="tco-group-row">
              <button class="tco-rbtn" data-act="mark-read" title="${rb.unreadRead.join(' ')}">
                <span class="tco-rbtn-icon">${I.get('markReadBig')}</span>
                <span class="tco-rbtn-label"><span>${rb.unreadRead[0]}</span><span>${rb.unreadRead[1]}</span></span>
              </button>
              <button class="tco-rbtn ${flagged ? 'active' : ''}" data-act="flag" data-id="${esc(sel?.id || '')}" ${hasSel ? '' : 'disabled'} title="${rb.followUp}">
                <span class="tco-rbtn-icon">${I.get('tagsBig')}</span>
                <span class="tco-rbtn-label"><span>${rb.followUp}</span></span>
              </button>
            </div>
            <div class="tco-group-caption">${rb.grpTags}</div>
          </div>

          <div class="tco-group">
            <div class="tco-group-row">
              <button class="tco-rbtn" data-act="focus-search" title="${rb.find}">
                <span class="tco-rbtn-icon">${I.get('findBig')}</span>
                <span class="tco-rbtn-label"><span>${rb.find}</span></span>
              </button>
            </div>
            <div class="tco-group-caption">${rb.grpFind}</div>
          </div>

          <div class="tco-group">
            <div class="tco-group-row">
              <button class="tco-rbtn" data-act="list-sort" data-dd="1" title="${rb.readAloud.join(' ')}">
                <span class="tco-rbtn-icon">${I.get('readAloud')}</span>
                <span class="tco-rbtn-label"><span>${rb.readAloud[0]}</span><span>${rb.readAloud[1]}</span></span>
              </button>
            </div>
            <div class="tco-group-caption">${rb.grpSpeech}</div>
          </div>

          <div class="tco-group">
            <div class="tco-group-row">
              <button class="tco-rbtn" data-act="menu-view" data-dd="1" title="${rb.translate}">
                <span class="tco-rbtn-icon">${I.get('translate')}</span>
                <span class="tco-rbtn-label"><span>${rb.translate}</span><span class="tco-rbtn-caret">${I.get('chevDown')}</span></span>
              </button>
            </div>
            <div class="tco-group-caption">${rb.grpLanguage}</div>
          </div>

          <button class="tco-ribbon-toggle" data-act="toggle-ribbon" title="${store.ribbonCollapsed ? rb.expandRibbon : rb.collapseRibbon}">
            ${store.ribbonCollapsed ? I.get('chevDown') : I.get('chevUp')}
          </button>
        </div>
      `);
    }

    renderStatus(store, activeView, ctx, bar) {
      if (!bar || !store) return;
      const tr = store.t().status;

      let summary = null;
      if (activeView && typeof activeView.getStatusSummary === 'function') {
        summary = activeView.getStatusSummary(ctx);
      }

      if (!summary) {
        const posts = TCO.Nav.getVisiblePosts(store, store.folder, { ignoreUiFilters: true });
        summary = {
          items: posts.length,
          unread: posts.filter((p) => !store.readIds.has(p.id)).length,
          updating: Boolean(store.loadingMore)
        };
      }

      const itemCount = Number(summary.items || 0);
      const unreadCount = Number(summary.unread || 0);
      const isUpdating = Boolean(summary.updating || store.loadingMore || store.dmBusy);
      const esc = TCO.escapeHtml;
      const folderDesc = TCO.Nav.getFolder(store.folder);
      const folderLabel = TCO.Nav.getFolderLabel(folderDesc, store);
      const statusMsg = isUpdating ? tr.updating : tr.upToDate;

      TCO.Dom.setHtml(bar, `
        <div class="tco-status-group">
          <span class="tco-status-msg">${esc(statusMsg)}</span>
          <span>${tr.items(itemCount)}</span>
          <span>${tr.unread(unreadCount)}</span>
        </div>
        <div class="tco-status-group">
          ${folderLabel ? `<span>${esc(folderLabel)}</span>` : ''}
          <span>${tr.connected}</span>
        </div>
      `);
    }

    openMenu(anchor, items, slot) {
      if (!anchor || !slot) return;
      const r = anchor.getBoundingClientRect();
      this.menu = {
        top: Math.min(window.innerHeight - 170, r.bottom + 4),
        left: Math.min(window.innerWidth - 220, Math.max(8, r.left)),
        items: Array.isArray(items) ? items : []
      };
      this.renderMenu(slot);
    }

    closeMenu(slot) {
      if (!this.menu) return false;
      this.menu = null;
      this.renderMenu(slot);
      return true;
    }

    renderMenu(slot) {
      if (!slot) return;
      if (!this.menu) {
        slot.innerHTML = '';
        return;
      }
      const { top, left, items } = this.menu;
      const esc = TCO.escapeHtml;
      slot.innerHTML = `
        <div class="tco-menu" style="top:${top}px;left:${left}px">
          ${items.map((it, i) => (it?.divider ? '<div class="tco-menu-sep" role="separator"></div>' : `<button class="tco-menu-item" data-mi="${i}">${esc(it.label)}</button>`)).join('')}
        </div>
      `;
      slot.querySelectorAll('[data-mi]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const item = items[Number(btn.dataset.mi)];
          this.menu = null;
          this.renderMenu(slot);
          item?.run?.();
        });
      });
    }

    openHelp(store, slot) {
      this.lightbox = null;
      this.helpOpen = true;
      this.renderModal(store, slot);
    }

    openLightbox(images, index, store, slot) {
      if (!Array.isArray(images) || !images.length) return;
      const safeIndex = ((Number(index) || 0) % images.length + images.length) % images.length;
      this.helpOpen = false;
      this.lightbox = { images, index: safeIndex };
      this.renderModal(store, slot);
    }

    stepLightbox(delta, store, slot) {
      if (!this.lightbox?.images?.length) return;
      const n = this.lightbox.images.length;
      this.lightbox.index = (this.lightbox.index + delta + n) % n;
      this.renderModal(store, slot);
    }

    closeModal(store, slot) {
      const had = Boolean(this.lightbox || this.helpOpen);
      this.lightbox = null;
      this.helpOpen = false;
      this.renderModal(store, slot);
      return had;
    }

    renderModal(store, slot) {
      if (!slot || !store) return;
      const md = store.t().modal;
      const esc = TCO.escapeHtml;

      if (this.lightbox) {
        const { images, index } = this.lightbox;
        const cur = images[index];
        slot.innerHTML = `
          <div class="tco-backdrop" data-act="close-modal">
            <div class="tco-lightbox">
              <img src="${esc(cur.url)}" alt="${esc(cur.alt || '')}" />
              <div class="tco-lightbox-bar">
                ${images.length > 1 ? `<button class="tco-btn" data-act="lb-prev">${md.prev}</button>` : ''}
                <span>${index + 1} / ${images.length}</span>
                ${images.length > 1 ? `<button class="tco-btn" data-act="lb-next">${md.next}</button>` : ''}
                <button class="tco-btn" data-act="close-modal">${md.closeEsc}</button>
              </div>
            </div>
          </div>
        `;
        return;
      }

      if (this.helpOpen) {
        const tr = store.t();
        const betaEnabled = Boolean(TCO.isBetaActive?.(store.config));
        const buildVer = TCO.getBuildVersion?.() || '';
        slot.innerHTML = `
          <div class="tco-backdrop" data-act="close-modal">
            <div class="tco-dialog">
              <h3>${md.helpTitle}</h3>
              <div class="tco-shortcuts">
                <div class="tco-shortcut-row"><span>${md.kNav}</span><span class="tco-kbd">↑ / ↓ / J / K</span></div>
                ${betaEnabled ? `
                  <div class="tco-shortcut-row"><span>${md.kReply}</span><span class="tco-kbd">R</span></div>
                  <div class="tco-shortcut-row"><span>${md.kNew}</span><span class="tco-kbd">N</span></div>
                ` : ''}
                <div class="tco-shortcut-row"><span>${md.kSpace}</span><span class="tco-kbd">Space</span></div>
                <div class="tco-shortcut-row"><span>${md.kLight}</span><span class="tco-kbd">← / →</span></div>
                <div class="tco-shortcut-row"><span>${md.kToggle}</span><span class="tco-kbd">Alt + Shift + O</span></div>
              </div>
              <label class="tco-beta-setting">
                <input type="checkbox" data-act="toggle-beta" ${store.config.enableBetaFeatures ? 'checked' : ''} />
                <span>${esc(tr.enableBetaFeatures)}</span>
                <span class="tco-beta-badge">${esc(tr.betaBadge)}</span>
              </label>
              <div class="tco-dialog-foot">
                <span class="tco-build-ver" title="Extension build version">${buildVer ? `v${esc(buildVer)}` : ''}</span>
                <button class="tco-btn" data-act="close-modal">${md.gotIt}</button>
              </div>
            </div>
          </div>
        `;
        return;
      }

      slot.innerHTML = '';
    }

    toast(msg, toastEl) {
      if (!toastEl || !msg) return;
      toastEl.textContent = msg;
      toastEl.classList.add('show');
      clearTimeout(this.toastTimer);
      this.toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2200);
    }

    dispose() {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
      this.menu = null;
      this.lightbox = null;
      this.helpOpen = false;
    }
  }

  TCO.ChromeView = ChromeView;
})();

} catch (__tcoModErr) {
  try { window.__tcoDiag && window.__tcoDiag.report("app/views/chrome-view.js", __tcoModErr); } catch (__tcoE) {}
}

/* ===== app/views/nav-view.js ===== */
try {
(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});

  function formatDmUnreadBadge(count) {
    const n = Number(count || 0);
    if (!Number.isFinite(n) || n <= 0) return '';
    return n > 9 ? '9+' : String(Math.floor(n));
  }

  class NavView {
    constructor(store) {
      this.store = store || null;
    }

    renderRail(el, store = this.store) {
      if (!el || !store) return;
      const esc = TCO.escapeHtml;
      const tr = store.t();
      const railDict = tr.rail || {};
      const betaEnabled = Boolean(TCO.isBetaActive?.(store.config));
      const dmUnread = betaEnabled && typeof store.getDmUnreadCount === 'function' ? store.getDmUnreadCount() : 0;
      const dmUnreadBadge = formatDmUnreadBadge(dmUnread);
      const buttons = (TCO.Nav.RAIL_ITEMS || [])
        .map((item) => {
          const active = typeof item.isActive === 'function' ? Boolean(item.isActive(store)) : false;
          const baseLabel = railDict[item.labelKey] || item.id;
          const label = item.id === 'dm' ? `${baseLabel} (${tr.betaBadge})` : baseLabel;
          const railBadge = item.id === 'dm' && dmUnreadBadge
            ? `<span class="tco-rail-badge" aria-label="${dmUnread} unread">${esc(dmUnreadBadge)}</span>`
            : '';
          return `
            <button type="button" class="tco-rail-btn ${active ? 'active' : ''}" data-act="rail" data-rail="${esc(item.id)}" title="${esc(label)}">
              ${TCO.Icons.get(item.icon)}
              ${railBadge}
            </button>
          `;
        }).join('');

      TCO.Dom.setHtml(el, `
        ${buttons}
        <div class="tco-rail-spacer"></div>
        <button type="button" class="tco-rail-btn" data-act="rail" data-rail="apps" data-dd="1" title="${esc(railDict.more || 'More Apps')}">
          ${TCO.Icons.get('railApps')}
        </button>
      `);
    }

    renderFolders(pane, store = this.store) {
      if (!pane || !store) return;
      pane.classList.toggle('collapsed', Boolean(store.folderCollapsed));

      const esc = TCO.escapeHtml;
      const tr = store.t();
      const f = tr.folders || {};
      const betaEnabled = Boolean(TCO.isBetaActive?.(store.config));
      const dmUnread = betaEnabled && typeof store.getDmUnreadCount === 'function' ? store.getDmUnreadCount() : 0;
      const dmUnreadBadge = formatDmUnreadBadge(dmUnread);
      const sections = TCO.Nav.FOLDER_SECTIONS || [];

      const sectionsHtml = sections.map((sec, idx) => {
        const collapsed = Boolean(sec.collapsible && store.collapsedSections?.has(sec.id));
        const label = typeof sec.getLabel === 'function'
          ? sec.getLabel(store)
          : (f[sec.labelKey] || sec.id);
        const chev = collapsed ? TCO.Icons.get('chevRight') : TCO.Icons.get('chevDown');

        const itemsHtml = collapsed
          ? ''
          : (sec.items || [])
              .filter((item) => betaEnabled || item.id !== 'drafts')
              .map((item) => {
              const isCompose = item.isOverlay === 'compose';
              const isBetaItem = item.id === 'dm' || isCompose;
              const active = item.isOverlay
                ? store.readingOverlay === item.isOverlay
                : (!store.readingOverlay && store.rail === 'mail' && store.folder === item.id);
              const rawBadge = (item.id === 'dm' && !betaEnabled)
                ? ''
                : (typeof item.getBadge === 'function' ? item.getBadge(store) : '');
              const badge = rawBadge === 0 || rawBadge === null || rawBadge === undefined ? '' : String(rawBadge);
              const rightBadgeHtml = (item.id === 'dm' && dmUnreadBadge)
                ? `<span class="tco-dm-unread-badge" aria-label="${dmUnread} unread">${esc(dmUnreadBadge)}</span>`
                : `<span class="tco-folder-badge ${item.mutedBadge ? 'muted' : ''}">${esc(badge)}</span>`;
              const itemLabel = TCO.Nav.getFolderLabel(item, store);
              const act = isCompose ? 'new-mail' : 'folder';

              return `
                <button type="button" class="tco-folder-btn ${active ? 'active' : ''}" data-act="${act}" data-folder="${esc(item.id)}">
                  ${TCO.Icons.get(item.icon)}
                  <span class="tco-folder-name">${esc(itemLabel)}</span>
                  ${isBetaItem ? `<span class="tco-beta-badge">${esc(tr.betaBadge)}</span>` : ''}
                  ${rightBadgeHtml}
                </button>
              `;
            }).join('');

        return `
          ${idx > 0 ? '<div class="tco-folder-sep"></div>' : ''}
          <button type="button" class="tco-folder-heading" data-act="toggle-section" data-section="${esc(sec.id)}" aria-expanded="${collapsed ? 'false' : 'true'}">
            ${chev}
            <span title="${esc(label)}">${esc(label)}</span>
          </button>
          ${itemsHtml}
        `;
      }).join('');

      const buildVer = TCO.getBuildVersion?.() || '';
      TCO.Dom.setHtml(pane, `
        <div class="tco-folder-top">
          <button type="button" class="tco-folder-collapse" data-act="toggle-folders" title="${esc(store.folderCollapsed ? f.expandPane : f.collapsePane)}">
            ${store.folderCollapsed ? TCO.Icons.get('chevRight') : TCO.Icons.get('chevLeft')}
          </button>
        </div>
        <div class="tco-folder-tree">
          ${sectionsHtml}
          ${buildVer ? `<div class="tco-folder-ver" title="Extension build version">v${esc(buildVer)}</div>` : ''}
        </div>
      `);
    }
  }

  TCO.NavView = NavView;
})();

} catch (__tcoModErr) {
  try { window.__tcoDiag && window.__tcoDiag.report("app/views/nav-view.js", __tcoModErr); } catch (__tcoE) {}
}

/* ===== app/views/feed-view.js ===== */
try {
(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});

  const FEED_KINDS = new Set(['for_you', 'following', 'liked', 'saved']);

  let lastReadingFp = '';
  let lastMainFp = '';
  let lastRepliesFp = '';
  let lastRenderedReadingSig = '';
  const replyRenderCache = new Map();
  let lastRenderedId = null;
  let lastRenderedFeedKey = '';
  let lastRenderedPostIds = [];
  let lastScrollPull = 0;
  let readDelayTimer = null;

  function cancelReadTimer() {
    clearTimeout(readDelayTimer);
    readDelayTimer = null;
  }

  function resolveFeedRenderKey(store) {
    if (!store) return 'for_you';
    if (store.rail === 'todo') return 'todo';
    if (FEED_KINDS.has(store.folder)) {
      return store.getActiveFeedKey?.() || store.folder;
    }
    return store.folder || 'for_you';
  }

  function patchRowInPlace(ctx, postId) {
    if (!ctx?.root || !postId) return false;
    const store = ctx.store;
    const activeKey = resolveFeedRenderKey(store);
    if (!lastRenderedFeedKey || activeKey !== lastRenderedFeedKey) return false;
    const scroll = ctx.root.querySelector('#tco-list-scroll');
    if (!scroll) return false;
    const desc = TCO.Nav?.getFolder?.(store.folder);
    if (store.unreadOnly || store.filterMode === 'unread' || (desc?.showInboxTabs && store.inboxTab === 'other')) {
      return false;
    }
    const visible = TCO.Nav?.getVisiblePosts?.(store, activeKey) || [];
    if (
      visible.length !== lastRenderedPostIds.length ||
      visible.some((item, idx) => item.id !== lastRenderedPostIds[idx])
    ) {
      return false;
    }
    const sid = String(postId);
    const row = Array.from(scroll.querySelectorAll('.tco-row[data-post-id]'))
      .find((el) => el.dataset.postId === sid);
    if (!row) return false;
    const p = store.getPost(sid);
    if (!p) return false;

    const esc = TCO.escapeHtml;
    const unread = !store.readIds.has(p.id);
    const flagged = store.flaggedIds.has(p.id);
    row.classList.toggle('unread', unread);
    row.classList.toggle('selected', p.id === store.selectedId);

    const badgesEl = row.querySelector('.tco-row-badges');
    if (badgesEl) {
      badgesEl.innerHTML =
        `${unread ? '' : `<button type="button" class="tco-row-unread-btn" data-act="toggle-unread-row" data-id="${esc(p.id)}" title="${esc(store.t().reading.markUnread)}">${TCO.Icons.get('railMail')}</button>`}` +
        `${p.hasMedia ? TCO.Icons.get('clip') : ''}${flagged ? TCO.Icons.get('flagOn') : ''}`;
    }
    const prevEl = row.querySelector('.tco-row-preview');
    if (prevEl) {
      prevEl.textContent = TCO.derivePreview(p, store.lang());
    }
    row.__tcoHtml = null;
    return true;
  }

  function clearDetailCache(keepRenderedId = false) {
    lastReadingFp = '';
    lastMainFp = '';
    lastRepliesFp = '';
    lastRenderedReadingSig = '';
    replyRenderCache.clear();
    if (!keepRenderedId) lastRenderedId = null;
  }

  function computeOptimisticLikes(post, nextLiked) {
    const rawLabel = String(post?.metrics?.likesLabel || '').trim();
    const curLikes = Number(post?.metrics?.likes || 0);
    if (!rawLabel || /^\d[\d,]*$/.test(rawLabel)) {
      const base = rawLabel ? parseInt(rawLabel.replace(/,/g, ''), 10) : curLikes;
      const likes = Math.max(0, base + (nextLiked ? 1 : -1));
      return {
        liked: nextLiked,
        likes,
        likesLabel: likes > 0 ? String(likes) : ''
      };
    }
    return {
      liked: nextLiked,
      likes: Math.max(0, curLikes + (nextLiked ? 1 : -1)),
      likesLabel: rawLabel
    };
  }

  function computeOptimisticReposts(post, nextReposted) {
    const rawLabel = String(post?.metrics?.repostsLabel || '').trim();
    const curReposts = Number(post?.metrics?.reposts || 0);
    if (!rawLabel || /^\d[\d,]*$/.test(rawLabel)) {
      const base = rawLabel ? parseInt(rawLabel.replace(/,/g, ''), 10) : curReposts;
      const reposts = Math.max(0, base + (nextReposted ? 1 : -1));
      return {
        reposted: nextReposted,
        reposts,
        repostsLabel: reposts > 0 ? String(reposts) : ''
      };
    }
    return {
      reposted: nextReposted,
      reposts: Math.max(0, curReposts + (nextReposted ? 1 : -1)),
      repostsLabel: rawLabel
    };
  }

  function computeReadingSnapSig(store) {
    if (!store?.selectedId || store.readingOverlay === 'compose') return '';
    const post = store.getPost(store.selectedId);
    if (!post) return '';
    const replies = store.getReplies(post.id);
    const ancestors = store.getAncestors?.(post.id) || [];
    const repost = post.content?.repostedPost || (post.repostedPostId ? store.getPost(post.repostedPostId) : null);
    const quote = post.content?.quotedPost || (post.quotedPostId ? store.getPost(post.quotedPostId) : null);
    const pageInfo = store.getReplyPageInfo?.(post.id);
    const replySig = replies
      .map((r) => [r.id, r.content?.text || '', r.metrics?.likesLabel || '', r.viewerState?.isLiked ? '1' : '0'].join(':'))
      .join('|');
    const ancSig = ancestors
      .map((a) => [a.id, a.content?.text || '', a.content?.media?.length || 0].join(':'))
      .join('|');
    return [
      post.id,
      post.content?.text || '',
      store.readingHistory?.length || 0,
      post.replyToAuthor || '',
      post.replyToPostId || '',
      repost?.id || '',
      repost?.content?.text || '',
      quote?.id || '',
      quote?.content?.text || '',
      post.metrics?.likesLabel || '',
      post.metrics?.repostsLabel || '',
      post.viewerState?.isLiked ? '1' : '0',
      post.viewerState?.isReposted ? '1' : '0',
      post.viewerState?.isSaved ? '1' : '0',
      store.loadingReplyId || '',
      store.repliesOpenIds.has(post.id) ? '1' : '0',
      pageInfo?.hasNextPage ? '1' : '0',
      pageInfo?.endCursor || '',
      pageInfo?.loadingMore ? '1' : '0',
      ancSig,
      replySig
    ].join('§');
  }

  function renderParts(ctx, parts) {
    if (typeof ctx.render === 'function') {
      ctx.render(parts);
      return;
    }
    ctx.renderAll?.();
  }

  function preserveReadingScroll(ctx, postId, fn) {
    const prevScroller = ctx.root?.querySelector('.tco-reading-scroll');
    const savedTop = prevScroller ? prevScroller.scrollTop : 0;
    const result = typeof fn === 'function' ? fn() : undefined;
    const restore = () => {
      if (postId && ctx.store?.selectedId !== postId) return;
      const curScroller = ctx.root?.querySelector('.tco-reading-scroll') || prevScroller;
      if (curScroller && curScroller.isConnected) {
        curScroller.scrollTop = savedTop;
      }
    };
    restore();
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(restore);
    }
    return result;
  }

  function captureMediaBoxHeights(container) {
    const heights = new Map();
    if (!container) return heights;
    container.querySelectorAll('.tco-media-box[data-mkey]').forEach((box) => {
      const mkey = box.dataset?.mkey;
      if (!mkey || heights.has(mkey)) return;
      const h = Math.round(box.getBoundingClientRect?.().height || box.offsetHeight || 0);
      if (h > 0) heights.set(mkey, h);
    });
    return heights;
  }

  function applyMediaBoxHeights(container, heightMap) {
    if (!container || !heightMap || !heightMap.size) return;
    container.querySelectorAll('.tco-media-box[data-mkey]').forEach((box) => {
      const mkey = box.dataset?.mkey;
      const h = mkey ? heightMap.get(mkey) : 0;
      if (!h) return;
      box.style.minHeight = `${h}px`;
      const img = box.querySelector('img');
      if (!img || img.complete) {
        box.style.minHeight = '';
        return;
      }
      const clear = () => {
        if (box.isConnected) box.style.minHeight = '';
      };
      img.addEventListener('load', clear, { once: true });
      img.addEventListener('error', clear, { once: true });
      setTimeout(clear, 1200);
    });
  }

  function renderTagRow(content, esc) {
    const firstThread = content?.firstThread || '';
    const topicTag = content?.topicTag || '';
    if (!firstThread && !topicTag) return '';
    return `<div class="tco-tag-row">${firstThread ? `<span class="tco-tag"># ${esc(firstThread)}</span>` : ''}${topicTag ? `<span class="tco-tag"># ${esc(topicTag)}</span>` : ''}</div>`;
  }

  function resolveListNodes(ctx, el) {
    const pane = el?.classList?.contains('tco-list-pane') ? el : el?.closest?.('.tco-list-pane');
    const head = ctx.listHead || pane?.querySelector('#tco-list-head') || ctx.root?.querySelector('#tco-list-head');
    const scroll = el?.id === 'tco-list-scroll'
      ? el
      : (pane?.querySelector('#tco-list-scroll') || ctx.root?.querySelector('#tco-list-scroll') || el);
    return { head, scroll };
  }

  function isOffActiveFeed(store) {
    const kind = TCO.Extractor?.getPageFeedKind?.() || '';
    if (kind === 'detail' || kind === 'other') return true;
    const desc = TCO.Nav.getFolder(store.folder);
    if (desc?.feedKind && kind && kind !== 'dm' && kind !== desc.feedKind) {
      return true;
    }
    return false;
  }

  function pullMoreFeed(ctx) {
    const store = ctx.store;
    if (isOffActiveFeed(store)) {
      returnToActiveFeed(ctx);
      return;
    }
    if (store.loadingMore) return;
    store.loadingMore = true;
    renderParts(ctx, ['list', 'status']);
    TCO.Extractor?.scrollFeedDown?.();
    setTimeout(() => {
      if (store.loadingMore) {
        store.loadingMore = false;
        renderParts(ctx, ['list', 'status']);
      }
    }, 3200);
  }

  function returnToActiveFeed(ctx, targetFolderId) {
    const store = ctx.store;
    const desc = TCO.Nav.getFolder(targetFolderId || store.folder);
    const feedKind = desc?.feedKind || 'for_you';
    const nextFolder = desc?.feedKind ? desc.id : 'for_you';

    store.openedDetailFromFeed = false;
    store.loadingReplyId = null;
    store.rail = 'mail';
    store.folder = nextFolder;
    store.activeFeedKind = feedKind;
    store.readingOverlay = null;
    store.authorScope = '';
    store.topicScope = null;
    store.loadingMore = true;
    store.nextNavGen();
    renderParts(ctx, 'all');

    if (TCO.Extractor?.navigateFeed?.(feedKind)) {
      ctx.toast?.(store.t().toasts.loadingHome);
      setTimeout(() => TCO.Runtime?.resync?.(), 450);
      setTimeout(() => TCO.Runtime?.resync?.(), 1300);
      setTimeout(() => {
        store.loadingMore = false;
        TCO.Runtime?.resync?.();
        renderParts(ctx, ['list', 'status']);
      }, 2500);
    } else {
      store.loadingMore = false;
      renderParts(ctx, ['list', 'status']);
    }
  }

  function selectPost(ctx, id, opts = {}) {
    const store = ctx.store;
    if (!id) return;
    if (id !== store.selectedId) {
      store.clearUnlockedMedia?.();
    }
    cancelReadTimer();
    if (store.openedDetailFromFeed && TCO.Extractor?.getPostDetailId?.() && id !== store.selectedId) {
      store.openedDetailFromFeed = false;
      store.loadingReplyId = null;
      TCO.Extractor.navigateBack();
    }
    if (!opts.keepRail) store.rail = 'mail';
    if (!opts.preserveHistory) store.clearReadingHistory?.();
    store.readingOverlay = null;
    store.hasUserSelectedPost = true;
    store.selectedId = id;
    const selectedPost = store.getPost(id);
    if (selectedPost) {
      TCO.FeedAdapter?.hydratePostContext?.(selectedPost);
    }
    if (!store.readIds.has(id)) {
      readDelayTimer = setTimeout(() => {
        readDelayTimer = null;
        if (store.selectedId === id && store.hasUserSelectedPost) {
          store.markRead?.(id);
          const patched = patchRowInPlace(ctx, id);
          renderParts(ctx, patched ? ['folders', 'status'] : ['folders', 'list', 'status']);
        }
      }, 900);
    }
    renderParts(ctx, ['rail', 'folders', 'ribbon', 'list', 'reading', 'status']);
  }

  function stepSelection(ctx, delta, folderId) {
    const store = ctx.store;
    const list = TCO.Nav.getVisiblePosts(store, folderId || store.folder);
    if (!list.length) return false;
    const cur = store.selectedId;
    const idx = list.findIndex((p) => p.id === cur);
    const next = idx < 0 ? 0 : Math.max(0, Math.min(list.length - 1, idx + delta));
    selectPost(ctx, list[next].id, { keepRail: store.rail === 'todo' });
    return true;
  }

  function renderMediaHtml(mediaList, itemId, revealed, revealKey, store) {
    if (!mediaList?.length) return '';
    const rd = store.t().reading;
    const esc = TCO.escapeHtml;
    let imgIdx = 0;
    let vidIdx = 0;

    const nodes = mediaList.map((m, mediaIdx) => {
      const mKey = `${itemId}:${mediaIdx}`;
      const tempUnlocked = !revealed && Boolean(store.unlockedMediaKeys?.has(mKey));
      const itemRevealed = revealed || tempUnlocked;
      const blurCls = itemRevealed ? '' : `blurred ${store.config.hoverPeek ? 'peek' : ''}`;
      const reblurBtn = tempUnlocked
        ? `<button type="button" class="tco-media-reblur-btn" data-act="unlock-media" data-mkey="${esc(mKey)}" title="${esc(rd.clickToHideImg)}">${esc(rd.clickToHideImg)}</button>`
        : '';

      if (m.type === 'image') {
        const i = imgIdx++;
        const fullSrc = String(m.url || '');
        const thumbSrc = String(m.thumbUrl || m.url || '');
        const activeSrc = itemRevealed ? fullSrc : thumbSrc;
        return `
          <div class="tco-media-box ${blurCls}" data-act="${itemRevealed ? 'lightbox' : 'unlock-media'}" data-id="${esc(itemId)}" data-key="${esc(revealKey)}" data-mkey="${esc(mKey)}" data-idx="${i}">
            <img src="${esc(activeSrc)}" data-full-src="${esc(fullSrc)}" data-thumb-src="${esc(thumbSrc)}" alt="${esc(m.alt || '')}" loading="lazy" decoding="async" />
            ${itemRevealed ? reblurBtn : `<div class="tco-media-mask"><span>${esc(rd.clickToViewImg)}</span></div>`}
          </div>
        `;
      }
      const v = vidIdx++;
      if (m.url && !m.isLiveStream) {
        return `
          <div class="tco-media-box ${blurCls}" ${itemRevealed ? '' : `data-act="unlock-media" data-key="${esc(revealKey)}" data-mkey="${esc(mKey)}"`}>
            <video src="${esc(m.url)}" ${m.poster ? `poster="${esc(m.poster)}"` : ''} controls muted playsinline preload="metadata"></video>
            ${itemRevealed ? reblurBtn : `<div class="tco-media-mask"><span>${rd.vidBadge(v + 1)}</span></div>`}
          </div>
        `;
      }
      const vk = esc(m.liveKey || '');
      return `
        <div class="tco-media-box tco-live-video ${blurCls}" data-vkey="${vk}" ${itemRevealed ? '' : `data-act="unlock-media" data-key="${esc(revealKey)}" data-mkey="${esc(mKey)}"`}>
          <video class="tco-live-video-el" autoplay muted playsinline ${m.poster ? `poster="${esc(m.poster)}"` : ''} ${itemRevealed ? `data-act="vid-toggle" data-vkey="${vk}"` : ''}></video>
          ${itemRevealed ? `
            ${reblurBtn}
            <div class="tco-live-bar">
              <button type="button" class="tco-live-btn" data-act="vid-toggle" data-vkey="${vk}" data-role="play">${TCO.Icons.get('play')}</button>
              <input class="tco-live-seek" type="range" min="0" max="1000" value="0" data-role="seek" disabled />
              <span class="tco-live-time" data-role="time">0:00</span>
              <button type="button" class="tco-live-btn" data-act="vid-mute" data-vkey="${vk}" data-role="mute">${TCO.Icons.get('volOff')}</button>
              <button type="button" class="tco-live-btn" data-act="vid-full" data-vkey="${vk}">${TCO.Icons.get('full')}</button>
            </div>
          ` : `<div class="tco-media-mask"><span>${rd.vidBadge(v + 1)}</span></div>`}
        </div>
      `;
    }).join('');

    return `<div class="tco-media-grid">${nodes}</div>`;
  }

  function renderQuotedHtml(q, revealed, revealKey, store, opts = {}) {
    if (!q) return '';
    const rd = store.t().reading;
    const esc = TCO.escapeHtml;
    const ts = TCO.formatTimestamp(q.timestamp, store.lang(), q.rawTime);
    const label = opts.label || rd.forwardedFrom;
    const fallbackText = opts.fallbackText || rd.quotedFallback;
    return `
      <div class="tco-quoted tco-clickable-card" data-act="open-related-post" data-id="${esc(q.id)}" data-url="${esc(q.url)}">
        <div class="tco-embedded-head">
          <div class="tco-quoted-meta">${esc(label)} <strong>@${esc(q.author.username)}</strong> &lt;${esc(q.author.email)}&gt; · ${esc(ts.full)}</div>
          <button type="button" class="tco-embedded-open-btn" data-act="open-related-post" data-id="${esc(q.id)}" data-url="${esc(q.url)}">${esc(rd.viewOriginalPost)} ↗</button>
        </div>
        ${renderTagRow(q.content, esc)}
        <div class="tco-text">${TCO.linkify(q.content.text || fallbackText)}</div>
        ${renderMediaHtml(q.content.media, q.id, revealed, revealKey, store)}
        ${renderLinkCardsHtml(q.content.linkCards, revealed, store)}
      </div>
    `;
  }

  function renderAncestorsHtml(ancestors, post, revealed, revealKey, store) {
    const rd = store.t().reading;
    const esc = TCO.escapeHtml;
    const lang = store.lang();
    if (Array.isArray(ancestors) && ancestors.length) {
      const items = ancestors.map((anc) => {
        const ts = TCO.formatTimestamp(anc.timestamp, lang, anc.rawTime);
        return `
          <div class="tco-ancestor-item">
            <div class="tco-ancestor-rail" aria-hidden="true">
              <span class="tco-ancestor-dot"></span>
              <span class="tco-ancestor-line"></span>
            </div>
            <div class="tco-ancestor-card tco-clickable-card" data-act="open-related-post" data-id="${esc(anc.id)}" data-url="${esc(anc.url)}">
              <div class="tco-ancestor-head">
                <div class="tco-ancestor-author">
                  <span class="tco-avatar sm" style="background:${anc.author.avatarColor}">${esc(anc.author.avatarLetter)}</span>
                  <strong>@${esc(anc.author.username)}</strong>
                  <span>${esc(ts.full)}</span>
                </div>
                <button type="button" class="tco-embedded-open-btn" data-act="open-related-post" data-id="${esc(anc.id)}" data-url="${esc(anc.url)}">${esc(rd.viewOriginalPost)} ↗</button>
              </div>
              ${renderTagRow(anc.content, esc)}
              <div class="tco-text">${anc.content.text ? TCO.linkify(anc.content.text) : `<span class="tco-muted-text">${rd.noText}</span>`}</div>
              ${renderMediaHtml(anc.content.media, anc.id, revealed, revealKey, store)}
              ${renderQuotedHtml(anc.content.quotedPost, revealed, revealKey, store)}
              ${renderLinkCardsHtml(anc.content.linkCards, revealed, store)}
            </div>
          </div>
        `;
      }).join('');
      return `<div class="tco-ancestors-wrap" aria-label="${esc(rd.originalPost)}">${items}</div>`;
    }

    const replyAuthor = post?.replyToAuthor || post?.thread?.replyToAuthor || '';
    const replyPostId = post?.replyToPostId || post?.thread?.replyToPostId || '';
    if (!replyAuthor && !replyPostId) return '';
    const targetUrl = replyPostId && replyAuthor
      ? `https://www.threads.com/@${replyAuthor}/post/${replyPostId}`
      : (replyPostId ? `https://www.threads.com/post/${replyPostId}` : post.url);
    return `
      <div class="tco-reply-context-bar">
        <span>↳ ${esc(rd.replyingTo(replyAuthor || 'Threads'))}</span>
        ${(replyPostId || post.url) ? `<button type="button" class="tco-embedded-open-btn" data-act="open-related-post" data-id="${esc(replyPostId)}" data-url="${esc(targetUrl)}">${esc(rd.viewOriginalPost)} ↗</button>` : ''}
      </div>
    `;
  }

  function renderLinkCardsHtml(cards, revealed, store) {
    if (!cards?.length) return '';
    const esc = TCO.escapeHtml;
    const blurCls = revealed ? '' : `blurred ${store.config.hoverPeek ? 'peek' : ''}`;
    return cards.map((c) => `
      <a class="tco-link-card" href="${esc(c.url)}" target="_blank" rel="noopener noreferrer">
        ${c.thumb ? `<div class="tco-link-thumb ${blurCls}"><img src="${esc(c.thumb)}" alt="" loading="lazy" decoding="async" /></div>` : ''}
        <div class="tco-link-info">
          <div class="tco-link-domain">${esc(c.domain)}</div>
          <div class="tco-link-title">${esc(c.title)}</div>
          ${c.subtitle ? `<div class="tco-link-sub">${esc(c.subtitle)}</div>` : ''}
        </div>
      </a>
    `).join('');
  }

  function renderSingleReplyHtml(r, revealed, rootId, store) {
    const rd = store.t().reading;
    const esc = TCO.escapeHtml;
    const ts = TCO.formatTimestamp(r.timestamp, store.lang(), r.rawTime);
    return `
      <div class="tco-reply ${r.thread.depth > 0 ? 'nested' : ''}">
        ${r.thread.depth > 0 && r.thread.parentAuthor ? `<div class="tco-reply-hint">↳ ${rd.replyTo} @${esc(r.thread.parentAuthor)}</div>` : ''}
        <div class="tco-reply-head">
          <div class="tco-reply-author">
            <span class="tco-avatar sm" style="background:${r.author.avatarColor}">${esc(r.author.avatarLetter)}</span>
            <span class="tco-sender-name">${esc(r.author.username)}</span>
            ${r.thread.isOp ? `<span class="tco-op-badge">${rd.authorBadge}</span>` : ''}
            <span class="tco-sender-email">&lt;${esc(r.author.email)}&gt;</span>
          </div>
          <div class="tco-reply-actions">
            <button type="button" class="tco-pill-btn ${r.viewerState.isLiked ? 'liked' : ''}" data-act="like" data-id="${esc(r.id)}">${r.viewerState.isLiked ? TCO.Icons.get('threadsHeartOn') : TCO.Icons.get('threadsHeart')}${r.metrics.likesLabel ? `<span>${esc(r.metrics.likesLabel)}</span>` : ''}</button>
            ${(TCO.isBetaActive?.(store.config)) ? `<button type="button" class="tco-pill-btn" data-act="compose-reply" data-id="${esc(r.id)}" title="${rd.replyAction}">${TCO.Icons.get('threadsComment')}</button>` : ''}
            <span class="tco-date-text">${esc(ts.full)}</span>
          </div>
        </div>
        <div class="tco-reply-body">
          ${renderTagRow(r.content, esc)}
          <div class="tco-text">${TCO.linkify(r.content.text || rd.noText)}</div>
          ${renderMediaHtml(r.content.media, r.id, revealed, rootId, store)}
          ${renderQuotedHtml(r.content.quotedPost, revealed, rootId, store)}
          ${renderLinkCardsHtml(r.content.linkCards, revealed, store)}
          ${r.thread.hasExpandReplies ? `<div><button type="button" class="tco-sub-btn" data-act="expand-sub" data-rid="${esc(r.id)}">↳ ${esc(r.thread.expandRepliesLabel || rd.showSubReplies)}</button></div>` : ''}
        </div>
      </div>
    `;
  }

  function renderRepliesHtml(replies, loading, revealed, rootId, store) {
    const rd = store.t().reading;
    if (loading && !replies.length) {
      return `<div class="tco-replies"><div class="tco-reply tco-muted-text">${rd.loadingRepliesCard}</div></div>`;
    }
    if (!replies.length) {
      return `<div class="tco-replies"><div class="tco-reply tco-muted-text">${rd.noReplies}</div></div>`;
    }
    return `
      <div class="tco-replies">
        ${replies.map((r) => renderSingleReplyHtml(r, revealed, rootId, store)).join('')}
        <div class="tco-replies-more"><button type="button" class="tco-btn" data-act="more-replies">${rd.loadMoreReplies}</button></div>
      </div>
    `;
  }

  const MAX_COMPOSE_IMAGES = 10;
  let composeFiles = [];
  let composeFilesKey = '';
  let composeFileSeq = 0;

  function clearComposeFiles() {
    for (const item of composeFiles) {
      if (item?.url) {
        try { URL.revokeObjectURL(item.url); } catch (_) {}
      }
    }
    composeFiles = [];
    composeFilesKey = '';
  }

  function syncComposeAttachments(container, store) {
    const scope = container || document;
    const rd = store.t().reading;
    const esc = TCO.escapeHtml;
    const attachBtn = scope.querySelector('#tco-compose-attach');
    if (attachBtn) {
      const count = composeFiles.length;
      const lbl = count > 0 ? `${rd.attachImages} (${count}/${MAX_COMPOSE_IMAGES})` : rd.attachImages;
      attachBtn.disabled = Boolean(store.composeSending) || count >= MAX_COMPOSE_IMAGES;
      const span = attachBtn.querySelector('span');
      if (span && span.textContent !== lbl) span.textContent = lbl;
    }

    const thumbs = scope.querySelector('#tco-compose-thumbs');
    if (!thumbs) return;
    if (!composeFiles.length) {
      thumbs.style.display = 'none';
      thumbs.innerHTML = '';
      return;
    }
    thumbs.style.display = 'flex';
    thumbs.innerHTML = composeFiles.map((item) => `
      <div class="tco-compose-thumb">
        <img src="${esc(item.url)}" alt="" loading="lazy" decoding="async" />
        <button type="button" class="tco-compose-thumb-rm" data-act="remove-compose-img" data-img-id="${esc(String(item.id))}" title="${esc(rd.removeImage)}">×</button>
      </div>
    `).join('');
  }

  function addComposeFiles(fileList, ctx) {
    const store = ctx.store;
    const tr = store.t();
    const incoming = Array.from(fileList || []).filter((f) => f && (!f.type || f.type.startsWith('image/')));
    if (!incoming.length) return;
    const room = Math.max(0, MAX_COMPOSE_IMAGES - composeFiles.length);
    if (incoming.length > room) {
      ctx.toast?.(tr.toasts.maxImages);
    }
    for (const f of incoming.slice(0, room)) {
      composeFiles.push({
        id: ++composeFileSeq,
        file: f,
        url: URL.createObjectURL(f)
      });
    }
    syncComposeAttachments(ctx.root, store);
  }

  function removeComposeFile(imgId, ctx) {
    const idx = composeFiles.findIndex((item) => String(item.id) === String(imgId));
    if (idx === -1) return;
    const [removed] = composeFiles.splice(idx, 1);
    if (removed?.url) {
      try { URL.revokeObjectURL(removed.url); } catch (_) {}
    }
    syncComposeAttachments(ctx.root, ctx.store);
  }

  function submitCompose(ctx) {
    const store = ctx.store;
    if (!store || store.composeSending) return;
    const tr = store.t();
    const rd = tr.reading;
    const isReply = store.composeMode === 'reply' && Boolean(store.composeTargetId);
    const targetId = isReply ? store.composeTargetId : null;
    const draftKey = isReply ? `reply:${targetId}` : 'new';

    const inputEl = ctx.root?.querySelector('#tco-compose-input');
    const raw = inputEl ? inputEl.value : (store.composeDraftByKey?.get(draftKey) || '');
    const clean = String(raw || '').trim();
    const files = composeFiles.map((item) => item.file);
    if (!clean && !files.length) {
      ctx.toast?.(tr.toasts.composeEmpty);
      return;
    }

    store.composeDraftByKey?.set(draftKey, raw);
    store.composeSending = true;

    const sendBtn = ctx.root?.querySelector('#tco-compose-send');
    const syncAttachBtn = (sending) => {
      const attachBtn = ctx.root?.querySelector('#tco-compose-attach');
      if (attachBtn) {
        attachBtn.disabled = sending || composeFiles.length >= MAX_COMPOSE_IMAGES;
      }
    };
    const syncSendBtn = (sending) => {
      if (sending) {
        TCO.Dom?.flashButtonState?.(sendBtn, tr.feedback.sending, {
          sticky: true,
          disabled: true,
          variant: 'pending'
        });
      } else {
        TCO.Dom?.restoreButtonState?.(sendBtn);
        if (sendBtn) {
          sendBtn.disabled = false;
          sendBtn.textContent = rd.send;
        }
      }
      syncAttachBtn(sending);
    };
    syncSendBtn(true);

    Promise.resolve()
      .then(() => (isReply
        ? TCO.Extractor?.replyToPost?.(targetId, clean, files)
        : TCO.Extractor?.createNewPost?.(clean, files)))
      .then((res) => {
        if (res && res.ok) {
          clearComposeFiles();
          store.composeDraftByKey?.delete(draftKey);
          TCO.Dom?.flashButtonState?.(sendBtn, tr.feedback.sent, {
            variant: 'success',
            duration: 600,
            disabled: true
          });
          ctx.toast?.(isReply ? tr.toasts.replySent : tr.toasts.postSent);
          TCO.Runtime?.resync?.();
          setTimeout(() => {
            store.composeSending = false;
            store.composeMode = 'new';
            store.composeTargetId = null;
            store.readingOverlay = null;
            clearDetailCache(true);
            renderParts(ctx, ['folders', 'reading', 'status']);
          }, 420);
          setTimeout(() => TCO.Runtime?.resync?.(), 800);
          setTimeout(() => TCO.Runtime?.resync?.(), 2000);
        } else {
          store.composeSending = false;
          syncSendBtn(false);
          ctx.toast?.(isReply ? tr.toasts.replyFail : tr.toasts.postFail);
        }
      })
      .catch((err) => {
        console.warn('[TCO] submitCompose failed:', err);
        store.composeSending = false;
        syncSendBtn(false);
        ctx.toast?.(isReply ? tr.toasts.replyFail : tr.toasts.postFail);
      });
  }

  function renderCompose(ctx, pane) {
    const store = ctx.store;
    if (!(TCO.isBetaActive?.(store.config))) {
      store.readingOverlay = null;
      renderPostReading(ctx, pane);
      return;
    }
    const lang = store.lang();
    const rd = store.t().reading;
    const esc = TCO.escapeHtml;
    const isReply = store.composeMode === 'reply' && Boolean(store.composeTargetId);
    const target = isReply ? (store.findPostById?.(store.composeTargetId) || store.getSelectedPost()) : null;
    const activeReply = Boolean(isReply && target);
    const draftKey = activeReply ? `reply:${target.id}` : 'new';
    const fp = `compose:${lang}:${draftKey}`;

    if (composeFilesKey && composeFilesKey !== draftKey) {
      clearComposeFiles();
    }
    composeFilesKey = draftKey;

    if (lastReadingFp === fp && pane.querySelector('.tco-compose-wrap')) {
      const sendBtn = pane.querySelector('#tco-compose-send');
      if (sendBtn) {
        sendBtn.disabled = Boolean(store.composeSending);
        sendBtn.textContent = store.composeSending ? rd.sending : rd.send;
      }
      syncComposeAttachments(pane, store);
      return;
    }

    clearDetailCache();
    lastReadingFp = fp;
    ctx.videoMirror?.stop?.();
    pane.classList.remove('empty');

    const title = activeReply ? rd.replyMessage : rd.newMessage;
    const toValue = activeReply
      ? `@${target.author.username} <${target.author.email}>`
      : 'Threads <feed@threads.mail>';
    const rawSubj = activeReply
      ? (target.content?.subject || TCO.deriveSubject(target, store.config))
      : '';
    const replySubject = activeReply ? `Re: ${rawSubj}` : '';
    const rawText = activeReply ? String(target.content?.text || '').replace(/\s+/g, ' ').trim() : '';
    const snippet = rawText.length > 180 ? `${rawText.slice(0, 180)}…` : (rawText || rd.noText);
    const draftVal = store.composeDraftByKey?.get(draftKey) || '';

    pane.innerHTML = `
      <div class="tco-card">
        <div class="tco-subject-bar tco-subject-bar--split">
          <div class="tco-subject-text">${esc(title)}</div>
          <div class="tco-compose-actions">
            <button type="button" class="tco-btn tco-btn-primary" id="tco-compose-send" data-act="send-compose" ${store.composeSending ? 'disabled' : ''}>${store.composeSending ? rd.sending : rd.send}</button>
            <button type="button" class="tco-btn" id="tco-compose-attach" data-act="attach-compose-img" ${store.composeSending || composeFiles.length >= MAX_COMPOSE_IMAGES ? 'disabled' : ''}>${TCO.Icons.get('clip')}<span>${esc(rd.attachImages)}</span></button>
            <button type="button" class="tco-btn" data-act="discard-compose" ${store.composeSending ? 'disabled' : ''}>${rd.discard}</button>
            <button type="button" class="tco-btn" data-act="close-compose">${rd.close}</button>
          </div>
        </div>
        <div class="tco-compose-wrap">
          <div class="tco-compose-row"><label>${rd.toField}</label><input type="text" readonly value="${esc(toValue)}" /></div>
          ${activeReply
            ? `<div class="tco-compose-row"><label>${rd.subjField}</label><input type="text" readonly value="${esc(replySubject)}" /></div>`
            : ''}
          ${activeReply ? `<div class="tco-compose-quote"><strong>@${esc(target.author.username)}</strong><span>${esc(snippet)}</span></div>` : ''}
          <textarea class="tco-compose-area" id="tco-compose-input" placeholder="${activeReply ? rd.composeReplyPh : rd.composeNewPh}">${esc(draftVal)}</textarea>
          <input type="file" id="tco-compose-file-input" accept="image/*" multiple hidden />
          <div class="tco-compose-thumbs" id="tco-compose-thumbs" style="display:none"></div>
        </div>
      </div>
    `;

    syncComposeAttachments(pane, store);

    const fileInp = pane.querySelector('#tco-compose-file-input');
    if (fileInp) {
      fileInp.addEventListener('change', () => {
        if (fileInp.files?.length) addComposeFiles(fileInp.files, ctx);
        fileInp.value = '';
      });
    }

    const ta = pane.querySelector('#tco-compose-input');
    if (ta) {
      ta.addEventListener('input', () => {
        store.composeDraftByKey?.set(draftKey, ta.value);
      });
      ta.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !e.isComposing && !e.repeat) {
          e.preventDefault();
          e.stopPropagation();
          submitCompose(ctx);
        }
      });
      requestAnimationFrame(() => ta.focus());
    }
  }

  function renderListHeader(ctx, head, opts = {}) {
    if (!head) return;
    const store = ctx.store;
    const tr = store.t();
    const ls = tr.list;
    const esc = TCO.escapeHtml;
    const folderDesc = opts.folderId ? TCO.Nav.getFolder(opts.folderId) : TCO.Nav.getFolder(store.folder);

    const title = opts.title
      || (store.authorScope ? `@${store.authorScope}` : '')
      || (store.topicScope ? `# ${store.topicScope.label}` : '')
      || TCO.Nav.getFolderLabel(folderDesc, store)
      || tr.folders.for_you;

    const showTabs = Boolean(
      !opts.hideTabs &&
      folderDesc?.showInboxTabs &&
      store.rail === 'mail' &&
      !store.authorScope &&
      !store.topicScope
    );
    const otherActive = store.inboxTab === 'other' || store.unreadOnly || store.filterMode === 'unread';
    const sortText = store.sortOrder === 'likes'
      ? ls.byLikes
      : store.sortOrder === 'replies'
        ? ls.byReplies
        : ls.byDate;
    const filterActive = store.unreadOnly || store.filterMode !== 'all';

    TCO.Dom.setHtml(head, `
      <div class="tco-list-title-row">
        ${showTabs ? `
          <div class="tco-list-tabs">
            <button type="button" class="tco-list-tab ${!otherActive ? 'active' : ''}" data-act="set-inbox-tab" data-tab="focused">${esc(ls.focused || ls.all)}</button>
            <button type="button" class="tco-list-tab ${otherActive ? 'active' : ''}" data-act="set-inbox-tab" data-tab="other">${esc(ls.other || ls.unread)}</button>
          </div>
        ` : `<span class="tco-list-title">${esc(title)}</span>`}
        ${store.authorScope || store.topicScope ? `<button type="button" class="tco-btn tco-btn-xs" data-act="clear-scope">${esc(ls.all)}</button>` : ''}
      </div>
      <div class="tco-list-tools">
        <button type="button" class="tco-sort-pill" data-act="list-sort" data-dd="1" title="${esc(ls.sortBtn)}"><span>${esc(sortText)}</span>${TCO.Icons.get('chevDown')}</button>
        <button type="button" class="tco-icon-btn" data-act="sync" title="${esc(ls.syncBtn)}">${TCO.Icons.get('refresh')}</button>
        <button type="button" class="tco-icon-btn ${filterActive ? 'active' : ''}" data-act="list-filter" data-dd="1" title="${esc(ls.filterBtn)}">${TCO.Icons.get('filter')}</button>
      </div>
    `);
  }

  function renderPostList(ctx, scroll, posts, opts = {}) {
    if (!scroll) return;
    const store = ctx.store;
    const tr = store.t();
    const ls = tr.list;
    const esc = TCO.escapeHtml;
    const allowLoadMore = opts.allowLoadMore !== false;
    const activeKey = opts.feedKey || resolveFeedRenderKey(store);
    const nextIds = posts.map((p) => p.id);
    const feedSwitched = activeKey !== lastRenderedFeedKey;

    if (feedSwitched) {
      scroll.__tcoHtml = null;
      scroll.innerHTML = '';
      scroll.scrollTop = 0;
    }

    if (!posts.length) {
      lastRenderedFeedKey = activeKey;
      lastRenderedPostIds = [];
      const emptyText = store.loadingMore
        ? ls.syncingMore
        : (store.postsById.size === 0 ? ls.emptyInitial : ls.emptyFolder);
      TCO.Dom.setHtml(scroll, `
        <div class="tco-empty">
          <div>${emptyText}</div>
          ${allowLoadMore ? `<div class="tco-empty-actions"><button type="button" class="tco-btn" data-act="load-more">${ls.loadMore}</button></div>` : ''}
        </div>
      `);
      return;
    }

    const isApiOrderedFeed = activeKey === 'saved' || activeKey === 'liked';
    const skipDateBuckets = isApiOrderedFeed && (!store.sortOrder || store.sortOrder === 'default');
    const selId = store.selectedId;
    const offFeed = allowLoadMore && isOffActiveFeed(store);
    const blocks = [];

    if (offFeed) {
      blocks.push({
        key: 'subpage',
        html: `
          <div class="tco-subpage-bar">
            <span>${ls.subpageHint}</span>
            <button type="button" class="tco-primary-sm" data-act="go-home">${ls.backInbox}</button>
          </div>
        `
      });
    }

    const pushPostRow = (p) => {
      const unread = !store.readIds.has(p.id);
      const flagged = store.flaggedIds.has(p.id);
      const subj = TCO.deriveSubject(p, store.config);
      const prev = TCO.derivePreview(p, store.lang());
      const ts = TCO.formatTimestamp(p.timestamp, store.lang(), p.rawTime);

      blocks.push({
        key: `p:${p.id}`,
        html: `
          <div class="tco-row ${unread ? 'unread' : ''} ${p.id === selId ? 'selected' : ''}" data-act="select-mail" data-id="${esc(p.id)}" data-post-id="${esc(p.id)}">
            <div class="tco-row-main">
              <div class="tco-row-top">
                <span class="tco-row-sender">${esc(p.author.username)}</span>
                <span class="tco-row-badges">
                  ${unread ? '' : `<button type="button" class="tco-row-unread-btn" data-act="toggle-unread-row" data-id="${esc(p.id)}" title="${esc(store.t().reading.markUnread)}">${TCO.Icons.get('railMail')}</button>`}
                  ${p.hasMedia ? TCO.Icons.get('clip') : ''}${flagged ? TCO.Icons.get('flagOn') : ''}
                </span>
              </div>
              <div class="tco-row-mid">
                <span class="tco-row-subject">${esc(subj)}</span>
                <span class="tco-row-time">${esc(ts.short)}</span>
              </div>
              <div class="tco-row-preview">${esc(prev)}</div>
            </div>
          </div>
        `
      });
    };

    if (skipDateBuckets) {
      for (const p of posts) {
        pushPostRow(p);
      }
    } else {
      const order = ['today', 'yesterday', 'week', 'older'];
      const bucketMap = new Map(order.map((b) => [b, []]));
      for (const p of posts) {
        const b = TCO.computeBucket(p.timestamp);
        (bucketMap.get(b) || bucketMap.get('older')).push(p);
      }
      const groups = order
        .map((b) => ({ bucket: b, items: bucketMap.get(b) }))
        .filter((g) => g.items.length > 0);

      for (const { bucket, items } of groups) {
        blocks.push({
          key: `grp:${bucket}`,
          html: `<div class="tco-bucket"><span>${tr.buckets[bucket] || bucket}</span></div>`
        });
        for (const p of items) {
          pushPostRow(p);
        }
      }
    }

    if (allowLoadMore) {
      blocks.push({
        key: 'footer',
        html: `
          <div class="tco-list-footer">
            <button type="button" class="tco-btn" data-act="${offFeed ? 'go-home' : 'load-more'}">
              ${store.loadingMore ? ls.syncingMore : offFeed ? ls.returnInboxMore : ls.loadMore}
            </button>
          </div>
        `
      });
    }

    lastRenderedFeedKey = activeKey;
    lastRenderedPostIds = nextIds;
    TCO.Dom.patchKeyedChildren(scroll, blocks);
  }

  function computeReplyFp(r, revealed, store, lang) {
    return [
      lang,
      r.id,
      r.thread.depth,
      r.thread.parentAuthor,
      r.thread.isOp,
      r.content.text,
      r.content.firstThread,
      r.content.topicTag,
      r.content.media.length,
      r.content.linkCards.length,
      Boolean(r.content.quotedPost),
      r.metrics.likesLabel,
      r.viewerState.isLiked,
      r.thread.hasExpandReplies,
      r.thread.expandRepliesLabel,
      revealed,
      store.config.hoverPeek,
      Boolean(TCO.isBetaActive?.(store.config)),
      Array.from(store.unlockedMediaKeys || []).join(',')
    ].join('§');
  }

  function renderPostReading(ctx, pane) {
    if (!pane) return;
    const store = ctx.store;

    if (store.readingOverlay === 'compose') {
      renderCompose(ctx, pane);
      return;
    }

    const rd = store.t().reading;
    const esc = TCO.escapeHtml;
    const lang = store.lang();
    const post = store.getPost(store.selectedId);
    const forceBlank = store.config.blankReadingOnStart !== false && !store.hasUserSelectedPost && !store.selectedId;
    if (!post || forceBlank) {
      const emptyFp = `empty:${lang}`;
      if (lastReadingFp === emptyFp && pane.classList.contains('empty') && pane.querySelector('.tco-blank-state')) return;
      clearDetailCache();
      lastReadingFp = emptyFp;
      ctx.videoMirror?.stop?.();
      pane.classList.add('empty');
      pane.innerHTML = `
        <div class="tco-blank-state">
          <div class="tco-blank-icon">${TCO.Icons.get('newMail')}</div>
          <div class="tco-blank-title">${esc(rd.selectToRead)}</div>
          <div class="tco-blank-sub">${esc(rd.selectToReadSub)}</div>
        </div>
      `;
      return;
    }
    const subject = TCO.deriveSubject(post, store.config);
    const ts = TCO.formatTimestamp(post.timestamp, lang, post.rawTime);
    const rawName = (store.config.displayName || '').trim();
    const recipient = esc(rawName || (lang === 'zh-Hant' ? '目前使用者' : 'Current User'));

    const revealed = !store.config.blurMedia || store.revealedIds.has(post.id);
    const summaryOpen = store.summaryIds.has(post.id);
    const flagged = store.flaggedIds.has(post.id);
    const isSaved = Boolean(post.viewerState?.isSaved);
    const replies = (store.selectedId && post.id === store.selectedId) ? store.getReplies(post.id) : [];
    const ancestors = store.getAncestors?.(post.id) || [];
    const repostedPost = post.content?.repostedPost || (post.repostedPostId ? store.getPost(post.repostedPostId) : null);
    const hasOuterBody = Boolean(
      String(post.content?.text || '').trim() ||
      post.content?.media?.length ||
      post.content?.linkCards?.length
    );
    const isPureRepost = Boolean(repostedPost && !hasOuterBody);
    const displayPost = isPureRepost ? repostedPost : post;
    const displayTs = isPureRepost
      ? TCO.formatTimestamp(repostedPost.timestamp, lang, repostedPost.rawTime)
      : ts;
    const repliesOpen = store.repliesOpenIds.has(post.id);
    const loadingRep = store.loadingReplyId === post.id;

    const collectVisualMedia = () => {
      const list = [];
      const pushPost = (p) => {
        if (!p) return;
        for (const m of p.content?.media || []) list.push(m);
      };
      pushPost(displayPost);
      if (!isPureRepost && repostedPost) pushPost(repostedPost);
      pushPost(displayPost.content?.quotedPost);
      for (const anc of ancestors) {
        pushPost(anc);
        pushPost(anc.content?.quotedPost);
      }
      return list;
    };
    const visualMedia = collectVisualMedia();
    const imgs = visualMedia.filter((m) => m.type === 'image');
    const vids = visualMedia.filter((m) => m.type === 'video');
    const hasLinkThumbs =
      displayPost.content.linkCards.some((c) => c.thumb) ||
      Boolean(!isPureRepost && repostedPost?.content?.linkCards?.some((c) => c.thumb)) ||
      Boolean(displayPost.content.quotedPost?.content?.linkCards?.some((c) => c.thumb)) ||
      ancestors.some((a) => a.content?.linkCards?.some((c) => c.thumb));
    const replyHasVisual = replies.some((r) => r.hasMedia || r.content.linkCards.some((c) => c.thumb));
    const showInfo = imgs.length > 0 || vids.length > 0 || hasLinkThumbs || (repliesOpen && replyHasVisual);

    const mainFp = [
      lang, post.id, subject, recipient, post.content.text, post.content.topicTag, post.content.firstThread,
      store.readingHistory?.length || 0,
      post.repostedPostId || '', post.repostedBy || '',
      repostedPost?.id || '', repostedPost?.content?.text || '',
      post.replyToAuthor || '', post.replyToPostId || '',
      ancestors.map((a) => `${a.id}:${a.content?.text || ''}:${a.content?.media?.length || 0}`).join('|'),
      post.content.media.length, post.content.linkCards.length,
      post.content.quotedPost?.id || '', post.content.quotedPost?.content?.text || '',
      post.metrics.likesLabel, post.metrics.repliesLabel, post.metrics.repostsLabel,
      post.viewerState.isLiked, Boolean(post.viewerState?.isReposted), isSaved, revealed, store.config.hoverPeek,
      summaryOpen, flagged, showInfo, Boolean(TCO.isBetaActive?.(store.config)),
      Array.from(store.unlockedMediaKeys || []).join(',')
    ].join('§');

    pane.classList.remove('empty');
    lastReadingFp = `detail:${post.id}`;

    const existing = pane.querySelector('.tco-detail-shell');
    const existingPostId = existing?.dataset?.postId || lastRenderedId || '';
    const samePost = Boolean(existing && existingPostId === post.id);
    const prevScroller = existing?.querySelector('.tco-reading-scroll') || pane.querySelector('.tco-reading-scroll');
    const prevScrollTop = samePost && prevScroller ? prevScroller.scrollTop : 0;
    const savedMediaHeights = samePost && prevScroller ? captureMediaBoxHeights(prevScroller) : null;

    let shell = existing;
    if (!shell) {
      pane.innerHTML = `
        <div class="tco-card tco-detail-shell" data-post-id="${esc(post.id)}">
          <div class="tco-subject-bar"></div>
          <div class="tco-reading-scroll">
            <div class="tco-detail-main"></div>
            <div class="tco-replies tco-replies-list"></div>
          </div>
        </div>
      `;
      shell = pane.querySelector('.tco-detail-shell');
      lastMainFp = '';
      lastRepliesFp = '';
      replyRenderCache.clear();
    } else if (shell.dataset.postId !== post.id) {
      shell.dataset.postId = post.id;
    }

    const subjectEl = shell.querySelector('.tco-subject-bar');
    const scroller = shell.querySelector('.tco-reading-scroll');
    const mainEl = shell.querySelector('.tco-detail-main');
    const repliesEl = shell.querySelector('.tco-replies-list');
    const targetTop = samePost ? prevScrollTop : 0;
    const restoreReadingScroll = () => {
      if (!scroller) return;
      scroller.scrollTop = targetTop;
      const syncLater = () => {
        const curShell = pane.querySelector('.tco-detail-shell');
        const curScroller = curShell?.querySelector('.tco-reading-scroll');
        if (
          ctx.store?.selectedId === post.id &&
          curScroller &&
          curScroller.isConnected &&
          curShell?.dataset?.postId === post.id
        ) {
          curScroller.scrollTop = targetTop;
        }
      };
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(syncLater);
      } else {
        setTimeout(syncLater, 0);
      }
    };
    const threadLabel = loadingRep
      ? rd.loadingReplies
      : repliesOpen && replies.length
        ? rd.hideReplies(replies.length)
        : rd.viewReplies(post.metrics.repliesLabel);

    let mutatedDom = false;
    if (lastMainFp !== mainFp || !mainEl.querySelector('.tco-msg-card')) {
      mutatedDom = true;

      let detached = false;
      if (ctx.videoMirror?.isActive?.()) {
        if (samePost && revealed) {
          detached = Boolean(ctx.videoMirror.detach());
        } else {
          ctx.videoMirror.stop();
        }
      }
      lastRenderedId = post.id;
      lastMainFp = mainFp;

      const parts = [];
      if (imgs.length) parts.push(rd.imgUnit(imgs.length));
      if (vids.length) parts.push(rd.vidUnit(vids.length));
      if (hasLinkThumbs || (repliesOpen && replyHasVisual)) parts.push(rd.extraMedia);
      const sep = lang === 'zh-Hant' ? '、' : ', ';

      TCO.Dom.setHtml(subjectEl, `
        <div class="tco-subject-line">
          <span class="tco-subject-text">${esc(subject)}</span>
          <button type="button" class="tco-summary-btn" data-act="summary" data-id="${esc(post.id)}">${TCO.Icons.get('summary')}<span>${rd.summarize}</span></button>
        </div>
        ${summaryOpen ? `
          <div class="tco-summary-strip">
            <span>${rd.likes}: <strong>${esc(post.metrics.likesLabel || '0')}</strong></span>
            <span>${rd.replies}: <strong>${esc(post.metrics.repliesLabel || '0')}</strong></span>
            <span>${rd.reposts}: <strong>${esc(post.metrics.repostsLabel || '0')}</strong></span>
            ${post.content.topicTag ? `<span>${rd.topic}: <strong>${esc(post.content.topicTag)}</strong></span>` : ''}
            <a href="${esc(post.url)}" target="_blank" rel="noopener noreferrer">${rd.openOriginalTab}</a>
          </div>
        ` : ''}
      `);

      const repostBannerHtml = (repostedPost || post.repostedBy)
        ? `
          <div class="tco-repost-banner">
            <span class="tco-repost-banner-left">${TCO.Icons.get('threadsRepost')}<span>${esc(rd.repostedBy(post.repostedBy || post.author.username))}</span></span>
            ${repostedPost ? `<button type="button" class="tco-embedded-open-btn" data-act="open-related-post" data-id="${esc(repostedPost.id)}" data-url="${esc(repostedPost.url)}">${esc(rd.viewOriginalPost)} ↗</button>` : ''}
          </div>
        `
        : '';

      const bodyMarkup = isPureRepost
        ? `
            ${renderTagRow(repostedPost.content, esc)}
            <div class="tco-text">${repostedPost.content.text ? TCO.linkify(repostedPost.content.text) : `<span class="tco-muted-text">${rd.repostFallback}</span>`}</div>
            ${renderMediaHtml(repostedPost.content.media, repostedPost.id, revealed, post.id, store)}
            ${renderQuotedHtml(repostedPost.content.quotedPost, revealed, post.id, store)}
            ${renderLinkCardsHtml(repostedPost.content.linkCards, revealed, store)}
          `
        : `
            ${renderTagRow(post.content, esc)}
            <div class="tco-text">${post.content.text ? TCO.linkify(post.content.text) : `<span class="tco-muted-text">${rd.noText}</span>`}</div>
            ${renderMediaHtml(post.content.media, post.id, revealed, post.id, store)}
            ${repostedPost ? renderQuotedHtml(repostedPost, revealed, post.id, store, { label: rd.originalPost, fallbackText: rd.repostFallback }) : ''}
            ${renderQuotedHtml(post.content.quotedPost, revealed, post.id, store)}
            ${renderLinkCardsHtml(post.content.linkCards, revealed, store)}
          `;

      const backBarHtml = (store.readingHistory?.length > 0)
        ? `<div class="tco-reading-backbar"><button type="button" class="tco-reading-back-btn" data-act="reading-back">${esc(rd.backToPreviousPost)}</button></div>`
        : '';

      TCO.Dom.setHtml(mainEl, `
        ${backBarHtml}
        ${renderAncestorsHtml(ancestors, post, revealed, post.id, store)}
        <div class="tco-msg-card">
          ${repostBannerHtml}
          <div class="tco-sender-row">
            <div class="tco-sender-left">
              <div class="tco-avatar" style="background:${displayPost.author.avatarColor}">${esc(displayPost.author.avatarLetter)}</div>
              <div>
                <div class="tco-sender-name-row">
                  <button type="button" class="tco-sender-name" data-act="filter-author" data-author="${esc(displayPost.author.username)}">${esc(displayPost.author.username)}</button>
                  <span class="tco-sender-email">&lt;${esc(displayPost.author.email)}&gt;</span>
                </div>
                <div class="tco-recipient-line"><span>${rd.toLabel}</span><span class="tco-presence"></span><span>${recipient}</span></div>
              </div>
            </div>
            <div class="tco-sender-right">
              <div class="tco-actions-row">
                <button type="button" class="tco-pill-btn ${post.viewerState.isLiked ? 'liked' : ''}" data-act="like" data-id="${esc(post.id)}">${post.viewerState.isLiked ? TCO.Icons.get('threadsHeartOn') : TCO.Icons.get('threadsHeart')}${post.metrics.likesLabel ? `<span>${esc(post.metrics.likesLabel)}</span>` : ''}</button>
                <button type="button" class="tco-pill-btn" data-act="load-replies" data-id="${esc(post.id)}">${TCO.Icons.get('threadsComment')}${post.metrics.repliesLabel ? `<span>${esc(post.metrics.repliesLabel)}</span>` : ''}</button>
                <button type="button" class="tco-pill-btn ${post.viewerState?.isReposted ? 'flagged' : ''}" data-act="repost" data-id="${esc(post.id)}">${TCO.Icons.get('threadsRepost')}${post.metrics.repostsLabel ? `<span>${esc(post.metrics.repostsLabel)}</span>` : ''}</button>
                <button type="button" class="tco-pill-btn ${isSaved ? 'saved' : ''}" data-act="save" data-id="${esc(post.id)}" title="${esc(isSaved ? rd.unsavePost : rd.savePost)}">${isSaved ? TCO.Icons.get('threadsBookmarkOn') : TCO.Icons.get('threadsBookmark')}</button>
                <button type="button" class="tco-pill-btn ${flagged ? 'flagged' : ''}" data-act="flag" data-id="${esc(post.id)}" title="${esc(rd.flagPost)}">${flagged ? TCO.Icons.get('flagOn') : TCO.Icons.get('flagOff')}</button>
                <button type="button" class="tco-pill-btn" data-act="copy-link" data-url="${esc(displayPost.url || post.url)}">${TCO.Icons.get('threadsShare')}</button>
                <button type="button" class="tco-pill-btn" data-act="mark-unread" data-id="${esc(post.id)}" title="${esc(rd.markUnread)}">${TCO.Icons.get('railMail')}</button>
                <button type="button" class="tco-pill-btn" data-act="close-reading" title="${rd.close}">${TCO.Icons.get('close')}</button>
              </div>
              <div class="tco-date-text">${esc(displayTs.full)}</div>
            </div>
          </div>

          ${showInfo ? `
            <div class="tco-info-bar">
              <div class="tco-info-left">${TCO.Icons.get('info')}<span>${revealed ? rd.shownMsg(parts.join(sep)) : rd.blockedMsg(parts.join(sep))}</span></div>
              <div class="tco-info-btns">
                <button type="button" class="tco-btn" data-act="reveal" data-key="${esc(post.id)}">${revealed ? rd.hideContent : rd.downloadPics}</button>
                ${imgs.length ? `<button type="button" class="tco-btn" data-act="lightbox" data-id="${esc(displayPost.id)}" data-idx="0">${rd.lightbox}</button>` : ''}
              </div>
            </div>
          ` : ''}

          <div class="tco-body-wrap">
            ${bodyMarkup}

            <div class="tco-thread-bar">
              <button type="button" class="tco-btn" data-act="load-replies" data-id="${esc(post.id)}">
                ${TCO.Icons.get('reply')}
                <span class="tco-thread-btn-label">${threadLabel}</span>
              </button>
              ${(TCO.isBetaActive?.(store.config)) ? `
                <button type="button" class="tco-btn" data-act="compose-reply" data-id="${esc(post.id)}">
                  ${TCO.Icons.get('threadsComment')}
                  <span>${rd.replyAction}</span>
                </button>
              ` : ''}
              <a class="tco-thread-link" href="${esc(displayPost.url || post.url)}" target="_blank" rel="noopener noreferrer">${rd.openOriginal}</a>
            </div>
          </div>
        </div>
      `);

      if (samePost && savedMediaHeights?.size) {
        applyMediaBoxHeights(mainEl, savedMediaHeights);
      }
      if (detached) {
        ctx.videoMirror?.reattach?.(pane);
      }
    } else {
      lastRenderedId = post.id;
      const btnLabelEl = mainEl.querySelector('.tco-thread-btn-label');
      if (btnLabelEl && btnLabelEl.textContent !== threadLabel) {
        btnLabelEl.textContent = threadLabel;
      }
    }

    if (!repliesEl) {
      if (mutatedDom || !samePost) restoreReadingScroll();
      lastRenderedReadingSig = computeReadingSnapSig(store);
      return;
    }
    if (!repliesOpen) {
      repliesEl.style.display = 'none';
      if (lastRepliesFp !== 'closed' || repliesEl.childElementCount > 0) {
        TCO.Dom.patchKeyedChildren(repliesEl, []);
        lastRepliesFp = 'closed';
        replyRenderCache.clear();
        mutatedDom = true;
      }
      if (mutatedDom || !samePost) restoreReadingScroll();
      lastRenderedReadingSig = computeReadingSnapSig(store);
      return;
    }

    repliesEl.style.display = '';
    let repliesFp;
    let items;
    if (loadingRep && !replies.length) {
      repliesFp = `loading:${post.id}:${lang}`;
      items = [{
        key: '__loading__',
        html: `<div class="tco-reply tco-muted-text">${rd.loadingRepliesCard}</div>`
      }];
    } else if (!replies.length) {
      repliesFp = `empty:${post.id}:${lang}`;
      items = [{
        key: '__empty__',
        html: `<div class="tco-reply tco-muted-text">${rd.noReplies}</div>`
      }];
    } else {
      const nextKeys = new Set();
      const pageInfo = store.getReplyPageInfo?.(post.id);
      const hasCursorMore = Boolean(pageInfo?.hasNextPage && pageInfo?.endCursor);
      const isLoadingMoreReplies = Boolean(pageInfo?.loadingMore);
      const onNativeDetail = TCO.Extractor?.getPostDetailId?.() === post.id;
      const fpParts = [
        post.id,
        lang,
        revealed ? '1' : '0',
        store.config.hoverPeek ? '1' : '0',
        rd.loadMoreReplies,
        hasCursorMore ? '1' : '0',
        isLoadingMoreReplies ? '1' : '0',
        pageInfo?.endCursor || '',
        onNativeDetail ? '1' : '0'
      ];
      items = replies.map((r) => {
        const rFp = computeReplyFp(r, revealed, store, lang);
        fpParts.push(rFp);
        nextKeys.add(r.id);
        const cached = replyRenderCache.get(r.id);
        let html;
        if (cached && cached.fp === rFp) {
          html = cached.html;
        } else {
          html = renderSingleReplyHtml(r, revealed, post.id, store);
          replyRenderCache.set(r.id, { fp: rFp, html });
        }
        return { key: r.id, html };
      });
      for (const key of replyRenderCache.keys()) {
        if (!nextKeys.has(key)) replyRenderCache.delete(key);
      }
      if (hasCursorMore) {
        const moreLabel = isLoadingMoreReplies ? rd.loadingMoreReplies : rd.loadMoreReplies;
        items.push({
          key: '__more__',
          html: `<div class="tco-replies-more"><button type="button" class="tco-btn" data-act="load-more-replies" data-action="load-more-replies" data-id="${esc(post.id)}" ${isLoadingMoreReplies ? 'disabled' : ''}>${esc(moreLabel)}</button></div>`
        });
      }
      repliesFp = fpParts.join('\n');
    }

    if (lastRepliesFp !== repliesFp) {
      mutatedDom = true;
      TCO.Dom.patchKeyedChildren(repliesEl, items);
      if (samePost && savedMediaHeights?.size) {
        applyMediaBoxHeights(repliesEl, savedMediaHeights);
      }
      lastRepliesFp = repliesFp;
    }
    if (mutatedDom || !samePost) {
      restoreReadingScroll();
    }
    lastRenderedReadingSig = computeReadingSnapSig(store);
  }

  function ensureInfiniteScroll(ctx, scroll) {
    if (!scroll || scroll.__tcoFeedScrollBound) return;
    scroll.__tcoFeedScrollBound = true;
    scroll.addEventListener('scroll', () => {
      const store = ctx.store;
      if (TCO.Nav.getActiveViewId(store) !== 'feed') return;
      const nearEnd = scroll.scrollTop + scroll.clientHeight >= scroll.scrollHeight - 260;
      const now = Date.now();
      if (nearEnd && now - lastScrollPull > 1600) {
        lastScrollPull = now;
        pullMoreFeed(ctx);
      }
    });
  }

  const FeedViewModule = {
    id: 'feed',

    ingest(snap, ctx) {
      if (snap?.pageType === 'detail-leaving') {
        return { listDirty: false, readingDirty: false };
      }

      const store = ctx.store;
      let listDirty = snap.pageType !== store.lastPageType;
      let readingDirty = false;

      if (snap.pageType === 'detail' && snap.mainPost) {
        const urlDetailId = TCO.Extractor?.getPostDetailId?.() || '';
        const mainId = snap.mainPost.id;
        if (!mainId || !urlDetailId || mainId !== urlDetailId) {
          return { listDirty, readingDirty };
        }
        if (store.loadingReplyId && store.loadingReplyId !== mainId) {
          return { listDirty, readingDirty };
        }
        if (store.openedDetailFromFeed && store.selectedId && mainId !== store.selectedId) {
          return { listDirty, readingDirty };
        }
        if (store.registerReplyIds?.((snap.replies || []).map((r) => r.id))) {
          listDirty = true;
        }
        const isKnownReply = Boolean(store.knownReplyIds?.has(snap.mainPost.id));
        const prev = isKnownReply
          ? (store.detailPost?.id === snap.mainPost.id ? store.detailPost : null)
          : store.getPost(snap.mainPost.id);
        const authorMismatch = Boolean(
          prev && prev.author?.username && snap.mainPost.author?.username &&
          prev.author.username.toLowerCase() !== snap.mainPost.author.username.toLowerCase()
        );
        const candidateMain = authorMismatch ? prev : TCO.Schema.preserveVideoPosters(prev, snap.mainPost);
        if (!authorMismatch && candidateMain) {
          store.upsertEntities({ posts: [candidateMain] });
        }
        const main = store.resolvePost(candidateMain) || candidateMain;
        store.detailPost = main;
        const feedIds = store.getFolderFeedIds?.(store.folder) || [];
        if (isKnownReply) {
          if ((!prev || TCO.Schema.hasPostChanged(prev, main)) && store.selectedId === main.id) {
            readingDirty = true;
          }
        } else if (!authorMismatch && (!prev || TCO.Schema.hasPostChanged(prev, main) || !feedIds.includes(main.id))) {
          store.commitFeed([main.id], { append: false, feedKind: store.activeFeedKind });
          listDirty = true;
          if (store.selectedId === main.id) readingDirty = true;
        }
        const isDirectPermalink = !store.openedDetailFromFeed;
        if (store.loadingReplyId === main.id || !store.selectedId || (isDirectPermalink && store.selectedId !== main.id)) {
          if (store.selectedId !== main.id) readingDirty = true;
          store.selectedId = main.id;
          store.repliesOpenIds.add(main.id);
          if (store.hasUserSelectedPost) store.markRead?.(main.id);
        }
        const merged = store.mergeDetailReplies(main.id, snap.replies || []);
        const nextReplies = merged.replies;
        const changed = merged.changed;
        if (changed || store.loadingReplyId === main.id) {
          if (!store.selectedId || main.id === store.selectedId) {
            store.repliesOpenIds.add(main.id);
            readingDirty = true;
          }
          if (store.loadingReplyId === main.id) {
            const elapsed = Date.now() - (store.loadingReplyStartedAt || 0);
            if (nextReplies.length > 0 || elapsed >= 2400) {
              store.loadingReplyId = null;
              store.loadingReplyStartedAt = 0;
            }
          }
        }
      } else if (snap.pageType === 'feed') {
        const targetKind = FEED_KINDS.has(snap.feedKind)
          ? snap.feedKind
          : (store.getActiveFeedKey?.() || 'for_you');
        const res = Array.isArray(snap.posts) && snap.posts.length > 0
          ? store.ingestFeed(targetKind, snap.posts)
          : { changed: false, readingChanged: false };
        if (res.changed) listDirty = true;
        if (res.readingChanged) readingDirty = true;
        if (store.loadingMore && (listDirty || (snap.posts || []).length > 0)) {
          store.loadingMore = false;
          listDirty = true;
        }
        if (store.config.blankReadingOnStart === false && !store.selectedId && !store.readingOverlay) {
          const first = TCO.Nav.getVisiblePosts(store, store.folder)?.[0];
          if (first) {
            store.selectedId = first.id;
            readingDirty = true;
          }
        }
      }

      if (
        readingDirty &&
        store.selectedId &&
        store.readingOverlay !== 'compose' &&
        lastRenderedReadingSig &&
        computeReadingSnapSig(store) === lastRenderedReadingSig
      ) {
        readingDirty = false;
      }

      return { listDirty, readingDirty };
    },

    getStatusSummary(ctx) {
      const store = ctx.store;
      const posts = TCO.Nav.getVisiblePosts(store, store.folder, { ignoreUiFilters: true });
      const unread = posts.filter((p) => !store.readIds.has(p.id)).length;
      return {
        items: posts.length,
        unread,
        updating: Boolean(store.loadingMore)
      };
    },

    renderList(ctx, el) {
      const { head, scroll } = resolveListNodes(ctx, el);
      ensureInfiniteScroll(ctx, scroll);
      renderListHeader(ctx, head);
      const targetFolder = FEED_KINDS.has(ctx.store.folder)
        ? (ctx.store.getActiveFeedKey?.() || ctx.store.folder)
        : ctx.store.folder;
      const posts = TCO.Nav.getVisiblePosts(ctx.store, targetFolder);
      renderPostList(ctx, scroll, posts, { allowLoadMore: true });
    },

    renderReading(ctx, el) {
      renderPostReading(ctx, el);
    },

    onKeydown(e, ctx) {
      const store = ctx.store;
      if (e.key === 'ArrowDown' || e.key === 'j' || e.key === 'J') {
        e.preventDefault();
        stepSelection(ctx, 1);
        return true;
      }
      if (e.key === 'ArrowUp' || e.key === 'k' || e.key === 'K') {
        e.preventDefault();
        stepSelection(ctx, -1);
        return true;
      }
      if (e.key === ' ') {
        const post = store.getSelectedPost();
        if (!post) return false;
        const replies = (store.selectedId && post.id === store.selectedId) ? store.getReplies(post.id) : [];
        const ancestors = store.getAncestors?.(post.id) || [];
        const repost = post.content?.repostedPost || (post.repostedPostId ? store.getPost(post.repostedPostId) : null);
        const quote = post.content?.quotedPost || (post.quotedPostId ? store.getPost(post.quotedPostId) : null);
        const hasVisual =
          post.hasMedia ||
          post.content.linkCards.some((c) => c.thumb) ||
          Boolean(repost && (repost.hasMedia || repost.content?.linkCards?.some((c) => c.thumb))) ||
          Boolean(quote && (quote.hasMedia || quote.content?.linkCards?.some((c) => c.thumb))) ||
          ancestors.some((a) => a.hasMedia || a.content?.linkCards?.some((c) => c.thumb)) ||
          replies.some((r) => r.hasMedia || r.content.linkCards.some((c) => c.thumb));
        if (hasVisual) {
          e.preventDefault();
          if (store.revealedIds.has(post.id)) store.revealedIds.delete(post.id);
          else store.revealedIds.add(post.id);
          preserveReadingScroll(ctx, post.id, () => {
            renderParts(ctx, ['reading']);
          });
          return true;
        }
      }
      return false;
    },

    onLeave(ctx) {
      cancelReadTimer();
      ctx.store.clearUnlockedMedia?.();
      ctx.store.clearReadingHistory?.();
      clearDetailCache();
      ctx.videoMirror?.stop?.();
      if (ctx.store.openedDetailFromFeed && TCO.Extractor?.getPostDetailId?.()) {
        ctx.store.openedDetailFromFeed = false;
        ctx.store.loadingReplyId = null;
      }
    },

    actions: {
      'set-inbox-tab'(ctx, el) {
        const store = ctx.store;
        const tab = el.dataset.tab === 'other' ? 'other' : 'focused';
        store.inboxTab = tab;
        if (tab === 'focused') {
          store.unreadOnly = false;
          if (store.filterMode === 'unread') store.filterMode = 'all';
        }
        renderParts(ctx, ['list', 'status']);
      },

      'set-filter'(ctx, el) {
        const store = ctx.store;
        const mode = el.dataset.filter || 'all';
        store.filterMode = mode;
        store.unreadOnly = mode === 'unread';
        if (mode === 'all') store.inboxTab = 'focused';
        renderParts(ctx, ['list', 'status']);
      },

      'list-filter'(ctx, el) {
        const store = ctx.store;
        const tr = store.t();
        ctx.openMenu?.(el, [
          {
            label: `${store.filterMode === 'all' && !store.unreadOnly ? '✓ ' : ''}${tr.menus.fAll}`,
            run: () => {
              store.filterMode = 'all';
              store.unreadOnly = false;
              store.inboxTab = 'focused';
              renderParts(ctx, ['list', 'status']);
            }
          },
          {
            label: `${store.filterMode === 'unread' || store.unreadOnly ? '✓ ' : ''}${tr.menus.fUnread}`,
            run: () => {
              store.filterMode = 'unread';
              store.unreadOnly = true;
              renderParts(ctx, ['list', 'status']);
            }
          },
          {
            label: `${store.filterMode === 'media' ? '✓ ' : ''}${tr.menus.fMedia}`,
            run: () => {
              store.filterMode = 'media';
              store.unreadOnly = false;
              renderParts(ctx, ['list', 'status']);
            }
          }
        ]);
      },

      'list-sort'(ctx, el) {
        const store = ctx.store;
        const tr = store.t();
        ctx.openMenu?.(el, [
          {
            label: `${store.sortOrder === 'default' ? '✓ ' : ''}${tr.menus.sDate}`,
            run: () => { store.sortOrder = 'default'; renderParts(ctx, ['list']); }
          },
          {
            label: `${store.sortOrder === 'likes' ? '✓ ' : ''}${tr.menus.sLikes}`,
            run: () => { store.sortOrder = 'likes'; renderParts(ctx, ['list']); }
          },
          {
            label: `${store.sortOrder === 'replies' ? '✓ ' : ''}${tr.menus.sReplies}`,
            run: () => { store.sortOrder = 'replies'; renderParts(ctx, ['list']); }
          }
        ]);
      },

      'select-mail'(ctx, el) {
        selectPost(ctx, el.dataset.id, { keepRail: false });
      },

      'close-reading'(ctx) {
        const store = ctx.store;
        cancelReadTimer();
        store.clearUnlockedMedia?.();
        if (store.openedDetailFromFeed && TCO.Extractor?.getPostDetailId?.()) {
          store.openedDetailFromFeed = false;
          store.loadingReplyId = null;
          TCO.Extractor.navigateBack();
        }
        store.selectedId = null;
        store.hasUserSelectedPost = false;
        store.clearReadingHistory?.();
        clearDetailCache(true);
        renderParts(ctx, ['ribbon', 'list', 'reading', 'status']);
      },

      'mark-read'(ctx, el) {
        const store = ctx.store;
        const tr = store.t();
        cancelReadTimer();
        const sel = store.getSelectedPost();
        let fbLabel = '';
        if (sel) {
          if (store.readIds.has(sel.id)) {
            store.markUnread?.(sel.id);
            fbLabel = tr.feedback.markedUnread;
            ctx.toast?.(tr.toasts.markedUnread);
          } else {
            store.markRead?.(sel.id);
            fbLabel = tr.feedback.markedRead;
            ctx.toast?.(tr.toasts.markedRead);
          }
          const patched = patchRowInPlace(ctx, sel.id);
          renderParts(ctx, patched ? ['folders', 'status'] : ['folders', 'list', 'status']);
        } else {
          const targetId = store.rail === 'todo' ? 'todo' : store.folder;
          TCO.Nav.getVisiblePosts(store, targetId).forEach((p) => store.markRead?.(p.id));
          fbLabel = tr.feedback.markedRead;
          ctx.toast?.(tr.toasts.allRead);
          renderParts(ctx, ['folders', 'list', 'status']);
        }
        if (el?.isConnected && fbLabel) {
          TCO.Dom?.flashButtonState?.(el, fbLabel, { variant: 'success' });
        }
      },

      'mark-unread'(ctx, el, e) {
        e?.stopPropagation?.();
        const store = ctx.store;
        const tr = store.t();
        const id = el.dataset.id || store.selectedId;
        if (!id) return;
        cancelReadTimer();
        store.markUnread?.(id);
        const patched = patchRowInPlace(ctx, id);
        renderParts(ctx, patched ? ['folders', 'reading', 'status'] : ['folders', 'list', 'reading', 'status']);
        const btn = el?.isConnected ? el : ctx.root?.querySelector('[data-act="mark-unread"]');
        TCO.Dom?.flashButtonState?.(btn, tr.feedback.markedUnread, { variant: 'success' });
        ctx.toast?.(tr.toasts.markedUnread);
      },

      'toggle-unread-row'(ctx, el, e) {
        e?.stopPropagation?.();
        const store = ctx.store;
        const tr = store.t();
        const id = el.dataset.id;
        if (!id) return;
        cancelReadTimer();
        store.markUnread?.(id);
        const patched = patchRowInPlace(ctx, id);
        renderParts(ctx, patched ? ['folders', 'status'] : ['folders', 'list', 'status']);
        const btn = el?.isConnected
          ? el
          : Array.from(ctx.root?.querySelectorAll('[data-act="toggle-unread-row"]') || [])
            .find((b) => b.dataset.id === id);
        TCO.Dom?.flashButtonState?.(btn, tr.feedback.markedUnread, { variant: 'success' });
        ctx.toast?.(tr.toasts.markedUnread);
      },

      'unlock-media'(ctx, el, e) {
        e?.preventDefault?.();
        e?.stopPropagation?.();
        const store = ctx.store;
        const mkey = el.dataset.mkey;
        if (!mkey || !store.unlockedMediaKeys) return;
        let unlocked = false;
        if (store.unlockedMediaKeys.has(mkey)) {
          store.unlockedMediaKeys.delete(mkey);
        } else {
          store.unlockedMediaKeys.add(mkey);
          unlocked = true;
        }
        const box = el.closest?.('.tco-media-box') || el;
        box.querySelectorAll?.('img[data-full-src]')?.forEach((img) => {
          const nextSrc = unlocked ? img.dataset.fullSrc : (img.dataset.thumbSrc || img.dataset.fullSrc);
          if (nextSrc && img.getAttribute('src') !== nextSrc) {
            img.setAttribute('src', nextSrc);
          }
        });
        preserveReadingScroll(ctx, store.selectedId, () => {
          renderParts(ctx, ['reading']);
        });
        ctx.toast?.(unlocked ? store.t().status.mediaUnlocked : store.t().status.mediaReblurred);
      },

      'delete-sel'(ctx) {
        const store = ctx.store;
        const tr = store.t();
        const sel = store.getSelectedPost();
        if (!sel) return;
        cancelReadTimer();
        if (store.folder === 'deleted') {
          store.deletedIds.delete(sel.id);
          ctx.toast?.(tr.toasts.restored);
        } else {
          store.deletedIds.add(sel.id);
          store.selectedId = null;
          store.clearUnlockedMedia?.();
          ctx.toast?.(tr.toasts.deleted);
        }
        clearDetailCache(true);
        renderParts(ctx, 'all');
      },

      'restore-sel'(ctx, el) {
        const store = ctx.store;
        const id = el.dataset.id || store.selectedId;
        if (!id) return;
        store.deletedIds.delete(id);
        ctx.toast?.(store.t().toasts.restored);
        clearDetailCache(true);
        renderParts(ctx, 'all');
      },

      save(ctx, el) {
        const store = ctx.store;
        const tr = store.t();
        const id = el.dataset.id || store.selectedId;
        if (!id) return;
        const target = store.getPost(id) || store.findPostById?.(id);
        const nextSaved = !Boolean(target?.viewerState?.isSaved);
        store.applyOptimisticSave?.(id, nextSaved);
        preserveReadingScroll(ctx, store.selectedId, () => {
          renderParts(ctx, ['folders', 'list', 'reading', 'status']);
        });

        const toggleSaveFn = typeof TCO.Extractor?.toggleSave === 'function'
          ? TCO.Extractor.toggleSave
          : (typeof TCO.FeedAdapter?.toggleSave === 'function' ? TCO.FeedAdapter.toggleSave : null);

        const rollback = (reason) => {
          store.reconcileSaveMutation?.(id, { ok: false });
          preserveReadingScroll(ctx, store.selectedId, () => {
            renderParts(ctx, ['folders', 'list', 'reading', 'status']);
          });
          ctx.toast?.(reason === 'session_expired' ? tr.toasts.sessionExpired : tr.toasts.saveFail);
        };

        if (!toggleSaveFn) {
          rollback('missing_fn');
          return;
        }

        Promise.resolve(toggleSaveFn(id, nextSaved))
          .then((res) => {
            if (res?.ok) {
              const btn = el?.isConnected ? el : ctx.root?.querySelector('#tco-reading [data-act="save"]');
              TCO.Dom?.flashButtonState?.(
                btn,
                nextSaved ? tr.feedback.saved : tr.feedback.unsaved,
                { variant: 'success' }
              );
              ctx.toast?.(nextSaved ? tr.toasts.saved : tr.toasts.unsaved);
            } else {
              rollback(res?.reason);
            }
          })
          .catch(() => rollback('graphql_failed'));
      },

      flag(ctx, el) {
        const store = ctx.store;
        const tr = store.t();
        const id = el.dataset.id || store.selectedId;
        if (!id) return;
        const wasInRibbon = Boolean(el?.closest?.('#tco-ribbon'));
        let nowFlagged = false;
        if (store.flaggedIds.has(id)) {
          store.flaggedIds.delete(id);
          ctx.toast?.(tr.toasts.unflagged);
        } else {
          store.flaggedIds.add(id);
          nowFlagged = true;
          ctx.toast?.(tr.toasts.flagged);
        }
        renderParts(ctx, ['folders', 'ribbon', 'list', 'reading', 'status']);
        const btn = el?.isConnected
          ? el
          : (wasInRibbon
            ? ctx.root?.querySelector('#tco-ribbon [data-act="flag"]')
            : ctx.root?.querySelector('#tco-reading [data-act="flag"]'));
        TCO.Dom?.flashButtonState?.(
          btn,
          nowFlagged ? tr.feedback.flagged : tr.feedback.unflagged,
          { variant: 'success' }
        );
      },

      summary(ctx, el) {
        const store = ctx.store;
        const id = el.dataset.id;
        if (!id) return;
        if (store.summaryIds.has(id)) store.summaryIds.delete(id);
        else store.summaryIds.add(id);
        renderParts(ctx, ['reading']);
      },

      reveal(ctx, el, e) {
        e?.preventDefault?.();
        e?.stopPropagation?.();
        const store = ctx.store;
        const tr = store.t();
        const key = el.dataset.key;
        if (!key) return;
        let isRevealed = false;
        if (store.revealedIds.has(key)) store.revealedIds.delete(key);
        else {
          store.revealedIds.add(key);
          isRevealed = true;
        }
        preserveReadingScroll(ctx, store.selectedId || key, () => {
          renderParts(ctx, ['reading']);
        });
        const btn = el?.isConnected ? el : ctx.root?.querySelector('[data-act="reveal"]');
        TCO.Dom?.flashButtonState?.(
          btn,
          isRevealed ? tr.feedback.revealed : tr.feedback.reblurred,
          { variant: 'success' }
        );
      },

      lightbox(ctx, el) {
        const store = ctx.store;
        const id = el.dataset.id;
        const idx = Number(el.dataset.idx || 0);
        const src =
          store.getPost?.(id) ||
          store.postsById.get(id) ||
          Array.from(store.repliesById.values()).flat().find((r) => r.id === id) ||
          (store.dmChat?.messages || []).find((m) => m.id === id);
        const imgs = (src?.content?.media || src?.media || []).filter((m) => m.type === 'image');
        if (imgs.length) {
          ctx.openLightbox?.(imgs, idx);
        }
      },

      'reading-back'(ctx, _el, e) {
        e?.preventDefault?.();
        e?.stopPropagation?.();
        const store = ctx.store;
        if (!store.popReadingPost?.()) return;
        cancelReadTimer();
        store.clearUnlockedMedia?.();
        const curPost = store.getSelectedPost?.();
        if (curPost) {
          TCO.FeedAdapter?.hydratePostContext?.(curPost);
        }
        renderParts(ctx, ['reading', 'status']);
      },

      'open-related-post'(ctx, el, e) {
        if (
          el.classList?.contains('tco-clickable-card') &&
          e?.target?.closest?.('a[href], .tco-link-card, .tco-media-box, .tco-live-video, button:not([data-act="open-related-post"])')
        ) {
          return;
        }
        e?.preventDefault?.();
        e?.stopPropagation?.();
        const store = ctx.store;
        const targetId = el.dataset.id || '';
        const targetUrl = el.dataset.url || '';
        const openInPlace = (id, postObj) => {
          cancelReadTimer();
          store.clearUnlockedMedia?.();
          if (store.selectedId !== id) {
            store.pushReadingPost?.(id);
          }
          const target = postObj || store.getPost?.(id);
          if (target) {
            TCO.FeedAdapter?.openPostDetail?.(target);
            TCO.FeedAdapter?.hydratePostContext?.(target);
          }
          renderParts(ctx, ['reading', 'status']);
        };
        const existing = targetId ? store.getPost?.(targetId) : null;
        if (existing) {
          openInPlace(targetId, existing);
          return;
        }
        if (targetId && typeof TCO.FeedAdapter?.fetchPostDetailReplies === 'function') {
          TCO.FeedAdapter.fetchPostDetailReplies({ id: targetId, url: targetUrl }, { forAncestors: true })
            .then((res) => {
              const resolved = store.getPost?.(targetId) || res?.mainPost || null;
              if (resolved?.id) {
                openInPlace(resolved.id, resolved);
              } else if (targetUrl && typeof window.open === 'function') {
                window.open(targetUrl, '_blank', 'noopener,noreferrer');
              }
            })
            .catch(() => {
              if (targetUrl && typeof window.open === 'function') {
                window.open(targetUrl, '_blank', 'noopener,noreferrer');
              }
            });
          return;
        }
        if (targetUrl && typeof window.open === 'function') {
          window.open(targetUrl, '_blank', 'noopener,noreferrer');
        }
      },

      like(ctx, el) {
        const store = ctx.store;
        const tr = store.t();
        const id = el.dataset.id || store.selectedId;
        if (!id) return;
        const target = store.getPost(id) || store.findPostById?.(id);
        const nextLiked = !Boolean(target?.viewerState?.isLiked);
        const opt = computeOptimisticLikes(target, nextLiked);
        store.applyOptimisticLike(id, opt.liked, opt.likes, 4500, opt.likesLabel);
        patchRowInPlace(ctx, id);
        preserveReadingScroll(ctx, store.selectedId, () => {
          renderParts(ctx, ['reading']);
        });

        Promise.resolve(
          typeof TCO.Extractor?.toggleLike === 'function'
            ? TCO.Extractor.toggleLike(id, nextLiked)
            : TCO.Extractor?.triggerPostAction?.(id, 'like')
        )
          .then((res) => {
            if (res?.ok) {
              ctx.toast?.(tr.toasts.liked);
              setTimeout(() => TCO.Runtime?.resync?.(), 500);
            } else {
              store.reconcileLikeMutation?.(id, { ok: false });
              patchRowInPlace(ctx, id);
              preserveReadingScroll(ctx, store.selectedId, () => {
                renderParts(ctx, ['reading']);
              });
              ctx.toast?.(res?.reason === 'session_expired' ? tr.toasts.sessionExpired : tr.toasts.likeFail);
            }
          })
          .catch(() => {
            store.reconcileLikeMutation?.(id, { ok: false });
            patchRowInPlace(ctx, id);
            preserveReadingScroll(ctx, store.selectedId, () => {
              renderParts(ctx, ['reading']);
            });
            ctx.toast?.(tr.toasts.likeFail);
          });
      },

      repost(ctx, el) {
        const store = ctx.store;
        const tr = store.t();
        const id = el.dataset.id || store.selectedId;
        if (!id) return;
        const target = store.getPost(id) || store.findPostById?.(id);
        const nextReposted = !Boolean(target?.viewerState?.isReposted);
        const opt = computeOptimisticReposts(target, nextReposted);
        store.applyOptimisticRepost?.(id, opt.reposted, opt.reposts, 4500, opt.repostsLabel);
        patchRowInPlace(ctx, id);
        preserveReadingScroll(ctx, store.selectedId, () => {
          renderParts(ctx, ['reading']);
        });

        const toggleRepostFn = typeof TCO.Extractor?.toggleRepost === 'function'
          ? TCO.Extractor.toggleRepost
          : (typeof TCO.FeedAdapter?.toggleRepost === 'function' ? TCO.FeedAdapter.toggleRepost : null);

        Promise.resolve(
          toggleRepostFn
            ? toggleRepostFn(id, nextReposted)
            : TCO.Extractor?.triggerPostAction?.(id, 'repost')
        )
          .then((res) => {
            if (res?.ok) {
              TCO.Dom?.flashButtonState?.(el, tr.feedback.reposted, { variant: 'success' });
              ctx.toast?.(tr.toasts.reposted);
              if (nextReposted) {
                store.sentIds.add(id);
                renderParts(ctx, ['folders']);
              }
              setTimeout(() => TCO.Runtime?.resync?.(), 500);
            } else {
              store.reconcileRepostMutation?.(id, { ok: false });
              patchRowInPlace(ctx, id);
              preserveReadingScroll(ctx, store.selectedId, () => {
                renderParts(ctx, ['reading']);
              });
              ctx.toast?.(res?.reason === 'session_expired' ? tr.toasts.sessionExpired : tr.toasts.repostFail);
            }
          })
          .catch(() => {
            store.reconcileRepostMutation?.(id, { ok: false });
            patchRowInPlace(ctx, id);
            preserveReadingScroll(ctx, store.selectedId, () => {
              renderParts(ctx, ['reading']);
            });
            ctx.toast?.(tr.toasts.repostFail);
          });
      },

      'copy-link'(ctx, el) {
        const store = ctx.store;
        const tr = store.t();
        const url = el.dataset.url || store.getSelectedPost()?.url;
        if (url && navigator.clipboard) {
          navigator.clipboard.writeText(url)
            .then(() => {
              TCO.Dom?.flashButtonState?.(el, tr.feedback.copied, { variant: 'success' });
              ctx.toast?.(tr.toasts.copied);
            })
            .catch(() => {});
        }
      },

      'load-replies'(ctx, el, e) {
        e?.preventDefault?.();
        e?.stopPropagation?.();
        const store = ctx.store;
        const tr = store.t();
        const id = el.dataset.id || store.selectedId;
        const post = id ? store.getPost(id) : null;
        if (!post) return;
        const keepScroll = (fn) => preserveReadingScroll(ctx, id, fn);

        if (store.repliesOpenIds.has(id) && store.repliesById.has(id)) {
          store.repliesOpenIds.delete(id);
          if (store.openedDetailFromFeed && TCO.Extractor?.getPostDetailId?.() === id) {
            store.openedDetailFromFeed = false;
            keepScroll(() => { TCO.Extractor.navigateBack(); });
          }
          keepScroll(() => { renderParts(ctx, ['reading']); });
          return;
        }
        store.repliesOpenIds.add(id);

        if (TCO.Extractor?.getPostDetailId?.() === id) {
          const hasReplies = (store.repliesById.get(id) || []).length > 0;
          if (!hasReplies) {
            store.loadingReplyId = id;
            store.loadingReplyStartedAt = Date.now();
            setTimeout(() => {
              if (store.loadingReplyId === id) {
                store.loadingReplyId = null;
                store.loadingReplyStartedAt = 0;
                keepScroll(() => {
                  TCO.Runtime?.resync?.();
                  renderParts(ctx, ['reading']);
                });
              }
            }, 3500);
          }
          keepScroll(() => {
            renderParts(ctx, ['reading']);
            TCO.Runtime?.resync?.();
          });
          return;
        }

        if (typeof TCO.Extractor?.fetchPostDetailReplies === 'function') {
          TCO.Dom?.flashButtonState?.(el, tr.feedback.loadingReplies, {
            sticky: true,
            disabled: true,
            variant: 'pending'
          });
          store.loadingReplyId = id;
          store.loadingReplyStartedAt = Date.now();
          keepScroll(() => {
            renderParts(ctx, ['reading']);
          });
          TCO.Extractor.fetchPostDetailReplies(post, { refresh: !store.repliesById.has(id) })
            .then((res) => {
              if (!store.repliesOpenIds.has(id) || (store.selectedId && store.selectedId !== id)) return;
              if (res && res.ok) {
                const rawReplies = res.replies || [];
                store.registerReplyIds?.(rawReplies.map((r) => r.id));
                if (res.mainPost && !store.knownReplyIds?.has(id)) {
                  store.upsertEntities({ posts: [res.mainPost] });
                }
                const merged = store.mergeDetailReplies(id, rawReplies);
                store.detailReplies = merged.replies;
                if (store.loadingReplyId === id) {
                  store.loadingReplyId = null;
                  store.loadingReplyStartedAt = 0;
                }
                keepScroll(() => {
                  renderParts(ctx, ['reading', 'status']);
                });
                return;
              }
              if (!store.repliesById.has(id)) {
                store.repliesById.set(id, []);
              }
              if (res?.reason === 'session_expired') {
                ctx.toast?.(tr.toasts.sessionExpired);
              } else {
                ctx.toast?.(tr.reading.noReplies);
              }
            })
            .catch(() => {
              if (store.repliesOpenIds.has(id) && (!store.selectedId || store.selectedId === id)) {
                if (!store.repliesById.has(id)) {
                  store.repliesById.set(id, []);
                }
                ctx.toast?.(tr.reading.noReplies);
              }
            })
            .finally(() => {
              TCO.Dom?.restoreButtonState?.(el);
              if (store.loadingReplyId === id) {
                store.loadingReplyId = null;
                store.loadingReplyStartedAt = 0;
              }
              keepScroll(() => {
                renderParts(ctx, ['reading', 'status']);
              });
            });
          return;
        }

        if (!store.repliesById.has(id)) {
          store.repliesById.set(id, []);
        }
        ctx.toast?.(tr.reading.noReplies);
        keepScroll(() => {
          renderParts(ctx, ['reading']);
        });
      },

      'expand-sub'(ctx, el, e) {
        e?.preventDefault?.();
        e?.stopPropagation?.();
        const store = ctx.store;
        const rid = el.dataset.rid;
        if (!rid) return;
        const postId = store.selectedId;
        Promise.resolve(TCO.Extractor?.expandSubReplies?.(rid))
          .then((res) => {
            if (res?.ok && res.replies?.length && postId) {
              store.registerReplyIds?.(res.replies.map((r) => r.id));
              const merged = store.mergeDetailReplies(postId, res.replies);
              store.detailReplies = merged.replies;
              preserveReadingScroll(ctx, postId, () => { renderParts(ctx, ['reading']); });
            } else if (res?.ok) {
              setTimeout(() => TCO.Runtime?.resync?.(), 450);
              setTimeout(() => TCO.Runtime?.resync?.(), 1300);
            } else {
              ctx.toast?.(store.t().reading.noReplies);
            }
          })
          .catch(() => ctx.toast?.(store.t().reading.noReplies));
      },

      'load-more-replies'(ctx, el, e) {
        e?.preventDefault?.();
        e?.stopPropagation?.();
        const store = ctx.store;
        const postId = el.dataset.id || store.selectedId;
        if (!postId) return;
        const tr = store.t();
        const rd = tr.reading;
        const scroller = ctx.root?.querySelector('.tco-reading-scroll');
        const savedTop = scroller ? scroller.scrollTop : 0;
        const pageInfo = store.getReplyPageInfo?.(postId);
        TCO.Dom?.flashButtonState?.(el, rd.loadingMoreReplies, {
          sticky: true,
          disabled: true,
          variant: 'pending'
        });
        store.loadingReplyId = postId;
        store.loadingReplyStartedAt = Date.now();
        const fetchMore = TCO.FeedAdapter?.fetchMorePostReplies || TCO.Extractor?.fetchMorePostReplies;
        Promise.resolve(typeof fetchMore === 'function' ? fetchMore(postId) : { ok: false, reason: 'no_replies_found' })
          .then((res) => {
            if (res?.reason === 'session_expired') {
              ctx.toast?.(tr.toasts.sessionExpired);
            } else if (!res?.ok) {
              const hasCursor = Boolean(pageInfo?.hasNextPage && pageInfo?.endCursor);
              const onNativeDetail = TCO.Extractor?.getPostDetailId?.() === postId;
              if (!hasCursor && onNativeDetail && preserveReadingScroll(ctx, postId, () => TCO.Extractor?.loadMoreReplies?.())) {
                ctx.toast?.(tr.toasts.loadingReplies);
                setTimeout(() => TCO.Runtime?.resync?.(), 700);
                setTimeout(() => TCO.Runtime?.resync?.(), 1700);
              } else {
                ctx.toast?.(rd.noReplies);
              }
            }
          })
          .finally(() => {
            if (el?.isConnected) {
              TCO.Dom?.restoreButtonState?.(el);
            }
            if (store.loadingReplyId === postId) {
              store.loadingReplyId = null;
              store.loadingReplyStartedAt = 0;
            }
            preserveReadingScroll(ctx, postId, () => {
              renderParts(ctx, ['reading']);
            });
            if (scroller && scroller.isConnected && store.selectedId === postId) {
              scroller.scrollTop = savedTop;
              requestAnimationFrame(() => {
                if (scroller.isConnected && store.selectedId === postId) {
                  scroller.scrollTop = savedTop;
                }
              });
            }
          });
      },

      'more-replies'(ctx, el, e) {
        e?.preventDefault?.();
        e?.stopPropagation?.();
        const store = ctx.store;
        const postId = store.selectedId;
        if (!postId) return;
        const pageInfo = store.getReplyPageInfo?.(postId);
        const fetchMore = TCO.FeedAdapter?.fetchMorePostReplies || TCO.Extractor?.fetchMorePostReplies;
        if (typeof fetchMore === 'function' && pageInfo?.hasNextPage && pageInfo?.endCursor) {
          actions['load-more-replies'](ctx, el, e);
          return;
        }
        if (TCO.Extractor?.getPostDetailId?.() === postId && preserveReadingScroll(ctx, postId, () => TCO.Extractor?.loadMoreReplies?.())) {
          ctx.toast?.(store.t().toasts.loadingReplies);
          setTimeout(() => TCO.Runtime?.resync?.(), 700);
          setTimeout(() => TCO.Runtime?.resync?.(), 1700);
          return;
        }
        ctx.toast?.(store.t().reading.noReplies);
      },

      'filter-author'(ctx, el) {
        const store = ctx.store;
        const u = el.dataset.author || '';
        store.authorScope = store.authorScope === u ? '' : u;
        store.rail = 'mail';
        if (TCO.Nav.getFolder(store.folder)?.viewType !== 'feed') {
          store.folder = 'for_you';
        }
        store.readingOverlay = null;
        renderParts(ctx, 'all');
      },

      'clear-scope'(ctx) {
        const store = ctx.store;
        store.authorScope = '';
        store.topicScope = null;
        renderParts(ctx, ['list', 'status']);
      },

      'load-more'(ctx) {
        pullMoreFeed(ctx);
      },

      'go-home'(ctx) {
        returnToActiveFeed(ctx, 'for_you');
      },

      'send-compose'(ctx) {
        submitCompose(ctx);
      },

      'attach-compose-img'(ctx) {
        ctx.root?.querySelector('#tco-compose-file-input')?.click();
      },

      'remove-compose-img'(ctx, el) {
        removeComposeFile(el.dataset.imgId, ctx);
      },

      'discard-compose'(ctx) {
        const store = ctx.store;
        clearComposeFiles();
        const draftKey = store.composeMode === 'reply' && store.composeTargetId
          ? `reply:${store.composeTargetId}`
          : 'new';
        store.composeDraftByKey?.delete?.(draftKey);
        store.composeMode = 'new';
        store.composeTargetId = null;
        store.composeSending = false;
        store.readingOverlay = null;
        clearDetailCache(true);
        renderParts(ctx, ['folders', 'reading']);
      },

      'close-compose'(ctx) {
        ctx.store.readingOverlay = null;
        clearDetailCache(true);
        renderParts(ctx, ['folders', 'reading']);
      },

      'vid-toggle'(ctx, el, e) {
        e?.stopPropagation?.();
        const wrap = el.closest('.tco-live-video');
        if (el.dataset.vkey && wrap) {
          ctx.videoMirror?.toggle?.(el.dataset.vkey, wrap, {
            toast: ctx.toast,
            strings: ctx.store.t()
          });
        }
      },

      'vid-mute'(ctx, el, e) {
        e?.stopPropagation?.();
        const wrap = el.closest('.tco-live-video');
        if (el.dataset.vkey && wrap) {
          ctx.videoMirror?.toggleMute?.(el.dataset.vkey, wrap, {
            toast: ctx.toast,
            strings: ctx.store.t()
          });
        }
      },

      'vid-full'(ctx, el, e) {
        e?.stopPropagation?.();
        const wrap = el.closest('.tco-live-video');
        if (wrap) ctx.videoMirror?.toggleFullscreen?.(wrap);
      }
    }
  };

  TCO.ViewRegistry.register(FeedViewModule);

  TCO.FeedView = {
    module: FeedViewModule,
    renderMediaHtml,
    renderQuotedHtml,
    renderLinkCardsHtml,
    renderRepliesHtml,
    renderCompose,
    submitCompose,
    clearComposeFiles,
    removeComposeFile,
    renderListHeader,
    renderPostList,
    renderPostReading,
    selectPost,
    stepSelection,
    cancelReadTimer,
    pullMoreFeed,
    returnToActiveFeed,
    resetReadingCache() {
      clearDetailCache();
    }
  };
})();

} catch (__tcoModErr) {
  try { window.__tcoDiag && window.__tcoDiag.report("app/views/feed-view.js", __tcoModErr); } catch (__tcoE) {}
}

/* ===== app/views/dm-view.js ===== */
try {
(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});

  let lastReadingFp = '';
  let unsendTimer = null;
  let dmAutoFetchAttempted = false;
  const dmSliceStores = new WeakSet();
  let dmSliceCtx = null;
  let dmSliceFlushTimer = null;
  let dmPinToBottomUntil = 0;
  let dmSuppressScrollPull = false;
  let dmMediaToggleLock = false;
  let dmTopObserver = null;
  let dmAutoLoadReadyTid = '';
  let dmLastAutoPullAt = 0;
  const dmZeroAddStreakByTid = new Map();
  const dmReplyTargetByThread = new Map();
  const dmPendingFilesByThread = new Map();
  const MAX_DM_IMAGES = 10;

  function clearPendingFiles(tid) {
    if (!tid) return;
    const list = dmPendingFilesByThread.get(tid);
    if (Array.isArray(list)) {
      for (const item of list) {
        if (item?.url && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
          try { URL.revokeObjectURL(item.url); } catch (_) {}
        }
      }
    }
    dmPendingFilesByThread.delete(tid);
  }

  function clearAllPendingFiles() {
    for (const tid of Array.from(dmPendingFilesByThread.keys())) {
      clearPendingFiles(tid);
    }
  }

  function clearReplyTarget(tid) {
    if (tid) dmReplyTargetByThread.delete(tid);
  }

  function clearAllReplyTargets() {
    dmReplyTargetByThread.clear();
  }

  function syncComposerExtras(ctx, rootEl, tid, canReplyOverride) {
    const viewEl = rootEl?.classList?.contains('tco-dm-view')
      ? rootEl
      : (rootEl?.querySelector?.('.tco-dm-view') || ctx.root?.querySelector('.tco-dm-view'));
    if (!viewEl) return;
    const store = ctx.store;
    const tr = store.t();
    const rd = tr.reading;
    const esc = TCO.escapeHtml;
    const activeTid = tid || viewEl.dataset.tid || store.dmActiveThreadId || '';
    const chat = store.dmChat && store.dmChat.threadId === activeTid ? store.dmChat : null;
    const canReply = typeof canReplyOverride === 'boolean' ? canReplyOverride : Boolean(chat?.canReply);

    const replySlot = viewEl.querySelector('.tco-dm-reply-slot');
    if (replySlot) {
      const replyTarget = activeTid ? dmReplyTargetByThread.get(activeTid) : null;
      if (replyTarget) {
        const prefix = rd.dmReplyTo || 'Replying to';
        const cancelTitle = rd.dmCancelReply || rd.close || 'Cancel reply';
        const snippet = String(replyTarget.text || '[Media]').replace(/\s+/g, ' ').trim();
        TCO.Dom.setHtml(replySlot, `
          <div class="tco-dm-reply-composer-bar">
            <div class="tco-dm-reply-composer-meta">
              <span class="tco-dm-reply-composer-who">${esc(prefix)} ${esc(replyTarget.senderName || '')}</span>
              <span class="tco-dm-reply-composer-snippet">${esc(snippet)}</span>
            </div>
            <button type="button" class="tco-pill-btn tco-dm-reply-composer-close" data-act="dm-reply-cancel" title="${esc(cancelTitle)}">${TCO.Icons.get('close')}</button>
          </div>
        `);
      } else {
        TCO.Dom.setHtml(replySlot, '');
      }
    }

    const filesSlot = viewEl.querySelector('.tco-dm-files-slot');
    const pendingFiles = activeTid ? (dmPendingFilesByThread.get(activeTid) || []) : [];
    if (filesSlot) {
      if (pendingFiles.length) {
        filesSlot.classList.add('has-files');
        const rmTitle = rd.removeImage || 'Remove image';
        const thumbsHtml = pendingFiles.map((item) => `
          <div class="tco-compose-thumb">
            <img src="${esc(item.url)}" alt="${esc(item.file?.name || 'Image')}" />
            <button type="button" class="tco-compose-thumb-rm" data-act="dm-attach-rm" data-fid="${esc(item.id)}" title="${esc(rmTitle)}">&times;</button>
          </div>
        `).join('');
        TCO.Dom.setHtml(filesSlot, `<div class="tco-compose-thumbs">${thumbsHtml}</div>`);
      } else {
        filesSlot.classList.remove('has-files');
        TCO.Dom.setHtml(filesSlot, '');
      }
    }

    const input = viewEl.querySelector('#tco-dm-input');
    const sendBtn = viewEl.querySelector('#tco-dm-send') || viewEl.querySelector('.tco-dm-send');
    if (sendBtn) {
      const hasText = Boolean(input && input.value.trim());
      sendBtn.disabled = !canReply || Boolean(store.dmSending) || (!hasText && !pendingFiles.length);
    }
  }

  function addPendingImageFiles(ctx, rootEl, tid, rawFiles) {
    if (!tid || !rawFiles) return;
    const incoming = Array.from(rawFiles).filter((f) => f && /^image\//i.test(f.type || ''));
    if (!incoming.length) return;
    const tr = ctx.store.t();
    const existing = dmPendingFilesByThread.get(tid) || [];
    const remaining = MAX_DM_IMAGES - existing.length;
    if (remaining <= 0) {
      ctx.toast?.(tr.toasts.dmMaxImages || tr.toasts.maxImages);
      return;
    }
    const toAdd = incoming.slice(0, remaining);
    if (incoming.length > remaining) {
      ctx.toast?.(tr.toasts.dmMaxImages || tr.toasts.maxImages);
    }
    const next = existing.slice();
    for (const file of toAdd) {
      let url = '';
      try { url = URL.createObjectURL(file); } catch (_) {}
      if (!url) continue;
      next.push({
        id: `f-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        file,
        url
      });
    }
    dmPendingFilesByThread.set(tid, next);
    syncComposerExtras(ctx, rootEl, tid);
  }

  function disconnectTopObserver() {
    if (dmTopObserver) {
      try { dmTopObserver.disconnect(); } catch (_) {}
      dmTopObserver = null;
    }
  }

  function buildOlderBarHtml(rd, pageInfo, isLoading) {
    if (isLoading) {
      const lbl = rd.dmLoadingOlder || 'Loading older messages…';
      return `<div class="tco-dm-older-bar is-loading"><span class="tco-dm-spinner" aria-hidden="true"></span><span>${TCO.escapeHtml(lbl)}</span></div>`;
    }
    if (pageInfo && pageInfo.hasMore === false) {
      const lbl = rd.dmBeginningOfThread || 'Beginning of conversation';
      return `<div class="tco-dm-older-bar is-beginning"><span class="tco-dm-beginning">${TCO.escapeHtml(lbl)}</span></div>`;
    }
    return `<div class="tco-dm-older-bar"><button type="button" class="tco-dm-older-btn" data-act="dm-load-older">${TCO.escapeHtml(rd.loadOlder)}</button></div>`;
  }

  function attachTopObserver(ctx, scroller, tid) {
    disconnectTopObserver();
    if (!scroller || !tid) return;
    const store = ctx.store;
    const sentinel = scroller.querySelector('.tco-dm-top-sentinel');

    const tryAutoPull = () => {
      if (dmAutoLoadReadyTid !== tid || dmSuppressScrollPull || Date.now() < dmPinToBottomUntil) return;
      if (TCO.Nav?.getActiveViewId?.(store) !== 'dm' || store.dmActiveThreadId !== tid) return;
      if (scroller.scrollHeight <= scroller.clientHeight + 40) return;
      if (scroller.scrollTop > 140) return;
      if (Date.now() - dmLastAutoPullAt < 800) return;
      if ((dmZeroAddStreakByTid.get(tid) || 0) >= 2) return;
      const pi = typeof store.getDmPageInfo === 'function' ? store.getDmPageInfo(tid) : null;
      if (pi?.loadingOlder || store.dmLoadingOlder) return;
      if (pi && pi.hasMore === false) return;
      dmLastAutoPullAt = Date.now();
      pullOlderDm(ctx, { trigger: 'auto' });
    };

    if (typeof IntersectionObserver === 'function' && sentinel) {
      dmTopObserver = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting) {
              tryAutoPull();
              break;
            }
          }
        },
        { root: scroller, rootMargin: '120px 0px 0px 0px', threshold: 0 }
      );
      dmTopObserver.observe(sentinel);
    } else {
      let lastFallbackAt = 0;
      scroller.addEventListener('scroll', () => {
        const now = Date.now();
        if (now - lastFallbackAt < 180) return;
        lastFallbackAt = now;
        tryAutoPull();
      });
    }
  }

  const isFallbackThreadName = (s) => !s || /^Thread\s+\S{1,8}$/i.test(String(s).trim());

  function safeStringify(val) {
    try {
      return JSON.stringify(val);
    } catch (_) {
      return '';
    }
  }

  function getStoreThreads(store) {
    if (typeof store?.getDmThreads === 'function') return store.getDmThreads();
    if (typeof TCO.Store?.getDmThreads === 'function') return TCO.Store.getDmThreads();
    return store?.dmThreads || [];
  }

  function getStoreMessages(store, tid) {
    if (!tid) return [];
    if (typeof store?.getDmMessages === 'function') return store.getDmMessages(tid);
    if (typeof TCO.Store?.getDmMessages === 'function') return TCO.Store.getDmMessages(tid);
    return store?.dmHistoryByThread?.get?.(tid) || [];
  }

  function clearDmSliceFlush() {
    if (dmSliceFlushTimer !== null) {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(dmSliceFlushTimer);
      else clearTimeout(dmSliceFlushTimer);
      dmSliceFlushTimer = null;
    }
  }

  function captureDmMediaHeights(container) {
    const heights = new Map();
    if (!container) return heights;
    container.querySelectorAll('.tco-media-box[data-mkey]').forEach((box) => {
      const mkey = box.dataset?.mkey;
      if (!mkey || heights.has(mkey)) return;
      const h = Math.round(box.getBoundingClientRect?.().height || box.offsetHeight || 0);
      if (h > 0) heights.set(mkey, h);
    });
    return heights;
  }

  function applyDmMediaHeights(container, heightMap) {
    if (!container || !heightMap || !heightMap.size) return;
    container.querySelectorAll('.tco-media-box[data-mkey]').forEach((box) => {
      const mkey = box.dataset?.mkey;
      const h = mkey ? heightMap.get(mkey) : 0;
      if (!h) return;
      box.style.minHeight = `${h}px`;
      const img = box.querySelector('img');
      if (!img || img.complete) {
        box.style.minHeight = '';
        return;
      }
      const clear = () => {
        if (box.isConnected) box.style.minHeight = '';
      };
      img.addEventListener('load', clear, { once: true });
      img.addEventListener('error', clear, { once: true });
      setTimeout(clear, 1200);
    });
  }

  function ensureDmSliceSubscription(ctx) {
    if (!ctx?.store || typeof ctx.store.subscribe !== 'function') return;
    dmSliceCtx = ctx;
    if (dmSliceStores.has(ctx.store)) return;
    dmSliceStores.add(ctx.store);
    ctx.store.subscribe('dm', (store) => {
      if (dmSliceFlushTimer !== null) return;
      const runFlush = () => {
        dmSliceFlushTimer = null;
        TCO.Runtime?.syncUnreadTabTitle?.();
        const activeCtx = dmSliceCtx;
        if (!activeCtx?.root || !document.contains(activeCtx.root)) return;
        const parts = TCO.Nav?.getActiveViewId?.(store) === 'dm'
          ? ['rail', 'folders', 'list', 'reading', 'status']
          : ['rail', 'folders'];
        renderParts(activeCtx, parts);
      };
      if (typeof requestAnimationFrame === 'function') {
        dmSliceFlushTimer = requestAnimationFrame(runFlush);
      } else {
        dmSliceFlushTimer = setTimeout(runFlush, 16);
      }
    });
  }

  function renderParts(ctx, parts) {
    if (typeof ctx.render === 'function') {
      ctx.render(parts);
      return;
    }
    ctx.renderAll?.();
  }

  function resolveListNodes(ctx, el) {
    const pane = el?.classList?.contains('tco-list-pane') ? el : el?.closest?.('.tco-list-pane');
    const head = ctx.listHead || pane?.querySelector('#tco-list-head') || ctx.root?.querySelector('#tco-list-head');
    const scroll = el?.id === 'tco-list-scroll'
      ? el
      : (pane?.querySelector('#tco-list-scroll') || ctx.root?.querySelector('#tco-list-scroll') || el);
    return { head, scroll };
  }

  function pullOlderDm(ctx, optsOrSilent = false) {
    const store = ctx.store;
    const isAuto = typeof optsOrSilent === 'object'
      ? optsOrSilent?.trigger === 'auto'
      : Boolean(optsOrSilent);
    if (!TCO.isBetaActive?.(store.config)) {
      if (!isAuto) ctx.toast?.(store.t().betaDisabledNotice);
      return;
    }
    const tid = store.dmActiveThreadId || store.dmChat?.threadId || '';
    if (!tid) return;
    const curInfo = typeof store.getDmPageInfo === 'function' ? store.getDmPageInfo(tid) : null;
    if (curInfo?.loadingOlder || store.dmLoadingOlder) return;
    if (curInfo && curInfo.hasMore === false) return;

    if (!isAuto) {
      dmZeroAddStreakByTid.set(tid, 0);
    }
    const now = Date.now();
    store.dmOlderWindowUntil = now + 4500;
    if (typeof store.setDmPageLoading === 'function') {
      store.setDmPageLoading(tid, true);
    } else {
      store.dmLoadingOlder = true;
    }
    renderParts(ctx, ['reading', 'status']);

    Promise.resolve(TCO.Extractor?.loadOlderDm?.(tid))
      .then((res) => {
        if (res?.reason === 'session_expired') {
          store.dmOlderWindowUntil = 0;
          ctx.toast?.(store.t().toasts.sessionExpired);
          return;
        }
        const ok = res === true || res?.ok === true;
        if (!ok) {
          store.dmOlderWindowUntil = 0;
          if (!isAuto && res?.reason && res.reason !== 'no_thread') {
            ctx.toast?.(
              store.lang() === 'zh-Hant'
                ? '無法同步原對話以載入較早訊息 — 請按「同步」或 Alt+Shift+O'
                : 'Could not load older messages — sync or press Alt+Shift+O'
            );
          }
          return;
        }
        const added = Number(res?.addedCount || 0);
        if (isAuto) {
          if (added === 0 && res?.hasMore !== false) {
            dmZeroAddStreakByTid.set(tid, (dmZeroAddStreakByTid.get(tid) || 0) + 1);
          } else if (added > 0) {
            dmZeroAddStreakByTid.set(tid, 0);
          }
        } else if (added > 0) {
          dmZeroAddStreakByTid.set(tid, 0);
        }
      })
      .catch(() => {
        store.dmOlderWindowUntil = 0;
      })
      .finally(() => {
        if (typeof store.setDmPageLoading === 'function') {
          store.setDmPageLoading(tid, false);
        } else {
          store.dmLoadingOlder = false;
        }
        renderParts(ctx, ['reading', 'status']);
      });
  }

  async function sendActiveDm(ctx, btnEl) {
    const store = ctx.store;
    if (!TCO.isBetaActive?.(store.config)) {
      ctx.toast?.(store.t().betaDisabledNotice);
      return;
    }
    if (store.dmSending) return;
    const tr = store.t();
    const viewEl = ctx.root?.querySelector('.tco-dm-view');
    const input = ctx.root?.querySelector('#tco-dm-input');
    if (!input) return;
    const tid = store.dmActiveThreadId || viewEl?.dataset?.tid || store.dmChat?.threadId || TCO.DmAdapter?.getDmThreadId?.() || '';
    const text = input.value.trim();
    const replyTarget = tid ? (dmReplyTargetByThread.get(tid) || null) : null;
    const pendingFiles = tid ? (dmPendingFilesByThread.get(tid) || []) : [];
    if (!text && !pendingFiles.length) return;

    const sendBtn = btnEl || ctx.root?.querySelector('#tco-dm-send') || ctx.root?.querySelector('.tco-dm-send');
    store.dmSending = true;
    if (sendBtn) sendBtn.disabled = true;
    TCO.Dom?.flashButtonState?.(sendBtn, tr.feedback.sending, {
      sticky: true,
      disabled: true,
      variant: 'pending'
    });

    let res;
    try {
      const fileObjs = pendingFiles.map((x) => x.file);
      res = await Promise.resolve(
        TCO.DmAdapter?.sendDmMessage
          ? TCO.DmAdapter.sendDmMessage({
              threadId: tid,
              text,
              replyToId: replyTarget?.id || '',
              replyToText: replyTarget?.text || '',
              files: fileObjs
            })
          : TCO.Extractor?.sendDm?.(text)
      );
    } catch (err) {
      console.warn('[TCO] sendActiveDm error:', err);
      res = { ok: false, reason: 'exception' };
    } finally {
      store.dmSending = false;
    }

    if (res?.ok) {
      const hadFiles = pendingFiles.length > 0;
      const optText = text || '[Media]';
      input.value = '';
      dmPinToBottomUntil = Date.now() + 4500;
      store.dmOlderWindowUntil = 0;
      if (store.dmActiveThreadId) store.dmDraftByThread.delete(store.dmActiveThreadId);
      if (tid) {
        clearReplyTarget(tid);
        clearPendingFiles(tid);
      }
      syncComposerExtras(ctx, viewEl, tid);

      if (tid) {
        const now = Date.now();
        const optReplyTo = replyTarget
          ? {
              id: replyTarget.id || '',
              senderName: replyTarget.senderName || '',
              isSelf: Boolean(replyTarget.isSelf),
              text: replyTarget.text || '',
              hasMedia: Boolean(replyTarget.hasMedia)
            }
          : null;
        const optPayload = {
          id: `opt-${now}`,
          kind: 'message',
          isSelf: true,
          text: optText,
          timestamp: now,
          media: [],
          sharedPosts: [],
          hasMedia: hadFiles,
          replyTo: optReplyTo
        };
        const optMsg = TCO.Schema?.createDmMessageRecord
          ? TCO.Schema.createDmMessageRecord(optPayload)
          : optPayload;
        const timeLabel = typeof TCO.formatTimestamp === 'function'
          ? (TCO.formatTimestamp(now, store.lang?.() || 'en')?.short || '')
          : '';
        const prevThread = getStoreThreads(store).find((t) => t.id === tid) || null;
        const threadPatch = {
          ...(prevThread || { id: tid }),
          id: tid,
          preview: optText,
          lastActivityAt: now,
          timeLabel: timeLabel || prevThread?.timeLabel || ''
        };
        store.dmOlderWindowUntil = 0;
        const upsertTarget = typeof store.upsertDmData === 'function'
          ? store
          : (typeof TCO.Store?.upsertDmData === 'function' ? TCO.Store : null);
        if (upsertTarget) {
          upsertTarget.upsertDmData({
            threads: [threadPatch],
            messagesByThreadId: { [tid]: [optMsg] },
            activeThreadId: tid
          });
        }
        renderParts(ctx, ['list', 'reading', 'status']);
        if (!text && hadFiles) {
          setTimeout(() => TCO.DmAdapter?.fetchDmThreadMessages?.(tid), 900);
          setTimeout(() => TCO.DmAdapter?.fetchDmThreadMessages?.(tid), 1800);
        } else {
          setTimeout(() => {
            TCO.DmAdapter?.fetchDmThreadMessages?.(tid);
          }, 1200);
        }
      }

      setTimeout(() => {
        const liveBtn = sendBtn?.isConnected ? sendBtn : (ctx.root?.querySelector('#tco-dm-send') || ctx.root?.querySelector('.tco-dm-send'));
        TCO.Dom?.flashButtonState?.(liveBtn, tr.feedback.sent, {
          variant: 'success',
          duration: 1600,
          disabled: false
        });
        setTimeout(() => syncComposerExtras(ctx, ctx.root?.querySelector('.tco-dm-view'), tid), 1650);
      }, 160);
      ctx.toast?.(tr.toasts.dmSent);
      setTimeout(() => {
        const box = ctx.root?.querySelector('#tco-dm-input');
        if (box && document.contains(box)) {
          try { box.focus({ preventScroll: true }); } catch (_) { box.focus(); }
        }
      }, 180);
      setTimeout(() => TCO.Runtime?.resync?.(), 380);
      setTimeout(() => TCO.Runtime?.resync?.(), 1000);
      setTimeout(() => TCO.Runtime?.resync?.(), 1900);
    } else {
      TCO.Dom?.restoreButtonState?.(sendBtn);
      syncComposerExtras(ctx, viewEl, tid);
      if (res?.reason === 'wrong_thread') {
        ctx.toast?.(tr.toasts.dmWrongThread || tr.toasts.dmSendFail);
      } else if (res?.reason === 'no-reply-target') {
        ctx.toast?.(tr.toasts.dmReplyNoTarget || tr.toasts.dmSendFail);
      } else if (res?.reason === 'no-file-input') {
        ctx.toast?.(tr.toasts.dmAttachFail || tr.toasts.dmSendFail);
      } else if (res?.reason !== 'busy' && res?.reason !== 'empty') {
        ctx.toast?.(tr.toasts.dmSendFail);
      }
    }
  }

  function openDmThread(ctx, tid) {
    const store = ctx.store;
    if (!TCO.isBetaActive?.(store.config)) {
      ctx.toast?.(store.t().betaDisabledNotice);
      return;
    }
    if (!tid) return;
    store.rail = 'mail';
    store.folder = 'dm';
    store.readingOverlay = null;
    store.dmActiveThreadId = tid;
    lastReadingFp = '';
    if (typeof store.markDmThreadRead === 'function') store.markDmThreadRead(tid);
    else TCO.Store?.markDmThreadRead?.(tid);
    TCO.Runtime?.syncUnreadTabTitle?.();
    TCO.DmAdapter?.pokeDmPolling?.();
    const navigated = TCO.Extractor?.isOnMessagesPage?.()
      ? Boolean(TCO.Extractor?.openDmThread?.(tid))
      : false;
    if (typeof TCO.DmAdapter?.ensureNativeDmThread === 'function') {
      Promise.resolve(TCO.DmAdapter.ensureNativeDmThread(tid))
        .then((ok) => {
          if (ok && store.dmActiveThreadId === tid) {
            TCO.Runtime?.resync?.();
          }
        })
        .catch(() => {});
    }
    const needFetch = typeof TCO.DmAdapter?.fetchDmThreadMessages === 'function' &&
      (getStoreMessages(store, tid).length <= 1 || !navigated);
    store.dmBusy = needFetch;
    if (navigated) {
      setTimeout(() => TCO.Runtime?.resync?.(), 350);
    }
    renderParts(ctx, ['rail', 'folders', 'list', 'reading', 'status']);
    if (needFetch) {
      Promise.resolve(TCO.DmAdapter.fetchDmThreadMessages(tid))
        .then((res) => {
          if (res?.reason === 'session_expired') {
            ctx.toast?.(store.t().toasts.sessionExpired);
          }
        })
        .catch(() => {})
        .finally(() => {
          store.dmBusy = false;
          renderParts(ctx, ['list', 'reading', 'status']);
        });
    }
  }

  function armUnsend(ctx, mid) {
    const store = ctx.store;
    if (!TCO.isBetaActive?.(store.config)) {
      ctx.toast?.(store.t().betaDisabledNotice);
      return;
    }
    if (!mid) return;
    store.dmUnsendingId = mid;
    clearTimeout(unsendTimer);
    unsendTimer = setTimeout(() => {
      if (store.dmUnsendingId === mid) {
        store.dmUnsendingId = null;
        renderParts(ctx, ['reading']);
      }
    }, 3500);
    renderParts(ctx, ['reading']);
  }

  function cancelUnsend(ctx) {
    clearTimeout(unsendTimer);
    unsendTimer = null;
    if (ctx.store.dmUnsendingId !== null) {
      ctx.store.dmUnsendingId = null;
      renderParts(ctx, ['reading']);
    }
  }

  function confirmUnsend(ctx, mid) {
    const store = ctx.store;
    if (!TCO.isBetaActive?.(store.config)) {
      ctx.toast?.(store.t().betaDisabledNotice);
      return;
    }
    const tr = store.t();
    if (!mid) return;
    const tid = store.dmActiveThreadId || store.dmChat?.threadId || '';
    clearTimeout(unsendTimer);
    unsendTimer = null;
    store.dmUnsendingId = null;
    renderParts(ctx, ['reading']);
    ctx.toast?.(tr.toasts.unsending);
    Promise.resolve(
      TCO.DmAdapter?.unsendDm
        ? TCO.DmAdapter.unsendDm(mid, { threadId: tid })
        : TCO.Extractor?.unsendDm?.(mid)
    )
      .then((res) => {
        if (res?.ok) {
          if (tid) {
            if (typeof store.removeDmMessage === 'function') {
              store.removeDmMessage(tid, mid);
            } else {
              TCO.Store?.removeDmMessage?.(tid, mid);
            }
          }
          renderParts(ctx, ['list', 'reading', 'status']);
          ctx.toast?.(tr.toasts.unsent);
          setTimeout(() => {
            if (tid) TCO.DmAdapter?.fetchDmThreadMessages?.(tid);
            TCO.DmAdapter?.fetchDmInbox?.();
          }, 1000);
          setTimeout(() => TCO.Runtime?.resync?.(), 350);
          setTimeout(() => TCO.Runtime?.resync?.(), 1000);
          setTimeout(() => TCO.Runtime?.resync?.(), 2000);
        } else {
          ctx.toast?.(res?.reason === 'wrong_thread' ? (tr.toasts.dmWrongThread || tr.toasts.unsendFail) : tr.toasts.unsendFail);
        }
      })
      .catch((err) => {
        console.warn('[TCO] dm-unsend failed:', err);
        clearTimeout(unsendTimer);
        unsendTimer = null;
        store.dmUnsendingId = null;
        store.dmBusy = false;
        renderParts(ctx, ['reading']);
        ctx.toast?.(tr.toasts.unsendFail);
      });
  }

  function refreshDm(ctx, btnEl) {
    const store = ctx.store;
    if (!TCO.isBetaActive?.(store.config)) {
      ctx.toast?.(store.t().betaDisabledNotice);
      return;
    }
    const tr = store.t();
    dmAutoFetchAttempted = false;
    const btn = btnEl || ctx.root?.querySelector('[data-act="dm-refresh"]');
    TCO.Dom?.flashButtonState?.(btn, tr.feedback.syncing, { sticky: true, variant: 'pending' });
    store.dmBusy = true;
    renderParts(ctx, ['list', 'status']);
    if (TCO.Extractor?.isOnMessagesPage?.()) {
      TCO.Runtime?.resync?.();
    }

    const tasks = [];
    if (typeof TCO.DmAdapter?.fetchDmInbox === 'function') {
      tasks.push(Promise.resolve(TCO.DmAdapter.fetchDmInbox()));
    }
    if (store.dmActiveThreadId && typeof TCO.DmAdapter?.fetchDmThreadMessages === 'function') {
      tasks.push(Promise.resolve(TCO.DmAdapter.fetchDmThreadMessages(store.dmActiveThreadId)));
    }

    Promise.all(tasks.map((p) => p.catch((err) => ({ ok: false, error: err }))))
      .then((results) => {
        const expired = results.some((r) => r?.reason === 'session_expired');
        const liveBtn = btn?.isConnected ? btn : ctx.root?.querySelector('[data-act="dm-refresh"]');
        if (expired) {
          TCO.Dom?.restoreButtonState?.(liveBtn);
          ctx.toast?.(tr.toasts.sessionExpired);
        } else {
          TCO.Dom?.flashButtonState?.(liveBtn, tr.feedback.synced, { variant: 'success', duration: 1600 });
          ctx.toast?.(tr.toasts.synced);
        }
      })
      .finally(() => {
        store.dmBusy = false;
        renderParts(ctx, ['folders', 'list', 'reading', 'status']);
      });
  }

  function filteredThreads(store) {
    let list = getStoreThreads(store).slice();
    const q = String(store.searchQuery || '').trim().toLowerCase();
    if (q) {
      list = list.filter((t) => `${t.name || ''} ${t.preview || ''}`.toLowerCase().includes(q));
    }
    list.sort((a, b) => (Number(b?.lastActivityAt || 0) - Number(a?.lastActivityAt || 0)) || String(a?.id || '').localeCompare(String(b?.id || '')));
    return list;
  }

  const DmViewModule = {
    id: 'dm',

    ingest(snap, ctx) {
      ensureDmSliceSubscription(ctx);
      const store = ctx.store;
      const dm = snap?.dm || {};
      store.dmBusy = false;
      store.dmLoadingOlder = false;

      let listDirty = snap.pageType !== store.lastPageType;
      let readingDirty = false;
      const prevActiveTid = store.dmActiveThreadId;
      const tid = dm.activeChat?.threadId || dm.activeThreadId || '';
      const preferPrepend = Date.now() < store.dmOlderWindowUntil;
      const messagesByThreadId = dm.activeChat && tid
        ? { [tid]: dm.activeChat.messages || [] }
        : undefined;

      if (typeof store.upsertDmData === 'function') {
        const prevThreads = getStoreThreads(store);
        const prevMsgs = tid ? getStoreMessages(store, tid) : [];
        const res = store.upsertDmData({
          threads: dm.threads?.length ? dm.threads : undefined,
          messagesByThreadId,
          activeThreadId: dm.activeThreadId || undefined,
          preferPrepend
        });
        const nextThreads = getStoreThreads(store);
        if (res?.changed && safeStringify(prevThreads) !== safeStringify(nextThreads)) {
          listDirty = true;
        }
        if (dm.activeThreadId && dm.activeThreadId !== prevActiveTid) {
          listDirty = true;
          readingDirty = true;
        }
        if (dm.activeChat && tid) {
          const merged = getStoreMessages(store, tid);
          const nextChat = { ...dm.activeChat, messages: merged };
          if (safeStringify(store.dmChat) !== safeStringify(nextChat) || merged.length !== prevMsgs.length) {
            store.dmChat = nextChat;
            store.dmMessages = merged;
            store.dmPartner = nextChat.partnerName || '';
            store.dmLastMsgCount = merged.length;
            readingDirty = true;
          }
        }
      } else {
        if (dm.threads?.length) {
          if (safeStringify(store.dmThreads) !== safeStringify(dm.threads)) {
            store.dmThreads = dm.threads;
            listDirty = true;
          }
        }
        if (dm.activeThreadId && dm.activeThreadId !== store.dmActiveThreadId) {
          store.dmActiveThreadId = dm.activeThreadId;
          listDirty = true;
          readingDirty = true;
        }
        if (dm.activeChat) {
          const prev = tid ? (store.dmHistoryByThread.get(tid) || []) : [];
          const merged = TCO.Schema.mergeDmHistory(prev, dm.activeChat.messages || [], preferPrepend);
          if (tid) store.dmHistoryByThread.set(tid, merged);
          const nextChat = { ...dm.activeChat, messages: merged };
          if (safeStringify(store.dmChat) !== safeStringify(nextChat)) {
            store.dmChat = nextChat;
            store.dmMessages = merged;
            store.dmPartner = nextChat.partnerName || '';
            store.dmLastMsgCount = merged.length;
            readingDirty = true;
          }
        }
      }

      return { listDirty, readingDirty };
    },

    getStatusSummary(ctx) {
      if (!TCO.isBetaActive?.(ctx.store.config)) {
        return { items: 0, unread: 0, updating: false };
      }
      const threads = getStoreThreads(ctx.store);
      return {
        items: threads.length,
        unread: threads.filter((t) => t.unread).length,
        updating: Boolean(ctx.store.dmBusy || ctx.store.dmLoadingOlder)
      };
    },

    renderList(ctx, el) {
      ensureDmSliceSubscription(ctx);
      const store = ctx.store;
      const { head, scroll } = resolveListNodes(ctx, el);
      const tr = store.t();
      const ls = tr.list;
      const esc = TCO.escapeHtml;
      const betaEnabled = Boolean(TCO.isBetaActive?.(store.config));

      if (head) {
        TCO.Dom.setHtml(head, `
          <div class="tco-list-title-row">
            <span class="tco-list-title">${esc(tr.folders.dm)}</span>
            <span class="tco-beta-badge">${esc(tr.betaBadge)}</span>
          </div>
          <div class="tco-list-tools">
            ${betaEnabled ? `<button type="button" class="tco-icon-btn" data-act="dm-refresh" title="${esc(ls.syncBtn)}">${TCO.Icons.get('refresh')}</button>` : ''}
          </div>
        `);
      }

      if (!scroll) return;
      if (!betaEnabled) {
        TCO.Dom.setHtml(scroll, `
          <div class="tco-empty">
            <div>${esc(tr.betaDisabledNotice)}</div>
            <div style="margin-top:12px"><button type="button" class="tco-btn tco-btn-primary" data-act="enable-beta">${esc(tr.betaEnableBtn)}</button></div>
          </div>
        `);
        return;
      }
      const list = filteredThreads(store);
      if (!list.length) {
        if (!store.dmBusy && !dmAutoFetchAttempted && typeof TCO.DmAdapter?.fetchDmInbox === 'function') {
          dmAutoFetchAttempted = true;
          store.dmBusy = true;
          Promise.resolve(TCO.DmAdapter.fetchDmInbox())
            .catch(() => {})
            .finally(() => {
              store.dmBusy = false;
              renderParts(ctx, ['rail', 'folders', 'list', 'status']);
            });
        }
        TCO.Dom.setHtml(scroll, `
          <div class="tco-empty">
            <div>${store.dmBusy ? ls.loadingDm : ls.emptyDm}</div>
            <div style="margin-top:8px;font-size:12px">${ls.dmHint}</div>
            <div style="margin-top:12px"><button type="button" class="tco-btn" data-act="dm-refresh">${ls.refreshDm}</button></div>
          </div>
        `);
        return;
      }

      TCO.Dom.patchKeyedChildren(scroll, list.map((t) => ({
        key: `dm:${t.id}`,
        html: `
          <div class="tco-row ${t.unread ? 'unread' : ''} ${t.id === store.dmActiveThreadId ? 'selected' : ''}" data-act="dm-open" data-tid="${esc(t.id)}">
            <div class="tco-row-main">
              <div class="tco-row-top">
                <span class="tco-row-sender">${esc(t.name)}</span>
                <span class="tco-row-time">${esc(t.timeLabel)}</span>
              </div>
              <div class="tco-row-mid"><span class="tco-row-subject">${ls.dmSub}</span></div>
              <div class="tco-row-preview">${esc(t.preview || ls.dmClick)}</div>
            </div>
          </div>
        `
      })));
    },

    renderReading(ctx, pane) {
      if (!pane) return;
      ensureDmSliceSubscription(ctx);
      const store = ctx.store;
      const tr = store.t();
      const esc = TCO.escapeHtml;
      const lang = store.lang();

      if (!TCO.isBetaActive?.(store.config)) {
        const betaFp = `dm:beta-disabled:${lang}`;
        if (lastReadingFp === betaFp && pane.classList.contains('empty') && pane.querySelector('.tco-beta-placeholder')) return;
        lastReadingFp = betaFp;
        ctx.videoMirror?.stop?.();
        pane.classList.add('empty');
        pane.innerHTML = `
          <div class="tco-blank-state tco-beta-placeholder">
            <div class="tco-blank-icon">${TCO.Icons.get('railDm')}</div>
            <div class="tco-blank-title">${esc(tr.folders.dm)} <span class="tco-beta-badge">${esc(tr.betaBadge)}</span></div>
            <div class="tco-blank-sub">${esc(tr.betaDisabledNotice)}</div>
            <button type="button" class="tco-btn tco-btn-primary" data-act="enable-beta">${esc(tr.betaEnableBtn)}</button>
          </div>
        `;
        return;
      }

      if (store.readingOverlay === 'compose' && TCO.FeedView?.renderCompose) {
        lastReadingFp = '';
        TCO.FeedView.renderCompose(ctx, pane);
        return;
      }

      const rd = tr.reading;
      const tid = store.dmActiveThreadId || store.dmChat?.threadId || '';

      if (!tid) {
        if (lastReadingFp === 'dm:empty' && pane.classList.contains('empty')) return;
        lastReadingFp = 'dm:empty';
        ctx.videoMirror?.stop?.();
        pane.classList.add('empty');
        pane.innerHTML = '';
        return;
      }

      const revealKey = `dm:${tid}`;
      const revealed = !store.config.blurMedia || store.revealedIds.has(revealKey);
      const allThreads = getStoreThreads(store);
      const chat = store.dmChat && store.dmChat.threadId === tid ? store.dmChat : null;
      const storeMsgs = getStoreMessages(store, tid);
      const msgs = storeMsgs.length ? storeMsgs : (chat?.messages || []);
      const matchedThread = allThreads.find((t) => t.id === tid) || null;
      const chatPartnerName = String(chat?.partnerName || '').trim();
      const matchedName = String(matchedThread?.name || '').trim();
      const partner = (
        (!chatPartnerName || isFallbackThreadName(chatPartnerName) || /^Direct Message$/i.test(chatPartnerName)) &&
        matchedName &&
        !isFallbackThreadName(matchedName)
      )
        ? matchedName
        : (chatPartnerName || matchedName || 'Direct Message');
      const partnerHandle = chat?.partnerUsername || matchedThread?.partnerUsername || '';
      const selfLabel = (store.config.displayName || '').trim() || (lang === 'zh-Hant' ? '我' : 'You');
      const canReply = Boolean(chat?.canReply);
      const hasDmMedia = msgs.some((m) =>
        (m.media || []).some((x) => x && x.type !== 'audio') ||
        (m.sharedPosts || []).some((s) => s.thumb) ||
        (m.hasMedia && (!m.media || !m.media.length))
      );
      const pageInfo = typeof store.getDmPageInfo === 'function' ? store.getDmPageInfo(tid) : null;
      const isOlderLoading = Boolean(pageInfo?.loadingOlder || store.dmLoadingOlder);
      const olderBarHtml = buildOlderBarHtml(rd, pageInfo, isOlderLoading);

      const fp = [
        lang, tid, partner, partnerHandle, selfLabel, canReply, revealed, store.config.hoverPeek,
        store.dmBusy, isOlderLoading, String(pageInfo?.hasMore), Boolean(pageInfo?.exhausted), store.dmUnsendingId || '',
        msgs.map((m) => {
          const replyKey = m.replyTo ? `${m.replyTo.id || ''}:${(m.replyTo.text || '').length}` : '';
          const reactKey = (m.reactions || []).map((r) => `${r.emoji}${r.count}${r.viewerReacted ? '*' : ''}`).join(',');
          return `${m.id}:${m.isSelf}:${m.text.length}:${m.media.length}:${m.sharedPosts.length}:${m.isUnavailable ? 1 : 0}:${replyKey}:${reactKey}`;
        }).join('|')
      ].join('§');
      const existing = pane.querySelector('.tco-dm-view');
      if (lastReadingFp === fp && existing && existing.dataset.tid === tid) return;
      lastReadingFp = fp;
      pane.classList.remove('empty');

      const buildMsgItems = () => {
        if (!msgs.length) return [];
        const blurCls = revealed ? '' : `blurred ${store.config.hoverPeek ? 'peek' : ''}`;
        return msgs.map((m) => {
          if (m.kind === 'divider') {
            return {
              key: `msg:${m.id}`,
              html: `<div class="tco-dm-divider"><span>${esc(m.text)}</span></div>`
            };
          }
          const who = m.isSelf ? selfLabel : partner;
          const shared = (m.sharedPosts || []).map((sp) => `
            <a class="tco-link-card" href="${esc(sp.url)}" target="_blank" rel="noopener noreferrer">
              ${sp.thumb ? `<div class="tco-link-thumb ${blurCls}"><img src="${esc(sp.thumb)}" alt="" loading="lazy" /></div>` : ''}
              <div class="tco-link-info">
                <div class="tco-link-domain">@${esc(sp.author)} · Threads</div>
                <div class="tco-link-title">${esc(sp.text || rd.sharedPost)}</div>
              </div>
            </a>
          `).join('');

          const isUnavailable = Boolean(m.isUnavailable || m.text === 'This message is unavailable.');
          const canReplyMsg = Boolean(!isUnavailable && !String(m.id || '').startsWith('opt-'));
          const replyBtnHtml = canReplyMsg
            ? `<button type="button" class="tco-dm-reply-btn" data-act="dm-reply-arm" data-mid="${esc(m.id)}" title="${esc(rd.replyAction || 'Reply')}">${TCO.Icons.get('reply')}</button>`
            : '';

          const isArmed = store.dmUnsendingId === m.id;
          const canUnsend = Boolean(m.isSelf && !String(m.id || '').startsWith('opt-'));
          const unsendHtml = canUnsend
            ? (isArmed
                ? `
                  <span class="tco-dm-unsend-confirm-wrap">
                    <button type="button" class="tco-unsend-btn confirm" data-act="dm-unsend-confirm" data-mid="${esc(m.id)}">${rd.confirmUnsend}</button>
                    <button type="button" class="tco-unsend-btn" data-act="dm-unsend-cancel" data-mid="${esc(m.id)}" title="${rd.close}">✕</button>
                  </span>
                `
                : `<button type="button" class="tco-unsend-btn" data-act="dm-unsend-arm" data-mid="${esc(m.id)}">${rd.unsend}</button>`)
            : '';
          const actionsHtml = (replyBtnHtml || unsendHtml)
            ? `<span class="tco-dm-msg-actions">${replyBtnHtml}${unsendHtml}</span>`
            : '';

          const audioMedia = (m.media || []).filter((x) => x && x.type === 'audio' && x.url);
          const otherMedia = (m.media || []).filter((x) => x && x.type !== 'audio');
          const audioMarkup = audioMedia.map((a) => `
            <div class="tco-dm-audio-wrap">
              <audio class="tco-dm-audio" controls preload="metadata" src="${esc(a.url)}"></audio>
            </div>
          `).join('');
          const mediaMarkup = TCO.FeedView?.renderMediaHtml
            ? TCO.FeedView.renderMediaHtml(otherMedia, m.id, revealed, revealKey, store)
            : '';

          const hasRichContent = Boolean((m.media && m.media.length) || (m.sharedPosts && m.sharedPosts.length));
          const bodyHtml = isUnavailable && !hasRichContent
            ? `<div class="tco-dm-unavailable">${TCO.Icons?.get?.('info') || ''}<span>${esc(m.text || 'This message is unavailable.')}</span></div>`
            : (m.text ? `<div class="tco-dm-text">${TCO.linkify(m.text)}</div>` : '');

          let replyRefHtml = '';
          if (m.replyTo) {
            const replySender = m.replyTo.isSelf ? selfLabel : (m.replyTo.senderName || partner);
            const replySnippet = m.replyTo.text || (m.replyTo.hasMedia ? '[Media]' : '');
            replyRefHtml = `
              <button type="button" class="tco-dm-reply-ref" data-act="dm-jump-msg" data-mid="${esc(m.replyTo.id || '')}">
                <span class="tco-dm-reply-ref-head">${TCO.Icons?.get?.('reply') || '↩'}<span>${esc(replySender)}</span></span>
                <span class="tco-dm-reply-ref-text">${esc(replySnippet)}</span>
              </button>
            `;
          }

          let reactionsHtml = '';
          if (Array.isArray(m.reactions) && m.reactions.length) {
            const pills = m.reactions.map((r) => `
              <span class="tco-dm-reaction-pill${r.viewerReacted ? ' is-self' : ''}" title="${esc((r.senderNames || []).join(', '))}">
                <span class="tco-dm-reaction-emoji">${esc(r.emoji)}</span>
                ${r.count > 1 ? `<span class="tco-dm-reaction-count">${r.count}</span>` : ''}
              </span>
            `).join('');
            reactionsHtml = `<div class="tco-dm-reactions">${pills}</div>`;
          }

          return {
            key: `msg:${m.id}`,
            html: `
              <div class="tco-dm-msg ${m.isSelf ? 'self' : 'other'}${isUnavailable ? ' is-unavailable' : ''}" data-mid="${esc(m.id)}">
                <div class="tco-dm-msg-head">
                  <span class="tco-dm-sender">${esc(who)}</span>
                  ${actionsHtml}
                </div>
                ${replyRefHtml}
                ${bodyHtml}
                ${audioMarkup}
                ${mediaMarkup}
                ${shared}
                ${reactionsHtml}
              </div>
            `
          };
        });
      };

      const bannerHtml = hasDmMedia ? `
        <div class="tco-info-bar">
          <div class="tco-info-left">${TCO.Icons.get('info')}<span>${revealed ? rd.dmMediaShown : rd.dmMediaBlocked}</span></div>
          <div class="tco-info-btns">
            <button type="button" class="tco-btn" data-act="reveal" data-key="${esc(revealKey)}">${revealed ? rd.hideMedia : rd.showMedia}</button>
          </div>
        </div>
      ` : '';

      const msgItems = buildMsgItems();
      const emptyMarkup = `<div class="tco-empty">${store.dmBusy ? rd.dmLoading : rd.dmEmpty}</div>`;
      const patchListNode = (listEl) => {
        if (!listEl) return;
        if (msgs.length > 0 && typeof TCO.Dom?.patchKeyedChildren === 'function') {
          TCO.Dom.patchKeyedChildren(listEl, msgItems);
        } else if (msgs.length > 0) {
          TCO.Dom.setHtml(listEl, msgItems.map((it) => it.html).join(''));
        } else {
          TCO.Dom.setHtml(listEl, emptyMarkup);
        }
      };

      if (existing && existing.dataset.tid === tid) {
        const scroller = existing.querySelector('.tco-dm-scroll');
        const nearBottom = scroller ? (scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight) < 110 : true;
        const prevTop = scroller ? scroller.scrollTop : 0;
        const prevH = scroller ? scroller.scrollHeight : 0;
        let anchorId = '';
        let anchorOffset = 0;
        if (scroller) {
          for (const msgEl of scroller.querySelectorAll('.tco-dm-msg[data-mid]')) {
            if (msgEl.offsetTop + msgEl.offsetHeight > prevTop + 2) {
              anchorId = msgEl.dataset?.mid || '';
              anchorOffset = msgEl.offsetTop - prevTop;
              break;
            }
          }
        }
        const firstOldMsgId = existing.querySelector('.tco-dm-msg[data-mid]')?.dataset?.mid || '';
        const firstNewMsgId = String(msgs[0]?.id || '');
        const headChanged = Boolean(firstOldMsgId && firstNewMsgId && firstOldMsgId !== firstNewMsgId);
        const mediaToggle = dmMediaToggleLock;
        dmMediaToggleLock = false;
        const savedMediaHeights = scroller ? captureDmMediaHeights(scroller) : null;
        const prepending = !mediaToggle && (Date.now() < store.dmOlderWindowUntil || headChanged);
        const pinBottom = !mediaToggle && Date.now() < dmPinToBottomUntil;
        const shouldStickBottom = pinBottom || (nearBottom && !prepending);

        let detached = false;
        if (ctx.videoMirror?.isActive?.()) {
          if (revealed) detached = Boolean(ctx.videoMirror.detach());
          else ctx.videoMirror.stop();
        }

        const subj = existing.querySelector('.tco-subject-text');
        if (subj) subj.textContent = rd.dmTitle(partner);
        dmSuppressScrollPull = true;
        TCO.Dom.setHtml(existing.querySelector('.tco-dm-banner'), bannerHtml);
        const olderSlot = existing.querySelector('.tco-dm-older-slot');
        if (olderSlot) TCO.Dom.setHtml(olderSlot, olderBarHtml);
        const listEl = existing.querySelector('.tco-dm-list');
        patchListNode(listEl);
        if (savedMediaHeights?.size) {
          applyDmMediaHeights(listEl, savedMediaHeights);
        }
        syncComposerExtras(ctx, existing, tid, canReply);

        if (detached) ctx.videoMirror?.reattach?.(existing);

        const computeLockedTop = () => {
          if (!scroller) return 0;
          if (shouldStickBottom) return scroller.scrollHeight;
          if (prepending && anchorId && !mediaToggle) {
            const anchoredEl = Array.from(scroller.querySelectorAll('.tco-dm-msg[data-mid]')).find((n) => n.dataset?.mid === anchorId);
            if (anchoredEl) {
              return Math.max(0, anchoredEl.offsetTop - anchorOffset);
            }
          }
          const dh = scroller.scrollHeight - prevH;
          if (prepending && dh > 0) return Math.max(0, prevTop + dh);
          return Math.max(0, prevTop);
        };

        if (scroller) {
          scroller.scrollTop = computeLockedTop();
        }
        const finalizeScroll = () => {
          try {
            if (scroller && document.contains(scroller)) {
              scroller.scrollTop = computeLockedTop();
            }
          } finally {
            dmSuppressScrollPull = false;
          }
        };
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(finalizeScroll);
        } else {
          setTimeout(finalizeScroll, 0);
        }
        if (pinBottom) {
          setTimeout(() => {
            if (Date.now() < dmPinToBottomUntil && scroller && document.contains(scroller)) {
              scroller.scrollTop = scroller.scrollHeight;
            }
          }, 120);
        }
        return;
      }

      disconnectTopObserver();
      dmAutoLoadReadyTid = '';
      ctx.videoMirror?.stop?.();
      const draft = store.dmDraftByThread.get(tid) || '';
      pane.innerHTML = `
        <div class="tco-card tco-dm-view" data-tid="${esc(tid)}">
          <div class="tco-subject-bar">
            <div class="tco-subject-line" style="justify-content:space-between">
              <div style="display:flex;align-items:center;gap:10px;min-width:0">
                <span class="tco-subject-text">${esc(rd.dmTitle(partner))}</span>
                ${partnerHandle ? `<span class="tco-sender-email">&lt;${esc(partnerHandle)}@threads.mail&gt;</span>` : ''}
              </div>
              <div style="display:flex;align-items:center;gap:6px;flex-shrink:0">
                <button type="button" class="tco-btn" data-act="dm-refresh">${rd.sync}</button>
                <button type="button" class="tco-pill-btn" data-act="close-reading" title="${rd.close}">${TCO.Icons.get('close')}</button>
              </div>
            </div>
          </div>
          <div class="tco-dm-banner">${bannerHtml}</div>
          <div class="tco-reading-scroll tco-dm-scroll">
            <div class="tco-dm-top-sentinel" aria-hidden="true"></div>
            <div class="tco-dm-older-slot">${olderBarHtml}</div>
            <div class="tco-dm-list"></div>
          </div>
          <div class="tco-dm-reply-slot"></div>
          <div class="tco-dm-files-slot"></div>
          <div class="tco-dm-composer">
            <button type="button" class="tco-pill-btn tco-dm-attach-btn" data-act="dm-attach-pick" title="${esc(rd.dmAttachImage || rd.attachImages || 'Attach image')}">${TCO.Icons.get('clip')}</button>
            <input type="file" class="tco-dm-file-input" accept="image/*" multiple />
            <textarea id="tco-dm-input" class="tco-dm-input" rows="2" placeholder="${rd.dmReplyPh}">${esc(draft)}</textarea>
            <button type="button" id="tco-dm-send" class="tco-dm-send" data-act="dm-send" ${canReply ? '' : 'disabled'}>${rd.send}</button>
          </div>
        </div>
      `;
      patchListNode(pane.querySelector('.tco-dm-list'));
      const viewEl = pane.querySelector('.tco-dm-view');
      syncComposerExtras(ctx, viewEl, tid, canReply);

      const scroller = pane.querySelector('.tco-dm-scroll');
      if (scroller) {
        dmSuppressScrollPull = true;
        scroller.scrollTop = scroller.scrollHeight;
        const enableAutoAfterBottom = () => {
          if (scroller && document.contains(scroller) && store.dmActiveThreadId === tid) {
            scroller.scrollTop = scroller.scrollHeight;
          }
          setTimeout(() => {
            dmSuppressScrollPull = false;
            if (scroller && document.contains(scroller) && store.dmActiveThreadId === tid) {
              dmAutoLoadReadyTid = tid;
              attachTopObserver(ctx, scroller, tid);
            }
          }, 80);
        };
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(enableAutoAfterBottom);
        } else {
          enableAutoAfterBottom();
        }
      }

      const input = pane.querySelector('#tco-dm-input');
      const fileInput = pane.querySelector('.tco-dm-file-input');
      if (fileInput) {
        fileInput.addEventListener('change', (e) => {
          const activeTid = store.dmActiveThreadId || viewEl?.dataset?.tid || '';
          if (e.target.files?.length) {
            addPendingImageFiles(ctx, viewEl, activeTid, e.target.files);
          }
          e.target.value = '';
        });
      }
      if (viewEl) {
        viewEl.addEventListener('dragover', (e) => {
          const types = e.dataTransfer?.types ? Array.from(e.dataTransfer.types) : [];
          if (!types.includes('Files')) return;
          e.preventDefault();
          viewEl.classList.add('is-drop-target');
        });
        viewEl.addEventListener('dragleave', (e) => {
          if (e.relatedTarget && viewEl.contains(e.relatedTarget)) return;
          viewEl.classList.remove('is-drop-target');
        });
        viewEl.addEventListener('drop', (e) => {
          viewEl.classList.remove('is-drop-target');
          const files = e.dataTransfer?.files;
          if (!files || !files.length) return;
          const imgs = Array.from(files).filter((f) => f && /^image\//i.test(f.type || ''));
          if (!imgs.length) return;
          e.preventDefault();
          const activeTid = store.dmActiveThreadId || viewEl?.dataset?.tid || '';
          addPendingImageFiles(ctx, viewEl, activeTid, imgs);
        });
      }
      if (input) {
        input.addEventListener('input', (e) => {
          const activeTid = store.dmActiveThreadId || viewEl?.dataset?.tid || '';
          if (activeTid) {
            store.dmDraftByThread.set(activeTid, e.target.value);
          }
          syncComposerExtras(ctx, viewEl, activeTid);
        });
        input.addEventListener('paste', (e) => {
          const items = e.clipboardData?.items ? Array.from(e.clipboardData.items) : [];
          const imgs = items
            .filter((it) => it && /^image\//i.test(it.type || ''))
            .map((it) => it.getAsFile?.())
            .filter(Boolean);
          if (!imgs.length) return;
          e.preventDefault();
          const activeTid = store.dmActiveThreadId || viewEl?.dataset?.tid || '';
          addPendingImageFiles(ctx, viewEl, activeTid, imgs);
        });
        input.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !e.repeat) {
            e.preventDefault();
            e.stopPropagation();
            if (!store.dmSending) sendActiveDm(ctx);
          } else if (e.key === 'Escape') {
            const activeTid = store.dmActiveThreadId || viewEl?.dataset?.tid || '';
            if (activeTid && dmReplyTargetByThread.has(activeTid)) {
              e.preventDefault();
              e.stopPropagation();
              clearReplyTarget(activeTid);
              syncComposerExtras(ctx, viewEl, activeTid);
            }
          }
        });
      }
    },

    onKeydown(e, ctx) {
      const store = ctx.store;
      if (e.key === 'ArrowDown' || e.key === 'j' || e.key === 'ArrowUp' || e.key === 'k') {
        const list = filteredThreads(store);
        if (!list.length) return false;
        e.preventDefault();
        const delta = (e.key === 'ArrowDown' || e.key === 'j') ? 1 : -1;
        const idx = list.findIndex((t) => t.id === store.dmActiveThreadId);
        const next = idx < 0 ? 0 : Math.max(0, Math.min(list.length - 1, idx + delta));
        openDmThread(ctx, list[next].id);
        return true;
      }
      const activeDmTid = store.dmActiveThreadId || store.dmChat?.threadId || '';
      const activeDmMsgs = getStoreMessages(store, activeDmTid);
      if (e.key === ' ' && (activeDmMsgs.length || store.dmChat)) {
        const msgsToCheck = activeDmMsgs.length ? activeDmMsgs : (store.dmChat?.messages || []);
        const hasDmVisual = msgsToCheck.some(
          (m) => m.hasMedia || (m.sharedPosts || []).some((s) => s.thumb)
        );
        if (hasDmVisual) {
          e.preventDefault();
          const key = `dm:${activeDmTid}`;
          if (store.revealedIds.has(key)) store.revealedIds.delete(key);
          else store.revealedIds.add(key);
          dmPinToBottomUntil = 0;
          dmMediaToggleLock = true;
          try {
            renderParts(ctx, ['reading']);
          } finally {
            dmMediaToggleLock = false;
          }
          return true;
        }
      }
      return false;
    },

    onLeave(ctx) {
      clearTimeout(unsendTimer);
      unsendTimer = null;
      clearDmSliceFlush();
      disconnectTopObserver();
      dmAutoLoadReadyTid = '';
      dmAutoFetchAttempted = false;
      dmPinToBottomUntil = 0;
      dmSuppressScrollPull = false;
      dmMediaToggleLock = false;
      ctx.store.dmUnsendingId = null;
      clearAllReplyTargets();
      clearAllPendingFiles();
      lastReadingFp = '';
      ctx.videoMirror?.stop?.();
    },

    actions: {
      'dm-open'(ctx, el) {
        openDmThread(ctx, el.dataset.tid);
      },

      'dm-jump-msg'(ctx, el) {
        const mid = el.dataset.mid;
        if (!mid) return;
        const scroller = ctx.root?.querySelector('.tco-dm-scroll');
        if (!scroller) return;
        const target = Array.from(scroller.querySelectorAll('.tco-dm-msg[data-mid]')).find((n) => n.dataset?.mid === mid);
        if (!target) return;
        try {
          target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        } catch (_) {
          try { target.scrollIntoView(); } catch (__) {}
        }
        clearTimeout(target.__tcoHighlightTimer);
        target.classList.add('is-highlight');
        target.__tcoHighlightTimer = setTimeout(() => {
          target.classList.remove('is-highlight');
          target.__tcoHighlightTimer = null;
        }, 1400);
      },

      'select-dm'(ctx, el) {
        openDmThread(ctx, el.dataset.tid);
      },

      'dm-load-older'(ctx) {
        pullOlderDm(ctx, { trigger: 'manual' });
      },

      'dm-older'(ctx) {
        pullOlderDm(ctx, { trigger: 'manual' });
      },

      'dm-send'(ctx, el) {
        sendActiveDm(ctx, el);
      },

      'dm-reply-arm'(ctx, el) {
        const mid = el.dataset.mid;
        const tid = ctx.store.dmActiveThreadId || ctx.store.dmChat?.threadId || '';
        if (!mid || !tid) return;
        const msgs = getStoreMessages(ctx.store, tid);
        const msg = (msgs.length ? msgs : (ctx.store.dmChat?.messages || [])).find((m) => m.id === mid);
        if (!msg) return;
        const tr = ctx.store.t();
        const selfLabel = (ctx.store.config.displayName || '').trim() || tr.reading.you;
        const thread = getStoreThreads(ctx.store).find((t) => t.id === tid) || null;
        const partner = ctx.store.dmChat?.partnerName || thread?.name || tr.list.dmSub;
        dmReplyTargetByThread.set(tid, {
          id: msg.id,
          isSelf: Boolean(msg.isSelf),
          senderName: msg.isSelf ? selfLabel : (msg.senderName || partner),
          text: msg.text || msg.sharedPosts?.[0]?.text || (msg.hasMedia ? '[Media]' : (msg.sharedPosts?.length ? '[Shared Post]' : '')),
          hasMedia: Boolean(!msg.text && msg.hasMedia),
          hasSharedPost: Boolean(!msg.text && !msg.hasMedia && msg.sharedPosts?.length)
        });
        const viewEl = ctx.root?.querySelector('.tco-dm-view');
        syncComposerExtras(ctx, viewEl, tid);
        const input = viewEl?.querySelector('#tco-dm-input');
        if (input) {
          try { input.focus({ preventScroll: true }); } catch (_) { input.focus(); }
        }
      },

      'dm-reply-cancel'(ctx) {
        const viewEl = ctx.root?.querySelector('.tco-dm-view');
        const tid = ctx.store.dmActiveThreadId || viewEl?.dataset?.tid || '';
        clearReplyTarget(tid);
        syncComposerExtras(ctx, viewEl, tid);
      },

      'dm-attach-pick'(ctx) {
        const fileInput = ctx.root?.querySelector('.tco-dm-view .tco-dm-file-input');
        if (fileInput) fileInput.click();
      },

      'dm-attach-rm'(ctx, el) {
        const fid = el.dataset.fid;
        const viewEl = ctx.root?.querySelector('.tco-dm-view');
        const tid = ctx.store.dmActiveThreadId || viewEl?.dataset?.tid || '';
        if (!fid || !tid) return;
        const list = dmPendingFilesByThread.get(tid) || [];
        const removed = list.find((item) => item.id === fid);
        if (removed?.url && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
          try { URL.revokeObjectURL(removed.url); } catch (_) {}
        }
        const next = list.filter((item) => item.id !== fid);
        if (next.length) dmPendingFilesByThread.set(tid, next);
        else dmPendingFilesByThread.delete(tid);
        syncComposerExtras(ctx, viewEl, tid);
      },

      'dm-unsend-arm'(ctx, el) {
        armUnsend(ctx, el.dataset.mid);
      },

      'dm-unsend-confirm'(ctx, el) {
        confirmUnsend(ctx, el.dataset.mid);
      },

      'dm-unsend-cancel'(ctx) {
        cancelUnsend(ctx);
      },

      'dm-unsend'(ctx, el) {
        const mid = el.dataset.mid;
        if (!mid) return;
        if (ctx.store.dmUnsendingId !== mid) armUnsend(ctx, mid);
        else confirmUnsend(ctx, mid);
      },

      'dm-refresh'(ctx, el) {
        refreshDm(ctx, el);
      },

      'close-reading'(ctx) {
        const store = ctx.store;
        const closingTid = store.dmActiveThreadId || store.dmChat?.threadId || '';
        disconnectTopObserver();
        dmAutoLoadReadyTid = '';
        clearReplyTarget(closingTid);
        clearPendingFiles(closingTid);
        store.dmActiveThreadId = null;
        store.dmChat = null;
        store.dmMessages = [];
        store.dmPartner = null;
        store.dmUnsendingId = null;
        clearTimeout(unsendTimer);
        unsendTimer = null;
        lastReadingFp = '';
        ctx.videoMirror?.stop?.();
        renderParts(ctx, ['list', 'reading', 'status']);
      },

      reveal(ctx, el, e) {
        e?.preventDefault?.();
        e?.stopPropagation?.();
        const key = el.dataset.key;
        if (!key) return;
        if (ctx.store.revealedIds.has(key)) ctx.store.revealedIds.delete(key);
        else ctx.store.revealedIds.add(key);
        dmPinToBottomUntil = 0;
        dmMediaToggleLock = true;
        try {
          renderParts(ctx, ['reading']);
        } finally {
          dmMediaToggleLock = false;
        }
      },

      lightbox(ctx, el) {
        const id = el.dataset.id;
        const idx = Number(el.dataset.idx || 0);
        const tid = ctx.store.dmActiveThreadId || ctx.store.dmChat?.threadId || '';
        const msgs = getStoreMessages(ctx.store, tid);
        const msg = (msgs.length ? msgs : (ctx.store.dmChat?.messages || [])).find((m) => m.id === id);
        const imgs = (msg?.media || []).filter((m) => m.type === 'image');
        if (imgs.length) ctx.openLightbox?.(imgs, idx);
      }
    }
  };

  TCO.ViewRegistry.register(DmViewModule);

  TCO.DmView = {
    module: DmViewModule,
    resetReadingCache() {
      lastReadingFp = '';
    }
  };
})();

} catch (__tcoModErr) {
  try { window.__tcoDiag && window.__tcoDiag.report("app/views/dm-view.js", __tcoModErr); } catch (__tcoE) {}
}

/* ===== app/views/sidebar-view.js ===== */
try {
(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});

  let lastReadingFp = '';

  function safeStringify(val) {
    try {
      return JSON.stringify(val);
    } catch (_) {
      return '';
    }
  }

  function renderParts(ctx, parts) {
    if (typeof ctx.render === 'function') {
      ctx.render(parts);
      return;
    }
    ctx.renderAll?.();
  }

  function resolveListNodes(ctx, el) {
    const pane = el?.classList?.contains('tco-list-pane') ? el : el?.closest?.('.tco-list-pane');
    const head = ctx.listHead || pane?.querySelector('#tco-list-head') || ctx.root?.querySelector('#tco-list-head');
    const scroll = el?.id === 'tco-list-scroll'
      ? el
      : (pane?.querySelector('#tco-list-scroll') || ctx.root?.querySelector('#tco-list-scroll') || el);
    return { head, scroll };
  }

  function currentItems(store) {
    const raw = store.folder === 'trending' ? (store.sidebarTrending || []) : (store.sidebarSuggested || []);
    const q = String(store.searchQuery || '').trim().toLowerCase();
    if (!q) return raw;
    return raw.filter((it) =>
      `${it.title || ''} ${it.summary || ''} ${it.username || ''} ${it.displayName || ''} ${it.bio || ''}`
        .toLowerCase()
        .includes(q)
    );
  }

  function openSelectedSidebar(ctx) {
    const store = ctx.store;
    const list = store.folder === 'trending' ? store.sidebarTrending : store.sidebarSuggested;
    const item = (list || []).find((i) => i.id === store.selectedSidebarId);
    if (!item || !TCO.Extractor?.openSidebarEntry?.(item.id)) return;

    store.rail = 'mail';
    store.folder = 'for_you';
    store.activeFeedKind = 'for_you';
    store.readingOverlay = null;
    if (item.kind === 'suggested') {
      store.topicScope = null;
      store.authorScope = item.username || '';
    } else {
      store.authorScope = '';
      store.topicScope = {
        label: item.title,
        known: new Set(store.getFolderFeedIds('for_you'))
      };
    }
    store.nextNavGen();
    lastReadingFp = '';
    renderParts(ctx, 'all');
    setTimeout(() => TCO.Runtime?.resync?.(), 600);
    setTimeout(() => TCO.Runtime?.resync?.(), 1600);
  }

  function followSelectedSidebar(ctx) {
    const store = ctx.store;
    const item = (store.sidebarSuggested || []).find((i) => i.id === store.selectedSidebarId);
    if (item && TCO.Extractor?.followSidebarEntry?.(item.id)) {
      setTimeout(() => TCO.Runtime?.resync?.(), 600);
    }
  }

  const SidebarViewModule = {
    id: 'sidebar',

    ingest(snap, ctx) {
      const store = ctx.store;
      let listDirty = false;
      let readingDirty = false;
      const sb = snap?.sidebar;
      if (!sb) return { listDirty, readingDirty };

      if (sb.trending?.length && safeStringify(sb.trending) !== safeStringify(store.sidebarTrending)) {
        store.sidebarTrending = sb.trending;
        listDirty = true;
        if (store.folder === 'trending') readingDirty = true;
      }
      if (sb.suggested?.length && safeStringify(sb.suggested) !== safeStringify(store.sidebarSuggested)) {
        store.sidebarSuggested = sb.suggested;
        listDirty = true;
        if (store.folder === 'suggested') readingDirty = true;
      }
      return { listDirty, readingDirty };
    },

    getStatusSummary(ctx) {
      const items = ctx.store.folder === 'trending'
        ? (ctx.store.sidebarTrending || [])
        : (ctx.store.sidebarSuggested || []);
      return {
        items: items.length,
        unread: 0,
        updating: false
      };
    },

    renderList(ctx, el) {
      const store = ctx.store;
      const { head, scroll } = resolveListNodes(ctx, el);
      const tr = store.t();
      const ls = tr.list;
      const esc = TCO.escapeHtml;
      const desc = TCO.Nav.getFolder(store.folder);
      const title = TCO.Nav.getFolderLabel(desc, store);

      if (head) {
        TCO.Dom.setHtml(head, `
          <div class="tco-list-title-row">
            <span class="tco-list-title">${esc(title)}</span>
          </div>
          <div class="tco-list-tools">
            <button type="button" class="tco-icon-btn" data-act="sync" title="${esc(ls.syncBtn)}">${TCO.Icons.get('refresh')}</button>
          </div>
        `);
      }

      if (!scroll) return;
      const items = currentItems(store);
      if (!items.length) {
        TCO.Dom.setHtml(scroll, `<div class="tco-empty">${ls.emptySidebar}</div>`);
        return;
      }

      TCO.Dom.patchKeyedChildren(scroll, items.map((it) => ({
        key: it.id,
        html: `
          <div class="tco-row ${it.id === store.selectedSidebarId ? 'selected' : ''}" data-act="select-side" data-side-id="${esc(it.id)}">
            <div class="tco-row-main">
              <div class="tco-row-top"><span class="tco-row-sender">${esc(it.kind === 'trending' ? it.title : it.username)}</span></div>
              <div class="tco-row-mid">
                <span class="tco-row-subject">${esc(it.kind === 'trending' ? it.summary : (it.displayName || it.username))}</span>
                <span class="tco-row-time">${esc(it.kind === 'trending' ? it.countLabel : (it.isFollowing ? ls.following : it.followersLabel))}</span>
              </div>
              ${it.bio ? `<div class="tco-row-preview">${esc(it.bio)}</div>` : ''}
            </div>
          </div>
        `
      })));
    },

    renderReading(ctx, pane) {
      if (!pane) return;
      const store = ctx.store;

      if (store.readingOverlay === 'compose' && TCO.FeedView?.renderCompose) {
        lastReadingFp = '';
        TCO.FeedView.renderCompose(ctx, pane);
        return;
      }

      const rd = store.t().reading;
      const esc = TCO.escapeHtml;
      const lang = store.lang();
      const list = store.folder === 'trending' ? store.sidebarTrending : store.sidebarSuggested;
      const item = (list || []).find((i) => i.id === store.selectedSidebarId);
      const fp = item ? `side:${lang}:${safeStringify(item)}` : 'side:empty';

      if (lastReadingFp === fp && (item ? pane.querySelector('.tco-msg-card') : pane.classList.contains('empty'))) return;
      lastReadingFp = fp;
      ctx.videoMirror?.stop?.();

      if (!item) {
        pane.classList.add('empty');
        pane.innerHTML = '';
        return;
      }

      pane.classList.remove('empty');
      const isTopic = item.kind === 'trending';
      pane.innerHTML = `
        <div class="tco-card">
          <div class="tco-subject-bar"><div class="tco-subject-text">${esc(isTopic ? item.title : rd.suggestedSub(item.displayName || item.username))}</div></div>
          <div class="tco-reading-scroll">
            <div class="tco-msg-card">
              <div class="tco-sender-row">
                <div class="tco-sender-left">
                  <div class="tco-avatar" style="background:${isTopic ? '#0f548c' : item.avatarColor}">${esc(isTopic ? '#' : item.avatarLetter)}</div>
                  <div>
                    <div class="tco-sender-name-row">
                      <span class="tco-sender-name">${esc(isTopic ? rd.trendingSender : item.username)}</span>
                      ${isTopic ? '' : `<span class="tco-sender-email">&lt;${esc(item.username)}@threads.mail&gt;</span>`}
                    </div>
                  </div>
                </div>
              </div>
              <div class="tco-body-wrap">
                ${isTopic
                  ? `<p>${esc(item.summary)}</p><p style="color:var(--tco-ink-muted)">${esc(item.countLabel)}</p>`
                  : `<p><strong>${esc(item.displayName || item.username)}</strong> (@${esc(item.username)})</p>${item.bio ? `<p style="white-space:pre-line">${esc(item.bio)}</p>` : ''}${item.followersLabel ? `<p style="color:var(--tco-ink-muted)">${esc(item.followersLabel)}</p>` : ''}`}
                <div style="display:flex;gap:8px;margin-top:14px">
                  <button type="button" class="tco-btn" data-act="sidebar-open">${isTopic ? rd.loadRelated : rd.viewSenderMsgs}</button>
                  ${isTopic ? '' : `<button type="button" class="tco-btn" data-act="sidebar-follow">${item.isFollowing ? rd.followingCheck : rd.addContact}</button>`}
                </div>
              </div>
            </div>
          </div>
        </div>
      `;
    },

    onKeydown(e, ctx) {
      if (e.key !== 'ArrowDown' && e.key !== 'j' && e.key !== 'ArrowUp' && e.key !== 'k') return false;
      const items = currentItems(ctx.store);
      if (!items.length) return false;
      e.preventDefault();
      const delta = (e.key === 'ArrowDown' || e.key === 'j') ? 1 : -1;
      const idx = items.findIndex((i) => i.id === ctx.store.selectedSidebarId);
      const next = idx < 0 ? 0 : Math.max(0, Math.min(items.length - 1, idx + delta));
      ctx.store.selectedSidebarId = items[next].id;
      ctx.store.readingOverlay = null;
      renderParts(ctx, ['list', 'reading']);
      return true;
    },

    onLeave(ctx) {
      lastReadingFp = '';
      ctx.videoMirror?.stop?.();
    },

    actions: {
      'select-side'(ctx, el) {
        ctx.store.selectedSidebarId = el.dataset.sideId || null;
        ctx.store.readingOverlay = null;
        renderParts(ctx, ['list', 'reading']);
      },

      'sidebar-open'(ctx) {
        openSelectedSidebar(ctx);
      },

      'side-open'(ctx) {
        openSelectedSidebar(ctx);
      },

      'sidebar-follow'(ctx) {
        followSelectedSidebar(ctx);
      },

      'side-follow'(ctx) {
        followSelectedSidebar(ctx);
      },

      'close-reading'(ctx) {
        ctx.store.selectedSidebarId = null;
        lastReadingFp = '';
        renderParts(ctx, ['list', 'reading']);
      }
    }
  };

  TCO.ViewRegistry.register(SidebarViewModule);

  TCO.SidebarView = {
    module: SidebarViewModule,
    resetReadingCache() {
      lastReadingFp = '';
    }
  };
})();

} catch (__tcoModErr) {
  try { window.__tcoDiag && window.__tcoDiag.report("app/views/sidebar-view.js", __tcoModErr); } catch (__tcoE) {}
}

/* ===== app/views/contacts-view.js ===== */
try {
(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});

  let lastContactFp = '';
  const contactSliceStores = new WeakSet();
  let contactSliceCtx = null;
  let contactFlushTimer = null;

  function clearContactFlush() {
    if (contactFlushTimer !== null) {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(contactFlushTimer);
      else clearTimeout(contactFlushTimer);
      contactFlushTimer = null;
    }
  }

  function ensureContactsSubscription(ctx) {
    if (!ctx?.store || typeof ctx.store.subscribe !== 'function') return;
    contactSliceCtx = ctx;
    if (contactSliceStores.has(ctx.store)) return;
    contactSliceStores.add(ctx.store);
    const onSlice = (store) => {
      if (contactFlushTimer !== null) return;
      const runFlush = () => {
        contactFlushTimer = null;
        const activeCtx = contactSliceCtx;
        if (!activeCtx?.root || !document.contains(activeCtx.root)) return;
        if (TCO.Nav?.getActiveViewId?.(store) !== 'contacts') return;
        renderParts(activeCtx, ['list', 'reading', 'status']);
      };
      if (typeof requestAnimationFrame === 'function') {
        contactFlushTimer = requestAnimationFrame(runFlush);
      } else {
        contactFlushTimer = setTimeout(runFlush, 16);
      }
    };
    ctx.store.subscribe('contacts', onSlice);
    ctx.store.subscribe('feed', onSlice);
  }

  function renderParts(ctx, parts) {
    if (typeof ctx.render === 'function') {
      ctx.render(parts);
      return;
    }
    ctx.renderAll?.();
  }

  function resolveListNodes(ctx, el) {
    const pane = el?.classList?.contains('tco-list-pane') ? el : el?.closest?.('.tco-list-pane');
    const head = ctx.listHead || pane?.querySelector('#tco-list-head') || ctx.root?.querySelector('#tco-list-head');
    const scroll = el?.id === 'tco-list-scroll'
      ? el
      : (pane?.querySelector('#tco-list-scroll') || ctx.root?.querySelector('#tco-list-scroll') || el);
    return { head, scroll };
  }

  function buildContacts(store) {
    const map = new Map();
    const users = store.entities?.users || {};
    for (const [uname, u] of Object.entries(users)) {
      if (!uname || !u) continue;
      map.set(uname, {
        username: uname,
        fullName: u.fullName || '',
        email: u.email || `${uname}@threads.mail`,
        avatarUrl: u.avatarUrl || '',
        avatarColor: u.avatarColor || TCO.hashColor(uname),
        avatarLetter: u.avatarLetter || (uname[0] || 'U').toUpperCase(),
        count: 0,
        posts: []
      });
    }

    for (const p of store.getAllCachedPosts()) {
      if (!p || store.deletedIds.has(p.id)) continue;
      const username = p.author?.username;
      if (!username) continue;
      let entry = map.get(username);
      if (!entry) {
        entry = {
          username,
          fullName: users[username]?.fullName || '',
          email: p.author.email || `${username}@threads.mail`,
          avatarUrl: p.author.avatarUrl || users[username]?.avatarUrl || '',
          avatarColor: p.author.avatarColor || TCO.hashColor(username),
          avatarLetter: p.author.avatarLetter || (username[0] || 'U').toUpperCase(),
          count: 0,
          posts: []
        };
        map.set(username, entry);
      }
      entry.count += 1;
      entry.posts.push(p);
    }

    let entries = Array.from(map.values()).filter((c) => c.count > 0 || c.fullName || c.avatarUrl);
    const q = String(store.searchQuery || '').trim().toLowerCase();
    if (q) {
      entries = entries.filter((c) => `${c.username} ${c.fullName} ${c.email}`.toLowerCase().includes(q));
    }
    entries.sort((a, b) => (b.count - a.count) || a.username.localeCompare(b.username));
    return entries;
  }

  const ContactsViewModule = {
    id: 'contacts',

    getStatusSummary(ctx) {
      const list = buildContacts(ctx.store);
      return {
        items: list.length,
        unread: 0,
        updating: false
      };
    },

    renderList(ctx, el) {
      ensureContactsSubscription(ctx);
      const store = ctx.store;
      const { head, scroll } = resolveListNodes(ctx, el);
      const tr = store.t();
      const ls = tr.list;
      const esc = TCO.escapeHtml;

      if (head) {
        TCO.Dom.setHtml(head, `
          <div class="tco-list-title-row">
            <span class="tco-list-title">${esc(tr.folders.contacts)}</span>
          </div>
          <div class="tco-list-tools">
            <button type="button" class="tco-icon-btn" data-act="sync" title="${esc(ls.syncBtn)}">${TCO.Icons.get('refresh')}</button>
          </div>
        `);
      }

      if (!scroll) return;
      const entries = buildContacts(store);
      if (!entries.length) {
        TCO.Dom.setHtml(scroll, `<div class="tco-empty">${ls.emptyContacts}</div>`);
        return;
      }

      TCO.Dom.patchKeyedChildren(scroll, entries.map((c) => ({
        key: `contact:${c.username}`,
        html: `
          <div class="tco-row ${c.username === store.selectedContactHandle ? 'selected' : ''}" data-act="select-contact" data-author="${esc(c.username)}">
            <div class="tco-avatar sm" style="background:${c.avatarColor}">${esc(c.avatarLetter)}</div>
            <div class="tco-row-main">
              <div class="tco-row-top">
                <span class="tco-row-sender">${esc(c.username)}</span>
                <span class="tco-row-time">${c.count} ${ls.msgsUnit}</span>
              </div>
              <div class="tco-row-preview">${esc(c.email)}</div>
            </div>
          </div>
        `
      })));
    },

    renderReading(ctx, pane) {
      if (!pane) return;
      ensureContactsSubscription(ctx);
      const store = ctx.store;

      if (store.readingOverlay === 'compose' && TCO.FeedView?.renderCompose) {
        lastContactFp = '';
        TCO.FeedView.renderCompose(ctx, pane);
        return;
      }

      const handle = store.selectedContactHandle;
      const entry = handle ? buildContacts(store).find((c) => c.username === handle) : null;
      const lang = store.lang();
      const fp = entry ? `contact:${lang}:${entry.username}:${entry.count}` : 'contact:empty';

      if (lastContactFp === fp && (entry ? pane.querySelector('.tco-msg-card') : pane.classList.contains('empty'))) return;
      lastContactFp = fp;
      ctx.videoMirror?.stop?.();

      if (!entry) {
        pane.classList.add('empty');
        pane.innerHTML = '';
        return;
      }

      const tr = store.t();
      const rd = tr.reading;
      const ls = tr.list;
      const esc = TCO.escapeHtml;

      const recentHtml = entry.posts.slice(0, 12).map((p) => {
        const subj = TCO.deriveSubject(p, store.config);
        const ts = TCO.formatTimestamp(p.timestamp, lang, p.rawTime);
        return `
          <div class="tco-row" data-act="open-contact-post" data-id="${esc(p.id)}" style="border-radius:4px;margin-top:4px">
            <div class="tco-row-main">
              <div class="tco-row-mid">
                <span class="tco-row-subject">${esc(subj)}</span>
                <span class="tco-row-time">${esc(ts.short)}</span>
              </div>
              <div class="tco-row-preview">${esc(TCO.derivePreview(p, lang))}</div>
            </div>
          </div>
        `;
      }).join('');

      pane.classList.remove('empty');
      pane.innerHTML = `
        <div class="tco-card">
          <div class="tco-subject-bar">
            <div class="tco-subject-line" style="justify-content:space-between">
              <span class="tco-subject-text">${esc(entry.username)}</span>
              <button type="button" class="tco-pill-btn" data-act="close-reading" title="${rd.close}">${TCO.Icons.get('close')}</button>
            </div>
          </div>
          <div class="tco-reading-scroll">
            <div class="tco-msg-card">
              <div class="tco-sender-row">
                <div class="tco-sender-left">
                  <div class="tco-avatar" style="background:${entry.avatarColor}">${esc(entry.avatarLetter)}</div>
                  <div>
                    <div class="tco-sender-name-row">
                      <span class="tco-sender-name">${esc(entry.username)}</span>
                      <span class="tco-sender-email">&lt;${esc(entry.email)}&gt;</span>
                    </div>
                    <div class="tco-recipient-line"><span>${entry.count} ${ls.msgsUnit}</span></div>
                  </div>
                </div>
                <div class="tco-sender-right">
                  <button type="button" class="tco-btn" data-act="filter-author" data-author="${esc(entry.username)}">${rd.viewSenderMsgs}</button>
                </div>
              </div>
              <div class="tco-body-wrap">
                ${recentHtml}
              </div>
            </div>
          </div>
        </div>
      `;
    },

    onKeydown(e, ctx) {
      if (e.key !== 'ArrowDown' && e.key !== 'j' && e.key !== 'ArrowUp' && e.key !== 'k') return false;
      const list = buildContacts(ctx.store);
      if (!list.length) return false;
      e.preventDefault();
      const delta = (e.key === 'ArrowDown' || e.key === 'j') ? 1 : -1;
      const idx = list.findIndex((c) => c.username === ctx.store.selectedContactHandle);
      const next = idx < 0 ? 0 : Math.max(0, Math.min(list.length - 1, idx + delta));
      ctx.store.selectedContactHandle = list[next].username;
      ctx.store.readingOverlay = null;
      renderParts(ctx, ['list', 'reading']);
      return true;
    },

    onLeave(ctx) {
      clearContactFlush();
      lastContactFp = '';
      ctx.videoMirror?.stop?.();
    },

    actions: {
      'select-contact'(ctx, el) {
        const handle = el.dataset.author || null;
        ctx.store.selectedContactHandle = handle;
        ctx.store.readingOverlay = null;
        renderParts(ctx, ['list', 'reading']);
      },

      'open-contact-post'(ctx, el) {
        const id = el.dataset.id;
        if (!id) return;
        const store = ctx.store;
        store.rail = 'mail';
        if (TCO.Nav.getFolder(store.folder)?.viewType !== 'feed') {
          store.folder = 'for_you';
        }
        store.authorScope = '';
        store.readingOverlay = null;
        store.selectedId = id;
        store.readIds.add(id);
        lastContactFp = '';
        renderParts(ctx, 'all');
      },

      'filter-author'(ctx, el) {
        const store = ctx.store;
        const u = el.dataset.author || '';
        store.authorScope = u;
        store.rail = 'mail';
        if (TCO.Nav.getFolder(store.folder)?.viewType !== 'feed') {
          store.folder = 'for_you';
        }
        store.readingOverlay = null;
        lastContactFp = '';
        renderParts(ctx, 'all');
      },

      'close-reading'(ctx) {
        ctx.store.selectedContactHandle = null;
        lastContactFp = '';
        renderParts(ctx, ['list', 'reading']);
      }
    }
  };

  const TodoViewModule = {
    id: 'todo',

    getStatusSummary(ctx) {
      const posts = TCO.Nav.getVisiblePosts(ctx.store, 'todo', { ignoreUiFilters: true });
      const unread = posts.filter((p) => !ctx.store.readIds.has(p.id)).length;
      return {
        items: posts.length,
        unread,
        updating: false
      };
    },

    renderList(ctx, el) {
      ensureContactsSubscription(ctx);
      const store = ctx.store;
      const { head, scroll } = resolveListNodes(ctx, el);
      const tr = store.t();
      TCO.FeedView?.renderListHeader?.(ctx, head, {
        title: tr.folders.flagged,
        hideTabs: true
      });
      const posts = TCO.Nav.getVisiblePosts(store, 'todo');
      TCO.FeedView?.renderPostList?.(ctx, scroll, posts, { allowLoadMore: false });
    },

    renderReading(ctx, pane) {
      TCO.FeedView?.renderPostReading?.(ctx, pane);
    },

    onKeydown(e, ctx) {
      if (e.key === 'ArrowDown' || e.key === 'j') {
        e.preventDefault();
        TCO.FeedView?.stepSelection?.(ctx, 1, 'todo');
        return true;
      }
      if (e.key === 'ArrowUp' || e.key === 'k') {
        e.preventDefault();
        TCO.FeedView?.stepSelection?.(ctx, -1, 'todo');
        return true;
      }
      return TCO.FeedView?.module?.onKeydown?.(e, ctx) || false;
    },

    onLeave(ctx) {
      TCO.FeedView?.resetReadingCache?.();
      ctx.videoMirror?.stop?.();
    },

    actions: {
      'select-mail'(ctx, el) {
        TCO.FeedView?.selectPost?.(ctx, el.dataset.id, { keepRail: true });
      },

      'close-reading'(ctx) {
        ctx.store.selectedId = null;
        TCO.FeedView?.resetReadingCache?.();
        renderParts(ctx, ['ribbon', 'list', 'reading', 'status']);
      }
    }
  };

  TCO.ViewRegistry.register(ContactsViewModule);
  TCO.ViewRegistry.register(TodoViewModule);

  TCO.ContactsView = {
    contacts: ContactsViewModule,
    todo: TodoViewModule,
    resetReadingCache() {
      lastContactFp = '';
    }
  };
})();

} catch (__tcoModErr) {
  try { window.__tcoDiag && window.__tcoDiag.report("app/views/contacts-view.js", __tcoModErr); } catch (__tcoE) {}
}

/* ===== app/views/shell.js ===== */
try {
(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});

  const FEED_KINDS = new Set(['for_you', 'following', 'liked', 'saved']);

  class MailboxView {
    constructor(config) {
      this.store = new TCO.Store(config);
      this.videoMirror = new TCO.VideoMirror({
        onToast: (msg) => this.toast(msg),
        getStrings: () => this.store.t()
      });
      this.navView = new TCO.NavView(this.store);
      this.chromeView = new TCO.ChromeView();

      this.root = null;
      this._pendingNav = null;

      this._onKeydown = this.handleKeydown.bind(this);
      this._onDocClick = this.handleDocClick.bind(this);
      this._onFocusIn = this.handleFocusIn.bind(this);
    }

    get feedOrder() {
      const ids = this.store.getFolderFeedIds(this.store.folder);
      if (ids.length) return ids;
      return Array.from(this.store.postsById.keys());
    }

    activeViewId() {
      return TCO.Nav.getActiveViewId(this.store);
    }

    activeView() {
      return TCO.ViewRegistry.get(this.activeViewId());
    }

    buildCtx() {
      return {
        store: this.store,
        root: this.root,
        videoMirror: this.videoMirror,
        listHead: this.root?.querySelector('#tco-list-head') || null,
        toast: (msg) => this.toast(msg),
        notifyStatus: (msg) => this.toast(msg),
        flashButton: (btn, label, opts) => TCO.Dom?.flashButtonState?.(btn, label, opts),
        restoreButton: (btn) => TCO.Dom?.restoreButtonState?.(btn),
        openMenu: (anchorEl, items) => this.openMenu(anchorEl, items),
        openLightbox: (images, idx) => this.openLightbox(images, idx),
        render: (parts) => this.render(parts),
        renderAll: () => this.renderAll()
      };
    }

    skeletonMarkup() {
      return `
        ${this.chromeView.titlebarMarkup()}
        <div class="tco-body">
          <nav class="tco-rail" id="tco-rail"></nav>
          <div class="tco-stage">
            <div class="tco-ribbon-host" id="tco-ribbon"></div>
            <div class="tco-panes">
              <aside class="tco-folder-pane" id="tco-folders"></aside>
              <section class="tco-list-pane">
                <div class="tco-list-head" id="tco-list-head"></div>
                <div class="tco-list-scroll" id="tco-list-scroll"></div>
              </section>
              <main class="tco-reading empty" id="tco-reading"></main>
            </div>
          </div>
        </div>
        <footer class="tco-statusbar" id="tco-status"></footer>
        <div id="tco-modal"></div>
        <div id="tco-menu-slot"></div>
        <div class="tco-toast" id="tco-toast"></div>
      `;
    }

    resolveTheme() {
      return String(this.store?.config?.theme || 'classic-mail').trim() || 'classic-mail';
    }

    syncColorScheme() {
      const resolved = TCO.resolveColorScheme?.(this.store?.config) || 'light';
      if (this.root) this.root.dataset.colorScheme = resolved;
      try {
        document.documentElement?.classList?.toggle?.('tco-dark', resolved === 'dark');
      } catch (_) {}
      return resolved;
    }

    syncInitialRoute() {
      const kind = TCO.Extractor?.getPageFeedKind?.() || '';
      if (kind === 'dm') {
        if (!TCO.isBetaActive?.(this.store.config)) return;
        this.store.rail = 'mail';
        this.store.folder = 'dm';
      } else if (FEED_KINDS.has(kind)) {
        this.store.rail = 'mail';
        this.store.folder = kind;
        this.store.setActiveFeedKey?.(kind, { silent: true });
      }
    }

    syncDmPolling() {
      const betaActive = Boolean(TCO.isBetaActive?.(this.store.config));
      if (betaActive) {
        TCO.DmAdapter?.startDmPolling?.(() => ({
          betaActive: Boolean(TCO.isBetaActive?.(this.store.config)),
          isDmView: this.activeViewId() === 'dm',
          activeThreadId: this.store.dmActiveThreadId || ''
        }));
      } else {
        TCO.DmAdapter?.stopDmPolling?.();
      }
      TCO.Runtime?.syncUnreadTabTitle?.();
    }

    mount() {
      if (this.root && document.contains(this.root)) return;
      this.syncInitialRoute();

      const el = document.createElement('div');
      el.id = 'tco-app-root';
      el.dataset.theme = this.resolveTheme();
      el.innerHTML = this.skeletonMarkup();
      document.body.appendChild(el);
      this.root = el;
      this.syncColorScheme();

      this.wireEvents();
      document.removeEventListener('keydown', this._onKeydown, { capture: true });
      document.removeEventListener('click', this._onDocClick, { capture: true });
      document.removeEventListener('focusin', this._onFocusIn, { capture: true });
      document.addEventListener('keydown', this._onKeydown, { capture: true });
      document.addEventListener('click', this._onDocClick, { capture: true });
      document.addEventListener('focusin', this._onFocusIn, { capture: true });
      this.syncDmPolling();
      this.renderAll();
    }

    unmount() {
      const ctx = this.buildCtx();
      TCO.DmAdapter?.stopDmPolling?.();
      this.activeView()?.onLeave?.(ctx);
      this.videoMirror.stop();
      this.chromeView.dispose();
      TCO.FeedView?.clearComposeFiles?.();
      document.removeEventListener('keydown', this._onKeydown, { capture: true });
      document.removeEventListener('click', this._onDocClick, { capture: true });
      document.removeEventListener('focusin', this._onFocusIn, { capture: true });
      if (this.root) {
        this.root.remove();
        this.root = null;
      }
    }

    applyConfig(next) {
      this.store.applyConfig(next);
      if (this.root) this.root.dataset.theme = this.resolveTheme();
      this.syncColorScheme();
      if (!TCO.isBetaActive?.(this.store.config) && this.store.readingOverlay === 'compose') {
        this.store.readingOverlay = null;
      }
      this.syncDmPolling();
      TCO.FeedView?.resetReadingCache?.();
      TCO.DmView?.resetReadingCache?.();
      if (this.root) this.renderAll();
    }

    wireEvents() {
      if (!this.root) return;
      const searchEl = this.root.querySelector('.tco-search-input');
      const clearEl = this.root.querySelector('.tco-search-clear');
      if (searchEl) {
        searchEl.addEventListener('input', (e) => {
          this.store.searchQuery = e.target.value.trim();
          if (clearEl) clearEl.style.display = this.store.searchQuery ? 'inline-block' : 'none';
          this.render(['list', 'status']);
        });
      }

      this.root.addEventListener('click', (e) => {
        const target = e.target?.closest?.('[data-act]');
        if (!target) return;
        this.dispatchAction(target.dataset.act, target, e);
      });
    }

    handleDocClick(e) {
      if (this.chromeView.menu && !e.target.closest('#tco-menu-slot') && !e.target.closest('[data-dd]')) {
        this.chromeView.closeMenu(this.root?.querySelector('#tco-menu-slot'));
      }
    }

    handleFocusIn(e) {
      if (!this.root || !document.contains(this.root)) return;
      if (!document.documentElement.classList.contains('tco-ready')) return;
      const target = e?.target;
      if (!target || target === document || target === window || target === document.body || target === document.documentElement) {
        return;
      }
      if (this.root.contains(target)) return;
      const isSending = Boolean(this.store?.composeSending || this.store?.dmSending);
      const isNativeEditor = Boolean(
        target.isContentEditable ||
        target.getAttribute?.('contenteditable') === 'true' ||
        target.getAttribute?.('role') === 'textbox'
      );
      if (isSending && isNativeEditor) return;
      try {
        target.blur?.();
      } catch (_) {}
    }

    handleKeydown(e) {
      if (!this.root) return;
      const modalSlot = this.root.querySelector('#tco-modal');
      const menuSlot = this.root.querySelector('#tco-menu-slot');

      if (e.key === 'Escape') {
        if (document.fullscreenElement) return;
        if (this.chromeView.lightbox || this.chromeView.helpOpen) {
          e.preventDefault();
          e.stopPropagation();
          this.chromeView.closeModal(this.store, modalSlot);
          return;
        }
        if (this.chromeView.menu) {
          e.preventDefault();
          e.stopPropagation();
          this.chromeView.closeMenu(menuSlot);
          return;
        }
        return;
      }

      if (this.chromeView.lightbox) {
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          this.chromeView.stepLightbox(1, this.store, modalSlot);
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          this.chromeView.stepLightbox(-1, this.store, modalSlot);
        }
        return;
      }

      const activeEl = document.activeElement;
      const insideRoot = Boolean(activeEl && this.root.contains(activeEl));
      const tag = insideRoot ? activeEl?.tagName : '';
      const inField = insideRoot && (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        Boolean(activeEl?.isContentEditable || activeEl?.getAttribute?.('contenteditable') === 'true')
      );
      if (inField || e.ctrlKey || e.metaKey || e.altKey) return;

      if (activeEl && !insideRoot && activeEl !== document.body && activeEl !== document.documentElement) {
        const isSending = Boolean(this.store?.composeSending || this.store?.dmSending);
        if (!isSending) {
          try { activeEl.blur?.(); } catch (_) {}
        }
      }

      const betaActive = Boolean(TCO.isBetaActive?.(this.store.config));

      if (e.key === 'r' || e.key === 'R') {
        if (!betaActive) {
          e.preventDefault();
          e.stopPropagation();
          this.toast(this.store.t().betaDisabledNotice);
          return;
        }
        if (this.store.getSelectedPost()) {
          e.preventDefault();
          e.stopPropagation();
          this.dispatchAction('compose-reply', { dataset: { id: this.store.selectedId || '' } }, e);
          return;
        }
      }

      if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        e.stopPropagation();
        if (!betaActive) {
          TCO.Runtime?.setEnabled?.(false);
          setTimeout(() => TCO.Extractor?.openNativeComposer?.(), 200);
          return;
        }
        this.dispatchAction('new-mail', { dataset: {} }, e);
        return;
      }

      if (this.activeView()?.onKeydown?.(e, this.buildCtx())) {
        e.stopPropagation();
      }
    }

    toast(msg) {
      this.chromeView.toast(msg, this.root?.querySelector('#tco-toast'));
    }

    notifyStatus(msg) {
      this.toast(msg);
    }

    openMenu(anchor, items) {
      this.chromeView.openMenu(anchor, items, this.root?.querySelector('#tco-menu-slot'));
    }

    openLightbox(images, index) {
      this.chromeView.openLightbox(images, index, this.store, this.root?.querySelector('#tco-modal'));
    }

    leaveActiveView() {
      const ctx = this.buildCtx();
      this.activeView()?.onLeave?.(ctx);
      this.videoMirror.stop();
    }

    scheduleResyncs(delays) {
      for (const ms of delays) {
        setTimeout(() => TCO.Runtime?.resync?.(), ms);
      }
    }

    navigateToFolder(folderId) {
      const desc = TCO.Nav.getFolder(folderId);
      if (!desc) return;

      const store = this.store;
      const betaActive = Boolean(TCO.isBetaActive?.(store.config));
      if (desc.isOverlay === 'compose') {
        if (!betaActive) {
          this.toast(store.t().betaDisabledNotice);
          return;
        }
        this.videoMirror.stop();
        store.composeMode = 'new';
        store.composeTargetId = null;
        store.readingOverlay = 'compose';
        this.render(['folders', 'reading']);
        return;
      }

      this.leaveActiveView();
      TCO.FeedView?.cancelReadTimer?.();
      store.clearUnlockedMedia?.();
      store.rail = 'mail';
      store.folder = desc.id;
      store.readingOverlay = null;
      store.authorScope = '';
      store.topicScope = null;
      store.openedDetailFromFeed = false;
      store.loadingReplyId = null;

      const gen = store.nextNavGen();

      if (desc.id === 'dm') {
        if (!betaActive) {
          this._pendingNav = null;
          store.dmBusy = false;
          this.renderAll();
          return;
        }
        const needInboxFetch = (store.getDmThreads?.() || []).length === 0 && typeof TCO.DmAdapter?.fetchDmInbox === 'function';
        const activeTid = store.dmActiveThreadId || store.dmChat?.threadId || '';
        this._pendingNav = { targetKind: 'dm', navGen: gen, until: Date.now() + 4000 };
        if (!TCO.Extractor?.isOnMessagesPage?.()) {
          store.dmBusy = needInboxFetch;
          this.renderAll();
          const syncNav = activeTid && typeof TCO.DmAdapter?.ensureNativeDmThread === 'function'
            ? TCO.DmAdapter.ensureNativeDmThread(activeTid)
            : (typeof TCO.DmAdapter?.ensureNativeDmPage === 'function'
              ? TCO.DmAdapter.ensureNativeDmPage()
              : Promise.resolve(Boolean(TCO.Extractor?.navigateMessages?.())));
          Promise.resolve(syncNav)
            .then((ok) => {
              if (ok && store.navGen === gen) TCO.Runtime?.resync?.();
            })
            .catch(() => {});
          this.scheduleResyncs([450, 1200, 2400]);
        } else {
          store.dmBusy = needInboxFetch;
          this._pendingNav = null;
          if (activeTid && TCO.DmAdapter?.getDmThreadId?.() !== activeTid) {
            Promise.resolve(TCO.DmAdapter?.ensureNativeDmThread?.(activeTid))
              .then((ok) => {
                if (ok && store.navGen === gen) TCO.Runtime?.resync?.();
              })
              .catch(() => {});
          }
          TCO.Runtime?.resync?.();
          this.renderAll();
        }
        if (needInboxFetch) {
          Promise.resolve(TCO.DmAdapter.fetchDmInbox())
            .catch(() => {})
            .finally(() => {
              store.dmBusy = false;
              this.render(['rail', 'folders', 'list', 'reading', 'status']);
            });
        }
        return;
      }

      if (desc.feedKind && FEED_KINDS.has(desc.feedKind)) {
        const currentKind = TCO.Extractor?.getPageFeedKind?.() || '';
        const hasCached = (store.getFeedPosts?.(desc.feedKind) || []).length > 0;
        TCO.FeedView?.resetReadingCache?.();
        store.setActiveFeedKey?.(desc.feedKind);
        if (currentKind !== desc.feedKind) {
          this._pendingNav = { targetKind: desc.feedKind, navGen: gen, until: Date.now() + 4000 };
          store.loadingMore = !hasCached;
          this.renderAll();
          TCO.Extractor?.navigateFeed?.(desc.feedKind);
          this.scheduleResyncs([450, 1200, 2400]);
          setTimeout(() => {
            if (store.navGen === gen && store.loadingMore) {
              store.loadingMore = false;
              this.render(['list', 'status']);
            }
          }, 2600);
        } else {
          this._pendingNav = null;
          store.loadingMore = false;
          TCO.Runtime?.resync?.();
          this.renderAll();
        }
        return;
      }

      // Local mailbox filter or sidebar folder (attachments, priority, trending, suggested, sent, deleted)
      if (TCO.Extractor?.isOnMessagesPage?.()) {
        // Leave DM cleanly while preserving the user's chosen target folder
        const homeKind = 'for_you';
        store.setActiveFeedKey?.(homeKind, { silent: true });
        this._pendingNav = { targetKind: homeKind, preserveFolder: desc.id, navGen: gen, until: Date.now() + 4000 };
        this.renderAll();
        TCO.Extractor?.navigateFeed?.(homeKind);
        this.scheduleResyncs([450, 1200, 2400]);
        return;
      }

      this._pendingNav = null;
      this.renderAll();
    }

    ingestSnapshot(snap) {
      if (!snap || snap.pageType === 'detail-loading') return;
      const store = this.store;
      const ctx = this.buildCtx();

      if (this._pendingNav) {
        const p = this._pendingNav;
        if (Date.now() > p.until || p.navGen !== store.navGen) {
          this._pendingNav = null;
        } else {
          const snapKind = snap.pageType === 'dm' ? 'dm' : (snap.feedKind || '');
          if (p.targetKind === 'dm' && snap.pageType !== 'dm') return;
          if (p.targetKind !== 'dm' && snap.pageType === 'dm') return;
          if (
            p.targetKind !== 'dm' &&
            snap.pageType === 'feed' &&
            snapKind &&
            snapKind !== 'other' &&
            snapKind !== p.targetKind
          ) {
            return;
          }
          this._pendingNav = null;
        }
      }

      if (snap.pageType === 'dm') {
        if (!TCO.isBetaActive?.(store.config)) return;
        const dmView = TCO.ViewRegistry.get('dm');
        let res = { listDirty: false, readingDirty: false };
        try {
          res = dmView?.ingest?.(snap, ctx) || res;
        } catch (err) {
          console.warn('[TCO] ingestSnapshot error:', err);
        }
        store.lastPageType = snap.pageType;

        let listDirty = Boolean(res.listDirty);
        let readingDirty = Boolean(res.readingDirty);

        if (store.folder !== 'dm') {
          store.rail = 'mail';
          store.folder = 'dm';
          store.readingOverlay = null;
          listDirty = true;
          readingDirty = true;
        }

        if (this.root) {
          const dirty = [];
          if (listDirty) dirty.push('rail', 'folders', 'list', 'ribbon', 'status');
          if (readingDirty) dirty.push('reading');
          if (dirty.length) this.render(dirty);
        }
        return;
      }

      const feedView = TCO.ViewRegistry.get('feed');
      const sidebarView = TCO.ViewRegistry.get('sidebar');
      let feedRes = { listDirty: false, readingDirty: false };
      let sideRes = { listDirty: false, readingDirty: false };
      try {
        feedRes = feedView?.ingest?.(snap, ctx) || feedRes;
        sideRes = sidebarView?.ingest?.(snap, ctx) || sideRes;
      } catch (err) {
        console.warn('[TCO] ingestSnapshot error:', err);
      }
      store.lastPageType = snap.pageType;

      const activeId = this.activeViewId();
      const listDirty = Boolean(feedRes.listDirty || sideRes.listDirty);
      const readingDirty = Boolean(
        feedRes.readingDirty ||
        (sideRes.readingDirty && activeId === 'sidebar')
      );

      if (this.root) {
        const dirty = [];
        if (listDirty) dirty.push('folders', 'list', 'ribbon', 'status');
        if (readingDirty) dirty.push('reading');
        if (dirty.length) this.render(dirty);
      }
    }

    dispatchAction(act, el, e) {
      const store = this.store;
      const tr = store.t();
      const ctx = this.buildCtx();
      const modalSlot = this.root?.querySelector('#tco-modal');
      const betaActive = Boolean(TCO.isBetaActive?.(store.config));

      switch (act) {
        case 'rail': {
          const target = el.dataset.rail;
          if (target === 'apps') {
            this.openMenu(el, [
              { label: tr.menus.switchNative, run: () => TCO.Runtime?.setEnabled?.(false) },
              { label: tr.menus.shortcuts, run: () => this.chromeView.openHelp(store, modalSlot) }
            ]);
            return;
          }
          if (target === 'dm') {
            this.navigateToFolder('dm');
            return;
          }
          if (target === 'mail') {
            if (store.folder === 'dm') {
              const nextFeed = FEED_KINDS.has(store.activeFeedKind) ? store.activeFeedKind : 'for_you';
              this.navigateToFolder(nextFeed);
              return;
            }
            this.leaveActiveView();
            store.clearUnlockedMedia?.();
            store.rail = 'mail';
            store.readingOverlay = null;
            store.authorScope = '';
            if (TCO.Extractor?.isOnMessagesPage?.()) {
              this.navigateToFolder(store.folder || 'for_you');
              return;
            }
            this.renderAll();
            return;
          }
          if (target === 'contacts' || target === 'todo') {
            this.leaveActiveView();
            store.clearUnlockedMedia?.();
            store.rail = target;
            store.readingOverlay = null;
            this.renderAll();
            return;
          }
          return;
        }

        case 'folder':
          this.navigateToFolder(el.dataset.folder);
          return;

        case 'toggle-section':
          store.toggleSection(el.dataset.section);
          this.render(['folders']);
          return;

        case 'toggle-folders':
          store.folderCollapsed = !store.folderCollapsed;
          this.render(['folders']);
          return;

        case 'toggle-ribbon':
          store.ribbonCollapsed = !store.ribbonCollapsed;
          this.render(['ribbon']);
          return;

        case 'ribbon-tab':
          store.activeRibbonTab = el.dataset.tab || 'home';
          this.render(['ribbon']);
          return;

        case 'compose-reply': {
          if (!betaActive) {
            this.toast(tr.betaDisabledNotice);
            return;
          }
          const targetId = el.dataset.id || store.selectedId || store.detailPost?.id || '';
          const target = store.findPostById?.(targetId) || store.getSelectedPost();
          if (!target) {
            this.toast(tr.toasts.selectPostFirst);
            return;
          }
          this.videoMirror.stop();
          store.composeMode = 'reply';
          store.composeTargetId = target.id;
          store.readingOverlay = 'compose';
          this.render(['folders', 'reading']);
          return;
        }

        case 'new-mail':
          if (!betaActive) {
            TCO.Runtime?.setEnabled?.(false);
            setTimeout(() => TCO.Extractor?.openNativeComposer?.(), 200);
            return;
          }
          this.videoMirror.stop();
          store.composeMode = 'new';
          store.composeTargetId = null;
          store.readingOverlay = 'compose';
          this.render(['folders', 'reading']);
          return;

        case 'discard-compose': {
          TCO.FeedView?.clearComposeFiles?.();
          const draftKey = store.composeMode === 'reply' && store.composeTargetId
            ? `reply:${store.composeTargetId}`
            : 'new';
          store.composeDraftByKey?.delete?.(draftKey);
          store.composeMode = 'new';
          store.composeTargetId = null;
          store.composeSending = false;
          store.readingOverlay = null;
          TCO.FeedView?.resetReadingCache?.();
          this.render(['folders', 'reading']);
          return;
        }

        case 'close-compose':
          store.readingOverlay = null;
          TCO.FeedView?.resetReadingCache?.();
          this.render(['folders', 'reading']);
          return;

        case 'send-compose':
          if (!betaActive) {
            this.toast(tr.betaDisabledNotice);
            return;
          }
          TCO.FeedView?.submitCompose?.(ctx);
          return;

        case 'attach-compose-img':
          this.root?.querySelector('#tco-compose-file-input')?.click();
          return;

        case 'remove-compose-img':
          TCO.FeedView?.removeComposeFile?.(el.dataset.imgId, ctx);
          return;

        case 'new-mail-menu':
          if (!betaActive) {
            TCO.Runtime?.setEnabled?.(false);
            setTimeout(() => TCO.Extractor?.openNativeComposer?.(), 200);
            return;
          }
          this.openMenu(el, [
            {
              label: tr.menus.newDraft,
              run: () => {
                this.videoMirror.stop();
                store.composeMode = 'new';
                store.composeTargetId = null;
                store.readingOverlay = 'compose';
                this.render(['folders', 'reading']);
              }
            },
            {
              label: tr.menus.nativeCompose,
              run: () => {
                TCO.Runtime?.setEnabled?.(false);
                setTimeout(() => TCO.Extractor?.openNativeComposer?.(), 200);
              }
            }
          ]);
          return;

        case 'home':
          store.activeRibbonTab = 'home';
          if (store.folder === 'for_you' && store.rail === 'mail' && TCO.Extractor?.getPageFeedKind?.() === 'for_you') {
            store.readingOverlay = null;
            store.authorScope = '';
            store.topicScope = null;
            this.renderAll();
          } else {
            this.navigateToFolder('for_you');
          }
          return;

        case 'sync': {
          if (this.activeViewId() === 'dm') {
            TCO.ViewRegistry.findActionHandler('dm-refresh', 'dm')?.(ctx, el, e);
            return;
          }
          const btn = el?.isConnected ? el : null;
          TCO.Dom?.flashButtonState?.(btn, tr.feedback.syncing, { sticky: true, variant: 'pending' });
          TCO.FeedView?.pullMoreFeed?.(ctx);
          TCO.Runtime?.resync?.();
          setTimeout(() => {
            if (btn?.isConnected) {
              TCO.Dom?.flashButtonState?.(btn, tr.feedback.synced, { variant: 'success', duration: 1600 });
            }
            this.toast(tr.toasts.synced);
          }, 700);
          return;
        }

        case 'disable-mode':
          TCO.Runtime?.setEnabled?.(false);
          return;

        case 'focus-search': {
          const inp = this.root?.querySelector('.tco-search-input');
          if (inp) { inp.focus(); inp.select(); }
          return;
        }

        case 'clear-search': {
          store.searchQuery = '';
          const inp = this.root?.querySelector('.tco-search-input');
          if (inp) inp.value = '';
          if (el) el.style.display = 'none';
          this.render(['list', 'status']);
          return;
        }

        case 'menu-file':
          this.openMenu(el, [
            { label: tr.menus.syncAll, run: () => { TCO.Runtime?.resync?.(); this.toast(tr.toasts.synced); } },
            { label: tr.menus.loadMore, run: () => TCO.FeedView?.pullMoreFeed?.(ctx) },
            { label: tr.menus.switchNative, run: () => TCO.Runtime?.setEnabled?.(false) }
          ]);
          return;

        case 'menu-view': {
          const curScheme = store.config.colorScheme === 'dark' ? 'dark' : 'light';
          const viewItems = [
            {
              label: `${store.config.blurMedia ? '✓ ' : ''}${tr.menus.optBlur}`,
              run: () => TCO.Runtime?.setOption?.('blurMedia', !store.config.blurMedia)
            },
            {
              label: `${store.config.hoverPeek ? '✓ ' : ''}${tr.menus.optPeek}`,
              run: () => TCO.Runtime?.setOption?.('hoverPeek', !store.config.hoverPeek)
            },
            {
              label: `${store.config.blankReadingOnStart !== false ? '✓ ' : ''}${tr.menus.optBlankStart}`,
              run: () => TCO.Runtime?.setOption?.('blankReadingOnStart', !(store.config.blankReadingOnStart !== false))
            },
            {
              label: `${store.config.enableBetaFeatures ? '✓ ' : ''}${tr.menus.optBeta} [${tr.betaBadge}]`,
              run: () => TCO.Runtime?.setOption?.('enableBetaFeatures', !store.config.enableBetaFeatures)
            },
            {
              label: `${store.folderCollapsed ? '' : '✓ '}${tr.menus.optFolders}`,
              run: () => {
                store.folderCollapsed = !store.folderCollapsed;
                this.render(['folders']);
              }
            },
            { divider: true },
            {
              label: `${curScheme === 'light' ? '✓ ' : ''}${tr.menus.schemeLight}`,
              run: () => TCO.Runtime?.setOption?.('colorScheme', 'light')
            },
            {
              label: `${curScheme === 'dark' ? '✓ ' : ''}${tr.menus.schemeDark}`,
              run: () => TCO.Runtime?.setOption?.('colorScheme', 'dark')
            }
          ];
          this.openMenu(el, viewItems);
          return;
        }

        case 'toggle-beta': {
          const nextBeta = !store.config.enableBetaFeatures;
          if (!nextBeta && store.readingOverlay === 'compose') {
            store.readingOverlay = null;
          }
          TCO.Runtime?.setOption?.('enableBetaFeatures', nextBeta);
          return;
        }

        case 'enable-beta':
          TCO.Runtime?.setOption?.('enableBetaFeatures', true);
          if (store.folder === 'dm') {
            this.navigateToFolder('dm');
          }
          return;

        case 'quick-steps':
          this.openMenu(el, [
            { label: tr.menus.qsSync, run: () => TCO.FeedView?.pullMoreFeed?.(ctx) },
            { label: tr.menus.qsBlur, run: () => TCO.Runtime?.setOption?.('blurMedia', !store.config.blurMedia) },
            { label: tr.menus.qsDisable, run: () => TCO.Runtime?.setEnabled?.(false) }
          ]);
          return;

        case 'toggle-blur':
          TCO.Runtime?.setOption?.('blurMedia', !store.config.blurMedia);
          return;

        case 'toggle-peek':
          TCO.Runtime?.setOption?.('hoverPeek', !store.config.hoverPeek);
          return;

        case 'menu-help':
        case 'help':
          this.chromeView.openHelp(store, modalSlot);
          return;

        case 'lb-prev':
        case 'lightbox-prev':
          e?.stopPropagation?.();
          this.chromeView.stepLightbox(-1, store, modalSlot);
          return;

        case 'lb-next':
        case 'lightbox-next':
          e?.stopPropagation?.();
          this.chromeView.stepLightbox(1, store, modalSlot);
          return;

        case 'close-modal':
        case 'lightbox-close':
          if (el?.classList?.contains('tco-backdrop') && e?.target !== el) return;
          this.chromeView.closeModal(store, modalSlot);
          return;

        case 'close-reading':
          if (store.readingOverlay === 'compose') {
            store.readingOverlay = null;
            TCO.FeedView?.resetReadingCache?.();
            this.render(['folders', 'reading']);
            return;
          }
          break;
      }

      const handler = TCO.ViewRegistry.findActionHandler(act, this.activeViewId());
      if (handler) {
        handler(ctx, el, e);
      }
    }

    render(parts) {
      if (!this.root) return;
      if (!parts || parts === 'all') {
        this.renderAll();
        return;
      }

      const set = new Set(Array.isArray(parts) ? parts : [parts]);
      const ctx = this.buildCtx();
      const view = this.activeView();

      if (set.has('titlebar')) {
        this.chromeView.updateTitlebar(this.store, this.root);
      }
      if (set.has('rail')) {
        this.navView.renderRail(this.root.querySelector('#tco-rail'), this.store);
      }
      if (set.has('ribbon')) {
        this.chromeView.renderRibbon(this.store, this.root.querySelector('#tco-ribbon'));
      }
      if (set.has('folders')) {
        this.navView.renderFolders(this.root.querySelector('#tco-folders'), this.store);
      }
      if (set.has('list')) {
        view?.renderList?.(ctx, this.root.querySelector('.tco-list-pane'));
      }
      if (set.has('reading')) {
        view?.renderReading?.(ctx, this.root.querySelector('#tco-reading'));
      }
      if (set.has('status') || set.has('folders') || set.has('list')) {
        this.chromeView.renderStatus(this.store, view, ctx, this.root.querySelector('#tco-status'));
      }
      if (set.has('modal')) {
        this.chromeView.renderModal(this.store, this.root.querySelector('#tco-modal'));
      }
      if (set.has('menu')) {
        this.chromeView.renderMenu(this.root.querySelector('#tco-menu-slot'));
      }
      if (set.has('rail') || set.has('folders') || set.has('list')) {
        TCO.DmAdapter?.pokeDmPolling?.();
      }
    }

    renderAll() {
      if (!this.root) return;
      TCO.FeedView?.resetReadingCache?.();
      TCO.DmView?.resetReadingCache?.();
      this.render(['titlebar', 'rail', 'ribbon', 'folders', 'list', 'reading', 'status', 'modal', 'menu']);
    }
  }

  TCO.MailboxView = MailboxView;
})();

} catch (__tcoModErr) {
  try { window.__tcoDiag && window.__tcoDiag.report("app/views/shell.js", __tcoModErr); } catch (__tcoE) {}
}

/* ===== boost/store-cache ===== */
try {
/* ============================================================
 * Boost build: warm-boot store cache (new).
 * Saves a trimmed feed snapshot of the store to localStorage and
 * hydrates it before network data lands, so reloads paint content
 * immediately instead of waiting on live GraphQL.
 * ============================================================ */
(() => {
  'use strict';
  const TCO = (window.TCO = window.TCO || {});
  const CACHE_KEY = 'tco-cache-v1';
  const FEED_KEYS = ['for_you', 'following', 'liked', 'saved'];
  const MAX_FEED_ITEMS = 80;
  const TRIM_FEED_ITEMS = 40;
  const MAX_CACHE_BYTES = 2 * 1024 * 1024;
  const SAVE_DELAY_MS = 5000;

  let saveTimer = null;
  let dirty = false;

  const diag = () => window.__tcoDiag;

  function readRaw() {
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      if (!raw) return null;
      const snap = JSON.parse(raw);
      if (!snap || snap.v !== 1) return null;
      return snap;
    } catch (_) {
      return null;
    }
  }

  function countFeedItems(feeds) {
    let n = 0;
    for (const key of FEED_KEYS) n += Array.isArray(feeds[key]) ? feeds[key].length : 0;
    return n;
  }

  function hydrateInto(store) {
    try {
      const snap = readRaw();
      const posts = snap && snap.entities && snap.entities.posts;
      const users = snap && snap.entities && snap.entities.users;
      const feeds = snap && snap.collections && snap.collections.feedsByKey;
      if (snap && posts && feeds) {
        const batch = {
          schemaVersion: (TCO.Schema && TCO.Schema.SCHEMA_VERSION) || '1.0',
          source: 'boost-cache',
          feedKey: null,
          capturedAt: snap.savedAt || Date.now(),
          entities: { users: users || {}, posts: posts, dmThreads: {}, dmMessages: {} },
          collections: {
            feedsByKey: feeds,
            repliesByPostId: {},
            ancestorsByPostId: {},
            replyPageInfoByPostId: {},
            dmMessageIdsByThreadId: {},
            dmPageInfoByThreadId: {}
          }
        };
        store.ingestBatch(batch, { append: true, commitFeed: true });
        const hydrated = countFeedItems(feeds);
        const d = diag();
        if (d) {
          d.cache.hydrated = hydrated;
          d.cache.hydratedAt = Date.now();
          d.cache.savedAt = snap.savedAt || 0;
        }
        if (hydrated > 0) console.info('[TCO] cache hydrated:', hydrated, 'items');
      }
    } catch (err) {
      console.warn('[TCO] cache hydrate failed:', err);
    }
    // subscribe once per store for save triggers (also when no snapshot existed yet)
    try {
      if (store && typeof store.subscribe === 'function' && !store.__tcoCacheSub) {
        store.__tcoCacheSub = true;
        store.subscribe('feed', markDirty);
        store.subscribe('reading', markDirty);
      }
    } catch (_) {}
  }

  function markDirty() {
    dirty = true;
    if (saveTimer) return;
    saveTimer = setTimeout(() => { saveTimer = null; if (dirty) flush(); }, SAVE_DELAY_MS);
  }

  function buildSnapshot(store) {
    const feeds = (store.collections && store.collections.feedsByKey) || {};
    const posts = (store.entities && store.entities.posts) || {};
    const users = (store.entities && store.entities.users) || {};
    const keep = new Set();
    const feedsOut = {};
    for (const key of FEED_KEYS) {
      const list = Array.isArray(feeds[key]) ? feeds[key] : [];
      const out = [];
      for (let i = 0; i < list.length && out.length < MAX_FEED_ITEMS; i++) {
        const id = String(list[i]);
        if (!posts[id]) continue;
        out.push(id);
        keep.add(id);
      }
      feedsOut[key] = out;
    }
    const postsOut = {};
    const userNames = new Set();
    const addAuthor = (rec) => { if (rec && rec.username) userNames.add(String(rec.username)); };
    for (const id of keep) {
      const p = posts[id];
      if (!p) continue;
      postsOut[id] = p;
      addAuthor(p.author);
      if (p.quotedPost) addAuthor(p.quotedPost.author);
      if (p.repostedPost) addAuthor(p.repostedPost.author);
      addAuthor(p.replyToAuthor);
    }
    const usersOut = {};
    for (const name of userNames) if (users[name]) usersOut[name] = users[name];
    return {
      v: 1,
      savedAt: Date.now(),
      entities: { users: usersOut, posts: postsOut },
      collections: { feedsByKey: feedsOut }
    };
  }

  function writeSnapshot(snap) {
    try {
      const json = JSON.stringify(snap);
      if (json.length > MAX_CACHE_BYTES) return { ok: false, bytes: json.length, error: 'too-large' };
      localStorage.setItem(CACHE_KEY, json);
      const d = diag();
      if (d) {
        d.cache.savedAt = snap.savedAt;
        d.cache.bytes = json.length;
        d.cache.lastError = '';
      }
      return { ok: true, bytes: json.length };
    } catch (err) {
      return { ok: false, bytes: 0, error: String((err && err.name) || err) };
    }
  }

  function flush() {
    try {
      const dd = diag();
      if (dd && dd.cache && dd.cache.skipSave) return; // dev/benchmark override
      const store = (TCO.Store && TCO.Store.getActive && TCO.Store.getActive()) ||
        (TCO.Runtime && TCO.Runtime.getView && TCO.Runtime.getView() && TCO.Runtime.getView().store);
      if (!store) return;
      dirty = false;
      const snap = buildSnapshot(store);
      if (countFeedItems(snap.collections.feedsByKey) === 0) return; // never overwrite a good cache with an empty one
      const res = writeSnapshot(snap);
      if (!res.ok) {
        // quota/size ladder: trim each feed to 40 and retry once
        try {
          for (const key of FEED_KEYS) {
            snap.collections.feedsByKey[key] = (snap.collections.feedsByKey[key] || []).slice(0, TRIM_FEED_ITEMS);
          }
          const res2 = writeSnapshot(snap);
          if (!res2.ok) {
            const d = diag();
            if (d) d.cache.lastError = String(res.error || 'write-failed');
          }
        } catch (_) {}
      }
    } catch (err) {
      const d = diag();
      if (d) d.cache.lastError = String((err && err.message) || err);
    }
  }

  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
  });

  TCO.StoreCache = {
    hydrateInto,
    flush,
    markDirty,
    clear() { try { localStorage.removeItem(CACHE_KEY); } catch (_) {} }
  };
})();

} catch (__tcoModErr) {
  try { window.__tcoDiag && window.__tcoDiag.report("boost/store-cache", __tcoModErr); } catch (__tcoE) {}
}

/* ===== app/runtime.js ===== */
try {
(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});

  const FAVICON_URI =
    "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect x='9' y='5' width='20' height='22' rx='2' fill='%2328a8ea'/%3E%3Cpath d='M9 11l10 7 10-7v14a2 2 0 0 1-2 2H11a2 2 0 0 1-2-2V11z' fill='%231490df'/%3E%3Crect x='2' y='7' width='18' height='18' rx='2.5' fill='%230f6cbd'/%3E%3Ccircle cx='11' cy='16' r='4.8' fill='none' stroke='%23ffffff' stroke-width='2.6'/%3E%3C/svg%3E";
  const STOCK_TITLES = new Set(['Inbox - Mail', '收件匣 - 郵件', '郵件 - 收件匣']);
  const SCHEME_CACHE_KEY = 'tco-color-scheme';
  const UNREAD_PREFIX_RE = /^\(\d+\+?\)\s*/;

  let config = { ...TCO.DEFAULT_CONFIG };
  let view = null;
  let bodyObs = null;
  let headObs = null;
  let pollTimer = null;
  let hrefTimer = null;
  let visibilityBound = false;
  let sliceUnsubs = [];
  let sliceFlushTimer = null;
  const dirtySlices = new Set();
  const pendingSyncTimers = new Set();
  let origTitle = document.title;
  let origIcons = [];
  let lastHref = location.href;
  let lastPathname = location.pathname;
  let loggedBootVersion = false;
  let suspendedForMessages = false;

  const isMessagesPath = () => /^\/messages(\/|$)/i.test(location.pathname || '');
  const shouldSuspendForMessages = () => Boolean(config.enabled && !TCO.isBetaActive?.(config) && isMessagesPath());

  // Boost build: config lives in localStorage (page MAIN world has no chrome.*).
  const CONFIG_KEY = (window.__tcoBoost && window.__tcoBoost.CONFIG_KEY) || 'tco-config-boost-v1';

  function readConfig() {
    return new Promise((resolve) => {
      let saved = null;
      try {
        const raw = localStorage.getItem(CONFIG_KEY);
        if (raw) saved = JSON.parse(raw);
      } catch (_) {}
      resolve({ ...TCO.DEFAULT_CONFIG, ...(saved || {}) });
    });
  }

  function computedTabTitle() {
    const raw = config.tabTitle || TCO.DEFAULT_CONFIG.tabTitle;
    if (STOCK_TITLES.has(raw)) {
      const acct = config.accountEmail || TCO.DEFAULT_CONFIG.accountEmail;
      return config.uiLang === 'zh-Hant' ? `收件匣 - ${acct} - 郵件` : `Inbox - ${acct} - Mail`;
    }
    return raw;
  }

  function syncPreloadCache() {
    try {
      const colorScheme = config.colorScheme === 'dark' ? 'dark' : 'light';
      localStorage.setItem(
        TCO.CACHE_KEY,
        JSON.stringify({
          enabled: Boolean(config.enabled),
          disguiseTab: Boolean(config.disguiseTab),
          tabTitle: computedTabTitle(),
          uiLang: config.uiLang === 'zh-Hant' ? 'zh-Hant' : 'en',
          colorScheme
        })
      );
      localStorage.setItem(SCHEME_CACHE_KEY, colorScheme);
    } catch (_) {}
  }

  function persistConfig(patch) {
    // Boost build: persist the whole merged config to localStorage so any
    // tab can read it back; cross-tab sync happens via the 'storage' event.
    try {
      localStorage.setItem(CONFIG_KEY, JSON.stringify(config));
    } catch (err) {
      console.warn('[TCO] persistConfig failed:', err);
    }
    syncPreloadCache();
  }

  function applyRootClasses(active) {
    const html = document.documentElement;
    html.classList.toggle('tco-ready', Boolean(active));
    html.classList.toggle('tco-lang-zh', Boolean(active) && config.uiLang === 'zh-Hant');
    if (active) {
      const isDark = TCO.resolveColorScheme?.(config) === 'dark';
      html.classList.toggle('tco-dark', isDark);
      html.classList.remove('tco-boot');
    } else {
      html.classList.remove('tco-dark', 'tco-boot');
    }
  }

  function getDmUnreadCount() {
    if (!TCO.isBetaActive?.(config)) return 0;
    const raw = view?.store?.getDmUnreadCount?.();
    const n = Number(raw || 0);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  }

  function withUnreadPrefix(title) {
    const clean = String(title || '').replace(UNREAD_PREFIX_RE, '');
    const unread = getDmUnreadCount();
    return unread > 0 ? `(${unread}) ${clean}` : clean;
  }

  function enforceTabIdentity() {
    const baseTitle = computedTabTitle();
    const title = withUnreadPrefix(baseTitle);
    if (document.title !== title) {
      if (!origTitle || origTitle === baseTitle) origTitle = 'Threads';
      document.title = title;
    }

    const icons = Array.from(document.querySelectorAll('link[rel*="icon"]'));
    for (const el of icons) {
      const href = el.getAttribute('href');
      if (href === FAVICON_URI) continue;
      if (el.dataset.tcoInjected !== '1' && !origIcons.some((o) => o.el === el)) {
        origIcons.push({ el, href });
      }
      el.setAttribute('href', FAVICON_URI);
    }
    if (!icons.length && document.head) {
      const link = document.createElement('link');
      link.rel = 'icon';
      link.href = FAVICON_URI;
      link.dataset.tcoInjected = '1';
      document.head.appendChild(link);
    }
  }

  function syncUnreadTabTitle() {
    if (!config.enabled || suspendedForMessages) return;
    if (config.disguiseTab) {
      enforceTabIdentity();
      return;
    }
    const next = withUnreadPrefix(document.title);
    if (document.title !== next) {
      document.title = next;
    }
  }

  function syncTabIdentity(active) {
    const shouldMask = Boolean(active) && Boolean(config.disguiseTab);
    if (shouldMask) {
      enforceTabIdentity();
      if (!headObs && document.head) {
        headObs = new MutationObserver(() => {
          if (config.enabled && config.disguiseTab) enforceTabIdentity();
        });
        headObs.observe(document.head, { childList: true, characterData: true, subtree: true });
      }
      return;
    }

    if (headObs) {
      headObs.disconnect();
      headObs = null;
    }
    const cleanTitle = String(document.title || '').replace(UNREAD_PREFIX_RE, '');
    if (origTitle && cleanTitle === computedTabTitle()) {
      document.title = active ? withUnreadPrefix(origTitle) : origTitle;
    } else if (!active && document.title !== cleanTitle) {
      document.title = cleanTitle;
    } else if (active) {
      syncUnreadTabTitle();
    }
    if (!active || !config.disguiseTab) {
      origIcons.forEach(({ el, href }) => {
        if (el && href) el.setAttribute('href', href);
      });
      document.querySelectorAll('link[data-tco-injected="1"]').forEach((el) => el.remove());
    }
  }

  function scheduleSync(delayMs = 200) {
    if (!config.enabled || suspendedForMessages || !view) return;
    clearTimeout(pollTimer);
    pollTimer = setTimeout(() => {
      pollTimer = null;
      if (!config.enabled || suspendedForMessages || !view || !TCO.Extractor) return;
      try {
        view.ingestSnapshot(TCO.Extractor.snapshotPage());
        TCO.VideoMirror?.pauseBackgroundVideos?.(view?.videoMirror?.session?.orig || null);
      } catch (err) {
        console.warn('[TCO] runtime error:', err);
      }
    }, delayMs);
  }

  function scheduleDelayedSync(delayMs) {
    const id = setTimeout(() => {
      pendingSyncTimers.delete(id);
      scheduleSync(0);
    }, delayMs);
    pendingSyncTimers.add(id);
    return id;
  }

  function clearDelayedSyncs() {
    for (const id of pendingSyncTimers) {
      clearTimeout(id);
    }
    pendingSyncTimers.clear();
  }

  function startHrefWatch() {
    if (hrefTimer) return;
    lastHref = location.href;
    lastPathname = location.pathname;
    hrefTimer = setInterval(() => {
      if (!config.enabled) return;
      if (location.href !== lastHref) {
        const nextPath = location.pathname;
        const pathnameChanged = nextPath !== lastPathname;
        lastHref = location.href;
        lastPathname = nextPath;

        if (shouldSuspendForMessages()) {
          if (!suspendedForMessages) suspendForMessages();
          return;
        }
        if (suspendedForMessages) {
          suspendedForMessages = false;
          enable();
          return;
        }

        if (pathnameChanged) {
          const pageKind = TCO.Extractor?.getPageFeedKind?.() || '';
          const pending = TCO.FeedAdapter?.getPendingFeedTarget?.() || null;
          if (pending && pending.key === pageKind) {
            TCO.FeedAdapter?.clearPendingFeedTarget?.(pageKind);
          }
          if (
            ['for_you', 'following', 'liked', 'saved'].includes(pageKind) &&
            view?.store &&
            (!pending || pending.key === pageKind)
          ) {
            if (
              view.store.rail === 'mail' &&
              (['for_you', 'following', 'liked', 'saved'].includes(view.store.folder) || view.store.folder === 'dm')
            ) {
              view.store.folder = pageKind;
            }
            view.store.setActiveFeedKey?.(pageKind);
          }
          if (pageKind === 'saved') {
            TCO.FeedAdapter?.ensureSavedFeedHydrated?.({ delayMs: 600 });
          }
          const detailId = TCO.Extractor?.getPostDetailId?.() || '';
          if (detailId) {
            TCO.FeedAdapter?.ensurePermalinkHydrated?.(detailId);
            scheduleSync(180);
            scheduleDelayedSync(900);
            return;
          }
        }
        scheduleSync(420);
        scheduleDelayedSync(1400);
      }
    }, 800);
  }

  function stopHrefWatch() {
    if (hrefTimer) {
      clearInterval(hrefTimer);
      hrefTimer = null;
    }
  }

  function flushSlices() {
    sliceFlushTimer = null;
    if (!config.enabled || !view || !view.root || !document.contains(view.root)) {
      dirtySlices.clear();
      return;
    }
    const parts = [];
    if (dirtySlices.has('feed')) parts.push('folders', 'list', 'status');
    if (dirtySlices.has('reading')) parts.push('reading');
    if (dirtySlices.has('chrome')) parts.push('ribbon', 'status');
    if (dirtySlices.has('contacts') && TCO.Nav?.getActiveViewId?.(view.store) === 'contacts') {
      parts.push('list', 'reading', 'status');
    }
    if (dirtySlices.has('dm')) {
      parts.push('rail', 'folders');
      if (TCO.Nav?.getActiveViewId?.(view.store) === 'dm') {
        parts.push('list', 'reading', 'status');
      }
    }
    dirtySlices.clear();
    if (parts.length) {
      view.render(Array.from(new Set(parts)));
    }
  }

  function scheduleSliceFlush(slice) {
    dirtySlices.add(slice);
    if (sliceFlushTimer !== null) return;
    if (typeof requestAnimationFrame === 'function') {
      sliceFlushTimer = requestAnimationFrame(flushSlices);
    } else {
      sliceFlushTimer = setTimeout(flushSlices, 16);
    }
  }

  function stopSliceSubscriptions() {
    for (const unsub of sliceUnsubs) {
      try { unsub(); } catch (_) {}
    }
    sliceUnsubs = [];
    if (sliceFlushTimer !== null) {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(sliceFlushTimer);
      else clearTimeout(sliceFlushTimer);
      sliceFlushTimer = null;
    }
    dirtySlices.clear();
  }

  function startSliceSubscriptions() {
    stopSliceSubscriptions();
    if (!view?.store?.subscribe) return;
    sliceUnsubs.push(view.store.subscribe('feed', () => scheduleSliceFlush('feed')));
    sliceUnsubs.push(view.store.subscribe('reading', () => scheduleSliceFlush('reading')));
    sliceUnsubs.push(view.store.subscribe('chrome', () => scheduleSliceFlush('chrome')));
    sliceUnsubs.push(view.store.subscribe('contacts', () => scheduleSliceFlush('contacts')));
    sliceUnsubs.push(view.store.subscribe('dm', () => {
      syncUnreadTabTitle();
      scheduleSliceFlush('dm');
    }));
  }

  function startBodyWatch() {
    if (bodyObs) return;
    bodyObs = new MutationObserver(() => {
      try {
        if (!config.enabled) return;
        if (view && (!view.root || !document.contains(view.root))) {
          view.unmount();
          view.mount();
        }
      } catch (err) {
        console.warn('[TCO] runtime error:', err);
      }
    });
    bodyObs.observe(document.body, { childList: true });
  }

  function stopBodyWatch() {
    if (bodyObs) {
      bodyObs.disconnect();
      bodyObs = null;
    }
    clearTimeout(pollTimer);
    pollTimer = null;
  }

  function onVisibilityChange() {
    if (!config.enabled || !document.hidden) return;
    TCO.VideoMirror?.pauseBackgroundVideos?.(null);
  }

  function suspendForMessages() {
    suspendedForMessages = true;
    document.documentElement.classList.remove('tco-ready', 'tco-boot', 'tco-lang-zh', 'tco-dark');
    if (visibilityBound && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      visibilityBound = false;
    }
    stopSliceSubscriptions();
    stopBodyWatch();
    clearDelayedSyncs();
    if (view) view.unmount();
    syncTabIdentity(false);
  }

  function enable() {
    if (shouldSuspendForMessages()) {
      suspendForMessages();
      startHrefWatch();
      return;
    }
    suspendedForMessages = false;
    applyRootClasses(true);
    if (!view) {
      view = new TCO.MailboxView(config);
    } else {
      view.applyConfig(config);
    }
    view.mount();
    startSliceSubscriptions();
    syncTabIdentity(true);
    startBodyWatch();
    startHrefWatch();
    if (!visibilityBound && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', onVisibilityChange);
      visibilityBound = true;
    }
    if (typeof window.postMessage === 'function') {
      try {
        window.postMessage({ source: 'tco-net-tap-ready' }, '*');
      } catch (_) {}
    }
    const initialDetailId = TCO.Extractor?.getPostDetailId?.() || '';
    if (initialDetailId) {
      TCO.FeedAdapter?.ensurePermalinkHydrated?.(initialDetailId);
    } else if (TCO.Extractor?.getPageFeedKind?.() === 'saved') {
      TCO.FeedAdapter?.ensureSavedFeedHydrated?.({ delayMs: 350 });
    }
    scheduleSync(120);
  }

  function disable() {
    suspendedForMessages = false;
    document.documentElement.classList.remove('tco-ready', 'tco-boot', 'tco-lang-zh', 'tco-dark');
    if (visibilityBound && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      visibilityBound = false;
    }
    stopSliceSubscriptions();
    stopBodyWatch();
    stopHrefWatch();
    clearDelayedSyncs();
    if (view) view.unmount();
    syncTabIdentity(false);
  }

  function applyPatch(patch) {
    if (!patch || typeof patch !== 'object') return;
    const keys = Object.keys(patch);
    if (!keys.length || !keys.some((k) => config[k] !== patch[k])) return;

    const wasOn = config.enabled;
    config = { ...config, ...patch };
    syncPreloadCache();

    if (config.enabled) {
      if (shouldSuspendForMessages()) {
        suspendForMessages();
        startHrefWatch();
      } else if (!wasOn || suspendedForMessages || !document.documentElement.classList.contains('tco-ready')) {
        enable();
      } else {
        applyRootClasses(true);
        view?.applyConfig(config);
        syncTabIdentity(true);
        syncUnreadTabTitle();
      }
    } else if (wasOn || suspendedForMessages || document.documentElement.classList.contains('tco-ready')) {
      disable();
    }
  }

  if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
      if (!msg) return;
      if (msg.type === 'TCO_PATCH_CONFIG') {
        applyPatch(msg.patch || {});
        reply?.({ ok: true });
      } else if (msg.type === 'TCO_GET_STATE') {
        reply?.({
          enabled: config.enabled,
          itemCount: view?.feedOrder?.length || 0
        });
      }
    });
  }

  // Boost build: cross-tab config sync via the 'storage' event.
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('storage', (ev) => {
      if (!ev || ev.key !== CONFIG_KEY) return;
      let incoming = null;
      try {
        incoming = ev.newValue ? JSON.parse(ev.newValue) : null;
      } catch (_) {}
      if (!incoming || typeof incoming !== 'object') return;
      applyPatch(incoming);
    });
  }

  TCO.Runtime = {
    // Boost build: panel entry point — apply a patch live + persist.
    applyConfigPatch(patch) {
      applyPatch(patch);
      persistConfig(config);
    },
    getConfig() {
      return { ...config };
    },
    setEnabled(flag) {
      const patch = { enabled: Boolean(flag) };
      applyPatch(patch);
      persistConfig(patch);
    },
    setOption(key, value) {
      const patch = { [key]: value };
      applyPatch(patch);
      persistConfig(patch);
    },
    resync() {
      scheduleSync(30);
    },
    syncUnreadTabTitle() {
      syncUnreadTabTitle();
    },
    getView() {
      return view;
    }
  };

  async function boot() {
    try {
      if (!loggedBootVersion) {
        loggedBootVersion = true;
        console.info('[TCO] Loaded', TCO.getBuildVersion?.() || '');
      }
      config = await readConfig();
      syncPreloadCache();
      if (config.enabled) {
        enable();
      } else {
        document.documentElement.classList.remove('tco-boot', 'tco-lang-zh', 'tco-dark');
      }
    } catch (err) {
      console.warn('[TCO] runtime error:', err);
      document.documentElement.classList.remove('tco-boot', 'tco-lang-zh', 'tco-dark');
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();

} catch (__tcoModErr) {
  try { window.__tcoDiag && window.__tcoDiag.report("app/runtime.js", __tcoModErr); } catch (__tcoE) {}
}

/* ===== boost/watchdog ===== */
try {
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

} catch (__tcoModErr) {
  try { window.__tcoDiag && window.__tcoDiag.report("boost/watchdog", __tcoModErr); } catch (__tcoE) {}
}

/* ===== boost/settings-panel ===== */
try {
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

} catch (__tcoModErr) {
  try { window.__tcoDiag && window.__tcoDiag.report("boost/settings-panel", __tcoModErr); } catch (__tcoE) {}
}

