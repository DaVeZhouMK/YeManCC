param([Parameter(Mandatory=$true)][string]$Out)
$ErrorActionPreference='Stop'
$repo=Split-Path -Parent $PSScriptRoot
$Out=[IO.Path]::GetFullPath($Out);New-Item -ItemType Directory -Path $Out -Force|Out-Null
$node='G:\YeManCC-Work\Environment\Toolchains\nodejs\node-v22.14.0-win-x64\node.exe'
& $node (Join-Path $PSScriptRoot 'steam_cssloader_exit_extract.mjs') $Out (Join-Path $repo 'native\main.cpp')
if($LASTEXITCODE -ne 0){throw 'Production backend exit extraction failed'}
$recipe=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'steam_cssloader_use_selftest.ps1') -Raw
$recipe=$recipe.Substring($recipe.IndexOf('@"')+3);$recipe=$recipe.Substring(0,$recipe.IndexOf('"@'))
$recipe=$recipe.Replace('$sharedFlags','').Replace('$consumerArguments','"'+$Out+'"')
$recipe=$recipe.Replace('$root',$repo).Replace('$OutputDirectory',$Out).Replace('steam_cssloader_use_selftest.cpp','steam_cssloader_exit_selftest.cpp').Replace(' /I"'+$repo+'\native"',' /I"'+$Out+'" /I"'+$repo+'\native" /I"'+$repo+'\deps\json"')
# Semantic negative keeps the actual production state machine and callbacks but
# disables only the exit-to-delayed-recovery dispatch. It must compile, then fail
# at the real HANDLE-exit admission assertion, never at a source-text assertion.
$negativeInclude=Join-Path $Out 'dispatch-disabled';New-Item -ItemType Directory -Path $negativeInclude -Force|Out-Null
$guard=[IO.File]::ReadAllText((Join-Path $repo 'native\steam_cssloader_guard.h'))
$operand='const bool scheduled = eligible && recovery.admit(GetTickCount64());'
if($guard.Split(@($operand),[StringSplitOptions]::None).Count -ne 2){throw 'Unique actual recovery dispatch required'}
[IO.File]::WriteAllText((Join-Path $negativeInclude 'steam_cssloader_guard.h'),$guard.Replace($operand,'const bool scheduled = false;'),(New-Object Text.UTF8Encoding($false)))
$negativeOut=Join-Path $Out 'negative-run';New-Item -ItemType Directory -Path $negativeOut -Force|Out-Null
$positiveSource=Join-Path $PSScriptRoot 'steam_cssloader_exit_selftest.cpp'
$negativeSource=Join-Path $Out 'negative.cpp'
$source=[IO.File]::ReadAllText($positiveSource)
$include='#include "steam_cssloader_guard.h"'
if($source.Split(@($include),[StringSplitOptions]::None).Count -ne 2){throw 'Unique guard include required'}
[IO.File]::WriteAllText($negativeSource,$source.Replace($include,'#include "dispatch-disabled/steam_cssloader_guard.h"'),(New-Object Text.UTF8Encoding($false)))
$compile=[regex]::Match($recipe,'(?m)^cl (?<flags>[^\r\n]+) /link (?<libs>[^\r\n]+)\r?$')
$positiveRun='"'+(Join-Path $Out 'use.exe')+'" "'+$Out+'"'
$flags=$compile.Groups['flags'].Value
$oldOutputs=' "'+$positiveSource+'" /Fo"'+(Join-Path $Out 'use.obj')+'" /Fe"'+(Join-Path $Out 'use.exe')+'"'
$oldDependencies='/sourceDependencies "'+(Join-Path $Out 'use.dependencies.json')+'"'
if(!$compile.Success -or !$flags.EndsWith($oldOutputs,[StringComparison]::Ordinal) -or !$flags.Contains($oldDependencies) -or !$recipe.Contains($positiveRun)){throw 'Original exit compile/link recipe changed'}
$objects=Join-Path $Out 'exit-objects';$dependencies=Join-Path $Out 'exit-dependencies'
New-Item -ItemType Directory -Path $objects,$dependencies|Out-Null
$flags=$flags.Substring(0,$flags.Length-$oldOutputs.Length).Replace($oldDependencies,('/sourceDependencies "'+($dependencies.Replace('\','/')+'/')+'"'))
$batch=@($recipe.Substring(0,$compile.Index).TrimEnd(),'echo YMCC_EXIT_PHASE parallel-compile %TIME%',
 ('cl '+$flags+' /c /MP2 /Fo"'+($objects.Replace('\','/')+'/')+'" "'+$positiveSource+'" "'+$negativeSource+'"'),
 'if errorlevel 1 exit /b 2','echo YMCC_EXIT_PHASE link %TIME%')
foreach($pair in @(@('use','steam_cssloader_exit_selftest'),@('negative','negative'))){
 $batch+=('link /nologo /OUT:"'+(Join-Path $Out ($pair[0]+'.exe'))+'" "'+(Join-Path $objects ($pair[1]+'.obj'))+'" '+$compile.Groups['libs'].Value)
 $batch+='if errorlevel 1 exit /b 2'
}
$batch=($batch+@('echo YMCC_EXIT_PHASE positive-run %TIME%',$positiveRun,'if errorlevel 1 exit /b 1','exit /b 0')) -join "`r`n"
$cmd=Join-Path $Out 'compile.cmd';[IO.File]::WriteAllText($cmd,$batch,[Text.Encoding]::ASCII)
& $cmd 2>&1|Tee-Object -FilePath (Join-Path $Out 'result.log')
if($LASTEXITCODE -eq 2){throw 'Both exit variants must compile and link before semantic detection'}
if($LASTEXITCODE -ne 0){throw 'CSS abnormal exit recovery regression failed'}
$taskPreviousPreference=$ErrorActionPreference;$ErrorActionPreference='Continue'
$taskNegativeClock=[Diagnostics.Stopwatch]::StartNew()
try{& (Join-Path $Out 'negative.exe') $negativeOut 2>&1|Tee-Object -FilePath (Join-Path $Out 'negative.log');$taskNegativeExit=$LASTEXITCODE}
finally{$ErrorActionPreference=$taskPreviousPreference}
Write-Output ('YMCC_EXIT_PHASE negative-run elapsedMs='+$taskNegativeClock.ElapsedMilliseconds)
if($taskNegativeExit -ne 1 -or [IO.File]::ReadAllText((Join-Path $Out 'negative.log')) -notmatch 'abnormal process HANDLE exit schedules bounded recovery'){throw 'Disabled exit dispatch was not caught at the actual runtime boundary'}
[pscustomobject]@{detected=$true;compiled=$true;exitCode=$taskNegativeExit;expectedAssertion='abnormal process HANDLE exit schedules bounded recovery';mutation='disable exact production delayed recovery dispatch';realSteamOperations=0;realCssOperations=0}|ConvertTo-Json|Set-Content -LiteralPath (Join-Path $Out 'negative-result.json') -Encoding UTF8
Write-Output 'PASS: disabled exit recovery dispatch rejected by actual process HANDLE scenario'
