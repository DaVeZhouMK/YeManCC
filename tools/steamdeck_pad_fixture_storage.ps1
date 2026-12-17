function Invoke-SteamDeckFixtureEvidence([string]$OutputDirectory, [scriptblock]$Build) {
    . "$PSScriptRoot/ymcc_sim/optimization/fixture-storage.ps1"
    $runs = Join-Path (Get-FixtureStoragePolicy).root 'Runs'
    $leaf = [IO.Path]::GetFileName($OutputDirectory)
    if ([IO.Path]::GetDirectoryName($OutputDirectory) -ine $runs -or
        $leaf -notmatch '^[A-Za-z0-9_-]{1,80}\z') { throw 'Expected a fresh direct child of Sim/Runs' }
    Assert-FixtureDirectory $OutputDirectory
    if (Test-Path -LiteralPath $OutputDirectory) { throw 'Fresh evidence directory required' }
    Invoke-FixtureStorageRun -Run $OutputDirectory -Action {
        $vars = @{
            TEMP=$OutputDirectory; TMP=$OutputDirectory; DOTNET_CLI_HOME=$OutputDirectory
            DOTNET_CLI_TELEMETRY_OPTOUT='1'; DOTNET_NOLOGO='1'; DOTNET_GENERATE_ASPNET_CERTIFICATE='false'
            UseSharedCompilation='false'; MSBUILDDISABLENODEREUSE='1'
            NuGetAudit='false'; NUGET_PACKAGES=(Join-Path $OutputDirectory 'packages')
            NUGET_HTTP_CACHE_PATH=(Join-Path $OutputDirectory 'http-cache')
            NUGET_PLUGINS_CACHE_PATH=(Join-Path $OutputDirectory 'plugin-cache')
        }
        $saved = @{}
        try {
            foreach ($key in $vars.Keys) {
                $saved[$key] = [Environment]::GetEnvironmentVariable($key)
                [Environment]::SetEnvironmentVariable($key,$vars[$key])
            }
            & $Build
        } finally {
            foreach ($key in $saved.Keys) { [Environment]::SetEnvironmentVariable($key,$saved[$key]) }
        }
    }
}
