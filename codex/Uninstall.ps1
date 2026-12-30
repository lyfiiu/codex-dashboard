$ErrorActionPreference='Stop'
$dest=Join-Path $env:LOCALAPPDATA 'Programs\CodexAntigrative'
$start=Join-Path $dest 'codex\Start.ps1'
if(!(Test-Path -LiteralPath $start)){exit 0}
if((Resolve-Path -LiteralPath $dest).Path -ne "$env:LOCALAPPDATA\Programs\CodexAntigrative" -or
   (Get-Item -LiteralPath $dest).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Unexpected install location'}
& "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File $start -Stop
if($LASTEXITCODE -ne 0){throw 'Could not stop Dashboard'}
$shell=New-Object -ComObject WScript.Shell
foreach($type in 'Startup','Desktop'){
    $link=Join-Path ([Environment]::GetFolderPath($type)) 'Codex Dashboard.lnk'
    if((Test-Path -LiteralPath $link) -and $shell.CreateShortcut($link).Arguments.Contains($start)){Remove-Item -LiteralPath $link}
}
$state=Join-Path $env:LOCALAPPDATA 'CodexDashboard'
foreach($name in 'activation.json','status.json','native.json'){
    $file=Join-Path $state $name
    if(Test-Path -LiteralPath $file){Remove-Item -LiteralPath $file}
}
if((Test-Path -LiteralPath $state) -and !((Get-Item -LiteralPath $state).Attributes -band [IO.FileAttributes]::ReparsePoint)){
    Get-ChildItem -LiteralPath $state -File -Filter 'confirmed-v1-*.json' |
        Where-Object { $_.Name -match '^confirmed-v1-(arm|probe|activate)-[a-f0-9]{64}\.json$' } |
        ForEach-Object { Remove-Item -LiteralPath $_.FullName }
}
$cli=Get-Command codex.exe -CommandType Application -ErrorAction SilentlyContinue|Select-Object -First 1
if($cli){
    & $cli.Source plugin remove codex-dashboard@codex-dashboard-local
    & $cli.Source plugin marketplace remove codex-dashboard-local
}
if((Test-Path -LiteralPath "$dest\location.txt") -and (Test-Path -LiteralPath "$dest\codex\bridge.mjs")){
    Remove-Item -LiteralPath $dest -Recurse -Force
}
Write-Host 'Dashboard removed. User data and pricing preferences were retained.'
