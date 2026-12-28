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
let account,refreshing,refreshAt=0,view,busy=false,queued,closed=false,lastStatus;
let revision=0,again=false;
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
const actions=new Actions(cli,resume,undefined,undefined,{store,activation});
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
  const stamp=revision;
  busy=true;
  try{
    if(autoRunning&&!activation.running)refreshAt=0;
    autoRunning=activation.running;
    if(Date.now()>=refreshAt&&!refreshing)void refresh().catch(()=>{});
    const ui=view,ask=queued;queued=null;
    let state,s,target;
    if(ui){
      const {kind,id,chat}=find(ui);target=id;
      if(kind==='local'){
        const reader=readerFor(id);
        s=await reader.read(()=>closed||stamp!==revision).catch(()=>null);state=reader.state;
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
    if(closed||stamp!==revision)return;
    const h=s?history.snapshot(target,state):null;
    const alternate=s?.kind==='cloud'&&s.model&&h?.evidence?.model===s.model?
      {model:s.model,provider:'openai',effort:h.evidence.effort}:null;
    const {report,resume:run,activation:plan}=actions.tick(target,state,s,ask,account,alternate);
    post({revision:stamp,estimateVisible:!!s&&['cloud','remote'].includes(s.kind),update:[target||null,s||null,h,report,run,plan]});
    saveStatus({version:3,kind:s?.kind||'idle',profile:s?.chat?.code,metrics:!!s,activation:!!activation.task,
      lastMinute:Math.floor(Date.now()/60000)});
  }catch{saveStatus({version:3,kind:'unavailable'})}
  finally{busy=false;if(again&&!closed){again=false;setImmediate(tick)}}
}
post({html:buildHTML()});
const input=createInterface({input:process.stdin});
const loop=setInterval(tick,1250);
input.on('line',line=>{
  if(line.length>12000)return;
  try{
    const m=JSON.parse(line);
    if(m.missing||m.surface){
      const next=m.revision??revision+1;
      if(next!==revision)queued=null;
      revision=next;view=m.surface||null;void tick();
    }
    if(m.ask&&view){queued=m.ask;void tick()}
  }catch{}
});
input.on('close',()=>{closed=true;clearInterval(loop);find.close();resume.dispose();process.exit(0)});
process.stdout.on('error',()=>process.exit(0));
