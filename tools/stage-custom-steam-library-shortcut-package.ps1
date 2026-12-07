[CmdletBinding()]
param([Parameter(Mandatory)][string]$OutputDirectory)

$ErrorActionPreference = 'Stop'
$project = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
. (Join-Path $PSScriptRoot 'custom_steam_library_build_guard.ps1')
$evidence = [IO.Path]::GetFullPath((Join-Path $project '..\..\..\Testing\YMCC\Evidence'))
$output = [IO.Path]::GetFullPath($OutputDirectory).TrimEnd('\')
if (!$output.StartsWith($evidence + '\', [StringComparison]::OrdinalIgnoreCase) -or (Test-Path -LiteralPath $output)) {
  throw 'Use a fresh directory under workspace Testing/YMCC/Evidence. This command never deploys.'
}
for ($dir = [IO.DirectoryInfo]::new($output); $null -ne $dir; $dir = $dir.Parent) {
  $existing = Get-Item -LiteralPath $dir.FullName -Force -ErrorAction Ignore
  if ($existing -and ($existing.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Private package output must not traverse a reparse point.' }
}

$templateRoot = Join-Path $project 'CustomSteamLibrary'
$template = Get-CslStagePin (Join-Path $templateRoot 'package-manifest.json')
$versionInput = Get-CslStagePin (Join-Path $project 'version.json')
$version = (Get-Content -LiteralPath $versionInput.path -Raw -Encoding UTF8 | ConvertFrom-Json).version
$manifest = Get-Content -LiteralPath $template.path -Raw -Encoding UTF8 | ConvertFrom-Json
if ($manifest.packageId -cne 'custom-steam-library' -or $manifest.entryPoint -cne 'CustomSteamLibrary.exe' -or
    $manifest.worker -cne 'SteamArtworkLab.exe' -or [string]$version -notmatch '^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$') {
  throw 'Unrecognized child package template or mainline version.'
}

$launcherName = 'YeManSteamShortcut.exe'
$hosts = @('CustomSteamLibrary.exe', 'SteamArtworkLab.exe')
$inputs = [ordered]@{}
$paths = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
$templatePaths = @($manifest.files | ForEach-Object { $_.Replace('\','/') })
foreach ($path in $templatePaths) {
  if ([IO.Path]::IsPathRooted($path) -or $path.Contains(':') -or @($path.Split('/') | Where-Object { $_ -in @('', '.', '..') }).Count -or
      $path -ieq $launcherName -or $path -ieq 'package-manifest.json' -or !$paths.Add($path)) {
    throw "Invalid source package path: $path"
  }
  if ($path -notin $hosts) { $inputs[$path] = Get-CslStagePin (Join-Path $templateRoot $path) }
}
foreach ($name in $hosts) { if (!$paths.Contains($name)) { throw "Missing template entry: $name" } }

$hostSources = @(Get-CustomSteamLibrarySourceIndex -ProjectRoot $project -Kind host)
$workerSources = @(Get-CustomSteamLibrarySourceIndex -ProjectRoot $project -Kind worker)
$launcherSources = @(Get-CustomSteamLibrarySourceIndex -ProjectRoot $project -Kind launcher)
$hostOut = Join-Path $output 'build-host'
$workerOut = Join-Path $output 'build-worker'
& (Join-Path $PSScriptRoot 'build-custom-steam-library-worker.ps1') -OutputDirectory $workerOut -StageShortcutLauncher
$workerReceipt = Get-Content -LiteralPath (Join-Path $workerOut 'SHORTCUT-LAUNCHER-STAGE.json') -Raw -Encoding UTF8 | ConvertFrom-Json
if ($workerReceipt.schema -ne 2 -or $workerReceipt.kind -cne 'CSL_PRIVATE_SHORTCUT_LAUNCHER_STAGE' -or
    $workerReceipt.worker.path -ine (Join-Path $workerOut $manifest.worker) -or
    $workerReceipt.launcher.path -ine (Join-Path $workerOut $launcherName)) { throw 'Private worker output is not bound to this build.' }
& (Join-Path $PSScriptRoot 'build-custom-steam-library-host.ps1') -OutputDirectory $hostOut
Assert-CustomSteamLibrarySourceIndex -ProjectRoot $project -Kind host -SourceIndex $hostSources
Assert-CustomSteamLibrarySourceIndex -ProjectRoot $project -Kind worker -SourceIndex $workerSources
Assert-CustomSteamLibrarySourceIndex -ProjectRoot $project -Kind launcher -SourceIndex $launcherSources
Assert-CustomSteamLibrarySourceIndex -ProjectRoot $project -Kind launcher -SourceIndex @($workerReceipt.sourceIndex)
foreach ($pin in @($template,$versionInput,$workerReceipt.worker,$workerReceipt.launcher,$workerReceipt.compilerLog)+@($workerReceipt.sources)+@($inputs.Values)) {
  Assert-CslStagePin $pin
}
$inputs[$manifest.entryPoint] = Get-CslStagePin (Join-Path $hostOut $manifest.entryPoint)
$inputs[$manifest.worker] = $workerReceipt.worker
$inputs[$launcherName] = $workerReceipt.launcher

$packageRoot = Join-Path $output 'CustomSteamLibrary'
New-Item -ItemType Directory -Path $packageRoot | Out-Null
$fileIndex = @(
  foreach ($path in @($templatePaths) + $launcherName) {
    $pin = $inputs[$path]
    $destination = Join-Path $packageRoot $path
    New-Item -ItemType Directory -Path ([IO.Path]::GetDirectoryName($destination)) -Force | Out-Null
    [IO.File]::Copy($pin.path, $destination, $false)
    $copied = Get-CslStagePin $destination
    if ($copied.sha256 -cne $pin.sha256 -or $copied.bytes -ne $pin.bytes) { throw "Packaged file drifted: $path" }
    [ordered]@{path=$path;bytes=$copied.bytes;sha256=$copied.sha256}
  }
)
$manifest.packageVersion = [string]$version
$manifest.generatedAt = [DateTimeOffset]::Now.ToString('o')
$manifest.files = @($fileIndex | ForEach-Object path)
$manifest.managedPaths = $manifest.files
$manifest.fileIndex = $fileIndex
$manifest.updater.requiredStoppedProcesses = @($manifest.updater.requiredStoppedProcesses) + $launcherName
$manifest.sourceBuild.host = $inputs[$manifest.entryPoint].sha256
$manifest.sourceBuild.worker = $inputs[$manifest.worker].sha256
$manifest.sourceBuild | Add-Member -NotePropertyName hostSources -NotePropertyValue $hostSources -Force
$manifest.sourceBuild | Add-Member -NotePropertyName workerSources -NotePropertyValue $workerSources -Force
$manifest.sourceBuild | Add-Member -NotePropertyName launcher -NotePropertyValue $workerReceipt.launcher.sha256 -Force
$manifest.sourceBuild | Add-Member -NotePropertyName launcherSources -NotePropertyValue @($workerReceipt.sourceIndex) -Force
$manifest | Add-Member -NotePropertyName shortcutLifetimeLauncher -NotePropertyValue $launcherName -Force
$manifest | Add-Member -NotePropertyName privateAcceptanceOnly -NotePropertyValue $true -Force
foreach ($name in @('backgroundSharedSleepProtocol','backgroundPlayback30Protocol')) {
  $manifest | Add-Member -NotePropertyName $name -NotePropertyValue 1 -Force
}
$manifestPath = Join-Path $packageRoot 'package-manifest.json'
Write-CslStageJson $manifestPath $manifest
Assert-CustomSteamLibrarySourceFreshness -ProjectRoot $project -PackageRoot $packageRoot -AllowPrivateAcceptance | Out-Null
Write-CslStageJson (Join-Path $output 'PRIVATE-PACKAGE-STAGE.json') ([ordered]@{
  schema=1;kind='CSL_SHORTCUT_LIFETIME_PRIVATE_PACKAGE';packageRoot=$packageRoot;
  manifest=(Get-CslStagePin $manifestPath);template=$template;versionInput=$versionInput;inputs=$inputs;
  liveSteamChanged=$false;installedPackageChanged=$false
})
Write-Output "SHORTCUT_LIFETIME_PRIVATE_PACKAGE_OK $packageRoot"
