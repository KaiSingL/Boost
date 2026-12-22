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
