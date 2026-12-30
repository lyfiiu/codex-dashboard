// The dialog never receives the editor's text, files or quoted references.
module.exports=function createDialog(root,api,{make,icon},reply){
  let intent,active,timer;
  const copy={
    probe:['检测模型指纹？','开始检测'],
    activate:['开启 5h 自动激活？','开启'],
    arm:['开启任务续跑？','确认开启']
  };
  function discard(){
    clearTimeout(timer);
    intent=null;
    if(active){
      const {element}=active;
      active=null;
      if(element.open)element.close();
      element.remove();
    }
  }
  function prepare(ask){
    if(!Object.hasOwn(copy,ask.what))return ask;
    discard();
    const origin=Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('');
    const request={...ask,origin};
    intent={request};
    timer=setTimeout(discard,10_000);
    return request;
  }
  function sync(q,id,state,handledOrigin){
    if(!intent)return;
    const {request}=intent;
    if(!state||request.id!==id||request.turnId!==state.turnId||request.model!==state.model||
       request.provider!==state.provider||request.effort!==state.effort)return discard();
    if(!q||q.origin!==request.origin){
      if(active||handledOrigin===request.origin)discard();
      return;
    }
    if(q.kind!==request.what||!q.ticket||!(q.expiresAt>Date.now())||
       (q.kind==='arm'&&q.count!==request.count))return discard();
    if(active?.ticket===q.ticket)return;
    if(active)return discard();
    api.dismiss();
    const element=make(root,'dialog','confirm-dialog');
    active={ticket:q.ticket,element};
    element.setAttribute('aria-labelledby','dashboard-question');
    element.setAttribute('aria-describedby','dashboard-explanation');
    const [title,label]=copy[q.kind];
    const topic=q.kind==='probe'?'fp':'five';
    const head=make(element,'div','confirm-head');
    make(head,'h2','',title).id='dashboard-question';
    const close=make(head,'button','confirm-close');
    close.setAttribute('aria-label','关闭');icon(close,'close');
    const body=make(element,'div','confirm-body');
    const detail=make(body,'div','confirm-description');
    detail.id='dashboard-explanation';
    if(q.kind==='arm'){
      detail.textContent=(q.nextTurn?'下一轮任务':'当前任务')+'因 5h 额度耗尽而暂停时，额度恢复后会回到此会话，点击聊天栏的发送键。';
      const block=make(body,'div','confirm-preview');
      const heading=make(block,'div','confirm-meta');
      make(heading,'span','','续跑内容');
      make(heading,'span','','最多 '+q.count+' 次');
      make(block,'div','confirm-text','发送届时的草稿，保留附件和引用。\n留空则发送「继续」。');
      make(body,'div','confirm-note','每次续跑沿用原任务权限并消耗额度。');
    }else{
      const probe=q.kind==='probe';
      detail.append(probe?'将向 ':'每次 5h 额度重置后，用 ');
      const model=make(detail,'b','',q.model);
      model.dir='ltr';
      detail.append(probe?' 发送一组独立测试题，检测会消耗额度。':' 自动检测一次模型指纹。');
      make(body,'div','confirm-note',probe?'测试不包含当前聊天内容。':'每次检测会消耗额度。重启后仍生效，可在 5h 面板关闭。');
    }
    const footer=make(element,'div','confirm-footer');
    make(footer,'span','confirm-once','仅首次确认');
    const cancel=make(footer,'button','confirm-cancel','取消');
    const accept=make(footer,'button','confirm-accept',label);
    cancel.autofocus=true;
    for(const el of [close,cancel,accept])el.type='button';
    function decide(yes){
      if(active?.element!==element)return;
      const ok=yes&&element.open&&element.isConnected&&Date.now()<q.expiresAt;
      discard();
      if(reply({...request,what:'answer',ticket:q.ticket,accept:ok}))api.returnTo(topic);
    }
    // Native modality keeps focus and clicks inside the decision. Never
    // treat programmatic clicks, Enter on open, or dismissal as approval.
    accept.onclick=e=>{if(e.isTrusted)decide(true)};
    close.onclick=cancel.onclick=()=>decide(false);
    element.oncancel=e=>{e.preventDefault();decide(false)};
    element.onclose=()=>decide(false);
    element.onkeydown=e=>e.stopPropagation();
    const outside=e=>{
      const r=element.getBoundingClientRect();
      return e.target===element&&(e.clientX<r.left||e.clientX>=r.right||e.clientY<r.top||e.clientY>=r.bottom);
    };
    let backdrop=false;
    element.onpointerdown=e=>{backdrop=outside(e)};
    element.onclick=e=>{if(backdrop&&outside(e))decide(false)};
    clearTimeout(timer);timer=setTimeout(()=>decide(false),q.expiresAt-Date.now());
    try{
      element.showModal();
      cancel.focus({preventScroll:true});
      const text=body.querySelector('.confirm-text');
      if(text&&text.scrollHeight>text.clientHeight)text.tabIndex=0;
    }catch{decide(false)}
  }
  return {prepare,sync,discard};
}
