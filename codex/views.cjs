// Construct only text nodes from dynamic data, never markup from a conversation.
module.exports=function makeDashboardViews(doc){
  const names={kind:'聊天种类',speed:'输出速度',total:'用量',cache:'缓存命中率',fp:'模型指纹',five:'5 小时额度',week:'每周额度',context:'上下文窗口'};
  const path={
    kind:'M4 5h16v11H9l-5 4z',
    speed:'M2 17a10 10 0 1 1 20 0M12 14l5-6M11 15a1 1 0 1 0 2 0a1 1 0 1 0-2 0',
    total:'M3 7l9-4 9 4-9 4-9-4zm0 5 9 4 9-4M3 17l9 4 9-4',
    cache:'M4 10V4m0 6h6M4 10a8 8 0 1 1 1 7M9 14l2 2 5-6',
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
  function segments(p,values,percentages=false,compact=false){
    const list=values.filter(([,n])=>finite(n)&&n>0),sum=list.reduce((a,[,n])=>a+n,0);
    if(!sum)return note(p,'等待下一次用量记录');
    const a=make(p,'div','track');
    const legend=compact?make(p,'div','usage-legend'):p;
    for(const [k,n,c] of list){
      const b=make(a,'i');b.style.flex=String(n);b.style.background=color(c);b.title=k+' '+pct(n/sum);
      row(legend,k,(percentages?pct(n/sum)+'   ·   ':'')+count(n),c);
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
  function outlook(p,w){
    const now=Date.now(), hit=finite(w.eta)&&w.eta>now&&w.eta<w.end;
    if(!hit&&!finite(w.leftAtReset))return false;
    const samples=(w.recent||[]).filter(([x,y])=>finite(x)&&finite(y)&&x<=now);
    const at=w.at||now,prior=samples.length>1&&samples[0][0]<at;
    const from=prior?samples[0][0]:at;
    const point=prior?Math.max(51,Math.min(111,292*(at-from)/(w.end-from))):4;
    const x=ms=>ms<=at&&prior?4+(point-4)*(ms-from)/(at-from):
      point+(292-point)*(ms-at)/Math.max(1,w.end-at);
    const y=pct=>63-Math.min(100,Math.max(0,pct))*0.55;
    const endX=hit?x(w.eta):292,endY=hit?63:y(w.leftAtReset),startY=y(100-w.used);
    const dest=hit?'耗尽 '+stamp(w.eta):'重置时剩余 '+Math.round(w.leftAtReset)+'%';
    const plot=make(p,'div','projection');
    const graph=vector(plot,'svg',{viewBox:'0 0 296 70',width:'100%',role:'img','aria-label':'预计'+dest});
    const tint=hit?'gold':'teal';
    const path=(d,attrs)=>vector(graph,'path',{d,fill:'none','stroke-linecap':'round','stroke-linejoin':'round',...attrs});
    for(const top of [8,35.5,63])path('M4 '+top+' H292',{stroke:color('line'),'stroke-width':1});
    if(hit)vector(graph,'rect',{x:endX,y:8,width:Math.max(0,292-endX),height:55,fill:color('red'),opacity:.1,rx:3});
    if(prior){
      const trace=samples.map(([ms,v],i)=>(i?'L':'M')+x(ms)+' '+y(v)).join(' ');
      path(trace+' L'+point+' 63 H4 Z',{fill:color('teal'),opacity:.12});
      path(trace,{stroke:color('teal'),'stroke-width':2});
      path('M'+point+' 7 V63',{stroke:color('hint'),'stroke-dasharray':'2 4'});
    }
    path('M'+point+' '+startY+' L'+endX+' '+endY+' V63 H'+point+'Z',{fill:color(tint),opacity:.09});
    path('M'+point+' '+startY+' L'+endX+' '+endY,{stroke:color(tint),'stroke-width':2.1,'stroke-dasharray':'5 4'});
    if(hit)path('M'+endX+' 9 V63',{stroke:color('red'),'stroke-dasharray':'2 3'});
    for(const [cx,cy,c] of [[point,startY,'teal'],[endX,endY,hit?'red':'teal']])
      vector(graph,'circle',{cx,cy,r:3.7,fill:color(c),stroke:color('paper'),'stroke-width':1.5});
    const axis=make(plot,'div','axis');
    make(axis,'span','',prior?'实测 → 预测':'当前 '+Math.round(100-w.used)+'%');
    make(axis,'span',hit?'warn':'ok',hit?'预计耗尽 '+stamp(w.eta).slice(-5):dest);
    make(axis,'span','','重置 '+stamp(w.end).slice(-5));
    return true;
  }
  function chatInfo(p,s,type,remote){
    const info=s.chat||{};
    big(p,type,info.mode||'');
    row(p,'会话位置',info.history||(remote?'待识别':'本机线程'),'blue');
    row(p,'任务环境',info.run||(remote?'待识别':'当前项目目录'),'teal');
    if(info.host)row(p,'主机类型',info.host);
    if(info.route)row(p,'活动路由',info.route);
    row(p,'识别依据',info.why||(remote?'当前窗口':'本机线程匹配'));
    row(p,'模型选择',s.model||info.mode);
    row(p,'统计来源',remote?'当前窗口与账号额度':'本机会话记录');
    if(remote)row(p,'可见文字估算',finite(s.visible)?'≈ '+count(s.visible)+' Token':'—');
    else row(p,'本轮状态',s.running?'执行中':'等待输入');
    const details=make(p,'details','guide');
    make(details,'summary','','9 种常见场景与判断方式');
    const items=[
      ['dot','Dot','独立主对话，可管理多个任务'],
      ['chat','ChatGPT 云端','ChatGPT 会话目录，历史可同步'],
      ['work','云端 Work','ChatGPT 云端的 Work 会话'],
      ['linked','云端 + 电脑','连接标记，可用获准的本机工具'],
      ['legacy','Work 本地','本机 Work 线程，历史留在电脑'],
      ['local','Codex Local','本机线程，在项目目录工作'],
      ['tree','Worktree','此电脑，在独立工作树修改'],
      ['cloud','Codex Cloud','durable 主机，独立云端任务'],
      ['ssh','Codex SSH','SSH 主机，远程目录执行']
    ];
    for(const [code,label,text] of items){
      const item=make(details,'div','route'+(info.code===code?' active':''));
      make(item,'b','',label);make(item,'span','',text);
    }
    note(details,'Instant 和 Thinking 表示推理方式。临时聊天单独标记。');
  }
  function retention(p,r){
    const span=ms=>ms>=3600000?(ms/3600000).toFixed(1)+' 小时':ms>=60000?Math.round(ms/60000)+' 分钟':Math.round(ms/1000)+' 秒';
    section(p,'缓存保留',r?.expires?'服务端时间':'同模型历史估算');
    if(r?.expires)row(p,'缓存到期',stamp(r.expires,true)+(r.expires<=Date.now()?' · 已过期':''));
    if(r?.policy)row(p,'保留策略',r.policy);
    if(!r?.n){
      if(!r?.expires)note(p,'等待同模型连续调用');
      return;
    }
    if(!r.expires){
      if(r.typical){
        row(p,'预计可复用','约 '+span(r.typical),'teal');
        if(r.at)row(p,'预计复用至',stamp(r.at+r.typical));
      }else if(r.until)row(p,'预计复用间隔','短于 '+span(r.until));
      else row(p,'预计复用间隔','样本积累中');
    }
    if(r.longest)row(p,'最长观测命中',span(r.longest));
    section(p,'按调用间隔看复用率',r.threads+' 个会话 · '+count(r.n)+' 组');
    for(const b of r.bins){
      const item=make(p,'div','reuse');
      make(item,'span','',b.label);
      rail(item,b.hits/b.n,b.hits/b.n>=.5?'teal':'gold');
      make(item,'span','',b.hits+'/'+b.n);
      make(item,'b','',b.hits<b.n&&b.hits/b.n>=.995?'<100%':Math.round(100*b.hits/b.n)+'%');
    }
    note(p,'复用按命中上次输入的一半以上统计');
  }
  function usagePanel(p,s,h,remote,type){
    const session=make(p,'div','usage-session');
    if(remote){
      big(session,finite(s.visible)?'≈ '+count(s.visible):'—','可见文字 · Token 估算');
      row(session,'当前会话',type);row(session,'模型选择',s.model||s.chat?.mode);
    }else{
      const t=s.totals||{},cost=h?.current;
      const title=make(session,'div','section-title','当前会话');
      if(finite(s.calls))make(title,'span','dim',count(s.calls)+' 次调用');
      const top=make(session,'div','usage-top');
      big(top,count(t.total),'Token');
      const price=make(top,'div','usage-cost');
      make(price,'span','dim','API 等价费用');
      make(price,'strong','',!h||h.loading&&!cost?.total?'计算中…':money(cost?.usd));
      segments(session,[[finite(t.cached)?'未缓存输入':'全部输入',t.input-(t.cached??0),'blue'],
        ['缓存输入',t.cached,'teal'],['输出',t.output,'purple']],false,true);
      row(session,'本轮消耗',count(s.turn));
      row(session,'最近调用',count(s.last?.total));
      if(h?.rates){
        const r=h.rates;
        row(session,'每百万 Token','入 $'+r.input+' · 缓 $'+r.cached+' · 出 $'+r.output);
      }
      if(cost?.unpriced)note(session,short(cost.unpriced)+' Token 未定价','warn');
    }
    const history=make(p,'div','usage-history');
    section(history,'本机历史',finite(h?.sessions)?count(h.sessions)+' 个会话':'');
    if(!h||h.loading&&!h.all?.total){note(history,'正在汇总本地会话…');return}
    if(h.days?.length){
      const chart=make(history,'div','plot');
      const axis=make(history,'div','axis');
      const reset=()=>{
        axis.replaceChildren();
        make(axis,'span','',h.days[0].date.slice(5));
        make(axis,'span','','近 '+h.days.length+' 天');
        make(axis,'span','','今天');
      };
      reset();chart.onpointerleave=reset;
      const peak=Math.max(1,...h.days.map(d=>d.total));
      for(const day of h.days){
        const slot=make(chart,'span');
        const col=make(slot,'i');
        col.style.height=Math.max(3,day.total/peak*100)+'%';
        if(!day.total)col.style.background=color('rail');
        slot.onpointerenter=()=>{
          axis.replaceChildren();
          make(axis,'span','',day.date.slice(5));
          make(axis,'span','',count(day.total)+' Token');
          make(axis,'span','',money(day.usd));
        };
      }
    }
    const table=make(history,'table','usage-table');
    const header=make(make(table,'thead'),'tr');
    for(const label of ['时段','Token','API 等价费用'])make(header,'th','',label);
    const body=make(table,'tbody');
    for(const [label,period] of [['今日',h.today],['近 7 天',h.week],['累计',h.all]]){
      const tr=make(body,'tr');
      make(tr,'th','',label).scope='row';
      make(tr,'td','',count(period?.total));
      make(tr,'td','',money(period?.usd));
    }
    const more=make(history,'details','guide');
    make(more,'summary','','历史构成'+(h.models?.length?'与模型分布':''));
    row(more,'输入 / 缓存',count(h.all?.input)+' / '+count(h.all?.cached));
    row(more,'输出',count(h.all?.output));
    if(h.models?.length){
      section(more,'模型分布','按 Token');
      for(const m of h.models.slice(0,4)){
        row(more,m.model,short(m.total));
        rail(more,m.total/(h.all?.total||1),'blue');
      }
    }
    if(h.skipped||h.all?.unpriced||h.pricesInvalid)note(history,[
      h.skipped?'跳过 '+h.skipped+' 份记录':'',h.all?.unpriced?short(h.all.unpriced)+' Token 未定价':'',h.pricesInvalid?'自定义费率无效':''].filter(Boolean).join(' · '),'warn');
    if(h.loading)note(history,'同步中…');
  }
  function render(key,p,data,action){
    const {s,h,resume,activation}=data;
    const report=!data.report?.model||data.report.model===s.model&&(!data.report.provider||data.report.provider===s.provider)?data.report:null;
    const t=s.totals||{}, l=s.last||{};
    if(s.reading)note(p,'正在读取当前会话…');
    if(s.partial)note(p,'部分记录缺失','warn');
    const remote=s.kind!=='local'&&!!s.kind;
    const type=s.chat?.label||(s.kind==='cloud'?'ChatGPT 云端':remote?'待识别会话':'Codex Local');
    if(key==='kind'){
      chatInfo(p,s,type,remote);
    }else if(key==='total'){
      usagePanel(p,s,h,remote,type);
    }else if(remote&&['speed','context','cache'].includes(key)){
      if(key==='cache'){
        row(p,'会话命中率','未返回用量');row(p,'当前模型',s.model||s.chat?.mode);
        retention(p,h?.retention);
      }else{
        big(p,finite(s.visible)?'≈ '+short(s.visible):'—','可见文字 · Token');
        row(p,'当前类型',type);row(p,'模型选择',s.model||s.chat?.mode);
      }
    }else if(key==='speed'){
      big(p,finite(s.rate)?s.rate.toFixed(1):'—','Token / 秒');
      series(p,s.trend,'speed','blue',' t/s');
      section(p,'生成表现');
      const rates=s.trend.map(x=>x.speed).filter(x=>finite(x));
      row(p,'近期平均',rates.length?(rates.reduce((a,b)=>a+b,0)/rates.length).toFixed(1)+' t/s':'—');
      row(p,'最近完成轮首字延迟',finite(s.ttft)?(s.ttft/1000).toFixed(2)+' 秒':'—');
      row(p,'上次调用输出',count(l.output)+' Token');
    } else if(key==='cache'){
      big(p,pct(t.cache),'会话累计');
      rail(p,t.cache,'teal');
      row(p,'缓存读取',count(t.cached));
      row(p,'全部输入',count(t.input));
      row(p,'最近调用命中',pct(l.cache));
      series(p,s.trend,'cache','teal','');
      retention(p,h?.retention);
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
      }
    } else if(key==='fp'){
      const mismatch=s.mismatch;
      make(p,'span','badge '+(mismatch?'warn':''),remote?'缺少当前调用记录':s.awaitingRecord?'等待本轮返回记录':mismatch?'型号记录不一致':s.requested&&s.reported?'请求与记录型号一致':'缺少型号记录');
      row(p,remote?'模型选择':'请求模型',s.requested);row(p,'记录模型',s.awaitingRecord?'—':s.reported);
      row(p,'提供方 / 推理',(s.provider||'—')+' / '+(s.effort||'默认'));
      row(p,'服务端指纹',s.awaitingRecord?'—':s.fp||'未提供');
      const ev=s.model&&h?.evidence?.model===s.model?h.evidence:null;
      section(p,'被动核对','实时');
      if(ev){
        row(p,ev.model,ev.threads+' 个会话 · '+count(ev.calls)+' 次');
        const checked=ev.matched+ev.mismatches;
        if(checked){
          rail(p,ev.matched/checked,ev.mismatches?'gold':'teal');
          row(p,'型号相符 / 差异',count(ev.matched)+' / '+count(ev.mismatches));
        }
        if(ev.fp){row(p,'最近服务端指纹',ev.fp);row(p,'指纹变化线索',count(ev.changes))}
        row(p,'记录更新',stamp(ev.at,true));
      }else note(p,'等待首条记录');
      if(h?.style?.model&&h.style.model===s.model){
        const v=h.style;
        row(p,'最近完整回复风格',finite(v.rank)?v.changed?'偏离较大':'未见明显偏离':'基线积累中');
        if(finite(v.rank))rail(p,v.rank,v.changed?'gold':'blue');
        row(p,'风格距离',finite(v.rank)?'P'+Math.round(v.rank*100)+' · '+v.n+' 条参考':v.n+' / 10 条');
      }
      section(p,'同模型行为采样',report?.at||'可选');
      if(report){
        if(report.model)row(p,report.auto?'5h 激活采样':'最近采样',report.model+' · '+(report.effort||'默认'));
        note(p,report.state,report.state==='行为相符'?'ok':report.busy?'':'warn');
        const list=report.candidates|| (report.top?[{model:report.top,weight:report.weight}]:[]);
        for(const c of list.slice(0,3)){
          row(p,c.model,c.weight+'%');rail(p,c.weight/100,c.model===s.model?'teal':'blue');
        }
      }
      if(remote)return
      const button=make(p,'button','action',report?.busy?'检测中…':report?.top?'重新检测':'检测模型指纹');
      button.disabled=!!report?.busy||!s.model||!s.provider||s.reading;
      button.onclick=e=>{if(e.isTrusted&&!button.disabled){button.disabled=true;action('probe')}};
    } else {
      const minutes=key==='five'?300:10080;
      const w=getWindow(s,h,minutes);
      const valid=w&&w.end>Date.now()&&finite(w.used);
      const remain=valid?Math.max(0,100-w.used):null;
      big(p,valid?Math.round(remain)+'%':'—','剩余额度');
      rail(p,remain/100,!valid?'hint':remain<=10?'red':remain<=25?'gold':'teal');
      row(p,'本地重置时间',stamp(w?.end,true));
      if(w?.end)row(p,'距重置',duration(w.end)).dataset.until=w.end;
      section(p,'消耗预测',w?.threads!=null?w.threads+' 个会话 · '+(w.samples||0)+' 个样本':'');
      const plotted=valid&&outlook(p,w);
      if(valid&&finite(w.perHour))row(p,'消耗速率',w.perHour.toFixed(2)+'% / 小时');
      if(valid&&w.eta&&w.eta<w.end&&w.eta>Date.now()){
        row(p,'预计耗尽',stamp(w.eta));
        row(p,'还能使用',duration(w.eta)).dataset.until=w.eta;
      }else if(!plotted)note(p,valid?(w.reason||'采样中'):'等待刷新');
      if(key==='five'){
        section(p,'自动激活',activation?.legacy?'单次预约':activation?.enabled?'长期开启':'');
        const start=make(p,'button','toggle activate');
        start.setAttribute('role','switch');start.setAttribute('aria-checked',activation?.enabled?'true':'false');
        make(start,'span','',activation?.legacy?'下次重置后采样':'每次 5h 重置后检测指纹');make(start,'i','switch');
        start.disabled=!activation?.enabled&&(!!activation?.busy||!activation?.canArm);
        start.onclick=e=>{if(e.isTrusted&&!start.disabled){start.disabled=true;action(activation?.enabled?'deactivate':'activate')}};
        if(activation?.enabled&&activation.model)row(p,'采样模型',activation.model);
        if(activation?.enabled&&activation.end)row(p,'下次激活',stamp(activation.end));
        if(activation?.message)note(p,activation.message);
        if(remote){section(p,'任务续跑');note(p,'请在本机 Codex 会话中预约');return}
        const armed=!!resume?.enabled;
        section(p,'任务续跑',armed?'剩余 '+(resume.remaining??1)+' / '+(resume.count??1)+' 次':resume?.nextTurn?'下一轮任务':'当前任务');
        const picker=make(p,'div','attempts');
        make(picker,'span','','最多续跑');
        const group=make(picker,'div','stepper');
        const minus=make(group,'button','','−');
        const value=make(group,'output');
        const plus=make(group,'button','','+');
        minus.setAttribute('aria-label','减少续跑次数');plus.setAttribute('aria-label','增加续跑次数');
        let attempts=armed?resume.count||1:data.attempts||1;
        const refresh=()=>{
          value.textContent=attempts+' 次';
          minus.disabled=armed||attempts<=1;plus.disabled=armed||attempts>=10;
        };
        for(const [el,delta] of [[minus,-1],[plus,1]]){
          el.type='button';
          el.onclick=e=>{
            if(!e.isTrusted||el.disabled)return;
            attempts=Math.max(1,Math.min(10,attempts+delta));
            action('count',attempts);refresh();
          };
        }
        refresh();
        const locked=resume?.draftChars?('已锁定聊天栏内容 · '+count(resume.draftChars)+' 字'):'已锁定「继续」';
        note(p,resume?.enabled?locked:'聊天栏可预填文字，留空发送「继续」','resume-hint');
        const button=make(p,'button','toggle resume');
        button.setAttribute('role','switch');button.setAttribute('aria-checked',resume?.enabled?'true':'false');
        make(button,'span','','5h 额度恢复后自动继续');make(button,'i','switch');
        button.disabled=resume?.phase==='sending'||!resume?.enabled&&!resume?.canArm;
        button.onclick=e=>{if(e.isTrusted&&!button.disabled){button.disabled=true;action(resume?.enabled?'cancel':'arm')}};
        if(resume?.message)note(p,resume.message);
      }
    }
  }
  return {names,make,icon,ring,render,duration,getWindow,short,money};
}
