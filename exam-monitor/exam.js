const delivery=require('./delivery');
const grading=require('./grading');
const { randomBytes, randomInt, createHash } = require('node:crypto');
const {validateSecurity,effectiveSecurity}=require('./security');
const token = () => randomBytes(24).toString('base64url');
const hash = value => createHash('sha256').update(value).digest('hex');
function validateTest(input) {
  let imageBudget=600000;
  function image(value) {
    if(value==null||value==='')return {};
    if(typeof value!=='string'||value.length>180000||value.length>imageBudget||
       !/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value))return null;
    imageBudget-=value.length;
    return {image:value};
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  if (typeof input.title !== 'string' || !input.title.trim() || input.title.length > 80) return null;
  if (!Array.isArray(input.questions) || input.questions.length < 1 || input.questions.length > 100) return null;

  const seenQuestions = new Set();
  const questions = [];
  for (const q of input.questions) {
    if (!q || typeof q !== 'object' || typeof q.id !== 'string' || !q.id || q.id.length > 100 || seenQuestions.has(q.id) ||
        typeof q.text !== 'string' || !q.text.trim() || q.text.length > 1000) return null;
    const picture=image(q.image);if(!picture)return null;
    seenQuestions.add(q.id);
    const points=q.points===undefined?1:q.points;
    if(typeof points!=='number'||!Number.isFinite(points)||points<=0||points>1000||Math.abs(points*100-Math.round(points*100))>0.000001)return null;
    const answerKeyConflict=q.answerKeyConflict===true;
    const answerExplanation=typeof q.answerExplanation==='string'?q.answerExplanation.slice(0,1000):'';
    const evidence = typeof q.evidence === 'string' ? q.evidence.slice(0,1000) : '';
    if(q.type==='short'){if(typeof q.modelAnswer!=='string'||!q.modelAnswer.trim()||q.modelAnswer.length>2000||(q.gradingGuidance!==undefined&&(typeof q.gradingGuidance!=='string'||q.gradingGuidance.length>2000)))return null;questions.push({id:q.id,type:'short',points,...picture,text:q.text.trim(),modelAnswer:q.modelAnswer.trim(),gradingGuidance:q.gradingGuidance||'',evidence});continue;}
    if(q.type==='truefalse'&&(!Array.isArray(q.options)||q.options.length!==2||q.options[0]?.text!=='True'||q.options[1]?.text!=='False'))return null;
    if (q.type === 'blank') {
      if (!Array.isArray(q.acceptedAnswers) || !q.acceptedAnswers.length || q.acceptedAnswers.length > 20 ||
          q.acceptedAnswers.some(a => typeof a !== 'string' || !a.trim() || a.length > 300) ||
          (q.caseSensitive !== undefined && typeof q.caseSensitive !== 'boolean')) return null;
      questions.push({ id:q.id, type:'blank', points,...picture,answerExplanation,answerKeyConflict, text:q.text.trim(), acceptedAnswers:[...new Set(q.acceptedAnswers.map(a=>a.trim()))], caseSensitive:q.caseSensitive === true, evidence });
      continue;
    }
    if ((q.type !== undefined && q.type !== 'mc' && q.type !== 'truefalse') || !Array.isArray(q.options) || q.options.length < 2 || q.options.length > 5 || typeof q.correctOptionId !== 'string') return null;
    const seenOptions = new Set(), options = [];
    for (const o of q.options) {
      if (!o || typeof o.id !== 'string' || !o.id || o.id.length > 100 || seenOptions.has(o.id) ||
          typeof o.text !== 'string' || !o.text.trim() || o.text.length > 500) return null;
      const optionPicture=image(o.image);if(!optionPicture)return null;
      seenOptions.add(o.id); options.push({id:o.id,text:o.text.trim(),...optionPicture});
    }
    if (!seenOptions.has(q.correctOptionId)) return null;
    questions.push({id:q.id,type:q.type==='truefalse'?'truefalse':'mc',points,...picture,answerExplanation,answerKeyConflict,text:q.text.trim(),options,correctOptionId:q.correctOptionId,evidence});
  }
  return { title: input.title.trim(), questions };
}

function launchOptions(input={}) {
 const language=input.language??'en';
 if(language!=='en'&&language!=='ko')throw new Error('Invalid session language');
 const durationMinutes=input.durationMinutes??0,showScores=input.showScores??true,shuffleAnswers=input.shuffleAnswers??false,showCorrections=input.showCorrections??false;
 if(!Number.isInteger(durationMinutes)||durationMinutes<0||durationMinutes>360||typeof showScores!=='boolean'||typeof shuffleAnswers!=='boolean'||typeof showCorrections!=='boolean')throw new Error('Invalid launch options');
 const flow=delivery.options(input);return {durationMinutes,showScores:flow.deliveryVersion?true:showScores,shuffleAnswers,showCorrections:flow.deliveryVersion?true:showCorrections,language,security:validateSecurity(input.security),...flow};
}
function newSession(ownerId, test, now = Date.now(), options={}) {
 const settings=launchOptions(options);
 const room=options.roomName===undefined?require('./rooms').generateRoomName():require('./rooms').roomName(options.roomName);
  return { id: randomBytes(6).toString('hex').toUpperCase(), ownerId, displayToken: token(),
    roomName:room.name,roomKey:room.key,
    mode: test ? 'test' : 'calculator', test: test ? structuredClone(test) : null,
    accessRetentionDays:30, phase: test ? 'waiting' : 'running', createdAt: now, startedAt: test ? null : now,
    ...settings,deadlineAt:null,extensionVersion:0,endedAt: null, students: [] };
}
function join(s, input, now = Date.now()) {
  if (typeof input.resumeToken === 'string') {
    if (!/^[A-Za-z0-9_-]{32,128}$/.test(input.resumeToken)) throw new Error('Invalid resume token');
    const st = s.students.find(x => x.tokenHash === hash(input.resumeToken));
    if (st) return { studentId: st.id, resumeToken: input.resumeToken };
    if (!input.name || (s.requireStudentNumber!==false&&!input.number)) throw new Error('Invalid resume token');
  }
  if (s.phase === 'ended') throw new Error('Session ended');
  if(s.deadlineAt && now>=s.deadlineAt)throw Error('Class time has expired');
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  const number = s.requireStudentNumber===false ? 'guest-'+token() : typeof input.number === 'string' ? input.number.trim() : '';
  if (s.requireStudentNumber!==false&&!/^[0-9]{1,64}$/.test(number)) throw new Error('Student number must contain digits only (0–9)');
  if (!name || name.length > 80 || !number || number.length > 64 || /[\x00-\x1f]/.test(name + number)) throw new Error('Student number and name are required (maximum 64 / 80 characters)');
  if (s.removedAttempts?.some(x=>x.number===number))throw Error('Attempt removed. Ask your professor to restore it.');
  if (s.students.some(x => x.number === number)) throw new Error('Student number already joined. Resume on the original browser or ask your professor.');
  if (s.students.length+(s.removedAttempts?.length||0) >= 1000) throw new Error('Classroom is full');
  const resumeToken = input.resumeToken || token();
  const st = { id: token(), tokenHash: hash(resumeToken), number, name, visible: true, lastSeen: now,
    hiddenSince: null, failedAt: null, overrideAt: null, draft: {}, submission: null, events: [] };
  if(effectiveSecurity(s).enabled && s.shuffleAnswers && s.test){st.optionOrder={};for(const q of s.test.questions){if(grading.textQuestion(q))continue;const order=q.options.map(o=>o.id);shuffle(order);st.optionOrder[q.id]=order;}}
  if(effectiveSecurity(s).shuffleQuestions&&s.test&&delivery.type(s)!=='teacher'){st.questionOrder=s.test.questions.map(q=>q.id);shuffle(st.questionOrder);}
  s.students.push(st);
  return { studentId: st.id, resumeToken };
}
function student(s, id) {
  const st = s.students.find(x => x.id === id) || s.practiceAttempts?.find(x=>x.id===id);
  if (!st) throw new Error('Student not found');
  return st;
}
function isFailed(st) { return st.failedAt !== null && st.overrideAt === null; }
function shuffle(order){for(let i=order.length-1;i>0;i--){const j=randomInt(i+1);[order[i],order[j]]=[order[j],order[i]];}}
function recordMonitoring(st,event){if(st.events.length<1000)st.events.push(event);}
function sweep(s, now = Date.now()) {
  let changed = false;
  if (s.phase !== 'running') return false;
  let latest=s.deadlineAt;
  const {inactivityFail} = effectiveSecurity(s);
  for (const st of s.students) {
    const deadline=studentDeadline(s,st);
    const cutoff=deadline?Math.min(now,deadline):now;
    if(deadline && !st.submission)latest=Math.max(latest,deadline);
    if (inactivityFail && !st.reviewLocked && !st.completedAt && !st.submission && !isFailed(st) && st.hiddenSince !== null && cutoff - st.hiddenSince > 5000) {
      st.failedAt = cutoff; st.overrideAt = null;
      st.events.push({ type: 'fail', at: cutoff, hiddenSince: st.hiddenSince });
      changed = true;
    }
    if(deadline && now>=deadline && !st.submission){
      const answers=validateAnswers(s,st.draft||{});
      st.submission={receiptId:token(),answers,originalScore:scoreAnswers(s.test,answers),submittedAt:deadline,autoSubmitted:true};
      st.draft={};
      if(effectiveSecurity(s).enabled)st.events.push({type:'time-expired',at:deadline});
      changed=true;
    }
  }
  if(latest && now>=latest){
    finishAttempts(s);s.phase='ended';s.endedAt=Math.max(latest,...s.students.map(st=>st.submission?.submittedAt||0));grading.prepare(s);changed=true;
  }
  return changed;
}
function pause(s,ownerId,now=Date.now()) {
 if(s.ownerId!==ownerId)throw new Error('Session not found');
 sweep(s,now);
 if(s.mode!=='test'||s.phase!=='running')throw new Error('Test is not running');
 s.remainingMs=s.deadlineAt==null?null:Math.max(0,s.deadlineAt-now);
 s.overrunMs=s.deadlineAt?Math.max(0,now-s.deadlineAt):0;
 s.deadlineAt=null;s.phase='paused';s.pausedAt=now;
 for(const st of s.students)st.hiddenSince=null;
}
function resume(s,ownerId,now=Date.now()) {
 if(s.ownerId!==ownerId)throw new Error('Session not found');
 if(s.mode!=='test'||s.phase!=='paused')throw new Error('Test is not paused');
 s.phase='running';s.deadlineAt=s.remainingMs==null?null:now+s.remainingMs-(s.overrunMs||0);s.overrunMs=0;s.remainingMs=null;s.pausedAt=null;
 for(const st of s.students){st.hiddenSince=!effectiveSecurity(s).inactivityFail||st.visible||st.submission||isFailed(st)?null:now;st.focused=true;}
}
function remainingTime(s,now=Date.now()){return s.phase==='paused'?s.remainingMs??null:s.deadlineAt?Math.max(0,s.deadlineAt-now):null;}
function extend(s,ownerId,minutes=1,now=Date.now()){
 if(s.ownerId!==ownerId)throw new Error('Session not found');
 sweep(s,now);
 if(s.mode!=='test'||!['running','paused'].includes(s.phase)||(s.phase==='paused'?s.remainingMs==null:!s.deadlineAt)||!Number.isInteger(minutes)||minutes<1||minutes>60)throw new Error('Invalid timer extension; test ended or has no timer');
 if(s.phase==='paused')s.remainingMs+=minutes*60000;else s.deadlineAt+=minutes*60000;s.extensionVersion=(s.extensionVersion||0)+1;s.lastExtension={at:now,minutes,professorId:ownerId};
}
function start(s, now = Date.now()) {
  if (s.phase !== 'waiting') throw new Error('Test is not waiting');
  s.phase = 'running'; s.startedAt = now; s.deadlineAt=s.durationMinutes?now+s.durationMinutes*60000:null;
  for (const st of s.students) st.hiddenSince = !effectiveSecurity(s).inactivityFail||st.visible ? null : now;
}
function visibility(s, id, visible, now = Date.now()) {
  if (typeof visible !== 'boolean') throw new Error('Invalid visibility');
  sweep(s, now); // evaluate the elapsed interval BEFORE a return clears it
  const st = student(s, id);
  if (st.reviewLocked || st.completedAt || st.submission || s.phase === 'ended') return;
  const security=effectiveSecurity(s);
  if(st.awaitingVisible){
    if(!visible)return;
    delete st.awaitingVisible;
  }
  const wasVisible = st.visible;
  if (s.phase==='running'&&!isFailed(st)&&security.tabVisibility&&st.visible !== visible)recordMonitoring(st,{type:visible?'visible':'hidden',at:now});
  if (st.visible !== visible) st.lastSeen = now;
  st.visible = visible;
  if(isFailed(st)){st.hiddenSince=null;return;}
  if (visible) st.hiddenSince = null;
  else if (s.phase === 'running' && security.inactivityFail && st.hiddenSince === null && wasVisible) st.hiddenSince = now;
}
function securityEvent(s,id,type,now=Date.now()){
 if(!['focus-lost','focus-returned','fullscreen-entered','fullscreen-exit','fullscreen-unavailable'].includes(type))throw Error('Invalid security event');
 const st=student(s,id),security=effectiveSecurity(s);
 if(st.reviewLocked||s.phase!=='running'||st.completedAt||st.submission||isFailed(st)||!security.enabled)return;
 const focus=type.startsWith('focus-');if(focus?!security.focusVisibility:!(security.fullscreen||security.requireFullscreen))return;
 if(type==='fullscreen-unavailable'){if(!st.fullscreenUnavailable){st.fullscreenUnavailable=true;recordMonitoring(st,{type,at:now});}return;}
 if(type==='fullscreen-entered')st.fullscreenUnavailable=false;
 const key=focus?'focused':'fullscreen',value=type==='focus-returned'||type==='fullscreen-entered';
 if(st[key]===value||(focus&&value&&st[key]===undefined)||(!focus&&!value&&st[key]!==true))return;
 st[key]=value;recordMonitoring(st,{type,at:now});
}
function validateAnswers(s, answers) {
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) throw new Error('Invalid answers');
  const valid = Object.create(null);
  for (const [id, value] of Object.entries(answers)) {
    const q = s.test?.questions.find(q => q.id === id);
    if (!q) throw new Error('Invalid question');
    if (grading.textQuestion(q)) { if (typeof value !== 'string' || value.length > (q.type==='short'?2000:300)) throw new Error('Invalid blank answer'); }
    else if (!q.options.some(o => o.id === value)) throw new Error('Invalid answer option');
    valid[id] = value;
  }
  return valid;
}
function correctAnswer(q, answer) {
  const normalize=(value,sensitive)=> { const v=String(value || '').normalize('NFKC').trim().replace(/\s+/g,' '); return sensitive ? v : v.toLowerCase(); };
  return q.type==='short'?normalize(answer,false)===normalize(q.modelAnswer,false):q.type==='blank'?q.acceptedAnswers.some(a=>normalize(a,q.caseSensitive)===normalize(answer,q.caseSensitive)):answer===q.correctOptionId;
}
function scoreAnswers(test,answers) {
  return test.questions.reduce((sum,q)=>sum+(correctAnswer(q,answers[q.id])?Math.round((q.points??1)*100):0),0)/100;
}
function incorrectAnswers(s,st) {
  if(!st.submission||!s.test)return [];
  return s.test.questions.flatMap((q,index)=>{
    const answer=st.submission.answers?.[q.id];
    const a=grading.assessment(q,answer,st);if(a.pending||a.points===(q.points??1))return [];
    const chosen=q.options?.find(o=>o.id===answer), key=q.options?.find(o=>o.id===q.correctOptionId);
    return [{number:st.questionOrder?st.questionOrder.indexOf(q.id)+1:index+1,question:q.text,image:q.image,answer:grading.textQuestion(q)?(answer?.trim()||''):chosen?.text||'',
      correct:grading.answerKey(q),answerImage:chosen?.image,correctImage:key?.image,points:a.points,maxPoints:a.maxPoints,explanation:a.explanation}];
  }).sort((a,b)=>a.number-b.number);
}
function detailedResults(s) {
  return s.students.map(st=>{
    const saved=st.submission?.answers||(s.phase==='waiting'?{}:st.draft)||{};
    const answers=(s.test?.questions||[]).map((q,index)=>{
      const value=saved[q.id];
      const choice=q.options?.find(option=>option.id===value);
      const key=q.options?.find(option=>option.id===q.correctOptionId);
      const order=st.optionOrder?.[q.id]||q.options?.map(option=>option.id);
      const answer=grading.textQuestion(q)?(value?.trim()||''):choice?.text||'';const assessment=grading.assessment(q,value,st);
      return {number:index+1,question:q.text,answer,optionId:choice?.id||null,letter:choice?String.fromCharCode(65+order.indexOf(choice.id)):null,
        correct:grading.answerKey(q),
        ...assessment,status:assessment.pending?'grading':answer||q.type==='short'&&assessment.override?assessment.status:(st.submission?'incorrect':'pending')};
    });
    return {id:st.id,number:st.number,name:st.name,submitted:Boolean(st.submission),answers,incorrect:st.submission?answers.filter(row=>row.status==='incorrect'):[]};
  });
}
function completeCalculator(s,id,now=Date.now()) {
  const st=student(s,id);
  if(s.mode!=='calculator'||s.phase!=='running'||isFailed(st))throw Error('Calculator cannot be completed in this state');
  if(!st.completedAt){st.completedAt=now;st.hiddenSince=null;if(effectiveSecurity(s).enabled)st.events.push({type:'calculator-completed',at:now});}
}
function totalPoints(test){return (test?.questions||[]).reduce((sum,q)=>sum+Math.round((q.points??1)*100),0)/100;}
function result(s, st) {
  if (!st.submission) return null;
  const earned=grading.total(s.test,st.submission.answers,st);const score = isFailed(st) ? 0 : earned;
  return { score, originalScore: st.submission.originalScore, total: totalPoints(s.test),
    pending:score===null,percentage: score===null?null:Math.round(score / totalPoints(s.test) * 10000) / 100,
    failed: isFailed(st), submittedAt: st.submission.submittedAt };
}
function submit(s, id, answers, now = Date.now()) {
  sweep(s,now);
  if (s.mode !== 'test' || s.phase !== 'running') throw new Error('Test is not running');
  const st = student(s, id);
  if (st.submission) throw new Error('Student already submitted');
  if(st.reviewLocked)throw Error('Attempt locked');
  const valid = delivery.mergedAnswers(s,st,answers);
  if(delivery.sequential(s)&&!delivery.flow(s,st).readyToSubmit)throw Error('Complete the questions before submitting');
  sweep(s, now);
  if (isFailed(st)) throw new Error('Call professor: activity is locked');
  st.submission = { receiptId:token(), answers: valid, originalScore: scoreAnswers(s.test, valid), submittedAt: now };
  st.draft = {};grading.prepare(s);
  return result(s, st);
}
function end(s,now=Date.now()){sweep(s,now);for(const st of s.students){if(st.submission)continue;const answers=validateAnswers(s,st.draft||{});st.submission={receiptId:token(),answers,originalScore:scoreAnswers(s.test,answers),submittedAt:now,autoSubmitted:true};st.draft={};}finishAttempts(s);s.phase='ended';s.endedAt=now;grading.prepare(s);}
function progress(s,id,questionId) {
 const st=student(s,id);
 if(s.mode!=='test'||s.phase!=='running'||st.submission||isFailed(st))throw new Error('Invalid progress state');
 if(typeof questionId!=='string'||!s.test.questions.some(q=>q.id===questionId)||typeof st.draft?.[questionId]!=='string'||!st.draft[questionId].trim())throw new Error('Invalid answered question');
 st.progressQuestionId=questionId;
}
function finalizeFail(s,id,professorId,reason,now=Date.now()) {
 if(s.ownerId!==professorId)throw new Error('Session not found');
 const st=student(s,id);
 if(s.mode!=='test'||!isFailed(st)||st.submission)throw new Error('Invalid failed test enrollment');
 if(typeof reason!=='string'||!reason.trim()||reason.length>500)throw new Error('Reason required (maximum 500 characters)');
 const answers=validateAnswers(s,st.draft||{});
 st.submission={receiptId:token(),answers,originalScore:scoreAnswers(s.test,answers),submittedAt:now,professorFinalized:true};st.draft={};
 grading.prepare(s);st.events.push({type:'fail-submitted',at:now,professorId,reason:reason.trim()});
}
function studentDeadline(s,st){return s.deadlineAt?s.deadlineAt+(st.extraMinutes||0)*60000:null;}
function finishAttempts(s){
  const practice=s.students.filter(st=>st.practice);
  if(practice.length){
    s.practiceAttempts=practice;
    s.students=s.students.filter(st=>!st.practice);
    for(const st of practice){delete st.tokenHash;delete st.connectionId;}
  }
  for(const removed of s.removedAttempts||[]){
    delete removed.tokenHash;
    delete removed.connectionId;
  }
}
function reviewAttempt(s, id, actor, action, now=Date.now(),options={}){
  if(actor!==s.ownerId || s.mode!=='test' || !['waiting','running','paused'].includes(s.phase) ||
     (s.phase==='running' && s.deadlineAt && now>=s.deadlineAt && !s.students.some(st=>!st.submission&&studentDeadline(s,st)>now)))throw Error('Quiz is no longer available');
  if(action==='restore-attempt'){
    const st=s.removedAttempts?.find(x=>x.id===id);
    if(!st || s.students.some(x=>x.id===id||x.number===st.number))throw Error('Cannot restore this attempt');
    s.removedAttempts.splice(s.removedAttempts.indexOf(st),1);
    resetPresence(st);
    st.events.push({type:action,at:now,professorId:actor});
    s.students.push(st);
    return;
  }
  const st=student(s,id);
  if(action==='review-attempt'){
    if(options.count!==st.events.length)throw Error('New events arrived. Review the latest timeline.');
    st.reviewedCount=st.events.length+1;
  }else if(action==='practice-attempt'||action==='real-attempt'){
    st.practice=action==='practice-attempt';
  }else if(action==='extend-attempt'){
    const minutes=options.minutes;
    if(!Number.isInteger(minutes)||minutes<1||minutes>60||st.submission||
       !(s.phase==='paused'?s.remainingMs!=null:studentDeadline(s,st)>now))throw Error('A timed, unfinished attempt is required');
    st.extraMinutes=(st.extraMinutes||0)+minutes;
    st.extraVersion=(st.extraVersion||0)+1;
    st.lastExtension={minutes,at:now};
    st.events.push({type:action,at:now,professorId:actor,minutes});
    return;
  }else if(action==='remove-attempt'){
    (s.removedAttempts??=[]).push(st);
    s.students.splice(s.students.indexOf(st),1);
  }else{
    if(s.phase==='waiting'||st.submission||isFailed(st))throw Error('Attempt cannot be locked or unlocked');
    if(action==='lock-attempt'&&!st.reviewLocked)st.reviewLocked=true;
    else if(action==='unlock-attempt'&&st.reviewLocked){delete st.reviewLocked;resetPresence(st);}
    else throw Error('Review state changed. Refresh the quiz.');
    st.hiddenSince=null;
  }
  st.events.push({type:action,at:now,professorId:actor});
}
function resetPresence(st){st.hiddenSince=null;st.visible=true;st.focused=true;}
function override(s, id, professorId, reason, now = Date.now()) {
  if (s.ownerId !== professorId) throw new Error('Session not found');
  const st = student(s, id);
  if(st.submission?.professorFinalized)throw new Error('Finalized fail score cannot be unlocked');
  if (!isFailed(st)) throw new Error('Student has no active failure');
  if(!st.submission && s.phase!=='running')throw new Error('Session ended; continuation is unavailable');
  if (typeof reason !== 'string' || !reason.trim() || reason.length > 500) throw new Error('Override reason required (maximum 500 characters)');
  st.overrideAt = now;
  if(!st.visible)st.awaitingVisible=true;
  resetPresence(st);
  // Forgive the existing interval; any later hidden transition can create a new incident.
  st.hiddenSince = null;
  st.events.push({ type: 'override', at: now, professorId, reason: reason.trim() });
}
function status(st, now,s) { if(st.reviewLocked&&!st.submission)return 'green'; if(st.completedAt)return 'completed'; if(st.submission) return isFailed(st)?'red':'green';const security=effectiveSecurity(s);if(!security.enabled)return 'green';return isFailed(st)||(security.tabVisibility&&!st.visible)||(security.focusVisibility&&st.focused===false)?'red':'green'; }
function publicView(s, now = Date.now()) {
  return { roomName:s.roomName||null,title: s.resultTitle || s.test?.title || 'Classroom calculator', language:s.language??'en', phase: s.phase,remainingMs:remainingTime(s,now),calculator:s.mode==='calculator'&&!s.resultTitle,deadlineAt:s.deadlineAt||null,
    students: s.students.filter(st=>!st.practice).map(st => ({ name: st.name, fullscreen:effectiveSecurity(s).fullscreen&&st.fullscreen===true, submitted:Boolean(st.submission||st.completedAt),status: isFailed(st)?'failed':st.completedAt?'completed':st.submission?'submitted':status(st,now,s) })) };
}
function privateView(s, now = Date.now()) {
  return { folderId:s.test?.folderId||null,onlyOneAttempt:!!s.onlyOneAttempt,immediateFeedback:!!s.immediateFeedback,showCorrections:s.showCorrections===true, id: s.id, deliveryType:delivery.type(s),requireStudentNumber:s.requireStudentNumber!==false,teacherQuestion:s.teacherQuestion||0,questionCount:s.test?.questions.length||0, security:effectiveSecurity(s),roomName:s.roomName||null,mode: s.mode, language:s.language??'en', title: s.resultTitle || s.test?.title || 'Classroom calculator', phase: s.phase,
    remainingMs:remainingTime(s,now),durationMinutes:s.durationMinutes||0,deadlineAt:s.deadlineAt||null,showScores:s.showScores!==false,shuffleAnswers:effectiveSecurity(s).enabled&&!!s.shuffleAnswers,extensionVersion:s.extensionVersion||0,
    createdAt: s.createdAt, startedAt: s.startedAt, endedAt: s.endedAt, displayToken: s.displayToken,
    removedAttempts:s.phase==='ended'?[]:(s.removedAttempts||[]).map(({id,name,number})=>({id,name,number})),
    students: s.students.map(st => ({ practice:!!st.practice,extraMinutes:st.extraMinutes||0,reviewedCount:st.reviewedCount||0,browser:st.browser,disconnectedAt:st.disconnectedAt,reviewLocked:!!st.reviewLocked&&!st.submission,id: st.id, number: st.number, name: st.name, deviceType:st.deviceType||'Unknown device', status: status(st, now,s),
      fullscreenUnavailable:st.fullscreenUnavailable===true, failed: isFailed(st), completed:Boolean(st.completedAt), result: result(s, st), events: st.events,
      finalized:Boolean(st.submission?.professorFinalized),
      progress:s.mode==='test'?{question:Math.max(0,(st.questionOrder||s.test.questions.map(q=>q.id)).indexOf(st.progressQuestionId)+1),answered:s.test.questions.filter(q=>{const a=(st.submission?.answers||st.draft||{})[q.id];return typeof a==='string'&&a.trim();}).length,total:s.test.questions.length}:null,
      score: result(s, st)?.score ?? (isFailed(st) ? 0 : null), total: totalPoints(s.test) })) };
}
function studentView(s, st) {
  const internal=result(s,st);const final=internal?{score:internal.score,total:internal.total,percentage:internal.percentage,failed:internal.failed,pending:internal.pending,submittedAt:internal.submittedAt}:null;
  return { reviewLocked:!!st.reviewLocked&&!st.submission, ...(s.test?{flow:delivery.flow(s,st)}:{}),requireStudentNumber:s.requireStudentNumber!==false,security:effectiveSecurity(s),phase: s.phase, remainingMs:s.phase==='paused'&&s.remainingMs!=null?Math.max(0,s.remainingMs-(s.overrunMs||0)+(st.extraMinutes||0)*60000):remainingTime({...s,deadlineAt:studentDeadline(s,st)}), mode: s.mode, language:s.language??'en', name: st.name, failed: isFailed(st), completed:Boolean(st.completedAt),terminal:Boolean(st.completedAt||st.submission?.professorFinalized),deadlineAt:studentDeadline(s,st),extensionVersion:(s.extensionVersion||0)+(st.extraVersion||0),lastExtension:st.lastExtension?.at>(s.lastExtension?.at||0)?{minutes:st.lastExtension.minutes}:s.lastExtension?{minutes:s.lastExtension.minutes}:null,
    test: s.test && s.phase === 'running' && !st.submission ? { title: s.resultTitle || s.test.title,
      questions: delivery.visibleQuestions(s,st).map(id=>s.test.questions.find(q=>q.id===id)).map(q => ({ id: q.id, type:q.type || 'mc', points:q.points??1,text: q.text, ...(q.image?{image:q.image}:{}), ...(grading.textQuestion(q) ? {} : {options:st.optionOrder?.[q.id]?st.optionOrder[q.id].map(id=>q.options.find(o=>o.id===id)):q.options}) })) } : null,
    ...(final && !final.failed && s.showCorrections===true?{corrections:incorrectAnswers(s,st)}:{}),
    draftRevision: st.draftRevision || 0, submissionRequestId: st.submission?.requestId,
    receiptId: st.submission?.receiptId, autoSubmitted: !!st.submission?.autoSubmitted,
    draft: st.submission ? {} : st.draft, result:final && s.showScores===false?{hidden:true,failed:final.failed,submittedAt:final.submittedAt}:final };
}
module.exports = { ...delivery,validateTest, newSession, join, student, start, sweep, visibility, submit, override,
  reviewAttempt,end,result,correctAnswer,pause,resume,launchOptions,securityEvent,detailedResults,completeCalculator,totalPoints,extend,finalizeFail, progress, scoreAnswers, validateAnswers, publicView, privateView, studentView, hash, isFailed };

