function Enter-DesktopMouseWriter {
    $policy=Get-FixtureStoragePolicy
    $lock=Join-Path $policy.root '.monitor-writer.lock'
    try{
        $lease=[IO.FileStream]::new($lock,[IO.FileMode]::CreateNew,[IO.FileAccess]::ReadWrite,
            [IO.FileShare]::None,4096,[IO.FileOptions]::DeleteOnClose)
    }catch [IO.IOException]{throw 'FIXTURE_STORAGE_BUSY: desktop writer lock unavailable'}
    try{
        $state=Get-FixtureStorageStatus -CheckWriters -ScratchProfile standalone-output
        if($state.writerMutex -ne 'absent' -or $state.standaloneWriter -ne 'present'){
            throw 'FIXTURE_STORAGE_BUSY: managed writer or missing desktop reservation'
        }
        if($state.canReserveRun -isnot [bool] -or !$state.canReserveRun){
            throw "FIXTURE_STORAGE_RESERVATION_DENIED: $($state.blockedBy)"
        }
        return $lease
    }catch{
        $lease.Dispose()
        throw
    }
}

# Only these linker intermediates are disposable. Never derive a deletion
# path from the manifest, a wildcard or an external caller's file list.
function Get-DesktopMouseObjectPins([string]$Directory) {
    $dir=[IO.Path]::GetFullPath($Directory)
    if([IO.Path]::GetDirectoryName($dir) -ine 'G:\YeManCC-Work\Testing\YMCC\Evidence\Build\Sim\Temp'){
        throw 'Expected direct Sim/Temp child'
    }
    for($parent=$dir;$parent;$parent=[IO.Path]::GetDirectoryName($parent)){
        $item=Get-Item -LiteralPath $parent -Force -ErrorAction Stop
        if(!$item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Redirected object parent'}
    }
    foreach($leaf in 'regression.obj','dsu.obj','steam-recovery.obj'){
        $file=Get-Item -LiteralPath (Join-Path $dir $leaf) -Force -ErrorAction Stop
        if($file.PSIsContainer -or $file.LinkType -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
           $file.Length -le 0 -or $file.Length -gt 1GB){throw "Unexpected linker object: $leaf"}
        [ordered]@{name=$leaf;bytes=$file.Length;sha256=(Get-FileHash -LiteralPath $file.FullName -ErrorAction Stop).Hash}
    }
}

function Confirm-DesktopMouseObjectPins([string]$Directory,$Expected,$ReceiptPins) {
    $actual=@(Get-DesktopMouseObjectPins $Directory)
    # Compare both authorizations against one observation. Do not reuse it
    # for retirement: recheck the whole set and each leaf after publication.
    function Compare-ObjectReceipt($Expected) {
        if($Expected -isnot [array] -or $Expected.Count -ne 3){throw 'Missing desktop object pins'}
        for($i=0;$i -lt 3;$i++){
            $a=$actual[$i];$e=$Expected[$i]
            if($e.name -isnot [string] -or $e.name -cne $a.name -or
               ($e.bytes -isnot [int] -and $e.bytes -isnot [long]) -or $e.bytes -ne $a.bytes -or
               $e.sha256 -isnot [string] -or $e.sha256 -ine $a.sha256){throw 'Desktop linker object changed'}
        }
    }
    Compare-ObjectReceipt $Expected
    if($PSBoundParameters.ContainsKey('ReceiptPins')){Compare-ObjectReceipt $ReceiptPins}
}

function Compress-DesktopMouseSnapshot([string]$Directory,$ExpectedObjects=$null) {
    # Only the standalone desktop probe owns this layout. PreHost and other
    # consumers require the original loose paths for downstream compilation.
    $base='G:\YeManCC-Work\Testing\YMCC\Evidence\Build\Sim\Temp'
    $dir=[IO.Path]::GetFullPath($Directory)
    if([IO.Path]::GetDirectoryName($dir) -ine $base){throw 'Expected direct Sim/Temp child'}
    function Check-Plain([string]$file){
        $item=Get-Item -LiteralPath $file -Force -ErrorAction Stop
        if($item.LinkType -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw "Redirected snapshot path: $file"}
    }
    for($ancestor=$dir;$ancestor;$ancestor=[IO.Path]::GetDirectoryName($ancestor)){Check-Plain $ancestor}
    $folder=Join-Path $dir 'source-snapshot'
    $manifest=Join-Path $dir 'compiled-snapshot-hashes.json'
    $receipt=Join-Path $dir 'verification-summary.json'
    foreach($file in $folder,$manifest,$receipt){Check-Plain $file}
    # Pin both controls from the first parse through the last retirement.
    $receiptLock=[IO.File]::OpenRead($receipt)
    $manifestLock=$null
    try{
        $manifestLock=[IO.File]::OpenRead($manifest)
        if($receiptLock.Length -gt 1MB -or $manifestLock.Length -gt 8MB){throw 'Oversized snapshot controls'}
        $summary=Get-Content -LiteralPath $receipt -Raw|ConvertFrom-Json
        if($summary.passed -isnot [bool] -or !$summary.passed -or $summary.caseFilter -cne 'DesktopMouse' -or
           $summary.keepSnapshotCopies -isnot [bool] -or $summary.keepSnapshotCopies -or
           $summary.preHostWriter -isnot [bool] -or $summary.preHostWriter -or
           $summary.productionCompiled -isnot [bool] -or $summary.productionCompiled -or
           $summary.compiledSourceMatchesCurrent -isnot [bool] -or !$summary.compiledSourceMatchesCurrent -or
           $summary.sourceSnapshot -isnot [string] -or $summary.sourceSnapshot -ine $folder){throw 'Unqualified snapshot'}
        $releaseObjects=$null -ne $summary.PSObject.Properties['desktopLinkObjects']
        if($releaseObjects -ne ($null -ne $ExpectedObjects)){throw 'Desktop object authorization mismatch'}
        if($releaseObjects){
            Confirm-DesktopMouseObjectPins $dir $ExpectedObjects $summary.desktopLinkObjects
        }
        $pins=@(Get-Content -LiteralPath $manifest -Raw|ConvertFrom-Json)
        if(!$pins.Count -or $pins.Count -gt 4096){throw 'Snapshot count limit'}
        $control=@((Get-FileHash -LiteralPath $receipt).Hash,(Get-FileHash -LiteralPath $manifest).Hash)
        $files=@{}
        $folders=[Collections.Generic.List[string]]::new()
        $folders.Add($folder)
        $bytes=0L
        for($i=0;$i -lt $folders.Count;$i++){
            foreach($item in Get-ChildItem -LiteralPath $folders[$i] -Force){
                if($item.LinkType -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Linked snapshot entry'}
                if($item.PSIsContainer){$folders.Add($item.FullName)}
                else{$bytes+=$item.Length;$files.Add($item.FullName,$item.Length)}
                if($bytes -gt 96MB -or $files.Count -gt $pins.Count -or $folders.Count -gt 512){throw 'Snapshot size limit'}
            }
        }
        if($files.Count -ne $pins.Count -or (Get-PSDrive G).Free -lt (20GB+$bytes+1MB)){throw 'Incomplete snapshot or insufficient space'}
        $seen=@{}
        foreach($row in $pins){
            if($row.Path -isnot [string] -or $row.Hash -isnot [string] -or !$files.ContainsKey($row.Path) -or $row.Hash -notmatch '^[a-f0-9]{64}$'){throw 'Invalid snapshot manifest'}
            $seen.Add($row.Path,$row.Hash)
        }
        $target=Join-Path $dir 'source-snapshot.zip'
        if(Test-Path -LiteralPath $target){throw 'Snapshot archive already exists'}
        $pending=Join-Path $dir 'source-snapshot.zip.pending'
        if(Test-Path -LiteralPath $pending){throw 'Pending snapshot requires inspection'}
        foreach($row in $pins){
            if((Get-FileHash -LiteralPath $row.Path).Hash -ine $row.Hash){throw "Snapshot mismatch: $($row.Path)"}
        }
        # Validate before creating a disk file. Non-expandable: 96 MiB of
        # source plus at most 4 MiB for ZIP metadata and deflate overhead.
        $stream=[IO.MemoryStream]::new([byte[]]::new([int]($bytes+4MB)),$true)
        $stream.SetLength(0)
        try{
            $zip=[IO.Compression.ZipArchive]::new($stream,'Create',$true)
            try{
                foreach($row in $pins){
                    $relative=[IO.Path]::GetRelativePath($folder,$row.Path).Replace('\','/')
                    # Keep the measured byte budget valid through compression.
                    # The read lease denies writes and replacement while the ZIP helper reads.
                    Check-Plain $row.Path
                    $lease=[IO.File]::OpenRead($row.Path)
                    try{
                        if($lease.Length -ne $files[$row.Path]){throw 'Snapshot size changed before compression'}
                        [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,$row.Path,$relative,'Optimal')
                    }finally{$lease.Dispose()}
                }
            }finally{$zip.Dispose()}
            $stream.Flush()
            $stream.Position=0
            $zip=[IO.Compression.ZipArchive]::new($stream,'Read',$true)
            try{
                if($zip.Entries.Count -ne $pins.Count){throw 'Archive count mismatch'}
                foreach($row in $pins){
                    $relative=[IO.Path]::GetRelativePath($folder,$row.Path).Replace('\','/')
                    $entry=$zip.GetEntry($relative)
                    if(!$entry -or $entry.Length -ne $files[$row.Path]){throw 'Archive entry mismatch'}
                    $inputStream=$entry.Open()
                    try{$hash=(Get-FileHash -InputStream $inputStream -Algorithm SHA256).Hash}finally{$inputStream.Dispose()}
                    if($hash -ine $row.Hash -or (Get-FileHash -LiteralPath $row.Path).Hash -ine $row.Hash){throw "Snapshot mismatch: $relative"}
                }
            }finally{$zip.Dispose()}
            if((Get-FileHash -LiteralPath $receipt).Hash -ne $control[0] -or (Get-FileHash -LiteralPath $manifest).Hash -ne $control[1]){throw 'Snapshot receipt changed'}
            $stream.Position=0
            $archiveHash=(Get-FileHash -InputStream $stream -Algorithm SHA256).Hash
            if((Get-PSDrive G).Free -lt (20GB+$stream.Length+1MB)){throw 'Snapshot insufficient space before publication'}
            $disk=[IO.File]::Open($pending,'CreateNew','ReadWrite','None')
            try{
                $stream.WriteTo($disk)
                $disk.Flush($true)
                $disk.Position=0
                if($disk.Length -ne $stream.Length -or
                   (Get-FileHash -InputStream $disk -Algorithm SHA256).Hash -cne $archiveHash){
                    throw 'Pending snapshot changed'
                }
            }catch{
                # Discard only bytes owned by this exclusive CreateNew handle.
                # Keep a zero-length marker for inspection; never reopen a path
                # for cleanup after releasing the handle.
                $failure=$_
                try{
                    $disk.SetLength(0)
                    $disk.Flush($true)
                }catch{
                    throw "Snapshot write failed: $($failure.Exception.Message); pending rollback failed: $($_.Exception.Message)"
                }
                throw
            }finally{$disk.Dispose()}
        }finally{$stream.Dispose()}
        [IO.File]::Move($pending,$target)
        $published=[IO.File]::OpenRead($target)
        try{
            if((Get-FileHash -InputStream $published -Algorithm SHA256).Hash -ne $archiveHash){throw 'Published snapshot changed'}
            foreach($parent in $folders){Check-Plain $parent}
            foreach($row in $pins){
                Check-Plain $row.Path
                if((Get-FileHash -LiteralPath $row.Path).Hash -ine $row.Hash){throw 'Snapshot changed before retirement'}
                Remove-Item -LiteralPath $row.Path -ErrorAction Stop
            }
            for($i=$folders.Count-1;$i -ge 0;$i--){[IO.Directory]::Delete($folders[$i],$false)}
            if($releaseObjects){
                Confirm-DesktopMouseObjectPins $dir $summary.desktopLinkObjects
                $i=0
                foreach($leaf in 'regression.obj','dsu.obj','steam-recovery.obj'){
                    $file=Join-Path $dir $leaf
                    Check-Plain $file
                    if((Get-FileHash -LiteralPath $file).Hash -ine $summary.desktopLinkObjects[$i].sha256){
                        throw 'Desktop linker object changed during cleanup'
                    }
                    Remove-Item -LiteralPath $file -ErrorAction Stop
                    $i++
                }
            }
        }finally{$published.Dispose()}
    }finally{
        if($null -ne $manifestLock){$manifestLock.Dispose()}
        $receiptLock.Dispose()
    }
}

# Plan the whole input set before the output leaf exists. Keep 512 entries
# of the standalone reservation for compiler work, logs and native receipts.
function Get-DesktopMouseSourcePlan([string]$SourceRoot) {
    $root=[IO.Path]::GetFullPath($SourceRoot)
    if(!$root.StartsWith('G:\YeManCC-Work\',[StringComparison]::OrdinalIgnoreCase)){throw 'Unexpected source root'}
    function Assert-SourceDirectory([string]$dir){
        $item=Get-Item -LiteralPath $dir -Force -ErrorAction Stop
        if(!$item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Redirected source directory'}
    }
    for($parent=$root;$parent;$parent=[IO.Path]::GetDirectoryName($parent)){Assert-SourceDirectory $parent}
    foreach($dir in 'tools','deps','deps\json'){Assert-SourceDirectory (Join-Path $root $dir)}
    $files=[Collections.Generic.List[object]]::new()
    $directories=[Collections.Generic.List[string]]::new()
    $directories.Add('native')
    $directories.Add('capabilities')
    foreach($path in 'tools\msi_foreground_isolation_native_regression.cpp','tools\msi_native_foreground_regression.h',
        'tools\native_visibility_write_checks.h','tools\gpd_native_handoff_cycle_checks.h',
        'tools\gpd_native_handoff_cycle_legacy.h','tools\gpd_native_handoff_cycle_partial_before.h','deps\json\json.hpp'){
        $files.Add((Get-Item -LiteralPath (Join-Path $root $path) -ErrorAction Stop))
    }
    for($i=0;$i -lt $directories.Count;$i++){
        $dir=Join-Path $root $directories[$i]
        Assert-SourceDirectory $dir
        foreach($path in [IO.Directory]::EnumerateFileSystemEntries($dir)){
            $item=Get-Item -LiteralPath $path -Force -ErrorAction Stop
            if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Redirected snapshot source'}
            if($item.Attributes -band [IO.FileAttributes]::Hidden){throw 'Unexpected hidden source'}
            if($item.PSIsContainer){$directories.Add([IO.Path]::GetRelativePath($root,$path))}
            else{$files.Add($item)}
            if($directories.Count+4 -gt 512 -or $files.Count+$directories.Count+4 -gt 3584){throw 'Snapshot count limit'}
        }
    }
    $bytes=0L
    foreach($file in $files){
        if($file.PSIsContainer -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Invalid source file'}
        $bytes+=$file.Length
        if($bytes -gt 96MB){throw 'Snapshot size limit'}
    }
    # Only hash after the entire directory and byte budget has passed.
    $hashes=@{}
    foreach($file in $files){
        $stream=[IO.File]::OpenRead($file.FullName)
        try{
            if($stream.Length -ne $file.Length){throw 'Snapshot source size changed'}
            $hashes.Add($file.FullName,(Get-FileHash -InputStream $stream -Algorithm SHA256 -ErrorAction Stop).Hash)
        }finally{$stream.Dispose()}
    }
    return [pscustomobject]@{root=$root;files=$files;bytes=$bytes;hashes=$hashes}
}

function Copy-DesktopMouseSourcePlan($Plan,[string]$Destination) {
    $dest=[IO.Path]::GetFullPath($Destination)
    if([IO.Path]::GetFileName($dest) -ine 'source-snapshot' -or
       [IO.Path]::GetDirectoryName([IO.Path]::GetDirectoryName($dest)) -ine 'G:\YeManCC-Work\Testing\YMCC\Evidence\Build\Sim\Temp'){
        throw 'Unexpected snapshot destination'
    }
    $bytes=0L
    function Check-PathChain([string]$path){
        for($p=$path;$p;$p=[IO.Path]::GetDirectoryName($p)){
            if([IO.File]::GetAttributes($p) -band [IO.FileAttributes]::ReparsePoint){throw 'Redirected snapshot path'}
        }
    }
    Check-PathChain $dest
    # Accept only the launcher's empty directory skeleton. Never traverse
    # unknown paths or merge a partial run into a fresh source snapshot.
    $pending=[Collections.Generic.Stack[string]]::new()
    $pending.Push($dest)
    while($pending.Count){
        $folder=$pending.Pop()
        Check-PathChain $folder
        foreach($entry in [IO.Directory]::EnumerateFileSystemEntries($folder)){
            $relative=[IO.Path]::GetRelativePath($dest,$entry)
            if($relative -cnotin 'native','tools','deps','deps\json' -or
               ![IO.Directory]::Exists($entry) -or
               ([IO.File]::GetAttributes($entry) -band [IO.FileAttributes]::ReparsePoint)){
                throw 'Unexpected snapshot contents'
            }
            $pending.Push($entry)
        }
    }
    # Toolchain setup can outlive the original plan. Reject a stale set
    # before writing any prefix; retain per-handle checks for later races.
    Assert-DesktopMousePlanCurrent $Plan
    foreach($item in $Plan.files){
        Check-PathChain $item.FullName
        $rel=[IO.Path]::GetRelativePath($Plan.root,$item.FullName)
        if([IO.Path]::IsPathRooted($rel) -or $rel.StartsWith('..')){throw 'Source outside plan'}
        $to=Join-Path $dest $rel
        $inputFile=[IO.File]::OpenRead($item.FullName)
        try{
            $bytes+=$inputFile.Length
            if($inputFile.Length -ne $item.Length -or $bytes -gt 96MB){throw 'Snapshot source size changed'}
            # The same handle denies writes and deletion through CopyTo.
            if((Get-FileHash -InputStream $inputFile -Algorithm SHA256 -ErrorAction Stop).Hash -cne $Plan.hashes[$item.FullName]){
                throw 'Snapshot source content changed'
            }
            $inputFile.Position=0
            $parent=$dest
            foreach($component in [IO.Path]::GetDirectoryName($rel).Split('\')){
                $parent=Join-Path $parent $component
                if(![IO.Directory]::Exists($parent)){[void][IO.Directory]::CreateDirectory($parent)}
                if([IO.File]::GetAttributes($parent) -band [IO.FileAttributes]::ReparsePoint){throw 'Redirected output folder'}
            }
            $outputFile=[IO.File]::Open($to,'CreateNew','Write','None')
            try{$inputFile.CopyTo($outputFile)}finally{$outputFile.Dispose()}
        }finally{$inputFile.Dispose()}
    }
    if($bytes -ne $Plan.bytes){throw 'Snapshot total changed'}
}

function Assert-DesktopMousePlanCurrent($Plan) {
    $current=Get-DesktopMouseSourcePlan $Plan.root
    $paths=@{}
    foreach($item in $Plan.files){$paths.Add($item.FullName,$item.Length)}
    if($current.files.Count -ne $paths.Count){throw 'Snapshot source set changed'}
    if($Plan.bytes -isnot [long] -or $current.bytes -ne $Plan.bytes){throw 'Snapshot total changed'}
    foreach($item in $current.files){
        if(!$paths.ContainsKey($item.FullName) -or $paths[$item.FullName] -ne $item.Length){
            throw 'Snapshot source set changed'
        }
        if($current.hashes[$item.FullName] -cne $Plan.hashes[$item.FullName]){
            throw 'Snapshot source content changed'
        }
    }
}

function Assert-DesktopMouseCompiledPins($Plan,[string]$Destination,[string]$Manifest) {
    $pins=@(Get-Content -LiteralPath $Manifest -Raw -ErrorAction Stop|ConvertFrom-Json -ErrorAction Stop)
    if($pins.Count -ne $Plan.hashes.Count){throw 'Compiled snapshot file count changed'}
    $expected=@{}
    foreach($file in $Plan.files){
        $rel=[IO.Path]::GetRelativePath($Plan.root,$file.FullName)
        $expected.Add((Join-Path $Destination $rel),$Plan.hashes[$file.FullName])
    }
    foreach($row in $pins){
        if($row.Path -isnot [string] -or $row.Hash -isnot [string] -or
           !$expected.ContainsKey($row.Path) -or $expected[$row.Path] -ine $row.Hash){
            throw 'Compiled snapshot differs from source plan'
        }
        $expected.Remove($row.Path)
    }
}
