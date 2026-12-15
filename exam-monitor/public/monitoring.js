// Build a display timeline only. Never merge or edit the evidence stored on the server.
function monitoringIncidents(events){
  const rows=[],open=new Map();
  const returns={'focus-returned':'focus-lost',visible:'hidden',reconnected:'disconnected'};
  for(const event of events){
    const {type,at}=event,start=returns[type];
    if(start && open.has(start)){
      open.get(start).duration=Math.max(0,at-open.get(start).at);
      open.delete(start);
      continue;
    }
    if(['override','fail','lock-attempt','unlock-attempt','time-expired'].includes(type))open.delete('focus-lost');
    const level=['hidden','page-exit','fail'].includes(type)?2:['focus-lost','fullscreen-exit'].includes(type)?1:0;
    const row={...event,level};
    if(['focus-lost','hidden','disconnected'].includes(type))open.set(type,row);
    rows.push(row);
  }
  const groups=[];
  for(const row of rows){
    const last=groups.at(-1);
    if(row.level && last?.type===row.type && row.type!=='fail' && row.at-last.at<=5000 &&
       (row.type==='fullscreen-exit'||(row.duration!=null && last.duration!=null))){
      last.count=(last.count||1)+1;
      if(row.duration!=null)last.duration+=row.duration;
    }else groups.push(row);
  }
  return groups;
}
function monitoringState(student){
  const level=(student.events||[]).slice(student.reviewedCount||0).reduce((n,e)=>
    Math.max(n,['hidden','page-exit','fail'].includes(e.type)?2:['focus-lost','fullscreen-exit'].includes(e.type)?1:0),0);
  const disconnected=!!student.disconnectedAt&&!student.result;
  const locked=student.reviewLocked||(student.failed&&!student.result);
  return {level,disconnected,locked,attention:!!(level||locked||disconnected)};
}
function monitoringDuration(ms){
  if(ms<1000)return ms?'<1s':'0s';
  const seconds=Math.floor(ms/1000);
  return (seconds>=60?Math.floor(seconds/60)+'m ':'')+(seconds%60)+'s';
}
if(typeof module!=='undefined')module.exports=Object.assign(monitoringIncidents,{monitoringState,monitoringDuration});
