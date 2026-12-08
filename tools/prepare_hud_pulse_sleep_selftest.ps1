param([string]$Output,[string]$Source=(Join-Path $PSScriptRoot '../native/main.cpp'))
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'fixtures/media_power_projection_io.ps1')
$target=if($PSBoundParameters.ContainsKey('Output')){Resolve-MediaPowerProjectionOutput $Output}else{$null}
$main=Read-MediaPowerProjectionInput $Source
function Extract([string]$Pattern,[int]$Group=0){
    $matches=[regex]::Matches($main,$Pattern)
    if($matches.Count -ne 1){throw "Nonunique source anchor $Pattern"}
    $matches[0].Groups[$Group].Value
}
$scope=(Extract '(?ms)^struct PowerWriteAdmissionRejected .*?^};\r?\n')+(Extract '(?ms)^class PowerPolicyWriteScope .*?^};\r?\n')
$fast=Extract '(?ms)^static std::atomic<std::shared_ptr<const PowerPolicyWriteScope>> g_monitorFastFrames;.*?^}\r?\n'
$tick=Extract '(?ms)^static std::string g_monitorHudPulseNonce;.*?(?=^#include "radial_touch_hold\.h")'
$frames=Extract '(?ms)^static void monitorSnapshotPublishFramesBorrowed\(.*?(?=^// IPC )'
$notice=Extract '(?ms)^static void monitorSharedPowerChanged\(\)\{.*?^}\r?\n'
$set=Extract '(?ms)^    ipc_on\("monitor\.hudPulse\.set", (.*?)^    }\);' 1
$ack=Extract '(?ms)^    ipc_on\("monitor\.hudPulse\.ack", (.*?)^    }\);' 1
$template=(Read-MediaPowerProjectionInput (Join-Path $PSScriptRoot 'fixtures/hud_pulse_sleep_power.cpp.in'))
$text=$template.Replace('/* SCOPE */',$scope).Replace('/* FAST */',$fast).Replace('/* TICK */',$tick).Replace('/* FRAMES */',$frames).Replace('/* NOTICE */',$notice).Replace('/* SET */',$set+'}').Replace('/* ACK */',$ack+'}')
Write-MediaPowerProjection $target $text
