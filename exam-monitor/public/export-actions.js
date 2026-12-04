(function(){
window.createExamioExports=function({getSession,getEmail=()=>'',getEmailConfigured=()=>false,downloadFile,api,saveToDrive,connectDrive,notify=()=>{}}){
 const dialog=document.createElement('dialog');dialog.className='examio-export-dialog';dialog.setAttribute('aria-labelledby','examio-export-title');
 dialog.innerHTML=`<form method="dialog"><button class="export-close" aria-label="Close export options">×</button></form>
 <p class="export-brand">Examio</p><h2 id="examio-export-title">Download results</h2><p>Choose a report, format, and students.</p>
 <div class="export-types" role="group" aria-label="Report type"></div>
 <div class="export-options"><div class="export-formats" role="group" aria-label="File format"></div>
 <fieldset class="export-scope"><legend>Include students</legend><label><input type="radio" name="export-scope" value="all" checked> Entire class</label><label><input type="radio" name="export-scope" value="selected"> Selected Students</label><div class="export-students" hidden><div class="export-selection-tools"><button type="button" data-select="all">Select all</button><button type="button" data-select="none">Clear</button></div><div class="export-student-list"></div><p class="export-count"></p></div></fieldset></div>
 <p class="export-pdf-note" hidden>PDF only. Each student starts on a new page.</p>
 <div class="export-email" hidden><label for="export-recipient">Your signed-in email</label><input id="export-recipient" type="email" readonly></div>
 <p class="export-config-note"></p><p class="export-status" role="status"></p><button type="button" class="export-connect" hidden>Connect Google Drive</button><button type="button" class="export-download">Download</button>`;
 const style=document.createElement('style');style.textContent=`
 .examio-export-dialog{box-sizing:border-box;border:1px solid #ccd7e4;border-radius:18px;padding:30px;width:min(880px,calc(100% - 32px));max-height:90dvh;overflow:auto;color:#17334d;background:#fff;box-shadow:0 24px 90px #082d5b33}.examio-export-dialog::backdrop{background:#061a3599}.examio-export-dialog h2{margin:4px 0 10px;font-size:26px}.export-brand{color:#1262ae;font-weight:800;margin:0}.export-close{float:right;border:0;background:transparent;font-size:26px;color:#334155}.export-types{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin:22px 0}.examio-export-dialog button{font:inherit;cursor:pointer}.export-type{border:1px solid #dce5ef;border-radius:12px;padding:16px;text-align:left;background:#f5f8fc;color:#17334d}.export-type strong{display:block;font-size:17px;margin-bottom:8px}.export-type span{display:block;font-size:13px;line-height:1.5}.export-type[aria-pressed=true]{border:2px solid #125faa;background:#edf5ff;box-shadow:0 4px 12px #082d5b18}.export-options{display:grid;grid-template-columns:1fr 1fr;gap:24px}.export-formats button,.export-download,.export-connect{display:block;width:100%;padding:13px;margin-bottom:9px;border:1px solid #c2d2e2;border-radius:9px;background:#fff;color:#123959}.export-formats button[aria-pressed=true],.export-download{background:#125faa;color:white;border-color:#125faa}.examio-export-dialog button:disabled{opacity:.45;cursor:not-allowed}.export-scope{border:0;margin:0;padding:0;min-width:0}.export-scope legend{font-weight:600;margin-bottom:12px}.export-scope label{display:flex;align-items:center;gap:9px;margin:0 0 13px}.export-scope input{width:16px;height:16px;margin:0;flex-shrink:0}.export-student-list{max-height:230px;overflow:auto;padding:12px;border:1px solid #dce5ef;border-radius:8px}.export-student-list label{font-size:13px;overflow-wrap:anywhere}.export-selection-tools{display:flex;gap:8px;margin:10px 0}.export-selection-tools button{border:1px solid #c2d2e2;background:white;border-radius:6px;padding:5px 10px;color:#17334d}.export-email input{display:block;width:100%;box-sizing:border-box;padding:10px;margin:8px 0;border:1px solid #a9bcd0;border-radius:8px}.export-config-note,.export-status,.export-count,.export-pdf-note{font-size:13px}.export-status{color:#8f2634}.export-status:empty,.export-config-note:empty{display:none}.export-download{margin:18px 0 0}.examio-export-dialog [hidden]{display:none!important}@media(max-width:600px){.export-types,.export-options{grid-template-columns:1fr}.examio-export-dialog{padding:20px}.export-types{gap:8px}.export-type{padding:12px}}
 .examio-export-dialog .export-download,.examio-export-dialog .export-formats button[aria-pressed=true]{background:#125faa!important;color:#fff!important;border-color:#125faa!important}.examio-export-dialog .export-download:hover{background:#084a8a!important}.examio-export-dialog .export-type{color:#17334d!important;background:#f5f8fc!important}.examio-export-dialog .export-type[aria-pressed=true]{background:#edf5ff!important;border-color:#125faa!important}
 `;document.head.append(style);document.body.append(dialog);
 const $=s=>dialog.querySelector(s),status=$('.export-status'),submit=$('.export-download');
 let session=null,report='summary',format='xlsx',scope='all',selected=new Set(),busy=false,requestId=null;
 const types=[['summary','Summary Grades','Student names, numbers, scores and percentages.'],['detailed','Detailed Class Results','Student answers, question results and answer key.'],['full','Full Student Reports','Full questions, answer choices, student answers and grades. PDF only.']];
 const formats=[['xlsx','Excel (.xlsx)'],['pdf','PDF (.pdf)'],['email','Send Excel to email'],['drive','Save to Drive (Google Sheets)']];
 function resetRequest(){requestId=null;status.textContent='';$('.export-connect').hidden=true;}
 function render(){
  for(const b of dialog.querySelectorAll('[data-report]')){b.setAttribute('aria-pressed',String(b.dataset.report===report));b.disabled=busy;}
  for(const b of dialog.querySelectorAll('[data-format]')){b.setAttribute('aria-pressed',String(b.dataset.format===format));b.disabled=busy||(report==='full'&&b.dataset.format!=='pdf')||(b.dataset.format==='email'&&!getEmailConfigured());}
  for(const input of dialog.querySelectorAll('input[type=radio],input[type=checkbox]'))input.disabled=busy;
  for(const b of dialog.querySelectorAll('[data-select]'))b.disabled=busy;
  $('.export-students').hidden=scope!=='selected';$('.export-pdf-note').hidden=report!=='full';$('.export-email').hidden=format!=='email';
  $('.export-count').textContent=selected.size+' of '+(session?.students?.length||0)+' selected';
  submit.textContent=busy?'Preparing…':format==='email'?'Send Excel':format==='drive'?'Save to Drive':'Download';submit.disabled=busy||(scope==='selected'&&!selected.size);
 }
 for(const [key,title,description] of types){const b=document.createElement('button');b.type='button';b.className='export-type';b.dataset.report=key;const h=document.createElement('strong'),p=document.createElement('span');h.textContent=title;p.textContent=description;b.append(h,p);b.onclick=()=>{report=key;if(key==='full')format='pdf';resetRequest();render();};$('.export-types').append(b);}
 for(const [key,label] of formats){const b=document.createElement('button');b.type='button';b.dataset.format=key;b.textContent=label;b.onclick=()=>{format=key;resetRequest();render();};$('.export-formats').append(b);}
 for(const radio of dialog.querySelectorAll('[name=export-scope]'))radio.onchange=()=>{scope=radio.value;resetRequest();render();};
 for(const b of dialog.querySelectorAll('[data-select]'))b.onclick=()=>{selected=new Set(b.dataset.select==='all'?(session.students||[]).map(s=>s.id):[]);for(const input of dialog.querySelectorAll('[data-student]'))input.checked=selected.has(input.value);resetRequest();render();};
 const ids=()=>scope==='selected'?[...selected]:undefined;
 function showError(e){status.textContent=e.message||'Export failed. Please retry.';notify(status.textContent);}
 $('.export-connect').onclick=()=>connectDrive?.(session,report==='detailed',ids()).catch(showError);
 submit.onclick=async()=>{
  if(busy||!session||(scope==='selected'&&!selected.size))return;
  if(getSession()?.id!==session.id){showError(Error('Results changed. Close and reopen the download dialog.'));return;}
  const target=session,studentIds=ids(),detail=report==='detailed';busy=true;status.textContent='';render();
  try{
   if(format==='email'){requestId||=crypto.randomUUID();await api('/sessions/'+encodeURIComponent(target.id)+'/email-export','POST',{detail,requestId,...(studentIds?{studentIds}:{})});if(session===target){status.textContent='Excel sent to '+getEmail()+'.';requestId=null;}}
   else if(format==='drive'){const file=await saveToDrive(target,detail,studentIds);if(session===target){status.textContent='Saved to Google Drive. ';const link=document.createElement('a');link.href=file.url;link.target='_blank';link.rel='noopener';link.textContent='Open Google Sheet';status.append(link);}}
   else {const query=new URLSearchParams({detail:detail?'1':'0',format,report});if(studentIds)query.set('studentIds',JSON.stringify(studentIds));await downloadFile('/api/sessions/'+encodeURIComponent(target.id)+'/export?'+query,'Examio results.'+format);}
  }catch(e){if(session===target){showError(e);$('.export-connect').hidden=!(format==='drive'&&e.connect);}}
  finally{busy=false;render();}
 };
 function open(preferences){
  if(busy)return;session=getSession();if(!session||session.mode!=='test')return;
  report=preferences?.detail?'detailed':'summary';format=preferences?'drive':'xlsx';scope=Array.isArray(preferences?.studentIds)?'selected':'all';selected=new Set(preferences?.studentIds||[]);resetRequest();
  for(const radio of dialog.querySelectorAll('[name=export-scope]'))radio.checked=radio.value===scope;
  $('.export-student-list').replaceChildren();
  for(const s of [...(session.students||[])].sort((a,b)=>String(a.number||'').localeCompare(String(b.number||''),undefined,{numeric:true})||String(a.name).localeCompare(String(b.name)))){
   const label=document.createElement('label'),input=document.createElement('input');input.type='checkbox';input.value=s.id;input.dataset.student=s.id;input.checked=selected.has(s.id);input.onchange=()=>{input.checked?selected.add(s.id):selected.delete(s.id);resetRequest();render();};const name=document.createElement('span');name.textContent=[session.requireStudentNumber!==false?s.number:null,s.name].filter(Boolean).join(' · ');label.append(input,name);$('.export-student-list').append(label);
  }
  $('#export-recipient').value=getEmail()||'';$('.export-config-note').textContent=getEmailConfigured()?'':'Email delivery is not configured. Excel and PDF downloads are available.';render();if(!dialog.open)dialog.showModal();
 }
 document.getElementById('result-export')?.addEventListener('click',()=>open());
 dialog.addEventListener('click',e=>{if(e.target===dialog){const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close();}});
 return {open,close:()=>{dialog.close();session=null;selected.clear();requestId=null;$('#export-recipient').value='';status.textContent='';$('.export-student-list').replaceChildren();}};
};
})();
