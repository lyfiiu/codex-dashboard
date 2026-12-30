import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
const local=createRequire(import.meta.url);
const css=readFileSync(new URL('./style.css',import.meta.url),'utf8');
const app=/^app:\/\/-\/index\.html(?:$|[?#])/;
export const setup='(()=>{if(!document.body)return false;('+local('./desktop-view.cjs').toString()+')('+
  local('./dialog.cjs').toString()+','+local('./composer.cjs').toString()+');('+
  local('./widget.cjs').toString()+')('+local('./theme.cjs').toString()+','+local('./views.cjs').toString()+','+
  JSON.stringify(css)+');return true})()';
export const exchange=packet=>'window.codexDock?.exchange('+JSON.stringify(packet??null)+')';
export const remove='window.__codexAntigrativePulse?.dispose()';

// Only the desktop app itself can host the toolbar, never a website, preview,
// extension or iframe. Refuse to guess between multiple desktop main pages.
export function endpoint(pages,port){
  if(!Number.isInteger(port)||port<1||port>65535)return;
  const candidates=pages.filter(x=>x.type==='page'&&app.test(x.url));
  if(candidates.length!==1)return;
  const {webSocketDebuggerUrl:url,id}=candidates[0];
  if(/^[a-f0-9-]{8,80}$/i.test(id)&&url==='ws://127.0.0.1:'+port+'/devtools/page/'+id)return url;
}
export async function createView(call){
  const {frameTree:{frame}}=await call('Page.getFrameTree');
  if(!app.test(frame.url))throw Error('Not a desktop page');
  const {executionContextId:contextId}=await call('Page.createIsolatedWorld',{
    frameId:frame.id,worldName:'Codex Dashboard 3.6'
  });
  if(!Number.isInteger(contextId))throw Error('Missing desktop context');
  return async expression=>{
    const reply=await call('Runtime.evaluate',{contextId,expression,returnByValue:true});
    if(reply.exceptionDetails)throw Error('Dashboard view unavailable');
    return reply.result.value;
  };
}

export async function connect(port){
  if(!Number.isInteger(port)||port<1||port>65535)throw Error('Invalid local port');
  const response=await fetch('http://127.0.0.1:'+port+'/json/list',{signal:AbortSignal.timeout(2000),redirect:'error'});
  if(!response.ok)throw Error('Desktop not ready');
  const url=endpoint(await response.json(),port);
  if(!url)throw Error('Waiting for the desktop page');
  const socket=new WebSocket(url);
  let seq=0;
  const pending=new Map();
  try{
    await new Promise((resolve,reject)=>{
      const t=setTimeout(()=>reject(Error('Timeout')),3000);
      socket.onopen=()=>{clearTimeout(t);resolve()};
      socket.onerror=()=>{clearTimeout(t);reject(Error('Local connection failed'))};
    });
    socket.onmessage=e=>{
      const message=JSON.parse(e.data);
      pending.get(message.id)?.(message);
    };
    socket.onclose=()=>{for(const fn of pending.values())fn({error:true})};
    const evaluate=await createView((method,params={})=>new Promise((resolve,reject)=>{
      if(socket.readyState!==1)return reject(Error('Window closed'));
      const id=++seq;
      const timer=setTimeout(()=>{pending.delete(id);reject(Error('Timeout'))},5000);
      pending.set(id,msg=>{
        clearTimeout(timer);pending.delete(id);
        if(msg.error)reject(Error('Local connection closed'));else resolve(msg.result);
      });
      socket.send(JSON.stringify({id,method,params}));
    }));
    return {evaluate,close:()=>socket.close()};
  }catch(err){socket.close();throw err}
}
