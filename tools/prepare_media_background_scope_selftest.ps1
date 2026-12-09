param([Parameter(Mandatory)][string]$Output)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'fixtures/media_power_projection_io.ps1')
$target=Resolve-MediaPowerProjectionOutput $Output
$main=Read-MediaPowerProjectionInput (Join-Path $PSScriptRoot '../native/main.cpp')
$matches=[regex]::Matches($main,'(?ms)^    ipc_on\("gameMedia\.background", (.*?)^    }\);')
if($matches.Count -ne 1){throw 'Nonunique background handler'}
$fixture=Read-MediaPowerProjectionInput (Join-Path $PSScriptRoot 'fixtures/media_background_scope.cpp.in')
Write-MediaPowerProjection $target ($fixture.Replace('/* HANDLER */',$matches[0].Groups[1].Value+'}'))
