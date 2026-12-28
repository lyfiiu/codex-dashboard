import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {once} from 'node:events';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
test('rapid local/cloud switches discard an in-flight read and display the last selection promptly',{timeout:10000},async t=>{
  const root=await mkdtemp(join(tmpdir(),'dashboard-swap-'));
  const id='019a1000-1111-7111-8111-aaaaaaaaaaaa';
  const date=new Date(parseInt(id.replaceAll('-','').slice(0,12),16)).toISOString().slice(0,10);
  const dir=join(root,'sessions',...date.split('-'));
  await mkdir(dir,{recursive:true});await mkdir(join(root,'CodexDashboard'));
  const db=new DatabaseSync(join(root,'state_5.sqlite'));
  db.exec('CREATE TABLE threads(id,name,title,originator,archived)');
  db.prepare('INSERT INTO threads VALUES (?, ?, ?, ?, 0)').run(id,'A','A','Codex Desktop');db.close();
  const model='gpt-6.3-astra';
  const meta={type:'session_meta',payload:{id,model_provider:'openai'}};
  const header={type:'turn_context',payload:{model}};
  await writeFile(join(dir,'rollout-fixture-'+id+'.jsonl'),[meta,header].map(e=>JSON.stringify(e)+'\n').join('')+'{}\n'.repeat(3000));
  const child=spawn(process.execPath,[fileURLToPath(new URL('../bridge.mjs',import.meta.url)),join(root,'no-real-cli')],{
    windowsHide:true,env:{...process.env,LOCALAPPDATA:root,CODEX_HOME:root},stdio:['pipe','pipe','ignore']
  });
  const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
  t.after(async()=>{
    if(child.exitCode===null){const done=once(child,'close');child.stdin.end();await done}
    await rm(root,{force:true,recursive:true,maxRetries:3});
  });
  const receive=async()=>JSON.parse((await lines.next()).value);
  assert.ok((await receive()).html);
  const local={title:'A',mode:'codex',model},cloud={title:'B',mode:'chatgpt',permission:true,model:'gpt-6-sol'};
  const message=(revision,surface)=>JSON.stringify({revision,surface})+'\n';
  const start=performance.now();
  child.stdin.write(message(1,local)+message(2,cloud));
  const switched=await receive();
  assert.equal(switched.revision,2);assert.equal(switched.estimateVisible,true);
  assert.equal(switched.update[1].chat.code,'chat');
  assert.equal(switched.update[1].model,cloud.model);
  assert.ok(performance.now()-start<1000);
  const elapsed=[];
  for(let i=3;i<=22;i++){
    const before=performance.now();
    child.stdin.write(message(i,i%2?local:cloud));
    let current;do{current=await receive()}while(current.revision<i);
    assert.equal(current.update[1].chat.code,i%2?'local':'chat');
    assert.equal(current.estimateVisible,i%2===0);
    assert.equal(current.update[1].model,i%2?model:cloud.model);
    elapsed.push(performance.now()-before);
  }
  elapsed.sort((a,b)=>a-b);
  t.diagnostic('Fixture bridge only, 20 switches, median '+elapsed[10].toFixed(2)+' ms, max '+elapsed[19].toFixed(2)+' ms');
});
