# Dot-source only from the rollback drill and the installed A/B runner.
function Get-OverlaySlotNames { 'YeManCC.exe','native-build-identity.json' }

function Assert-OverlayOrdinaryPath([string]$Path,[switch]$Directory){
    $item=Get-Item -LiteralPath $Path -Force -ErrorAction Stop
    if($item.PSIsContainer -ne $Directory.IsPresent){throw "Wrong item type: $Path"}
    for($entry=$item;$entry;$entry=if($entry -is [IO.FileInfo]){$entry.Directory}else{$entry.Parent}){
        if($entry.Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)){throw "Linked item: $Path"}
    }
    $item
}

function Get-Slot([string]$dir){
    $names=Get-OverlaySlotNames
    $image=Assert-OverlayOrdinaryPath (Join-Path $dir $names[0])
    $identity=Assert-OverlayOrdinaryPath (Join-Path $dir $names[1])
    $bytes=[IO.File]::ReadAllBytes($identity.FullName)
    $receipt=[Text.Encoding]::UTF8.GetString($bytes).TrimStart([char]0xfeff) | ConvertFrom-Json
    $imageHash=(Get-FileHash -LiteralPath $image.FullName).Hash
    if($receipt.schema -cne 'ymcc.native-build-identity.v1' -or
        $receipt.nativeBuildId -cnotmatch '^[a-f0-9]{64}$' -or
        $receipt.nativeBytes -ne $image.Length -or $receipt.nativeSha256 -ine $imageHash){
        throw "Not a sealed slot: $dir"
    }
    [pscustomobject]@{Image=$imageHash;Identity=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes));BuildId=$receipt.nativeBuildId}
}

function Assert-Slot([string]$dir,$expected){
    $actual=Get-Slot $dir
    if($actual.Image -cne $expected.Image -or $actual.Identity -cne $expected.Identity){throw "Slot changed: $dir"}
}

function Set-OverlaySlot([string]$source,[string]$slot,[string]$stage,$expected,[scriptblock]$Quiescent,[switch]$FaultAfterImage){
    $names=Get-OverlaySlotNames
    $null=Assert-OverlayOrdinaryPath $slot -Directory
    $null=Assert-OverlayOrdinaryPath $stage -Directory
    Assert-Slot $source $expected
    foreach($name in $names){
        $staged=Join-Path $stage $name
        if(Test-Path -LiteralPath $staged){$null=Assert-OverlayOrdinaryPath $staged}
        $null=Assert-OverlayOrdinaryPath (Join-Path $slot $name)
        [IO.File]::Copy((Join-Path $source $name),$staged,$true)
    }
    Assert-Slot $stage $expected
    $null=& $Quiescent
    [IO.File]::Replace((Join-Path $stage $names[0]),(Join-Path $slot $names[0]),[NullString]::Value)
    if($FaultAfterImage){throw 'INJECTED_AFTER_IMAGE_REPLACE'}
    [IO.File]::Replace((Join-Path $stage $names[1]),(Join-Path $slot $names[1]),[NullString]::Value)
    Assert-Slot $slot $expected
}

function Invoke-OverlaySlotTransaction([string]$slot,[string]$backup,[string]$stage,$original,[scriptblock]$Quiescent,[scriptblock]$Body){
    $null=& $Quiescent
    Assert-Slot $slot $original
    foreach($name in Get-OverlaySlotNames){[IO.File]::Copy((Join-Path $slot $name),(Join-Path $backup $name))}
    Assert-Slot $backup $original
    try { & $Body }
    finally {
        try {
            # The callback must close any process it launched before returning, including on failure.
            $null=& $Quiescent
            $alreadyRestored=$false
            try { Assert-Slot $slot $original; $alreadyRestored=$true } catch { }
            if(!$alreadyRestored){Set-OverlaySlot $backup $slot $stage $original $Quiescent}
            Assert-Slot $slot $original
        } catch { throw "Cannot verify the original slot. Backup retained at ${backup}: $($_.Exception.Message)" }
    }
}
