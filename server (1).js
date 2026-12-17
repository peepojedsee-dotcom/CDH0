// Heart Duel – Discord Activity server: หน้าเกม + ห้องออนไลน์ (/ws) + แชทโลก (/wc) + OAuth (/api/token)
const http=require('http'),fs=require('fs'),path=require('path'),zlib=require('zlib');
const {WebSocketServer}=require('ws');
const PORT=process.env.PORT||3000,CID=process.env.DISCORD_CLIENT_ID||'',SECRET=process.env.DISCORD_CLIENT_SECRET||'';
const find=f=>[path.join(__dirname,'public',f),path.join(__dirname,f)].find(p=>fs.existsSync(p));
const HTML=find('index.html');if(!HTML){console.error('ไม่พบ index.html: วางไว้ข้าง server.js หรือในโฟลเดอร์ public/');process.exit(1)}
const gz=zlib.gzipSync(fs.readFileSync(HTML,'utf8').replace(/YOUR_DISCORD_CLIENT_ID/g,CID||'YOUR_DISCORD_CLIENT_ID'),{level:6});
const strip=u=>((u||'/').split('?')[0].replace(/^\/\.proxy/,''))||'/';
const srv=http.createServer(async(req,res)=>{const u=strip(req.url);
 if(req.method==='POST'&&u==='/api/token'){let b='';req.on('data',c=>{b+=c;if(b.length>4096)req.destroy()});
  req.on('end',async()=>{try{const code=String(JSON.parse(b||'{}').code||'');
   const r=await fetch('https://discord.com/api/oauth2/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:CID,client_secret:SECRET,grant_type:'authorization_code',code})});
   const j=await r.json();res.writeHead(r.ok?200:400,{'Content-Type':'application/json'});res.end(JSON.stringify({access_token:j.access_token||null}))}
   catch(e){res.writeHead(500);res.end('{}')}});return}
 if(u==='/'||u==='/index.html'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Content-Encoding':'gzip','Cache-Control':'no-cache'});return res.end(gz)}
 if(u==='/sdk.js'){return fs.readFile(find('sdk.js')||'',(e,d)=>{if(e){res.writeHead(404);return res.end('run npm install')}res.writeHead(200,{'Content-Type':'application/javascript','Cache-Control':'public,max-age=86400'});res.end(d)})}
 if(u==='/healthz'){res.writeHead(200);return res.end('ok')}
 res.writeHead(404);res.end('not found')});
const G=new WebSocketServer({noServer:true,maxPayload:8192}),C=new WebSocketServer({noServer:true,maxPayload:2048});
srv.on('upgrade',(req,sock,head)=>{const u=strip(req.url),w=u==='/ws'?G:u==='/wc'?C:null;if(!w)return sock.destroy();w.handleUpgrade(req,sock,head,ws=>w.emit('connection',ws,req))});
const J=(ws,o)=>{if(ws.readyState===1)ws.send(JSON.stringify(o))};
const MAX=4,rooms=new Map();let uid=0;
const cleanMe=(m={})=>({name:String(m.name||'Player').slice(0,24),av:/^https:\/\/cdn\.discordapp\.com\//.test(m.av||'')?String(m.av).slice(0,200):'',c:m.c|0,l:m.l|0,s:String(m.s||'neon').slice(0,16),g:typeof m.g==='string'?m.g.slice(0,40):typeof m.g==='number'||typeof m.g==='boolean'?m.g:undefined});
const push=r=>{const members=[...r.m.values()].map(x=>({id:x.id,...x.me}));for(const x of r.m.values())J(x.ws,{t:'room',you:x.id,members,host:members[0].id})};
const rate=(ws,n,ms)=>{const t=Date.now();ws.q=(ws.q||[]).filter(x=>t-x<ms);ws.q.push(t);return ws.q.length<=n};
G.on('connection',ws=>{ws.id='u'+(++uid);ws.alive=true;ws.on('pong',()=>ws.alive=true);let room=null;
 ws.on('message',raw=>{let d;try{d=JSON.parse(raw)}catch(e){return}if(!rate(ws,80,5000))return;
  if(d.t==='join'&&!room){const code=String(d.room||'');if(!/^[\w-]{3,24}$/.test(code))return ws.close();
   let r=rooms.get(code);if(!r)rooms.set(code,r={m:new Map()});
   if(r.m.size>=MAX){J(ws,{t:'err',c:'full'});return ws.close()}
   room=r;r.code=code;r.m.set(ws.id,{id:ws.id,ws,me:cleanMe(d.me)});push(r)}
  else if(d.t==='msg'&&room&&d.d&&typeof d.d==='object'){for(const x of room.m.values())if(x.ws!==ws)J(x.ws,{t:'msg',d:d.d,from:ws.id})}});
 ws.on('close',()=>{if(!room)return;room.m.delete(ws.id);if(!room.m.size){rooms.delete(room.code);return}
  for(const x of room.m.values())J(x.ws,{t:'left',id:ws.id});push(room)})});
const hist=[];
C.on('connection',ws=>{ws.id='ws:'+(++uid);ws.alive=true;ws.on('pong',()=>ws.alive=true);J(ws,{t:'hi',id:ws.id});J(ws,{t:'hist',m:hist});
 ws.on('message',raw=>{let d;try{d=JSON.parse(raw)}catch(e){return}if(d.t!=='say'||!rate(ws,1,1200))return;
  const m={u:ws.id,n:String(d.n||'Player').slice(0,24),m:String(d.m||'').slice(0,80),t:Date.now(),src:'discord'};if(!m.m.trim())return;
  hist.push(m);if(hist.length>50)hist.shift();for(const c of C.clients)J(c,{t:'m',m})})});
setInterval(()=>{for(const w of [G,C])for(const ws of w.clients){if(!ws.alive)return ws.terminate();ws.alive=false;ws.ping()}},30000);
srv.listen(PORT,()=>console.log('Heart Duel server on :'+PORT));
