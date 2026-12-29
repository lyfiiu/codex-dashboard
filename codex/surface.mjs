import {createHash} from 'node:crypto';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {validId} from './session.mjs';
import {openCatalog} from './catalog.mjs';

const profiles={
  dot:['Dot','Dot','Dot 主对话','Dot 任务与工具'],
  chat:['ChatGPT 云端','ChatGPT 云端','ChatGPT 历史同步','按任务使用云端工具'],
  work:['ChatGPT 云端','ChatGPT 云端','ChatGPT 历史同步','Work 云端任务'],
  linked:['ChatGPT 云端','ChatGPT 云端','ChatGPT 历史同步','可调用已连接的电脑'],
  legacy:['Work 本地','Work 本地','本机历史','本机工具'],
  local:['Codex 本地','Codex Local','本机线程','当前项目目录'],
  tree:['工作树','Codex Worktree','本机线程','独立 Git 工作树'],
  cloud:['Codex Cloud','Codex Cloud','Codex 任务列表','独立云端工作区'],
  ssh:['Codex SSH','Codex SSH','远程项目','SSH 主机'],
  remote:['Codex 远程','Codex 远程','远程项目','远程主机'],
  unknown:['待识别','待识别','—','—']
};

function result(view,code,{id,ref,why,source='none',work=false,host,route,local=false}={}){
  const [short,label,history,run]=profiles[code];
  const temporary=view.temporary&&['chat','work','linked'].includes(code);
  const chat={code,short:temporary?'ChatGPT 临时':short,label,history:temporary?'临时聊天':history,run,
    why:why||'等待会话标识',source,host,route,work,
    mode:[work?'Work':null,view.instant?'Instant':view.thinking?'Thinking':null].filter(Boolean).join(' · ')||null};
  const kind=local?'local':code==='unknown'?'unknown':['legacy','local','tree'].includes(code)?'unlinked':
    ['remote','ssh'].includes(code)?'remote':'cloud';
  // Only verified local IDs can reach the rollout reader and actions.
  const hash=createHash('sha256').update(JSON.stringify([id||ref||view.title,code,temporary])).digest('hex').slice(0,20);
  return {id:local?id:kind+'-'+hash,kind,chat};
}

// The UI is useful for layout and secondary indicators. Account history, the
// current navigation target and its host determine the conversation family.
export function resolveSurface(view,rows=[],route=null,meta={}){
  const title=view.title?.trim();
  const id=meta.id||route?.ref;
  const unknown=why=>result(view,'unknown',{ref:route?.ref,why});
  if(route?.family==='dot')return result(view,'dot',{ref:route.ref,host:'dot',route:'/dots/…',source:'route',why:'Dot 主对话路由'});
  if(meta.unresolved)return unknown('等待客户端绑定会话 ID');
  if(route?.family==='other')return unknown('当前页面无会话路由');
  if(route?.family==='ambiguous')return unknown('多个窗口 · 等待定位');
  const matches=rows.filter(x=>id?x.id===id:title&&(x.name===title||x.title===title));
  const record=matches.length===1?matches[0]:null;
  const byId=!!id&&!!route;
  const source=byId?record?'route+catalog':'route':'title';
  if(!byId&&!record)return unknown(matches.length>1?'同名记录 · 等待会话 ID':'等待会话路由');
  const host=route?.host||meta.membership||record?.host;
  const belongs=record?.host==='chatgpt';
  const proof={id:id||record?.id,source};
  const direct=route?.family==='thread';
  // /local/<id>?hostId=durable is a Codex cloud task. Its prefix is a
  // desktop renderer route, not a statement about the execution machine.
  if((direct&&route.host==='durable')||(!route?.host&&host==='durable'&&!belongs&&route?.family!=='chatgpt')){
    if(meta.membership==='durable')proof.source='route+host';
    return result(view,'cloud',{...proof,host:'durable',route:route?.host==='durable'?'/local/…?hostId=durable':null,
      why:route?.host==='durable'?(meta.membership==='durable'?'活动路由 + 主机映射':'活动路由 · 云端主机'):
        meta.membership==='durable'?'会话 ID + 主机映射':'任务目录 · 标题匹配'});
  }
  if(direct&&host&&host!=='local'&&host!=='chatgpt'){
    const ssh=record?.host==='ssh'||host.startsWith('ssh:')||view.env==='ssh';
    return result(view,ssh?'ssh':'remote',{...proof,host:ssh?'ssh':'remote',why:'活动路由 · 远程主机'});
  }
  if(route?.family==='chatgpt'||belongs&&(!route?.host||host==='chatgpt')){
    const work=belongs&&!!record.work;
    if(byId&&!belongs)proof.source='route';
    return result(view,view.connected?'linked':work?'work':'chat',{...proof,work,
      host:'chatgpt',route:route?.family==='chatgpt'?'/c/…':null,
      why:!byId?'ChatGPT 目录 · 标题匹配':belongs?'会话 ID + ChatGPT 目录':'ChatGPT 会话路由'});
  }
  if(matches.length>1||direct&&route.host&&record&&route.host!==record.host)return unknown('多个会话来源 · 等待主机');
  const legacy=record?.host==='local'&&record.originator==='codex_work_desktop';
  if(record?.host==='ssh'||record?.host==='remote'){
    return result(view,record.host,{...proof,host:record.host,why:'远程会话目录'});
  }
  if(record?.host==='local'&&validId(record.id)){
    const local=byId&&direct&&(record.source==='state'||record.inState);
    const tree=record.tree||view.env==='tree';
    const code=legacy?'legacy':tree?'tree':'local';
    return result(view,code,{...proof,local,host:'local',route:direct?'/local/…':null,
      why:!byId?'本机目录 · 标题匹配':legacy?'本机 Work 线程来源':'会话 ID + 本机线程索引'});
  }
  return unknown('未查到对应的主机记录');
}

export function identify(home=process.env.CODEX_HOME||join(homedir(),'.codex')){
  const catalog=openCatalog(home);
  const find=(view,route=null,waiting=false)=>{
    if(route?.family==='dot')return resolveSurface(view,[],route);
    const meta=catalog.lookup(view,route);
    if(waiting&&!view.compact&&(!view.title||!meta.rows?.some(x=>x.id===meta.id&&[x.title,x.name].includes(view.title)))){
      return result(view,'unknown',{why:'正在核对会话 ID'});
    }
    return resolveSurface(view,meta.rows,route,meta);
  };
  // A document tab or a truncated title is not a new conversation. If a
  // different indexed chat actually owns the heading, keep waiting for its ID.
  find.conflicts=(view,route)=>{
    if(!view.title||view.compact||!route?.ref)return false;
    const {id}=catalog.lookup(view,route);
    return catalog.lookup(view,null).rows?.some(x=>x.id!==id)??false;
  };
  find.close=()=>catalog.close();
  return find;
}

export function remoteSnapshot(view,kind,account){
  const model=/^gpt-[\w.-]{1,65}$/i.test(view.model||'')?view.model:null;
  const state={owner:account?.owner,user:account?.user,model,provider:'openai',kind};
  return {state,s:{kind,model,requested:model,visible:view.visible,provider:state.provider,limits:[],
    total:'—',cache:'—',context:'—',fraction:null,trend:[],calls:0}};
}
