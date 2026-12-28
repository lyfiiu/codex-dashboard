import {createInterface} from 'node:readline';
import {join} from 'node:path';
import {writeFileSync,renameSync} from 'node:fs';
import {History} from './history.mjs';
import {Actions} from './actions.mjs';
import {createResume} from './resume.mjs';
import {Activation,diskState,readQuota} from './activation.mjs';
import {Reader} from './session.mjs';
import {buildHTML} from './native-view.mjs';
import {identify,remoteSnapshot} from './surface.mjs';

const post=value=>process.stdout.write(JSON.stringify(value)+'\n');
const cli=process.argv[2],dir=join(process.env.LOCALAPPDATA,'CodexDashboard');
const history=new History(),find=identify(),resume=createResume({cli});
const store=diskState(dir);
let account,refreshing,refreshAt=0,view,reader,busy=false,queued,closed=false,lastStatus;
async function refresh(){
  if(refreshing)return refreshing;
  refreshing=readQuota(cli).then(result=>{
    account=result;history.observeAccount(account);
    const reset=account.windows.find(x=>x.minutes===300)?.end;
    refreshAt=Math.min(Date.now()+120000,reset>Date.now()?reset+3000:Infinity);
    return account;
  }).catch(err=>{account=null;refreshAt=Date.now()+60000;throw err})
    .finally(()=>{refreshing=null});
  return refreshing;
}
const activation=new Activation(store,refresh);
const actions=new Actions(cli,resume,undefined,undefined,{store,activation});
let autoRunning=false;
function saveStatus(obj){
  const value=JSON.stringify(obj);
  if(lastStatus===value)return;
  const file=join(dir,'status.json');
  try{writeFileSync(file+'.tmp',value);renameSync(file+'.tmp',file);lastStatus=value}catch{}
}
async function tick(){
  if(busy||closed)return;
  busy=true;
  try{
    if(autoRunning&&!activation.running)refreshAt=0;
    autoRunning=activation.running;
    if(Date.now()>=refreshAt&&!refreshing)void refresh().catch(()=>{});
    const ui=view,ask=queued;queued=null;
    let state,s,target;
    if(ui){
      const {kind,id}=find(ui);target=id;
      if(kind==='local'){
        if(reader?.id!==id)reader=new Reader(id);
        s=await reader.read().catch(()=>null);state=reader.state;
      }
      if(!s)({s,state}=remoteSnapshot(ui,kind==='local'?'unknown':kind,account));
    }
    if(closed)return;
    const h=s?history.snapshot(target,state):null;
    // Cloud pages cannot be probed directly. Offer the last observed local
    // subscription route as an explicitly named activation target instead.
    const alternate=s?.kind==='cloud'&&h?.latest?.model?
      {model:h.latest.model,provider:'openai',effort:h.latest.effort}:null;
    const {report,resume:run,activation:plan}=actions.tick(target,state,s,ask,account,alternate);
    post({update:[target||null,s||null,h,report,run,plan]});
    saveStatus({version:3,kind:s?.kind||'idle',metrics:!!s,activation:!!activation.task,
      lastMinute:Math.floor(Date.now()/60000)});
  }catch{saveStatus({version:3,kind:'unavailable'})}
  finally{busy=false}
}
post({html:buildHTML()});
const input=createInterface({input:process.stdin});
const loop=setInterval(tick,1250);
input.on('line',line=>{
  if(line.length>12000)return;
  try{
    const m=JSON.parse(line);
    if(m.missing){view=null;queued=null;void tick()}
    if(m.surface){const prior=view;view=m.surface;
      if(!prior||prior.title!==view.title||prior.model!==view.model||prior.local!==view.local)void tick()}
    if(m.ask&&view){queued=m.ask;void tick()}
  }catch{}
});
input.on('close',()=>{closed=true;clearInterval(loop);resume.dispose();process.exit(0)});
process.stdout.on('error',()=>process.exit(0));
