// Test the packaged host and the real bridge with a temporary, offline fixture.
// The only target on this test endpoint is the synthetic composer below.
const {chromium}=require('playwright-core');
const {wsServer}=require('playwright-core/lib/utilsBundle');
const {createServer}=require('node:http'),{once}=require('node:events'),{spawn}=require('node:child_process');
const {DatabaseSync}=require('node:sqlite');
const fs=require('node:fs'),{tmpdir}=require('node:os'),{join,resolve}=require('node:path'),assert=require('node:assert/strict');
const id='019a1000-1111-7111-8111-aaaaaaaaaaaa',turn='019a1000-1111-7111-8111-bbbbbbbbbbbb';
const other='019a1000-1111-7111-8111-cccccccccccc',otherTurn='019a1000-1111-7111-8111-dddddddddddd';
const failed='019a1000-1111-7111-8111-eeeeeeeeeeee',resumed='019a1000-1111-7111-8111-ffffffffffff';
const html='<main data-above-composer-conversation-id="local:'+id+'"><form style="position:fixed;width:840px;left:50px;bottom:20px"><div style="min-height:50px" class="ProseMirror" contenteditable="true"></div><footer style="display:flex;justify-content:space-between"><button>+</button><button>GPT-6.3 Astra</button></footer></form></main>';
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});
 const root=fs.mkdtempSync(join(tmpdir(),'codex-dashboard-view-fixture-'));
 let child,server,ws;
 try{
  const db=new DatabaseSync(join(root,'state_5.sqlite'));
  db.exec('create table threads(id,title,name,originator,archived)');
  db.prepare('insert into threads values (?,?,?,?,0)').run(id,'Test','Test','desktop');
  db.prepare('insert into threads values (?,?,?,?,0)').run(other,'Other','Other','desktop');db.close();
  const dir=join(root,'sessions',...new Date(parseInt(id.replaceAll('-','').slice(0,12),16)).toISOString().slice(0,10).split('-'));
  fs.mkdirSync(dir,{recursive:true});
  const records=[
    ['session_meta',{model_provider:'openai',id,creator_user_id:'test-user',creator_account_id:'test-team'}],
    ['event_msg',{type:'task_started',turn_id:turn}],
    ['turn_context',{turn_id:turn,model:'gpt-6.3-astra',effort:'high'}],
    ['event_msg',{type:'task_complete',turn_id:turn}]
  ];
  const rollout=records.map(([type,payload])=>JSON.stringify({timestamp:new Date().toISOString(),type,payload})+'\n').join('');
  fs.writeFileSync(join(dir,'rollout-sample-'+id+'.jsonl'),rollout);
  fs.writeFileSync(join(dir,'rollout-sample-'+other+'.jsonl'),rollout.replaceAll(id,other).replaceAll(turn,otherTurn));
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
  // The stand-in executable is node itself. Its app-server file lives in
  // the temporary working directory and accepts only read-only fixture calls.
  fs.writeFileSync(join(root,'app-server'),`
    const fs=require('node:fs'),id=${JSON.stringify(other)},failed=${JSON.stringify(failed)},resumed=${JSON.stringify(resumed)};
    const lines=require('node:readline').createInterface({input:process.stdin});
    lines.on('line',line=>{
      const req=JSON.parse(line);
      if(req.method==='initialized')return;
      fs.appendFileSync('calls.txt',req.method+'\\n');
      const result={
        'initialize':{},
        'account/read':{account:{type:'chatgpt'},userId:'test-user',workspaceRouting:{chatgptAccountId:'test-team'}},
        'account/rateLimits/read':{rateLimits:{limitId:'codex',primary:{windowDurationMins:300,usedPercent:2,resetsAt:Math.floor(Date.now()/1000)+17000}}},
        'thread/read':{thread:{id,modelProvider:'openai',status:{type:'idle'}}},
        'thread/queue/list':{data:[]},
        'thread/turns/list':{data:req.params?.limit===2?[{id:resumed},{id:failed}]:[{id:failed,status:'failed',error:{codexErrorInfo:'usageLimitExceeded'}}]}
      }[req.method];
      console.log(JSON.stringify({id:req.id,result}));
    });
  `);
  child=spawn(process.execPath,[resolve('codex/main.mjs'),String(server.address().port),process.execPath,String(process.pid),String(Date.now())],
    {cwd:root,env:{...process.env,LOCALAPPDATA:root,CODEX_HOME:root},windowsHide:true,stdio:['ignore','ignore','inherit']});
  const bar=page.locator('#codex-antigrative-dashboard');
  await bar.locator('[data-id=five]').click();
  const panel=bar.locator('#panel-five');
  await panel.getByText('下一轮任务').waitFor();
  assert(await panel.locator('.resume').isEnabled());
  await panel.getByRole('button',{name:'增加续跑次数'}).click();
  assert.equal(await panel.locator('output').innerText(),'2 次');
  // Long drafts remain in the app's editor and never cross the bridge.
  await page.evaluate(()=>document.querySelector('.ProseMirror').innerText='继续上次的工作'.repeat(400));
  const dialog=bar.locator('dialog[open]');
  await panel.locator('.resume').click();
  await dialog.getByText('最多 2 次').waitFor();
  assert.match(await dialog.locator('.confirm-text').innerText(),/保留附件和引用/);
  assert(!((await dialog.innerText()).includes('继续上次的工作')));
  await dialog.locator('.confirm-accept').evaluate(el=>el.click());
  assert(await dialog.isVisible());
  await page.keyboard.press('Escape');
  await panel.locator('.resume:enabled').waitFor();
  assert.equal(await panel.locator('.resume').getAttribute('aria-checked'),'false');
  await panel.locator('.resume').click();
  await dialog.locator('.confirm-accept').click();
  await panel.locator('.resume[aria-checked=true]').waitFor();
  assert.match(await panel.innerText(),/剩余 2 \/ 2 次/);
  await panel.locator('.resume').click();
  await panel.locator('.resume[aria-checked=false]').waitFor();
  // Re-arming with a fresh draft and budget needs no new confirmation.
  await page.evaluate(()=>document.querySelector('.ProseMirror').innerText='单独的第二次预约');
  await panel.getByRole('button',{name:'增加续跑次数'}).click();
  await panel.locator('.resume').click();
  await panel.locator('.resume[aria-checked=true]').waitFor();
  assert.equal(await dialog.count(),0);
  assert.match(await panel.innerText(),/剩余 3 \/ 3 次/);
  async function switchThread(thread){
    await page.evaluate(value=>{
      document.querySelector('main').setAttribute('data-above-composer-conversation-id','local:'+value);
      document.querySelector('.ProseMirror').innerText='other draft';
    },thread);
    await panel.waitFor({state:'hidden'});
    await bar.locator('[data-id=five]').click();
    await panel.locator('.resume:enabled').waitFor();
  }
  await switchThread(other);
  assert.equal(await panel.locator('.resume').getAttribute('aria-checked'),'false');
  assert.equal(await panel.locator('output').innerText(),'1 次');
  await panel.locator('.resume').click();
  await panel.locator('.resume[aria-checked=true]').waitFor();
  assert.equal(await dialog.count(),0);
  assert.match(await panel.innerText(),/任务续跑 · 2 个会话/);
  assert.match(await panel.innerText(),/剩余 1 \/ 1 次/);
  await switchThread(id);
  assert.match(await panel.innerText(),/剩余 3 \/ 3 次/);
  assert.equal(await panel.locator('output').innerText(),'3 次');
  await panel.locator('.resume').click();
  await panel.locator('.resume[aria-checked=false]').waitFor();
  await switchThread(other);
  assert.equal(await panel.locator('.resume').getAttribute('aria-checked'),'true');
  assert.match(await panel.innerText(),/剩余 1 \/ 1 次/);
  await panel.locator('.resume').click();
  await panel.locator('.resume[aria-checked=false]').waitFor();
  // Simulate an actual interruption and the client's native turn event.
  await panel.getByRole('button',{name:'增加续跑次数'}).click();
  await panel.locator('.resume').click();
  await panel.locator('.resume[aria-checked=true]').waitFor();
  const events=join(dir,'rollout-sample-'+other+'.jsonl');
  const emit=payload=>fs.appendFileSync(events,JSON.stringify({type:'event_msg',timestamp:new Date().toISOString(),payload})+'\n');
  emit({type:'task_started',turn_id:failed});
  emit({type:'token_count',rate_limits:{primary:{window_minutes:300,used_percent:100,resets_at:Math.ceil(Date.now()/1000)+7}}});
  emit({type:'error',codex_error_info:'usage_limit_exceeded'});
  await page.evaluate(()=>{
    const editor=document.querySelector('.ProseMirror');
    editor.innerText='latest draft';
    const files=document.createElement('div');files.setAttribute('data-composer-attachments','');
    files.innerHTML='<span data-file-id="7">local.pdf</span><q data-composer-quote>exact quote</q>';
    editor.before(files);
    const send=document.createElement('button');
    send.type='button';send.ariaLabel='发送';send.textContent='↑';
    document.querySelector('footer').append(send);
    window.received=[];
    send.onclick=()=>{
      window.received.push([editor.innerText,files.innerText]);
      editor.innerText='';files.innerHTML='';send.disabled=true;
    };
  });
  await page.waitForFunction(()=>window.received.length>0,null,{timeout:24500});
  assert.deepEqual(await page.evaluate(()=>window.received),[['latest draft','local.pdfexact quote']]);
  assert.match(await panel.innerText(),/剩余 2 \/ 2 次/);
  emit({type:'task_started',turn_id:resumed});
  await panel.getByText('剩余 1 / 2 次').waitFor({timeout:9000});
  await panel.getByText('本轮因 5h 额度耗尽中断时自动继续').waitFor({timeout:9000});
  assert.equal(await page.evaluate(()=>window.received.length),1);
  const calls=fs.readFileSync(join(root,'calls.txt'),'utf8');
  assert.match(calls,/thread\/turns\/list/);
  assert.doesNotMatch(calls,/queue\/add|turn\/start/);
  await panel.locator('.resume').click();
  await panel.locator('.resume[aria-checked=false]').waitFor();
  const files=fs.readdirSync(join(root,'CodexDashboard')).filter(s=>s.startsWith('confirmed-v1-'));
  assert.equal(files.length,1);
  assert.deepEqual(JSON.parse(fs.readFileSync(join(root,'CodexDashboard',files[0]),'utf8')),{confirmed:true});
  for(const file of ['native.json','status.json']){
    const summary=fs.readFileSync(join(root,'CodexDashboard',file),'utf8');
    assert.doesNotMatch(summary,/继续上次的工作|ticket|origin/);
  }
  await page.evaluate(()=>document.getElementById('codex-antigrative-dashboard').remove());
  await bar.locator('[data-id=five]').waitFor();
  assert.equal(await bar.count(),1);
  await page.evaluate(()=>location.hash='/dots/'+'x'.repeat(64)+'~'+'z'.repeat(32));
  await bar.locator('[data-id=kind]').getByText('Dot').waitFor();
  console.log('Desktop host and bridge: first-use confirmation, multi-thread budgets, simulated quota recovery, native rich send, turn receipt, remount and live route verified');
 }finally{
  if(child&&child.exitCode===null){child.kill();await once(child,'exit')}
  for(const client of ws?.clients||[])client.terminate();
  ws?.close();server?.close();await browser.close();
  fs.rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:150});
 }
})().catch(e=>{console.error(e);process.exitCode=1});
