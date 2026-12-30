import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {createResume,verifyRecovery} from '../resume.mjs';

const id='019a1000-1111-7111-8111-aaaaaaaaaaaa';
const turnId='019a1000-1111-7111-8111-bbbbbbbbbbbb';
const other='019a1000-1111-7111-8111-cccccccccccc';
const now=1800000000000;
const available={available:true,used:3,resetAt:now+18_000_000};
const owner={user:'member',workspace:'workspace'};
const blocked={
  turnId,provider:'openai',running:false,errorCode:'usage_limit_exceeded',started:now-90000,
  errorAt:now-2000,limitAt:now-3000,limits:[{minutes:300,used:100,end:now-500}]
};

// All tests are synthetic. No real CLI or model calls are permitted here.
async function setup(t,extra={}){
  const directory=await mkdtemp(join(tmpdir(),'dashboard-resume-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const sent=[],read=[];
  let time=now;
  const build=()=>createResume({cli:'test-double-no-cli',directory,now:()=>time,
    inspect:async(...args)=>{read.push(args);return available},
    send:async thread=>sent.push(thread),...extra});
  const ctl=build();
  const tick=(action,state=blocked,thread=id)=>ctl.tick({id:thread,state,action});
  const advance=ms=>{time+=ms};
  return {tick,advance,sent,read,build,ctl};
}
async function until(test){
  for(let i=0;i<100;i++){
    if(test())return;
    await wait(10);
  }
  assert.fail('timeout waiting for mock');
}
function fixture(){
  return {
    'account/read':{account:{type:'chatgpt'},userId:'member',workspaceRouting:{chatgptAccountId:'workspace'}},
    'account/rateLimits/read':{rateLimitsByLimitId:{codex:{limitId:'codex',
      primary:{windowDurationMins:300,usedPercent:7,resetsAt:(now+18_000_000)/1000},
      secondary:{windowDurationMins:10080,usedPercent:33}}}},
    'thread/read':{thread:{id,modelProvider:'openai',status:{type:'notLoaded'}}},
    'thread/queue/list':{data:[],nextCursor:null},
    'thread/turns/list':{data:[{id:turnId,status:'failed',error:{codexErrorInfo:'usageLimitExceeded'}}]}
  };
}
function check(f){
  return verifyRecovery(async(method,args)=>{
    if(method.startsWith('thread/'))assert.equal(args.threadId,id);
    if(method==='thread/turns/list')assert.deepEqual(args,{threadId:id,sortDirection:'desc',limit:1,itemsView:'notLoaded'});
    assert.ok(Object.hasOwn(f,method));return f[method];
  },owner,id,turnId);
}

test('read-only official API confirms account, Codex 5h bucket and last failed turn',async()=>{
  assert.deepEqual(await check(fixture()),{available:true,used:7,resetAt:now+18_000_000});
  for(const patch of [
    f=>f['account/read'].userId='another user',
    f=>f['account/read'].workspaceRouting.chatgptAccountId='another workspace',
    f=>f['thread/read'].thread.parentThreadId=other,
    f=>f['thread/read'].thread.id=other,
    f=>f['thread/read'].thread.status.type='active',
    f=>f['thread/queue/list'].data.push({id:other}),
    f=>f['thread/turns/list'].data[0].id=other,
    f=>f['thread/turns/list'].data[0].status='completed',
    f=>f['thread/turns/list'].data[0].error.codexErrorInfo='rateLimitExceeded',
    f=>f['account/rateLimits/read'].rateLimitsByLimitId.codex.secondary.usedPercent=100,
    f=>f['account/rateLimits/read'].rateLimitsByLimitId.codex.primary=null,
    f=>f['account/rateLimits/read'].rateLimitsByLimitId.codex.spendControlReached=true,
  ]){
    const data=fixture();patch(data);assert.ok(!(await check(data)).available);
  }
});

test('default off; idle, unrelated errors, private providers and invalid threads cannot arm',async t=>{
  const {tick,read,sent}=await setup(t);
  assert.equal(tick().enabled,false);
  for(const patch of [{errorCode:null},{errorCode:'too_many_requests'},{reading:true},{provider:'thirdparty'},{turnId:'../x'}])
    assert.equal(tick('arm',{...blocked,...patch}).enabled,false);
  assert.equal(tick('arm',blocked,'../other').enabled,false);
  assert.deepEqual(read,[]);assert.deepEqual(sent,[]);
});
test('no queue dispatch from countdown alone, exhausted weekly quota, or expired limit response',async t=>{
  const samples=[{...available,available:false},{...available,resetAt:now},available];
  const {tick,sent,advance}=await setup(t,{inspect:async()=>samples.shift()});
  const state={...blocked,limits:[{minutes:300,used:100,end:now+30_000}]};
  assert.equal(tick('arm',state).phase,'waiting');
  await wait(1);
  assert.equal(samples.length,3);
  advance(30_000);
  for(let i=0;i<2;i++){
    tick(null,state);await wait(5);assert.equal(sent.length,0);advance(65_000);
  }
  tick(null,state);await until(()=>sent.length===1);
  assert.equal(tick().phase,'queued');assert.deepEqual(sent,[id]);
});
test('background watch stays bound to original thread; cancellation and new turn invalidate pending checks',async t=>{
  const first={...blocked,running:true,errorCode:null};
  const backgroundReader=thread=>{assert.equal(thread,id);return {state:blocked,read:async()=>({})}};
  const {tick,advance,sent}=await setup(t,{backgroundReader});
  assert.equal(tick('arm',first).phase,'armed');await wait(1);advance(6000);
  assert.equal(tick('arm',first,other).enabled,false);
  await until(()=>sent.length===1);assert.deepEqual(sent,[id]);
  for(const action of ['cancel','new','disposed']){
    let finish;
    const ctl=await setup(t,{inspect:()=>new Promise(resolve=>{finish=resolve})});
    ctl.tick('arm');
    if(action==='cancel')ctl.tick('cancel');
    else if(action==='disposed')ctl.ctl.dispose();
    else ctl.tick(null,{...first,turnId:other});
    finish(available);await wait(5);
    assert.deepEqual(ctl.sent,[]);
  }
});
test('a confirmed composer snapshot dispatches once after recovery even with another chat open',async t=>{
  const text='继续原任务\n保留当前修改';
  const sent=[],state={...blocked,limits:[{minutes:300,used:100,end:now+4000}]};
  const {ctl,advance}=await setup(t,{backgroundReader:()=>({read:async()=>true,state}),send:async(...args)=>sent.push(args)});
  const armed=ctl.tick({id,state,action:'arm',text});
  assert.equal(armed.draftChars,Array.from(text).length);
  assert.equal(armed.text,undefined);
  await wait(1);assert.equal(sent.length,0);advance(5000);
  ctl.tick({id:other,text:'new unrelated draft'});await until(()=>sent.length===1);
  ctl.tick({id,state});assert.deepEqual(sent,[[id,text]]);
});
test('uncertain send and concurrent helpers cannot retry the same failure',async t=>{
  let attempts=0;
  const {tick,build}=await setup(t,{send:async()=>{attempts++;throw Error('CLI timeout')}});
  tick('arm');const b=build();b.tick({id,state:blocked,action:'arm'});
  await until(()=>!tick().enabled&&!b.tick({id,state:blocked}).enabled);
  assert.equal(attempts,1);
  const fresh=build();fresh.tick({id,state:blocked,action:'arm'});
  await until(()=>!fresh.tick({id,state:blocked}).enabled);
  assert.equal(attempts,1);
});
test('no proof of 5h exhaustion means no automatic continuation',async t=>{
  const {tick,sent}=await setup(t);
  tick('arm',{...blocked,limits:[{minutes:10080,used:100,end:now-500}]});
  await wait(5);assert.equal(tick().phase,'waiting');assert.deepEqual(sent,[]);
});
test('a later quota window cannot stand in for the original failure',async t=>{
  const {tick,sent}=await setup(t,{inspect:async()=>({...available,used:100,available:false})});
  tick('arm',{...blocked,errorAt:now-6*3600_000,limits:[]});
  await wait(5);assert.equal(tick().phase,'cancelled');assert.deepEqual(sent,[]);
});
test('idle completed thread can be reserved for just its next task and never sends on success',async t=>{
  const {ctl,sent}=await setup(t);
  const state={provider:'openai',turnId,running:false,turnNumber:2,finishedTurn:turnId};
  assert.equal(ctl.tick({id,state}).canArm,true);
  assert.equal(ctl.tick({id,state,action:'arm',count:3}).phase,'next');
  await wait(2);
  const next={...state,turnNumber:3,turnId:other,running:true};
  assert.equal(ctl.tick({id,state:next}).phase,'armed');
  await wait(2);
  assert.equal(ctl.tick({id,state:next,action:'cancel'}).enabled,false);
  assert.equal(ctl.tick({id,state,action:'arm'}).phase,'next');
  await wait(2);assert.equal(ctl.tick({id,state:{...next,running:false,finishedTurn:other}}).enabled,false);
  assert.deepEqual(sent,[]);
});

test('three verified quota interruptions resume one at a time, with one immutable draft and a hard cap',async t=>{
  const calls=[];
  const {ctl,advance}=await setup(t,{
    inspect:async()=>({...available,resetAt:now+90_000_000}),
    send:async(thread,text)=>{calls.push({thread,text});return 'message-'+calls.length},
    follow:async(thread,previous,current,receipt)=>thread===id&&receipt==='message-'+calls.length
  });
  const tick=(state,action)=>ctl.tick({id,state,action,text:'快照',count:3});
  for(let i=0;i<4;i++){
    const end=now+18_000_000*i+1000;
    const state={...blocked,turnId:turnId.slice(0,-1)+i,turnNumber:30+i,started:end-70000,errorAt:end-5000,
      limitAt:end-6000,limits:[{minutes:300,end,used:100}]};
    const armed=tick(state,i===0?'arm':undefined);
    if(i===3){assert.equal(armed.enabled,false);break}
    await wait(5);assert.equal(calls.length,i);
    advance(i===0?1500:18_000_000);
    tick(state);await until(()=>calls.length===i+1);await wait(2);
    const result=tick(state);
    if(i<2){assert.equal(result.phase,'submitted');assert.equal(result.remaining,2-i)}
    else assert.equal(result.phase,'queued');
  }
  assert.deepEqual(calls,Array.from({length:3},()=>({thread:id,text:'快照'})));
});

test('a manual turn, a skipped turn, or a repeated reset stops an armed chain',async t=>{
  for(const scenario of ['manual','skipped','sameWindow','cancel']){
    let sends=0;
    const {ctl,advance}=await setup(t,{send:async()=>{sends++;return 'receipt'},follow:async()=>scenario!=='manual'});
    const state={...blocked,turnNumber:3};
    ctl.tick({id,state,action:'arm',count:4});
    await until(()=>sends===1);await wait(5);
    if(scenario==='cancel')ctl.tick({id,state,action:'cancel'});
    advance(10_000);
    const later={...state,turnId:other,turnNumber:scenario==='skipped'?5:4};
    ctl.tick({id,state:later});await wait(10);
    assert.equal(ctl.tick({id,state:later}).enabled,false);assert.equal(sends,1);
  }
});

test('a changed session while claiming blocks dispatch',async t=>{
  const {tick,sent}=await setup(t,{inspect:async()=>({...available,unchanged:()=>false})});
  tick('arm');await until(()=>tick().phase==='cancelled');assert.deepEqual(sent,[]);
});
test('app-server can establish the original depleted window before recovery',async t=>{
  const results=[{used:100,available:false,resetAt:now+15_000},available];
  const {tick,sent,advance}=await setup(t,{inspect:async()=>results.shift()});
  const state={...blocked,limits:[]};
  tick('arm',state);await wait(5);
  assert.equal(tick(null,state).resetAt,now+15_000);
  advance(16_000);tick(null,state);
  await until(()=>sent.length===1);assert.deepEqual(sent,[id]);
});
