# Pure validation; the capture owns process/window admission and all Win32 calls.
function Get-AlternatingFocusSchedule($plan,[int]$durationMs){
 $values=$plan.focusOffsetsMs
 if($null -eq $values){return}
 $sequence=$plan.sequence
 if($values -isnot [array] -or $sequence -isnot [array] -or $values.Count -ne $sequence.Count -or
    $values.Count -lt 5 -or $values.Count -gt 21 -or $values.Count%2 -ne 1){throw 'Invalid controlled focus schedule.'}
 $previous=-1000
 for($i=0;$i -lt $values.Count;$i++){
  $role=if($i%2 -eq 0){'game'}else{'desktop'}
  $at=$values[$i]
  if($sequence[$i] -cne $role -or ($at -isnot [int] -and $at -isnot [long]) -or
     ($i -eq 0 -and $at -ne 0) -or $at -lt ($previous+1000) -or $at -gt ($durationMs-1000)){
   throw 'Controlled focus requires game-first alternation, a zero start, and at least one second per dwell.'
  }
  [pscustomobject]@{role=$role;offsetMs=$at}
  $previous=$at
 }
}

# This campaign restarts YMCC with persisted settings. Do not spend six arms
# on a profile whose saved virtual controller ordinarily delegates mouse
# ownership to Steam. This is not a proof of live ownership or its absence.
function Assert-AutoPersistedMouseOwner($config){
 $target=$config.input.outputTarget
 if($target.persona -ceq 'steamdeck' -and (
    ($target.buttonMappingEnabled -is [bool] -and $target.buttonMappingEnabled) -or
    ($target.gyroEnabled -is [bool] -and $target.gyroEnabled))){
  throw 'Auto CPU campaign cannot use the saved SteamDeck virtual controller profile: it delegates mouse control to Steam. No settings were changed.'
 }
}
