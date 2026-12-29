using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
using Rect = System.Windows.Rect;

static class Layout {
    public record Control(Rect R,string Name,string Css,bool Occupied=false,double InkRight=0);
    public record Placement(double Left,double Right,double Mid,Rect Edit,string Model,
        bool Permission,bool Cloud,bool Inline,bool Raised,double? NoticeTop);
    public record Identity(string Title,string Mode,string Env,bool Connected,bool Temporary,bool Instant,bool Thinking,bool Compact=false);
    static readonly Regex Selector=new(@"^(?:Instant|Thinking|即时回答|快速回答|深度思考|ChatGPT(?:\s+\w+)?)(?:$|[ ，,·])",RegexOptions.IgnoreCase);
    static readonly Regex Notice=new("^(?:立即)?(?:升级|新聊天|新建聊天|新建 Instant 聊天|添加额度|Upgrade|New chat|Start new chat|Get more credits|Upgrade plan)(?:$|[ ，,·])",RegexOptions.IgnoreCase);
    static readonly Regex Permission=new("权限|permission|sandbox|approvals?|^自定义$|^custom$",RegexOptions.IgnoreCase);
    public static Identity Identify(Rect win,double d,List<Control> buttons,Placement gap){
        var header=buttons.Where(b=>b.R.Top>=win.Top+18*d&&b.R.Top<win.Top+85*d&&b.R.Height<54*d).ToList();
        var switcher=header.FirstOrDefault(b=>b.R.Left<win.Left+105*d&&
            Regex.IsMatch(b.Name,@"^(?:ChatGPT(?: Work)?|Codex|Work)(?:$|[，, ·]*(?:切换模式|选择模式|切换视图|switch mode|switch view))",RegexOptions.IgnoreCase));
        string mode=switcher==null?"":switcher.Name.StartsWith("Codex",StringComparison.OrdinalIgnoreCase)?"codex":
            switcher.Name.Contains("Work",StringComparison.OrdinalIgnoreCase)?"work":"chatgpt";
        if(mode==""){
            var named=header.FirstOrDefault(b=>b.R.Left<win.Left+88*d&&
                Regex.IsMatch(b.Name,@"^(?:当前模式|当前视图|当前应用|Current mode|Current view|Current app)[ ：:,，]*(?:ChatGPT|Codex)$",RegexOptions.IgnoreCase));
            if(named!=null)mode=named.Name.EndsWith("Codex",StringComparison.OrdinalIgnoreCase)?"codex":"chatgpt";
        }
        if(mode==""&&buttons.Any(b=>b.R.Left<win.Left+100*d&&b.R.Top<win.Top+175*d&&
            Regex.IsMatch(b.Name,@"^(?:新聊天|New chat)(?:$|[ （(])",RegexOptions.IgnoreCase)))mode="chatgpt";
        if(mode==""&&gap.NoticeTop.HasValue&&buttons.Any(b=>b.R.Left>=gap.Edit.Left-48*d&&
            Center(b)<gap.Edit.Top&&Center(b)>gap.NoticeTop&&Regex.IsMatch(b.Name,"^(新聊天|新建聊天|新建 Instant 聊天|New chat|Start new chat)$",RegexOptions.IgnoreCase)))
            mode="chatgpt";
        var titleButton=header.Where(b=>b!=switcher&&b.R.Left>win.Left+(switcher==null?10:118)*d&&
            b.R.Width>24*d&&b.Name.Length>0&&
            (b.Css.Contains("no-drag")||b.Css.Contains("title",StringComparison.OrdinalIgnoreCase))&&
            !Regex.IsMatch(b.Name,"^(?:搜索|筛选|分享|Search|Filter|Share|打开侧边栏|切换侧边栏)$",RegexOptions.IgnoreCase))
            .OrderByDescending(b=>b.R.Width).FirstOrDefault();
        // In document full screen the top title belongs to the file. The
        // conversation has its own compact header lower in the window.
        var compact=header.Any(b=>Regex.IsMatch(b.Name.Trim(),@"^(退出全屏视图|退出全屏|Exit full[ -]?screen(?: view)?)$",RegexOptions.IgnoreCase));
        var title=compact?"":titleButton?.Name.Trim()??"";
        var footer=buttons.Where(b=>Math.Abs(Center(b)-gap.Mid)<12*d||b.R.Top>=gap.Edit.Bottom-6*d&&b.R.Top<=gap.Edit.Bottom+82*d||
            gap.Raised&&Math.Abs(Center(b)-gap.Edit.Top-gap.Edit.Height/2)<16*d).ToList();
        var toolbar=header.Concat(footer).Where(b=>b!=titleButton&&b!=switcher&&b.R.Left>=win.Left+85*d).ToList();
        bool Has(string pattern)=>toolbar.Any(b=>Regex.IsMatch(b.Name.Trim(),pattern,RegexOptions.IgnoreCase));
        var env=Has(@"^(?:Work Local|仅本地工作|本地 Work|仅在这台电脑上)$")?"work-local":
            Has(@"^(?:SSH(?: 主机| host)?[：: ]|远程主机[：: ])")?"ssh":
            Has(@"^(?:工作树|Worktree|Git worktree|在工作树中工作)(?:$|[ ·：:])")?"tree":
            Has(@"^(?:(?:工作位置|运行位置|Work in|环境|Environment)[：: ]+)?(?:云端|Cloud|Codex Cloud|Work Cloud|云端环境)$")?"cloud":
            Has(@"^(?:(?:工作位置|运行位置|Work in)[：: ]+)?(?:本机|本地|此电脑|这台电脑|Local|This computer)$")?"local":"";
        if(env is "tree" or "ssh"||Has(@"^Codex Cloud$"))mode="codex";
        if(Has(@"^Work Cloud$")&&mode=="")mode="work";
        var connected=Has(@"^(?:已连接(?:到)?(?:这台电脑|此电脑|本机|本地电脑)|正在使用(?:此电脑|本机)|Connected (?:computer|to this computer)|Using this computer)(?:$|[ ·，,：:])");
        var temporary=Has(@"^(?:临时聊天|Temporary chat)(?:$|[ ·，,])");
        return new Identity(title.Length<=300?title:"",mode,env,connected,temporary,
            footer.Any(b=>Regex.IsMatch(b.Name,"^(Instant|即时回答|快速回答)",RegexOptions.IgnoreCase)),
            footer.Any(b=>Regex.IsMatch(b.Name,"^(Thinking|深度思考)",RegexOptions.IgnoreCase)),compact);
    }
    static readonly Regex Model=new(@"(?i)(?:\bgpt[- ]?(\d+(?:\.\d+)?o?(?:-[a-z0-9.]+)*)(?: +(astra|sol|terra|luna|pro|mini|codex(?:[- ](?:spark|max|mini))?))?\b|(?<![\d.])(\d+\.\d+)[- ]+(astra|sol|terra|luna|pro|mini|codex(?:[- ](?:spark|max|mini))?)\b)");
    static readonly Regex Chat=new("ChatGPT|Instant|Thinking|即时回答|快速回答|深度思考|云端聊天|Chat mode|临时聊天|Temporary chat",RegexOptions.IgnoreCase);
    static readonly Regex Tools=new(@"听写|语音|发送|停止生成|添加文件|附件|dictat|voice|send|attach|stop generating|add files|^\+$",RegexOptions.IgnoreCase);
    static double Center(Control c)=>c.R.Top+c.R.Height/2;
    public static Placement? Locate(Rect win,double d,List<Control> editors,List<Control> buttons){
        var area=editors.Where(e=>e.R.Width>88*d&&e.R.Bottom>win.Top+.38*win.Height)
            .OrderByDescending(e=>e.R.Bottom).ToList();
        var editor=area.FirstOrDefault(e=>e.Css.Contains("ProseMirror",StringComparison.OrdinalIgnoreCase)||
            e.Css.Contains("composer",StringComparison.OrdinalIgnoreCase))??area.FirstOrDefault(e=>e.R.Width>200*d);
        var controls=buttons.Where(b=>b.R.Width>8*d&&b.R.Height>12*d&&b.R.Height<54*d&&
            Center(b)>win.Top+.38*win.Height&&b.R.Right<win.Right+2*d&&b.R.Left>=win.Left).ToList();
        // A cloud editor may not be exposed as an Edit at all. In that case,
        // require a model selector and another composer control on the same row.
        var seeds=controls.Where(b=>Model.IsMatch(b.Name)||Permission.IsMatch(b.Name)||Tools.IsMatch(b.Name)||Chat.IsMatch(b.Name))
            .OrderByDescending(b=>Center(b)).ToList();
        foreach(var seed in seeds){
            double cy=Center(seed);
            if(editor!=null&&(cy<editor.R.Top-8*d||cy>editor.R.Bottom+75*d))continue;
            var line=controls.Where(b=>Math.Abs(Center(b)-cy)<9*d&&
                (editor==null||b.R.Left>=editor.R.Left-128*d&&b.R.Right<=editor.R.Right+248*d))
                .OrderBy(b=>b.R.Left).ToList();
            var modelButton=line.FirstOrDefault(b=>Model.IsMatch(b.Name));
            var permission=line.Any(b=>Permission.IsMatch(b.Name));
            var selector=modelButton??line.FirstOrDefault(b=>Selector.IsMatch(b.Name));
            var tools=line.Any(b=>Tools.IsMatch(b.Name));
            if(editor==null&&(selector==null||!tools||cy<win.Top+.58*win.Height))continue;
            if(!tools&&line.Any(b=>Notice.IsMatch(b.Name)))continue;
            if(!permission&&selector==null&&!tools&&!line.Any(b=>Chat.IsMatch(b.Name)))continue;
            var right=selector?.R.Left??line.Last().R.Left;
            if(selector==null&&line.Count>=2){
                for(int i=line.Count-2;i>=0&&line[i+1].R.Left-line[i].R.Right<20*d;i--)right=line[i].R.Left;
            }
            if(editor==null)line=line.Where(b=>b.R.Left>right-960*d&&b.R.Left<right+260*d).ToList();
            if(line.Count==0)continue;
            var edit=editor?.R??new Rect(line[0].R.Left,cy-14*d,Math.Max(0,right-line[0].R.Left),28*d);
            bool inline=editor==null?!permission:cy<edit.Bottom+5*d;
            string model="";
            if(modelButton!=null){
                var m=Model.Match(modelButton.Name);
                var n=m.Groups[1].Success?1:3;
                model="gpt-"+m.Groups[n].Value.ToLowerInvariant()+(m.Groups[n+1].Success?"-"+m.Groups[n+1].Value.ToLowerInvariant().Replace(' ','-'):"");
            }
            bool cloud=line.Any(b=>Selector.IsMatch(b.Name))||!permission&&tools&&(inline||
                modelButton!=null&&Model.Match(modelButton.Name).Groups[3].Success);
            // Paired upgrade/new-chat controls sit at the vertical centre of the quota card.
            // Mirror the distance to the input edge, with room for wrapping and spacing.
            var notice=controls.Where(b=>Notice.IsMatch(b.Name)&&b.R.Left>=edit.Left-48*d&&b.R.Left<edit.Right+232*d&&
                Center(b)<edit.Top-6*d&&Center(b)>edit.Top-240*d).OrderByDescending(b=>Center(b)).FirstOrDefault();
            double? safeTop=notice==null?null:2*Center(notice)-edit.Top-10*d;
            double left;bool raised=false;
            if(inline){
                var attach=line.LastOrDefault(b=>b.R.Right<=right-100*d&&b.R.Width<65*d);
                var origin=attach?.R.Right??edit.Left;
                if(editor==null&&attach==null)origin=Math.Max(win.Left+15*d,right-390*d);
                left=Math.Max(origin,edit.Left)+142*d;
                // Only ink geometry leaves the accessibility provider. Empty rich
                // editors can include a paragraph marker or a placeholder.
                if(editor?.Occupied==true&&editor.InkRight>0)left=Math.Max(left,editor.InkRight+12*d);
                if(editor==null||editor.Occupied&&editor.InkRight<=0||right-left<192*d){
                    raised=true;
                    cy=safeTop.HasValue?safeTop.Value-20*d:Math.Min(edit.Top,line.Min(b=>b.R.Top))-31*d;
                    left=origin;right=line.Max(b=>b.R.Right);
                    if(editor==null&&attach==null)left=Math.Max(win.Left+16*d,right-435*d);
                }
            }else{
                var edges=line.Select(b=>b.R).ToList();
                var start=Math.Min(edit.Left,edges[0].Left);
                var gaps=edges.Select((b,i)=>(l:i>0?edges[i-1].Right:start,r:b.Left));
                var gap=gaps.MaxBy(x=>x.r-x.l);
                left=gap.l;right=gap.r;
            }
            if(right-left>=36*d&&cy>=win.Top+20*d&&cy<win.Bottom-10*d)
                return new Placement(left,right,cy,edit,model,permission,cloud,inline,raised,safeTop);
        }
        return null;
    }
}
