import {createRequire} from 'node:module';
import {setTimeout as sleep} from 'node:timers/promises';
import {readFileSync} from 'node:fs';
import {connect} from './desktop.mjs';
import {Reader,validId} from './session.mjs';
import {Actions} from './actions.mjs';
import {createResume} from './resume.mjs';
import {History} from './history.mjs';

const require=createRequire(import.meta.url);
const css=readFileSync(new URL('./style.css',import.meta.url),'utf8');
const install='('+require('./widget.cjs').toString()+')('+require('./theme.cjs').toString()+','+
  require('./views.cjs').toString()+','+JSON.stringify(css)+')';
const api='window.__codexAntigrativePulse';
const port=Number(process.argv[2]),cli=process.argv[3];
const verify=process.argv.includes('--verify');
const history=new History();
const controller=createResume({cli});
const actions=new Actions(cli,controller);
let reader,host;

async function cycle(){
  let poll=await host.evaluate(api+'?.version===2 ? '+api+'.poll() : null');
  if(!poll)poll=await host.evaluate(install);
  const id=poll?.id;
  if(!validId(id)){reader=null;actions.tick();return}
  if(reader?.id!==id)reader=new Reader(id);
  const s=await reader.read().catch(()=>null);
  const {report,resume}=actions.tick(id,reader.state,s,verify?null:poll.ask);
  const h=s?history.snapshot(id,reader.state):null;
  const payload=JSON.stringify([id,s||null,h,report,resume]);
  await host.evaluate(api+'.update(...'+payload+')');
}
if(process.argv.includes('--remove')){
  host=await connect(port);await host.evaluate(api+'?.dispose()');host.close();
}else{
  let failures=0;
  while(failures<12){
    try{
      host??=await connect(port);
      await cycle();failures=0;
      if(verify){console.log(await host.evaluate(api+'.inspect()'));host.close();break}
    }catch(e){
      host?.close();host=null;failures++;
      if(verify)throw e;
    }
    await sleep(1250);
  }
}
controller.dispose();
