import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseReply, parseSample, probe, score} from '../probe.mjs';

const values=Array.from({length:300},(_,i)=>1+((i*37)%355));
const sample=JSON.stringify(values);
const event=(type,item)=>JSON.stringify({type,item});

test('Codex CLI JSONL tolerates informational events and prefers the final file',()=>{
  const stdout=[
    'notice',
    event('item.completed',{type:'todo_list'}),
    event('item.completed',{type:'reasoning'}),
    event('item.completed',{type:'agent_message',text:'partial'}),
    event('item.completed',{type:'agent_message',text:sample}),
    event('turn.completed'),
  ].join('\r\n');
  assert.equal(parseReply({stdout}),sample);
  assert.equal(parseReply({stdout,lastMessage:'\ufeff[42]\r\n'}),'[42]');
  assert.equal(parseReply({stdout:'',lastMessage:sample}),sample);
  for(const item of ['command_execution','mcp_tool_call','web_search','unknown_call']){
    assert.throws(()=>parseReply({stdout:event('item.started',{type:item}),lastMessage:sample}),/拒绝评分/);
  }
});

test('errors distinguish rate limits, login and provider failures without exposing server replies',()=>{
  for(const [message,label] of [['401 unauthorized',/登录/],['429 quota exceeded',/额度/],['model provider x missing',/供应商/],['unknown error',/退出码/]]){
    const stderr='private info '+message;
    assert.throws(()=>parseReply({stdout:'',stderr,code:1}),e=>label.test(e.message)&&!e.message.includes('private'));
    const stdout=JSON.stringify({type:'turn.failed',error:{message:stderr}});
    assert.throws(()=>parseReply({stdout,lastMessage:sample}),label);
  }
});

test('numeric-only outputs keep duplicate values and ordering with different separators',()=>{
  for(const text of [sample, values.join('，'), values.join(', '), values.join('\n'), '~~~json\r\n'+sample+'\r\n~~~']){
    assert.deepEqual(parseSample(text,300),values);
  }
  assert.deepEqual(parseSample(JSON.stringify(values.slice(0,212)),300),values.slice(0,212));
  for(const invalid of ['answer: '+sample,sample+' end',sample.slice(0,-1),sample.replace('[1,','[1e0,'),sample.replace('[1,','[356,'),values.slice(0,152).join(',')]){
    assert.throws(()=>parseSample(invalid,300));
  }
});

test('scoring returns comparable top candidates and keeps unsupported models inconclusive',async()=>{
  const result=await score(values.join('，'),300,'model-not-in-bank');
  assert.equal(result.state,'库外型号');
  assert.equal(result.expectedWeight,null);
  assert.equal(result.candidates.length,3);
  assert.equal(result.candidates[0].model,result.top);
  assert.equal(result.candidates[0].weight,result.weight);
  assert.equal(result.requestedCount,300);
  assert.ok(result.candidates.every(x=>x.weight>=0&&x.weight<=100));
});

test('invalid local metadata fails before spawning',async()=>{
  await assert.rejects(probe({model:'gpt-6.3-astra',provider:'openai'},null),/CLI/);
  await assert.rejects(probe({model:'--help',provider:'ok'},'nonexistent'),/模型/);
  await assert.rejects(probe({model:'gpt-6.3-astra',provider:''},'nonexistent'),/供应商/);
});
