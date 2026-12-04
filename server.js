// 화살표 게임 공개 서버 (외부 패키지 없음, Node 18+)
// 환경변수: PORT, DATA_DIR(기록 저장 폴더), TRUST_PROXY=1(프록시 뒤에서 실제 IP 사용), ALLOWED_ORIGIN(기본 *)
const http=require('http'),fs=require('fs'),path=require('path');
const PORT=+process.env.PORT||3000,DIR=process.env.DATA_DIR||__dirname,DB=path.join(DIR,'scores.json'),PAGE=path.join(__dirname,'index.html');
const ORIGIN=process.env.ALLOWED_ORIGIN||'*',TRUST=process.env.TRUST_PROXY==='1',MAX_USERS=50000,MIN_MS=10000;
fs.mkdirSync(DIR,{recursive:true});
let db={nicks:{},scores:{}};try{db=JSON.parse(fs.readFileSync(DB,'utf8'))}catch(e){}
let dirty=false;
function flush(){if(!dirty)return;dirty=false;const t=DB+'.tmp';try{fs.writeFileSync(t,JSON.stringify(db));fs.renameSync(t,DB)}catch(e){console.error('save failed',e.message);dirty=true}}
setInterval(flush,2000).unref();for(const s of['SIGINT','SIGTERM'])process.on(s,()=>{flush();process.exit(0)});
const hits=new Map();
function limited(ip,kind,max){const k=kind+ip,n=Date.now(),a=(hits.get(k)||[]).filter(t=>n-t<60000);a.push(n);hits.set(k,a);return a.length>max}
setInterval(()=>{const n=Date.now();for(const[k,a]of hits)if(!a.length||n-a[a.length-1]>60000)hits.delete(k)},60000).unref();
const ipOf=req=>TRUST?(String(req.headers['x-forwarded-for']||'').split(',')[0].trim()||req.socket.remoteAddress):req.socket.remoteAddress;
const H={'Access-Control-Allow-Origin':ORIGIN,'Access-Control-Allow-Headers':'Content-Type','Access-Control-Allow-Methods':'GET,POST,OPTIONS','X-Content-Type-Options':'nosniff','Cache-Control':'no-store'};
const send=(res,c,o)=>{res.writeHead(c,Object.assign({'Content-Type':'application/json'},H));res.end(JSON.stringify(o))};
function board(level,uid){const a=Object.entries(db.scores[level]||{}).map(([u,s])=>({u,nick:s.nick,ms:s.ms,misses:s.misses})).sort((x,y)=>x.ms-y.ms||x.misses-y.misses),i=a.findIndex(x=>x.u===uid);
 return{total:a.length,rank:i>=0?i+1:null,list:a.slice(0,50).map(x=>({nick:x.nick,ms:x.ms,misses:x.misses,me:x.u===uid})),mine:i>=0?{rank:i+1,nick:a[i].nick,ms:a[i].ms,misses:a[i].misses}:null}}
http.createServer((req,res)=>{const u=new URL(req.url,'http://x'),ip=ipOf(req);
 if(req.method==='OPTIONS'){res.writeHead(204,H);return res.end()}
 if(u.pathname==='/health'){res.writeHead(200);return res.end('ok')}
 if(req.method==='GET'&&u.pathname==='/api/rank'){if(limited(ip,'g',90))return send(res,429,{error:'rate'});const l=+u.searchParams.get('level');if(!Number.isInteger(l)||l<0||l>5)return send(res,400,{});return send(res,200,board(l,(u.searchParams.get('uid')||'').slice(0,80)))}
 if(req.method==='POST'&&u.pathname==='/api/score'){if(limited(ip,'p',20))return send(res,429,{error:'rate'});let b='';req.on('data',c=>{b+=c;if(b.length>4096)req.destroy()});req.on('end',()=>{
  let r;try{r=JSON.parse(b)}catch(e){return send(res,400,{})}
  const nick=String(r.nick||'').replace(/[\u0000-\u001f\u007f<>]/g,'').trim().slice(0,12),level=r.level,ms=r.ms,uid=String(r.uid||''),miss=r.misses|0;
  if(uid.length<8||uid.length>80||!nick||!Number.isInteger(level)||level<0||level>5||!(ms>=MIN_MS&&ms<=3600000))return send(res,400,{});
  if(Object.entries(db.nicks).some(([k,v])=>k!==uid&&v.toLowerCase()===nick.toLowerCase()))return send(res,409,{error:'nick'});
  if(!db.nicks[uid]&&Object.keys(db.nicks).length>=MAX_USERS)return send(res,503,{});
  db.nicks[uid]=nick;for(const l in db.scores)if(db.scores[l][uid])db.scores[l][uid].nick=nick;
  const t=db.scores[level]=db.scores[level]||{},o=t[uid];if(!o||ms<o.ms)t[uid]={nick,ms:Math.round(ms),misses:Math.max(0,Math.min(999,miss))};
  dirty=true;send(res,200,board(level,uid))});return}
 if(req.method==='GET'&&(u.pathname==='/'||u.pathname==='/index.html')){fs.readFile(PAGE,(e,d)=>{if(e){res.writeHead(404);return res.end('index.html 없음')}res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','X-Content-Type-Options':'nosniff','Cache-Control':'no-cache'});res.end(d)});return}
 res.writeHead(404);res.end()}).listen(PORT,()=>console.log('listening on '+PORT));
