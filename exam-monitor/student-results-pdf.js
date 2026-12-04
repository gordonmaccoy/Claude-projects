const {createCanvas, loadImage, GlobalFonts}=require('@napi-rs/canvas');
const path=require('node:path');
const {PDFDocument}=require('pdf-lib');
const {privateView,detailedResults}=require('./exam');
GlobalFonts.registerFromPath(path.join(__dirname,'assets/fonts/NotoSansKR.ttf'),'Examio Korean');

// Use the same assessments as the on-screen detailed results, including overrides.
function studentReports(session){
 const view=privateView(session),details=new Map(detailedResults(session).map(s=>[s.id,s]));
 return [...view.students].sort((a,b)=>require('./delivery').compareStudents(session,a,b)).map(student=>{
  const source=session.students.find(s=>s.id===student.id),answers=details.get(student.id).answers;
  const order=source.questionOrder||session.test.questions.map(q=>q.id);
  return {...student,questions:order.map(id=>{
   const index=session.test.questions.findIndex(q=>q.id===id),q=session.test.questions[index],answer=answers[index];
   return {...q,assessment:answer,options:(source.optionOrder?.[id]||q.options?.map(o=>o.id)||[]).map(id=>q.options.find(o=>o.id===id))};
  })};
 });
}
async function studentResultsPdf(session){
 const pdf=await PDFDocument.create(),title=privateView(session).title;
 pdf.setTitle(title+' - Full Student Reports');pdf.setAuthor('Examio');
 const logo=await loadImage(path.join(__dirname,'public/landing/examio-mark.svg'));
 const W=595,H=842,M=38,S=2,bottom=H-42;let ctx,canvas,y,page=0,current;
 function font(size=11,bold=false){ctx.font=(bold?'900 ':'600 ')+size+'px "Examio Korean"';}
 function lines(text,width,size=11,bold=false){font(size,bold);const rows=[];for(const paragraph of String(text??'').split('\n')){let line='';for(const char of paragraph){if(line&&ctx.measureText(line+char).width>width){rows.push(line);line='';}line+=char;}rows.push(line);}return rows;}
 function start(){
  canvas=createCanvas(W*S,H*S);ctx=canvas.getContext('2d');ctx.scale(S,S);ctx.fillStyle='#fff';ctx.fillRect(0,0,W,H);page++;
  ctx.drawImage(logo,M,28,32,32);font(22,true);ctx.fillStyle='#082d5b';ctx.fillText('Examio',M+40,51);
  font(8,true);ctx.fillText('TEST · MONITOR · GRADE',M+41,64);
  font(9);ctx.fillStyle='#526477';ctx.fillText('FULL STUDENT REPORT',M,85);
  y=104;
 }
 async function save(){font(8);ctx.fillStyle='#64748b';ctx.fillText('Examio | '+(current?.name||'Results'),M,H-22);ctx.textAlign='right';ctx.fillText('Page '+page,W-M,H-22);ctx.textAlign='left';const img=await pdf.embedJpg(canvas.toBuffer('image/jpeg',94));pdf.addPage([W,H]).drawImage(img,{x:0,y:0,width:W,height:H});}
 async function space(h){if(y+h>bottom){await save();start();await text((current?.name||'')+' - continued',{size:10,bold:true});y+=10;}}
 async function text(value,{size=11,bold=false,color='#19334d',indent=0}={}){for(const line of lines(value,W-2*M-indent,size,bold)){await space(size*1.55);font(size,bold);ctx.fillStyle=color;ctx.fillText(line,M+indent,y+size);y+=size*1.55;}}
 async function picture(source,indent=22){if(!source)return;const image=await loadImage(Buffer.from(source.split(',')[1],'base64'));const ratio=Math.min(1,(W-2*M-indent)/image.width,190/image.height),h=image.height*ratio;await space(h+12);ctx.drawImage(image,M+indent,y+4,image.width*ratio,h);y+=h+12;}
 const reports=studentReports(session);
 for(const student of reports){
  if(current)await save();current=student;start();
  await text([session.requireStudentNumber!==false?student.number:null,student.name].filter(Boolean).join(' · '),{size:12,bold:true});
  const date=student.result?.submittedAt||session.startedAt||session.createdAt;
  if(date)await text(new Date(date).toLocaleDateString('en-US',{timeZone:'Asia/Seoul',year:'numeric',month:'long',day:'numeric'}),{size:9,color:'#64748b'});
  y+=12;await text(title,{size:22,bold:true});y+=8;
  await text(student.result?.pending?'Grading pending':!student.result?'Not submitted':`${student.result.percentage}% (${student.score}/${student.total})`,{size:19,bold:true});
  if(student.failed)await text('Final score set to zero: failed result.',{color:'#b42332'});
  if(!student.result)await text('Draft answers shown; these are not final grades.',{size:10,color:'#64748b'});
  y+=12;ctx.strokeStyle='#d5dfe8';ctx.beginPath();ctx.moveTo(M,y);ctx.lineTo(W-M,y);ctx.stroke();y+=18;
  for(const [i,q]of student.questions.entries()){
   const a=q.assessment,color=a.status==='correct'?'#208647':a.status==='incorrect'?'#b42332':a.status==='partial'?'#956100':'#64748b';
   const label=a.status==='correct'?'Correct':a.status==='incorrect'?'Incorrect':a.status==='partial'?'Partial credit':a.status==='grading'?'Grading pending':'Not submitted';
   await space(85);await text(`${i+1}. ${q.text}`,{bold:true,size:12});
   await text(label+' · '+(a.pending?'Pending':a.points)+' / '+a.maxPoints+' points',{size:9,color,indent:22});y+=5;
   await picture(q.image);
   for(const [j,option] of q.options.entries()){
    const chosen=option.id===a.optionId,correct=option.id===q.correctOptionId;
    await text(String.fromCharCode(65+j)+'. '+option.text+(chosen?' [Student answer]':'')+(correct?' [Correct answer]':''),{indent:22,bold:chosen||correct,color:correct?'#208647':chosen?'#b42332':'#19334d'});
    await picture(option.image,36);
   }
   if(!q.options.length){await text('Student answer: '+(a.answer||'Unanswered'),{indent:22,color});await text('Correct answer: '+a.correct,{indent:22,color:'#208647'});}
   else if(!a.optionId)await text('Student answer: Unanswered',{indent:22,color:'#64748b'});
   if(a.explanation)await text('Feedback: '+a.explanation,{size:10,indent:22,color:'#526477'});
   y+=20;
  }
 }
 if(!reports.length){start();await text(title,{size:22,bold:true});await text('No students in this class.');}
 await save();return Buffer.from(await pdf.save());
}
module.exports={studentResultsPdf,studentReports};
