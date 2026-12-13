const {test}=require('node:test'),assert=require('node:assert/strict');
const {PDFDocument,StandardFonts,rgb}=require('pdf-lib');const {extractDocument,parseTest}=require('../documents');
const success=value=>({ok:true,json:async()=>({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(value)}]}]})});
async function fixture(){const pdf=await PDFDocument.create(),page=pdf.addPage([600,800]),font=await pdf.embedFont(StandardFonts.Helvetica);const text=(value,x,y)=>page.drawText(value,{x,y,font,size:12});text('Answer Key',40,760);text('November 14, 2026',40,740);text('Grammar Quiz',40,720);for(const [i,q]of ['I ___ studying now.','We ___ worked here since 2002.','Choose the present tense.'].entries()){const y=680-i*120;text((i+1)+'.',40,y);text(q,70,y);text('A',60,y-26);text(i===0?'am':i===1?'have':'I work.',85,y-26);text('B',60,y-52);text(i===0?'is':i===1?'has':'I worked.',85,y-52);if(i!==1){page.drawRectangle({x:40,y:y-25,width:6,height:7,color:rgb(0,0.8,0)});if(i===2)page.drawRectangle({x:40,y:y-51,width:6,height:7,color:rgb(0,0.8,0)});}}return Buffer.from(await pdf.save());}
test('readable Socrative questions survive absent and conflicting visual keys; AI fills missing keys',async()=>{
const source=await extractDocument({originalname:'grammar.pdf',buffer:await fixture()});const parsed=parseTest(source);assert.equal(parsed.test.questions.length,3);assert.ok(parsed.test.questions[0].correctOptionId);assert.equal(parsed.test.questions[1].correctOptionId,'');assert.equal(parsed.test.questions[2].answerKeyConflict,true);
let calls=0;const importer=require('../answer-key').createAIImporter({key:'test',model:'test',fetch:async(url,request)=>{calls++;const input=JSON.parse(JSON.parse(request.body).input);return success({answers:input.questions.map(q=>({questionId:q.id,correctOptionId:q.options[0].id,acceptedAnswers:[],uncertain:false,explanation:'The present perfect requires have.'}))});}});
const result=await importer({source});assert.equal(result.test.questions.length,3);assert.ok(result.test.questions[1].correctOptionId);assert.equal(result.test.questions[2].correctOptionId,'');assert.ok(result.warnings.some(w=>/conflict/i.test(w)));assert.equal(calls,1);
});

test('wrapped short-answer keys stay one complete answer',async()=>{
const pdf=await PDFDocument.create(),page=pdf.addPage(),font=await pdf.embedFont(StandardFonts.Helvetica),text=(value,x,y)=>page.drawText(value,{x,y,font,size:12});text('Answer Key',40,760);text('November 14, 2026',40,740);text('Grammar Quiz',40,720);text('1.',40,680);text('Write a complete sentence.',70,680);text('The student has been',62,654);text('studying English.',62,640);const parsed=parseTest(await extractDocument({originalname:'wrapped.pdf',buffer:Buffer.from(await pdf.save())}));assert.deepEqual(parsed.test.questions[0].acceptedAnswers,['The student has been studying English.']);
});

test('AI review flags differing supplied accepted-answer sets even if one answer overlaps',async()=>{
const complete=require('../answer-key').createAnswerCompleter({key:'test',model:'test',fetch:async()=>success({answers:[{questionId:'q1',correctOptionId:null,acceptedAnswers:['am'],uncertain:false,explanation:'Only am fits.'}]})});const result=await complete({title:'Grammar',questions:[{id:'q1',type:'blank',text:'I ___ studying.',acceptedAnswers:['am','is']}]},{reviewExisting:true});assert.deepEqual(result.test.questions[0].acceptedAnswers,['am','is']);assert.ok(result.warnings.some(w=>/supplied answer preserved.*review/i.test(w)));
});
test('AI imports check supplied keys too, flag disagreements without silently changing them, and fill missing answers',async()=>{
let sent;const importer=require('../answer-key').createAIImporter({key:'test',model:'test',fetch:async(url,request)=>{sent=JSON.parse(JSON.parse(request.body).input).questions;return success({answers:sent.map(q=>({questionId:q.id,correctOptionId:q.options[1].id,acceptedAnswers:[],uncertain:false,explanation:'Review this answer.'}))});}});
const result=await importer({source:'1. What is 2 + 2?\nA. 4 *\nB. 5\n2. What is 3 + 3?\nA. 5\nB. 6'});assert.equal(sent.length,2);assert.ok(sent[0].suppliedAnswer);assert.equal(result.test.questions[0].correctOptionId,result.test.questions[0].options[0].id);assert.match(result.test.questions[0].answerExplanation,/AI suggests: 5/);assert.equal(result.test.questions[1].correctOptionId,result.test.questions[1].options[1].id);assert.ok(result.warnings.some(w=>/supplied answer preserved.*review/i.test(w)));
});
test('supplied short-answer rows are separate from wrapped stems in a real PDF',async()=>{
const pdf=await PDFDocument.create(),page=pdf.addPage(),font=await pdf.embedFont(StandardFonts.Helvetica),text=(value,x,y)=>page.drawText(value,{x,y,font,size:12});text('Answer Key',40,760);text('November 14, 2026',40,740);text('Grammar Quiz',40,720);text('1.',40,680);text('Complete the sentence:',70,680);text('I ___ studying now.',70,666);text('am',62,642);const parsed=parseTest(await extractDocument({originalname:'short.pdf',buffer:Buffer.from(await pdf.save())}));assert.equal(parsed.test.questions.length,1);assert.equal(parsed.test.questions[0].text,'Complete the sentence: I ___ studying now.');assert.deepEqual(parsed.test.questions[0].acceptedAnswers,['am']);
});
test('Socrative choices below standalone labels retain their order and check mark',async()=>{
 const pdf=await PDFDocument.create(),page=pdf.addPage();
 const line=(value,x,y)=>page.drawText(value,{x,y,size:12});
 line('Answer Key',40,760);line('September 27, 2026',40,740);line('Economics',40,720);
 line('1.',40,680);line('"Which',72.5,680);line('term?"',70,666);
 line('A',50,650);line('utility',70,636);line('B',50,616);line('marginal utility',70,616);
 line('C',50,596);line('opportunity cost',70,596);line('D',50,576);line('sunk costs',70,562);
 page.drawRectangle({x:40,y:577,width:6,height:7,color:rgb(0,0.8,0)});
 const [q]=parseTest(await extractDocument({originalname:'split.pdf',buffer:Buffer.from(await pdf.save())})).test.questions;
 assert.equal(q.text,'"Which term?"');
 assert.deepEqual(q.options.map(o=>o.text),['utility','marginal utility','opportunity cost','sunk costs']);
 assert.equal(q.correctOptionId,q.options[3].id);
});
