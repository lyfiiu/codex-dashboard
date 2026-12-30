import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as flush} from 'node:timers/promises';
import {Actions} from '../actions.mjs';

const id='019a1000-1111-7111-8111-aaaaaaaaaaaa';
const turnId='019a1000-1111-7111-8111-bbbbbbbbbbbb';
const s={kind:'local',model:'gpt-test',provider:'openai',effort:'high',turnId};
const state={turnId,owner:'workspace',user:'person',running:true};
const job={...s,id,origin:'01'.repeat(16)};
const draft='保持格式\n继续原任务';
function fixture(store){
  const sent=[],activate=[],probes=[];
  const ctl={tick(v){if(v.action==='arm')sent.push(v);return {canArm:true,nextTurn:false}}};
  const activation={tick(){},status(){return {}},canArm:()=>true,arm(plan){activate.push(plan.model)}};
  const actions=new Actions('never-spawn',ctl,undefined,async item=>{probes.push(item.model);return {}},{activation,store});
  const tick=(input,meta=state,view=s,thread=id)=>actions.tick(thread,meta,view,input);
  const open=what=>tick({...job,what,count:4,composer:{ok:true,hasText:true,hasExtras:false,text:draft}}).question;
  const answer=(q,change={})=>tick({...job,what:'answer',ticket:q.ticket,accept:true,...change});
  return {actions,tick,open,answer,activate,probes,sent,activation};
}

test('only a matching, single-use positive answer authorizes the exact snapshot',async()=>{
  const f=fixture();
  const q=f.open('arm');
  assert.equal(q.count,4);assert.equal(q.kind,'arm');assert.equal(q.nextTurn,false);
  assert(!JSON.stringify(q).includes('保持格式'));
  assert.equal(f.tick().question.ticket,q.ticket);
  for(const wrong of [{origin:'ef'.repeat(16)},{ticket:'stale'},{effort:'low'},{id:'other'}]){
    f.answer(q,wrong);await flush();assert.equal(f.sent.length,0);
    assert.equal(f.tick().question?.ticket,q.ticket);
  }
  f.answer(q,{composer:{ok:true,text:'unrelated'},count:10});
  await flush();f.tick();f.answer(q);await flush();f.tick();
  assert.equal(f.sent.length,1);assert.equal(f.sent[0].count,4);assert.deepEqual(f.sent[0].composer,{hasText:true,hasExtras:false});assert(!('text' in f.sent[0]));
});

test('dismissal, expired answers, invalidation and scope changes cannot approve a probe',async()=>{
  for(const reason of ['cancel','timeout','disconnect','account','model','turn','missing','notBoolean']){
    const f=fixture(),q=f.open('probe');
    assert.equal(q.model,s.model);assert.equal(f.probes.length,0);
    switch(reason){
      case 'cancel':f.answer(q,{accept:false});break;
      case 'timeout':q.expiresAt=Date.now()-1;break;
      case 'disconnect':f.actions.cancelPrompt();break;
      case 'account':f.tick(null,{...state,user:'other'});break;
      case 'model':f.tick(null,state,{...s,model:'different'});break;
      case 'turn':f.tick(null,{...state,turnId:'other'});break;
      case 'missing':f.actions.tick();break;
      case 'notBoolean':f.answer(q,{accept:'yes'});break;
    }
    await flush();f.answer(q);await flush();
    assert.deepEqual(f.probes,[],reason);assert.equal(f.tick().question,undefined);
  }
});

test('probe and persistent activation have separate decisions and recheck eligibility',async()=>{
  const f=fixture();
  const sample=f.open('probe');
  f.answer(sample);await flush();assert.deepEqual(f.probes,[s.model]);
  assert.deepEqual(f.activate,[]);
  const enable=f.open('activate');
  f.answer(sample);await flush();assert.deepEqual(f.activate,[]);
  f.answer(enable);await flush();assert.deepEqual(f.activate,[s.model]);
  const g=fixture(),q=g.open('activate');
  g.activation.canArm=()=>false;g.answer(q);await flush();assert.deepEqual(g.activate,[]);
  const h=fixture();
  h.tick({...job,what:'probe',origin:undefined});await flush();assert.deepEqual(h.probes,[]);
});

test('positive first use is remembered per workspace, user and action across chats and restarts',async()=>{
  const saved=new Map();
  const store={get:key=>saved.get(key),put:(key,value)=>saved.set(key,value)};
  const first=fixture(store);
  first.answer(first.open('arm'),{accept:false});await flush();
  assert.equal(saved.size,0);
  const prompt=first.open('arm');
  first.answer(prompt);await flush();first.tick();
  assert.equal(first.sent.length,1);
  assert.deepEqual([...saved.values()],[{confirmed:true}]);
  assert.match([...saved.keys()][0],/^confirmed-v1-arm-[a-f0-9]{64}$/);
  const thread='019a1000-1111-7111-8111-cccccccccccc';
  const view={...s,model:'second-model'};
  const next={...job,...view,id:thread,what:'arm',origin:'21'.repeat(16),count:9,composer:{ok:true,hasText:false,hasExtras:true}};
  assert.equal(first.tick(next,state,view,thread).question,undefined);
  await flush();first.tick(null,state,view,thread);
  assert.deepEqual(first.sent.map(x=>[x.id,x.composer.hasExtras,x.count]),[[id,false,4],[thread,true,9]]);
  const again=fixture(store);
  assert.equal(again.open('arm'),undefined);
  await flush();again.tick();assert.equal(again.sent.length,1);
  const sample=again.open('probe');assert.equal(sample.kind,'probe');
  again.answer(sample);await flush();
  const activation=again.open('activate');assert.equal(activation.kind,'activate');
  again.answer(activation);await flush();
  const restarted=fixture(store);
  for(const kind of ['activate','probe']){
    assert.equal(restarted.open(kind),undefined);await flush();
  }
  assert.deepEqual(restarted.activate,[s.model]);assert.deepEqual(restarted.probes,[s.model]);
  assert.equal(restarted.tick({...next,origin:null},state,view,thread).question,undefined);
  await flush();restarted.tick(null,state,view,thread);
  assert.deepEqual(restarted.sent,[]);
  for(const meta of [{...state,user:'neighbor'},{...state,owner:'another-team'}]){
    const other=fixture(store);
    assert.equal(other.tick(next,meta,view,thread).question.kind,'arm');
    other.actions.cancelPrompt();await flush();
    assert.deepEqual(other.sent,[]);
  }
});
