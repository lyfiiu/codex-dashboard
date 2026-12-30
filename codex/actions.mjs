import { execFile } from 'node:child_process';
import { probe } from './probe.mjs';

import {resumeText,validCount} from './resume.mjs';
import {scope} from './activation.mjs';

const reportKey=(tag,s)=>tag&&s?.provider&&s.model?scope(tag,[s.provider,s.model]):null;
function confirm(kind,model,provider,content='',count=1,nextTurn=false){
  // Confirm paid work and unattended actions outside the renderer. Only use
  // model/provider values from the selected rollout; scripts are never interpolated.
  const script=`$ErrorActionPreference='Stop'
    Add-Type -AssemblyName System.Windows.Forms
    $message=if($env:PULSE_ACTION -eq 'arm'){
      $when=if($env:PULSE_NEXT -eq '1'){'下一轮'}else{'当前轮次'}
      "为$($when)预约最多 $env:PULSE_COUNT 次续跑？每次因 5h 额度耗尽停止、确认恢复后，仅向原会话发送一次。任务结束或手动开始其他轮次后停止。沿用任务权限并消耗额度。"+[Environment]::NewLine+[Environment]::NewLine+'以下文字将用于每次续跑。后续编辑聊天栏不影响预约。'+[Environment]::NewLine+[Environment]::NewLine+$env:PULSE_BODY
    }elseif($env:PULSE_ACTION -eq 'activate'){
      "开启长期自动激活？每次 5h 重置并确认额度恢复后，用 $env:PULSE_MODEL 自动采样一次。每次消耗额度，跨重启生效，直到你在 5h 面板关闭。"
    }else{
      "通过本机 Codex CLI 对 $env:PULSE_MODEL（$env:PULSE_PROVIDER）发起一次临时数字采样？会消耗额度。"
    }
    $owner=New-Object System.Windows.Forms.Form
    $owner.TopMost=$true
    $owner.ShowInTaskbar=$false
    try{
      $answer=[System.Windows.Forms.MessageBox]::Show($owner,$message,'Codex Dashboard','YesNo','Question','Button2')
    }finally{$owner.Dispose()}
    if($answer -ne 'Yes'){exit 3}`;
  return new Promise((resolve,reject)=>execFile('powershell.exe',
    ['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],
    {windowsHide:true,timeout:90000,env:{...process.env,PULSE_ACTION:kind,PULSE_BODY:content,PULSE_COUNT:String(count),PULSE_NEXT:nextTurn?'1':'0',PULSE_MODEL:model,PULSE_PROVIDER:provider}},e=>{
      if(!e)resolve(true);
      else if(e.code===3)resolve(false);
      else reject(Error(e.killed?'确认超时，请重试':'无法打开系统确认框，请检查 Windows PowerShell'));
    }));
}

export class Actions {
  constructor(cli,controller,approve=confirm,sample=probe,{store,activation,refresh}={}){
    this.cli=cli;this.controller=controller;this.approve=approve;this.sample=sample;
    this.records=new Map();this.store=store;this.activation=activation;this.refresh=refresh;
    this.latest=new Map();
  }
  async startProbe(key,s,turn,auto=false){
    this.busy=true;
    const put=entry=>{this.records.set(key,entry);if(this.records.size>64)this.records.delete(this.records.keys().next().value)};
    try{
      if(!auto){
        put({state:'请在 Windows 窗口确认采样',busy:true});
        if(!await this.approve('probe',s.model,s.provider)||key!==this.key||turn!==this.turn){put({state:'检测已取消'});return}
      }
      put({state:'正在采样，最长等待 120 秒',busy:true});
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
    finally{this.busy=false}
  }
  async requestActivation(turn,s,account){
    this.pending=turn;
    try{
      const yes=await this.approve('activate',s.model,s.provider);
      if(yes&&this.turn===turn&&this.key===this.pendingKey)this.activation.arm(s,account);
    }catch{this.activation.message='无法保存预约，请重新开启'}
    finally{this.pending=null}
  }
  async requestArm(turn,s,text,count,nextTurn){
    this.pending=turn;
    try{
      const yes=await this.approve('arm',s.model,s.provider,text,count,nextTurn);
      if(yes&&this.turn===turn&&this.key===this.pendingKey)this.grant={turn,key:this.key,text,count,nextTurn};
      else this.notice={turn,message:'未开启自动继续'};
    }catch(e){this.notice={turn,message:e.message}}
    finally{this.pending=null;this.refresh?.()}
  }
  tick(id,state,s,ask,account,alternate){
    const free=()=>!this.pending&&!this.busy;
    void this.activation?.tick(free,task=>this.startProbe(
      [task.scope,task.provider,task.model,task.effort].join('|'),task,null,true));
    const tag=scope(state?.owner,state?.user);
    const key=this.key=s?[tag||id,s.provider,s.model,s.effort].join('|'):null;
    if(s)s={...s,scope:tag};
    const plan=alternate?{...alternate,scope:tag}:s?.kind&&s.kind!=='local'?null:s;
    const turn=this.turn=s?[id,state.turnId].join('|'):null;
    if(!s){this.grant=null;this.controller.tick({});return {}}
    const valid=ask?.id===id && ask.model===s.model && ask.provider===s.provider &&
      ask.turnId===state.turnId && ask.effort===s.effort;
    if(ask&&!valid&&ask.id===id){
      const message='本轮或模型已切换，请重新操作';
      if(ask.what==='probe'&&!this.busy)this.records.set(key,{state:message});
      else this.notice={turn,message};
    }
    const what=valid?ask.what:null;
    const {text,count}=this.grant||{};
    let action=what==='cancel'?'cancel':this.grant?.turn===turn&&this.grant.key===key?'arm':undefined;
    if(action==='arm'&&this.grant.nextTurn!==undefined&&
        this.grant.nextTurn!==!!(state.running===false&&!state.errorCode&&state.finishedTurn===state.turnId)){
      action=undefined;this.notice={turn,message:'任务状态已变化，请重新确认'};
    }
    this.grant=null;
    if(action)this.notice=null;
    let resume=this.controller.tick({id,state,action,text,count});
    if(what==='deactivate'&&this.activation?.task){
      try{this.activation.stop()}catch{this.activation.message='未能取消，请重试'}
    }
    if(what==='activate'&&this.activation?.canArm(plan,account)&&free()){
      this.pendingKey=key;void this.requestActivation(turn,plan,account);
    }
    if(what==='arm'&&s?.kind==='local'&&resume.canArm&&!this.pending&&!this.busy){
      // Capture only the opt-in snapshot from the active composer.
      const field=ask.composer;
      const captured=field?.ok===true&&typeof field.text==='string';
      const text=captured?resumeText(field.text.trim()?field.text:'继续'):null;
      if(!validCount(ask.count??1))this.notice={turn,message:'续跑次数可选 1 至 10 次'};
      else if(!captured)this.notice={turn,message:field?.error==='long'?'续跑内容最多 1,600 个字符':'未读取到聊天栏，请重新开启'};
      else if(!text)this.notice={turn,message:'续跑内容最多 1,600 个字符'};
      else{this.pendingKey=key;this.notice=null;void this.requestArm(turn,s,text,ask.count??1,!!resume.nextTurn)}
    }
    if(what==='probe'&&(!s.kind||s.kind==='local')&&!this.busy&&!this.pending&&s.model&&s.provider&&!s.reading)void this.startProbe(key,s,turn);
    if(!resume.enabled){
      if(this.notice?.turn===turn)resume={...resume,message:this.notice.message};
      if(this.pending||this.busy)resume={...resume,canArm:false,message:this.pending?'请在系统窗口确认开启':'请等待模型检测结束'};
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
    return {report,resume,activation};
  }
}
