const {chromium}=require('playwright-core'),assert=require('node:assert/strict'),fs=require('node:fs');
const base='..';
const install='('+require(base+'/codex/widget.cjs').toString()+')('+require(base+'/codex/theme.cjs').toString()+','+require(base+'/codex/views.cjs').toString()+','+JSON.stringify(fs.readFileSync(require.resolve(base+'/codex/style.css'),'utf8'))+')';
const id='019a1000-1111-7111-8111-aaaaaaaaaaaa';
const panels=['kind','speed','total','cache','fp','five','week','context'];
(async()=>{
fs.mkdirSync('ui-results',{recursive:true});
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
 const p=await browser.newPage({viewport:{width:860,height:620},deviceScaleFactor:1.25});
 const errors=[];p.on('pageerror',e=>{errors.push(e.message);console.log('error',e.message)});
 await p.setContent(`<style>
 html{color-scheme:light;--color-token-text-primary:#202020;--color-token-text-secondary:#686868;--color-token-border-default:#0001;--color-token-bg-primary:#fff;background:#fafafa}
 html.dark{color-scheme:dark;--color-token-text-primary:#f5f5f5;--color-token-text-secondary:#aaa;--color-token-border-default:#ffffff1a;--color-token-bg-primary:#171717;background:#141414}
 body{font:14px "Segoe UI",sans-serif;color:var(--color-token-text-primary)}
 main{position:fixed;left:5%;bottom:22px;width:90%}.ComposerLayoutFooter-x{padding:10px;border-radius:22px;border:1px solid var(--color-token-border-default);background:white;box-shadow:0 2px 8px #00000007}.dark .ComposerLayoutFooter-x{background:#353637}.ProseMirror{padding:7px 10px;height:36px;color:#888}footer{display:flex;align-items:center;justify-content:space-between}button{background:none;color:var(--color-token-text-secondary);height:28px;min-width:60px;border:none;font:13px "Segoe UI";padding-inline:6px}.right{display:flex;align-items:center;gap:8px}.right button:last-child{font-size:16px;min-width:28px;border-radius:50%;color:var(--color-token-bg-primary);background:var(--color-token-text-primary)}
 </style><main><div data-above-composer-conversation-id="${id}"></div><div class="ComposerLayoutFooter-x"><div class="ProseMirror" contenteditable="true">向 Codex 提问</div><footer><button>＋　默认权限 ⌄</button><div class="right"><button>GPT-6.3 Astra ⌄</button><button>↑</button></div></footer></div></main>`);
 await p.evaluate(install);
 const {display,usage}=await import(base+'/codex/session.mjs');
 const {resolveSurface}=await import(base+'/codex/surface.mjs');
 const {displayBins}=await import(base+'/codex/retention.mjs');
 const now=Date.now();
 const s=display({requested:'gpt-6.3-astra',reported:'gpt-6.3-astra',provider:'openai',effort:'high',total:usage({input_tokens:1234000,cached_input_tokens:1123400,output_tokens:30580}),last:usage({input_tokens:149500,output_tokens:700,cached_input_tokens:142290}),turn:46338,ttft:1568,capacity:258400,tps:93.2,generation:true,limits:[{used:43,end:now+15806000,minutes:300},{used:37,end:now+320000000,minutes:10080}],limitAt:now,calls:22,compactions:2,compactedAt:now-3180000,beforeCompact:244982,afterCompact:30652,composition:{system:13000,user:4200,assistant:32000,tools:86000,other:15000},trend:[82,70,73,91,96,88,65,62,74,76,88,91,70,78,99,96,94,90,87,93.2].map((v,i)=>({speed:v,cache:.5+v/200}))});
 const h={sessions:71,all:{input:36000000,cached:31000000,output:2650000,total:38650000,usd:158.4},current:{usd:2.56},today:{total:3752832,usd:13.25},week:{total:15633465,usd:71.3},models:[{model:'gpt-6.3-astra',total:27410000},{model:'gpt-6.2-sol',total:11240000}],days:[10,34,22,54,70,96,74,25,50,94,85,56,37,82].map((n,i)=>({date:'2026-12-'+(14+i),total:n*40000,usd:n*.21})),rates:{input:8,cached:.4,output:40,source:'OpenAI Standard'},windows:s.limits.map(w=>({...w,samples:34,perHour:16.5,at:now,eta:now+12436000}))};
 h.evidence={model:s.model,calls:162,threads:8,matched:162,mismatches:0,at:now};h.style={model:s.model,n:26,rank:.31};h.windows[0].threads=8;
 s.chat=resolveSurface({},[{id,host:'local',source:'state'}],{family:'thread',ref:id}).chat;
 h.retention={model:s.model,n:235,threads:8,typical:2450000,longest:5910000,at:now,
  bins:displayBins([['<1 分',120,120],['1–5 分',69,69],['5–15 分',22,22],['15–30 分',10,9],['30–60 分',8,6],['1–6 时',6,1]].map(([label,n,hits])=>({label,n,hits,longest:0})))};
 // Keep the example bars consistent with the period totals.
 h.days[h.days.length-1]={...h.today,date:h.days.at(-1).date};
 for(const key of ['total','usd']){
   h.week[key]=h.days.slice(-7).reduce((sum,d)=>sum+d[key],0);
 }
 const activation={enabled:true,canArm:false,end:h.windows[0].end,model:s.model,message:''};
 for(const w of h.windows)w.recent=[83,81,78,78,76,71,70,65,63,61,60,57].map((y,i)=>[now-(11-i)*300000,y+43-w.used]);
 const report={model:s.model,provider:'openai',effort:'high',state:'行为相符',top:s.model,candidates:[{model:s.model,weight:86},{model:'gpt-6.2-astra',weight:11},{model:'gpt-6-astra',weight:3}],at:'15:08:12'};
 const resume={enabled:false,canArm:true,phase:'off',message:''};
 const update=async()=>p.evaluate(a=>window.__codexAntigrativePulse.update(...a),[id,s,h,report,resume,activation]);
 await update();
 const root=p.locator('#codex-antigrative-dashboard');
 const bar=root.locator('.strip');
 const btn=k=>root.locator('[data-id='+k+']');
 const menu=k=>root.locator('#panel-'+k);
 assert.equal(await bar.locator('button').count(),8);
 assert.equal(await root.locator('[data-id=history],#panel-history').count(),0);
 assert.equal(await btn('total').getAttribute('aria-label'),'用量');
 assert.match(await btn('total').innerText(),/\$2\.56/);
 for(const mood of ['light','dark']){
   await p.evaluate(m=>document.documentElement.className=m,mood);await p.waitForTimeout(240);
   for(const key of panels){
     await btn(key).hover();await p.waitForTimeout(245);
     assert(await menu(key).isVisible(),key);
     assert.equal(await root.locator('.menu:visible').count(),1);
     await btn(key).click(); await p.mouse.move(4,4);await p.waitForTimeout(145);
     assert(await menu(key).isVisible());
     const r=await menu(key).boundingBox();assert(r.x>=0&&r.x+r.width<=860&&r.y>=0&&r.height>100);
     if(key==='context'||key==='five'||key==='total'||key==='fp'||key==='cache'||key==='speed'){
       await p.screenshot({path:'ui-results/'+mood+'-'+key+'.png'});
       await menu(key).screenshot({path:'ui-results/card-'+mood+'-'+key+'.png'});
     }
     if(key==='cache'){
       assert.equal(await menu(key).locator('.reuse').count(),4);
       const merged=await menu(key).locator('.reuse').first().innerText();
       assert.match(merged,/<15 分/);assert.match(merged,/211\/211/);
     }
     if(key==='total'){
       const usage=menu('total');
       const session=usage.locator('.usage-session'),history=usage.locator('.usage-history');
       assert.match(await session.innerText(),/1,264,580/);
       assert.match(await session.innerText(),/46,338/);
       assert.match(await session.innerText(),/150,200/);
       assert.match(await session.innerText(),/\$2\.56/);
       assert.equal(await history.locator('.plot i').count(),14);
       assert.equal(await history.locator('tbody tr').count(),3);
       assert.match(await history.innerText(),/38,650,000/);
       assert.match(await history.innerText(),/\$158\.40/);
       await history.locator('.plot span').nth(4).hover({position:{x:4,y:1}});
       assert.match(await history.locator('.axis').innerText(),/2,800,000 Token/);
       await p.mouse.move(4,4);
       assert.match(await history.locator('.axis').innerText(),/近 14 天/);
       const guide=history.locator('details');
       await guide.locator('summary').click();
       assert.match(await guide.innerText(),/gpt-6\.3-astra/);
       // A background scan can change only history while this session is idle.
       h.week.total+=1;await update();
       assert.equal(await guide.evaluate(x=>x.open),true);
       assert.match(await history.innerText(),new RegExp(h.week.total.toLocaleString('en-US')));
       h.week.total-=1;await update();
       await guide.locator('summary').click();
     }
     if(key==='fp'||key==='five'){
       await menu(key).locator('button:not(.exit,.activate,.stepper button)').click();
       const job=await p.evaluate(()=>window.__codexAntigrativePulse.poll());
       assert.equal(job.ask.what,key==='fp'?'probe':'arm');assert.equal(job.ask.id,id);
       assert.equal((await p.evaluate(()=>window.__codexAntigrativePulse.poll())).ask,null);
       await update();
       assert(await menu(key).locator('button:not(.exit,.activate,.stepper button)').isEnabled());
     }
     await p.keyboard.press('Escape');
     assert(!await menu(key).isVisible());
   }
 }
 // Documentation only. Show three independent popovers side by side, using synthetic data.
 await p.setViewportSize({width:1120,height:966});await p.waitForTimeout(120);
 await p.evaluate(()=>{
   const host=document.getElementById('codex-antigrative-dashboard');
   const root=host.shadowRoot;
   root.activeElement?.blur();
   const preview=document.createElement('div');preview.id='sample';
   preview.style.cssText='position:fixed;inset:0;pointer-events:none';
   for(const [i,key] of ['total','five','cache'].entries()){
     const clone=root.getElementById('panel-'+key).cloneNode(true);
     clone.removeAttribute('id');clone.hidden=false;
     clone.style.cssText='bottom:162px;left:'+(44+i*352)+'px;max-height:728px';
     clone.querySelector('.exit').remove();
     if(key==='total')clone.querySelector('details').open=true;
     preview.append(clone);
   }
   root.append(preview);
   const label=document.createElement('div');
   label.style.cssText='position:fixed;top:23px;left:45px;right:45px;display:flex;justify-content:space-between;align-items:baseline;font-size:18px;font-weight:600;letter-spacing:-.3px';
   label.textContent='Codex Dashboard  3.6';
   const info=document.createElement('span');info.style.cssText='font-size:12px;color:#a1a1a1;font-weight:400';
   info.textContent='独立面板预览    ·    示例数据';label.append(info);
   preview.append(label);
   document.querySelector('main').style.cssText='left:44px;right:44px;width:auto;bottom:26px';
 });
 await p.waitForTimeout(240);
 await p.screenshot({path:'ui-results/preview.png'});
 await p.evaluate(()=>{
   document.getElementById('codex-antigrative-dashboard').shadowRoot.getElementById('sample').remove();
   document.querySelector('main').removeAttribute('style');
 });
 // Compare the two chat services and a local thread, with synthetic records.
 await p.setViewportSize({width:1120,height:578});
 const profiles=[
   resolveSurface({},[{id,host:'chatgpt',work:true}],{family:'chatgpt',ref:id}).chat,
   resolveSurface({},[],{family:'thread',ref:id,host:'durable'},{membership:'durable'}).chat,
   s.chat
 ];
 await p.evaluate(({id,profiles,s,h})=>{
   const root=document.getElementById('codex-antigrative-dashboard').shadowRoot;
   const samples=document.createElement('div');samples.id='comparisons';
   const title=document.createElement('div');
   title.textContent='Codex Dashboard   /   聊天种类';
   title.style.cssText='position:fixed;top:32px;left:44px;font-size:19px;letter-spacing:-.4px;font-weight:600';
   const tag=document.createElement('div');
   tag.textContent='3.6    ·    示例数据';
   tag.style.cssText='position:fixed;top:40px;right:44px;color:#aaa;font-size:12px';
   samples.append(title,tag);
   for(const [i,chat] of profiles.entries()){
     const api=window.__codexAntigrativePulse;
     api.update(id,{...s,chat,kind:i===2?'local':'cloud',visible:[1542,860][i]},h);
     const button=root.querySelector('[data-id=kind]');
     button.click();
     const card=root.getElementById('panel-kind').cloneNode(true);
     card.removeAttribute('id');card.hidden=false;
     card.style.cssText='top:96px;left:'+(44+i*352)+'px;bottom:auto';
     card.querySelector('.exit').remove();
     card.querySelector('details').open=false;
     const chip=button.cloneNode(true);
     chip.style.cssText='position:fixed;bottom:28px;left:'+(44+i*352)+'px;padding-inline:10px;pointer-events:none';
     samples.append(card,chip);api.dismiss();
   }
   root.append(samples);
   document.querySelector('main').hidden=true;
   root.querySelector('.strip').hidden=true;
 },{id,profiles,s,h});
 await p.waitForTimeout(240);
 await p.screenshot({path:'ui-results/routes.png'});
 await p.evaluate(()=>{
   document.getElementById('codex-antigrative-dashboard').shadowRoot.getElementById('comparisons').remove();
   document.querySelector('main').hidden=false;
 });
 await update();
 for(const width of [860,600,440,375,300]){
   await p.setViewportSize({width,height:630});await p.waitForTimeout(140);
   const r=await bar.boundingBox(),first=await p.locator('footer button').first().boundingBox(),last=await p.locator('footer .right').boundingBox();
   console.log(width,r?.width,'space',last.x-first.x-first.width);
   assert(r&&r.x>=0&&r.x+r.width<=width);
   const editor=await p.locator('.ProseMirror').boundingBox();
   if(last.x-first.x-first.width<122)assert(r.y+r.height<=editor.y);
   else assert(r.x>=first.x+first.width&&r.x+r.width<=last.x);
   for(const key of ['five','week']){
     const n=btn(key).locator('.number');
     assert(await n.isVisible());assert.match(await n.innerText(),/^\d+%$/);
     const b=await n.boundingBox();assert(b.x>=r.x&&b.x+b.width<=r.x+r.width);
   }
 }
 await p.setViewportSize({width:860,height:600});await p.waitForTimeout(120);
 await btn('context').click();
 await p.evaluate(()=>{document.querySelector('[data-above-composer-conversation-id]').setAttribute('data-above-composer-conversation-id','019a1000-1111-7111-8111-bbbbbbbbbbbb');window.__codexAntigrativePulse.poll()});
 assert(!await bar.isVisible());assert.equal(await root.locator('.menu:visible').count(),0);
 await p.evaluate(()=>window.__codexAntigrativePulse.dispose());
 assert.equal(await root.count(),0);assert.deepEqual(errors,[]);
 console.log('verified');
}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
