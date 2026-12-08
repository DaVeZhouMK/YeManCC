[CmdletBinding()]
param([string]$RecoveryScript='',[string]$OutputDirectory='')
$ErrorActionPreference='Stop'
if(!$RecoveryScript){$RecoveryScript=Join-Path $PSScriptRoot '../PowerControl/YeManHWiNFO.ps1'}
$RecoveryScript=(Resolve-Path -LiteralPath $RecoveryScript -ErrorAction Stop).ProviderPath
$toolsDirectory=$PSScriptRoot
. (Join-Path $toolsDirectory 'fixture_workspace_scope.ps1')
Invoke-YmccWorkspaceFixture -Prefix 'hwinfo-child-wait' -OutputDirectory $OutputDirectory -ToolsDirectory $toolsDirectory -Action {
param($OutputDirectory)
$initialSHA=(Get-FileHash -LiteralPath $RecoveryScript -Algorithm SHA256).Hash
$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile([IO.Path]::GetFullPath($RecoveryScript),[ref]$tokens,[ref]$errors)
if($errors.Count){throw 'Production script parse failure'}
foreach($name in @('Fail','Wait-HWiNFORecoveryChild','Invoke-HWiNFORecoveryEntry')){$fn=$ast.Find({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name},$false);if(!$fn){throw ('Production function missing: '+$name)};. ([scriptblock]::Create($fn.Extent.Text))}
$checks=New-Object Collections.ArrayList
function Check([string]$Name,[bool]$Value){if(!$Value){throw $Name};[void]$checks.Add($Name)}
function Make-Child($Code=0,[bool]$Completes=$true,[bool]$HandleOK=$true,[bool]$ThrowWait=$false){
 $p=[pscustomobject]@{ExitCode=$Code;Completes=$Completes;HandleOK=$HandleOK;ThrowWait=$ThrowWait;Events=(New-Object Collections.ArrayList);Disposed=$false}
 $p|Add-Member ScriptProperty Handle {[void]$this.Events.Add('handle');if($this.HandleOK){return [IntPtr]1234};return [IntPtr]::Zero}
 $p|Add-Member ScriptMethod WaitForExit {param([int]$milliseconds)[void]$this.Events.Add('wait');if($milliseconds -ne 60000){throw 'wait is not bounded'};if($this.Events[0] -ne 'handle'){throw 'handle not captured first'};if($this.ThrowWait){throw 'inert process wait failure'};return $this.Completes}
 $p|Add-Member ScriptMethod Dispose {[void]$this.Events.Add('dispose');$this.Disposed=$true}
 return $p
}
function Failure-Code($p){try{[void](Wait-HWiNFORecoveryChild $p);return 0}catch{return $_.Exception.Data['HWiNFOExitCode']}}
foreach($code in @(0,1,4,5,7,11,12,13,14,15,16,-1)){$p=Make-Child $code;$actual=Wait-HWiNFORecoveryChild $p;Check ('exact completed child preserves exit code '+$code) ($actual -eq $code);Check ('child handle closes for code '+$code) ($p.Disposed -and ($p.Events -join ',') -eq 'handle,wait,dispose')}
$p=Make-Child 0 $false;Check 'timeout is explicit code 15 rather than false success' ((Failure-Code $p) -eq 15 -and $p.Disposed)
$p=Make-Child 0 $true $false;Check 'missing exact handle is code 15 and closes returned wrapper' ((Failure-Code $p) -eq 15 -and $p.Disposed -and !$p.Events.Contains('wait'))
$p=Make-Child $null;Check 'unknown exit code never becomes successful exit zero' ((Failure-Code $p) -eq 15 -and $p.Disposed)
$p=Make-Child '0';Check 'untyped string exit code remains unconfirmed' ((Failure-Code $p) -eq 15 -and $p.Disposed)
$p=Make-Child 0 $true $true $true;Check 'OS wait failure is code 15 and closes only wrapper' ((Failure-Code $p) -eq 15 -and $p.Disposed)
Check 'missing returned child stays unconfirmed' ((Failure-Code $null) -eq 15)
# Actual outer handoff; mock only access failure and process creation.
$script:Mode='restart';$script:Elevated=$false;$script:SensorIntervalMs=0;$script:ExecutablePath='';$script:nextChild=$null;$script:verb='';$script:treeWait=$null
function Invoke-HWiNFORecovery{Fail 4 'inert stop access denied' -NeedsElevation}
function Start-Process{[CmdletBinding()]param($FilePath,$Verb,$ArgumentList,$WorkingDirectory,$WindowStyle,[switch]$Wait,[switch]$PassThru)$script:verb=$Verb;$script:treeWait=[bool]$Wait;return $script:nextChild}
$script:nextChild=Make-Child 0;Check 'actual outer UAC entry returns exact child success' ((Invoke-HWiNFORecoveryEntry) -eq 0 -and $verb -eq 'RunAs' -and !$treeWait)
$script:nextChild=Make-Child 14;Check 'actual outer UAC entry propagates exact nonzero result' ((Invoke-HWiNFORecoveryEntry) -eq 14)
$script:nextChild=Make-Child 16;Check 'actual outer UAC entry preserves unconfirmed sensor receipt code 16' ((Invoke-HWiNFORecoveryEntry) -eq 16)
$script:nextChild=Make-Child $null;Check 'actual outer entry exposes missing receipt as code 15' ((Invoke-HWiNFORecoveryEntry) -eq 15)
$script:nextChild=Make-Child 0 $false;Check 'actual outer entry exposes child timeout as code 15' ((Invoke-HWiNFORecoveryEntry) -eq 15)
# The parent exits independently. Its inert descendant self-retires on our
# private stop file or at its own deadline; no PID-based termination is used.
$caseDirectory=Join-Path $OutputDirectory 'inert child space'
[void](New-Item -ItemType Directory -Path $caseDirectory)
$idPath=Join-Path $caseDirectory 'descendant.pid'
$descScript=Join-Path $caseDirectory 'Idle Descendant.ps1'
$parentScript=Join-Path $caseDirectory 'Recovery Parent.ps1'
$stopPath=Join-Path $caseDirectory 'stop'
$descendant=$null
try {
    $childSource=@"
`$watch=[Diagnostics.Stopwatch]::StartNew()
`$stop=Join-Path `$PSScriptRoot 'stop'
while (`$watch.ElapsedMilliseconds -lt 20000 -and ![IO.File]::Exists(`$stop)) { Start-Sleep -Milliseconds 100 }
if (![IO.File]::Exists(`$stop)) { exit 17 }
exit 0
"@
    [IO.File]::WriteAllText($descScript,$childSource,[Text.UTF8Encoding]::new($false))
    Copy-Item -LiteralPath (Join-Path $toolsDirectory 'fixtures/hwinfo_inert_recovery_parent.ps1') -Destination $parentScript
    $windowsPowerShell=Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $parentStart=[DateTime]::UtcNow
    $p=Microsoft.PowerShell.Management\Start-Process -FilePath $windowsPowerShell -ArgumentList @('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',('"'+$parentScript+'"'),'-ChildScript',('"'+$descScript+'"'),'-IdPath',('"'+$idPath+'"')) -WindowStyle Hidden -PassThru
    $result=Wait-HWiNFORecoveryChild $p
    if ([IO.File]::Exists($idPath)) {
        $childId=[int][IO.File]::ReadAllText($idPath)
        $descendant=Get-Process -Id $childId -ErrorAction Stop
    }
    Check 'actual parent returns its own exit code despite live descendant' ($result -eq 7 -and $null -ne $descendant)
    $handle=$descendant.Handle
    Check 'bounded wait leaves the intended inert descendant alive' (!$descendant.HasExited -and $descendant.Path -ieq $windowsPowerShell -and $descendant.StartTime.ToUniversalTime() -ge $parentStart)
    $real=@{parentExitCode=$result;descendantId=$childId;descendantAliveWhenParentWaitReturned=$true;noHwinfoOrUacInThisProcessFixture=$true}
} finally {
    try {
        [IO.File]::WriteAllText($stopPath,'stop')
        if ($descendant) {
            try {
                if (!$descendant.WaitForExit(5000)) { throw 'Inert descendant did not acknowledge stop; independent deadline remains' }
                if ($descendant.ExitCode -ne 0) { throw 'Inert descendant did not exit cooperatively' }
            } finally { $descendant.Dispose() }
        }
    } finally { Remove-YmccFixtureScratch $caseDirectory }
}
Check 'inert descendant exits cooperatively and the process fixture directory is removed' (![IO.Directory]::Exists($caseDirectory))
$finalSHA=(Get-FileHash -LiteralPath $RecoveryScript -Algorithm SHA256).Hash
if ($finalSHA -cne $initialSHA) { throw 'HWiNFO recovery source changed during the fixture' }
$r=@{ok=$true;checks=$checks.Count;cases=@($checks.ToArray());realProcessFixture=$real;actualProductionWaitAndOuterEntry=$true;realHardwareOrHwinfoChanged=$false;cpuTimingOrPercentageMeasured=$false;helperSha256=$finalSHA}
[IO.File]::WriteAllText((Join-Path $OutputDirectory 'CHILD-WAIT-RESULT.json'),($r|ConvertTo-Json -Depth 15),[Text.UTF8Encoding]::new($false))
Write-Output ('HWINFO_CHILD_WAIT_PASS '+$checks.Count+' checks; actual production wait/outer entry and inert real process tree')
}
