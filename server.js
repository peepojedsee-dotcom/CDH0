'use strict';
/* ============================================================
   Heart Duel – game server
   HTTP : GET /  /index.html  /sdk.js  /a_*.mp3(ถ้ามี)  /healthz      POST /api/token
   WS   : /ws  ห้องเล่นออนไลน์ (สูงสุด 4 คน)
          /wc  แชทโลก
          /db  ระบบเพื่อน · DM · โปรไฟล์ (เก็บเป็นไฟล์ JSON)

   รัน:  npm install && npm start
   ตัวแปรที่ตั้งได้ (ไม่ตั้งก็รันได้ ยกเว้นล็อกอิน Discord):
     PORT                   ค่าเริ่มต้น 3000
     DISCORD_CLIENT_ID      ┐ ใช้ตอนเล่นเป็น Discord Activity
     DISCORD_CLIENT_SECRET  ┘ (CLIENT_ID ต้องตรงกับ meta discord-client-id ใน index.html)
     DATA_FILE              ที่เก็บข้อมูลเพื่อน/แชท ค่าเริ่มต้น ./data.json
   Discord ตัด prefix /.proxy ให้เอง แต่ server นี้รองรับทั้งสองแบบ
   ============================================================ */
const http = require('http'), fs = require('fs'), path = require('path'), zlib = require('zlib'), crypto = require('crypto');
const { WebSocketServer } = require('ws');

const PORT = +process.env.PORT || 3000,
  DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data.json'),
  CLIENT_ID = process.env.DISCORD_CLIENT_ID || '',
  CLIENT_SECRET = process.env.DISCORD_CLIENT_SECRET || '';

/* ---------- helpers ---------- */
const rid = n => crypto.randomBytes(n).toString('hex'),
  clean = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, '').trim().slice(0, n),
  int = (x, lo, hi) => Math.max(lo, Math.min(hi, x | 0)),
  pk = (a, b) => a < b ? a + '__' + b : b + '__' + a,
  tx = (ws, o) => { if (ws.readyState === 1) ws.send(JSON.stringify(o)); },
  json = s => { try { return JSON.parse(s); } catch (e) { return null; } },
  // token bucket: cap = ส่งรัวได้กี่ครั้ง, per = เติมกี่ครั้ง/วินาที
  bk = (cap, per) => ({ n: cap, cap, per, t: Date.now() }),
  take = b => { const now = Date.now(); b.n = Math.min(b.cap, b.n + (now - b.t) / 1000 * b.per); b.t = now; if (b.n < 1) return false; b.n--; return true; },
  hostOf = o => { try { return new URL(o).hostname; } catch (e) { return ''; } },
  UID = /^[0-9a-f]{16}$/;

/* ---------- static files ---------- */
const FILES = new Map([['/', 'index.html'], ['/index.html', 'index.html'], ['/sdk.js', 'sdk.js']]),
  TYPES = { 'index.html': 'text/html; charset=utf-8', 'sdk.js': 'text/javascript; charset=utf-8' },
  cache = {};
// ไฟล์เสียงสำรอง a_xxx.mp3 (ปกติ index.html ฝังเสียงไว้ในตัวเองอยู่แล้ว)
const fileFor = u => FILES.get(u) || (/^\/a_[a-z0-9_]{1,20}\.mp3$/.test(u) ? u.slice(1) : null);
function getFile(name) {
  const p = path.join(__dirname, name);
  let st; try { st = fs.statSync(p); } catch (e) { return null; }
  const c = cache[name]; if (c && c.mtime === st.mtimeMs) return c;
  const raw = fs.readFileSync(p);
  return cache[name] = { mtime: st.mtimeMs, raw, gz: null, etag: '"' + crypto.createHash('sha1').update(raw).digest('hex').slice(0, 20) + '"' };
}
function serveFile(req, res, name) {
  const f = getFile(name);
  if (!f) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('not found'); }
  const h = { 'Content-Type': TYPES[name] || 'audio/mpeg', ETag: f.etag, 'Cache-Control': 'no-cache', Vary: 'Accept-Encoding', 'X-Content-Type-Options': 'nosniff' };
  if (req.headers['if-none-match'] === f.etag) { res.writeHead(304, h); return res.end(); }
  const out = (buf, enc) => { if (enc) h['Content-Encoding'] = enc; h['Content-Length'] = buf.length; res.writeHead(200, h); res.end(req.method === 'HEAD' ? undefined : buf); };
  if (name.endsWith('.mp3') || !/\bgzip\b/.test(req.headers['accept-encoding'] || '')) return out(f.raw);
  if (f.gz) return out(f.gz, 'gzip');
  zlib.gzip(f.raw, { level: 6 }, (e, b) => { if (e) return out(f.raw); f.gz = b; out(b, 'gzip'); });
}

/* ---------- Discord: แลก code เป็น access_token ---------- */
function readBody(req, max = 4096) {
  return new Promise((ok, no) => {
    let n = 0; const a = [];
    req.on('data', c => { n += c.length; if (n > max) { no(new Error('too big')); req.destroy(); } else a.push(c); });
    req.on('end', () => ok(Buffer.concat(a).toString()));
    req.on('error', no);
  });
}
async function token(req, res) {
  const j = (s, o) => { res.writeHead(s, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); };
  if (!CLIENT_ID || !CLIENT_SECRET) return j(500, { error: 'DISCORD_CLIENT_ID / DISCORD_CLIENT_SECRET not set' });
  try {
    const b = json(await readBody(req)), code = b && b.code;
    if (typeof code !== 'string' || !code || code.length > 200) return j(400, { error: 'bad code' });
    const r = await fetch('https://discord.com/api/oauth2/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, grant_type: 'authorization_code', code })
    });
    const d = await r.json();
    if (!r.ok || !d.access_token) return j(400, { error: 'discord rejected the code' });
    j(200, { access_token: d.access_token });
  } catch (e) { j(400, { error: 'bad request' }); }
}

const server = http.createServer((req, res) => {
  let u = (req.url || '/').split('?')[0]; if (u.startsWith('/.proxy')) u = u.slice(7) || '/';
  const get = req.method === 'GET' || req.method === 'HEAD';
  if (u === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }); return res.end('ok'); }
  if (u === '/api/token' && req.method === 'POST') return token(req, res);
  if (u === '/favicon.ico') { res.writeHead(204); return res.end(); }
  const fn = get && fileFor(u); if (fn) return serveFile(req, res, fn);
  res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('not found');
});

/* ============================================================
   /ws  ห้องเล่นออนไลน์
   client → {t:'join',room,me} · {t:'msg',d}
   server → {t:'room',you,members,host} · {t:'msg',d} · {t:'left',id} · {t:'err',c:'full'}
   ============================================================ */
const rooms = new Map();
const okAv = a => /^https:\/\/cdn\.discordapp\.com\/[\w\-./?=&%]{1,200}$/.test(a || '') ? a : '';
const mk = x => { x = x && typeof x === 'object' ? x : {}; return { name: clean(x.name, 16) || 'ผู้เล่น', av: okAv(x.av), c: int(x.c, 0, 99), l: int(x.l, 0, 99), s: clean(x.s, 12), g: /^[\w-]{1,20}$/.test(x.g || '') ? x.g : '' }; };
const roomSend = r => { const ms = r.members.map(x => ({ id: x.id, ...x.me })); for (const m of r.members) tx(m.ws, { t: 'room', you: m.id, members: ms, host: r.host }); };

function onRoom(ws) {
  let me = null, room = null; const b = bk(60, 30);
  ws.on('message', raw => {
    const d = json(raw); if (!d || typeof d !== 'object') return;
    if (d.t === 'join') {
      if (room) return;
      const code = String(d.room || '');
      if (!/^[1-9]\d{5}$/.test(code)) { tx(ws, { t: 'err', c: 'bad' }); return ws.close(); }
      let r = rooms.get(code); if (!r) { r = { code, members: [], host: null }; rooms.set(code, r); }
      if (r.members.length >= 4) { tx(ws, { t: 'err', c: 'full' }); setTimeout(() => ws.close(), 300); return; }
      me = { id: rid(4), ws, me: mk(d.me) }; r.members.push(me); if (!r.host) r.host = me.id; room = r; roomSend(r);
    } else if (d.t === 'msg' && room && d.d && typeof d.d === 'object') {
      if (!take(b)) return;
      for (const m of room.members) if (m !== me) tx(m.ws, { t: 'msg', d: d.d });
    }
  });
  ws.on('close', () => {
    if (!room) return; const r = room; room = null;
    r.members = r.members.filter(m => m !== me);
    if (!r.members.length) return void rooms.delete(r.code);
    if (r.host === me.id) r.host = r.members[0].id;
    for (const m of r.members) tx(m.ws, { t: 'left', id: me.id });
    roomSend(r);
  });
  ws.on('error', () => {});
}

/* ============================================================
   ที่เก็บข้อมูล (ใช้ร่วมกันระหว่าง /wc และ /db)
   hd_edges  เพื่อน        hd_inv   คำชวนเข้าห้อง   hd_prof  โปรไฟล์
   hd_world  แชทโลก (200 ข้อความล่าสุด)           hd_dm    แชทส่วนตัว (3000 ข้อความล่าสุด)
   ============================================================ */
const KEYED = ['hd_edges', 'hd_inv', 'hd_prof'], COLS = [...KEYED, 'hd_world', 'hd_dm'];
const DB = { hd_edges: new Map(), hd_inv: new Map(), hd_prof: new Map(), hd_world: [], hd_dm: [] };
function load() {
  try {
    const j = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    for (const c of KEYED) for (const [k, v] of Object.entries(j[c] || {})) DB[c].set(k, v);
    for (const c of ['hd_world', 'hd_dm']) if (Array.isArray(j[c])) DB[c] = j[c];
  } catch (e) { /* ยังไม่มีไฟล์ = เริ่มใหม่ */ }
}
let saveT = null;
const save = () => { if (!saveT) saveT = setTimeout(saveNow, 2000); };
function saveNow() {
  clearTimeout(saveT); saveT = null;
  try {
    const o = { hd_world: DB.hd_world, hd_dm: DB.hd_dm }; for (const c of KEYED) o[c] = Object.fromEntries(DB[c]);
    const t = DATA_FILE + '.tmp'; fs.writeFileSync(t, JSON.stringify(o)); fs.renameSync(t, DATA_FILE);
  } catch (e) { console.error('save failed:', e.message); }
}

const inEdge = (e, u) => !!e && (e.a === u || e.b === u);
// ข้อมูลที่ client แต่ละคน "เห็น" (กรองฝั่งเซิร์ฟเวอร์ ไม่ส่งของคนอื่น)
function snap(c, uid) {
  switch (c) {
    case 'hd_edges': return [...DB.hd_edges].filter(([, e]) => inEdge(e, uid)).map(([id, e]) => ({ id, ...e }));
    case 'hd_inv': { const now = Date.now(); return [...DB.hd_inv].filter(([, i]) => (i.from === uid || i.to === uid) && now - i.t < 9e5).map(([id, i]) => ({ id, ...i })); }
    case 'hd_prof': {
      const ids = new Set([uid]);
      for (const e of DB.hd_edges.values()) if (inEdge(e, uid)) ids.add(e.a === uid ? e.b : e.a);
      for (const m of DB.hd_world.slice(-60)) ids.add(m.u);
      return [...ids].filter(i => DB.hd_prof.has(i)).map(id => ({ id, ...DB.hd_prof.get(id) }));
    }
    case 'hd_world': return DB.hd_world.slice(-60).reverse();                                                      // ใหม่ → เก่า
    case 'hd_dm': return DB.hd_dm.filter(m => m.k.split('__').includes(uid)).slice(-200).reverse();
  }
  return [];
}

/* ---- push snapshot ให้ /db ที่ล็อกอินแล้ว (รวมเป็นก้อนทุก 40ms, ส่งเฉพาะที่เปลี่ยน) ---- */
const dbc = new Set(), dirty = new Set(); let flushT = null;
const touch = (...cs) => { cs.forEach(c => dirty.add(c)); if (!flushT) flushT = setTimeout(flush, 40); };
function push(cn, c) { const docs = snap(c, cn.uid), s = JSON.stringify(docs); if (cn.last[c] === s) return; cn.last[c] = s; tx(cn.ws, { c, docs }); }
function flush() { flushT = null; const cs = [...dirty]; dirty.clear(); for (const cn of dbc) for (const c of cs) push(cn, c); }

/* ============================================================
   /wc  แชทโลก
   server → {t:'hi',id} · {t:'hist',m:[เก่า→ใหม่]} · {t:'m',m}      client → {t:'say',n,m}
   ============================================================ */
const wcs = new Set();
function addWorld(doc) {
  DB.hd_world.push(doc); if (DB.hd_world.length > 200) DB.hd_world.splice(0, DB.hd_world.length - 200);
  for (const w of wcs) tx(w, { t: 'm', m: doc });
  touch('hd_world', 'hd_prof'); save();
}
function onWorld(ws) {
  const id = 'ws:' + rid(6), b = bk(2, 0.8);
  wcs.add(ws); tx(ws, { t: 'hi', id }); tx(ws, { t: 'hist', m: DB.hd_world.slice(-60) });
  ws.on('message', raw => {
    const d = json(raw); if (!d || d.t !== 'say') return;
    const m = clean(d.m, 80); if (!m || !take(b)) return;
    addWorld({ id: rid(8), u: id, n: clean(d.n, 24) || 'ผู้เล่น', m, t: Date.now(), ...(ws.dc ? { src: 'discord' } : {}) });
  });
  ws.on('close', () => wcs.delete(ws)); ws.on('error', () => {});
}

/* ============================================================
   /db  ฐานข้อมูลเล็ก ๆ สำหรับระบบเพื่อน (หน้าตาเหมือน Firestore ที่ client ใช้)
   client → {id,op,...}   ops: hello add get set update del search
   server → {id,r} หรือ {id,err}   และ push {c,docs} เมื่อข้อมูลเปลี่ยน
   ตัวตน: client ส่งกุญแจลับ (hd_key) → uid = sha256(key) 16 ตัวแรก
   ============================================================ */
const fail = m => { const e = new Error(m); e.pub = true; throw e; },
  deny = () => fail('permission denied'), bad = () => fail('invalid data');
const prof = (v, o) => ({ n: clean(v.n, 24) || o.n || 'ผู้เล่น', c: int(v.c, 0, 99), l: int(v.l, 0, 99), g: int(v.g, 0, 1e7), w: int(v.w, 0, 1e7), seen: Date.now() });
function chatDoc(cn, v, dm) {
  if (!v || typeof v !== 'object') bad();
  const m = clean(v.m, 80); if (!m) bad();
  const doc = { id: rid(8), u: cn.uid, n: clean(v.n, 24) || 'ผู้เล่น', m, t: Date.now(), c: int(v.c, 0, 99), l: int(v.l, 0, 99) };
  if (cn.dc) doc.src = 'discord';
  if (dm) {
    const key = String(v.k || ''), p = key.split('__');
    if (p.length !== 2 || !p.includes(cn.uid) || key !== pk(p[0], p[1])) bad();
    const e = DB.hd_edges.get(key); if (!e || e.s !== 'f') deny();   // DM ได้เฉพาะเพื่อนกัน
    doc.k = key;
  }
  return doc;
}

const OPS = Object.assign(Object.create(null), {
  add(cn, { c, v }) {
    if (!take(cn.chat)) fail('too fast');
    if (c === 'hd_world') { const d = chatDoc(cn, v, false); addWorld(d); return d.id; }
    if (c === 'hd_dm') { const d = chatDoc(cn, v, true); DB.hd_dm.push(d); if (DB.hd_dm.length > 3000) DB.hd_dm.splice(0, DB.hd_dm.length - 3000); touch('hd_dm'); save(); return d.id; }
    deny();
  },
  get(cn, { c, k }) {
    k = String(k || '');
    if (c === 'hd_edges') { const e = DB.hd_edges.get(k); if (!e) return null; if (!inEdge(e, cn.uid)) deny(); return { id: k, ...e }; }
    if (c === 'hd_inv') { const i = DB.hd_inv.get(k); if (!i) return null; if (i.from !== cn.uid && i.to !== cn.uid) deny(); return { id: k, ...i }; }
    if (c === 'hd_prof') { const p = DB.hd_prof.get(k); return p ? { id: k, ...p } : null; }
    deny();
  },
  set(cn, { c, k, v }) {
    k = String(k || ''); if (!v || typeof v !== 'object') bad();
    if (c === 'hd_prof') { if (k !== cn.uid) deny(); DB.hd_prof.set(k, prof(v, DB.hd_prof.get(k) || {})); touch('hd_prof'); save(); return true; }
    if (c === 'hd_edges') {
      const a = String(v.a || ''), b = String(v.b || '');
      if (!UID.test(a) || !UID.test(b) || a >= b || k !== a + '__' + b || (a !== cn.uid && b !== cn.uid)) deny();
      if (v.s !== 'p' || v.from !== cn.uid || DB.hd_edges.has(k)) deny();
      if (!DB.hd_prof.has(a === cn.uid ? b : a)) fail('user not found');
      const mine = [...DB.hd_edges.values()].filter(e => inEdge(e, cn.uid));
      if (mine.length >= 300 || mine.filter(e => e.s === 'f').length >= 100) fail('friend list full');
      DB.hd_edges.set(k, { a, b, na: clean(v.na, 24) || 'ผู้เล่น', nb: clean(v.nb, 24) || 'ผู้เล่น', s: 'p', from: cn.uid, t: Date.now() });
      touch('hd_edges', 'hd_prof'); save(); return true;
    }
    if (c === 'hd_inv') {
      const to = String(v.to || '');
      if (!UID.test(to) || k !== cn.uid + '__' + to || v.from !== cn.uid) deny();
      DB.hd_inv.set(k, { from: cn.uid, to, fn: clean(v.fn, 24), code: /^\d{6}$/.test(v.code) ? v.code : '', t: Date.now() });
      touch('hd_inv'); save(); return true;
    }
    deny();
  },
  update(cn, { c, k, v }) {
    k = String(k || ''); if (!v || typeof v !== 'object') bad();
    if (c === 'hd_edges') {   // เฉพาะ "ผู้รับ" กดรับเพื่อนได้ (p → f)
      const e = DB.hd_edges.get(k); if (!e) fail('not found'); if (!inEdge(e, cn.uid)) deny();
      if (v.s !== 'f' || Object.keys(v).length !== 1) deny();
      if (e.s === 'f') return true;
      if (e.from === cn.uid) deny();
      e.s = 'f'; touch('hd_edges'); save(); return true;
    }
    if (c === 'hd_prof') { if (k !== cn.uid) deny(); const o = DB.hd_prof.get(k) || {}; DB.hd_prof.set(k, prof({ ...o, ...v }, o)); touch('hd_prof'); save(); return true; }
    deny();
  },
  del(cn, { c, k }) {
    k = String(k || '');
    if (c === 'hd_edges') { const e = DB.hd_edges.get(k); if (e && !inEdge(e, cn.uid)) deny(); DB.hd_edges.delete(k); touch('hd_edges', 'hd_prof'); }
    else if (c === 'hd_inv') { const i = DB.hd_inv.get(k); if (i && i.from !== cn.uid && i.to !== cn.uid) deny(); DB.hd_inv.delete(k); touch('hd_inv'); }
    else if (c === 'hd_prof') { if (k !== cn.uid) deny(); DB.hd_prof.delete(k); touch('hd_prof'); }
    else deny();
    save(); return true;
  },
  search(cn, { q }) {
    if (!take(cn.srch)) fail('too fast');
    q = clean(q, 60).toLowerCase(); if (!q) return [];
    const out = [], ex = DB.hd_prof.get(q); if (ex) out.push({ id: q, name: ex.n });
    for (const [id, p] of DB.hd_prof) { if (out.length >= 8) break; if (id !== q && p.n && p.n.toLowerCase().includes(q)) out.push({ id, name: p.n }); }
    return out;
  }
});

function onDb(ws) {
  const cn = { ws, uid: null, last: {}, dc: !!ws.dc, ops: bk(40, 20), chat: bk(3, 1), srch: bk(4, 1) };
  const reply = (id, r, err) => tx(ws, err ? { id, err } : { id, r });
  ws.on('message', raw => {
    const d = json(raw); if (!d || typeof d !== 'object' || typeof d.op !== 'string') return;
    const id = d.id;
    if (!take(cn.ops)) return reply(id, 0, 'rate limited');
    try {
      if (d.op === 'hello') {
        const key = String(d.key || ''); if (!/^[0-9a-f]{16,96}$/.test(key)) fail('invalid key');
        cn.uid = crypto.createHash('sha256').update(key).digest('hex').slice(0, 16); dbc.add(cn);
        reply(id, cn.uid); for (const c of COLS) push(cn, c); return;
      }
      if (!cn.uid) fail('hello first');
      const f = OPS[d.op]; if (!f) fail('unknown op');
      reply(id, f(cn, d));
    } catch (e) {
      if (!e.pub) console.error('db error:', e);
      reply(id, 0, e.pub ? e.message : 'server error');
    }
  });
  ws.on('close', () => dbc.delete(cn)); ws.on('error', () => {});
}

/* ---------- WebSocket upgrade ---------- */
const ROUTES = new Map([['/ws', onRoom], ['/wc', onWorld], ['/db', onDb]]);
const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
server.on('upgrade', (req, sock, head) => {
  let u = (req.url || '').split('?')[0]; if (u.startsWith('/.proxy')) u = u.slice(7);
  const h = ROUTES.get(u);
  if (!h) { sock.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n'); return sock.destroy(); }
  wss.handleUpgrade(req, sock, head, ws => {
    ws.alive = true; ws.on('pong', () => { ws.alive = true; });
    ws.dc = /\.discordsays\.com$/i.test(hostOf(req.headers.origin));   // เปิดมาจาก Discord Activity
    h(ws, req);
  });
});
// ping ทุก 30 วิ กันการเชื่อมต่อค้าง/โดนตัดเงียบ ๆ ที่ proxy
setInterval(() => { for (const ws of wss.clients) { if (!ws.alive) { ws.terminate(); continue; } ws.alive = false; try { ws.ping(); } catch (e) {} } }, 30000).unref();
// ลบคำชวนที่หมดอายุ (15 นาที)
setInterval(() => { const now = Date.now(); let ch = false; for (const [k, i] of DB.hd_inv) if (now - i.t > 9e5) { DB.hd_inv.delete(k); ch = true; } if (ch) { touch('hd_inv'); save(); } }, 60000).unref();

load();
if (require.main === module) {
  server.listen(PORT, () => console.log('Heart Duel server on :' + PORT + (CLIENT_ID && CLIENT_SECRET ? ' (Discord login ready)' : ' (Discord login off: set DISCORD_CLIENT_ID / DISCORD_CLIENT_SECRET)')));
  const bye = () => { saveNow(); process.exit(0); }; process.on('SIGTERM', bye); process.on('SIGINT', bye);
}
module.exports = { server, onRoom, onWorld, onDb, DB, rooms, saveNow };
