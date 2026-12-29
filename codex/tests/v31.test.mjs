import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,mkdir,rm,appendFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {resolveSurface,identify} from '../surface.mjs';
import {estimateRetention,cacheMeta,observeCache} from '../retention.mjs';
import {History} from '../history.mjs';
const id='019a1000-1111-7111-8111-aaaaaaaaaaaa',other=id.replace('aaaa','cccc');
const now=1800000000000,model='gpt-6.3-astra',provider='openai',owner='acct',user='usr';
const title='demo';
const row={id,name:title,originator:'Codex Desktop',host:'local',source:'state'};
const local={ref:id,family:'thread'},chat={ref:other,family:'chatgpt'};
const route=(v,rows=[],nav=null)=>resolveSurface({title,model,...v},rows,nav);
test('a ChatGPT route beats a permission picker or a colliding local title',()=>{
  for(const rows of [[],[row]]){
    const s=route({mode:'chatgpt',permission:true},rows,chat);
    assert.equal(s.chat.code,'chat');assert.equal(s.kind,'cloud');assert.notEqual(s.id,id);
  }
  assert.equal(route({permission:true}).chat.code,'unknown');
  const instant=route({mode:'chatgpt',instant:true,cloud:true},[],chat);
  assert.equal(instant.chat.mode,'Instant');assert.equal(instant.kind,'cloud');
  assert.equal(route({mode:'chatgpt',temporary:true},[],chat).chat.short,'ChatGPT 临时');
});
test('the shared placeholder never determines a thread identity or enables actions',()=>{
  const editor={mode:'chat-hint',permission:true};
  assert.equal(route(editor,[row],local).id,id);
  assert.equal(route(editor,[row]).kind,'unlinked');
  assert.equal(route(editor,[row]).chat.code,'local');
  assert.equal(route(editor).chat.code,'unknown');
  assert.equal(route(editor,[{...row,work:true}],local).chat.code,'local');
});
test('storage, connected tools and Codex project environments classify independently',()=>{
  const work={...row,originator:'codex_work_desktop'};
  assert.equal(route({mode:'work'},[{id:other,host:'chatgpt',work:true}],chat).chat.code,'work');
  assert.equal(route({mode:'chatgpt',connected:true},[work],chat).chat.code,'linked');
  assert.equal(route({mode:'chatgpt'},[work],local).chat.code,'legacy');
  assert.equal(route({mode:'work',env:'work-local'}).kind,'unknown');
  assert.equal(route({mode:'codex'},[row],local).chat.code,'local');
  assert.equal(route({mode:'codex'},[{...row,tree:true}],local).chat.code,'tree');
  for(const [env,host] of [['cloud','durable'],['ssh','ssh:demo']]){
    const result=route({mode:'chatgpt',env:'local'},[row],{...local,host});
    assert.equal(result.chat.code,env);assert.notEqual(result.id,id);
  }
  assert.equal(route({mode:'codex'},[row,{...row,id:other}]).kind,'unknown');
  assert.equal(route({mode:'codex'},[]).kind,'unknown');
});
async function fake(t){
  const dir=await mkdtemp(join(tmpdir(),'dashboard31-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  return dir;
}
test('a client binding is only an alias and never proves local Work',async t=>{
  const dir=await fake(t);
  const db=new DatabaseSync(join(dir,'state_5.sqlite'));
  db.exec('CREATE TABLE threads (id, title, archived)');
  db.prepare('insert into threads values(?,?,0)').run(id,title);db.close();
  const store=new DatabaseSync(join(dir,'.codex-global-state.sqlite'));
  store.exec('CREATE TABLE settings (key,value)');
  const ref='local-chatgpt:'+other;
  store.prepare('insert into settings values(?,?)').run('client-thread-bindings-v1',JSON.stringify({[ref]:id}));store.close();
  const find=identify(dir),result=find({title,mode:'chatgpt'},{family:'chatgpt',ref});find.close();
  assert.equal(result.chat.code,'chat');assert.notEqual(result.id,id);
});
test('policy, server expiry and historical prefix reuse are distinct signals',()=>{
  const at=now+60000;
  assert.deepEqual(cacheMeta({metadata:{cache_expires_at:at/1000,prompt_cache_retention:'24h'}},now),{expires:at,policy:'24h'});
  assert.equal(cacheMeta({prompt_cache:{ttl:'30m'}},now).expires,undefined);
  assert.equal(cacheMeta({cache_expires_at:'n/a'},now).expires,undefined);
  const item={cacheBins:new Map()};
  let clock=now;
  const call=(min,cached=2500,which=model,input=4096)=>observeCache(item,{},{input,cached},clock+=min*60000,which,clock);
  call(0);call(2);call(2);call(3);call(20,0);call(20,50);call(20,0);
  const estimate=estimateRetention([item],model);
  assert.equal(estimate.n,6);assert.equal(estimate.typical,180000);
  assert.equal(estimate.until,30*60000);assert.equal(estimate.bins[0].hits,3);
  call(1,null);call(1,0,'different');call(1);call(1,0,model,1400);
  assert.equal(estimateRetention([item],model).n,6);
  assert.equal(estimateRetention([item],'different').n,0);
  assert.equal(estimateRetention([item],null),null);
  assert.equal(estimateRetention([item],model,{at,model,expires:at+5000}).expires,at+5000);
});
test('full short-interval reuse combines observed counts without changing the retention estimate',()=>{
  const build=cells=>estimateRetention([{cacheBins:new Map([[model,cells.map(([hits,n],i)=>({hits,n,longest:(i+1)*30000}))]])}],model);
  const mixed=build([[5,5],[4,4],[1,1],[999,1000],[2,2],[1,1]]);
  assert.equal(mixed.n,1013);
  assert.deepEqual(mixed.bins.map(x=>[x.label,x.hits,x.n]),[['<15 分',10,10],['15–30 分',999,1000],['30–60 分',2,2],['1–6 时',1,1]]);
  const sparse=build([[1,1],[2,2],[0,0],[0,0],[0,0],[1,1]]);
  assert.equal(sparse.typical,null);assert.equal(sparse.bins.length,2);
  assert.equal(sparse.bins[0].n,3);
});
test('dual usage carriers, incremental updates, model changes and compaction boundaries',async t=>{
  const dir=await fake(t);
  const sub=join(dir,'sessions');await mkdir(sub);
  const file=join(sub,'rollout-test-'+id+'.jsonl');
  const event=(type,payload,n)=>JSON.stringify({type,payload,timestamp:new Date(now+n*60000)})+'\n';
  const use=n=>({input_tokens:5000*n,cached_input_tokens:4000*n,output_tokens:100*n});
  const pair=n=>event('token_usage_record',{model,usage:use(1),thread_token_usage:use(n),thread_id:id,system_fingerprint:'fp_v1'},n)+
    event('event_msg',{type:'token_count',info:{last_token_usage:use(1),total_token_usage:use(n)}},n);
  await writeFile(file,event('session_meta',{id,creator_account_id:owner,creator_user_id:user,model_provider:provider},0)+
    event('turn_context',{model},0)+pair(1)+pair(2));
  const history=new History(dir),state={provider,owner,user,model};
  await history.refresh(now);
  const result=()=>history.snapshot('remote',state,now);
  assert.equal(result().retention.n,1);assert.equal(result().evidence.calls,2);
  await appendFile(file,event('event_msg',{type:'context_compacted'},3)+pair(4)+pair(5));await history.refresh(now);
  assert.equal(result().retention.n,2);assert.equal(result().evidence.calls,4);
  for(const changed of [{model:null},{model:'gpt-6-sol'},{owner:'else'},{provider:'other'},{user:null}]){
    const value=history.snapshot('remote',{...state,...changed},now);
    assert.equal(value.evidence,undefined);assert.ok(!value.retention?.n);assert.ok(!value.style);
  }
});
