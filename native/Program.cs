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
using System.Runtime.InteropServices;
using System.Windows.Forms;
using Microsoft.Win32;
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
                    dock=new Dock(args[0],args[1],cli,p.Id,p.MainWindowHandle,new DateTimeOffset(p.StartTime).ToUnixTimeMilliseconds());dock.Start();break;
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
    readonly System.Windows.Forms.Timer timer=new(){Interval=22};
    readonly WebView2 web=new(){Dock=DockStyle.Fill};
    readonly string data=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"CodexDashboard");
    Surface.Slot? slot;
    bool ready,reading,closing,shown,wasFocused,refreshPicker;
    long next,revision;
    int readMs;
    int invalidated,waking;
    long lastTick,lastResponse,loadingSince,readTicket;
    bool readingDraft;
    string? document;
    Rectangle? placement;
    bool embedded;
    static bool useOwned;
    [DllImport("user32")] static extern IntPtr GetParent(IntPtr hwnd);
    [DllImport("user32")] static extern IntPtr SetParent(IntPtr child,IntPtr parent);
    [DllImport("user32")] static extern int GetWindowLongW(IntPtr hwnd,int index);
    [DllImport("user32")] static extern bool ScreenToClient(IntPtr hwnd,ref Point point);
    [DllImport("user32")] static extern bool SetWindowPos(IntPtr hwnd,IntPtr after,int x,int y,int w,int h,uint flags);
    [DllImport("user32")] static extern IntPtr GetWindowDpiAwarenessContext(IntPtr hwnd);
    [DllImport("user32")] static extern IntPtr GetThreadDpiAwarenessContext();
    [DllImport("user32")] static extern bool AreDpiAwarenessContextsEqual(IntPtr first,IntPtr second);
    delegate void EventCallback(IntPtr hook,uint type,IntPtr handle,int obj,int child,uint thread,uint time);
    [DllImport("user32")] static extern IntPtr SetWinEventHook(uint from,uint to,IntPtr mod,EventCallback handler,uint pid,uint thread,uint flags);
    [DllImport("user32")] static extern bool UnhookWinEvent(IntPtr hook);
    readonly EventCallback onChange;
    readonly IntPtr changes,rename;
    Layout.Identity? identity;
    object? lastLayout;
    int? visibleTokens;
    string? visibleTitle;
    int? backdrop;
    int? contentBackdrop;
    int theme=0x353637;
    string? regionKey;
    string? previousStatus;
    protected override bool ShowWithoutActivation=>true;
    protected override CreateParams CreateParams {
        get {
            var p=base.CreateParams;
            if(embedded){
                // Create only our own child HWND. Coordinates, clipping and
                // visibility belong to the desktop client's native window.
                p.Parent=window;
                p.Style=(p.Style&int.MaxValue)|0x46000000; // CHILD, CLIPSIBLINGS, CLIPCHILDREN
                p.ExStyle=(p.ExStyle&~0x40000)|4; // NOPARENTNOTIFY
            }else p.ExStyle|=0x80;
            return p;
        }
    }
    public Dock(string node,string root,string cli,int pid,IntPtr handle,long started){
        window=handle;desktopPid=pid;
        // Only this host process. Selection/focus and name changes wake the
        // next frame without installing a keyboard or mouse hook.
        onChange=(_,_,_,_,_,_,_)=>Interlocked.Exchange(ref invalidated,1);
        changes=SetWinEventHook(0x8005,0x8006,IntPtr.Zero,onChange,(uint)pid,0,0);
        rename=SetWinEventHook(0x800C,0x800C,IntPtr.Zero,onChange,(uint)pid,0,0);
        Text="Codex Dashboard";FormBorderStyle=FormBorderStyle.None;
        ShowInTaskbar=false;StartPosition=FormStartPosition.Manual;AutoScaleMode=AutoScaleMode.None;
        embedded=!useOwned&&AreDpiAwarenessContextsEqual(GetWindowDpiAwarenessContext(window),GetThreadDpiAwarenessContext());
        Controls.Add(web);
        worker.StartInfo=new ProcessStartInfo(node){
            WorkingDirectory=root,UseShellExecute=false,CreateNoWindow=true,RedirectStandardInput=true,
            RedirectStandardOutput=true,StandardOutputEncoding=new UTF8Encoding(false),
            StandardInputEncoding=new UTF8Encoding(false),ArgumentList={Path.Combine(root,"bridge.mjs"),cli,
                pid.ToString(System.Globalization.CultureInfo.InvariantCulture),started.ToString(System.Globalization.CultureInfo.InvariantCulture)}
        };
        timer.Tick+=Tick;
        SystemEvents.PowerModeChanged+=Power;
        Deactivate+=(_,_)=>Post(new{dismiss=true});
        web.LostFocus+=(_,_)=>{if(embedded&&!ContainsFocus)Post(new{dismiss=true});};
        FormClosed+=(_,_)=>{
            closing=true;SystemEvents.PowerModeChanged-=Power;timer.Stop();timer.Dispose();
            if(changes!=IntPtr.Zero)UnhookWinEvent(changes);
            if(rename!=IntPtr.Zero)UnhookWinEvent(rename);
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
            if(embedded){
                // WinForms can park an externally parented HWND during
                // creation. Reattach just this WS_CHILD, only at matching DPI.
                if(GetParent(Handle)!=window&&(GetWindowLongW(Handle,-16)&0x40000000)!=0)
                    SetParent(Handle,window);
                if(!IsChildDock()){useOwned=true;Close();return;}
            }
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
            core.ProcessFailed+=(_,failure)=>{
                if(closing)return;
                if(failure.ProcessFailedKind==CoreWebView2ProcessFailedKind.BrowserProcessExited)Close();
                else if(failure.ProcessFailedKind==CoreWebView2ProcessFailedKind.RenderProcessExited)Reload();
            };
            worker.Start();
            _=Listen();
            timer.Start();
        }catch(Exception e){if(embedded)useOwned=true;Fault("start",e);Close();}
    }
    async Task Listen(){
        try{
            while(!closing&&await worker.StandardOutput.ReadLineAsync() is string line){
                using var json=JsonDocument.Parse(line);
                var o=json.RootElement;
                if(o.TryGetProperty("html",out var html)){document=html.GetString();Reload();}
                else if(ready&&(!o.TryGetProperty("revision",out var r)||r.GetInt64()==revision)){
                    if(o.TryGetProperty("switching",out _)){next=0;refreshPicker=true;visibleTokens=null;Interlocked.Exchange(ref invalidated,1);}
                    visibleTitle=o.TryGetProperty("estimateVisible",out var flag)&&flag.GetBoolean()?identity?.Title:null;
                    web.CoreWebView2.PostWebMessageAsJson(line);
                }
            }
        }catch(Exception e){if(!closing)Fault("worker",e);}
        finally{if(!closing)Close();}
    }
    void Post(object obj){if(ready&&!closing)web.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(obj));}
    void Send(object obj){
        try{worker.StandardInput.WriteLine(JsonSerializer.Serialize(obj));}
        catch{if(!closing)Close();}
    }
    void Power(object sender,PowerModeChangedEventArgs e){
        if(e.Mode==PowerModes.Resume)Interlocked.Exchange(ref waking,1);
    }
    bool IsChildDock()=>GetParent(Handle)==window&&(GetWindowLongW(Handle,-16)&0x40000000)!=0;
    void Reveal(){
        if(!shown||slot==null||Visible||closing)return;
        if(embedded)Show();else Show(new ParentWindow(window));
    }
    bool Place(Rectangle target){
        if(!embedded){if(Bounds!=target)Bounds=target;return true;}
        var pos=target.Location;
        if(!ScreenToClient(window,ref pos))return false;
        target.Location=pos;
        if(placement==target)return true;
        if(!IsChildDock()||!SetWindowPos(Handle,IntPtr.Zero,pos.X,pos.Y,target.Width,target.Height,0x210)){
            useOwned=true;Close();return false;
        }
        placement=target;return true;
    }
    void Reload(){
        if(closing||document==null)return;
        try{
            ready=shown=false;Hide();lastLayout=regionKey=previousStatus=null;placement=null;
            loadingSince=Environment.TickCount64;
            web.NavigateToString(document);
        }catch(Exception e){Fault("reload",e);Close();}
    }
    void Wake(){
        // Keep the Node worker (including pending continuation) alive.
        lastLayout=regionKey=previousStatus=null;placement=null;
        refreshPicker=true;visibleTokens=null;next=0;
        lastResponse=Environment.TickCount64;
        Post(new{wake=true});Send(new{wake=true});
    }
    async void ReadComposer(JsonElement ask){
        if(readingDraft||slot==null||closing)return;
        var stamp=revision;
        var selected=slot;
        readingDraft=true;
        try{
            var composer=await Task.Run(()=>Surface.CaptureDraft(window,selected));
            if(!closing&&revision==stamp&&slot!=null)Send(new{ask,revision,composer});
        }catch(Exception e){Fault("composer",e);}
        finally{readingDraft=false;}
    }
    void Message(object? sender,CoreWebView2WebMessageReceivedEventArgs e){
        try{
            using var doc=JsonDocument.Parse(e.WebMessageAsJson);
            var m=doc.RootElement;
            if(m.TryGetProperty("ready",out _)){
                ready=true;lastResponse=lastTick=Environment.TickCount64;
                refreshPicker=true;lastLayout=null;next=0;return;
            }
            if(m.TryGetProperty("rendered",out var rendered)){
                lastResponse=Environment.TickCount64;
                if(rendered.TryGetProperty("mounted",out var mount)&&!mount.GetBoolean()){Reload();return;}
                var status=JsonSerializer.Serialize(new{version=3,visible=Visible,region=shown,
                    mountMode=embedded?"child":"owned",child=embedded&&IsChildDock(),fast=slot?.fast,
                    attached=slot!=null,inline=slot?.inline,raised=slot?.raised,mode=identity?.Mode,readMs,
                    background=theme.ToString("X6"),foreground=Active(),rendered});
                if(status!=previousStatus){
                    File.WriteAllText(Path.Combine(data,"native.json"),status);previousStatus=status;
                }
                return;
            }
            if(m.TryGetProperty("ask",out var a)&&slot!=null){
                if(a.TryGetProperty("what",out var what)&&what.GetString()=="arm")ReadComposer(a.Clone());
                else Send(new{ask=a,revision});
                return;
            }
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
                if(!shown)Hide();else if(!Surface.IsIconic(window)&&Surface.IsWindowVisible(window))Reveal();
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
        var now=Environment.TickCount64;
        if(!ready){
            if(loadingSince!=0&&now-loadingSince>15000)Close();
            return;
        }
        if(Interlocked.Exchange(ref waking,0)!=0||now-lastTick>10000){
            lastTick=now;readTicket++;reading=false;Wake();
        }
        lastTick=now;
        if(!Surface.IsWindowVisible(window)||Surface.IsIconic(window)){
            if(Visible){Post(new{dismiss=true});Hide();}
            wasFocused=false;return;
        }
        var focused=Active();
        if(!focused&&wasFocused)Post(new{dismiss=true});
        wasFocused=focused;
        if(slot!=null&&now-lastResponse>15000){Reload();return;}
        Reveal();
        if(reading||Environment.TickCount64<next&&(!focused||Interlocked.Exchange(ref invalidated,0)==0))return;
        reading=true;
        var ticket=++readTicket;
        try{
            long t=Environment.TickCount64;
            var force=refreshPicker;
            var row=await Task.Run(()=>Surface.Read(window,visibleTitle,force));
            if(ticket!=readTicket||!ready)return;
            readMs=(int)(Environment.TickCount64-t);
            if(closing||Surface.IsIconic(window)||!Surface.IsWindowVisible(window))return;
            if(row==null){
                if(slot!=null){Hide();slot=null;identity=null;lastLayout=null;revision++;Send(new{missing=true,revision});Post(new{switching=true});}
                return;
            }
            var bounds=new Rectangle(row.x,row.y,row.width,row.height);
            if(!Place(bounds))return;
            var changed=identity!=row.identity||slot?.model!=row.model||slot?.cloud!=row.cloud||slot?.permission!=row.permission;
            if(changed){
                revision++;identity=row.identity;visibleTokens=null;visibleTitle=null;Post(new{switching=true});
            }
            var fresh=row.visible!=null&&row.visible!=visibleTokens;
            visibleTokens=row.visible??visibleTokens;
            slot=row;
            if(row.raised)contentBackdrop=row.rgb??contentBackdrop;
            else backdrop=row.rgb??backdrop;
            theme=(row.raised?contentBackdrop:backdrop)??(row.raised?0x171819:0x353637);
            var bg=Color.FromArgb(255,theme>>16,(theme>>8)&255,theme&255);
            if(BackColor!=bg){BackColor=bg;web.DefaultBackgroundColor=bg;}
            bool dark=bg.R+bg.G+bg.B<384;
            var layout=new{row.left,row.right,row.cy,dark,fill="#"+theme.ToString("X6"),row.raised,row.menuTop};
            if(!layout.Equals(lastLayout)){Post(new{layout});lastLayout=layout;}
            if(changed||fresh||refreshPicker){
                refreshPicker=false;
                var a=row.identity;
                Send(new{revision,surface=new{title=a.Title,mode=a.Mode,env=a.Env,connected=a.Connected,temporary=a.Temporary,
                    instant=a.Instant,thinking=a.Thinking,compact=a.Compact,row.model,row.permission,row.cloud,visible=visibleTokens}});
            }
            Reveal();
        }catch(Exception e){if(!closing)Fault("layout",e);}
        finally{if(ticket==readTicket){reading=false;next=Environment.TickCount64+(wasFocused?65:620);}}
    }
}
