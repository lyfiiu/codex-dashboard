using System;
using System.IO;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

static class Program {
    const string Key=@"Local\CodexDashboardV3";
    static bool Enabled(string plugin){
        try{
            if(!File.Exists(Path.Combine(plugin,"bridge.mjs")))return false;
            var home=Environment.GetEnvironmentVariable("CODEX_HOME")??
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),".codex");
            bool section=false;
            foreach(var line in File.ReadLines(Path.Combine(home,"config.toml"))){
                string row=line.Trim();
                if(row.StartsWith("["))section=row.Replace("\"","").Replace("'","").StartsWith("[plugins.codex-dashboard@codex-dashboard-local]");
                if(section&&Regex.IsMatch(row,@"^enabled\s*=\s*true(?:\s|#|$)"))return true;
            }
        }catch{}
        return false;
    }
    [STAThread] static void Main(string[] args){
        Application.SetHighDpiMode(HighDpiMode.PerMonitorV2);
        Application.EnableVisualStyles();
        if(args.Length==1&&args[0]=="--stop"){
            if(EventWaitHandle.TryOpenExisting(Key+"Stop",out var s)){s.Set();s.Dispose();}
            return;
        }
        if(args.Length!=2||!File.Exists(args[0])||!Path.IsPathFullyQualified(args[0])||!Path.IsPathFullyQualified(args[1]))return;
        using var gate=new Mutex(true,Key,out bool first);
        if(!first)return;
        using var stop=new EventWaitHandle(false,EventResetMode.AutoReset,Key+"Stop");
        using var timer=new System.Windows.Forms.Timer{Interval=1000};
        Dock? dock=null;
        using var current=Process.GetCurrentProcess();
        int session=current.SessionId;
        long checkAt=0;
        bool enabled=false;
        timer.Tick+=(_,_)=>{
            if(stop.WaitOne(0)){dock?.Close();Application.ExitThread();return;}
            if(Environment.TickCount64>=checkAt){
                enabled=Enabled(args[1]);checkAt=Environment.TickCount64+4000;
                if(!enabled&&dock!=null&&!dock.IsDisposed)dock.Close();
            }
            if(!enabled||dock!=null&&!dock.IsDisposed)return;
            foreach(var p in Process.GetProcessesByName("ChatGPT").Concat(Process.GetProcessesByName("Codex"))){
                using(p)try{
                    if(p.MainWindowHandle==IntPtr.Zero||p.SessionId!=session)continue;
                    var file=p.MainModule?.FileName;
                    if(file==null||!file.Contains(@"\WindowsApps\OpenAI.Codex_",StringComparison.OrdinalIgnoreCase))continue;
                    var cli=Path.Combine(Path.GetDirectoryName(file)!,"resources","codex.exe");
                    if(!File.Exists(cli))continue;
                    dock=new Dock(args[0],args[1],cli,p.Id,p.MainWindowHandle);dock.Start();break;
                }catch{}
            }
        };
        timer.Start();Application.Run();
    }
}

sealed class Dock:Form {
    readonly IntPtr window;
    readonly int desktopPid;
    readonly Process worker=new();
    readonly System.Windows.Forms.Timer timer=new(){Interval=130};
    readonly WebView2 web=new(){Dock=DockStyle.Fill};
    readonly string data=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"CodexDashboard");
    Surface.Slot? slot;
    bool ready,reading,closing,shown,wasFocused;
    long next;
    string? regionKey;
    string? previousStatus;
    protected override bool ShowWithoutActivation=>true;
    protected override CreateParams CreateParams {
        get {var p=base.CreateParams;p.ExStyle|=0x80;return p;}
    }
    public Dock(string node,string root,string cli,int pid,IntPtr handle){
        window=handle;desktopPid=pid;
        Text="Codex Dashboard";FormBorderStyle=FormBorderStyle.None;
        ShowInTaskbar=false;StartPosition=FormStartPosition.Manual;AutoScaleMode=AutoScaleMode.None;
        Controls.Add(web);
        worker.StartInfo=new ProcessStartInfo(node){
            WorkingDirectory=root,UseShellExecute=false,CreateNoWindow=true,RedirectStandardInput=true,
            RedirectStandardOutput=true,StandardOutputEncoding=new UTF8Encoding(false),
            StandardInputEncoding=new UTF8Encoding(false),ArgumentList={Path.Combine(root,"bridge.mjs"),cli}
        };
        timer.Tick+=Tick;
        Deactivate+=(_,_)=>Post(new{dismiss=true});
        FormClosed+=(_,_)=>{
            closing=true;timer.Stop();timer.Dispose();
            try{worker.StandardInput.Close();}catch{}worker.Dispose();
        };
    }
    void Fault(string stage,Exception e){
        try{Directory.CreateDirectory(data);File.WriteAllText(Path.Combine(data,"startup.log"),stage+" "+e.GetType().Name+" "+e.HResult);}catch{}
    }
    internal async void Start(){
        try{
            Directory.CreateDirectory(data);
            _=Handle;
            var env=await CoreWebView2Environment.CreateAsync(null,Path.Combine(data,"view"));
            if(closing)return;
            await web.EnsureCoreWebView2Async(env);
            var core=web.CoreWebView2;
            var prefs=core.Settings;
            prefs.AreDefaultContextMenusEnabled=false;prefs.AreDevToolsEnabled=false;
            prefs.IsStatusBarEnabled=false;prefs.IsZoomControlEnabled=false;prefs.AreBrowserAcceleratorKeysEnabled=false;
            core.NewWindowRequested+=(_,a)=>a.Handled=true;
            core.PermissionRequested+=(_,a)=>a.State=CoreWebView2PermissionState.Deny;
            core.NavigationStarting+=(_,a)=>{if(a.Uri!="about:blank"&&!a.Uri.StartsWith("data:text/html"))a.Cancel=true;};
            core.WebMessageReceived+=Message;
            worker.Start();
            _=Listen();
            timer.Start();
        }catch(Exception e){Fault("start",e);Close();}
    }
    async Task Listen(){
        try{
            while(!closing&&await worker.StandardOutput.ReadLineAsync() is string line){
                using var json=JsonDocument.Parse(line);
                var o=json.RootElement;
                if(o.TryGetProperty("html",out var html))web.NavigateToString(html.GetString());
                else if(ready)web.CoreWebView2.PostWebMessageAsJson(line);
            }
        }catch(Exception e){if(!closing)Fault("worker",e);}
        finally{if(!closing)Close();}
    }
    void Post(object obj){if(ready&&!closing)web.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(obj));}
    void Send(object obj){
        try{worker.StandardInput.WriteLine(JsonSerializer.Serialize(obj));}
        catch{if(!closing)Close();}
    }
    void Message(object? sender,CoreWebView2WebMessageReceivedEventArgs e){
        try{
            using var doc=JsonDocument.Parse(e.WebMessageAsJson);
            var m=doc.RootElement;
            if(m.TryGetProperty("ready",out _)){ready=true;return;}
            if(m.TryGetProperty("rendered",out var rendered)){
                var status=JsonSerializer.Serialize(new{version=3,visible=Visible,region=shown,
                    attached=slot!=null,rendered});
                if(status!=previousStatus){
                    File.WriteAllText(Path.Combine(data,"native.json"),status);previousStatus=status;
                }
                return;
            }
            if(m.TryGetProperty("ask",out var a)&&slot!=null){Send(new{ask=a});return;}
            if(m.TryGetProperty("regions",out var regions)&&slot!=null){
                var key=regions.GetRawText();
                if(key==regionKey)return;
                regionKey=key;
                var region=new Region();region.MakeEmpty();
                shown=false;
                foreach(var item in regions.EnumerateArray().Take(2)){
                    var v=item.EnumerateArray().Select(x=>x.GetInt32()).ToArray();
                    if(v.Length!=5||v[2]<2||v[3]<2||v[4]<1)continue;
                    int x=v[0],y=v[1],w=v[2],h=v[3],d=Math.Min(Math.Min(w,h),v[4]*2);
                    using var path=new GraphicsPath();
                    path.AddArc(x,y,d,d,180,90);path.AddArc(x+w-d,y,d,d,270,90);
                    path.AddArc(x+w-d,y+h-d,d,d,0,90);path.AddArc(x,y+h-d,d,d,90,90);
                    path.CloseFigure();region.Union(path);shown=true;
                }
                Region=region;
                if(!shown)Hide();
            }
        }catch(Exception err){Fault("view",err);}
    }
    sealed record ParentWindow(IntPtr Handle):IWin32Window;
    bool Active(){
        var active=Surface.GetForegroundWindow();
        return active==window||active==Handle||ContainsFocus;
    }
    async void Tick(object? sender,EventArgs args){
        if(closing)return;
        Surface.GetWindowThreadProcessId(window,out var pid);
        if(pid!=desktopPid||!Surface.IsWindow(window)){Close();return;}
        if(!ready)return;
        if(!Active()||Surface.IsIconic(window)){
            if(wasFocused){Post(new{dismiss=true});Hide();wasFocused=false;}
            return;
        }
        if(shown&&slot!=null&&!Visible&&wasFocused)Show(new ParentWindow(window));
        if(reading||Environment.TickCount64<next)return;
        reading=true;
        try{
            var row=await Task.Run(()=>Surface.Read(window));
            if(closing||!Active())return;
            wasFocused=true;
            if(row==null){
                if(slot!=null){Hide();slot=null;Send(new{missing=true});Post(new{dismiss=true});}
                return;
            }
            Bounds=new Rectangle(row.x,row.y,row.width,row.height);
            slot=row;
            Post(new{layout=new{row.left,row.right,row.cy,row.dark}});
            Send(new{surface=new{row.title,row.model,row.local,row.cloud,row.visible}});
            if(shown&&!Visible)Show(new ParentWindow(window));
        }catch(Exception e){if(!closing){Hide();Fault("layout",e);}}
        finally{reading=false;next=Environment.TickCount64+680;}
    }
}
