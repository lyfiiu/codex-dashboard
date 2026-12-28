import {createHash} from 'node:crypto';
import {mkdirSync,readFileSync,writeFileSync,renameSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {withServer} from './resume.mjs';

export const scope=(owner,user)=>owner&&user?
  createHash('sha256').update(JSON.stringify([owner,user])).digest('hex'):null;
const fiveHours=18_000_000;
export async function readQuota(cli,run=withServer,now=Date.now){
  return run(cli,async call=>{
    const a=await call('account/read');
    const owner=a.workspaceRouting?.chatgptAccountId,user=a.userId;
    if(a.account?.type!=='chatgpt'||!user||!owner)throw Error('未确认订阅账号');
    const limits=await call('account/rateLimits/read');
    const b=limits.rateLimitsByLimitId?.codex??limits.rateLimits;
    if(!b||b.limitId&&b.limitId!=='codex')throw Error('无法核验 Codex 额度');
    const windows=[b.primary,b.secondary].filter(Boolean).map(w=>({
      minutes:w.windowDurationMins,end:w.resetsAt==null?null:w.resetsAt*1000,used:w.usedPercent
    }));
    const available=windows.length>0&&windows.every(w=>Number.isFinite(w.used)&&w.used>=0&&w.used<100)
      &&!b.spendControlReached&&!b.rateLimitReachedType;
    return {owner,user,key:scope(owner,user),at:now(),windows,available};
  });
}

export function diskState(dir){
  return {
    get(key){try{return JSON.parse(readFileSync(join(dir,key+'.json'),'utf8'))}catch{return null}},
    put(key,value){
      mkdirSync(dir,{recursive:true});
      const file=join(dir,key+'.json');
      if(value===null){try{unlinkSync(file)}catch(e){if(e.code!=='ENOENT')throw e}return}
      const tmp=file+'.'+process.pid+'.tmp';
      writeFileSync(tmp,JSON.stringify(value),{mode:0o600});
      renameSync(tmp,file);
    },
    claim(key){
      mkdirSync(dir,{recursive:true});
      try{writeFileSync(join(dir,key+'.once'),'',{flag:'wx'});return true}
      catch(e){if(e.code==='EEXIST')return false;throw e}
    }
  };
}

const five=a=>a?.windows?.find(w=>w.minutes===300);
export class Activation {
  constructor(store,read,now=Date.now){
    this.store=store;this.read=read;this.now=now;this.next=0;
    this.task=store.get('activation');this.message='';
  }
  canArm(info,a){
    const end=five(a)?.end,t=this.now();
    return !!(a?.key&&info?.scope===a.key&&!info.reading&&info.model&&info.provider==='openai'&&
      end>t&&end<=t+fiveHours+120000&&t-a.at<180000);
  }
  arm(info,a){
    if(this.task||this.running||!this.canArm(info,a))return false;
    const task={scope:a.key,end:five(a).end,model:info.model,effort:info.effort,provider:'openai'};
    this.store.put('activation',task);this.task=task;this.message='';this.next=0;
    return true;
  }
  stop(message='已关闭激活'){
    this.store.put('activation',null);this.task=null;this.message=message;
  }
  status(info,a){
    const task=this.task;
    return {enabled:!!task,canArm:this.canArm(info,a)&&!this.running,end:task?.end,
      model:task?.model||(this.canArm(info,a)?info.model:null),busy:!!this.running,message:this.message||(task?'到点核实账号与额度后自动测试一次':'仅下次重置，需保持应用运行')};
  }
  async tick(free,perform){
    const task=this.task,t=this.now();
    if(!task||this.checking||this.running||t<task.end||t<this.next||!free())return;
    this.checking=true;this.next=t+60000;
    try{
      if(!/^[a-f0-9]{64}$/.test(task.scope)||task.provider!=='openai'||!Number.isSafeInteger(task.end)||
        t-task.end>=fiveHours)return this.stop('预约已过期，本次未执行');
      this.message='正在核对账号和额度';
      const a=await this.read();
      if(this.task!==task||!free())return;
      if(!a?.key||a.key!==task.scope)return this.stop('账号或工作区变化，已取消');
      const w=five(a);
      const recovered=w&&Number.isFinite(w.used)&&w.used>=0&&w.used<100&&
        (w.end>this.now()||w.used===0&&w.end===null);
      if(!a.available||!recovered||a.at<task.end){
        this.message='等待官方确认额度可用';return;
      }
      // Take a durable lock before attempting a paid call. Never retry an ambiguous failure.
      if(!this.store.claim('activate-'+task.scope+'-'+task.end))return this.stop('本次重置已处理');
      this.stop('已开始一次激活采样');this.running=true;
      try{await perform(task);this.message='已完成一次激活采样，详见指纹面板'}
      catch{this.message='激活采样失败，本次不重试，详见指纹面板'}
      finally{this.running=false}
    }catch{if(this.task===task)this.message='暂时无法核验，稍后再试'}
    finally{this.checking=false}
  }
}
