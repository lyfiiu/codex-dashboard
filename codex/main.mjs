// Desktop shortcut host. The data worker survives renderer reloads and sleep.
import {spawn} from 'node:child_process';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {mkdirSync,writeFileSync} from 'node:fs';
import {createInterface} from 'node:readline';
import {setTimeout as delay} from 'node:timers/promises';
import {connect,setup,exchange,remove} from './desktop.mjs';

const [portText,cli,pidText,started]=process.argv.slice(2);
const port=Number(portText),pid=Number(pidText);
if(!Number.isSafeInteger(pid)||pid<1||!Number.isSafeInteger(Number(started)))throw Error('Missing desktop owner');
const dir=join(process.env.LOCALAPPDATA,'CodexDashboard');
mkdirSync(dir,{recursive:true});
const active=()=>{try{process.kill(pid,0);return true}catch{return false}};
if(cli==='--remove'){
  if(active()){
    const host=await connect(port);
    try{await host.evaluate(remove)}finally{host.close()}
  }
  process.exit(0);
}
let host,worker,closing=false,lastStatus='',lastView='',lastRevision=0,packet=null,switching=false,composerCommand;
function status(rendered){
  const line=JSON.stringify({version:3,pid:process.pid,mountMode:'desktop',attached:!!rendered?.active,
    visible:!!rendered?.visible,region:!!rendered?.visible,rendered:{...rendered,mounted:!!rendered}});
  if(line!==lastStatus)try{writeFileSync(join(dir,'native.json'),line);lastStatus=line}catch{}
}
function start(){
  worker=spawn(process.execPath,[fileURLToPath(new URL('./bridge.mjs',import.meta.url)),cli,pidText,started,'--desktop'],
    {windowsHide:true,stdio:['pipe','pipe','ignore']});
  const stop=()=>{closing=true};
  worker.on('error',stop);worker.on('exit',stop);worker.stdin.on('error',stop);
  const lines=createInterface({input:worker.stdout});
  lines.on('line',line=>{
    try{
      const data=JSON.parse(line);
      if(data.composerCommand){composerCommand=data.composerCommand;return}
      if(data.revision!==lastRevision)return;
      if(data.switching){packet=null;switching=true}
      if(data.update)packet=data;
    }catch{}
  });
}
function send(message){worker.stdin.write(JSON.stringify(message)+'\n')}
let last=Date.now(),failures=0;
while(!closing&&active()){
  try{
    if(!host){
      host=await connect(port);
      if(!await host.evaluate(setup))throw Error('Awaiting page');
      if(!worker)start();
      lastView='';packet=null;switching=false;
    }
    const wake=Date.now()-last>10_000;
    if(wake){send({wake:true});lastView=''}
    const outgoing={...packet,switching,wake,composerCommand:wake?undefined:composerCommand};composerCommand=null;packet=null;switching=false;
    const result=await host.evaluate(exchange(outgoing));
    if(!result)throw Error('Waiting for view');
    last=Date.now();failures=0;
    const {surface,revision,ask,composer,rendered,composerResult}=result;
    if(composerResult)send({composerResult});
    const view=JSON.stringify([revision,surface]);
    if(outgoing.switching||lastView!==view){
      lastView=view;lastRevision=revision;
      send(surface?{surface,revision}:{missing:true,revision});
    }
    if(ask&&surface)send({revision,ask,composer});
    status(rendered);
    await delay(ask?25:100);
  }catch(e){
    composerCommand=null;
    if(host&&worker&&!closing)send({detached:true});
    host?.close();host=null;
    status(null);
    if(++failures===20){
      try{writeFileSync(join(dir,'startup.log'),'desktop: '+e.name)}catch{}
    }
    await delay(failures<12?450:1800);
  }
}
try{await host?.evaluate(remove)}catch{}
host?.close();worker?.stdin.end();status(null);
