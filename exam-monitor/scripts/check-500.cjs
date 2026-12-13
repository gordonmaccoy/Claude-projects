// Run from exam-monitor with Node 24. No external DB or real credentials.
const req=require('module').createRequire(process.cwd()+'/package.json'),{PGlite}=req('@electric-sql/pglite'),{io}=req('socket.io-client'),exam=req('./exam'),db=new PGlite();
let tail=Promise.resolve(),sql=[],wait=[],writes=0;
async function connect(){let release,prev=tail,t=performance.now();tail=new Promise(r=>release=r);await prev;wait.push(performance.now()-t);return {release,query:async(...a)=>{let t=performance.now();let result=await db.query(...a);sql.push(performance.now()-t);if(a[0].startsWith('UPDATE onscreen_v2_sessions'))writes++;return result}}}
const pool={connect,query:async(...a)=>{let c=await connect();try{return await c.query(...a)}finally{c.release()}}};
const stats=a=>[.5,.95,.99].map(q=>+a.sort((a,b)=>a-b)[Math.ceil(q*a.length)-1]?.toFixed(2));
(async()=>{let store=req('./store').createStore(pool);await store.init();
const app=req('./server').createApp({store,verifyUser:async()=>null,sweepInterval:0,aiConfigured:false});
await new Promise(r=>app.server.listen(0,'127.0.0.1',r));
const open=()=>io('http://127.0.0.1:'+app.server.address().port,{transports:['websocket'],forceNew:true,reconnection:false});
try{let session=exam.newSession('synthetic',{title:'Practice',questions:Array.from({length:20},(_,i)=>({id:'q'+i,text:'Example '+i,options:['a','b','c','d'].map(id=>({id,text:'Option '+id})),correctOptionId:'a'}))});
await store.createSession(session);let sid=session.id,clients=[];
for(let wave=0;wave<20;wave++){
 const group=Array.from({length:25},open);
 clients.push(...group);
 await Promise.all(group.map(c=>new Promise((resolve,reject)=>c.once('connect',resolve).once('connect_error',reject))));
}
console.log('connected',clients.length);
async function phase(name,group,event,body){sql=[];wait=[];writes=0;let cpu=process.cpuUsage(),start=performance.now(),times=[];
let rs=await Promise.all(group.map(async(c,i)=>{let t=performance.now(),r=await c.timeout(60000).emitWithAck('student:'+event,body(i));times.push(performance.now()-t);return r}));
let used=process.cpuUsage(cpu);console.log(JSON.stringify({name,n:rs.length,ok:rs.filter(r=>r.ok).length,ms:stats(times),wall:Math.round(performance.now()-start),sql:stats(sql),wait:stats(wait),writes,sqlCount:sql.length,cpuMs:Math.round((used.user+used.system)/1000),rssMiB:Math.round(process.memoryUsage().rss/1048576),ackBytes:Buffer.byteLength(JSON.stringify(rs[0]))}));return rs}
let joins=await phase('join',clients,'join',i=>({sessionId:sid,revisioned:true,name:'Synthetic '+i,number:String(i+1)}));
await store.mutate(sid,s=>exam.start(s));
const answers=Object.fromEntries(session.test.questions.map(q=>[q.id,'a']));
await phase('draft',clients,'draft',()=>({revision:0,answers,compact:true}));
await phase('repeat',clients,'draft',()=>({revision:1,answers,compact:true}));
await phase('visibility',clients,'visibility',()=>({visible:true}));
console.log('session bytes',Buffer.byteLength(JSON.stringify(await store.getSession(sid))));
for(let i=0;i<10;i++){clients[i].disconnect();clients[i]=open()}
let resumes=await phase('resume',clients.slice(0,10),'join',i=>({sessionId:sid,revisioned:true,resumeToken:joins[i].resumeToken}));
console.log('restored',resumes.filter(r=>Object.keys(r.view.draft).length===20).length);
await phase('submit',clients,'submit',i=>({revision:1,answers,requestId:'synthetic-final-'+i}));
let saved=await store.getSession(sid);console.log('verified',saved.students.filter(st=>st.submission?.originalScore===20).length);
require('node:assert/strict').equal(saved.students.filter(st=>st.submission?.originalScore===20 && st.submission.receiptId).length,500);let late=structuredClone(saved);late.students[0].submission=null;late.students[0].draft={q0:'b'};late.deadlineAt=Date.now();exam.sweep(late,late.deadlineAt+1);console.log('deadline preserved prior draft',late.students[0].submission.answers.q0==='b');
}finally{clientsCleanup();await app.close();await db.close()}function clientsCleanup(){app.io?.disconnectSockets(true)}})().then(()=>process.exit(0)).catch(e=>{console.error(e.message);process.exit(1)})

