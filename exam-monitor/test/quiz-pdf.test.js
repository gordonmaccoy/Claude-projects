const test=require('node:test');
const assert=require('node:assert/strict');
process.env.DISABLE_SYSTEM_FONTS_LOAD='1';
const {PDFDocument,PDFName}=require('pdf-lib');
const {createCanvas,loadImage}=require('@napi-rs/canvas');
const {quizPdf}=require('../quiz-pdf');

test('quiz download contains printed body content on every page without system fonts',async()=>{
  const questions=Array.from({length:50},(_,i)=>({text:'Select the correct answer. 문항 '+(i+1),options:['First','Second','Third','Fourth'].map(text=>({text}))}));
  const pdf=await PDFDocument.load(await quizPdf({title:'College English Final Exam',questions}));
  assert.ok(pdf.getPageCount()>1);
  for(const [i,page] of pdf.getPages().entries()){
    const images=page.node.Resources().lookup(PDFName.of('XObject'));
    const image=await loadImage(Buffer.from(images.lookup(images.keys()[0]).getContents()));
    const ctx=createCanvas(image.width,image.height).getContext('2d');
    ctx.drawImage(image,0,0);
    const pixels=ctx.getImageData(0,128,image.width,image.height-128).data;
    let ink=0;
    for(let p=0;p<pixels.length;p+=4)if(pixels[p]<180)ink++;
    assert.ok(ink>100,'Blank page '+(i+1));
  }
});
test('rejects a header-only PDF',async()=>{
  await assert.rejects(quizPdf({title:'',questions:[]}),/could not be rendered/);
});