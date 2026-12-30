// Each metric owns its button, popup and keyboard controls. All CSS remains in Shadow DOM.
module.exports=function installDashboard(createTheme,createViews,css){
  const dock=window.codexDock;
  const key='__codexAntigrativePulse';
  window[key]?.dispose();
  const host=document.createElement('div');
  host.id='codex-antigrative-dashboard';
  if(dock&&!dock.desktop)host.setAttribute('data-native','');
  host.style.cssText='position:fixed;inset:0;z-index:995;pointer-events:none';
  document.body.append(host);
  const root=host.attachShadow({mode:'open'}), theme=createTheme();
  const {make,names,render,icon,ring,getWindow,duration,money}=createViews(document);
  make(root,'style','',theme.shadowCss()+css);
  const controller=theme.attach(host,{embedded:true});
  const strip=make(root,'div','strip');
  strip.setAttribute('role','toolbar');strip.setAttribute('aria-label','Codex 用量');
  strip.hidden=true;
  const entries=new Map();
  let displayTurn,attempts=1;
  let anchor,id=null,data=null,selected=null,pin=false,queued=null,clock,watch,hover,leave,frame;
  const open=()=>entries.get(selected);
  function dismiss(){
    clearTimeout(hover);clearTimeout(leave);
    const view=open();
    if(view){view.panel.hidden=true;view.button.setAttribute('aria-expanded','false')}
    selected=null;pin=false;
  }
  function choose(name,sticky=false){
    if(!data||strip.hidden||entries.get(name)?.button.hidden)return;
    if(selected!==name)dismiss();
    clearTimeout(leave);clearTimeout(hover);
    selected=name;pin=sticky;
    const view=open();view.panel.hidden=false;view.button.setAttribute('aria-expanded','true');
    paint();position();
  }
  function later(){
    clearTimeout(leave);clearTimeout(hover);
    if(!pin)leave=setTimeout(dismiss,240);
  }
  function send(what,count){
    if(what==='count'){attempts=count;return}
    if(!data?.s||!id||queued)return;
    pin=true;
    open().rev=null;
    queued={what,id,turnId:data.s.turnId,model:data.s.model,provider:data.s.provider,effort:data.s.effort};
    if(what==='arm')queued.count=attempts;
    if(dock){dock.send(queued);queued=null}
  }
  function paint(){
    const view=open();if(!view||!data)return;
    const {s,h,report,resume,activation}=data;
    const filter=selected==='kind'?[s.kind,s.chat,s.model,s.visible,s.running]:selected==='fp'?[s.requested,s.reported,s.fp,s.provider,s.effort,s.reading,report,h?.style,h?.evidence,s.awaitingRecord]:
      selected==='five'||selected==='week'?[s.limits,s.limitAt,h?.windows,resume,activation, Math.floor(Date.now()/60000)]:
      selected==='cache'?[s.at,s.cache,h?.retention]:
      selected==='total'?[s.kind,s.chat?.label,s.chat?.mode,s.model,s.visible,s.totals,s.calls,s.turn,s.last?.total,s.partial,s.reading,
        h?.current,h?.rates,h?.days,h?.today,h?.week,h?.all,h?.models,h?.sessions,h?.loading,h?.skipped,h?.pricesInvalid]:[s.visible,s.at,s.total,s.ttft,s.context,s.turn,s.partial,s.reading,s.compactions,h?.current?.usd];
    const rev=JSON.stringify(filter);
    if(!queued && rev!==view.rev){
      const before=view.panel.scrollTop;
      const expanded=view.body.querySelector('details')?.open;
      const focused=view.body.contains(root.activeElement);
      const summaryFocus=focused&&root.activeElement.matches('summary');
      view.body.replaceChildren();render(selected,view.body,{...data,attempts},send);view.rev=rev;
      const details=view.body.querySelector('details');
      if(details&&expanded)details.open=true;
      if(focused)view.body.querySelector(summaryFocus?'summary':'button')?.focus({preventScroll:true});
      view.panel.scrollTop=before;
    }
    for(const el of view.panel.querySelectorAll('[data-until]'))el.textContent=duration(Number(el.dataset.until));
  }
  for(const [name,label] of Object.entries(names)){
    const button=make(strip,'button','metric');
    button.type='button';button.dataset.id=name;
    button.setAttribute('aria-label',label);button.setAttribute('aria-expanded','false');
    button.setAttribute('aria-controls','panel-'+name);
    const glyph=make(button,'span');
    if(name==='kind')glyph.hidden=true;
    else if(name==='five'||name==='week')make(glyph,'b','',name==='five'?'5h':'7d');
    else if(name!=='context')icon(glyph,name);
    const value=make(button,'span','number');
    const unit=make(button,'span','small',name==='speed'?'t/s':'');
    if(name!=='speed')unit.hidden=true;
    const panel=make(root,'section','menu');
    panel.id='panel-'+name;panel.hidden=true;
    panel.setAttribute('role','dialog');panel.setAttribute('aria-label',label);
    const head=make(panel,'div','head');
    make(head,'span','',label);
    const exit=make(head,'button','exit');exit.type='button';
    exit.setAttribute('aria-label','关闭');icon(exit,'close');
    const body=make(panel,'div','body');
    const view={button,glyph,value,unit,panel,body,rev:null};
    entries.set(name,view);
    exit.onclick=dismiss;
    panel.onpointerenter=()=>{clearTimeout(leave);clearTimeout(hover)};
    panel.onpointerleave=later;
    button.onpointerenter=()=>{
      clearTimeout(hover);clearTimeout(leave);
      if(!pin)hover=setTimeout(()=>choose(name),selected?35:85);
    };
    button.onpointerleave=later;
    button.onclick=()=>pin&&selected===name?dismiss():choose(name,true);
    button.onkeydown=e=>{
      const keys=visibleKeys();
      if(['ArrowLeft','ArrowRight'].includes(e.key)){
        e.preventDefault();e.stopPropagation();
        const next=keys[(keys.indexOf(name)+(e.key==='ArrowLeft'?-1:1)+keys.length)%keys.length];
        entries.get(next).button.focus();choose(next,true);
      }
      if(e.key==='ArrowUp'){e.preventDefault();choose(name,true);view.body.querySelector('button')?.focus()}
    };
  }
  function visibleKeys(){
    return [...entries.keys()].filter(k=>!entries.get(k).button.hidden);
  }
  function detect(){
    if(dock)return dock.id?{current:dock.id}:null;
    for(const editor of document.querySelectorAll('.ProseMirror[contenteditable=true]')){
      if(!editor.offsetWidth||!editor.offsetHeight||editor.closest('[inert],[aria-hidden="true"]'))continue;
      const footer=editor.closest('[class*="ComposerLayoutFooter-"]')||editor.closest('form');
      if(!footer)continue;
      let node=footer;
      for(let i=0;i<10&&node;i++,node=node.parentElement){
        const tags=node.querySelectorAll('[data-above-composer-conversation-id]');
        if(!tags.length)continue;
        if(tags.length>1)break;
        const current=tags[0].getAttribute('data-above-composer-conversation-id').replace(/^local:/,'');
        if(/^[a-f0-9-]{36}$/i.test(current))return {footer,editor,current};
        break;
      }
    }
    return null;
  }
  function scan(){
    anchor=detect();
    if((anchor?.current??null)!==id){
      id=anchor?.current??null;attempts=1;data=null;queued=null;strip.hidden=true;dismiss();
      for(const view of entries.values())view.rev=null;
    }
    return id;
  }
  function position(){
    const view=open();if(!view)return;
    const b=view.button.getBoundingClientRect();
    const width=view.panel.offsetWidth;
    const left=Math.min(innerWidth-width-10,Math.max(10,Math.round(b.left+b.width/2-width/2)));
    view.panel.style.left=left+'px';
    const top=Math.min(b.top,dock?.layout?.menuTop??b.top);
    view.panel.style.bottom=(innerHeight-top+6)+'px';
    view.panel.style.maxHeight=Math.max(60,top-18)+'px';
  }
  function getGap(){
    if(dock)return dock.layout;
    if(!anchor?.footer.isConnected||!anchor.editor.offsetWidth||!data?.s){strip.hidden=true;dismiss();return}
    const box=anchor.footer.getBoundingClientRect(), edit=anchor.editor.getBoundingClientRect();
    const controls=[...anchor.footer.querySelectorAll('button,[role=button]')].map(el=>el.getBoundingClientRect())
      .filter(r=>r.width>0&&r.height>0&&r.top>=edit.bottom-5&&r.top<box.bottom);
    if(!controls.length){strip.hidden=true;dismiss();return}
    const cy=Math.max(...controls.map(r=>r.top+r.height/2));
    const row=controls.filter(r=>r.top<=cy&&r.bottom>=cy).sort((a,b)=>a.left-b.left);
    const gaps=row.map((r,i)=>[i?row[i-1].right:box.left+5,r.left]).sort((a,b)=>(b[1]-b[0])-(a[1]-a[0]));
    const [left,right]=gaps[0];
    if(right-left<122)return {left:box.left+8,right:box.right-8,cy:box.top-21};
    return {left,right,cy};
  }
  function fit(space,labels,estimate){
    strip.className='strip';
    for(const [k,item] of entries){
      item.button.hidden=false;
      item.value.textContent=labels[k];item.value.hidden=!labels[k];
      if(k==='speed')item.unit.hidden=false;
      if(k==='total'){
        item.unit.textContent=estimate;
        item.unit.hidden=!estimate;
      }
    }
    const fits=()=>strip.getBoundingClientRect().width<=space;
    if(fits())return;
    const hideValue=k=>{
      const item=entries.get(k);
      item.value.hidden=true;item.unit.hidden=true;
    };
    for(const k of ['speed','total','cache'])if(labels[k]==='—')hideValue(k);
    if(fits())return;
    entries.get('total').unit.hidden=true;
    if(fits())return;
    strip.classList.add('compact');
    if(fits())return;
    entries.get('speed').unit.hidden=true;
    for(const k of ['speed','cache','total']){
      if(fits())return;
      hideValue(k);
    }
    if(fits())return;
    // Reserve both full quota buttons first. Optional metrics keep their
    // original ordering, and a long chat label cannot displace either quota.
    strip.classList.add('mini');
    const gap=parseFloat(getComputedStyle(strip).columnGap);
    const widths=new Map([...entries].map(([k,v])=>[k,v.button.getBoundingClientRect().width]));
    let remaining=space-widths.get('five')-widths.get('week')-gap;
    for(const k of ['context','kind','total','cache','fp','speed']){
      const width=widths.get(k)+gap;
      entries.get(k).button.hidden=width>remaining;
      if(width<=remaining)remaining-=width;
    }
    if(remaining<0)strip.classList.add('quotas');
    if(open()?.button.hidden)dismiss();
  }
  function layout(){
    const bounds=getGap();
    if(!bounds||!data?.s){strip.hidden=true;dismiss();return}
    const {left,right,cy}=bounds,space=Math.floor(right-left-10);
    if(cy>innerHeight||cy<0){strip.hidden=true;dismiss();return}
    strip.hidden=false;
    const {s,h,report,resume}=data;
    const limit=mins=>{
      const w=getWindow(s,h,mins);
      return w&&w.end>Date.now()&&Number.isFinite(w.used)?Math.max(0,Math.round(100-w.used))+'%':'—';
    };
    const labels={kind:s.chat?.short||(s.kind==='cloud'?'云端':s.kind&&s.kind!=='local'?'待识别':'本地'),speed:Number.isFinite(s.rate)?s.rate.toFixed(1):'—',total:s.total,cache:s.cache,
      fp:'',five:limit(300),week:limit(10080),context:''};
    if(s.kind&&s.kind!=='local')labels.total=Number.isFinite(s.visible)?'≈'+Math.round(s.visible):'—';
    const estimate=s.kind==='local'&&Number.isFinite(s.totals?.total)&&Number.isFinite(h?.current?.usd)&&
      !(h.loading&&!h.current.total)?money(h.current.usd):'';
    const ctx=entries.get('context');
    if(!ctx.glyph.childNodes.length||ctx.fraction!==s.fraction){
      ctx.glyph.replaceChildren();ring(ctx.glyph,s.fraction);ctx.fraction=s.fraction;
    }
    ctx.button.setAttribute('aria-label','上下文窗口 '+s.context);
    const sampled=report?.model===s.model&&(!report?.provider||s.provider===report.provider)?report?.state:null;
    const observed=s.model&&h?.evidence?.model===s.model&&h.evidence.fp;
    entries.get('fp').button.dataset.tone=s.mismatch||sampled==='疑似差异'?'warn':sampled==='行为相符'||s.fp&&!s.awaitingRecord||observed?'ok':'';
    entries.get('five').button.dataset.tone=resume?.enabled?'ok':parseFloat(labels.five)<=10?'warn':'';
    entries.get('week').button.dataset.tone=parseFloat(labels.week)<=10?'warn':'';
    const signature=JSON.stringify([space,labels,estimate]);
    if(signature!==strip.dataset.layout){
      strip.dataset.layout=signature;
      fit(space,labels,estimate);
    }
    const width=strip.getBoundingClientRect().width;
    // Very small legacy host regions can be narrower than the two quotas.
    const above=width>space;
    strip.style.left=Math.max(4,Math.floor(Math.min(right,innerWidth)-width-5))+'px';
    strip.style.top=Math.round(above?Math.max(0,cy-52):cy-14)+'px';
    position();
  }
  const escape=e=>{if(e.key==='Escape'&&selected){e.stopPropagation();dismiss()}};
  const outside=e=>{if(!e.composedPath().includes(host))dismiss()};
  const schedule=()=>{if(!frame)frame=requestAnimationFrame(()=>{frame=null;layout()})};
  const observer=new ResizeObserver(schedule);
  let observed;
  document.addEventListener('keydown',escape,true);document.addEventListener('pointerdown',outside,true);
  window.addEventListener('resize',schedule);
  const api={
    version:3,dismiss,
    returnTo(name){
      if(strip.hidden||!entries.has(name))return;
      entries.get(name).button.focus({preventScroll:true});
      choose(name,true);
    },
    wake(){
      dismiss();strip.removeAttribute('data-layout');
      for(const view of entries.values())view.rev=null;
      layout();
    },
    poll(){
      // The native host owns this document. Timers resume before the first
      // poll after sleep, so never destroy a hosted widget on elapsed time.
      if(!dock){clearTimeout(watch);watch=setTimeout(()=>api.dispose(),30000)}
      scan();const ask=queued;queued=null;return {id,ask};
    },
    update(target,s,h,report,resume,activation){
      if(scan()!==target)return;
      if(displayTurn!==s?.turnId){displayTurn=s?.turnId;for(const v of entries.values())v.rev=null}
      if(resume?.enabled&&Number.isInteger(resume.count))attempts=resume.count;
      data=s?{s,h,report,resume,activation}:null;
      if(observed!==anchor?.footer){
        observer.disconnect();observed=anchor?.footer;if(observed)observer.observe(observed);
      }
      layout();paint();
    },
    inspect(){return {active:!!anchor,visible:!strip.hidden,width:strip.offsetWidth,
      items:visibleKeys(),panel:selected,expanded:root.querySelectorAll('.menu:not([hidden])').length}},
    dispose(){
      clearTimeout(watch);clearInterval(clock);dismiss();cancelAnimationFrame(frame);observer.disconnect();
      window.removeEventListener('resize',schedule);
      document.removeEventListener('keydown',escape,true);document.removeEventListener('pointerdown',outside,true);
      dock?.dispose?.();controller.dispose();host.remove();delete window[key];
    }
  };
  window[key]=api;
  if(dock)dock.setup(api,strip,root,layout,{make,icon});
  clock=setInterval(()=>{if(selected)paint()},1000);
  return api.poll();
}
