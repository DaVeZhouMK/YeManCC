param([string]$Output,[string]$Source=(Join-Path $PSScriptRoot '../native/main.cpp'),[string]$BeforeEndpointDirectory)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'fixtures/media_power_projection_io.ps1')
$target=if($PSBoundParameters.ContainsKey('Output')){Resolve-MediaPowerProjectionOutput $Output}else{$null}
$main=Read-MediaPowerProjectionInput $Source
function Extract([string]$Pattern,[int]$Group=0){
    $rows=[regex]::Matches($main,$Pattern)
    if($rows.Count -ne 1){throw "Nonunique source anchor $Pattern"}
    $rows[0].Groups[$Group].Value
}
$scope=(Extract '(?ms)^struct PowerWriteAdmissionRejected .*?^};\r?\n')+(Extract '(?ms)^class PowerPolicyWriteScope .*?^};\r?\n')
if($main.Contains('static PowerPolicyWriteScope requireMediaReadPermit(')){
    $scope+=Extract '(?ms)^static PowerPolicyWriteScope requireMediaReadPermit\(.*?(?=^// The opt-in)'
}
$ingressStart=if($main.Contains('const bool scopedMediaHttp=')){'const bool scopedMediaHttp='}elseif($main.Contains('const bool optionalMediaRead=')){'const bool optionalMediaRead='}else{'if\(cmd=="gameMedia\.inventory"'}
$ingress=Extract ('(?ms)^        '+$ingressStart+'.*?^        }\r?\n(?=        if\(cmd=="gameMedia\.background")')
$helpers=Extract '(?ms)^    const auto mediaReadPermit=.*?(?=^    ipc_on\("gameMedia\.(?:downloads|preparationPolicy)")'
$prep=Extract '(?ms)^    ipc_on\("gameMedia\.preparationPolicy", (.*?)^    }\);' 1
$inventory=Extract '(?ms)^    ipc_on\("gameMedia\.inventory", (.*?)^    }\);' 1
function Handler([string]$Name){
    if($BeforeEndpointDirectory){return (Read-MediaPowerProjectionInput (Join-Path $BeforeEndpointDirectory "before-$Name.txt"))}
    return (Extract ('(?ms)^    ipc_on\("gameMedia\.'+$Name+'", (.*?)^    }\);') 1)+'}'
}
$template=(Read-MediaPowerProjectionInput (Join-Path $PSScriptRoot 'fixtures/media_read_power.cpp.in'))
$text=$template.Replace('/* POWER_SCOPE */',$scope).Replace('/* INGRESS */',$ingress).Replace('/* HELPERS */',$helpers).Replace('/* PREP */',$prep+'}').Replace('/* INVENTORY */',$inventory+'}').Replace('/* SNAPSHOT */',(Handler 'snapshot')).Replace('/* SHORTCUT */',(Handler 'shortcut'))
Write-MediaPowerProjection $target $text
