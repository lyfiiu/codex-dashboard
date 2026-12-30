import {randomUUID} from 'node:crypto';
import { probe } from './probe.mjs';

import {validCount} from './resume.mjs';
import {scope} from './activation.mjs';

const reportKey=(tag,s)=>tag&&s?.provider&&s.model?scope(tag,[s.provider,s.model]):null;

export class Actions {
  constructor(cli,controller,approve,sample=probe,{store,activation,refresh}={}){
    this.cli=cli;this.controller=controller;this.approve=approve??this.prompt;this.sample=sample;
    this.records=new Map();this.store=store;this.activation=activation;this.refresh=refresh;
    this.latest=new Map();this.remembered=new Set();
  }
  // A confirmation is valid only for its original click, account, model
  // and turn. No chat text or attachment leaves the native editor.
  prompt(kind,model,provider,count,nextTurn){
    if(this.dialog||!this.intent)return Promise.resolve(false);
    // Persist only the acknowledgement, never a draft, thread ID or quota.
    // Each feature has a different effect, so acknowledging one grants no other.
    const scoped=/^[a-f0-9]{64}$/.test(this.account);
    const key='confirmed-v1-'+kind+'-'+(scoped?this.account:'session');
    if(this.remembered.has(key))return Promise.resolve(true);
    if(scoped&&this.store?.get(key)?.confirmed===true){
      this.remembered.add(key);
      return Promise.resolve(true);
    }
    const question={kind,model,provider,count,nextTurn,origin:this.intent,
      ticket:randomUUID(),expiresAt:Date.now()+90_000};
    return new Promise(resolve=>{
      const timer=setTimeout(()=>this.cancelPrompt(),90_000);
      timer.unref();
      this.dialog={question,turn:this.turn,key:this.key,account:this.account,finish:accept=>{
        clearTimeout(timer);
        this.dialog=null;
        const approved=accept===true&&Date.now()<question.expiresAt;
        if(approved){
          this.remembered.add(key);
          if(scoped)try{this.store?.put(key,{confirmed:true})}catch{}
        }
        resolve(approved);
        setImmediate(()=>this.refresh?.());
      }};
    });
  }
  cancelPrompt(){this.dialog?.finish(false)}
  async startProbe(key,s,turn,auto=false){
    this.busy=true;
    const put=entry=>{this.records.set(key,entry);if(this.records.size>64)this.records.delete(this.records.keys().next().value)};
    try{
      if(!auto){
        const decision=this.approve('probe',s.model,s.provider);
        if(this.dialog)put({state:'等待确认',busy:true});
        if(!await decision||key!==this.key||turn!==this.turn){put({state:'检测已取消'});return}
      }
      put({state:'正在采样，最长等待 120 秒',busy:true});
      this.refresh?.();
      const result=await this.sample(s,this.cli);
      const done={...result,model:s.model,provider:s.provider,effort:s.effort,auto,
        at:new Date().toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})};
      put(done);
      const route=reportKey(s.scope,s);
      if(route){
        this.latest.set(route,done);
        try{this.store?.put('report-'+route,done)}catch{}
      }
    }catch(e){put({state:String(e.message).slice(0,100)});if(auto)throw e}
    finally{this.busy=false;this.refresh?.()}
  }
  async requestActivation(turn,s,account){
    this.pending=turn;
    try{
      const yes=await this.approve('activate',s.model,s.provider);
      if(yes&&this.turn===turn&&this.key===this.pendingKey)this.activation.arm(s,account);
    }catch{this.activation.message='无法保存预约，请重新开启'}
    finally{this.pending=null;this.refresh?.()}
  }
  async requestArm(turn,s,composer,count,nextTurn){
    this.pending=turn;
    try{
      const yes=await this.approve('arm',s.model,s.provider,count,nextTurn);
      if(yes&&this.turn===turn&&this.key===this.pendingKey)this.grant={turn,key:this.key,composer,count,nextTurn};
      else this.notice={turn,message:'未开启自动继续'};
    }catch(e){this.notice={turn,message:e.message}}
    finally{this.pending=null;this.refresh?.()}
  }
  tick(id,state,s,ask,account,alternate){
    const free=()=>!this.pending&&!this.busy;
    void this.activation?.tick(free,task=>this.startProbe(
      [task.scope,task.provider,task.model,task.effort].join('|'),task,null,true));
    const tag=scope(state?.owner,state?.user);
    this.account=tag||account?.key||null;
    const key=this.key=s?[tag||id,s.provider,s.model,s.effort].join('|'):null;
    if(s)s={...s,scope:tag};
    const plan=alternate?{...alternate,scope:tag}:s?.kind&&s.kind!=='local'?null:s;
    const turn=this.turn=s?[id,state.turnId].join('|'):null;
    if(this.dialog&&(this.dialog.account!==this.account||this.dialog.turn!==turn||this.dialog.key!==key||Date.now()>=this.dialog.question.expiresAt))
      this.cancelPrompt();
    if(!s){this.grant=null;this.controller.tick({});return {}}
    const valid=ask?.id===id && ask.model===s.model && ask.provider===s.provider &&
      ask.turnId===state.turnId && ask.effort===s.effort;
    if(ask&&!valid&&ask.id===id){
      const message='本轮或模型已切换，请重新操作';
      if(ask.what==='probe'&&!this.busy)this.records.set(key,{state:message});
      else this.notice={turn,message};
    }
    const what=valid?ask.what:null;
    this.intent=valid&&typeof ask.origin==='string'&&/^[a-f0-9]{32}$/.test(ask.origin)?ask.origin:null;
    if(what==='answer'&&this.dialog){
      const {question:q,finish}=this.dialog;
      if(q.ticket===ask.ticket&&q.origin===this.intent){
        const compatible=q.kind==='arm'?q.nextTurn===!!(state.running===false&&!state.errorCode&&state.finishedTurn===state.turnId)
          :q.kind==='activate'?plan?.model===q.model&&this.activation?.canArm(plan,account):true;
        finish(ask.accept===true&&!!compatible);
      }
    }
    const {composer,count}=this.grant||{};
    let action=what==='cancel'?'cancel':this.grant?.turn===turn&&this.grant.key===key?'arm':undefined;
    if(action==='arm'&&this.grant.nextTurn!==undefined&&
        this.grant.nextTurn!==!!(state.running===false&&!state.errorCode&&state.finishedTurn===state.turnId)){
      action=undefined;this.notice={turn,message:'任务状态已变化，请重新确认'};
    }
    this.grant=null;
    if(action)this.notice=null;
    let resume=this.controller.tick({id,state,action,composer,count});
    if(what==='deactivate'&&this.activation?.task){
      try{this.activation.stop()}catch{this.activation.message='未能取消，请重试'}
    }
    if(what==='activate'&&this.activation?.canArm(plan,account)&&free()){
      this.pendingKey=key;void this.requestActivation(turn,plan,account);
    }
    if(what==='arm'&&s?.kind==='local'&&resume.canArm&&!this.pending&&!this.busy){
      const field=ask.composer;
      if(!validCount(ask.count??1))this.notice={turn,message:'续跑次数可选 1 至 10 次'};
      else if(field?.ok!==true||typeof field.hasText!=='boolean'||typeof field.hasExtras!=='boolean')
        this.notice={turn,message:'未识别原聊天栏，请重新开启'};
      else{
        this.pendingKey=key;this.notice=null;
        const flags={hasText:field.hasText,hasExtras:field.hasExtras};
        void this.requestArm(turn,s,flags,ask.count??1,!!resume.nextTurn);
      }
    }
    if(what==='probe'&&(!s.kind||s.kind==='local')&&!this.busy&&!this.pending&&s.model&&s.provider&&!s.reading)void this.startProbe(key,s,turn);
    if(!resume.enabled){
      if(this.notice?.turn===turn)resume={...resume,message:this.notice.message};
      if(this.pending||this.busy)resume={...resume,canArm:false,message:this.pending?(this.dialog?'等待确认':'正在开启…'):'请等待模型检测结束'};
    }
    const route=reportKey(tag,s);
    if(route&&!this.latest.has(route)){
      const old=this.store?.get('report-'+route)??this.store?.get('report-'+tag);
      this.latest.set(route,old?.model===s.model&&old.provider===s.provider?old:null);
    }
    let report=this.records.get(key);
    if(route&&this.latest.get(route)&&(!report||report.model))report=this.latest.get(route);
    if(report?.model&&(report.model!==s.model||report.provider!==s.provider))report=undefined;
    if((this.busy&&!report?.busy)||this.pending)report={state:'其他操作进行中，请稍候',busy:true};
    const activation=this.activation?.status(plan,account);
    if(activation&&!free())activation.busy=true;
    return {report,resume,activation,question:this.dialog?.question,handledOrigin:this.intent};
  }
}
