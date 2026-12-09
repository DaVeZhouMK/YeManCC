#Requires -Version 7.0
[CmdletBinding()]
param([Parameter(Mandatory)][string]$EvidenceDir)

$ErrorActionPreference = 'Stop'
$EvidenceDir = (Resolve-Path -LiteralPath $EvidenceDir).Path
$root = Split-Path $PSScriptRoot
$previousEnv = @{}
$fanEnv = @{
    YMCC_FAN_AUTO_APP_SOURCE = Join-Path $root 'src/App.vue'
    YMCC_FAN_AUTO_CASE = 'FAN-PUBLIC-RETRY'
    YMCC_FAN_NATIVE_WAIT_CASE = 'pending native state disappears temporarily'
    pnpm_config_verify_deps_before_run = 'false'
}
Push-Location -LiteralPath $root
try {
    foreach ($key in $fanEnv.Keys) {
        $previousEnv[$key] = [Environment]::GetEnvironmentVariable($key, 'Process')
        [Environment]::SetEnvironmentVariable($key, $fanEnv[$key], 'Process')
    }

    # The worker publisher reads this template and every indexed child file before the host rebuild.
    $childRoot = Join-Path $root 'CustomSteamLibrary'
    $childManifest = Get-Content -LiteralPath (Join-Path $childRoot 'package-manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    if (!@($childManifest.fileIndex).Count) { throw 'Steam child package input manifest is empty.' }
    foreach ($entry in $childManifest.fileIndex) {
        $inputPath = [IO.Path]::GetFullPath((Join-Path $childRoot ([string]$entry.path)))
        if (!$inputPath.StartsWith($childRoot + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase) -or
            !(Test-Path -LiteralPath $inputPath -PathType Leaf)) {
            throw "Steam child package build input is missing or invalid: $($entry.path)"
        }
    }

    $generated = @('src/version.ts', 'native/version.h')
    foreach ($file in $generated) {
        if (Test-Path -LiteralPath $file) { throw "RELEASE_GENERATED_SOURCE_PRESENT: $file; start from a clean checkout." }
    }
    $nodeVersion = & node --version
    if ($LASTEXITCODE -ne 0 -or $nodeVersion -cne 'v22.14.0') { throw "Release requires Node v22.14.0, found $nodeVersion" }
    $pnpm = Get-Command pnpm.cmd,pnpm.exe,pnpm -ErrorAction SilentlyContinue | Select-Object -First 1
    if (!$pnpm) { throw 'Release requires pnpm 11.16.0.' }
    $pnpmVersion = & $pnpm --version
    if ($LASTEXITCODE -ne 0 -or $pnpmVersion -cne '11.16.0') { throw "Release requires pnpm 11.16.0, found $pnpmVersion" }
    & $pnpm install --frozen-lockfile
    if ($LASTEXITCODE -ne 0) { throw 'Locked dependency restore failed.' }
    foreach ($file in $generated) {
        if (Test-Path -LiteralPath $file) { throw "Dependency restore generated $file before the explicit version step." }
    }
    & node scripts/write-version.mjs
    if ($LASTEXITCODE -ne 0) { throw 'Version source generation failed.' }
    foreach ($file in $generated) {
        if (!(Test-Path -LiteralPath $file -PathType Leaf)) { throw "Missing generated release source: $file" }
    }

    foreach ($name in @('fan_boot_autostart_sim', 'fan_native_manual_wait_selftest', 'fan_cold_open_admission_selftest', 'fan_resume_continuous_recovery_selftest', 'fan_duplicate_wake_replay_selftest')) {
      $bundle = Join-Path $EvidenceDir "release-$name.mjs"
      node node_modules/esbuild/bin/esbuild "tools/$name.ts" --bundle --platform=node --format=esm --alias:@=./src "--outfile=$bundle"
      if ($LASTEXITCODE -ne 0) { throw "Fan release check could not bundle $name" }
      if ($name -eq 'fan_resume_continuous_recovery_selftest') {
        node $bundle --committed-wake-only
        if ($LASTEXITCODE -ne 0) { throw 'Fan release check failed: committed wake ownership' }
        continue
      }
      $lines = @(node $bundle)
      $exitCode = $LASTEXITCODE
      $lines | Write-Output
      if ($exitCode -ne 0) { throw "Fan release check failed: $name" }
      $result = $lines[-1] | ConvertFrom-Json
      if ($name -eq 'fan_cold_open_admission_selftest') {
        if ($result.ok -ne $true -or $result.checks -lt 15 -or $result.hardwareCalls -ne 0) {
          throw 'Fan release check did not exercise cold Open and Win4 refusal.'
        }
        continue
      }
      if ($name -eq 'fan_duplicate_wake_replay_selftest') {
        if ($result.ok -ne $true -or $result.checks -lt 54 -or $result.hardwareCalls -ne 0) {
          throw 'Fan release check did not exercise the full wake replay matrix.'
        }
        continue
      }
      if ($result.ok -ne $true -or $result.checks -ne 1 -or $result.hardwareCalls -ne 0 -or @($result.observations).Count -lt 2) {
        throw "Fan release check did not exercise the expected scenarios: $name"
      }
      if ($name -eq 'fan_boot_autostart_sim' -and !($result.observations | Where-Object {
        $_.variant -ceq 'unconfirmed-newer-hint' -and $_.continued -eq $true
      })) {
        throw 'Fan release check did not verify recovery after an unconfirmed newer hint.'
      }
    }
    $wakeIpcEvidence = Join-Path $EvidenceDir 'fan-release-wake-ipc'
    node tools/fan_manual_wake_ipc_selftest.mjs $wakeIpcEvidence '' '' --native-owner-rearm-only
    if ($LASTEXITCODE -ne 0) { throw 'Fan release check failed: Native wake admission.' }
    $wakeIpc = Get-Content -LiteralPath (Join-Path $wakeIpcEvidence 'result.json') -Raw | ConvertFrom-Json
    $missing = @(
      foreach ($boundary in @('ready', 'off', 'new-sleep', 'unpublished-physical', 'unpublished-without-pair')) {
        $name = "native-owner real HTTP committed wake retains a curve across delayed native permission: $boundary"
        if (@($wakeIpc.results | Where-Object { $_.ok -eq $true -and $_.name -ceq $name -and $_.facts.boundary -ceq $boundary }).Count -ne 1) { $name }
      }
      foreach ($boundary in @('ready', 'off', 'new-sleep', 'expired')) {
        $name = "native-owner real HTTP committed wake survives an unavailable Native write fact: $boundary"
        if (@($wakeIpc.results | Where-Object { $_.ok -eq $true -and $_.name -ceq $name -and $_.facts.boundary -ceq $boundary }).Count -ne 1) { $name }
      }
      foreach ($name in @('native-owner real HTTP delayed native permission preserves the newest explicit curve',
                          'native-owner real HTTP first manual curve waits during native unavailable',
                          'native-owner real HTTP first manual curve waits during public pending')) {
        if (@($wakeIpc.results | Where-Object { $_.ok -eq $true -and $_.name -ceq $name }).Count -ne 1) { $name }
      }
    )
    if ($wakeIpc.ok -ne $true -or $wakeIpc.hardwareCalls -ne 0 -or
        $missing.Count -ne 0) {
      throw "Fan release check failed Native wake coverage: ok=$($wakeIpc.ok), hardwareCalls=$($wakeIpc.hardwareCalls), missing or invalid cases: $($missing -join '; ')"
    }
    $backgroundWakeEvidence = Join-Path $EvidenceDir 'fan-release-background-wake-ipc'
    node tools/fan_manual_wake_ipc_selftest.mjs $backgroundWakeEvidence '' '' --background-ready-only
    if ($LASTEXITCODE -ne 0) { throw 'Fan release check failed: one-shot background wake admission.' }
    $backgroundWake = Get-Content -LiteralPath (Join-Path $backgroundWakeEvidence 'result.json') -Raw | ConvertFrom-Json
    $boundaryFacts = @($backgroundWake.results | Where-Object { $_.ok -eq $true } | ForEach-Object { $_.facts.boundary })
    $requiredBoundaries = @('recovers', 'off', 'new-sleep', 'sleep-during-read', 'still-unknown', 'wrong-generation',
      'ipc-recovers', 'ipc-off', 'ipc-still-failing')
    $backgroundPassedNames = @($backgroundWake.results | Where-Object { $_.ok -eq $true } | ForEach-Object { $_.name })
    $requiredProjectedWake = @(
      'background-ready without the private notification: resume',
      'background-ready without the private notification: read',
      'background-ready without the private notification: off',
      'background-ready without the private notification: new-sleep',
      'background-ready without the private notification: pending',
      'background-ready without the private notification: stale'
    )
    $requiredColdStartup = @(
      'background-ready public startup with no prior Host: authorized',
      'background-ready public startup with no prior Host: off-after-claim'
    )
    if ($backgroundWake.ok -ne $true -or $backgroundWake.hardwareCalls -ne 0 -or
        @($requiredBoundaries | Where-Object { $boundaryFacts -cnotcontains $_ }).Count -ne 0 -or
        @($requiredProjectedWake | Where-Object { $backgroundPassedNames -cnotcontains $_ }).Count -ne 0) {
      throw 'Fan release check did not cover one-shot wake, coordinator IPC failures and the projection without a private notification.'
    }
    if (@($requiredColdStartup | Where-Object { $backgroundPassedNames -cnotcontains $_ }).Count -ne 0) {
      throw 'Fan release check did not cover startup without a Host and cancellation after the claim.'
    }

    & $pnpm run type-check
    if ($LASTEXITCODE -ne 0) { throw 'Release type check failed.' }
    Write-Output 'RELEASE_FRONTEND_PRECHECK_OK'
} finally {
    foreach ($key in $previousEnv.Keys) {
        [Environment]::SetEnvironmentVariable($key, $previousEnv[$key], 'Process')
    }
    Pop-Location
}
