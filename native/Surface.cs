using System;
using System.Linq;
using System.Diagnostics;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Windows.Automation;
using Rect = System.Windows.Rect;
using A = System.Windows.Automation.AutomationElement;
using T = System.Windows.Automation.ControlType;
using System.Text.RegularExpressions;

static class Surface {
    [DllImport("user32")] internal static extern IntPtr GetForegroundWindow();
    [DllImport("user32")] internal static extern uint GetWindowThreadProcessId(IntPtr window, out int pid);
    [DllImport("user32")] internal static extern bool IsWindow(IntPtr h);
    [DllImport("user32")] internal static extern bool IsIconic(IntPtr h);
    [DllImport("user32")] internal static extern uint GetDpiForWindow(IntPtr h);
    [DllImport("user32")] static extern IntPtr GetDC(IntPtr h);
    [DllImport("user32")] static extern int ReleaseDC(IntPtr h,IntPtr dc);
    [DllImport("gdi32")] static extern uint GetPixel(IntPtr dc,int x,int y);

    public record Slot(int x,int y,int width,int height,int left,int right,int cy,
                       string title,string model,bool local,bool cloud,bool dark,int? visible);
    record Control(Rect R,string Name,string Css);

    static List<Control> Find(A root, T type, bool name) {
        using var scope = Cache(type,name).Activate();
        var matches=root.FindAll(TreeScope.Descendants,new PropertyCondition(A.ControlTypeProperty,type));
        var result=new List<Control>();
        foreach(A e in matches) {
            var c=e.Cached;
            if(c.IsOffscreen||c.BoundingRectangle.IsEmpty||c.BoundingRectangle.Width<1||c.ClassName=="metric")continue;
            result.Add(new Control(c.BoundingRectangle,name?c.Name:"",c.ClassName));
        }
        return result;
    }
    static CacheRequest Cache(T type,bool name){
        var cache=new CacheRequest { AutomationElementMode=AutomationElementMode.None };
        cache.Add(A.BoundingRectangleProperty); cache.Add(A.IsOffscreenProperty); cache.Add(A.ClassNameProperty);
        if(name)cache.Add(A.NameProperty);
        return cache;
    }
    // Estimate only the visible conversation column. No draft or transcript is returned.
    static int? Visible(A root,Rect edit,Rect win,double dpi){
        int estimate=0;
        foreach(var el in Find(root,T.Text,true)){
            var b=el.R;
            if(b.Top<win.Top+95*dpi||b.Bottom>edit.Top-10*dpi||b.Left<edit.Left-22*dpi||b.Right>edit.Right+22*dpi)continue;
            int wide=el.Name.Count(c=>c>=0x3040 && c<=0x9fff);
            estimate+=(int)Math.Ceiling(.26*el.Name.Length+.55*wide);
        }
        return estimate>0?estimate:null;
    }
    public static Slot? Read(IntPtr handle){
        var root=A.FromHandle(handle);
        double d=GetDpiForWindow(handle)/96.0;
        var win=root.Current.BoundingRectangle;
        if(win.IsEmpty||d<=0)return null;
        var editors=Find(root,T.Edit,false).Where(x=>x.R.Width>135*d&&x.R.Bottom>win.Top+win.Height*.4).ToList();
        var editor=editors.FirstOrDefault(e=>e.Css.Contains("ProseMirror"))??
            editors.FirstOrDefault(e=>e.Css.Contains("composer",StringComparison.OrdinalIgnoreCase));
        if(editor==null)return null;
        var edit=editor.R;
        var buttons=Find(root,T.Button,true);
        var row=buttons.Where(b=>b.R.Top>=edit.Bottom-5*d&&b.R.Top<=edit.Bottom+48*d&&
            b.R.Left>edit.Left-35*d&&b.R.Right<edit.Right+35*d&&b.R.Width>8*d&&b.R.Height>12*d&&b.R.Height<50*d)
            .OrderBy(b=>b.R.Left).ToList();
        if(row.Count<2)return null;
        var gap=row.Zip(row.Skip(1),(a,b)=>(l:a.R.Right,r:b.R.Left,mid:b.R.Top+b.R.Height/2))
            .MaxBy(g=>g.r-g.l);
        if(gap.r-gap.l<36*d)return null;
        var title=buttons.Where(b=>b.R.Top>=win.Top+18*d&&b.R.Top<win.Top+95*d&&b.R.Left>win.Left+10*d&&
            b.R.Width>36*d&&b.Name.Length>0&&
            (b.Css.Contains("no-drag")||b.Css.Contains("title",StringComparison.OrdinalIgnoreCase)))
            .OrderByDescending(b=>b.R.Width).FirstOrDefault()?.Name.Trim()??"";
        bool local=row.Any(b=>Regex.IsMatch(b.Name,"权限|permission|sandbox|approvals?",RegexOptions.IgnoreCase));
        bool cloud=!local&&row.Any(b=>Regex.IsMatch(b.Name,"ChatGPT|Instant|Thinking|即时回答|快速回答|深度思考|云端聊天|Chat mode|临时聊天|Temporary chat",RegexOptions.IgnoreCase));
        string model="";
        foreach(var b in row){
            var m=Regex.Match(b.Name,@"(?i)\bgpt[- ]?(\d+(?:\.\d+)?)(?:[- ]+(astra|sol|terra|luna|pro|mini))?\b");
            if(m.Success)model=m.Value.ToLowerInvariant().Replace(" ","-");
        }
        // Sample one pixel in the empty composer gutter for a fixed app theme.
        var dc=GetDC(IntPtr.Zero);
        var color=GetPixel(dc,(int)(gap.l+2*d),(int)gap.mid);
        ReleaseDC(IntPtr.Zero,dc);
        var dark=(color&255)+((color>>8)&255)+((color>>16)&255)<384;
        int x=(int)Math.Max(win.Left,gap.r-850*d),y=(int)Math.Max(win.Top,gap.mid-800*d);
        int w=(int)Math.Min(win.Right-x,gap.r-x+190*d),h=(int)Math.Min(win.Bottom-y,gap.mid-y+21*d);
        if(w<90||h<54)return null;
        int? visible=local?null:Visible(root,edit,win,d);
        return new Slot(x,y,w,h,(int)gap.l-x,(int)gap.r-x,(int)gap.mid-y,
            title.Length<=300?title:"",model,local,cloud,dark,visible);
    }
}
