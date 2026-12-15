[CmdletBinding()]
param([Parameter(Mandatory)][string]$OutputRoot,[switch]$PrepareRelaunch)
$ErrorActionPreference='Stop'
$project=Split-Path -Parent $PSScriptRoot
$run=Join-Path ([IO.Path]::GetFullPath($OutputRoot)) ([guid]::NewGuid().ToString('N'))
$null=New-Item -ItemType Directory -Path $run
$main=Join-Path $project 'native/main.cpp'
$source=[IO.File]::ReadAllText($main)
$begin=$source.IndexOf('static constexpr UINT_PTR UPDATE_HANDSHAKE_TIMER_ID =')
$end=$source.IndexOf('static std::string sgReadFile(', $begin)
if ($begin -lt 0 -or $end -le $begin) { throw 'Missing native handshake implementation' }
$reveal=$source.LastIndexOf('static void finalizeWebViewRenderReady(')
$ready=$source.Substring($reveal,$source.IndexOf('static void probeWebViewRenderState(',$reveal)-$reveal)
if ($ready.IndexOf('signalUpdateHandshake();') -le $ready.IndexOf('reconcileRuntimeWebViewReveal();') -or
    $ready.LastIndexOf('signalUpdateHandshake();') -le $ready.IndexOf('closeSplash();')) { throw 'Handshake must follow runtime or initial reveal' }
$include=Join-Path $run 'handshake.inc'
[IO.File]::WriteAllText($include,$source.Substring($begin,$end-$begin),[Text.UTF8Encoding]::new($false))
$fixture=Join-Path $PSScriptRoot 'updater_running_process_fixture.cpp'
$exe=Join-Path $run 'updater-pump.exe'
$oldExe=Join-Path $run 'outgoing-window.exe'
$oldBuild=if($PrepareRelaunch){
    'cl /nologo /std:c++20 /EHsc /utf-8 /DUNICODE /D_UNICODE /DYMCC_RECOVERY_PARENT_TEST "'+$fixture+'" /Fe:"'+$oldExe+'" /link /SUBSYSTEM:WINDOWS user32.lib shell32.lib'
}else{''}
$vcvars=Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat'
$compile=Join-Path $run 'build.cmd'
$setup=if (Get-Command cl.exe -ErrorAction SilentlyContinue) { '' } else { 'call "'+$vcvars+'" >nul || exit /b 1' }
[IO.File]::WriteAllText($compile,@"
@echo off
$setup
cl /nologo /std:c++20 /EHsc /utf-8 /DUNICODE /D_UNICODE /DYMCC_HANDSHAKE_TEST /I"$project\deps\json" /I"$run" "$fixture" /Fe:"$exe" /link /SUBSYSTEM:WINDOWS user32.lib shell32.lib
if errorlevel 1 exit /b 1
$oldBuild
"@,[Text.Encoding]::Default)
Push-Location $run
try {
    & $compile | Out-Host
    if ($LASTEXITCODE -ne 0) { throw 'Win32 fixture compile failed' }
} finally { Pop-Location }
if ($PrepareRelaunch) {
    [pscustomobject]@{root=$run;outgoing=$oldExe;incoming=$exe}
    return
}

$tokens=$null
$errors=$null
$module=Join-Path $project 'native/module_package_maintenance.ps1'
$ast=[Management.Automation.Language.Parser]::ParseFile($module,[ref]$tokens,[ref]$errors)
if ($errors.Count) { throw $errors[0] }
foreach ($name in 'Initialize-YmccUpdaterProcessIdentity','Get-YmccUpdaterProcessIdentity','Stop-YmccUpdaterParent','Confirm-YmccRollbackChildExit') {
    $defs=@($ast.FindAll({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -ceq $name},$true))
    if ($defs.Count -ne 1) { throw "Missing or ambiguous function $name" }
    . ([scriptblock]::Create($defs[0].Extent.Text))
}
$rows=foreach ($mode in 'late-hung','normal','slow','stale','navigate','exit','retry','blocked','hung') {
    $marker=Join-Path $run "$mode-handshake.json"
    $initial=Join-Path $run "$mode-ready.json"
    $nonce=[guid]::NewGuid().ToString('N')
    $arguments=@('--scenario',$mode,'--fixture-ready',('"'+$initial+'"'),'--update-handshake',('"'+$marker+'"'),'--update-handshake-token',$nonce)
    if ($mode -eq 'hung') { $arguments+='hung' }
    $watch=[Diagnostics.Stopwatch]::StartNew()
    $child=Start-Process -FilePath $exe -ArgumentList $arguments -WorkingDirectory $run -WindowStyle Hidden -PassThru
    try {
        while (!(Test-Path -LiteralPath $initial) -and $watch.ElapsedMilliseconds -lt 5000 -and !$child.HasExited) { Start-Sleep -Milliseconds 25 }
        $identity=Get-Content -LiteralPath $initial -Raw | ConvertFrom-Json
        if ($identity.pid -ne $child.Id) { throw "$mode fixture identity mismatch" }
        $stopped=$false
        if ($mode -in 'hung','late-hung') {
            if ($mode -eq 'late-hung') {
                while (!(Test-Path -LiteralPath "$initial.tick") -and $watch.ElapsedMilliseconds -lt 5000 -and !$child.HasExited) { Start-Sleep -Milliseconds 25 }
                if (!(Test-Path -LiteralPath "$initial.tick")) { throw 'Late stall did not reach the first UI tick' }
            }
            if ($child.WaitForExit(700) -or (Test-Path -LiteralPath $marker)) { throw 'Hung UI acknowledged startup' }
            $rejected=$false
            try { $null=Stop-YmccUpdaterParent $child.Id $exe '0' 0 1000 }
            catch { $rejected=$_.Exception.Message -ceq 'UPDATE_PARENT_IDENTITY_CHANGED' }
            if (!$rejected -or $child.HasExited) { throw 'Lost identity guard on rollback' }
            Confirm-YmccRollbackChildExit $child $exe 5000
            $stopped=$child.WaitForExit(0)
            if (!$stopped) { throw 'Hung child is not terminal' }
        } elseif (!$child.WaitForExit(6000) -or $child.ExitCode -ne 0) {
            throw "$mode fixture failed: $($child.ExitCode)"
        }
        $published=Test-Path -LiteralPath $marker -PathType Leaf
        if ($published -ne ($mode -in 'normal','slow','retry')) { throw "Unexpected handshake: $mode" }
        if ($published) {
            $record=Get-Content -LiteralPath $marker -Raw | ConvertFrom-Json
            if ($record.phase -cne 'started' -or $record.pid -ne $child.Id -or $record.token -cne $nonce) { throw 'Handshake identity mismatch' }
        }
        [pscustomobject]@{mode=$mode;published=$published;pid=$child.Id;stoppedByRollback=$stopped;elapsedMs=$watch.ElapsedMilliseconds}
    } finally {
        if (!$child.HasExited) { $child.Kill(); $null=$child.WaitForExit(5000) }
        $child.Dispose()
    }
}
$rows | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $run 'result.json') -Encoding utf8
$rows
"UPDATER_HANDSHAKE_PUMP_OK $run"
