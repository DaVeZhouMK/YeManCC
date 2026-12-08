param([Parameter(Mandatory)][string]$Output,[string]$BeforeResolve)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'fixtures/media_power_projection_io.ps1')
$target=Resolve-MediaPowerProjectionOutput $Output
$main=Read-MediaPowerProjectionInput (Join-Path $PSScriptRoot '../native/main.cpp')
$supervisor=Read-MediaPowerProjectionInput (Join-Path $PSScriptRoot '../native/shared_game_media_download_supervisor.h')
function Extract($source,[string]$Pattern,[int]$Group=0){
    $rows=[regex]::Matches($source,$Pattern)
    if($rows.Count -ne 1){throw "Nonunique source anchor $Pattern"}
    $rows[0].Groups[$Group].Value
}
$scope=(Extract $main '(?ms)^struct PowerWriteAdmissionRejected .*?^};\r?\n')+(Extract $main '(?ms)^class PowerPolicyWriteScope .*?^};\r?\n')+(Extract $main '(?ms)^static PowerPolicyWriteScope requireMediaReadPermit\(.*?(?=^// The opt-in)')
$ingress=Extract $main '(?ms)^        const bool optionalMediaRead=.*?^        }\r?\n(?=        if\(cmd=="gameMedia\.background")'
$helpers=Extract $main '(?ms)^    const auto mediaReadPermit=.*?(?=^    ipc_on\("gameMedia\.downloads")'
$handler=if($BeforeResolve){Read-MediaPowerProjectionInput $BeforeResolve}else{(Extract $main '(?ms)^    ipc_on\("gameMedia\.resolve", (.*?)^    }\);' 1)+'}'}
$types=Extract $supervisor '(?ms)^  struct PlaybackSource .*?(?=^  // Low byte is the threshold)'
$service=Extract $supervisor '(?ms)^  int64_t servicePlayback30\(\).*?^  }\r?\n'
$request=Extract $supervisor '(?ms)^  void requestPlayback30\(Json claim,const std::function<bool\(\)>& current=\{\}\) \{\r?\n.*?^  }\r?\n'
$template=Read-MediaPowerProjectionInput (Join-Path $PSScriptRoot 'fixtures/media_resolve_power.cpp.in')
Write-MediaPowerProjection $target ($template.Replace('/* SCOPE */',$scope).Replace('/* INGRESS */',$ingress).Replace('/* HELPERS */',$helpers).Replace('/* RESOLVE */',$handler).Replace('/* TYPES */',$types).Replace('/* SERVICE */',$service).Replace('/* REQUEST */',$request))
