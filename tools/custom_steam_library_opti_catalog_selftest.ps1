[CmdletBinding()]
param([string]$OutputDirectory = '', [switch]$Headless, [switch]$Performance)
$ErrorActionPreference = 'Stop'
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
if ($Headless -and $Performance) { throw 'Select only one consumer mode' }
$sourceParent = Split-Path -Parent $projectRoot
$mainline = Split-Path -Parent $sourceParent
$workspace = if ((Split-Path -Leaf $sourceParent) -ieq 'YeManCC-source' -and (Split-Path -Leaf $mainline) -ieq 'Mainline') { Split-Path -Parent $mainline } else { $projectRoot }
$buildRoots = @((Join-Path $workspace 'Build'), (Join-Path $workspace 'Testing\YMCC\Evidence\Build'))
$ephemeral = -not $OutputDirectory
if ($ephemeral) {
    $base = $buildRoots | Where-Object {Test-Path -LiteralPath $_ -PathType Container} | Select-Object -First 1
    if(-not $base){throw 'OPT fixture requires an existing workspace Build or Testing/YMCC/Evidence/Build directory'}
    $OutputDirectory = Join-Path $base ('ymcc-opti-catalog-' + [guid]::NewGuid().ToString('N'))
}
if ($OutputDirectory -notmatch '^[A-Za-z]:[\\/]' -or $OutputDirectory -match '["%!^\r\n]' -or
    @(($OutputDirectory.Substring(3) -split '[\\/]') | Where-Object { $_ -match '[ .]$|^(?:CON|AUX|NUL|PRN|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)|:' }).Count) {
    throw 'Unsupported OPT fixture path spelling'
}
$OutputDirectory = [IO.Path]::GetFullPath($OutputDirectory)
$permitted = @($buildRoots | Where-Object { $OutputDirectory.StartsWith($_.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase) })
if ($permitted.Count -ne 1 -or (Test-Path -LiteralPath $OutputDirectory)) {
    throw 'OPT fixture requires a new output directory under an admitted workspace Build root'
}
$ownedParent = Split-Path -Parent $OutputDirectory
function Assert-PlainOptiPath([string]$value) {
    while ($value) {
        if (Test-Path -LiteralPath $value) {
            $item=Get-Item -LiteralPath $value -Force
            if (-not $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'OPT fixture refuses a reparse point or non-directory' }
        }
        $parent=Split-Path -Parent $value
        if ($parent -eq $value) { break }
        $value=$parent
    }
}
Assert-PlainOptiPath $OutputDirectory
if (-not (Test-Path -LiteralPath (Split-Path -Parent $OutputDirectory) -PathType Container)) { throw 'OPT fixture output parent must exist' }
New-Item -ItemType Directory -Path $OutputDirectory | Out-Null
$created=(Get-Item -LiteralPath $OutputDirectory).CreationTimeUtc
$environment=@{}
try {
    foreach($name in 'TEMP','TMP','TMPDIR','ESBUILD_TEMP_DIR','CL','_CL_','LINK','_LINK_','LIBPATH') {
        $environment[$name]=[Environment]::GetEnvironmentVariable($name)
        $value=if($name -in @('TEMP','TMP','TMPDIR','ESBUILD_TEMP_DIR')){ $OutputDirectory } else { $null }
        [Environment]::SetEnvironmentVariable($name,$value)
    }
$compile = Join-Path $OutputDirectory ('opti-compile-' + [guid]::NewGuid().ToString('N').Substring(0,8))
New-Item -ItemType Directory -Path $compile | Out-Null
. (Join-Path $PSScriptRoot 'custom_steam_library_build_guard.ps1')
$sourceIndex = @(Get-CustomSteamLibrarySourceIndex -ProjectRoot $projectRoot -Kind host)
$testName = if ($Performance) { 'custom_steam_library_opti_performance_selftest.cpp' } elseif ($Headless) { 'custom_steam_library_opti_headless_selftest.cpp' } else { 'custom_steam_library_opti_catalog_selftest.cpp' }
$testSource = Join-Path $PSScriptRoot $testName
$testHash = (Get-FileHash -LiteralPath $testSource -Algorithm SHA256).Hash
$binaryName = if ($Headless) { 'YeManCC.exe' } else { 'opti_catalog_selftest.exe' }
$executable = Join-Path $compile $binaryName
$builder = Join-Path $compile 'build.cmd'
@"
@echo off
set "PATH=%SystemRoot%\System32;%PATH%"
call "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat"
if errorlevel 1 exit /b 1
cl /nologo /std:c++20 /utf-8 /EHsc /MT /O1 /bigobj /DNDEBUG /DUNICODE /D_UNICODE /FC "$testSource" /I"$projectRoot\deps\json" /I"$projectRoot\deps\webview2\build\native\include" /Fo"$compile\opti.obj" /Fe"$executable" /link /SUBSYSTEM:CONSOLE /MACHINE:x64 "$projectRoot\deps\webview2\build\native\x64\WebView2LoaderStatic.lib" user32.lib gdi32.lib shell32.lib shlwapi.lib ole32.lib oleaut32.lib dwmapi.lib winhttp.lib advapi32.lib version.lib bcrypt.lib psapi.lib
exit /b %errorlevel%
"@ | Set-Content -LiteralPath $builder -Encoding ASCII
$output = @(& $env:ComSpec /d /c "`"$builder`"" 2>&1 | ForEach-Object { [string]$_ })
$compileExit = $LASTEXITCODE
$output | Set-Content -LiteralPath (Join-Path $compile 'compiler-output.log') -Encoding UTF8
Assert-CustomSteamLibraryCompilation -ExitCode $compileExit -OutputLines $output -CompilationDirectory $compile -ExpectedExecutables @($binaryName)
Assert-CustomSteamLibrarySourceIndex -ProjectRoot $projectRoot -Kind host -SourceIndex $sourceIndex
if ((Get-FileHash -LiteralPath $testSource -Algorithm SHA256).Hash -ne $testHash) { throw 'Selftest source changed during compilation' }
if ($Performance) {
    foreach ($scenario in @('complete400','import40')) {
        $fixture = Join-Path $OutputDirectory ($scenario + '-' + [guid]::NewGuid().ToString('N').Substring(0,8))
        & $executable $fixture $scenario 2>&1 | Tee-Object -FilePath (Join-Path $compile ($scenario + '-output.log'))
        if ($LASTEXITCODE -ne 0) { throw "OPT performance consumer failed: $scenario" }
    }
} else {
    $fixture = Join-Path $OutputDirectory ('opti-fixture-' + [guid]::NewGuid().ToString('N').Substring(0,8))
    & $executable $fixture 2>&1 | Tee-Object -FilePath (Join-Path $compile 'test-output.log')
    if ($LASTEXITCODE -ne 0) { throw 'OPT catalog production-consumer selftest failed' }
}
$sourceIndex | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $compile 'source-index.json') -Encoding UTF8
if(-not $ephemeral) { Write-Output "Evidence: $OutputDirectory" }
} finally {
    foreach($name in $environment.Keys){ [Environment]::SetEnvironmentVariable($name,$environment[$name]) }
    if($ephemeral){
        Assert-PlainOptiPath $OutputDirectory
        $current=Get-Item -LiteralPath $OutputDirectory -Force
        if($current.CreationTimeUtc -ne $created -or $current.Parent.FullName -ine $ownedParent){ throw 'Refusing cleanup of replaced OPT fixture directory' }
        $pending=[Collections.Generic.Stack[string]]::new();$pending.Push($OutputDirectory)
        $folders=[Collections.Generic.List[string]]::new();$leaves=[Collections.Generic.List[string]]::new();$bytes=0L
        while($pending.Count){
            $dir=$pending.Pop();$folders.Add($dir)
            foreach($item in Get-ChildItem -LiteralPath $dir -Force){
                if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Refusing cleanup of redirected OPT fixture entry'}
                if($item.PSIsContainer){$pending.Push($item.FullName)}else{$leaves.Add($item.FullName);$bytes+=$item.Length}
            }
        }
        if($leaves.Count){Remove-Item -LiteralPath ($leaves.ToArray())}
        for($i=$folders.Count-1;$i -ge 0;$i--){
            if(Get-ChildItem -LiteralPath $folders[$i] -Force){throw 'OPT fixture changed during cleanup'}
            Remove-Item -LiteralPath $folders[$i]
        }
        if(Test-Path -LiteralPath $OutputDirectory){throw 'OPT fixture scratch still exists'}
        Write-Output "OPTI_CATALOG_CLEANUP_OK: $($leaves.Count) files / $bytes bytes"
    }
}
