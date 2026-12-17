# Shared G-drive output scope for standalone simulation fixtures. An explicit
# new directory is retained intentionally; only default scratch is auto-removed.
function Assert-YmccFixturePlainDirectory([string]$path) {
    $paths = [Collections.Generic.Stack[string]]::new()
    while ($path) {
        $paths.Push($path)
        $path = Split-Path -Parent $path
    }
    while ($paths.Count) {
        $path = $paths.Pop()
        $item = Get-Item -LiteralPath $path -Force -ErrorAction Stop
        if (!$item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw "Fixture refuses a redirected or non-directory path: $path"
        }
    }
}

function Remove-YmccFixtureScratch([string]$path) {
    $dirs = [Collections.Generic.List[string]]::new()
    $files = [Collections.Generic.List[string]]::new()
    $dirs.Add($path)
    for ($i = 0; $i -lt $dirs.Count; $i++) {
        Assert-YmccFixturePlainDirectory $dirs[$i]
        foreach ($entry in Get-ChildItem -LiteralPath $dirs[$i] -Force) {
            if ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) {
                throw "Fixture refuses redirected cleanup entry: $($entry.FullName)"
            }
            if ($entry.PSIsContainer) { $dirs.Add($entry.FullName) }
            else { $files.Add($entry.FullName) }
        }
    }
    foreach ($file in $files) { Remove-Item -LiteralPath $file -ErrorAction Stop }
    for ($i = $dirs.Count - 1; $i -ge 0; $i--) {
        if (Get-ChildItem -LiteralPath $dirs[$i] -Force) { throw "Fixture scratch changed during cleanup: $($dirs[$i])" }
        [IO.Directory]::Delete($dirs[$i])
    }
}

function Invoke-YmccWorkspaceFixture {
    param(
        [Parameter(Mandatory)][ValidatePattern('^[a-z0-9][a-z0-9-]*$')][string]$Prefix,
        [string]$OutputDirectory,
        [switch]$SingleScratch,
        [Parameter(Mandatory)][string]$ToolsDirectory,
        [Parameter(Mandatory)][scriptblock]$Action
    )
    $ErrorActionPreference = 'Stop'
    $workspace = 'G:\YeManCC-Work'
    $root = Join-Path $workspace 'Mainline\YeManCC-source\YeManCC'
    if ($ToolsDirectory -ine (Join-Path $root 'tools')) { throw 'Run this fixture from the sole workspace mainline' }
    Assert-YmccFixturePlainDirectory $ToolsDirectory
    . (Join-Path $ToolsDirectory 'ymcc_sim\optimization\fixture-storage.ps1')
    $fixturePolicy = Get-FixtureStoragePolicy
    $managedOutput = [bool]$env:YMCC_SIM_MANAGED_RUN
    $base = if ($managedOutput) { Get-FixtureScratchParent } else { Join-Path $fixturePolicy.root 'Temp' }
    $ephemeral = !$OutputDirectory
    $slot = Join-Path $base ($Prefix + '-scratch')
    if ($ephemeral) {
        $OutputDirectory = if ($SingleScratch) { $slot } else { Join-Path $base ($Prefix + '-' + [guid]::NewGuid().ToString('N')) }
    }
    if ($OutputDirectory -notmatch '^[A-Za-z]:[\\/]' -or $OutputDirectory -match '["*?\[\]<>|\x00-\x1f]' -or
        @(($OutputDirectory.Substring(3) -split '[\\/]') | Where-Object { $_ -match '^[ ]|[ .]$|^(?:CON|CONIN\$|CONOUT\$|AUX|NUL|PRN|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)|:' }).Count) {
        throw 'Unsupported fixture output path spelling'
    }
    $OutputDirectory = [IO.Path]::GetFullPath($OutputDirectory).TrimEnd('\')
    $admitted = @($base)
    if (!$managedOutput) { $admitted += (Join-Path $fixturePolicy.root 'Runs') }
    if (!($admitted | Where-Object { $OutputDirectory.StartsWith($_ + '\', [StringComparison]::OrdinalIgnoreCase) })) {
        throw 'FIXTURE_STORAGE_OUTPUT_ESCAPE: use Sim Temp, Runs or the current managed run'
    }
    if ($SingleScratch -and !$ephemeral -and ($OutputDirectory -ieq $slot -or
            $OutputDirectory.StartsWith($slot + '\', [StringComparison]::OrdinalIgnoreCase))) {
        throw 'Explicit evidence cannot use the reserved fixture scratch slot'
    }
    $storageGate = $null
    $storageHeld = $false
    try {
    if (!$managedOutput) {
        $storageGate = [Threading.Mutex]::new($false,(Get-FixtureWriterMutexName))
        try { $storageHeld = $storageGate.WaitOne(0) } catch [Threading.AbandonedMutexException] { $storageHeld = $true }
        if (!$storageHeld -or (Get-FixtureStandalonePresence) -ne 'absent') { throw 'FIXTURE_STORAGE_BUSY' }
        $admission = Get-FixtureStorageStatus -ScratchProfile standalone-output
        if (!$admission.canReserveRun) { throw ('FIXTURE_STORAGE_RESERVATION_DENIED: ' + $admission.blockedBy) }
        $fixturePolicy = $admission.policy
        $null = Get-FixtureScratchParent
    }
    Assert-YmccFixturePlainDirectory (Split-Path -Parent $OutputDirectory)
    if ($SingleScratch -and $ephemeral -and (Test-Path -LiteralPath $slot)) {
        throw "Fixture scratch slot is already occupied: $slot"
    }
    # No -Force: a concurrent claim after the precheck must fail, not share ownership.
    $created = (New-Item -ItemType Directory -Path $OutputDirectory -ErrorAction Stop).CreationTimeUtc
    $environment = @{}
    $pushed = $false
    try {
        $values = @{
            TEMP = $OutputDirectory; TMP = $OutputDirectory; TMPDIR = $OutputDirectory; ESBUILD_TEMP_DIR = $OutputDirectory
            CL = $null; _CL_ = $null; LINK = $null; _LINK_ = $null; LIBPATH = $null; VSCMD_DEBUG = $null
            NODE_OPTIONS = $null; NODE_PATH = $null; NODE_V8_COVERAGE = $null; NODE_COMPILE_CACHE = $null
            NODE_DISABLE_COMPILE_CACHE = '1'; NODE_REDIRECT_WARNINGS = $null
            YMCC_FIXTURE_PROJECT_ROOT = $root
        }
        foreach ($name in $values.Keys) {
            $environment[$name] = [Environment]::GetEnvironmentVariable($name)
            if ($null -eq $values[$name]) { [Environment]::SetEnvironmentVariable($name, [NullString]::Value) }
            else { [Environment]::SetEnvironmentVariable($name, $values[$name]) }
        }
        Push-Location -LiteralPath $OutputDirectory
        $pushed = $true
        try {
            & $Action $OutputDirectory
        } finally {
            Assert-YmccFixturePlainDirectory $OutputDirectory
            $observed = Measure-FixtureTree $OutputDirectory $fixturePolicy.runEntries
            if ($observed.skippedLinks) { throw 'FIXTURE_STORAGE_UNSAFE_DIRECTORY' }
            if ($observed.entries + 1 -gt $fixturePolicy.runEntries) { throw 'FIXTURE_STORAGE_RUN_ENTRIES' }
            if ($observed.bytes -gt $fixturePolicy.runBytes) { throw 'FIXTURE_STORAGE_RUN_BYTES' }
            if ([IO.DriveInfo]::new('G:\').AvailableFreeSpace -lt $fixturePolicy.minimumFreeBytes) { throw 'FIXTURE_STORAGE_FREE_SPACE' }
        }
        if (!$ephemeral) { Write-Output "Evidence: $OutputDirectory" }
    } finally {
        if ($pushed) { Pop-Location }
        foreach ($name in $environment.Keys) {
            # PowerShell can coerce $null to an empty .NET string argument.
            if ($null -eq $environment[$name]) { [Environment]::SetEnvironmentVariable($name, [NullString]::Value) }
            else { [Environment]::SetEnvironmentVariable($name, $environment[$name]) }
        }
        if ($ephemeral) {
            Assert-YmccFixturePlainDirectory $OutputDirectory
            $current = Get-Item -LiteralPath $OutputDirectory -Force
            if ($current.FullName -ine $OutputDirectory -or $current.Parent.FullName -ine $base -or $current.CreationTimeUtc -ne $created) {
                throw 'Fixture refuses cleanup of replaced scratch directory'
            }
            Remove-YmccFixtureScratch $OutputDirectory
            if (Test-Path -LiteralPath $OutputDirectory) { throw 'Fixture scratch still exists' }
            Write-Output "YMCC_FIXTURE_CLEANUP_OK: $OutputDirectory"
        }
    }
    } finally {
        if ($storageHeld) { $storageGate.ReleaseMutex() }
        if ($storageGate) { $storageGate.Dispose() }
    }
}

function Invoke-YmccFixtureCompiler([Parameter(Mandatory)][string[]]$CompilerArguments) {
    Invoke-YmccFixtureCompilerEnvironment {
        & $compiler @CompilerArguments
        if ($LASTEXITCODE -ne 0) { throw "Workspace fixture compilation failed: $LASTEXITCODE" }
    }
}

function Invoke-YmccFixtureCompilerEnvironment([Parameter(Mandatory)][scriptblock]$CompilerAction) {
    $sdk = Get-FixtureNativeToolchain
    if ($sdk.missingOrRedirected.Count) { throw 'Incomplete workspace SDK for native fixture' }
    $previous = @{}
    $compiler = Join-Path $sdk.selected 'vc\bin\Hostx64\x64\cl.exe'
    $includes = @('vc\include','sdk\Include\10.0.26100.0\ucrt','sdk\Include\10.0.26100.0\shared','sdk\Include\10.0.26100.0\um','sdk\Include\10.0.26100.0\winrt')
    $libraries = @('vc\lib\x64','sdk\Lib\10.0.26100.0\ucrt\x64','sdk\Lib\10.0.26100.0\um\x64')
    foreach ($folder in ($includes+$libraries)) { Assert-YmccFixturePlainDirectory (Join-Path $sdk.selected $folder) }
    try {
        foreach ($name in 'Path','Include','Lib') { $previous[$name] = [Environment]::GetEnvironmentVariable($name) }
        $env:Path = (Split-Path -Parent $compiler) + ';' + (Join-Path $env:SystemRoot 'System32')
        $env:Include = ($includes | ForEach-Object { Join-Path $sdk.selected $_ }) -join ';'
        $env:Lib = ($libraries | ForEach-Object { Join-Path $sdk.selected $_ }) -join ';'
        & $CompilerAction
    } finally {
        foreach ($name in $previous.Keys) {
            if($null -eq $previous[$name]) { [Environment]::SetEnvironmentVariable($name,[NullString]::Value) }
            else { [Environment]::SetEnvironmentVariable($name,$previous[$name]) }
        }
    }
}

function Invoke-YmccControllerFixture {
    param(
        [ValidateSet('policy','ledger','runtime')][string]$Kind,
        [string]$ToolsDirectory,
        [hashtable]$Options
    )
    $entryScript = Join-Path $ToolsDirectory "external_controller_priority_${Kind}_selftest.ps1"
    Invoke-YmccWorkspaceFixture -ToolsDirectory $ToolsDirectory -Prefix "pad-$Kind" -SingleScratch -Action {
        param($scratchRoot)
        $entryOptions = @{} + $Options
        $entryOptions.OutputRoot = $scratchRoot
        Invoke-YmccFixtureCompilerEnvironment {
            & $entryScript @entryOptions
        }
        $receiptFiles = @(Get-ChildItem -LiteralPath $scratchRoot -Filter 'standalone-*' -Directory |
            ForEach-Object { Join-Path $_.FullName 'verification-summary.txt' })
        if ($receiptFiles.Count -ne 1) { throw 'Missing standalone receipt' }
        $profiles = @(Get-Content -LiteralPath $receiptFiles[0] | Where-Object { $_ -match '^profile=' })
        if ($profiles.Count -ne 2) { throw 'Incomplete standalone profile receipts' }
        $profiles
    }
}
