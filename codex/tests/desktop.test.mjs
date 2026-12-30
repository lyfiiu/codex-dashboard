import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as next} from 'node:timers/promises';
import {composerRoute,parsePath} from '../routes.mjs';
import {endpoint,createView} from '../desktop.mjs';
import {linkedTurn,enqueue,validCount} from '../resume.mjs';
import {Actions} from '../actions.mjs';
import {display} from '../session.mjs';

const id='019a1000-1111-7111-8111-aaaaaaaaaaaa';
const turn='019a1000-1111-7111-8111-bbbbbbbbbbbb';
const other='019a1000-1111-7111-8111-cccccccccccc';

test('desktop shortcuts bind a single app window and isolated main frame, never online tabs',async()=>{
  const page={type:'page',url:'app://-/index.html#/local/'+id,id:'ABCD12345678',webSocketDebuggerUrl:'ws://127.0.0.1:5656/devtools/page/ABCD12345678'};
  const web={...page,url:'https://example.com'};
  assert.equal(endpoint([web,page],5656),page.webSocketDebuggerUrl);
  for(const list of [[page,page],[web],[{...page,url:'app://-/index.html.not'}],[{...page,webSocketDebuggerUrl:page.webSocketDebuggerUrl+'/other'}]])
    assert.equal(endpoint(list,5656),undefined);
  assert.equal(endpoint([page],5657),undefined);
  await assert.rejects(()=>createView(async()=>({frameTree:{frame:web}})));
});

test('page binding, desktop host and memory route remain distinct',()=>{
  const observed=parsePath('/local/'+id+'?hostId=durable');
  assert.equal(composerRoute({ref:id},observed).host,'durable');
  assert.equal(composerRoute({ref:id},null).ref,id);
  assert.equal(composerRoute({ref:other},observed).family,'ambiguous');
  assert.equal(composerRoute({path:'/c/'+other},observed).family,'chatgpt');
  assert.equal(composerRoute({ref:id},{family:'dot'}).family,'dot');
  assert.equal(composerRoute({ref:'nonsense'},null).family,'ambiguous');
});

test('the follow-up must be the next turn and match the server receipt, not just the text',async()=>{
  const userMessage={type:'userMessage',clientId:'mine'};
  const call=data=>async(method,args)=>{
    assert.equal(method,'thread/turns/list');assert.equal(args.threadId,id);assert.equal(args.limit,2);return {data};
  };
  const top={id:other,items:[userMessage]};
  const match=(data,client='mine')=>linkedTurn(call(data),id,turn,other,client);
  assert.equal(await match([top,{id:turn}]),true);
  assert.equal(await match([top,{id:turn}],'another'),false);
  assert.equal(await match([top,{id:id}]),false);
  assert.equal(await match([{id:turn}]),null);
  assert.equal(await match([{id:other,items:[]},{id:turn}]),null);
  let client;
  const receipt=await enqueue('unused',id,'继续',async(_,f)=>f(async(method,params)=>{
    client=params.clientUserMessageId;
    return {queuedSubmission:{id:'submission',clientUserMessageId:client}};
  }));
  assert.equal(receipt,client);assert.ok(client);
});

test('confirmation snapshots both the draft and bounded count and is consumed once',async()=>{
  const approvals=[],grants=[],state={provider:'openai',turnId:turn,requested:'test',effort:'high',running:false,finishedTurn:turn};
  const ctl={tick(v){if(v.action)grants.push(v);return {canArm:true,nextTurn:true}}};
  const control=new Actions('unused',ctl,async(...args)=>{approvals.push(args);return true});
  const sample=display(state);
  const arm=count=>control.tick(id,state,sample,{...sample,what:'arm',id,count,composer:{ok:true,text:'原任务\n继续'}});
  for(const n of [0,-1,11,2.5,'3',false]){
    assert.equal(validCount(n),false);arm(n);
  }
  assert.equal(approvals.length,0);
  for(const n of [1,3,10]){
    arm(n);await next();control.tick(id,state,sample);control.tick(id,state,sample);
    assert.deepEqual(approvals.at(-1).slice(3),['原任务\n继续',n,true]);
    assert.equal(grants.at(-1).count,n);assert.equal(grants.at(-1).text,'原任务\n继续');
  }
  assert.equal(grants.length,3);
});
