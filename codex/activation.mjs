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
    const w=five(a),t=this.now();
    return !!(a?.key&&info?.scope===a.key&&!info.reading&&info.model&&info.provider==='openai'&&
      w&&a.at<=t&&t-a.at<180000&&(w.end===null||w.end>t&&w.end<=t+fiveHours+120000));
  }
  persist(task){
    this.store.put('activation',task);this.task=task;
  }
  arm(info,a){
    if(this.task||this.running||!this.canArm(info,a))return false;
    this.persist({repeat:true,scope:a.key,end:five(a).end,model:info.model,effort:info.effort,provider:'openai'});
    this.message='';this.next=0;
    return true;
  }
  stop(message=''){
    this.persist(null);this.message=message;
  }
  status(info,a){
    const task=this.task;
    return {enabled:!!task,legacy:!!task&&!task.repeat,canArm:this.canArm(info,a)&&!this.running,
      end:task?.end,model:task?.model||(this.canArm(info,a)?info.model:null),busy:!!this.running,
      message:task&&a?.key&&task.scope!==a.key?'等待原账号':this.message};
  }
  // An idle account can have no reset time. Only an official future timestamp
  // arms the next cycle. Never manufacture one by adding five hours locally.
  nextEnd(task,a){
    const end=five(a)?.end;
    return Number.isSafeInteger(end)&&end>this.now()&&end-this.now()<=fiveHours+120000&&
      (!task.lastEnd||end-task.lastEnd>fiveHours-120000)?end:null;
  }
  observe(a){
    const task=this.task;
    if(!task?.repeat||task.end!==null||a?.key!==task.scope||this.checking)return;
    const end=this.nextEnd(task,a);
    if(end){this.persist({...task,end});this.next=0;this.message=''}
  }
  advance(task,a){
    // Version 3.0 only requested permission for one sample.
    if(task.repeat!==true){this.stop();return}
    const following={...task,lastEnd:task.end,end:null};
    following.end=this.nextEnd(following,a);
    this.persist(following);
  }
  async tick(free,perform){
    const task=this.task,t=this.now();
    if(!task||this.checking||this.running||t<this.next||!free())return;
    if(task.repeat===true&&task.end===null){this.message||='等待新周期';return}
    if(t<task.end)return;
    this.checking=true;this.next=t+60000;
    try{
      if(!/^[a-f0-9]{64}$/.test(task.scope)||task.provider!=='openai'||!Number.isSafeInteger(task.end))
        return this.stop('配置异常');
      this.message='核对额度中';
      const a=await this.read();
      if(this.task!==task||!free())return;
      if(!a?.key||a.key!==task.scope){
        if(!task.repeat)return this.stop('账号已切换');
        this.message='等待原账号';return;
      }
      if(t-task.end>=fiveHours){
        this.advance(task,a);this.message='已跳过过期周期';return;
      }
      const w=five(a);
      const recovered=w&&Number.isFinite(w.used)&&w.used>=0&&w.used<100&&
        (w.end>this.now()||w.used===0&&w.end===null);
      if(!a.available||!recovered||!Number.isFinite(a.at)||a.at<task.end){
        this.message='等待额度恢复';return;
      }
      // Save both the claim and the advanced cursor before any paid request.
      const claimed=this.store.claim('activate-'+task.scope+'-'+task.end);
      this.advance(task,a);
      if(!claimed){this.message='本周期已处理';return}
      this.message='激活中';this.running=true;
      try{await perform(task);this.message='上次采样成功'}
      catch{this.message='采样失败，本轮不重试'}
      finally{this.running=false}
    }catch{if(this.task===task)this.message='稍后重试'}
    finally{this.checking=false}
  }
}
