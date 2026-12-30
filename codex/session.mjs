import {cacheMeta} from './retention.mjs';
import { open, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { observeContext, snapshotContext } from './context.mjs';
import { requestCacheMetrics, tokenCount, percent, rate } from './format.mjs';

export const validId = id => typeof id==='string' && /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id);
const modelName = s => typeof s==='string' && /^[\w.][\w.:/-]{0,127}$/.test(s) ? s : null;
const compact = n => n==null ? '—' : Intl.NumberFormat('en-US',{notation:'compact',maximumFractionDigits:1}).format(n);

export function usage(raw) {
  if (!raw) return null;
  const input=tokenCount(raw.input_tokens), output=tokenCount(raw.output_tokens);
  if(input===null||output===null)return null;
  // Codex includes cache reads in input, AG Pulse expects uncached input.
  const c=tokenCount(raw.cached_input_tokens);
  const parts=c!==null && c<=input ? requestCacheMetrics({inputTokens:input-c,cacheReadTokens:c,apiProvider:'OPENAI'}) : null;
  return { input, output, total:tokenCount(raw.total_tokens)??input+output,
    cached:parts?.cachedTokens??null, cache:parts&&input?parts.cachedTokens/input:null };
}

export function consume(s, event) {
  const p=event.payload;
  if(!p)return;
  const time=Date.parse(event.timestamp);
  const compactions=s.compactions;
  observeContext(s,event,time);
  if(s.compactions!==compactions)s.cacheLast=null;
  if(event.type==='session_meta'){
    s.owner=p.creator_account_id;s.user=p.creator_user_id;
    s.provider=typeof p.model_provider==='string'&&/^[\p{L}\p{N}_.:-]{1,90}$/u.test(p.model_provider)?p.model_provider:null;
    s.capacity=tokenCount(p.context_window)??s.capacity;
  }
  if(event.type==='turn_context'){
    s.turnId=p.turn_id||s.turnId;
    if(s.requested!==p.model)s.cacheLast=null;
    s.requested=modelName(p.model);
    s.effort=modelName(p.effort);
  }
  if(event.type==='event_msg'){
    if(p.type==='task_started'){
      s.capacity=tokenCount(p.model_context_window)??s.capacity;
      s.turnNumber=(s.turnNumber||0)+1;s.started=time;s.startTotal=s.total?.total??0;s.first=null;s.running=true;
      s.turnId=p.turn_id;s.lastTurnRecord=null;s.errorCode=null;s.errorAt=null;s.turn=0;
    }
    if(p.type==='error'||p.error||p.type==='turn_error'){
      const reason=p.codex_error_info??p.error?.codex_error_info??p.error?.code??p.code;
      const code=typeof reason==='string'?reason:Object.keys(reason||{})[0];
      if(['usage_limit_exceeded','usageLimitExceeded'].includes(code)){
        s.errorCode=code;s.errorAt=time;s.running=false;
      }
    }
    if(p.type==='task_complete'||p.type==='turn_aborted'){
      s.running=false;
      s.finishedTurn=p.turn_id||s.turnId;
      s.ttft=tokenCount(p.time_to_first_token_ms)??s.ttft;
    }
    if(p.type==='item_completed'&&['Reasoning','AgentMessage'].includes(p.item?.type)
       && Number.isFinite(p.started_at_ms) && p.started_at_ms>(s.at??0))s.first??=p.started_at_ms;
    if(p.type==='token_count'){
      const l=p.rate_limits;
      if(l && (!l.limit_id||l.limit_id==='codex')&&(l.primary||l.secondary)){
        s.limits=[l.primary,l.secondary].filter(Boolean).map(w=>({
          used:w.used_percent,minutes:w.window_minutes,end:w.resets_at*1000}));
        s.limitAt=time;
      }
      s.capacity=tokenCount(p.info?.model_context_window)??s.capacity;
    }
  }
  const record=event.type==='token_usage_record';
  if(!record && !(event.type==='event_msg'&&p.type==='token_count'))return;
  const total=usage(record?p.thread_token_usage:p.info?.total_token_usage);
  const last=usage(record?p.usage:p.info?.last_token_usage);
  if(!total||!last)return;
  if(record&&(!s.total||total.total>=s.total.total)) {
    s.reported=modelName(p.model)??s.reported;
    s.cacheLast={model:s.reported,at:time,...cacheMeta(p,time)};
    s.fp=modelName(p.system_fingerprint??p.metadata?.system_fingerprint??p.usage_metadata?.metadata?.system_fingerprint);
    s.lastTurnRecord=p.turn_id||s.turnId;
  }
  if(!record&&total.total>(s.total?.total||0))s.cacheLast={model:s.requested,at:time,...cacheMeta(p,time)};
  // Both record kinds are cumulative snapshots. An event may arrive after a newer record.
  if(s.total&&total.total<=s.total.total)return;
  const seconds=(time-(s.first??Math.max(s.started||0,s.at||0)))/1000;
  s.tps=seconds>=0.25&&seconds<900&&last.output>0&&last.output/seconds<5000 ? last.output/seconds:null;
  s.generation=!!s.first;
  s.first=null;s.at=time;s.total=total;s.last=last;
  s.calls=(s.calls||0)+1;
  s.trend??=[];
  s.trend.push({speed:s.tps,cache:last.cache,context:last.total,at:time,output:last.output});
  if(s.trend.length>32)s.trend.shift();
  snapshotContext(s,last);
  s.turn=s.started?total.total-s.startTotal:null;
}

export function display(s,now=Date.now()){
  const t=s.total, l=s.last;
  const fraction=l&&s.capacity?l.total/s.capacity:null;
  const windows=(s.limits||[]).map(w=>{
    const key=w.minutes===300?'5h':w.minutes===10080?'7d':w.minutes>0?w.minutes+'m':'额度';
    const valid=w.end>now&&Number.isFinite(w.used);
    const value=valid?Math.max(0,100-w.used).toFixed(0)+'%':'—';
    return {short:key+' '+value};
  });
  const model=s.requested||s.reported;
  const speed=s.tps?rate(s.tps)+' t/s':'— t/s';
  return {model, kind:s.kind||'local',running:!!s.running, requested:s.requested, provider:s.provider, turnId:s.turnId, speed,
    reported:s.reported,effort:s.effort,fp:s.fp,
    calls:s.calls||0,turn:s.turn,totals:t,last:l,ttft:s.ttft,generated:s.generation,rate:s.tps,at:s.at,
    capacity:s.capacity,parts:s.composition,trend:s.trend||[],limits:s.limits||[],limitAt:s.limitAt,
    compactions:s.compactions||0,compactedAt:s.compactedAt,before:s.beforeCompact,after:s.afterCompact,
    reading:!!s.reading,partial:!!s.partial,
    total:compact(t?.total), cache:percent(t?.cache), context:percent(fraction), fraction,
    quota:windows.map(w=>w.short).join('  '),
    awaitingRecord:!!(s.turnId&&s.lastTurnRecord!==s.turnId),
    mismatch:!!((!s.turnId||s.lastTurnRecord===s.turnId)&&s.requested&&s.reported&&s.requested!==s.reported)};
}

export async function locate(id, home=process.env.CODEX_HOME||join(homedir(),'.codex')) {
  if(!validId(id))return;
  const date=parseInt(id.replaceAll('-','').slice(0,12),16);
  for(const d of [0,-1,1]){
    const parts=new Date(date+d*86400000).toISOString().slice(0,10).split('-');
    const folder=join(home,'sessions',...parts);
    const file=(await readdir(folder,{withFileTypes:true}).catch(()=>[]))
      .find(e=>e.isFile()&&e.name.startsWith('rollout-')&&e.name.endsWith('-'+id+'.jsonl'));
    if(file)return join(folder,file.name);
  }
}

// Stream the whole selected session once to count compactions and measure composition.
// Read in bounded chunks and yield after 16 MiB so switches remain responsive.
export class Reader {
  constructor(id,home){this.id=id;this.home=home;this.reset()}
  reset(){this.state={};this.offset=0;this.pending=Buffer.alloc(0);this.skip=false}
  async read(cancel=()=>false){
    this.file??=await locate(this.id,this.home);
    if(!this.file)return;
    const {size}=await stat(this.file);
    if(size<this.offset)this.reset();
    if(size===this.offset)return display(this.state);
    const fd=await open(this.file,'r');
    const until=Math.min(size,this.offset+16*1024*1024);
    try{
      while(this.offset<until&&!cancel()){
        const data=Buffer.alloc(Math.min(1024*1024,until-this.offset));
        const {bytesRead}=await fd.read(data,0,data.length,this.offset);
        if(!bytesRead)break;
        const all=this.pending.length?Buffer.concat([this.pending,data.subarray(0,bytesRead)]):data.subarray(0,bytesRead);
        let from=0;
        for(let pos=all.indexOf(10);pos!==-1;pos=all.indexOf(10,from)){
          if(!this.skip&&pos>from){
            try{consume(this.state,JSON.parse(all.toString('utf8',from,pos)))}catch{this.state.partial=true}
          }
          this.skip=false;
          from=pos+1;
        }
        if(all.length-from>12*1024*1024){this.state.partial=true;this.skip=true}
        this.pending=this.skip?Buffer.alloc(0):Buffer.from(all.subarray(from));
        this.offset+=bytesRead;
      }
      this.state.reading=this.offset<size;
      return display(this.state);
    }finally{await fd.close()}
  }
}
