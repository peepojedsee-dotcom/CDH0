// Heart Duel — เซิร์ฟเวอร์เกม + ห้องออนไลน์ + ล็อกอิน Discord
const http=require('http'),fs=require('fs'),path=require('path'),zlib=require('zlib'),crypto=require('crypto');
const {WebSocketServer}=require('ws');
try{process.loadEnvFile(path.join(__dirname,'.env'))}catch{}
const PORT=process.env.PORT||3000,ID=process.env.DISCORD_CLIENT_ID||'',SECRET=process.env.DISCORD_CLIENT_SECRET||'';

const find=name=>{const p=path.join(__dirname,'public',name);return fs.existsSync(p)?p:path.join(__dirname,name)};
const load=(name,type,fix=s=>s)=>{const raw=Buffer.from(fix(fs.readFileSync(find(name),'utf8')));
  return{raw,gz:zlib.gzipSync(raw),type,tag:'"'+crypto.createHash('sha1').update(raw).digest('hex')+'"'}};
const FILES={'/':load('index.html','text/html; charset=utf-8',s=>ID?s.replace('YOUR_DISCORD_CLIENT_ID',ID):s),
  '/sdk.js':load('sdk.js','text/javascript; charset=utf-8')};

const json=(res,code,o)=>{res.writeHead(code,{'Content-Type':'application/json'});res.end(JSON.stringify(o))};
function token(req,res){let body='';
  req.on('data',d=>{body+=d;if(body.length>4096)req.destroy()});
  req.on('end',async()=>{try{
    const {code}=JSON.parse(body);
    const r=await fetch('https://discord.com/api/oauth2/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},
      body:new URLSearchParams({client_id:ID,client_secret:SECRET,grant_type:'authorization_code',code})});
    const j=await r.json();
    if(!j.access_token){console.error('token error',j);return json(res,400,{error:'token'})}
    json(res,200,{access_token:j.access_token});
  }catch(e){console.error(e);json(res,400,{error:'bad request'})}})}

const server=http.createServer((req,res)=>{
  const p=req.url.split('?')[0].replace(/^\/\.proxy/,'')||'/';
  if(p==='/api/token'&&req.method==='POST')return token(req,res);
  const f=FILES[p==='/index.html'?'/':p];
  if(!f){res.writeHead(404);return res.end('not found')}
  const h={'Content-Type':f.type,'Cache-Control':'no-cache',ETag:f.tag,Vary:'Accept-Encoding'};
  if(req.headers['if-none-match']===f.tag){res.writeHead(304,h);return res.end()}
  const gz=/\bgzip\b/.test(req.headers['accept-encoding']||'');
  if(gz)h['Content-Encoding']='gzip';
  res.writeHead(200,h);res.end(gz?f.gz:f.raw)});

// ---------- ห้องออนไลน์ (สูงสุด 4 คน) ----------
const rooms=new Map();
const word=(v,d)=>/^[a-z]{1,12}$/.test(v)?v:d;
const clean=m=>({name:String(m.name||'ผู้เล่น').slice(0,32),
  av:/^https:\/\/cdn\.discordapp\.com\/[\w\/.?=-]+$/.test(m.av)?m.av:'',
  c:m.c|0,l:m.l|0,s:word(m.s,'neon'),g:word(m.g,'neon')});
const send=(ws,o)=>{if(ws.readyState===1)ws.send(JSON.stringify(o))};
const relay=(room,o,except)=>room.list.forEach(x=>x!==except&&send(x,o));
const sync=room=>room.list.forEach(x=>send(x,{t:'room',you:x.id,host:room.list[0].id,members:room.list.map(y=>({id:y.id,...y.me}))}));

const wss=new WebSocketServer({server,maxPayload:64*1024});
wss.on('connection',ws=>{
  ws.id=crypto.randomUUID();ws.alive=true;ws.on('pong',()=>ws.alive=true);ws.on('error',()=>{});
  ws.on('message',raw=>{let m;try{m=JSON.parse(raw)}catch{return}
    if(!m)return;
    if(m.t==='join'&&!ws.room){
      const code=String(m.room||'').slice(0,100);if(!code)return;
      let room=rooms.get(code);if(!room)rooms.set(code,room={list:[],started:false});
      if(room.started||room.list.length>=4){send(ws,{t:'err',c:'full'});return ws.close()}
      ws.room=code;ws.me=clean(m.me||{});room.list.push(ws);return sync(room)}
    const room=rooms.get(ws.room);if(!room||m.t!=='msg'||!m.d)return;
    if(m.d.k==='start'){if(room.list[0]!==ws)return;room.started=true}
    relay(room,{t:'msg',d:m.d},ws)});
  ws.on('close',()=>{const room=rooms.get(ws.room);if(!room)return;
    room.list=room.list.filter(x=>x!==ws);
    if(!room.list.length)return rooms.delete(ws.room);
    relay(room,{t:'left',id:ws.id});sync(room)})});
setInterval(()=>wss.clients.forEach(ws=>{if(!ws.alive)return ws.terminate();ws.alive=false;ws.ping()}),30000);

server.listen(PORT,()=>console.log('Heart Duel พร้อมที่ http://localhost:'+PORT));
