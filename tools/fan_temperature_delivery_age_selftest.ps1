[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$HostDll,
    [string]$OutputRoot,
    [switch]$DeliveryAgeOnly
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'fixture_workspace_scope.ps1')

$workspace = 'G:\YeManCC-Work'
$fanDll = (Resolve-Path -LiteralPath $HostDll).Path
if (!$fanDll.StartsWith($workspace + '\', [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Fan Host DLL must be inside the workspace'
}
Assert-YmccFixturePlainDirectory (Split-Path -Parent $fanDll)
$dotnet = Join-Path $workspace 'Environment\Toolchains\dotnet-sdk\10.0.400\dotnet.exe'
Assert-YmccFixturePlainDirectory (Split-Path -Parent $dotnet)
foreach ($inputFile in $fanDll, $dotnet) {
    $item = Get-Item -LiteralPath $inputFile -Force
    if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw "Expected a regular file: $inputFile"
    }
}

$referenceFeed = Join-Path $workspace 'Environment\Dependency-Caches\nuget-hc-candidate-global-packages'
Assert-YmccFixturePlainDirectory $referenceFeed
$status = @{ ExitCode = 0 }
Invoke-YmccWorkspaceFixture -Prefix 'fan-temperature-delivery-age' -OutputDirectory $OutputRoot -ToolsDirectory $PSScriptRoot -Action {
    param($outputDirectory)
    $workspaceScratch = Join-Path $outputDirectory 'build-scratch'
    $created = New-Item -ItemType Directory -Path $workspaceScratch
    $settings = @{
        TEMP = $workspaceScratch
        TMP = $workspaceScratch
        TMPDIR = $workspaceScratch
        DOTNET_CLI_HOME = (Join-Path $workspaceScratch 'profile')
        APPDATA = (Join-Path $workspaceScratch 'profile')
        LOCALAPPDATA = (Join-Path $workspaceScratch 'profile')
        USERPROFILE = (Join-Path $workspaceScratch 'profile')
        DOTNET_CLI_TELEMETRY_OPTOUT = '1'
        DOTNET_NOLOGO = '1'
        DOTNET_GENERATE_ASPNET_CERTIFICATE = 'false'
        DOTNET_CLI_WORKLOAD_UPDATE_NOTIFY_DISABLE = 'true'
        DOTNET_CLI_USE_MSBUILD_SERVER = '0'
        DOTNET_EnableDiagnostics = '0'
        MSBUILDDISABLENODEREUSE = '1'
        NUGET_PACKAGES = (Join-Path $workspaceScratch 'packages')
        NUGET_HTTP_CACHE_PATH = (Join-Path $workspaceScratch 'http-cache')
        NUGET_PLUGINS_CACHE_PATH = (Join-Path $workspaceScratch 'plugins-cache')
        NUGET_SCRATCH = (Join-Path $workspaceScratch 'nuget-temp')
    }
    if ($DeliveryAgeOnly) { $settings.YMCC_FAN_DELIVERY_AGE_ONLY = '1' }
    $previous = @{}
    try {
        foreach ($name in $settings.Keys) {
            $previous[$name] = [Environment]::GetEnvironmentVariable($name)
            [Environment]::SetEnvironmentVariable($name, $settings[$name])
        }
        $null = New-Item -ItemType Directory -Path $settings.DOTNET_CLI_HOME
        $project = Join-Path $workspaceScratch 'Checks.csproj'
        $config = Join-Path $workspaceScratch 'NuGet.Config'
        $bin = Join-Path $workspaceScratch 'bin'
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'fan_temperature_delivery_age_selftest.cs') -Destination (Join-Path $workspaceScratch 'Program.cs')
        '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net10.0-windows10.0.19041.0</TargetFramework><UseWPF>true</UseWPF><ImplicitUsings>enable</ImplicitUsings><Nullable>enable</Nullable><TreatWarningsAsErrors>true</TreatWarningsAsErrors></PropertyGroup></Project>' |
            Set-Content -LiteralPath $project -Encoding utf8
        ('<configuration><packageSources><clear /><add key="workspace-reference-packs" value="{0}" /></packageSources></configuration>' -f [Security.SecurityElement]::Escape($referenceFeed)) |
            Set-Content -LiteralPath $config -Encoding utf8
        & $dotnet build $project -c Release -o $bin --disable-build-servers "-p:RestoreConfigFile=$config" -p:UseSharedCompilation=false -p:UseAppHost=false
        $status.ExitCode = $LASTEXITCODE
        if ($status.ExitCode -eq 0) {
            & $dotnet (Join-Path $bin 'Checks.dll') $fanDll (Join-Path $outputDirectory 'result.json')
            $status.ExitCode = $LASTEXITCODE
        }
    } finally {
        foreach ($name in $previous.Keys) { [Environment]::SetEnvironmentVariable($name, $previous[$name]) }
        $current = Get-Item -LiteralPath $workspaceScratch -Force
        if ($current.FullName -ine $workspaceScratch -or $current.Parent.FullName -ine $outputDirectory -or
            $current.CreationTimeUtc -ne $created.CreationTimeUtc) {
            throw 'Fixture refuses cleanup of replaced build scratch directory'
        }
        Remove-YmccFixtureScratch $workspaceScratch
        if (Test-Path -LiteralPath $workspaceScratch) { throw 'Fixture build scratch still exists' }
    }
}
exit $status.ExitCode
