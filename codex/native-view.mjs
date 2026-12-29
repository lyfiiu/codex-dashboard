import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
const require=createRequire(import.meta.url);

// This WebView only renders our own local HTML. It never loads a desktop page.
function attach(){
  const post=message=>window.chrome.webview.postMessage(message);
  window.codexDock={
    send:ask=>post({ask}),
    setup(api,strip,root,layout){
      let last='',frame=null,pending='';
      const d=()=>window.devicePixelRatio;
      function clip(){
        frame=null;
        const menu=root.querySelector('.menu:not([hidden])');
        const regions=[strip,menu].filter(el=>el&&!el.hidden).map(el=>{
          const b=el.getBoundingClientRect(),scale=d();
          // Round edges inward as a pair. Rounding y and height separately
          // could expose a device pixel of the WebView at 125% or 150%.
          const left=Math.ceil(b.left*scale),top=Math.ceil(b.top*scale);
          return [left,top,Math.floor(b.right*scale)-left,Math.floor(b.bottom*scale)-top,
            Math.round((el===strip?7:16)*scale)];
        });
        const key=JSON.stringify(regions);
        // Reveal a newly opened menu only after the WebView had a paint at
        // its final bounds. No timers, stale callbacks or moving clip edges.
        if(menu&&key!==last&&key!==pending){
          pending=key;queue();return;
        }
        pending='';
        if(key!==last){post({regions});last=key}
      }
      function queue(){if(frame===null)frame=requestAnimationFrame(clip)}
      const resize=new ResizeObserver(queue);
      for(const el of root.querySelectorAll('.strip,.menu'))resize.observe(el);
      new MutationObserver(queue).observe(root,{subtree:true,attributes:true,attributeFilter:['hidden','style']});
      window.chrome.webview.addEventListener('message',({data})=>{
        if(data.wake){
          if(frame!==null)cancelAnimationFrame(frame);
          last='';pending='';frame=null;
          api.wake();
        }
        if(data.dismiss)api.dismiss();
        if(data.switching){this.id=null;api.poll();api.update(null,null)}
        if(data.layout){
          const {left,right,cy,dark,fill}=data.layout;
          if(/^#[0-9a-f]{6}$/i.test(fill))document.documentElement.style.setProperty('--composer-fill',fill);
          this.layout={left:left/d(),right:right/d(),cy:cy/d(),menuTop:data.layout.menuTop==null?null:data.layout.menuTop/d()};
          document.documentElement.className=dark?'dark':'light';
          layout();
        }
        if(data.update){
          this.id=data.update[0];api.poll();api.update(...data.update);
          post({rendered:{...api.inspect(),mounted:strip.isConnected}});
        }
        // A hidden WebView can suspend animation frames. Bootstrap the
        // toolbar synchronously so the host can show its first region.
        if(root.querySelector('.menu:not([hidden])'))queue();
        else{
          if(frame!==null)cancelAnimationFrame(frame);
          clip();
        }
      });
      post({ready:true});
    }
  };
}
export function buildHTML(){
  const style=readFileSync(new URL('./style.css',import.meta.url),'utf8');
  const install='('+require('./widget.cjs').toString()+')('+require('./theme.cjs').toString()+','+
    require('./views.cjs').toString()+','+JSON.stringify(style)+')';
  return `<!doctype html><html><head><meta charset="UTF-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'">
    <style>html,body{overflow:hidden;margin:0;background:var(--composer-fill,var(--color-token-bg-primary))}
    html.light{color-scheme:light;--color-token-bg-primary:#fff;--color-token-text-primary:#222;--color-token-text-secondary:#666}
    html.dark{color-scheme:dark;--color-token-bg-primary:#212121;--color-token-text-primary:#efefef;--color-token-text-secondary:#bcbcbc}
    </style></head><body><script>(${attach.toString()})();${install};</script></body></html>`;
}
