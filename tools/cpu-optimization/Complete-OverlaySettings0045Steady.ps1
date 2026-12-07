#requires -Version 7.4
[CmdletBinding()]
param([Parameter(Mandatory)][string]$CampaignPath)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'OverlaySettings0045Slot.ps1')
$root=(Assert-OverlayOrdinaryPath $CampaignPath -Directory).FullName
if((Split-Path -Leaf $root) -cnotmatch '^(Overlay|Tracker)Steady-[a-f0-9]{12}$'){throw 'Expected an owned steady campaign directory'}
$requiredCandidate=if($Matches[1] -ceq 'Tracker'){'GameLinkTracker'}else{'OverlaySettings'}
$campaign=Get-Content -LiteralPath (Assert-OverlayOrdinaryPath (Join-Path $root 'CAMPAIGN.json')).FullName -Raw | ConvertFrom-Json
$candidate=if($campaign.PSObject.Properties['candidate']){$campaign.candidate}else{'OverlaySettings'}
if($candidate -cne $requiredCandidate){throw 'Steady directory and candidate disagree'}
$receipt=Join-Path $root 'ETL-CLEANUP.json'
if(Test-Path -LiteralPath $receipt){throw 'Campaign already has a cleanup receipt'}
$text=& (Join-Path $PSScriptRoot 'Read-OverlaySettings0045Steady.ps1') -CampaignPath $root
$report=$text | ConvertFrom-Json
$inventory=@(foreach($run in $report.runs){
    $cap=(Assert-OverlayOrdinaryPath $run.capture -Directory).FullName
    $armDir=(Assert-OverlayOrdinaryPath (Split-Path -Parent $cap) -Directory).FullName
    if((Split-Path -Parent $armDir) -cne $root){throw 'Capture is not inside the campaign'}
    $etl=Assert-OverlayOrdinaryPath (Join-Path $cap 'YMCC-CPU.etl')
    $stackPath=Join-Path $armDir 'STACKS.json'
    if(!(Test-Path -LiteralPath $stackPath)){
        # Each parser process gets its own assembly context and releases the ETL before cleanup.
        $stackText=& (Join-Path $PSHOME 'pwsh.exe') -NoProfile -NonInteractive -File `
            (Join-Path $PSScriptRoot 'Read-OverlaySteadyStacks.ps1') -CapturePath $cap
        if($LASTEXITCODE){throw "Stack replay failed: $cap"}
        $null=$stackText | ConvertFrom-Json
        $stackText | Out-File -LiteralPath $stackPath -NoClobber -Encoding utf8
    }
    $stack=Get-Content -LiteralPath (Assert-OverlayOrdinaryPath $stackPath).FullName -Raw | ConvertFrom-Json
    $sha=(Get-FileHash -LiteralPath $etl.FullName).Hash
    if($stack.etlSha256 -ine $sha -or $run.etlSha256 -ine $sha -or $stack.exeSha256 -ine $run.exeSha256 -or
        $stack.pid -ne $run.pid -or $stack.birthFileTime -cne $run.birth){throw "Trace identity mismatch: $cap"}
    $keep=$stack.EventsLost -ne 0 -or !$stack.sampledEnvelopeContainsWindow -or $stack.matchedSamples -le 0
    [pscustomobject]@{arm=$run.ordinal;path=$etl.FullName;bytes=$etl.Length;sha256=$sha;
        eventsLost=$stack.EventsLost;envelope=$stack.sampledEnvelopeContainsWindow;matched=$stack.matchedSamples;retain=$keep;deleted=$false}
})
$steady=Join-Path $root 'STEADY.json'
if(Test-Path -LiteralPath $steady){
    if((Get-Content -LiteralPath (Assert-OverlayOrdinaryPath $steady).FullName -Raw).TrimEnd() -cne $text.TrimEnd()){
        throw 'Existing steady report differs from current readback'
    }
}else{$text | Out-File -LiteralPath $steady -NoClobber -Encoding utf8}
try {
    foreach($entry in $inventory){
        if($entry.retain){continue}
        $etl=Assert-OverlayOrdinaryPath $entry.path
        if((Get-FileHash -LiteralPath $etl.FullName).Hash -cne $entry.sha256){throw 'Trace changed after inventory'}
        [IO.File]::Delete($etl.FullName)
        $entry.deleted=!(Test-Path -LiteralPath $etl.FullName)
        if(!$entry.deleted){throw 'Trace still exists after cleanup'}
    }
} finally {
    $inventory | ConvertTo-Json -Depth 5 | Out-File -LiteralPath $receipt -NoClobber -Encoding utf8
}
[pscustomobject]@{report=$steady;cleanup=$receipt;completeCounterComparison=$report.completeCounterComparison;
    deleted=@($inventory | Where-Object deleted).Count;retained=@($inventory | Where-Object retain).Count}
