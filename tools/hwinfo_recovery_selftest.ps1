[CmdletBinding()]
param([string]$RecoveryScript, [switch]$ConfigurationOnly, [string]$CaseFilter="*", [string]$EvidenceDir="", [switch]$KeepEvidence)

$ErrorActionPreference = 'Stop'
$workspace = 'G:\YeManCC-Work'
$toolsDirectory = Join-Path $workspace 'Mainline\YeManCC-source\YeManCC\tools'
if (-not $RecoveryScript) { $RecoveryScript = Join-Path $toolsDirectory '..\PowerControl\YeManHWiNFO.ps1' }
$RecoveryScript = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($RecoveryScript)
if ($EvidenceDir) { $EvidenceDir = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($EvidenceDir) }
. (Join-Path $toolsDirectory 'fixture_workspace_scope.ps1')

$runCases = {
param($fixtureScratch)
$script:tempRoot = $fixtureScratch
$tokens = $null
$parseErrors = $null
$ast = [Management.Automation.Language.Parser]::ParseFile($RecoveryScript, [ref]$tokens, [ref]$parseErrors)
if ($parseErrors.Count) { throw ($parseErrors | Out-String) }
# Execute actual production functions, not a parallel model of the transaction.
# Exclude the script's exit statement and mock only OS process/UAC boundaries.
$definitions = @($ast.FindAll({ param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst] }, $false) | ForEach-Object { $_.Extent.Text })
# A real file preserves PSCommandPath/PSScriptRoot inside the extracted functions,
# and its space-containing path exercises the UAC argument quoting at runtime.
$libraryPath = Join-Path $tempRoot 'Production Recovery Functions.ps1'
# Only this OS boundary is substituted; production registry read/write logic runs unchanged.
$registryCall='[Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::CurrentUser, [Microsoft.Win32.RegistryView]::Registry64)'
$libraryText=($definitions -join "`r`n").Replace($registryCall,'(Open-HWiNFOTestSensorBaseKey)')
[IO.File]::WriteAllText($libraryPath, $libraryText)
$script:caseResults=New-Object Collections.ArrayList
$script:failures=0
. $libraryPath
$script:ProductionHash = ${function:Get-HWiNFOConfigHash}
$script:SharedMemorySource = ($ast.Find({ param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Test-HWiNFOSharedMemory' }, $false)).Body.Extent.Text
$script:installRoot = Join-Path $tempRoot 'Program Files\HWiNFO64'
New-Item -ItemType Directory -Path (Join-Path $installRoot 'YeMan') -Force | Out-Null
$script:exePath = Join-Path $installRoot 'HWiNFO64.exe'
$script:srcPath = Join-Path $installRoot 'YeMan\HWiNFO64.INI'
$script:dstPath = Join-Path $installRoot 'HWiNFO64.INI'
[IO.File]::WriteAllText($exePath, 'mock executable - never run')

function Assert([bool]$condition, [string]$message) {
    if (-not $condition) { throw $message }
}
function Assert-Order([string[]]$expected) {
    $cursor = -1
    foreach ($event in $expected) {
        $next = -1
        for ($i = $cursor + 1; $i -lt $script:state.Events.Count; $i++) {
            if ($script:state.Events[$i] -eq $event) { $next = $i; break }
        }
        Assert ($next -gt $cursor) ("Missing/out-of-order '{0}': {1}" -f $event, ($script:state.Events -join ', '))
        $cursor = $next
    }
}
function New-TestProcess([int]$id) {
    $process = [pscustomobject]@{ Id = $id; Path = $script:exePath; ProcessorAffinity = [IntPtr]::Zero }
    $process | Add-Member -MemberType ScriptProperty -Name HasExited -Value { return -not $script:state.Running.Contains($this) }
    $process | Add-Member -MemberType ScriptMethod -Name WaitForExit -Value {
        param($milliseconds)
        [void]$script:state.Events.Add('exit-confirmed')
        if (-not $script:state.WaitResult) { return $false }
        [void]$script:state.Running.Remove($this)
        return $true
    }
    return $process
}
function Reset-Test([bool]$running = $true, [bool]$healthy = $false) {
    if($EvidenceDir){
        $script:installRoot=Join-Path $tempRoot ('case-'+[guid]::NewGuid().ToString('N'))
        [IO.Directory]::CreateDirectory((Join-Path $installRoot 'YeMan'))|Out-Null
        $script:exePath=Join-Path $installRoot 'HWiNFO64.exe';$script:srcPath=Join-Path $installRoot 'YeMan/HWiNFO64.INI';$script:dstPath=Join-Path $installRoot 'HWiNFO64.INI'
        [IO.File]::WriteAllText($exePath,'mock executable - never run')
    }
    $script:RepairInvalidConfig=$false
    $script:Mode = 'restart'
    $script:Elevated = $false
    $script:SensorIntervalMs = 0
    $script:ExecutablePath = ''
    $script:state = @{
        Events = (New-Object Collections.ArrayList)
        Running = (New-Object Collections.ArrayList)
        Healthy = $healthy; HealthyAfterStart = $true; HealthDelay = 0; HealthPolls = 0
        WaitResult = $true; StopDenied = $false; CopyDenied = $false
        CopyFailures = 0; CorruptCopies = 0; CopyCount = 0; LaunchCount = 0
        Held = $false; LockAvailable = $true; ExitOnStart = $false
        ElevatedCount = 0; CancelUac = $false; ChildExitCode = $null; SpawnOnCopyFailure = $false
        ExeMissing = $false; ProcessEnumerationsAfterLaunch = 0
        AfterConfigCopy=$null; SensorImageVerified=$false; SensorValues=@{}; SensorWrites=0; SensorOpens=0; FailAfterSensorDisable=$false; FailSensorRollback=$false
    }
    [IO.File]::WriteAllText($srcPath, "[Settings]`r`nSharedMemorySupport=1`r`n")
    [IO.File]::WriteAllText($dstPath, "[Settings]`r`nSharedMemorySupport=0`r`n")
    if ($running) { [void]$state.Running.Add((New-TestProcess 101)) }
}
function Resolve-HWiNFO {
    [void]$script:state.Events.Add('resolve')
    if (-not $script:state.ExeMissing) { return $script:exePath }
}
function Get-Process {
    [CmdletBinding()]
    param([string]$Name, [int]$Id)
    if ($script:state.LaunchCount -gt 0) { $script:state.ProcessEnumerationsAfterLaunch++ }
    if ($PSBoundParameters.ContainsKey('Id')) { return @($script:state.Running | Where-Object { $_.Id -eq $Id }) }
    return @($script:state.Running)
}
function Stop-Process {
    [CmdletBinding()]
    param($InputObject, [switch]$Force)
    [void]$script:state.Events.Add('stop')
    if ($script:state.StopDenied) { throw [UnauthorizedAccessException]::new('mock process access denied') }
    $script:state.Healthy = $false
    # Do not remove the process until WaitForExit: catch copy-before-exit bugs.
}
function Start-Sleep {
    param([int]$Milliseconds)
    [void]$script:state.Events.Add('sleep-' + $Milliseconds)
}
function Test-HWiNFOSharedMemory {
    param([int]$ExpectedIntervalMs = 0, [ref]$ProducerProof)
    if ($null -ne $ProducerProof) { $ProducerProof.Value = $null }
    if ($script:state.LaunchCount -gt 0) {
        $script:state.HealthPolls++
        $healthy = $script:state.HealthyAfterStart -and ($script:state.HealthPolls -gt $script:state.HealthDelay)
        if ($healthy -and $null -ne $ProducerProof) {
            $ProducerProof.Value = [pscustomobject]@{ PollTime = $script:state.HealthPolls; Layout = 'fixture-layout' }
        }
        return $healthy
    }
    return $script:state.Healthy
}
function Get-HWiNFOConfigHash([string]$path) {
    if ($path -eq $script:dstPath) { [void]$script:state.Events.Add('verify') }
    $hash = & $script:ProductionHash $path
    if ($path -eq $script:dstPath) { $script:state.VerifiedHash = $hash }
    return $hash
}
function Copy-Item {
    [CmdletBinding()]
    param([string]$LiteralPath, [string]$Destination, [switch]$Force)
    Assert ($script:state.Running.Count -eq 0) 'INI overwrite attempted while HWiNFO is running'
    Assert $script:state.Held 'INI copy attempted outside transaction mutex'
    [void]$script:state.Events.Add('copy')
    $script:state.CopyCount++
    if ($script:state.CopyDenied) { throw [UnauthorizedAccessException]::new('mock INI access denied') }
    if ($script:state.CopyFailures -gt 0) {
        $script:state.CopyFailures--
        if ($script:state.SpawnOnCopyFailure) { [void]$script:state.Running.Add((New-TestProcess 150)) }
        throw [IO.IOException]::new('mock temporary file lock')
    }
    Microsoft.PowerShell.Management\Copy-Item -LiteralPath $LiteralPath -Destination $Destination -Force
    if ($script:state.CorruptCopies -gt 0) {
        $script:state.CorruptCopies--
        [IO.File]::WriteAllText($Destination, 'mock incomplete copy')
    }
    if($script:state.AfterConfigCopy){& $script:state.AfterConfigCopy $Destination}
}
function New-Object {
    [CmdletBinding()]
    param([string]$TypeName, [object[]]$ArgumentList)
    if ($TypeName -eq 'System.Threading.Mutex') {
        [void]$script:state.Events.Add('mutex-create')
        $mutex = [pscustomobject]@{}
        $mutex | Add-Member -MemberType ScriptMethod -Name WaitOne -Value {
            param($milliseconds)
            [void]$script:state.Events.Add('lock-' + $milliseconds)
            if (-not $script:state.LockAvailable -or $script:state.Held) { return $false }
            $script:state.Held = $true
            return $true
        }
        $mutex | Add-Member -MemberType ScriptMethod -Name ReleaseMutex -Value {
            Assert $script:state.Held 'Mutex released without ownership'
            $script:state.Held = $false
            [void]$script:state.Events.Add('unlock')
        }
        $mutex | Add-Member -MemberType ScriptMethod -Name Dispose -Value { [void]$script:state.Events.Add('mutex-dispose') }
        return $mutex
    }
    if ($PSBoundParameters.ContainsKey('ArgumentList')) {
        return ,(Microsoft.PowerShell.Utility\New-Object -TypeName $TypeName -ArgumentList $ArgumentList)
    }
    return ,(Microsoft.PowerShell.Utility\New-Object -TypeName $TypeName)
}
function New-TestElevatedChild([int]$Code) {
    $child = [pscustomobject]@{ ExitCode = $Code }
    $child | Add-Member ScriptProperty Handle {
        [void]$script:state.Events.Add('elevated-handle')
        return [IntPtr]1234
    }
    $child | Add-Member ScriptMethod WaitForExit {
        param([int]$milliseconds)
        Assert ($milliseconds -eq 60000) 'Elevated child wait is not bounded'
        Assert ($script:state.Events.Contains('elevated-handle')) 'Exact child handle was not bound before waiting'
        [void]$script:state.Events.Add('elevated-wait')
        return $true
    }
    $child | Add-Member ScriptMethod Dispose { [void]$script:state.Events.Add('elevated-dispose') }
    return $child
}
function Start-Process {
    [CmdletBinding()]
    param([string]$FilePath, [string]$WorkingDirectory, [string]$WindowStyle, [string]$Verb,
          [string]$ArgumentList, [switch]$PassThru, [switch]$Wait)
    if ($Verb -eq 'RunAs') {
        Assert (-not $script:state.Held) 'Parent held recovery mutex while waiting for elevated child'
        Assert ($WindowStyle -eq 'Hidden') 'Elevated helper must remain hidden'
        if ($ast.Extent.Text.Contains('function Wait-HWiNFORecoveryChild')) {
            Assert (-not $Wait) 'Recovery must await its exact child, not the long-lived hardware process tree'
        } else { Assert ([bool]$Wait) 'Frozen legacy entry no longer exercises its original tree-wait boundary' }
        Assert ($ArgumentList -match '-File "[^"]+" -Mode restart -Elevated(?: -SensorIntervalMs \d+)?(?: -ExecutablePath "[^"]+")?(?: -RepairInvalidConfig)?$') 'Elevated script path is not quoted/full transaction is not restarted'
        $script:state.ElevationArguments = $ArgumentList
        [void]$script:state.Events.Add('elevate')
        $script:state.ElevatedCount++
        if ($script:state.CancelUac) { throw [ComponentModel.Win32Exception]::new(1223) }
        if ($null -ne $script:state.ChildExitCode) { return (New-TestElevatedChild $script:state.ChildExitCode) }
        $oldMode = $script:Mode
        $script:Mode = 'restart'
        $script:Elevated = $true
        $script:state.StopDenied = $false
        $script:state.CopyDenied = $false
        try { $rc = Invoke-HWiNFORecoveryEntry }
        finally { $script:Elevated = $false; $script:Mode = $oldMode }
        return (New-TestElevatedChild $rc)
    }
    Assert $script:state.Held 'HWiNFO launched outside transaction mutex'
    Assert ($script:state.Running.Count -eq 0) 'Launched a duplicate HWiNFO process'
    Assert ($script:state.Events.Contains('verify')) 'Launch preceded verification'
    Assert ((& $script:ProductionHash $script:dstPath) -eq $script:state.VerifiedHash) 'Launched changed/unverified configuration'
    Assert ($FilePath -eq $script:exePath -and $WorkingDirectory -eq $script:installRoot) 'Wrong executable or working directory'
    Assert (-not $ArgumentList) 'HWiNFO invocation added command-line switches'
    [void]$script:state.Events.Add('launch')
    $script:state.LaunchCount++
    $process = New-TestProcess (200 + $script:state.LaunchCount)
    if (-not $script:state.ExitOnStart) { [void]$script:state.Running.Add($process) }
    return $process
}


# Original consumer fake registry/process/image ports; no HKCU or native HWiNFO access.
function Test-HWiNFOSensorBudgetImage([string]$Executable){return [bool]$script:state.SensorImageVerified}
function New-TestSensorKey([string]$Group){
    $key=[pscustomobject]@{Group=$Group}
    $key|Add-Member ScriptMethod GetValue {param($name,$missing,$options) if($script:state.SensorValues[$this.Group].Exists){return $script:state.SensorValues[$this.Group].Value};return $missing}
    $key|Add-Member ScriptMethod GetValueKind {param($name) return [Microsoft.Win32.RegistryValueKind]::DWord}
    $key|Add-Member ScriptMethod SetValue {param($name,$value,$kind)
        Assert ($script:state.Running.Count -eq 0) 'sensor write while fake producer is live'
        $script:state.SensorWrites++
        if($script:state.FailSensorRollback -and $value -ne 0){throw [IO.IOException]::new('fake rollback unavailable')}
        $script:state.SensorValues[$this.Group]=[pscustomobject]@{Exists=$true;Value=[int]$value}
        if($script:state.FailAfterSensorDisable -and $value -eq 0){$script:state.FailAfterSensorDisable=$false;throw [IO.IOException]::new('fake disable acknowledgement lost')}
    }
    $key|Add-Member ScriptMethod DeleteValue {param($name,$ignore)
        Assert ($script:state.Running.Count -eq 0) 'sensor delete while fake producer is live'
        $script:state.SensorWrites++;$script:state.SensorValues[$this.Group]=[pscustomobject]@{Exists=$false;Value=0}
    }
    $key|Add-Member ScriptMethod Dispose {}
    return $key
}
function Open-HWiNFOTestSensorBaseKey {
    $script:state.SensorOpens++;$base=[pscustomobject]@{}
    $base|Add-Member ScriptMethod OpenSubKey {param($path,$write)
        $group=$path.Substring($path.LastIndexOf('\')+1)
        Assert ($group -cmatch '^(F000(0101|0302)_([0-9]|[12][0-9]|3[01])|F00F5000_0)$') 'unexpected fake registry path'
        if(!$script:state.SensorValues.ContainsKey($group)){return $null};return (New-TestSensorKey $group)
    }
    $base|Add-Member ScriptMethod CreateSubKey {param($path)
        $group=$path.Substring($path.LastIndexOf('\')+1)
        Assert ($group -cmatch '^(F000(0101|0302)_([0-9]|[12][0-9]|3[01])|F00F5000_0)$') 'unexpected fake registry create'
        if(!$script:state.SensorValues.ContainsKey($group)){$script:state.SensorValues[$group]=[pscustomobject]@{Exists=$false;Value=0}}
        return (New-TestSensorKey $group)
    }
    $base|Add-Member ScriptMethod Dispose {}
    return $base
}
function Enable-TestSensorBudget {
    $script:state.SensorImageVerified=$true;$script:state.Running.Clear()
    foreach($family in @('F0000101','F0000302')){foreach($n in 0..31){$script:state.SensorValues[$family+'_'+$n]=[pscustomobject]@{Exists=$true;Value=1}}}
    $script:state.SensorValues['F00F5000_0']=[pscustomobject]@{Exists=$true;Value=1}
    [IO.File]::WriteAllText($script:dstPath,"[Settings]`r`nRememberPreferences=1`r`n")
}
function New-TestSensorReceipt([string]$Family='last',[string]$Phase=''){
    $values=@{};foreach($name in $script:state.SensorValues.Keys){
        if($Family -eq 'original' -and $name -cnotlike 'F0000101_*'){continue}
        if($Family -eq 'cstate-original' -and $name -cnotlike 'F0000302_*'){continue}
        if($Family -eq 'rtss-original' -and $name -cne 'F00F5000_0'){continue}
        $values[$name]=[pscustomobject]@{Exists=[bool]$script:state.SensorValues[$name].Exists;Value=$script:state.SensorValues[$name].Value}
    }
    $doc=[pscustomobject]@{schema=1;executableSha256='e4ce0c85c4288fa7e8eb12ebeece99efff4d81e0b13de53f091daabc81a3c9d3';values=$values}
    if($Phase){$doc|Add-Member NoteProperty phase $Phase}
    return $doc
}

$script:passed = 0
function Test-Case([string]$name, [scriptblock]$body) {
    if($name -notlike $CaseFilter){return}
    Reset-Test
    try {
        & $body
        Assert (-not $script:state.Held) 'Transaction left its mutex held'
        $script:passed++
        [void]$script:caseResults.Add([pscustomobject]@{name=$name;status='PASS';root=$script:installRoot;events=@($script:state.Events);sensorWrites=$script:state.SensorWrites})
        Write-Output ('PASS ' + $name)
    } catch {
        $script:failures++
        [void]$script:caseResults.Add([pscustomobject]@{name=$name;status='FAIL';error=$_.ToString();root=$script:installRoot;events=@($script:state.Events);sensorWrites=$script:state.SensorWrites})
        if(!$EvidenceDir){throw}
        Write-Output ('FAIL ' + $name + ': ' + $_.Exception.Message)
    } finally {
        if($EvidenceDir){[pscustomobject]@{cases=@($script:caseResults.ToArray());passed=$script:passed;failed=$script:failures;realProcessChanges=$false;realRegistryWrites=$false;realSharedMemory=$false}|ConvertTo-Json -Depth 12|Set-Content -LiteralPath (Join-Path $EvidenceDir 'cases.json') -Encoding UTF8}
    }
}

try {
    Test-Case 'healthy start does not overwrite a live INI' {
        $script:Mode = 'start'; $state.Healthy = $true
        Assert ((Invoke-HWiNFORecoveryEntry) -eq 0) 'Healthy start failed'
        Assert ($state.CopyCount -eq 0 -and $state.LaunchCount -eq 0 -and -not $state.Events.Contains('stop')) 'Healthy start mutated HWiNFO'
    }
    Test-Case 'running without shared memory: exit -> copy -> verify -> launch' {
        $script:Mode = 'start'
        Assert ((Invoke-HWiNFORecoveryEntry) -eq 0) 'Recovery failed'
        Assert-Order @('stop', 'exit-confirmed', 'copy', 'verify', 'launch', 'unlock')
        Assert ($state.CopyCount -eq 1 -and $state.LaunchCount -eq 1) 'Unexpected extra recovery'
    }
    Test-Case 'explicit restart restores configuration even when previously healthy' {
        $state.Healthy = $true
        Assert ((Invoke-HWiNFORecoveryEntry) -eq 0) 'Restart failed'
        Assert-Order @('stop', 'exit-confirmed', 'copy', 'verify', 'launch')
    }
    Test-Case 'cold start copies and verifies before launch' {
        Reset-Test $false; $script:Mode = 'start'
        Assert ((Invoke-HWiNFORecoveryEntry) -eq 0) 'Cold start failed'
        Assert-Order @('copy', 'verify', 'launch')
    }
    Test-Case 'unconfirmed process exit prevents copy and launch' {
        $state.WaitResult = $false
        Assert ((Invoke-HWiNFORecoveryEntry) -eq 4) 'Expected exit failure'
        Assert ($state.CopyCount -eq 0 -and $state.LaunchCount -eq 0) 'Exit failure still copied/launched'
    }
    Test-Case 'process access denied releases parent mutex before full elevated retry' {
        $state.StopDenied = $true
        Assert ((Invoke-HWiNFORecoveryEntry) -eq 0) 'Elevated stop retry failed'
        Assert-Order @('stop', 'unlock', 'mutex-dispose', 'elevate', 'lock-10000', 'stop', 'exit-confirmed', 'copy', 'verify', 'launch')
    }
    Test-Case 'INI access denied releases parent mutex before full elevated retry' {
        $state.CopyDenied = $true
        Assert ((Invoke-HWiNFORecoveryEntry) -eq 0) 'Elevated copy retry failed'
        Assert-Order @('exit-confirmed', 'copy', 'unlock', 'mutex-dispose', 'elevate', 'lock-10000', 'copy', 'verify', 'launch')
        Assert ($state.ElevatedCount -eq 1) 'Elevation did not happen exactly once'
    }
    Test-Case 'already elevated copy failure does not recursively elevate' {
        $script:Elevated = $true; $state.CopyDenied = $true
        Assert ((Invoke-HWiNFORecoveryEntry) -eq 5) 'Expected copy failure'
        Assert ($state.ElevatedCount -eq 0 -and $state.LaunchCount -eq 0) 'Recursive elevation/launch'
    }
    Test-Case 'already elevated stop failure does not recursively elevate' {
        $script:Elevated = $true; $state.StopDenied = $true
        Assert ((Invoke-HWiNFORecoveryEntry) -eq 4) 'Expected stop failure'
        Assert ($state.ElevatedCount -eq 0 -and $state.CopyCount -eq 0) 'Recursive elevation/copy'
    }
    Test-Case 'temporary INI file lock retries while process remains stopped' {
        $state.CopyFailures = 2
        Assert ((Invoke-HWiNFORecoveryEntry) -eq 0) 'File lock retry failed'
        Assert ($state.CopyCount -eq 3 -and $state.LaunchCount -eq 1) 'Incorrect retry count'
        Assert-Order @('exit-confirmed', 'copy', 'sleep-200', 'copy', 'sleep-200', 'copy', 'verify', 'launch')
    }
    Test-Case 'permanent INI file lock is bounded and never launches' {
        $state.CopyFailures = 10
        Assert ((Invoke-HWiNFORecoveryEntry) -eq 5) 'Expected bounded copy failure'
        Assert ($state.CopyCount -eq 5 -and $state.LaunchCount -eq 0 -and $state.ElevatedCount -eq 0) 'Copy retries unbounded/launched/elevated unnecessarily'
    }
    Test-Case 'incorrect copied bytes are retried and verified before launch' {
        $state.CorruptCopies = 2
        Assert ((Invoke-HWiNFORecoveryEntry) -eq 0) 'Verification retry failed'
        Assert ($state.CopyCount -eq 3 -and $state.LaunchCount -eq 1) 'Bad bytes were not retried'
    }
    Test-Case 'persistent incorrect bytes prevent launch' {
        $state.CorruptCopies = 10
        Assert ((Invoke-HWiNFORecoveryEntry) -eq 5) 'Expected verification failure'
        Assert ($state.CopyCount -eq 5 -and $state.LaunchCount -eq 0) 'Launched with wrong config'
    }
    Test-Case 'new live instance blocks subsequent copy retry' {
        $state.CopyFailures = 1; $state.SpawnOnCopyFailure = $true
        Assert ((Invoke-HWiNFORecoveryEntry) -eq 4) 'Expected new-process guard failure'
        Assert ($state.CopyCount -eq 1 -and $state.LaunchCount -eq 0) 'Copied over new live instance'
    }
    Test-Case 'process exiting during initialization is not reported healthy' {
        $state.ExitOnStart = $true
        Assert ((Invoke-HWiNFORecoveryEntry) -eq 6) 'Expected early process exit'
    }
    Test-Case 'missing shared memory times out; next retry repeats full transaction' {
        $state.HealthyAfterStart = $false
        Assert ((Invoke-HWiNFORecoveryEntry) -eq 7) 'Expected shared memory timeout'
        Assert ($state.HealthPolls -eq 30) 'Health wait changed unexpectedly'
        $state.HealthyAfterStart = $true
        Assert ((Invoke-HWiNFORecoveryEntry) -eq 0) 'Second recovery failed'
        Assert-Order @('launch', 'unlock', 'mutex-create', 'stop', 'exit-confirmed', 'copy', 'verify', 'launch')
        Assert ($state.LaunchCount -eq 2 -and $state.CopyCount -eq 2) 'Health retry skipped stop/copy'
    }
    Test-Case 'slow shared-memory initialization waits instead of restarting repeatedly' {
        $state.HealthDelay = 5
        Assert ((Invoke-HWiNFORecoveryEntry) -eq 0) 'Slow initialization failed'
        Assert ($state.HealthPolls -eq 7 -and $state.LaunchCount -eq 1) 'Initialization restarted prematurely'
    }
    Test-Case 'mutex contention is a no-op with code 11' {
        $state.LockAvailable = $false
        Assert ((Invoke-HWiNFORecoveryEntry) -eq 11) 'Expected busy code'
        Assert ($state.CopyCount -eq 0 -and $state.LaunchCount -eq 0 -and -not $state.Events.Contains('stop')) 'Busy recovery mutated state'
        Assert (-not $state.Events.Contains('unlock')) 'Released someone else''s mutex'
    }
    Test-Case 'missing external template still recovers from the embedded stable baseline' {
        Microsoft.PowerShell.Management\Remove-Item -LiteralPath $srcPath
        Assert ((Invoke-HWiNFORecoveryEntry) -eq 0) 'Embedded recovery failed without the legacy template'
        Assert ((Read-HWiNFOIni $dstPath).Text.Contains('SensorsSM=1')) 'Embedded sharing configuration missing'
        Assert-Order @('stop', 'exit-confirmed', 'copy', 'verify', 'launch')
    }
    Test-Case 'missing executable is explicit and does not copy' {
        $state.ExeMissing = $true
        Assert ((Invoke-HWiNFORecoveryEntry) -eq 2) 'Expected missing executable'
        Assert ($state.CopyCount -eq 0) 'Copied without executable'
    }
    Test-Case 'copy helper independently refuses a live process' {
        try { Copy-HWiNFOConfig -Source $srcPath -Destination $dstPath; throw 'Expected a copy guard failure' }
        catch { Assert ($_.Exception.Data['HWiNFOExitCode'] -eq 4) 'Wrong live-copy failure' }
        Assert ($state.CopyCount -eq 0) 'Live copy guard failed'
    }
    Test-Case 'canceled UAC preserves original failure and does not launch' {
        $state.CopyDenied = $true; $state.CancelUac = $true
        Assert ((Invoke-HWiNFORecoveryEntry) -eq 5) 'UAC cancellation lost original failure'
        Assert ($state.LaunchCount -eq 0 -and $state.ElevatedCount -eq 1) 'UAC cancellation launched/looped'
    }
    Test-Case 'elevated child failure is returned to caller' {
        $state.CopyDenied = $true; $state.ChildExitCode = 7
        Assert ((Invoke-HWiNFORecoveryEntry) -eq 7) 'Child failure was not propagated'
    }
    Test-Case 'all running instances are confirmed exited before copying' {
        [void]$state.Running.Add((New-TestProcess 102))
        Assert ((Invoke-HWiNFORecoveryEntry) -eq 0) 'Multiple process recovery failed'
        Assert (($state.Events | Where-Object { $_ -eq 'exit-confirmed' }).Count -eq 2) 'Did not wait for every instance'
        Assert-Order @('stop', 'stop', 'exit-confirmed', 'exit-confirmed', 'copy', 'verify', 'launch')
    }
    if(-not $ConfigurationOnly){
    # Validate real SM2 parsing against isolated named mappings. Only names are
    # substituted; production offsets, bounds checks, reads and disposal execute.
    $prefix = 'YMCC_HWINFO_TEST_' + [Guid]::NewGuid().ToString('N')
    $body = $script:SharedMemorySource.Substring(1, $script:SharedMemorySource.Length - 2)
    $body = $body.Replace('Global\HWiNFO_SENS_SM2', ($prefix + '_0')).Replace('HWiNFO_SENS_SM2', ($prefix + '_1')).Replace('Global\HWiNFO_SENS_SM', ($prefix + '_2')).Replace('HWiNFO_SENS_SM', ($prefix + '_3'))
    $realSharedMemoryProbe = [scriptblock]::Create($body)
    Test-Case 'real shared-memory probe rejects missing mapping' {
        Assert (-not (& $realSharedMemoryProbe)) 'Missing mapping passed health check'
    }
    $mapping = [IO.MemoryMappedFiles.MemoryMappedFile]::CreateNew(($prefix + '_1'), 512)
    $view = $mapping.CreateViewAccessor()
    try {
        Test-Case 'real shared-memory probe rejects invalid signature' {
            Assert (-not (& $realSharedMemoryProbe)) 'Invalid signature passed health check'
        }
        $view.Write(0, [uint32]0x53695748); $view.Write(20, [uint32]44); $view.Write(32, [uint32]44); $view.Write(36, [uint32]316); $view.Write(40, [uint32]1)
        Test-Case 'real shared-memory probe accepts a readable SM2 reading region' {
            Assert ([bool](& $realSharedMemoryProbe)) 'Valid SM2 mapping rejected'
        }
        $view.Write(40, [uint32]0)
        Test-Case 'real shared-memory probe rejects zero readings' {
            Assert (-not (& $realSharedMemoryProbe)) 'Zero readings passed health check'
        }
        $view.Write(40, [uint32]([Math]::Floor(($view.Capacity - 44) / 316) + 1))
        Test-Case 'real shared-memory probe rejects out-of-bounds readings' {
            Assert (-not (& $realSharedMemoryProbe)) 'Out-of-bounds readings passed health check'
        }
    } finally { $view.Dispose(); $mapping.Dispose() }
    }
    Write-Output ("HWINFO_RECOVERY_PASS ({0} cases; actual production functions; no real HWiNFO/process/UAC operations)" -f $script:passed)
} finally {
    # One shell owns the scratch scope used by direct and generated cases.
    if ($EvidenceDir -and $script:caseResults.Count) {
        Write-Output "HWiNFO case receipt: $(Join-Path $EvidenceDir 'cases.json')"
    }
}
}

$originalModulePath = $env:PSModulePath
try {
    # Windows PowerShell must load its own built-in modules first.
    $env:PSModulePath = (Join-Path $PSHOME 'Modules') + ';' + $env:PSModulePath
    if ($EvidenceDir) {
        Invoke-YmccWorkspaceFixture -Prefix 'hwinfo-recovery-evidence' -ToolsDirectory $toolsDirectory -OutputDirectory $EvidenceDir -Action {
            param($caseEvidenceRoot)
            $EvidenceDir = $caseEvidenceRoot
            $retainedScratch = if ($KeepEvidence) { Join-Path $caseEvidenceRoot 'scratch' }
            Invoke-YmccWorkspaceFixture -Prefix 'hwinfo-recovery' -ToolsDirectory $toolsDirectory -OutputDirectory $retainedScratch -Action $runCases
        }
    } else {
        $retainedScratch = if ($KeepEvidence) { $parent = if ($env:YMCC_SIM_MANAGED_RUN) { $env:YMCC_SIM_MANAGED_RUN } else { Join-Path $workspace 'Testing\YMCC\Evidence\Build\Sim\Temp' }
            Join-Path $parent ('hwinfo-recovery-retained-' + [guid]::NewGuid().ToString('N')) }
        Invoke-YmccWorkspaceFixture -Prefix 'hwinfo-recovery' -ToolsDirectory $toolsDirectory -OutputDirectory $retainedScratch -Action $runCases
    }
    if ($script:failures -gt 0) { throw "$script:failures HWiNFO recovery fixture case(s) failed" }
} finally {
    $env:PSModulePath = $originalModulePath
}
