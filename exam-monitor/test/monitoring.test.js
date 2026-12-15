const test=require('node:test'),assert=require('node:assert/strict');
const incidents=require('../public/monitoring'),exam=require('../exam');
test('pair focus events without hiding priority evidence or changing raw records',()=>{
 const events=['fullscreen-unavailable','focus-lost','hidden','visible','focus-returned','focus-lost','override','focus-returned'].map((type,i)=>({type,at:i*1200}));
 const rows=incidents(events);
 assert.deepEqual(rows.map(r=>r.level),[0,1,2,1,0,0]);
 assert.equal(rows[1].duration,3600);
 assert.equal(rows[2].duration,1200);
 assert.equal(rows[3].duration,undefined);
 assert.equal(events[1].duration,undefined);
});
test('review lock, restore, deadline and submission controls',()=>{
 const quiz=exam.validateTest({title:'Fixture',questions:[{id:'q1',type:'blank',text:'Test',acceptedAnswers:['yes']}]});
 const s=exam.newSession('owner',quiz);
 const {studentId:id}=exam.join(s,{name:'Demo',number:'100'});
 const act=verb=>exam.reviewAttempt(s,id,'owner',verb+'-attempt');
 exam.start(s);
 const st=s.students[0];
 st.visible=st.focused=false;
 st.draft={q1:'yes'};
 assert.throws(()=>exam.reviewAttempt(s,id,'other','lock-attempt'));
 act('lock');
 assert.throws(()=>exam.submit(s,id,{}),/locked/);
 assert.equal(exam.studentView(s,st).reviewLocked,true);
 act('unlock');
 assert.equal(st.visible&&st.focused,true);
 assert.deepEqual(st.draft,{q1:'yes'});
 exam.submit(s,id,{q1:'yes'});
 act('remove');
 assert.equal(exam.privateView(s).students.length,0);
 assert.equal(exam.detailedResults(s).length,0);
 act('restore');
 assert.equal(s.students[0].submission.answers.q1,'yes');
 act('remove');
 exam.end(s);
 assert.throws(()=>act('restore'));
 assert.equal(s.students.length,0);
});function fixture(){
 const quiz=exam.validateTest({title:'Class',questions:[{id:'q1',type:'blank',text:'Test',acceptedAnswers:['yes']}]});
 const s=exam.newSession('owner',quiz,1000,{durationMinutes:5});
 for(const number of ['1','2'])exam.join(s,{name:'Demo',number},1000);
 exam.start(s,1000);
 return s;
}
test('reject new individual extensions and honor existing deadlines',()=>{
 const s=fixture(),[a,b]=s.students;
 a.draft={q1:'yes'};
 assert.throws(()=>exam.reviewAttempt(s,b.id,'owner','extend-attempt',2000,{minutes:2}));
 assert.equal(exam.studentView(s,b).deadlineAt,301000);
 b.extraMinutes=2; // Existing session from before the individual control was removed.
 assert.equal(exam.studentView(s,b).deadlineAt,421000);
 assert.equal(exam.studentView(s,a).deadlineAt,301000);
 exam.sweep(s,302000);
 assert.equal(a.submission.answers.q1,'yes');
 assert.equal(b.submission,null);
 assert.throws(()=>exam.join(s,{number:'3',name:'Late'},302000));
 exam.pause(s,'owner',311000);
 assert.equal(exam.studentView(s,b).remainingMs,110000);
 exam.resume(s,'owner',330000);
 assert.equal(exam.studentView(s,b).deadlineAt,440000);
 exam.sweep(s,440000);
 assert.equal(s.phase,'ended');
 assert.equal(a.submission.submittedAt,301000);
 assert.equal(b.submission.submittedAt,440000);
});
test('practice excluded on manual and timed completion, review does not erase or suppress later warnings',()=>{
 for(const auto of [true,false]){
  const s=fixture(),[a,b]=s.students;
  const act=(action,options)=>exam.reviewAttempt(s,a.id,'owner',action,2000,options);
  a.events.push({type:'focus-lost',at:1400});
  assert.throws(()=>act('review-attempt',{count:0}));
  act('review-attempt',{count:1});
  assert.equal(incidents.monitoringState(a).attention,false);
  a.events.push({type:'hidden',at:2500});
  assert.equal(incidents.monitoringState(a).level,2);
  act('practice-attempt');
  assert.equal(exam.publicView(s).students.length,1);
  assert.equal(require('../export-selection').selectExportStudents(s).students.length,1);
  if(auto)exam.sweep(s,302000);else exam.end(s,3000);
  assert.deepEqual(exam.detailedResults(s).map(x=>x.id),[b.id]);
 }
});
test('burst groups sum only actual time and keep connectivity separate',()=>{
 const rows=incidents(['hidden','visible','hidden','visible','disconnected','reconnected'].map((type,i)=>({type,at:1000*i})));
 assert.equal(rows.length,2);
 assert.equal(rows[0].duration,2000);
 assert.equal(rows[0].count,2);
 assert.equal(rows[1].duration,1000);
 assert.equal(rows[1].level,0);
});
