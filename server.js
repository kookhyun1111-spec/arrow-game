// 화살표 게임 공개 서버 (외부 패키지 없음, Node 18+)
// 환경변수: PORT, DATA_DIR(기록 저장 폴더), TRUST_PROXY=1(프록시 뒤에서 실제 IP 사용), ALLOWED_ORIGIN(기본 *)
const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto'),https=require('https');
const PORT=+process.env.PORT||3000,DIR=process.env.DATA_DIR||__dirname,DB=path.join(DIR,'scores.json'),PAGE=path.join(__dirname,'index.html');
const ORIGIN=process.env.ALLOWED_ORIGIN||'*',TRUST=process.env.TRUST_PROXY==='1',MAX_USERS=50000,MIN_MS=3000;
fs.mkdirSync(DIR,{recursive:true});
let db={nicks:{},scores:{},maps:{}};try{db=JSON.parse(fs.readFileSync(DB,'utf8'))}catch(e){}
db.pvp=db.pvp||{};db.spd=db.spd||{};db.accts=db.accts||{};db.links=db.links||{};db.nicks=db.nicks||{};db.scores=db.scores||{};db.maps=db.maps||{};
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
// ---- 로그인(OAuth, 선택) ----
const PUB=(process.env.PUBLIC_URL||'').replace(/\/$/,''),MOCK=process.env.AUTH_MOCK==='1',CONSENT_V='2026-12-13';
const PROV={google:{auth:'https://accounts.google.com/o/oauth2/v2/auth',id:process.env.GOOGLE_CLIENT_ID,sec:process.env.GOOGLE_CLIENT_SECRET},naver:{auth:'https://nid.naver.com/oauth2.0/authorize',id:process.env.NAVER_CLIENT_ID,sec:process.env.NAVER_CLIENT_SECRET}};
const astate=new Map(),tickets=new Map();
const provOn=p=>MOCK||!!(PROV[p]&&PROV[p].id&&PROV[p].sec);
const baseUrl=req=>PUB||((TRUST?String(req.headers['x-forwarded-proto']||'https').split(',')[0].trim():'http')+'://'+(TRUST&&req.headers['x-forwarded-host']?String(req.headers['x-forwarded-host']).split(',')[0].trim():req.headers.host));
const maskMail=m=>{m=String(m||'');const i=m.indexOf('@');return i<1?'':m[0]+'***'+m.slice(i)};
const linked=uid=>!!(db.links[uid]&&db.accts[db.links[uid]]);
function hj(url,opt,body){return new Promise((ok,no)=>{const q=https.request(url,opt,r=>{let b='';r.on('data',c=>{b+=c;if(b.length>65536)q.destroy()});r.on('end',()=>{try{ok(JSON.parse(b))}catch(e){no(e)}})});q.on('error',no);q.setTimeout(10000,()=>q.destroy(new Error('timeout')));if(body)q.write(body);q.end()})}
async function fetchProfile(p,code,state,redir){
 if(MOCK){const n=String(code).replace(/[^\w-]/g,'').slice(0,20);return{id:'mock-'+n,email:n+'@example.test'}}
 const C=PROV[p];
 if(p==='google'){const f=new URLSearchParams({grant_type:'authorization_code',code,client_id:C.id,client_secret:C.sec,redirect_uri:redir}).toString();
  const t=await hj('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded','Content-Length':Buffer.byteLength(f)}},f);if(!t.access_token)throw new Error('token '+JSON.stringify({e:t.error,d:t.error_description}));
  const u=await hj('https://openidconnect.googleapis.com/v1/userinfo',{headers:{Authorization:'Bearer '+t.access_token}});if(!u.sub)throw new Error('profile '+JSON.stringify(u).slice(0,200));return{id:String(u.sub),email:u.email_verified===false?'':String(u.email||'')}}
 const q=new URLSearchParams({grant_type:'authorization_code',client_id:C.id,client_secret:C.sec,code,state}).toString();
 const t=await hj('https://nid.naver.com/oauth2.0/token?'+q,{});if(!t.access_token)throw new Error('token '+JSON.stringify({e:t.error,d:t.error_description}));
 const u=await hj('https://openapi.naver.com/v1/nid/me',{headers:{Authorization:'Bearer '+t.access_token}});if(!u.response||!u.response.id)throw new Error('profile');return{id:String(u.response.id),email:String(u.response.email||'')}}
function wipe(acctId){const a=db.accts[acctId];if(!a)return;(a.uids||[]).forEach(u=>{for(const l in db.scores)delete db.scores[l][u];delete db.pvp[u];delete db.spd[u];delete db.nicks[u];delete db.links[u];for(const k in db.maps)if(db.maps[k].uid===u)delete db.maps[k]});for(const u in db.links)if(db.links[u]===acctId)delete db.links[u];delete db.accts[acctId];dirty=true}
function authRoute(req,res,u,ip){
 const m=u.pathname.match(/^\/auth\/(google)\/(start|callback)$/);
 if(m&&req.method==='GET'){const p=m[1],q=u.searchParams,redir=baseUrl(req)+'/auth/'+p+'/callback',bad=(t)=>{res.writeHead(400,{'Content-Type':'text/html; charset=utf-8'});res.end('<meta charset=utf-8><p>'+t+'</p><a href="/">게임으로 돌아가기</a>');return true};
  if(m[2]==='start'){if(limited(ip,'au',30))return bad('잠시 후 다시 시도해 주세요');const uid=(q.get('uid')||'').slice(0,80);
   if(!provOn(p))return bad('이 로그인 방식은 아직 설정되지 않았어요');if(uid.length<8||q.get('c')!=='1')return bad('개인정보 수집·이용에 동의해야 로그인할 수 있어요');
   const st=crypto.randomBytes(16).toString('hex');for(const[k,v]of astate)if(Date.now()-v.t>600000)astate.delete(k);if(astate.size>2000)astate.clear();
   astate.set(st,{uid,p,mail:q.get('m')==='1',t:Date.now()});
   if(MOCK){res.writeHead(302,{Location:'/auth/'+p+'/callback?code='+encodeURIComponent(q.get('mu')||'tester')+'&state='+st});return res.end()}
   const C=PROV[p],P=new URLSearchParams(p==='google'?{client_id:C.id,redirect_uri:redir,response_type:'code',scope:'openid email',state:st,prompt:'select_account'}:{client_id:C.id,redirect_uri:redir,response_type:'code',state:st}).toString();
   res.writeHead(302,{Location:C.auth+'?'+P});return res.end()}
  const st=astate.get(q.get('state')||'');astate.delete(q.get('state')||'');
  if(!st||st.p!==p||Date.now()-st.t>600000||q.get('error')||!q.get('code')){console.error('로그인 실패('+p+'): state/코드 문제',!!st,q.get('error')||'');res.writeHead(302,{Location:'/#login=err'});return res.end()}
  fetchProfile(p,q.get('code'),q.get('state'),redir).then(pr=>{const id=p+':'+pr.id;let a=db.accts[id];const now=Date.now();
   if(!a)a=db.accts[id]={id,prov:p,email:pr.email,created:now,consent:{v:CONSENT_V,t:now,mail:st.mail},uids:[]};else{if(pr.email)a.email=pr.email}
   if(!a.uids.length)a.uids.push(st.uid);const primary=a.uids[0];db.links[primary]=id;db.links[st.uid]=id;dirty=true;
   const tk=crypto.randomBytes(16).toString('hex');tickets.set(tk,{uid:primary,t:now});for(const[k,v]of tickets)if(now-v.t>300000)tickets.delete(k);
   res.writeHead(302,{Location:'/#login=ok&t='+tk});res.end()}).catch(e=>{console.error('로그인 실패('+p+'):',e&&e.message);res.writeHead(302,{Location:'/#login=err'});res.end()});return true}
 if(u.pathname==='/api/auth/claim'&&req.method==='POST'){readBody(req,res,r=>{const tk=tickets.get(String(r.ticket||''));tickets.delete(String(r.ticket||''));if(!tk||Date.now()-tk.t>300000)return send(res,400,{});const a=db.accts[db.links[tk.uid]];send(res,200,{uid:tk.uid,email:maskMail(a&&a.email),prov:a&&a.prov})});return true}
 if(u.pathname==='/api/auth/me'&&req.method==='GET'){if(limited(ip,'g',90)){send(res,429,{});return true}const uid=(u.searchParams.get('uid')||'').slice(0,80),a=db.accts[db.links[uid]];send(res,200,{login:!!a,email:a?maskMail(a.email):'',prov:a?a.prov:'',google:provOn('google'),naver:provOn('naver'),cv:CONSENT_V});return true}
 if(u.pathname==='/api/auth/delete'&&req.method==='POST'){if(limited(ip,'k',30)){send(res,429,{});return true}readBody(req,res,r=>{const id=db.links[String(r.uid||'')];if(!id)return send(res,404,{});wipe(id);send(res,200,{})});return true}
 return false}
// ---- 대전 티어 ----
const TIERS=['아이언','브론즈','실버','골드','플레티넘','다이아','마스터','레전드','레전드 마스터'],PTS=80,MASTER_AT=PTS*6;
function tierInfo(uid){const x=db.pvp[uid],rt=x?x.r:0;let t=Math.min(6,Math.floor(rt/PTS)),pct=null,rank=null,total=Object.keys(db.pvp).length;
 if(x&&rt>=MASTER_AT){rank=1+Object.values(db.pvp).filter(y=>y.r>rt).length;pct=rank/total*100;if(pct<=1)t=8;else if(pct<=10)t=7}
 return{r:rt,t,name:TIERS[t],cur:t<=5?rt-t*PTS:null,need:PTS,pct:pct===null?null:Math.round(pct*10)/10,rank,total,w:x?x.w:0,l:x?x.l:0}}
const winPts=hp=>Math.max(1,Math.min(10,Math.round(10-(hp-1)*9/19))),losePts=hp=>Math.max(2,Math.min(6,Math.round(2+(hp-1)*4/19)));
const WEEK=7*864e5,SPD_MIN=3,SPD_RATIO=.85,CAP_LOW=3;
function spdAvg(uid){const x=db.spd[uid];if(!x)return null;if(x.cnt>=SPD_MIN)return x.sum/x.cnt;if(x.pc>=SPD_MIN)return x.ps/x.pc;return null}
function spdRec(uid,v){const t=Date.now();let x=db.spd[uid];if(!x)x=db.spd[uid]={s:t,sum:0,cnt:0,ps:0,pc:0};if(t-x.s>WEEK){if(x.cnt>=SPD_MIN){x.ps=x.sum;x.pc=x.cnt}x.sum=0;x.cnt=0;x.s=t}x.sum+=v;x.cnt++;dirty=true}
const keysOf=pt=>!pt?1:pt.t==='c'?2:pt.t==='m'?pt.c:pt.k.length;
function recSpeed(r){if(!r.pat)return;r.ps.forEach(p=>{if(!p||p.dev!=null||!p.la||p.n<3)return;let k=0;for(let i=0;i<p.n&&i<r.pat.length;i++)k+=keysOf(r.pat[i]);const sec=(p.la-r.t0)/1000;if(sec<.5)return;const v=k/sec;(p.rs=p.rs||[]).push(v);spdRec(p.uid,v)})}
function rate(r,win,fw){if(!r.ranked)return null;const w=r.ps[win],l=r.ps[1-win];if(!w||!l)return null;
 const get=p=>db.pvp[p.uid]||(db.pvp[p.uid]={nick:p.nick,r:0,w:0,l:0});const A=get(w),B=get(l);A.nick=w.nick;B.nick=l.nick;
 const b4=[tierInfo(w.uid),tierInfo(l.uid)];let gain=fw?5:winPts(w.hp),lose=fw?8:losePts(w.hp),note=null;
 if(!fw){const gap=b4[0].t-b4[1].t;
  if(gap<0){gain=Math.min(10,gain+(-gap));note='bonus'}
  else if(gap>0&&gain>CAP_LOW){const ref=w.ref0,la=l.rs&&l.rs.length?l.rs.reduce((a,b)=>a+b,0)/l.rs.length:0;if(ref&&la>=ref*SPD_RATIO)note='free';else{gain=CAP_LOW;note='cap'}}}
 A.r+=gain;A.w++;B.r=Math.max(0,B.r-lose);B.l++;dirty=true;
 const af=[tierInfo(w.uid),tierInfo(l.uid)],mk=(i,d)=>({d,r:af[i].r,from:b4[i].name,to:af[i].name,info:af[i]});
 const out=[null,null];out[win]=mk(0,gain);out[win].note=note;out[1-win]=mk(1,-lose);return out}
function finish(r,win,fw){const rt=rate(r,win,fw),hp=r.ps.map(x=>x?x.hp:0);cast(r,'over',(p,i)=>({winner:win,hp,forfeit:!!fw,quick:!!r.quick,rt:rt?rt[i]:null}));return rt}
// ---- 대전(PvP): 실시간(SSE) ----
const TL_MS=15000,SEQ_LEN=12,HP0=20,CD_MS=3000,GAP_MS=3500,ACODE='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const rooms=new Map(),queue=[],queueR=[],byUid=new Map(),conns=new Map();
const ev=(p,e,d)=>{try{p.res.write('event: '+e+'\ndata: '+JSON.stringify(d)+'\n\n')}catch(x){}};
const rcode=()=>{let c;do{c='';for(let i=0;i<4;i++)c+=ACODE[crypto.randomInt(ACODE.length)]}while(rooms.has(c));return c};
const rinfo=r=>({code:r.id,ranked:!!r.ranked,ps:r.ps.map(p=>p?{nick:p.nick,hp:p.hp,tier:p.dev!=null?p.dev:(r.ranked?tierInfo(p.uid).t:null),dev:p.dev!=null,sk:p.sk,ts:p.ts}:null)});
function cast(r,e,f){r.ps.forEach((p,i)=>{if(p)ev(p,e,typeof f==='function'?f(p,i):f)})}
function sendRoom(r){cast(r,'room',(p,i)=>Object.assign(rinfo(r),{you:i}))}
function endRoom(r,delay){clearTimeout(r.tt);clearTimeout(r.timer);r.timer=setTimeout(()=>{rooms.delete(r.id);r.ps.forEach(p=>{if(p){try{p.res.end()}catch(x){}}})},delay)}
const DIFF=[{V:12,tl:15,w:3},{V:12,tl:15,w:3},{V:9,tl:14,w:2},{V:7,tl:13,w:2},{V:6,tl:12,w:1.5},{V:5,tl:11,w:1},{V:4,tl:10,w:1},{V:3,tl:9,w:.7},{V:2,tl:8,w:.5}];
function mkSeq(w){const D=[[0,-1],[1,0],[0,1],[-1,0]];for(let t=0;t<300;t++){const q=[],v=new Set(['0,0']);let x=0,y=0,ok=true,pd=-1;for(let i=0;i<SEQ_LEN;i++){const c=[0,1,2,3].filter(d=>!v.has((x+D[d][0])+','+(y+D[d][1])));if(!c.length){ok=false;break}const ws=c.map(d=>d===pd?w:1),tot=ws.reduce((a,b)=>a+b,0);let r=Math.random()*tot,k=0;while(k<c.length-1&&r>=ws[k]){r-=ws[k];k++}const d=c[k];q.push(d);x+=D[d][0];y+=D[d][1];v.add(x+','+y);pd=d}if(ok)return q}return Array.from({length:SEQ_LEN},(_,i)=>i%4)}
const tierOf=p=>p?(p.dev!=null?p.dev:tierInfo(p.uid).t):0;
const PTB=[[0,0,0],[0,0,0],[0,.12,0],[.1,.12,0],[.12,.15,.1],[.15,.15,.15],[.18,.18,.18],[.2,.2,.2],[.22,.22,.22]],rn=n=>Math.floor(Math.random()*n);
function mkPat(seq,dd){const p=PTB[Math.max(0,Math.min(8,dd|0))];return seq.map(d=>{const r=Math.random();if(r<p[0]){let o=rn(3);if(o>=d)o++;return{t:'c',k:[d,o]}}if(r<p[0]+p[1])return{t:'m',c:3+rn(1+Math.floor(dd/3))};if(r<p[0]+p[1]+p[2]){const L=dd>=6?3+rn(2):3,k=[];for(let i=0;i<L-1;i++)k.push(rn(4));k.push(d);return{t:'s',k}}return null})}
const patExtra=pat=>pat.reduce((a,p)=>a+(!p?0:p.t==='c'?.5:p.t==='m'?p.c-1:p.k.length-1),0);
const roomDiff=r=>Math.max(0,Math.min(8,Math.round(r.ps.reduce((a,p)=>a+tierOf(p),0)/2)));
function startRound(r){if(r.state==='over'||!r.ps[0]||!r.ps[1])return;r.state='count';r.round++;if(r.round===1)r.ps.forEach(p=>{if(p)p.ref0=spdAvg(p.uid)});const dd=roomDiff(r),df=DIFF[dd];r.seq=mkSeq(df.w);r.pat=mkPat(r.seq,dd);r.tl=Math.round(df.tl+patExtra(r.pat)*.45)*1000;r.ps.forEach(p=>{p.n=0;p.la=0});r.t0=Date.now()+CD_MS;
 cast(r,'start',{round:r.round,seq:r.seq,pat:r.pat,in:CD_MS,tl:r.tl,V:df.V,dd,hp:r.ps.map(p=>p.hp)});clearTimeout(r.timer);clearTimeout(r.tt);r.timer=setTimeout(()=>{if(r.state==='count')r.state='play'},CD_MS);r.tt=setTimeout(()=>timeUp(r),CD_MS+r.tl)}
function afterRound(r,w,dmg,o){recSpeed(r);const hp=r.ps.map(x=>x?x.hp:0);cast(r,'round',{winner:w,dmg,hp,n:r.ps.map(x=>x?x.n:0),timeout:r._to||false});r._to=false;if(o&&o.hp<=0){r.state='over';finish(r,w,false);endRoom(r,8000)}else{clearTimeout(r.timer);r.timer=setTimeout(()=>startRound(r),GAP_MS)}}
function timeUp(r){if(r.state!=='play')return;r.state='between';r._to=true;const[a,b]=r.ps;if(!a||!b)return;if(a.n===b.n){recSpeed(r);cast(r,'round',{winner:-1,dmg:0,hp:[a.hp,b.hp],n:[a.n,b.n],timeout:true});r._to=false;clearTimeout(r.timer);r.timer=setTimeout(()=>startRound(r),GAP_MS);return}const w=a.n>b.n?0:1,o=r.ps[1-w],dmg=Math.abs(a.n-b.n);o.hp=Math.max(0,o.hp-dmg);afterRound(r,w,dmg,o)}
function addTo(r,p){const i=r.ps[0]?1:0;r.ps[i]=p;p.room=r;p.idx=i;p.hp=HP0;p.n=0;sendRoom(r);if(r.ps[0]&&r.ps[1]&&r.state==='wait'){r.state='ready';clearTimeout(r.timer);r.timer=setTimeout(()=>startRound(r),1800)}}
function matchRank(){const now=Date.now();for(let i=0;i<queueR.length;i++)for(let j=i+1;j<queueR.length;j++){const a=queueR[i],b=queueR[j];if(a.uid===b.uid)continue;const al=Math.max(1+Math.floor((now-a.qt)/15000),1+Math.floor((now-b.qt)/15000));if(Math.abs(tierInfo(a.uid).t-tierInfo(b.uid).t)<=al){queueR.splice(j,1);queueR.splice(i,1);const r={id:rcode(),ps:[null,null],state:'wait',round:0,seq:[],t0:0,timer:null,quick:true,ranked:true};rooms.set(r.id,r);addTo(r,a);addTo(r,b);return matchRank()}}}
setInterval(matchRank,2000);
function leave(p){const qi=queue.indexOf(p);if(qi>=0)queue.splice(qi,1);const qj=queueR.indexOf(p);if(qj>=0)queueR.splice(qj,1);if(byUid.get(p.uid)===p)byUid.delete(p.uid);conns.set(p.ip,Math.max(0,(conns.get(p.ip)||1)-1));clearInterval(p.hb);
 const r=p.room;if(!r)return;if(r.state==='wait'){clearTimeout(r.timer);rooms.delete(r.id);return}
 if(r.state!=='over'){const w=r.ps[1-p.idx];r.state='over';clearTimeout(r.timer);clearTimeout(r.tt);if(w)finish(r,w.idx,true);endRoom(r,5000)}}
function pvpStream(req,res,u,ip){
 const uid=(u.searchParams.get('uid')||'').slice(0,80),nick=String(u.searchParams.get('nick')||'').replace(/[\u0000-\u001f\u007f<>]/g,'').trim().slice(0,12),mode=u.searchParams.get('mode'),code=String(u.searchParams.get('code')||'').toUpperCase().slice(0,4);
 if(uid.length<8||!nick||!['quick','rank','create','join'].includes(mode)){res.writeHead(400,H);return res.end()}
 if((conns.get(ip)||0)>=6){res.writeHead(429,H);return res.end()}
 res.writeHead(200,Object.assign({},H,{'Content-Type':'text/event-stream','Cache-Control':'no-cache, no-transform','Connection':'keep-alive','X-Accel-Buffering':'no'}));res.write('retry: 600000\n\n');
 const old=byUid.get(uid);if(old){try{old.res.end()}catch(x){}leave(old)}
 const dtq=u.searchParams.get('dt'),dev=dtq!==null&&/^[0-8]$/.test(dtq)?+dtq:null;
 if(dev!==null&&mode==='rank'){res.write('event: error\ndata: '+JSON.stringify({msg:'개발자 티어로는 랭크전을 할 수 없어요'})+'\n\n');return res.end()}
 const si=k=>{const v=u.searchParams.get(k);return v!==null&&/^\d{1,2}$/.test(v)?+v:0};const p={uid,nick,res,ip,room:null,idx:0,hp:HP0,n:0,acct:linked(uid),dev,sk:si('sk'),ts:si('ts')};byUid.set(uid,p);conns.set(ip,(conns.get(ip)||0)+1);
 p.hb=setInterval(()=>{try{res.write(':\n\n')}catch(x){}},15000);
 let closed=false;req.on('close',()=>{if(closed)return;closed=true;leave(p)});
 if(mode==='quick'||mode==='rank'){const rk=mode==='rank';if(rk&&!p.acct){ev(p,'error',{msg:'랭크전은 로그인해야 할 수 있어요'});return res.end()}const Q=rk?queueR:queue,o=rk?-1:Q.findIndex(q=>q.uid!==uid);if(o>=0){const q=Q.splice(o,1)[0],r={id:rcode(),ps:[null,null],state:'wait',round:0,seq:[],t0:0,timer:null,quick:true,ranked:rk};rooms.set(r.id,r);addTo(r,q);addTo(r,p)}else{p.qt=Date.now();Q.push(p);ev(p,'wait',{rank:rk});if(rk)matchRank()}}
 else if(mode==='create'){const r={id:rcode(),ps:[null,null],state:'wait',round:0,seq:[],t0:0,timer:null};rooms.set(r.id,r);addTo(r,p);r.timer=setTimeout(()=>{if(r.state==='wait'){ev(p,'error',{msg:'시간이 지나 방이 닫혔어요'});try{res.end()}catch(x){}}},600000)}
 else{const r=rooms.get(code);if(!r||r.ps[1]||r.state!=='wait'){ev(p,'error',{msg:'방을 찾을 수 없어요. 코드를 확인해 주세요'});return res.end()}clearTimeout(r.timer);addTo(r,p)}}
function pvpMiss(r,p){if(r.state!=='play')return;const t=Date.now();if(p.lm&&t-p.lm<200)return;p.lm=t;p.hp=Math.max(0,p.hp-1);const hp=r.ps.map(x=>x?x.hp:0);cast(r,'hp',{hp,who:p.idx});
 if(p.hp<=0){r.state='over';clearTimeout(r.tt);clearTimeout(r.timer);finish(r,1-p.idx,false);endRoom(r,8000)}}
function pvpAct(r,p,n){if(r.state!=='play'||!Number.isInteger(n)||n<=p.n||n>SEQ_LEN)return;const allowed=Math.floor((Date.now()-r.t0)/45)+1;if(n>allowed)return;p.n=n;p.la=Date.now();const o=r.ps[1-p.idx];if(o)ev(o,'prog',{n});
 if(n===SEQ_LEN){clearTimeout(r.tt);const dmg=Math.max(1,SEQ_LEN-(o?o.n:0));if(o)o.hp=Math.max(0,o.hp-dmg);r.state='between';afterRound(r,p.idx,dmg,o)}}
http.createServer((req,res)=>{const u=new URL(req.url,'http://x'),ip=ipOf(req);
 if(req.method==='OPTIONS'){res.writeHead(204,H);return res.end()}
 if(u.pathname==='/health'){res.writeHead(200);return res.end('ok')}
 if(req.method==='GET'&&u.pathname==='/api/rank'){if(limited(ip,'g',90))return send(res,429,{error:'rate'});const l=+u.searchParams.get('level');if(!Number.isInteger(l)||l<0||l>5)return send(res,400,{});return send(res,200,board(l,(u.searchParams.get('uid')||'').slice(0,80)))}
 if(req.method==='POST'&&u.pathname==='/api/score'){if(limited(ip,'p',20))return send(res,429,{error:'rate'});let b='';req.on('data',c=>{b+=c;if(b.length>4096)req.destroy()});req.on('end',()=>{
  let r;try{r=JSON.parse(b)}catch(e){return send(res,400,{})}
  const nick=String(r.nick||'').replace(/[\u0000-\u001f\u007f<>]/g,'').trim().slice(0,12),level=r.level,ms=r.ms,uid=String(r.uid||''),miss=r.misses|0;
  if(!linked(uid))return send(res,403,{error:'login'});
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

 if(authRoute(req,res,u,ip))return;
 if(u.pathname==='/api/pvp/me'&&req.method==='GET'){if(limited(ip,'g',90))return send(res,429,{});{const id=(u.searchParams.get('uid')||'').slice(0,80);return send(res,200,Object.assign(tierInfo(id),{guest:!linked(id)}))}}
 if(u.pathname==='/api/pvp/top'&&req.method==='GET'){if(limited(ip,'g',90))return send(res,429,{});const a=Object.entries(db.pvp).sort((x,y)=>y[1].r-x[1].r).slice(0,20).map(([id,x])=>{const t=tierInfo(id);return{nick:x.nick,r:x.r,t:t.t,name:t.name,w:x.w,l:x.l}});return send(res,200,a)}
 if(u.pathname==='/api/pvp/all'&&req.method==='GET'){if(limited(ip,'g',60))return send(res,429,{});const g=TIERS.map(()=>[]);Object.entries(db.pvp).forEach(([id,x])=>{const t=tierInfo(id);g[t.t].push({nick:x.nick,r:x.r,w:x.w,l:x.l})});g.forEach(a=>a.sort((x,y)=>y.r-x.r));return send(res,200,{total:Object.keys(db.pvp).length,tiers:TIERS.map((n,i)=>({t:i,name:n,list:g[i]}))})}
 if(u.pathname==='/api/pvp/stream'&&req.method==='GET'){return pvpStream(req,res,u,ip)}
 if(u.pathname==='/api/pvp/act'&&req.method==='POST'){if(limited(ip,'a',900))return send(res,429,{});return readBody(req,res,r=>{const p=byUid.get(String(r.uid||'')),rm=p&&p.room;if(rm&&rm.id===String(r.room||'')&&rm.ps[p.idx]===p)(r.miss?pvpMiss(rm,p):pvpAct(rm,p,r.n));send(res,200,{})})}
 if(req.method==='GET'&&(u.pathname==='/'||u.pathname==='/index.html')){fs.readFile(PAGE,(e,d)=>{if(e){res.writeHead(404);return res.end('index.html 없음')}res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','X-Content-Type-Options':'nosniff','Cache-Control':'no-cache'});res.end(d)});return}
 res.writeHead(404);res.end()}).listen(PORT,()=>console.log('listening on '+PORT));
