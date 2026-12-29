const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
(async()=>{
const {buildHTML}=await import('../codex/native-view.mjs');
const {resolveSurface}=await import('../codex/surface.mjs');
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
 for(const scale of [1,1.25,1.5,2]){
 const p=await browser.newPage({viewport:{width:960,height:760},deviceScaleFactor:scale});
 const errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.evaluate(()=>{
   window.jobs=[];
   window.chrome.webview={postMessage:m=>jobs.push(m),addEventListener:(event,fn)=>window.fromNative=data=>fn({data})};
 });
 await p.setContent(buildHTML());
 const send=data=>{
   if(data.layout){
     const layout={...data.layout};
     for(const k of ['left','right','cy','menuTop'])if(k in layout)layout[k]=Math.round(layout[k]*scale/1.5);
     data={layout};
   }
   return p.evaluate(data=>window.fromNative(data),data);
 };
 const id='019a1000-1111-7111-8111-aaaaaaaaaaaa';
 const local={turnId:id,model:'test',provider:'openai',kind:'local',trend:[],limits:[],context:'25%',fraction:.25};
 const win={minutes:300,end:Date.now()+3600000,used:32,threads:3,samples:10,at:Date.now(),eta:Date.now()+2500000,recent:[[Date.now()-60000,75],[Date.now(),68]]};
 const h={windows:[win,{...win,minutes:10080,used:4}],evidence:{calls:10,matched:9,mismatches:1,threads:3,model:'test'}};
 const report={model:'test',state:'行为相符',provider:'openai'};
 const refresh=(message='待确认')=>send({update:[id,local,h,report,{canArm:true,message},{canArm:true,model:'test',message:'仅一次'}]});
 await send({layout:{left:240,right:1080,cy:1080,dark:true}});
 // WinForms keeps WebView2 hidden until the first valid toolbar cutout.
 // Freeze animation frames to reproduce its initial hidden state.
 await p.evaluate(()=>{
   window.originalFrame=window.requestAnimationFrame;
   window.requestAnimationFrame=()=>-1;
   window.jobs.length=0;
 });
 await refresh();
 assert(await p.evaluate(()=>window.jobs.some(m=>m.regions?.length===1)),'toolbar needs a first region before rAF');
 await p.evaluate(()=>{window.requestAnimationFrame=window.originalFrame});
 const root=p.locator('#codex-antigrative-dashboard');
 const button=name=>root.locator('[data-id='+name+']');
 // The WebView and native cutout must be stationary even on the first
 // frame. Observe real animation frames, including a live refresh in flight.
 for(const dark of [true,false]){
   await send({layout:{left:240,right:1080,cy:1080,dark}});
   const probe=await root.evaluate(async (node,{id,local,h,report})=>{
     const root=node.shadowRoot,raf=()=>new Promise(resolve=>requestAnimationFrame(resolve));
     await raf();await raf();
     const start=window.jobs.length;
     root.querySelector('[data-id=fp]').click();
     const frames=[];
     for(let i=0;i<12;i++){
       if(i===3)window.fromNative({update:[id,local,h,report,{},{}]});
       const panel=root.getElementById('panel-fp'),box=panel.getBoundingClientRect(),css=getComputedStyle(panel);
       frames.push([box.x,box.y,box.right,box.bottom,css.animationName,css.transform,css.boxShadow,css.opacity]);
       await raf();
     }
     const cuts=window.jobs.slice(start).filter(m=>m.regions?.length===2).map(m=>m.regions[1]);
     window.fromNative({dismiss:true});await raf();await raf();
     return {frames,cuts,dpr:window.devicePixelRatio};
   },{id,local,h,report});
   const {frames,cuts,dpr}=probe;
   assert.equal(new Set(frames.map(x=>JSON.stringify(x))).size,1,'popup moved during initial paint');
   assert.deepEqual(frames[0].slice(4),['none','none','none','1']);
   assert.equal(cuts.length,1,'opening a menu should publish exactly one native clip');
   const [x,y,w,height]=cuts[0],[l,t,r,b]=frames[0];
   assert(x>=l*dpr&&y>=t*dpr&&x+w<=r*dpr&&y+height<=b*dpr);
   console.log('stationary popup',dark?'dark':'light',dpr,frames.length,'samples',cuts.length,'clip');
 }
 await send({layout:{left:240,right:1080,cy:1080,dark:true}});
 await refresh();
 await button('five').click();
 assert.equal(await root.locator('textarea').count(),0);
 assert.match(await root.locator('.resume-hint').innerText(),/聊天栏/);
 await root.locator('.toggle:not(.activate)').click();
 const lastAsk=()=>p.evaluate(()=>window.jobs.filter(x=>x.ask).at(-1).ask);
 const job=await lastAsk();
 assert.equal(job.what,'arm');assert(!('text' in job));assert(!('composer' in job));
 await refresh();
 await root.locator('.activate').click();assert.equal((await lastAsk()).what,'activate');
 await send({update:[id,local,h,report,{enabled:true,draftChars:12},{enabled:true,model:'test',message:'已预约'}]});
 assert.match(await root.locator('.resume-hint').innerText(),/12 字/);await root.locator('.activate').click();assert.equal((await lastAsk()).what,'deactivate');
 await send({switching:true});
 assert.equal(await root.locator('.strip:visible').count(),0);
 await send({layout:{left:480,right:1080,cy:1080,dark:true,menuTop:862,fill:'#353637'}});
 const chat=resolveSurface({permission:true},[{id,work:true,host:'chatgpt'}],{family:'chatgpt',ref:id}).chat;
 const cloud={chat,kind:'cloud',model:'gpt-6-sol',provider:'ChatGPT',visible:1542,context:'—',trend:[],limits:[]};
 await send({update:['cloud-x',cloud,{...h,retention:{threads:2,n:5,typical:600000,longest:600000,bins:[{n:5,hits:4,label:'5–15 分'}]}},report,{},{}]});
 assert.equal(await root.locator('.menu:visible').count(),0);
 await button('kind').click();assert.match(await root.locator('#panel-kind').innerText(),/ChatGPT 云端/);
 assert.match(await root.locator('#panel-kind').innerText(),/Work/);
 assert.match(await root.locator('#panel-kind').innerText(),/chatgpt/);
 assert.equal(await button('kind').innerText(),'ChatGPT 云端');
 assert.match(await button('five').innerText(),/68%/);
 assert.match(await button('week').innerText(),/96%/);
 await root.locator('#panel-kind summary').click();
 assert.equal(await root.locator('#panel-kind .route').count(),9);
 const rect=await root.locator('#panel-kind').boundingBox();
 assert(rect.y+rect.height<=862/1.5);
 // A cloud conversation still has local history in the shared panel.
 assert.equal(await root.locator('.metric').count(),8);
 assert.equal(await root.locator('#panel-history').count(),0);
 await send({update:['cloud-x',cloud,{...h,loading:true},report,{},{}]});
 await button('total').click();
 const usage=root.locator('#panel-total');
 assert.match(await usage.innerText(),/正在汇总本地会话/);
 const totals={total:3210,input:3100,cached:2800,output:110,usd:1.23};
 const snapshot={...h,current:{usd:99},sessions:2,all:totals,today:totals,week:totals};
 await send({update:['cloud-x',cloud,snapshot,report,{},{}]});
 assert.match(await usage.locator('.usage-session').innerText(),/≈ 1,542/);
 assert.match(await usage.locator('.usage-session').innerText(),/ChatGPT 云端/);
 assert.doesNotMatch(await usage.innerText(),/\$99/);
 assert.match(await usage.locator('.usage-history').innerText(),/3,210/);
 assert.match(await usage.locator('.usage-history').innerText(),/\$1\.23/);
 assert.equal(await usage.evaluate(e=>e.scrollWidth>e.clientWidth),false);
 await send({update:['cloud-x',cloud,{...h,retention:{threads:2,n:5,typical:600000,bins:[{n:5,hits:4,label:'5–15 分'}]}},report,{},{}]});
 await button('cache').click();assert.match(await root.locator('#panel-cache').innerText(),/约 10 分钟/);
 assert.equal(await root.locator('#panel-cache .reuse').count(),1);
 await button('five').click();assert.match(await root.locator('#panel-five').innerText(),/3 个会话/);
 assert.equal(await root.locator('#panel-five textarea').count(),0);
 assert.equal(await root.locator('#panel-five .projection svg').count(),1);
 await button('fp').click();assert.equal(await root.locator('#panel-fp .action').count(),0);
 assert.doesNotMatch(await root.locator('#panel-fp').innerText(),/行为相符|test|个会话/);
 await send({dismiss:true});
 assert.equal(await root.locator('.menu:visible').count(),0);
 const task=resolveSurface({mode:'chatgpt'},[],{family:'thread',ref:id,host:'durable'}).chat;
 await send({update:['cloud-y',{...cloud,chat:task},h,report,{},{}]});
 assert.equal(await button('kind').innerText(),'Codex Cloud');
 await button('kind').click();
 const detail=await root.locator('#panel-kind').innerText();
 assert.match(detail,/Codex Cloud/);assert.match(detail,/hostId=durable/);
 assert.doesNotMatch(detail,/ChatGPT 历史同步/);
 await button('total').click();
 assert.match(await usage.locator('.usage-session').innerText(),/Codex Cloud/);
 assert.doesNotMatch(await usage.innerText(),/ChatGPT 云端/);
 await button('five').click();assert.equal(await root.locator('#panel-five textarea').count(),0);
 await send({dismiss:true});
 // Compact document window and Dot have no conventional model picker.
 await send({layout:{left:210,right:600,cy:1000,dark:true,fill:'#2c2c2c'}});
 await send({update:[id,{...local,chat:resolveSurface({compact:true},[{id,host:'local',source:'state'}],{family:'thread',ref:id}).chat},h,report,{},{}]});
 assert.equal(await button('kind').innerText(),'Codex 本地');
 const dot=resolveSurface({},[],{family:'dot',ref:'test-dot'}).chat;
 await send({update:['dot-sample',{...cloud,chat:dot},h,report,{},{}]});
 assert.equal(await button('kind').innerText(),'Dot');
 await button('kind').click();
 assert.match(await root.locator('#panel-kind').innerText(),/Dot 主对话/);
 await send({wake:true});
 assert.equal(await root.locator('.menu:visible').count(),0);
 await send({update:['dot-sample',{...cloud,chat:dot},h,report,{},{}]});
 assert.equal(await button('kind').innerText(),'Dot');
 const states=await p.evaluate(()=>window.jobs.filter(m=>m.regions).map(m=>m.regions.length));
 assert(states.includes(2));assert(states.includes(1));assert.deepEqual(errors,[]);
 await p.close();
 }
 const sleeper=await browser.newPage();
 await sleeper.clock.install();
 await sleeper.evaluate(()=>{window.chrome.webview={postMessage:()=>{},addEventListener:(k,fn)=>window.dispatchNative=data=>fn({data})}});
 await sleeper.setContent(buildHTML());
 await sleeper.evaluate(()=>{
   window.dispatchNative({layout:{left:100,right:800,cy:600,dark:true}});
   window.dispatchNative({update:['a',{kind:'local',context:'—',limits:[]},{},null,null,null]});
 });
 await sleeper.clock.fastForward(5*60*60*1000);
 await sleeper.evaluate(()=>window.dispatchNative({wake:true}));
 assert.equal(await sleeper.locator('#codex-antigrative-dashboard .strip:visible').count(),1);
 await sleeper.close();
 console.log('native bridge, sleep recovery, clipping, composer request, compact and Dot verified');
}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
