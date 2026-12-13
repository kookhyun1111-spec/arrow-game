// 화살표 게임 공개 서버 (외부 패키지 없음, Node 18+)
// 환경변수: PORT, DATA_DIR(기록 저장 폴더), TRUST_PROXY=1(프록시 뒤에서 실제 IP 사용), ALLOWED_ORIGIN(기본 *)
const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const PORT=+process.env.PORT||3000,DIR=process.env.DATA_DIR||__dirname,DB=path.join(DIR,'scores.json'),PAGE=path.join(__dirname,'index.html');
const ORIGIN=process.env.ALLOWED_ORIGIN||'*',TRUST=process.env.TRUST_PROXY==='1',MAX_USERS=50000,MIN_MS=3000;
fs.mkdirSync(DIR,{recursive:true});
let db={nicks:{},scores:{},maps:{}};try{db=JSON.parse(fs.readFileSync(DB,'utf8'))}catch(e){}
db.pvp=db.pvp||{};db.nicks=db.nicks||{};db.scores=db.scores||{};db.maps=db.maps||{};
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
// ---- 공개 맵(창작 맵 공유) ----
const MAX_MAPS=5000,PER_USER=20,playSeen=new Map();
const cleanT=s=>String(s||'').replace(/[\u0000-\u001f\u007f<>]/g,'').trim().slice(0,20);
function okTiles(d){if(typeof d!=='string'||d.length>1700)return null;const a=d.split(',');if(a.length<5||a.length>400)return null;for(const t of a){if(!/^[0-3]{1,3}$/.test(t)||new Set(t).size!==t.length)return null}return a.join(',')}
const pubMap=(m,uid)=>({id:m.id,title:m.title,nick:m.nick,n:m.n,b:m.b,l:m.l,t:m.t,likes:Object.keys(m.likes||{}).length,plays:m.plays|0,liked:!!(m.likes&&m.likes[uid]),mine:m.uid===uid});
function readBody(req,res,cb){let b='';req.on('data',c=>{b+=c;if(b.length>8192)req.destroy()});req.on('end',()=>{let r;try{r=JSON.parse(b)}catch(e){return send(res,400,{})}cb(r||{})})}
setInterval(()=>{const n=Date.now();for(const[k,t]of playSeen)if(n-t>600000)playSeen.delete(k)},60000).unref();
// ---- 대전 티어 ----
const TIERS=['아이언','브론즈','실버','골드','플레티넘','다이아','마스터','레전드','레전드 마스터'],PTS=80,MASTER_AT=PTS*6;
function tierInfo(uid){const x=db.pvp[uid],rt=x?x.r:0;let t=Math.min(6,Math.floor(rt/PTS)),pct=null,rank=null,total=Object.keys(db.pvp).length;
 if(x&&rt>=MASTER_AT){rank=1+Object.values(db.pvp).filter(y=>y.r>rt).length;pct=rank/total*100;if(pct<=1)t=8;else if(pct<=10)t=7}
 return{r:rt,t,name:TIERS[t],cur:t<=5?rt-t*PTS:null,need:PTS,pct:pct===null?null:Math.round(pct*10)/10,rank,total,w:x?x.w:0,l:x?x.l:0}}
const winPts=hp=>Math.max(1,Math.min(10,Math.round(10-(hp-1)*9/19))),losePts=hp=>Math.max(2,Math.min(6,Math.round(2+(hp-1)*4/19)));
function rate(r,win,fw){if(!r.ranked)return null;const w=r.ps[win],l=r.ps[1-win];if(!w||!l)return null;
 const get=p=>db.pvp[p.uid]||(db.pvp[p.uid]={nick:p.nick,r:0,w:0,l:0});const A=get(w),B=get(l);A.nick=w.nick;B.nick=l.nick;
 const b4=[tierInfo(w.uid),tierInfo(l.uid)];const gain=fw?5:winPts(w.hp),lose=fw?8:losePts(w.hp);
 A.r+=gain;A.w++;B.r=Math.max(0,B.r-lose);B.l++;dirty=true;
 const af=[tierInfo(w.uid),tierInfo(l.uid)],mk=(i,d)=>({d,r:af[i].r,from:b4[i].name,to:af[i].name,info:af[i]});
 const out=[null,null];out[win]=mk(0,gain);out[1-win]=mk(1,-lose);return out}
function finish(r,win,fw){const rt=rate(r,win,fw),hp=r.ps.map(x=>x?x.hp:0);cast(r,'over',(p,i)=>({winner:win,hp,forfeit:!!fw,rt:rt?rt[i]:null}));return rt}
// ---- 대전(PvP): 실시간(SSE) ----
const TL_MS=15000,SEQ_LEN=12,HP0=20,CD_MS=3000,GAP_MS=3500,ACODE='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const rooms=new Map(),queue=[],byUid=new Map(),conns=new Map();
const ev=(p,e,d)=>{try{p.res.write('event: '+e+'\ndata: '+JSON.stringify(d)+'\n\n')}catch(x){}};
const rcode=()=>{let c;do{c='';for(let i=0;i<4;i++)c+=ACODE[crypto.randomInt(ACODE.length)]}while(rooms.has(c));return c};
const rinfo=r=>({code:r.id,ranked:!!r.ranked,ps:r.ps.map(p=>p?{nick:p.nick,hp:p.hp,tier:r.ranked?tierInfo(p.uid).t:null}:null)});
function cast(r,e,f){r.ps.forEach((p,i)=>{if(p)ev(p,e,typeof f==='function'?f(p,i):f)})}
function sendRoom(r){cast(r,'room',(p,i)=>Object.assign(rinfo(r),{you:i}))}
function endRoom(r,delay){clearTimeout(r.tt);clearTimeout(r.timer);r.timer=setTimeout(()=>{rooms.delete(r.id);r.ps.forEach(p=>{if(p){try{p.res.end()}catch(x){}}})},delay)}
function mkSeq(){const D=[[0,-1],[1,0],[0,1],[-1,0]];for(let t=0;t<200;t++){const q=[],v=new Set(['0,0']);let x=0,y=0,ok=true;for(let i=0;i<SEQ_LEN;i++){const c=[0,1,2,3].filter(d=>!v.has((x+D[d][0])+','+(y+D[d][1])));if(!c.length){ok=false;break}const d=c[crypto.randomInt(c.length)];q.push(d);x+=D[d][0];y+=D[d][1];v.add(x+','+y)}if(ok)return q}return Array.from({length:SEQ_LEN},(_,i)=>i%4)}
function startRound(r){if(r.state==='over'||!r.ps[0]||!r.ps[1])return;r.state='count';r.round++;r.seq=mkSeq();r.ps.forEach(p=>{p.n=0});r.t0=Date.now()+CD_MS;
 cast(r,'start',{round:r.round,seq:r.seq,in:CD_MS,tl:TL_MS,hp:r.ps.map(p=>p.hp)});clearTimeout(r.timer);clearTimeout(r.tt);r.timer=setTimeout(()=>{if(r.state==='count')r.state='play'},CD_MS);r.tt=setTimeout(()=>timeUp(r),CD_MS+TL_MS)}
function afterRound(r,w,dmg,o){const hp=r.ps.map(x=>x?x.hp:0);cast(r,'round',{winner:w,dmg,hp,n:r.ps.map(x=>x?x.n:0),timeout:r._to||false});r._to=false;if(o&&o.hp<=0){r.state='over';finish(r,w,false);endRoom(r,8000)}else{clearTimeout(r.timer);r.timer=setTimeout(()=>startRound(r),GAP_MS)}}
function timeUp(r){if(r.state!=='play')return;r.state='between';r._to=true;const[a,b]=r.ps;if(!a||!b)return;if(a.n===b.n){cast(r,'round',{winner:-1,dmg:0,hp:[a.hp,b.hp],n:[a.n,b.n],timeout:true});r._to=false;clearTimeout(r.timer);r.timer=setTimeout(()=>startRound(r),GAP_MS);return}const w=a.n>b.n?0:1,o=r.ps[1-w],dmg=Math.abs(a.n-b.n);o.hp=Math.max(0,o.hp-dmg);afterRound(r,w,dmg,o)}
function addTo(r,p){const i=r.ps[0]?1:0;r.ps[i]=p;p.room=r;p.idx=i;p.hp=HP0;p.n=0;sendRoom(r);if(r.ps[0]&&r.ps[1]&&r.state==='wait'){r.state='ready';clearTimeout(r.timer);r.timer=setTimeout(()=>startRound(r),1800)}}
function leave(p){const qi=queue.indexOf(p);if(qi>=0)queue.splice(qi,1);if(byUid.get(p.uid)===p)byUid.delete(p.uid);conns.set(p.ip,Math.max(0,(conns.get(p.ip)||1)-1));clearInterval(p.hb);
 const r=p.room;if(!r)return;if(r.state==='wait'){clearTimeout(r.timer);rooms.delete(r.id);return}
 if(r.state!=='over'){const w=r.ps[1-p.idx];r.state='over';clearTimeout(r.timer);clearTimeout(r.tt);if(w)finish(r,w.idx,true);endRoom(r,5000)}}
function pvpStream(req,res,u,ip){
 const uid=(u.searchParams.get('uid')||'').slice(0,80),nick=String(u.searchParams.get('nick')||'').replace(/[\u0000-\u001f\u007f<>]/g,'').trim().slice(0,12),mode=u.searchParams.get('mode'),code=String(u.searchParams.get('code')||'').toUpperCase().slice(0,4);
 if(uid.length<8||!nick||!['quick','create','join'].includes(mode)){res.writeHead(400,H);return res.end()}
 if((conns.get(ip)||0)>=6){res.writeHead(429,H);return res.end()}
 res.writeHead(200,Object.assign({},H,{'Content-Type':'text/event-stream','Cache-Control':'no-cache, no-transform','Connection':'keep-alive','X-Accel-Buffering':'no'}));res.write('retry: 600000\n\n');
 const old=byUid.get(uid);if(old){try{old.res.end()}catch(x){}leave(old)}
 const p={uid,nick,res,ip,room:null,idx:0,hp:HP0,n:0};byUid.set(uid,p);conns.set(ip,(conns.get(ip)||0)+1);
 p.hb=setInterval(()=>{try{res.write(':\n\n')}catch(x){}},15000);
 let closed=false;req.on('close',()=>{if(closed)return;closed=true;leave(p)});
 if(mode==='quick'){const o=queue.findIndex(q=>q.uid!==uid);if(o>=0){const q=queue.splice(o,1)[0],r={id:rcode(),ps:[null,null],state:'wait',round:0,seq:[],t0:0,timer:null,ranked:true};rooms.set(r.id,r);addTo(r,q);addTo(r,p)}else{queue.push(p);ev(p,'wait',{})}}
 else if(mode==='create'){const r={id:rcode(),ps:[null,null],state:'wait',round:0,seq:[],t0:0,timer:null};rooms.set(r.id,r);addTo(r,p);r.timer=setTimeout(()=>{if(r.state==='wait'){ev(p,'error',{msg:'시간이 지나 방이 닫혔어요'});try{res.end()}catch(x){}}},600000)}
 else{const r=rooms.get(code);if(!r||r.ps[1]||r.state!=='wait'){ev(p,'error',{msg:'방을 찾을 수 없어요. 코드를 확인해 주세요'});return res.end()}clearTimeout(r.timer);addTo(r,p)}}
function pvpMiss(r,p){if(r.state!=='play')return;const t=Date.now();if(p.lm&&t-p.lm<200)return;p.lm=t;p.hp=Math.max(0,p.hp-1);const hp=r.ps.map(x=>x?x.hp:0);cast(r,'hp',{hp,who:p.idx});
 if(p.hp<=0){r.state='over';clearTimeout(r.tt);clearTimeout(r.timer);finish(r,1-p.idx,false);endRoom(r,8000)}}
function pvpAct(r,p,n){if(r.state!=='play'||!Number.isInteger(n)||n<=p.n||n>SEQ_LEN)return;const allowed=Math.floor((Date.now()-r.t0)/45)+1;if(n>allowed)return;p.n=n;const o=r.ps[1-p.idx];if(o)ev(o,'prog',{n});
 if(n===SEQ_LEN){clearTimeout(r.tt);const dmg=Math.max(1,SEQ_LEN-(o?o.n:0));if(o)o.hp=Math.max(0,o.hp-dmg);r.state='between';afterRound(r,p.idx,dmg,o)}}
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

 if(u.pathname==='/api/maps'&&req.method==='GET'){if(limited(ip,'g',90))return send(res,429,{error:'rate'});const uid=(u.searchParams.get('uid')||'').slice(0,80),hot=u.searchParams.get('sort')==='hot',pg=Math.max(0,Math.min(50,+u.searchParams.get('page')||0));
  const a=Object.values(db.maps).sort((x,y)=>hot?(Object.keys(y.likes||{}).length*3+(y.plays|0))-(Object.keys(x.likes||{}).length*3+(x.plays|0))||y.t-x.t:y.t-x.t);
  return send(res,200,{total:a.length,list:a.slice(pg*30,pg*30+30).map(m=>pubMap(m,uid))})}
 if(u.pathname==='/api/maps'&&req.method==='POST'){if(limited(ip,'m',6))return send(res,429,{error:'rate'});return readBody(req,res,r=>{
  const uid=String(r.uid||''),nick=String(r.nick||'').replace(/[\u0000-\u001f\u007f<>]/g,'').trim().slice(0,12),title=cleanT(r.title)||'이름 없는 맵',d=okTiles(r.d),b=[90,120,160].includes(r.b)?r.b:120,l=[0,.75,1,1.6].includes(r.l)?r.l:1.6;
  if(uid.length<8||uid.length>80||!nick||!d)return send(res,400,{});
  const mine=Object.values(db.maps).filter(m=>m.uid===uid),dup=mine.find(m=>m.d===d);if(dup){dup.title=title;dup.b=b;dup.l=l;dirty=true;return send(res,200,{id:dup.id,dup:true})}
  if(mine.length>=PER_USER)return send(res,409,{error:'limit'});if(Object.keys(db.maps).length>=MAX_MAPS)return send(res,503,{});
  let id;do{id=crypto.randomBytes(5).toString('hex')}while(db.maps[id]);
  db.maps[id]={id,uid,nick,title,b,l,d,n:d.split(',').length,t:Date.now(),plays:0,likes:{}};dirty=true;send(res,200,{id})});}
 if(u.pathname==='/api/maps/like'&&req.method==='POST'){if(limited(ip,'k',30))return send(res,429,{error:'rate'});return readBody(req,res,r=>{const uid=String(r.uid||''),m=db.maps[String(r.id||'')];if(uid.length<8||uid.length>80||!m)return send(res,400,{});m.likes=m.likes||{};if(m.likes[uid])delete m.likes[uid];else m.likes[uid]=1;dirty=true;send(res,200,pubMap(m,uid))})}
 if(u.pathname==='/api/maps/delete'&&req.method==='POST'){if(limited(ip,'k',30))return send(res,429,{error:'rate'});return readBody(req,res,r=>{const uid=String(r.uid||''),m=db.maps[String(r.id||'')];if(!m||m.uid!==uid)return send(res,403,{});delete db.maps[m.id];dirty=true;send(res,200,{ok:1})})}
 {const mm=u.pathname.match(/^\/api\/maps\/([0-9a-f]{10})$/);if(mm&&req.method==='GET'){if(limited(ip,'g',90))return send(res,429,{error:'rate'});const m=db.maps[mm[1]];if(!m)return send(res,404,{});const uid=(u.searchParams.get('uid')||'').slice(0,80),k=ip+m.id;if(!playSeen.has(k)){playSeen.set(k,Date.now());m.plays=(m.plays|0)+1;dirty=true}return send(res,200,Object.assign(pubMap(m,uid),{d:m.d}))}}

 if(u.pathname==='/api/pvp/me'&&req.method==='GET'){if(limited(ip,'g',90))return send(res,429,{});return send(res,200,tierInfo((u.searchParams.get('uid')||'').slice(0,80)))}
 if(u.pathname==='/api/pvp/top'&&req.method==='GET'){if(limited(ip,'g',90))return send(res,429,{});const a=Object.entries(db.pvp).sort((x,y)=>y[1].r-x[1].r).slice(0,20).map(([id,x])=>{const t=tierInfo(id);return{nick:x.nick,r:x.r,t:t.t,name:t.name,w:x.w,l:x.l}});return send(res,200,a)}
 if(u.pathname==='/api/pvp/all'&&req.method==='GET'){if(limited(ip,'g',60))return send(res,429,{});const g=TIERS.map(()=>[]);Object.entries(db.pvp).forEach(([id,x])=>{const t=tierInfo(id);g[t.t].push({nick:x.nick,r:x.r,w:x.w,l:x.l})});g.forEach(a=>a.sort((x,y)=>y.r-x.r));return send(res,200,{total:Object.keys(db.pvp).length,tiers:TIERS.map((n,i)=>({t:i,name:n,list:g[i]}))})}
 if(u.pathname==='/api/pvp/stream'&&req.method==='GET'){return pvpStream(req,res,u,ip)}
 if(u.pathname==='/api/pvp/act'&&req.method==='POST'){if(limited(ip,'a',900))return send(res,429,{});return readBody(req,res,r=>{const p=byUid.get(String(r.uid||'')),rm=p&&p.room;if(rm&&rm.id===String(r.room||'')&&rm.ps[p.idx]===p)(r.miss?pvpMiss(rm,p):pvpAct(rm,p,r.n));send(res,200,{})})}
 if(req.method==='GET'&&(u.pathname==='/'||u.pathname==='/index.html')){fs.readFile(PAGE,(e,d)=>{if(e){res.writeHead(404);return res.end('index.html 없음')}res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','X-Content-Type-Options':'nosniff','Cache-Control':'no-cache'});res.end(d)});return}
 res.writeHead(404);res.end()}).listen(PORT,()=>console.log('listening on '+PORT));
