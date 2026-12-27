// This adapter talks only to the local OpenAI desktop renderer, never to web tabs.
export async function connect(port) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid port');
  const base = '127.0.0.1:' + port;
  const pages = await (await fetch('http://' + base + '/json/list', { signal: AbortSignal.timeout(1800), redirect: 'error' })).json();
  const page = pages.find(x => x.type === 'page' && /^app:\/\/-\/index\.html(?:$|[?#])/.test(x.url));
  if (!page || !page.webSocketDebuggerUrl?.startsWith('ws://'+base+'/devtools/page/')) throw Error('Waiting for Codex window');
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((ok, fail) => {
    const timer = setTimeout(()=>{ socket.close(); fail(Error('Timeout')); },3000);
    socket.onopen=()=>{clearTimeout(timer);ok()};
    socket.onerror=()=>{clearTimeout(timer);fail(Error('Connection failed'))};
  });
  let seq=0;
  const waiting=new Map();
  socket.onmessage=e=>{
    const msg=JSON.parse(e.data);
    waiting.get(msg.id)?.(msg);
  };
  socket.onclose=()=>{for(const resolve of waiting.values())resolve({error:{message:'Closed'}})};
  return {
    close:()=>socket.close(),
    async evaluate(expression) {
      if(socket.readyState!==1) throw Error('Window closed');
      const id=++seq;
      const reply=await new Promise(resolve=>{
        const timer=setTimeout(()=>{waiting.delete(id);resolve({error:{message:'Timeout'}})},5000);
        waiting.set(id,m=>{clearTimeout(timer);waiting.delete(id);resolve(m)});
        socket.send(JSON.stringify({id,method:'Runtime.evaluate',params:{expression,returnByValue:true}}));
      });
      if(reply.error || reply.result?.exceptionDetails) throw Error(reply.error?.message||reply.result.exceptionDetails.exception?.description?.split('\n')[0]||'Renderer error');
      return reply.result.result.value;
    }
  };
}
