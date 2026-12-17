#requires -Version 7.0
param([Parameter(Mandatory)][string]$Archive)
$ErrorActionPreference='Stop'
$zip=[IO.Compression.ZipFile]::OpenRead((Get-Item -LiteralPath $Archive).FullName)
function Lines([string]$Name) {
    $members=@($zip.Entries | Where-Object FullName -eq $Name)
    if(!$members.Count){return}
    if($members.Count -ne 1 -or $members[0].Length -gt 32MB){throw "Ambiguous or oversized member: $Name"}
    $reader=[IO.StreamReader]::new($members[0].Open())
    try {while($null -ne ($line=$reader.ReadLine())){$line}} finally {$reader.Dispose()}
}
try {
    $manifest=@(Lines 'YeManCC-export-manifest.txt')
    $ops=@($manifest -cmatch '^exportOperation=')
    if($ops.Count -ne 1){throw 'Missing or ambiguous export operation'}
    $op=$ops[0].Substring(16) | ConvertFrom-Json
    if("$($op.writerPid)" -notmatch '^[1-9][0-9]*$' -or "$($op.writerProcessCreation100ns)" -notmatch '^[1-9][0-9]*$'){
        throw 'Missing export writer identity'
    }
    $names='keyboard','vendor','deckMapped','deckFrame','deckAccepted','deckRejected'
    $bits=@{}
    function AddStates($states){
        foreach($name in $names){
            $v=$states.$name
            if($v -isnot [long] -and $v -isnot [int] -or $v -lt 0 -or $v -gt 15){throw "Invalid state: $name"}
            $bits[$name]=[int]$bits[$name] -bor $v
        }
    }
    $summary=$null
    if($manifest -cmatch '^modelAdaptationSummary='){
        $receipt=(Lines 'log-export-availability.json') -join "`n" | ConvertFrom-Json
        $summary=$receipt.modelAdaptation.summary
        if($null -ne $summary){
            $other=$receipt.exportOperation
            foreach($field in 'schema','id','writerPid','writerProcessCreation100ns','ordinal','startedTickMs','scope'){
                if(!$op.$field -or ![object]::Equals($op.$field,$other.$field)){throw "Export mismatch: $field"}
            }
            if($op.schema -ne 1 -or $summary.schema -cne 'ymcc.model-adaptation-summary/1' -or
                ![object]::Equals($summary.machine.resolved,$true) -or
                $summary.machine.deviceClass -cne 'HandheldCompanion.Devices.OneXPlayerX2MiniPro' -or
                $null -eq $summary.miniRear){throw 'No matching Mini Pro summary'}
            AddStates $summary.miniRear.processStates
        }
    }
    $stats=[ordered]@{
        version=($manifest -cmatch '^appVersion=' ) -replace '^appVersion=',''
        pid=$op.writerPid
        birth="$($op.writerProcessCreation100ns)"
        miniOwnerRows=0
        edgeWindows=0
        rawF15Down=0
        rawF15Up=0
        rawF16Down=0
        rawF16Up=0
        deckFrameAckObserved=$false
        malformedRows=0
        processStates=$null
        physicalInputWitnesses=$null
        deckOutputWitnesses=$null
        sameFrameSlots=$null
        inputOutputCorrelationProven=$false
        stateSource=if($summary){'export-summary'}else{'owner-logs'}
        steamConsumptionProven=$false
    }
    foreach($file in 'native-detail.log.1','native-detail.log','native-lifecycle.log.1','native-lifecycle.log','focus-trace.log.1','focus-trace.log'){
        foreach($line in (Lines $file)){
            if($line -notmatch '"(onex-x2-owner|input-edge-window|input-host-frame-evidence)"'){continue}
            try {$row=$line|ConvertFrom-Json -Depth 64} catch {$stats.malformedRows++;continue}
            $writer=if($row.event -eq 'input-edge-window'){$row.writerPid}else{$row.pid}
            if("$writer" -ne "$($op.writerPid)" -or "$($row.writerProcessCreation100ns)" -ne $stats.birth){continue}
            if($row.event -eq 'onex-x2-owner' -and $row.selectedClass -ceq 'HandheldCompanion.Devices.OneXPlayerX2MiniPro'){
                $stats.miniOwnerRows++
                $states=$row.miniRearProcessStates
                if(!$summary -and $null -ne $states){AddStates $states}
            } elseif($row.event -eq 'input-host-frame-evidence'){
                $ack=$row.frameProof.hostReceipt
                if($ack.persona -ceq 'steamdeck' -and $ack.hostAckAccepted -is [bool] -and $ack.hostAckAccepted){
                    $stats.deckFrameAckObserved=$true
                }
            } elseif($row.event -eq 'input-edge-window'){
                $stats.edgeWindows++
                foreach($e in $row.events){
                    if($e.channel -cne 'raw-keyboard' -or $e.code -notin 126,127 -or $e.scan -ne ($e.code-24) -or
                        $e.deviceHandle -ne 0 -or $e.extraInfo -ne 0 -or $e.down -isnot [bool]){continue}
                    $key=if($e.code -eq 126){'rawF15'}else{'rawF16'}
                    if($e.down -and $e.message -eq 256 -and $e.flags -eq 0){$stats[$key+'Down']++}
                    if(!$e.down -and $e.message -eq 257 -and $e.flags -eq 1){$stats[$key+'Up']++}
                }
            }
        }
    }
    if(!$summary -and !$stats.miniOwnerRows){throw 'No X2 Mini Pro owner in export process'}
    if($null -ne $summary.miniRear.sameFrameSlots){
        $stats.sameFrameSlots=[ordered]@{}
        foreach($field in 'mappedMissingFromFrame','frameMissingFromEffective','mappedAndAccepted','mappedAndRejected'){
            $v=$summary.miniRear.sameFrameSlots.$field
            if(($v -isnot [int] -and $v -isnot [long]) -or $v -lt 0 -or $v -gt 3){throw "Invalid slot mask: $field"}
            $stats.sameFrameSlots[$field]=@(if($v -band 1){'L5'};if($v -band 2){'R5'})
        }
    }
    if($bits.Count){
        # An OEM mapping can contribute to a Deck slot independently of M1/M2.
        # These sets have neither event order nor a per-press join key.
        $stats.physicalInputWitnesses=[ordered]@{}
        $stats.deckOutputWitnesses=[ordered]@{}
        foreach($side in 'left','right'){
            $mask=if($side -eq 'left'){10}else{12}
            $slot=if($side -eq 'left'){'L5'}else{'R5'}
            $stats.physicalInputWitnesses[$side]=@('keyboard','vendor' | Where-Object { $bits[$_] -band $mask })
            $stats.deckOutputWitnesses[$slot]=@('deckMapped','deckFrame','deckAccepted','deckRejected' | Where-Object { $bits[$_] -band $mask })
        }
        $stats.processStates=[ordered]@{}
        foreach($name in $names){
            $stats.processStates[$name]=@(foreach($i in 0..3){
                if($bits[$name] -band (1 -shl $i)){@('neutral','left','right','both')[$i]}
            })
        }
    }
    $stats|ConvertTo-Json -Depth 5
} finally {$zip.Dispose()}
