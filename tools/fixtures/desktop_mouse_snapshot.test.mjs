// Directed storage test. No compiler, product, device or historical evidence.
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import {spawnSync} from 'node:child_process';
import test from 'node:test';
import {withHwinfoFixtureOutput} from './hwinfo_fixture_output.mjs';

const probe=String.raw`
$ErrorActionPreference='Stop'
. ./tools/fixtures/desktop_mouse_snapshot.ps1
$d=[IO.Path]::GetFullPath($env:TEMP)
if([IO.Path]::GetDirectoryName($d) -ine 'G:\YeManCC-Work\Testing\YMCC\Evidence\Build\Sim\Temp'){throw 'Unexpected scratch root'}
function Reject([scriptblock]$Action,[string]$Reason){
    try{& $Action}catch{
        if($_.Exception.Message -notmatch $Reason){throw}
        return
    }
    throw "Missing expected rejection: $Reason"
}
$root=Join-Path $d 'mock'
foreach($dir in 'native','tools','capabilities','deps\json'){
    [void][IO.Directory]::CreateDirectory((Join-Path $root $dir))
}
$names=@('native\first.h','capabilities\sample.json','tools\msi_foreground_isolation_native_regression.cpp',
    'tools\msi_native_foreground_regression.h','tools\native_visibility_write_checks.h',
    'tools\gpd_native_handoff_cycle_checks.h','tools\gpd_native_handoff_cycle_legacy.h',
    'tools\gpd_native_handoff_cycle_partial_before.h','deps\json\json.hpp')
foreach($name in $names){[IO.File]::WriteAllText((Join-Path $root $name),'sample')}
$names+='native\compressible.h'
[IO.File]::WriteAllText((Join-Path $root $names[-1]),('x' * 262144))
$plan=Get-DesktopMouseSourcePlan $root
$dest=Join-Path $d 'source-snapshot'
[void][IO.Directory]::CreateDirectory($dest)
$first=$plan.files[0].FullName
[IO.File]::WriteAllText($first,'edited')
Reject {Assert-DesktopMousePlanCurrent $plan} 'content changed'
Reject {Copy-DesktopMouseSourcePlan $plan $dest} 'content changed'
if([IO.Directory]::GetFileSystemEntries($dest).Length){throw 'Copied stale source'}
[IO.File]::WriteAllText($first,'sample')
$last=$plan.files[-1].FullName
$lastText=[IO.File]::ReadAllText($last)
[IO.File]::WriteAllText($last,('e' * $lastText.Length))
Reject {Copy-DesktopMouseSourcePlan $plan $dest} 'content changed'
if([IO.Directory]::GetFileSystemEntries($dest).Length){throw 'Copied stale prefix before final input validation'}
[IO.File]::WriteAllText($last,$lastText)
$extra=Join-Path $root 'native\late.h'
[IO.File]::WriteAllText($extra,'late')
Reject {Copy-DesktopMouseSourcePlan $plan $dest} 'source set changed'
if([IO.Directory]::GetFileSystemEntries($dest).Length){throw 'Copied stale source set'}
[IO.File]::Delete($extra)
$wrong=$plan.PSObject.Copy()
$wrong.bytes++
Reject {Copy-DesktopMouseSourcePlan $wrong $dest} 'Snapshot total changed'
if([IO.Directory]::GetFileSystemEntries($dest).Length){throw 'Wrote files before total validation'}
foreach($sub in 'native','tools','deps\json'){
    [void][IO.Directory]::CreateDirectory((Join-Path $dest $sub))
}
$foreign=Join-Path $dest 'deps\json\unrelated.txt'
[IO.File]::WriteAllText($foreign,'retain')
Reject {Copy-DesktopMouseSourcePlan $plan $dest} 'Unexpected snapshot contents'
if([IO.File]::ReadAllText($foreign) -cne 'retain' -or
   [IO.Directory]::GetFiles($dest,'*',[IO.SearchOption]::AllDirectories).Length -ne 1){
    throw 'Modified occupied snapshot'
}
[IO.File]::Delete($foreign)
Assert-DesktopMousePlanCurrent $plan
Copy-DesktopMouseSourcePlan $plan $dest
$manifest=Join-Path $d 'compiled-snapshot-hashes.json'
$pins=@(Get-ChildItem -LiteralPath $dest -Recurse -File|Get-FileHash|Select-Object Path,Hash)
if($pins.Count -ne $names.Count){throw 'Missing source'}
$pins|ConvertTo-Json|Set-Content -LiteralPath $manifest
Assert-DesktopMouseCompiledPins $plan $dest $manifest
$objs='regression.obj','dsu.obj','steam-recovery.obj'
foreach($name in $objs){[IO.File]::WriteAllText((Join-Path $d $name),$name)}
$objects=@(Get-DesktopMouseObjectPins $d)
$summary=@{passed=$true;caseFilter='DesktopMouse';preHostWriter=$false;productionCompiled=$false;
    keepSnapshotCopies=$false;compiledSourceMatchesCurrent=$true;sourceSnapshot=$dest;desktopLinkObjects=$objects}
$receipt=Join-Path $d 'verification-summary.json'
function Save-Receipt {$summary|ConvertTo-Json -Depth 5|Set-Content -LiteralPath $receipt}
function Pack-Test {Compress-DesktopMouseSnapshot $d -ExpectedObjects $objects}
$zipPath=Join-Path $d 'source-snapshot.zip'
foreach($key in 'passed','preHostWriter','productionCompiled','keepSnapshotCopies','compiledSourceMatchesCurrent'){
    $summary[$key]=!$summary[$key]
    Save-Receipt
    Reject {Pack-Test} 'Unqualified snapshot'
    $summary[$key]=!$summary[$key]
}
Save-Receipt
Reject {Compress-DesktopMouseSnapshot $d} 'authorization mismatch'
$last=Join-Path $d $objs[-1]
[IO.File]::WriteAllText($last,'changed')
Reject {Pack-Test} 'linker object changed'
[IO.File]::WriteAllText($last,$objs[-1])
$bad=@($pins)
$bad[-1]=$bad[0]
$bad|ConvertTo-Json|Set-Content -LiteralPath $manifest
Reject {Assert-DesktopMouseCompiledPins $plan $dest $manifest} 'differs from source plan'
$pins|ConvertTo-Json|Set-Content -LiteralPath $manifest
if((Test-Path $zipPath) -or (Test-Path "$zipPath.pending")){throw 'Unexpected archive'}
foreach($pin in $pins){if((Get-FileHash -LiteralPath $pin.Path).Hash -ne $pin.Hash){throw 'Source not preserved'}}
Confirm-DesktopMouseObjectPins $d $objects
$mismatch=@($objects|ConvertTo-Json|ConvertFrom-Json)
$mismatch[1].sha256='wrong'
Reject {Confirm-DesktopMouseObjectPins $d $objects $mismatch} 'linker object changed'
Reject {Confirm-DesktopMouseObjectPins $d $mismatch $objects} 'linker object changed'
Reject {Confirm-DesktopMouseObjectPins $d $objects $null} 'Missing desktop object pins'
# Space can disappear while the archive is being prepared.
& {
    $probe=[pscustomobject]@{reads=0}
    function Get-PSDrive($Name){
        $probe.reads++
        [pscustomobject]@{Free=if($probe.reads -eq 1){30GB}else{20GB}}
    }
    Reject {Pack-Test} 'insufficient space'
    if($probe.reads -ne 2 -or (Test-Path $zipPath) -or (Test-Path "$zipPath.pending")){
        throw 'Storage refusal left an archive'
    }
}
Confirm-DesktopMouseObjectPins $d $objects
foreach($pin in $pins){if((Get-FileHash -LiteralPath $pin.Path).Hash -ne $pin.Hash){throw 'Lost source on refusal'}}
# Simulate verification failure after a real, non-empty disk write.
& {
    function Get-FileHash {
        [CmdletBinding()]
        param($LiteralPath,$InputStream,$Algorithm)
        if($InputStream -is [IO.FileStream] -and $InputStream.Name -eq "$zipPath.pending"){
            if(!$InputStream.Length){throw 'Empty write probe'}
            return [pscustomobject]@{Hash='invalid'}
        }
        Microsoft.PowerShell.Utility\Get-FileHash @PSBoundParameters
    }
    Reject {Pack-Test} 'Pending snapshot changed'
}
$marker=Get-Item -LiteralPath "$zipPath.pending" -Force
if($marker.Length -ne 0 -or $marker.LinkType -or (Test-Path $zipPath)){
    throw 'Failed verification retained archive bytes or published output'
}
[IO.File]::Delete($marker.FullName)
Confirm-DesktopMouseObjectPins $d $objects
foreach($pin in $pins){if((Get-FileHash -LiteralPath $pin.Path).Hash -ne $pin.Hash){throw 'Lost source after disk failure'}}
foreach($suffix in '.pending',''){
    $prior=$zipPath+$suffix
    $file=[IO.File]::Open($prior,'CreateNew','Write','None')
    try{$file.WriteByte(42)}finally{$file.Dispose()}
    $reason=if($suffix){'Pending snapshot'}else{'already exists'}
    Reject {Pack-Test} $reason
    if([IO.File]::ReadAllBytes($prior).Length -ne 1 -or [IO.File]::ReadAllBytes($prior)[0] -ne 42){
        throw 'Overwrote existing archive'
    }
    Confirm-DesktopMouseObjectPins $d $objects
    Remove-Item -LiteralPath $prior
}
Pack-Test
if(Test-Path $dest){throw 'Loose snapshot not retired'}
foreach($name in $objs){if(Test-Path (Join-Path $d $name)){throw 'Object not retired'}}
$zip=[IO.Compression.ZipFile]::OpenRead($zipPath)
try{
    $probeEntry=$zip.GetEntry('native/compressible.h')
    if(!$probeEntry -or $probeEntry.Length -ne 262144 -or $probeEntry.CompressedLength -gt 768){
        throw 'Snapshot compression regression'
    }
    if($zip.Entries.Count -ne $pins.Count){throw 'Archive count mismatch'}
    foreach($pin in $pins){
        $stream=$zip.GetEntry([IO.Path]::GetRelativePath($dest,$pin.Path).Replace('\','/')).Open()
        try{if((Get-FileHash -InputStream $stream -Algorithm SHA256).Hash -ne $pin.Hash){throw 'Archive changed'}}finally{$stream.Dispose()}
    }
}finally{$zip.Dispose()}
foreach($file in $receipt,$manifest){[IO.File]::Open($file,'Open','Write','None').Dispose()}
'DESKTOP_STORAGE_OK'
`;

test('DesktopMouse rejects drift and preserves inputs until verified publication',async()=>{
  assert(!process.env.YMCC_SIM_MANAGED_RUN,'Standalone control only');
  let scratch;
  await withHwinfoFixtureOutput(null,'native-scratch',(dir,env)=>{
    scratch=dir;
    const pwsh=path.resolve('../../../Environment/Toolchains/PowerShell/7.4.6/pwsh.exe');
    const result=spawnSync(pwsh,['-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',
      Buffer.from(probe,'utf16le').toString('base64')],{env,encoding:'utf8',windowsHide:true,timeout:30000});
    assert.ifError(result.error);
    assert.equal(result.status,0,result.stderr);
    assert.equal(result.stdout.trim(),'DESKTOP_STORAGE_OK');
  });
  assert(!fs.existsSync(scratch),'Scratch directory retained');
});
