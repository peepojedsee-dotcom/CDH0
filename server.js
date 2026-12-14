'use strict';
/**
 * Heart Duel – Discord Activity server
 *
 *  - เสิร์ฟไฟล์เกมจากโฟลเดอร์ public/ (ใส่ Client ID ให้อัตโนมัติ)
 *  - POST /api/token  : แลก OAuth code -> access_token (เก็บ Client Secret ไว้ฝั่งเซิร์ฟเวอร์)
 *  - WS   /ws         : ห้องเล่นออนไลน์ สูงสุด 4 คน ตามโปรโตคอลที่เกมใช้อยู่แล้ว
 *
 * ต้องใช้ Node 18+  |  ติดตั้ง: npm install  |  รัน: npm start
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

/* ------------------------------------------------------------------ .env */
(function loadEnv() {
  try {
    const txt = fs.readFileSync(path.join(__dirname, '.env'), 'utf8');
    for (const line of txt.split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
      if (!m) continue;
      let v = m[2];
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
      if (!(m[1] in process.env)) process.env[m[1]] = v;
    }
  } catch (e) { /* ไม่มี .env ก็ใช้ environment variables ของระบบ */ }
})();

const PORT = Number(process.env.PORT) || 3000;
const CLIENT_ID = /^\d{5,30}$/.test((process.env.DISCORD_CLIENT_ID || '').trim()) ? process.env.DISCORD_CLIENT_ID.trim() : '';
const CLIENT_SECRET = (process.env.DISCORD_CLIENT_SECRET || '').trim();
const PUBLIC_DIR = fs.existsSync(path.join(__dirname, 'public')) ? path.join(__dirname, 'public') : __dirname;
const FLAT = PUBLIC_DIR === __dirname; // ไฟล์เกมวางไว้ข้าง server.js (ไม่มีโฟลเดอร์ public)
const MAX_PLAYERS = 4;
const MAX_ROOMS = 500;
const MAX_SOCKETS = 3000;

/* ------------------------------------------------------------ หน้าเกม (HTML) */
const SDK_OLD_URL = '/.proxy/cdn/npm/@discord/embedded-app-sdk@1/+esm';
const SDK_NEW_URL = '/.proxy/discord-sdk.js';
let page = null; // { file, mtimeMs, buf, gzP }

function findGameFile() {
  try {
    const idx = path.join(PUBLIC_DIR, 'index.html');
    if (fs.existsSync(idx)) return idx;
    const f = fs.readdirSync(PUBLIC_DIR).find((n) => n.toLowerCase().endsWith('.html'));
    return f ? path.join(PUBLIC_DIR, f) : null;
  } catch (e) { return null; }
}

function loadPage() {
  const file = findGameFile();
  if (!file) return null;
  const st = fs.statSync(file);
  if (page && page.file === file && page.mtimeMs === st.mtimeMs) return page;
  let html = fs.readFileSync(file, 'utf8');
  const notes = [];
  if (CLIENT_ID) {
    const re = /(<meta\s+name=["']discord-client-id["']\s+content=["'])[^"']*/i;
    if (re.test(html)) { html = html.replace(re, (m, p1) => p1 + CLIENT_ID); notes.push('ใส่ Client ID แล้ว'); }
    else notes.push('⚠ ไม่พบ <meta name="discord-client-id"> ในไฟล์เกม');
  }
  if (html.includes(SDK_OLD_URL)) {
    html = html.split(SDK_OLD_URL).join(SDK_NEW_URL);
    notes.push('ใช้ Discord SDK จากเซิร์ฟเวอร์ตัวเอง (ไม่ต้องตั้ง mapping /cdn)');
  }
  page = { file, mtimeMs: st.mtimeMs, buf: Buffer.from(html, 'utf8'), gzP: null };
  console.log(`[game] โหลด ${path.basename(file)} (${(page.buf.length / 1048576).toFixed(1)} MB) – ${notes.join(' | ') || 'ไม่ได้แก้ไขอะไร'}`);
  return page;
}

function getGz(p) {
  if (!p.gzP) p.gzP = new Promise((ok, no) => zlib.gzip(p.buf, { level: 6 }, (e, b) => (e ? no(e) : ok(b))));
  return p.gzP;
}

async function servePage(req, res) {
  let p;
  try { p = loadPage(); } catch (e) { console.error(e); }
  if (!p) return text(res, 500, 'ไม่พบไฟล์เกม index.html: ให้อัปโหลด index.html และ discord-sdk.js ไว้ที่เดียวกับ server.js (หรือใส่ในโฟลเดอร์ public)');
  const headers = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', Vary: 'Accept-Encoding' };
  let body = p.buf;
  if (/\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
    try { body = await getGz(p); headers['Content-Encoding'] = 'gzip'; } catch (e) { body = p.buf; }
  }
  headers['Content-Length'] = body.length;
  res.writeHead(200, headers);
  res.end(req.method === 'HEAD' ? undefined : body);
}

/* ------------------------------------------------------------- ไฟล์ static */
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.mp4': 'video/mp4', '.webm': 'video/webm',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};

const FLAT_OK = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.ico', '.mp3', '.ogg', '.wav', '.mp4', '.webm', '.woff', '.woff2']);

function serveStatic(req, res, pathname) {
  let rel;
  try { rel = decodeURIComponent(pathname); } catch (e) { return text(res, 400, 'bad request'); }
  if (rel.includes('\0') || rel.split('/').some((s) => s.startsWith('.'))) return text(res, 404, 'not found');
  const file = path.join(PUBLIC_DIR, rel);
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return text(res, 404, 'not found');
  if (FLAT) { // โฟลเดอร์ปนกับโค้ดเซิร์ฟเวอร์ จึงอนุญาตเฉพาะ SDK, ไฟล์เกม และไฟล์สื่อเท่านั้น
    const ext = path.extname(file).toLowerCase(), g0 = findGameFile();
    const isGame = g0 && path.resolve(g0) === path.resolve(file);
    if (rel.split('/').includes('node_modules')) return text(res, 404, 'not found');
    if (!isGame && path.basename(file) !== 'discord-sdk.js' && !FLAT_OK.has(ext)) return text(res, 404, 'not found');
  }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return text(res, 404, 'not found');
    const g = findGameFile();
    if (g && path.resolve(g) === path.resolve(file)) return servePage(req, res); // ไฟล์เกมต้องผ่านการใส่ Client ID เสมอ
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': 'public, max-age=300',
    });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
}

/* ------------------------------------------------------------ helper HTTP */
function text(res, code, msg) {
  res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(msg);
}
function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}
function readBody(req, limit) {
  return new Promise((ok, no) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > limit) { no(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => ok(Buffer.concat(chunks).toString('utf8')));
    req.on('error', no);
  });
}

/* --------------------------------------------- POST /api/token (Discord OAuth) */
async function handleToken(req, res) {
  if (req.method !== 'POST') return json(res, 405, { error: 'method_not_allowed' });
  if (!CLIENT_ID || !CLIENT_SECRET) {
    console.error('[token] ยังไม่ได้ตั้ง DISCORD_CLIENT_ID / DISCORD_CLIENT_SECRET');
    return json(res, 500, { error: 'server_not_configured' });
  }
  let code;
  try { code = JSON.parse(await readBody(req, 4096)).code; } catch (e) { return json(res, 400, { error: 'bad_request' }); }
  if (typeof code !== 'string' || !code || code.length > 512) return json(res, 400, { error: 'bad_code' });
  try {
    const r = await fetch('https://discord.com/api/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, grant_type: 'authorization_code', code }),
      signal: AbortSignal.timeout(8000),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok || typeof data.access_token !== 'string') {
      console.warn('[token] Discord ปฏิเสธ:', r.status, data.error || '', data.error_description || '');
      return json(res, 400, { error: 'discord_rejected' });
    }
    return json(res, 200, { access_token: data.access_token });
  } catch (e) {
    console.warn('[token] เชื่อมต่อ Discord ไม่ได้:', e.message);
    return json(res, 502, { error: 'discord_unreachable' });
  }
}

/* ---------------------------------------------------------------- HTTP server */
const server = http.createServer((req, res) => {
  let pathname;
  try { pathname = new URL(req.url, 'http://x').pathname; } catch (e) { return text(res, 400, 'bad request'); }
  pathname = pathname.replace(/^\/\.proxy(?=\/|$)/, '') || '/'; // เผื่อกรณี path ติด /.proxy มา
  if (pathname === '/api/token') return void handleToken(req, res);
  if (pathname === '/healthz') {
    return json(res, 200, { ok: true, rooms: rooms.size, sockets: wss.clients.size, clientId: !!CLIENT_ID, clientSecret: !!CLIENT_SECRET });
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return text(res, 405, 'method not allowed');
  if (pathname === '/' || pathname === '/index.html') return void servePage(req, res);
  serveStatic(req, res, pathname);
});

/* ----------------------------------------------------------- ห้องออนไลน์ (WS) */
const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024, perMessageDeflate: false });
const rooms = new Map(); // key -> { key, members: [conn], seats: [id|null x4] }

const ID_RE = /^[A-Za-z0-9_-]{1,24}$/;
const AV_RE = /^https:\/\/cdn\.discordapp\.com\/[A-Za-z0-9/_.-]{1,160}(\?[A-Za-z0-9=&_.-]{0,40})?$/;
const ROOM_RE = /^[A-Za-z0-9_.:-]{1,100}$/;
const clampInt = (v, max) => { v = Math.floor(Number(v)); return Number.isFinite(v) ? Math.max(0, Math.min(max, v)) : 0; };
const stripCtl = (s) => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '');

// ข้อมูลผู้เล่นมาจากฝั่ง client ถือว่าเชื่อถือไม่ได้ จึงตรวจทุกช่องก่อนส่งต่อ
function cleanMe(me) {
  me = me && typeof me === 'object' ? me : {};
  const out = {
    name: stripCtl(me.name).trim().slice(0, 32) || 'Player',
    av: typeof me.av === 'string' && AV_RE.test(me.av) ? me.av : '',
    c: clampInt(me.c, 99),
    l: clampInt(me.l, 99),
    s: typeof me.s === 'string' && ID_RE.test(me.s) ? me.s : 'neon',
  };
  if (typeof me.g === 'string' && ID_RE.test(me.g)) out.g = me.g;
  return out;
}
const pub = (m) => ({ id: m.id, name: m.name, av: m.av, c: m.c, l: m.l, s: m.s, g: m.g });
const sendTo = (conn, obj) => { if (conn.ws.readyState === 1) conn.ws.send(JSON.stringify(obj)); };

function findRoom(code) {
  if (rooms.has(code)) return rooms.get(code);
  // เกมโชว์รหัสห้องแค่ 6 ตัวท้าย ให้พิมพ์ 6 ตัวท้ายเข้าห้องของ Discord ได้ด้วย
  if (code.length <= 8) for (const [k, r] of rooms) if (k.endsWith(code)) return r;
  return null;
}

function broadcastRoom(room) {
  const members = room.members.map(pub), host = room.members[0].id;
  for (const m of room.members) sendTo(m, { t: 'room', you: m.id, members, host });
}

function handleJoin(conn, msg) {
  if (conn.room) return;
  const code = typeof msg.room === 'string' ? msg.room.trim() : '';
  if (!ROOM_RE.test(code)) return conn.ws.close(1008, 'bad room');
  let room = findRoom(code);
  if (!room) {
    if (rooms.size >= MAX_ROOMS) { sendTo(conn, { t: 'err', c: 'busy' }); return conn.ws.close(1013, 'busy'); }
    room = { key: code, members: [], seats: [] };
    rooms.set(code, room);
  }
  if (room.members.length >= MAX_PLAYERS) { sendTo(conn, { t: 'err', c: 'full' }); return conn.ws.close(1000, 'full'); }
  Object.assign(conn, cleanMe(msg.me));
  conn.room = room;
  room.members.push(conn);
  clearTimeout(conn.joinTimer);
  broadcastRoom(room);
  console.log(`[room ${room.key.slice(-6)}] + ${conn.name} (${room.members.length}/${MAX_PLAYERS})`);
}

function handleLeave(conn) {
  clearTimeout(conn.joinTimer);
  const room = conn.room;
  if (!room) return;
  conn.room = null;
  const i = room.members.indexOf(conn);
  if (i >= 0) room.members.splice(i, 1);
  console.log(`[room ${room.key.slice(-6)}] - ${conn.name} (${room.members.length}/${MAX_PLAYERS})`);
  if (!room.members.length) { rooms.delete(room.key); return; }
  for (const m of room.members) sendTo(m, { t: 'left', id: conn.id });
  broadcastRoom(room); // สมาชิกคนแรกในลิสต์ = โฮสต์ (ถ้าโฮสต์ออก คนถัดไปจะได้เป็นโฮสต์)
}

function cleanStart(room, d) {
  if (!Array.isArray(d.asg) || d.asg.length !== 4) return null;
  if (!Number.isInteger(d.seed) || d.seed < 0 || d.seed > 2147483647) return null;
  const byId = new Map(room.members.map((m) => [m.id, m]));
  const used = new Set();
  const asg = d.asg.map((a) => {
    a = a && typeof a === 'object' ? a : {};
    if (a.e) return { e: 1, c: 0, l: 0, s: 'neon' };
    const o = { c: clampInt(a.c, 99), l: clampInt(a.l, 99), s: typeof a.s === 'string' && ID_RE.test(a.s) ? a.s : 'neon', u: null };
    if (typeof a.g === 'string' && ID_RE.test(a.g)) o.g = a.g;
    const m = typeof a.u === 'string' ? byId.get(a.u) : null;
    if (m && !used.has(m.id)) { used.add(m.id); o.u = m.id; o.nm = m.name; }
    return o;
  });
  return { k: 'start', seed: d.seed, asg };
}

function handleMsg(conn, msg) {
  const room = conn.room, d = msg.d;
  if (!room || !d || typeof d !== 'object') return;
  let out;
  if (d.k === 'start') {
    if (room.members[0] !== conn) return; // เฉพาะโฮสต์เท่านั้นที่เริ่มเกมได้
    out = cleanStart(room, d);
    if (!out) return;
    room.seats = out.asg.map((a) => a.u || null);
  } else if (d.k === 'chat') {
    const v = stripCtl(d.v).trim().slice(0, 200);
    if (!v) return;
    out = { k: 'chat', n: conn.name, v }; // ชื่อผู้พูดใช้ชื่อที่เซิร์ฟเวอร์รู้เอง ปลอมไม่ได้
  } else if (d.k === 'keep' || d.k === 'dec') {
    const i = Number(d.i);
    if (!Number.isInteger(i) || room.seats[i] !== conn.id) return; // ส่งแทนที่นั่งคนอื่นไม่ได้
    const v = d.k === 'keep' ? (d.v === 0 || d.v === 1 ? d.v : null) : (d.v === 'play' || d.v === 'pass' ? d.v : null);
    if (v === null) return;
    out = { k: d.k, m: clampInt(d.m, 1e6), r: clampInt(d.r, 1e6), i, v };
  } else return;
  for (const m of room.members) if (m !== conn) sendTo(m, { t: 'msg', d: out });
}

wss.on('connection', (ws) => {
  const conn = { ws, id: crypto.randomBytes(4).toString('hex'), room: null, name: 'Player', av: '', c: 0, l: 0, s: 'neon', g: undefined, tokens: 40, last: Date.now() };
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  conn.joinTimer = setTimeout(() => { if (!conn.room) ws.close(1008, 'join timeout'); }, 10000);
  ws.on('message', (data, isBinary) => {
    if (isBinary) return;
    const now = Date.now(); // จำกัดความถี่ข้อความ กันสแปม
    conn.tokens = Math.min(40, conn.tokens + ((now - conn.last) / 1000) * 15); conn.last = now;
    if (conn.tokens < 1) return;
    conn.tokens -= 1;
    let msg;
    try { msg = JSON.parse(data.toString('utf8')); } catch (e) { return; }
    if (!msg || typeof msg !== 'object') return;
    if (msg.t === 'join') handleJoin(conn, msg);
    else if (msg.t === 'msg') handleMsg(conn, msg);
  });
  ws.on('close', () => handleLeave(conn));
  ws.on('error', () => {});
});

server.on('upgrade', (req, socket, head) => {
  let pathname = '';
  try { pathname = new URL(req.url, 'http://x').pathname.replace(/^\/\.proxy(?=\/|$)/, ''); } catch (e) { /* ignore */ }
  if (pathname !== '/ws' || wss.clients.size >= MAX_SOCKETS) { socket.destroy(); return; }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
});

// ping ทุก 25 วินาที กันพร็อกซีตัดการเชื่อมต่อตอนเงียบ และเก็บกวาดคนที่หลุดไปแล้ว
const hb = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) { ws.terminate(); continue; }
    ws.isAlive = false;
    try { ws.ping(); } catch (e) { /* ignore */ }
  }
}, 25000);
hb.unref();

/* ------------------------------------------------------------------- start */
server.listen(PORT, () => {
  console.log(`\n🎴 Heart Duel พร้อมแล้วที่ http://localhost:${PORT}`);
  if (!CLIENT_ID) console.warn('⚠ ยังไม่ได้ตั้ง DISCORD_CLIENT_ID (ตัวเลขล้วน) – เกมจะรันได้แต่ไม่ล็อกอิน Discord');
  if (!CLIENT_SECRET) console.warn('⚠ ยังไม่ได้ตั้ง DISCORD_CLIENT_SECRET – /api/token จะใช้ไม่ได้');
  if (!findGameFile()) console.error('❌ ไม่พบไฟล์เกม index.html – อัปโหลดไว้ข้าง server.js หรือในโฟลเดอร์ public');
  if (!fs.existsSync(path.join(PUBLIC_DIR, 'discord-sdk.js'))) console.error('❌ ไม่พบ discord-sdk.js – ต้องอัปโหลดไว้ที่เดียวกับไฟล์เกม');
  try { loadPage(); } catch (e) { console.error('โหลดไฟล์เกมไม่สำเร็จ:', e.message); }
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => { console.log(`\n${sig} – ปิดเซิร์ฟเวอร์`); server.close(); for (const ws of wss.clients) ws.close(1001); setTimeout(() => process.exit(0), 500).unref(); });
}
