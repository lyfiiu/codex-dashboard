import {DatabaseSync} from 'node:sqlite';
import {join} from 'node:path';
import {existsSync} from 'node:fs';

// Only project identification fields. In particular, never read prompts, drafts,
// session credentials, resume tokens or the contents of messages.
const UUID=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

function reader(file,prepare){
  let db,api,retry=0;
  return {
    query(method,arg){
      if(Date.now()<retry)return [];
      try{
        if(!db){
          if(!existsSync(file)){retry=Date.now()+5000;return []}
          db=new DatabaseSync(file,{readOnly:true});
          api=prepare(db);
        }
        return api[method].all(arg);
      }catch{this.close();retry=Date.now()+1000;return []}
    },
    close(){try{db?.close()}catch{}db=api=null}
  };
}

function catalogQueries(db){
  const cols=new Set(db.prepare('pragma table_info(local_thread_catalog)').all().map(x=>x.name));
  const field=k=>cols.has(k)?'c.'+k:'NULL AS '+k;
  const types=db.prepare('pragma table_info(local_thread_catalog_hosts)').all().map(x=>x.name);
  const hosts=types.includes('host_id')&&types.includes('host_kind');
  const select='SELECT c.thread_id AS id, c.display_title AS title, c.host_id AS host, '+
    ['source_kind','conversation_origin','originator','cwd'].map(field).join(', ')+
    (hosts?', h.host_kind':', NULL AS host_kind')+
    ' FROM local_thread_catalog AS c '+
    (hosts?'LEFT JOIN local_thread_catalog_hosts AS h ON c.host_id=h.host_id ':'')+
    'WHERE '+(cols.has('missing_candidate')?'COALESCE(c.missing_candidate,0)=0 AND ':'');
  return {id:db.prepare(select+'c.thread_id=? LIMIT 3'),title:db.prepare(select+'c.display_title=? LIMIT 3')};
}
function localQueries(db){
  const cols=new Set(db.prepare('pragma table_info(threads)').all().map(x=>x.name));
  const select='SELECT '+['id','title','name','originator','cwd'].map(k=>cols.has(k)?k:'NULL AS '+k).join(',')+
    ' FROM threads WHERE '+(cols.has('archived')?'archived=0 AND ':'');
  return {id:db.prepare(select+'id=? LIMIT 1'),title:db.prepare(select+
    (cols.has('name')?'? IN (title,name)':'title=?')+' LIMIT 3')};
}
function settingsQueries(db){
  const field=name=>db.prepare("SELECT value FROM json_each((SELECT value FROM settings WHERE key='"+name+"')) WHERE key=? LIMIT 1");
  return {client:field('client-thread-bindings-v1'),host:field('thread-project-membership-host-ids')};
}
function safeRow(row,local=false){
  const chat=row.host_kind==='chatgpt'||row.source_kind==='chatgpt'||row.host?.startsWith('chatgpt:');
  const host=chat?'chatgpt':local||row.host==='local'||row.host_kind==='local'?'local':
    row.host==='durable'||row.host_kind==='durable'?'durable':row.host_kind==='ssh'?'ssh':'remote';
  return {id:row.id,title:row.title,name:row.name,host,source:local?'state':'catalog',
    work:chat&&row.conversation_origin==='tpp',originator:row.originator,
    tree:/[\\/]\.codex[\\/]worktrees[\\/]/i.test(row.cwd||'')};
}
export function openCatalog(home){
  const catalog=reader(join(home,'sqlite','codex.db'),catalogQueries);
  const state=reader(join(home,'state_5.sqlite'),localQueries);
  const settings=reader(join(home,'.codex-global-state.sqlite'),settingsQueries);
  return {
    lookup(view,route){
      let id=route?.ref;
      if(id&&!UUID.test(id)){
        if(!/^(?:local-chatgpt|client-new-thread):/.test(id))return {unresolved:true};
        id=settings.query('client',id)[0]?.value;
        if(!UUID.test(id))return {unresolved:true};
      }
      const key=id||view.title?.trim();
      if(!key||!id&&route?.family==='other')return {};
      const field=id?'id':'title';
      const rows=catalog.query(field,key).filter(r=>UUID.test(r.id)).map(r=>safeRow(r));
      for(const raw of state.query(field,key)){
        if(!UUID.test(raw.id))continue;
        const item=safeRow(raw,true);
        const local=rows.find(x=>x.id===raw.id&&x.host==='local');
        if(!local)rows.push(item);
        else Object.assign(local,{tree:local.tree||item.tree,originator:item.originator||local.originator,
          name:item.name||item.title,inState:true});
      }
      const host=id?settings.query('host',id)[0]?.value:null;
      return {id,rows,membership:host==='durable'?'durable':host==='local'?'local':null};
    },
    close(){for(const r of [catalog,state,settings])r.close()}
  };
}
