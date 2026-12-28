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
$desktop=Join-Path $env:ProgramFiles 'dotnet\shared\Microsoft.WindowsDesktop.App'
if(!(Get-ChildItem -Path "$desktop\8.*" -Directory -ErrorAction SilentlyContinue)){throw 'Requires .NET Desktop Runtime 8 x64'}
if(!(Test-Path -LiteralPath "$PSScriptRoot\bin\CodexDashboard.exe")){
    & dotnet publish "$root\native\CodexDashboard.csproj" -c Release -o "$PSScriptRoot\bin"
    if($LASTEXITCODE){throw 'Build failed. Use the compiled Windows package or install .NET SDK 8.'}
    Copy-Item -LiteralPath "$HOME\.nuget\packages\microsoft.web.webview2\1.0.4402.50\LICENSE.txt" -Destination "$PSScriptRoot\bin\WebView2-LICENSE.txt"
}
$ps="$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
$start=Join-Path $dest 'codex\Start.ps1'
if(Test-Path -LiteralPath $start){
    & $ps -NoProfile -ExecutionPolicy Bypass -File $start -Stop
    if($LASTEXITCODE -ne 0){throw 'Could not stop previous instance'}
}
[void](New-Item -ItemType Directory -Force -Path $dest)
if((Get-Item -LiteralPath $dest).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Unexpected junction'}
foreach($part in @('codex','.agents','README.md','LICENSE')){
    $source=Join-Path $root $part
    if($source -ne (Join-Path $dest $part)){Copy-Item -LiteralPath $source -Destination $dest -Recurse -Force}
}
# Retire the two legacy desktop adapter files on upgrade.
foreach($filename in 'main.mjs','desktop.mjs'){
    $legacy=Join-Path $dest ('codex\'+$filename)
    if(Test-Path -LiteralPath $legacy){
        $body=Get-Content -LiteralPath $legacy -Raw -Encoding UTF8
        if($body.Contains('window.__codexAntigrativePulse') -or $body.Contains('This adapter talks only to the local OpenAI desktop renderer')){
            Remove-Item -LiteralPath $legacy
        }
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
$old=Join-Path ([Environment]::GetFolderPath('Desktop')) 'Codex Dashboard.lnk'
if((Test-Path -LiteralPath $old) -and $shell.CreateShortcut($old).Arguments.Contains($start)){Remove-Item -LiteralPath $old}
$linkPath=Join-Path ([Environment]::GetFolderPath('Startup')) 'Codex Dashboard.lnk'
$link=$shell.CreateShortcut($linkPath)
$link.TargetPath=$ps
$link.WorkingDirectory=$dest
$link.Arguments='-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "'+$start+'"'
$link.Description='Codex Dashboard - load installed plugin with the Windows desktop client'
$link.Save()
Write-Host "Installed: $installed"
if(!$NoStart){& $ps -NoProfile -ExecutionPolicy Bypass -File $start
    if($LASTEXITCODE){throw 'Could not start Codex Dashboard'}
}
