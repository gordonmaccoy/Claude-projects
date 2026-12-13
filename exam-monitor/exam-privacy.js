'use strict';

// Never reflect arbitrary provider, database or parser messages to a client.
const examMessages = new Set([
  'Session not found','Invalid authentication','Invalid display link','Invalid resume token',
  'Invalid student session','Invalid student connection; resume this page','Student not found',
  'Session ended','Classroom is full','Student number must contain digits only (0–9)',
  'Student number and name are required (maximum 64 / 80 characters)',
  'Student number already joined. Resume on the original browser or ask your professor.',
  'Invalid answer option','Invalid answered question','Invalid answers','Invalid blank answer',
  'Invalid question','Invalid question position','Invalid progress state','Invalid security event',
  'Invalid visibility','Invalid submission ID','Invalid retry: answers changed',
  'Test is not running','Student already submitted','This answer has already been submitted',
  'Enter an answer before continuing','Submit this answer first','Answer is still grading',
  'Your professor controls the next question','Invalid short answer','Invalid student',
  'Student already completed','Invalid calculator session','Calculator is not running'
]);
function examError(error) {
  return examMessages.has(error?.message) ? error.message : 'Storage unavailable. Retry shortly.';
}
function allowOrigin(config, origin) {
  // Same-origin polling and native clients can omit Origin. Authentication is still required.
  if (origin === undefined || !config.origin) return true;
  try { return origin !== 'null' && new URL(config.origin).origin === origin; }
  catch { return false; }
}
function dropWatch(socket, watch) {
  if (!watch || socket.data.professor !== watch) return;
  socket.leave('professor:' + watch.sessionId);
  delete socket.data.professor;
  socket.emit('auth:expired');
}
async function refreshWatch(socket,store,verifyUser,now=Date.now()) {
  const watch=socket.data.professor;
  if (!watch || watch.checking) return;
  watch.checking=true;
  const timeout=setTimeout(()=>dropWatch(socket,watch),10000);
  try {
    const renew=now-watch.verifiedAt>=60000;
    const user=renew ? await verifyUser(watch.token) : watch.user;
    if (!user || user.id!==watch.user.id || await store.accountState(user.id)!=='active' ||
        (store.isAccountBanned && await store.isAccountBanned(user))) {
      dropWatch(socket,watch);
    } else if (renew) {
      watch.verifiedAt=now;
      watch.user=user;
    }
  } catch {
    dropWatch(socket,watch);
  } finally {
    clearTimeout(timeout);
    watch.checking=false;
  }
}
module.exports={allowOrigin,examError,refreshWatch};
