import { execFile } from 'node:child_process';
import { probe } from './probe.mjs';

function confirm(kind,model,provider){
  // Confirm paid work and unattended actions outside the renderer. Only use
  // model/provider values from the selected rollout; scripts are never interpolated.
  const script=`$ErrorActionPreference='Stop'
    Add-Type -AssemblyName System.Windows.Forms
    $message=if($env:PULSE_ACTION -eq 'arm'){
      '仅对当前会话的本轮任务开启。若 5 小时额度耗尽导致本轮失败，确认恢复后将向原会话自动发送一次“继续”。这会消耗额度，并沿用原任务权限。请保持应用运行。'
    }else{
      "通过本机 Codex CLI 对 $env:PULSE_MODEL（$env:PULSE_PROVIDER）发起一次临时数字采样？会消耗额度。结果只代表这次调用。"
    }
    $answer=[System.Windows.Forms.MessageBox]::Show($message,'Codex Dashboard','YesNo','Question','Button2','DefaultDesktopOnly')
    if($answer -ne 'Yes'){exit 3}`;
  return new Promise((resolve,reject)=>execFile('powershell.exe',
    ['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],
    {windowsHide:true,timeout:90000,env:{...process.env,PULSE_ACTION:kind,PULSE_MODEL:model,PULSE_PROVIDER:provider}},e=>{
      if(!e)resolve(true);
      else if(e.code===3)resolve(false);
      else reject(Error(e.killed?'确认超时，请重试':'无法打开系统确认框，请检查 Windows PowerShell'));
    }));
}

export class Actions {
  constructor(cli,controller,approve=confirm,sample=probe){
    this.cli=cli;this.controller=controller;this.approve=approve;this.sample=sample;
    this.records=new Map();
  }
  async startProbe(key,s,turn){
    this.busy=true;
    const put=entry=>{this.records.set(key,entry);if(this.records.size>64)this.records.delete(this.records.keys().next().value)};
    try{
      put({state:'请在 Windows 窗口确认采样',busy:true});
      if(!await this.approve('probe',s.model,s.provider)||key!==this.key||turn!==this.turn){put({state:'检测已取消'});return}
      put({state:'正在采样，最长等待 120 秒',busy:true});
      const result=await this.sample(s,this.cli);
      put({...result,at:new Date().toLocaleTimeString('zh-CN')});
    }catch(e){put({state:String(e.message).slice(0,100)})}
    finally{this.busy=false}
  }
  async requestArm(turn,s){
    this.pending=turn;
    try{
      const yes=await this.approve('arm',s.model,s.provider);
      if(yes&&this.turn===turn)this.grant=turn;
      else this.notice={turn,message:'未开启自动继续'};
    }catch(e){this.notice={turn,message:e.message}}
    finally{this.pending=null}
  }
  tick(id,state,s,ask){
    const key=this.key=s?[id,s.provider,s.model,s.effort].join('|'):null;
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
    const action=what==='cancel'?'cancel':this.grant&&this.grant===turn?'arm':undefined;
    this.grant=null;
    if(action)this.notice=null;
    let resume=this.controller.tick({id,state,action});
    if(what==='arm'&&resume.canArm&&!this.pending&&!this.busy){
      this.notice=null;void this.requestArm(turn,s);
    }
    if(what==='probe'&&!this.busy&&!this.pending&&s.model&&s.provider&&!s.reading)void this.startProbe(key,s,turn);
    if(!resume.enabled){
      if(this.notice?.turn===turn)resume={...resume,message:this.notice.message};
      if(this.pending||this.busy)resume={...resume,canArm:false,message:this.pending?'请在系统窗口确认开启':'请等待模型检测结束'};
    }
    let report=this.records.get(key);
    if((this.busy&&!report?.busy)||this.pending)report={state:'其他操作进行中，请稍候',busy:true};
    return {report,resume};
  }
}
