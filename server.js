'use strict';
/* Heart Duel – เซิร์ฟเวอร์เกม (Discord Activity)
   เสิร์ฟ index.html + sdk.js และมี WebSocket 3 ช่อง: /ws ห้องเล่น · /wc แชทโลก · /db เพื่อน/ข้อความส่วนตัว
   รัน: npm install && npm start  (ตัวแปร: PORT, DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET, DATA_FILE) */
const http = require('http'), fs = require('fs'), path = require('path'), zlib = require('zlib'), crypto = require('crypto');
const { WebSocketServer } = require('ws');

const PORT = +process.env.PORT || 3000;
const CID = process.env.DISCORD_CLIENT_ID || '', CSEC = process.env.DISCORD_CLIENT_SECRET || '';
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data.json');
const rid = n => crypto.randomBytes(n).toString('hex');
const clean = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, n);

/* ---------- ไฟล์หน้าเว็บ ---------- */
function loadFile(name, fix) {
  let buf = fs.readFileSync(path.join(__dirname, name));
  if (fix) buf = Buffer.from(fix(buf.toString('utf8')), 'utf8');
  return { buf, gz: zlib.gzipSync(buf, { level: 6 }), etag: '"' + crypto.createHash('sha1').update(buf).digest('hex').slice(0, 20) + '"' };
}
const FILES = {
  '/': ['index.html', 'text/html; charset=utf-8', 'no-cache', t => {
    // ใส่เลขรุ่นให้ไฟล์ใหญ่ เปิดเกมครั้งต่อไปไม่ต้องโหลดใหม่
    t = t.replace(/(src|href)="(data1\.js|data2\.js|fonts\.css)"/g, (m, a, n) => `${a}="${n}?v=${(cache[n] || (cache[n] = loadFile(n))).etag.slice(1, 9)}"`);
    return CID ? t.replace('YOUR_DISCORD_CLIENT_ID', CID) : t;
  }],
  '/sdk.js': ['sdk.js', 'text/javascript; charset=utf-8', 'public, max-age=3600'],
  '/fonts.css': ['fonts.css', 'text/css; charset=utf-8', 'no-cache'],
  '/data1.js': ['data1.js', 'text/javascript; charset=utf-8', 'no-cache'],
  '/data2.js': ['data2.js', 'text/javascript; charset=utf-8', 'no-cache'],
};
FILES['/index.html'] = FILES['/'];
const cache = {};
function serve(req, res, key) {
  const [name, type, cc, fix] = FILES[key];
  const f = cache[name] || (cache[name] = loadFile(name, fix));
  const h = { 'Content-Type': type, 'Cache-Control': req.url.includes('v=' + f.etag.slice(1, 9)) ? 'public, max-age=31536000, immutable' : cc, ETag: f.etag, Vary: 'Accept-Encoding' };
  if (req.headers['if-none-match'] === f.etag) { res.writeHead(304, h); return res.end(); }
  const gz = /\bgzip\b/.test(req.headers['accept-encoding'] || '');
  if (gz) h['Content-Encoding'] = 'gzip';
  const body = gz ? f.gz : f.buf; h['Content-Length'] = body.length;
  res.writeHead(200, h); res.end(req.method === 'HEAD' ? undefined : body);
}

/* ---------- Discord: แลก code เป็น access_token ---------- */
async function token(req, res) {
  let raw = ''; for await (const c of req) { raw += c; if (raw.length > 4096) return json(res, 413, { error: 'too large' }); }
  try {
    const { code } = JSON.parse(raw || '{}');
    if (!CID || !CSEC) return json(res, 500, { error: 'ยังไม่ได้ตั้ง DISCORD_CLIENT_ID / DISCORD_CLIENT_SECRET' });
    const r = await fetch('https://discord.com/api/oauth2/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: CID, client_secret: CSEC, grant_type: 'authorization_code', code: String(code || '') })
    });
    const d = await r.json();
    if (!r.ok || !d.access_token) return json(res, 400, { error: d.error_description || d.error || 'token failed' });
    json(res, 200, { access_token: d.access_token });
  } catch (e) { json(res, 400, { error: 'bad request' }); }
}
const json = (res, code, o) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); };

const server = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname.replace(/^\/\.proxy(?=\/|$)/, '') || '/';
  try {
    if ((req.method === 'GET' || req.method === 'HEAD') && FILES[p]) return serve(req, res, p);
    if (p === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok'); }
    if (p === '/api/token' && req.method === 'POST') return token(req, res);
    if (p === '/favicon.ico') { res.writeHead(204); return res.end(); }
    res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('not found');
  } catch (e) { console.error(e); res.writeHead(500); res.end('error'); }
});

/* ---------- WebSocket ---------- */
const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
server.on('upgrade', (req, sock, head) => {
  const p = new URL(req.url, 'http://x').pathname.replace(/^\/\.proxy(?=\/|$)/, '');
  const h = { '/ws': roomConn, '/wc': worldConn, '/db': dbConn }[p];
  if (!h) return sock.destroy();
  wss.handleUpgrade(req, sock, head, ws => { ws.alive = true; ws.on('pong', () => ws.alive = true); ws.hits = []; h(ws); });
});
setInterval(() => wss.clients.forEach(ws => { if (!ws.alive) return ws.terminate(); ws.alive = false; try { ws.ping() } catch (e) { } }), 25000);
const send = (ws, o) => { if (ws.readyState === 1) try { ws.send(JSON.stringify(o)) } catch (e) { } };
const flood = (ws, max = 120, win = 10000) => { const n = Date.now(); ws.hits = ws.hits.filter(t => n - t < win); ws.hits.push(n); return ws.hits.length > max; };
const parse = d => { try { return JSON.parse(d) } catch (e) { return null } };

/* /ws — ห้องเล่น (สูงสุด 4 คน · คนแรกคือเจ้าห้อง) */
const rooms = new Map();
const mk = x => { x = x || {}; return { name: clean(x.name, 16) || 'ผู้เล่น', av: /^https:\/\/cdn\.discordapp\.com\//.test(x.av || '') ? String(x.av).slice(0, 200) : '', c: x.c | 0, l: x.l | 0, s: clean(x.s, 12), g: /^[\w-]{1,20}$/.test(x.g || '') ? x.g : '' }; };
function roomConn(ws) {
  let R = null, id = null;
  const push = () => { const list = R.order.map(i => ({ id: i, ...R.m.get(i).me })); R.order.forEach(i => send(R.m.get(i).ws, { t: 'room', you: i, members: list, host: R.order[0] })); };
  ws.on('message', d => {
    if (flood(ws, 300)) return ws.close();
    const m = parse(d); if (!m) return;
    if (m.t === 'join' && !R) {
      const code = clean(m.room, 64); if (!code) return;
      R = rooms.get(code) || { code, m: new Map(), order: [] };
      if (R.order.length >= 4) { send(ws, { t: 'err', c: 'full' }); R = null; return setTimeout(() => ws.close(), 300); }
      rooms.set(code, R); do id = rid(4); while (R.m.has(id));
      R.m.set(id, { ws, me: mk(m.me) }); R.order.push(id); push();
    } else if (m.t === 'msg' && R && JSON.stringify(m).length < 20000)
      R.order.forEach(i => i !== id && send(R.m.get(i).ws, m));
  });
  ws.on('close', () => {
    if (!R || !id) return; R.m.delete(id); R.order = R.order.filter(i => i !== id);
    if (!R.order.length) return rooms.delete(R.code);
    R.order.forEach(i => send(R.m.get(i).ws, { t: 'left', id })); push();
  });
}

/* /wc — แชทโลก */
const world = [], wcs = new Set();
function worldConn(ws) {
  const id = 'ws:' + rid(4); let last = 0; wcs.add(ws);
  send(ws, { t: 'hi', id }); send(ws, { t: 'hist', m: world.slice(-60) });
  ws.on('message', d => {
    const m = parse(d); if (!m || m.t !== 'say' || Date.now() - last < 1200) return;
    const text = clean(m.m, 80); if (!text) return; last = Date.now();
    const msg = { u: id, n: clean(m.n, 16) || 'ผู้เล่น', m: text, t: last };
    world.push(msg); if (world.length > 200) world.shift();
    wcs.forEach(c => send(c, { t: 'm', m: msg }));
  });
  ws.on('close', () => wcs.delete(ws));
}

/* /db — เพื่อน · คำชวน · โปรไฟล์ · ข้อความส่วนตัว (เก็บในไฟล์ DATA_FILE) */
const COLS = ['hd_edges', 'hd_inv', 'hd_prof', 'hd_world', 'hd_dm'];
let DB = {}; try { DB = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')) } catch (e) { }
COLS.forEach(c => DB[c] = DB[c] || {});
let saving = 0;
const save = () => { if (saving) return; saving = setTimeout(() => { saving = 0; const t = DATA_FILE + '.tmp'; fs.writeFile(t, JSON.stringify(DB), e => { if (!e) fs.rename(t, DATA_FILE, () => { }); }); }, 2000); };
const dbs = new Set();
const involves = (d, u) => d && (d.a === u || d.b === u);
const view = (c, u) => {
  const all = Object.entries(DB[c]).map(([id, v]) => ({ id, ...v }));
  if (c === 'hd_edges') return all.filter(d => involves(d, u));
  if (c === 'hd_inv') return all.filter(d => d.to === u || d.from === u);
  if (c === 'hd_prof') { const peers = new Set([u]); Object.values(DB.hd_edges).forEach(e => { if (involves(e, u)) peers.add(e.a === u ? e.b : e.a) }); return all.filter(d => peers.has(d.id)); }
  const lim = c === 'hd_world' ? 60 : 200;
  return all.filter(d => c !== 'hd_dm' || (typeof d.k === 'string' && d.k.split('__').includes(u))).sort((a, b) => (b.t || 0) - (a.t || 0)).slice(0, lim);
};
const snap = (ws, cols = COLS) => ws.uid && cols.forEach(c => send(ws, { c, docs: view(c, ws.uid) }));
let pend = 0; const changed = () => { save(); if (pend) return; pend = setTimeout(() => { pend = 0; dbs.forEach(w => snap(w)); }, 60); };
setInterval(() => { const n = Date.now(); let ch = 0; for (const k in DB.hd_inv) if (n - (DB.hd_inv[k].t || 0) > 9e5) { delete DB.hd_inv[k]; ch = 1 } if (ch) changed(); }, 60000);
const trim = (c, max) => { const ks = Object.keys(DB[c]); if (ks.length > max) ks.sort((a, b) => (DB[c][a].t || 0) - (DB[c][b].t || 0)).slice(0, ks.length - max).forEach(k => delete DB[c][k]); };
const okKey = k => typeof k === 'string' && /^[\w:.-]{1,80}$/.test(k);

function dbOp(ws, m) {
  const u = ws.uid, { op, c, k, v } = m;
  if (op === 'hello') {
    const key = typeof m.key === 'string' && m.key.length >= 8 && m.key.length <= 200 ? m.key : rid(16);
    ws.uid = 'u' + crypto.createHash('sha256').update(key).digest('hex').slice(0, 11); dbs.add(ws); setTimeout(() => snap(ws), 30); return ws.uid;
  }
  if (!u) throw new Error('hello first');
  if (op === 'search') {
    const q = clean(m.q, 60).toLowerCase(); if (!q) return [];
    return Object.entries(DB.hd_prof).filter(([id, p]) => id === m.q || (p.n || '').toLowerCase().includes(q)).slice(0, 8).map(([id, p]) => ({ id, name: p.n || 'ผู้เล่น' }));
  }
  if (!COLS.includes(c)) throw new Error('bad collection');
  if (op === 'add') {
    if (!v || typeof v !== 'object' || JSON.stringify(v).length > 600) throw new Error('bad data');
    if (c === 'hd_world') { if (Date.now() - (ws.lastAdd || 0) < 1200) throw new Error('slow down'); ws.lastAdd = Date.now(); const id = rid(6); DB.hd_world[id] = { u, n: clean(v.n, 16) || 'ผู้เล่น', m: clean(v.m, 80), t: Date.now(), src: 'game' }; trim('hd_world', 500); changed(); return id; }
    if (c === 'hd_dm') { if (typeof v.k !== 'string' || !v.k.split('__').includes(u)) throw new Error('permission denied'); if (Date.now() - (ws.lastAdd || 0) < 600) throw new Error('slow down'); ws.lastAdd = Date.now(); const id = rid(6); DB.hd_dm[id] = { ...v, m: clean(v.m, 80), t: Date.now() }; trim('hd_dm', 3000); changed(); return id; }
    throw new Error('permission denied');
  }
  if (!okKey(k)) throw new Error('bad key');
  const cur = DB[c][k];
  if (op === 'get') return cur && (c === 'hd_prof' || (c === 'hd_edges' && involves(cur, u)) || (c === 'hd_inv' && (cur.to === u || cur.from === u))) ? { id: k, ...cur } : null;
  if (op === 'set') {
    if (!v || typeof v !== 'object' || JSON.stringify(v).length > 600) throw new Error('bad data');
    if (c === 'hd_prof') { if (k !== u) throw new Error('permission denied'); DB.hd_prof[k] = { n: clean(v.n, 16), c: v.c | 0, l: v.l | 0, g: v.g | 0, w: v.w | 0, seen: Date.now() }; }
    else if (c === 'hd_edges') {
      if (!involves(v, u) || (cur && !involves(cur, u))) throw new Error('permission denied');
      if (Object.values(DB.hd_edges).filter(e => involves(e, u)).length >= 300 && !cur) throw new Error('limit');
      DB.hd_edges[k] = { a: clean(v.a, 40), b: clean(v.b, 40), na: clean(v.na, 16), nb: clean(v.nb, 16), s: v.s === 'f' ? 'f' : 'p', from: u, t: Date.now() };
    } else if (c === 'hd_inv') {
      if (!k.startsWith(u + '__')) throw new Error('permission denied');
      DB.hd_inv[k] = { from: u, to: clean(v.to, 40), fn: clean(v.fn, 16), code: clean(v.code, 12), t: Date.now() };
    } else throw new Error('permission denied');
    changed(); return true;
  }
  if (op === 'update') {
    if (c !== 'hd_edges' || !cur || !involves(cur, u) || cur.s !== 'p' || cur.from === u || (v && v.s) !== 'f') throw new Error('permission denied');
    cur.s = 'f'; changed(); return true;
  }
  if (op === 'del') {
    if (!cur) return true;
    if ((c === 'hd_edges' && involves(cur, u)) || (c === 'hd_inv' && (cur.to === u || cur.from === u))) { delete DB[c][k]; changed(); return true; }
    throw new Error('permission denied');
  }
  throw new Error('bad op');
}
function dbConn(ws) {
  ws.on('message', d => {
    if (flood(ws, 200)) return ws.close();
    const m = parse(d); if (!m || typeof m.op !== 'string') return;
    try { const r = dbOp(ws, m); send(ws, { id: m.id, r: r === undefined ? null : r }); } catch (e) { send(ws, { id: m.id, err: String(e.message || e) }); }
  });
  ws.on('close', () => dbs.delete(ws));
}
for (const [n, , , fix] of Object.values(FILES)) cache[n] = cache[n] || loadFile(n, fix); // เตรียมไฟล์ตั้งแต่เปิดเซิร์ฟเวอร์
server.listen(PORT, () => console.log('Heart Duel server on :' + PORT));
