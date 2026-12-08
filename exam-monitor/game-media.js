const multer=require('multer');
const MAX_BYTES=25*1024*1024;
function identify(bytes){
 const text=(start,end)=>bytes.toString('ascii',start,end);
 if(bytes.length<12)return null;
 if(bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return ['image','image/png'];
 if(bytes[0]===255&&bytes[1]===216&&bytes[2]===255)return ['image','image/jpeg'];
 if(text(0,4)==='RIFF'&&text(8,12)==='WEBP')return ['image','image/webp'];
 if(text(0,4)==='RIFF'&&text(8,12)==='WAVE')return ['audio','audio/wav'];
 if(text(0,3)==='ID3'||(bytes[0]===255&&(bytes[1]&224)===224))return ['audio','audio/mpeg'];
 if(text(4,8)==='ftyp')return text(8,12).trim()==='M4A'?['audio','audio/mp4']:['video','video/mp4'];
 if(bytes.subarray(0,4).equals(Buffer.from([26,69,223,163])))return ['video','video/webm'];
 return null;
}
function mountGameMedia(api,publicApi,store){
 const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:MAX_BYTES,files:1,fields:0}}).single('file');
 api.post('/game-media',(req,res,next)=>upload(req,res,async error=>{
  if(error)return res.status(400).json({error:error.code==='LIMIT_FILE_SIZE'?'Choose a file up to 25 MB.':'Choose one image, audio, or video file.'});
  const detected=req.file&&identify(req.file.buffer);
  if(!detected)return res.status(400).json({error:'Use PNG, JPEG, WebP, MP3, WAV, M4A, MP4, or WebM.'});
  try{res.json(await store.saveGameMedia(req.user.id,{type:detected[0],mime:detected[1],name:req.file.originalname.replace(/[\x00-\x1f\x7f]/g,'').slice(0,150),bytes:req.file.buffer}));}
  catch(e){if(e.status===400)return res.status(400).json({error:e.message});next(e);}
 }));
 // An unguessable media URL allows native audio/video seeking without exposing account credentials.
 publicApi.get('/media/:asset',async(req,res,next)=>{
  try{
   const asset=await store.getGameMedia(req.params.asset);if(!asset)return res.sendStatus(404);
   const bytes=Buffer.from(asset.bytes),size=bytes.length;
   res.set({'Content-Type':asset.mime,'X-Content-Type-Options':'nosniff','Accept-Ranges':'bytes','Cache-Control':'private, max-age=3600'});
   if(req.headers.range){
    const match=/^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    let start,end;
    if(match&&(match[1]||match[2])){
     start=match[1]?Number(match[1]):Math.max(0,size-Number(match[2]));
     end=match[1]&&match[2]?Math.min(Number(match[2]),size-1):size-1;
    }
    if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start>end||start>=size){res.set('Content-Range','bytes */'+size);return res.sendStatus(416);}
    res.status(206).set('Content-Range',`bytes ${start}-${end}/${size}`).send(bytes.subarray(start,end+1));
   }else res.send(bytes);
  }catch(e){next(e);}
 });
}
module.exports={mountGameMedia,identify,MAX_BYTES};
