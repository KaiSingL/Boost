#!/usr/bin/env node
// boostdev — agent tool for Boost.
//
// Lets an agent observe a page and act through the Boost extension: inspect
// the page, read/write Boost's storage on that page (through its isolated
// content-script world), inject script/CSS, install script+style into Boost,
// reload, and read logs.
//
// Drivers (pick the browser controller the agent already has):
//   ego   (default)  drives ego lite through `ego-browser nodejs`
//   cdp   (--cdp)    attaches to any Chromium DevTools endpoint
//                    (browser-use, Playwright, chrome --remote-debugging-port,
//                     opencode browse, ...); BOOSTDEV_CDP=http://127.0.0.1:9222
//
// Env: BOOSTDEV_DRIVER=ego|cdp, BOOSTDEV_CDP, BOOSTDEV_TARGET, BOOSTDEV_URL.

import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SPACE = "boostdev";
const DEFAULT_URL = process.env.BOOSTDEV_URL || "https://www.threads.com/";
const MARKER = "@@BOOSTDEV@@";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function usage() {
  console.log(`boostdev — agent tool for Boost in your browser

Usage:
  boostdev [--driver bridge|ego|cdp] [--cdp URL] [--target SUBSTR] <command> [args]

Commands:
  serve                               run the local bridge relay (foreground)
  stop                                stop the local bridge relay
  status [--full] [--shot]            page + Boost extension state
  page [--full] [--shot]              DOM outline for script work
  eval <js-expression>                evaluate in the page (main world)
  ext <js-expression>                 evaluate in Boost's isolated world
  logs [n]                            last n Boost logs (default 20)
  inject <script.js> [style.css]      inject files directly (fast loop)
  push <script.js> <style.css>        write files into Boost storage + reload
  open <url>                          navigate the dev tab
  reload [--wait ms]                  reload the dev tab
  clear [--host H]                    remove the Boost script for the host
  close                               close the dev tab / end the session

Flags:
  --host H        host key in Boost storage (default: hostname of page URL)
  --json          raw JSON output
  --driver D      bridge | ego | cdp (auto: bridge if its relay is up)
  --cdp URL       CDP HTTP base, e.g. http://127.0.0.1:9222 (implies --driver cdp)
  --target S      pick the tab whose URL contains S
  --wait MS       settle time after navigation/reload (default 2500)
`);
}

function parseArgs(argv) {
  const out = { _: [], flags: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) out.flags[key] = true;
      else { out.flags[key] = next; i++; }
    } else out._.push(a);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Shared page-side functions (serialized into the page)
// ---------------------------------------------------------------------------

function pageSnapshotFn() {
  const html = document.documentElement;
  const body = document.body;
  const SKIP = new Set(["SCRIPT", "STYLE", "LINK", "NOSCRIPT", "TEMPLATE"]);
  const TCO = window.TCO || null;
  const tags = Array.from(document.querySelectorAll("script[data-boost]")).map((s) => (s.src ? "blob" : "inline"));
  const styleTags = document.querySelectorAll("style[data-boost]").length;
  const tcoEls = document.querySelectorAll('[class*="tco-"]').length;
  const outlines = body ? Array.from(body.children).filter((el) => !SKIP.has(el.tagName)).slice(0, 25).map((el) => ({
    tag: el.tagName.toLowerCase(),
    id: el.id || "",
    cls: (typeof el.className === "string" ? el.className : "").slice(0, 80),
    children: el.children.length,
    text: (el.innerText || "").trim().slice(0, 60).replace(/\s+/g, " ")
  })) : [];
  let tcoConfig = null;
  try { tcoConfig = JSON.parse(localStorage.getItem("tco-config") || "null"); } catch (_) {}
  return {
    url: location.href,
    title: document.title,
    readyState: document.readyState,
    viewport: { w: innerWidth, h: innerHeight, dpr: devicePixelRatio },
    scroll: { w: html.scrollWidth, h: html.scrollHeight, y: scrollY },
    htmlClass: html.className,
    bodyClass: body ? (typeof body.className === "string" ? body.className : "") : "",
    elements: document.getElementsByTagName("*").length,
    boost: { scriptTags: tags, styleTags, tcoEls },
    tco: TCO ? {
      version: TCO.VERSION || null,
      ready: html.classList.contains("tco-ready"),
      boot: html.classList.contains("tco-boot"),
      dark: html.classList.contains("tco-dark"),
      keys: Object.keys(TCO).slice(0, 40)
    } : null,
    tcoConfig,
    outlines
  };
}

function pageDetailFn() {
  const q = (sel) => document.querySelectorAll(sel).length;
  return {
    articles: q("article"),
    links: q("a[href]"),
    buttons: q("button, [role=button]"),
    imgs: q("img"),
    videos: q("video"),
    svgs: q("svg"),
    dialogs: q("[role=dialog]"),
    inputs: q("input, textarea, [contenteditable=true]")
  };
}

function hostStorageExpr(host) {
  return "(async () => {" +
    "const host = " + JSON.stringify(host) + ";" +
    "const all = await chrome.storage.local.get(null);" +
    "const keys = Object.keys(all).filter((k) => k.startsWith(host + '_'));" +
    "const jsCount = all[host + '_js_chunks'] || 0;" +
    "const cssCount = all[host + '_css_chunks'] || 0;" +
    "const decode = (base, n) => { let e = ''; for (let i = 0; i < n; i++) e += all[base + '_' + i] || ''; if (!e) return ''; try { return new TextDecoder().decode(Uint8Array.from(atob(e), (c) => c.charCodeAt(0))); } catch (err) { return null; } };" +
    "const js = decode(host + '_js', jsCount);" +
    "const css = decode(host + '_css', cssCount);" +
    "return JSON.stringify({" +
    "  enabled: all[host + '_enabled'] === true," +
    "  modified: all[host + '_modified'] || null," +
    "  jsChunks: jsCount, cssChunks: cssCount," +
    "  jsBytes: js === null ? -1 : js.length, cssBytes: css === null ? -1 : css.length," +
    "  jsHead: js === null ? null : js.slice(0, 120)," +
    "  keys: keys.length," +
    "  manifest: chrome.runtime.getManifest()" +
    "});})()";
}

function pushExpr(host, js, css) {
  return "(async () => {" +
    "const host = " + JSON.stringify(host) + ";" +
    "const js = " + JSON.stringify(js) + ";" +
    "const css = " + JSON.stringify(css) + ";" +
    "const enc = (s) => btoa(unescape(encodeURIComponent(s)));" +
    "const CH = 7000;" +
    "const sets = {};" +
    "sets[host + '_enabled'] = true;" +
    "sets[host + '_modified'] = new Date().toISOString();" +
    "for (const [base, val] of [[host + '_js', js], [host + '_css', css]]) {" +
    "  const e = enc(val); const n = Math.ceil(e.length / CH);" +
    "  sets[base + '_chunks'] = n;" +
    "  for (let i = 0; i < n; i++) sets[base + '_' + i] = e.slice(i * CH, (i + 1) * CH);" +
    "}" +
    "const all = await chrome.storage.local.get(null);" +
    "const rm = [];" +
    "for (const k of Object.keys(all)) {" +
    "  if (!k.startsWith(host + '_')) continue;" +
    "  const m = k.match(/_(js|css)_(\\d+)$/);" +
    "  if (!m) continue;" +
    "  const cnt = sets[host + '_' + m[1] + '_chunks'] || 0;" +
    "  if (parseInt(m[2], 10) >= cnt) rm.push(k);" +
    "}" +
    "await chrome.storage.local.set(sets);" +
    "if (rm.length) await chrome.storage.local.remove(rm);" +
    "return JSON.stringify({ ok: true, host, jsBytes: js.length, cssBytes: css.length, keys: Object.keys(sets).length, removed: rm.length });" +
    "})()";
}

function clearExpr(host) {
  return "(async () => { const host = " + JSON.stringify(host) + "; const all = await chrome.storage.local.get(null); const rm = Object.keys(all).filter((k) => k.startsWith(host + '_')); await chrome.storage.local.remove(rm); return JSON.stringify({ removed: rm.length }); })()";
}

function logsExpr(n) {
  return "(async () => { const r = await chrome.storage.local.get('boost_logs'); return JSON.stringify((r.boost_logs || []).slice(-" + (n || 20) + ")); })()";
}

function injectJsFn(code) {
  return new Promise((resolve) => {
    const s = document.createElement("script");
    const url = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
    s.dataset.boost = "js";
    s.src = url;
    s.onload = () => resolve("loaded");
    s.onerror = () => resolve("blocked");
    (document.head || document.documentElement).appendChild(s);
    setTimeout(() => resolve("timeout"), 5000);
  });
}

function injectCssFn(css) {
  let el = document.getElementById("boostdev-style");
  if (!el) {
    el = document.createElement("style");
    el.id = "boostdev-style";
    (document.head || document.documentElement).appendChild(el);
  }
  el.textContent = css;
  return "injected";
}

// ---------------------------------------------------------------------------
// Driver: ego lite via `ego-browser nodejs`
// ---------------------------------------------------------------------------

function egoHarness(payload) {
  return `
const P = ${JSON.stringify(payload)};
const SPACE = ${JSON.stringify(SPACE)};
const MARK = ${JSON.stringify(MARKER)};
const emit = (kind, data) => console.log(MARK + JSON.stringify({ kind, data }));

async function getTask() {
  const spaces = await listTaskSpaces();
  const entry = spaces.find((s) => s.name === SPACE && s.state !== "closed");
  if (!entry) return await createTaskSpace(SPACE);
  if (entry.ownership === "user") throw new Error("task space '" + SPACE + "' belongs to the user; close or rename it first");
  if (entry.ownership === "agentDelegatedToUser") return await takeOverTaskSpace(SPACE);
  return await useTaskSpace(SPACE);
}

async function getPage(task) {
  const tabs = await task.tabs();
  const want = (P.target || "").toLowerCase();
  let pick = null;
  if (want) pick = tabs.find((t) => t.openedBy !== "user" && typeof t.url === "string" && t.url.toLowerCase().includes(want));
  if (!pick) pick = tabs.find((t) => t.openedBy !== "user" && typeof t.url === "string" && (t.url.startsWith("http://") || t.url.startsWith("https://")));
  if (pick) return pick.page || task.page(pick.label);
  const p = await task.newPage();
  return p;
}

async function boostContextId(page) {
  await page.cdp("Runtime.enable");
  await page.waitForTimeout(200);
  const evs = await page.events();
  let found = null;
  for (const e of evs) {
    if (e.method !== "Runtime.executionContextCreated") continue;
    const c = e.params && e.params.context;
    if (!c) continue;
    if (c.auxData && c.auxData.type === "isolated" && /boost/i.test(c.name || "")) found = c.id;
  }
  return found;
}

async function evalCdp(page, expression, contextId) {
  const params = { expression, returnByValue: true, awaitPromise: true };
  if (contextId != null) params.contextId = contextId;
  const r = await page.cdp("Runtime.evaluate", params);
  if (r && r.exceptionDetails) {
    const d = r.exceptionDetails;
    throw new Error((d.exception && d.exception.description) || d.text || "evaluation failed");
  }
  return r && r.result ? r.result.value : undefined;
}

async function currentUrl(page) {
  try { return await page.url(); } catch (_) { return ""; }
}

async function main() {
  const task = await getTask();
  if (P.op === "close") { await task.finish({ keep: [] }); emit("done", { closed: true }); return; }
  const page = await getPage(task);
  const url = await currentUrl(page);
  const blank = !url || url === "about:blank" || url.startsWith("chrome://") || url.startsWith("chrome-extension://");
  if (blank && P.op !== "goto") {
    await page.goto(P.defaultUrl || "https://www.threads.com/");
    await page.waitForTimeout(P.wait || 2500);
  }
  if (P.op === "url") { emit("done", await currentUrl(page)); return; }
  if (P.op === "goto") { await page.goto(P.url); await page.waitForTimeout(P.wait || 2500); emit("done", await currentUrl(page)); return; }
  if (P.op === "reload") { try { await page.reload(); } catch (_) { await page.goto(await currentUrl(page)); } await page.waitForTimeout(P.wait || 2500); emit("done", await currentUrl(page)); return; }
  if (P.op === "shot") { emit("done", await page.screenshot()); return; }
  if (P.op === "eval") { emit("done", await evalCdp(page, P.expr, null)); return; }
  if (P.op === "ext") {
    const ctx = await boostContextId(page);
    if (ctx == null) throw new Error("Boost isolated world not found on " + (await currentUrl(page)) + " (is Boost installed and enabled for this site?)");
    emit("done", await evalCdp(page, P.expr, ctx));
    return;
  }
  throw new Error("unknown ego op: " + P.op);
}

try { await main(); } catch (e) {
  emit("error", { message: String((e && e.message) || e) });
  process.exitCode = 1;
}
`;
}

class EgoDriver {
  constructor(opts) { this.opts = opts; this.kind = "ego"; }

  podcast(payload) {
    const res = spawnSync("ego-browser", ["nodejs", "-e", egoHarness({
      ...payload,
      wait: payload.wait ?? this.opts.wait,
      defaultUrl: this.opts.url || DEFAULT_URL,
      target: payload.target || this.opts.target || ""
    })], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 120000 });
    const out = (res.stdout || "") + (res.stderr || "");
    let result = null;
    for (const line of out.split("\n")) {
      const idx = line.indexOf(MARKER);
      if (idx !== -1) { try { result = JSON.parse(line.slice(idx + MARKER.length)); } catch (_) {} }
    }
    if (!result) throw new Error("no response from ego-browser nodejs: " + out.trim().slice(-800));
    if (result.kind === "error") throw new Error(result.data.message);
    return result.data;
  }

  evalMain(expr) { return this.podcast({ op: "eval", expr }); }
  evalExt(expr) { return this.podcast({ op: "ext", expr }); }
  url() { return this.podcast({ op: "url" }); }
  goto(u) { return this.podcast({ op: "goto", url: u }); }
  reload(wait) { return this.podcast({ op: "reload", wait }); }
  shot() { return this.podcast({ op: "shot" }); }
  close() { return this.podcast({ op: "close" }); }
}

// ---------------------------------------------------------------------------
// Driver: boostdev bridge — the relay client living INSIDE Boost's own
// service worker (bridge.js in the extension root). Same outbound-WebSocket
// transport model as browse's cdp-extension driver: the extension dials out
// to a local relay (tools/boostdev/serve.mjs), no --remote-debugging-port,
// no debugger attach, no conflicts with other CDP users. Requires
// `boostdev serve` running and Boost reloaded once after bridge.js was added.
// ---------------------------------------------------------------------------

class BridgeDriver {
  constructor(opts) {
    this.opts = opts;
    this.kind = "bridge";
    this.port = parseInt(process.env.BOOSTDEV_RELAY_PORT || "19989", 10);
    this.devTab = null;
  }

  async call(op, args = {}) {
    const body = JSON.stringify({ op, args });
    const res = await fetch("http://127.0.0.1:" + this.port + "/cmd", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok || out.ok === false) throw new Error(out.error || ("relay HTTP " + res.status));
    return out.result;
  }

  async connect() {
    // Wait for Boost's service worker to dial in. It reconnects within ~30s
    // after eviction (its alarm wakes it) and instantly when already awake.
    const deadline = Date.now() + 35000;
    for (;;) {
      let s = null;
      try {
        s = await (await fetch("http://127.0.0.1:" + this.port + "/status")).json();
      } catch (e) {
        throw new Error("boostdev relay is not running (start it: node tools/boostdev/serve.mjs) — " + (e.message || e));
      }
      if (s && s.connected) break;
      if (Date.now() > deadline) {
        throw new Error("Boost's bridge is not connected to the relay. Check that Boost is enabled and was reloaded in chrome://extensions after bridge.js was added.");
      }
      await sleep(1000);
    }
  }

  async resolveDevTab() {
    const want = (this.opts.target || "").toLowerCase();
    const t = await this.call("dev.resolve", { target: want });
    if (t) return t;
    throw new Error(want ? ("no tab matches target '" + want + "'") : "no dev tab yet; run: boostdev open <url>");
  }

  async evalMain(expr) {
    const t = await this.resolveDevTab();
    return await this.call("page.evalMain", { tabId: t.tabId, code: expr });
  }

  async evalExt(expr) {
    // Ad-hoc isolated-world eval (the `ext` command). push/clear/logs/status
    // use the dedicated boost.* ops below, which run inside Boost directly.
    const t = await this.resolveDevTab();
    return await this.call("page.evalIsolated", { tabId: t.tabId, code: expr });
  }

  async injectNative(js, css) {
    const t = await this.resolveDevTab();
    const r = await this.call("page.injectFiles", { tabId: t.tabId, js, css });
    return { js: r.js || "empty", css: r.css || "empty" };
  }

  async hostStatus(host) { return await this.call("boost.hostStatus", { host }); }

  async push(host, js, css) { return await this.call("boost.push", { host, js, css }); }

  async clearHost(host) { return await this.call("boost.clear", { host }); }

  async logs(n) { return await this.call("boost.logs", { n }); }

  async url() {
    const t = await this.resolveDevTab();
    return t.url;
  }

  async goto(u) {
    const t = await this.call("dev.resolve", { target: (this.opts.target || "").toLowerCase() });
    const tabId = t ? t.tabId : (await this.call("tabs.open", { url: u })).tabId;
    const r = await this.call("page.goto", { tabId, url: u });
    await sleep(this.opts.wait || 2500);
    return r.url;
  }

  async reload(wait) {
    const t = await this.resolveDevTab();
    const r = await this.call("page.reload", { tabId: t.tabId });
    await sleep(wait ?? this.opts.wait ?? 2500);
    return r.url;
  }

  async shot() {
    const t = await this.resolveDevTab();
    const data = await this.call("page.shot", { tabId: t.tabId });
    if (!data) throw new Error("empty screenshot");
    const file = path.join(os.tmpdir(), "boostdev-shot-" + Date.now() + ".png");
    writeFileSync(file, Buffer.from(data, "base64"));
    return file;
  }

  async close() { try { await this.call("tabs.close", {}); } catch (_) {} }
}

// ---------------------------------------------------------------------------
// Driver: any Chromium CDP endpoint (browser-use, Playwright, Chrome, ...)
// ---------------------------------------------------------------------------

class CdpDriver {
  constructor(opts) {
    this.opts = opts;
    this.kind = "cdp";
    this.base = (opts.cdp || process.env.BOOSTDEV_CDP || "http://127.0.0.1:9222").replace(/\/+$/, "");
    this.ws = null;
    this.nextId = 1;
    this.pending = new Map();
    this.contexts = new Map();
    this.target = null;
  }

  async connect() {
    const list = await (await fetch(this.base + "/json/list")).json();
    const pages = list.filter((t) => t.type === "page");
    const want = (this.opts.target || "").toLowerCase();
    let target = null;
    if (want) target = pages.find((t) => (t.url || "").toLowerCase().includes(want));
    if (!target) target = pages.find((t) => (t.url || "").startsWith("http://") || (t.url || "").startsWith("https://"));
    if (!target) target = pages[0];
    if (!target) {
      const created = await fetch(this.base + "/json/new?url=about:blank", { method: "PUT" });
      target = await created.json();
    }
    this.target = target;
    await new Promise((resolve, reject) => {
      this.ws = new WebSocket(target.webSocketDebuggerUrl);
      this.ws.addEventListener("open", () => resolve());
      this.ws.addEventListener("error", (e) => reject(new Error("CDP websocket error: " + (e.message || "failed"))));
      this.ws.addEventListener("message", (ev) => {
        let msg;
        try { msg = JSON.parse(typeof ev.data === "string" ? ev.data : String(ev.data)); } catch (_) { return; }
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve, reject } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
          else resolve(msg.result);
          return;
        }
        if (msg.method === "Runtime.executionContextCreated") {
          const c = msg.params && msg.params.context;
          if (c) this.contexts.set(c.id, c);
        } else if (msg.method === "Runtime.executionContextDestroyed" || msg.method === "Runtime.executionContextsCleared") {
          if (msg.method === "Runtime.executionContextsCleared") this.contexts.clear();
          else if (msg.params && msg.params.executionContextId != null) this.contexts.delete(msg.params.executionContextId);
        }
      });
    });
    await this.send("Runtime.enable");
    await this.send("Page.enable");
    await sleep(250);
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => {
        if (this.pending.has(id)) { this.pending.delete(id); reject(new Error("CDP timeout: " + method)); }
      }, 30000);
    });
  }

  async evalMain(expr) {
    const r = await this.send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true });
    if (r && r.exceptionDetails) {
      const d = r.exceptionDetails;
      throw new Error((d.exception && d.exception.description) || d.text || "evaluation failed");
    }
    return r && r.result ? r.result.value : undefined;
  }

  async findBoostContext(timeoutMs = 2500) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      for (const c of this.contexts.values()) {
        if (c.auxData && c.auxData.type === "isolated" && /boost/i.test(c.name || "")) return c.id;
      }
      await sleep(150);
    }
    return null;
  }

  async evalExt(expr) {
    const ctx = await this.findBoostContext();
    if (ctx == null) {
      const u = await this.evalMain("location.href").catch(() => "?");
      throw new Error("Boost isolated world not found on " + u + " (is Boost installed and enabled for this site?)");
    }
    const r = await this.send("Runtime.evaluate", { expression: expr, contextId: ctx, returnByValue: true, awaitPromise: true });
    if (r && r.exceptionDetails) {
      const d = r.exceptionDetails;
      throw new Error((d.exception && d.exception.description) || d.text || "evaluation failed");
    }
    return r && r.result ? r.result.value : undefined;
  }

  async waitReady(ms = 15000) {
    const start = Date.now();
    while (Date.now() - start < ms) {
      const st = await this.evalMain("document.readyState").catch(() => "");
      if (st === "complete") return;
      await sleep(200);
    }
  }

  async url() { return await this.evalMain("location.href"); }

  async goto(u) {
    await this.send("Page.navigate", { url: u });
    await sleep(400);
    await this.waitReady();
    await sleep(this.opts.wait || 2500);
    return await this.url();
  }

  async reload(wait) {
    await this.send("Page.reload", {});
    await sleep(400);
    await this.waitReady();
    await sleep(wait ?? this.opts.wait ?? 2500);
    return await this.url();
  }

  async shot() {
    const r = await this.send("Page.captureScreenshot", { format: "png" });
    const file = path.join(os.tmpdir(), "boostdev-shot-" + Date.now() + ".png");
    writeFileSync(file, Buffer.from(r.data, "base64"));
    return file;
  }

  async close() { if (this.ws) this.ws.close(); }
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

function fmtBytes(n) {
  if (n == null || n < 0) return "?";
  if (n < 1024) return n + " B";
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
  return (n / 1024 / 1024).toFixed(2) + " MB";
}

function printSnapshot(s, opts = {}) {
  console.log(`url:   ${s.url}`);
  console.log(`title: ${s.title}`);
  console.log(`ready: ${s.readyState}  viewport ${s.viewport.w}x${s.viewport.h} scroll ${s.scroll.w}x${s.scroll.h}  elements ${s.elements}`);
  if (s.htmlClass) console.log(`html:  ${s.htmlClass}`);
  if (s.bodyClass) console.log(`body:  ${s.bodyClass}`);
  if (s.tco) console.log(`TCO:   v${s.tco.version} ready=${s.tco.ready} boot=${s.tco.boot} dark=${s.tco.dark} keys=${s.tco.keys.length}`);
  else console.log("TCO:   not present");
  console.log(`boost: script tags [${s.boost.scriptTags.join(",")}] style tags ${s.boost.styleTags} tco elements ${s.boost.tcoEls}`);
  if (s.tcoConfig) console.log(`config: ${JSON.stringify(s.tcoConfig)}`);
  if (s.screenshot) console.log(`shot:  ${s.screenshot}`);
  if (opts.verbose && s.outlines) {
    console.log("body children:");
    for (const o of s.outlines) {
      const id = o.id ? "#" + o.id : "";
      const cls = o.cls ? "." + o.cls.split(/\s+/).slice(0, 3).join(".") : "";
      console.log(`  ${o.tag}${id}${cls}  (${o.children} kids)  ${o.text}`);
    }
  }
  if (s.detail) console.log("detail: " + JSON.stringify(s.detail));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const cmd = args._[0];
  const flags = args.flags;
  if (!cmd || cmd === "help" || flags.help) { usage(); process.exit(cmd ? 0 : 1); }

  const opts = {
    driver: typeof flags.driver === "string" ? flags.driver : process.env.BOOSTDEV_DRIVER || null,
    cdp: typeof flags.cdp === "string" ? flags.cdp : process.env.BOOSTDEV_CDP || null,
    target: typeof flags.target === "string" ? flags.target : process.env.BOOSTDEV_TARGET || "",
    host: typeof flags.host === "string" ? flags.host : null,
    url: DEFAULT_URL,
    wait: typeof flags.wait === "string" ? parseInt(flags.wait, 10) : 2500,
    json: Boolean(flags.json)
  };
  if (cmd === "serve") {
    // Run the local bridge relay in the foreground (Ctrl-C stops it).
    const serve = path.join(path.dirname(fileURLToPath(import.meta.url)), "serve.mjs");
    const r = spawnSync(process.execPath, [serve], { stdio: "inherit" });
    process.exit(r.status == null ? 0 : r.status);
  }

  if (cmd === "stop") {
    try {
      const res = await fetch("http://127.0.0.1:" + (process.env.BOOSTDEV_RELAY_PORT || "19989") + "/stop", { method: "POST" });
      console.log(res.ok ? "relay stopped" : "relay not running");
    } catch (_) {
      console.log("relay not running");
    }
    return;
  }

  if (!opts.driver) {
    // Prefer the bridge extension (own relay, browse-style outbound WebSocket)
    // when its relay is reachable; fall back to ego, then a raw CDP endpoint.
    opts.driver = opts.cdp ? "cdp" : "ego";
    try {
      const st = await (await fetch("http://127.0.0.1:" + (process.env.BOOSTDEV_RELAY_PORT || "19989") + "/status")).json();
      if (st && st.relay === "boostdev") opts.driver = "bridge";
    } catch (_) {}
  }

  const driver =
    opts.driver === "cdp" ? new CdpDriver(opts) :
    opts.driver === "bridge" ? new BridgeDriver(opts) :
    new EgoDriver(opts);
  if (driver.connect) await driver.connect();

  const readFile = (p) => {
    if (!p) return undefined;
    const abs = path.resolve(p);
    if (!existsSync(abs)) { console.error("boostdev: file not found: " + abs); process.exit(1); }
    return readFileSync(abs, "utf8");
  };

  const snapshot = async (withShot = false) => {
    const s = await driver.evalMain(`(${pageSnapshotFn.toString()})()`);
    if (flags.full) s.detail = await driver.evalMain(`(${pageDetailFn.toString()})()`);
    if (withShot) s.screenshot = await driver.shot();
    return s;
  };

  const effectiveHost = async () => {
    if (opts.host) return opts.host;
    try { return new URL(await driver.url()).hostname; } catch (_) { return ""; }
  };

  try {
    if (cmd === "close") { await driver.close(); console.log("closed"); return; }

    if (cmd === "open") {
      const u = args._[1];
      if (!u) throw new Error("open needs a URL");
      await driver.goto(u);
      const s = await snapshot(flags.shot);
      if (opts.json) return printJson(s);
      return printSnapshot(s, { verbose: true });
    }

    if (cmd === "reload") {
      await driver.reload(typeof flags.wait === "string" ? parseInt(flags.wait, 10) : opts.wait);
      const s = await snapshot(flags.shot);
      if (opts.json) return printJson(s);
      return printSnapshot(s, { verbose: true });
    }

    if (cmd === "eval") {
      const expr = args._.slice(1).join(" ");
      if (!expr) throw new Error("eval needs an expression");
      const v = await driver.evalMain(expr);
      return opts.json ? printJson(v) : console.log(typeof v === "string" ? v : JSON.stringify(v, null, 2));
    }

    if (cmd === "ext") {
      const expr = args._.slice(1).join(" ");
      if (!expr) throw new Error("ext needs an expression");
      const v = await driver.evalExt(expr);
      return opts.json ? printJson(v) : console.log(typeof v === "string" ? v : JSON.stringify(v, null, 2));
    }

    if (cmd === "logs") {
      const n = args._[1] && /^\d+$/.test(args._[1]) ? parseInt(args._[1], 10) : 20;
      const rows = typeof driver.logs === "function"
        ? await driver.logs(n)
        : JSON.parse(await driver.evalExt(logsExpr(n)));
      if (opts.json) return printJson(rows);
      if (!rows.length) return console.log("(no logs)");
      for (const l of rows) console.log(`${(l.timestamp || "").slice(11, 19)} [${l.source}] ${l.message}`);
      return;
    }

    if (cmd === "inject") {
      const js = readFile(args._[1]) || "";
      const cssPath = args._[2];
      const css = cssPath ? readFile(cssPath) : "";
      let jsRes;
      let cssRes = "empty";
      if (typeof driver.injectNative === "function") {
        const r = await driver.injectNative(js, css);
        jsRes = r.js;
        if (css) cssRes = r.css;
      } else {
        jsRes = await driver.evalMain(`(${injectJsFn.toString()})(${JSON.stringify(js)})`);
        if (css) cssRes = await driver.evalMain(`(${injectCssFn.toString()})(${JSON.stringify(css)})`);
      }
      await sleep(opts.wait);
      const s = await snapshot(flags.shot);
      if (opts.json) return printJson({ js: jsRes, css: cssRes, snapshot: s });
      console.log(`inject: js=${jsRes} css=${cssRes}`);
      return printSnapshot(s, { verbose: true });
    }

    if (cmd === "push") {
      const js = readFile(args._[1]) || "";
      const css = readFile(args._[2]) || "";
      const host = await effectiveHost();
      if (!host) throw new Error("could not determine host; pass --host");
      const store = typeof driver.push === "function"
        ? await driver.push(host, js, css)
        : JSON.parse(await driver.evalExt(pushExpr(host, js, css)));
      await driver.reload(opts.wait);
      const s = await snapshot(flags.shot);
      if (opts.json) return printJson({ storage: store, snapshot: s });
      console.log("storage: " + JSON.stringify(store));
      return printSnapshot(s, { verbose: true });
    }

    if (cmd === "clear") {
      const host = await effectiveHost();
      const store = typeof driver.clearHost === "function"
        ? await driver.clearHost(host)
        : JSON.parse(await driver.evalExt(clearExpr(host)));
      await driver.reload(opts.wait);
      const s = await snapshot(flags.shot);
      if (opts.json) return printJson({ storage: store, snapshot: s });
      console.log("storage: " + JSON.stringify(store));
      return printSnapshot(s, { verbose: true });
    }

    if (cmd === "status" || cmd === "page") {
      const s = await snapshot(flags.shot);
      let extInfo;
      try {
        const host = await effectiveHost();
        const st = typeof driver.hostStatus === "function"
          ? await driver.hostStatus(host)
          : JSON.parse(await driver.evalExt(hostStorageExpr(host)));
        extInfo = { available: true, host, storage: st };
      } catch (e) {
        extInfo = { available: false, reason: String(e.message || e) };
      }
      if (opts.json) return printJson({ driver: driver.kind, snapshot: s, boostExt: extInfo });
      printSnapshot(s, { verbose: true });
      if (extInfo.available) {
        const st = extInfo.storage;
        console.log(`boost ext: ${st.manifest.name} v${st.manifest.version}  host=${extInfo.host}  driver=${driver.kind}`);
        console.log(`boost storage: enabled=${st.enabled} js=${fmtBytes(st.jsBytes)} (${st.jsChunks} chunks) css=${fmtBytes(st.cssBytes)} (${st.cssChunks} chunks) modified=${st.modified}`);
      } else {
        console.log(`boost ext: unavailable (${extInfo.reason})  driver=${driver.kind}`);
      }
      return;
    }

    throw new Error("unknown command: " + cmd);
  } finally {
    if (driver.kind === "cdp") await driver.close().catch(() => {});
  }
}

function printJson(v) { console.log(JSON.stringify(v, null, 2)); }

main().catch((e) => { console.error("boostdev: " + (e && e.message ? e.message : e)); process.exit(1); });
