param([string]$ChildScript,[string]$IdPath)
$p=Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -ArgumentList @('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',('"'+$ChildScript+'"')) -WindowStyle Hidden -PassThru
[IO.File]::WriteAllText($IdPath,([string]$p.Id))
exit 7
