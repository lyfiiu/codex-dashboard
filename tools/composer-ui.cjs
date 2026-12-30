// Offline desktop fixture. All clicks are against the synthetic buttons below.
const {chromium}=require('playwright-core');
const {randomUUID}=require('node:crypto');
const {setTimeout:wait}=require('node:timers/promises');
const assert=require('node:assert/strict');
const a=randomUUID(),b=randomUUID(),turn=randomUUID();
(async()=>{
 const {createView,setup,exchange,remove}=await import('../codex/desktop.mjs');
 const {desktopDelivery}=await import('../codex/delivery.mjs');
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try{
  const page=await browser.newPage({viewport:{width:940,height:700}});
  await page.setContent(`<style>form{position:fixed;bottom:30px;width:840px}footer{display:flex;justify-content:space-between}
  button{height:30px}.ProseMirror{min-height:50px}nav div{width:200px;height:36px}</style>
  <nav></nav><main data-codex-composer-root><div data-above-composer-conversation-id="local:${a}"></div>
  <form><section data-composer-attachments></section><div class="ProseMirror" contenteditable="true"></div>
  <footer><button type="button" id="plus">+</button><button type="button" aria-label="发送" id="send">↑</button></footer></form></main>`);
  await page.evaluate(({a,b})=>{
    const $=s=>document.querySelector(s),editor=$('.ProseMirror'),extra=$('section'),send=$('#send');
    const drafts={[a]:['用户的草稿',''],[b]:['修改后的续跑','<span data-attachment-id="sample">report.pdf</span><q data-composer-quote>引用片段</q>']};
    window.sent=[];
    window.switchTo=id=>{
      window.thread=id;
      $('[data-above-composer-conversation-id]').setAttribute('data-above-composer-conversation-id','local:'+id);
      editor.textContent=drafts[id][0];extra.innerHTML=drafts[id][1];send.disabled=false;
      for(const n of document.querySelectorAll('nav div'))n.setAttribute('data-app-action-sidebar-thread-selected',String(n.dataset.appActionSidebarThreadId==='local:'+id));
    };
    for(const id of [a,b]){
      const row=$('nav').appendChild(document.createElement('div'));
      row.role='button';row.textContent='重名会话';
      Object.assign(row.dataset,{appActionSidebarThreadId:'local:'+id,appActionSidebarThreadKind:'local',appActionSidebarThreadHostId:'local'});
      row.onclick=()=>window.switchTo(id);
    }
    editor.oninput=()=>{send.disabled=!editor.textContent};
    send.onclick=()=>{
      window.sent.push([window.thread,editor.textContent,extra.querySelector('span')?.textContent||'',extra.querySelector('q')?.textContent||'']);
      editor.textContent=extra.textContent='';send.disabled=true;
    };
    window.switchTo(a);
  },{a,b});
  const cdp=await page.context().newCDPSession(page);
  const evaluate=await createView(async(m,p)=>{
    const r=await cdp.send(m,p);
    if(m==='Page.getFrameTree')r.frameTree.frame.url='app://-/index.html';
    if(r.exceptionDetails)console.error(r.exceptionDetails.exception?.description);
    return r;
  });
  assert(await evaluate(setup));
  const run=async p=>evaluate(exchange(p));
  const ids={[a]:turn,[b]:turn};
  async function sync(){
    const init=await run();
    const id=init.surface.ref;
    await run({revision:init.revision,update:[id,{kind:'local',turnId:ids[id],provider:'openai',model:'test',limits:[],chat:{short:'本地'}},{},null,{},{}]});
  }
  const commands=[];
  const bridge=desktopDelivery(async packet=>{
    const command=packet.composerCommand;
    commands.push(command.op);
    await sync();
    const {composerResult}=await run(packet);
    assert.doesNotMatch(JSON.stringify([packet,composerResult]),/续跑|report.pdf|引用片段|用户的草稿|修改后/);
    if(composerResult.clicked)ids[command.id]=randomUUID();
    bridge.receive(composerResult);
  },{pause:()=>wait(80)});
  const prepare=(id,hasText=false,hasExtras=false)=>bridge.prepare({id,turnId:ids[id]||turn,hasText,hasExtras},()=>true);
  const contents=()=>page.evaluate(()=>window.sent);
  // Switch by exact local ID, send the rich draft, then restore the previous chat.
  const first=await prepare(b,true,true);
  assert.ok(first.send,first.wait);
  assert.match((await prepare(a)).wait,/其他会话/);
  const response=await first.send();
  assert.equal(response.receipt,ids[b]);
  await first.release();
  assert.deepEqual(await contents(),[[b,'修改后的续跑','report.pdf','引用片段']]);
  assert.equal(await page.evaluate(()=>window.thread),a);
  await page.evaluate(()=>{
    document.querySelector('.ProseMirror').innerHTML='<p><br></p>';
    document.querySelector('section').innerHTML='<span data-attachment-id="abc">image.png</span>';
  });
  const second=await prepare(a,false,true);
  assert.ok(second.send,second.wait);
  assert.equal((await second.send()).receipt,ids[a]);
  await second.release();
  assert.deepEqual((await contents())[1],[a,'','image.png','']);
  // Missing rich content never becomes an accidental plain-text submission.
  assert.match((await prepare(a,false,true)).wait,/草稿/);
  const empty=await prepare(a);
  assert.ok(empty.send,empty.wait);
  assert.equal((await empty.send()).receipt,ids[a]);
  await empty.release();
  assert.deepEqual((await contents())[2],[a,'继续','','']);
  await page.evaluate(()=>window.switchTo(window.thread));
  await page.evaluate(()=>document.querySelector('#send').disabled=true);
  assert.match((await prepare(a,true)).wait,/发送键/);
  await page.evaluate(()=>{
    const send=document.querySelector('#send');
    send.disabled=false;send.setAttribute('aria-label','停止');
  });
  assert.match((await prepare(a,true)).wait,/发送键/);
  await page.evaluate(()=>{
    document.querySelector('#send').setAttribute('aria-label','发送');
    document.querySelector('section').innerHTML='<span data-uploading="true">上传中</span>';
  });
  assert.match((await prepare(a,true,true)).wait,/附件/);
  await page.evaluate(()=>document.querySelector('section').innerHTML='');
  const rev=(await run()).revision;
  await page.evaluate(()=>document.querySelector('section').innerHTML='<span>new upload</span>');
  const view={kind:'local',turnId:ids[a],model:'test',limits:[],chat:{short:'本地'}};
  await run({revision:rev,update:[a,view,{},null,{enabled:true},{}]});
  await page.evaluate(()=>document.querySelector('section').innerHTML='');
  const stale=await run({composerCommand:{ticket:randomUUID(),id:a,turnId:ids[a],op:'prepare',expires:Date.now()+2000}});
  assert.match(stale.composerResult.wait,/附件/);
  const race=await prepare(a,true);
  await page.evaluate(id=>window.switchTo(id),b);
  assert.match((await race.send()).wait,/切换/);await race.release();
  assert.match((await prepare(randomUUID())).wait,/侧栏/);
  const typing=await prepare(b,true,true);
  await page.locator('.ProseMirror').press('End');await page.keyboard.type('edit');
  assert.match((await typing.send()).wait,/空闲/);await typing.release();
  assert.equal((await contents()).length,3);
  assert.equal(commands.filter(x=>x==='click').length,5);
  await evaluate(remove);
  console.log('Native button: rich draft, attachment-only, blank, restored chat, upload, disabled, changed thread and active editing passed');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
