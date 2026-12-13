// Run from exam-monitor. This driver only starts the loopback synthetic fixture.
const {spawn}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {createInterface}=require('node:readline');
const dir=path.resolve('output','phase4',new Date().toISOString().replace(/[:.]/g,'-'));
fs.mkdirSync(dir,{recursive:true});
const log=(file,row)=>fs.appendFileSync(path.join(dir,file+'.jsonl'),JSON.stringify({at:new Date().toISOString(),...row})+'\n');
const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>/^(path|systemroot|windir|temp|tmp|userprofile|localappdata|appdata|comspec|pathext|username|systemdrive|programfiles)$/i.test(key)));
async function run(label,rooms,rounds,soak=false){
 const space=fs.statfsSync(os.tmpdir());
 if(space.bavail*space.bsize<5e9 || os.freemem()<1.5e9)throw Error('insufficient local resources');
 log('runs',{label,rooms,rounds,state:'started'});
 const child=spawn(process.execPath,['scripts/check-classrooms.cjs',String(rounds),String(rooms),'--postgres',...(soak?['--soak']:[])],
  {windowsHide:true,env,stdio:['ignore','pipe','pipe']});
 let verified=false,errors=0,saves=0,worstDraft=0,submit,views,resume,peak=0,previous=0,gap=0;
 const finished=new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',resolve)});
 createInterface({input:child.stderr}).on('line',line=>{
  errors++;
  if(errors<=5)log(label,{error:line.slice(0,160)});
 });
 for await(const line of createInterface({input:child.stdout})){
  if(line.startsWith('verified '+rooms*20+' receipts across '+rooms+' rooms,'))verified=true;
  if(!line.startsWith('{'))continue;
  const row=JSON.parse(line);
  log(label,row);
  peak=Math.max(peak,row.rss||0);
  if(row.name.startsWith('save-')){
   saves++;worstDraft=Math.max(worstDraft,row.ms[1]);
   const now=Date.now();if(previous)gap=Math.max(gap,now-previous);previous=now;
  }
  if(row.name==='resume')resume=row.ms[1];
  if(row.name==='submit')submit=row.ms[2];
  if(row.name==='final-views')views=Math.max(row.teacher[1],row.display[1]);
 }
 const code=await finished;
 const integrity=code===0 && verified && saves===rounds && !errors;
 const timing=worstDraft<500 && submit<2000 && views<2000 && resume<10000 && gap<(soak?60000:15000);
 log('runs',{label,state:'finished',code,errors,verified,saves,worstDraft,submit,views,resume,peak,gap,integrity,timing});
 if(!integrity)throw Error('Rehearsal failed in '+label);
 return timing;
}
(async()=>{
 if(process.argv.includes('--endurance-only')){
  await run('endurance-300',15,960,true);
  log('runs',{state:'complete'});
  return;
 }
 for(const rooms of [15,25,75])await run('baseline-'+rooms*20,rooms,5);
 let passes=0;
 for(let i=1;i<=5;i++){
  if(await run('target-'+i,150,5))passes++;
  else if(i>=2)break;
 }
 // A stress observation cannot qualify a release. Stop escalation on any integrity failure.
 await run('stress-5000',250,5);
 log('runs',{state:'target-summary',passes});
 await run('endurance-300',15,960,true);
 log('runs',{state:'complete'});
})().catch(err=>{log('runs',{state:'stopped',reason:err.message.slice(0,150)});process.exitCode=1});
