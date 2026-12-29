#nullable enable
using System;
using System.Collections.Generic;
using Rect=System.Windows.Rect;
using Button=Layout.Control;
static class CheckLayout {
    static void Main(){
        foreach(var d in new[]{1.0,1.25,1.5,2.0}){
            var scale=d/1.5;
            Rect Box(double x,double y,double w,double h)=>new Rect(x*scale,y*scale,w*scale,h*scale);
            var win=Box(0,0,2560,1528);
            var controls=new List<Button>{
                new(Box(950,1451,42,42),"添加文件等内容",""),
                new(Box(1794,1451,131,42),"6.3 Astra 高",""),
                new(Box(1933,1451,42,42),"听写",""),
                new(Box(1987,1451,42,42),"发送","")
            };
            void Check(bool v,string msg){if(!v)throw new Exception(d+"x "+msg);}
            var text=new Button(Box(998,1450,783,44),"","ProseMirror");
            var cloud=Layout.Locate(win,d,new(){text},controls);
            Check(cloud is {Cloud:true, Permission:false, Inline:true, Raised:false,Model:"gpt-6.3-astra"},"inline cloud");
            Check(cloud!.Right<=1795*scale&&cloud.Left>1180*scale&&cloud.Right-cloud.Left>500*scale,"clear prompt and buttons");
            var variant=new List<Button>(controls);
            variant[1]=variant[1] with {Name="GPT-5.3-Codex-Spark 高"};
            Check(Layout.Locate(win,d,new(){text},variant)?.Model=="gpt-5.3-codex-spark","keep exact model suffix");
            var draft=Layout.Locate(win,d,new(){text with {Occupied=true}},controls);
            Check(draft is {Raised:true}&&draft.Mid+14*d<1439*scale,"avoid overlapping draft");
            var missing=Layout.Locate(win,d,new(),controls);
            Check(missing is {Cloud:true,Raised:true,Model:"gpt-6.3-astra"},"cloud fallback");
            var narrow=Layout.Locate(win,d,new(){text with {R=Box(1520,1450,260,44)}},controls);
            Check(narrow is {Raised:true},"narrow input");
            var tall=text with {R=Box(955,1280,1068,157)};
            Check(Layout.Locate(win,d,new(){tall},controls) is {Cloud:true,Inline:false},"two-line cloud");
            controls.Add(new(Box(991,1451,104,42),"更改权限",""));
            var local=Layout.Locate(win,d,new(){tall},controls);
            Check(local is {Permission:true,Cloud:false,Inline:false}&&local.Left>=1095*scale-1,"local row");
            var main=new List<Button>(controls){
                new(Box(24,67,151,42),"ChatGPT","no-drag"),
                new(Box(444,67,127,42),"测试标题","no-drag"),
                new(Box(1861,1256,84,42),"新聊天",""),
                new(Box(1957,1256,66,42),"升级","")
            };
            var shot=Layout.Locate(win,d,new(){tall with {R=Box(954,1370,1060,65)}},main)!;
            var id=Layout.Identify(win,d,main,shot);
            Check(id.Mode=="chatgpt"&&id.Title=="测试标题"&&shot.Permission&&!shot.Inline&&
                shot.NoticeTop<1205*scale&&shot.Mid-14*d>1358*scale,"ChatGPT with permission and notice");
            var collapsed=main.FindAll(b=>b.Name!="ChatGPT");
            Check(Layout.Identify(win,d,collapsed,shot).Mode=="chatgpt","collapsed sidebar with ChatGPT notice");
            var instant=new List<Button>{
                controls[0],controls[2],controls[3],main[5],main[6],
                new(Box(1806,1451,115,42),"Instant",""),
                new(Box(1770,1326,110,60),"新聊天",""),
                new(Box(1895,1326,120,60),"升级","")
            };
            foreach(var field in new[]{text,text with {Occupied=true,InkRight=1168*scale},text with {Occupied=true,InkRight=1740*scale},null}){
                var place=Layout.Locate(win,d,field==null?new():new(){field},instant)!;
                var active=Layout.Identify(win,d,instant,place);
                Check(active.Mode=="chatgpt"&&active.Instant&&place.NoticeTop<1286*scale,"Instant quota signal");
                Check(place.Raised?place.Mid+14*d<1286*scale:place.Mid-14*d>1439*scale&&place.Right<=1806*scale,"no quota overlap");
                if(field!=null&&field.InkRight<1200*scale)Check(!place.Raised,"inline placeholder");
            }
            main.Add(new(Box(1130,1451,130,42),"已连接到此电脑",""));
            Check(Layout.Identify(win,d,main,shot).Connected,"device indicator");
            main[5]=new(Box(24,67,151,42),"Codex","no-drag");
            main[9]=new(Box(1130,1451,130,42),"Worktree","");
            Check(Layout.Identify(win,d,main,shot) is {Mode:"codex",Env:"tree"},"worktree");
            Check(Layout.Locate(win,d,new(),new(){controls[1]})==null,"exclude non-composer");
            var mini=new List<Button>{
                new(Box(2370,67,170,40),"退出全屏视图","no-drag"),
                new(Box(497,67,355,40),"lecture.pdf","no-drag"),
                new(Box(873,1451,42,42),"添加文件",""),
                new(Box(1534,1451,43,42),"自定义",""),
                new(Box(1593,1451,43,42),"听写",""),
                new(Box(1646,1451,43,42),"语音","")
            };
            var miniSlot=Layout.Locate(win,d,new(){text with {R=Box(923,1451,599,42)}},mini)!;
            Check(miniSlot.Inline&&miniSlot.Left>=923*scale&&miniSlot.Right<=1534*scale&&
                Layout.Identify(win,d,mini,miniSlot) is {Compact:true,Title:""},"floating PDF conversation");
            var dotLine=new List<Button>{controls[0],controls[2],controls[3]};
            var dot=Layout.Locate(win,d,new(){text with {R=Box(996,1451,910,42)}},dotLine);
            Check(dot is {Inline:true}&&dot.Right<=1933*scale&&dot.Left>=996*scale,"Dot without a model picker");
        }
        Console.WriteLine("Composer geometry checks passed for 4 DPI scales");
    }
}
