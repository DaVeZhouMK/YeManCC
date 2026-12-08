[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'fixture_workspace_scope.ps1')

$dotnet = 'G:\YeManCC-Work\Environment\Toolchains\dotnet-sdk\10.0.400\dotnet.exe'
if (!(Test-Path -LiteralPath $dotnet -PathType Leaf)) { throw "Pinned fixture SDK is missing: $dotnet" }
$project = Join-Path $PSScriptRoot 'external_controller_port_cycle_selftest.csproj'

Invoke-YmccWorkspaceFixture -Prefix 'external-controller-port-cycle' -ToolsDirectory $PSScriptRoot -Action {
    param($scratch)
    $settings = @{
        DOTNET_CLI_HOME = (Join-Path $scratch 'dotnet-home')
        DOTNET_CLI_TELEMETRY_OPTOUT = '1'
        DOTNET_NOLOGO = '1'
        DOTNET_GENERATE_ASPNET_CERTIFICATE = 'false'
        DOTNET_CLI_WORKLOAD_UPDATE_NOTIFY_DISABLE = 'true'
        DOTNET_CLI_USE_MSBUILD_SERVER = '0'
        DOTNET_EnableDiagnostics = '0'
        MSBUILDDISABLENODEREUSE = '1'
        NUGET_PACKAGES = (Join-Path $scratch 'packages')
        NUGET_HTTP_CACHE_PATH = (Join-Path $scratch 'http-cache')
        NUGET_PLUGINS_CACHE_PATH = (Join-Path $scratch 'plugins-cache')
        NUGET_SCRATCH = (Join-Path $scratch 'nuget-temp')
    }
    $previous = @{}
    try {
        foreach ($name in $settings.Keys) {
            $previous[$name] = [Environment]::GetEnvironmentVariable($name)
            [Environment]::SetEnvironmentVariable($name, $settings[$name])
        }
        $config = Join-Path $scratch 'NuGet.Config'
        Set-Content -LiteralPath $config -Encoding UTF8 -Value '<configuration><packageSources><clear /></packageSources></configuration>'
        $bin = Join-Path $scratch 'bin'
        $artifacts = Join-Path $scratch 'artifacts'
        & $dotnet build $project --configuration Release --nologo --verbosity minimal --disable-build-servers `
            --artifacts-path $artifacts --output $bin "-p:RestoreConfigFile=$config" `
            -p:UseSharedCompilation=false -p:UseAppHost=false -p:TreatWarningsAsErrors=true
        if ($LASTEXITCODE -ne 0) { throw "Isolated build failed with exit code $LASTEXITCODE" }

        # The entry point calls only SelfTest, with injected device I/O.
        & $dotnet (Join-Path $bin 'external_controller_port_cycle_selftest.dll')
        if ($LASTEXITCODE -ne 0) { throw "Injected self-test failed with exit code $LASTEXITCODE" }
    } finally {
        foreach ($name in $previous.Keys) { [Environment]::SetEnvironmentVariable($name, $previous[$name]) }
    }
}
