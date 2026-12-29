import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as next} from 'node:timers/promises';
import {Activation,scope,readQuota} from '../activation.mjs';
import {Actions} from '../actions.mjs';
import {enqueue,resumeText} from '../resume.mjs';
import {resolveSurface,remoteSnapshot} from '../surface.mjs';
import {sampleStyle,styleChange} from '../passive.mjs';
import {History} from '../history.mjs';

const owner='account',user='u1',key=scope(owner,user);
const id='019a1000-1111-7111-8111-aaaaaaaaaaaa';
const other='019a1000-1111-7111-8111-bbbbbbbbbbbb';
const local={model:'gpt-6-sol',provider:'openai',effort:'high',turnId:id,scope:key,kind:'local'};
const state={owner,user,provider:'openai',turnId:id};
const now=1800000000000;
function setup(){
  let clock=now;
  const state=new Map(),claims=new Set(),sent=[];
  const store={get:key=>state.get(key),put:(key,v)=>state.set(key,v),claim(k){
    if(claims.has(k))return false;claims.add(k);return true
  }};
  const quota={owner,user,key,at:now,available:false,windows:[{minutes:300,used:100,end:now+10000}]};
  const recovered={...quota,available:true,at:now+11000,windows:[{minutes:300,used:0,end:null}]};
  const start=()=>new Activation(store,async()=>recovered,()=>clock);
  return {a:start(),store,quota,recovered,start,advance:ms=>clock+=ms,sent,
    tick:a=>a.tick(()=>true,async t=>sent.push(t.model))};
}
test('one opt-in survives restart, fires only after verified reset and cannot double spend',async()=>{
  const {a,start,advance,tick,quota,sent}=setup();
  assert.equal(a.arm(local,quota),true);
  await tick(a);assert.deepEqual(sent,[]);
  const b=start();advance(11000);await Promise.all([tick(a),tick(b)]);
  assert.deepEqual(sent,[local.model]);assert.equal(start().task.repeat,true);assert.equal(start().task.end,null);
  advance(60000);await tick(b);assert.equal(sent.length,1);
});
test('no scheduled charge on cancellation, account changes, unknown reset or weekly limit',async()=>{
  for(const scenario of ['off','wrong','stale','weekly','no-reset','expired','other-provider']){
    const {a,advance,tick,quota,sent,recovered}=setup();
    if(scenario==='no-reset')quota.windows[0].end=null;
    a.arm({...local,provider:scenario==='other-provider'?'private':'openai'},quota);
    if(scenario==='off')a.stop();
    if(scenario==='wrong')recovered.key=scope(owner,'another');
    if(scenario==='stale')recovered.at=now;
    if(scenario==='weekly')recovered.available=false;
    advance(scenario==='expired'?19000000:11000);await tick(a);
    assert.deepEqual(sent,[],scenario);
  }
});
test('cancelling during verification prevents delayed tests and a failed sample cannot retry',async()=>{
  const {a,quota,advance,recovered,start,tick,sent}=setup();
  a.arm(local,quota);advance(11000);
  const pending=tick(a);a.stop();await pending;assert.deepEqual(sent,[]);
  const b=start();recovered.windows[0].end=now+16000;
  b.arm(local,recovered);advance(6000);recovered.at=now+17000;recovered.windows[0].end=null;
  await b.tick(()=>true,async()=>{throw Error('ambiguous')});
  assert.match(b.message,/不重试/);assert.equal(start().task.end,null);
});
test('persistent activation follows real window timestamps across several restarts and stops on demand',async()=>{
  const {a,quota,tick,advance,sent,recovered,start}=setup();
  a.arm(local,quota);advance(11000);await tick(a);
  const again=start();
  assert.equal(again.status(local,quota).enabled,true);
  advance(100000);await tick(again);assert.equal(sent.length,1);
  const end=now+18011000;
  again.observe({...recovered,key:'other',windows:[{minutes:300,end}]});
  assert.equal(again.task.end,null);
  again.observe({...recovered,windows:[{minutes:300,end:quota.windows[0].end+20000}]});
  assert.equal(again.task.end,null);
  again.observe({...recovered,windows:[{minutes:300,end}]});
  assert.equal(again.task.end,end);
  advance(17901000);recovered.at=end+1000;recovered.windows[0].end=end+18000000;
  await tick(start());assert.equal(sent.length,2);
  const third=start();assert.equal(third.task.end,end+18000000);
  third.stop();advance(18000000);await tick(start());assert.equal(sent.length,2);
});
test('a legacy single-use grant is never silently converted to a subscription',async()=>{
  const {start,quota,advance,store,tick,sent}=setup();
  store.put('activation',{scope:key,provider:'openai',model:local.model,end:quota.windows[0].end});
  const old=start();assert.equal(old.status(local,quota).legacy,true);
  advance(11000);await tick(old);assert.equal(sent.length,1);assert.equal(start().task,null);
});
test('a long idle period skips missed activations and keeps the next verified reset',async()=>{
  const {a,quota,advance,recovered,tick,sent,start}=setup();
  a.arm(local,quota);advance(45000000);
  recovered.at=now+45000000;recovered.windows[0].end=now+61000000;
  await tick(a);assert.equal(sent.length,0);assert.equal(start().task.end,now+61000000);
});
test('official quota capture uses only read methods and enforces all reported windows',async()=>{
  const api={'account/read':{account:{type:'chatgpt'},userId:user,workspaceRouting:{chatgptAccountId:owner}},
    'account/rateLimits/read':{rateLimits:{limitId:'codex',primary:{windowDurationMins:300,usedPercent:0,resetsAt:null},
      secondary:{windowDurationMins:10080,usedPercent:100,resetsAt:1500000000}}}};
  const out=await readQuota('fake',async(_,fn)=>fn(async method=>api[method]));
  assert.equal(out.key,key);assert.equal(out.available,false);assert.equal(out.windows[0].end,null);
});
test('only identical account, provider and model share a fingerprint across efforts, threads and restarts',async()=>{
  const {store}=setup();const ctl={tick:()=>({})};
  const start=()=>new Actions('test',ctl,async()=>true,async()=>({state:'模拟结果',top:local.model}),{store});
  const a=start();
  a.tick(id,state,local,{...local,id,what:'probe'});await next();
  assert.equal(a.tick(other,state,local).report.top,local.model);
  const cloud=remoteSnapshot({model:'gpt-6-sol',visible:42},'cloud',{owner,user});
  const report=start().tick('cloud-x',cloud.state,cloud.s).report;
  assert.equal(report.top,local.model);
  assert.equal(start().tick('cloud-y',cloud.state,{...cloud.s,model:'gpt-6-astra'}).report,undefined);
  assert.equal(a.tick(other,state,{...local,provider:'proxy'}).report,undefined);
  assert.equal(a.tick(other,state,{...local,model:null}).report,undefined);
  assert.equal(a.tick(other,state,{...local,effort:'low'}).report.top,local.model);
  store.put('report-'+key,{model:'wrong',provider:'openai',state:'legacy'});
  assert.equal(start().tick(other,state,{...local,model:'another'}).report,undefined);
  assert.equal(a.tick(other,{...state,user:'u2'},local).report,undefined);
});
test('an edited message goes into the native confirmation and the bound turn without shell expansion',async()=>{
  const text='继续上一步\n保持 $HOME 与 "引号" 原样';
  const seen=[],ctl={tick:arg=>{if(arg.action)seen.push(arg.text);return {canArm:true}}};
  const a=new Actions('fake',ctl,async(...args)=>{seen.push(args[3]);return true});
  a.tick(id,state,local,{...local,id,what:'arm',text:'ignored renderer text',composer:{ok:true,text}});await next();a.tick(id,state,local);
  await enqueue('fake',id,text,async(_,f)=>f(async(method,params)=>{
    assert.equal(method,'thread/queue/add');assert.equal(params.threadId,id);
    seen.push(params.input[0].text);return {queuedSubmission:{id:other}};
  }));
  assert.deepEqual(seen,[text,text,text]);assert.equal(resumeText(),'继续');
  for(const value of [' ','a'.repeat(1601),'a\0b',null])assert.equal(resumeText(value),null);
});
test('an exact thread ID is required for local actions, even with a unique title',()=>{
  const view={local:true,title:'demo',model:'gpt-6-sol'},rows=[{id,name:'demo',host:'local',source:'state'}];
  assert.equal(resolveSurface(view,rows,{family:'thread',ref:id}).id,id);
  assert.equal(resolveSurface(view,rows).kind,'unlinked');
  assert.equal(resolveSurface(view,[...rows,{id:other,name:'demo'}]).kind,'unknown');
  assert.equal(resolveSurface({...view,local:false,cloud:true},rows,{family:'chatgpt',ref:other}).kind,'cloud');
  assert.equal(resolveSurface({...view,local:false},[]).kind,'unknown');
  assert.equal(resolveSurface(view,[]).kind,'unknown');
});
test('style baselines exclude commentary, tiny outputs and unrelated models and retain no text',()=>{
  const make=(s,i,phase='final_answer')=>sampleStyle({type:'message',phase,role:'assistant',
    content:[{type:'output_text',text:s}]},i,'same');
  const text='test-secret 这是示例文字，没有真实内容。'.repeat(10);
  assert.equal(make(text,1,'commentary'),undefined);assert.equal(make('hi',1),undefined);
  const samples=Array.from({length:14},(_,i)=>make(text+'额外。'.repeat(i),i));
  assert.ok(!JSON.stringify(samples).includes('test-secret'));
  assert.equal(styleChange(samples,'other'),null);
  assert.equal(styleChange(samples.slice(0,5),'same').rank,undefined);
  assert.equal(styleChange(samples,'same').n,13);
});
test('cloud and local share quota trend, current read is not doubled and other users stay isolated',()=>{
  const history=new History();history.lastScan=now;
  const end=now+3600000;
  for(const [i,used] of [70,76,80,86].entries())history.observeAccount({user,owner,at:now-60000*(3-i),windows:[{minutes:300,end,used}]},now);
  history.observeAccount({user:'another',owner,at:now,windows:[{minutes:300,end,used:12}]},now);
  const local=history.snapshot(id,state,now).windows[0];
  const cloud=history.snapshot('cloud-test',state,now).windows[0];
  assert.equal(local.used,86);assert.equal(local.samples,4);assert.ok(local.eta>now);
  assert.deepEqual(cloud,local);
});
