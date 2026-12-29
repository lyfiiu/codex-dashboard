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
        Layout.Identity identity,string model,bool permission,bool cloud,int? rgb,int? visible,bool inline,bool raised,int? menuTop,Rect edit,bool fast);

    // UI events only invalidate a layout. All reads stay on the background worker.
    static long lastSample,lastTone;
    static string? lastTitle;
    // Cache only the accessibility subtree hosting the live composer. A
    // navigation, wake or periodic check validates it against the whole window.
    static A? footer;
    static IntPtr owner;
    static Rect previousWindow;
    static long rescan;
    static List<Control> header=new();
    static bool Editor(string css)=>css.Contains("ProseMirror",StringComparison.OrdinalIgnoreCase)||
        css.Contains("composer",StringComparison.OrdinalIgnoreCase);
    static A? Footer(A editor){
        try{
            var walk=TreeWalker.RawViewWalker;
            var e=editor;
            for(int i=0;i<10;i++){
                e=walk.GetParent(e);
                if(e==null)break;
                var c=e.Current;
                if(c.ClassName.StartsWith("footer-",StringComparison.OrdinalIgnoreCase)||
                    c.ClassName.Contains("ComposerLayoutFooter",StringComparison.OrdinalIgnoreCase))return e;
                if(c.ControlType==T.Document)break;
            }
        }catch{}
        return null;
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
    static List<Control> Find(A root, T type, bool name,Action<A,Rect>? editor=null) {
        using var scope = Cache(type,name).Activate();
        var matches=root.FindAll(TreeScope.Descendants,new PropertyCondition(A.ControlTypeProperty,type));
        var result=new List<Control>();
        foreach(A e in matches) {
            var c=e.Cached;
            if(c.IsOffscreen||c.BoundingRectangle.IsEmpty||c.BoundingRectangle.Width<1||c.ClassName=="metric")continue;
            if(type==T.Edit&&Editor(c.ClassName))editor?.Invoke(e,c.BoundingRectangle);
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
    public record Draft(bool ok,string? text=null,string? error=null);
    // Click-only. Never read browser address bars, unrelated text boxes, or
    // the system clipboard. A missing/ambiguous field is not an empty draft.
    public static Draft CaptureDraft(IntPtr handle, Slot selected){
        try{
            var root=A.FromHandle(handle);
            double d=GetDpiForWindow(handle)/96.0;
            var fields=root.FindAll(TreeScope.Descendants,new PropertyCondition(A.ControlTypeProperty,T.Edit));
            A? match=null;
            foreach(A e in fields){
                var c=e.Current;var r=c.BoundingRectangle;
                if(c.IsPassword||c.IsOffscreen||!Editor(c.ClassName)||r.IsEmpty||
                   !r.IntersectsWith(selected.edit)||Math.Abs(r.Bottom-selected.edit.Bottom)>10*d||
                   Math.Abs(r.Left-selected.edit.Left)>10*d||Math.Abs(r.Right-selected.edit.Right)>10*d)continue;
                if(match!=null)return new(false);
                match=e;
            }
            if(match==null)return new(false);
            string? text=null;
            if(match.TryGetCurrentPattern(ValuePattern.Pattern,out var v))text=((ValuePattern)v).Current.Value;
            if(text==null&&match.TryGetCurrentPattern(TextPattern.Pattern,out var t))text=((TextPattern)t).DocumentRange.GetText(1602);
            if(text==null||text.IndexOfAny(new[]{'\0','\uFFFC'})>=0)return new(false);
            text=text.Replace("\r\n","\n").Replace('\r','\n');
            return text.Length>1600?new(false,null,"long"):new(true,text);
        }catch{return new(false);}
    }

    public static Slot? Read(IntPtr handle,string? visibleTitle,bool force=false){
        var root=A.FromHandle(handle);
        double d=GetDpiForWindow(handle)/96.0;
        var win=root.Current.BoundingRectangle;
        if(win.IsEmpty||d<=0)return null;
        long now=Environment.TickCount64;
        bool fast=false;
        Layout.Placement? gap=null;
        List<Control> buttons=new();
        if(!force&&footer!=null&&owner==handle&&win==previousWindow&&now<rescan){
            try{
                var fields=Find(footer,T.Edit,false);
                if(fields.Any(e=>Editor(e.Css))){
                    buttons=Find(footer,T.Button,true);
                    gap=Layout.Locate(win,d,fields,buttons);
                    if(gap!=null){buttons.AddRange(header);fast=true;}
                }
            }catch{gap=null;}
        }
        if(gap==null){
            footer=null;
            var candidates=new List<(A editor,Rect rect)>();
            var editors=Find(root,T.Edit,false,(e,r)=>candidates.Add((e,r)));
            buttons=Find(root,T.Button,true);
            gap=Layout.Locate(win,d,editors,buttons);
            if(gap==null)return null;
            var editor=candidates.FirstOrDefault(e=>e.rect==gap.Edit).editor;
            if(editor!=null)footer=Footer(editor);
            header=buttons.Where(b=>b.R.Top<win.Top+85*d).ToList();
            previousWindow=win;owner=handle;rescan=now+1800;
        }
        var identity=Layout.Identify(win,d,buttons,gap);
        int x=(int)Math.Max(win.Left,gap.Right-850*d),y=(int)Math.Max(win.Top,gap.Mid-800*d);
        int w=(int)Math.Min(win.Right-x,gap.Right-x+190*d),h=(int)Math.Min(win.Bottom-y,gap.Mid-y+21*d);
        if(w<90||h<54)return null;
        int? visible=null,rgb=null;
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
            gap.NoticeTop.HasValue?(int)gap.NoticeTop.Value-y:null,gap.Edit,fast);
    }
}