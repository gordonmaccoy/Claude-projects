const {test}=require('node:test');
const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {createStore}=require('../store');
const exam=require('../exam');

test('session transaction checks owner state, rolls back failed saves and preserves legacy sessions',async()=>{
 const db=new PGlite();
 const pool={query:(...args)=>db.query(...args),connect:async()=>({query:pool.query,release(){}})};
 const store=createStore(pool);
 try{
  await store.init();
  const s=exam.newSession('teacher-a',null);
  await store.createSession(s);
  await assert.rejects(store.mutate(s.id,async(draft,at,client)=>{
   await client.query("UPDATE onscreen_v2_accounts SET state='deleting' WHERE owner_id='teacher-a'");
   draft.phase='ended';
   throw Error('synthetic failure');
  }),/synthetic failure/);
  assert.equal(await store.accountState('teacher-a'),'active');
  assert.equal((await store.getSession(s.id)).phase,s.phase);
  await db.query("UPDATE onscreen_v2_accounts SET state='deleting' WHERE owner_id='teacher-a'");
  let called=false;
  await assert.rejects(store.mutate(s.id,()=>{called=true}),{status:423});
  assert.equal(called,false);
  await assert.rejects(store.mutate('missing',()=>{}),/Session not found/);
  const legacy=exam.newSession('legacy',null,Date.now(),{roomName:'Legacy room'});
  await db.query('INSERT INTO onscreen_v2_sessions(id,owner_id,data) VALUES($1,$2,$3)',[legacy.id,'legacy',JSON.stringify(legacy)]);
  await store.mutate(legacy.id,draft=>{draft.resultTitle='Restored'});
  assert.equal((await store.getSession(legacy.id)).resultTitle,'Restored');
 }finally{await db.close()}
});
