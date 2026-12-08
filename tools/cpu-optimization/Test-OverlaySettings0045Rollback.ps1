#requires -Version 7.1
[CmdletBinding()]
param([ValidateSet('0.0.45','0.0.46')][string]$InstalledRelease='0.0.45',[switch]$AutoLibraryIndex0046,[switch]$WriterStandbyGate0046)

$ErrorActionPreference='Stop'
$install='C:\SOFT\YeMan\YeManCC'
. (Join-Path $PSScriptRoot 'OverlaySettings0045Slot.ps1')
$names=Get-OverlaySlotNames

$parent=Get-Item -LiteralPath ([IO.Path]::TrimEndingDirectorySeparator([IO.Path]::GetTempPath())) -Force
for($entry=$parent;$entry;$entry=$entry.Parent){
    if($entry.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Linked temporary path'}
}
if($parent.Root.FullName -ine 'C:\'){throw 'The rollback drill requires C: temporary storage'}
$preflight=& (Join-Path $PSScriptRoot 'Invoke-OverlaySettings0045Slot.ps1') -CheckOnly -InstalledRelease $InstalledRelease -AutoLibraryIndex0046:$AutoLibraryIndex0046 -WriterStandbyGate0046:$WriterStandbyGate0046
$original=$preflight.Original
$root=Join-Path $parent.FullName ('YMCC-SlotDrill-'+[guid]::NewGuid().ToString('N'))
$dirs=@{}
$ownsRoot=$false
try {
    $null=New-Item -ItemType Directory -Path $root
    $ownsRoot=$true
    foreach($kind in 'slot','backup','candidate','stage'){
        $dirs[$kind]=(New-Item -ItemType Directory -Path (Join-Path $root $kind)).FullName
    }
    foreach($name in $names){[IO.File]::Copy((Join-Path $install $name),(Join-Path $dirs.slot $name))}
    Assert-Slot $dirs.slot $original
    $image=Join-Path $dirs.candidate $names[0]
    [IO.File]::WriteAllText($image,'Rollback drill only; not a Windows executable.')
    @{
        schema='ymcc.native-build-identity.v1'
        nativeBuildId=('a'*64)
        nativeBytes=(Get-Item -LiteralPath $image).Length
        nativeSha256=(Get-FileHash -LiteralPath $image).Hash.ToLowerInvariant()
    } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $dirs.candidate $names[1]) -Encoding utf8
    $candidate=Get-Slot $dirs.candidate
    foreach($case in 'Normal','Mixed','CallbackFailure'){
        $quiescent={}
        $backup=New-Item -ItemType Directory -Path (Join-Path $dirs.backup $case)
        $expectedFailure=switch($case){'Mixed'{'INJECTED_AFTER_IMAGE_REPLACE'} 'CallbackFailure'{'INJECTED_CAPTURE_FAILURE'}}
        try {
            Invoke-OverlaySlotTransaction $dirs.slot $backup.FullName $dirs.stage $original $quiescent {
                try {
                    Set-OverlaySlot $dirs.candidate $dirs.slot $dirs.stage $candidate $quiescent -FaultAfterImage:($case -ceq 'Mixed')
                } catch {
                    if($case -cne 'Mixed' -or $_.Exception.Message -cne $expectedFailure){throw}
                    if((Get-FileHash -LiteralPath (Join-Path $dirs.slot $names[0])).Hash -cne $candidate.Image -or
                        (Get-FileHash -LiteralPath (Join-Path $dirs.slot $names[1])).Hash -cne $original.Identity){
                        throw 'The injection did not leave the expected mixed slot'
                    }
                    $acceptedMixed=$true
                    try {$null=Get-Slot $dirs.slot} catch {$acceptedMixed=$false}
                    if($acceptedMixed){throw 'Mixed slot passed identity validation'}
                    throw
                }
                Assert-Slot $dirs.slot $candidate
                if($case -ceq 'CallbackFailure'){throw $expectedFailure}
            }
            if($expectedFailure){throw 'Expected injected failure was absent'}
        } catch {
            if(!$expectedFailure -or $_.Exception.Message -cne $expectedFailure){throw}
        }
        Assert-Slot $dirs.slot $original
    }
    $refused=$false
    try { Set-OverlaySlot $dirs.candidate $dirs.slot $dirs.stage $candidate {throw 'INJECTED_BUSY_SLOT'} }
    catch { if($_.Exception.Message -cne 'INJECTED_BUSY_SLOT'){throw}; $refused=$true }
    if(!$refused){throw 'Occupied slot did not refuse replacement'}
    Assert-Slot $dirs.slot $original
    Assert-Slot $install $original
} finally {
    if($ownsRoot){
        if((Resolve-Path -LiteralPath $root).ProviderPath -cne $root -or
            (Split-Path -Parent $root) -ine $parent.FullName -or
            (Split-Path -Leaf $root) -cnotmatch '^YMCC-SlotDrill-[0-9a-f]{32}$' -or
            (Get-Item -LiteralPath $root -Force).Attributes.HasFlag([IO.FileAttributes]::ReparsePoint) -or
            @(Get-ChildItem -LiteralPath $root -Recurse -Force -Attributes ReparsePoint).Count){throw "Unexpected drill directory: $root"}
        [IO.Directory]::Delete($root,$true)
    }
}
[pscustomobject]@{Status='PRIVATE_ROLLBACK_PASS';SuccessAndFaultCases=4;OriginalImage=$original.Image;
    OriginalIdentity=$original.Identity;InstallTouched=$false;ScratchRemoved=!(Test-Path -LiteralPath $root)}
