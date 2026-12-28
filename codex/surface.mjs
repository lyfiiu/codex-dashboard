import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {validId} from './session.mjs';

// Execution and conversation location are independent. A permission menu is
// shared by the cloud composer, and cannot identify a local session.
const profiles={
  chat:['云端','ChatGPT 云端','云端同步','按任务使用云端工具'],
  work:['Work 云','Work 云端','云端同步','云端工作环境'],
  linked:['云+电脑','云端 · 已连接电脑','云端同步','云端可调用已授权电脑'],
  legacy:['Work 本地','Work 本地','保存在这台电脑','本机工具'],
  local:['本地','Codex Local','本机线程','当前项目目录'],
  tree:['工作树','Codex Worktree','本机线程','独立 Git 工作树'],
  cloud:['云任务','Codex Cloud','云端任务','独立云端工作区'],
  ssh:['SSH','Codex SSH','远程项目','SSH 主机'],
  unknown:['待识别','待识别','待识别','待识别']
};
export function resolveSurface(view,rows=[]){
  const title=view.title?.trim();
  const matches=rows.filter(row=>title&&validId(row.id)&&(row.name===title||row.title===title));
  const row=matches.length===1?matches[0]:null;
  const origin=row?.originator;
  const legacy=row?.work||origin==='codex_work_desktop';
  const mode=view.mode, env=view.env;
  // The unified desktop also puts “Work with ChatGPT” in real Codex
  // threads. A placeholder is weaker than an explicit app selector.
  const hint=mode==='chat-hint'&&origin!=='Codex Desktop';
  const chatGPT=mode==='chatgpt'||mode==='work'||hint;
  const codex=mode==='codex';
  const explicitCloud=env==='cloud'||view.temporary||view.connected;
  const tree=env==='tree'||row?.tree;
  let code='unknown',why='',id;
  if(codex&&['cloud','ssh'].includes(env)){
    code=env;why=env==='ssh'?'Codex · SSH 主机':'Codex · Cloud 环境';
  }else if(!codex&&(chatGPT||view.cloud)&&explicitCloud){
    code=view.connected?'linked':mode==='work'?'work':'chat';
    why=view.connected?'工具栏显示电脑已连接':view.temporary?'临时聊天标记':'云端环境标记';
  }else if(!codex&&(legacy||env==='work-local')){
    code='legacy';why=legacy?'本地 Work 线程绑定':'Work Local 标记';
    if(legacy)id=row.id;
  }else if(chatGPT||(!codex&&view.cloud)){
    code=mode==='work'?'work':'chat';
    why=mode==='work'?'Work 入口':mode==='chatgpt'?'ChatGPT 入口':'ChatGPT 输入栏';
    if(!matches.length)why+=' · 无本地线程匹配';
    else if(matches.length>1){code='unknown';why='多个同名线程'}
    else why+=' · 无本地 Work 绑定';
  }else if((codex&&(env==='tree'||env==='local'))||(row&&!legacy&&(codex||origin==='Codex Desktop'||view.local))){
    code=tree?'tree':'local';
    why=env==='tree'?'Worktree 标记':env==='local'?'此电脑环境':tree?'本地工作树目录':'本机 Codex 线程匹配';
    if(row&&!legacy)id=row.id;
    if(matches.length>1)why+=' · 同名未关联';
  }else if(matches.length>1)why='多个同名线程';
  else why=codex?'Codex · 环境未显示':'未读取到入口或环境';
  const [short,label,history,run]=profiles[code];
  const chat={code,short:view.temporary?'临时':short,label,history:view.temporary?'临时聊天':history,run,why,
    mode:view.instant?'Instant':view.thinking?'Thinking':null,permission:!!view.permission};
  const kind=id?'local':code==='unknown'?'unknown':['legacy','local','tree'].includes(code)?'unlinked':code==='ssh'?'remote':'cloud';
  const stamp=createHash('sha256').update(JSON.stringify([title,code,view.temporary])).digest('hex').slice(0,16);
  return {id:id||kind+'-'+stamp,kind,chat};
}

export function identify(home=process.env.CODEX_HOME||join(homedir(),'.codex')){
  let db,statement,settings,binding;
  const find=view=>{
    let matches=[];
    if(view.title)try{
      db??=new DatabaseSync(join(home,'state_5.sqlite'),{readOnly:true});
      if(!statement){
        const cols=new Set(db.prepare('pragma table_info(threads)').all().map(x=>x.name));
        const fields=['id','name','title','originator','cwd'].map(k=>cols.has(k)?k:'NULL AS '+k);
        statement=db.prepare('SELECT '+fields.join(',')+' FROM threads WHERE ('+(cols.has('name')?'name=?':'NULL=?')+' OR title=?) AND archived=0 LIMIT 2');
      }
      matches=statement.all(view.title,view.title);
    }catch{db?.close();db=statement=null}
    if(matches.length===1){
      const row=matches[0];
      row.tree=/[\\/]\.codex[\\/]worktrees[\\/]/i.test(row.cwd||'');
      if(row.originator!=='Codex Desktop'||view.mode==='chatgpt'||view.mode==='work')try{
        settings??=new DatabaseSync(join(home,'.codex-global-state.sqlite'),{readOnly:true});
        binding??=settings.prepare("SELECT 1 FROM settings, json_each(settings.value) AS b WHERE settings.key='client-thread-bindings-v1' AND b.key LIKE 'local-chatgpt:%' AND b.value=? LIMIT 1");
        row.work=!!binding.get(row.id);
      }catch{settings?.close();settings=binding=null}
    }
    return resolveSurface(view,matches);
  };
  find.close=()=>{db?.close();settings?.close();db=settings=statement=binding=null};
  return find;
}

export function remoteSnapshot(view,kind,account){
  const model=/^gpt-[\w.-]{1,65}$/i.test(view.model||'')?view.model:null;
  const state={owner:account?.owner,user:account?.user,model,provider:'openai',kind};
  return {state,s:{kind,model,requested:model,visible:view.visible,provider:state.provider,limits:[],
    total:'—',cache:'—',context:'—',fraction:null,trend:[],calls:0}};
}
