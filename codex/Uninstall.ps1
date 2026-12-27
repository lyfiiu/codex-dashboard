$ErrorActionPreference='Stop'
$dest=Join-Path $env:LOCALAPPDATA 'Programs\CodexAntigrative'
$start=Join-Path $dest 'codex\Start.ps1'
if(Test-Path -LiteralPath $start){
  & "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File $start -Stop
  if($LASTEXITCODE -ne 0){throw 'Could not stop Dashboard'}
}
$link=Join-Path ([Environment]::GetFolderPath('Desktop')) 'Codex Dashboard.lnk'
if(Test-Path -LiteralPath $link){
  $shortcut=(New-Object -ComObject WScript.Shell).CreateShortcut($link)
  if($shortcut.Arguments.Contains($start)){Remove-Item -LiteralPath $link}
}
if((Test-Path -LiteralPath $dest) -and (Resolve-Path -LiteralPath $dest).Path -eq "$env:LOCALAPPDATA\Programs\CodexAntigrative"){
  if((Get-Item -LiteralPath $dest).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Unexpected junction'}
  if((Test-Path -LiteralPath "$dest\codex\widget.cjs") -and (Test-Path -LiteralPath $start)){
    Remove-Item -LiteralPath $dest -Recurse -Force
  }
}
Write-Host 'Dashboard removed. Quit the app fully to close the debugging port.'
