// Windows-only cold restore. Generates an isolated database under the OS temp directory.
const assert=require('node:assert/strict');
const {createStore}=require('../store');
const exam=require('../exam');
(async()=>{
 const db=await require('./local-test-postgres.cjs')();
 try{
  const store=createStore(db.pool);
  await store.init();
  const s=exam.newSession('synthetic',{title:'Recovery',questions:[{id:'q',text:'Sample',options:[{id:'a',text:'Yes'},{id:'b',text:'No'}],correctOptionId:'a'}]});
  const attempts=Array.from({length:30},(_,i)=>exam.join(s,{name:'Sample '+i,number:String(i)}));
  exam.start(s);
  for(const [i,a] of attempts.entries()){
    exam.saveDraft(s,a.studentId,{q:i%2?'b':'a'});
    if(i<25)exam.submit(s,a.studentId,{q:i%2?'b':'a'});
  }
  await store.createSession(s);
  await store.recordExamEvent('synthetic','start',s.id);
  const expected=await store.getSession(s.id);
  const elapsed=await db.restoreColdCopy();
  const restored=createStore(db.pool);
  const actual=await restored.getSession(s.id);
  assert.deepEqual(actual,expected);
  assert.equal((await restored.adminAudit({})).total,1);
  assert.equal(new Set(actual.students.slice(0,25).map(st=>st.submission.receiptId)).size,25);
  for(const a of attempts.slice(25))assert.equal(exam.join(actual,{resumeToken:a.resumeToken}).studentId,a.studentId);
  await restored.examChange(s.id,'synthetic','end',draft=>exam.end(draft));
  assert.equal((await restored.getSession(s.id)).students.filter(st=>st.submission).length,30);
  console.log('Cold restore verified, PostgreSQL', (await db.pool.query('SHOW server_version')).rows[0].server_version,elapsed,'ms for copy and startup, 25 submissions, 5 drafts, 1 audit row, write verified');
 }finally{await db.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
