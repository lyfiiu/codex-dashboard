import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync,appendFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {parseNavigation,parsePath,DesktopRoutes} from '../routes.mjs';
import {identify} from '../surface.mjs';

const uuid=n=>'6a11111'+n+'-3333-8888-bbbb-aaaaaaaaaaaa';
const [a,b,c,d]=[0,1,2,3].map(uuid);
const local='019a1000-1111-7111-8111-aaaaaaaaaaaa';
const model='gpt-6.3-astra';
const now=Math.floor(Date.now()/86400000)*86400000-86400000-5000;
const makeEvent=(route,time=now,window=1)=>new Date(time).toISOString()+
  ' info [electron-message-handler] IAB_LIFECYCLE received browser sidebar owner sync browserTabId=null conversationId=client-new-thread:'+d+
  ' originWebContentsId=1 ownerRoutePath='+route+' windowId='+window+'\n';
function rootFor(t){
  const home=mkdtempSync(join(tmpdir(),'dashboard-route-'));
  t.after(()=>rmSync(home,{recursive:true,force:true,maxRetries:4}));
  return home;
}

test('parse only the desktop navigation field, including an encoded temporary client reference',()=>{
  assert.deepEqual(parseNavigation(makeEvent('/g/g-p-demo/c/'+a)),{at:now,window:1,family:'chatgpt',ref:a,host:null});
  assert.deepEqual(parsePath('/local/'+c+'?tab=other&hostId=durable'),{family:'thread',ref:c,host:'durable'});
  assert.equal(parsePath('/c/local-chatgpt%3A'+a).ref,'local-chatgpt:'+a);
  assert.equal(parsePath('/local/client-new-thread:'+a).ref,'client-new-thread:'+a);
  assert.equal(parseNavigation('tool output: '+makeEvent('/local/'+local)),undefined);
  assert.equal(parseNavigation(makeEvent('/local/'+c).replace('electron-message-handler','other')),undefined);
  for(const path of ['//bad.invalid/c/'+a,'/settings/usage','/dots/'+c,'/local/%ZZ','/local/abc',
    '/local/'+c+'?hostId=local&hostId=durable','/local/'+c+'/other','/g/example/c/not-an-id']){
    assert.equal(parsePath(path).family,'other');
  }
});
test('log tail follows a single app process, partial records, page changes, rollover and window ambiguity',t=>{
  const root=rootFor(t);
  const file=(time,pid=1234,thread=0)=>{
    const dir=join(root,...new Date(time).toISOString().slice(0,10).split('-'));
    mkdirSync(dir,{recursive:true});
    return join(dir,'codex-desktop-'+d+'-'+pid+'-t'+thread+'-i1-000000-0.log');
  };
  let clock=now;
  const routes=new DesktopRoutes(1234,now-500,{root,now:()=>clock});
  const source=file(now);
  writeFileSync(file(now,4444),makeEvent('/local/'+c+'?hostId=durable'));
  writeFileSync(file(now,1234,5),makeEvent('/local/'+local));
  writeFileSync(source,makeEvent('/c/'+b,now-120000)+makeEvent('/c/'+a).slice(0,88));
  assert.equal(routes.poll(),null);
  appendFileSync(source,makeEvent('/c/'+a).slice(88));
  assert.equal(routes.poll().ref,a);
  clock+=100;
  appendFileSync(source,makeEvent('/settings/usage',clock));
  assert.equal(routes.poll().family,'other');
  clock+=7000;
  const next=file(clock);
  writeFileSync(next,makeEvent('/local/'+c+'?hostId=durable',clock));
  assert.equal(routes.poll().host,'durable');
  appendFileSync(next,makeEvent('/c/'+a,clock,2));
  assert.equal(routes.poll().family,'ambiguous');
  routes.close();
});
test('Dot identity comes from its opaque route, never a similarly titled local thread',t=>{
  const home=rootFor(t);catalog(home);
  const find=identify(home);
  const slug='a'.repeat(64)+'~'+'b'.repeat(32);
  const path='/dots/'+slug;
  try{
    const route=parseNavigation(makeEvent(path));
    assert.equal(route.family,'dot');
    const result=find({title:'A',env:'local'},route,true);
    assert.equal(result.chat.short,'Dot');assert.equal(result.kind,'cloud');
    assert.notEqual(result.id,local);
    assert.equal(find({},parsePath(path.replace('~','%7E'))).id,result.id);
    assert.notEqual(find({},parsePath(path+'X')).id,result.id);
    assert.equal(parsePath(path+'/settings').family,'other');
    assert(!JSON.stringify([route,result]).includes(slug.slice(0,22)));
  }finally{find.close()}
});
test('compact document heading keeps the confirmed ID even when a title check was pending',t=>{
  const home=rootFor(t);catalog(home);
  const find=identify(home);
  try{
    const route=parsePath('/local/'+local);
    assert.equal(find({title:'slides.pdf',compact:true},route,true).id,local);
    assert.equal(find({title:'',compact:true},route,true).kind,'local');
    assert.equal(find({title:'B',compact:true},parsePath('/local/'+c+'?hostId=durable'),true).chat.short,'Codex Cloud');
    assert.equal(find({title:'B',compact:true},parsePath('/c/'+a),true).chat.short,'ChatGPT 云端');
    assert.equal(find.conflicts({title:'slides.pdf'},route),false);
    assert.equal(find.conflicts({title:'B'},route),true);
  }finally{find.close()}
});
function catalog(home){
  mkdirSync(join(home,'sqlite'));
  const db=new DatabaseSync(join(home,'sqlite','codex.db'));
  db.exec("CREATE TABLE local_thread_catalog_hosts(host_id,host_kind);INSERT INTO local_thread_catalog_hosts VALUES('chatgpt:workspace:person','chatgpt');"+
    'CREATE TABLE local_thread_catalog(thread_id,display_title,host_id,source_kind,conversation_origin,missing_candidate)');
  const insert=db.prepare('insert into local_thread_catalog values(?,?,?,?,?,0)');
  for(const [id,title,origin] of [[a,'A','tpp'],[b,'B','tpp'],[d,'D',null]]){
    insert.run(id,title,'chatgpt:workspace:person','chatgpt',origin);
  }
  db.close();
  const app=new DatabaseSync(join(home,'.codex-global-state.sqlite'));
  app.exec('CREATE TABLE settings(key PRIMARY KEY,value)');
  const value=app.prepare('insert into settings values (?,?)');
  value.run('thread-project-membership-host-ids',JSON.stringify({[c]:'durable'}));
  value.run('client-thread-bindings-v1',JSON.stringify({['local-chatgpt:'+d]:b,['client-new-thread:'+a]:c}));
  value.run('desktop-last-route-v1',JSON.stringify({route:'/local/'+local}));
  app.close();
  const localDB=new DatabaseSync(join(home,'state_5.sqlite'));
  localDB.exec('CREATE TABLE threads(id,title,archived,originator)');
  localDB.prepare("insert into threads values(?,?,0,'Codex Desktop')").run(local,'A');
  localDB.close();
}
test('two synced ChatGPT Work records and one durable Codex task survive identical, misleading controls and titles',t=>{
  const home=rootFor(t);catalog(home);
  const find=identify(home);
  try{
    const view={title:'A',mode:'chatgpt',model,permission:true,env:'local'};
    const cases=['/g/g-p-demo/c/'+a,'/g/g-p-test/c/'+b,'/local/'+c+'?hostId=durable'];
    const [first,second,third]=cases.map(x=>find(view,parsePath(x)));
    for(const s of [first,second]){
      assert.equal(s.chat.host,'chatgpt');assert.equal(s.chat.short,'ChatGPT 云端');
      assert.equal(s.chat.source,'route+catalog');assert.equal(s.chat.work,true);
      assert.equal(s.kind,'cloud');assert.notEqual(s.id,local);
    }
    assert.equal(third.chat.short,'Codex Cloud');assert.equal(third.chat.host,'durable');
    assert.equal(third.chat.work,false);assert.equal(third.kind,'cloud');
    assert.equal(new Set([first.id,second.id,third.id]).size,3);
    for(const s of [first,second,third])assert.doesNotMatch(JSON.stringify(s),/workspace:person|g-p-demo|6a11111/);
    assert.equal(find(view,parsePath('/c/'+d)).chat.code,'chat');
    assert.equal(find(view,parsePath('/local/'+c)).chat.code,'cloud');
    assert.equal(find(view,parsePath('/local/client-new-thread:'+a)).id,third.id);
    assert.equal(find(view,parsePath('/c/local-chatgpt%3A'+d)).id,second.id);
    assert.equal(find(view,parsePath('/local/'+local)).id,local);
    const alias=find(view,parsePath('/c/'+local));
    assert.equal(alias.chat.short,'ChatGPT 云端');assert.notEqual(alias.id,local);
    assert.equal(find({...view,connected:true},parsePath('/c/'+b)).chat.short,'ChatGPT 云端');
    assert.equal(find(view,parsePath('/local/'+a+'?hostId=local')).kind,'unknown');
    assert.equal(find(view).kind,'unknown');
    assert.equal(find({...view,title:'B'}).chat.source,'title');
    assert.equal(find({...view,title:'B'},parsePath('/local/'+local),true).kind,'unknown');
    assert.equal(find(view,parsePath('/local/'+local),true).kind,'local');
    assert.equal(find(view,parsePath('/local/client-new-thread:'+b)).kind,'unknown');
    assert.equal(find(view,{family:'ambiguous'}).kind,'unknown');
  }finally{find.close()}
});
test('missing databases preserve explicit cloud routes, never promote an unverified ID to local',t=>{
  const home=rootFor(t),find=identify(home);
  try{
    assert.equal(find({},parsePath('/local/'+c+'?hostId=durable')).chat.short,'Codex Cloud');
    assert.equal(find({},parsePath('/c/'+a)).chat.short,'ChatGPT 云端');
    assert.equal(find({},parsePath('/local/'+local)).kind,'unknown');
    assert.equal(find({cloud:true,env:'cloud',permission:true,mode:'chatgpt',title:'test'}).kind,'unknown');
  }finally{find.close()}
});
