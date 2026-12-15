const {t,apply:applyStudentLanguage}=window.examioLanguage;
const params = new URLSearchParams(location.search);
const sessionId = (params.get('session') || '').toUpperCase();
const $ = id => document.getElementById(id);
const els = {
  joinSection:$('join-section'), calcSection:$('calculator-section'),testSection:$('test-section'),
  sessionCode:$('session-code'),form:$('join-form'),nameInput:$('name-input'),joinError:$('join-error'),meName:$('me-name'),
  connDot:$('conn-dot'),testConnDot:$('test-conn-dot'),expression:$('expression'),result:$('result'),keys:document.querySelector('.keys'),
  themeToggle:$('theme-toggle'),testThemeToggle:$('test-theme-toggle'),themeColor:$('theme-color'),testTitle:$('test-title'),
  testQuestions:$('test-questions'),testActions:$('test-actions'),testSubmitBtn:$('test-submit-btn'),testDone:$('test-done'),doneScore:$('done-score'),
};
function applyTheme(value) { const theme=value==='dark'?'dark':'light'; document.documentElement.dataset.theme=theme; els.themeColor.content=theme==='dark'?'#082d5b':'#f4f7f2'; try{localStorage.setItem('exam-monitor-theme',theme);}catch{} }
try { applyTheme(localStorage.getItem('exam-monitor-theme')); } catch { applyTheme('light'); }
for(const el of [els.themeToggle,els.testThemeToggle]) el.onclick=()=>applyTheme(document.documentElement.dataset.theme==='light'?'dark':'light');

const resumeKey=`onscreen-resume-${sessionId}`, draftKey=`onscreen-draft-${sessionId}`, calculatorKey=`onscreen-calculator-${sessionId}`;
const socket=io({autoConnect:false}); let joined=false, currentView=null, renderedTest=false, testAnswers={}, submitting=false, draftTimer, updateVersion=0, memoryToken=null;
let completingCalculator=false;
const securityGuard=window.examioStudentSecurity({document,window,root:els.testQuestions,button:$('student-fullscreen'),status:$('fullscreen-status'),t,report:type=>{if(joined&&socket.connected)socket.emit('student:security',{type},()=>{});}});
let reconnectTimer, connectionVersion=0;
const connectionNotice=$('student-connection');
function message(text,state='error'){
  const el=$('student-notice');
  el.dataset.state=state;
  el.textContent=t(text || '');
  const nearSubmit=$('answer-save-state');
  nearSubmit.hidden=!text;
  nearSubmit.textContent=el.textContent;
  nearSubmit.dataset.state=state;
}
const emit=(event,data)=>new Promise(resolve=>socket.timeout(10000).emit(event,data,(err,res)=>resolve(err?{ok:false,timedOut:true,error:t('The connection timed out. Please try again.')}:res)));
function showJoinError(text) { els.joinError.hidden=false; els.joinError.textContent=t(text); }
function savedToken() { try { return memoryToken || localStorage.getItem(resumeKey); } catch { return memoryToken; } }
let savedVersion=0, draftInFlight=false, localSaved=false;
let revision=0, pending=null, attempt, recovering=false, finalId, saveId;
const newId=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
function remember(){
  pending={attempt,revision,answers:{...testAnswers},finalId};
  try { localStorage.setItem(draftKey,JSON.stringify(pending)); return true; }
  catch { return false; }
}
function forgetDraft(){
  pending=null;
  try { localStorage.removeItem(draftKey); } catch {}
}
function restoreDraft(view){
  revision=view.draftRevision || 0;
  savedVersion=++updateVersion;
  if(!pending)try{pending=JSON.parse(localStorage.getItem(draftKey));}catch{}
  if(!pending || pending.attempt!==attempt || !pending.answers){pending=null;return;}
  const local=pending.answers;
  const candidate={...view.draft};
  for(const q of view.test.questions){
    if(view.flow?.lockedIds?.includes(q.id))continue;
    const value=local[q.id];
    if(['blank','short'].includes(q.type) ? typeof value==='string' && value.length<=(q.type==='short'?2000:300) : q.options.some(o=>o.id===value))
      candidate[q.id]=value;
  }
  finalId=pending.finalId;
  if(!Object.keys(candidate).some(id=>candidate[id]!==view.draft?.[id])){
    if(!finalId)forgetDraft();
    return;
  }
  if(pending.revision===revision){testAnswers=candidate;updateVersion++;message('Answers are saved on this device. Waiting to sync…','pending');return;}
  recovering=true;
  const dialog=$('draft-conflict');
  $('submit-dialog').close();
  dialog.oncancel=e=>e.preventDefault();
  function choose(device){
    dialog.close();
    recovering=false;
    finalId=null;
    forgetDraft();
    if(device){
      testAnswers=candidate;
      updateVersion++;
      saveDraft();
      renderTestQuestions(view.test.questions);
      renderDeliveryControls(view);
      uploadDraft();
    }else message('Answers saved on the server.','saved');
  }
  $('keep-server').onclick=()=>choose(false);
  $('use-device').onclick=()=>choose(true);
  dialog.showModal();
}
function saveDraft() {
  finalId=null;
  localSaved=remember();
  if(localSaved) message('Answers are saved on this device. Waiting to sync…','pending');
  else message('Device storage unavailable. Keep this page open until the server confirms.');
}
async function join(input) {
  if(input.name) {
    memoryToken = savedToken() || Array.from(crypto.getRandomValues(new Uint8Array(24)),b=>b.toString(16).padStart(2,'0')).join('');
    input.resumeToken=memoryToken;
    try { localStorage.setItem(resumeKey,memoryToken); } catch { message(t('Resume is available while this page stays open. This browser cannot save the resume link across reloads.')); }
  }
  const connection=connectionVersion;
  const res=await emit('student:join',{sessionId,...input,revisioned:true,draftAckOnly:true,deviceHints:{platform:navigator.platform,maxTouchPoints:navigator.maxTouchPoints}});
  if(connection!==connectionVersion)return;
  if(!res.ok) { if(joined) {
    connectionNotice.textContent=res.timedOut?t('Still reconnecting…'):t(res.error);
    if(res.timedOut&&input.resumeToken&&socket.connected) reconnectTimer=setTimeout(()=>join({resumeToken:input.resumeToken}),1500);
  } else showJoinError(res.error); return; }
  clearTimeout(reconnectTimer);connectionNotice.textContent='';setConnected(true);
  if(!submitting)$('submit-status').textContent='';
  joined=true; memoryToken=res.resumeToken; try{localStorage.setItem(resumeKey,res.resumeToken);}catch{ message(t('Resume is available while this page stays open. This browser cannot save the resume link across reloads.')); }
  els.joinError.hidden=true; els.meName.textContent=res.view.name;
  attempt=res.studentId; renderedTest=false;
  showView(res.view); await visibility();
}
async function initializeStudentLanguage() {
  try {
    if(sessionId) {
      const response=await fetch(`/session-language/${encodeURIComponent(sessionId)}`,{cache:'no-store'});
      if(!response.ok)throw new Error('Session language unavailable');
      const config=await response.json();applyStudentLanguage(config.language);$('number-input').hidden=config.requireStudentNumber===false;$('number-input').required=config.requireStudentNumber!==false;$('number-label').hidden=config.requireStudentNumber===false;
    }
  } catch {
    connectionNotice.textContent=t('Connection interrupted. Reconnecting…');
    setTimeout(initializeStudentLanguage,1500);
    return;
  }
  connectionNotice.textContent='';
  els.sessionCode.textContent=sessionId || t('missing');
  els.joinSection.hidden=false;
  socket.connect();
}
initializeStudentLanguage();
socket.on('connect',async()=> {
  clearTimeout(reconnectTimer);
  const resumeToken=savedToken();
  if(resumeToken){await join({resumeToken});securityGuard.syncFullscreen();}
  else setConnected(true);
});
socket.on('disconnect',()=> {
  connectionVersion++;
  setConnected(false);
  clearTimeout(reconnectTimer);
  if(!joined || currentView?.result || currentView?.terminal)return;
  if($('submit-dialog').open&&!submitting)$('submit-status').textContent=t('Offline. Reconnect before submitting.');
  reconnectTimer=setTimeout(()=>{if(!socket.connected)connectionNotice.textContent=t('Reconnecting… Keep this page open.');},1500);
});
function setConnected(ok) { for (const el of [els.connDot,els.testConnDot]) { el.classList.toggle('offline',!ok); el.title=ok?t('Connected'):t('Disconnected'); } }
els.form.onsubmit=async e=> { e.preventDefault(); const b=els.form.querySelector('button'); b.disabled=true; try { await join({name:els.nameInput.value.trim(),number:$('number-input').value.trim()}); } finally { b.disabled=false; } };
let deliveryRenderKey='';
// Never clear an in-progress attempt. The receipt remains with the professor.
const clearAttempt=$('clear-attempt');
clearAttempt.onclick=()=>{
  if(!currentView?.receiptId && !currentView?.completed)return;
  if(!window.confirm(t('Save your receipt first. This removes access from this browser. Your submitted work stays with your professor. Continue?')))return;
  try {
    if(localStorage.getItem(resumeKey)===memoryToken){
      for(const key of [draftKey,calculatorKey,resumeKey])localStorage.removeItem(key);
    }
  } catch {
    message('Could not clear browser storage. Close this page and clear site data on shared devices.');
    return;
  }
  exitCompletedSession();
};
window.addEventListener('storage',event=>{
  if(event.key===resumeKey && event.oldValue===memoryToken && event.newValue===null &&
     (currentView?.receiptId || currentView?.completed))exitCompletedSession();
});
function exitCompletedSession(){
  joined=false;
  memoryToken=null;
  clearTimeout(draftTimer);
  clearTimeout(reconnectTimer);
  socket.disconnect();
  document.body.replaceChildren();
  location.replace('/');
}
socket.on('student:removed',()=>{
  clearTimeout(draftTimer);
  if($('submit-dialog').open)$('submit-dialog').close();
  currentView={...currentView,phase:'removed',reviewLocked:true};
  securityGuard.update(currentView);
  $('activity-lock').querySelector('p:last-child').hidden=true;
  $('activity-lock').hidden=false;
  $('activity-lock').querySelector('p').textContent=t('Your professor removed this attempt from the quiz.');
  els.testSection.inert=true;
});
const failureText=$('activity-lock').querySelector('p').textContent;
function showView(view) {
  clearAttempt.hidden=!(view.completed || (view.result && view.receiptId));
  if(recovering && (view.flow?.index!==currentView?.flow?.index || view.result || view.reviewLocked || view.failed || view.phase!=='running' || renderedTest===false)){
    $('draft-conflict').close();
    recovering=false;
    renderedTest=false;
  }
  if(window.examioLanguage.current!==(view.language==='ko'?'ko':'en'))applyStudentLanguage(view.language);
  const nextKey=JSON.stringify([view.flow?.index,view.flow?.locked,view.flow?.lockedIds,view.flow?.readyToSubmit,view.flow?.feedback]);if(nextKey!==deliveryRenderKey){renderedTest=false;deliveryRenderKey=nextKey;}
  if(currentView?.failed && !view.failed && !view.result && !document.hidden)queueMicrotask(visibility);
  const resumeDraft=currentView?.reviewLocked && !view.reviewLocked;
  const previousExtension=currentView?.extensionVersion;currentView=view;
  if(previousExtension!==undefined && view.extensionVersion>previousExtension){extensionNoticeUntil=performance.now()+6000;$('time-notice').textContent=t('Your professor extended the time by {minutes} minute.', {minutes:view.lastExtension?.minutes||1});}
  if((view.result||view.reviewLocked||view.failed||view.phase==='ended'||view.phase==='paused')&&$('submit-dialog').open)$('submit-dialog').close();
  timerSnapshot={deadlineAt:view.deadlineAt,serverNow:view.serverNow,receivedAt:performance.now()};
  if(view.terminal){clearTimeout(draftTimer);clearTimeout(reconnectTimer);connectionNotice.textContent='';if(!view.completed||!completingCalculator)socket.disconnect();}
  securityGuard.update(view);
  const warnings=[];
  if(view.security?.enabled&&view.security?.inactivityFail)warnings.push(t('Leaving this page hidden for more than 5 seconds results in FAIL and a score of zero. Tell your professor about interruptions.'));
  if(view.security?.enabled&&view.security?.tabVisibility)warnings.push(t('Leaving or returning to this page is recorded.'));
  if(view.security?.enabled&&view.security?.focusVisibility)warnings.push(t('Leaving or returning focus to this window is recorded.'));
  if(view.security?.enabled&&view.security?.fullscreen)warnings.push(t('Use the fullscreen button when the activity starts. Fullscreen changes are recorded.'));
  $('security-policy-warning').textContent=warnings.join(' ');
  const paused=view.phase==='paused'&&!view.result&&!view.completed;
  $('pause-lock').hidden=!paused;
  if(paused)clearTimeout(draftTimer);
  $('activity-lock').querySelector('p').textContent=view.reviewLocked?t('Your professor has temporarily locked this quiz.'):t(failureText);
  if(view.reviewLocked)clearTimeout(draftTimer);
  else if(resumeDraft)draftTimer=setTimeout(uploadDraft,400);
  const locked=Boolean((view.failed||view.reviewLocked) && !view.result && view.phase==='running');
  $('activity-lock').querySelector('p:last-child').hidden=false;
  $('activity-lock').hidden=!locked;
  els.calcSection.inert=locked||paused; els.testSection.inert=locked||paused;
  if(!locked && $('student-notice').textContent.startsWith(t('FAIL'))) message('');
  els.joinSection.hidden=true; els.calcSection.hidden=true; els.testSection.hidden=true; $('waiting-section').hidden=true;
  if(view.completed) {
    try{localStorage.removeItem(calculatorKey);}catch{}
    els.testSection.hidden=false;els.testDone.hidden=false;els.testActions.hidden=true;els.testQuestions.replaceChildren();
    els.testTitle.textContent=t('Calculator completed');
    els.doneScore.textContent=t('You can now close this tab.');
    $('student-corrections').hidden=true;
    message('');
    return;
  }
  if(view.result) {
    els.testSection.hidden=false; els.testDone.hidden=false; els.testActions.hidden=true; els.testQuestions.replaceChildren();
    els.testTitle.textContent=t('Test submitted'); els.doneScore.textContent=view.result.pending&&!view.result.failed?t('Your answers are submitted. Grading…'):view.result.hidden?t('Your test was submitted. Your professor will share the results.'):t('Your score: {score} / {total} · {percentage}%',view.result)+(view.result.failed?' · '+t('FAIL'):'');
    $('submission-receipt').textContent = view.receiptId
      ? t(view.autoSubmitted ? 'Automatically submitted. Receipt' : 'Submission receipt') + ' · ' + view.receiptId : '';
    renderCorrections(view.corrections);
    if(view.autoSubmitted)
      message('Time or session ended. Only answers received by the server were included.');
    $('test-timer').hidden=true;$('time-notice').textContent='';forgetDraft(); return;
  }
  if(view.phase==='ended') { try{localStorage.removeItem(calculatorKey);}catch{} message(t('Your professor ended the session.')); els.joinSection.hidden=false; els.form.querySelector('button').disabled=true; return; }
  if(view.mode==='calculator') { els.calcSection.hidden=false; return; }
  if(paused){els.testSection.hidden=false;els.testTitle.textContent=view.test?.title||t('Test');els.testActions.hidden=true;return;}
  if(view.phase==='waiting') { $('waiting-section').hidden=false; return; }
  els.testSection.hidden=false; els.testTitle.textContent=view.test?.title || t('Test'); els.testActions.hidden=false; els.testDone.hidden=true;

  if(view.test && !renderedTest) {
    renderedTest=true; testAnswers={...view.draft};
    restoreDraft(view);
    renderTestQuestions(view.test.questions);renderDeliveryControls(view);
  }
}
socket.on('student:finished',view=>{showView(view);socket.disconnect();});
socket.on('student:update',view=> { if(joined) showView(view); });
function appendQuestionImage(parent,source) {
  if(!source)return;
  const image=document.createElement('img');
  image.className='question-image';image.alt=t('Image supplied by the professor');image.src=source;
  parent.append(image);
}
function renderCorrections(rows) {
  const container=$('student-corrections');
  container.replaceChildren();container.hidden=!Array.isArray(rows)||!rows.length;
  if(container.hidden)return;
  const heading=document.createElement('h2');heading.textContent=t('Corrections');container.append(heading);
  for(const row of rows) {
    const entry=document.createElement('article');
    const prompt=document.createElement('p');prompt.textContent=row.number+'. '+row.question;entry.append(prompt);
    appendQuestionImage(entry,row.image);
    const answer=document.createElement('p');answer.className='correction-incorrect';answer.textContent='Your answer: '+(row.answer||t('Unanswered'));entry.append(answer);appendQuestionImage(entry,row.answerImage);
    const correct=document.createElement('p');correct.className='correction-correct';correct.textContent='Correct answer: '+row.correct;entry.append(correct);appendQuestionImage(entry,row.correctImage);
    if(row.points!=null){const detail=document.createElement('p');detail.textContent=row.points+' / '+row.maxPoints+' · '+(row.explanation||'');entry.append(detail);}container.append(entry);
  }
}
$('calculator-complete').onclick=async()=>{
  const button=$('calculator-complete');
  button.disabled=true;completingCalculator=true;
  try {
    const response=await emit('student:complete-calculator',{});
    if(response.view)showView(response.view);
    if(!response.ok&&!currentView?.completed)message(response.error);
    if(currentView?.completed){socket.disconnect();window.close();}
  } finally {completingCalculator=false;button.disabled=false;}
};
function renderTestQuestions(questions) {
  els.testQuestions.replaceChildren();
  questions.forEach((q,i)=> {
    const card=document.createElement('div');card.className='tq-card';const p=document.createElement('p');p.className='tq-text';p.textContent=`${currentView?.flow?.type!=='free'?(currentView?.flow?.index||0)+i+1:i+1}. ${q.text} (${t((q.points??1)===1?'{points} point':'{points} points',{points:q.points??1})})`;card.append(p);appendQuestionImage(card,q.image);
    card.dataset.questionId=q.id;
    const options=document.createElement('div'); options.className='tq-options';
    if(q.type==='blank'||q.type==='short') {
      const input=document.createElement(q.type==='short'?'textarea':'input');if(q.type==='short')input.rows=4;else input.type='text';input.className=q.type==='short'?'blank-answer short-answer':'blank-answer';input.maxLength=q.type==='short'?2000:300;input.setAttribute('aria-label',t('Answer to question {number}',{number:i+1}));input.autocomplete='off';input.value=testAnswers[q.id]||'';input.disabled=currentView?.flow?.lockedIds?.includes(q.id)||false;
      input.oninput=()=> { testAnswers[q.id]=input.value;if(input.value.trim())lastAnsweredQuestion=q.id;updateVersion++;saveDraft();clearTimeout(draftTimer);draftTimer=setTimeout(uploadDraft,400); };options.append(input);
    }
    (q.options||[]).forEach((o,j)=> {
      const label=document.createElement('label');label.className='tq-option';const radio=document.createElement('input');radio.type='radio';radio.name=q.id;radio.value=o.id;radio.checked=testAnswers[q.id]===o.id;radio.disabled=currentView?.flow?.lockedIds?.includes(q.id)||false;
      radio.onchange=()=> { testAnswers[q.id]=o.id;lastAnsweredQuestion=q.id; updateVersion++;saveDraft();clearTimeout(draftTimer);draftTimer=setTimeout(uploadDraft,400); };
      const letter=document.createElement('span');letter.className='tq-opt-letter';letter.textContent=String.fromCharCode(65+j);
      const text=document.createElement('span');text.className='tq-opt-text';text.textContent=o.text;label.append(radio,letter,text);appendQuestionImage(text,o.image);options.append(label);
    });card.append(options);if(currentView?.flow?.type==='free'&&currentView.flow.onlyOneAttempt&&!currentView.flow.lockedIds.includes(q.id)){const lock=document.createElement('button');lock.type='button';lock.className='question-commit';lock.textContent=t('Submit answer');lock.onclick=()=>commitQuestion(q.id,lock);card.append(lock);}els.testQuestions.append(card);
  });

}
async function commitQuestion(questionId,button){
 if(securityGuard.blocked())return;
 if(!testAnswers[questionId]?.trim()){message(t('Enter an answer before continuing'));return;}
 clearTimeout(draftTimer);button.disabled=true;const response=await emit('student:answer',{questionId,answer:testAnswers[questionId],revision,afterSave:draftInFlight?saveId:undefined});
 if(response.conflict)renderedTest=false;
 if(response.ok && !currentView?.result){revision=response.view.draftRevision;if(pending)remember();}
 if(response.view)showView(response.view);
 if(!response.ok && !response.conflict){message(response.error);button.disabled=false;}
}
function renderDeliveryControls(view){
 const flow=view.flow;if(!flow||flow.type==='free'){els.testSubmitBtn.hidden=false;return;}
 els.testSubmitBtn.hidden=!flow.readyToSubmit;
 const panel=document.createElement('div');panel.className='student-delivery-panel';
 const progress=document.createElement('p');progress.className='question-position';progress.textContent=t('Question {number} of {total}',{number:Math.min(flow.index+1,flow.total),total:flow.total});panel.append(progress);
 if(flow.immediateFeedback===true&&flow.feedback?.pending){const note=document.createElement('p');note.className='question-feedback';note.textContent=t('Grading your answer… Please wait.');panel.append(note);}else if(flow.immediateFeedback===true&&flow.feedback){const feedback=document.createElement('div');feedback.className='question-feedback '+(flow.feedback.isCorrect?'is-correct':'is-incorrect');const heading=document.createElement('strong');heading.textContent=t(flow.feedback.isCorrect?'Correct!':'Not quite.');const text=document.createElement('p');text.textContent=t('Correct answer:')+' '+flow.feedback.correct;feedback.append(heading,text);if(flow.feedback.points!=null){const points=document.createElement('p');points.textContent=flow.feedback.points+' / '+flow.feedback.maxPoints+' · '+(flow.feedback.explanation||'');feedback.append(points);}panel.append(feedback);}
 if(flow.readyToSubmit){const note=document.createElement('p');note.textContent=t('All questions are complete. Submit your quiz to see your score.');panel.append(note);}
 else if(flow.type==='teacher'&&flow.locked){const note=document.createElement('p');note.textContent=t('Answer submitted. Wait for your professor to open the next question.');panel.append(note);}
 else if(flow.questionId&&!flow.feedback?.pending){const next=document.createElement('button');next.type='button';next.className='join-btn';next.textContent=t(flow.locked?'Next question':'Submit answer & continue');next.onclick=async()=>{if(!flow.locked){await commitQuestion(flow.questionId,next);return;}next.disabled=true;const response=await emit('student:next-question',{questionId:flow.questionId});if(response.view)showView(response.view);if(!response.ok){message(response.error);next.disabled=false;}};panel.append(next);}
 els.testQuestions.append(panel);
}
let lastAnsweredQuestion=null;
async function uploadDraft() {
  if(!joined || (currentView?.failed||currentView?.reviewLocked) || currentView?.result || currentView?.phase!=='running' || currentView?.mode!=='test') return;
  if(recovering || !socket.connected || draftInFlight || submitting || savedVersion===updateVersion)return;
  draftInFlight=true;
  const version=updateVersion, connection=connectionVersion;
  saveId=newId();
  const res=await emit('student:draft',{compact:true,revision,saveId,answers:{...testAnswers},questionId:lastAnsweredQuestion});
  draftInFlight=false;
  if(currentView?.result||currentView?.terminal)return;
  if(connection!==connectionVersion || version<savedVersion)return;
  if(res.conflict){renderedTest=false;showView(res.view);return;}
  if(res.ok){
    revision=res.revision;
    savedVersion=version;
    if(version===updateVersion && !finalId)forgetDraft();
    else remember();
  }
  if(res.closed && res.view) showView(res.view);
  if(!res.ok && version===updateVersion) {
    if(res.timedOut && localSaved)message('Answers are saved on this device. Waiting to sync…','pending');
    else message(res.error);
  }
  else if(res.ok && version===updateVersion && !(currentView?.failed||currentView?.reviewLocked)) message('Answers saved on the server.','saved');
}
els.testSubmitBtn.onclick=()=> {
 if(securityGuard.blocked()||submitting||(currentView?.failed||currentView?.reviewLocked)||currentView?.result||currentView?.phase!=='running')return;
 const unanswered=currentView.test.questions.map((q,i)=>testAnswers[q.id]?.trim()?null:i+1).filter(n=>n!==null);
 $('submit-warning').textContent=unanswered.length?t(unanswered.length===1?'You have {count} unanswered question ({numbers}). Unanswered questions receive zero points. Submit anyway?':'You have {count} unanswered questions ({numbers}). Unanswered questions receive zero points. Submit anyway?',{count:unanswered.length,numbers:unanswered.join(', ')}):'';
 $('submit-status').textContent=socket.connected?'':t('Offline. Reconnect before submitting.');
 $('submit-dialog').showModal();
};
$('submit-review').onclick=()=> $('submit-dialog').close();
$('submit-dialog').oncancel=event=>{if(submitting)event.preventDefault();};
$('submit-confirm').onclick=async()=>{
 if(securityGuard.blocked()||submitting||(currentView?.failed||currentView?.reviewLocked)||currentView?.result||currentView?.phase!=='running')return;
 if(!socket.connected || els.testConnDot.classList.contains('offline')){$('submit-status').textContent=t('Offline. Reconnect before submitting.');return;}
 $('submit-review').disabled=true;
 $('submit-status').textContent=t('Submitting… Keep this page open until you receive a receipt.');
 submitting=true;els.testSubmitBtn.disabled=true;$('submit-confirm').disabled=true;clearTimeout(draftTimer);
 finalId ||= newId();
 remember();
 const payload={answers:{...testAnswers},requestId:finalId,revision,afterSave:draftInFlight?saveId:undefined};
 let res=await emit('student:submit',payload);
 if(res.timedOut && socket.connected && !currentView?.result) res=await emit('student:submit',payload);
 if(currentView?.result) res={ok:currentView.submissionRequestId===payload.requestId,view:currentView};
 submitting=false;els.testSubmitBtn.disabled=false;$('submit-confirm').disabled=false;
 $('submit-review').disabled=false;
 $('submit-status').textContent='';
 $('submit-dialog').close();
 if(res.conflict)renderedTest=false;
 if(res.view)showView(res.view);
 if(!res.ok && !res.conflict && !currentView?.result)message(res.timedOut?'Submission unconfirmed. Keep this page open and retry when connected.':res.error);
};
let timerSnapshot=null,extensionNoticeUntil=0,timerSyncing=false;
function updateTimer(){
 const running=currentView?.mode==='test'&&currentView?.phase==='running'&&!currentView?.result&&timerSnapshot?.deadlineAt;
 $('test-timer').hidden=!running;if(!running)return;
 const remaining=Math.max(0,Math.ceil((timerSnapshot.deadlineAt-(timerSnapshot.serverNow+performance.now()-timerSnapshot.receivedAt))/1000));
 $('time-left').textContent=remaining<=10?String(remaining):`${Math.floor(remaining/60)}:${String(remaining%60).padStart(2,'0')}`;$('test-timer').classList.toggle('critical',remaining<=10);
 if(performance.now()>extensionNoticeUntil)$('time-notice').textContent=remaining===0?t('Time is up. Submitting your saved answers…'):remaining<=10?t('Submitting automatically in {seconds} seconds.',{seconds:remaining}):remaining<=60?t('One minute or less remains.'):'';
 if(remaining===0){els.testQuestions.inert=true;els.testSubmitBtn.disabled=true;if(socket.connected&&!timerSyncing){timerSyncing=true;emit('student:sync',{}).then(r=>{timerSyncing=false;if(r.view)showView(r.view);});}}
 else{els.testQuestions.inert=!!(currentView?.failed||currentView?.reviewLocked)||securityGuard.blocked();els.testSubmitBtn.disabled=submitting||securityGuard.blocked();}
}
setInterval(updateTimer,250);
async function visibility() { if(!joined || currentView?.result || currentView?.phase==='removed' || currentView?.phase==='ended' || !socket.connected) return; const res=await emit('student:visibility',{visible:!document.hidden}); if(res.view)showView(res.view);if(!res.ok && !res.timedOut && !currentView?.terminal) message(res.error); }
document.addEventListener('visibilitychange',visibility);
window.addEventListener('pagehide',()=> { if(joined && !currentView?.result && currentView?.phase!=='removed' && currentView?.phase!=='ended') socket.emit('student:visibility',{visible:false},()=>{}); });
setInterval(visibility, 30000);
setInterval(uploadDraft, 3000);
if(!sessionId) { showJoinError('Scan your professor’s QR code to join.');els.form.querySelector('button').disabled=true; }
// --- Calculator ---

// expression is the string we evaluate. UI shows it as the top line.
// result is shown as the bottom line after '='.
// After '=', the next digit starts a fresh expression; the next operator
// continues from the last result.
let expression = '';
let lastResult = null;
let justEvaluated = false;

const OP_DISPLAY = { '+': '+', '-': '\u2212', '*': '\u00d7', '/': '\u00f7' };
const SAFE_RE = /^[\d+\-*/.()\s]+$/;

// Keep calculator work on this device through a locked-page reload.
try {
  const saved=JSON.parse(localStorage.getItem(calculatorKey)||'null');
  if(saved && typeof saved.expression==='string' && saved.expression.length<=10000 && (!saved.expression || SAFE_RE.test(saved.expression))) {
    expression=saved.expression;lastResult=typeof saved.lastResult==='string' && saved.lastResult.length<=300?saved.lastResult:null;justEvaluated=saved.justEvaluated===true;
  }
} catch {}
function render() {
  try{localStorage.setItem(calculatorKey,JSON.stringify({expression,lastResult,justEvaluated}));}catch{}
  const raw = expression || '0';
  // Pretty-print operators for the top display without changing the eval string.
  let shown = raw.replace(/[+\-*/]/g, (c) => OP_DISPLAY[c] || c);
  // After '=', append "=" to the expression line to echo the evaluated form.
  if (justEvaluated && expression) shown += ' =';
  els.expression.textContent = shown;
  els.result.classList.toggle('error', String(lastResult) === 'Error');
  if (lastResult !== null) {
    els.result.textContent = lastResult;
    els.result.classList.remove('placeholder');
  } else {
    // Placeholder: echo the in-progress expression numerically (or 0).
    els.result.textContent = '0';
    els.result.classList.add('placeholder');
    els.result.classList.remove('error');
  }
}

function appendNum(d) {
  if (justEvaluated) { expression = ''; lastResult = null; justEvaluated = false; }
  expression += d;
  render();
}

function appendDot() {
  if (justEvaluated) { expression = ''; lastResult = null; justEvaluated = false; }
  // Only one dot per current number token.
  const tail = expression.split(/[+\-*/()]/).pop() || '';
  if (tail.includes('.')) return;
  // If no digit yet in this number, prefix with 0 for readability.
  if (!/\d$/.test(expression)) expression += '0';
  expression += '.';
  render();
}

function appendOp(op) {
  if (justEvaluated && lastResult !== null && String(lastResult) !== 'Error') {
    expression = String(lastResult);
    lastResult = null;
    justEvaluated = false;
  }
  // Replace a trailing operator instead of stacking.
  if (/[+\-*/]$/.test(expression)) {
    expression = expression.slice(0, -1) + op;
  } else if (expression === '' && op !== '-') {
    // Don't let the expression start with +, *, /. A leading '-' is fine.
    return;
  } else {
    expression += op;
  }
  render();
}

function appendParen(which) {
  if (justEvaluated) { expression = ''; lastResult = null; justEvaluated = false; }
  if (which === '(') {
    // Insert implicit multiplication if a digit or ')' precedes.
    if (/[\d)]$/.test(expression)) expression += '*';
    expression += '(';
  } else {
    // Only close if there's an unmatched '(' and the previous char isn't an operator/'('.
    const opens = (expression.match(/\(/g) || []).length;
    const closes = (expression.match(/\)/g) || []).length;
    if (opens <= closes) return;
    if (/[+\-*/(]$/.test(expression) || expression === '') return;
    expression += ')';
  }
  render();
}

function backspace() {
  if (justEvaluated) { lastResult = null; justEvaluated = false; render(); return; }
  expression = expression.slice(0, -1);
  render();
}

function clearAll() {
  expression = '';
  lastResult = null;
  justEvaluated = false;
  render();
}

function evaluate() {
  if (!expression) return;
  if (!SAFE_RE.test(expression)) {
    lastResult = 'Error';
    justEvaluated = true;
    render();
    return;
  }
  // Auto-close any open parens for convenience.
  let toEval = expression;
  const opens = (toEval.match(/\(/g) || []).length;
  const closes = (toEval.match(/\)/g) || []).length;
  for (let i = 0; i < opens - closes; i++) toEval += ')';

  try {
    // Safe because SAFE_RE restricts characters to digits + operators + parens.
    // No identifiers, no property access, nothing else can pass.
    const value = Function('"use strict"; return (' + toEval + ')')();
    if (typeof value !== 'number' || !isFinite(value)) {
      lastResult = typeof value === 'number' ? String(value) : 'Error';
    } else {
      // Trim floating-point noise.
      lastResult = Number.isInteger(value) ? String(value) : String(Number(value.toFixed(10)));
    }
  } catch {
    lastResult = 'Error';
  }
  justEvaluated = true;
  render();
}

els.keys.addEventListener('click', (e) => {
  const btn = e.target.closest('button.key');
  if (!btn || (currentView?.failed||currentView?.reviewLocked) || currentView?.phase!=='running') return;
  const action = btn.dataset.action;
  switch (action) {
    case 'num':         appendNum(btn.dataset.value); break;
    case 'dot':         appendDot(); break;
    case 'op':          appendOp(btn.dataset.value); break;
    case 'paren-open':  appendParen('('); break;
    case 'paren-close': appendParen(')'); break;
    case 'backspace':   backspace(); break;
    case 'clear':       clearAll(); break;
    case 'equals':      evaluate(); break;
  }
});

// Basic keyboard support for desktop testing.
document.addEventListener('keydown', (e) => {
  if (els.calcSection.hidden || (currentView?.failed||currentView?.reviewLocked) || currentView?.phase!=='running') return;
  const k = e.key;
  if (/^[0-9]$/.test(k))         { appendNum(k); e.preventDefault(); return; }
  if (k === '.')                 { appendDot(); e.preventDefault(); return; }
  if ('+-*/'.includes(k))        { appendOp(k); e.preventDefault(); return; }
  if (k === '(' || k === ')')    { appendParen(k); e.preventDefault(); return; }
  if (k === 'Enter' || k === '=') { evaluate(); e.preventDefault(); return; }
  if (k === t('Backspace'))         { backspace(); e.preventDefault(); return; }
  if (k === 'Escape' || k === 'c' || k === 'C') { clearAll(); e.preventDefault(); return; }
});

render();
