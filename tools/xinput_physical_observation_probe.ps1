[CmdletBinding()]
param(
  [int]$DurationSeconds = 20,
  [string]$OutputPath,
  [ValidateSet('baseline','during-transition','after-hide','after-return','unspecified')][string]$Phase = 'unspecified'
)
$ErrorActionPreference = 'Stop'
if ($DurationSeconds -lt 5 -or $DurationSeconds -gt 60) { throw 'DurationSeconds must be between 5 and 60.' }
$source = @'
using System;
using System.Runtime.InteropServices;
public static class YeManXInputProbe {
  [StructLayout(LayoutKind.Sequential)] public struct Gamepad { public ushort wButtons; public byte bLeftTrigger,bRightTrigger; public short sThumbLX,sThumbLY,sThumbRX,sThumbRY; }
  [StructLayout(LayoutKind.Sequential)] public struct State { public uint dwPacketNumber; public Gamepad Gamepad; }
  [DllImport("xinput1_4.dll", EntryPoint="XInputGetState")] public static extern uint GetState(uint user, out State state);
}
'@
if (-not ('YeManXInputProbe' -as [type])) { Add-Type -TypeDefinition $source }
$samples=@(); $last=@{}; $connectedSlots=@()
$resultCounts=@{}; $lastResult=@{}; $transitions=@()
$startedUtc=[DateTime]::UtcNow.ToString('o')
$clock=[Diagnostics.Stopwatch]::StartNew()
Write-Output "XInput read-only observation running for $DurationSeconds seconds ($Phase). Move the left stick, press A and X, then release."
while($clock.Elapsed.TotalSeconds -lt $DurationSeconds){
  foreach($slot in 0..3){
    $state=New-Object YeManXInputProbe+State; $rc=[YeManXInputProbe]::GetState($slot,[ref]$state)
    $key="$slot/$rc"
    $resultCounts[$key]=1+[int]$resultCounts[$key]
    if(!$lastResult.ContainsKey($slot) -or $rc -ne $lastResult[$slot]){
      $transitions += [ordered]@{timestampUtc=[DateTime]::UtcNow.ToString('o');elapsedMs=$clock.ElapsedMilliseconds;slot=$slot;win32Result=$rc}
      $lastResult[$slot]=$rc
      [void]$last.Remove($slot)
    }
    if($rc -eq 0){
      if($slot -notin $connectedSlots){$connectedSlots += $slot}
      $value=[ordered]@{packet=[uint32]$state.dwPacketNumber;buttons=[uint16]$state.Gamepad.wButtons;leftTrigger=[byte]$state.Gamepad.bLeftTrigger;rightTrigger=[byte]$state.Gamepad.bRightTrigger;leftX=[int16]$state.Gamepad.sThumbLX;leftY=[int16]$state.Gamepad.sThumbLY;rightX=[int16]$state.Gamepad.sThumbRX;rightY=[int16]$state.Gamepad.sThumbRY}
      $json=$value|ConvertTo-Json -Compress
      if($json -ne $last[$slot]){$samples += [ordered]@{timestampUtc=[DateTime]::UtcNow.ToString('o');elapsedMs=$clock.ElapsedMilliseconds;slot=$slot;state=$value};$last[$slot]=$json}
    }
  }
  Start-Sleep -Milliseconds 50
}
$hasButton=@($samples|Where-Object {$_.state.buttons -ne 0}).Count -gt 0
$hasAxis=@($samples|Where-Object {[Math]::Abs([int]$_.state.leftX) -gt 2500 -or [Math]::Abs([int]$_.state.leftY) -gt 2500 -or [Math]::Abs([int]$_.state.rightX) -gt 2500 -or [Math]::Abs([int]$_.state.rightY) -gt 2500}).Count -gt 0
$out=$OutputPath
if(!$out){
  $repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..\..')).Path
  $out=Join-Path $repo 'Mainline\Build\Validation\HC-Parity\R1-xinput-physical-observation-20260903.json'
}
$result=[ordered]@{evidenceId='R1-XINPUT-PHYSICAL-OBSERVATION-20260903';status=if($connectedSlots.Count -gt 0 -and ($hasButton -or $hasAxis)){'PASS'}elseif($connectedSlots.Count -gt 0){'OBSERVATION_REQUIRED'}else{'NO_XINPUT_CONTROLLER'};systemMutation=$false;durationSeconds=$DurationSeconds;connected=($connectedSlots.Count -gt 0);connectedSlots=$connectedSlots;buttonObserved=$hasButton;axisObserved=$hasAxis;samples=$samples;conclusion='Read-only XInput observation across slots 0-3. No HidHide, virtual device, HC or host operation was invoked.';generatedUtc=[DateTime]::UtcNow.ToString('o')}
$result.formatVersion=2
$result.phase=$Phase
$result.startedUtc=$startedUtc
$result.observerPid=$PID
$result.observerPath=(Get-Process -Id $PID).Path
$result.slotResultCounts=$resultCounts
$result.slotTransitions=$transitions
$otherErrors=@($resultCounts.Keys|Where-Object {$_ -notmatch '/(0|1167)$'})
if(!$connectedSlots.Count -and $otherErrors.Count){$result.status='OBSERVATION_ERROR'}
$result.conclusion='Read-only XInput samples from this process. Slot does not identify hardware or prove input delivery to another process. Phase is operator-supplied, not a HidHide receipt.'
$result|ConvertTo-Json -Depth 8|Set-Content -LiteralPath $out -Encoding UTF8
Write-Output "R1 XINPUT PHYSICAL OBSERVATION: $($result.status)"
Write-Output "Evidence: $out"
