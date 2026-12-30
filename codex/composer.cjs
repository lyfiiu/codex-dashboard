// Runs in the isolated desktop page. No clipboard, keystrokes, raw draft
// transfer, or queue API. A click is always scoped to the verified composer.
module.exports=function createComposer({locate,binding,inView}){
  const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
  const extras='[data-composer-attachments],[data-composer-reference],[data-composer-quote],[data-attachment-id],[data-file-id],[data-testid*="attachment-chip"],[data-testid*="quoted-message"]';
  let current,session,activity=0,lastInput=0,composing=false;
  const onActivity=e=>{
    if(!e.isTrusted||session?.inserting)return;
    if(e.type==='compositionstart')composing=true;
    if(e.type==='compositionend')composing=false;
    lastInput=Date.now();activity++;
  };
  const events=['pointerdown','input','compositionstart','compositionend'];
  for(const type of events)document.addEventListener(type,onActivity,true);
  const rootOf=place=>place.editor.closest('[data-codex-composer-root],form')||place.box;
  // Remember only that the armed turn acquired a rich draft. A desktop
  // remount must not silently reduce that draft to plain text.
  const richTurns=new Map();
  function attached(place){
    return !!place.editor.querySelector('img,[data-mention],[data-reference],[contenteditable=false]')||
      [...rootOf(place).querySelectorAll(extras)].some(n=>inView(n)&&
        (!n.matches('[data-composer-attachments]')||n.childElementCount>0));
  }
  function remember(place){
    if(current?.armed&&local(place,current.id)&&attached(place))richTurns.set(current.id,current.turnId);
  }
  function presence(place){
    if(!place||!inView(place.editor)||!place.editor.isConnected)return {ok:false};
    const {editor}=place;
    const hasText=!!(editor.value??editor.textContent??'').replace(/[\s\u200b\ufeff]/g,'');
    const hasExtras=attached(place);
    return {ok:true,hasText,hasExtras};
  }
  function sendButton(place){
    const candidates=[...place.box.querySelectorAll('button,[role=button]')].filter(b=>{
      if(!inView(b)||place.editor.contains(b)||b.closest('[inert],[hidden],'+extras))return false;
      const label=(b.getAttribute('aria-label')||b.getAttribute('title')||b.textContent||'').trim();
      return /^(发送(?:消息|提示词?|请求)?|send(?: message| prompt)?)(?:\s*[\(（](?:Enter|回车)[\)）])?$/i.test(label)||
        (!label&&b.matches('[data-testid="send-button"],[data-composer-send-button]'));
    });
    return candidates.length===1?candidates[0]:null;
  }
  function rows(id){
    return [...document.querySelectorAll('nav [data-app-action-sidebar-thread-id],[role=navigation] [data-app-action-sidebar-thread-id]')]
      .filter(n=>n.getAttribute('data-app-action-sidebar-thread-id')==='local:'+id&&
        n.getAttribute('data-app-action-sidebar-thread-host-id')==='local'&&
        n.getAttribute('data-app-action-sidebar-thread-kind')==='local'&&
        n.matches('[role=button],button')&&inView(n)&&!n.matches(':disabled,[aria-disabled=true]'));
  }
  function local(place,id){
    if(!place||!current||current.id!==id||current.kind!=='local')return false;
    const {ref,path}=binding(place);
    return ref===id&&(!path||path==='/local/'+id||path==='/local/'+id+'?hostId=local');
  }
  const blocked=()=>[...document.querySelectorAll('dialog[open],[role=dialog][aria-modal=true],[role=alertdialog],[role=menu]:not([hidden])')].some(inView)||
    composing||Date.now()-lastInput<5500;
  function insertDefault(editor){
    if(!editor.isContentEditable&&editor.tagName!=='TEXTAREA')return false;
    session.inserting=true;
    try{
      editor.focus({preventScroll:true});
      if(!editor.isConnected||(editor.value??editor.textContent??'').trim())return false;
      if(editor.tagName==='TEXTAREA'){
        if(editor.disabled||editor.readOnly)return false;
        editor.setRangeText('继续',0,0,'end');
        editor.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:'继续'}));
        return true;
      }
      const selection=window.getSelection();
      const start=editor.querySelector('p')||editor;
      selection.collapse(start,0);
      return document.execCommand('insertText',false,'继续');
    }finally{session.inserting=false}
  }
  function command(c){
    if(!uuid.test(c?.id)||!uuid.test(c.turnId)||!uuid.test(c.ticket)||!(Date.now()<c.expires))return {};
    if(c.op==='release'){
      if(session?.ticket===c.ticket){
        const prev=session;
        session=null;
        if(prev.back?.isConnected&&prev.activity===activity&&!blocked()&&current?.id===c.id&&
           prev.back.getAttribute('data-app-action-sidebar-thread-id')===prev.backId&&inView(prev.back))
          prev.back.click();
      }
      return {};
    }
    if(c.op==='prepare'&&session?.ticket!==c.ticket)session={ticket:c.ticket,id:c.id,turnId:c.turnId,activity};
    const run=session;
    if(!run||run.ticket!==c.ticket||run.id!==c.id||run.turnId!==c.turnId)return {};
    const place=locate();
    const here=local(place,c.id);
    if(c.op==='observe'){
      if(!run.clicked||run.activity!==activity)return {};
      // A real send can replace the editor and momentarily clear its binding.
      if(!here)return current&&current.id!==c.id?{}:{pending:true};
      const field=presence(place);
      if(field.ok&&!field.hasText&&!field.hasExtras&&uuid.test(current.turnId)&&current.turnId!==c.turnId)
        return {receipt:current.turnId};
      return {pending:true};
    }
    if(run.clicked||!['prepare','click'].includes(c.op))return {};
    if(run.activity!==activity||blocked())return {wait:'等待聊天栏空闲'};
    if(!here){
      if(c.op==='click')return {wait:'原会话已切换'};
      if(run.switched||current?.id===c.id)return {pending:true};
      const row=rows(c.id)[0];
      if(!row)return {wait:'等待原会话在侧栏或聊天栏中打开'};
      const back=document.querySelector('nav [data-app-action-sidebar-thread-id][data-app-action-sidebar-thread-selected=true],nav [data-app-action-sidebar-thread-id][aria-current=page]');
      if(back&&back!==row){
        run.back=back;run.backId=back.getAttribute('data-app-action-sidebar-thread-id');
      }
      run.switched=true;row.click();
      return {pending:true};
    }
    if(run.switched&&c.op==='prepare'){
      run.mountedAt??=Date.now();
      if(Date.now()-run.mountedAt<750)return {pending:true};
    }
    if(current.turnId!==c.turnId||current.running||current.reading)return {wait:'等待原轮次就绪'};
    const field=presence(place),root=rootOf(place);
    const needsExtras=c.hasExtras||richTurns.get(c.id)===c.turnId;
    if(!field.ok||c.hasText&&!field.hasText||needsExtras&&!field.hasExtras)
      return {pending:run.switched&&c.op==='prepare',wait:'等待原草稿、附件或引用恢复'};
    if([...root.querySelectorAll('[aria-busy=true],[role=progressbar],[data-uploading=true],[data-upload-state=uploading],[data-upload-state=error]')].some(inView))
      return {wait:'等待附件准备完成'};
    const button=sendButton(place);
    const enabled=button&&!button.matches(':disabled,[aria-disabled=true]')&&getComputedStyle(button).pointerEvents!=='none';
    // An enabled native send button can represent a rich-only draft even on
    // client builds whose chip markup we do not know. Leave it untouched.
    if(!enabled&&!field.hasText&&!field.hasExtras){
      if(!button&&![...place.box.querySelectorAll('button')].some(el=>
        inView(el)&&/^(开启语音聊天|使用语音模式|开始语音对话|start voice (chat|mode)|voice mode)$/i.test(el.getAttribute('aria-label')||'')))
        return {wait:'等待发送键可用'};
      if(c.op==='click'||run.inserted)return {wait:'等待聊天栏就绪'};
      run.inserted=true;
      return insertDefault(place.editor)?{pending:true}:{wait:'等待可编辑的聊天栏'};
    }
    if(!enabled)
      return run.inserted&&c.op==='prepare'?{pending:true}:{wait:'等待发送键可用'};
    if(c.op==='prepare'){
      run.editor=place.editor;run.button=button;run.field=field;
      return {ready:true};
    }
    if(run.editor!==place.editor||run.button!==button||field.hasText!==run.field.hasText||field.hasExtras!==run.field.hasExtras)
      return {wait:'聊天栏已更新，等待重新核对'};
    run.clicked=true;
    button.click();
    return {clicked:true};
  }
  return {presence,command,remember,update(id,s,resume){
    if(id&&!resume?.enabled)richTurns.delete(id);
    current=s?{id,kind:s.kind,turnId:s.turnId,running:s.running,reading:s.reading,armed:resume?.enabled}:null;
  },dispose(){
    for(const type of events)document.removeEventListener(type,onActivity,true);
    session=current=null;
  }};
}
