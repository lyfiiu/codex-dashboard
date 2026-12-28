const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
(async()=>{
const {buildHTML}=await import('../codex/native-view.mjs');
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
 const p=await browser.newPage({viewport:{width:960,height:760},deviceScaleFactor:1.5});
 const errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.evaluate(()=>{
   window.jobs=[];
   window.chrome.webview={postMessage:m=>jobs.push(m),addEventListener:(event,fn)=>window.fromNative=data=>fn({data})};
 });
 await p.setContent(buildHTML());
 const send=data=>p.evaluate(data=>window.fromNative(data),data);
 const id='019a1000-1111-7111-8111-aaaaaaaaaaaa';
 const local={turnId:id,model:'test',provider:'openai',kind:'local',trend:[],limits:[],context:'25%',fraction:.25};
 const win={minutes:300,end:Date.now()+3600000,used:32,threads:3,samples:10};
 const h={windows:[win],evidence:{calls:10,matched:9,mismatches:1,threads:3,model:'test'}};
 const report={model:'test',state:'行为相符',other:true};
 const refresh=(message='待确认')=>send({update:[id,local,h,report,{canArm:true,message},{canArm:true,model:'test',message:'仅一次'}]});
 await send({layout:{left:240,right:1080,cy:1080,dark:true}});
 await refresh();
 const root=p.locator('#codex-antigrative-dashboard');
 const button=name=>root.locator('[data-id='+name+']');
 await button('five').click();
 const input=root.locator('textarea');
 await input.fill('请继续下一步\n保留我的改动');
 await refresh('still active');
 assert.equal(await input.inputValue(),'请继续下一步\n保留我的改动');
 await root.locator('.toggle:not(.activate)').click();
 const lastAsk=()=>p.evaluate(()=>window.jobs.filter(x=>x.ask).at(-1).ask);
 const job=await lastAsk();
 assert.equal(job.what,'arm');assert.equal(job.text,'请继续下一步\n保留我的改动');
 await refresh();
 await root.locator('.activate').click();assert.equal((await lastAsk()).what,'activate');
 await send({update:[id,local,h,report,{enabled:true,text:'已确认'},{enabled:true,model:'test',message:'已预约'}]});
 assert(await input.isDisabled());await root.locator('.activate').click();assert.equal((await lastAsk()).what,'deactivate');
 const cloud={kind:'cloud',model:'gpt-6-sol',provider:'ChatGPT',visible:1542,context:'—',trend:[],limits:[]};
 await send({update:['cloud-x',cloud,h,report,{},{canArm:true,model:'test',message:'仅一次'}]});
 assert.equal(await root.locator('.menu:visible').count(),0);
 await button('kind').click();assert.match(await root.locator('#panel-kind').innerText(),/云端聊天/);
 await button('five').click();assert.match(await root.locator('#panel-five').innerText(),/3 个会话/);
 assert.equal(await root.locator('#panel-five textarea').count(),0);
 await button('fp').click();assert.equal(await root.locator('#panel-fp .action').count(),0);
 assert.match(await root.locator('#panel-fp').innerText(),/其他会话/);
 await send({dismiss:true});
 assert.equal(await root.locator('.menu:visible').count(),0);
 const states=await p.evaluate(()=>window.jobs.filter(m=>m.regions).map(m=>m.regions.length));
 assert(states.includes(2));assert(states.includes(1));assert.deepEqual(errors,[]);
 console.log('native bridge, region clipping, custom drafts, activation and cloud panel verified');
}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
