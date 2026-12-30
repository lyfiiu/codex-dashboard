// Test the packaged host and the real bridge with a temporary, offline fixture.
// The only target on this test endpoint is the synthetic composer below.
const {chromium}=require('playwright-core');
const {wsServer}=require('playwright-core/lib/utilsBundle');
const {createServer}=require('node:http'),{once}=require('node:events'),{spawn}=require('node:child_process');
const {DatabaseSync}=require('node:sqlite');
const fs=require('node:fs'),{tmpdir}=require('node:os'),{join,resolve}=require('node:path'),assert=require('node:assert/strict');
const id='019a1000-1111-7111-8111-aaaaaaaaaaaa',turn='019a1000-1111-7111-8111-bbbbbbbbbbbb';
const html='<main data-above-composer-conversation-id="local:'+id+'"><form style="position:fixed;width:840px;left:50px;bottom:20px"><div style="min-height:50px" class="ProseMirror" contenteditable="true"></div><footer style="display:flex;justify-content:space-between"><button>+</button><button>GPT-6.3 Astra</button></footer></form></main>';
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});
 const root=fs.mkdtempSync(join(tmpdir(),'codex-dashboard-view-fixture-'));
 let child,server,ws;
 try{
  const db=new DatabaseSync(join(root,'state_5.sqlite'));
  db.exec('create table threads(id,title,name,originator,archived)');
  db.prepare('insert into threads values (?,?,?,?,0)').run(id,'Test','Test','desktop');db.close();
  const dir=join(root,'sessions',...new Date(parseInt(id.replaceAll('-','').slice(0,12),16)).toISOString().slice(0,10).split('-'));
  fs.mkdirSync(dir,{recursive:true});
  const records=[
    ['session_meta',{model_provider:'openai',id}],
    ['event_msg',{type:'task_started',turn_id:turn}],
    ['turn_context',{turn_id:turn,model:'gpt-6.3-astra',effort:'high'}],
    ['event_msg',{type:'task_complete',turn_id:turn}]
  ];
  fs.writeFileSync(join(dir,'rollout-sample-'+id+'.jsonl'),records.map(([type,payload])=>JSON.stringify({timestamp:new Date().toISOString(),type,payload})+'\n').join(''));
  const page=await browser.newPage({viewport:{width:960,height:840}});
  await page.setContent(html);page.setDefaultTimeout(7000);
  const session=await page.context().newCDPSession(page);
  const url='app://-/index.html';
  const key='ABCDEF1200123456';
  server=createServer((req,res)=>{
    if(req.url!=='/json/list'){res.writeHead(404);res.end();return}
    res.end(JSON.stringify([{id:key,type:'page',url,webSocketDebuggerUrl:'ws://127.0.0.1:'+server.address().port+'/devtools/page/'+key}]));
  });
  ws=new wsServer({server,path:'/devtools/page/'+key});
  ws.on('connection',socket=>socket.on('message',async buffer=>{
    const {id,method,params}=JSON.parse(buffer);
    assert(['Page.getFrameTree','Page.createIsolatedWorld','Runtime.evaluate'].includes(method));
    try{
      const result=await session.send(method,params);
      if(method==='Page.getFrameTree')result.frameTree.frame.url=url;
      if(socket.readyState===1)socket.send(JSON.stringify({id,result}));
    }catch{if(socket.readyState===1)socket.send(JSON.stringify({id,error:{message:'Detached'}}))}
  }));
  server.listen(0,'127.0.0.1');await once(server,'listening');
  child=spawn(process.execPath,[resolve('codex/main.mjs'),String(server.address().port),join(root,'invalid-test-cli'),String(process.pid),String(Date.now())],
    {env:{...process.env,LOCALAPPDATA:root,CODEX_HOME:root},windowsHide:true,stdio:['ignore','ignore','inherit']});
  const bar=page.locator('#codex-antigrative-dashboard');
  await bar.locator('[data-id=five]').click();
  const panel=bar.locator('#panel-five');
  await panel.getByText('下一轮任务').waitFor();
  assert(await panel.locator('.resume').isEnabled());
  await panel.getByRole('button',{name:'增加续跑次数'}).click();
  assert.equal(await panel.locator('output').innerText(),'2 次');
  // A too-long draft must reach host validation but never trigger a real prompt.
  await page.evaluate(()=>document.querySelector('.ProseMirror').innerText='a'.repeat(1601));
  await panel.locator('.resume').click();
  await panel.getByText(/最多 1,600/).waitFor();
  assert(await panel.locator('.resume').isEnabled());
  await page.evaluate(()=>document.getElementById('codex-antigrative-dashboard').remove());
  await bar.locator('[data-id=five]').waitFor();
  assert.equal(await bar.count(),1);
  await page.evaluate(()=>location.hash='/dots/'+'x'.repeat(64)+'~'+'z'.repeat(32));
  await bar.locator('[data-id=kind]').getByText('Dot').waitFor();
  console.log('Desktop host and bridge: idle toggle, count, validation, remount and live route verified');
 }finally{
  if(child&&child.exitCode===null){child.kill();await once(child,'exit')}
  for(const client of ws?.clients||[])client.terminate();
  ws?.close();server?.close();await browser.close();
  fs.rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:150});
 }
})().catch(e=>{console.error(e);process.exitCode=1});
