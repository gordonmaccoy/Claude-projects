const {test}=require('node:test');
const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {createStore}=require('../store');
const exam=require('../exam');
const DAY=86400000;
test('exam retention, trash and atomic accountability',async()=>{
 const db=new PGlite();
 const pool={query:(...args)=>db.query(...args),connect:async()=>({query:pool.query,release(){}})};
 const store=createStore(pool);
 try{
  await store.init();
  const now=Date.now(),past=now-30*DAY;
  async function seed(changes={}){
    const s=exam.newSession('owner',{title:'Synthetic',questions:[{id:'q',text:'Example',options:[{id:'a',text:'Yes'},{id:'b',text:'No'}],correctOptionId:'a'}]},past-10000);
    const a=exam.join(s,{number:'123',name:'Synthetic Student'},past-9000);
    exam.start(s,past-8000);
    s.students[0].connectionId='synthetic';
    exam.submit(s,a.studentId,{q:'a'},past-1000);
    exam.end(s,past);
    Object.assign(s,changes);
    await store.createSession(s);
    return s;
  }
  const expired=await seed();
  const safe=[];
  for(const change of [{phase:'running'},{archivedAt:now},{gradingPending:true},{endedAt:past+1},{accessRetentionDays:undefined}])
    safe.push(await seed(change));
  await store.recordExamEvent('owner','download-prepared',expired.id);
  await db.query("UPDATE onscreen_v2_admin_audit SET created_at=now()-interval '731 days'");
  assert.deepEqual(await store.cleanupExamData(now),{sessions:1,audit:1});
  assert.deepEqual(await store.cleanupExamData(now),{sessions:0,audit:0});
  const result=await store.getSession(expired.id);
  assert.equal(result.displayToken,undefined);
  assert.equal(result.students[0].tokenHash,undefined);
  assert.equal(result.students[0].connectionId,undefined);
  assert.deepEqual(result.students[0].submission,expired.students[0].submission);
  for(const s of safe)assert.equal((await store.getSession(s.id)).displayToken,s.displayToken);
  await assert.rejects(store.examChange(expired.id,'stranger','rename',s=>s.resultTitle='bad'));
  await assert.rejects(store.examChange(expired.id,'owner','unknown',s=>s.resultTitle='bad'));
  assert.equal((await store.getSession(expired.id)).resultTitle,undefined);
  await store.examChange(expired.id,'owner','trash',s=>{s.deletedAt=now});
  await store.purgeExpiredTrash(now+30*DAY-1);
  assert.equal(await store.changeTrash('owner','results',expired.id,true,now+30*DAY-1),true);
  await store.examChange(expired.id,'owner','trash',s=>{s.deletedAt=now});
  await store.purgeExpiredTrash(now+30*DAY);
  assert.equal((await db.query('SELECT id FROM onscreen_v2_sessions WHERE id=$1',[expired.id])).rows.length,0);
  const audit=await store.adminAudit({});
  assert.equal(audit.total,3);
  assert.ok(audit.items.every(row=>row.actor_id==='owner' && row.target_id===expired.id));
  assert.ok(!JSON.stringify(audit).includes('Synthetic Student'));
 }finally{await db.close()}
});
