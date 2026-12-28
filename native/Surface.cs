using System;
using System.Linq;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Windows.Automation;
using System.Windows.Automation.Text;
using Rect = System.Windows.Rect;
using A = System.Windows.Automation.AutomationElement;
using T = System.Windows.Automation.ControlType;
using Control = Layout.Control;

static class Surface {
    [DllImport("user32")] internal static extern IntPtr GetForegroundWindow();
    [DllImport("user32")] internal static extern uint GetWindowThreadProcessId(IntPtr window, out int pid);
    [DllImport("user32")] internal static extern bool IsWindow(IntPtr h);
    [DllImport("user32")] internal static extern bool IsIconic(IntPtr h);
    [DllImport("user32")] internal static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32")] internal static extern uint GetDpiForWindow(IntPtr h);
    [DllImport("user32")] static extern IntPtr GetDC(IntPtr h);
    [DllImport("user32")] static extern int ReleaseDC(IntPtr h,IntPtr dc);
    [DllImport("user32")] static extern IntPtr WindowFromPoint(System.Drawing.Point point);
    [DllImport("user32")] static extern IntPtr GetAncestor(IntPtr h,uint flags);
    [DllImport("gdi32")] static extern uint GetPixel(IntPtr dc,int x,int y);

    public record Slot(int x,int y,int width,int height,int left,int right,int cy,
        Layout.Identity identity,string model,bool permission,bool cloud,int? rgb,int? visible,bool inline,bool raised,int? menuTop);

    // UI events only invalidate a layout. All reads stay on the background worker.
    static long lastSample,lastTone;
    static string? lastTitle,modeTitle;
    static string cachedMode="";
    static long checkMode;
    // Some builds expose the app switcher as a label inside a menu, not a
    // button. Match only the exact labels in the upper-left navigation area.
    static string ModeLabel(A root,Rect win,Rect edit,double d,string title){
        var now=Environment.TickCount64;
        if(modeTitle==title&&now<checkMode)return cachedMode;
        bool same=modeTitle==title;
        modeTitle=title;checkMode=now+1400;
        using var scope=Cache(T.Text,true).Activate();
        var names=new[]{"Codex","ChatGPT","ChatGPT Work","Work","新聊天","New chat","新线程","New thread",
            "使用 ChatGPT 工作","Work with ChatGPT","询问 ChatGPT","Ask ChatGPT","向 Codex 提问","Ask Codex"};
        var query=new OrCondition(names.Select(n=>(Condition)new PropertyCondition(A.NameProperty,n)).ToArray());
        var hits=root.FindAll(TreeScope.Descendants,query);
        string found=same&&cachedMode=="chat-hint"?"chat-hint":"";
        foreach(A el in hits){
            var c=el.Cached;var b=c.BoundingRectangle;
            if(c.IsOffscreen||b.IsEmpty||b.Left<win.Left)continue;
            if(edit.IntersectsWith(b)&&b.Top>=edit.Top-3*d){
                if(c.Name is "使用 ChatGPT 工作" or "Work with ChatGPT" or "询问 ChatGPT" or "Ask ChatGPT")found="chat-hint";
                if(c.Name is "向 Codex 提问" or "Ask Codex")found="codex";
            }
            if(b.Left>win.Left+92*d||b.Top<win.Top+16*d||b.Top>win.Top+145*d)continue;
            if(b.Top<win.Top+85*d){
                if(c.Name=="Codex")return cachedMode="codex";
                if(c.Name=="ChatGPT")return cachedMode="chatgpt";
                if(c.Name is "Work" or "ChatGPT Work")return cachedMode="work";
            }
            if(c.Name is "新聊天" or "New chat")found="chatgpt";
            if(c.Name is "新线程" or "New thread")found="codex";
        }
        return cachedMode=found;
    }
    static bool raised;
    static (bool,double) Ink(A e){
        try{
            if(e.TryGetCurrentPattern(TextPattern.Pattern,out var pattern)){
                var range=((TextPattern)pattern).DocumentRange;
                if(range.CompareEndpoints(TextPatternRangeEndpoint.Start,range,TextPatternRangeEndpoint.End)==0)return (false,0);
                var boxes=range.GetBoundingRectangles();
                var right=boxes.Where(b=>b.Width>1&&b.Height>1).Select(b=>b.Right).DefaultIfEmpty(0).Max();
                return (right>0,right);
            }
        }catch{}
        try{return (e.Current.HasKeyboardFocus,0);}catch{return (true,0);}
    }
    static List<Control> Find(A root, T type, bool name) {
        using var scope = Cache(type,name).Activate();
        var matches=root.FindAll(TreeScope.Descendants,new PropertyCondition(A.ControlTypeProperty,type));
        var result=new List<Control>();
        foreach(A e in matches) {
            var c=e.Cached;
            if(c.IsOffscreen||c.BoundingRectangle.IsEmpty||c.BoundingRectangle.Width<1||c.ClassName=="metric")continue;
            var (occupied,right)=type==T.Edit&&c.BoundingRectangle.Width>90?Ink(e):(false,0.0);
            result.Add(new Control(c.BoundingRectangle,name?c.Name:"",c.ClassName,occupied,right));
        }
        return result;
    }
    static CacheRequest Cache(T type,bool name){
        var cache=new CacheRequest { AutomationElementMode=type==T.Edit?AutomationElementMode.Full:AutomationElementMode.None };
        cache.Add(A.BoundingRectangleProperty); cache.Add(A.IsOffscreenProperty); cache.Add(A.ClassNameProperty);
        if(name)cache.Add(A.NameProperty);
        return cache;
    }
    static int? Visible(A root,Rect edit,Rect win,double dpi,double? notice){
        int estimate=0;
        foreach(var el in Find(root,T.Text,true)){
            var b=el.R;
            if(b.Top<win.Top+95*dpi||b.Bottom>(notice??edit.Top)-10*dpi||b.Left<edit.Left-22*dpi||b.Right>edit.Right+22*dpi)continue;
            int wide=el.Name.Count(c=>c>=0x3040 && c<=0x9fff);
            estimate+=(int)Math.Ceiling(.26*el.Name.Length+.55*wide);
        }
        return estimate>0?estimate:null;
    }
    // Use the exact composer colour, sampling only the host's exposed gutter.
    // Never sample our own strip, or another application covering this window.
    static int? Tone(IntPtr handle,Layout.Placement gap,double dpi){
        var colors=new List<int>();
        var dc=GetDC(IntPtr.Zero);
        if(dc==IntPtr.Zero)return null;
        try{
            foreach(var x in new[]{gap.Right-3*dpi,gap.Left+3*dpi}){
                foreach(int offset in new[]{0,-6,6}){
                    var point=new System.Drawing.Point((int)x,(int)(gap.Mid+offset*dpi));
                    if(GetAncestor(WindowFromPoint(point),2)!=handle)continue;
                    var c=GetPixel(dc,point.X,point.Y);
                    if(c!=0xffffffff)colors.Add((int)(((c&255)<<16)|(c&65280)|((c>>16)&255)));
                }
            }
        }finally{ReleaseDC(IntPtr.Zero,dc);}
        return colors.Count==0?null:colors.GroupBy(x=>x).OrderByDescending(g=>g.Count()).First().Key;
    }
    public static Slot? Read(IntPtr handle,string? visibleTitle){
        var root=A.FromHandle(handle);
        double d=GetDpiForWindow(handle)/96.0;
        var win=root.Current.BoundingRectangle;
        if(win.IsEmpty||d<=0)return null;
        var editors=Find(root,T.Edit,false);
        var buttons=Find(root,T.Button,true);
        var gap=Layout.Locate(win,d,editors,buttons);
        if(gap==null)return null;
        var identity=Layout.Identify(win,d,buttons,gap);
        if(identity.Mode=="")identity=identity with {Mode=ModeLabel(root,win,gap.Edit,d,identity.Title)};
        int x=(int)Math.Max(win.Left,gap.Right-850*d),y=(int)Math.Max(win.Top,gap.Mid-800*d);
        int w=(int)Math.Min(win.Right-x,gap.Right-x+190*d),h=(int)Math.Min(win.Bottom-y,gap.Mid-y+21*d);
        if(w<90||h<54)return null;
        int? visible=null,rgb=null;
        long now=Environment.TickCount64;
        // Cloud text estimation is a separate pass, after the first paint.
        if(visibleTitle==identity.Title&&(identity.Title!=lastTitle||now-lastSample>2400)){
            lastTitle=identity.Title;lastSample=now;
            visible=Visible(root,gap.Edit,win,d,gap.NoticeTop);
        }
        if(now-lastTone>1400||raised!=gap.Raised){
            rgb=Tone(handle,gap,d);
            if(rgb!=null){lastTone=now;raised=gap.Raised;}
        }
        return new Slot(x,y,w,h,(int)gap.Left-x,(int)gap.Right-x,(int)gap.Mid-y,
            identity,gap.Model,gap.Permission,gap.Cloud,rgb,visible,gap.Inline,gap.Raised,
            gap.NoticeTop.HasValue?(int)gap.NoticeTop.Value-y:null);
    }
}