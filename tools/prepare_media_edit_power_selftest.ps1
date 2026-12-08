param([string]$Output,[string]$Source=(Join-Path $PSScriptRoot '../native/main.cpp'),[string]$BeforeEdit,[string]$BeforeImport)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'fixtures/media_power_projection_io.ps1')
$target=if($PSBoundParameters.ContainsKey('Output')){Resolve-MediaPowerProjectionOutput $Output}else{$null}
$main=Read-MediaPowerProjectionInput $Source
function Extract([string]$Pattern,[int]$Group=0){
    $rows=[regex]::Matches($main,$Pattern)
    if($rows.Count-ne 1){throw "Nonunique production anchor $Pattern"}
    $rows[0].Groups[$Group].Value
}
function Handler([string]$Name,[string]$Before){
    if($Before){return (Read-MediaPowerProjectionInput $Before).Trim()}
    (Extract ('(?ms)^    ipc_on\("gameMedia\.'+$Name+'", (.*?)^    }\);') 1)+'}'
}
$scope=(Extract '(?ms)^struct PowerWriteAdmissionRejected .*?^};\r?\n')+(Extract '(?ms)^class PowerPolicyWriteScope .*?^};\r?\n')+(Extract '(?ms)^static PowerPolicyWriteScope requireMediaReadPermit\(.*?(?=^// The opt-in)')
$ingress=Extract '(?ms)^        const bool optionalMediaRead=.*?^        }\r?\n(?=        if\(cmd=="gameMedia\.background")'
$background=Extract '(?ms)^struct BackgroundPowerSuperseded .*?(?=^static void backgroundStaticReserve)'
$finish=Extract '(?ms)^static json finishSharedGameMediaMutation\(.*?(?=^static json describeSharedWallpaperPlayback)'
$template=Read-MediaPowerProjectionInput (Join-Path $PSScriptRoot 'fixtures/media_edit_power.cpp.in')
$text=$template.Replace('/* POWER_SCOPE */',$scope).Replace('/* INGRESS */',$ingress).Replace('/* BACKGROUND */',$background).Replace('/* FINISH */',$finish).Replace('/* EDIT_HANDLER */',(Handler 'edit' $BeforeEdit)).Replace('/* IMPORT_HANDLER */',(Handler 'import' $BeforeImport))
Write-MediaPowerProjection $target $text
