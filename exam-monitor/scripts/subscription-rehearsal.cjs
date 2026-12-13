// Synthetic commercial rehearsal only. No HTTP callbacks, charges or account writes.
const assert=require('node:assert/strict');
const day=86400000;
function simulate({owner,order,plan,amount,currency,periodEnd},events,now){
  assert(['pro','institution'].includes(plan));
  assert(Number.isSafeInteger(amount)&&amount>0);
  assert(Number.isSafeInteger(periodEnd)&&Number.isSafeInteger(now));
  const seen=new Map(),versions=new Set();
  for(const e of events){
    assert(e.owner===owner&&e.order===order&&e.currency===currency&&e.amount===amount,'Order mismatch');
    assert(Number.isSafeInteger(e.version)&&e.version>0&&e.id,'Invalid event');
    if(seen.has(e.id)){assert.deepEqual(seen.get(e.id),e);continue;}
    assert(!versions.has(e.version),'Conflicting version');
    versions.add(e.version);seen.set(e.id,e);
  }
  let paid=false,refunded=false,renew=true;
  for(const e of [...seen.values()].sort((a,b)=>a.version-b.version)){
    switch(e.type){
      case 'invoice-issued':case 'pending':break;
      case 'paid':paid=true;break;
      case 'cancel-at-end':renew=false;break;
      case 'refund':refunded=true;renew=false;break;
      default:throw Error('Unsupported event');
    }
  }
  const active=paid&&!refunded&&now<periodEnd;
  return {plan:active?plan:'free',renew:active&&renew,settled:paid&&!refunded?amount:0,events:seen.size};
}
if(require.main===module){
  for(const plan of ['pro','institution']){
    const order={owner:'synthetic',order:'sample-'+plan,plan,currency:'KRW',amount:11000,periodEnd:30*day};
    const event=(type,version)=>({...order,type,id:'evt-'+version,version});
    const invoice=event('invoice-issued',1),paid=event('paid',2),cancel=event('cancel-at-end',3),refund=event('refund',4);
    const check=(events,at=day)=>simulate(order,events,at);
    assert.equal(check([invoice]).plan,'free');
    assert.equal(check([paid,paid,invoice]).events,2);
    assert.equal(check([paid,paid]).settled,11000);
    assert.equal(check([paid,cancel]).plan,plan);
    assert.equal(check([cancel,paid]).renew,false);
    assert.equal(check([paid],30*day).plan,'free');
    assert.deepEqual(check([refund,paid,refund]),{plan:'free',renew:false,settled:0,events:2});
    for(const mismatch of [{owner:'other'},{amount:1},{currency:'USD'},{order:'wrong'}])
      assert.throws(()=>check([{...paid,...mismatch}]),/Order mismatch/);
    assert.throws(()=>check([paid,{...paid,type:'refund'}]));
    console.log(plan,'synthetic order lifecycle passed');
  }
}
module.exports={simulate};
