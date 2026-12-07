#requires -Version 5.1
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$TranslationCatalog,
    [switch]$Measure,
    [switch]$IdentityPaths
)
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$source = 'PowerControl/Trainer/TrainerBackend.psm1'
$base = 'e139653cf1a1beb450fbc752279e31e8ec5dfa2d'
$text = (& git -C $repo show "${base}:$source") -join "`n"
if ($LASTEXITCODE -ne 0) { throw 'Cannot read the fixed baseline function.' }
$tokens = $null
$errors = $null
$ast = [Management.Automation.Language.Parser]::ParseInput($text, [ref]$tokens, [ref]$errors)
$old = @($ast.FindAll({param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -ceq 'Select-TrainerSafeAliases'}, $false))
if ($errors.Count -or $old.Count -ne 1) { throw 'Cannot isolate the baseline alias function.' }
$definition = $old[0].Extent.Text -creplace '^function Select-TrainerSafeAliases\b', 'function Select-TrainerSafeAliasesBaseline'
$catalog = @(Get-Content -LiteralPath $TranslationCatalog -Raw -Encoding UTF8 | ConvertFrom-Json | ForEach-Object {$_})
if ($catalog.Count -lt 1000) { throw 'Expected a representative translation catalog.' }
$module = Import-Module (Join-Path $repo $source) -Force -DisableNameChecking -PassThru
& $module {
    param($baseline, $rows, $measure, $identityPaths)
    . ([scriptblock]::Create($baseline))
    $a = 'Select-TrainerSafeAliasesBaseline'
    $b = 'Select-TrainerSafeAliases'
    function Compare-AliasCase($names, $scan, $selected) {
        $expected = @(& $a $names $scan $selected)
        $actual = @(& $b $names $scan $selected)
        if ((ConvertTo-Json -InputObject $expected -Compress) -cne (ConvertTo-Json -InputObject $actual -Compress)) {
            throw "Alias output differs: $($names -join ', ')"
        }
        $actual
    }
    $selected = @{steam_id='10';en_US='Alpha II';zh_CN='Shared';zh_TW='Unique'}
    $sameScope = [pscustomobject]@{steam_id='10';en_US='Alpha II';zh_CN='Also safe';zh_TW='Also safe'}
    $other = [pscustomobject]@{steam_id='11';en_US='Bravo';zh_CN='Shared';zh_TW='Shared'}
    $otherVariant = @{steam_id='10';en_US='Alpha III';zh_TW='Br&amp;avo'}
    $otherEnglish = @{steam_id='12';en_US='Equal';zh_CN='Equal';zh_TW='Equal'}
    $names = @('Unique','Shared','Alpha II','Also safe','Equal','Br&avo','Unique')
    $kept = @(Compare-AliasCase $names @($selected,$sameScope,$other,$otherVariant,$otherEnglish) @($selected))
    if (($kept -join '|') -cne 'Unique|Alpha II|Also safe') { throw 'Cross-game/edition collision or result ordering differs.' }
    $rdr = @($rows | Where-Object { [string](Get-TrainerProperty $_ 'steam_id' '') -eq '1174180' })
    $picked = @($rdr | Where-Object { [string](Get-TrainerProperty $_ 'en_US' '') -ceq 'Red Dead Redemption 2' })
    if ($picked.Count -ne 1) { throw 'Expected one RDR2 canonical row.' }
    $names = @('en_US','zh_CN','zh_TW' | ForEach-Object { [string](Get-TrainerProperty $picked[0] $_ '') } | Where-Object {$_})
    $known = @(Compare-AliasCase $names $rows $picked)
    if ('Red Dead Redemption 2' -cnotin $known) { throw 'Canonical title unexpectedly blocked.' }
    $null = Compare-AliasCase @('Unknown example', 'Other alias') $rows @()
    [pscustomobject]@{rows=$rows.Count; differentialCases=3; rdrAliases=$known; powershell=$PSVersionTable.PSVersion.ToString()}
    if ($identityPaths) {
        # Keep the real caller logic but pass the catalog and admitted Steam identity in memory.
        $script:aliasTestRows = $rows
        $script:aliasTestSteam = $null
        $realCatalog = ${function:Get-GcmCatalogRows}
        $realSteam = ${function:Get-TrainerSteamIdentity}
        $realFilter = ${function:Select-TrainerSafeAliases}
        function script:Get-GcmCatalogRows { param($DatabasePath, $Name) $script:aliasTestRows }
        function script:Get-TrainerSteamIdentity { param($ExecutablePath) $script:aliasTestSteam }
        try {
            $oldFilter = ${function:Select-TrainerSafeAliasesBaseline}
            function Invoke-IdentityCase($filter, [string]$title) {
                Set-Item -Path Function:script:Select-TrainerSafeAliases -Value $filter
                Resolve-TrainerIdentity $title '' 'unused' @{games=@{}}
            }
            function Assert-IdentityCase([string]$title, [string]$method, [string]$appId, [string]$expectedTitle) {
                $before = Invoke-IdentityCase $oldFilter $title
                $after = Invoke-IdentityCase $realFilter $title
                if ($after.method -cne $method -or $after.steamAppId -cne $appId -or $expectedTitle -cnotin $after.aliases -or
                    $before.method -cne $after.method -or $before.steamAppId -cne $after.steamAppId -or
                    (ConvertTo-Json -InputObject $before.aliases -Compress) -cne (ConvertTo-Json -InputObject $after.aliases -Compress)) {
                    throw "Identity caller output differs: $title"
                }
            }
            Assert-IdentityCase 'Red Dead Redemption 2' 'exact-title' '' 'Red Dead Redemption 2'
            $script:aliasTestSteam = @{appId='1174180';name='Red Dead Redemption 2';manifestPath='fixture'}
            Assert-IdentityCase 'Unbound nickname' 'steam-appid' '1174180' 'Red Dead Redemption 2'
            $script:aliasTestRows = @($selected,$sameScope,$other,$otherVariant,$otherEnglish)
            $script:aliasTestSteam = $null
            $errors = @(foreach ($filter in $oldFilter,$realFilter) {
                try { $null = Invoke-IdentityCase $filter 'Shared' }
                catch { $_.Exception.Message }
            })
            if ($errors.Count -ne 2 -or $errors[0] -cne $errors[1]) {
                throw 'Ambiguous title refusal differs.'
            }
            $script:aliasTestRows = $rows
            [pscustomobject]@{identityCases=3; catalogAndSteamIdentityInjected=$true}
            if ($measure) {
                $script:aliasTestSteam = @{appId='1174180';name='Red Dead Redemption 2';manifestPath='fixture'}
                $proc = [Diagnostics.Process]::GetCurrentProcess()
                try {
                    function Measure-IdentityArm($filter) {
                        Set-Item -Path Function:script:Select-TrainerSafeAliases -Value $filter
                        $proc.Refresh()
                        $cpu = $proc.TotalProcessorTime
                        $watch = [Diagnostics.Stopwatch]::StartNew()
                        for ($i=0; $i -lt 3; $i++) { $null = Resolve-TrainerIdentity 'Unbound nickname' '' 'unused' @{games=@{}} }
                        $watch.Stop()
                        $proc.Refresh()
                        @{cpuMs=($proc.TotalProcessorTime-$cpu).TotalMilliseconds;wallMs=$watch.Elapsed.TotalMilliseconds}
                    }
                    for ($pair=0; $pair -lt 6; $pair++) {
                        if ($pair % 2) { $after=Measure-IdentityArm $realFilter; $before=Measure-IdentityArm $oldFilter }
                        else { $before=Measure-IdentityArm $oldFilter; $after=Measure-IdentityArm $realFilter }
                        [pscustomobject]@{identityPair=($pair+1); before=$before; after=$after;
                            cpuRatio=$after.cpuMs/$before.cpuMs; wallRatio=$after.wallMs/$before.wallMs}
                    }
                } finally { $proc.Dispose() }
            }
        } finally {
            Set-Item -Path Function:script:Select-TrainerSafeAliases -Value $realFilter
            Set-Item -Path Function:script:Get-GcmCatalogRows -Value $realCatalog
            Set-Item -Path Function:script:Get-TrainerSteamIdentity -Value $realSteam
            Remove-Variable -Name aliasTestRows,aliasTestSteam -Scope Script
        }
        return
    }
    if (!$measure) { return }
    $proc = [Diagnostics.Process]::GetCurrentProcess()
    try {
        function Measure-Arm([string]$fn) {
            $proc.Refresh()
            $cpu = $proc.TotalProcessorTime
            $watch = [Diagnostics.Stopwatch]::StartNew()
            for ($i=0; $i -lt 3; $i++) { $null = & $fn $names $rows $picked }
            $watch.Stop()
            $proc.Refresh()
            @{cpuMs=($proc.TotalProcessorTime-$cpu).TotalMilliseconds;wallMs=$watch.Elapsed.TotalMilliseconds}
        }
        for ($pair=0; $pair -lt 6; $pair++) {
            if ($pair % 2) { $after=Measure-Arm $b; $before=Measure-Arm $a }
            else { $before=Measure-Arm $a; $after=Measure-Arm $b }
            [pscustomobject]@{pair=($pair+1); before=$before; after=$after;
                cpuRatio=$after.cpuMs/$before.cpuMs; wallRatio=$after.wallMs/$before.wallMs}
        }
    } finally { $proc.Dispose() }
} $definition $catalog $Measure.IsPresent $IdentityPaths.IsPresent
