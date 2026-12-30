import {createInterface} from 'node:readline';
import {join} from 'node:path';
import {writeFileSync,renameSync} from 'node:fs';
import {History} from './history.mjs';
import {Actions} from './actions.mjs';
import {desktopDelivery} from './delivery.mjs';
import {createResume} from './resume.mjs';
import {Activation,diskState,readQuota} from './activation.mjs';
import {Reader} from './session.mjs';
import {buildHTML} from './native-view.mjs';
import {identify,remoteSnapshot} from './surface.mjs';
import {DesktopRoutes,composerRoute} from './routes.mjs';

const desktop=process.argv[5]==='--desktop';
const post=value=>process.stdout.write(JSON.stringify(value)+'\n');
const cli=process.argv[2],dir=join(process.env.LOCALAPPDATA,'CodexDashboard');
const delivery=desktopDelivery(post);
const history=new History(),find=identify(),resume=createResume({cli,prepare:desktop?delivery.prepare:null});
const store=diskState(dir);
let account,refreshing,refreshAt=0,view,busy=false,queued,closed=false,lastStatus;
let revision=0,again=false,generation=0,route=null,waiting=false,routeFirst=false;
let titleCheck;
const routes=new DesktopRoutes(process.argv[3],process.argv[4]);
const routeFor=(surface=view,r=routes.poll())=>desktop?composerRoute(surface,r):r;
const sameRoute=(a,b)=>a?.ref===b?.ref&&a?.host===b?.host&&a?.family===b?.family&&a?.window===b?.window;
function navigation(next){
  const changed=!sameRoute(next,route);
  route=next;
  if(!changed&&!waiting)return;
  actions.cancelPrompt();
  routeFirst=changed&&!waiting;
  waiting=false;generation++;queued=null;
  if(view){
    if(changed){
      // The picker still belongs to the previous page until the host
      // completes its next UI read. Avoid leaking that model into this ID.
      if(routeFirst)view={title:view.title,ref:view.ref,path:view.path,visible:null};
      post({switching:true,revision});
    }
    void tick();
  }
}
const readers=new Map();
function readerFor(id){
  const reader=readers.get(id)||new Reader(id);
  readers.delete(id);readers.set(id,reader);
  if(readers.size>5)readers.delete(readers.keys().next().value);
  return reader;
}
async function refresh(){
  if(refreshing)return refreshing;
  refreshing=readQuota(cli).then(result=>{
    account=result;history.observeAccount(account);activation.observe(account);
    const reset=account.windows.find(x=>x.minutes===300)?.end;
    refreshAt=Math.min(Date.now()+120000,reset>Date.now()?reset+3000:Infinity);
    return account;
  }).catch(err=>{account=null;refreshAt=Date.now()+60000;throw err})
    .finally(()=>{refreshing=null});
  return refreshing;
}
const activation=new Activation(store,refresh);
const actions=new Actions(cli,resume,undefined,undefined,{store,activation,refresh:()=>void tick()});
let autoRunning=false;
function saveStatus(obj){
  const value=JSON.stringify(obj);
  if(lastStatus===value)return;
  const file=join(dir,'status.json');
  try{writeFileSync(file+'.tmp',value);renameSync(file+'.tmp',file);lastStatus=value}catch{}
}
async function tick(){
  if(closed)return;
  if(busy){again=true;return}
  const stamp=revision,epoch=generation;
  busy=true;
  try{
    if(autoRunning&&!activation.running)refreshAt=0;
    autoRunning=activation.running;
    if(Date.now()>=refreshAt&&!refreshing)void refresh().catch(()=>{});
    const ui=view,ask=queued;queued=null;
    let state,s,target;
    if(ui){
      const {kind,id,chat}=find(ui,route,waiting);target=id;
      if(waiting&&kind!=='unknown')waiting=false;
      if(kind==='local'){
        const reader=readerFor(id);
        s=await reader.read(()=>closed||stamp!==revision||epoch!==generation).catch(()=>null);state=reader.state;
        if(s?.reading)again=true;
        if(s&&ui.model&&s.model!==ui.model&&!s.running){
          // Picker changed between turns. Keep the totals, clear the last route.
          s={...s,model:ui.model,requested:ui.model,fp:null,reported:null,mismatch:false,awaitingRecord:true,effort:null};
          state={...state,requested:ui.model,reported:null};
        }
      }
      if(!s)({s,state}=remoteSnapshot(ui,kind==='local'?'unlinked':kind,account));
      s.chat=chat;
    }
    if(closed||stamp!==revision||epoch!==generation)return;
    const h=s?history.snapshot(target,state):null;
    const alternate=s?.kind==='cloud'&&s.model&&h?.evidence?.model===s.model?
      {model:s.model,provider:'openai',effort:h.evidence.effort}:null;
    const {report,resume:run,activation:plan,question,handledOrigin}=actions.tick(target,state,s,ask,account,alternate);
    post({revision:stamp,question,handledOrigin,estimateVisible:!!s&&['cloud','remote'].includes(s.kind),update:[target||null,s||null,h,report,run,plan]});
    saveStatus({version:3,kind:s?.kind||'idle',profile:s?.chat?.code,source:s?.chat?.source,host:s?.chat?.host,work:s?.chat?.work,metrics:!!s,activation:!!activation.task,
      lastMinute:Math.floor(Date.now()/60000)});
  }catch{saveStatus({version:3,kind:'unavailable'})}
  finally{busy=false;if(again&&!closed){again=false;setImmediate(tick)}}
}
if(!desktop)post({html:buildHTML()});
const input=createInterface({input:process.stdin});
const loop=setInterval(tick,1250);
routes.start(r=>navigation(routeFor(view,r)));
input.on('line',line=>{
  if(line.length>12000)return;
  try{
    const m=JSON.parse(line);
    if(m.composerResult){delivery.receive(m.composerResult);return}
    if(m.detached||m.wake){delivery.reset();actions.cancelPrompt();queued=null}
    if(m.detached)return;
    if(m.wake){refreshAt=0;routes.discoverAt=0;navigation(routeFor());void tick();return}
    if(m.missing||m.surface){
      const next=m.revision??revision+1;
      if(next!==revision||m.missing){actions.cancelPrompt();queued=null}
      const before=route,previous=view;
      const current=routeFor(m.surface||null);
      const changedTitle=previous&&previous.title!==m.surface?.title;
      // Do not bind the old thread's data or actions to a newly painted title
      // while waiting for the desktop's corresponding navigation event.
      if(m.surface&&changedTitle&&!m.surface.compact&&before?.family!=='dot'&&before?.ref&&sameRoute(before,current)&&before.at===current.at&&
          !(routeFirst&&Date.now()-before.at<3000)){
        waiting=true;generation++;queued=null;
        clearTimeout(titleCheck);
        const token=generation;
        titleCheck=setTimeout(()=>{
          if(closed||!waiting||!view||generation!==token)return;
          const latest=routeFor();
          if(!sameRoute(latest,route))return navigation(latest);
          if(!find.conflicts(view,latest)){waiting=false;generation++;void tick()}
        },320);
      }
      if(!sameRoute(before,current)||before?.at!==current?.at){
        generation++;queued=null;waiting=false;route=current;
      }
      if(!sameRoute(before,current))routeFirst=!changedTitle&&!!m.surface;
      else if(changedTitle||m.missing)routeFirst=false;
      if(m.missing||m.surface?.compact)waiting=false;
      revision=next;view=m.surface||null;void tick();
    }
    if(m.ask&&view&&!waiting&&(m.revision==null||revision===m.revision)){
      if(m.ask.what==='answer'&&(!desktop||m.revision!==revision))return;
      const current=routeFor();
      if(!sameRoute(current,route))navigation(current);
      else {queued={...m.ask,composer:m.composer};void tick()}
    }
  }catch{}
});
input.on('close',()=>{closed=true;clearTimeout(titleCheck);clearInterval(loop);routes.close();find.close();delivery.reset();resume.dispose();process.exit(0)});
process.stdout.on('error',()=>process.exit(0));
