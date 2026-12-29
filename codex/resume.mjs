// One explicit opt-in applies to one turn of one local ChatGPT thread.
// The renderer never supplies a command, prompt, reset time, or success flag.
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mkdir, open, stat } from 'node:fs/promises';
import { statSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { Reader, locate, validId } from './session.mjs';

const quotaError = value => ['usage_limit_exceeded','usageLimitExceeded'].includes(value);
const windowMs = 300 * 60_000;
const eligible = s => s?.provider === 'openai' && validId(s.turnId) && !s.reading &&
  (s.running === true || (s.running === false && quotaError(s.errorCode)));
const usablePercent = n => Number.isFinite(n) && n >= 0 && n <= 100;

// Read-only, short-lived stdio server. No thread/resume or turn/start here.
// account/read is used solely to compare account boundaries in memory.
export async function withServer(cli, inspect) {
  const child=spawn(cli,['app-server','--stdio'],{windowsHide:true,stdio:['pipe','pipe','ignore']});
  const lines=createInterface({input:child.stdout});
  let sequence=0, pending, closed=false;
  const stop=()=>{closed=true;pending?.reject(new Error('Codex unavailable'));};
  child.on('error',stop);child.on('close',stop);child.stdin.on('error',stop);lines.on('error',stop);
  const timeout=setTimeout(()=>{stop();child.kill()},20_000);
  lines.on('line',line=>{
    let reply;
    try{reply=JSON.parse(line)}catch{return}
    if(!pending || reply.method || reply.id!==sequence)return;
    if(reply.error || !reply.result)pending.reject(new Error('Codex unable to verify state'));
    else pending.resolve(reply.result);
    pending=undefined;
  });
  const call=(method,params={})=>new Promise((resolve,reject)=>{
    if(closed)return reject(new Error('Codex disconnected'));
    pending={resolve,reject};
    child.stdin.write(JSON.stringify({id:++sequence,method,params})+'\n');
  });
  try{
    await call('initialize',{clientInfo:{name:'dashboard_resume',title:'Codex Dashboard',version:'1.0.0'},
      capabilities:{experimentalApi:true}});
    child.stdin.write('{"method":"initialized","params":{}}\n');
    return await inspect(call);
  }finally{
    clearTimeout(timeout);lines.close();child.stdin.end();child.kill();
  }
}

// Verify this is still the same local session and signed-in workspace. Never
// rely on the displayed email, the UI's currently selected account or auth.json.
async function readOwner(path,id){
  const file=await open(path,'r');
  try{
    const head=Buffer.alloc(2*1024*1024);
    const {bytesRead}=await file.read(head,0,head.length,0);
    const end=head.subarray(0,bytesRead).indexOf(10);
    if(end<0)return;
    const {type,payload:p}=JSON.parse(head.toString('utf8',0,end));
    if(type==='session_meta' && p.id===id && p.model_provider==='openai' &&
       p.creator_user_id && p.creator_account_id)
      return {user:p.creator_user_id,workspace:p.creator_account_id};
  }finally{await file.close()}
}

// Keep wire validation separate from scheduling so tests can use inert fixtures.
export async function verifyRecovery(call, owner, threadId, turnId){
  const account=await call('account/read');
  if(!owner?.user || !owner.workspace || account.account?.type!=='chatgpt' ||
     account.userId!==owner.user || account.workspaceRouting?.chatgptAccountId!==owner.workspace)
    return {block:'当前账号或工作区与原会话不一致'};
  const result=await call('account/rateLimits/read');
  const bucket=result.rateLimitsByLimitId?.codex ?? result.rateLimits;
  if(!bucket || (bucket.limitId && bucket.limitId!=='codex'))return {};
  const windows=[bucket.primary,bucket.secondary].filter(Boolean);
  const five=windows.find(w=>w.windowDurationMins===300);
  if(!five || !usablePercent(five.usedPercent))return {};
  const {thread}=await call('thread/read',{threadId});
  if(thread?.id!==threadId || thread.modelProvider!=='openai' || thread.ephemeral ||
     thread.parentThreadId || thread.canAcceptDirectInput===false)
    return {block:'原会话无法接收消息'};
  if(!['idle','notLoaded','systemError'].includes(thread.status?.type))return {block:'会话已有活动任务'};
  const queue=await call('thread/queue/list',{threadId});
  if(!Array.isArray(queue.data))return {};
  if(queue.data.length || queue.nextCursor)return {block:'已有排队消息，已取消续跑'};
  const turns=await call('thread/turns/list',{threadId,sortDirection:'desc',limit:1,itemsView:'notLoaded'});
  const last=turns.data?.[0];
  if(last?.id!==turnId)return {block:'原轮次已变化，已取消续跑'};
  if(last.status!=='failed' || !quotaError(last.error?.codexErrorInfo))
    return {block:'未确认原轮次因额度不足而停止'};
  const available=windows.every(w=>usablePercent(w.usedPercent)&&w.usedPercent<100)
    && !bucket.spendControlReached && !bucket.rateLimitReachedType;
  const proof={available, used:five.usedPercent, resetAt:five.resetsAt==null?null:five.resetsAt*1000};
  if(Number.isFinite(last.completedAt))
    proof.failedAt=last.completedAt<1e12?last.completedAt*1000:last.completedAt;
  return proof;
}

async function inspectThread(cli,home,id,turnId){
  const file=await locate(id,home);
  if(!file)return {block:'找不到原始本地会话'};
  const owner=await readOwner(file,id);
  if(!owner)return {block:'无法核对原会话账号'};
  const before=await stat(file);
  const check=await withServer(cli,call=>verifyRecovery(call,owner,id,turnId));
  // Recheck immediately before dispatch, including the time spent claiming
  // this failure. The public queue does not offer a compare-and-swap argument.
  function unchanged(){
    const after=statSync(file,{throwIfNoEntry:false});
    return !!after && after.ino===before.ino && after.size===before.size && after.mtimeMs===before.mtimeMs;
  }
  if(!unchanged())return {};
  return {...check,unchanged};
}

// A durable, exclusive claim precedes dispatch. Ambiguous CLI errors must not
// cause another attempt, even from another helper or after a dashboard restart.
async function claimOnce(directory, id, turnId){
  if(!validId(id)||!validId(turnId))return false;
  await mkdir(directory,{recursive:true});
  try{
    const file=await open(join(directory,id+'-'+turnId+'.once'),'wx',0o600);
    await file.close();
    return true;
  }catch(e){if(e.code==='EEXIST')return false;throw e}
}

export function resumeText(value='继续'){
  if(typeof value!=='string'||value.length>1600||value.includes('\0'))return null;
  return value.trim()||null;
}

// Use stdio so the user's draft never appears in command-line arguments.
export function enqueue(cli,id,text,run=withServer){
  if(!validId(id)||!resumeText(text))throw Error('无效的续跑任务');
  return run(cli,async call=>{
    const result=await call('thread/queue/add',{threadId:id,clientUserMessageId:randomUUID(),
      input:[{type:'text',text,text_elements:[]}]});
    if(!result?.queuedSubmission)throw Error('未确认投递');
  });
}

export function createResume({
  cli, home, now=Date.now,
  directory=join(process.env.LOCALAPPDATA||homedir(),'Programs','CodexAntigrative','resume-claims'),
  inspect=(id,turnId)=>inspectThread(cli,home,id,turnId),
  send=(id,text)=>enqueue(cli,id,text),
  backgroundReader=id=>new Reader(id,home)
}={}){
  let active, last, disposed=false;
  const done=(task,phase,message)=>{
    if(active!==task)return;
    last={id:task.id,turnId:task.turnId,phase,message};active=undefined;
  };
  const update=(task,phase,message,delay=0)=>{
    task.phase=phase;task.message=message;task.next=now()+delay;
  };
  const cancel=(task,message)=>done(task,'cancelled',message);
  async function monitor(task,state){
    if(!state){
      task.reader??=backgroundReader(task.id);
      if(!await task.reader.read())return cancel(task,'找不到原始会话');
      state=task.reader.state;
    }
    if(task!==active || state.reading)return;
    if(state.turnId!==task.turnId || state.provider!=='openai')return cancel(task,'原轮次已变化，已取消续跑');
    if(state.running===true)return update(task,'armed','仅本轮 5h 额度耗尽后续跑一次',3500);
    if(!eligible(state))return cancel(task,'本轮未因额度中断，已关闭续跑');
    const snapshot=state.limits?.find(w=>w.minutes===300);
    if(!task.resetAt && snapshot?.used===100 && state.limitAt>=state.started &&
       (!state.errorAt || snapshot.end>=state.errorAt) &&
       snapshot.end>state.limitAt && snapshot.end-state.limitAt<=windowMs+60_000)
      task.resetAt=snapshot.end;
    if(task.resetAt>now())return update(task,'waiting','等待 5h 重置，届时核对实际额度',Math.min(20_000,task.resetAt-now()));
    update(task,'checking','正在核对官方额度与原轮次');
    const result=await inspect(task.id,task.turnId);
    if(active!==task)return;
    if(result.block)return cancel(task,result.block);
    const failedAt=state.errorAt || result.failedAt;
    if(!task.resetAt && failedAt && now()-failedAt>windowMs)
      return cancel(task,'原中断未能确认 5h 额度耗尽，已关闭续跑');
    if(!task.resetAt && failedAt && result.used===100 && result.resetAt>now() &&
       result.resetAt-failedAt<=windowMs+60_000)
      task.resetAt=result.resetAt;
    if(!task.resetAt)return update(task,'waiting','等待官方确认 5h 额度耗尽',60_000);
    if(task.resetAt>now())return update(task,'waiting','等待 5h 额度重置',Math.min(20_000,task.resetAt-now()));
    const freshWindow=result.resetAt>now() || (result.used===0 && result.resetAt===null);
    if(!result.available || !freshWindow)
      return update(task,'waiting','尚未确认额度恢复，稍后再查',60_000);
    if(!await claimOnce(directory,task.id,task.turnId))return done(task,'handled','本轮已有投递记录，不再重复发送');
    if(active!==task)return;
    if(result.unchanged && !result.unchanged())return cancel(task,'会话已变化，已停止投递');
    task.committed=true;
    update(task,'sending','正在提交原会话队列');
    try{
      await send(task.id,task.text);
      done(task,'queued','已向原会话排队一次，等待客户端接收');
    }catch{done(task,'unknown','投递结果未确认，请检查原会话。不会重发')}
  }
  function tick({id,state,action,text}={}){
    const eligibleNow=!!cli && !disposed && validId(id) && eligible(state);
    if(active?.id===id && active && !active.committed){
      if(action==='cancel')cancel(active,'已关闭续跑');
      else if(state && !state.reading && state.turnId!==active.turnId)cancel(active,'已开始新一轮，已关闭续跑');
    }
    if(!active && eligibleNow && action==='arm' && resumeText(text)){
      active={id,text:resumeText(text),turnId:state.turnId,phase:'armed',message:'仅本轮开启',next:0,resetAt:null};
      last=undefined;
    }
    if(active && !active.pending && now()>=active.next){
      const task=active;
      task.pending=true;
      void monitor(task,task.id===id?state:null).catch(()=>{
        if(active===task)update(task,'waiting','核验暂不可用，稍后重试',60_000);
      }).finally(()=>{task.pending=false});
    }
    if(active && active.id===id){
      const {phase,message,resetAt}=active;
      return {enabled:true,phase,message,resetAt,draftChars:active.text==='继续'?0:Array.from(active.text).length,canArm:false};
    }
    const recent=last && last.id===id && last.turnId===state?.turnId?last:null;
    const blocked=recent && ['queued','handled','unknown'].includes(recent.phase);
    const hint=active?'已有其他会话开启续跑':eligibleNow?'':'本轮未运行';
    return {enabled:false,phase:recent?.phase||'off',message:recent?.message||hint,
      resetAt:null,canArm:eligibleNow&&!active&&!blocked};
  }
  return {tick,dispose(){disposed=true;active=undefined}};
}
