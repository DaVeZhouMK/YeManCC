# Schedule validation only. No windows, apps or recorder are touched.
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'AlternatingFocusSchedule.ps1')
$roles='game','desktop','game','desktop','game'
$sample=@{sequence=$roles;focusOffsetsMs=@(0,2000,4000,6000,8000)}
$valid=@(Get-AlternatingFocusSchedule $sample 10000)
if($valid.Count -ne 5 -or ($valid.role -join ',') -cne ($roles -join ',') -or ($valid.offsetMs -join ',') -cne '0,2000,4000,6000,8000'){
 throw 'Valid focus schedule did not round trip.'
}
if(@(Get-AlternatingFocusSchedule @{sequence=$roles} 10000).Count){throw 'Passive plan should not schedule actions.'}
$bad=@(
 @{sequence=$roles;focusOffsetsMs=@(1,2000,4000,6000,8000)},
 @{sequence=$roles;focusOffsetsMs=@(0,999,4000,6000,8000)},
 @{sequence=$roles;focusOffsetsMs=@(0,2000,4000,6000,9001)},
 @{sequence=$roles;focusOffsetsMs=@(0,'2000',4000,6000,8000)},
 @{sequence=@('desktop','game','desktop','game','desktop');focusOffsetsMs=$sample.focusOffsetsMs},
 @{sequence=@('game','desktop','game','desktop');focusOffsetsMs=@(0,2000,4000,6000)},
 @{sequence=$roles;focusOffsetsMs=@(0,2000,4000,6000)}
)
foreach($item in $bad){
 $rejected=$false
 try{$null=@(Get-AlternatingFocusSchedule $item 10000)}catch{$rejected=$_.Exception.Message -match 'focus'}
 if(!$rejected){throw 'Invalid schedule was not rejected.'}
}
$ownerCases=@(
 @{target=@{persona='steamdeck';buttonMappingEnabled=$true;gyroEnabled=$false};blocked=$true},
 @{target=@{persona='steamdeck';buttonMappingEnabled=$false;gyroEnabled=$true};blocked=$true},
 @{target=@{persona='steamdeck';buttonMappingEnabled=$true;gyroEnabled=$true};blocked=$true},
 @{target=@{persona='steamdeck';buttonMappingEnabled=$false;gyroEnabled=$false};blocked=$false},
 @{target=@{persona='steamdeck';buttonMappingEnabled='true';gyroEnabled=1};blocked=$false},
 @{target=@{persona='xbox360';buttonMappingEnabled=$true;gyroEnabled=$true};blocked=$false},
 @{target=@{};blocked=$false}
)
foreach($case in $ownerCases){
 $blocked=$false
 try {Assert-AutoPersistedMouseOwner @{input=@{outputTarget=$case.target}}}
 catch {if($_.Exception.Message -notlike '*saved SteamDeck virtual controller*'){throw};$blocked=$true}
 if($blocked -ne $case.blocked){throw 'Saved mouse ownership gate returned the wrong result.'}
}
"PASS controlled and passive schedule plans, $($bad.Count) rejection cases, and $($ownerCases.Count) saved ownership cases"
