// Aggregate lengths only. The public state never contains prompt or tool content.
function weight(text) {
  if (typeof text!=='string'||text.startsWith('data:image')) return 0;
  // Heuristic for mixed Latin/code and CJK. Bound the amount of work per item.
  const sample=text.slice(0,4096);
  const wide=sample.match(/[\u3040-\u9fff\uac00-\ud7af]/g)?.length||0;
  return Math.round(text.length*(.26+.55*wide/Math.max(1,sample.length)));
}

function item(stats,p) {
  if (!p) return;
  const add=(key,n)=>{if(n>0)stats[key]=(stats[key]||0)+n};
  if (p.type==='message'){
    const key=p.role==='assistant'?'assistant':p.role==='user'?'user':'system';
    for (const part of Array.isArray(p.content)?p.content:[p.content]){
      add(key,weight(typeof part==='string'?part:part?.text));
    }
  } else if(p.type==='additional_tools'){
    add('system',weight(JSON.stringify(p.tools||[])));
  } else if(p.type?.endsWith('_call_output')){
    if(Array.isArray(p.output))for(const part of p.output)add('tools',weight(part?.text));
    else add('tools',weight(p.output?.content??p.output));
  } else if(p.type?.endsWith('_call')){
    add('tools',weight(p.arguments||p.input));
  } else if(p.type==='reasoning'){
    for(const part of p.summary||[])add('assistant',weight(part?.text));
  }
}

export function observeContext(s,event,at){
  const p=event.payload;
  s.weights??={};
  if(event.type==='session_meta'){
    s.base=weight(p.base_instructions?.text||p.base_instructions);
    s.weights.system=s.base;
  }
  if(event.type==='response_item')item(s.weights,p);
  const kind=p.item?.type?.toLowerCase().replaceAll('_','');
  const compacted=event.type==='compacted';
  const marker=compacted||event.type==='event_msg'&&(
    p.type==='context_compacted'||p.type==='item_completed'&&kind==='contextcompaction'
  );
  if(!marker)return;
  // A completed item, legacy event and persisted compaction may describe the same reset.
  if(!s.awaitingCompact || (at-s.compactedAt)>30000){
    s.compactions=(s.compactions||0)+1;
    s.compactedAt=at;
    s.beforeCompact=s.last?.total;
    s.afterCompact=null;
    s.awaitingCompact=true;
    s.weights={system:s.base||0};
  }
  if(compacted){
    s.weights={system:s.base||0};
    if(Array.isArray(p.replacement_history)&&p.replacement_history.length){
      for(const part of p.replacement_history)item(s.weights,part);
    }else s.weights.summary=weight(p.message);
  }
}

export function snapshotContext(s,last){
  if(s.awaitingCompact){
    s.afterCompact=last.total;
    s.awaitingCompact=false;
  }
  const total=last.total;
  const weights=s.weights||{};
  const sum=Object.values(weights).reduce((a,b)=>a+b,0);
  const scale=sum?Math.min(1,total/sum):0;
  const parts={};
  let rest=total;
  for(const [name,value] of Object.entries(weights)){
    parts[name]=Math.floor(value*scale);
    rest-=parts[name];
  }
  if(rest>0)parts.other=rest;
  s.composition=parts;
}
