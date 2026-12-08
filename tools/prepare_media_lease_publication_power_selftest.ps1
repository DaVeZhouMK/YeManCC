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
$scope=(Extract '(?ms)^struct PowerWriteAdmissionRejected .*?^};\r?\n')+(Extract '(?ms)^class PowerPolicyWriteScope .*?^};\r?\n')+(Extract '(?ms)^static PowerPolicyWriteScope requireMediaReadPermit\(.*?(?=^// The opt-in)')
$ingress=Extract '(?ms)^        const bool optionalMediaRead=.*?^        }\r?\n(?=        if\(cmd=="gameMedia\.background")'
function Handler([string]$Name){(Extract ('(?ms)^    ipc_on\("gameMedia\.'+$Name+'", (.*?)^    }\);') 1)+'}'}
$template=Read-MediaPowerProjectionInput (Join-Path $PSScriptRoot 'fixtures/media_lease_publication_power.cpp.in')
$ready=$template.Replace('/* SCOPE */',$scope).Replace('/* INGRESS */',$ingress)
foreach($name in 'begin','claim','cancel','finish','fail'){
    $handler=if($BeforeDirectory -and $name -ne 'cancel'){
        (Read-MediaPowerProjectionInput (Join-Path $BeforeDirectory "before-$name.txt")).Trim()
    }else{Handler $name}
    $ready=$ready.Replace(('/* '+$name.ToUpperInvariant()+' */'),$handler)
}
Write-MediaPowerProjection $target $ready
