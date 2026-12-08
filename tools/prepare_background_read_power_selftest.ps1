param([Parameter(Mandatory)][string]$Output,[string]$BeforeDirectory)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'fixtures/media_power_projection_io.ps1')
$target=Resolve-MediaPowerProjectionOutput $Output
$main=Read-MediaPowerProjectionInput (Join-Path $PSScriptRoot '../native/main.cpp')
function Extract([string]$Pattern,[int]$Group=0){
    $rows=[regex]::Matches($main,$Pattern)
    if($rows.Count-ne 1){throw "Nonunique source anchor $Pattern"}
    $rows[0].Groups[$Group].Value
}
function Handler([string]$Name){
    if($BeforeDirectory){return (Read-MediaPowerProjectionInput (Join-Path $BeforeDirectory "before-$Name.txt")).Trim()}
    (Extract ('(?ms)^    ipc_on\("'+[regex]::Escape($Name)+'", (.*?)^    }\);') 1)+'}'
}
$scope=(Extract '(?ms)^struct PowerWriteAdmissionRejected .*?^};\r?\n')+(Extract '(?ms)^class PowerPolicyWriteScope .*?^};\r?\n')+(Extract '(?ms)^static PowerPolicyWriteScope requireMediaReadPermit\(.*?(?=^// The opt-in)')
$background=Extract '(?ms)^struct BackgroundPowerSuperseded .*?(?=^static void backgroundStaticReserve)'
$ingress=Extract '(?ms)^        const bool optionalMediaRead=.*?^        }\r?\n(?=        if\(cmd=="gameMedia\.background")'
$template=Read-MediaPowerProjectionInput (Join-Path $PSScriptRoot 'fixtures/background_read_power.cpp.in')
Write-MediaPowerProjection $target ($template.Replace('/* SCOPE */',$scope).Replace('/* BACKGROUND */',$background).Replace('/* INGRESS */',$ingress).Replace('/* STATIC */',(Handler 'background.get')).Replace('/* DYNAMIC */',(Handler 'dynamicBackground.get')))
