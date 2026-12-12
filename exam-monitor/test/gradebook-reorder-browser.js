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
    await store.createGradebook('alice',{name:'First class',students:[{name:'Amy',number:'001'}]});
    await store.saveProfile('alice',{firstName:'Alice',registrationComplete:true});
    await page.route('**/auth-client.js',r=>r.fulfill({contentType:'text/javascript',body:'window.createOnScreenAuth=()=>({auth:{onAuthStateChange(){},async getSession(){return {data:{session:{access_token:'+JSON.stringify(jwt)+',user:{id:"alice",email:"professor@example.com"}}}}}}});'}));
    await page.goto(base+'/professor.html');await page.locator('#workspace').waitFor({state:'visible'});
    await page.locator('#tour-dialog').waitFor({state:'visible'});await page.locator('#tour-skip').click();await page.locator('#tour-dialog').waitFor({state:'hidden'});
    await page.locator('[data-tab=gradebooks]').click();

    await store.createGradebook('alice',{name:'Second class'});
    await page.evaluate(()=>gradebooks.load());

    const folders=page.locator('.gradebook-folder');
    const order=()=>folders.evaluateAll(es=>es.map(e=>e.dataset.id));
    const before=await order();
    await folders.evaluateAll(es=>es.forEach(e=>e.open=true));
    const source=folders.first().locator('.folder-drag-handle');await source.scrollIntoViewIfNeeded();
    let a=await source.boundingBox();
    await page.mouse.move(a.x+a.width/2,a.y+a.height/2);await page.mouse.down();
    assert.equal(await folders.evaluateAll(es=>es.every(e=>!e.open)),true,'expanded classes fold during drag');
    assert.equal(await page.locator('.gradebook-class-ghost').count(),1);
    const b=await folders.last().locator(':scope > summary').boundingBox();
    await page.mouse.move(b.x+b.width/2,b.y+b.height/2,{steps:15});
    assert.equal(await page.locator('.gradebook-class-after').count(),1);
    const saved=page.waitForResponse(r=>r.url().endsWith('/gradebooks/order')&&r.request().method()==='PUT');
    await page.mouse.up();assert.equal((await saved).status(),200);
    const expected=[...before.slice(1),before[0]];
    await page.waitForFunction(ids=>JSON.stringify([...document.querySelectorAll('.gradebook-folder')].map(e=>e.dataset.id))===JSON.stringify(ids),expected);
    assert.deepEqual(await order(),expected);
    assert.equal(await folders.evaluateAll(es=>es.every(e=>e.open)),true,'expanded state restored');
    assert.equal(await page.locator('.gradebook-class-ghost').count(),0);
    assert.deepEqual((await store.listGradebooks('alice')).map(b=>b.id),expected);
    await page.reload();await page.locator('[data-tab=gradebooks]').click();assert.deepEqual(await order(),expected);
    // Cancel must restore the expanded class and leave the saved order alone.
    await folders.first().locator(':scope > summary').click();
    const cancelHandle=folders.first().locator('.folder-drag-handle');await cancelHandle.scrollIntoViewIfNeeded();a=await cancelHandle.boundingBox();
    await page.mouse.move(a.x+a.width/2,a.y+a.height/2);await page.mouse.down();await page.keyboard.press('Escape');await page.mouse.up();
    assert.equal(await folders.first().evaluate(e=>e.open),true);assert.deepEqual(await order(),expected);assert.equal(await page.locator('.gradebook-class-ghost').count(),0);
    await folders.evaluateAll(es=>es.forEach(e=>e.open=false));
    const keyboardSaved=page.waitForResponse(r=>r.url().endsWith('/gradebooks/order')&&r.request().method()==='PUT');
    await folders.first().locator('.folder-drag-handle').press('ArrowDown');assert.equal((await keyboardSaved).status(),200);
    assert.equal(errors.length,0,errors.join('\n'));
    console.log('Gradebook drag verified: expanded classes, drop preview, persistence, cancel, keyboard.');
  } finally {await browser.close();await runtime.close();await db.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
