// Numeric pairs only, within a single uninterrupted thread. No prompt text,
// cache keys, or cross-thread time differences enter these estimates.
const MIN=60_000;
const edges=[1,5,15,30,60,360,1440,Infinity];
const labels=['<1 分','1–5 分','5–15 分','15–30 分','30–60 分','1–6 时','6–24 时','≥24 时'];
export function cacheMeta(p,at){
  const sources=[p,p.metadata,p.usage,p.usage?.input_tokens_details,p.usage_metadata?.metadata,p.prompt_cache];
  let expires,policy;
  for(const obj of sources){
    if(!obj)continue;
    const raw=obj.prompt_cache_expires_at??obj.cache_expires_at??(obj===p.prompt_cache?obj.expires_at:null);
    if(raw!=null){
      const n=Number(raw);
      const ms=Number.isFinite(n)?n*(n<1e11?1000:1):Date.parse(raw);
      if(ms>=at&&ms<=at+31*86400_000)expires=ms;
    }
    const hint=obj.prompt_cache_retention??obj.prompt_cache_ttl??(obj===p.prompt_cache?obj.ttl:null);
    if(typeof hint==='string'&&/^(?:in_memory|\d{1,5}[smhd])$/.test(hint))policy=hint;
  }
  return {expires,policy};
}
export function observeCache(index,p,last,at,model,total){
  // token_count and token_usage_record often describe the same request.
  const prev=index.cacheLast;
  if(total<=index.cacheTotal)return;
  index.cacheTotal=total;
  index.cacheLast=null;
  if(!last||!model||!Number.isFinite(at))return;
  const {input,cached}=last;
  index.cacheLast={model,input,at,...cacheMeta(p,at)};
  if(!prev||prev.model!==model||!Number.isInteger(cached)||cached<0||cached>input||
     prev.input<1024||input<1024||input<prev.input*.95)return;
  const gap=at-prev.at;
  if(!(gap>0))return;
  const hit=cached>=Math.max(1024,prev.input*.5);
  let bins=index.cacheBins.get(model);
  if(!bins)index.cacheBins.set(model,bins=edges.map(()=>({n:0,hits:0,longest:0})));
  const bin=bins[edges.findIndex(n=>gap<n*MIN)];
  bin.n++;
  if(hit){bin.hits++;bin.longest=Math.max(bin.longest,gap)}
}
// Condense only the leading, fully hit short intervals. Estimate the
// retention time from the unmodified populations, never the merged row.
export function displayBins(bins){
  const short=bins.slice(0,5);
  let n=0,longest=0,last=-1,used=0;
  for(const [i,b] of short.entries()){
    if(!b.n)continue;
    if(b.hits!==b.n)break;
    n+=b.n;longest=Math.max(longest,b.longest);last=i;used++;
  }
  if(used<2)return bins.filter(b=>b.n);
  return [{label:'<'+edges[last]+' 分',n,hits:n,longest},...bins.slice(last+1).filter(b=>b.n)];
}
export function estimateRetention(items,model,current,live){
  if(!model)return null;
  const bins=labels.map(label=>({label,n:0,hits:0,longest:0}));
  let threads=0;
  for(const item of items){
    const cells=item.cacheBins?.get(model);
    if(!cells)continue;
    threads++;
    cells.forEach((x,i)=>{
      const b=bins[i];b.n+=x.n;b.hits+=x.hits;b.longest=Math.max(b.longest,x.longest);
    });
  }
  const latest=live?.at>=(current?.at||0)?live:current;
  const meta=latest?.model===model?latest:{};
  const n=bins.reduce((n,x)=>n+x.n,0);
  // Require a majority of reused prefixes in a populated interval. A single
  // isolated long hit is shown as an observation, never as a retention promise.
  let typical=null,until=null;
  for(const [i,b] of bins.entries()){
    if(b.n<3)continue;
    if(b.hits/b.n<.5){until=edges[i]===Infinity?null:edges[i]*MIN;break}
    typical=b.longest;
  }
  const longest=Math.max(...bins.map(x=>x.longest));
  return {model,n,threads,typical,until,longest,bins:displayBins(bins),
    expires:meta.expires,policy:meta.policy,at:meta.at};
}
