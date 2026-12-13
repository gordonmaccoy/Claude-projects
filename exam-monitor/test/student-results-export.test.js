const {test}=require('node:test'),assert=require('node:assert/strict');
const {selectExportStudents}=require('../export-selection');
const {studentResultsPdf,studentReports}=require('../student-results-pdf');
const {PDFDocument,PDFName}=require('pdf-lib');
const fs=require('node:fs');
const fixture={id:'REPORT1',mode:'test',phase:'ended',createdAt:1794787200000,test:{title:'Week 11 Quiz - Online video Weeks 10 & 11',questions:[
 {id:'q1',type:'mc',text:'Which sentence correctly uses the present perfect tense?',points:1,options:[{id:'a',text:'I have visit Jeju Island before.'},{id:'b',text:'I visited Jeju Island last year.'},{id:'c',text:'I have visited Jeju Island before.'}],correctOptionId:'c'},
 {id:'q2',type:'short',text:'Explain the difference between a habit and an action happening now. 한국어도 표시됩니다.',points:5,modelAnswer:'A habit repeats; a current action is happening now.'},
 {id:'q3',type:'blank',text:'Complete the sentence: She ___ studying English.',acceptedAnswers:['is'],points:1}
 ]},students:[
 {id:'s2',number:'26010220',name:'Sara Ahmed',events:[],submission:{answers:{q1:'a',q2:'A habit repeats; a current action is happening now.',q3:'was'},submittedAt:1794787200000}},
 {id:'s1',number:'26010219',name:'이우진',events:[],optionOrder:{q1:['c','a','b']},submission:{answers:{q1:'c',q2:'A habit repeats; a current action is happening now.',q3:'is'},submittedAt:1794787200000}}
 ]};
test('selection validates IDs, excludes others and does not mutate the source',()=>{
 const selected=selectExportStudents(fixture,'["s1"]');assert.deepEqual(selected.students.map(s=>s.id),['s1']);assert.equal(fixture.students.length,2);
 for(const ids of ['bad','[]','["other"]',{},[1]])assert.throws(()=>selectExportStudents(fixture,ids),e=>e.status===400);
 assert.equal(selectExportStudents(fixture),fixture);
});
test('full reports preserve student answer order, scores, wrong answers and Korean names',()=>{
 const reports=studentReports(fixture);assert.equal(reports[0].name,'이우진');assert.equal(reports[0].result.percentage,100);assert.equal(reports[0].questions[0].options[0].id,'c');assert.equal(reports[1].questions[0].assessment.optionId,'a');assert.equal(reports[1].questions[0].assessment.status,'incorrect');
});
test('PDF starts each student on a fresh page and paginates long responses',async()=>{
 const bytes=await studentResultsPdf(fixture),pdf=await PDFDocument.load(bytes);assert.equal(pdf.getPageCount(),2);assert.match(pdf.getTitle(),/Full Student Reports/);
 fs.mkdirSync('output/results-download',{recursive:true});fs.writeFileSync('output/results-download/full-student-reports.pdf',bytes);
 let i=0;for(const [,image]of pdf.context.enumerateIndirectObjects())if(image.dict?.get(PDFName.of('Subtype'))?.toString()==='/Image')fs.writeFileSync('output/results-download/report-'+(++i)+'.jpg',Buffer.from(image.contents));
 const single=await PDFDocument.load(await studentResultsPdf(selectExportStudents(fixture,['s1'])));assert.equal(single.getPageCount(),1);
 const long=structuredClone(fixture);long.students=long.students.slice(0,1);long.test.questions[1].text='A long question 한국어. '.repeat(400);assert.ok((await PDFDocument.load(await studentResultsPdf(long))).getPageCount()>2);
});
test('HTTP selection applies to Excel/PDF and rejects invalid or non-PDF full reports',async()=>{
 const {createApp}=require('../server'),{once}=require('node:events'),{unzipSync,strFromU8}=require('fflate');
 const s={...fixture,ownerId:'owner'},events=[],store={recordExamEvent:async(...args)=>{events.push(args)},accountState:async()=> 'active',getSession:async()=>s,mutate:async()=>({session:s})};
 const app=createApp({store,verifyUser:async token=>({id:token,email:'owner@example.com'}),sweepInterval:0});app.server.listen(0,'127.0.0.1');await once(app.server,'listening');
 const get=(query,owner='owner')=>fetch('http://127.0.0.1:'+app.server.address().port+'/api/sessions/REPORT1/export?'+query,{headers:{Authorization:'Bearer '+owner}});
 try{
  const q='studentIds='+encodeURIComponent('["s1"]');const r=await get('format=xlsx&detail=1&'+q);assert.equal(r.status,200);assert.deepEqual(events,[['owner','download-prepared',s.id]]);const sheet=strFromU8(unzipSync(new Uint8Array(await r.arrayBuffer()))['xl/worksheets/sheet1.xml']);assert.ok(sheet.includes('이우진'));assert.ok(!sheet.includes('Sara Ahmed'));
  assert.equal((await get('format=pdf&report=full&'+q,'stranger')).status,404);
  assert.equal((await get('format=xlsx&report=full')).status,400);assert.equal((await get('studentIds=%5B%5D')).status,400);
  const full=await get('format=pdf&report=full&'+q);assert.equal(full.status,200);assert.equal((await PDFDocument.load(await full.arrayBuffer())).getPageCount(),1);
 }finally{await app.close();}
});
