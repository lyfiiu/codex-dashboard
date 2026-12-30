// Self-contained. Runs in an isolated JavaScript context on the packaged
// desktop page. It never loads a remote script or handles global keystrokes.
module.exports=function desktopView(createDialog,createComposer){
  const prior=window.__codexAntigrativePulse;
  prior?.dispose();
  // A reconnect can create a fresh isolated context on the same document.
  document.querySelector('#codex-antigrative-dashboard[data-in-page]')?.remove();
  const editorSelector='.ProseMirror[contenteditable="true"],.ProseMirror[contenteditable="plaintext-only"],form .ProseMirror[contenteditable="false"],[contenteditable="true"][data-lexical-editor],#prompt-textarea,[data-testid="composer-text-input"],textarea[placeholder]';
  const ids='[data-above-composer-conversation-id]';
  const controls='button,[role="button"]';
  const inView=el=>{
    if(el.closest('[inert],[aria-hidden="true"],[hidden]'))return false;
    const box=el.getBoundingClientRect();
    return box.width>0&&box.height>0&&box.bottom>0&&box.top<innerHeight&&box.left<innerWidth&&box.right>0&&
      getComputedStyle(el).visibility==='visible';
  };
  function locate(){
    const choices=[];
    for(const editor of document.querySelectorAll(editorSelector)){
      if(!inView(editor)||editor.closest('[contenteditable="true"] [contenteditable="true"],[role=search],nav,aside [role=search]'))continue;
      const edit=editor.getBoundingClientRect();
      if(edit.width<60||editor.getAttribute('type')==='password')continue;
      const fixed=editor.closest('[class*="ComposerLayoutFooter-"],form,[data-testid="composer"],[class*="composer-footer"]');
      let box=editor.parentElement;
      for(let i=0;i<10&&box&&box!==document.body;i++,box=box.parentElement){
        const rect=box.getBoundingClientRect();
        if(rect.height>edit.height+420&&box!==fixed)break;
        const buttons=[...box.querySelectorAll(controls)].filter(b=>!editor.contains(b)&&inView(b)).map(b=>{
          const r=b.getBoundingClientRect();
          return {el:b,r,y:r.top+r.height/2,label:(b.getAttribute('aria-label')||b.textContent||'').trim().slice(0,100)};
        }).filter(b=>b.r.height>=12&&b.r.height<58&&b.y>=edit.top-5&&b.y<edit.bottom+78);
        if(buttons.length<2||!fixed&&!buttons.some(b=>/发送|听写|语音|send|dictat|voice|gpt|instant|添加文件|附件|停止生成|stop generating|attach/i.test(b.label)))continue;
        const cy=Math.max(...buttons.map(b=>b.y));
        const row=buttons.filter(b=>Math.abs(b.y-cy)<=10).sort((a,b)=>a.r.left-b.r.left);
        if(row.length<2)continue;
        if(fixed&&fixed!==box&&fixed.contains(box)&&row[0].r.left>edit.left+32)continue;
        choices.push({editor,box,edit,rect,row,cy,focused:editor.contains(document.activeElement)});
        break;
      }
    }
    return choices.sort((a,b)=>Number(b.focused)-Number(a.focused)||b.cy-a.cy)[0];
  }
  function binding({box}){
    let ref=null;
    for(let parent=box,i=0;parent&&i<10;i++,parent=parent.parentElement){
      const candidates=[...(parent.matches(ids)?[parent]:[]),...parent.querySelectorAll(ids)];
      if(!candidates.length)continue;
      const distinct=new Set(candidates.map(el=>el.getAttribute('data-above-composer-conversation-id').replace(/^local:/,'')));
      if(distinct.size!==1)break;
      const id=[...distinct][0];
      if(/^(?:(?:local-chatgpt|client-new-thread):)?[a-f0-9-]{36}$/i.test(id))ref=id;
      break;
    }
    // The desktop also uses a memory router. Its owner route is resolved
    // separately when neither the location nor the composer has a binding.
    const raw=location.hash.startsWith('#/')?location.hash.slice(1):location.pathname+location.search;
    const base=raw.split(/[?#]/)[0];
    let path=null;
    if(/^\/(?:local\/[\w%:-]+|dots\/[\w~%-]+|(?:g\/[^/?#]+\/)?c\/[\w%:-]+)\/?$/.test(base)){
      const host=new URLSearchParams(raw.split('?')[1]).get('hostId');
      path=base.replace(/^\/g\/[^/]+\/c\//,'/c/')+(host&&/^[\w.:-]{1,144}$/.test(host)?'?hostId='+host:'');
    }
    return {ref,path};
  }
  function describe(place){
    const {row}=place;
    const labels=row.map(b=>(b.el.textContent||'')+' '+b.label).join(' ');
    const model=labels.match(/(?:\bgpt[ -]?(\d+(?:\.\d+)?o?(?:-[\w.]+)*)(?:\s+(astra|sol|terra|luna|pro|mini|codex))?|\b(\d+\.\d+)[- ]+(astra|sol|terra|luna|pro|mini|codex))\b/i);
    const slug=model&&('gpt-'+(model[1]||model[3])+((model[2]||model[4])?'-'+(model[2]||model[4]):'')).toLowerCase();
    const header=[...document.querySelectorAll('header button,[role=banner] button')].map(b=>b.getAttribute('aria-label')||b.textContent?.trim()||'').filter(x=>x.length<64);
    const all=header.join(' ')+ ' '+labels;
    return {...binding(place),model:slug,compact:/退出全屏|exit full.?screen/i.test(all),
      env:/工作树|worktree/i.test(labels)?'tree':/\bSSH\b/.test(labels)?'ssh':'',
      connected:/已连接(?:到)?(?:这台电脑|此电脑|本机|本地电脑)|connected to this computer/i.test(all),
      temporary:/临时聊天|temporary chat/i.test(all),instant:/instant|即时回答/i.test(labels),thinking:/thinking|深度思考/i.test(labels)};
  }
  // Layout uses the editor's rendered geometry only. Never read the draft
  // during polling. A long single-line message gets its own toolbar row.
  function gap({box,editor,edit,rect,row,cy}){
    let left=rect.left+5,right=rect.left+5,best={width:0};
    for(const {r} of row){
      if(r.left-right>0&&r.left-right>best.width)best={left:right,right:r.left,width:r.left-right};
      right=Math.max(right,r.right);
    }
    left=best.left;right=best.right;
    let menuTop=cy-14;
    if(cy<edit.bottom+5){
      left=Math.max(left,edit.left+144);
      const range=document.createRange();
      range.selectNodeContents(editor);
      for(const r of range.getClientRects())if(r.width>1&&r.bottom>=cy-15&&r.top<=cy+15)left=Math.max(left,r.right+10);
      if(editor.tagName==='TEXTAREA')left=right;
    }
    if(!Number.isFinite(left)||right-left<110){
      // Compact rows do not have room for buttons. Stay clear of notices
      // and keep the original editor and every native action unobstructed.
      let above=Math.min(rect.top,edit.top);
      for(let node=box,i=0;i<6&&node;i++,node=node.parentElement){
        const prev=node.previousElementSibling;
        if(!prev||!inView(prev))continue;
        const r=prev.getBoundingClientRect();
        if(r.bottom<=above+2&&r.bottom>=above-22&&r.height<210&&
           (prev.matches('[role=alert],[role=status]')||[...prev.querySelectorAll(controls)].some(b=>/升级|新聊天|upgrade|new chat/i.test(b.textContent))))above=r.top;
      }
      left=rect.left+8;right=rect.right-8;cy=above-21;menuTop=cy-14;
    }
    return {left,right,cy,menuTop};
  }
  const composerUI=createComposer({locate,binding,inView});
  function estimate(){
    // Count rendered message text locally. Only an integer leaves this context.
    let total=0;
    const sel='[data-message-author-role], [data-testid^="conversation-turn-"], [data-content-type="assistant-message"], .markdown';
    for(const el of document.querySelectorAll(sel)){
      if(el.parentElement?.closest(sel)||!inView(el)||el.closest('[contenteditable],nav,aside,form'))continue;
      const visible=el.innerText||'';
      total+=visible.replace(/[\x00-\x7f]/g,'').length+visible.replace(/[^\x00-\x7f]/g,'').length/4;
    }
    return total?Math.ceil(total):null;
  }
  let dialog;
  let api,layout,root,anchor,signature,frame,queued,revision=0,lastEstimate=0,visible=null,needEstimate=false;
  let mounted=true,dirty=true,layoutKey='',lastScan=0;
  function scan(force=false){
    if(!mounted)return;
    if(root&&!root.host.isConnected){api?.dispose();return}
    if(!dirty&&!force&&performance.now()-lastScan<400)return;
    dirty=false;lastScan=performance.now();
    const found=locate(), surface=found?describe(found):null;
    const key=JSON.stringify(surface);
    if(signature!==key||found?.editor!==anchor?.editor){
      if(anchor){resize.unobserve(anchor.editor);resize.unobserve(anchor.box)}
      if(found){resize.observe(found.editor);resize.observe(found.box)}
      dialog?.discard();composerUI.update(null,null);
      revision++;signature=key;queued=null;dock.id=null;visible=null;lastEstimate=0;needEstimate=false;
      api?.update(null,null);
    }
    anchor=found;dock.surface=surface;
    if(found)composerUI.remember(found);
    const bounds=found?gap(found):null;
    const next=JSON.stringify(bounds);
    if(next!==layoutKey){layoutKey=next;dock.layout=bounds;layout?.()}
  }
  const schedule=()=>{
    dirty=true;
    if(!frame)frame=requestAnimationFrame(()=>{frame=null;scan()});
  };
  const observer=new MutationObserver(schedule);
  const resize=new ResizeObserver(schedule);
  const dock=window.codexDock={
    desktop:true,id:null,layout:null,
    setup(client,strip,shadow,render,ui){
      api=client;root=shadow;layout=render;
      root.host.setAttribute('data-in-page','');
      dialog=createDialog(root,api,ui,answer=>{
        scan(true);
        if(!anchor||!dock.id||answer.id!==dock.id||queued)return false;
        queued={ask:answer,revision};
        return true;
      });
      observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['data-above-composer-conversation-id','contenteditable','hidden','inert']});
      resize.observe(document.documentElement);
      document.addEventListener('input',schedule,true);
      window.addEventListener('resize',schedule);
      window.addEventListener('hashchange',schedule);
      window.addEventListener('blur',api.dismiss);
      scan(true);
    },
    send(ask){
      scan(true);
      if(!anchor||!dock.id||ask.id!==dock.id||queued)return;
      const composer=ask.what==='arm'?composerUI.presence(anchor):undefined;
      const request=dialog.prepare(ask);
      queued={ask:request,revision,composer};
    },
    exchange(packet){
      if(!root?.host.isConnected)return null;
      scan();
      if(packet?.wake){dialog.discard();queued=null;api.wake();scan(true)}
      if(packet?.switching){dialog.discard();composerUI.update(null,null);dock.id=null;queued=null;api.update(null,null);scan(true)}
      if(packet?.update&&packet.revision===revision&&anchor){
        dock.id=packet.update[0];
        needEstimate=packet.estimateVisible;
        composerUI.update(dock.id,packet.update[1],packet.update[4]);
        composerUI.remember(anchor);
        api.update(...packet.update);
        dialog.sync(packet.question,dock.id,packet.update[1],packet.handledOrigin);
      }
      if(needEstimate&&anchor&&performance.now()-lastEstimate>1400){
        visible=estimate();lastEstimate=performance.now();
      }
      let composerResult;
      if(packet?.composerCommand){
        const cmd=packet.composerCommand;
        let result;
        try{result=composerUI.command(cmd)}catch{result={}}
        composerResult={serial:cmd.serial,...result};
      }
      const message=queued;queued=null;
      return {revision,composerResult,surface:dock.surface?{...dock.surface,visible}:null,...message,rendered:api.inspect()};
    },
    dispose(){
      mounted=false;dialog?.discard();composerUI.dispose();observer.disconnect();resize.disconnect();cancelAnimationFrame(frame);
      document.removeEventListener('input',schedule,true);window.removeEventListener('resize',schedule);
      window.removeEventListener('hashchange',schedule);window.removeEventListener('blur',api.dismiss);delete window.codexDock;
    }
  };
}
