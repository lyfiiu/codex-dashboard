param([switch]$Stop)
$ErrorActionPreference='Stop'
$base=Split-Path $PSScriptRoot
$entry=Join-Path $PSScriptRoot 'main.mjs'
$state=Join-Path $base 'runtime.json'
. (Join-Path $PSScriptRoot 'Notice.ps1')
function Get-CodexListener {
    $desktop=Get-CimInstance Win32_Process -Filter "Name='ChatGPT.exe' OR Name='Codex.exe'" |
        Where-Object { $_.ExecutablePath -in $paths -and $_.CommandLine -notmatch '--type=' }
    foreach($item in $desktop){
        if($item.CommandLine -notmatch '--remote-debugging-port=(\d+)'){continue}
        $port=[int]$Matches[1]
        if(!$port){continue}
        $listen=Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
        if(@($listen).Count -eq 1 -and $listen.OwningProcess -eq $item.ProcessId -and $listen.LocalAddress -eq '127.0.0.1'){
            return [pscustomobject]@{Port=$port;ProcessId=$item.ProcessId;Started=([DateTimeOffset]$item.CreationDate).ToUnixTimeMilliseconds()}
        }
    }
}
try {
    $node=(Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
    if(!$node){throw '请先安装 Node.js 22.15 或更高版本，再重新打开快捷方式。'}
    $package=Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1
    if(!$package){throw '未找到桌面客户端。请先通过 Microsoft Store 安装 ChatGPT / Codex。'}
    $app=Join-Path $package.InstallLocation 'app'
    $paths=@("$app\ChatGPT.exe","$app\Codex.exe")
    $cli=Join-Path $app 'resources\codex.exe'
    if(!(Test-Path -LiteralPath $cli)){$cli=(Get-Command codex.exe -CommandType Application | Select-Object -First 1).Source}
    $gate=New-Object Threading.Mutex($false,'Local\CodexDashboardDesktopStart')
    try{$acquired=$gate.WaitOne(0)}catch [Threading.AbandonedMutexException]{$acquired=$true}
    if(!$acquired){if($Stop){throw 'Dashboard launch in progress'};exit 0}
    $prior=$null
    if(Test-Path -LiteralPath $state){
        $saved=Get-Content -Raw -LiteralPath $state|ConvertFrom-Json
        $prior=Get-CimInstance Win32_Process -Filter ("ProcessId="+[int]$saved.pid) |
          Where-Object { $_.ExecutablePath -eq $node -and $_.CommandLine.Contains($entry) }
    }
    $target=Get-CodexListener
    if($Stop){
        if($prior){Stop-Process -Id $prior.ProcessId -Force}
        if($prior -and $target -and $target.Port -eq $saved.port){& $node $entry $target.Port --remove $target.ProcessId $target.Started 2>$null}
        if(Test-Path -LiteralPath $state){Remove-Item -LiteralPath $state}
        exit 0
    }
    if($prior -and $target -and $target.Port -eq $saved.port -and $target.ProcessId -eq $saved.owner){exit 0}
    if(!$target){
        $open=Get-CimInstance Win32_Process -Filter "Name='ChatGPT.exe' OR Name='Codex.exe'" |
            Where-Object { $_.ExecutablePath -in $paths -and $_.CommandLine -notmatch '--type=' }
        if($open){
            $client=Get-Process -Id $open.ProcessId -ErrorAction SilentlyContinue |
                Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero } | Select-Object -First 1
            $handle=if($client){$client.MainWindowHandle}else{[IntPtr]::Zero}
            Show-DashboardNotice -ParentHandle $handle -Title '请先退出桌面客户端' -Message '从系统托盘完全退出 ChatGPT / Codex，再双击桌面上的「Codex Dashboard」快捷方式。'
            exit 2
        }
        $tcp=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
        $tcp.Start();$port=$tcp.LocalEndpoint.Port;$tcp.Stop()
        # Use packaged activation so MSIX identity and Store updates are preserved.
        Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class DashboardActivation {
    [ComImport,Guid("2e941141-7f97-4756-ba1d-9decde894a3d"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface Manager {
        [PreserveSig] int ActivateApplication([MarshalAs(UnmanagedType.LPWStr)] string app,
        [MarshalAs(UnmanagedType.LPWStr)] string args,uint flags,out uint pid);
    }
    public static void Launch(string id,string args){
        var type=Type.GetTypeFromCLSID(new Guid("45ba127d-10a8-46ea-8ab7-56ea9078943c"));
        uint pid;
        Marshal.ThrowExceptionForHR(((Manager)Activator.CreateInstance(type)).ActivateApplication(id,args,0,out pid));
    }
}
'@
        [DashboardActivation]::Launch(($package.PackageFamilyName+'!App'),"--remote-debugging-address=127.0.0.1 --remote-debugging-port=$port")
        for($i=0;$i -lt 24 -and !$target;$i++){
            Start-Sleep -Milliseconds 800
            $target=Get-CodexListener
        }
        if(!$target -or $target.Port -ne $port){throw '未能连接到桌面客户端。请从系统托盘完全退出后重试。'}
    }
    $argsList='"'+$entry+'" '+$target.Port+' "'+$cli+'" '+$target.ProcessId+' '+$target.Started
    $worker=Start-Process -FilePath $node -WorkingDirectory $base -ArgumentList $argsList -WindowStyle Hidden -PassThru
    @{pid=$worker.Id;port=$target.Port;owner=$target.ProcessId}|ConvertTo-Json|Set-Content -LiteralPath $state -Encoding ASCII
    if($worker.WaitForExit(1300)){throw 'Dashboard 启动失败，请确认 Node.js 版本不低于 22.15。'}
}catch{if($Stop){throw};Show-DashboardNotice $_.Exception.Message;exit 1}
finally{if($acquired){$gate.ReleaseMutex()};if($gate){$gate.Dispose()}}
