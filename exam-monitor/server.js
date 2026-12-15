const {allowOrigin,examError,refreshWatch}=require('./exam-privacy');
const express = require('express');
const http = require('node:http');
const path = require('node:path');
const { Server } = require('socket.io');
const QRCode = require('qrcode');
const { Pool } = require('pg');
const { createStore } = require('./store');
const { authConfig, createVerifier } = require('./auth');
const exam = require('./exam');
const {deviceType}=require('./device-type');
const { workbook,exportFilename } = require('./export');
const {resultsPdf}=require('./results-pdf');
const {createExportMailer}=require('./results-email');
const multer=require('multer');
const {extractDocument,parseTest,MAX_BYTES,MAX_DOCX_BYTES,MAX_TEXT}=require('./documents');
const {createGenerator}=require('./generation');
const {createAIImporter,createAnswerCompleter}=require('./answer-key');

function createApp({ store, verifyUser, config = {}, settingsOptions = {}, adminOptions = {}, sweepInterval = 1000, generate=createGenerator(), completeAnswers=createAnswerCompleter(),importWithAI=createAIImporter(), aiConfigured=Boolean(process.env.OPENAI_API_KEY && process.env.OPENAI_MODEL), exportEmailOptions={}, gradeShortAnswer=require('./short-answer-ai').createShortAnswerGrader() }) {
  const adminController=require('./admin-routes').createAdminController({store,...adminOptions});
  const settingsController=require('./settings-routes').createSettingsController({store,config,adminAllowed:adminController.allowed,...settingsOptions});
  const exportMailer=createExportMailer(exportEmailOptions);
  const app = express();
  const server = http.createServer(app);
  const io = new Server(server, { maxHttpBufferSize: 1024 * 1024, cors: { origin: config.origin || false },
    allowRequest: (req,done)=>done(null,allowOrigin(config,req.headers.origin)) });
  app.disable('x-powered-by');
  // Log counts only, never request URLs, tokens, addresses or form values.
  const denials={};
  const deny=kind=>{denials[kind]=(denials[kind]||0)+1;};
  const securityTimer=setInterval(()=>{
    if(Object.keys(denials).length){
      console.warn('Examio access denials', JSON.stringify(denials));
      for(const key of Object.keys(denials))delete denials[key];
    }
  },60000);
  securityTimer.unref();
  app.use((req, res, next) => {
    res.set('Content-Security-Policy', "frame-ancestors 'self'; object-src 'none'; base-uri 'self'");
    res.set('X-Frame-Options','SAMEORIGIN');
    res.once('finish',()=>{if([401,403,423,429].includes(res.statusCode))deny('http'+res.statusCode);});
    res.set('Referrer-Policy', 'no-referrer');
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Cache-Control', 'no-store');
    if (!['GET','HEAD','OPTIONS'].includes(req.method) && !allowOrigin(config,req.headers.origin))
      return res.status(403).json({error:'Open Examio on its configured site.'});
    next();
  });
  app.use(express.json({ limit: '1mb' }));
  const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
  app.get('/health', wrap(async (req, res) => { await store.activeSessions(); res.json({ ok: true }); }));
  app.get('/api/config', (req, res) => res.json({ supabaseUrl: config.url || '', supabaseKey: config.key || '',uploadMaxBytes:MAX_BYTES,docxMaxBytes:MAX_DOCX_BYTES,aiConfigured,exportEmailConfigured:exportMailer.configured }));
  const gameRoomResolveLimit=require('./game-routes').createPublicLimiter();
  const gameRoomPrefix=/^game\s*:\s*/i;
  const gameRoomInput=req=>typeof req.body?.roomName==='string'&&req.body.roomName.length<=100?req.body.roomName.normalize('NFKC').trim():'';
  app.post('/api/rooms/resolve',gameRoomResolveLimit,wrap(async(req,res)=>{
    const value=gameRoomInput(req),isGame=gameRoomPrefix.test(value);
    let room;try{room=require('./rooms').roomName(isGame?value.replace(gameRoomPrefix,''):req.body?.roomName);}catch(e){return res.status(400).json({error:e.message});}
    const gameSession=await store.findGameRoom?.('game: '+room.key);
    const quizSession=isGame?null:await store.findRoom(room.key);
    // Legacy databases can contain both room types under the same plain name.
    // Never silently route a student into the wrong classroom.
    if(gameSession&&quizSession)return res.status(409).json({error:'More than one active room uses that name. Scan your classroom QR code, or enter Game: before the name to join the game.'});
    const session=gameSession||quizSession;
    if(!session)return res.status(404).json({error:'Room not found. Check the name on your classroom display.'});
    res.json({joinUrl:(gameSession?'/game-player.html':'/student.html')+'?session='+encodeURIComponent(session.id)});
  }));
  app.use('/api', (req, res, next) => Promise.resolve().then(async () => {
    const token = /^Bearer (.+)$/.exec(req.headers.authorization || '')?.[1];
    req.user = await verifyUser(token);
    if (!req.user) return res.status(401).json({ error: 'Please sign in with a verified professor account.' });
    if(store.isAccountBanned&&await store.isAccountBanned(req.user))return res.status(403).json({error:'This email address is banned from Examio. Contact support.'});
    const state=await store.accountState(req.user.id);
    if(state!=='active'&&!((req.method==='GET'&&req.path==='/settings')||(req.method==='DELETE'&&req.path==='/account')))return res.status(423).json({error:'Account deletion is in progress or complete.'});
    if(state==='active' && store.registerShareIdentity)await store.registerShareIdentity(req.user);
    if(state==='active' && store.recordAccountActivity)await store.recordAccountActivity(req.user);
    // Continue only after remote identity validation, never from client claims.
    req.authenticated = true;
    require('./ai-usage').withAIUsage(store,next);
  }).catch(next));
  const api = express.Router();
  api.use((req, res, next) => req.authenticated ? next() : res.status(401).json({ error: 'Sign in required' }));
  const owned = async (id, user) => {
    const s = await store.getSession(id);
    if (!s || s.ownerId !== user.id) { const e = new Error('Session not found'); e.status = 404; throw e; }
    return s;
  };
  const origin = req => config.origin || `http://${req.headers.host}`;
  async function decorate(s, req) {
    const view = {...exam.privateView(s),serverNow:Date.now()};
    view.joinUrl = `${origin(req)}/student.html?session=${s.id}`;
    if(s.displayToken)view.displayUrl = `${origin(req)}/classroom.html#${s.id}/${s.displayToken}`;
    return view;
  }
  const sent = new Map();
  const draftAckRooms = new Set();
  const studentWireView=(s,st)=>({...exam.studentView(s,st),serverNow:Date.now()});
  function changed(room, event, view,stampClock=false) {
    if (!io.of('/').adapter.rooms.has(room)) return;
    // The revisioned client already has its own edits and receives a commit
    // acknowledgement. Only suppress draft-only echoes, never the actual view
    // on join, conflict, phase, deadline, feedback, security or result changes.
    const comparison = view.phase==='running' ? {...view, remainingMs:undefined} : view;
    if (view.phase==='running' && draftAckRooms.has(room)) {
      delete comparison.draft;
      delete comparison.draftRevision;
    }
    const value = JSON.stringify(comparison);
    if (sent.get(room) !== value) { sent.set(room, value); io.to(room).emit(event,stampClock?{...view,serverNow:Date.now()}:view); }
  }
  const delivered = new WeakSet();
  const targets = new WeakMap();
  io.of('/').adapter.on('delete-room', room => {sent.delete(room);draftAckRooms.delete(room)});
  async function broadcast(s) {
    if (delivered.has(s)) return;
    delivered.add(s);
    changed(`professor:${s.id}`, 'professor:update', exam.privateView(s),true);
    changed(`display:${s.id}`, 'display:update', exam.publicView(s),true);
    const audience = targets.get(s);
    for (const st of [...s.students,...(s.practiceAttempts||[])]) if (!audience || audience.has(st.id)) changed(`student:${s.id}:${st.id}`, 'student:update', exam.studentView(s, st),true);
  }
  const grader=require('./grading-worker').createGradingWorker({store,grade:(...args)=>require('./ai-usage').withAIUsage(store,()=>gradeShortAnswer(...args)),broadcast});
  const queueGrading=s=>{if(s.gradingPending)void grader.process(s.id).catch(()=>console.error('Short-answer grading retry delayed'));};
  api.post('/sessions/:id/grade-override',wrap(async(req,res)=>{await owned(req.params.id,req.user);const {session}=await store.examChange(req.params.id,req.user.id,'grade-override',s=>require('./grading').override(s,req.body.studentId,req.body.questionId,req.user.id,req.body.points,req.body.reason));await broadcast(session);res.json(await decorate(session,req));}));
  api.use(settingsController.router);
  api.use('/admin',adminController.router);
  api.get('/me', wrap(async(req, res) => res.json({...req.user,plan:store.accountPlan?await store.accountPlan(req.user.id):'beta',adminAllowed:await adminController.allowed(req.user),gradebooksAllowed:await adminController.allowed(req.user)||await store.gradebooksAllowed?.(req.user.id)||false})));
  const shareWrap=fn=>wrap(async(req,res)=>{try{return await fn(req,res);}catch(error){if([400,404,409,410,423,429].includes(error.status))return res.status(error.status).json({error:error.message});throw error;}});
  api.get('/shares',shareWrap(async(req,res)=>res.json(await store.listShares(req.user))));
  api.get('/sharing-contacts',shareWrap(async(req,res)=>res.json(await store.listSharingContacts(req.user.id))));
  api.post('/sharing-contacts',shareWrap(async(req,res)=>res.json(await store.saveSharingContact(req.user.id,req.body))));
  api.delete('/sharing-contacts/:id',shareWrap(async(req,res)=>res.json(await store.deleteSharingContact(req.user.id,req.params.id))));
  api.post('/tests/:id/share',shareWrap(async(req,res)=>{
    const {email,requestId}=req.body||{};
    if(!require('./settings-service').validEmail(email)||typeof requestId!=='string'||!/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(requestId))return res.status(400).json({error:'Enter an email address and retry the sharing request.'});
    res.json(await store.createShare(req.user,req.params.id,email,requestId));
  }));
  api.post('/shares/:id/accept',shareWrap(async(req,res)=>{
    const folderId=req.body?.folderId??null;
    if(folderId!==null&&(typeof folderId!=='string'||folderId.length>100))return res.status(400).json({error:'Choose a valid class folder.'});
    res.json(await store.acceptShare(req.user,req.params.id,folderId));
  }));
  api.post('/shares/:id/decline',shareWrap(async(req,res)=>res.json(await store.declineShare(req.user,req.params.id))));
  api.post('/shares/:id/cancel',shareWrap(async(req,res)=>res.json(await store.cancelShare(req.user,req.params.id))));

  api.post('/onboarding',wrap(async(req,res)=>res.json(await store.initializeOnboarding(req.user.id,require('./onboarding').createStarterTest(req.body?.language)))));
  api.post('/practice-test',wrap(async(req,res)=>{
    const starter=require('./onboarding').createStarterTest(req.body?.language);
    res.json(await store.saveTest(req.user.id,starter));
  }));
  api.post('/onboarding/dismiss',wrap(async(req,res)=>{
    const state=await store.dismissOnboarding(req.user.id);
    if(!state)return res.status(409).json({error:'Please reload the workspace before dismissing the tour.'});
    res.json(state);
  }));
  const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:MAX_BYTES,files:1,fields:8,fieldSize:MAX_TEXT*4}}).single('file');
  const work=new Map();
  function beginWork(req,res,isAI){
    const key=req.user.id+':'+(isAI?'ai':'import'),now=Date.now(),previous=work.get(key);
    const reject=(code,error,retrySeconds)=>{
      if(retrySeconds)res.set('Retry-After',String(retrySeconds));
      res.status(429).json({code,error,...(retrySeconds?{retryAfterSeconds:retrySeconds}:{})});
      return null;
    };
    // Never reset an in-flight lock when its allowance window expires.
    if(previous?.busy)return reject(isAI?'AI_BUSY':'IMPORT_BUSY',isAI?'An Examio AI request is already in progress. Please wait for it to finish.':'A document is already being processed. Please wait for it to finish.');
    const interval=60000,limit=20;
    const state=previous||{start:now,count:0,busy:false};
    if(now-state.start>=interval){state.start=now;state.count=0;}
    if(state.count>=limit){
      const retry=Math.max(1,Math.ceil((state.start+interval-now)/1000));
      return reject(isAI?'AI_RETRY_LIMIT':'IMPORT_LIMIT',isAI?`Too many Examio AI attempts in a short time. Try again in ${retry} seconds. There is no hourly AI allowance.`:'Please wait before processing another document.',retry);
    }
    // No hourly AI quota. Bound rapid attempts (including failures) separately
    // to protect provider costs and server resources from retry loops.
    state.count++;
    state.busy=true;work.set(key,state);return state;
  }
  for(const mode of ['import','generate','import-ai'])api.post('/'+mode,upload,wrap(async(req,res)=>{
    if(req.file && /\.docx$/i.test(req.file.originalname) && req.file.size>MAX_DOCX_BYTES){
      req.file.buffer.fill(0);
      return res.status(413).json({error:'The selected DOCX file is too large. Maximum upload size is 10 MB.'});
    }
    const reviewSupplied=mode==='import-ai'&&(req.body?.reviewSupplied===true||(req.is('multipart/form-data')&&req.body?.reviewSupplied==='true'));
    const consent=req.body?.consent===true||(req.is('multipart/form-data')&&req.body?.consent==='true');
    if(reviewSupplied&&!consent){if(req.file)req.file.buffer.fill(0);return res.status(400).json({error:'Explicit consent is required to review supplied answers with AI.'});}
    const isAI=mode!=='import';if(isAI&&!aiConfigured){if(req.file)req.file.buffer.fill(0);return res.status(503).json({error:'AI needs Development OPENAI_API_KEY and OPENAI_MODEL configuration.'});}
    const state=beginWork(req,res,isAI);if(!state){if(req.file)req.file.buffer.fill(0);return;}
    try{const source=req.file?await extractDocument(req.file):(req.body.source||req.body.text);const result=mode==='import'?parseTest(source,req.file?.originalname):mode==='import-ai'?await importWithAI({source,filename:req.file?.originalname,reviewSupplied:Boolean(reviewSupplied)}):await generate({source,prompt:req.body.prompt,count:req.body.count,types:req.body.types,difficulty:req.body.difficulty});res.json(result);}
    catch(e){res.status(400).json({error:e.message||'Unable to process this material.'});}finally{state.busy=false;if(req.file)req.file.buffer.fill(0);}
  }));
  api.post('/answer-key',wrap(async(req,res)=>{const reviewSupplied=req.body?.reviewSupplied===true;if(reviewSupplied&&req.body?.consent!==true)return res.status(400).json({error:'Explicit consent is required to review supplied answers with AI.'});if(!aiConfigured)return res.status(503).json({error:'AI needs Development OPENAI_API_KEY and OPENAI_MODEL configuration.'});const state=beginWork(req,res,true);if(!state)return;try{const result=await completeAnswers(req.body.test,{reviewSupplied});res.json(result);}catch(e){res.status(400).json({error:e.message||'Unable to determine answer keys.'});}finally{state.busy=false;}}));
  api.put('/folder-order',wrap(async(req,res)=>{
    if(!validIdList(req.body.ids,1000))return res.status(400).json({error:'Invalid folder order.'});
    if(!await store.orderFolders(req.user.id,req.body.ids))return res.status(409).json({error:'The folders changed. Refresh and try again.'});
    res.json({ok:true});
  }));
  api.get('/folders',wrap(async(req,res)=>res.json(await store.listFolders(req.user.id))));
  api.post('/folders',wrap(async(req,res)=>{
    const name=typeof req.body.name === 'string' ? req.body.name.trim() : '';
    if(!name || name.length>80) return res.status(400).json({error:'Folder name must be 1–80 characters.'});
    res.json(await store.createFolder(req.user.id,name));
  }));
  api.patch('/folders/:id',wrap(async(req,res)=>{const name=typeof req.body.name==='string'?req.body.name.trim():'';if(!name||name.length>80||/[\x00-\x1f]/.test(name))return res.status(400).json({error:'Use a folder name of 1–80 characters.'});const folder=await store.renameFolder(req.user.id,req.params.id,name);if(!folder)return res.status(404).json({error:'Folder not found'});res.json(folder);}));
  api.delete('/folders/:id',wrap(async(req,res)=>{if(!await store.deleteFolder(req.user.id,req.params.id))return res.status(404).json({error:'Folder not found'});res.json({ok:true});}));
  api.post('/tests/:id/copy',wrap(async(req,res)=>{const test=await store.getTest(req.user.id,req.params.id);if(!test)return res.status(404).json({error:'Test not found'});const title=req.body.title===undefined?(test.title.slice(0,73)+' (copy)'):req.body.title;const copy=exam.validateTest({...test,title});if(!copy)return res.status(400).json({error:'Use a test title of 1–80 characters.'});res.json(await store.saveTest(req.user.id,{...copy,id:require('node:crypto').randomUUID(),folderId:test.folderId||null}));}));
  api.put('/test-order',wrap(async(req,res)=>{
    const {folderId='',ids,movedId}=req.body;
    if(typeof folderId!=='string'||!validIdList(ids,1000)||(movedId!==undefined&&!ids.includes(movedId)))return res.status(400).json({error:'Invalid quiz order.'});
    if(!await store.orderTests(req.user.id,folderId,ids,movedId))return res.status(409).json({error:'The folder changed. Refresh and try again.'});
    res.json({ok:true});
  }));
  function validIdList(ids,max) {
    return Array.isArray(ids)&&ids.length>0&&ids.length<=max&&new Set(ids).size===ids.length&&ids.every(id=>typeof id==='string'&&id.length>0&&id.length<=100);
  }
  api.get('/tests/:id/pdf',wrap(async(req,res)=>{
    const test=await store.getTest(req.user.id,req.params.id);
    if(!test)return res.status(404).json({error:'Quiz not found.'});
    const pdf=await require('./quiz-pdf').quizPdf(test);
    res.set('Cache-Control','private, no-store');
    res.set('Content-Disposition', "attachment; filename=quiz.pdf; filename*=UTF-8''"+encodeURIComponent(test.title+'.pdf').replace(/['()*]/g,char=>'%'+char.charCodeAt(0).toString(16)));
    res.type('application/pdf').send(pdf);
  }));
  api.get('/tests', wrap(async (req, res) => res.json(await store.listTests(req.user.id))));
  api.post('/tests', wrap(async (req, res) => {
    const test = exam.validateTest(req.body);
    if (!test) return res.status(400).json({ error: 'Invalid test. Add a title, 1–100 questions, 2–5 choices and a correct answer for each.' });
    let id = req.body.id;
    if (id && !await store.getTest(req.user.id, id)) return res.status(404).json({ error: 'Test not found' });
    if (!id) id = require('node:crypto').randomUUID();
    const folderId=req.body.folderId || null;
    if(folderId && !await store.getFolder(req.user.id,folderId)) return res.status(404).json({error:'Class folder not found'});
    res.json(await store.saveTest(req.user.id, { ...test, id, folderId }, Boolean(req.body.id)));
  }));
  api.delete('/tests/:id', wrap(async (req, res) => {
    if (!await store.deleteTest(req.user.id, req.params.id)) return res.status(404).json({ error: 'Test not found' });
    res.json({ ok: true });
  }));
  api.post('/trash/results/delete',wrap(async(req,res)=>{
    if(!validIdList(req.body.ids,1000))return res.status(400).json({error:'Select results to delete.'});
    res.json({deleted:await store.deleteTrashResults(req.user.id,req.body.ids)});
  }));
  api.get('/trash',wrap(async(req,res)=>res.json(await store.listTrash(req.user.id))));
  const updateTrash=restore=>wrap(async(req,res)=>{
    const {kind,id}=req.params;
    if(!await store.changeTrash(req.user.id,kind,id,restore))return res.status(404).json({error:'Trash item not found or expired.'});
    res.json({ok:true});
  });
  api.post('/trash/:kind/:id/restore',updateTrash(true));
  api.delete('/trash/:kind/:id',updateTrash(false));
  api.get('/sessions', wrap(async (req, res) => res.json((await store.listSessions(req.user.id))
    .filter(s => s.mode === 'test' || s.phase !== 'ended').map(s => exam.privateView(s)))));
  api.post('/sessions', wrap(async (req, res) => {
    const test = req.body.mode === 'calculator' ? null : await store.getTest(req.user.id, req.body.testId);
    if (!test && req.body.mode !== 'calculator') return res.status(404).json({ error: 'Saved test not found' });
    for(let attempt=0;attempt<32;attempt++){
      let s;try{s=exam.newSession(req.user.id,test,Date.now(),req.body);}catch(e){return res.status(400).json({error:e.message});}
      try{await store.createSession(s);return res.json(await decorate(s,req));}
      catch(e){if(e.code!=='23505'||e.constraint!=='onscreen_v2_active_room')throw e;if(req.body.roomName!==undefined)return res.status(409).json({error:'That room name is already in use. Choose another name.'});}
    }
    res.status(503).json({error:'Unable to reserve a room name. Please try again.'});
  }));
  api.get('/archived-results',wrap(async(req,res)=>res.json(await Promise.all((await store.listSessions(req.user.id,true)).sort((a,b)=>b.archivedAt-a.archivedAt).map(s=>decorate(s,req))))));
  api.post('/sessions/:id/archive',wrap(async(req,res)=>{await owned(req.params.id,req.user);if(typeof req.body.archived!=='boolean')return res.status(400).json({error:'Choose archive or unarchive.'});await store.examChange(req.params.id,req.user.id,req.body.archived?'archive':'unarchive',s=>{if(s.mode!=='test'||s.phase!=='ended'||s.gradingPending)throw Object.assign(new Error('Only completed, fully graded results can be archived.'),{status:409});if(req.body.archived)s.archivedAt=Date.now();else delete s.archivedAt;},true);res.json({ok:true});}));
  api.get('/sessions/:id', wrap(async (req, res) => res.json(await decorate(await owned(req.params.id, req.user), req))));
  api.patch('/sessions/:id',wrap(async(req,res)=>{
    await owned(req.params.id,req.user);
    const title=typeof req.body.title === 'string' ? req.body.title.trim() : '';
    if(!title || title.length>120 || /[\x00-\x1f]/.test(title)) return res.status(400).json({error:'Result name must be 1–120 characters.'});
    const {session}=await store.examChange(req.params.id,req.user.id,'rename',s=>{
      if(s.ownerId!==req.user.id) throw new Error('Session not found');
      if(s.mode!=='test') {const e=new Error('Only tests can be renamed');e.status=409;throw e;}
      s.resultTitle=title;
    });
    await broadcast(session);res.json(await decorate(session,req));
  }));
  api.delete('/sessions/:id', wrap(async (req, res) => {
    await owned(req.params.id, req.user);
    await store.examChange(req.params.id, req.user.id, 'trash', s => {
      if (s.ownerId !== req.user.id) { const e = new Error('Session not found'); e.status = 404; throw e; }
      if (s.mode !== 'test' || s.phase !== 'ended') { const e = new Error('Only completed test results can be deleted'); e.status = 409; throw e; }
      // Hide results and invalidate their capabilities without irreversibly erasing grades.
      s.deletedAt = Date.now();
    });
    res.json({ ok: true });
  }));
  api.post('/sessions/:id/extend',wrap(async(req,res)=>{await owned(req.params.id,req.user);const {session,result}=await store.examChange(req.params.id,req.user.id,'extend',s=>{try{exam.extend(s,req.user.id,1);return null;}catch(e){return {error:e.message};}});await broadcast(session);if(result?.error)return res.status(409).json({error:result.error});res.json(await decorate(session,req));}));
  for (const action of ['start', 'pause', 'resume', 'end', 'override','finalize-fail','next-question','extend-attempt','review-attempt','practice-attempt','real-attempt','lock-attempt','unlock-attempt','remove-attempt','restore-attempt']) api.post(`/sessions/:id/${action}`, wrap(async (req, res) => {
    await owned(req.params.id, req.user);
    const { session } = await store.examChange(req.params.id,req.user.id,action, s => {
      if (s.ownerId !== req.user.id) throw new Error('Session not found');
      if(action.endsWith('-attempt'))exam.reviewAttempt(s,req.body.studentId,req.user.id,action,Date.now(),req.body);
      if(action==='next-question')exam.advanceQuestion(s,req.user.id,req.body.questionIndex);
      if (action === 'start') exam.start(s);
      if (action === 'pause') exam.pause(s,req.user.id);
      if (action === 'resume') exam.resume(s,req.user.id);
      if (action === 'end') {if(s.mode==='test')exam.end(s);else{s.phase='ended';s.endedAt=Date.now();}}
      if(action==='finalize-fail')exam.finalizeFail(s,req.body.studentId,req.user.id,req.body.reason);
      if (action === 'override') exam.override(s, req.body.studentId, req.user.id, req.body.reason);
    });
    await broadcast(session);queueGrading(session);
    if(action==='remove-attempt'){
      const room='student:'+session.id+':'+req.body.studentId;
      sent.delete(room);
      io.to(room).emit('student:removed');
    }
    if(action==='finalize-fail') {
      const student=exam.student(session,req.body.studentId);
      const client=io.sockets.sockets.get(student.connectionId);
      if(client?.rooms.has('student:'+session.id+':'+student.id)){
        client.emit('student:finished',studentWireView(session,student));
        client.disconnect(true);
      }
    }
    res.json(await decorate(session, req));
  }));
  api.get('/sessions/:id/details',wrap(async(req,res)=>{const session=await owned(req.params.id,req.user);if(session.mode!=='test')return res.status(400).json({error:'Only tests have detailed results.'});res.set('Cache-Control','private, no-store');res.json(req.query.live==='1'?{phase:session.phase,questions:session.test.questions.map(q=>q.text),questionDetails:session.test.questions,summaryStudents:exam.privateView(session).students,students:exam.detailedResults(session).filter((_,i)=>!session.students[i].practice)}:exam.detailedResults(session).filter((_,i)=>!session.students[i].practice));}));
  api.get('/sessions/:id/export', wrap(async (req, res) => {
    const original = await owned(req.params.id, req.user);
    if (original.mode !== 'test') return res.status(400).json({ error: 'Calculator sessions have no test scores to export.' });
    const { session } = await store.mutate(req.params.id, (s, at) => exam.sweep(s, at));
    const selected=require('./export-selection').selectExportStudents(session,req.query.studentIds);
    const detail=req.query.detail==='1',pdf=req.query.format==='pdf',full=req.query.report==='full';
    if(req.query.report && !['full','summary','detailed'].includes(req.query.report))return res.status(400).json({error:'Choose a valid report type.'});
    if(full&&!pdf)return res.status(400).json({error:'Full Student Reports are available as PDF only.'});
    if(req.query.format && !['pdf','xlsx'].includes(req.query.format))return res.status(400).json({error:'Choose Excel or PDF.'});
    const filename=exportFilename(session,detail).replace(/\.xlsx$/,full?' - Full Student Reports.pdf':pdf?'.pdf':'.xlsx');
    res.set('Cache-Control','private, no-store');
    res.set('Content-Type',pdf?'application/pdf':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.set('Content-Disposition', 'attachment; filename="examio-'+session.id+'.'+(pdf?'pdf':'xlsx')+'"; filename*=UTF-8\'\''+encodeURIComponent(filename).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase()));
    const report=full?await require('./student-results-pdf').studentResultsPdf(selected):pdf?await resultsPdf(selected,detail):workbook(selected,detail);
    await store.recordExamEvent(req.user.id,'download-prepared',session.id);
    res.send(report);
  }));
  api.post('/sessions/:id/email-export',wrap(async(req,res)=>{
    const original=await owned(req.params.id,req.user);
    if(original.mode!=='test')return res.status(400).json({error:'Calculator sessions have no test scores to export.'});
    if(req.body.email!==undefined&&(typeof req.body.email!=='string'||req.body.email.trim().toLowerCase()!==req.user.email?.toLowerCase()))return res.status(400).json({error:'Grades can only be emailed to your signed-in email address.'});
    const {session}=await store.mutate(req.params.id,s=>exam.sweep(s));
    const selected=require('./export-selection').selectExportStudents(session,req.body.studentIds);
    await store.recordExamEvent(req.user.id,'email-requested',session.id);
    try{res.json(await exportMailer.send({session:selected,user:req.user,email:req.user.email,detail:req.body.detail,requestId:req.body.requestId}));}
    catch(error){res.status(error.status||502).json({error:error.message});}
  }));
  const gameController=require('./game-routes').createGameController({store,origin});
  api.use(gameController.api);
  app.use('/game-api',gameController.publicApi);
  app.use('/api', api);
  app.get('/session-language/:id',wrap(async(req,res)=>{
    const session=/^[A-F0-9]{12}$/.test(req.params.id)?await store.getSession(req.params.id):null;
    res.set('Cache-Control','no-store').json({language:session?.language??'en',requireStudentNumber:session?.requireStudentNumber!==false});
  }));
  app.use(express.static(path.join(__dirname, 'public'), { etag: false }));
  app.get('/', (req, res) => res.redirect('/professor.html'));
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if(error.code==='23505')return res.status(409).json({error:'A folder with that name already exists.'});
    if(error instanceof multer.MulterError){
      if(error.code==='LIMIT_FILE_SIZE')return res.status(413).json({error:'The selected file is too large. Maximum upload size is 12 MB for PDF and 10 MB for DOCX. Choose a smaller file or paste its text.'});
      if(error.code==='LIMIT_FIELD_VALUE')return res.status(413).json({error:'The pasted source material is too large. Use at most 60,000 characters.'});
      if(['LIMIT_FILE_COUNT','LIMIT_UNEXPECTED_FILE'].includes(error.code))return res.status(400).json({error:'Choose one PDF or DOCX file using the upload field.'});
      return res.status(400).json({error:'The upload could not be read. Reselect the PDF or DOCX file and try again.'});
    }
    console.error('Request failed', req.method, Number(error.status)||400);
    res.status(error.status || 400).json({ error: error.status === 404 ? 'Session not found' : 'Unable to complete request. Check connection and retry.' });
  });

  io.on('connection', socket => {
    let inFlight = 0;
    function on(name, handler) {
      socket.on(name, async (data, ack) => {
        if (typeof ack !== 'function') return;
        if (inFlight >= 8) return ack({ ok: false, error: 'Too many pending requests' });
        inFlight++;
        try { ack({ ok: true, ...await handler(data || {}) }); }
        catch (error) {
          if(['professor:watch','display:watch','student:join'].includes(name))deny(name);
          ack({ ok: false, error: examError(error) });
        }
        finally { inFlight--; }
      });
    }
    on('professor:watch', async ({ sessionId, token }) => {
      const user = await verifyUser(token);
      if (!user || await store.accountState(user.id)!=='active' || (store.isAccountBanned&&await store.isAccountBanned(user))) throw new Error('Invalid authentication');
      const s = await owned(sessionId, user);
      for (const room of socket.rooms) if (room.startsWith('professor:')) socket.leave(room);
      socket.data.professor = { token, sessionId, user, verifiedAt: Date.now() };
      socket.join(`professor:${sessionId}`);
      return { view: {...exam.privateView(s),serverNow:Date.now()} };
    });
    on('display:watch', async ({ sessionId, token }) => {
      const s = await store.getSession(sessionId);
      if (!s || typeof token !== 'string' || s.displayToken !== token) throw new Error('Invalid display link');
      for (const room of socket.rooms) if(room.startsWith('display:')) socket.leave(room);
      socket.join(`display:${sessionId}`);
      const joinUrl = `${config.origin || `http://${socket.handshake.headers.host}`}/student.html?session=${s.id}`;
      return { view: {...exam.publicView(s),serverNow:Date.now()}, joinUrl, qrDataUrl: await QRCode.toDataURL(joinUrl, { width: 600, margin: 2 }) };
    });
    on('student:join', async input => {
      const { session, result } = await store.mutate(input.sessionId, (s, at) => {
        exam.sweep(s, at);
        targets.set(s, null);
        let result;try{result=exam.join(s,input);}catch(e){return {joinError:e.message};}
        const student=exam.student(s,result.studentId);
        student.connectionId=socket.id;
        if(s.mode==='test' && !student.submission){
          const agent=socket.handshake.headers['user-agent']||'';
          student.browser=/Edg/i.test(agent)?'Edge':/Firefox|FxiOS/i.test(agent)?'Firefox':/SamsungBrowser/i.test(agent)?'Samsung Internet':/Chrome|CriOS/i.test(agent)?'Chrome':/Safari/i.test(agent)?'Safari':'Unknown browser';
          if(student.disconnectedAt){
            if(student.events.length<1000)student.events.push({type:'reconnected',at});
            delete student.disconnectedAt;
          }
        }
        if(s.phase!=='ended'&&!student.submission&&!student.completedAt)student.deviceType=deviceType(socket.handshake.headers['user-agent'],input.deviceHints);
        return result;
      }, false, true);
      if(result.joinError){await broadcast(session);throw new Error(result.joinError);}
      const room = 'student:' + session.id + ':' + result.studentId;
      const enrollment = exam.student(session,result.studentId);
      if (enrollment.connectionId !== socket.id) throw Error('Invalid student connection; resume this page');
      // A socket can only speak for its most recently authenticated enrollment.
      for (const room of socket.rooms) if (room.startsWith('student:')) socket.leave(room);
      socket.data.student = { sessionId: session.id, studentId: result.studentId, revisioned: input.revisioned === true };
      // Only the connection holding the current attempt receives private updates.
      socket.to(room).socketsLeave(room);
      socket.join(room);
      if (input.revisioned===true && input.draftAckOnly===true) draftAckRooms.add(room);
      else draftAckRooms.delete(room);
      await broadcast(session);
      return { ...result, view: studentWireView(session, exam.student(session, result.studentId)) };
    });
    async function studentMutation(fn, allowLocked=false, finalRequest=null, compact=false, write=null) {
      const identity = socket.data.student;
      if (!identity) throw new Error('Invalid student session');
      const { session, result } = await store.mutate(identity.sessionId, (s, now=Date.now()) => {
        if (exam.student(s, identity.studentId).connectionId !== socket.id) throw new Error('Invalid student connection; resume this page');
        const prior = exam.student(s, identity.studentId).submission;
        if (prior && finalRequest?.id && prior.requestId === finalRequest.id) {
          if (prior.requestHash !== finalRequest.hash) throw Error('Invalid retry: answers changed');
          return {replayed:true};
        }
        // A sweep may affect other students. Otherwise only the writers
        // need their private views rebuilt for this committed batch.
        if (exam.sweep(s,now)) targets.set(s,null);
        if (!targets.has(s)) targets.set(s,new Set());
        // An ordinary compact save changes draft/progress only. No need to
        // rebuild the question list for a client already waiting for its ack.
        // A sweep or any other operation in this batch still takes priority.
        const privateRoom='student:'+s.id+':'+identity.studentId;
        const ackOnly=compact && write?.draft && s.phase==='running' &&
          draftAckRooms.has(privateRoom) && sent.has(privateRoom);
        if(!ackOnly)targets.get(s)?.add(identity.studentId);
        if(s.phase==='ended'||exam.student(s,identity.studentId).submission?.autoSubmitted)return {closed:!allowLocked};
        if(exam.student(s,identity.studentId).submission?.professorFinalized)return {blocked:true};
        if(!allowLocked && (exam.isFailed(exam.student(s,identity.studentId))||exam.student(s,identity.studentId).reviewLocked)) return {blocked:true};
        if (!write) return fn(s, identity.studentId,now);
        const st = exam.student(s, identity.studentId);
        const revision = st.draftRevision || 0;
        // A confirmed submit can follow our own save before its acknowledgement arrives.
        const followsSave = write.afterSave && write.afterSave === st.lastSaveId && write.revision + 1 === revision;
        if ((identity.revisioned || write.revision !== undefined) && write.revision !== revision && !followsSave)
          return {conflict:true};
        const before = write.draft && st.draft;
        const result = fn(s, identity.studentId,now);
        if (write.draft && require('node:util').isDeepStrictEqual(before,st.draft))
          return {revision};
        if (!st.submission) {
          st.draftRevision = revision + 1;
          st.lastSaveId = typeof write.saveId === 'string' && write.saveId.length <= 64 ? write.saveId : null;
          return {revision:st.draftRevision};
        }
        return result;
      }, false, true);
      await broadcast(session);queueGrading(session);
      if(result?.conflict) return {ok:false, conflict:true, view:studentWireView(session,exam.student(session,identity.studentId))};
      if(compact && !result?.blocked && !result?.closed) return {saved:true,revision:result.revision};
      return { ...(result?.closed ? {ok:false,closed:true,error:'Test ended. Your latest changes were not accepted.'} : {}), ...(result?.blocked ? {ok:false,error:'Call professor: activity is locked'} : {}), view: studentWireView(session, exam.student(session, identity.studentId)) };
    }
    on('student:sync',()=>studentMutation(()=>null,true));
    on('student:visibility', ({ visible }) => studentMutation((s, id, now) => exam.visibility(s, id, visible,now),true));
    on('student:security', ({type}) => studentMutation((s,id,now)=>exam.securityEvent(s,id,type,now),true));
    on('student:progress',({questionId})=>studentMutation((s,id)=>exam.progress(s,id,questionId)));
    on('student:draft', ({ answers,questionId,compact,revision,saveId }) => studentMutation((s, id) => {
      if (s.phase !== 'running') throw new Error('Test is not running');
      const st = exam.student(s, id);
      if (st.submission) throw new Error('Student already submitted');
      exam.saveDraft(s,id,answers);
      if(questionId && st.draft[questionId]?.trim())exam.progress(s,id,questionId);
      else if(st.progressQuestionId && !st.draft[st.progressQuestionId]?.trim())st.progressQuestionId=null;
    },false,null,compact===true,{revision,saveId,draft:true}));
    on('student:answer',({questionId,answer,revision,afterSave})=>studentMutation((s,id,now)=>exam.answerQuestion(s,id,questionId,answer,now),false,null,false,{revision,afterSave}));
    on('student:next-question',({questionId})=>studentMutation((s,id)=>exam.nextQuestion(s,id,questionId)));
    on('student:complete-calculator',()=>studentMutation((s,id,now)=>exam.completeCalculator(s,id,now)));
    on('student:submit', ({ answers, requestId, revision, afterSave }) => {
      if (requestId !== undefined && (typeof requestId !== 'string' || !/^[a-zA-Z0-9_-]{16,80}$/.test(requestId)))
        throw Error('Invalid submission ID');
      const request = requestId && {
        id: requestId, hash: require('node:crypto').createHash('sha256').update(JSON.stringify(answers ?? null)).digest('hex')
      };
      return studentMutation((s, id, now) => {
        exam.submit(s, id, answers, now);
        if (request) Object.assign(exam.student(s, id).submission, {requestId, requestHash:request.hash});
      }, false, request, false, {revision,afterSave});
    });
    // Transport loss says nothing about page visibility or misconduct.
    socket.on('disconnect',async()=>{
      const identity=socket.data.student;
      if(!identity||closing)return;
      try{
        const {session,result}=await store.mutate(identity.sessionId,(s,at=Date.now())=>{
          const st=s.students.find(x=>x.id===identity.studentId);
          if(!st||st.connectionId!==socket.id||st.submission||s.mode!=='test'||s.phase==='ended')return false;
          st.disconnectedAt=at;
          if(st.events.length<1000)st.events.push({type:'disconnected',at});
          return true;
        });
        if(result)await broadcast(session);
      }catch{console.warn('Could not record connection interruption');}
    });

  });
  let activeSweep, closing = false;
  function tick() {
    if (closing) return Promise.resolve();
    if (!activeSweep) activeSweep = sweepSessions().finally(() => { activeSweep = undefined; });
    return activeSweep;
  }
  async function sweepSessions() {
    try {
      // An identity provider outage must not block deadline processing.
      for (const socket of io.sockets.sockets.values()) {
        if (socket.data.professor) void refreshWatch(socket,store,verifyUser);
      }
      void grader.tick().catch(()=>console.error('Short-answer grading recovery delayed'));
      for (const s of await store.activeSessions()) {
        const { session } = await store.mutate(s.id, (draft, at) => exam.sweep(draft, at));
        await broadcast(session);
      }
    } catch (error) { console.error('Monitoring storage unavailable'); }
  }
  const timer = sweepInterval ? setInterval(tick, sweepInterval) : null;
  let gameSweeping=false;
  const gameTimer=sweepInterval?setInterval(async()=>{if(gameSweeping)return;gameSweeping=true;try{await gameController.tick();}catch(error){console.error('Game storage unavailable');}finally{gameSweeping=false;}},sweepInterval):null;
  const purgeTrash=()=>Promise.all([
    store.purgeExpiredTrash().catch(()=>console.error('Trash cleanup failed')),
    store.cleanupExamData?.().catch(()=>console.error('Exam data cleanup failed'))
  ]);
  const trashTimer=sweepInterval?setInterval(purgeTrash,60*60*1000):null;
  if(trashTimer) void purgeTrash();
  const settingsTimer = sweepInterval ? setInterval(()=>settingsController.runJobs().catch(()=>console.error('Support background retry failed')),60000) : null;
  const billingTimer=sweepInterval&&store.syncBilling?setInterval(()=>store.syncBilling().catch(()=>console.error('Billing sync delayed')),60*60*1000):null;
  if(billingTimer){billingTimer.unref();void store.syncBilling().catch(()=>console.error('Billing sync delayed'));}
  return { app, server, io, tick, runGrading:()=>grader.tick(), runSettingsJobs:()=>settingsController.runJobs(), close: async () => {
    closing = true;
    for (const handle of [securityTimer,billingTimer,timer,gameTimer,settingsTimer,trashTimer]) clearInterval(handle);
    await activeSweep;
    await grader.close();
    await new Promise(resolve => io.close(resolve));
  } };
}
async function main() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required. Configure PostgreSQL for this deployment.');
  const config = authConfig();
  const environment = process.env.RAILWAY_ENVIRONMENT_NAME?.toLowerCase();
  if (environment === 'public' && process.env.EXAMIO_PUBLIC_RELEASE === '1') {
    if (process.env.APP_ORIGIN !== 'https://examio.io' || !config.url || !config.key) {
      throw new Error('The public release requires https://examio.io and Supabase Auth configuration.');
    }
  } else if (environment && environment !== 'development') {
    throw new Error('Use Railway Development or explicitly enable the separate Public release.');
  }
  if (!config.url || !config.key) console.warn('Professor sign-in disabled: configure Development Supabase Auth.');
  const database = environment === 'development'
    ? require('./development-database').developmentDatabase(process.env)
    : { connectionString: process.env.DATABASE_URL };
  const pool = new Pool({ ...database, max: 10, connectionTimeoutMillis: 10000 });
  const store = createStore(pool); await store.init();
  const runtime = createApp({ store, config, verifyUser: createVerifier(config) });
  runtime.server.listen(process.env.PORT || 3100, () => console.log('Examio server started'));
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, async () => { await runtime.close(); await pool.end(); });
}
if (require.main === module) main().catch(error => { console.error('Startup failed'); process.exitCode = 1; });
module.exports = { createApp };
