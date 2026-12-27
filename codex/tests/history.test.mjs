import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import * as zlib from 'node:zlib';
import { History, estimate, forecast, readPrices, ratesFor } from '../history.mjs';

const now=new Date(2026,11,27,14).getTime(), MIN=60000;
const id='019a1000-1234-7111-8111-aaaaaaaaaaaa',other=id.replace('aaaa','bbbb');
const astra='gpt-6.3-astra';
const sample={input:100,cached:80,output:30,total:130};
const usage=(n=1)=>({input_tokens:100*n,cached_input_tokens:80*n,output_tokens:30*n,total_tokens:130*n,reasoning_output_tokens:5*n});
const event=(type,payload,stamp=now)=>JSON.stringify({timestamp:new Date(stamp),type,payload})+'\n';
const item=(n=1,model=astra,thread_id=id,stamp=now)=>event('token_usage_record',
  {model,thread_id,thread_token_usage:usage(n),usage:usage()},stamp);
const snapshot=(n=1)=>event('event_msg',{type:'token_count',info:{last_token_usage:usage(),total_token_usage:usage(n)}});
const header=event('turn_context',{model:astra});
const nearly=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} differs from ${b}`);

async function setup(t){
  const root=await mkdtemp(join(tmpdir(),'pulse-pricing-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const dir=join(root,'sessions','2026','12','27');
  const archive=join(root,'archived_sessions');
  await mkdir(dir,{recursive:true});await mkdir(archive);
  const prices=join(root,'prices.json');
  const history=new History(root,prices);
  const file=join(dir,'rollout-2026-12-27T12-00-00-'+id+'.jsonl');
  return {history,file,dir,archive,prices};
}

test('Standard tier uses the complete request, including cached input, for its threshold',()=>{
  assert.equal(ratesFor(astra,272000).output,40);
  assert.equal(ratesFor(astra,272001).output,60);
  nearly(estimate(astra,sample),(20*8+80*0.4+30*40)/1e6);
  nearly(estimate(astra,{input:290000,cached:280000,output:10}),(10000*16+280000*0.8+10*60)/1e6);
  nearly(estimate(astra,{...sample,write:5}),(15*8+80*0.4+30*40+5*10)/1e6);
  assert.equal(estimate('unknown',sample),null);
  assert.equal(estimate(astra,{...sample,cached:null}),null);
  assert.equal(estimate(astra,{...sample,write:21}),null);
});

test('UTF-8 custom price files with or without BOM, invalid and changed rates',async t=>{
  const {history,prices,file}=await setup(t);
  const custom={alpha:{input:1,cached:0,output:7,threshold:100,long:{input:2,cached:1,output:14}}};
  await writeFile(file,item(1,'alpha'));
  for(const prefix of ['\uFEFF','']){
    await writeFile(prices,prefix+JSON.stringify(custom));
    const map=await readPrices(prices);
    assert.equal(ratesFor('alpha',101,map).input,2);
    await history.refresh(now);
    const h=history.snapshot(id,{requested:'alpha'},now);
    nearly(h.all.usd,(20+30*7)/1e6);
    assert.equal(h.rates.source,'自定义');
  }
  await writeFile(prices,JSON.stringify({alpha:{input:-1,cached:0,output:7}}));
  await history.refresh(now);
  const h=history.snapshot(id,{},now);
  assert.equal(h.pricesInvalid,true);
  assert.equal(h.all.usd,null);assert.equal(h.all.unpriced,130);
});

test('local days, duplicate carriers, active snapshot, compression and archived fallback',async t=>{
  const {history,file,archive}=await setup(t);
  const lines=header+item(1,astra,id,now-8*86400000)+snapshot(1)+item(2,'gpt-6.2-sol')+snapshot(2);
  await writeFile(file,lines);
  await writeFile(join(archive,'rollout-'+id+'.jsonl'),lines);
  const historical=header+snapshot()+snapshot()+snapshot(2);
  if(zlib.zstdCompressSync){
    await writeFile(join(archive,'rollout-'+other+'.jsonl.zst'),zlib.zstdCompressSync(historical));
  }else{
    await writeFile(join(archive,'rollout-'+other+'.jsonl'),historical);
  }
  await history.refresh(now);
  const first=history.snapshot(id,{},now);
  assert.equal(first.sessions,2);
  assert.equal(first.all.total,520);assert.equal(first.week.total,390);assert.equal(first.today.total,390);
  assert.equal(first.days.length,14);assert.equal(first.days.at(-1).total,390);
  assert.equal(first.current.total,260);assert.equal(first.currentModels.length,2);
  nearly(first.current.usd,estimate(astra,sample)+estimate('gpt-6.2-sol',sample));
  const state={reported:astra,total:{input:300,cached:240,output:90,total:390},last:sample,at:now};
  const live=history.snapshot(id,state,now);
  assert.equal(live.current.total,390);assert.equal(live.all.total,650);
  assert.equal(live.all.unpriced,0);
  await appendFile(file,item(3));await history.refresh(now);
  const next=history.snapshot(id,state,now);
  assert.equal(next.all.total,650);
  nearly(live.current.usd,next.current.usd);
});

test('incomplete writes, large irrelevant content, truncation and mixed unknown prices',async t=>{
  const {history,file}=await setup(t);
  const next=item(2,'unlisted');
  const chunk=event('response_item',{text:'private'.repeat(700000)});
  await writeFile(file,chunk+item(1)+next.slice(0,65));
  await history.refresh(now);
  assert.equal(history.snapshot(id,{},now).all.total,130);
  await appendFile(file,next.slice(65));
  await history.refresh(now);
  const h=history.snapshot(id,{},now);
  assert.equal(h.all.total,260);
  assert.equal(h.current.unpriced,130);
  nearly(h.current.usd,estimate(astra,sample));
  assert(!JSON.stringify(h).includes('private'));
  await writeFile(file,item(1,'unlisted').trim());
  await history.refresh(now);
  assert.equal(history.snapshot(id,{},now).all.total,130);
  assert.equal(history.snapshot(id,{},now).current.usd,null);
});

test('forked history omits inherited usage and accounts for the first child call',async t=>{
  const {history,file,dir}=await setup(t);
  await writeFile(file,item()+item(2));
  const meta=event('session_meta',{id:other,forked_from_id:id});
  await writeFile(join(dir,'rollout-'+other+'.jsonl'),meta+item()+item(2)+item(3,astra,other));
  await history.refresh(now);
  const h=history.snapshot(other,{},now);
  assert.equal(h.current.total,130);
  assert.equal(h.all.total,390);
});

test('forecasts tolerate second-scale clock drift but ignore resets, stale and sparse data',()=>{
  const window={at:now,used:70,end:now+90*MIN,minutes:300};
  const obs=[{...window,at:now-6*MIN,used:64,end:window.end-5000},{...window,at:now-3*MIN,used:67}];
  const trend=forecast(window,obs,now);
  nearly(trend.perHour,60);assert.equal(trend.eta,now+30*MIN);
  assert.equal(forecast(window,[obs[0]],now).eta,null);
  assert.equal(forecast(window,[...obs,{...window,at:now-MIN,used:80}],now).eta,null);
  assert.equal(forecast(window,obs.map(x=>({...x,end:x.end-300*MIN})),now).eta,null);
  assert.equal(forecast(window,obs,now+20*MIN).eta,null);
  assert.equal(forecast(window,obs,window.end).eta,null);
  const slow=forecast({...window,end:now+10*MIN},obs.map(x=>({...x,end:now+10*MIN})),now);
  assert.equal(slow.reason,'预计重置前够用');assert.equal(slow.eta,null);
});

test('quota history does not mix accounts sharing a reset time',async t=>{
  const {history,file,dir}=await setup(t);
  const end=now+60*MIN;
  const rate=(minutesAgo,percent)=>event('event_msg',{type:'token_count',
    rate_limits:{limit_id:'codex',primary:{window_minutes:300,resets_at:end/1000,used_percent:percent}}},now-minutesAgo*MIN);
  await writeFile(file,event('session_meta',{id,creator_account_id:'first'})+rate(5,50));
  const otherFile=join(dir,'rollout-'+other+'.jsonl');
  const events=rate(3,55)+rate(1,58);
  await writeFile(otherFile,event('session_meta',{id:other,creator_account_id:'second'})+events);
  const state={limitAt:now,limits:[{minutes:300,end,used:60}]};
  await history.refresh(now);
  const separate=history.snapshot(id,state,now);
  assert.equal(separate.windows[0].eta,null);
  assert(!JSON.stringify(separate).includes('first'));
  await writeFile(otherFile,event('session_meta',{id:other,creator_account_id:'first'})+events);
  await history.refresh(now);
  const combined=history.snapshot(id,state,now);
  assert.equal(combined.windows[0].samples,4);
  assert.ok(combined.windows[0].eta>now&&combined.windows[0].eta<end);
});
