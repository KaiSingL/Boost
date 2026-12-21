#!/usr/bin/env node
// boostdev serve — dependency-free local relay for the boostdev bridge extension.
//
// The bridge extension (tools/boostdev/bridge) dials out to
// ws://127.0.0.1:19989/bridge (localhost only) and authenticates with a token
// file. The relay forwards CLI commands to chrome.debugger CDP on the dev tab.
// Everything is stdlib: node:http, node:crypto, node:fs.
//
// Run: node tools/boostdev/serve.mjs   (stays in foreground; Ctrl-C stops it)

import { createServer } from "node:http";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { randomBytes, createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STATE_DIR = path.join(HERE, "state");
const TOKEN_FILE = path.join(STATE_DIR, "token");
const PORT = parseInt(process.env.BOOSTDEV_RELAY_PORT || "19989", 10);
const BRIDGE_PATH = "/bridge";

if (!existsSync(STATE_DIR)) mkdirSync(STATE_DIR, { recursive: true });
if (!existsSync(TOKEN_FILE)) writeFileSync(TOKEN_FILE, randomBytes(24).toString("hex"), { mode: 0o600 });
const TOKEN = readFileSync(TOKEN_FILE, "utf8").trim();

// --- minimal RFC 6455 WebSocket server (server->client text only) -----------

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

function encodeFrame(text) {
  const payload = Buffer.from(text, "utf8");
  const len = payload.length;
  let header;
  // Server->client frames must be unmasked (RFC 6455 §5.1).
  if (len < 126) {
    header = Buffer.alloc(2);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[1] = 127;
    header.writeUInt32BE(0, 2);
    header.writeUInt32BE(len, 6);
  }
  header[0] = 0x81; // FIN + text
  return Buffer.concat([header, payload]);
}

function parseFrame(buf, state) {
  // Returns {opcode, payload} or null if incomplete. state tracks partial data.
  if (!buf.length) return null;
  const opcode = buf[0] & 0x0f;
  const masked = (buf[1] & 0x80) !== 0;
  let len = buf[1] & 0x7f;
  let off = 2;
  if (len === 126) {
    if (buf.length < off + 2) return null;
    len = buf.readUInt16BE(off); off += 2;
  } else if (len === 127) {
    if (buf.length < off + 8) return null;
    len = Number(buf.readBigUInt64BE(off)); off += 8;
  }
  const maskKey = masked ? buf.subarray(off, off + 4) : null;
  if (masked) off += 4;
  if (buf.length < off + len) return null;
  const payload = buf.subarray(off, off + len);
  if (masked) {
    for (let i = 0; i < payload.length; i++) payload[i] ^= maskKey[i % 4];
  }
  state.consume(off + len);
  return { opcode, payload: payload.toString("utf8") };
}

class WsConn {
  constructor(socket) {
    this.socket = socket;
    this.state = { buf: Buffer.alloc(0), consume: (n) => { this.state.buf = this.state.buf.subarray(n); } };
    this.onmessage = null;
    this.onclose = null;
    this.closed = false;
    socket.on("data", (chunk) => this.onData(chunk));
    socket.on("close", () => this.onClosed());
    socket.on("error", () => this.onClosed());
  }
  onData(chunk) {
    this.state.buf = Buffer.concat([this.state.buf, chunk]);
    if (this.state.buf.length > 4 * 1024 * 1024) { this.close(); return; }
    for (;;) {
      let frame;
      try { frame = parseFrame(this.state.buf, this.state.stateless ? null : this.state); } catch (_) { this.close(); return; }
      if (!frame) return;
      if (frame.opcode === 0x8) { this.close(); return; } // close
      if (frame.opcode === 0x9) { // ping -> pong
        const pong = Buffer.alloc(2); pong[0] = 0x8a; pong[1] = 0;
        try { this.socket.write(pong); } catch (_) {}
        continue;
      }
      if (frame.opcode === 0x1 && this.onmessage) this.onmessage(frame.payload);
    }
  }
  send(text) {
    if (this.closed) return false;
    try { this.socket.write(encodeFrame(text)); return true; } catch (_) { return false; }
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    try { this.socket.end(); } catch (_) {}
    this.onClosed();
  }
  onClosed() {
    if (this.closed && this.onclose) { const f = this.onclose; this.onclose = null; f(); }
    this.closed = true;
  }
  get readyState() { return this.closed ? 3 : 1; }
}

// --- relay state --------------------------------------------------------------

let ext = null; // WsConn to the bridge extension
let connectedAt = null;
let nextId = 1;
const pending = new Map();

const ROOT = path.join(HERE, "..", "..");

function writeConfig() {
  // Pure JSON (fetched, never executed) read by the bridge inside Boost's
  // service worker. Git-ignored and excluded from release zips: normal
  // installs never have it, so the bridge stays dormant.
  const file = path.join(ROOT, "bridge-config.json");
  writeFileSync(file, JSON.stringify({
    relay: "boostdev",
    url: "ws://127.0.0.1:" + PORT + BRIDGE_PATH,
    token: TOKEN
  }, null, 2) + "\n");
}

const server = createServer((req, res) => {
  res.setHeader("content-type", "application/json");
  if (req.url === "/status") {
    res.end(JSON.stringify({
      relay: "boostdev", port: PORT, connected: !!ext && ext.readyState === 1,
      connectedAt, bridge: ext && ext.hello ? ext.hello : null
    }));
    return;
  }
  if (req.url === "/cmd" && req.method === "POST") {
    let body = "";
    req.on("data", (d) => { body += d; if (body.length > 32 * 1024 * 1024) req.destroy(); });
    req.on("end", async () => {
      let msg = null;
      try { msg = JSON.parse(body); } catch (_) {}
      if (!msg || typeof msg.op !== "string") {
        res.statusCode = 400;
        res.end(JSON.stringify({ ok: false, error: "bad request" }));
        return;
      }
      try {
        const result = await call(msg.op, msg.args || {});
        res.end(JSON.stringify({ ok: true, result }));
      } catch (e) {
        res.statusCode = 502;
        res.end(JSON.stringify({ ok: false, error: e.message || String(e) }));
      }
    });
    return;
  }
  if (req.url === "/stop" && req.method === "POST") {
    res.end(JSON.stringify({ ok: true }));
    setTimeout(() => process.exit(0), 100);
    return;
  }
  res.statusCode = 404;
  res.end(JSON.stringify({ error: "not found" }));
});

server.on("upgrade", (req, socket, head) => {
  const url = req.url || "";
  if (!url.startsWith(BRIDGE_PATH)) { socket.destroy(); return; }
  const key = req.headers["sec-websocket-key"];
  if (!key) { socket.destroy(); return; }
  const accept = createHash("sha1").update(key + GUID).digest("base64");
  socket.write(
    "HTTP/1.1 101 Switching Protocols\r\n" +
    "Upgrade: websocket\r\n" +
    "Connection: Upgrade\r\n" +
    "Sec-WebSocket-Accept: " + accept + "\r\n\r\n"
  );
  socket.setNoDelay(true);
  const conn = new WsConn(socket);
  conn.onmessage = (text) => onExtMessage(conn, text);
  conn.onclose = () => {
    if (ext === conn) { ext = null; connectedAt = null; log("bridge disconnected"); }
  };
  if (head && head.length) conn.onData(head);
});

function onExtMessage(conn, text) {
  let msg;
  try { msg = JSON.parse(text); } catch (_) { return; }
  if (msg.type === "hello") {
    if (msg.token !== TOKEN) { conn.close(); return; }
    if (ext && ext !== conn && ext.readyState === 1) { try { ext.close(); } catch (_) {} }
    ext = conn;
    connectedAt = new Date().toISOString();
    conn.hello = { extVersion: msg.extVersion, kind: msg.kind };
    log("bridge extension connected");
    return;
  }
  if (msg.id != null && pending.has(msg.id)) {
    const p = pending.get(msg.id);
    pending.delete(msg.id);
    clearTimeout(p.timer);
    if (msg.ok) p.resolve(msg.result);
    else p.reject(new Error(msg.error || "bridge error"));
  }
}

function call(op, args = {}) {
  return new Promise((resolve, reject) => {
    if (!ext || ext.readyState !== 1) {
      reject(new Error("bridge extension not connected: load tools/boostdev/bridge as an unpacked extension in Edge (chrome://extensions → Load unpacked), then retry"));
      return;
    }
    const id = nextId++;
    const msg = { id, op, args };
    const timer = setTimeout(() => {
      if (pending.has(id)) { pending.delete(id); reject(new Error("bridge command timeout: " + op)); }
    }, 120000);
    pending.set(id, { resolve, reject, timer });
    if (!ext.send(JSON.stringify(msg))) {
      pending.delete(id); clearTimeout(timer);
      reject(new Error("bridge connection lost"));
    }
  });
}

function log(...a) { console.log("[boostdev]", ...a); }

const keepAlive = setInterval(() => {
  if (ext && ext.readyState === 1) {
    // protocol-level ping frame
    try { ext.socket.write(Buffer.from([0x89, 0x00])); } catch (_) {}
  }
}, 20000);
keepAlive.unref?.();

server.listen(PORT, "127.0.0.1", () => {
  writeConfig();
  log("relay listening on ws://127.0.0.1:" + PORT + BRIDGE_PATH);
  log("bridge config written: bridge-config.json (reload Boost in chrome://extensions once after adding bridge.js)");
});

export { call, server };
