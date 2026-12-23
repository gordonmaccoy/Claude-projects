const {createCanvas,GlobalFonts}=require('@napi-rs/canvas');
const {PDFDocument}=require('pdf-lib');
const {zipSync}=require('fflate');
const math=require('./public/gradebook-math');
const {selectedStudents}=require('./gradebook-export');
const family='Examio Grade Report';
const pct=n=>n==null?'—':n+'%';
const result=g=>g.pending?'Pending':pct(g.percentage)+(g.incomplete?' so far':'');
function reportRows(book,id){
 const total=math.weighted(book,id), rows=[];
 for(const c of total.categories){
  rows.push(['category',c.name+' · '+c.weight+'%',result(c)]);
  const items=math.categoryAssessments(book,c.id);
  const groups=c.sections?.length?[...c.sections]:[];
  if(!groups.length||items.some(a=>!groups.some(s=>s.id===a.sectionId)))groups.push(null);
  for(const group of groups){
   if(group)rows.push(['section',group.name+' · '+group.weight+'%',result(group)]);
   for(const a of items.filter(a=>group?a.sectionId===group.id:!c.sections?.some(s=>s.id===a.sectionId))){
    const g=math.grade(a,id);
    const score=g.excused?'Excused':g.status==='Grading…'?'Pending':(g.score??0)+' / '+(g.total??math.total(a));
    rows.push(['grade',a.title+(a.included===false?' (excluded)':''),score]);
   }
  }
 }
 return {total,rows};
}
async function render(book,student,letter){
 const {rows,total}=reportRows(book,student.id);
 const columns=rows.length>41?2:1;
 const count=Math.max(1,Math.ceil(rows.length/columns));
 const step=Math.min(28,Math.max(14,632/count));
 const height=Math.max(842,Math.ceil(210+step*count)),width=columns===1?595:842;
 const canvas=createCanvas(width*2,height*2),ctx=canvas.getContext('2d');
 ctx.scale(2,2);
 function box(x,y,w,h,color){ctx.fillStyle=color;ctx.fillRect(x,y,w,h);}
 function label(text,x,y,size,max,color='#123251',bold=false,right=false){
  ctx.font=(bold?'bold ':'')+size+'px "'+family+'"';
  ctx.textBaseline='middle';ctx.textAlign=right?'right':'left';ctx.fillStyle=color;
  ctx.fillText(String(text),x,y,max);
 }
 box(0,0,width,height,'white');
 label('Examio',30,34,21,110,'#075aca',true);
 label('STUDENT GRADE REPORT',width-30,34,10,220,'#47617c',true,true);
 label(book.name,30,72,18,width-60,'#102e50',true);
 box(30,96,width-60,64,'#edf4ff');
 const fields=[[44,'STUDENT',book.showNames===false?student.number:student.name+'   ·   '+student.number,width-332],
  [width-271,total.incomplete?'SCORE SO FAR':'FINAL PERCENTAGE',pct(total.currentPercentage),128],
  [width-126,'LETTER GRADE',letter||'—',90]];
 for(const [x,title,value,w] of fields){
  label(title,x,113,9,w,'#485e77',true);
  label(value,x,137,15,w,'#08336b',true);
 }
 const w=(width-60-(columns-1)*16)/columns;
 rows.forEach(([kind,title,value],i)=>{
  const x=30+Math.floor(i/count)*(w+16),y=176+(i%count)*step;
  const main=kind==='category',heading=kind!=='grade',color=main?'white':'#133650';
  const size=Math.min(step*.63,columns===2?10:11.5);
  box(x,y,w,step,main?'#153d69':heading?'#e8f2fc':'white');
  if(!heading)box(x,y+step-0.6,w,0.6,'#dce6ef');
  label(title,x+(heading?8:16),y+step/2,size,w-116,color,true);
  label(value,x+w-8,y+step/2,size,84,color,true,true);
 });
 label('Examio   /   '+student.number,30,height-19,9,width-60,'#536881');
 const pdf=await PDFDocument.create();
 const image=await pdf.embedJpg(await canvas.encode('jpeg',94));
 pdf.addPage([width,height]).drawImage(image,{x:0,y:0,width,height});
 return pdf.save();
}
async function gradebookPdf(book,ids){
 const students=selectedStudents(book,ids).sort((a,b)=>a.number.localeCompare(b.number,undefined,{numeric:true}));
 if(!students.length||!ids)throw Error('Select students first.');
 if(!GlobalFonts.has(family)&&!GlobalFonts.registerFromPath(require('node:path').join(__dirname,'assets/fonts/NotoSansKR.ttf'),family))throw Error('Report font unavailable.');
 const letters=math.letterGrades(book),files={};
 const safe=s=>Array.from(String(s).replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').trim()).slice(0,32).join('');
 for(const student of students){
  const prefix=book.showNames===false?'':safe(student.name)+' - ';
  const base=prefix+safe(student.number)+' - '+safe(book.name);
  let filename=base+'.pdf';
  for(let n=2;Object.hasOwn(files,filename);n++)filename=base+' ('+n+').pdf';
  const bytes=await render(book,student,letters.get(student.id)?.letter);
  if(students.length===1)return {filename,bytes};
  files[filename]=bytes;
 }
 return {filename:safe(book.name)+' - student reports.zip',bytes:zipSync(files,{level:0})};
}
module.exports={gradebookPdf,reportRows};
