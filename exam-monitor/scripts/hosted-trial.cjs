const {execFile}=require('node:child_process');
const fs=require('node:fs');
const run=require('node:util').promisify(execFile);
const log=x=>console.log('EXAMTRIAL '+JSON.stringify(x));
const memory=key=>Number(fs.readFileSync('/sys/fs/cgroup/memory.'+key,'utf8').trim());
module.exports=async (pool,io)=>{
 const e=process.env;
 require('../development-database').developmentDatabase(e);
 const limit=memory('max');
 log({limit,usage:memory('current'),cpu:fs.readFileSync('/sys/fs/cgroup/cpu.max','utf8').trim()});
 if(!Number.isFinite(limit))return;
 const client=await pool.connect();
 try{
  if(!(await client.query('select pg_try_advisory_lock(175826340) as ok')).rows[0].ok)return;
  for(const rooms of [1,5,5,5,15,25,50,75,100,150,150,150,150,150]){
   const before=memory('current');
   if(limit-before<(380+rooms*9)*1048576){log({rooms,stop:'memory',before});break}
   const state=(await client.query(`SELECT count(*) AS running,
    count(*) FILTER (WHERE coalesce((data->>'startedAt')::bigint,$1::bigint)>=$1::bigint
      OR (data->>'deadlineAt')::bigint >= $2::bigint) AS recent
    FROM public.onscreen_v2_sessions WHERE data->>'phase'='running' AND data->>'deletedAt' IS NULL`,
    [Date.now()-86400000,Date.now()])).rows[0];
   log({...state,connected:io.engine.clientsCount});
   if(Number(state.recent)||io.engine.clientsCount){log({stop:'active exam'});break}
   const schema='verification_'+require('node:crypto').randomBytes(12).toString('hex');
   await client.query('CREATE SCHEMA '+schema);
   let watchdog;
   try{
    const controller=new AbortController();
    let peak=before;
    watchdog=setInterval(()=>{
     peak=Math.max(peak,memory('current'));
     if(peak>limit*.83||io.engine.clientsCount)controller.abort();
    },500);
    const env={EXAMIO_FIXTURE_SCHEMA:schema,EXAMIO_DEV_DATABASE_URL:e.EXAMIO_DEV_DATABASE_URL,DATABASE_URL:e.DATABASE_URL,SUPABASE_URL:e.SUPABASE_URL,PATH:e.PATH};
    log({rooms,state:'starting'});
    const {stdout}=await run(process.execPath,['scripts/check-classrooms.cjs','6',String(rooms),'--postgres','--split'],{env,timeout:120000,signal:controller.signal});
    const rows=stdout.split('\n').filter(x=>x.startsWith('{"name"')).map(x=>JSON.parse(x));
    const get=name=>rows.find(x=>x.name===name);
    const saves=rows.filter(x=>x.name.startsWith('save-'));
    const worst=saves.sort((a,b)=>b.ms[1]-a.ms[1])[0];
    const views=get('final-views');
    const observer=Math.max(views.teacher[1],views.display[1]);
    const final=get('submit').ms;
    const resume=get('resume').ms;
    const errors=get('transport').connectErrors;
    const verified=stdout.includes('verified '+rooms*20+' receipts across '+rooms+' rooms,');
    const pass=verified&&saves.length===6&&worst.ms[1]<500&&final[2]<2000&&observer<2000&&resume[1]<10000&&!errors;
    log({rooms,verified,pass,errors,peak,join:get('join').ms,start:get('start').ms,worst,final,resume,observer});
    log({rooms,saves:saves.map(s=>[s.ms[1],s.slow])});
    if(!pass)break;
   }catch(error){
    const frames=[...(error.stderr||'').matchAll(/([a-zA-Z0-9_-]+\.c?js:\d+:\d+)/g)].slice(0,5).map(m=>m[1]);
    log({rooms,stop:error.name,code:error.code,frames,stage:error.stdout?.split('\n').filter(x=>x.startsWith('{"name"')).length});
    break;
   }finally{
    clearInterval(watchdog);
    await client.query('DROP SCHEMA '+schema+' CASCADE');
    log({rooms,clean:true});
   }
  }
 }finally{client.release(true)}
 log({done:true});
};
