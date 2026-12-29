import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {once} from 'node:events';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {appendFileSync} from 'node:fs';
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
  const pid='32001',started=String(Date.now()-30000);
  const logDir=join(root,'Packages','OpenAI.Codex_2p2nqsd0c76g0','LocalCache','Local','Codex','Logs',...new Date().toISOString().slice(0,10).split('-'));
  await mkdir(logDir,{recursive:true});
  const log=join(logDir,'codex-desktop-'+id+'-'+pid+'-t0-i1-010101-0.log');
  const cloudId='62788111-1999-8444-8123-adcd11111111';
  const navigate=path=>appendFileSync(log,new Date().toISOString()+' info [electron-message-handler] IAB_LIFECYCLE received browser sidebar owner sync browserTabId=null conversationId='+id+' originWebContentsId=1 ownerRoutePath='+path+' windowId=1\n');
  navigate('/local/'+id);
  const child=spawn(process.execPath,[fileURLToPath(new URL('../bridge.mjs',import.meta.url)),join(root,'no-real-cli'),pid,started],{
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
  child.stdin.write(message(1,local));
  navigate('/g/g-p-example/c/'+cloudId);
  child.stdin.write(message(2,cloud));
  const forRevision=async n=>{
    let r;
    do{r=await receive()}while(!r.update||r.revision<n);
    return r;
  };
  const switched=await forRevision(2);
  assert.equal(switched.revision,2);assert.equal(switched.estimateVisible,true);
  assert.equal(switched.update[1].chat.code,'chat');
  assert.equal(switched.update[1].model,cloud.model);
  assert.ok(performance.now()-start<1000);
  const elapsed=[];
  for(let i=3;i<=22;i++){
    const before=performance.now();
    navigate(i%2?'/local/'+id:'/c/'+cloudId);
    child.stdin.write(message(i,i%2?local:cloud));
    const current=await forRevision(i);
    assert.equal(current.update[1].chat.code,i%2?'local':'chat');
    assert.equal(current.estimateVisible,i%2===0);
    assert.equal(current.update[1].model,i%2?model:cloud.model);
    elapsed.push(performance.now()-before);
  }
  // Identical headings and identical editors: the route alone must switch the panel.
  navigate('/local/'+cloudId+'?hostId=durable');
  let next;
  do{next=await forRevision(22)}while(next.update[1]?.chat.code!=='cloud');
  assert.equal(next.update[1].chat.host,'durable');
  assert.equal(next.update[1].chat.short,'Codex Cloud');
  // A route-only switch must clear the previous picker's model.
  assert.equal(next.update[1].model,null);
  child.stdin.write(message(23,{...cloud,title:'D'}));
  const fresh=await forRevision(23);
  assert.equal(fresh.update[1].chat.short,'Codex Cloud');
  assert.equal(fresh.update[1].model,cloud.model);
  // The UI can also arrive first, even within the same second.
  child.stdin.write(message(24,local));
  const pending=await forRevision(24);
  assert.equal(pending.update[1].kind,'unknown');
  navigate('/local/'+id);
  do{next=await forRevision(24)}while(next.update[1]?.chat.code!=='local');
  assert.equal(next.update[0],id);
  assert.equal(next.update[1].model,model);
  child.stdin.write(message(25,{...local,title:'pages.pdf',compact:true}));
  assert.equal((await forRevision(25)).update[0],id);
  child.stdin.write(message(26,{...local,title:'slides.pdf'}));
  do{next=await forRevision(26)}while(next.update[1]?.kind==='unknown');
  assert.equal(next.update[0],id);
  const dot='/dots/'+'d'.repeat(64)+'~'+'e'.repeat(32);
  navigate(dot);
  do{next=await forRevision(26)}while(next.update[1]?.chat.code!=='dot');
  assert.notEqual(next.update[0],id);
  assert.equal(next.update[1].model,null);
  child.stdin.write(JSON.stringify({wake:true})+'\n');
  assert.equal((await forRevision(26)).update[1].chat.short,'Dot');
  elapsed.sort((a,b)=>a-b);
  t.diagnostic('Fixture bridge only, 20 switches, median '+elapsed[10].toFixed(2)+' ms, max '+elapsed[19].toFixed(2)+' ms');
});
