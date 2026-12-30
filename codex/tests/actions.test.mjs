import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as next} from 'node:timers/promises';
import {Actions} from '../actions.mjs';
import {consume,display} from '../session.mjs';

const id='019a1000-1111-7111-8111-aaaaaaaaaaaa';
const turnId='019a1000-1111-7111-8111-bbbbbbbbbbbb';
const state={turnId,provider:'openai',requested:'gpt-6.3-astra',effort:'high'};
const sample=display(state);
const job={what:'probe',provider:'openai',model:state.requested,effort:state.effort,id,turnId};
const fake={tick:()=>({canArm:true,enabled:false})};

test('reject stale click on another turn or effort, never sample or arm',async()=>{
  let asks=0;
  const a=new Actions('unused',fake,()=>{asks++},()=>{throw Error('unexpected')});
  for(const stale of [{turnId:'another'},{effort:'low'}]){
    const changed={...state,...stale};
    const result=a.tick(id,changed,display(changed),job);
    assert.match(result.report.state,/切换/);
    assert.match(a.tick(id,changed,display(changed),{...job,what:'arm'}).resume.message,/切换/);
  }
  await next();assert.equal(asks,0);
});

test('approval is bound to selected thread; failed and cancelled checks can retry',async()=>{
  let runs=0,accept=true;
  const a=new Actions('unused',fake,async()=>accept,async()=>{if(++runs===1)throw Error('模拟失败');return {state:'完成'}});
  const tick=what=>a.tick(id,state,sample,what?job:null).report;
  assert.ok(tick(true).busy);
  a.tick('other',state,sample);
  await next();assert.equal(runs,0);
  assert.equal(tick().state,'检测已取消');
  tick(true);await next();assert.equal(tick().state,'模拟失败');
  tick(true);await next();assert.equal(tick().state,'完成');
  accept=false;tick(true);await next();assert.equal(tick().state,'检测已取消');
  assert.equal(runs,2);
});

test('resume opt-in consumed once and discarded after a turn change',async()=>{
  let actions=[];
  const control={tick({action}){if(action)actions.push(action);return {canArm:true}}};
  const a=new Actions('unused',control,async()=>true);
  a.tick(id,state,sample,{...job,what:'arm',composer:{ok:true,hasText:false,hasExtras:false}});
  await next();
  a.tick(id,{...state,turnId:'changed'},sample);assert.deepEqual(actions,[]);
  a.tick(id,state,sample,{...job,what:'arm',composer:{ok:true,hasText:false,hasExtras:false}});await next();
  a.tick(id,state,sample);a.tick(id,state,sample);assert.deepEqual(actions,['arm']);
});

test('only host-verified composers are eligible, and empty is distinct from unavailable',async()=>{
  const confirmed=[];
  const a=new Actions('unused',fake,async(...args)=>{confirmed.push(args[3]);return false});
  for(const composer of [undefined,{ok:false},{ok:true,text:'a'.repeat(1601)},{ok:true,text:null}]){
    const response=a.tick(id,state,sample,{...job,what:'arm',text:'renderer',composer});
    assert.match(response.resume.message,/聊天栏/);
  }
  assert.deepEqual(confirmed,[]);
  a.tick(id,state,sample,{...job,what:'arm',composer:{ok:true,hasText:false,hasExtras:false}});await next();
  a.tick(id,state,{...sample,kind:'cloud'},{...job,what:'arm',composer:{ok:true,hasText:true,hasExtras:true}});await next();
  assert.deepEqual(confirmed,[1]);
});
test('session observes compactions exactly once and forgets old weights',()=>{
  const s={};
  const at='2026-07-02T14:00:00Z';
  const observe=(type,payload)=>consume(s,{type,payload,timestamp:at});
  const rec=(total,last)=>observe('token_usage_record',{thread_token_usage:{input_tokens:total,output_tokens:0},usage:{input_tokens:last,output_tokens:0}});
  observe('session_meta',{model_provider:'测试提供方'});
  observe('response_item',{type:'custom_tool_call_output',output:'x'.repeat(8000)});
  rec(2400,2400);assert.ok(s.composition.tools>0);
  observe('event_msg',{type:'context_compacted'});
  observe('compacted',{message:'压缩摘要'.repeat(20)});
  observe('event_msg',{type:'item_completed',item:{type:'ContextCompaction'}});
  rec(2850,450);
  assert.equal(s.provider,'测试提供方');
  assert.equal(s.compactions,1);
  assert.equal(s.composition.tools,undefined);assert.ok(s.composition.summary>0);
  assert.equal(Object.values(s.composition).reduce((a,b)=>a+b,0),450);
  assert.equal(s.beforeCompact-s.afterCompact,1950);
  assert(!JSON.stringify(s).includes('压缩摘要'));
});

test('only explicit Codex quota failure supplies a continuation signal',()=>{
  const s={};
  const event=(type,p)=>consume(s,{timestamp:new Date().toISOString(),type:'event_msg',payload:{type,...p}});
  event('task_started',{turn_id:turnId});
  event('task_complete',{error:{codex_error_info:'usage_limit_exceeded'}});
  assert.equal(s.running,false);assert.ok(s.errorAt&&s.errorCode);
  event('task_started',{turn_id:'new'});
  assert.equal(s.turnId,'new');assert.equal(s.errorCode,null);assert.equal(s.errorAt,null);
  event('task_complete',{error:{message:'usage_limit_exceeded'}});
  assert(!s.errorCode);
});
