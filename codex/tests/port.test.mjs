import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtemp, mkdir, writeFile, appendFile,rm} from 'node:fs/promises';
import {consume,display,usage,Reader,locate} from '../session.mjs';
import {loadBank,score} from '../probe.mjs';

const counters=(n=1)=>({input_tokens:100*n,cached_input_tokens:85*n,output_tokens:20*n,reasoning_output_tokens:5*n,total_tokens:120*n});
const record=(n=1)=>({timestamp:'2026-06-01T10:00:03Z',type:'token_usage_record',payload:{model:'gpt-6.3-astra',system_fingerprint:'fp_example',thread_token_usage:counters(n),usage:counters()}});
const event=(type,extra={})=>({timestamp:'2026-06-01T10:00:00Z',type:'event_msg',payload:{type,...extra}});

test('Codex cache is a subset of input; missing and invalid values stay unknown',()=>{
  assert.deepEqual(usage(counters()),{input:100,output:20,cached:85,total:120,cache:.85});
  for (const n of [null,-1,101,undefined])assert.equal(usage({...counters(),cached_input_tokens:n}).cache,null);
  assert.equal(usage(counters(0)).cache,null);
});
test('concurrent usage carriers count once, latest request determines context',()=>{
  const s={};
  consume(s,record());
  consume(s,event('task_started',{model_context_window:1000}));
  consume(s,event('item_completed',{item:{type:'Reasoning'},started_at_ms:Date.parse('2026-06-01T10:00:04Z')}));
  consume(s,{...record(3),timestamp:'2026-06-01T10:00:06Z'});
  consume(s,event('token_count',{info:{total_token_usage:counters(3),last_token_usage:counters()}}));
  consume(s,event('token_count',{info:{total_token_usage:counters(2),last_token_usage:counters()}}));
  assert.equal(s.total.total,360);assert.equal(s.turn,240);assert.equal(s.tps,10);
  assert.equal(display(s).context,'12.0%');assert.equal(display(s).cache,'85.0%');
});
test('quota rolls over without assuming a refill',()=>{
  const s={};
  consume(s,event('token_count',{rate_limits:{primary:{used_percent:23,window_minutes:300,resets_at:100}}}));
  assert.equal(display(s,50000).quota,'5h 77%');assert.equal(display(s,110000).quota,'5h —');
});
test('only selected thread, no conversation text, partial writes, truncation',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'dashboard-test-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const id='019a1000-1111-7111-8111-aaaaaaaaaaaa';
  const date=new Date(parseInt('019a10001111',16)).toISOString().slice(0,10).split('-');
  const folder=join(dir,'sessions',...date);
  await mkdir(folder,{recursive:true});
  const file=join(folder,'rollout-test-'+id+'.jsonl');
  const line=JSON.stringify(record(4));
  await writeFile(file,JSON.stringify({type:'turn_context',payload:{model:'gpt-6-sol',secret:'private sample'}})+'\n'+line.slice(0,30));
  const r=new Reader(id,dir);
  assert.equal((await r.read()).total,'—');
  await appendFile(file,line.slice(30)+'\n');
  const metrics=await r.read();
  assert.equal(metrics.total,'480');assert.ok(metrics.mismatch);
  assert(!JSON.stringify(metrics).includes('private sample'));
  assert(JSON.stringify(metrics).includes('fp_example'));
  await writeFile(file,JSON.stringify(record())+'\n');
  assert.equal((await r.read()).total,'120');
  assert.equal(await locate('../other',dir),undefined);
  assert.equal(await locate(id.replace('aaaa','bbbb'),dir),undefined);
});
test('bank provenance and invalid samples',async()=>{
  const bank=await loadBank();
  assert.ok(bank.models.some(m=>m.id==='gpt-6.3-astra'));
  for(const v of ['no','[1,2]',JSON.stringify(Array(300).fill(1))]) await assert.rejects(score(v,300,'gpt-6.3-astra'));
});
test('offline scoring cannot authenticate an unlisted model',async()=>{
  const sample=Array.from({length:310},(_,i)=>1+((i*33+17)%355));
  const result=await score(JSON.stringify(sample),310,'not-in-the-bank');
  assert.equal(result.state,'库外型号');assert.ok(result.top);
});
