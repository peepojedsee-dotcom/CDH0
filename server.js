const http=require('http'),fs=require('fs'),zlib=require('zlib'),crypto=require('crypto'),{WebSocketServer}=require('ws');
const PORT=process.env.PORT||3000,CID=process.env.DISCORD_CLIENT_ID||'',SEC=process.env.DISCORD_CLIENT_SECRET||'';
let html=fs.readFileSync(__dirname+'/index.html','utf8');if(CID)html=html.replace('YOUR_DISCORD_CLIENT_ID',CID);
const file=(body,type)=>({raw:Buffer.from(body),gz:zlib.gzipSync(body),type});
const F={'/':file(html,'text/html; charset=utf-8'),'/sdk.js':file(fs.readFileSync(__dirname+'/sdk.js'),'text/javascript')};F['/index.html']=F['/'];
const server=http.createServer(async(q,r)=>{
 const p=q.url.split('?')[0].replace(/^\/\.proxy/,'')||'/';
 if(q.method==='POST'&&p==='/api/token'){let b='';for await(const c of q){b+=c;if(b.length>4000)return r.destroy()}
  try{const d=await(await fetch('https://discord.com/api/oauth2/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:CID,client_secret:SEC,grant_type:'authorization_code',code:JSON.parse(b).code})})).json();
   r.writeHead(d.access_token?200:400,{'Content-Type':'application/json'});return r.end(JSON.stringify({access_token:d.access_token}))}catch(e){r.writeHead(400);return r.end()}}
 const f=F[p];if(!f){r.writeHead(404);return r.end('not found')}
 const gz=/gzip/.test(q.headers['accept-encoding']||'');
 r.writeHead(200,{'Content-Type':f.type,'Cache-Control':'no-cache',...(gz?{'Content-Encoding':'gzip'}:{})});r.end(gz?f.gz:f.raw)});
const tx=(w,d)=>w.readyState===1&&w.send(JSON.stringify(d)),str=(v,n)=>String(v||'').slice(0,n);
const clean=x=>{x=x||{};return{name:str(x.name,16)||'ผู้เล่น',av:/^https:\/\/cdn\.discordapp\.com\/[\w\/.?=-]+$/.test(x.av)?x.av:'',c:x.c|0,l:x.l|0,s:str(x.s,12),g:/^[\w-]{1,20}$/.test(x.g)?x.g:''}};
/* game rooms */
const rooms=new Map();
function room(ws){let R,me;
 const up=()=>R.list.forEach(p=>tx(p.ws,{t:'room',you:p.m.id,members:R.list.map(x=>x.m),host:R.list[0].m.id}));
 ws.on('message',raw=>{let d;try{d=JSON.parse(raw)}catch(e){return}
  if(d.t==='join'&&!R){const k=str(d.room,12),x=rooms.get(k)||{k,list:[]};if(x.list.length>=4)return tx(ws,{t:'err',c:'full'});
   rooms.set(k,x);R=x;me={ws,m:{id:crypto.randomUUID(),...clean(d.me)}};R.list.push(me);up()}
  else if(d.t==='msg'&&R)R.list.forEach(p=>p!==me&&tx(p.ws,d))});
 ws.on('close',()=>{if(!R)return;R.list=R.list.filter(p=>p!==me);if(!R.list.length)return rooms.delete(R.k);up();R.list.forEach(p=>tx(p.ws,{t:'left',id:me.m.id}))})}
/* friends, DM, world chat */
const SAVE=__dirname+'/data.json';let DB={hd_world:{},hd_dm:{},hd_edges:{},hd_inv:{},hd_prof:{}};
try{Object.assign(DB,JSON.parse(fs.readFileSync(SAVE)))}catch(e){}
let timer;const save=()=>{clearTimeout(timer);timer=setTimeout(()=>fs.writeFile(SAVE,JSON.stringify(DB),()=>{}),2000)};
const dbs=new Set(),wcs=new Set(),mine=(k,u)=>String(k).split('__').includes(u);
const docs=(c,u)=>Object.entries(DB[c]).map(([id,v])=>({...v,id})).filter(d=>c==='hd_dm'?mine(d.k,u):c==='hd_edges'||c==='hd_inv'?mine(d.id,u):true).sort((a,b)=>(b.t||0)-(a.t||0));
const push=c=>{save();dbs.forEach(w=>w.uid&&tx(w,{c,docs:docs(c,w.uid)}))};
function addDoc(c,v){DB[c][Date.now().toString(36)+crypto.randomBytes(4).toString('hex')]=v;const ids=Object.keys(DB[c]);if(ids.length>500)delete DB[c][ids[0]];push(c)}
function world(u,n,m){const v={u,n:str(n,16),m:str(m,80),t:Date.now()};addDoc('hd_world',v);wcs.forEach(w=>tx(w,{t:'m',m:v}))}
function db(ws){dbs.add(ws);ws.on('close',()=>dbs.delete(ws));
 ws.on('message',raw=>{let d;try{d=JSON.parse(raw)}catch(e){return}const u=ws.uid,ok=r=>tx(ws,{id:d.id,r:r===undefined?null:r}),no=()=>tx(ws,{id:d.id,err:'permission denied'});
  if(d.op==='hello'){ws.uid='u'+crypto.createHash('sha256').update(str(d.key,100)).digest('hex').slice(0,20);ok(ws.uid);return Object.keys(DB).forEach(c=>tx(ws,{c,docs:docs(c,ws.uid)}))}
  if(!u)return no();
  if(d.op==='search'){const s=str(d.q,30).toLowerCase();return ok(Object.entries(DB.hd_prof).filter(([id,p])=>id===d.q||String(p.n).toLowerCase().includes(s)).slice(0,8).map(([id,p])=>({id,name:p.n})))}
  if(!Object.hasOwn(DB,d.c)||(d.v&&JSON.stringify(d.v).length>2000))return no();
  if(d.op==='add'){const v={...d.v,u};if(d.c==='hd_world'){world(u,v.n,v.m);return ok()}if(d.c!=='hd_dm'||!mine(v.k,u))return no();addDoc(d.c,v);return ok()}
  const k=str(d.k,90),own=d.c==='hd_prof'?k===u:(d.c==='hd_edges'||d.c==='hd_inv')&&mine(k,u);
  if(d.op==='get')return ok(d.c==='hd_prof'||own?DB[d.c][k]:null);
  if(!own||k==='__proto__')return no();
  if(d.op==='set')DB[d.c][k]={...d.v};else if(d.op==='update'&&DB[d.c][k])Object.assign(DB[d.c][k],d.v);else if(d.op==='del')delete DB[d.c][k];
  push(d.c);ok()})}
function wc(ws){const id='w'+crypto.randomBytes(8).toString('hex');wcs.add(ws);ws.on('close',()=>wcs.delete(ws));
 tx(ws,{t:'hi',id});tx(ws,{t:'hist',m:docs('hd_world').slice(0,60).reverse()});
 ws.on('message',raw=>{try{const d=JSON.parse(raw);if(d.t==='say'&&Date.now()-(ws.last||0)>800){ws.last=Date.now();world(id,d.n,d.m)}}catch(e){}})}
const wss=new WebSocketServer({noServer:true,maxPayload:65536}),R={'/ws':room,'/db':db,'/wc':wc};
server.on('upgrade',(q,s,h)=>{const f=R[q.url.split('?')[0].replace(/^\/\.proxy/,'')];if(!f)return s.destroy();wss.handleUpgrade(q,s,h,w=>{w.on('error',()=>{});f(w)})});
setInterval(()=>wss.clients.forEach(w=>w.ping()),25000);
server.listen(PORT,()=>console.log('Heart Duel on '+PORT));
