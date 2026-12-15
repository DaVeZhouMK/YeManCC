param([string]$Output,[string]$Source=(Join-Path $PSScriptRoot '../native/main.cpp'))
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'fixtures/media_power_projection_io.ps1')
$target=if($PSBoundParameters.ContainsKey('Output')){Resolve-MediaPowerProjectionOutput $Output}else{$null}
$main=Read-MediaPowerProjectionInput $Source
function Extract([string]$Pattern){
    $found=[regex]::Matches($main,$Pattern)
    if($found.Count -ne 1){throw "Nonunique source anchor $Pattern"}
    $found[0].Value
}
$classifier=Extract '(?ms)^static bool ipc_cmd_async\(.*?^}\r?\n'
$scope=(Extract '(?ms)^struct PowerWriteAdmissionRejected .*?^};\r?\n')+(Extract '(?ms)^class PowerPolicyWriteScope .*?^};\r?\n')
$ingress=Extract '(?ms)^        if\(cmd=="monitor\.start"\|\|cmd=="monitor\.takeover".*?^        }\r?\n'
$delete=Extract '(?ms)^static void nativeMonitorDeleteOutputs\(.*?^}\r?\n'
$relay=(Extract '(?ms)^static void monitorRelayOffLocked\(.*?^}\r?\n')+(Extract '(?ms)^static json monitorTakeoverApplyFn\(.*?^}\r?\n')+(Extract '(?ms)^static json monitorReleaseRelayFn\(.*?^}\r?\n')
$mode=Extract '(?ms)^static bool nativeMonitorSetMode\(.*?^}\r?\n'
$snapshotScope=Extract '(?ms)^static bool captureTdpPowerScope\([^\r\n]+\) \{.*?^}\r?\n'
$commands=Extract '(?ms)^    const auto monitorRequestPower=.*?(?=^    // TDP daemon)'
$template=Read-MediaPowerProjectionInput (Join-Path $PSScriptRoot 'fixtures/monitor_demand_power.cpp.in')
$text=$template.Replace('/* SCOPE */',$scope).Replace('/* INGRESS */',$ingress).Replace('/* DELETE */',$delete).Replace('/* RELAY */',$relay).Replace('/* MODE */',$mode).Replace('/* SNAPSHOT_SCOPE */',$snapshotScope).Replace('/* COMMANDS */',$commands).Replace('/* DISPATCH_CLASSIFIER */',$classifier)
Write-MediaPowerProjection $target $text
