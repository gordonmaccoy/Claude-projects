// From exam-monitor: node scripts/check-classrooms.cjs [rounds] [rooms]
// Local PGlite by default. Append --postgres after both numbers for Windows PostgreSQL. Each round synchronizes 20 edits per room every 3 seconds.
// Timings are p50, p95 and p99 in milliseconds. RSS excludes native PostgreSQL.
// --postgres --split reports server-only RSS. --full-echo simulates older clients.
const req=require('module').createRequire(process.cwd()+'/package.json'),hosted=process.env.EXAMIO_FIXTURE_SCHEMA,
 {io}=hosted?require('./fixture-client.cjs'):req('socket.io-client'),exam=req('./exam'),native=process.argv.includes('--postgres'),db=native?null:new (req('@electric-sql/pglite').PGlite)();
let tail=Promise.resolve(),sql=[],wait=[],writes=0;
let pg,slow={};
async function connect(){if(pg){
  const start=performance.now(),c=await pg.pool.connect();wait.push(performance.now()-start);
  return {release:()=>c.release(),query:async(...a)=>{const t=performance.now();const result=await c.query(...a);const duration=performance.now()-t;sql.push(duration);const verb=/^\s*(COMMIT|SELECT|INSERT|UPDATE|BEGIN|ROLLBACK)\b/i.exec(a[0])?.[1]||'other';if(duration>50)slow[verb]=Math.max(slow[verb]||0,Math.round(duration));if(a[0].startsWith('UPDATE onscreen_v2_sessions'))writes++;return result}};
}let release,prev=tail,t=performance.now();tail=new Promise(r=>release=r);await prev;wait.push(performance.now()-t);return {release,query:async(...a)=>{let t=performance.now();let result=await db.query(...a);sql.push(performance.now()-t);if(a[0].startsWith('UPDATE onscreen_v2_sessions'))writes++;return result}}}
const pool={connect,query:async(...a)=>{let c=await connect();try{return await c.query(...a)}finally{c.release()}}};
const stats=a=>[.5,.95,.99].map(q=>+a.sort((a,b)=>a-b)[Math.ceil(q*a.length)-1]?.toFixed(2));
async function startFixture(){
if(hosted){
 if(!/^verification_[a-f0-9]{24}$/.test(hosted)||!native)throw Error('Invalid test schema');
 const config=req('./development-database').developmentDatabase(process.env);
 const p=new (req('pg').Pool)({...config,max:10,connectionTimeoutMillis:10000,options:'-c search_path='+hosted+' -c statement_timeout=10000'});
 const {rows}=await p.query('select current_schema() as name, cardinality(current_schemas(false)) as n');
 if(rows[0].name!==hosted||rows[0].n!==1)throw Error('Isolation failed');
 pg={pool:p,close:()=>p.end()};
}else if(native) pg=await require('./local-test-postgres.cjs')();
const store=req('./store').createStore(pool);await store.init();
const app=req('./server').createApp({store,verifyUser:async id=>({id,email:id+"@example.invalid"}),aiConfigured:false});
await new Promise(r=>app.server.listen(0,'127.0.0.1',r));
const delay=require('node:perf_hooks').monitorEventLoopDelay({resolution:10});
delay.enable();
return {
  port:app.server.address().port,
  createSession:s=>store.createSession(s),
  getSession:id=>store.getSession(id),
  reset(){sql=[];wait=[];writes=0;slow={};delay.reset()},
  metrics(){return {slow,sql:stats(sql),wait:stats(wait),writes,rss:Math.round(process.memoryUsage().rss/1048576),loopMaxMs:Math.round(delay.max/1e6)}},
  async close(){delay.disable();await app.close();await (pg||db).close()}
};
}
// --split isolates client work from the server event loop. Both processes
// stay on this machine and use only the test fixture's disposable database.
async function splitFixture(){
 const child=require('node:child_process').fork(__filename,['--fixture','--postgres'],{windowsHide:true});
 const pending=new Map();
 let seq=0,exited=false;
 child.on('message',({id,value,error})=>{
   const call=pending.get(id);
   if(!call)return;
   pending.delete(id);
   if(error)call.reject(Error(error));else call.resolve(value);
 });
 function stop(){
   exited=true;
   for(const call of pending.values())call.reject(Error('Local fixture stopped'));
   pending.clear();
 }
 child.on('error',stop);child.on('exit',stop);
 const rpc=(method,arg)=>new Promise((resolve,reject)=>{
   if(exited)return reject(Error('Local fixture unavailable'));
   const id=++seq;
   pending.set(id,{resolve,reject});child.send({id,method,arg});
 });
 return {port:await rpc('port'),createSession:s=>rpc('createSession',s),getSession:id=>rpc('getSession',id),
   reset:()=>rpc('reset'),metrics:()=>rpc('metrics'),close:()=>rpc('close')};
}
(async()=>{
if(process.argv.includes('--fixture')&&process.send){
 const ready=startFixture();
 let closed=false;
 process.on('disconnect',async()=>{if(!closed)await (await ready).close()});
 process.on('message',async({id,method,arg})=>{
   try{
     const fixture=await ready;
     if(!Object.hasOwn(fixture,method))throw Error('Unknown operation');
     const value=method==='port'?fixture.port:await fixture[method](arg);
     if(method==='close')closed=true;
     process.send({id,value},()=>{if(closed)process.disconnect()});
   }catch(error){process.send({id,error:error.message},()=>process.disconnect())}
 });
 return;
}
const split=native&&process.argv.includes('--split');
const store=await (split?splitFixture():startFixture());
const failures=new WeakMap();
let connectErrors=0;
const open=(retry=false)=>{
  const socket=io('http://127.0.0.1:'+store.port,{transports:['websocket'],forceNew:true,reconnection:retry,reconnectionAttempts:3});
  socket.on('connect_error',error=>{connectErrors++;failures.set(socket,error.description?.code||error.message)});
  socket.on('disconnect',reason=>failures.set(socket,reason));
  return socket;
};
const assert=require('node:assert/strict');
const rooms=Number(process.argv[3]||25), size=20, rounds=Number(process.argv[2]||20);
const soak=process.argv.includes('--soak');
const intervalMs=soak?30000:3000;
assert(Number.isInteger(rooms)&&rooms>=1&&rooms<=250);
assert(Number.isInteger(rounds)&&rounds>=2&&rounds<=(soak?960:300));
if(soak)assert(native && rooms<=15);
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const dashboard=[],ids=[],clients=[],teachers=[],receipts=new Set(),updates=Array(rooms).fill(0);
const room=i=>Math.floor(i/size);
const send=(socket,event,data)=>socket.timeout(10000).emitWithAck(event,data).then(r=>{
  assert.ok(r.ok,event+' '+r.error);return r;
});
async function phase(name,event,body,group=clients){
  await store.reset();
  const times=[],start=performance.now();
  const results=await Promise.all(group.map(async(c,i)=>{
    const t=performance.now(),r=await send(c,'student:'+event,body(i)).catch(error=>{
      throw new Error(JSON.stringify({name,index:i,connected:c.connected,reason:failures.get(c),acked:times.length,total:group.length,message:error.message}));
    });
    times.push(performance.now()-t);return r;
  }));
  console.log(JSON.stringify({name,count:group.length,ms:stats(times),wall:Math.round(performance.now()-start),split,...await store.metrics()}));
  return results;
}
const displays=[], displayUpdates=Array(rooms).fill(0);
const teacherTimes=[],displayTimes=[];
let submittedAt;
try{
  for(let n=0;n<rooms;n++){
    const token='synthetic-'+n;
    const session=exam.newSession(token,{title:'Room '+n,questions:Array.from({length:20},(_,i)=>({id:'q'+i,text:'Example '+i,options:['a','b','c','d'].map(id=>({id,text:'Option '+id})),correctOptionId:'a'}))});
    // This fixture bypasses the HTTP launcher and its room collision retries.
    const roomName=require('../rooms').roomName('Synthetic room '+n);
    session.roomName=roomName.name;
    session.roomKey=roomName.key;
    await store.createSession(session);
    ids.push(session.id);
    const teacher=open();
    teachers.push(teacher);
    teacher.on('professor:update',view=>{
      if(submittedAt && !teacherTimes[n] && view.students.length===size && view.students.every(st=>st.result?.score!==undefined))
        teacherTimes[n]=performance.now()-submittedAt;
    });
    teacher.on('professor:update',view=>{assert.equal(view.id,session.id);dashboard[n]=view;updates[n]++});
    await send(teacher,'professor:watch',{sessionId:session.id,token});
    const display=open();
    displays.push(display);
    display.on('display:update',view=>{
      if(submittedAt && !displayTimes[n] && view.students.length===size && view.students.every(st=>st.submitted))
        displayTimes[n]=performance.now()-submittedAt;
    });
    display.on('display:update',view=>{assert.equal(view.title,session.test.title);displayUpdates[n]++});
    const watched=await send(display,'display:watch',{sessionId:session.id,token:session.displayToken});
    assert.equal(watched.view.title,session.test.title);
    const wave=Array.from({length:size},()=>open());
    clients.push(...wave);
    await Promise.all(wave.map(c=>new Promise((resolve,reject)=>c.once('connect',resolve).once('connect_error',reject))));
  }
  const identity=i=>({sessionId:ids[room(i)],revisioned:true,draftAckOnly:!process.argv.includes('--full-echo')});
  const joins=await phase('join','join',i=>({...identity(i),name:'Learner '+i,number:String(i+1)}));
  // Exercise the teacher endpoint and wait for delivery before measuring drafts.
  // Direct store mutations skipped the start broadcast and attached question
  // delivery to the first autosave instead.
  const startedAt=performance.now(), startTimes=[];
  const launches=clients.map(c=>new Promise(resolve=>{
    function ready(view){
      if(view.phase!=='running'||!view.test)return;
      c.off('student:update',ready);
      startTimes.push(performance.now()-startedAt);
      resolve();
    }
    c.on('student:update',ready);
  }));
  await Promise.all(ids.map(async(id,n)=>{
    const response=await fetch('http://127.0.0.1:'+store.port+'/api/sessions/'+id+'/start',{
      method:'POST',headers:{Authorization:'Bearer synthetic-'+n,'Content-Type':'application/json'},body:'{}',signal:AbortSignal.timeout(15000)
    });
    assert.equal(response.status,200,'teacher start failed');
    await response.arrayBuffer();
  }));
  let timeout;
  try{
    await Promise.race([Promise.all(launches),new Promise((_,reject)=>{
      timeout=setTimeout(()=>reject(Error('Missing student start updates')),15000);
    })]);
  }finally{clearTimeout(timeout)}
  console.log(JSON.stringify({name:'start',count:startTimes.length,ms:stats(startTimes)}));
  const answers=clients.map(()=>({}));
  for(let k=0;k<rounds;k++){
    const start=performance.now();
    const saves=await phase('save-'+k,'draft',i=>{
      answers[i]['q'+k%20]=((i+Math.floor(k/20))%2?'b':'a');
      return {revision:k,answers:answers[i],compact:true};
    });
    saves.forEach(r=>assert.equal(r.revision,k+1));
    if(k===Math.floor(rounds/2)){
      const subset=ids.map((_,n)=>n*size);
      const fresh=subset.map(i=>{clients[i].disconnect();return clients[i]=open(process.argv.includes('--retry-connect'))});
      const resumed=await phase('resume','join',j=>({...identity(subset[j]),resumeToken:joins[subset[j]].resumeToken}),fresh);
      resumed.forEach((r,j)=>assert.deepEqual(r.view.draft,answers[subset[j]]));
      console.log(JSON.stringify({name:'transport',connectErrors,retry:process.argv.includes('--retry-connect')}));
    }
    if(k%10===9)await phase('visibility','visibility',()=>({visible:true}));
    await pause(Math.max(0,intervalMs-performance.now()+start));
  }
  const payload=i=>({revision:rounds,answers:answers[i],requestId:'synthetic-final-'+i});
  submittedAt=performance.now();
  const finals=await phase('submit','submit',payload);
  const retries=await phase('retry','submit',payload);
  const complete=()=>teacherTimes.filter(Boolean).length===rooms && displayTimes.filter(Boolean).length===rooms;
  while(!complete() && performance.now()-submittedAt<10000)await pause(25);
  assert.ok(complete(),'Not all dashboards received final results');
  console.log(JSON.stringify({name:'final-views',rooms,teacher:stats(teacherTimes),display:stats(displayTimes)}));
  for(const [n,id] of ids.entries()){
    const s=await store.getSession(id);
    assert.equal(s.students.length,size);
    assert(updates[n]>0);
    assert(displayUpdates[n]>0);
    assert.equal(dashboard[n].students.length,size);
    assert(dashboard[n].students.every(st=>st.result && st.result.score!==undefined));
    for(const st of s.students){
      const i=joins.findIndex(j=>j.studentId===st.id);
      assert.equal(room(i),n);
      const sub=st.submission;
      assert.deepEqual(sub.answers,answers[i]);
      assert.equal(dashboard[n].students.find(row=>row.id===st.id).result.score,sub.originalScore);
      assert.equal(sub.originalScore,Object.values(answers[i]).filter(a=>a==='a').length);
      assert.ok(sub.receiptId);
      assert.equal(sub.receiptId,finals[i].view.receiptId);
      assert.equal(sub.receiptId,retries[i].view.receiptId);
      receipts.add(sub.receiptId);
    }
  }
  assert.equal(receipts.size,clients.length);
  console.log('verified',receipts.size,'receipts across',rooms,'rooms, minimum teacher updates',Math.min(...updates));
}finally{
  for(const socket of [...teachers,...displays,...clients])socket.disconnect();
  await store.close();
}
})().catch(e=>{console.error(e);process.exitCode=1});
