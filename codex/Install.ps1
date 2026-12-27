param([switch]$NoStart)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot
$dest=Join-Path $env:LOCALAPPDATA 'Programs\CodexAntigrative'
$parts=@('codex','README.md','LICENSE')
$node=(Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
& $node -e "const [a,b]=process.versions.node.split('.').map(Number);if(a<22||a===22&&b<15) process.exit(1)"
if($LASTEXITCODE -ne 0){throw 'Requires Node 22.15+'}
if(!(Get-AppxPackage -Name OpenAI.Codex)){throw 'Requires Microsoft Store OpenAI.Codex'}
$ps="$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
$start=Join-Path $dest 'codex\Start.ps1'
if(Test-Path -LiteralPath $start){
    & $ps -NoProfile -ExecutionPolicy Bypass -File $start -Stop
    if($LASTEXITCODE -ne 0){throw 'Could not stop previous instance'}
}
foreach($part in $parts){
    $source=Join-Path $root $part
    $target=Join-Path $dest $part
    $folder=Split-Path $target
    [void](New-Item -ItemType Directory -Force -Path $folder)
    if($source -ne $target){Copy-Item -LiteralPath $source -Destination $folder -Recurse -Force}
}
$linkPath=Join-Path ([Environment]::GetFolderPath('Desktop')) 'Codex Dashboard.lnk'
$shell=New-Object -ComObject WScript.Shell
$link=$shell.CreateShortcut($linkPath)
$link.TargetPath=$ps
$link.WorkingDirectory=$dest
$link.Arguments='-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "'+$start+'"'
$link.Description='Codex Dashboard'
$link.IconLocation="$env:SystemRoot\System32\imageres.dll,109"
$link.Save()
Write-Host "Installed: $linkPath"
if(!$NoStart){Start-Process -FilePath $ps -WindowStyle Hidden -ArgumentList $link.Arguments}
