(function(root){
 'use strict';
 function validate(value){
  if(value===undefined)return undefined;
  if(!value||Array.isArray(value)||typeof value!=='object'||!Number.isFinite(value.start)||value.start<0||value.start>Number.MAX_SAFE_INTEGER||!(value.end===null||(Number.isFinite(value.end)&&value.end>value.start&&value.end<=Number.MAX_SAFE_INTEGER)))throw Error('Trim requires a non-negative start time and an end time after the start.');
  return {start:value.start,end:value.end};
 }
 function parseTime(text){
  text=String(text).trim();if(!/^\d+(?::\d{1,2}){0,2}(?:\.\d{1,3})?$/.test(text))return null;
  const parts=text.split(':').map(Number);if(parts.slice(1).some(n=>n>=60))return null;
  const seconds=parts.reduce((sum,n)=>sum*60+n,0);return Number.isFinite(seconds)?seconds:null;
 }
 function formatTime(seconds){
  const ms=Math.round(Math.max(0,seconds)*1000),minutes=Math.floor(ms/60000),rest=((ms%60000)/1000).toFixed(3).replace(/\.?0+$/,'');
  return minutes+':'+(ms%60000<10000?'0':'')+(rest||'0');
 }
 function bounds(value,duration){
  const limit=Number.isFinite(duration)&&duration>0?duration:Infinity;
  const start=Math.min(value?.start||0,Math.max(0,limit-0.001));
  return {start,end:Math.min(value?.end??limit,limit)};
 }
 function bind(player,value){
  let clip=validate(value),timer;
  function clear(){clearTimeout(timer);timer=null;}
  function range(){return bounds(clip,player.duration);}
  function seek(time){if(Math.abs(player.currentTime-time)>0.001)player.currentTime=time;}
  function stop(end){clear();player.pause();seek(end);}
  function watch(){
   clear();if(player.paused||player.ended)return;
   if(!player.isConnected){player.pause();return;}
   const {start,end}=range();
   if(player.currentTime<start)seek(start);
   if(player.currentTime>=end){stop(end);return;}
   if(Number.isFinite(end))timer=setTimeout(watch,Math.max(1,Math.min(2147483647,(end-player.currentTime)/Math.max(0.1,player.playbackRate)*1000)));
  }
  function constrain(){const {start,end}=range();if(player.currentTime<start)seek(start);else if(player.currentTime>end)stop(end);watch();}
  function play(){const {start,end}=range();if(player.currentTime<start||player.currentTime>=end)seek(start);watch();}
  function metadata(){constrain();}
  const listeners={loadedmetadata:metadata,durationchange:metadata,play,timeupdate:watch,seeking:constrain,seeked:watch,ratechange:watch,pause:clear,ended:clear};
  for(const [event,fn]of Object.entries(listeners))player.addEventListener(event,fn);
  if(player.readyState>=1)metadata();
  const controller={
   replay(){const {start}=range();player.currentTime=start;return player.play().catch(()=>{});},
   update(next){clip=validate(next);player.pause();if(player.readyState>=1)seek(range().start);},
   dispose(){clear();for(const [event,fn]of Object.entries(listeners))player.removeEventListener(event,fn);}
  };
  player.trimController=controller;return controller;
 }
 const api={validate,parseTime,formatTime,bounds,bind};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.GameMediaTrim=api;
})(globalThis);
