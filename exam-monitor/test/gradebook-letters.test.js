const {test}=require('node:test'),assert=require('node:assert/strict'),math=require('../public/gradebook-math');
function book(scores,rubric={}){return {students:scores.map((_,i)=>({id:String(i),name:'Student '+i,number:String(i)})),categories:[{id:'c',name:'Class',weight:100}],assessments:[{categoryId:'c',title:'Quiz',total:100,grades:scores.map((score,i)=>({studentId:String(i),score,total:100,percentage:score}))}],rubric:{...math.defaultRubric(),...rubric}};}
const grades=b=>[...math.letterGrades(b).values()].map(g=>g.letter);
test('rubric thresholds include exact boundary and F below D0',()=>assert.deepEqual(grades(book([95,90,85,80,75,70,65,60,59.99])),math.letterLabels));
test('max curve fills A and cumulative B places without changing scores',()=>{const b=book([99,91,88,86,84,82,78,72,60,50],{curved:true,maxCurve:true});assert.deepEqual(grades(b),['A+','A0','A0','B+','B0','B0','B0','C0','D0','F']);assert.equal(b.assessments[0].grades[2].score,88);});
test('ordinary curve never promotes to fill unused A places',()=>assert.deepEqual(grades(book([99,91,88,86,84,82,78,72,60,50],{curved:true})),['A+','A0','B+','B+','B0','B0','C+','C0','D0','F']));
test('ties at A and cumulative B boundaries all move down; roster order has no effect',()=>{const b=book([99,91,91,91,84,82,78,78,60,50],{curved:true,maxCurve:true});assert.deepEqual(grades(b),['A+','B+','B+','B+','B0','B0','C+','C+','D0','F']);const before=Object.fromEntries(math.letterGrades(b));b.students.reverse();assert.deepEqual(Object.fromEntries(math.letterGrades(b)),before);});
test('small classes round caps down and ungraded classes show no letters',()=>{assert.deepEqual(grades(book([99,98,97],{curved:true,maxCurve:true})),['B+','B+','C+']);const b=book([90]);b.assessments=[];assert.equal(math.letterGrades(b).size,0);});
test('Excel summary includes computed letter grades',()=>{const {unzipSync,strFromU8}=require('fflate'),b=book([88],{curved:true,maxCurve:true,aCap:100,bCap:100});b.name='Class';const xml=strFromU8(unzipSync(require('../gradebook-export').gradebookWorkbook(b))['xl/worksheets/sheet1.xml']);assert.match(xml,/Letter Grade/);assert.match(xml,/A0/);});
test('selected workbook keeps full class curve and restricts every sheet',()=>{
 const {gradebookWorkbook}=require('../gradebook-export'),{unzipSync,strFromU8}=require('fflate');
 const b=book([99,91,88,86,84,82,78,72,60,50],{curved:true,maxCurve:true});
 for(const ids of [[],['2','missing']])assert.throws(()=>gradebookWorkbook(b,ids),{status:400});
 const files=unzipSync(gradebookWorkbook(b,['2','4']));
 for(const n of [1,2]){
  const xml=strFromU8(files['xl/worksheets/sheet'+n+'.xml']);
  assert.match(xml,/Student 2/);
  assert.match(xml,/Student 4/);
  assert.doesNotMatch(xml,/Student [01356789]|Class average/);
  if(n===1)assert.match(xml,/>A0</);
 }
});
