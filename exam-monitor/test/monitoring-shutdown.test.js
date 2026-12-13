const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createApp}=require('../server');

test('shutdown drains monitoring and prevents another sweep before closing storage',async()=>{
  let reads=0,closed=false;
  const pending=Promise.withResolvers();
  const store={activeSessions(){ reads++; return pending.promise; }};
  const app=createApp({store,verifyUser:async()=>null,sweepInterval:0});
  const first=app.tick();
  assert.equal(app.tick(),first);
  const closing=app.close().then(()=>{closed=true});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(closed,false);
  pending.resolve([]);
  await closing;
  await app.tick();
  assert.equal(reads,1);
});
