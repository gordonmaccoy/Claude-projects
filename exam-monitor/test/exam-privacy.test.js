const test=require('node:test');
const assert=require('node:assert/strict');
const {allowOrigin,examError,refreshWatch}=require('../exam-privacy');
const {createApp}=require('../server');
const active={accountState:async()=> 'active'};
const original={id:'test-owner'};
function fixture(){
  const events=[];
  const socket={data:{professor:{sessionId:'demo',user:original,verifiedAt:0}},
    leave:room=>events.push(room),emit:event=>events.push(event)};
  return {socket,events};
}
test('private dashboard renewal keeps the original identity',async()=>{
  const {socket,events}=fixture();
  await refreshWatch(socket,active,async()=>original,60001);
  assert.equal(socket.data.professor.verifiedAt,60001);
  assert.deepEqual(events,[]);
});
test('identity changes, bans, inactive accounts and unavailable checks end the private watch',async()=>{
  for(const [store,user] of [[active,null],[active,{id:'different'}],
    [{...active,isAccountBanned:async()=>true},original],
    [{accountState:async()=> 'inactive'},original],
    [{accountState:async()=>{throw Error('offline')}},original]]){
    const {socket,events}=fixture();
    await refreshWatch(socket,store,async()=>user,60001);
    assert.equal(socket.data.professor,undefined);
    assert.deepEqual(events,['professor:demo','auth:expired']);
  }
});
test('a delayed identity check cannot end a replacement watch',async()=>{
  const {socket,events}=fixture();
  const next={sessionId:'other'};
  const work=refreshWatch(socket,active,async()=>null,60001);
  socket.data.professor=next;
  await work;
  assert.equal(socket.data.professor,next);
  assert.deepEqual(events,[]);
});
test('only approved exam messages are displayed',()=>{
  assert.equal(examError(Error('Invalid answers')),'Invalid answers');
  assert.equal(examError(Error('Invalid provider detail: synthetic name')),'Storage unavailable. Retry shortly.');
});
test('configured browser origin is exact and native requests are supported',()=>{
  const config={origin:'https://class.example/'};
  assert.ok(allowOrigin(config,'https://class.example'));
  assert.ok(allowOrigin(config,undefined));
  assert.equal(allowOrigin(config,'null'),false);
  assert.equal(allowOrigin(config,'https://other.example'),false);
});
test('student page retains first-party framing and private cache policy',async()=>{
  const app=createApp({store:{},config:{origin:'https://class.example'},verifyUser:async()=>null,sweepInterval:0});
  try{
    await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
    const base='http://127.0.0.1:'+app.server.address().port;
    const page=await fetch(base+'/student.html');
    assert.equal(page.status,200);
    assert.match(page.headers.get('content-security-policy'),/frame-ancestors 'self'/);
    assert.equal(page.headers.get('cache-control'),'no-store');
    const denied=await fetch(base+'/api/rooms/resolve',{method:'POST',headers:{Origin:'https://other.example'}});
    assert.equal(denied.status,403);
  } finally {await app.close()}
});
