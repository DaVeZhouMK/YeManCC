# Pure classification of the one supported same-image child for slot teardown.
# Caller holds live process handles and validates the installed path/session.
function Split-ValidatedAutoSlotHosts([object[]]$Rows,[string]$InstalledImage){
    if($Rows.Count -gt 2){throw 'Unexpected number of YMCC main/worker instances.'}
    $marker='--ymcc-decky-binding-worker'
    $workerPattern='^"'+[regex]::Escape($InstalledImage)+'" '+$marker+' ([1-9][0-9]{0,19}) ([1-9][0-9]{0,19})$'
    $worker=$null;$root=$null
    foreach($row in $Rows){
        if(!$row.Command -or $row.Pid -le 0 -or $row.Birth -le 0){throw 'Incomplete held YMCC process evidence.'}
        $match=[regex]::Match($row.Command,$workerPattern,[Text.RegularExpressions.RegexOptions]::IgnoreCase)
        if($match.Success -and $row.Command.Contains($marker,[StringComparison]::Ordinal) -and
            $match.Groups[1].Value -cne $match.Groups[2].Value){
            if($worker){throw 'More than one known YMCC binding worker.'}
            $worker=$row
        }else{
            if($root -or $row.Command -match '--ymcc-decky-binding'){throw 'Unrecognized YMCC same-image process.'}
            $root=$row
        }
    }
    if($worker -and (!$root -or $worker.Pid -eq $root.Pid -or $worker.ParentPid -ne $root.Pid -or $worker.Birth -le $root.Birth)){
        throw 'YMCC binding worker not owned by the live main process.'
    }
    @{root=$root;worker=$worker}
}
