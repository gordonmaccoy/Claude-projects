const {t}=window.examioLanguage;
const socket=io();const $=id=>document.getElementById(id);
function applyClassTheme(value){const theme=value==='dark'?'dark':'light';document.documentElement.dataset.theme=theme;try{localStorage.setItem('exam-monitor-theme',theme);}catch{}$('class-theme-toggle').setAttribute('aria-pressed',String(theme==='dark'));}
try{applyClassTheme(localStorage.getItem('exam-monitor-theme'));}catch{applyClassTheme('light');}
$('class-theme-toggle').onclick=()=>applyClassTheme(document.documentElement.dataset.theme==='dark'?'light':'dark');
const [sessionId,token,windowGroup]=location.hash.slice(1).split('/');
let liveActivity=true,lastView=null;
try{liveActivity=localStorage.getItem('examio-display-live-'+sessionId)!=='off';}catch{}
$('class-live-activity').checked=liveActivity;
$('class-live-activity').onchange=()=>{liveActivity=$('class-live-activity').checked;try{localStorage.setItem('examio-display-live-'+sessionId,liveActivity?'on':'off');}catch{}if(lastView)render(lastView);};
// Reusing a window can change only its fragment, which does not reload scripts.
// Reconnect with the new session capability instead of keeping the old socket.
window.addEventListener('hashchange',()=>location.reload());
let displayReady = false;
try {
  const channel = new BroadcastChannel(`onscreen-display-${windowGroup || sessionId}`);
  channel.onmessage = event => {
    if(displayReady && event.data?.type === 'focus-display') {
      window.focus();
      channel.postMessage({ type:'display-present', requestId:event.data.requestId });
      if(event.data.sessionId !== sessionId && typeof event.data.displayUrl === 'string') {
        const next=new URL(event.data.displayUrl,location.origin);
        if(next.origin === location.origin && next.pathname === '/classroom.html') location.replace(next.href);
      }
    }
  };
} catch {}
let pending=false;
const quizSteps={waiting:['start','Start Quiz'],running:['pause','Pause Quiz'],paused:['resume','Resume Quiz']};
function renderControls(){
  const step=quizSteps[lastView?.phase];
  $('quiz-controls').hidden=!step || lastView?.calculator || !window.opener || window.opener.closed || !windowGroup;
  if(!step)return;
  $('quiz-toggle').textContent=t(step[1]);
  $('quiz-end').textContent=t('End Quiz');
  $('quiz-toggle').disabled=$('quiz-end').disabled=pending || !displayReady;
}
function control(verb){
  if(pending || !displayReady || !verb || $('quiz-controls').hidden)return;
  const phase=lastView.phase;
  if(verb==='end'&&!confirm(t('End this quiz for everyone? This cannot be undone.')))return;
  pending=true;renderControls();
  const channel=new MessageChannel();
  const timeout=setTimeout(()=>finish(false),12000);
  function finish(ok){
    clearTimeout(timeout);channel.port1.close();
    pending=false;renderControls();
    if(displayReady)$('connection').textContent=ok?'':t('Check the quiz in the professor workspace.');
  }
  channel.port1.onmessage=e=>finish(e.data===true);
  try{window.opener.postMessage({type:'quiz-control',sessionId,phase,verb},location.origin,[channel.port2]);}
  catch{finish(false);}
}
$('quiz-toggle').onclick=()=>control(quizSteps[lastView?.phase]?.[0]);
$('quiz-end').onclick=()=>control('end');
let timer,displayLanguage=null;
function renderTimer() {
  $('class-timer').hidden=!timer;
  if(!timer)return;
  const seconds=Math.max(0,Math.ceil(timer.remainingMs!=null?timer.remainingMs/1000:(timer.deadline-timer.serverNow-performance.now()+timer.received)/1000));
  $('class-time').textContent=Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
}
setInterval(renderTimer,250);
function render(view) {
  lastView=view;
  if(['en','ko'].includes(view.language)&&displayLanguage!==view.language){window.examioLanguage.apply(view.language);displayLanguage=view.language;}
  $('class-pause').hidden=view.phase!=='paused';
  $('class-room-banner').hidden=!view.roomName;
  $('class-room-name').textContent=view.roomName||'';
  timer=view.phase==='paused'&&view.remainingMs!=null?{remainingMs:view.remainingMs}:view.phase==='running'&&view.deadlineAt?{deadline:view.deadlineAt,serverNow:view.serverNow,received:performance.now()}:null;
  renderControls();renderTimer();
  $('title').textContent=view.calculator?t('Classroom calculator'):view.title;
  $('phase').textContent=view.phase==='paused'?t('Test paused'):view.phase==='waiting'?t('Scan to join · Waiting for your professor to start'):view.phase==='ended'?t('Session ended'):t('Session in progress');
  const submitted=s=>s.submitted===true||['submitted','completed'].includes(s.status);
  $('count').textContent=liveActivity?t('{joined} joined · {active} active · {completed} completed',{joined:view.students.length,active:view.students.filter(s=>s.status==='green').length,completed:view.students.filter(s=>s.status==='completed').length}):t('{joined} joined · {connected} connected · {submitted} submitted',{joined:view.students.length,connected:view.students.filter(s=>!submitted(s)).length,submitted:view.students.filter(submitted).length});
  $('students').replaceChildren(...view.students.map(s=> {const state=liveActivity?s.status:submitted(s)?'submitted':'connected';const tile=document.createElement('div');tile.className=`student ${['submitted','completed'].includes(state)?'submitted':state==='failed'?'red failed':state==='red'?'red':''}`;const dot=document.createElement('span');dot.className='dot';const name=document.createElement('span');name.className='student-name';name.textContent=s.name;tile.append(dot,name);if(liveActivity&&state==='green'&&s.fullscreen===true){const badge=document.createElement('small');badge.className='student-fullscreen';badge.textContent=t('Full Screen');tile.append(badge);}if(!liveActivity||['failed','submitted','completed'].includes(state)){const status=document.createElement('small');status.textContent=!liveActivity?t(state==='submitted'?'Submitted':'Connected'):state==='failed'?t('FAIL'):state==='completed'?t('Completed and closed'):t('Test Submitted');tile.append(status);}return tile;}));
}
socket.on('connect',()=> {
  if(!sessionId||!token) return $('connection').textContent=t('Launch a session from the professor workspace to open this display.');
  socket.timeout(10000).emit('display:watch',{sessionId,token},(err,res)=> {
    if(err||!res.ok) return $('connection').textContent=(res?.error&&t(res.error))||t('Connection interrupted. Reconnecting…');
    displayReady=true;$('connection').textContent='';$('qr').src=res.qrDataUrl;$('qr-toggle').hidden=false;render(res.view);
  });
});
socket.on('display:update',render);socket.on('disconnect',()=> { displayReady=false;renderControls(); $('connection').textContent=t('Connection interrupted. Reconnecting…');if(liveActivity)document.querySelectorAll('.student:not(.submitted)').forEach(el=>el.classList.add('red')); });
$('qr-toggle').onclick=()=> { const expanded=$('qr-toggle').classList.toggle('expanded');$('qr-toggle').setAttribute('aria-expanded',String(expanded));$('qr-toggle').setAttribute('aria-label',expanded?t('Minimize join QR code'):t('Expand join QR code'));$('qr-toggle').querySelector('span').textContent=expanded?t('Click to minimize'):t('Click to enlarge'); };
document.addEventListener('keydown',e=> {if(e.key==='Escape'&&$('qr-toggle').classList.contains('expanded')) $('qr-toggle').click();});
