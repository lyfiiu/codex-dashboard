param([switch]$NoStart)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot
$dest=Join-Path $env:LOCALAPPDATA 'Programs\CodexAntigrative'
$node=(Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
& $node -e "const [a,b]=process.versions.node.split('.').map(Number);if(a<22||a===22&&b<15) process.exit(1)"
if($LASTEXITCODE -ne 0){throw 'Requires Node 22.15+'}
$package=Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1
if(!$package){throw 'Requires Microsoft Store OpenAI.Codex'}
$cli=Join-Path $package.InstallLocation 'app\resources\codex.exe'
$ps="$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
$start=Join-Path $dest 'codex\Start.ps1'
if(Test-Path -LiteralPath $start){
    & $ps -NoProfile -ExecutionPolicy Bypass -File $start -Stop
    if($LASTEXITCODE -ne 0){throw 'Could not stop previous instance'}
}
[void](New-Item -ItemType Directory -Force -Path $dest)
if((Get-Item -LiteralPath $dest).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Unexpected junction'}
foreach($part in @('.agents','README.md','LICENSE')){
    $source=Join-Path $root $part
    if($source -ne (Join-Path $dest $part)){Copy-Item -LiteralPath $source -Destination $dest -Recurse -Force}
}
$folder=Join-Path $dest 'codex'
[void](New-Item -ItemType Directory -Path $folder -Force)
if((Get-Item -LiteralPath $folder).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Unexpected plugin junction'}
if($PSScriptRoot -ne $folder){
    Get-ChildItem -LiteralPath $PSScriptRoot -Force | Where-Object {$_.Name -ne 'bin'} | ForEach-Object {
        Copy-Item -LiteralPath $_.FullName -Destination $folder -Recurse -Force
    }
}
# Only retire the known files from the previous Windows overlay.
$bin=Join-Path $folder 'bin'
if((Test-Path -LiteralPath $bin) -and !((Get-Item -LiteralPath $bin).Attributes -band [IO.FileAttributes]::ReparsePoint)){
    foreach($name in 'CodexDashboard.exe','WebView2-LICENSE.txt','Microsoft.Web.WebView2.Core.xml','Microsoft.Web.WebView2.WinForms.xml','Microsoft.Web.WebView2.Wpf.xml'){
        $file=Join-Path $bin $name
        if(Test-Path -LiteralPath $file -PathType Leaf){Remove-Item -LiteralPath $file}
    }
}
$oldEncoding=[Console]::OutputEncoding
try{
    [Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)
    & $cli plugin marketplace add $dest
    if($LASTEXITCODE){throw 'Cannot register the local dashboard marketplace'}
    $result=& $cli plugin add codex-dashboard@codex-dashboard-local --json
    if($LASTEXITCODE){throw 'Cannot install Codex Dashboard'}
    $installed=($result | Out-String | ConvertFrom-Json).installedPath
}finally{[Console]::OutputEncoding=$oldEncoding}
if(!$installed -or !(Test-Path -LiteralPath "$installed\bridge.mjs")){throw 'Plugin entry not found'}
Set-Content -LiteralPath "$dest\location.txt" -Value $installed -Encoding UTF8
$shell=New-Object -ComObject WScript.Shell
$old=Join-Path ([Environment]::GetFolderPath('Startup')) 'Codex Dashboard.lnk'
if((Test-Path -LiteralPath $old) -and $shell.CreateShortcut($old).Arguments.Contains($start)){Remove-Item -LiteralPath $old}
$linkPath=Join-Path ([Environment]::GetFolderPath('Desktop')) 'Codex Dashboard.lnk'
if((Test-Path -LiteralPath $linkPath) -and !$shell.CreateShortcut($linkPath).Arguments.Contains($start)){throw 'Desktop shortcut already belongs to another app'}
$link=$shell.CreateShortcut($linkPath)
$link.TargetPath=$ps
$link.WorkingDirectory=$dest
$link.Arguments='-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "'+$start+'"'
$link.Description='Codex Dashboard - start ChatGPT / Codex with in-page usage panels'
$icon=Join-Path $package.InstallLocation 'app\ChatGPT.exe'
if(!(Test-Path -LiteralPath $icon)){$icon=Join-Path $package.InstallLocation 'app\Codex.exe'}
$link.IconLocation=$icon+',0'
$link.Save()
Write-Host "Installed: $installed"
Write-Host "Desktop shortcut: $linkPath"
if(!$NoStart){Write-Host 'Exit ChatGPT / Codex from the tray, then use the Codex Dashboard desktop shortcut.'}
