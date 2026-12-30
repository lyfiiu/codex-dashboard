// Serialize access to the one visible desktop composer. The worker retains
// only IDs and presence flags. The native editor owns text, files and quotes.
import {randomUUID} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';

export function desktopDelivery(post,{pause=wait,timeout=2600}={}){
  let active,reply;
  function receive(result){
    if(reply&&result?.serial===reply.serial)reply.finish(result);
  }
  function reset(){
    active=null;
    reply?.finish(null);
  }
  async function prepare(plan,live){
    if(active)return {wait:'等待其他会话发送完成'};
    const ticket=active=randomUUID();
    const ask=op=>new Promise(resolve=>{
      if(active!==ticket||reply||op!=='release'&&!live())return resolve(null);
      const serial=randomUUID();
      const finish=value=>{clearTimeout(timer);reply=null;resolve(value)};
      const timer=setTimeout(()=>finish(null),timeout);
      reply={serial,finish};
      post({composerCommand:{...plan,op,ticket,serial,expires:Date.now()+timeout-100}});
    });
    const release=async()=>{
      if(active!==ticket)return;
      await ask('release');
      if(active===ticket)active=null;
    };
    const send=async()=>{
      // A missing click acknowledgement is ambiguous. Never retry the click.
      const clicked=await ask('click');
      if(clicked?.wait)return {wait:clicked.wait};
      if(!clicked?.clicked)throw Error('未确认发送');
      for(let i=0;i<60&&live()&&active===ticket;i++){
        await pause(180);
        const result=await ask('observe');
        if(result?.receipt)return {receipt:result.receipt};
        if(!result?.pending)break;
      }
      throw Error('未确认客户端开始新一轮');
    };
    let result;
    for(let i=0;i<24&&live()&&active===ticket;i++){
      result=await ask('prepare');
      if(result?.ready)return {send,release};
      if(!result?.pending)break;
      await pause(165);
    }
    await release();
    return {wait:result?.wait||'等待原聊天栏就绪'};
  }
  return {prepare,receive,reset};
}
