// Each approved chain is scoped to one local thread. One confirmed 5h
// interruption can consume at most one continuation from the chosen budget.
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
export const validCount=n=>Number.isInteger(n)&&n>=1&&n<=10;
const idle=s=>!!s && !s.reading && s.running===false && !s.errorCode && s.provider==='openai' &&
  validId(s.turnId) && s.finishedTurn===s.turnId;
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

// A durable, exclusive claim precedes the click. Lost acknowledgements must not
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

// The renderer reports the new turn ID after the native send button clears
// the composer. Only follow that exact turn, with the failed one as its parent.
export async function linkedTurn(call,id,previous,current,receipt){
  if(!validId(previous)||!validId(current)||current!==receipt||current===previous)return false;
  const result=await call('thread/turns/list',{threadId:id,sortDirection:'desc',limit:2,itemsView:'notLoaded'});
  const [top,parent]=result.data||[];
  if(!top||top.id===previous)return null;
  return top.id===current&&parent?.id===previous;
}

export function createResume({
  cli, home, now=Date.now,
  directory=join(process.env.LOCALAPPDATA||homedir(),'Programs','CodexAntigrative','resume-claims'),
  inspect=(id,turnId)=>inspectThread(cli,home,id,turnId),
  prepare,
  follow=(...args)=>withServer(cli,call=>linkedTurn(call,...args)),
  backgroundReader=id=>new Reader(id,home)
}={}){
  let disposed=false;
  const tasks=new Map(),outcomes=new Map();
  // Map identity also invalidates callbacks from a cancelled/replaced job.
  const live=task=>tasks.get(task.id)===task;
  const done=(task,phase,message)=>{
    if(!live(task))return;
    tasks.delete(task.id);
    outcomes.set(task.id,{turnId:task.turnId,phase,message,sent:task.sent,count:task.count});
    if(outcomes.size>128)outcomes.delete(outcomes.keys().next().value);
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
    if(!live(task)||state.reading)return;
    if(state.provider!=='openai'||!validId(state.turnId))return cancel(task,'无法核对原会话，已关闭续跑');
    if(task.awaitNext||task.receipt){
      if(state.turnId===task.turnId){
        if(task.awaitNext)return update(task,'next','已预约下一轮任务',1500);
        return update(task,'submitted','已提交，等待客户端开始续跑',2500);
      }
      if(task.turnNumber!=null&&state.turnNumber!==task.turnNumber+1)
        return cancel(task,'已开始其他轮次，已关闭续跑');
      if(task.receipt){
        const nextId=state.turnId;
        const matched=await follow(task.id,task.turnId,nextId,task.receipt);
        if(!live(task))return;
        if(state.turnId!==nextId)return cancel(task,'已开始其他轮次，已关闭续跑');
        if(matched==null&&now()<task.linkUntil)return update(task,'submitted','核对续跑消息',2500);
        if(!matched)return cancel(task,'新一轮与续跑消息不匹配，已停止');
      }
      task.turnId=state.turnId;task.turnNumber=state.turnNumber;
      task.awaitNext=false;task.receipt=null;task.resetAt=null;
      // The client consumed the previous draft. Each new interruption uses
      // the live contents of that turn's own composer.
      task.hasText=false;task.hasExtras=false;task.claimed=false;
    }
    if(state.turnId!==task.turnId)return cancel(task,'原轮次已变化，已取消续跑');
    if(state.running===true)return update(task,'armed','本轮因 5h 额度耗尽中断时自动继续',2500);
    if(!eligible(state))return cancel(task,'本轮未因额度中断，已关闭续跑');
    const snapshot=state.limits?.find(w=>w.minutes===300);
    if(!task.resetAt && snapshot?.used===100 && state.limitAt>=state.started &&
       (!state.errorAt || snapshot.end>=state.errorAt) &&
       snapshot.end>state.limitAt && snapshot.end-state.limitAt<=windowMs+60_000)
      task.resetAt=snapshot.end;
    if(task.resetAt&&task.resetAt<=task.lastReset)return cancel(task,'本次重置已经续跑，已停止');
    if(task.resetAt>now())return update(task,'waiting','等待 5h 重置，届时核对实际额度',Math.min(20_000,task.resetAt-now()));
    update(task,'checking','正在核对官方额度与原轮次');
    const result=await inspect(task.id,task.turnId);
    if(!live(task))return;
    if(result.block)return cancel(task,result.block);
    const failedAt=state.errorAt || result.failedAt;
    if(!task.resetAt && failedAt && now()-failedAt>windowMs)
      return cancel(task,'原中断未能确认 5h 额度耗尽，已关闭续跑');
    if(!task.resetAt && failedAt && result.used===100 && result.resetAt>now() &&
       result.resetAt-failedAt<=windowMs+60_000)
      task.resetAt=result.resetAt;
    if(!task.resetAt)return update(task,'waiting','等待官方确认 5h 额度耗尽',60_000);
    if(task.resetAt>now())return update(task,'waiting','等待 5h 额度重置',Math.min(20_000,task.resetAt-now()));
    if(task.resetAt<=task.lastReset)return cancel(task,'本次重置已经续跑，已停止');
    const freshWindow=result.resetAt>now() || (result.used===0 && result.resetAt===null);
    if(!result.available || !freshWindow)
      return update(task,'waiting','尚未确认额度恢复，稍后再查',60_000);
    const {id,turnId,hasText,hasExtras}=task;
    const lease=await prepare({id,turnId,hasText,hasExtras},()=>live(task));
    try{
      if(!live(task))return;
      if(lease.wait)return update(task,'waiting',lease.wait,12_000);
      if(result.unchanged&&!result.unchanged())return cancel(task,'会话已变化，已停止发送');
      if(!task.claimed&&!await claimOnce(directory,id,turnId))
        return done(task,'handled','本轮已有发送记录，不再重复发送');
      if(!live(task))return;
      task.claimed=true;
      if(result.unchanged&&!result.unchanged())return cancel(task,'会话已变化，已停止发送');
      task.committed=true;
      update(task,'sending','正在原聊天栏发送');
      let resultClick;
      try{resultClick=await lease.send()}
      catch{return done(task,'unknown','未确认发送结果，请检查原会话。不会重发')}
      if(!live(task))return;
      if(resultClick?.wait){
        // Explicit refusal before a click is the only retryable response.
        task.committed=false;
        return update(task,'waiting',resultClick.wait,12_000);
      }
      if(!resultClick?.receipt)return done(task,'unknown','未确认新轮次，已停止续跑');
      task.sent++;
      if(task.sent>=task.count)return done(task,'queued','已续跑 '+task.sent+' 次，达到上限');
      task.lastReset=task.resetAt;task.resetAt=null;task.committed=false;
      task.receipt=resultClick.receipt;task.linkUntil=now()+120_000;
      update(task,'submitted','已发送，正在核对续跑轮次',1000);
    }finally{await lease.release?.()}
  }
  function tick({id,state,action,composer,count=1}={}){
    const eligibleNow=!!cli && !!prepare && !disposed && validId(id) && (eligible(state)||idle(state));
    const current=tasks.get(id);
    if(current&&!current.committed){
      if(action==='cancel')cancel(current,'已关闭续跑');
      else if(state && !state.reading && state.turnId!==current.turnId){
        if(!current.receipt&&!current.awaitNext)cancel(current,'已开始新一轮，已关闭续跑');
        else current.next=0;
      }
    }
    const blocked=()=>{const last=outcomes.get(id);return last&&last.turnId===state?.turnId&&
      ['queued','handled','unknown'].includes(last.phase)};
    if(!tasks.has(id)&&eligibleNow&&!blocked()&&action==='arm'&&validCount(count)){
      tasks.set(id,{id,hasText:composer?.hasText===true,hasExtras:composer?.hasExtras===true,turnId:state.turnId,turnNumber:state.turnNumber,count,sent:0,
        awaitNext:idle(state),phase:'armed',message:'已开启',next:0,resetAt:null,lastReset:0});
      outcomes.delete(id);
    }
    // Monitor every armed thread even when the composer is hidden. Only its
    // own foreground snapshot can stand in for its background reader.
    for(const task of tasks.values()){
      if(task.pending||now()<task.next)continue;
      task.pending=true;
      void monitor(task,task.id===id?state:null).catch(()=>{
        if(live(task))update(task,'waiting','核验暂不可用，稍后重试',60_000);
      }).finally(()=>{task.pending=false});
    }
    const active=tasks.get(id),activeCount=tasks.size;
    if(active){
      const {phase,message,resetAt,count,sent}=active;
      return {enabled:true,activeCount,phase,message,resetAt,count,sent,remaining:count-sent,
        canArm:false};
    }
    const last=outcomes.get(id);
    const recent=last?.turnId===state?.turnId?last:null;
    const hint=eligibleNow?'':state?.reading?'正在加载任务':
      state?.provider!=='openai'?'仅支持本机 OpenAI 任务':'等待本机会话的首轮记录';
    return {enabled:false,activeCount,phase:recent?.phase||'off',message:recent?.message||hint,
      nextTurn:idle(state),resetAt:null,canArm:eligibleNow&&!blocked()};
  }
  return {tick,dispose(){disposed=true;tasks.clear();outcomes.clear()}};
}
