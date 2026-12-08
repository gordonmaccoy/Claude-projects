const {test}=require('node:test');
const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {createStore}=require('../store');
const {createApp}=require('../server');
async function setup(t){const db=new PGlite();let q=Promise.resolve();const pool={async connect(){const prev=q;let release;q=new Promise(r=>release=r);await prev;return {query:(...a)=>db.query(...a),release};},async query(...a){const c=await this.connect();try{return await c.query(...a);}finally{c.release();}}};const store=createStore(pool);await store.init();const runtime=createApp({store,verifyUser:async token=>['owner','other'].includes(token)?{id:token,email:token+'@example.com'}:null,sweepInterval:0});await new Promise(r=>runtime.server.listen(0,'127.0.0.1',r));const root='http://127.0.0.1:'+runtime.server.address().port;t.after(async()=>{await runtime.close();await db.close();});const call=async(url,body,token='owner',method=body?'POST':'GET')=>{const r=await fetch(root+url,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},...(body?{body:JSON.stringify(body)}:{})});const text=await r.text();let data;try{data=JSON.parse(text);}catch{data={raw:text};}return {status:r.status,body:data,cacheControl:r.headers.get("cache-control")};};return {store,call,db,root};}
const quiz={title:'Live review',questions:[{id:'q1',type:'mc',text:'Which?',durationSeconds:20,options:[{id:'a',text:'A'},{id:'b',text:'B'}],correctOptionId:'a'}]};

test('uploaded media persists, supports seeking and belongs to its owner',async t=>{
 const {root,call,db,store}=await setup(t);
 const form=new FormData();const bytes=Buffer.concat([Buffer.from('RIFF'),Buffer.alloc(4),Buffer.from('WAVEfmt '),Buffer.alloc(28)]);
 form.append('file',new Blob([bytes],{type:'audio/wav'}),'lesson.wav');
 const response=await fetch(root+'/api/game-media',{method:'POST',headers:{Authorization:'Bearer owner'},body:form});
 assert.equal(response.status,200);const media=await response.json();assert.equal(media.type,'audio');assert.match(media.url,/^\/game-api\/media\/[a-f0-9]{64}$/);
 const saved=await call('/api/games',{...quiz,questions:[{...quiz.questions[0],media}]});assert.equal(saved.status,200);
 assert.equal((await call('/api/games',{...quiz,questions:[{...quiz.questions[0],media}]},'other')).status,400);
 const read=await fetch(root+media.url);assert.equal(read.status,200);assert.equal(read.headers.get('content-type'),'audio/wav');assert.deepEqual(Buffer.from(await read.arrayBuffer()),bytes);
 const range=await fetch(root+media.url,{headers:{Range:'bytes=4-11'}});assert.equal(range.status,206);assert.deepEqual(Buffer.from(await range.arrayBuffer()),bytes.subarray(4,12));
 assert.equal((await fetch(root+media.url,{headers:{Range:'bytes=999-'}})).status,416);
 const bad=new FormData();bad.append('file',new Blob(['<script>bad</script>'],{type:'audio/wav'}),'fake.wav');assert.equal((await fetch(root+'/api/game-media',{method:'POST',headers:{Authorization:'Bearer owner'},body:bad})).status,400);
 assert.equal((await fetch(root+'/api/game-media',{method:'POST',body:form})).status,401);
 assert.equal((await db.query('SELECT count(*) FROM onscreen_v2_game_media')).rows[0].count,1);
 const orphan=await store.saveGameMedia('owner',{type:'audio',mime:'audio/wav',name:'unused.wav',bytes});await db.query('UPDATE onscreen_v2_game_media SET unused_since=$1',[Date.now()-90000000]);await store.cleanupGameMedia();assert.equal(await store.getGameMedia(orphan.url.split('/').pop()),null);assert.ok(await store.getGameMedia(media.url.split('/').pop()));
 const session=await call('/api/game-sessions',{gameId:saved.body.id});assert.equal(session.status,200);await call('/api/games/'+saved.body.id,null,'owner','DELETE');await store.cleanupGameMedia();assert.ok(await store.getGameMedia(media.url.split('/').pop()));await call('/api/game-sessions/'+session.body.id+'/close',{});await store.cleanupGameMedia();assert.ok(await store.getGameMedia(media.url.split('/').pop()));await db.query('UPDATE onscreen_v2_game_media SET unused_since=$1',[Date.now()-90000000]);await store.cleanupGameMedia();assert.equal(await store.getGameMedia(media.url.split('/').pop()),null);

});

test('browser uploads audio, video and images, previews and replays media, and removes slides',{timeout:45000},async t=>{
 const {root,call}=await setup(t);const {chromium}=require('playwright');const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:1440,height:1000}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/game-library.js',route=>route.fulfill({body:''}));await page.goto(root+'/game-library.html');
 await page.evaluate(q=>{document.querySelector('#library').hidden=true;document.querySelector('#editor').hidden=false;window.draft=structuredClone(q);window.editor=GameSlideEditor.mount({getDraft:()=>draft,newQuestion:GameClient.newQuestion,status:()=>{},uploadMedia:async file=>{const body=new FormData();body.append('file',file);const r=await fetch('/api/game-media',{method:'POST',headers:{Authorization:'Bearer owner'},body});const result=await r.json();if(!r.ok)throw Error(result.error);return result;}});editor.render();},quiz);
 await page.locator('#add-media-slide').click();const bytes=Buffer.alloc(8044);bytes.write('RIFF',0);bytes.writeUInt32LE(8036,4);bytes.write('WAVEfmt ',8);bytes.writeUInt32LE(16,16);bytes.writeUInt16LE(1,20);bytes.writeUInt16LE(1,22);bytes.writeUInt32LE(8000,24);bytes.writeUInt32LE(8000,28);bytes.writeUInt16LE(1,32);bytes.writeUInt16LE(8,34);bytes.write('data',36);bytes.writeUInt32LE(8000,40);bytes.fill(128,44);
 await page.getByLabel('Upload media file',{exact:true}).setInputFiles({name:'Listening practice.wav',mimeType:'audio/wav',buffer:bytes});
 await page.waitForFunction(()=>window.draft.questions[0].media?.url);assert.equal(await page.locator('.media-thumb').count(),1);
 await page.locator('#questions audio').evaluate(audio=>new Promise((resolve,reject)=>{if(audio.readyState>=1)return resolve();audio.onloadedmetadata=resolve;audio.onerror=()=>reject(Error('audio failed'));}));
 await page.getByRole('button',{name:'Replay',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('#questions audio').paused);
 const saved=await call('/api/games',await page.evaluate(()=>draft));assert.equal(saved.status,200);assert.equal(saved.body.questions[0].media.name,'Listening practice.wav');
 await page.screenshot({path:'output/game-media-slide.png'});
 await page.evaluate(()=>editor.preview());assert.equal(await page.locator('#game-preview audio').count(),1);await page.getByRole('button',{name:'Start question',exact:true}).click();assert.equal(await page.locator('#game-preview audio').count(),0);await page.locator('#preview-close').click();await page.waitForFunction(()=>!document.querySelector('#preview-stage audio'));
 await page.evaluate(()=>editor.preview());await page.locator('#game-preview').getByRole('button',{name:'Replay',exact:true}).click();await page.evaluate(()=>{window.previewAudio=document.querySelector('#game-preview audio');});await page.keyboard.press('Escape');await page.waitForFunction(()=>previewAudio.paused&&!document.querySelector('#preview-stage audio'));
 await page.locator('#questions').getByRole('button',{name:'Replay',exact:true}).click();await page.evaluate(()=>editor.stopPlayback());assert.equal(await page.locator('#questions audio').evaluate(el=>el.paused),true);

 await page.evaluate(()=>{document.querySelector('#library').hidden=false;document.querySelector('#game-host-panel').hidden=false;document.querySelector('#editor').hidden=true;window.mediaView={id:'media-check',phase:'media',questionIndex:0,questionCount:1,media:draft.questions[0].media,serverNow:Date.now()};GameClient.render(mediaView);window.originalMedia=document.querySelector('#stage audio');GameClient.render({...mediaView,serverNow:Date.now()+2000});});assert.equal(await page.evaluate(()=>originalMedia===document.querySelector('#stage audio')),true);assert.equal(await page.locator('#stage').getByRole('button',{name:'Replay',exact:true}).count(),1);
 await page.locator('#stage').getByRole('button',{name:'Replay',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('#stage audio').paused);await page.evaluate(()=>{document.querySelector('#library').hidden=true;document.querySelector('#editor').hidden=false;});
 await page.getByLabel('Upload media file',{exact:true}).setInputFiles(require('node:path').resolve('public/tour/videos/games.mp4'));await page.waitForFunction(()=>draft.questions[0].media?.type==='video');await page.waitForFunction(()=>document.querySelector('#questions video')?.readyState>=1,{},{timeout:6000});await page.locator('#questions').getByRole('button',{name:'Replay',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('#questions video').paused);

 const png=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=32;c.height=32;return c.toDataURL().split(',')[1];});await page.getByLabel('Upload media file',{exact:true}).setInputFiles({name:'Picture.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});await page.waitForFunction(()=>draft.questions[0].media?.type==='image');await page.locator('#questions img').evaluate(img=>img.decode());

 await page.evaluate(()=>editor.preview());await page.locator('#preview-close').click();
 await page.getByRole('button',{name:'Edit question',exact:true}).click();assert.equal(await page.locator('.media-thumb').count(),1);await page.getByRole('button',{name:'Media before question 1',exact:true}).click();
 await page.getByRole('button',{name:'Remove media slide',exact:true}).click();assert.equal(await page.locator('.media-thumb').count(),0);assert.equal(await page.evaluate(()=>draft.questions[0].media),undefined);
 assert.deepEqual(errors,[]);
});
