param([switch]$Stop)
$ErrorActionPreference='Stop'
$exe=Join-Path $PSScriptRoot 'bin\CodexDashboard.exe'
if($Stop){
    if(Test-Path -LiteralPath $exe){
        Start-Process -FilePath $exe -ArgumentList '--stop' -Wait -WindowStyle Hidden
        for($i=0;$i -lt 25;$i++){
            if(!(Get-Process CodexDashboard -ErrorAction SilentlyContinue | Where-Object {$_.Path -eq $exe})){exit 0}
            Start-Sleep -Milliseconds 200
        }
        throw 'Codex Dashboard did not stop.'
    }
    exit 0
}
$location=Join-Path (Split-Path $PSScriptRoot) 'location.txt'
$plugin=(Get-Content -LiteralPath $location -Encoding UTF8 -Raw).Trim()
$node=(Get-Command node.exe -CommandType Application|Select-Object -First 1).Source
if(!(Test-Path -LiteralPath (Join-Path $plugin 'bridge.mjs'))){exit 0}
Start-Process -FilePath $exe -ArgumentList ('"'+$node+'" "'+$plugin+'"') -WindowStyle Hidden
