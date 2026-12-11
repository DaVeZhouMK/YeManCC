param([string]$Output,[string]$BeforeHandler)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'fixtures/media_power_projection_io.ps1')
$target=if($PSBoundParameters.ContainsKey('Output')){Resolve-MediaPowerProjectionOutput $Output}else{$null}
$main=Read-MediaPowerProjectionInput (Join-Path $PSScriptRoot '../native/main.cpp')
function Pull([string]$pattern,[int]$group=0){
    $m=[regex]::Matches($main,$pattern)
    if($m.Count-ne 1){throw "Non-unique source anchor $pattern"}
    $m[0].Groups[$group].Value
}
$scope=(Pull '(?ms)^struct PowerWriteAdmissionRejected .*?^};\r?\n')+(Pull '(?ms)^class PowerPolicyWriteScope .*?^};\r?\n')
$owners=(Pull '(?ms)^static std::shared_ptr<const PowerPolicyWriteScope> g_radialTouchObserverPower;.*?^static bool radialRetireTouchObservers\(\)\{.*?^}\r?\n')+
    (Pull '(?m)^static bool g_radialEnabled=[^\r\n]+')
$status=Pull '(?ms)^static json radialTouchSourceStatus\(\)\{.*?^  .*?\}\};\}'
$statusRead=Pull '(?ms)^static json radialTouchStatusForPower\(const json& a\)\{.*?^\}'
$configure=if($BeforeHandler){Read-MediaPowerProjectionInput $BeforeHandler}else{
    (Pull '(?ms)^    ipc_on\("radial\.configure",(.*?\})\);\r?\n    ipc_on\("radial\.status"' 1)
}
$projection=Pull '(?ms)^        if\(g_radialTouchObserverPower&&!radialTouchObserversCurrent\(\)\)\{\r?\n            const bool stopped=.*?^        }\r?\n'
$template=(Read-MediaPowerProjectionInput (Join-Path $PSScriptRoot 'fixtures/radial_touch_power.cpp.in'))
$text=$template.Replace('/* SCOPE */',$scope).Replace('/* OWNERS */',$owners).Replace('/* STATUS */',$status).Replace('/* STATUS READ */',$statusRead).Replace('/* CONFIGURE */',$configure).Replace('/* PROJECTION */',$projection)
Write-MediaPowerProjection $target $text
