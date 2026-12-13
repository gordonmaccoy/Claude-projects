// From exam-monitor: node scripts/check-classrooms.cjs [rounds] [rooms]
// Local PGlite by default. Append --postgres after both numbers for Windows PostgreSQL. Each round synchronizes 20 edits per room every 3 seconds.
// Timings are p50, p95 and p99 in milliseconds. RSS includes clients, excludes native PostgreSQL.
const req=require('module').createRequire(process.cwd()+'/package.json'),{PGlite}=req('@electric-sql/pglite'),{io}=req('socket.io-client'),exam=req('./exam'),native=process.argv.includes('--postgres'),db=native?null:new PGlite();
let tail=Promise.resolve(),sql=[],wait=[],writes=0;
let pg;
async function connect(){if(pg){
  const start=performance.now(),c=await pg.pool.connect();wait.push(performance.now()-start);
  return {release:()=>c.release(),query:async(...a)=>{const t=performance.now();const result=await c.query(...a);sql.push(performance.now()-t);if(a[0].startsWith('UPDATE onscreen_v2_sessions'))writes++;return result}};
}let release,prev=tail,t=performance.now();tail=new Promise(r=>release=r);await prev;wait.push(performance.now()-t);return {release,query:async(...a)=>{let t=performance.now();let result=await db.query(...a);sql.push(performance.now()-t);if(a[0].startsWith('UPDATE onscreen_v2_sessions'))writes++;return result}}}
const pool={connect,query:async(...a)=>{let c=await connect();try{return await c.query(...a)}finally{c.release()}}};
const stats=a=>[.5,.95,.99].map(q=>+a.sort((a,b)=>a-b)[Math.ceil(q*a.length)-1]?.toFixed(2));
(async()=>{if(native) pg=await require('./local-test-postgres.cjs')();let store=req('./store').createStore(pool);await store.init();
const app=req('./server').createApp({store,verifyUser:async id=>({id,email:id+"@example.invalid"}),aiConfigured:false});
await new Promise(r=>app.server.listen(0,'127.0.0.1',r));
const failures=new WeakMap();
let connectErrors=0;
const open=(retry=false)=>{
  const socket=io('http://127.0.0.1:'+app.server.address().port,{transports:['websocket'],forceNew:true,reconnection:retry,reconnectionAttempts:3});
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
  const times=[],start=performance.now();sql=[];wait=[];writes=0;
  const results=await Promise.all(group.map(async(c,i)=>{
    const t=performance.now(),r=await send(c,'student:'+event,body(i)).catch(error=>{
      throw new Error(JSON.stringify({name,index:i,connected:c.connected,reason:failures.get(c),acked:times.length,total:group.length,message:error.message}));
    });
    times.push(performance.now()-t);return r;
  }));
  console.log(JSON.stringify({name,count:group.length,ms:stats(times),wall:Math.round(performance.now()-start),sql:stats(sql),wait:stats(wait),writes,rss:Math.round(process.memoryUsage().rss/1048576)}));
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
  const identity=i=>({sessionId:ids[room(i)],revisioned:true});
  const joins=await phase('join','join',i=>({...identity(i),name:'Learner '+i,number:String(i+1)}));
  await Promise.all(ids.map(id=>store.mutate(id,s=>exam.start(s))));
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
  await app.close();await (pg||db).close();
}
})().catch(e=>{console.error(e);process.exitCode=1});
