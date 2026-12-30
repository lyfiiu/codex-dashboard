// Exercise the desktop UI through a real isolated world on an offline fixture.
// No interaction with the user's desktop, chats, CLI or model is involved.
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict'),fs=require('node:fs');
const id='019a1000-1111-7111-8111-aaaaaaaaaaaa',turnId='019a1000-1111-7111-8111-bbbbbbbbbbbb';
const fixture='<style>html{color-scheme:dark;background:#171717;--color-token-bg-primary:#202020;--color-token-text-primary:#eee;--color-token-text-secondary:#bcbcbc}main{position:fixed;bottom:22px;left:5%;width:90%}form{border-radius:24px;background:#353637;padding:10px}footer,.inline{display:flex;align-items:center;justify-content:space-between}.inline .ProseMirror{flex:1}p{margin:0}.ProseMirror{padding:5px}button{height:32px;padding:0 10px;min-width:32px;border:0;border-radius:16px}</style><main><div data-above-composer-conversation-id="local:'+id+'"></div><form><div contenteditable="true" class="ProseMirror"><p>继续分析</p><p>保持格式</p></div><footer><button type="button">＋ 默认权限</button><div><button type="button">GPT-6.3 Astra Max</button><button type="button">发送</button></div></footer></form></main>';
(async()=>{
 const {createView,setup,exchange,remove}=await import('../codex/desktop.mjs');
 const {display}=await import('../codex/session.mjs');
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try{
  fs.mkdirSync('ui-results',{recursive:true});
  const page=await browser.newPage({viewport:{width:1060,height:920}});
  const session=await page.context().newCDPSession(page);
  await page.setContent(fixture);
  const evaluate=await createView(async(m,p)=>{
    const r=await session.send(m,p);
    if(m==='Page.getFrameTree')r.frameTree.frame.url='app://-/index.html';
    if(r.exceptionDetails)console.error(r.exceptionDetails.exception?.description);
    return r;
  });
  assert.equal(await evaluate(setup),true);
  const run=packet=>evaluate(exchange(packet));
  const first=await run();
  assert.equal(first.surface.ref,id);
  assert.equal(first.surface.model,'gpt-6.3-astra');
  const s=display({turnId,requested:'gpt-6.3-astra',running:false,provider:'openai',effort:'high',limits:[
    {minutes:300,end:Date.now()+600000,used:88},{minutes:10080,end:Date.now()+7200000,used:34}]});
  s.chat={short:'Codex 本地'};
  const options={canArm:true,enabled:false,nextTurn:true};
  const update=(resume=options,revision=first.revision)=>run({revision,update:[id,s,{},null,resume,{canArm:true}]});
  const result=await update();
  assert.equal(result.rendered.visible,true);assert.equal(result.rendered.items.length,8);
  const root=page.locator('#codex-antigrative-dashboard');
  const five=root.locator('[data-id=five]');
  await five.click();
  await page.waitForTimeout(150);
  const plus=root.getByRole('button',{name:'增加续跑次数'});
  const toggle=root.locator('.resume');
  const counter=root.locator('.stepper output');
  await plus.click();await plus.click();
  assert.equal(await counter.innerText(),'3 次');
  await update({...options,message:'等待下一轮'});assert.equal(await counter.innerText(),'3 次');
  assert(!JSON.stringify(await run()).includes('继续分析'));
  await page.screenshot({path:'ui-results/desktop-5h.png'});
  await toggle.click();
  const request=await run();assert.equal(request.ask.what,'arm');assert.equal(request.ask.count,3);
  assert.deepEqual(request.composer,{ok:true,hasText:true,hasExtras:false});
  assert(!JSON.stringify(request).includes('继续分析'));
  assert.equal((await run()).ask,undefined);
  const ask=async(request,fields={})=>{
    const q={kind:request.ask.what,model:s.model,origin:request.ask.origin,ticket:'test-'+request.ask.origin,
      expiresAt:Date.now()+90_000,count:request.ask.count,nextTurn:true,...fields};
    const packet={revision:first.revision,update:[id,s,{},null,options,{canArm:true}],question:q};
    await run(packet);
    await page.waitForTimeout(165);
    return packet;
  };
  const modal=root.locator('dialog[open]');
  async function capture(label){
    const b=await modal.boundingBox();const viewport=page.viewportSize();
    assert(b.x>=0&&b.y>=0&&b.x+b.width<=viewport.width&&b.y+b.height<=viewport.height);
    assert(await modal.evaluate(d=>d.matches(':modal')&&d.scrollWidth===d.clientWidth));
    const clip={x:Math.floor(b.x-32),y:Math.floor(b.y-32),width:b.width+64,height:b.height+64};
    await page.screenshot({clip,path:'ui-results/dialog-'+label+'.png'});
  }
  const packet=await ask(request);
  await capture('resume');
  assert.match(await modal.locator('.confirm-text').innerText(),/保留附件和引用/);
  assert(await modal.locator('.confirm-cancel').evaluate(el=>el.matches(':focus')));
  await run(packet);
  assert.equal(await modal.count(),1);
  await page.keyboard.press('Enter');
  const rejected=await run();
  assert.equal(rejected.ask.what,'answer');assert.equal(rejected.ask.accept,false);
  assert(!rejected.composer&&!rejected.ask.draft);
  await run(packet);assert.equal(await modal.count(),0);
  const armed={enabled:true,count:3,sent:1,remaining:2,activeCount:2};
  await update(armed);
  assert.match(await root.locator('#panel-five').innerText(),/剩余 2 \/ 3 次/);
  assert(await plus.isDisabled());await toggle.click();
  assert.equal((await run()).ask.what,'cancel');
  await update();
  await page.evaluate(()=>document.querySelector('.ProseMirror').innerHTML='<p><br></p>');
  await toggle.click();assert.deepEqual((await run()).composer,{ok:true,hasText:false,hasExtras:false});
  await update();
  for(let i=0;i<7;i++)await plus.click();
  assert.equal(await counter.innerText(),'10 次');assert(await plus.isDisabled());
  await root.locator('.activate').click();
  const activation=await run();
  await ask(activation);await capture('activate');
  await page.mouse.click(40,50);assert.equal((await run()).ask.accept,false);
  await update();await page.keyboard.press('Escape');
  await page.evaluate(()=>{
    document.documentElement.className='light';
    document.documentElement.style.cssText='background:#fafafa;color-scheme:light;--color-token-bg-primary:white;--color-token-text-primary:#191919;--color-token-text-secondary:#666';
  });
  await root.locator('[data-id=fp]').click();await root.locator('#panel-fp .action').click();
  const probe=await run();
  await ask(probe);await capture('probe');
  await modal.locator('.confirm-close').click();assert.equal((await run()).ask.accept,false);
  await page.keyboard.press('Escape');await update();
  await page.evaluate(()=>document.querySelector('.ProseMirror').textContent='<b>x</b>'.repeat(200));
  await page.locator('.ProseMirror').evaluate(el=>el.style.cssText='min-height:14px;max-height:45px;overflow:auto;overflow-wrap:anywhere');
  await five.click();await toggle.click();
  const long=await run();
  await page.setViewportSize({width:334,height:401});
  await ask(long);
  assert.equal(await modal.locator('.confirm-text b').count(),0);
  assert(!JSON.stringify(long).includes('<b>'));
  assert(await modal.evaluate(el=>el.scrollWidth===el.clientWidth));
  // A late app layer, even at maximum z-index, cannot conceal a modal.
  await page.evaluate(()=>{
    const cover=document.body.appendChild(document.createElement('div'));
    cover.id='cover';cover.style.cssText='position:fixed;inset:0;z-index:2147483647;background:red';
  });
  assert(await modal.evaluate(el=>el.matches(':modal')));
  await modal.locator('.confirm-accept').click({timeout:2000});
  await page.evaluate(()=>document.querySelector('#cover').remove());
  const decision=await run();
  assert.equal(decision.ask.accept,true);assert(!decision.composer&&!JSON.stringify(decision).includes('<b>'));
  await page.setViewportSize({width:1060,height:920});
  await update();
  await toggle.click();await ask(await run());assert(await modal.isVisible());
  await run({wake:true});assert.equal(await modal.count(),0);
  assert.equal((await update()).rendered.visible,true);
  assert.equal(await page.evaluate(()=>typeof window.codexDock),'undefined');
  // Reproduce the single-line document composer, including its space for
  // elapsed time and the three native controls to the right of the metrics.
  await page.evaluate(()=>{
    const bar=document.querySelector('form');
    document.documentElement.className='dark';
    document.documentElement.style.cssText='background:#171717;color-scheme:dark;--color-token-bg-primary:#202020;--color-token-text-primary:#eee;--color-token-text-secondary:#bcbcbc';
    bar.style.cssText='display:flex;align-items:center;gap:4px;padding:6px 8px;width:544px;border-radius:24px;background:#2c2c2c;position:relative;left:50%;transform:translateX(-50%)';
    bar.innerHTML='<button type="button">＋</button><div contenteditable="true" class="ProseMirror"><span>处理中，已用时 15分 2秒</span></div><button type="button" aria-label="编辑器选项"><svg width="16" height="16" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.6" fill="none"><path d="M3 7h11m6 0h1M3 17h3m6 0h9"/><circle cx="17" cy="7" r="3"/><circle cx="9" cy="17" r="3"/></svg></button><button type="button" aria-label="听写"><svg width="16" height="16" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.6" fill="none"><rect x="8" y="2" width="8" height="13" rx="4"/><path d="M5 11a7 7 0 0 0 14 0M12 18v4"/></svg></button><button type="button" aria-label="停止">■</button>';
    for(const button of bar.querySelectorAll('button'))button.style.cssText='display:grid;place-items:center;width:32px;min-width:32px;height:32px;padding:0;color:white;background:none;font-size:17px';
    bar.lastElementChild.style.cssText+=';background:white;color:#222;font-size:12px';
    const editor=bar.querySelector('.ProseMirror');
    editor.style.cssText='flex:1;padding:0;white-space:nowrap;font:14px "Segoe UI";color:#999;overflow:hidden';
    editor.firstChild.style.cssText='display:inline-block;width:249px';
  });
  await page.waitForTimeout(80);
  const small=await run();
  const week=root.locator('[data-id=week]');
  const snapshot=async(left5,left7)=>{
    const state={...s,fraction:.35,limits:s.limits.map((w,i)=>({...w,used:100-(i?left7:left5)}))};
    const packet={revision:small.revision,update:[id,state,{},null,options,{}]};
    const {rendered}=await run(packet);
    for(const [button,value] of [[five,left5],[week,left7]]){
      assert(await button.isVisible());assert(await button.locator('.number').isVisible());
      assert.equal(await button.locator('.number').innerText(),value+'%');
    }
    const strip=root.locator('.strip');
    assert(await strip.evaluate(el=>el.scrollWidth===el.clientWidth&&el.scrollLeft===0));
    const [r,edit,native]=await Promise.all([strip.boundingBox(),page.locator('.ProseMirror span').boundingBox(),
      page.getByLabel('编辑器选项').boundingBox()]);
    if(r.y+r.height>edit.y)assert(r.x>=edit.x+edit.width&&r.x+r.width<native.x);
    return rendered;
  };
  await snapshot(0,7);
  const tight=await snapshot(100,100);
  assert.deepEqual(tight.items,['five','week','context']);
  assert(tight.width<=135);
  await page.waitForTimeout(160);
  const box=await page.locator('form').boundingBox();
  await page.screenshot({clip:{x:box.x-14,y:box.y-14,width:box.width+28,height:box.height+28},path:'ui-results/compact-quotas.png'});
  await five.click();
  assert(await root.locator('#panel-five').isVisible());
  await five.press('ArrowRight');assert(await root.locator('#panel-week').isVisible());
  await week.press('ArrowLeft');assert(await root.locator('#panel-five').isVisible());
  await page.keyboard.press('Escape');
  const setSpace=async extra=>{
    await page.locator('form').evaluate((el,n)=>el.style.width=544+n+'px',extra);
    await page.waitForTimeout(60);
  };
  await setSpace(360);assert.equal((await snapshot(36,74)).items.length,8);
  await root.locator('[data-id=speed]').click();
  await setSpace(-12);assert.deepEqual((await snapshot(100,100)).items,['five','week']);
  assert.equal(await root.locator('.menu:visible').count(),0);
  await five.press('ArrowLeft');assert(await root.locator('#panel-week').isVisible());
  await page.keyboard.press('Escape');
  await setSpace(-70);await snapshot(100,100);
  await setSpace(360);assert.equal((await snapshot(100,100)).items.length,8);
  await page.evaluate(()=>{
    const bar=document.querySelector('form');
    bar.removeAttribute('style');bar.className='inline';
    bar.innerHTML='<button type="button">＋</button><div contenteditable="true" class="ProseMirror"><br></div><button type="button">听写</button><button type="button">发送</button>';
    document.querySelector('[data-above-composer-conversation-id]').remove();
    location.hash='/dots/'+'x'.repeat(64)+'~'+'z'.repeat(32);
  });
  await page.waitForTimeout(110);
  const dot=await run();
  assert.equal(dot.rendered.visible,false);
  assert.match(dot.surface.path,/^\/dots\//);
  const showDot=()=>run({revision:dot.revision,update:['cloud-dot',{kind:'cloud',chat:{short:'Dot'},limits:[]},{},null,null,{}]});
  assert.equal((await showDot()).rendered.visible,true);
  assert.equal(await root.locator('[data-id=kind]').innerText(),'Dot');
  await five.click();assert.equal(await toggle.count(),0);
  await page.keyboard.press('Escape');
  await page.setViewportSize({width:376,height:680});
  await page.evaluate(()=>{
    const item=document.createElement('div');item.setAttribute('role','alert');item.style.height='100px';
    item.innerHTML='<button>升级</button>';document.querySelector('form').before(item);
  });
  await page.waitForTimeout(100);await showDot();
  const rect=await root.locator('.strip').boundingBox();
  const alert=await page.locator('[role=alert]').boundingBox();
  assert(rect&&rect.y+rect.height<=alert.y);
  await evaluate(remove);assert.equal(await root.count(),0);
  console.log('Desktop isolated view, quota priority and resize, multiline and empty drafts, count, cancellation, Dot, alert and wake passed');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
