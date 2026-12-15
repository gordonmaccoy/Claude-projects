function monitoringIncidents(events){
  const rows=[];
  let pending;
  for(const event of events){
    const {type,at}=event;
    if(type==='focus-returned' && pending){
      pending.duration=Math.max(0,at-pending.at);
      pending=null;
      continue;
    }
    if(!['visible','hidden','fullscreen-entered','fullscreen-unavailable','fullscreen-exit'].includes(type))pending=null;
    const level=['hidden','page-exit','fail'].includes(type)?2:['focus-lost','fullscreen-exit'].includes(type)?1:0;
    const row={...event,level};
    rows.push(row);
    if(type==='focus-lost')pending=row;
  }
  return rows;
}
if(typeof module!=='undefined')module.exports=monitoringIncidents;
