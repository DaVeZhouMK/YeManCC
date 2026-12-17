#requires -Version 7.0
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'fixture_workspace_scope.ps1')
Invoke-YmccWorkspaceFixture -Prefix 'onex-mini-rear' -ToolsDirectory $PSScriptRoot -Action {
param($miniScratch)
$archive=Join-Path $miniScratch ("mini-"+[guid]::NewGuid()+".zip")
function Row($birth,$accepted){
    @{event='onex-x2-owner';pid=7;writerProcessCreation100ns=$birth
      selectedClass='HandheldCompanion.Devices.OneXPlayerX2MiniPro'
      miniRearProcessStates=@{keyboard=7;vendor=9;deckMapped=15;deckFrame=7;deckAccepted=$accepted;deckRejected=8}
    } | ConvertTo-Json -Compress
}
function Member($name,$lines){
    $writer=[IO.StreamWriter]::new($zip.CreateEntry($name).Open())
    try {foreach($line in $lines){$writer.WriteLine($line)}} finally {$writer.Dispose()}
}
try {
    $zip=[IO.Compression.ZipFile]::Open($archive,[IO.Compression.ZipArchiveMode]::Create)
    try {
        Member 'YeManCC-export-manifest.txt' @('exportOperation={"writerPid":7,"writerProcessCreation100ns":"42"}','appVersion=0.0.49.0')
        Member 'native-detail.log.1' @((Row '41' 8),(Row '42' 1))
        Member 'native-detail.log' @((Row '42' 6))
    } finally {$zip.Dispose()}
    $result=& "$PSScriptRoot/onex-mini-rear-log.ps1" -Archive $archive | ConvertFrom-Json
    if($result.miniOwnerRows -ne 2 -or $result.deckFrameAckObserved -or $result.steamConsumptionProven -or
        ($result.processStates.deckAccepted -join ',') -ne 'neutral,left,right' -or
        ($result.processStates.deckRejected -join ',') -ne 'both' -or
        ($result.processStates.deckMapped -join ',') -ne 'neutral,left,right,both'){throw 'Mixed process or stage evidence'}
    'PASS process isolation, rotation, mapped / accepted / rejected separation'
    foreach($case in 'summary','independent-output','ordinal','other-model','invalid-state'){
        $zip=[IO.Compression.ZipFile]::Open($archive,[IO.Compression.ZipArchiveMode]::Update)
        try {
            foreach($entry in @($zip.Entries)){$entry.Delete()}
            $op=@{schema=1;id='a';writerPid=7;writerProcessCreation100ns='42';ordinal='1';startedTickMs='345';scope='test'}
            Member 'YeManCC-export-manifest.txt' @(('exportOperation='+($op|ConvertTo-Json -Compress)),'modelAdaptationSummary=log-export-availability.json#/modelAdaptation/summary')
            $machine=@{resolved=$true;deviceClass='HandheldCompanion.Devices.OneXPlayerX2MiniPro'}
            $states=(Row '42' 2|ConvertFrom-Json).miniRearProcessStates
            if($case -eq 'independent-output'){
                $states.keyboard=4
                $states.vendor=1
                $states.deckRejected=1
            }
            if($case -eq 'ordinal'){$op.ordinal='2'}
            if($case -eq 'other-model'){$machine.deviceClass='AIR'}
            if($case -eq 'invalid-state'){$states.deckAccepted=16}
            $summary=@{schema='ymcc.model-adaptation-summary/1';machine=$machine;miniRear=@{processStates=$states}}
            if($case -eq 'independent-output'){
                $summary.miniRear.sameFrameSlots=@{mappedMissingFromFrame=0;frameMissingFromEffective=2;mappedAndAccepted=1;mappedAndRejected=0}
            }
            Member 'log-export-availability.json' (@{exportOperation=$op;modelAdaptation=@{summary=$summary}}|ConvertTo-Json -Depth 9)
        } finally {$zip.Dispose()}
        try {$result=& "$PSScriptRoot/onex-mini-rear-log.ps1" -Archive $archive | ConvertFrom-Json}
        catch {
            $expected=@{ordinal='Export mismatch: ordinal';'other-model'='No matching Mini Pro summary';'invalid-state'='Invalid state: deckAccepted'}
            if(!$expected.ContainsKey($case) -or $_.Exception.Message -ne $expected[$case]){throw}
            continue
        }
        if($case -eq 'independent-output'){
            if(($result.sameFrameSlots.mappedAndAccepted -join ',') -ne 'L5' -or
                ($result.sameFrameSlots.frameMissingFromEffective -join ',') -ne 'R5' -or
                $result.sameFrameSlots.mappedAndRejected.Count -ne 0 -or
                $result.physicalInputWitnesses.left.Count -ne 0 -or
                ($result.physicalInputWitnesses.right -join ',') -ne 'keyboard' -or
                ($result.deckOutputWitnesses.L5 -join ',') -ne 'deckMapped,deckFrame,deckAccepted' -or
                ($result.deckOutputWitnesses.R5 -join ',') -ne 'deckMapped,deckFrame' -or
                $result.inputOutputCorrelationProven -ne $false){throw 'Input and output witnesses mixed'}
            continue
        }
        if($case -ne 'summary' -or $result.stateSource -ne 'export-summary' -or $result.miniOwnerRows -ne 0 -or
           ($result.processStates.deckAccepted -join ',') -ne 'left'){throw "Unexpected summary: $case"}
    }
    'PASS summary without detail, export mismatch, model and state validation'
} finally {if(Test-Path -LiteralPath $archive){Remove-Item -LiteralPath $archive}}
}
