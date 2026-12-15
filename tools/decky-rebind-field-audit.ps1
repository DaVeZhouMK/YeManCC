#requires -Version 7.5
[CmdletBinding(DefaultParameterSetName='Archive')]
param(
    [Parameter(Mandatory, ParameterSetName='Archive')][string[]]$Archive,
    [Parameter(Mandatory, ParameterSetName='Test')][switch]$SelfTest
)

$ErrorActionPreference = 'Stop'

function Read-RebindMember([IO.TextReader]$Reader) {
    $active = $null
    $lineNumber = $retryRows = $admissionRows = $otherConnections = $unreadable = 0
    $candidates = [Collections.Generic.List[object]]::new()
    while ($null -ne ($line = $Reader.ReadLine())) {
        ++$lineNumber
        try { $row = ConvertFrom-Json -InputObject $line -AsHashtable -DateKind String -ErrorAction Stop }
        catch { ++$unreadable; $active = $null; continue }
        if ($row -isnot [Collections.IDictionary] -or $row.diagnosticSchema -ne 2 -or
            $row.processPid -le 0 -or $row.writerProcessCreation100ns -notmatch '^[1-9][0-9]*$' -or
            $row.nativePowerGeneration -le 0) {
            ++$unreadable; $active = $null; continue
        }
        # Do not let PowerShell coerce malformed JSON into a matching receipt.
        $globalConnection = $row.event -ceq 'connection-recovery' -and $row.scope -ceq 'global-connection'
        $identityWait = $row.event -ceq 'runtime' -and $row.reason -ceq 'steam-session-unconfirmed'
        $writer = '{0}/{1}/{2}' -f $row.processPid, $row.writerProcessCreation100ns, $row.nativePowerGeneration
        if ($null -ne $active -and $active.writer -cne $writer) { $active = $null }
        if ($row.event -ceq 'manual-repair') { $active = $null }
        if ($null -ne $active -and $row.event -ceq 'bootstrap-watch' -and $row.pid -eq $active.loaderPid -and
            (($row.scope -ceq 'loader-stop' -and $row.bootstrapStage -cin @('loader-stop-started','loader-stop-finished')) -or
             ($row.scope -ceq 'loader-exit' -and $row.bootstrapStage -ceq 'loader-exited'))) {
            $active = $null
        }
        if ($identityWait) {
            if ($row.admissionRetry -eq $true) { ++$admissionRows }
            if ($row.bindingRetry -eq $true -and $row.admissionRetry -eq $false) {
                ++$retryRows
                if ($null -ne $active -and $row.phase -ceq 'loader-started' -and $row.pid -eq $active.loaderPid) {
                    $active.identityWait = $lineNumber
                }
            }
        }
        if ($row.event -ceq 'runtime' -and $null -ne $active -and
            ($row.phase -cne 'loader-started' -or $row.pid -ne $active.loaderPid)) {
            $active = $null
        }
        if ($null -ne $active -and $row.steamPid -gt 0 -and
            ($row.steamPid -ne $active.steamPid -or $row.steamBirth -cne $active.steamBirth)) { $active = $null }
        if (-not $globalConnection) { continue }
        if ($row.recoveryPhase -ceq 'connected' -and $row.connected -eq $true -and
            $row.stage -ceq 'decky-channels' -and $row.reason -ceq 'decky-channels-connected') {
            if ($null -ne $active -and $active.identityWait -gt 0 -and $row.pid -eq $active.loaderPid -and
                $row.recoveryEpisode -eq $active.episode -and $row.steamPid -eq $active.steamPid -and
                $row.steamBirth -ceq $active.steamBirth) {
                $candidates.Add([ordered]@{writer=$writer; episode=$active.episode; loaderPid=$active.loaderPid;
                        reconnectLine=$active.reconnect; identityWaitLine=$active.identityWait; connectedLine=$lineNumber})
            } else { ++$otherConnections }
        }
        # Any intervening global recovery receipt ends the candidate, including recycle.
        $active = $null
        if ($row.recoveryPhase -ceq 'recovering' -and $row.stage -ceq 'reconnect' -and
            $row.attempted -eq $true -and $row.pid -gt 0 -and $row.steamPid -gt 0 -and
            $row.steamBirth -match '^[1-9][0-9]*$' -and $row.recoveryEpisode -gt 0) {
            $active = @{writer=$writer; episode=$row.recoveryEpisode; loaderPid=$row.pid; steamPid=$row.steamPid;
                steamBirth=$row.steamBirth; reconnect=$lineNumber; identityWait=0}
        }
    }
    [ordered]@{lines=$lineNumber; bindingRetryRows=$retryRows; coldAdmissionRows=$admissionRows;
        otherConnectedRows=$otherConnections; unreadableOrUnkeyedRows=$unreadable; candidates=$candidates.ToArray()}
}

function Read-RebindArchiveMembers([IO.Compression.ZipArchive]$Zip) {
    $utf8 = [Text.UTF8Encoding]::new($true, $true)
    foreach ($name in 'decky-sidebar.log', 'decky-sidebar.log.1') {
        $found = @($Zip.Entries | Where-Object { $_.FullName -ceq $name })
        $status = if ($found.Count -eq 0) {
            if ($name -ceq 'decky-sidebar.log') { 'missing-current' } else { 'rotation-absent' }
        } elseif ($found.Count -ne 1) { 'duplicate' }
        elseif ($found[0].Length -gt 8MB) { 'oversized' }
        elseif ($found[0].Length -eq 0) { 'empty' }
        if ($status) {
            [ordered]@{member=$name; status=$status}
            continue
        }
        $reader = $null
        try {
            # Accept an optional UTF-8 BOM without replacing malformed bytes.
            $reader = [IO.StreamReader]::new($found[0].Open(), $utf8, $false)
            $result = Read-RebindMember $reader
            $status = if ($result.unreadableOrUnkeyedRows) { 'partial-read' } else { 'read' }
            [ordered]@{member=$name; status=$status; result=$result}
        } catch [IO.IOException], [IO.InvalidDataException], [NotSupportedException], [Text.DecoderFallbackException] {
            [ordered]@{member=$name; status='read-failed'}
        } finally { if ($null -ne $reader) { $reader.Dispose() } }
    }
}

function Get-RebindArchiveStatus($Members) {
    foreach ($member in $Members) {
        if ($member.status -cnotin @('read','rotation-absent')) { return 'partial-read' }
    }
    'read'
}

if ($SelfTest) {
    $stamp = @{diagnosticSchema=2; processPid=10; writerProcessCreation100ns='123'; nativePowerGeneration=1}
    $connection = @{event='connection-recovery'; scope='global-connection'; recoveryEpisode=1; pid=20; steamPid=30; steamBirth='456'}
    $start = $stamp + $connection + @{stage='reconnect'; attempted=$true; recoveryPhase='recovering'}
    $retry = $stamp + @{event='runtime'; reason='steam-session-unconfirmed'; phase='loader-started'; pid=20; bindingRetry=$true; admissionRetry=$false}
    $done = $stamp + $connection + @{stage='decky-channels'; reason='decky-channels-connected'; connected=$true; recoveryPhase='connected'}
    $stop = $stamp + @{event='bootstrap-watch'; scope='loader-stop'; bootstrapStage='loader-stop-started'; pid=20; loaderStopCause='steam-absent'}
    $cases = [ordered]@{
        sameEpisode=@($start,$retry,$done)
        noRetry=@($start,$done)
        wrongOrder=@($retry,$start,$done)
        coldAdmission=@($start,($retry.Clone()),$done)
        otherWriter=@($start,$retry,($done.Clone()))
        otherPower=@($start,$retry,($done.Clone()))
        otherEpisode=@($start,$retry,($done.Clone()))
        otherSteam=@($start,$retry,($done.Clone()))
        otherLoader=@($start,$retry,($done.Clone()))
        recycle=@($start,$retry,($start.Clone()),$done)
        manualRepair=@($start,$retry,($stamp + @{event='manual-repair'; mutated=$true}),$done)
        waitingSteam=@($start,$retry,($retry.Clone()),$done)
        loaderStopStarted=@($start,$retry,$stop,$done)
        loaderStopFinished=@($start,$retry,($stop.Clone()),$done)
        loaderExit=@($start,$retry,($stop.Clone()),$done)
        unrelatedLoaderStop=@($start,$retry,($stop.Clone()),$done)
        brokenRow=@($start,$retry,'{broken',$done)
    }
    $cases.coldAdmission[1].admissionRetry = $true
    $cases.otherWriter[2].writerProcessCreation100ns = '124'
    $cases.otherPower[2].nativePowerGeneration = 2
    $cases.otherEpisode[2].recoveryEpisode = 2
    $cases.otherSteam[2].steamBirth = '457'
    $cases.otherLoader[2].pid = 21
    $cases.recycle[2].stage = 'recycle-owned-loader'
    $cases.waitingSteam[2].phase = 'waiting-steam'
    $cases.loaderStopFinished[2].bootstrapStage = 'loader-stop-finished'
    $cases.loaderExit[2].scope = 'loader-exit'
    $cases.loaderExit[2].bootstrapStage = 'loader-exited'
    $cases.unrelatedLoaderStop[2].pid = 21
    foreach ($case in $cases.GetEnumerator()) {
        $text = ($case.Value | ForEach-Object { if ($_ -is [string]) { $_ } else { ConvertTo-Json -InputObject $_ -Compress } }) -join "`n"
        $reader = [IO.StringReader]::new($text)
        try { $result = Read-RebindMember $reader } finally { $reader.Dispose() }
        $expected = [int]($case.Key -cin @('sameEpisode','unrelatedLoaderStop'))
        if ($result.candidates.Count -ne $expected -or
            ($expected -and ($result.candidates[0].reconnectLine -ne 1 -or $result.candidates[0].identityWaitLine -ne 2 -or
                $result.candidates[0].connectedLine -ne $case.Value.Count))) { throw "Unexpected evidence classification: $($case.Key)" }
    }
    $complete = ($cases.sameEpisode | ForEach-Object { ConvertTo-Json -InputObject $_ -Compress }) -join "`n"
    $zipCases = @(
        @{names=@('decky-sidebar.log'); texts=@($complete); expected=@('read','rotation-absent'); status='read'},
        @{names=@('decky-sidebar.log.1'); texts=@($complete); expected=@('missing-current','read'); status='partial-read'},
        @{names=@('decky-sidebar.log','decky-sidebar.log'); texts=@($complete,$complete); expected=@('duplicate','rotation-absent'); status='partial-read'},
        @{names=@('decky-sidebar.log'); texts=@(''); expected=@('empty','rotation-absent'); status='partial-read'},
        @{names=@('decky-sidebar.log'); texts=@($complete); encoding=[Text.UTF8Encoding]::new($true); expected=@('read','rotation-absent'); status='read'},
        @{names=@('decky-sidebar.log','decky-sidebar.log.1'); texts=@('{broken',$complete); expected=@('partial-read','read'); status='partial-read'}
    )
    foreach ($case in $zipCases) {
        $stream = [IO.MemoryStream]::new()
        try {
            $zip = [IO.Compression.ZipArchive]::new($stream,[IO.Compression.ZipArchiveMode]::Create,$true)
            try {
                for ($i=0; $i -lt $case.names.Count; $i++) {
                    $encoding = $case.encoding ?? [Text.UTF8Encoding]::new($false)
                    $writer = [IO.StreamWriter]::new($zip.CreateEntry($case.names[$i]).Open(), $encoding)
                    try { $writer.Write($case.texts[$i]) } finally { $writer.Dispose() }
                }
            } finally { $zip.Dispose() }
            $stream.Position = 0
            $zip = [IO.Compression.ZipArchive]::new($stream,[IO.Compression.ZipArchiveMode]::Read,$true)
            try { $members = @(Read-RebindArchiveMembers $zip) } finally { $zip.Dispose() }
            if (($members.status -join ',') -cne ($case.expected -join ',') -or (Get-RebindArchiveStatus $members) -cne $case.status) {
                throw "Unexpected archive member classification: $($members.status -join ',')"
            }
            if ($case.expected[0] -ceq 'read-failed' -and $members[0].Contains('result')) {
                throw 'An undecodable member must not contribute candidate evidence'
            }
        } finally { $stream.Dispose() }
    }
    "DECKY_REBIND_FIELD_AUDIT $($cases.Count + $zipCases.Count) PASS"
    return
}

$failed = $false
foreach ($path in $Archive) {
    $zip = $null
    $report = [ordered]@{archive=[IO.Path]::GetFileName($path); status='read'; members=@()}
    try {
        $file = Get-Item -LiteralPath $path
        $zip = [IO.Compression.ZipFile]::OpenRead($file.FullName)
        $report.members = @(Read-RebindArchiveMembers $zip)
        $report.status = Get-RebindArchiveStatus $report.members
        if ($report.status -ne 'read') { $failed = $true }
    } catch [IO.IOException], [IO.InvalidDataException], [UnauthorizedAccessException], [NotSupportedException], [System.Management.Automation.ItemNotFoundException] {
        $report.status = 'read-failed'
        $report.members = @()
        $failed = $true
    } finally { if ($null -ne $zip) { $zip.Dispose() } }
    # A match is a log candidate, not hardware acceptance; never join rotations/archives.
    ConvertTo-Json -InputObject $report -Depth 8 -Compress
}
exit ([int]$failed * 10)
