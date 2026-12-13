const assert=require('node:assert/strict'),path=require("path"),req=require("module").createRequire(path.resolve("package.json"));
const {chromium}=req("playwright"),{PGlite}=req("@electric-sql/pglite"),exam=req("./exam");
(async()=>{
 const db=new PGlite();let queue=Promise.resolve();
 const pool={async connect(){let release;const before=queue;queue=new Promise(r=>release=r);await before;return {query:(...args)=>db.query(...args),release}},async query(...a){const c=await this.connect();try{return await c.query(...a)}finally{c.release()}}};
 const store=req("./store").createStore(pool);await store.init();
 const config={url:'http://127.0.0.1:1',key:'test-public'};
 const app=req("./server").createApp({store,config,adminOptions:{ownerEmail:"professor@example.com"},verifyUser:async token=>token==="synthetic"?{id:"alice",email:"professor@example.com"}:null,sweepInterval:0,aiConfigured:false});
 await new Promise(r=>app.server.listen(0,"127.0.0.1",r));const base=config.origin=config.url="http://127.0.0.1:"+app.server.address().port;
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH || (process.platform==="win32"?"C:/Program Files/Google/Chrome/Application/chrome.exe":undefined)});
 const log=(...a)=>console.log(...a);
 try{
 log(browser.version());
 async function context(opts={}){
 const ctx=await browser.newContext({viewport:{width:390,height:844},...opts});
 await ctx.route("**/*",r=>r.request().url().startsWith(base+"/")?r.continue():r.abort());
 ctx.setDefaultTimeout(6000);
 return ctx;
 }
 const session=exam.newSession("alice",{title:"Sample economics test",questions:[{id:"q",text:"Which is a factor of production?",options:[{id:"a",text:"Labour"},{id:"b",text:"Inflation"}],correctOptionId:"a"}]},Date.now(),{language:"en",durationMinutes:10});
 await store.createSession(session);
 const ctx=await context(),p=await ctx.newPage(),url=base+"/student.html?session="+session.id;
 await p.goto(url);
 await p.fill("#number-input","001");await p.fill("#name-input","Sample Learner");await p.check("#integrity-agreement");await p.getByRole("button",{name:"Join",exact:true}).click();
 await p.waitForSelector("#waiting-section");await store.mutate(session.id,s=>exam.start(s));await p.reload();await p.waitForSelector(".tq-option");
 await p.locator(".tq-option").first().click();await p.waitForTimeout(900);
 assert.equal(await p.isVisible('#clear-attempt'),false);
 const answer=async()=> (await store.getSession(session.id)).students[0].draft.q;
 log("initial saved",await answer());
 const snapshot=await ctx.storageState();await p.close();
 const other=await context({storageState:snapshot}),p2=await other.newPage();await p2.goto(url);await p2.locator(".tq-option").last().click();await p2.waitForTimeout(1000);log("later saved",await answer());await other.close();
 const p3=await ctx.newPage();await p3.goto(url);await p3.waitForSelector(".tq-option");await p3.waitForTimeout(3900);log("first browser reopened without editing",await answer());
 assert.equal(await answer(),'b');
 // Going offline and reopening should recover edits made against the current version.
 await ctx.setOffline(true);
 await p3.locator('.tq-option').first().click();
 await p3.close();
 await ctx.setOffline(false);
 const offlineState=await ctx.storageState();
 const p4=await ctx.newPage();
 await p4.goto(url);
 await p4.waitForSelector('.tq-option');
 await p4.waitForFunction(()=>document.querySelector('#student-notice').dataset.state==='saved');
 assert.equal(await answer(),'a');
 await p4.locator('.tq-option').last().click();
 await p4.waitForFunction(()=>document.querySelector('#student-notice').dataset.state==='saved');
 await p4.close();
 // Restore the same offline copy after subsequent server edits.
 const stale=await context({storageState:offlineState});
 const review=await stale.newPage();
 await review.goto(url);
 await review.waitForSelector('#draft-conflict');
 assert.equal(await answer(),'b');
 await review.click('#keep-server');
 assert.equal(await answer(),'b');
 await review.getByRole("button",{name:"Submit test",exact:true}).click();await review.click("#submit-confirm");await review.waitForSelector("#test-done");
 assert.ok((await review.textContent('#submission-receipt')));const final=(await store.getSession(session.id)).students[0].submission;
 assert.equal(final.answers.q,'b');
 assert.ok((await review.textContent('#submission-receipt')).includes(final.receiptId));
 await review.evaluate(()=>localStorage.setItem('onscreen-resume-other','untouched'));
 review.once('dialog',d=>d.accept());
 await review.click('#clear-attempt');
 await review.waitForURL(base+'/');
 assert.equal(await review.evaluate(id=>localStorage.getItem('onscreen-resume-'+id),session.id),null);
 assert.equal(await review.evaluate(()=>localStorage.getItem('onscreen-resume-other')),'untouched');
 assert.equal((await store.getSession(session.id)).students[0].submission.receiptId,final.receiptId);
 log('Shared device cleanup passed');
 log('Offline recovery, conflict resolution and matching receipt passed');
 await ctx.close();
 }finally{await browser.close();await app.close();await db.close()}
})().catch(e=>{console.error(e);process.exitCode=1})