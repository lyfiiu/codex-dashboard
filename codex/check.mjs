import {readFileSync} from 'node:fs';
import {join} from 'node:path';
const read=name=>{try{return JSON.parse(readFileSync(join(process.env.LOCALAPPDATA,'CodexDashboard',name+'.json'),'utf8'))}catch{return {}}};
const {version,kind,profile,source,host,work,activation,lastMinute}=read('status');
const native=read('native');
let live=false;
if(native.mountMode==='desktop'&&Number.isSafeInteger(native.pid)&&native.pid>0){
  try{process.kill(native.pid,0);live=true}catch{}
}
const recent=live&&Number.isFinite(lastMinute)&&Math.abs(Math.floor(Date.now()/60000)-lastMinute)<2;
console.log(JSON.stringify({version,recent,kind:recent?kind:null,profile:recent?profile:null,
  source:recent?source:null,host:recent?host:null,work:recent?work:null,attached:recent&&!!native.attached,
  mount:recent?native.mountMode:null,visible:!!(recent&&native.visible&&native.region&&native.rendered?.mounted&&native.rendered?.visible&&native.rendered?.width>0),
  items:recent?native.rendered?.items?.length:0,activation:recent?activation:null}));
