#requires -Version 7.0
param([Parameter(Mandatory)][string]$Archive)
$ErrorActionPreference='Stop'
$zip=[IO.Compression.ZipFile]::OpenRead((Get-Item -LiteralPath $Archive).FullName)
function ReadEntry([string]$name) {
    $entries=@($zip.Entries | Where-Object FullName -eq $name)
    if($entries.Count -ne 1 -or $entries[0].Length -gt 8MB){throw "Missing, ambiguous or oversized: $name"}
    $reader=[IO.StreamReader]::new($entries[0].Open())
    try {$reader.ReadToEnd()} finally {$reader.Dispose()}
}
function CheckOperation($candidate) {
    foreach($key in 'schema','id','ordinal','writerPid','writerProcessCreation100ns','startedTickMs','scope'){
        if(!$op.$key -or ![object]::Equals($op.$key,$candidate.$key)){throw "Export mismatch: $key"}
    }
}
try {
    $lines=(ReadEntry 'YeManCC-export-manifest.txt') -split '\r?\n'
    $ops=@($lines -cmatch '^exportOperation=')
    if($ops.Count -ne 1){throw 'Ambiguous export'}
    $op=$ops[0].Substring(16)|ConvertFrom-Json
    $a=ReadEntry 'log-export-availability.json'|ConvertFrom-Json
    CheckOperation $a.exportOperation
    $summary=$a.modelAdaptation.summary
    if($op.schema -ne 1 -or $summary.schema -cne 'ymcc.model-adaptation-summary/1'){throw 'Unsupported schema'}
    $index=$summary.snapshotIndex
    if($index){
        if($index.schema -ne 1){throw 'Unsupported snapshot index'}
        CheckOperation $index.exportOperation
    }
    $domains=$summary.domainReceipts
    if($null -ne $domains){
        CheckOperation $domains.exportOperation
        if($domains.schema -ne 1 -or $domains.writerPid -ne $op.writerPid -or
           $domains.writerProcessCreation100ns -cne $op.writerProcessCreation100ns -or
           $domains.completeHistory -ne $false -or $domains.hardwareQueryAdded -ne $false){
            throw 'Invalid model domain receipt'
        }
    }
    $streams=[ordered]@{
        catalogAndFacts=@('model-adaptation-session.jsonl',$a.modelAdaptation.currentProcessFactsExport)
        signals=@('model-adaptation-signals-session.jsonl',$a.modelAdaptation.currentProcessSignalsExport)
        virtualFacts=@('virtual-adaptation-session.jsonl',$a.virtualAdaptation.currentProcessExport)
    }
    $result=foreach($key in $streams.Keys){
        $name,$receipt=$streams[$key]
        $rows=@((ReadEntry $name).TrimEnd() -split '\r?\n'|ForEach-Object {ConvertFrom-Json -InputObject $_})
        $head=$rows[0]
        $end=$rows[-1]
        if($summary.$key -cne $name -or $receipt.file -cne $name -or !$receipt.saved -or
           $receipt.bytes -ne $zip.GetEntry($name).Length -or $head.record -cne 'process_begin' -or
           $end.record -cne 'process_end' -or $head.writerPid -ne $op.writerPid -or
           $head.writerProcessCreation100ns -cne $op.writerProcessCreation100ns -or
           !$head.snapshotAvailable -or !$end.retainedSnapshotRowsComplete -or
           $end.writtenFacts -ne ($rows.Count-2) -or $end.writtenFacts -ne $receipt.writtenFacts -or
           $head.knownFactsAtSnapshot -ne $end.writtenFacts -or $end.omittedFacts -ne 0){throw "Incomplete or inconsistent: $name"}
        $slots=[Collections.Generic.HashSet[int]]::new()
        for($i=1;$i -lt $rows.Count-1;$i++){
            $row=$rows[$i]
            if($row.record -cne 'first_witness' -or $row.slotOrdinal -ne $i -or !$slots.Add($row.slotOrdinal)){throw "Bad ordinal: $name"}
        }
        $omitted=0
        foreach($ordinal in $end.journalDrainOutcomes.'budget-omitted'){
            if(!$slots.Remove($ordinal)){throw "Invalid journal omission: $name"}
            $omitted++
        }
        if($index -or $head.exportOperation){
            CheckOperation $head.exportOperation
            if(!$index -or $index.$key.writtenFacts -ne $end.writtenFacts -or
               $index.$key.copiedJournalBudgetOmitted -ne $omitted -or $receipt.copiedJournalBudgetOmitted -ne $omitted){
                throw "Snapshot index mismatch: $name"
            }
        }
        [ordered]@{file=$name;rows=$end.writtenFacts;copiedJournalBudgetOmitted=$omitted}
    }
    [ordered]@{id=$op.id;deviceClass=$summary.machine.deviceClass;compatibility=$summary.compatibility;binding=if($index){'export-operation'}else{'legacy-process-only'};streams=$result;domainReceipts=$domains;feedback=$summary.feedback}|ConvertTo-Json -Depth 12
} finally {$zip.Dispose()}
