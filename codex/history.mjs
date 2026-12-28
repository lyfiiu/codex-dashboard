// Rollout adapter for lifetime metrics. The index lives in memory; it contains
// numeric aggregates, model names and quota samples only. No prompt cache on disk.
import { createReadStream } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {cacheMeta,observeCache,estimateRetention} from './retention.mjs';
import {sampleStyle,styleChange} from './passive.mjs';
import * as zlib from 'node:zlib';

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR, LONG = 272_000;
const zero = () => ({input:0, cached:0, output:0, total:0, usd:null, unpriced:0});
const count = n => Number.isSafeInteger(n) && n >= 0;
const validName = s => typeof s === 'string' && /^[\w.][\w.:/-]{0,127}$/.test(s);
const configPath = join(process.env.LOCALAPPDATA || homedir(), 'CodexDashboard', 'pricing.json');
const source = 'OpenAI Standard';
const standard = (input, cached, output, write) => ({
  input, cached, output, write, threshold:LONG,
  long:{input:2*input, cached:2*cached, output:1.5*output, write:write==null?undefined:2*write}
});
// USD per million tokens. Source, model coverage and thresholds in PRICING.md.
const prices = new Map([
  ['gpt-6.3-astra',standard(8,0.40,40,10)],
  ['gpt-6.2-astra',standard(8,0.40,40,10)],
  ['gpt-6.2-sol',standard(2,0.10,10,2.50)],
  ['gpt-6.1-sol',standard(2,0.10,10,2.50)],
  ['gpt-6.1-terra',standard(1,0.05,5,1.25)],
  ['gpt-6-astra',standard(10,1,50,12.50)],
  ['gpt-6-sol',standard(2,0.20,10,2.50)],
  ['gpt-6-luna',standard(0.10,0.01,0.50,0.125)],
  ['gpt-5.6-terra',standard(2,0.20,12)],
  ['gpt-5.6-luna',standard(0.20,0.02,1.20)],
  ['gpt-5.6-sol',standard(5,0.50,30,6.25)]
]);

function tier(value) {
  const {input,cached,output,write} = value;
  const valid = n => Number.isFinite(n) && n >= 0 && n <= 1e9;
  if (![input,cached,output].every(valid) || (write !== undefined && !valid(write))) throw Error('Invalid rates');
  return {input,cached,output,write};
}

export async function readPrices(path=configPath) {
  const info = await stat(path);
  if (info.size > 65536) throw Error('Rate table too large');
  const raw = JSON.parse((await readFile(path,'utf8')).replace(/^\uFEFF/,''));
  if (!raw || Array.isArray(raw) || typeof raw !== 'object') throw Error('Invalid rate table');
  const map = new Map();
  for(const [key,value] of Object.entries(raw)){
    if(!validName(key))throw Error('Invalid model');
    const entry=tier(value);
    if(value.long || value.threshold !== undefined){
      if(!count(value.threshold)||!value.threshold)throw Error('Invalid threshold');
      Object.assign(entry,{threshold:value.threshold,long:tier(value.long)});
    }
    map.set(key,entry);
  }
  return map;
}

export function ratesFor(model,input=0,custom){
  const entry=custom?.get(model) || prices.get(model);
  if(!entry)return null;
  const extended=!!entry.long && input>entry.threshold;
  const {input:base,cached,output,write}=extended?entry.long:entry;
  return {input:base,cached,output,write,extended,source:custom?.has(model)?'自定义':source};
}

// Cached tokens, cache writes and reasoning are subsets, never additions.
export function estimate(model,usage,custom){
  const {input,output,cached,write=0}=usage;
  const rate=ratesFor(model,input,custom);
  if(!rate || !count(input) || !count(output) ||
     (!count(cached) && rate.input!==rate.cached && input>0) ||
     !count(write) || (write>0 && rate.write==null) || (cached??0)+write>input)return null;
  return ((input-(cached??0)-write)*rate.input+(cached??0)*rate.cached+
    write*(rate.write??0)+output*rate.output)/1e6;
}

function day(timestamp,delta=0){
  const date=new Date(timestamp);
  date.setDate(date.getDate()+delta);
  return [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
}

function accumulate(target,x) {
  for(const k of ['input','output','cached','total','unpriced'])target[k]+=x[k]??0;
  if(x.usd!=null)target.usd=(target.usd??0)+x.usd;
}

function add(aggregate,model,stamp,usage,custom){
  const label=validName(model)?model:'未知型号';
  const usd=estimate(label,usage,custom);
  const amount={...usage,usd,unpriced:usd==null?usage.total:0};
  accumulate(aggregate.sum,amount);
  const date=day(stamp);
  for(const [map,key] of [[aggregate.days,date],[aggregate.models,label]]){
    if(!map.has(key))map.set(key,zero());
    accumulate(map.get(key),amount);
  }
}

function totals(raw){
  if(!raw)return null;
  const {input_tokens:input,output_tokens:output,cached_input_tokens:cached,
         total_tokens:total=input+output,cache_write_input_tokens:write=0}=raw;
  if(!count(input)||!count(output)||!count(total))return null;
  return {input,output,total,cached:count(cached)&&cached<=input?cached:null,write};
}

function difference(after,before){
  const {input,output,total}=after;
  if(input<before.input||output<before.output||total<=before.total)return null;
  return {input:input-before.input,output:output-before.output,total:total-before.total,
    cached:count(after.cached)&&count(before.cached)&&after.cached>=before.cached?after.cached-before.cached:null,
    write:(after.write??0)-(before.write??0)};
}

const aggregate=()=>({sum:zero(),models:new Map(),days:new Map()});
function merge(target,src){
  accumulate(target.sum,src.sum);
  for(const field of ['days','models']){
    for(const [k,value] of src[field]){
      if(!target[field].has(k))target[field].set(k,zero());
      accumulate(target[field].get(k),value);
    }
  }
}
const sorted=map=>Array.from(map,([model,x])=>({model,...x})).sort((x,y)=>y.total-x.total);

// Unknown gaps are never billed at the last model's rates. This also keeps
// a short request from becoming "long" merely because the thread is long.
function capture(index,after,last,model,at,custom){
  const delta=difference(after,index.prev);
  if(!delta)return;
  const missing=last && difference(delta,last);
  if(missing)add(index,null,at,missing,custom);
  const useLast=last && (missing||last.total===delta.total&&last.input===delta.input&&last.output===delta.output);
  add(index,model,at,useLast?{...last,cached:last.cached??(missing?null:delta.cached)}:delta,custom);
  index.prev=after;
}

function sample(index,window,at){
  const {minutes,end,used}=window;
  if(!Number.isFinite(at)||!count(minutes)||!minutes||!Number.isFinite(end)||at>end||
    !Number.isFinite(used)||used<0||used>100)return;
  // Keep the last observation per minute. Deduplicate poll ticks and logs.
  const slot=minutes+':'+Math.floor(at/MIN);
  if((index.samples.get(slot)?.at??-1)<at)index.samples.set(slot,{minutes,end,used,at});
}

function processRow(index,event,custom,now){
  const p=event.payload;
  if(!p)return;
  if(event.type==='session_meta'){
    if(p.id===index.id || p.session_id===index.id){
      index.owner=typeof p.creator_account_id==='string'?p.creator_account_id:null;
      index.user=p.creator_user_id;
      index.provider=p.model_provider;
      index.fork=!!p.forked_from_id;
    }
    return;
  }
  if(event.type==='compacted'||event.type==='event_msg'&&(p.type==='context_compacted'||
     p.type==='item_completed'&&/^context_?compaction$/i.test(p.item?.type)))index.cacheLast=null;
  if(event.type==='turn_context'){
    if(index.model!==p.model)index.cacheLast=null;
    index.model=validName(p.model)?p.model:null;
    index.effort=validName(p.effort)?p.effort:null;
    return;
  }
  const at=Date.parse(event.timestamp);
  if(!Number.isFinite(at))return;
  if(event.type==='response_item'&&!index.fork){
    const candidate=sampleStyle(p,at,index.model);
    if(candidate){index.styles.push(candidate);if(index.styles.length>100)index.styles.shift()}
    return;
  }
  const record=event.type==='token_usage_record';
  if(!record && !(event.type==='event_msg' && p.type==='token_count'))return;
  const total=totals(record?p.thread_token_usage:p.info?.total_token_usage);
  const last=totals(record?p.usage:p.info?.last_token_usage);
  if(record&&p.thread_id&&p.thread_id!==index.id){
    // A fork may include the original thread's snapshots.
    if(total&&total.total>index.prev.total)index.prev=total;
    return;
  }
  if(total&&(!index.fork||record&&p.thread_id===index.id)){
    const model=record&&validName(p.model)?p.model:index.model;
    if(record&&total.total===index.cacheTotal&&index.cacheLast){
      if(index.cacheLast.model!==model)index.cacheLast=null;
      else Object.assign(index.cacheLast,cacheMeta(p,at));
    }else if(record||!index.lastSignal)observeCache(index,p,last,at,model,total.total);
  }
  if(record && validName(p.model) && total?.total>(index.lastSignal||0)){
    index.lastSignal=total.total;
    const model=index.model||p.model;
    const info=index.signals.get(model)||{calls:0,matched:0,mismatches:0,changes:0};
    info.calls++;
    if(index.model===p.model)info.matched++;
    else if(index.model)info.mismatches++;
    const fp=p.system_fingerprint??p.metadata?.system_fingerprint??p.usage_metadata?.metadata?.system_fingerprint;
    if(validName(fp)&&p.model===model){
      if(info.fp&&info.fp!==fp)info.changes++;
      info.fp=fp;info.fpAt=at;
    }
    index.signals.set(model,{...info,model,reported:p.model,at,effort:index.effort});
  }
  if(total){
    if(index.fork&&index.prev.total===0&&last&&last.total<total.total){
      index.prev=difference(total,last)??index.prev;
    }
    capture(index,total,last,record?p.model||index.model:index.model,at,custom);
  }
  const limits=p.rate_limits;
  if(at<now-DAY||!limits||limits.limit_id&&limits.limit_id!=='codex')return;
  for(const w of [limits.primary,limits.secondary]){
    if(w)sample(index,{minutes:w.window_minutes,end:w.resets_at*1000,used:w.used_percent},at);
  }
}

// Skip irrelevant lines before JSON decoding. Image/tool payloads may span
// many megabytes. Retain at most 4 MiB and never save unfinished lines.
const LINE_CAP=4*1024*1024;
async function readEvents(file,index,custom,now,compressed){
  const source=createReadStream(file,{start:compressed?0:index.offset,end:index.size-1,highWaterMark:128*1024});
  let stream=source, tail=Buffer.alloc(0), overflow=false;
  if(compressed){
    const decoder=zlib.createZstdDecompress();
    source.on('error',e=>decoder.destroy(e));
    stream=source.pipe(decoder);
  }
  try{
    for await(const chunk of stream){
      let start=0;
      for(;;){
        const end=chunk.indexOf(10,start);
        const part=chunk.subarray(start,end<0?chunk.length:end);
        if(tail.length+part.length>LINE_CAP)overflow=true;
        if(end<0){
          if(!overflow&&part.length)tail=tail.length?Buffer.concat([tail,part]):part;
          if(!compressed&&overflow){index.offset+=tail.length+part.length;tail=Buffer.alloc(0)}
          break;
        }
        if(!compressed)index.offset+=tail.length+part.length+1;
        if(!overflow){
          const line=tail.length?Buffer.concat([tail,part]):part;
          const prefix=line.toString('utf8',0,Math.min(line.length,384));
          if(/"(session_meta|turn_context|token_usage_record|token_count|compacted|context_compacted)"/.test(prefix)||prefix.includes('"item_completed"')&&/context_?compaction/i.test(prefix)||prefix.includes('"response_item"')&&prefix.includes('"assistant"')){
            let event;
            try{event=JSON.parse(line.toString())}catch{}
            if(event)processRow(index,event,custom,now);
          }
        }
        start=end+1;overflow=false;tail=Buffer.alloc(0);
      }
    }
    if(!overflow&&tail.length){
      let event;try{event=JSON.parse(tail.toString())}catch{}
      if(event){
        processRow(index,event,custom,now);
        if(!compressed)index.offset+=tail.length;
      }
    }
  }finally{source.destroy()}
}

async function discover(root,files,archived){
  let skipped=0;
  const pending=[root];
  while(pending.length){
    const folder=pending.pop();
    let names;
    try{names=await readdir(folder,{withFileTypes:true})}
    catch(e){if(e.code!=='ENOENT')skipped++;continue}
    for(const e of names){
      const path=join(folder,e.name);
      if(e.isDirectory()){pending.push(path);continue}
      if(!e.isFile())continue;
      const found=/^rollout-.*?([a-f0-9-]{36})\.jsonl(\.zst)?$/i.exec(e.name);
      if(!found)continue;
      const id=found[1].toLowerCase(),compressed=!!found[2];
      const priority=Number(archived)*2+Number(compressed);
      if(!files.has(id)||priority<files.get(id).priority)files.set(id,{id,path,compressed,priority});
    }
  }
  return skipped;
}

async function indexFile(file,prior,custom,now){
  const {path,id,compressed}=file;
  const {size,mtimeMs,ino}=await stat(path);
  const existing=prior&&path===prior.path&&ino===prior.ino;
  if(existing&&size===prior.size&&mtimeMs===prior.mtimeMs)return prior;
  if(compressed&&typeof zlib.createZstdDecompress!=='function')throw Error('Missing zstd support');
  const append=existing&&!compressed&&size>prior.size;
  const index={...aggregate(),path,id,size,mtimeMs,ino,samples:new Map(),signals:new Map(),cacheBins:new Map(),styles:[],offset:0,prev:zero()};
  if(append){
    merge(index,prior);
    Object.assign(index,{offset:prior.offset,prev:prior.prev,model:prior.model,owner:prior.owner,fork:prior.fork,effort:prior.effort,provider:prior.provider,user:prior.user,signals:structuredClone(prior.signals),lastSignal:prior.lastSignal,styles:prior.styles.slice(),
      cacheBins:structuredClone(prior.cacheBins),cacheTotal:prior.cacheTotal,cacheLast:prior.cacheLast});
    for(const [k,value] of prior.samples)if(value.at>now-DAY)index.samples.set(k,value);
  }
  if(size)await readEvents(path,index,custom,now,compressed);
  return index;
}

// Sampled percentages are rounded and timestamped, not a stream. Use a
// minute-bucket least-squares trend after the last drop. Expiry and refills
// are display-only; never trigger automated actions from this estimate.
export function forecast(window,observations,now=Date.now()){
  const {minutes,end,used,at}=window;
  const wide=minutes>300;
  const result={minutes,end,used,at,eta:null,perHour:null,samples:0,reason:''};
  const status=reason=>({...result,reason});
  if(!Number.isFinite(end)||!Number.isFinite(used)||!Number.isFinite(at)||!minutes||used<0||used>100||at>now+MIN)return status('暂无有效记录');
  if(now>=end)return status('等待重置后的读数');
  if(used===100)return status('额度已用尽');
  if(now-at>(wide?2*HOUR:15*MIN))return status('最近记录已过期');
  const since=Math.max(at-(wide?DAY:HOUR),end-minutes*MIN-2*MIN);
  const slots=new Map();
  for(const x of [...observations,window]){
    if(x.minutes!==minutes||Math.abs(x.end-end)>2*MIN||!Number.isFinite(x.used)||x.used<0||x.used>100||
        !Number.isFinite(x.at)||x.at<since||x.at>at)continue;
    const k=Math.floor(x.at/MIN);
    if((slots.get(k)?.at??-1)<=x.at)slots.set(k,x);
  }
  const points=[...slots.values()].sort((a,b)=>a.at-b.at);
  let start=0,steps=0;
  for(let i=1;i<points.length;i++){
    if(points[i].used<points[i-1].used){start=i;steps=0}
    if(points[i].used>points[i-1].used)steps++;
  }
  const data=points.slice(start);
  result.samples=data.length;
  const stride=Math.max(1,Math.ceil(data.length/30));
  result.recent=data.filter((_,i)=>i%stride===0||i===data.length-1).map(x=>[x.at,100-x.used]);
  if(data.length<3||at-data[0].at<(wide?15:2)*MIN)return status('采样中');
  if(steps<2)return status('变化不足');
  let sx=0,sy=0,sxy=0,sxx=0;
  for(const p of data){
    const x=(p.at-at)/HOUR;
    sx+=x;sy+=p.used;sxy+=x*p.used;sxx+=x*x;
  }
  const speed=(sxy-sx*sy/data.length)/(sxx-sx*sx/data.length);
  if(!Number.isFinite(speed)||speed<=0)return status('暂无稳定趋势');
  result.perHour=speed;
  const estimate=at+(100-used)*HOUR/speed;
  if(estimate<=now)return status('等待最新读数');
  if(estimate>=end){
    result.leftAtReset=Math.max(0,100-used-(end-at)*speed/HOUR);
    return status('预计重置前够用');
  }
  return {...result,eta:Math.round(estimate),reason:'按近期用量估算'};
}

export class History {
  constructor(home=process.env.CODEX_HOME||join(homedir(),'.codex'),pricePath=configPath){
    this.home=home;
    this.pricePath=pricePath;
    this.index=new Map();this.accountSamples=new Map();
    this.lastScan=0;
    this.custom=new Map();
    this.skipped=0;
    this.pricesInvalid=false;
    this.cache=null;
  }

  refresh(now=Date.now()){
    if(!this.pending){
      this.pending=this.scan(now).catch(()=>{this.skipped++;this.cache=null})
        .finally(()=>{this.pending=null;this.lastScan=now});
    }
    return this.pending;
  }

  async scan(now){
    let rates=new Map(),invalid=false;
    try{rates=await readPrices(this.pricePath)}catch(e){invalid=e.code!=='ENOENT'}
    const reset=JSON.stringify([...rates])!==JSON.stringify([...this.custom]);
    const files=new Map(), next=new Map();
    let skipped=await discover(join(this.home,'sessions'),files,false);
    skipped+=await discover(join(this.home,'archived_sessions'),files,true);
    // Bound concurrency and allow the desktop UI to update between files.
    const iterator=files.values();
    const worker=async()=>{
      for(const file of iterator){
        const previous=reset?undefined:this.index.get(file.id);
        try{next.set(file.id,await indexFile(file,previous,rates,now))}
        catch{skipped++;if(previous)next.set(file.id,previous)}
      }
    };
    await Promise.all([worker(),worker()]);
    this.index=next;this.custom=rates;this.pricesInvalid=invalid;
    this.cache=null;this.skipped=skipped;
  }

  observeAccount(account,now=Date.now()){
    if(!account?.owner||!account.user)return;
    const key=JSON.stringify([account.owner,account.user]);
    let index=this.accountSamples.get(key);
    if(!index)this.accountSamples.set(key,index={samples:new Map()});
    for(const [slot,w] of index.samples)if(w.at<now-DAY)index.samples.delete(slot);
    for(const w of account.windows)sample(index,w,account.at);
    this.cache=null;
  }
  snapshot(id,state={},now=Date.now()){
    if(!this.lastScan||now-this.lastScan>8_000)void this.refresh(now);
    const model=state?.reported||state?.requested||state?.model;
    const totals=state?.totals??state?.total;
    const entry=this.index.get(id);
    const owner=state.owner||entry?.owner, user=state.user||entry?.user;
    const provider=state.provider||entry?.provider;
    const selected=state.requested||model;
    const key=JSON.stringify([id,owner,user,provider,selected,totals?.total,state?.at,model,state?.cacheLast,state?.limitAt,state?.limits,
      Math.floor(now/30_000),day(now),this.lastScan]);
    if(this.cache?.key===key)return this.cache.value;
    const signals=new Map(),styles=[],cacheSources=[];
    const all=aggregate(), current=aggregate();
    let sessions=0;
    const observations=[...this.accountSamples.get(JSON.stringify([owner,user]))?.samples.values()||[]];
    const contributing=new Map();
    for(const item of this.index.values()){
      if(item.sum.total){sessions++;merge(all,item)}
      if(item===entry||owner&&item.owner===owner&&(!user||!item.user||item.user===user)){
        for(const value of item.samples.values())if(value.at>=now-DAY)observations.push(value);
        if(item.samples.size)contributing.set(item.id,item.samples);
        if(item.provider!==provider||item!==entry&&(!user||user!==item.user||!provider))continue;
        cacheSources.push(item);
        if(!selected)continue;
        styles.push(...item.styles.filter(x=>x.model===selected));
        for(const [name,x] of item.signals){
          if(name!==selected)continue;
          const agg=signals.get(name)||{model:name,threads:0,calls:0,matched:0,mismatches:0,changes:0,at:0};
          agg.threads++;agg.calls+=x.calls;agg.matched+=x.matched;agg.mismatches+=x.mismatches;agg.changes+=x.changes;
          if(x.at>agg.at)Object.assign(agg,{at:x.at,reported:x.reported,effort:x.effort});
          if(x.fpAt>(agg.fpAt||0)){
            if(agg.fp&&agg.fp!==x.fp)agg.changes++;
            agg.fp=x.fp;agg.fpAt=x.fpAt;
          }else if(x.fp&&agg.fp!==x.fp)agg.changes++;
          signals.set(name,agg);
        }
      }
    }
    if(entry)merge(current,entry);
    // The selected thread may have advanced since the last directory scan.
    if(totals?.total>(entry?.prev.total??0)){
      const live={...aggregate(),prev:entry?.prev??zero()};
      capture(live,totals,state.last,model,state.at??now,this.custom);
      merge(all,live);merge(current,live);
      if(!entry?.sum.total&&live.sum.total)sessions++;
    }
    const days=Array.from({length:14},(_,i)=>{
      const date=day(now,i-13);
      return {date,...(all.days.get(date)??zero())};
    });
    const week=zero();
    for(const d of days.slice(-7))accumulate(week,d);
    const newest=new Map();
    for(const w of state.limits||[])newest.set(w.minutes,{...w,at:state.limitAt});
    for(const sample of observations){
      if(sample.at>(newest.get(sample.minutes)?.at??0))newest.set(sample.minutes,sample);
    }
    const windows=[...newest.values()].map(w=>{
      const item=forecast(w,observations,now);
      const since=w.at-(w.minutes>300?DAY:HOUR);
      item.threads=[...contributing.values()].filter(samples=>[...samples.values()].some(
        p=>p.at>=since && p.minutes===w.minutes && Math.abs(p.end-w.end)<2*MIN)).length;
      return item;
    });
    const evidence=selected?signals.get(selected):undefined;
    const value={
      retention:estimateRetention(cacheSources,selected,entry?.cacheLast,state.cacheLast),
      evidence,style:selected?styleChange(styles,selected):null,loading:!this.lastScan,skipped:this.skipped,sessions,current:current.sum,
      all:all.sum,today:all.days.get(day(now))??zero(),week,days,
      models:sorted(all.models),currentModels:sorted(current.models),
      rates:ratesFor(model,state?.last?.input,this.custom),pricesInvalid:this.pricesInvalid,windows
    };
    this.cache={key,value};
    return value;
  }
}
