#Requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$CandidateRepo,
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}\z')][string]$ExpectedCommit,
    [Parameter(Mandatory)][string]$ScratchRoot,
    [switch]$FullPackage
)

$ErrorActionPreference = 'Stop'
foreach ($name in 'GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_COMMON_DIR') {
    if ([Environment]::GetEnvironmentVariable($name, 'Process')) { throw "Clear $name before running an isolated rehearsal." }
}
$CandidateRepo = (Resolve-Path -LiteralPath $CandidateRepo).ProviderPath
$ScratchRoot = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($ScratchRoot)
foreach ($protected in @($CandidateRepo, (Split-Path -Parent $PSScriptRoot))) {
    $dir = [IO.Path]::TrimEndingDirectorySeparator($protected)
    if ($ScratchRoot.Equals($dir, [StringComparison]::OrdinalIgnoreCase) -or
        $ScratchRoot.StartsWith($dir + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) {
        throw 'ScratchRoot must be outside both the candidate repository and the source of this entry point.'
    }
}
for ($dir = [IO.DirectoryInfo]::new($ScratchRoot); $dir; $dir = $dir.Parent) {
    if ($dir.Exists -and ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw "ScratchRoot must not traverse a junction or symbolic link: $($dir.FullName)"
    }
}
if (Test-Path -LiteralPath $ScratchRoot) { throw 'ScratchRoot must be a new directory.' }
$resolved = & git -C $CandidateRepo rev-parse --verify "$ExpectedCommit^{commit}"
if ($LASTEXITCODE -ne 0 -or $resolved -cne $ExpectedCommit) { throw 'Candidate commit is not available in the source repository.' }

New-Item -ItemType Directory -Path $ScratchRoot | Out-Null
$source = Join-Path $ScratchRoot 'Mainline/YeManCC-source/YeManCC'
$receiptName = if ($FullPackage) { 'local-ci-full-package.json' } else { 'local-ci-precheck.json' }
$steps = [Collections.Generic.List[object]]::new()
$receipt = [ordered]@{
    status = 'FAIL'; commit = $ExpectedCommit; checkout = $source; version = $null
    started = [DateTimeOffset]::UtcNow; toolset = $null; frontend = 'NOT_RUN'; github = 'NOT_RUN'
    nativeCompile = 'NOT_RUN'; packageBuild = 'NOT_RUN'; packageReadback = 'NOT_RUN'; fixtureValidation = 'NOT_RUN'
    steps = $steps
}
$previousEnv = @{}
$inCheckout = $false

function Invoke-RehearsalPhase([string]$Name, [scriptblock]$Body) {
    $started = [DateTimeOffset]::UtcNow
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $result = 'FAIL'
    Write-Host "[$($started.ToString('o'))] $Name"
    try {
        & $Body
        $result = 'PASS'
    } finally {
        $steps.Add([ordered]@{ name = $Name; started = $started; seconds = [math]::Round($clock.Elapsed.TotalSeconds, 3); status = $result })
    }
}

function Set-RehearsalEnv([string]$Name, [string]$Value) {
    if (!$previousEnv.ContainsKey($Name)) { $previousEnv[$Name] = [Environment]::GetEnvironmentVariable($Name, 'Process') }
    [Environment]::SetEnvironmentVariable($Name, $Value, 'Process')
}

function Assert-RehearsalCheckout([switch]$AfterBuild) {
    $head = & git -C $source rev-parse HEAD
    if ($LASTEXITCODE -ne 0 -or $head -cne $ExpectedCommit) { throw 'Local release checkout drifted.' }
    $changes = @(& git -C $source status --porcelain=v1 --untracked-files=no)
    if ($LASTEXITCODE -ne 0) { throw 'Could not read the rehearsal checkout status.' }
    if (!$AfterBuild) {
        if ($changes.Count) { throw 'Tracked candidate sources changed before the FastRelease build.' }
        return
    }
    $receipt['postBuildTrackedChanges'] = $changes
    # FastRelease refreshes tracked payloads in its disposable checkout. Permit
    # only in-place writes to known generated files, never edits to source,
    # deletions or staging. The immutable Git tree (not these bytes) is archived.
    $generatedOutputs = @(
        'CustomSteamLibrary/CustomSteamLibrary.exe', 'CustomSteamLibrary/SteamArtworkLab.exe',
        'CustomSteamLibrary/package-manifest.json',
        'PowerControl/battery-host/YeManBatteryHost.dll', 'PowerControl/battery-host/battery-host.payload.json',
        'PowerControl/decky/plugins/ymcc-sidebar/dist/index.js',
        'PowerControl/light-setter/YeManLightSetter.dll', 'PowerControl/light-setter/YeManLightSetter.exe',
        'PowerControl/light-setter/YeManLightSetter.pdb', 'PowerControl/light-setter/YeManLightDeviceCore.dll',
        'PowerControl/redist/HIDMaestroSetup.dll', 'PowerControl/redist/HIDMaestroSetup.exe',
        'PowerControl/redist/HIDMaestroSetup.deps.json', 'PowerControl/redist/HIDMaestroSetup.runtimeconfig.json',
        'PowerControl/redist/HIDMaestroSetup.manifest.json'
    )
    foreach ($change in $changes) {
        if (!$change.StartsWith(' M ', [StringComparison]::Ordinal) -or $change.Substring(3) -cnotin $generatedOutputs) {
            throw "Unexpected tracked change during FastRelease: $change"
        }
    }
}

try {
    Invoke-RehearsalPhase 'checkout' {
        New-Item -ItemType Directory -Path (Split-Path -Parent $source) | Out-Null
        # Share Git objects, not working files. Keep the candidate ref alive for the whole run.
        & git clone --shared --no-checkout -- $CandidateRepo $source
        if ($LASTEXITCODE -ne 0) { throw 'Local release clone failed.' }
        & git -C $source remote remove origin
        if ($LASTEXITCODE -ne 0) { throw 'Could not remove the local clone remote.' }
        & git -C $source checkout --detach $ExpectedCommit
        if ($LASTEXITCODE -ne 0) { throw 'Local release checkout failed.' }
        Assert-RehearsalCheckout
        foreach ($relative in 'node_modules','src/version.ts','native/version.h') {
            if (Test-Path -LiteralPath (Join-Path $source $relative)) { throw "Checkout is not clean: $relative" }
        }
    }
    Push-Location -LiteralPath $source
    $inCheckout = $true
    Set-RehearsalEnv YEMAN_WORKSPACE_ROOT $ScratchRoot

    $version = Invoke-RehearsalPhase 'candidate-inputs' {
        . (Join-Path $source 'tools/release-version-readback.ps1')
        $candidateVersion = Assert-YmccExportSourceVersion -ProjectRoot $source -ExpectedCommit $ExpectedCommit
        if (!(Test-Path -LiteralPath (Join-Path $source "docs/release-notes/v$candidateVersion.md") -PathType Leaf)) {
            throw "Release notes missing for $candidateVersion."
        }
        & (Join-Path $source 'tools/verify-fan-release-inputs.ps1') -ExpectedCommit $ExpectedCommit | Out-Host
        & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $source 'tools/verify-source-release-inputs.ps1') | Out-Host
        if ($LASTEXITCODE -ne 0) { throw 'Clean Git release inputs are missing or changed.' }
        $candidateVersion
    }
    $receipt.version = $version
    if ($FullPackage) {
        Invoke-RehearsalPhase 'offline-publication-gates' {
            $receipt['offlineGates'] = & (Join-Path $source 'tools/test-local-release-gates.ps1') -EvidenceDir $ScratchRoot -ExpectedCommit $ExpectedCommit -Version $version
            if ($receipt.offlineGates.status -cne 'PASS_OFFLINE_RELEASE_GATES') { throw 'Offline publication gates failed.' }
            $receipt['readbackCases'] = & (Join-Path $source 'tools/test-release-readback-retry.ps1') -EvidenceDir $ScratchRoot
            if ($receipt.readbackCases.status -cne 'PASS_READBACK_RETRY') { throw 'Published-asset fault checks failed.' }
        }
    }

    $msvc = Invoke-RehearsalPhase 'msvc' {
        $envFile = Join-Path $ScratchRoot 'local-msvc.env'
        $info = & (Join-Path $source 'tools/enter-release-msvc.ps1') -EvidenceDir $ScratchRoot -GitHubEnvFile $envFile
        foreach ($line in Get-Content -LiteralPath $envFile) {
            $separator = $line.IndexOf('=')
            if ($separator -le 0) { throw 'Invalid compiler environment entry.' }
            Set-RehearsalEnv $line.Substring(0, $separator) $line.Substring($separator + 1)
        }
        # MSVC x64 is the compiler lane, not an override of managed OutputPath.
        Set-RehearsalEnv Platform ''
        $info | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $ScratchRoot 'msvc.json') -Encoding utf8
        $info
    }
    $receipt.toolset = $msvc.toolset
    if ($FullPackage) {
        Invoke-RehearsalPhase 'installer-inputs' {
            $receipt['installerInputs'] = & (Join-Path $source 'tools/test-local-installer-inputs.ps1')
            if ($receipt.installerInputs.status -cne 'INSTALLER_INPUTS_VERIFIED') { throw 'Local installer inputs were not verified.' }
        }
        Invoke-RehearsalPhase 'generated-inputs' {
            & (Join-Path $source 'tools/test-release-generated-inputs.ps1') -EvidenceDir $ScratchRoot | Out-Host
        }
        Invoke-RehearsalPhase 'driver-upgrade-rehearsal' {
            $driverEvidence = Join-Path $ScratchRoot 'driver-upgrade'
            & pwsh -NoProfile -File (Join-Path $source 'tools/test-local-driver-upgrade.ps1') -EvidenceDir $driverEvidence | Out-Host
            if ($LASTEXITCODE) { throw 'Local input module upgrade rehearsal failed.' }
            $receipt['driverUpgrade'] = Get-Content -LiteralPath (Join-Path $driverEvidence 'result.json') -Raw | ConvertFrom-Json
            if ($receipt.driverUpgrade.status -cne 'PASS') { throw 'Unconfirmed driver upgrade rehearsal.' }
            Assert-RehearsalCheckout
        }
        Invoke-RehearsalPhase 'managed-output-lane' {
            $properties = & dotnet msbuild InputHost/YeManInputHost.csproj -nologo -p:Configuration=Release -getProperty:Platform,PlatformTarget,OutputPath
            if ($LASTEXITCODE -ne 0) { throw 'InputHost output-lane evaluation failed.' }
            $properties = ($properties -join "`n") | ConvertFrom-Json
            if ($properties.Properties.PlatformTarget -ne 'x64' -or $properties.Properties.OutputPath -ne 'bin\Release\net10.0-windows\') {
                throw 'InputHost must use the same x64 output lane as the hosted release.'
            }
        }
    }
    Invoke-RehearsalPhase 'frontend-precheck' {
        $fixtureDir = Join-Path $ScratchRoot 'ReleaseFixtureTemp'
        New-Item -ItemType Directory -Path $fixtureDir | Out-Null
        Set-RehearsalEnv YMCC_LOCAL_RELEASE_FIXTURE_ROOT $fixtureDir
        & (Join-Path $source 'tools/test-release-frontend.ps1') -EvidenceDir $fixtureDir
        Assert-RehearsalCheckout
    }
    $receipt.frontend = 'PASS'
    if ($FullPackage) {
        Invoke-RehearsalPhase 'updater-recovery' {
            & (Join-Path $source 'tools/test-release-updater.ps1') -EvidenceDir $ScratchRoot | Out-Host
            Assert-RehearsalCheckout
        }
        Invoke-RehearsalPhase 'updater-old-config' {
            & (Join-Path $source 'tools/updater_resume_native_selftest.ps1') -ConfigStormOnly -OutputRoot (Join-Path $ScratchRoot 'updater-release/config') | Out-Host
            Assert-RehearsalCheckout
        }
        Invoke-RehearsalPhase 'updater-relaunch-cycle' {
            $cycleRoot = Join-Path $ScratchRoot 'updater-release/relaunch'
            & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $source 'tools/updater_relaunch_cycle_selftest.ps1') -OutputRoot $cycleRoot | Out-Host
            if ($LASTEXITCODE -ne 0) { throw 'Isolated upgrade rollback and relaunch failed.' }
            $records = @(Get-ChildItem -LiteralPath $cycleRoot -Recurse -File -Filter 'cycle.json')
            if ($records.Count -ne 1) { throw 'Expected exactly one relaunch record.' }
            $cycle = Get-Content -LiteralPath $records[0].FullName -Raw -Encoding utf8 | ConvertFrom-Json
            if ($cycle.status -cne 'UPDATER_RELAUNCH_CYCLE_OK' -or $cycle.version -cne $version -or
                $cycle.source -cne (Get-FileHash -LiteralPath (Join-Path $source 'native/main.cpp')).Hash -or
                $cycle.rounds.Count -ne 2 -or $cycle.rounds[0].recovery -ne $cycle.rounds[1].parent -or
                $cycle.rounds[0].state -cne 'rolled-back' -or $cycle.rounds[1].state -cne 'committed') {
                throw 'Relaunch test is not bound to the current source, version and recovery process.'
            }
            $receipt['relaunchCycle'] = $cycle
            Assert-RehearsalCheckout
        }
        Invoke-RehearsalPhase 'fastrelease-build-and-package' {
            $receipt.nativeCompile = 'NOT_CONFIRMED'; $receipt.packageBuild = 'NOT_CONFIRMED'
            & (Join-Path $source 'tools/publish.ps1') -WorkspaceRoot $ScratchRoot -FastRelease -ExpectedVersion $version -ExpectedCommit $ExpectedCommit
            if ($LASTEXITCODE -ne 0) { throw "FastRelease failed: $LASTEXITCODE" }
            $receipt.nativeCompile = 'PASS'; $receipt.packageBuild = 'PASS'
        }
        Invoke-RehearsalPhase 'package-readback' {
            $receipt.packageReadback = 'NOT_CONFIRMED'
            Assert-RehearsalCheckout -AfterBuild
            & (Join-Path $source 'tools/test-release-outputs.ps1') -WorkspaceRoot $ScratchRoot | Out-Host
            $manifest = Get-Content -LiteralPath (Join-Path $ScratchRoot 'Release/version.json') -Raw -Encoding utf8 | ConvertFrom-Json
            if ($manifest.version -cne $version -or $manifest.releaseMode -cne 'fast' -or $manifest.fixtureValidation -cne 'NOT_RUN') {
                throw 'Local package does not declare the candidate version and FastRelease scope.'
            }
            $identityPath = Join-Path $ScratchRoot 'Build/Validation/ExportIdentity/PACKAGE-VERSION-READBACK.json'
            $identity = Get-Content -LiteralPath $identityPath -Raw -Encoding utf8 | ConvertFrom-Json
            $zipPath = Join-Path $ScratchRoot 'Release/Packages/YeManCC.zip'
            $hash = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash
            if ($identity.version -cne $version -or $identity.zipSha256 -ine $hash -or $manifest.sha256 -ine $hash) {
                throw 'Local program ZIP hash or version disagrees with FastRelease readback.'
            }
            & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $source 'tools/fan_host_path_gate.ps1') -ProjectRoot $source -ReleaseZip $zipPath
            if ($LASTEXITCODE -ne 0) { throw 'Local program ZIP failed the Fan Host V2 gate.' }
            $receipt['programZip'] = $zipPath
            $receipt['identity'] = $identity
            $receipt.packageReadback = 'PASS'
        }
        Invoke-RehearsalPhase 'package-install-rollback' {
            $inputZip = $receipt.programZip
            $log = Join-Path $ScratchRoot 'updater-release/package-install-rollback.log'
            & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $source 'tools/updater_install_chain_selftest.ps1') -PackagePath $inputZip -ManifestPath (Join-Path $ScratchRoot 'Release/version.json') | Tee-Object -FilePath $log | Out-Host
            if ($LASTEXITCODE -ne 0 -or !(Select-String -LiteralPath $log -Pattern '^updater install chain self-test: PASS$' -Quiet) -or
                (Get-FileHash -LiteralPath $inputZip).Hash -ine $receipt.identity.zipSha256) {
                throw 'Candidate ZIP did not pass the isolated file transaction and rollback tests.'
            }
            $receipt['packageInstallRollback'] = [ordered]@{status='PASS';zipSha256=$receipt.identity.zipSha256;systemActions='NOT_RUN'}
            Assert-RehearsalCheckout -AfterBuild
        }
        Invoke-RehearsalPhase 'release-attachments' {
            & (Join-Path $source 'tools/new-release-attachments.ps1') -WorkspaceRoot $ScratchRoot -Version $version -ExpectedCommit $ExpectedCommit -Mode local
            & (Join-Path $source 'tools/test-release-declaration.ps1') -WorkspaceRoot $ScratchRoot -Version $version | Out-Host
            $receipt['attachments'] = & (Join-Path $source 'tools/test-release-attachments.ps1') -WorkspaceRoot $ScratchRoot -Version $version -ExpectedCommit $ExpectedCommit
            Assert-RehearsalCheckout -AfterBuild
        }
        Invoke-RehearsalPhase 'isolated-delivery' {
            $receipt['delivery'] = & (Join-Path $source 'tools/test-local-release-delivery.ps1') -ScratchRoot $ScratchRoot -Version $version -ExpectedCommit $ExpectedCommit
            if ($receipt.delivery.status -cne 'LOCAL_DELIVERY_VERIFIED') { throw 'Isolated installer and quick export handoff failed.' }
            Assert-RehearsalCheckout -AfterBuild
        }
        $receipt.status = 'PASS_LOCAL_FULL_PACKAGE'
    } else {
        $receipt.status = 'PASS_LOCAL_CI_PRECHECK_ONLY'
    }
} catch {
    $receipt['error'] = $_.Exception.Message
    throw
} finally {
    if ($inCheckout) { Pop-Location }
    foreach ($name in $previousEnv.Keys) { [Environment]::SetEnvironmentVariable($name, $previousEnv[$name], 'Process') }
    $receipt['completed'] = [DateTimeOffset]::UtcNow
    $receipt | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath (Join-Path $ScratchRoot $receiptName) -Encoding utf8
}
[pscustomobject]$receipt
