[CmdletBinding()]
param([switch]$Measure, [string]$Baseline = 'e139653cf1a1beb450fbc752279e31e8ec5dfa2d', [switch]$KeyReuseOnly)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$commit = git -C $root rev-parse --verify --end-of-options "$Baseline^{commit}"
if ($LASTEXITCODE -ne 0) { throw 'Cannot resolve catalog baseline.' }
$baselineSource = git -C $root show "${commit}:PowerControl/Trainer/TrainerCatalog.ps1"
if ($LASTEXITCODE -ne 0) { throw 'Cannot read baseline catalog source.' }
$tokens = $errors = $null
$ast = [Management.Automation.Language.Parser]::ParseInput(($baselineSource -join "`n"), [ref]$tokens, [ref]$errors)
if ($errors.Count) { throw 'Cannot parse baseline catalog source.' }
$old = @($ast.EndBlock.Statements | Where-Object {
    $_ -is [Management.Automation.Language.FunctionDefinitionAst] -and $_.Name -ceq 'Get-FlingCatalogRows'
})
if ($old.Count -ne 1) { throw 'Expected one baseline catalog merge.' }
$definition = $old[0].Extent.Text -creplace '^function Get-FlingCatalogRows\b', 'function Get-FlingCatalogRowsBaseline'
if ($KeyReuseOnly) {
    # Keep the previous list optimization in both arms.
    foreach ($pair in @(
        ,@('$result = @()', '$result = [Collections.Generic.List[object]]::new()')
        ,@('$result += [pscustomobject]$item', '$result.Add([pscustomobject]$item)')
        ,@('$result += $row', '$result.Add($row)')
    )) {
        if ([regex]::Matches($definition,[regex]::Escape($pair[0])).Count -ne 1) { throw 'Unexpected list baseline.' }
        $definition = $definition.Replace($pair[0],$pair[1])
    }
}
$module = Import-Module (Join-Path $root 'PowerControl/Trainer/TrainerBackend.psm1') -Force -DisableNameChecking -PassThru
& $module {
    param($definition, [bool]$measure)
    . ([scriptblock]::Create($definition))
    function Get-GcmCatalogRows { $gcmRows }
    function Read-TrainerJson { $publicDocument }
    function Row($name,$id,$version='v1') {
        [pscustomobject]@{game_name=$name;gcm_url=$id;version=$version}
    }
    function PublicRow($name,$url='https://flingtrainer.com/trainer/test/') {
        [pscustomobject]@{game_name=$name;official_url=$url}
    }
    function Signature($rows) {
        ConvertTo-Json -Compress -InputObject @($rows | ForEach-Object {
            $r=$_
            $shape=[ordered]@{}
            foreach($field in 'game_name','gcm_url','version','origin','official_url','catalog_source') {
                if ($null -ne $r.PSObject.Properties[$field]) { $shape[$field]=$r.$field }
            }
            $shape
        })
    }
    function Compare-Catalog {
        $baseline = @(Get-FlingCatalogRowsBaseline 'unused' 'unused')
        $candidate = @(Get-FlingCatalogRows 'unused' 'unused')
        if ((Signature $baseline) -cne (Signature $candidate)) { throw 'Catalog output changed.' }
        $candidate
    }
    $gcmRows = @((Row 'Unique' 'unique'), (Row 'Duplicate' 'dup-A'), (Row 'dup-licate' 'dup-B'),
        (Row 'DUPLICATE' 'dup-C'), (Row 'Invalid Public' 'keep'), (Row 'GCM Only' 'last'))
    $public = @((PublicRow 'UNIQUE trainer'), (PublicRow 'duplicate'), (PublicRow 'Public Only'),
        (PublicRow 'Invalid Public' 'https://example.invalid/trainer/test/'), (PublicRow 'unique'))
    $publicDocument = [pscustomobject]@{schema=1;rows=$public}
    $r = @(Compare-Catalog)
    if (($r.game_name -join '|') -cne 'UNIQUE trainer|duplicate|Public Only|unique|Invalid Public|GCM Only' -or
        $r[0].gcm_url -cne 'unique' -or $r[0].version -cne 'v1' -or $r[1].PSObject.Properties['gcm_url'] -or
        $r[4].gcm_url -cne 'keep') { throw 'Unexpected catalog merge contract.' }
    $publicDocument.schema = 2
    if ((Signature @(Compare-Catalog)) -cne (Signature $gcmRows)) { throw 'Invalid public schema did not fall back.' }
    $publicDocument = [pscustomobject]@{schema=1;rows=@((PublicRow 'Invalid Public' 'http://flingtrainer.com/trainer/test/'))}
    $gcmRows = @()
    if (@(Compare-Catalog).Count) { throw 'Expected empty merge.' }
    'PASS ordered merge, singleton metadata, repeated normalized names, URL rejection, invalid schema and empty output'
    if (-not $measure) { return }
    $gcmRows = @(for ($i=0; $i -lt 4096; $i++) { Row "Game $i" "gcm/$i" })
    $publicDocument = [pscustomobject]@{schema=1;rows=@(for ($i=2048; $i -lt 6144; $i++) { PublicRow "Game $i" })}
    $expected = @(Compare-Catalog).Count
    if ($expected -ne 6144) { throw 'Unexpected large merge size.' }
    $proc = [Diagnostics.Process]::GetCurrentProcess()
    try {
        for ($pair=1; $pair -le 6; $pair++) {
            $order = if ($pair % 2) { 'Get-FlingCatalogRowsBaseline', 'Get-FlingCatalogRows' } else { 'Get-FlingCatalogRows', 'Get-FlingCatalogRowsBaseline' }
            foreach ($arm in $order) {
                $proc.Refresh()
                $cpu = $proc.TotalProcessorTime
                $allocated = [GC]::GetTotalAllocatedBytes($true)
                $wall = [Diagnostics.Stopwatch]::StartNew()
                $result = @(& $arm 'unused' 'unused')
                $wall.Stop()
                $bytes = [GC]::GetTotalAllocatedBytes($true) - $allocated
                $proc.Refresh()
                if ($result.Count -ne $expected) { throw 'Timed merge count changed.' }
                [pscustomobject]@{pair=$pair;arm=$arm;rows=$result.Count;allocatedBytes=$bytes;
                    cpuMs=($proc.TotalProcessorTime-$cpu).TotalMilliseconds;wallMs=$wall.Elapsed.TotalMilliseconds} | ConvertTo-Json -Compress
            }
        }
    } finally { $proc.Dispose() }
} $definition $Measure.IsPresent
