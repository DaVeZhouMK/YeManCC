#requires -Version 5.1
[CmdletBinding()]
param([Parameter(Mandatory=$true)][string]$TranslationCatalog,[switch]$Measure,[string]$DiskScratchRoot)
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$base = 'e139653cf1a1beb450fbc752279e31e8ec5dfa2d'
$text = (& git -C $repo show "${base}:PowerControl/Trainer/TrainerIdentity.ps1") -join "`n"
if ($LASTEXITCODE -ne 0) { throw 'Cannot read the fixed baseline identity function.' }
$tokens = $null
$errors = $null
$ast = [Management.Automation.Language.Parser]::ParseInput($text, [ref]$tokens, [ref]$errors)
$old = @($ast.FindAll({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -ceq 'Resolve-TrainerIdentity'}, $false))
if ($errors.Count -or $old.Count -ne 1) { throw 'Cannot isolate the baseline identity function.' }
$definition = $old[0].Extent.Text -creplace '^function Resolve-TrainerIdentity\b', 'function Resolve-TrainerIdentityBaseline'
$catalogFile = Get-Item -LiteralPath $TranslationCatalog
if ($catalogFile -isnot [IO.FileInfo] -or $catalogFile.Length -gt 8MB) { throw 'Expected a bounded translation catalog file.' }
$catalog = @(Get-Content -LiteralPath $catalogFile.FullName -Raw -Encoding UTF8 | ConvertFrom-Json | ForEach-Object {$_})
if ($catalog.Count -lt 1000) { throw 'Expected a representative translation catalog.' }
$module = Import-Module (Join-Path $repo 'PowerControl/Trainer/TrainerBackend.psm1') -Force -DisableNameChecking -PassThru
if ($DiskScratchRoot) {
    $scratch = Get-Item -LiteralPath $DiskScratchRoot -Force
    if ($scratch -isnot [IO.DirectoryInfo] -or !$scratch.FullName.StartsWith('G:\YeManCC-Work\',[StringComparison]::OrdinalIgnoreCase)) {
        throw 'Expected an existing G:\YeManCC-Work scratch directory.'
    }
    for ($p=$scratch; $p; $p=$p.Parent) {
        if ($p.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Linked scratch directory.' }
    }
    if ([IO.DriveInfo]::new('G:\').AvailableFreeSpace -lt 1MB * 64) { throw 'Insufficient G: free space.' }
    $fixture = Join-Path $scratch.FullName ('YmccTrainerCatalog-' + [guid]::NewGuid().ToString('N'))
    $source = Join-Path $fixture 'translations.json'
    $snapshots = Join-Path $fixture 'ymcc-validated'
    $snapshot = Join-Path $snapshots 'translations.json'
    $owned = $false
    try {
        $null = New-Item -ItemType Directory -Path $fixture
        $owned = $true
        [IO.File]::Copy($catalogFile.FullName,$source,$false)
        $expectedHash = (Get-FileHash -LiteralPath $source).Hash.ToLowerInvariant()
        $report = & $module {
            param($baseline,$db,$measure)
            . ([scriptblock]::Create($baseline))
            $realSteam = ${function:Get-TrainerSteamIdentity}
            function script:Get-TrainerSteamIdentity { @{appId='1174180';name='Red Dead Redemption 2';manifestPath='fixture'} }
            try {
                # Both arms read the same source bytes and use the real loader and cache.
                $before = 'Resolve-TrainerIdentityBaseline'
                $after = 'Resolve-TrainerIdentity'
                $a = & $before 'Fixture caller' '' $db @{games=@{}}
                $b = & $after 'Fixture caller' '' $db @{games=@{}}
                foreach ($value in $a,$b) {
                    if ($value.method -cne 'steam-appid' -or $value.steamAppId -cne '1174180' -or
                        'Red Dead Redemption 2' -cnotin $value.aliases) { throw 'Unexpected disk identity result.' }
                }
                if ((ConvertTo-Json -InputObject $a.aliases -Compress) -cne (ConvertTo-Json -InputObject $b.aliases -Compress)) {
                    throw 'Disk identity aliases differ.'
                }
                $script:diskIdentitySource = Join-Path $db 'translations.json'
                $script:diskIdentityRead = ${function:Get-TrainerJsonBytes}
                function script:Get-TrainerJsonBytes([string]$Path,[long]$Limit=8388608) {
                    if ($Path -ieq $script:diskIdentitySource) { $script:diskIdentityCalls++ }
                    & $script:diskIdentityRead $Path $Limit
                }
                try {
                    $counts = @(foreach ($entry in $before,$after) {
                        $script:diskIdentityCalls = 0
                        $null = & $entry 'Fixture caller' '' $db @{games=@{}}
                        $script:diskIdentityCalls
                    })
                    if ($counts.Count -ne 2 -or $counts[0] -ne 2 -or $counts[1] -ne 1) { throw 'Unexpected source byte read count.' }
                } finally {
                    Set-Item -Path Function:script:Get-TrainerJsonBytes -Value $script:diskIdentityRead
                    Remove-Variable -Name diskIdentityRead,diskIdentitySource,diskIdentityCalls -Scope Script
                }
                [pscustomobject]@{diskSourceReadsBefore=$counts[0];diskSourceReadsAfter=$counts[1];aliases=$b.aliases;bothUseRealLoader=$true}
                if (!$measure) { return }
                $proc = [Diagnostics.Process]::GetCurrentProcess()
                try {
                    function Measure-DiskArm([string]$entry) {
                        $proc.Refresh()
                        $cpu = $proc.TotalProcessorTime
                        $watch = [Diagnostics.Stopwatch]::StartNew()
                        for ($i=0; $i -lt 3; $i++) { $null = & $entry 'Fixture caller' '' $db @{games=@{}} }
                        $watch.Stop()
                        $proc.Refresh()
                        @{cpuMs=($proc.TotalProcessorTime-$cpu).TotalMilliseconds;wallMs=$watch.Elapsed.TotalMilliseconds}
                    }
                    for ($pair=0; $pair -lt 6; $pair++) {
                        if ($pair % 2) { $b=Measure-DiskArm $after; $a=Measure-DiskArm $before }
                        else { $a=Measure-DiskArm $before; $b=Measure-DiskArm $after }
                        [pscustomobject]@{pair=($pair+1);before=$a;after=$b;cpuRatio=$b.cpuMs/$a.cpuMs;wallRatio=$b.wallMs/$a.wallMs}
                    }
                } finally { $proc.Dispose() }
            } finally { Set-Item -Path Function:script:Get-TrainerSteamIdentity -Value $realSteam }
        } $definition $fixture $Measure.IsPresent
        if ((Get-FileHash -LiteralPath $source).Hash.ToLowerInvariant() -cne $expectedHash -or
            (Get-Content -LiteralPath $snapshot -Raw | ConvertFrom-Json).sourceSha256 -cne $expectedHash) {
            throw 'Disk source or validated snapshot identity differs.'
        }
    } finally {
        if ($owned) {
            $dir = Get-Item -LiteralPath $fixture -Force
            if ($dir.Parent.FullName -ine $scratch.FullName -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Unexpected disk fixture path.' }
            $child = Get-Item -LiteralPath $snapshots -Force -ErrorAction SilentlyContinue
            if ($child) {
                if ($child.Parent.FullName -ine $dir.FullName -or ($child.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Unexpected snapshot path.' }
                [IO.File]::Delete($snapshot)
                [IO.Directory]::Delete($snapshots,$false)
            }
            [IO.File]::Delete($source)
            [IO.Directory]::Delete($fixture,$false)
            if (Test-Path -LiteralPath $fixture) { throw 'Disk fixture remains.' }
        }
    }
    $report
    return
}
& $module {
    param($baseline,$rows,$measure)
    . ([scriptblock]::Create($baseline))
    $before = 'Resolve-TrainerIdentityBaseline'
    $after = 'Resolve-TrainerIdentity'
    $realCatalog = ${function:Get-GcmCatalogRows}
    $realSteam = ${function:Get-TrainerSteamIdentity}
    $script:identityReadFixture = @{reads=0; first=$rows; next=$rows; steam=$null}
    function script:Get-GcmCatalogRows($DatabasePath, $Name) {
        if ($Name -cne 'translations.json') { throw 'Unexpected fixture read' }
        $script:identityReadFixture.reads++
        if ($script:identityReadFixture.reads -eq 1) { $script:identityReadFixture.first }
        else { $script:identityReadFixture.next }
    }
    function script:Get-TrainerSteamIdentity($ExecutablePath) { $script:identityReadFixture.steam }
    try {
        function Invoke-Identity([string]$entry) {
            $script:identityReadFixture.reads = 0
            $result = $null
            $errorText = $null
            try { $result = & $entry 'Fixture caller' '' 'fixture' @{games=@{}} }
            catch { $errorText = $_.Exception.Message }
            @{result=$result; error=$errorText; reads=$script:identityReadFixture.reads}
        }
        function Assert-Identity([string]$method, [string]$title) {
            $a = Invoke-Identity $before
            $b = Invoke-Identity $after
            if ($a.error -or $b.error -or $a.reads -ne 2 -or $b.reads -ne 1 -or
                $a.result.method -cne $method -or $b.result.method -cne $method -or
                $a.result.steamAppId -cne $b.result.steamAppId -or $a.result.manifestPath -cne $b.result.manifestPath -or
                $title -cnotin $b.result.aliases -or
                (ConvertTo-Json -InputObject $a.result.aliases -Compress) -cne (ConvertTo-Json -InputObject $b.result.aliases -Compress)) {
                throw "Identity differs: $method ($($a.error) / $($b.error))"
            }
        }
        $script:identityReadFixture.steam = @{appId='1174180';name='Red Dead Redemption 2';manifestPath='fixture'}
        Assert-Identity 'steam-appid' 'Red Dead Redemption 2'
        $script:identityReadFixture.steam = @{appId='99999999';name='Fixture only title';manifestPath='fixture'}
        Assert-Identity 'steam-manifest' 'Fixture only title'
        $script:identityReadFixture.steam.name = 'Red Dead Redemption 2'
        $a = Invoke-Identity $before
        $b = Invoke-Identity $after
        if (!$a.error -or $a.error -cne $b.error -or $a.reads -ne 1 -or $b.reads -ne 1) { throw 'Conflicting title refusal differs.' }
        $script:identityReadFixture.steam = @{appId='1174180';name='Red Dead Redemption 2';manifestPath='fixture'}
        $script:identityReadFixture.next = @()
        $a = Invoke-Identity $before
        $b = Invoke-Identity $after
        if ($a.result.method -cne 'steam-manifest' -or $b.result.method -cne 'steam-appid' -or $b.reads -ne 1 -or
            'Red Dead Redemption 2' -cnotin $b.result.aliases) { throw 'Alias selection and method were not derived from one catalog view.' }
        $script:identityReadFixture.next = $rows
        [pscustomobject]@{rows=$rows.Count; cases=4; steadyReadsBefore=2; steadyReadsAfter=1; powershell=$PSVersionTable.PSVersion.ToString()}
        if (!$measure) { return }
        $proc = [Diagnostics.Process]::GetCurrentProcess()
        try {
            function Measure-Arm([string]$entry) {
                $proc.Refresh()
                $cpu = $proc.TotalProcessorTime
                $watch = [Diagnostics.Stopwatch]::StartNew()
                for ($i=0; $i -lt 3; $i++) { $null = & $entry 'Fixture caller' '' 'fixture' @{games=@{}} }
                $watch.Stop()
                $proc.Refresh()
                @{cpuMs=($proc.TotalProcessorTime-$cpu).TotalMilliseconds;wallMs=$watch.Elapsed.TotalMilliseconds}
            }
            for ($pair=0; $pair -lt 6; $pair++) {
                if ($pair % 2) { $b=Measure-Arm $after; $a=Measure-Arm $before }
                else { $a=Measure-Arm $before; $b=Measure-Arm $after }
                [pscustomobject]@{pair=($pair+1); before=$a; after=$b; cpuRatio=$b.cpuMs/$a.cpuMs; wallRatio=$b.wallMs/$a.wallMs}
            }
        } finally { $proc.Dispose() }
    } finally {
        Set-Item -Path Function:script:Get-GcmCatalogRows -Value $realCatalog
        Set-Item -Path Function:script:Get-TrainerSteamIdentity -Value $realSteam
        Remove-Variable -Name identityReadFixture -Scope Script
    }
} $definition $catalog $Measure.IsPresent
