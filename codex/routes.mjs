// The main desktop process records window navigation before its conversation
// resumes. Only keep the route class, host, and opaque conversation reference.
// No prompt, server response, browser URL, project slug or log line is persisted.
import {closeSync,openSync,readSync,readdirSync,statSync,watch} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';

const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const client=/^(?:local-chatgpt|client-new-thread):([a-f0-9-]{36})$/i;
const entry=/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?Z) info \[electron-message-handler\] IAB_LIFECYCLE received browser sidebar owner sync browserTabId=\S+ conversationId=\S+ originWebContentsId=\d+ ownerRoutePath=(\S+) windowId=(\d+)\s*$/;
const empty=()=>({family:'other'});

export function parsePath(path){
  if(typeof path!=='string'||path.length>2048||!path.startsWith('/')||path.startsWith('//'))return empty();
  const [base,query]=path.split('#')[0].split('?');
  // Dot main conversations use two opaque components, unlike Codex thread IDs.
  const dot=/^\/dots\/([\w-]{16,128}(?:~|%7[eE])[\w-]{16,128})\/?$/.exec(base);
  if(dot)return {family:'dot',host:'dot',ref:'dot-'+createHash('sha256').update(decodeURIComponent(dot[1])).digest('hex').slice(0,24)};
  const local=/^\/local\/([^/]+)\/?$/.exec(base);
  const chat=/^\/(?:g\/[^/]+\/)?c\/([^/]+)\/?$/.exec(base);
  if(!local&&!chat)return empty();
  let ref;
  try{ref=decodeURIComponent((local||chat)[1])}catch{return empty()}
  const key=client.exec(ref);
  if(!uuid.test(ref)&&!(key&&uuid.test(key[1])))return empty();
  const params=new URLSearchParams(query);
  const hosts=params.getAll('hostId');
  if(hosts.length>1||hosts.length&&!/^[\w.:-]{1,144}$/.test(hosts[0]))return empty();
  return {family:local?'thread':'chatgpt',ref,host:hosts[0]||null};
}

// Prefer the page's own route. When Electron keeps it in memory, reconcile
// the composer binding with the host in the desktop navigation record.
export function composerRoute(view,observed){
  if(!view)return observed;
  const direct=parsePath(view.path);
  if(direct.ref)return direct;
  if(!view.ref||observed?.family==='dot'||observed?.ref===view.ref)return observed;
  const bound=parsePath('/local/'+view.ref);
  if(!bound.ref)return {family:'ambiguous'};
  if(observed?.ref && !client.test(observed.ref) && !client.test(view.ref))return {family:'ambiguous'};
  return observed?.ref?observed:bound;
}

export function parseNavigation(line){
  if(line.length>3000||!line.includes('ownerRoutePath='))return;
  const match=entry.exec(line);
  if(!match)return;
  const at=Date.parse(match[1]);
  if(!Number.isFinite(at))return;
  return {at,window:Number(match[3]),...parsePath(match[2])};
}

export function logRoot(){
  return join(process.env.LOCALAPPDATA||'','Packages','OpenAI.Codex_2p2nqsd0c76g0','LocalCache','Local','Codex','Logs');
}

const DAY=86400000,MAX=2*1024*1024;
export class DesktopRoutes {
  constructor(pid,started,{root=logRoot(),now=Date.now}={}){
    this.pid=Number(pid);this.started=Number(started);this.root=root;this.now=now;
    this.enabled=Number.isSafeInteger(this.pid)&&this.pid>0&&Number.isSafeInteger(this.started)&&this.started>0;
    this.windows=new Map();this.files=new Map();this.discoverAt=0;
    this.pattern=new RegExp('^codex-desktop-[a-f0-9-]{36}-'+this.pid+'-t0-i\\d+-\\d{6}-\\d+\\.log$','i');
  }
  discover(now){
    const found=[];
    // Desktop log directories use UTC. Keep the previous segment on rollover.
    for(const date of [now,now-DAY]){
      if(date+DAY<this.started-2000)continue;
      const dir=join(this.root,...new Date(date).toISOString().slice(0,10).split('-'));
      try{
        for(const f of readdirSync(dir,{withFileTypes:true})){
          if(!f.isFile()||!this.pattern.test(f.name))continue;
          const path=join(dir,f.name),stat=statSync(path);
          if(stat.mtimeMs>=this.started-2000)found.push({path,mtime:stat.mtimeMs,ino:stat.ino});
        }
      }catch{}
    }
    const files=new Map();
    for(const {path,ino} of found.sort((a,b)=>a.mtime-b.mtime).slice(-3)){
      const prior=this.files.get(path);
      files.set(path,prior?.ino===ino?prior:{ino,offset:0,partial:''});
    }
    this.files=files;
    this.discoverAt=now+(files.size?3000:500);
  }
  read(path,file,now){
    const stat=statSync(path);
    if(stat.ino!==file.ino||stat.size<file.offset){
      file.offset=0;file.partial='';file.ino=stat.ino;
    }
    if(stat.size===file.offset)return;
    const start=Math.max(file.offset,stat.size-MAX);
    const buf=Buffer.allocUnsafe(stat.size-start);
    const fd=openSync(path,'r');
    let bytes;
    try{bytes=readSync(fd,buf,0,buf.length,start)}finally{closeSync(fd)}
    const lines=((start===file.offset?file.partial:'')+buf.toString('utf8',0,bytes)).split('\n');
    file.offset=start+bytes;
    const tail=lines.pop();
    file.partial=tail.length<=3000?tail:'';
    for(const line of lines){
      const event=parseNavigation(line);
      if(!event||event.at<this.started-2000||event.at>now+5000||event.window<1)continue;
      const prev=this.windows.get(event.window);
      if(prev&&event.at<prev.at)continue;
      if(!prev&&this.windows.size>=20)continue;
      this.windows.set(event.window,event);
    }
  }
  poll(){
    if(!this.enabled)return null;
    const now=this.now();
    if(now>=this.discoverAt)this.discover(now);
    for(const [path,file] of this.files){
      try{this.read(path,file,now)}catch{this.discoverAt=0}
    }
    if(!this.files.size)return null;
    // A second Electron window must never silently take over the main panel.
    // If different windows have reported routes, wait for disambiguation.
    const active=[...this.windows.values()].filter(x=>x.family!=='other');
    if(this.windows.size>1&&active.length)return {family:'ambiguous'};
    return active[0]||this.windows.values().next().value||null;
  }
  start(onChange){
    if(!this.enabled)return;
    let last;
    const poll=()=>{
      const r=this.poll();
      const key=JSON.stringify([r?.family,r?.ref,r?.host,r?.window,r?.at]);
      if(key!==last){last=key;onChange(r)}
    };
    poll();
    this.timer=setInterval(poll,100);
    this.timer.unref();
    this.monitor=()=>{
      const dir=join(this.root,...new Date(this.now()).toISOString().slice(0,10).split('-'));
      if(this.dir===dir)return;
      this.watcher?.close();
      try{
        this.watcher=watch(dir,{persistent:false},(event,name)=>{
          if(name&&!this.pattern.test(name))return;
          if(event==='rename')this.discoverAt=0;
          poll();
        });
        this.watcher.on('error',()=>{this.dir=null;this.watcher?.close()});
        this.dir=dir;
      }catch{}
    };
    this.monitor();
    this.rollover=setInterval(this.monitor,3000);this.rollover.unref();
  }
  close(){
    clearInterval(this.timer);clearInterval(this.rollover);this.watcher?.close();
    this.windows.clear();this.files.clear();
  }
}
