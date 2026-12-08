param([Parameter(Mandatory)][string]$Output,[string]$BeforeDownloads)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'fixtures/media_power_projection_io.ps1')
$target=Resolve-MediaPowerProjectionOutput $Output
$main=Read-MediaPowerProjectionInput (Join-Path $PSScriptRoot '../native/main.cpp')

function Extract($source,[string]$Pattern,[int]$Group=0){
    $rows=[regex]::Matches($source,$Pattern)
    if($rows.Count -ne 1){throw "Nonunique source anchor $Pattern"}
    $rows[0].Groups[$Group].Value
}
$scope=(Extract $main '(?ms)^struct PowerWriteAdmissionRejected .*?^};\r?\n')+(Extract $main '(?ms)^class PowerPolicyWriteScope .*?^};\r?\n')+(Extract $main '(?ms)^static PowerPolicyWriteScope requireMediaReadPermit\(.*?(?=^// The opt-in)')
$ingress=Extract $main '(?ms)^        const bool optionalMediaRead=.*?^        }\r?\n(?=        if\(cmd=="gameMedia\.background")'
$helpers=Extract $main '(?ms)^    const auto mediaReadPermit=.*?(?=^    ipc_on\("gameMedia\.downloads")'
$handler=if($BeforeDownloads){(Read-MediaPowerProjectionInput $BeforeDownloads).Trim()}else{(Extract $main '(?ms)^    ipc_on\("gameMedia\.downloads", (.*?)^    }\);' 1)+'}'}
$template=Read-MediaPowerProjectionInput (Join-Path $PSScriptRoot 'fixtures/media_downloads_read_power.cpp.in')
Write-MediaPowerProjection $target ($template.Replace('/* SCOPE */',$scope).Replace('/* INGRESS */',$ingress).Replace('/* HELPERS */',$helpers).Replace('/* DOWNLOADS */',$handler))
