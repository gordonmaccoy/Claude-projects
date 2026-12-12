const assert = require('node:assert/strict');
const { once } = require('node:events');
const { chromium } = require('playwright');
const { PGlite } = require('@electric-sql/pglite');
const { createStore } = require('../store');
const { createApp } = require('../server');

async function main() {
  const db = new PGlite(); let queue = Promise.resolve();
  async function lease() { const before = queue; let release; queue = new Promise(r => release=r); await before; return { query:(...a)=>db.query(...a), release }; }
  const pool={connect:lease,query:async(...a)=>{const c=await lease();try{return await c.query(...a);}finally{c.release();}}};
  const store=createStore(pool);await store.init();
  const jwt=`${Buffer.from('{"alg":"HS256","typ":"JWT"}').toString('base64url')}.${Buffer.from(JSON.stringify({sub:'alice',exp:Math.floor(Date.now()/1000)+3600})).toString('base64url')}.signature`;
  const config={url:'http://127.0.0.1:1',key:'development-test-public-key'};
  const runtime=createApp({store,config,adminOptions:{ownerEmail:'professor@example.com'},verifyUser:async token=>token===jwt?{id:'alice',email:'professor@example.com'}:null,sweepInterval:500});
  runtime.server.listen(0,'127.0.0.1');await once(runtime.server,'listening');const base=`http://127.0.0.1:${runtime.server.address().port}`;config.origin=base;config.url=base;
  const executablePath=process.env.CHROME_BIN || (process.platform==='win32'?'C:/Program Files/Google/Chrome/Application/chrome.exe':undefined);
  const browser=await chromium.launch({headless:true,executablePath});
  const context=await browser.newContext({viewport:{width:1440,height:1000}});
  const errors=[];context.on('page',p=>p.on('pageerror',e=>errors.push(e.message)));
  const page=await context.newPage();
  await context.addInitScript(({jwt})=>localStorage.setItem('sb-127-auth-token',JSON.stringify({access_token:jwt,refresh_token:'test-refresh',expires_at:Math.floor(Date.now()/1000)+3600,expires_in:3600,token_type:'bearer',user:{id:'alice',email:'professor@example.com',email_confirmed_at:new Date().toISOString(),app_metadata:{provider:'email'},user_metadata:{}}})),{jwt});
  try {

    let book=await store.createGradebook('alice',{name:'Header check',students:[{name:'Amy',number:'001'}]});
    for(const title of ['Sory homework','Career path questions','Goals'])book=await store.changeGradebook('alice',book.id,{action:'add-assessment',revision:book.revision||0,title,categoryId:'daily-quizzes',total:5});
    book=await store.changeGradebook('alice',book.id,{action:'grade',revision:book.revision||0,sessionId:book.assessments[0].sessionId,studentId:book.students[0].id,score:4});
    await store.saveProfile('alice',{firstName:'Alice',registrationComplete:true});
    await page.route('**/auth-client.js',r=>r.fulfill({contentType:'text/javascript',body:'window.createOnScreenAuth=()=>({auth:{onAuthStateChange(){},async getSession(){return {data:{session:{access_token:'+JSON.stringify(jwt)+',user:{id:"alice",email:"professor@example.com"}}}}}}});'}));
    await page.goto(base+'/professor.html');await page.locator('#workspace').waitFor({state:'visible'});await page.locator('#tour-skip').click();await page.locator('[data-tab=gradebooks]').click();
    const folder=page.locator('.gradebook-folder[data-id="'+book.id+'"]');await folder.locator(':scope > summary').click();await folder.getByRole('button',{name:'Daily Quizzes 100%',exact:true}).click();
    const checkAlignment=async()=>{
      await page.waitForFunction(id=>{const heads=[...document.querySelectorAll('[data-id="'+id+'"] th.gradebook-quiz-title[data-assessment-id]')];return heads.length===3&&heads.every(h=>h.querySelector('.gradebook-assignment-title').style.height);},book.id);
      for(const selector of ['.gradebook-assessment-drag','.gradebook-scores-button','.gradebook-max-score','.gradebook-inclusion']){
        const positions=await folder.locator(selector).evaluateAll(es=>es.map(e=>e.getBoundingClientRect().top));assert.ok(Math.max(...positions)-Math.min(...positions)<2,selector+' aligned');
      }
      const centered=await folder.locator('th.gradebook-quiz-title[data-assessment-id]').evaluateAll(es=>es.every(e=>{const a=e.getBoundingClientRect(),b=e.querySelector('.gradebook-assessment-drag').getBoundingClientRect();return Math.abs(a.x+a.width/2-b.x-b.width/2)<2;}));assert.equal(centered,true);
    };
    await checkAlignment();await page.setViewportSize({width:1000,height:900});await checkAlignment();
    await folder.getByRole('button',{name:'Scores',exact:true}).first().click();const dialog=page.locator('.gradebook-detail-dialog');
    await dialog.getByRole('textbox',{name:'Assignment name',exact:true}).fill('Story homework');await dialog.getByRole('button',{name:'Save scores',exact:true}).first().click();await dialog.waitFor({state:'detached'});
    let saved=await store.getGradebook('alice',book.id);assert.equal(saved.assessments[0].title,'Story homework');assert.equal(saved.assessments[0].grades[0].score,4);
    await folder.getByRole('button',{name:'Scores',exact:true}).first().click();assert.equal(await dialog.getByRole('textbox',{name:'Assignment name',exact:true}).inputValue(),'Story homework');
    await dialog.getByRole('textbox',{name:'Assignment name',exact:true}).fill('Discard this');page.once('dialog',d=>d.accept());await dialog.getByRole('button',{name:'Cancel',exact:true}).first().click();await dialog.waitFor({state:'detached'});assert.equal((await store.getGradebook('alice',book.id)).assessments[0].title,'Story homework');
    await folder.getByRole('button',{name:'Undo',exact:false}).click();await folder.getByText('Sory homework',{exact:true}).waitFor();
    assert.equal(errors.length,0,errors.join('\n'));console.log('Gradebook header alignment and assignment rename/save/cancel/undo verified.');
  } finally {await browser.close();await runtime.close();await db.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});


