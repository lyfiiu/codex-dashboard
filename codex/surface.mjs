import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {validId} from './session.mjs';

export function resolveSurface(view,rows=[]){
  const title=view.title?.trim();
  const matches=rows.filter(row=>title&&validId(row.id)&&(row.name===title||row.title===title));
  if(matches.length===1&&!view.cloud&&view.local)return {id:matches[0].id,kind:'local'};
  // No guess by recency. Two identical titles cannot be distinguished safely.
  const kind=!view.local&&(view.cloud||(!matches.length&&view.model))?'cloud':view.local?'unlinked':'unknown';
  const stamp=createHash('sha256').update(title||'').digest('hex').slice(0,16);
  return {id:kind+'-'+stamp,kind};
}

export function identify(home=process.env.CODEX_HOME||join(homedir(),'.codex')){
  let db,statement;
  return view=>{
    let matches=[];
    if(view.title)try{
      db??=new DatabaseSync(join(home,'state_5.sqlite'),{readOnly:true});
      statement??=db.prepare('SELECT id, name, title FROM threads WHERE (name=? OR title=?) AND archived=0 LIMIT 2');
      matches=statement.all(view.title,view.title);
    }catch{db?.close();db=statement=null}
    return resolveSurface(view,matches);
  };
}

export function remoteSnapshot(view,kind,account){
  const model=/^gpt-[\w.-]{1,65}$/i.test(view.model||'')?view.model:null;
  const state={owner:account?.owner,user:account?.user,model,provider:'openai',kind};
  return {state,s:{kind,model,requested:model,visible:view.visible,provider:'ChatGPT',limits:[],
    total:'—',cache:'—',context:'—',fraction:null,trend:[],calls:0}};
}
