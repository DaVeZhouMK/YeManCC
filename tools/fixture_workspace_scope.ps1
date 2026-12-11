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
    $base = Join-Path $workspace 'Temp'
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
    $admitted = @($base, (Join-Path $workspace 'Build'), (Join-Path $workspace 'Testing\YMCC\Evidence'))
    if (!($admitted | Where-Object { $OutputDirectory.StartsWith($_ + '\', [StringComparison]::OrdinalIgnoreCase) })) {
        throw 'Fixture output must be under workspace Temp, Build or Testing\YMCC\Evidence'
    }
    if ($SingleScratch -and !$ephemeral -and ($OutputDirectory -ieq $slot -or
            $OutputDirectory.StartsWith($slot + '\', [StringComparison]::OrdinalIgnoreCase))) {
        throw 'Explicit evidence cannot use the reserved fixture scratch slot'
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
        & $Action $OutputDirectory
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
}
