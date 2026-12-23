const http=require('http'),fs=require('fs'),path=require('path'),zlib=require('zlib'),crypto=require('crypto');
const {WebSocketServer}=require('ws');
const PORT=process.env.PORT||3000,ID=process.env.DISCORD_CLIENT_ID||'',SECRET=process.env.DISCORD_CLIENT_SECRET||'';
const STORE=path.join(__dirname,'db.json'),JS='text/javascript; charset=utf-8';
const sha=x=>crypto.createHash('sha1').update(x).digest('hex');
const str=(x,n)=>String(x??'').slice(0,n);

/* static files: compressed once, cached by ETag */
const FILES={};
const add=(url,body,type)=>FILES[url]={type,body,gz:zlib.gzipSync(body),tag:'"'+sha(body)+'"'};
let html=fs.readFileSync(path.join(__dirname,'index.html'),'utf8');
if(ID)html=html.replace('YOUR_DISCORD_CLIENT_ID',ID);
FILES['/index.html']=add('/',Buffer.from(html),'text/html; charset=utf-8');
for(const f of fs.readdirSync(__dirname))if(/^data\d+\.js$/.test(f))add('/'+f,fs.readFileSync(path.join(__dirname,f)),JS);
try{const r=require('esbuild').buildSync({entryPoints:[path.join(__dirname,'sdk.js')],bundle:true,format:'esm',minify:true,write:false,logLevel:'silent'});
  add('/sdk.js',Buffer.from(r.outputFiles[0].contents),JS)}catch(e){console.warn('Discord SDK build failed:',e.message)}
const route=u=>u.split('?')[0].replace(/^\/\.proxy/,'')||'/';

const server=http.createServer(async(req,res)=>{
  const url=route(req.url),end=(c,b,h)=>{res.writeHead(c,h);res.end(b)};
  if(url==='/healthz')return end(200,'ok');
  if(url==='/api/token'&&req.method==='POST'){
    try{let body='';for await(const c of req){body+=c;if(body.length>4096)return end(413)}
      const r=await fetch('https://discord.com/api/oauth2/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},
        body:new URLSearchParams({client_id:ID,client_secret:SECRET,grant_type:'authorization_code',code:JSON.parse(body).code})});
      const j=await r.json();return end(r.ok?200:400,JSON.stringify({access_token:j.access_token}),{'Content-Type':'application/json'});
    }catch(e){return end(400)}
  }
  const f=FILES[url];if(!f)return end(404,'not found');
  const h={'Content-Type':f.type,'Cache-Control':'no-cache',ETag:f.tag,Vary:'Accept-Encoding'};
  if((req.headers['if-none-match']||'').includes(f.tag))return end(304,undefined,h);
  if(/gzip/.test(req.headers['accept-encoding']||''))return end(200,f.gz,{...h,'Content-Encoding':'gzip'});
  end(200,f.body,h);
});

/* saved data */
let DB={wc:[],c:{}};try{DB={...DB,...JSON.parse(fs.readFileSync(STORE,'utf8'))}}catch(e){}
let timer;const save=()=>{timer=timer||setTimeout(()=>{timer=0;fs.writeFile(STORE+'.tmp',JSON.stringify(DB),e=>{if(!e)fs.rename(STORE+'.tmp',STORE,()=>{})})},1000)};
const tx=(ws,o)=>{if(ws.readyState===1)ws.send(JSON.stringify(o))};
const listen=(ws,fn)=>{let n=0,t=0;ws.on('message',raw=>{const now=Date.now();if(now-t>1000){t=now;n=0}if(++n>60)return;try{fn(JSON.parse(raw))}catch(e){console.warn(e.message)}})};

/* /ws : game rooms (max 4) */
const rooms=new Map();
function game(ws){
  const id=crypto.randomUUID();let room,code;
  const update=()=>{const members=[...room].map(([i,p])=>({...p.me,id:i}));room.forEach((p,i)=>tx(p.ws,{t:'room',you:i,members,host:members[0].id}))};
  listen(ws,m=>{
    if(m.t==='join'&&!room){code=str(m.room,12);const r=rooms.get(code)||new Map();
      if(r.size>=4){tx(ws,{t:'err',c:'full'});return ws.close()}
      rooms.set(code,r);room=r;r.set(id,{ws,me:m.me||{}});update()}
    else if(m.t==='msg'&&room)room.forEach((p,i)=>{if(i!==id)tx(p.ws,{t:'msg',d:m.d})});
  });
  ws.on('close',()=>{if(!room)return;room.delete(id);if(!room.size)return rooms.delete(code);room.forEach(p=>tx(p.ws,{t:'left',id}));update()});
}

/* /wc : world chat */
const chat=new Set();
function world(ws){
  const u='ws:'+crypto.randomUUID().slice(0,8);chat.add(ws);ws.on('close',()=>chat.delete(ws));
  tx(ws,{t:'hi',id:u});tx(ws,{t:'hist',m:DB.wc});
  listen(ws,m=>{if(m.t!=='say'||!m.m)return;const x={u,n:str(m.n,24),m:str(m.m,80),t:Date.now()};
    DB.wc=[...DB.wc,x].slice(-60);save();chat.forEach(c=>tx(c,{t:'m',m:x}))});
}

/* /db : friends, invites, messages, profiles */
const COLS=['hd_world','hd_dm','hd_edges','hd_inv','hd_prof'],peers=new Set();
const has=(k,u)=>String(k).split('__').includes(u);
const view=(c,u)=>Object.entries(DB.c[c]||{})
  .filter(([id,d])=>c==='hd_world'||c==='hd_prof'||has(c==='hd_dm'?d.k:id,u))
  .map(([id,d])=>({...d,id})).sort((a,b)=>(b.t||0)-(a.t||0)).slice(0,200);
const push=c=>peers.forEach(p=>{if(p.uid)tx(p,{c,docs:view(c,p.uid)})});
function database(ws){
  peers.add(ws);ws.on('close',()=>peers.delete(ws));
  listen(ws,({id,op,c,k,v,q,key})=>{
    const ok=r=>tx(ws,{id,r}),no=()=>tx(ws,{id,err:'denied'});
    if(op==='hello'){if(str(key,99).length<32)return no();ws.uid='u'+sha(String(key)).slice(0,20);ok(ws.uid);return COLS.forEach(n=>tx(ws,{c:n,docs:view(n,ws.uid)}))}
    const u=ws.uid;if(!u)return no();
    if(op==='search'){const s=str(q,40).toLowerCase();return ok(Object.entries(DB.c.hd_prof||{}).filter(([i,p])=>i===q||String(p.n).toLowerCase().includes(s)).slice(0,7).map(([i,p])=>({id:i,name:p.n})))}
    if(!COLS.includes(c))return no();
    const col=DB.c[c]=DB.c[c]||{};
    if(op==='add'){
      if(!(c==='hd_world'||(c==='hd_dm'&&has(v.k,u))))return no();
      const i=Date.now().toString(36)+crypto.randomBytes(4).toString('hex');
      col[i]={...v,u,m:str(v.m,80),t:Date.now()};
      Object.keys(col).slice(0,-500).forEach(x=>delete col[x]);save();ok(i);return push(c);
    }
    k=str(k,60);
    const mine=c==='hd_prof'?k===u:(c==='hd_edges'||c==='hd_inv')&&has(k,u);
    if(op==='get')return mine||c==='hd_prof'?ok(Object.hasOwn(col,k)?col[k]:null):no();
    if(!mine||!/^\w+$/.test(k))return no();
    if(op==='del')delete col[k];
    else if(c==='hd_edges'&&(op==='set'?v.from!==u:!col[k]||col[k].from===u))return no();
    else if(c==='hd_inv'&&!k.startsWith(u+'__'))return no();
    else if(op==='set')col[k]=v;
    else if(op==='update'&&col[k])Object.assign(col[k],v);
    else return no();
    save();ok(true);push(c);
  });
}

const wss=new WebSocketServer({noServer:true,maxPayload:65536});
server.on('upgrade',(req,sock,head)=>{
  const h={'/ws':game,'/wc':world,'/db':database}[route(req.url)];if(!h)return sock.destroy();
  wss.handleUpgrade(req,sock,head,ws=>{ws.alive=true;ws.on('pong',()=>ws.alive=true);ws.on('error',()=>{});h(ws)});
});
setInterval(()=>wss.clients.forEach(ws=>{if(!ws.alive)return ws.terminate();ws.alive=false;ws.ping()}),25000);
server.listen(PORT,()=>console.log('Heart Duel on port '+PORT));
