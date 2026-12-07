[CmdletBinding()]
param([switch]$Measure, [string]$ScratchRoot, [switch]$MeasureLocalLookup, [string]$LookupBaseline = 'HEAD')
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$lookupDefinition = $null
if ($MeasureLocalLookup) {
    if (-not $ScratchRoot) { throw 'MeasureLocalLookup requires ScratchRoot.' }
    $commit = git -C $root rev-parse --verify --end-of-options "$LookupBaseline^{commit}"
    if ($LASTEXITCODE -ne 0) { throw 'Cannot resolve lookup baseline.' }
    $source = git -C $root show "${commit}:PowerControl/Trainer/TrainerBackend.psm1"
    if ($LASTEXITCODE -ne 0) { throw 'Cannot read baseline TrainerBackend.' }
    $tokens = $errors = $null
    $ast = [Management.Automation.Language.Parser]::ParseInput(($source -join "`n"), [ref]$tokens, [ref]$errors)
    if ($errors.Count) { throw 'Cannot parse baseline TrainerBackend.' }
    $old = @($ast.EndBlock.Statements | Where-Object {
        $_ -is [Management.Automation.Language.FunctionDefinitionAst] -and $_.Name -ceq 'Find-LocalTrainer'
    })
    if ($old.Count -ne 1) { throw 'Expected exactly one baseline Find-LocalTrainer.' }
    $lookupDefinition = $old[0].Extent.Text -creplace '^function Find-LocalTrainer\b', 'function Find-LocalTrainerBaseline'
    "Disk lookup baseline: $commit (Find-LocalTrainer only; both arms use current helpers)"
}
$module = Import-Module (Join-Path $root 'PowerControl/Trainer/TrainerBackend.psm1') -Force -DisableNameChecking -PassThru

& $module {
    param($fixture, [bool]$measure, [string]$existingFixtureFile)
    $reads = [Collections.Generic.List[string]]::new()
    $normalized = [Collections.Generic.List[string]]::new()
    $measureBytes = $null
    $originalNameKey = (Get-Command Get-TrainerNameKey).ScriptBlock
    function Get-TrainerNameKey([string]$Name) {
        $normalized.Add($Name)
        & $originalNameKey $Name
    }
    function Read-TrainerJson([string]$Path, [long]$Limit) {
        $leaf = [IO.Path]::GetFileName($Path)
        if ($measureBytes) { return (ConvertFrom-TrainerJsonBytes $measureBytes[$leaf] $Path) }
        $reads.Add($leaf)
        switch ($leaf) {
            'gcm_info.json' { return @{ gcm_url = 'from-fresh-metadata' } }
            'fling_main.json' { return $catalog }
            'translations.json' { return $translations }
            default { throw "Unexpected read: $Path" }
        }
    }
    function Check($label, [bool]$snapshot, $metadata, $catalog, $translations, $expectedReads, $expectedResourceId, $expectedSteamId, $index) {
        $reads.Clear()
        $normalized.Clear()
        $record = @{ trainers = @{} }
        $local = @{ gameName = 'Fixture Game Trainer'; origin = 'fling_main'; folder = $fixture; path = (Join-Path $fixture 'Trainer.exe'); sha256 = 'fixture-sha' }
        $args = @{ Record = $record; Local = $local; DatabasePath = $fixture; Aliases = @(); ExecutablePath = '' }
        if ($snapshot) { $args.InventoryMetadata = $metadata }
        if ($null -ne $index) { $args.InventoryCatalogIndex = $index }
        Register-GcmTrainer @args
        $resource = @($record.trainers.Values)
        if ($resource.Count -ne 1 -or $resource[0].gcmResourceId -cne $expectedResourceId -or $resource[0].steamAppId -cne $expectedSteamId -or
            $resource[0].gcmInfoPath -cne (Join-Path $fixture 'gcm_info.json') -or $resource[0].sha256 -cne $local.sha256 -or
            ($reads -join ',') -cne $expectedReads -or @($normalized | Where-Object { $_ -ceq $local.gameName }).Count -ne 1) {
            throw "Inventory registration mismatch: $label (reads: $($reads -join ','))"
        }
        "PASS $label"
    }
    $catalog = @(@{ game_name = 'Other' }, @{ game_name = 'Fixture Game'; gcm_url = 'catalog-id' })
    $translations = @(@{ en_US = 'Other'; steam_id = 10 }, @{ en_US = 'Fixture Game'; steam_id = 20 })
    Check 'inventory reuses the parsed metadata' $true @{ gcm_url = 'inventory-id' } $catalog $translations 'translations.json' 'inventory-id' '20'
    Check 'missing ID uses the unique normalized catalog match' $true @{} $catalog $translations 'fling_main.json,translations.json' 'catalog-id' '20'
    Check 'ambiguous IDs stay unset' $true @{} ($catalog + $catalog) ($translations + $translations) 'fling_main.json,translations.json' '' ''
    Check 'registration without the inventory snapshot still reads metadata' $false $null $catalog $translations 'gcm_info.json,translations.json' 'from-fresh-metadata' '20'
    $index = @{}
    Check 'first inventory row reads each catalog once' $true @{} $catalog $translations 'fling_main.json,translations.json' 'catalog-id' '20' $index
    if (@($index.Values | Where-Object { $null -ne $_.ids }).Count -ne 0) { throw 'First lookup built the dictionary eagerly.' }
    $changed = @(@{ game_name = 'Fixture Game'; gcm_url = 'changed-id' })
    Check 'same rebuild uses the same optional catalog snapshot' $true @{} $changed $translations '' 'catalog-id' '20' $index
    if (@($index.Values | Where-Object { $null -ne $_.rows -or $null -eq $_.ids }).Count -ne 0) { throw 'Index did not release its parsed input after promotion.' }
    $newTranslations = @(@{ en_US = 'Fixture Game'; steam_id = 30 })
    Check 'selected row does not use the inventory catalog snapshot' $false $null $changed $newTranslations 'gcm_info.json,translations.json' 'from-fresh-metadata' '30'
    Check 'next rebuild reads the changed catalog' $true @{} $changed $translations 'fling_main.json,translations.json' 'changed-id' '20' @{}
    $index = @{}
    Check 'duplicate names remain ambiguous on the first scan' $true @{} ($catalog + $catalog) ($translations + $translations) 'fling_main.json,translations.json' '' '' $index
    Check 'indexed duplicates remain ambiguous after promotion' $true @{} $catalog $translations '' '' '' $index
    $index = @{}
    Check 'missing catalogs do not populate the index' $true @{} $null $null 'fling_main.json,translations.json' '' '' $index
    Check 'missing catalogs are retried on the next inventory row' $true @{} $catalog $translations 'fling_main.json,translations.json' 'catalog-id' '20' $index

    $expectedHash = (Get-FileHash -LiteralPath $existingFixtureFile -Algorithm SHA256).Hash.ToLowerInvariant()
    function Check-ExecutableBinding([string]$path, [string]$expected, [bool]$shouldSucceed, [int]$expectedReads) {
        $hashCalls = [Collections.Generic.List[string]]::new()
        function Get-FileHash([string]$LiteralPath, [string]$Algorithm) {
            $hashCalls.Add($LiteralPath)
            Microsoft.PowerShell.Utility\Get-FileHash -LiteralPath $LiteralPath -Algorithm $Algorithm
        }
        $record = @{ trainers = @{}; games = @{} }
        $local = @{ gameName = 'Fixture Game'; origin = 'fling_main'; folder = $fixture; path = (Join-Path $fixture 'Trainer.exe'); sha256 = 'fixture-sha' }
        $result = try {
            Register-GcmTrainer $record $local $fixture @('Fixture Game') $path -ExpectedExecutableSha256 $expected
            $true
        } catch {
            if ($_.Exception.Message -notmatch 'EXE') { throw }
            $false
        }
        if ($result -ne $shouldSucceed -or $hashCalls.Count -ne $expectedReads) { throw 'Final executable hash gate differs.' }
        if ($shouldSucceed) {
            $game = @($record.games.Values)[0]
            if ($record.games.Count -ne 1 -or $record.trainers.Count -ne 1 -or $game.executableSha256 -cne $expected -or
                -not $record.trainers.ContainsKey($game.resourceKey)) { throw 'Final digest and resource were not bound together.' }
        } elseif ($record.games.Count -or $record.trainers.Count) { throw 'Rejected registration changed the record.' }
    }
    Check-ExecutableBinding $existingFixtureFile $expectedHash $true 1
    Check-ExecutableBinding $existingFixtureFile ('0' * 64) $false 1
    Check-ExecutableBinding $existingFixtureFile '' $false 0
    $missing = Join-Path $fixture ([guid]::NewGuid().ToString('N') + '.exe')
    Check-ExecutableBinding $missing $expectedHash $false 0
    'PASS final executable binding uses one fresh digest and refuses changed, missing, or unbound files'

    # Compare the indexed and original lookup paths with distinct normalized names.
    $scale = 128
    $catalog = @(for ($i = 0; $i -lt $scale; ++$i) { @{ game_name = "Fixture $i"; gcm_url = "resource-$i" } })
    $translations = @(for ($i = 0; $i -lt $scale; ++$i) { @{ en_US = "Fixture $i"; steam_id = 1000 + $i } })
    function Run-Inventory($index) {
        $reads.Clear()
        $normalized.Clear()
        $record = @{ trainers = @{} }
        for ($i = 0; $i -lt $scale; ++$i) {
            Register-GcmTrainer $record @{ gameName = "Fixture $i Trainer"; origin = 'fling_main'; folder = $fixture; path = (Join-Path $fixture 'Trainer.exe'); sha256 = 'fixture-sha' } $fixture @() '' -InventoryMetadata @{} -InventoryCatalogIndex $index
        }
        $entries = @($record.trainers.Values | Sort-Object gameName | Select-Object gameName,gcmResourceId,steamAppId,sha256)
        @{ reads = $reads.Count; nameKeys = $normalized.Count; entries = (ConvertTo-Json -InputObject $entries -Compress) }
    }
    $scan = Run-Inventory $null
    $indexed = Run-Inventory @{}
    if ($scan.entries -cne $indexed.entries -or $scan.reads -ne (2 * $scale) -or $indexed.reads -ne 2 -or
        $scan.nameKeys -ne ($scale * (2 * $scale + 1)) -or $indexed.nameKeys -ne (5 * $scale)) {
        throw 'Indexed inventory differs from the original lookup or does repeated work.'
    }
    "PASS $scale rows: catalog reads $($scan.reads) -> $($indexed.reads); name normalizations $($scan.nameKeys) -> $($indexed.nameKeys)"
    if (-not $measure) { return }

    # Keep the validated JSON parser and registration logic; replace file IO only.
    $measureBytes = @{
        'fling_main.json' = @{ bytes = [Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -InputObject $catalog -Compress)) }
        'translations.json' = @{ bytes = [Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -InputObject $translations -Compress)) }
    }
    $nameKeyCounting = (Get-Command Get-TrainerNameKey).ScriptBlock
    Set-Item Function:Get-TrainerNameKey $originalNameKey
    $process = [Diagnostics.Process]::GetCurrentProcess()
    function Measure-Inventory([bool]$indexed, [int]$count, [int]$iterations) {
        $record = @{ trainers = @{} }
        $process.Refresh()
        $before = $process.TotalProcessorTime
        $timer = [Diagnostics.Stopwatch]::StartNew()
        for ($n = 0; $n -lt $iterations; ++$n) {
            $index = if ($indexed) { @{} }
            $record.trainers.Clear()
            for ($i = 0; $i -lt $count; ++$i) {
                Register-GcmTrainer $record $sample[$i] $fixture @() '' -InventoryMetadata @{} -InventoryCatalogIndex $index
            }
        }
        $timer.Stop()
        $process.Refresh()
        $cpu = ($process.TotalProcessorTime - $before).TotalMilliseconds
        if ($record.trainers.Count -ne $count) { throw 'Timed inventory lost rows.' }
        foreach ($row in $record.trainers.Values) {
            if ($row.gameName -cnotmatch '^Fixture ([0-9]+) Trainer$' -or $row.gcmResourceId -cne "resource-$($Matches[1])" -or
                $row.steamAppId -cne [string](1000 + [int]$Matches[1])) { throw 'Timed inventory returned wrong IDs.' }
        }
        [ordered]@{ cpuMs = $cpu; wallMs = $timer.Elapsed.TotalMilliseconds }
    }
    $sample = @(for ($i = 0; $i -lt $scale; ++$i) {
        @{ gameName = "Fixture $i Trainer"; origin = 'fling_main'; folder = $fixture; path = (Join-Path $fixture 'Trainer.exe'); sha256 = 'fixture-sha' }
    })
    try {
        foreach ($count in 1, $scale) {
            $iterations = if ($count -eq 1) { $scale } else { 1 }
            $null = Measure-Inventory $false $count $iterations
            $null = Measure-Inventory $true $count $iterations
            $pairs = @(for ($pair = 0; $pair -lt 6; ++$pair) {
                if ($pair % 2 -eq 0) {
                    $scan = Measure-Inventory $false $count $iterations
                    $indexed = Measure-Inventory $true $count $iterations
                    $order = 'scan-index'
                } else {
                    $indexed = Measure-Inventory $true $count $iterations
                    $scan = Measure-Inventory $false $count $iterations
                    $order = 'index-scan'
                }
                if ($scan.cpuMs -le 0 -or $indexed.cpuMs -le 0) { throw 'Process CPU resolution did not cover the timed batch.' }
                [ordered]@{ order = $order; scan = $scan; indexed = $indexed }
            })
            [ordered]@{ rowsPerCatalog = $scale; inventoryRows = $count; iterationsPerArm = $iterations; pairs = $pairs } | ConvertTo-Json -Depth 6 -Compress
        }
    } finally {
        $process.Dispose()
        Set-Item Function:Get-TrainerNameKey $nameKeyCounting
    }
} $root ([bool]$Measure) $PSCommandPath

& $module {
    param($fixture)
    $io = @{ sourceReads = 0; snapshotReads = 0; writes = 0; source = $null; snapshots = @{} }
    function CatalogBytes([string]$json) {
        $bytes = [Text.Encoding]::UTF8.GetBytes($json)
        $sha = [Security.Cryptography.SHA256]::Create()
        try { @{ exists = $true; bytes = $bytes; hash = [BitConverter]::ToString($sha.ComputeHash($bytes)).Replace('-', '').ToLowerInvariant() } }
        finally { $sha.Dispose() }
    }
    function Get-TrainerJsonBytes([string]$Path) { $io.sourceReads++; $io.source }
    function Read-TrainerJson([string]$Path) { $io.snapshotReads++; $io.snapshots[$Path] }
    function Write-TrainerJson([string]$Path, $Value) { $io.writes++; $io.snapshots[$Path] = $Value }
    $database = Join-Path $fixture 'catalog-memory-fixture'
    $otherDatabase = Join-Path $fixture 'catalog-memory-other-fixture'
    $io.source = CatalogBytes '[{"en_US":"Game A","steam_id":20}]'
    $original = @(Get-GcmCatalogRows $database 'translations.json')
    $same = @(Get-GcmCatalogRows $database 'translations.json')
    if ($original.Count -ne 1 -or $same.Count -ne 1 -or $original[0].en_US -cne 'Game A' -or
        -not [object]::ReferenceEquals($original[0], $same[0]) -or $io.sourceReads -ne 2 -or $io.snapshotReads -ne 1 -or $io.writes -ne 1) {
        throw 'A catalog cache hit must use fresh file identity and reuse validated rows.'
    }
    $changed = CatalogBytes '[{"en_US":"Game B","steam_id":30}]'
    if ($io.source.bytes.Length -ne $changed.bytes.Length) { throw 'Fixture must exercise equal-length changes.' }
    $io.source = $changed
    $new = @(Get-GcmCatalogRows $database 'translations.json')
    $other = @(Get-GcmCatalogRows $otherDatabase 'translations.json')
    if ($new.Count -ne 1 -or $other.Count -ne 1 -or $new[0].en_US -cne 'Game B' -or [object]::ReferenceEquals($new[0], $other[0]) -or
        $io.sourceReads -ne 4 -or $io.snapshotReads -ne 3 -or $io.writes -ne 3) { throw 'Changed bytes or another path reused the wrong catalog.' }
    foreach ($source in (CatalogBytes '{"en_US":"Game C","steam_id":40}'), @{exists=$false; bytes=$null; hash='missing'}) {
        $io.source = $source
        $fallback = @(Get-GcmCatalogRows $database 'translations.json')
        if ($fallback.Count -ne 1 -or $fallback[0].en_US -cne 'Game B' -or $io.writes -ne 3) { throw 'Invalid or missing catalog did not use last validated snapshot.' }
    }
    if ($io.sourceReads -ne 6 -or $io.snapshotReads -ne 5) { throw 'Catalog fallback bypassed the source or snapshot read.' }
    'PASS catalog cache uses fresh SHA, isolates paths and falls back on invalid or missing inputs'
} $root

& $module {
    param($fixture)
    $catalogs = @{
        'fling_main.json' = @(
            @{gcm_url='GCM/one'; game_name='Fixture One Trainer'},
            @{gcm_url='GCM/two'; game_name='Fixture Two'},
            @{gcm_url='GCM/case'; game_name='Lower'},
            @{gcm_url='GCM/CASE'; game_name='Upper'})
        'fling_archive.json' = @(@{gcm_url='GCM/one'; game_name='Fixture One'})
        'gcm_trainers.json' = @(@{gcm_url='GCM/two'; game_name='Unrelated'})
    }
    $catalogs['fling_main.json'] += @(for ($i = 0; $i -lt 128; ++$i) { @{gcm_url="Scale/$i"; game_name="Fixture $i"} })
    $reads = [Collections.Generic.List[string]]::new()
    function Get-GcmCatalogRows([string]$DatabasePath, [string]$Name) {
        if ($DatabasePath -cne $fixture) { throw "Unexpected catalog: $DatabasePath" }
        $reads.Add($Name)
        $catalogs[$Name]
    }
    function Read-OriginalName([string]$id) {
        $rows = @(foreach ($kind in 'fling_main.json','fling_archive.json','gcm_trainers.json') {
            Get-GcmCatalogRows $fixture $kind | Where-Object { [string](Get-TrainerProperty $_ 'gcm_url' '') -ceq $id }
        })
        $keys = @($rows | ForEach-Object { Get-TrainerNameKey ([string](Get-TrainerProperty $_ 'game_name' '')) } | Select-Object -Unique)
        if ($keys.Count -eq 1) { return [string](Get-TrainerProperty $rows[0] 'game_name' '') }
        return ''
    }
    $query = @('GCM/one','GCM/one','GCM/two','GCM/case','GCM/CASE','GCM/Case','GCM/missing') + @(0..127 | ForEach-Object { "Scale/$_" })
    $baseline = @(foreach ($id in $query) { Read-OriginalName $id })
    $oldReads = $reads.Count
    $reads.Clear()
    $state = @{}
    $actual = @(for ($i = 0; $i -lt $query.Count; ++$i) {
        Get-TrainerLocalResourceName $fixture $query[$i] $state
        if ($i -lt 2 -and $state.ContainsKey('index')) { throw 'Single resource eagerly built an index.' }
    })
    if ((ConvertTo-Json -InputObject $actual -Compress) -cne (ConvertTo-Json -InputObject $baseline -Compress) -or
        $reads.Count -ne 3 -or $state.ContainsKey('rows') -or $actual[0] -cne 'Fixture One Trainer' -or $actual[2] -cne '' -or
        $actual[3] -cne 'Lower' -or $actual[4] -cne 'Upper' -or $actual[5] -cne '' -or $actual[6] -cne '') {
        throw 'Local resource index differs from the original matching rules.'
    }
    $catalogs['fling_main.json'][0].game_name = 'Updated Game'
    $catalogs['fling_archive.json'] = @()
    if ((Get-TrainerLocalResourceName $fixture 'GCM/one' @{}) -cne 'Updated Game' -or $reads.Count -ne 6) {
        throw 'A new local scan did not reread the catalogs.'
    }
    "PASS local resource lookup: $($query.Count) queries match the original, $oldReads catalog reads reduced to 3 per scan"
} $root

if ($ScratchRoot) {
    $scratch = Get-Item -LiteralPath $ScratchRoot -Force
    $workspace = [IO.DirectoryInfo]::new($root).Parent.Parent.Parent.FullName
    if ($scratch -isnot [IO.DirectoryInfo] -or -not $scratch.FullName.StartsWith($workspace + '\', [StringComparison]::OrdinalIgnoreCase)) {
        throw 'ScratchRoot must be an existing directory inside the workspace.'
    }
    & $module { param($p) Assert-TrainerNotReparse $p } $scratch.FullName
    $run = Join-Path $scratch.FullName ('trainer-catalog-fixture-' + [guid]::NewGuid().ToString('N'))
    $null = New-Item -Path $run -ItemType Directory -ErrorAction Stop
    try {
        & $module {
            param($run, $lookupDefinition)
            $library = Join-Path $run 'library'
            $db = Join-Path $run 'db'
            $null = New-Item -Path $library,$db -ItemType Directory
            function Put-Json([string]$path, $value) {
                [IO.File]::WriteAllText($path, (ConvertTo-Json -InputObject $value -Compress), [Text.UTF8Encoding]::new($false))
            }
            $pe = [byte[]]::new(128)
            $pe[0] = 0x4d; $pe[1] = 0x5a; $pe[60] = 80; $pe[80] = 0x50; $pe[81] = 0x45
            function Add-Trainer([string]$name, [string]$id) {
                $folder = Join-Path $library $name
                $null = New-Item -Path $folder -ItemType Directory
                Put-Json (Join-Path $folder 'gcm_info.json') @{game_name='Fixture Match';gcm_url=$id;origin='fling_main';extension='Trainer.exe'}
                $path = Join-Path $folder 'Trainer.exe'
                [IO.File]::WriteAllBytes($path, $pe)
                $path
            }
            if ($lookupDefinition) {
                . ([scriptblock]::Create($lookupDefinition))
                $expected = Add-Trainer 'Target' 'GCM/target'
                Put-Json (Join-Path $db 'fling_main.json') @(foreach ($i in 0..127) {
                    if ($i -eq 0) { @{game_name='Fixture Match';gcm_url='GCM/target'} }
                    else { @{game_name="Other $i";gcm_url="GCM/other-$i"} }
                })
                foreach ($name in 'fling_archive.json','gcm_trainers.json') { Put-Json (Join-Path $db $name) @() }
                function Invoke-LookupBatch([string]$command, [int]$iterations) {
                    for ($i = 0; $i -lt $iterations; $i++) {
                        $result = & $command @($library) @('Fixture Match') $db
                        if ($result.path -cne $expected) { throw "$command selected a different Trainer." }
                    }
                }
                $baseline = 'Find-LocalTrainerBaseline'
                $candidate = 'Find-LocalTrainer'
                $proc = [Diagnostics.Process]::GetCurrentProcess()
                try {
                    foreach ($folders in 1, 64) {
                        if ($folders -gt 1) {
                            foreach ($i in 1..($folders - 1)) { $null = Add-Trainer "Other-$i" "GCM/other-$i" }
                        }
                        & {
                            $catalogCalls = [Collections.Generic.List[string]]::new()
                            $realCatalog = (Get-Command Get-GcmCatalogRows).ScriptBlock
                            function Get-GcmCatalogRows([string]$DatabasePath, [string]$Name) {
                                $catalogCalls.Add($Name)
                                & $realCatalog $DatabasePath $Name
                            }
                            Invoke-LookupBatch $baseline 1
                            $before = $catalogCalls.Count
                            $catalogCalls.Clear()
                            Invoke-LookupBatch $candidate 1
                            if ($before -ne 3 * $folders -or $catalogCalls.Count -ne 3) { throw 'Unexpected catalog call counts.' }
                            "PASS disk lookup: $folders folders, same selected file, catalog calls $before -> $($catalogCalls.Count)"
                        }
                        $iterations = if ($folders -eq 1) { 32 } else { 8 }
                        for ($pair = 1; $pair -le 4; $pair++) {
                            $order = if ($pair % 2) { $baseline, $candidate } else { $candidate, $baseline }
                            foreach ($command in $order) {
                                $proc.Refresh()
                                $before = $proc.TotalProcessorTime
                                $clock = [Diagnostics.Stopwatch]::StartNew()
                                Invoke-LookupBatch $command $iterations
                                $clock.Stop()
                                $proc.Refresh()
                                [pscustomobject]@{
                                    Folders = $folders; Pair = $pair; Arm = $command; Scans = $iterations
                                    CpuMs = [math]::Round(($proc.TotalProcessorTime - $before).TotalMilliseconds, 2)
                                    WallMs = [math]::Round($clock.Elapsed.TotalMilliseconds, 2)
                                } | ConvertTo-Json -Compress
                            }
                        }
                    }
                } finally { $proc.Dispose() }
                return
            }
            $a = Add-Trainer 'A' 'GCM/owner'
            $b = Add-Trainer 'B' 'GCM/other'
            $null = Add-Trainer 'C' 'GCM/Unknown'
            $main = Join-Path $db 'fling_main.json'
            $archive = Join-Path $db 'fling_archive.json'
            Put-Json $main @(@{game_name='Fixture Match';gcm_url='GCM/owner'},@{game_name='Unrelated';gcm_url='GCM/other'})
            Put-Json $archive @(@{game_name='Fixture Match';gcm_url='GCM/unknown'})
            $catalogCalls = [Collections.Generic.List[string]]::new()
            $realCatalog = (Get-Command Get-GcmCatalogRows).ScriptBlock
            function Get-GcmCatalogRows([string]$DatabasePath, [string]$Name) {
                $catalogCalls.Add($Name)
                & $realCatalog $DatabasePath $Name
            }
            function Find-Fixture([string]$title) {
                $catalogCalls.Clear()
                $found = Find-LocalTrainer @($library) @($title) $db
                if (($catalogCalls -join ',') -cne 'fling_main.json,fling_archive.json,gcm_trainers.json') { throw 'Expected one read per catalog per scan.' }
                $found
            }
            if ((Find-Fixture 'Fixture Match').path -cne $a -or (Find-Fixture 'Unrelated').path -cne $b) {
                throw 'Real local scan matched the display title instead of the exact resource ID.'
            }
            Put-Json $archive @(@{game_name='Conflicting Name';gcm_url='GCM/owner'})
            if (Find-Fixture 'Fixture Match') { throw 'Conflicting catalog still selected a file.' }
            Put-Json $main @(@{game_name='Fixture Match';gcm_url='GCM/other'})
            if ((Find-Fixture 'Fixture Match').path -cne $b) { throw 'Next scan did not see new catalog bytes.' }
            $null = Add-Trainer 'D' 'GCM/other'
            $ambiguous = $false
            try { $null = Find-Fixture 'Fixture Match' } catch { if ($_.Exception.Message -notmatch '多个') { throw }; $ambiguous = $true }
            if (-not $ambiguous) { throw 'Two same-priority local files were not rejected.' }
            'PASS disk-backed local scan: exact IDs, conflict, changed catalog and same-priority ambiguity'
        } $run $lookupDefinition
    } finally {
        $owned = (Resolve-Path -LiteralPath $run).ProviderPath
        if ($owned -ine $run -or (Split-Path -Parent $owned) -ine $scratch.FullName -or (Split-Path -Leaf $owned) -cnotmatch '^trainer-catalog-fixture-[0-9a-f]{32}$') {
            throw "Unsafe fixture cleanup target: $owned"
        }
        & $module { param($p) Assert-TrainerNotReparse $p } $owned
        if (Get-ChildItem -LiteralPath $owned -Recurse -Force -Attributes ReparsePoint | Select-Object -First 1) { throw 'Fixture unexpectedly contains a link.' }
        Remove-Item -LiteralPath $owned -Recurse -Force -ErrorAction Stop
        if (Test-Path -LiteralPath $owned) { throw 'Fixture cleanup did not complete.' }
        'PASS owned disk fixture removed'
    }
}
