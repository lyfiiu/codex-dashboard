// Construct only text nodes from dynamic data, never markup from a conversation.
module.exports=function makeDashboardViews(doc){
  const names={kind:'聊天类型',speed:'输出速度',total:'会话用量',cache:'缓存命中率',history:'历史用量',fp:'模型指纹',five:'5 小时额度',week:'每周额度',context:'上下文窗口'};
  const path={
    kind:'M4 5h16v11H9l-5 4z',
    speed:'M2 17a10 10 0 1 1 20 0M12 14l5-6M11 15a1 1 0 1 0 2 0a1 1 0 1 0-2 0',
    total:'M3 7l9-4 9 4-9 4-9-4zm0 5 9 4 9-4M3 17l9 4 9-4',
    cache:'M4 10V4m0 6h6M4 10a8 8 0 1 1 1 7M9 14l2 2 5-6',
    history:'M4 20V10m5 10V4m6 16V8m5 12V13',
    fp:'M4 6a9 9 0 0 1 16 5v3M3 12v-1m4 8c1-2 1-5 1-7a4 4 0 0 1 8 0c0 3 0 6-1 9m-4 0c1-3 1-6 1-9M4 17l1-6m14 7v1',
    close:'M6 6l12 12M18 6L6 18'
  };
  const color=k=>'var(--'+k+')';
  const finite=Number.isFinite;
  const count=n=>finite(n)?n.toLocaleString('en-US'):'—';
  const pct=n=>finite(n)?(n*100).toFixed(1)+'%':'—';
  const short=n=>finite(n)?n.toLocaleString('en-US',{notation:'compact',maximumFractionDigits:1}):'—';
  const money=n=>finite(n)?'$'+n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:n<.1?4:2}):'未定价';
  const pad=x=>String(x).padStart(2,'0');
  const stamp=(t,seconds=false)=>{
    if(!finite(t))return '—';
    const d=new Date(t);
    return pad(d.getMonth()+1)+'/'+pad(d.getDate())+' '+pad(d.getHours())+':'+pad(d.getMinutes())+(seconds?':'+pad(d.getSeconds()):'');
  };
  const duration=t=>{
    const x=Math.ceil((t-Date.now())/1000);
    if(!(x>0))return '等待刷新';
    return (x>=86400?Math.floor(x/86400)+' 天 ':'')+pad(Math.floor(x/3600)%24)+':'+pad(Math.floor(x/60)%60)+':'+pad(x%60);
  };
  function make(parent,tag,cls='',value){
    const e=doc.createElement(tag);
    if(cls)e.className=cls;
    if(value!==undefined)e.textContent=value;
    parent.append(e);return e;
  }
  function vector(parent,tag,attrs={}){
    const e=doc.createElementNS('http://www.w3.org/2000/svg',tag);
    for(const [k,v] of Object.entries(attrs))e.setAttribute(k,v);
    parent.append(e);return e;
  }
  function icon(parent,key){
    const s=vector(parent,'svg',{width:15,height:15,viewBox:'0 0 24 24','aria-hidden':'true'});
    vector(s,'path',{d:path[key],fill:'none',stroke:'currentColor','stroke-width':1.8,'stroke-linecap':'round','stroke-linejoin':'round'});
  }
  function ring(parent,fraction,large=false){
    const size=large?76:18;
    const t=large?6:2.2,r=(size-t-1)/2,len=2*Math.PI*r;
    const f=Math.min(1,Math.max(0,fraction||0));
    const s=vector(parent,'svg',{width:size,height:size,viewBox:'0 0 '+size+' '+size,'aria-hidden':'true'});
    const attrs={cx:size/2,cy:size/2,r,fill:'none','stroke-width':t};
    vector(s,'circle',{...attrs,stroke:color('rail')});
    if(f>0)vector(s,'circle',{...attrs,stroke:f>=.92?color('red'):f>=.8?color('gold'):large?color('ink'):'currentColor',
      'stroke-dasharray':(len*f)+' '+len,transform:'rotate(-90 '+size/2+' '+size/2+')'});
    return s;
  }
  function row(parent,label,value,c){
    const line=make(parent,'div','row'),l=make(line,'span','key');
    if(c)make(l,'i','dot').style.background=color(c);
    make(l,'span','',label);
    return make(line,'span','value',value??'—');
  }
  function big(parent,val,unit){
    const n=make(parent,'div','big',val);
    if(unit)make(n,'small','',unit);
  }
  function section(parent,name,meta){
    make(parent,'div','rule');
    const n=make(parent,'div','section-title',name);
    if(meta)make(n,'span','dim',meta);
  }
  const note=(p,v,cls='')=>make(p,'div','caption '+cls,v);
  function rail(p,f,tone='blue'){
    const a=make(p,'div','rail');
    const b=make(a,'i');
    b.style.width=Math.min(100,Math.max(0,(f||0)*100))+'%';b.style.background=color(tone);
  }
  function segments(p,values,percentages=false){
    const list=values.filter(([,n])=>finite(n)&&n>0),sum=list.reduce((a,[,n])=>a+n,0);
    if(!sum)return note(p,'等待下一次用量记录');
    const a=make(p,'div','track');
    for(const [k,n,c] of list){
      const b=make(a,'i');b.style.flex=String(n);b.style.background=color(c);b.title=k+' '+pct(n/sum);
      row(p,k,(percentages?pct(n/sum)+'   ·   ':'')+count(n),c);
    }
  }
  function series(p,points,key,tone,unit){
    const src=points.filter(x=>finite(x[key])).slice(-24);
    if(src.length<2)return;
    const v=src.map(x=>x[key]),max=Math.max(...v),min=Math.min(...v);
    const y=n=>50-(n-min)/Math.max(.000001,max-min)*41;
    const svg=vector(p,'svg',{class:'trend',viewBox:'0 0 292 56',preserveAspectRatio:'none'});
    for(const i of [9,29,50])vector(svg,'path',{d:'M0 '+i+'H292',stroke:color('line'),'stroke-dasharray':'3 3'});
    const d=v.map((n,i)=>(i?'L':'M')+(2+i*288/(v.length-1))+','+y(n)).join('');
    vector(svg,'path',{d:d+'L290,55H2Z',fill:color(tone),opacity:'.09'});
    vector(svg,'path',{d,fill:'none',stroke:color(tone),'stroke-linecap':'round','stroke-linejoin':'round','stroke-width':1.8});
    vector(svg,'circle',{cx:290,cy:y(v.at(-1)),r:2.8,fill:color(tone)});
    const axis=make(p,'div','axis');
    make(axis,'span','','最近 '+v.length+' 次调用');
    const fmt=n=>key==='cache'?pct(n):n.toFixed(1);
    make(axis,'span','',fmt(min)+' – '+fmt(max)+unit);
  }
  const getWindow=(s,h,minutes)=>{
    const hWin=h?.windows?.find(x=>x.minutes===minutes);
    const local=s?.limits?.find(x=>x.minutes===minutes);
    return hWin&&(!local||hWin.at>=s.limitAt||hWin.end===local.end)?hWin:local;
  };
  function render(key,p,data,action){
    const {s,h,report,resume,activation}=data;
    const t=s.totals||{}, l=s.last||{};
    if(s.reading)note(p,'正在读取当前会话…');
    if(s.partial)note(p,'部分记录无法读取，以下为可用数据。','warn');
    const remote=s.kind!=='local'&&!!s.kind;
    const type=s.kind==='cloud'?'云端聊天':s.kind==='unlinked'?'本地 · 未关联':remote?'待识别会话':'本地 Codex';
    if(key==='kind'){
      big(p,type,'');
      row(p,'模型选择',s.model);
      row(p,'统计来源',remote?'当前窗口与账号额度':'本机会话记录');
      if(remote){
        row(p,'可见文字估算',finite(s.visible)?'≈ '+count(s.visible)+' Token':'—');
        note(p,'仅估算聊天区域可见文字，可能包含界面文本。云端未提供的缓存、上下文和费用留空。');
      }else row(p,'本轮调用状态',s.running?'执行中':'等待输入');
      note(p,'5h 和每周额度汇总同一订阅下的对话。历史 Token 统计仅覆盖本地记录。');
    }else if(remote&&['speed','context','cache','total'].includes(key)){
      big(p,finite(s.visible)?'≈ '+short(s.visible):'—','可见文字 · Token');
      row(p,'当前类型',type);row(p,'模型选择',s.model);
      note(p,'未获得本地调用明细。仅估算当前可见文字，无法推算实际用量、缓存命中或上下文占比。');
    }else if(key==='speed'){
      big(p,finite(s.rate)?s.rate.toFixed(1):'—','Token / 秒');
      series(p,s.trend,'speed','blue',' t/s');
      section(p,'生成表现');
      const rates=s.trend.map(x=>x.speed).filter(x=>finite(x));
      row(p,'近期平均',rates.length?(rates.reduce((a,b)=>a+b,0)/rates.length).toFixed(1)+' t/s':'—');
      row(p,'最近完成轮首字延迟',finite(s.ttft)?(s.ttft/1000).toFixed(2)+' 秒':'—');
      row(p,'上次调用输出',count(l.output)+' Token');
      note(p,s.generated?'按本地生成事件的时间差估算。':'按相邻记录估算，可能包含工具执行和等待时间。');
    } else if(key==='total'){
      big(p,count(t.total),'Token');
      segments(p,[[finite(t.cached)?'未缓存输入':'全部输入',t.input-(t.cached??0),'blue'],['缓存输入',t.cached,'teal'],['输出',t.output,'purple']]);
      section(p,'当前会话',s.calls+' 次调用');
      row(p,'本轮消耗',count(s.turn));
      row(p,'最近调用',count(l.total));
      row(p,'API 等价费用',h?.loading&&!h?.current?.total?'计算中…':money(h?.current?.usd));
      if(h?.current?.unpriced)note(p,short(h.current.unpriced)+' Token 缺少适用费率，未计入。');
      if(h?.rates){
        const r=h.rates;
        note(p,r.source+(r.extended?' · 长上下文':'')+' · 每百万 Token（美元） · 输入 '+r.input+' / 缓存 '+r.cached+' / 输出 '+r.output+'。');
      }
      note(p,'按 API 费率估算，不代表订阅实际扣款。');
    } else if(key==='cache'){
      big(p,pct(t.cache),'会话累计');
      rail(p,t.cache,'teal');
      row(p,'缓存读取',count(t.cached));
      row(p,'全部输入',count(t.input));
      row(p,'最近调用命中',pct(l.cache));
      series(p,s.trend,'cache','teal','');
      note(p,'命中率按缓存读取量占总输入量的比例计算。');
    } else if(key==='context'){
      const top=make(p,'div','inline'),dial=make(top,'div','dial');
      ring(dial,s.fraction,true);
      make(dial,'strong','',finite(s.fraction)?Math.round(s.fraction*100)+'%':'—');
      const right=make(top,'div','facts');
      row(right,'已用',count(l.total));
      row(right,'剩余',count(Math.max(0,s.capacity-l.total)));
      row(right,'窗口',count(s.capacity));
      section(p,'上下文构成','估算 · Token');
      const parts=s.parts||{};
      segments(p,[['系统与工具定义',parts.system,'blue'],['用户输入',parts.user,'teal'],['模型回复',parts.assistant,'purple'],
        ['工具交互',parts.tools,'gold'],['压缩摘要',parts.summary,'red'],['未分类',parts.other,'hint']],true);
      section(p,'上下文压缩',s.compactions+' 次');
      if(s.compactions){
        row(p,'上次压缩',stamp(s.compactedAt,true));
        row(p,'压缩前 → 下次调用',count(s.before)+' → '+count(s.after));
        if(s.before>s.after&&finite(s.after))row(p,'净减少',count(s.before-s.after)+' Token');
      }else note(p,'本地记录中尚无压缩事件。');
      note(p,'总量取最近一次调用。各类占比按本地可见内容长度估算，隐藏指令、图片等计入未分类或存在偏差。');
    } else if(key==='history'){
      if(!h||h.loading&&!h.all?.total){note(p,'正在汇总本地会话…');return}
      big(p,short(h.all?.total),'Token · '+count(h.sessions)+' 个本地会话');
      row(p,'历史 API 等价费用',money(h.all?.usd));
      if(!remote)row(p,'当前会话',short(h.current?.total??s.totals?.total)+'  ·  '+money(h.current?.usd));
      if(h.days?.length){
        const chart=make(p,'div','plot');
        const peak=Math.max(1,...h.days.map(d=>d.total));
        for(const day of h.days){
          const col=make(chart,'i');
          col.style.height=Math.max(3,day.total/peak*100)+'%';
          if(!day.total)col.style.background=color('rail');
          col.title=day.date+' · '+count(day.total)+' Token · '+money(day.usd);
        }
        const axis=make(p,'div','axis');make(axis,'span','',h.days[0].date.slice(5));make(axis,'span','','近 14 天');make(axis,'span','','今天');
      }
      row(p,'今日',short(h.today?.total)+'  ·  '+money(h.today?.usd));
      row(p,'近 7 天',short(h.week?.total)+'  ·  '+money(h.week?.usd));
      section(p,'历史合计','Token');
      row(p,'全部消耗',count(h.all?.total));row(p,'输入 / 缓存',short(h.all?.input)+' / '+short(h.all?.cached));row(p,'输出',count(h.all?.output));
      if(h.models?.length){
        section(p,'模型分布','按 Token');
        for(const m of h.models.slice(0,4)){row(p,m.model,short(m.total));rail(p,m.total/h.all.total,'blue')}
      }
      if(h.skipped||h.all?.unpriced||h.pricesInvalid)note(p,[
        h.skipped?'跳过 '+h.skipped+' 份记录':'',h.all?.unpriced?short(h.all.unpriced)+' Token 未定价':'',h.pricesInvalid?'自定义费率无效':''].filter(Boolean).join(' · '),'warn');
      note(p,h.loading?'正在同步本机记录…':'仅统计本地记录。API 换算金额仅供参考。');
    } else if(key==='fp'){
      const mismatch=s.mismatch;
      make(p,'span','badge '+(mismatch?'warn':''),remote?'缺少当前调用记录':s.awaitingRecord?'等待本轮返回记录':mismatch?'型号记录不一致':s.requested&&s.reported?'请求与记录型号一致':'缺少型号记录');
      row(p,remote?'模型选择':'请求模型',s.requested);row(p,'记录模型',s.awaitingRecord?'—':s.reported);
      row(p,'提供方 / 推理',(s.provider||'—')+' / '+(s.effort||'默认'));
      row(p,'服务端指纹',s.awaitingRecord?'—':s.fp||'未提供');
      const ev=h?.evidence||h?.latest;
      section(p,'被动核对','随对话更新 · 无额外请求');
      if(ev){
        row(p,ev.model,ev.threads+' 个会话 · '+count(ev.calls)+' 次');
        const checked=ev.matched+ev.mismatches;
        if(checked){
          rail(p,ev.matched/checked,ev.mismatches?'gold':'teal');
          row(p,'型号相符 / 差异',count(ev.matched)+' / '+count(ev.mismatches));
        }
        if(ev.fp){row(p,'最近服务端指纹',ev.fp);row(p,'指纹变化线索',count(ev.changes))}
        row(p,'记录更新',stamp(ev.at,true));
        if(remote||ev.model!==s.model)note(p,'以上为其他本地对话的记录。');
      }else note(p,'等待同账号的本地调用记录。');
      if(h?.style){
        const v=h.style;
        row(p,'最近完整回复风格',finite(v.rank)?v.changed?'偏离较大':'未见明显偏离':'基线积累中');
        if(finite(v.rank))rail(p,v.rank,v.changed?'gold':'blue');
        note(p,finite(v.rank)?'与 '+v.n+' 条同型号、相近语言的历史回复相比，风格距离处于第 '+Math.round(v.rank*100)+' 百分位。内容与格式会影响结果，不能据此判定换模。':'已有 '+v.n+' 条参考回复，至少需 10 条。仅统计标点和排版特征。');
      }
      note(p,'服务端缺失指纹时只能核对记录中的型号。型号相同无法证明实际模型身份。');
      section(p,'共享行为采样',report?.at||'可选');
      if(report){
        if(report.model)row(p,report.auto?'5h 激活采样':'最近采样',report.model+' · '+(report.effort||'默认'));
        if(report.other)note(p,'其他会话的采样，仅供参考。');
        note(p,report.state,report.state==='行为相符'?'ok':report.busy?'':'warn');
        const list=report.candidates|| (report.top?[{model:report.top,weight:report.weight}]:[]);
        for(const c of list.slice(0,3)){
          row(p,c.model,c.weight+'%');rail(p,c.weight/100,c.model===s.model?'teal':'blue');
        }
        if(report.reason)note(p,report.reason);
      }
      if(remote){note(p,'此处仅共享本地测试结果，不对当前聊天发送探针。');return}
      const button=make(p,'button','action',report?.busy?'检测中…':report?.top?'重新检测':'检测模型指纹');
      button.disabled=!!report?.busy||!s.model||!s.provider||s.reading;
      button.onclick=e=>{if(e.isTrusted&&!button.disabled){button.disabled=true;action('probe')}};
      note(p,!s.model||!s.provider?'需要本地模型及提供方记录，请先完成一次调用。':'确认后通过 CLI 单独采样一次，会消耗额度。库内权重只反映本次行为相似度，无法证明模型身份。');
    } else {
      const minutes=key==='five'?300:10080;
      const w=getWindow(s,h,minutes);
      const valid=w&&w.end>Date.now()&&finite(w.used);
      const remain=valid?Math.max(0,100-w.used):null;
      big(p,valid?Math.round(remain)+'%':'—','剩余额度');
      rail(p,remain/100,!valid?'hint':remain<=10?'red':remain<=25?'gold':'teal');
      row(p,'本地重置时间',stamp(w?.end,true));
      if(w?.end)row(p,'距重置',duration(w.end)).dataset.until=w.end;
      row(p,'采样时间',stamp(w?.at||s.limitAt));
      section(p,'跨对话消耗预测',w?.samples?w.samples+' 个样本':'');
      if(w?.threads!=null)row(p,'同账号汇总',w.threads+' 个会话 · 账号额度');
      if(valid&&finite(w.perHour))row(p,'近期速度',w.perHour.toFixed(2)+' 百分点/小时');
      if(valid&&w.eta&&w.eta<w.end&&w.eta>Date.now()){
        row(p,'预计耗尽',stamp(w.eta));
        row(p,'预计还能用',duration(w.eta)).dataset.until=w.eta;
      }else note(p,valid?(w.reason||'样本不足，暂无法估算。'):'请等待新的额度记录。');
      if(key==='five'){
        section(p,'5h 倒计时激活',activation?.end?stamp(activation.end):'一次');
        const start=make(p,'button','toggle activate');
        start.setAttribute('role','switch');start.setAttribute('aria-checked',activation?.enabled?'true':'false');
        make(start,'span','','重置后自动测试一次指纹');make(start,'i','switch');
        start.disabled=!!activation?.busy||(!activation?.enabled&&!activation?.canArm);
        start.onclick=e=>{if(e.isTrusted&&!start.disabled){start.disabled=true;action(activation?.enabled?'deactivate':'activate')}};
        if(activation?.model)row(p,'本地采样模型',activation.model);
        note(p,(activation?.enabled||activation?.canArm||activation?.busy||activation?.message?.includes('采样')?activation.message:'需要可核验的本地订阅模型和下次重置时间')+'。会消耗额度，计时以服务端为准。');
        if(remote)return;
        section(p,'本轮任务续跑');
        const draft=make(p,'textarea','draft');
        draft.placeholder='额度恢复后发送的内容';draft.rows=2;draft.maxLength=1600;
        draft.setAttribute('aria-label','自动继续消息');
        draft.value=resume?.text??data.draft??'继续';
        draft.disabled=!!resume?.enabled;
        draft.oninput=()=>action('draft',draft.value);
        draft.onfocus=()=>action('focus');
        const button=make(p,'button','toggle');
        button.setAttribute('role','switch');button.setAttribute('aria-checked',resume?.enabled?'true':'false');
        make(button,'span','','本轮耗尽后自动继续一次');make(button,'i','switch');
        button.disabled=!resume?.enabled&&!resume?.canArm;
        button.onclick=e=>{if(e.isTrusted&&!button.disabled){button.disabled=true;action(resume?.enabled?'cancel':'arm',draft.value)}};
        note(p,(resume?.message||'仅在任务运行时或因限额中断后可开启')+'。需保持桌面端与看板运行。');
      }
    }
  }
  return {names,make,icon,ring,render,duration,getWindow,short,money};
}
