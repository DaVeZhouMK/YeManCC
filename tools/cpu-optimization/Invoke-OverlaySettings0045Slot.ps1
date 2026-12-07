#requires -Version 7.1
[CmdletBinding(DefaultParameterSetName='Check')]
param(
    [Parameter(Mandatory,ParameterSetName='Check')][switch]$CheckOnly,
    [Parameter(Mandatory,ParameterSetName='Run')][System.Collections.IDictionary]$Pair,
    [Parameter(Mandatory,ParameterSetName='Run')][scriptblock]$CaptureArm
)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'OverlaySettings0045Slot.ps1')
$slot='C:\SOFT\YeMan\YeManCC'
$expectedImage='9C919BEFBEA3650E298535F5615B651E2EDE15DF836847EDE5E2C542CB23945E'
$expectedIdentity='37BC0D5E48521E6D6C3D112EF24FBF95B6F2A86F5243268390FA11599C98A786'
$elevated=([Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
function Get-OccupiedSlots {
    foreach($process in Get-Process -Name YeManCC,YeManRecoveryService -ErrorAction SilentlyContinue){
        try { $process.Id } finally { $process.Dispose() }
    }
}
$quiescent={
    $ids=@(Get-OccupiedSlots)
    if($ids.Count){throw "YMCC install slot is occupied by PIDs $($ids -join ', ')"}
}
$original=Get-Slot $slot
if($original.Image -cne $expectedImage -or $original.Identity -cne $expectedIdentity){throw 'Installed 0.0.45 pair drifted'}
if($CheckOnly){
    [pscustomobject]@{Status='CHECK_ONLY';Elevated=$elevated;Occupied=@(Get-OccupiedSlots);Original=$original;InstallTouched=$false}
    return
}
if(!$elevated){throw 'The slot transaction must be run elevated'}
$parent=(Assert-OverlayOrdinaryPath (Split-Path -Parent $slot) -Directory).FullName
if([IO.DriveInfo]::new('C:\').AvailableFreeSpace -lt 5GB){throw 'Less than 5 GiB free on C:'}
$arms=@{}
foreach($name in 'A','B'){
    $arm=$Pair[$name]
    if(!$arm){throw "Missing arm $name"}
    $source=(Assert-OverlayOrdinaryPath (Split-Path -Parent $arm.Exe) -Directory).FullName
    $names=Get-OverlaySlotNames
    if($arm.Exe -ine (Join-Path $source $names[0]) -or $arm.Identity -ine (Join-Path $source $names[1])){throw "Arm $name has inconsistent paths"}
    $sealed=Get-Slot $source
    if($sealed.Image -ine $arm.ExeSha256 -or $sealed.BuildId -cne $arm.BuildId){throw "Arm $name does not match its build callback"}
    $arms[$name]=@{Source=$source;Seal=$sealed}
}
if($arms.A.Seal.Image -eq $arms.B.Seal.Image -or $arms.A.Seal.BuildId -eq $arms.B.Seal.BuildId){throw 'The two arms must differ'}

$mutex=[Threading.Mutex]::new($false,'Global\YMCC-OverlaySettings0045Slot')
$locked=$false
try {
    try { $locked=$mutex.WaitOne(0) }
    catch [Threading.AbandonedMutexException] { $locked=$true; throw 'An abandoned slot transaction requires inspection before another run' }
    if(!$locked){throw 'Another overlay slot transaction is active'}
    & $quiescent
    Assert-Slot $slot $original
    if(@(Get-ChildItem -LiteralPath $parent -Force -Directory -Filter 'YMCC-OverlaySlot-*').Count){
        throw 'A previous slot backup exists; inspect it before another run'
    }
    $root=(New-Item -ItemType Directory -Path (Join-Path $parent ('YMCC-OverlaySlot-'+[guid]::NewGuid().ToString('N')))).FullName
    $backup=(New-Item -ItemType Directory -Path (Join-Path $root 'original')).FullName
    $stage=(New-Item -ItemType Directory -Path (Join-Path $root 'stage')).FullName
    try {
        Invoke-OverlaySlotTransaction $slot $backup $stage $original $quiescent {
            $sequence='A','A','A','B','B','A'
            for($i=0;$i -lt $sequence.Count;$i++){
                $armName=$sequence[$i]
                $arm=$arms[$armName]
                Set-OverlaySlot $arm.Source $slot $stage $arm.Seal $quiescent
                & $CaptureArm ([pscustomobject]@{Arm=$armName;Ordinal=$i+1;InstallDirectory=$slot;Seal=$arm.Seal})
                & $quiescent
                Assert-Slot $slot $arm.Seal
            }
        }
    } finally {
        $restored=$false
        try { Assert-Slot $slot $original; $restored=$true } catch { }
        if($restored){
            foreach($dir in $backup,$stage){
                $entry=Assert-OverlayOrdinaryPath $dir -Directory
                if($entry.Parent.FullName -ine $root){throw "Unexpected scratch path: $dir"}
                foreach($leaf in Get-OverlaySlotNames){
                    $file=Join-Path $dir $leaf
                    if(Test-Path -LiteralPath $file){
                        $entry=Assert-OverlayOrdinaryPath $file
                        [IO.File]::Delete($entry.FullName)
                    }
                }
                [IO.Directory]::Delete($dir,$false)
            }
            $entry=Assert-OverlayOrdinaryPath $root -Directory
            if($entry.Parent.FullName -ine $parent -or $entry.Name -cnotmatch '^YMCC-OverlaySlot-[a-f0-9]{32}$'){throw "Unexpected scratch path: $root"}
            [IO.Directory]::Delete($root,$false)
        }
    }
    [pscustomobject]@{Status='ARMS_RETURNED_ORIGINAL_RESTORED';Original=$original;ScratchRemoved=!(Test-Path -LiteralPath $root)}
} finally {
    if($locked){$mutex.ReleaseMutex()}
    $mutex.Dispose()
}
