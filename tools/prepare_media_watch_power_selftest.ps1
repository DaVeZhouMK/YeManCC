param([string]$Output,[string]$Source=(Join-Path $PSScriptRoot '../native/main.cpp'))
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'fixtures/media_power_projection_io.ps1')
$target=if($PSBoundParameters.ContainsKey('Output')){Resolve-MediaPowerProjectionOutput $Output}else{$null}
$main=Read-MediaPowerProjectionInput $Source
$exception=[regex]::Matches($main,'(?ms)^struct PowerWriteAdmissionRejected .*?^};\r?\n')
$scope=[regex]::Matches($main,'(?ms)^class PowerPolicyWriteScope .*?^};\r?\n')
$ingress=[regex]::Matches($main,'(?ms)^        if\(cmd=="gameMedia\.watch".*?^        }\r?\n(?=        const bool optionalMediaRead=|        if\(cmd=="gameMedia\.background")')
$handler=[regex]::Matches($main,'(?ms)^    ipc_on\("gameMedia\.watch", (.*?)^    }\);')
if($exception.Count -ne 1 -or $scope.Count -ne 1 -or $ingress.Count -ne 1 -or $handler.Count -ne 1){throw 'Production source anchor not unique'}
$template=(Read-MediaPowerProjectionInput (Join-Path $PSScriptRoot 'fixtures/media_watch_power.cpp.in'))
$text=$template.Replace('/* POWER_SCOPE */',$exception[0].Value+$scope[0].Value).Replace('/* WATCH_INGRESS */',$ingress[0].Value).Replace('/* WATCH_HANDLER */',$handler[0].Groups[1].Value+'}')
Write-MediaPowerProjection $target $text
