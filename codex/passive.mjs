// Local, descriptive stylometry. The labels are the reported request routes,
// never a verified identity. No text, embeddings or n-grams leave this function.
export function sampleStyle(p,at,model){
  if(!model||p?.role!=='assistant'||p.type!=='message'||p.phase!=='final_answer'||!Array.isArray(p.content))return;
  const source=p.content.filter(x=>x?.type==='output_text'&&typeof x.text==='string')
    .map(x=>x.text.slice(0,12000)).join('\n').slice(0,12000);
  const s=source.replace(/```[\s\S]*?```|`[^`\n]*`|https?:\/\/\S+/g,' ').trim();
  if(s.length<120||s.length<.5*source.length)return;
  const hits=re=>s.match(re)?.length||0;
  const lang=hits(/[\u3400-\u9fff]/g)/s.length>.18?'zh':'other';
  const features=[hits(/\n/g),hits(/[,，、]/g),hits(/[.。!！?？]/g),hits(/[：:]/g),
    hits(/[（(]/g),hits(/^\s*(?:[-*]|\d+[.)、])\s+/gm),hits(/\*\*/g),
    hits(/^[#>]/gm),hits(/[—–]/g),hits(/[“"「]/g)].map(x=>Math.sqrt(1000*x/s.length));
  return {at,model,lang,features};
}
const median=values=>values.sort((a,b)=>a-b)[Math.floor(values.length/2)];
const distance=(a,b)=>Math.sqrt(a.reduce((sum,n,i)=>sum+(n-b[i])**2,0)/a.length);
export function styleChange(samples,model){
  const sorted=samples.filter(s=>s.model===model).sort((a,b)=>b.at-a.at);
  const target=sorted[0];if(!target)return null;
  const baseline=sorted.slice(1).filter(x=>x.lang===target.lang&&x.at<target.at).slice(0,80);
  const result={at:target.at,n:baseline.length,model};
  if(baseline.length<10)return result;
  const center=target.features.map((_,i)=>median(baseline.map(x=>x.features[i])));
  const current=distance(target.features,center);
  const typical=baseline.map(x=>distance(x.features,center));
  if(median(typical)<.01)return result;
  const rank=typical.filter(x=>x<current).length/typical.length;
  return {...result,rank,changed:rank>=.95&&current>median(typical)*1.7};
}
