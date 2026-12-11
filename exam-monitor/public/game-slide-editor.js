(function(root){
 'use strict';
 function duplicate(question){
  const copy=structuredClone(question),correct=copy.options.findIndex(o=>o.id===copy.correctOptionId);
  copy.id=crypto.randomUUID();copy.options.forEach(o=>{const old=o.id;o.id=crypto.randomUUID();if(copy.presentation?.boxes?.['answer:'+old]){copy.presentation.boxes['answer:'+o.id]=copy.presentation.boxes['answer:'+old];delete copy.presentation.boxes['answer:'+old];}});
  copy.correctOptionId=copy.options[correct]?.id||'';return copy;
 }
 function mediaError(media){
  if(!['image','audio','video','youtube'].includes(media.type)||typeof media.url!=='string')return 'Choose a supported media type and URL.';
  try{const trim=(typeof module!=='undefined'&&module.exports?require('./game-media-trim'):GameMediaTrim).validate(media.trim);if(trim&&!['audio','video'].includes(media.type))return 'Trim is only available for audio and video.';}catch(error){return error.message;}
  const value=media.url.trim();
  if(media.type!=='youtube'&&/^\/game-api\/media\/[a-f0-9]{64}$/.test(value))return '';
  if(media.type==='image'&&value.startsWith('data:'))return value.length<=180000&&/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)?'':'Invalid embedded media image.';
  let url;try{url=new URL(value);if(value.length>2048||url.protocol!=='https:'||url.username||url.password)throw Error();}catch{return 'Enter a public HTTPS media URL (up to 2,048 characters).';}
  if(media.type==='youtube'){let id;if(['youtube.com','www.youtube.com','m.youtube.com'].includes(url.hostname))id=url.pathname==='/watch'?url.searchParams.get('v'):url.pathname.startsWith('/embed/')?url.pathname.slice(7):null;else if(url.hostname==='youtu.be')id=url.pathname.slice(1);if(!/^[A-Za-z0-9_-]{11}$/.test(id||''))return 'Enter a valid YouTube video URL.';}
  return '';
 }
 function validate(questions){
  for(let index=0;index<questions.length;index++){
   const q=questions[index];let message='';
   if(!q.text?.trim())message='Enter the question.';
   else if(q.text.length>1000)message='Keep the question within 1,000 characters.';
   else if(q.options.length<2||q.options.length>5)message='Use 2–5 answer choices.';
   else if(q.options.some(o=>!o.text?.trim()||o.text.length>500))message='Enter each answer (up to 500 characters).';
   else if(q.answerKeyConflict||!q.options.some(o=>o.id===q.correctOptionId))message='Choose a correct answer';
   else if(!Number.isInteger(q.durationSeconds??20)||(q.durationSeconds??20)<5||(q.durationSeconds??20)>240)message='Set the timer between 5 and 240 seconds.';
   else if((q.answerExplanation||'').length>1000)message='Keep the explanation within 1,000 characters.';
   else if(q.media)message=mediaError(q.media);
   if(message)return {index,message};
  }
  return null;
 }
 function history(limit=60){
  let entries=[],cursor=-1,lastGroup=null,lastTime=0;
  return {
   record(draft,selected,group=null,now=Date.now()){
    const value=JSON.stringify(draft),current=entries[cursor];
    if(current?.value===value){current.selected=selected;return;}
    entries.splice(cursor+1);
    if(group&&group===lastGroup&&now-lastTime<700&&cursor>0)entries[cursor]={value,selected};
    else {entries.push({value,selected});cursor++;}
    lastGroup=group;lastTime=now;
    while(entries.length>limit||(entries.length>2&&entries.reduce((sum,e)=>sum+e.value.length,0)>24000000)){entries.shift();cursor--;}
   },
   undo(){if(cursor<=0)return null;lastGroup=null;return {...entries[--cursor],draft:JSON.parse(entries[cursor].value)};},
   redo(){if(cursor>=entries.length-1)return null;lastGroup=null;return {...entries[++cursor],draft:JSON.parse(entries[cursor].value)};},
   get canUndo(){return cursor>0;},get canRedo(){return cursor<entries.length-1;},
   reset(){entries=[];cursor=-1;lastGroup=null;lastTime=0;}
  };
 }
 function mount({getDraft,newQuestion,status,uploadMedia}){
  const $=id=>document.getElementById(id),make=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
  const btn=(text,fn,cls)=>{const b=make('button',text,cls);b.type='button';b.onclick=fn;return b;};
  const label=(text,input)=>{const l=make('label',text);l.append(input);return l;};
  let selected=0,dragged=null,selectedBox='prompt',mediaEditing=false;const pendingImages=new Map(),timeline=history();
  function checkpoint(group=null){if(!getDraft())return;timeline.record(getDraft(),selected,group);$('edit-undo').disabled=!timeline.canUndo;$('edit-redo').disabled=!timeline.canRedo;}
  function restore(direction){const entry=timeline[direction]();if(!entry)return;pendingImages.clear();const draft=getDraft();for(const key of Object.keys(draft))delete draft[key];Object.assign(draft,entry.draft);selected=entry.selected;selectedBox='prompt';$('title').value=draft.title||'';$('game-folder').value=draft.folderId||'';render();}
  function deleteSelected(){if(mediaEditing){delete questions()[selected].media;mediaEditing=false;render();return;}if(questions().length<=1)return;pendingImages.delete(questions()[selected]);questions().splice(selected,1);select(Math.min(selected,questions().length-1));$('slide-list').querySelector('[aria-current=true]')?.focus();}
  const questions=()=>getDraft()?.questions||[];
  function rail(){
   $('slide-list').replaceChildren();questions().forEach((q,i)=>{
    if(q.media||(mediaEditing&&i===selected)){const media=btn('',()=>{selected=i;mediaEditing=true;render();},'slide-thumb media-thumb');media.setAttribute('aria-label','Media before question '+(i+1));media.setAttribute('aria-current',String(i===selected&&mediaEditing));media.append(make('span','MEDIA','slide-number'),make('strong',q.media?.name||'Media before question '+(i+1)),make('small','Image, audio or video · Teacher paced'));$('slide-list').append(media);}
    const b=btn('',()=>{select(i);$('slide-list').querySelector('[aria-current=true]')?.focus();},'slide-thumb');b.setAttribute('aria-label','Question '+(i+1)+': '+(q.text||'Untitled question'));b.setAttribute('aria-current',String(i===selected&&!mediaEditing));b.draggable=true;
    b.append(make('span',String(i+1).padStart(2,'0'),'slide-number'),make('strong',q.text||'Untitled question'));
    const mini=make('span',undefined,'slide-mini-answers');q.options.forEach(o=>mini.append(make('i',o.id===q.correctOptionId?'✓':'',o.id===q.correctOptionId?'is-correct':'')));b.append(mini,make('small',(q.durationSeconds||20)+' sec'+(!q.correctOptionId?' · Answer needed':'')));
    b.ondragstart=e=>{dragged=i;e.dataTransfer.setData('text/plain',String(i));e.dataTransfer.effectAllowed='move';};
    b.ondragover=e=>{if(dragged!==null)e.preventDefault();};b.ondrop=e=>{e.preventDefault();if(dragged!==null)move(dragged,i);dragged=null;};b.ondragend=()=>dragged=null;
    if(q.image){const thumb=GameClient.picture(q.image,'');if(thumb){thumb.className='slide-thumb-image';b.insertBefore(thumb,mini);}}$('slide-list').append(b);
   });$('slide-count').textContent=questions().length+' questions';
  }
  function move(from,to){const list=questions();if(to<0||to>=list.length||from===to)return;const [q]=list.splice(from,1);list.splice(to,0,q);selected=to;render();}
  function select(index){mediaEditing=false;selectedBox='prompt';selected=Math.max(0,Math.min(index,questions().length-1));render();$('slide-properties').scrollTop=0;}
  function addTrimControls(q,player,props){
   const section=make('section',undefined,'media-trim-controls');section.append(make('h3','Trim'));
   const timeline=make('div',undefined,'media-trim-timeline'),startHandle=make('input'),endHandle=make('input');
   for(const [input,name]of [[startHandle,'Trim start handle'],[endHandle,'Trim end handle']]){input.type='range';input.min=0;input.max=1;input.step=0.01;input.disabled=true;input.setAttribute('aria-label',name);timeline.append(input);}section.append(timeline);
   const fields=make('div',undefined,'media-trim-fields'),startField=make('input'),endField=make('input');
   for(const input of [startField,endField]){input.type='text';input.inputMode='text';input.placeholder='0:00';input.disabled=true;}
   fields.append(label('Start time',startField),label('End time',endField));section.append(fields);
   const message=make('small','Loading duration…');message.setAttribute('role','status');section.append(message);
   let duration=0;
   function sync(){
    const range=GameMediaTrim.bounds(q.media.trim,duration);startHandle.value=range.start;endHandle.value=range.end;startField.value=GameMediaTrim.formatTime(range.start);endField.value=GameMediaTrim.formatTime(range.end);
    timeline.style.setProperty('--trim-start',(range.start/duration*100)+'%');timeline.style.setProperty('--trim-end',(range.end/duration*100)+'%');
    startHandle.setAttribute('aria-valuetext',startField.value);endHandle.setAttribute('aria-valuetext',endField.value);
    message.textContent='Clip length '+GameMediaTrim.formatTime(range.end-range.start)+' · Original '+GameMediaTrim.formatTime(duration);
    for(const input of [startField,endField]){input.setCustomValidity('');input.removeAttribute('aria-invalid');}preview.disabled=false;
   }
   function validFields(){
    const start=GameMediaTrim.parseTime(startField.value),end=GameMediaTrim.parseTime(endField.value);
    const valid=start!==null&&end!==null&&start>=0&&end>start&&end<=duration;
    for(const input of [startField,endField]){input.setCustomValidity(valid?'':'Enter a start before the end, within the recording.');input.setAttribute('aria-invalid',String(!valid));}
    preview.disabled=!valid;if(!valid)message.textContent='Use times such as 0:05 or 1:20.5, within the recording.';return valid?{start,end}:null;
   }
   function apply(start,end,group=null){q.media.trim={start,end};player.trimController.update(q.media.trim);sync();checkpoint(group);}
   startHandle.oninput=()=>{const end=Number(endHandle.value);apply(Math.min(Number(startHandle.value),end-Math.min(0.01,duration)),end,startHandle);};
   endHandle.oninput=()=>{const start=Number(startHandle.value);apply(start,Math.max(Number(endHandle.value),start+Math.min(0.01,duration)),endHandle);};
   for(const field of [startField,endField]){field.oninput=validFields;field.onchange=()=>{const values=validFields();if(values)apply(values.start,values.end);};field.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();field.blur();}};}
   const preview=btn('Preview clip',()=>{const values=validFields();if(values){apply(values.start,values.end);player.trimController.replay();}}),reset=btn('Reset trim',()=>{delete q.media.trim;player.trimController.update();sync();checkpoint();});preview.disabled=true;reset.disabled=true;section.append(preview,reset);
   function ready(){
    duration=Math.floor(player.duration*1000)/1000;if(!Number.isFinite(duration)||duration<=0){message.textContent='Trimming is available when the recording duration loads.';return;}
    for(const input of [startHandle,endHandle,startField,endField])input.disabled=false;
    startHandle.max=endHandle.max=duration;reset.disabled=false;sync();
   }
   player.addEventListener('error',()=>{message.textContent='Unable to load this recording. Try replacing the file.';preview.disabled=true;});player.addEventListener('loadedmetadata',ready);player.addEventListener('durationchange',ready);if(player.readyState>=1)ready();props.append(section);
  }
  function renderMedia(q,card,props){
   card.className='slide-canvas-wrap media-slide-editor';card.append(make('h2','Media before question '+(selected+1)));
   card.append(make('p','Shown after the previous scores, before this question. Start the question when the class is ready.'));
   const source=q.media&&GameClient.mediaSource(q.media);
   if(source){const player=make(q.media.type==='youtube'?'iframe':q.media.type==='image'?'img':q.media.type);player.src=source;player.className='game-media';if(q.media.type==='image')player.alt='Media slide preview';if(['audio','video'].includes(q.media.type)){player.controls=true;player.preload='metadata';player.playsInline=true;GameMediaTrim.bind(player,q.media.trim);}card.append(player);if(['audio','video'].includes(q.media.type))card.append(btn('Replay',()=>{player.trimController.replay();}));}
   else card.append(make('p','Upload an image, audio recording, or video.','media-empty'));
   props.append(make('h2','Media slide'));
   if(q.media&&['audio','video'].includes(q.media.type))addTrimControls(q,card.querySelector('audio,video'),props);
   const input=make('input');input.type='file';input.accept='.png,.jpg,.jpeg,.webp,.mp3,.wav,.m4a,.mp4,.webm';input.setAttribute('aria-label','Upload media file');input.disabled=pendingImages.has(q);
   const progress=make('p',pendingImages.has(q)?'Uploading…':'Files up to 25 MB. PNG, JPEG, WebP, MP3, WAV, M4A, MP4 or WebM.');progress.setAttribute('role','status');
   input.onchange=async()=>{const file=input.files?.[0];if(!file)return;if(file.size>25*1024*1024){progress.textContent='Choose a file up to 25 MB.';return;}const draft=getDraft(),request={};pendingImages.set(q,request);input.disabled=true;progress.textContent='Uploading…';try{const media=await uploadMedia(file);if(pendingImages.get(q)!==request||getDraft()!==draft||!questions().includes(q))return;q.media=media;pendingImages.delete(q);render();}catch(error){if(pendingImages.get(q)===request){pendingImages.delete(q);input.disabled=false;progress.textContent=error.message||'Upload failed. Please retry.';}}};
   props.append(label(q.media?'Replace media file':'Upload media file',input),progress);
   if(q.media)props.append(make('p',q.media.name||'Saved media'),btn('Remove media slide',()=>{pendingImages.delete(q);delete q.media;mediaEditing=false;render();},'danger'));
   props.append(btn('Edit question',()=>select(selected)),make('small','Media stays with this question when you move or duplicate it. Audio and video play on the classroom screen.'));
  }
  function pauseMedia(root){root?.querySelectorAll('audio,video').forEach(media=>media.pause());}
  function stopPlayback(){pauseMedia($('questions'));pauseMedia($('preview-stage'));$('preview-stage').replaceChildren();}
  $('game-preview').addEventListener('close',()=>{if($('game-preview').open)return;pauseMedia($('preview-stage'));$('preview-stage').replaceChildren();});
  function render(){
   pauseMedia($('questions'));
   checkpoint();$('editor-error').textContent='';const list=questions();if(!list.length)return;selected=Math.min(selected,list.length-1);rail();
   const q=list[selected],card=make('section',undefined,'question-card slide-canvas'),props=$('slide-properties');props.replaceChildren();$('questions').replaceChildren(card);
   if(mediaEditing){renderMedia(q,card,props);return;}
   const heading=make('div',undefined,'slide-canvas-heading');heading.append(make('span','QUESTION '+(selected+1),'eyebrow'),make('span','Multiple choice','slide-type'));card.append(heading);
   if(q.answerKeyConflict||!q.correctOptionId)card.append(make('p',q.answerKeyConflict?'Answer needs review. Check the question and choose the correct answer.':'Choose a correct answer before saving.','answer-review-warning'));
   const text=make('textarea');text.value=q.text;text.maxLength=1000;text.rows=2;text.placeholder='Type your question here';text.setAttribute('aria-label','Question');text.oninput=()=>{q.text=text.value;rail();};card.append(text);
   const mediaArea=make('div',undefined,'slide-image-area');
   if(q.image){const img=GameClient.picture(q.image);if(img)mediaArea.append(img);mediaArea.append(btn('Remove image',()=>{pendingImages.delete(q);delete q.image;render();}));}
   else mediaArea.append(make('span','▧','slide-image-icon'),make('strong','Bring your question to life'),make('small','Add an image, or keep it text-only.'));
   const upload=make('input');upload.type='file';upload.accept='image/png,image/jpeg,image/webp';upload.setAttribute('aria-label','Upload question image');upload.className='slide-file';
   upload.onchange=()=>{const file=upload.files?.[0];if(!file)return;if(file.size>130000||!['image/png','image/jpeg','image/webp'].includes(file.type)){status('Use a PNG, JPEG or WebP image up to 130 KB.',true);return;}
    const draft=getDraft(),reader=new FileReader();pendingImages.set(q,reader);
    reader.onload=()=>{if(pendingImages.get(q)!==reader)return;pendingImages.delete(q);if(getDraft()!==draft||!questions().includes(q))return;q.image=String(reader.result);render();};
    reader.onerror=()=>{if(pendingImages.get(q)!==reader)return;pendingImages.delete(q);status('Unable to load image.',true);};reader.readAsDataURL(file);
   };
   mediaArea.append(label(q.image?'Replace image':'Upload image',upload));card.append(mediaArea);
   const answerHeading=make('div',undefined,'slide-answer-heading');answerHeading.append(make('strong','Answers'),make('small','Select the circle beside the correct answer.'));card.append(answerHeading);
   const answers=make('div',undefined,'slide-answers');
   q.options.forEach((o,i)=>{
    const row=make('div',undefined,'option-edit slide-answer');row.dataset.choice=i;row.classList.toggle('is-correct',o.id===q.correctOptionId);
    const correct=make('input');correct.type='radio';correct.name='correct-'+q.id;correct.checked=o.id===q.correctOptionId;correct.setAttribute('aria-label','Correct answer '+String.fromCharCode(65+i));correct.onchange=()=>{q.correctOptionId=o.id;q.answerKeyConflict=false;card.querySelector('.answer-review-warning')?.remove();answers.querySelectorAll('.slide-answer').forEach((n,j)=>n.classList.toggle('is-correct',q.options[j].id===q.correctOptionId));rail();};
    const input=make('textarea');input.rows=2;input.maxLength=500;input.value=o.text;input.placeholder='Answer '+String.fromCharCode(65+i);input.setAttribute('aria-label','Answer '+String.fromCharCode(65+i));input.oninput=()=>o.text=input.value;
    const remove=btn('×',()=>{q.options.splice(i,1);if(q.correctOptionId===o.id)q.correctOptionId='';render();},'slide-remove-answer');remove.disabled=q.options.length<=2;remove.setAttribute('aria-label','Remove answer '+String.fromCharCode(65+i));const content=make('div',undefined,'slide-answer-content');content.append(input);const optionImage=GameClient.picture(o.image,'Answer '+String.fromCharCode(65+i)+' image');if(optionImage)content.append(optionImage);row.append(correct,content,remove);answers.append(row);
   });card.append(answers);if(q.options.length<5)card.append(btn('+ Add choice',()=>{q.options.push({id:crypto.randomUUID(),text:''});render();},'slide-add-choice'));
   props.append(make('h2','Question settings'));const timer=make('input');timer.type='number';timer.min=5;timer.max=240;timer.step=1;timer.value=q.durationSeconds??20;timer.oninput=()=>{q.durationSeconds=Number(timer.value);rail();};props.append(label('Seconds to answer',timer));
   const explanation=make('textarea');explanation.rows=4;explanation.maxLength=1000;explanation.value=q.answerExplanation||'';explanation.placeholder='Explain the correct answer';explanation.oninput=()=>q.answerExplanation=explanation.value;props.append(label('Explanation after reveal',explanation));
   props.append(btn(q.media?'Edit media slide':'Add media slide',()=>{mediaEditing=true;render();}));
   const tools=make('div',undefined,'slide-question-tools');const up=btn('↑ Move up',()=>move(selected,selected-1)),down=btn('↓ Move down',()=>move(selected,selected+1));up.disabled=selected===0;down.disabled=selected===list.length-1;
   const copy=btn('Duplicate question',()=>{if(list.length>=100){status('A game can contain up to 100 questions.',true);return;}list.splice(selected+1,0,duplicate(q));select(selected+1);});
   const remove=btn('Delete question',()=>{if(!confirm('Delete this question?'))return;deleteSelected();},'danger');remove.disabled=list.length===1;tools.append(up,down,copy,remove);props.append(tools);
   // The canvas and projector use the same renderer and proportional boxes.
   const answerWarning=card.querySelector('.answer-review-warning');if(answerWarning)props.prepend(answerWarning);card.className='slide-canvas-wrap';card.replaceChildren();
   const controls=make('section',undefined,'layout-controls');props.insertBefore(controls,props.children[1]);
   function showBoxControls(){
    controls.replaceChildren();const layout=GamePresentation.normalize(q.presentation,q);if(!layout.boxes[selectedBox])selectedBox='prompt';
    controls.append(make('strong',selectedBox==='prompt'?'Question text':selectedBox==='image'?'Question image':'Answer box'));
    const fields=make('div',undefined,'layout-fields');
    for(const [key,title,min,max] of [['fontSize','Font size',12,96]]){
     if(selectedBox==='image'&&key==='fontSize')continue;
     const input=make('input');input.type='number';input.min=min;input.max=max;input.step=1;input.value=Math.round(layout.boxes[selectedBox][key]);input.setAttribute('aria-label',title);
     input.oninput=()=>{if(input.value==='')return;const next=GamePresentation.normalize(q.presentation,q);next.boxes[selectedBox][key]=Number(input.value);const normalized=GamePresentation.normalize(next,q);q.presentation={boxes:{...(q.presentation?.boxes||{}),[selectedBox]:normalized.boxes[selectedBox]}};const target=Array.from(card.querySelectorAll('[data-box]')).find(n=>n.dataset.box===selectedBox);if(target)GamePresentation.applyBox(target,q.presentation.boxes[selectedBox]);};fields.append(label(title,input));
    }
    controls.append(fields,btn('Reset slide layout',()=>{delete q.presentation;render();}));
   }
   const surface=GamePresentation.create({question:q,theme:getDraft().theme,mode:'edit',onText:(id,value)=>{if(id==='prompt'){q.text=value;rail();}else q.options.find(o=>'answer:'+o.id===id).text=value;},onCorrect:id=>{q.correctOptionId=id;q.answerKeyConflict=false;answerWarning?.remove();rail();},onSelect:key=>{selectedBox=key;showBoxControls();},onLayout:layout=>{q.presentation={boxes:{...(q.presentation?.boxes||{}),[selectedBox]:layout.boxes[selectedBox]}};showBoxControls();}});
   card.append(surface);showBoxControls();
   const images=make('details');images.append(make('summary','Question image'));images.append(mediaArea);props.insertBefore(images,tools);
   const answerTools=make('details');answerTools.append(make('summary','Answer choices'));
   q.options.forEach((o,i)=>{const row=make('div',undefined,'answer-tool-row');row.append(make('span','Answer '+String.fromCharCode(65+i)));const remove=btn('Remove',()=>{q.options.splice(i,1);if(q.correctOptionId===o.id)q.correctOptionId='';render();});remove.disabled=q.options.length<=2;remove.setAttribute('aria-label','Remove answer '+String.fromCharCode(65+i));row.append(remove);answerTools.append(row);});
   if(q.options.length<5)answerTools.append(btn('+ Add choice',()=>{q.options.push({id:crypto.randomUUID(),text:''});render();}));props.insertBefore(answerTools,tools);
   fitCanvas();

  }
  function add(){if(questions().length>=100){status('A game can contain up to 100 questions.',true);return;}questions().push(newQuestion());select(questions().length-1);}
  function preview(){
   pauseMedia($('questions'));
   const snapshot=structuredClone(questions()),theme=getDraft().theme;if(!snapshot.length)return;let index=selected,reveal=false,chosen=null,showMedia=Boolean(snapshot[selected].media);const dialog=$('game-preview'),stage=$('preview-stage');
   function draw(){
    pauseMedia(stage);stage.replaceChildren();const q=snapshot[index];$('preview-position').textContent='Question '+(index+1)+' of '+snapshot.length+' · '+(q.durationSeconds??20)+' seconds · Preview only';
    const host=make('section',undefined,'preview-host'),phone=make('section',undefined,'preview-participant');host.append(make('h3','Host view'));phone.append(make('h3','Participant view'));
    if(showMedia){const source=GameClient.mediaSource(q.media);if(source){const media=make(q.media.type==='youtube'?'iframe':q.media.type==='image'?'img':q.media.type);media.src=source;media.className='game-media';media.controls=true;media.preload='metadata';media.playsInline=true;if(['audio','video'].includes(q.media.type))GameMediaTrim.bind(media,q.media.trim);host.append(media);if(['audio','video'].includes(q.media.type))host.append(btn('Replay',()=>{media.trimController.replay();}));}}else host.append(GamePresentation.create({question:q,theme,mode:reveal?'reveal':'question'}));if(reveal&&q.answerExplanation)host.append(make('p',q.answerExplanation));
    const screen=make('div',undefined,'preview-phone-screen'),controller=make('div',undefined,'preview-controller');screen.append(make('p','Question '+(index+1)),controller);phone.append(screen);
    if(showMedia)controller.append(make('p','Look at the classroom screen'));else GameClient.choices(controller,{question:{slotCount:q.options.length},questionIndex:index,serverNow:0,deadlineAt:Infinity,answered:chosen!==null||reveal,answer:chosen===null?null:{slot:chosen}},async(_,slot)=>{chosen=slot;draw();});
    if(reveal)screen.append(make('p',chosen===null?'Correct answer shown on the host screen.':q.options[chosen].id===q.correctOptionId?'Correct!':'Not quite. Check the host screen.','preview-phone-feedback'));
    else if(chosen!==null)screen.append(make('p','Answer received','preview-phone-feedback'));
    stage.append(host,phone);$('preview-back').disabled=index===0;$('preview-next').disabled=index===snapshot.length-1;$('preview-reveal').textContent=showMedia?'Start question':reveal?'Hide answer':'Show answer';
   }
   $('preview-back').onclick=()=>{index--;reveal=false;chosen=null;showMedia=Boolean(snapshot[index].media);draw();};$('preview-next').onclick=()=>{index++;reveal=false;chosen=null;showMedia=Boolean(snapshot[index].media);draw();};$('preview-reveal').onclick=()=>{if(showMedia)showMedia=false;else reveal=!reveal;draw();};$('preview-close').onclick=()=>dialog.close();draw();dialog.showModal();
  }
  function fitCanvas(){const rect=$('questions').getBoundingClientRect(),surface=$('questions').querySelector('.game-slide-surface');if(surface&&rect.width&&rect.height)surface.style.width=Math.max(1,Math.min(rect.width,rect.height*16/9))+'px';}
  const addMedia=btn('+ Add media slide',()=>{mediaEditing=true;render();});addMedia.id='add-media-slide';$('add-question').after(addMedia);
  const observer=new ResizeObserver(fitCanvas);observer.observe($('questions'));
  $('edit-themes').onclick=()=>{const dialog=$('game-theme-picker'),grid=$('game-theme-grid');grid.replaceChildren();for(const id of GamePresentation.themes){const name=id==='default'?'Examio Classic':id.split('-').map(w=>w[0].toUpperCase()+w.slice(1)).join(' ');const choice=btn('',()=>{getDraft().theme=id;render();grid.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.theme===id)));},'game-theme-choice');choice.dataset.theme=id;choice.setAttribute('aria-pressed',String(GamePresentation.theme(getDraft().theme)===id));const img=make('img');img.src=id==='default'?'/game-classroom-backdrop.svg':'/game-themes/'+id+'.png';img.alt='';img.loading='lazy';choice.append(img,make('span',name));grid.append(choice);}dialog.showModal();};
  $('game-theme-close').onclick=()=>$('game-theme-picker').close();
  for(const [id,cls] of [['editor-show-questions','show-editor-questions'],['editor-show-settings','show-editor-settings']])$(id).onclick=()=>{$('editor').classList.toggle(cls);};
  $('edit-undo').onclick=()=>restore('undo');$('edit-redo').onclick=()=>restore('redo');
  for(const event of ['input','change'])$('editor').addEventListener(event,e=>{
   if(e.target.id==='title')getDraft().title=e.target.value;
   if(e.target.id==='game-folder')getDraft().folderId=e.target.value||null;
   checkpoint(e.type==='input'?e.target:null);
  });
  $('editor').addEventListener('pointerup',()=>checkpoint());
  $('editor').addEventListener('keydown',e=>{
   if(document.querySelector('dialog[open]'))return;
   const typing=e.target.closest('input,textarea,select,[contenteditable=true]');
   if(!typing&&(e.ctrlKey||e.metaKey)&&['z','y'].includes(e.key.toLowerCase())){e.preventDefault();restore(e.key.toLowerCase()==='y'||e.shiftKey?'redo':'undo');return;}
   if(!typing&&e.key==='Delete'&&e.target.closest('#slide-list')){e.preventDefault();deleteSelected();return;}
   if(!typing&&e.key.startsWith('Arrow'))checkpoint();
  });
  return {render,select,add,preview,stopPlayback,isLoading:()=>pendingImages.size>0,reset(){stopPlayback();selected=0;mediaEditing=false;pendingImages.clear();timeline.reset();}};
 }
 const api={duplicate,validate,history,mount};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.GameSlideEditor=api;
})(globalThis);
