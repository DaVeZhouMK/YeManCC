param([Parameter(Mandatory=$true)][string]$Out,[switch]$DesktopResume)
$ErrorActionPreference='Stop'
$repo=Split-Path -Parent $PSScriptRoot
$tools=$PSScriptRoot
$Out=[IO.Path]::GetFullPath($Out);New-Item -ItemType Directory -Path $Out -Force|Out-Null
$node='G:\YeManCC-Work\Environment\Toolchains\nodejs\node-v22.14.0-win-x64\node.exe'
& $node (Join-Path $tools 'steam_cssloader_resume_extract.mjs') $Out (Join-Path $repo 'native\main.cpp')
if($LASTEXITCODE -ne 0){throw 'Production Ready extraction failed'}
$recipe=Get-Content -LiteralPath (Join-Path $tools 'steam_cssloader_use_selftest.ps1') -Raw
$recipe=$recipe.Substring($recipe.IndexOf('@"')+3);$recipe=$recipe.Substring(0,$recipe.IndexOf('"@'))
$arguments=if($DesktopResume){'--desktop-resume "'+$Out+'"'}else{'"'+$Out+'"'}
$recipe=$recipe.Replace('$sharedFlags','').Replace('$consumerArguments',$arguments)
$recipe=$recipe.Replace('$root',$repo).Replace('$OutputDirectory',$Out).Replace('steam_cssloader_use_selftest.cpp','steam_cssloader_resume_selftest.cpp').Replace(' /I"'+$repo+'\native"',' /I"'+$Out+'" /I"'+$repo+'\native" /I"'+$repo+'\deps\json"')
$cmd=Join-Path $Out 'compile.cmd'
if($DesktopResume){
 [IO.File]::WriteAllText($cmd,$recipe,[Text.Encoding]::ASCII)
 & $cmd 2>&1|Tee-Object -FilePath (Join-Path $Out 'result.log')
 if($LASTEXITCODE -ne 0){throw 'CSS committed resume regression failed'}
 return
}

$positiveSource=Join-Path $tools 'steam_cssloader_resume_selftest.cpp'
$positiveText=[IO.File]::ReadAllText($positiveSource)

# Semantic negative: keep the exact compiled callback but suppress its CSS
# recovery dispatch. It must fail at the named Ready admission assertion.
$header=Join-Path $Out 'production-css-resume.h'
$negativeHeader=Join-Path $Out 'production-css-resume-disabled.h'
$text=[IO.File]::ReadAllText($header)
$operand='requested = g_steamCssGuard.requestPublicResumeRecovery(session, power, powerDeferred);'
if(($text.Split(@($operand),[StringSplitOptions]::None)).Count -ne 2){throw 'Unique production resume dispatch operand required'}
[IO.File]::WriteAllText($negativeHeader,$text.Replace($operand,'requested = false;'),(New-Object Text.UTF8Encoding($false)))
$negativeSource=Join-Path $Out 'negative.cpp'
[IO.File]::WriteAllText($negativeSource,$positiveText.Replace('#include "production-css-resume.h"','#include "production-css-resume-disabled.h"'),(New-Object Text.UTF8Encoding($false)))

# Root-cause negative: restore process-only observation deduplication. The
# actual callback/worker must refuse the stale-account shared-mode request.
$accountGuard=Join-Path $Out 'steam_cssloader_guard-account-stale.h'
$accountGuardText=[IO.File]::ReadAllText((Join-Path $repo 'native\steam_cssloader_guard.h'))
$accountOperand='if (desired_ == session) return;'
if(($accountGuardText.Split(@($accountOperand),[StringSplitOptions]::None)).Count -ne 2){throw 'Account observation operand must be unique'}
[IO.File]::WriteAllText($accountGuard,$accountGuardText.Replace($accountOperand,'if (sameSession(desired_, session)) return;'),(New-Object Text.UTF8Encoding($false)))
$accountSource=Join-Path $Out 'account-stale.cpp'
[IO.File]::WriteAllText($accountSource,$positiveText.Replace('#include "steam_cssloader_guard.h"','#include "steam_cssloader_guard-account-stale.h"'),(New-Object Text.UTF8Encoding($false)))

# One vcvars setup and three independent translation units. Preserve /O2,
# all source mutations and the per-mode dependencies; only the build overlaps.
$inputs=@($positiveSource,$negativeSource,$accountSource)
$outputNames=@('use','negative','account-stale')
$objRoot=Join-Path $Out 'resume-objects'
$depRoot=Join-Path $Out 'resume-dependencies'
New-Item -ItemType Directory -Path $objRoot,$depRoot | Out-Null
$compile=[regex]::Match($recipe,'(?m)^cl (?<flags>[^\r\n]+) /link (?<libs>[^\r\n]+)\r?$')
if(!$compile.Success){throw 'Resume original compile/link recipe missing'}
$oldOutputs=' "'+$positiveSource+'" /Fo"'+(Join-Path $Out 'use.obj')+'" /Fe"'+(Join-Path $Out 'use.exe')+'"'
$flags=$compile.Groups['flags'].Value
$oldDependencies='/sourceDependencies "'+(Join-Path $Out 'use.dependencies.json')+'"'
if(!$flags.EndsWith($oldOutputs,[StringComparison]::Ordinal) -or !$flags.Contains($oldDependencies)){throw 'Resume original output/dependency recipe changed'}
$flags=$flags.Substring(0,$flags.Length-$oldOutputs.Length).Replace($oldDependencies,('/sourceDependencies "'+($depRoot.Replace('\','/')+'/')+'"'))
$sources=($inputs|ForEach-Object {'"'+$_+'"'}) -join ' '
$batch=@($recipe.Substring(0,$compile.Index).TrimEnd(),('cl '+$flags+' /c /MP3 /Fo"'+($objRoot.Replace('\','/')+'/')+'" '+$sources),'if errorlevel 1 exit /b 1')
for($i=0;$i -lt $outputNames.Count;$i++){
 $object=Join-Path $objRoot ([IO.Path]::GetFileNameWithoutExtension($inputs[$i])+'.obj')
 $image=Join-Path $Out ($outputNames[$i]+'.exe')
 $batch+=('link /nologo /OUT:"'+$image+'" "'+$object+'" '+$compile.Groups['libs'].Value)
 $batch+='if errorlevel 1 exit /b 1'
}
[IO.File]::WriteAllText($cmd,($batch -join "`r`n")+"`r`n",[Text.Encoding]::ASCII)
$clock=[Diagnostics.Stopwatch]::StartNew()
& $cmd 2>&1|Tee-Object -FilePath (Join-Path $Out 'parallel-build.log')
$buildExit=$LASTEXITCODE;$clock.Stop()
[pscustomobject]@{wallMs=$clock.Elapsed.TotalMilliseconds;exitCode=$buildExit;maxCompilerWorkers=3; modes=$outputNames}|ConvertTo-Json|Set-Content -LiteralPath (Join-Path $Out 'build-process.json') -Encoding UTF8
if($buildExit -ne 0){throw 'Every CSS resume variant must compile and link before testing'}

& (Join-Path $Out 'use.exe') $Out 2>&1|Tee-Object -FilePath (Join-Path $Out 'result.log')
if($LASTEXITCODE -ne 0){throw 'CSS committed resume regression failed'}
$negativeOut=Join-Path $Out 'disabled-dispatch';New-Item -ItemType Directory -Path $negativeOut -Force|Out-Null
$taskPreviousPreference=$ErrorActionPreference;$ErrorActionPreference='Continue'
try{& (Join-Path $Out 'negative.exe') $negativeOut 2>&1|Tee-Object -FilePath (Join-Path $Out 'negative.log');$taskNegativeExit=$LASTEXITCODE}
finally{$ErrorActionPreference=$taskPreviousPreference}
if($taskNegativeExit -ne 1 -or [IO.File]::ReadAllText((Join-Path $Out 'negative.log')) -notmatch 'actual committed Ready admits one CSS-only event'){throw 'Disabled recovery was not detected at the actual Ready behavior'}
[pscustomobject]@{detected=$true;exitCode=$taskNegativeExit;compiled=$true;expectedAssertion='actual committed Ready admits one CSS-only event';mutation='suppress exact production recovery dispatch';realCssOperations=0;realSteamOperations=0}|ConvertTo-Json|Set-Content -LiteralPath (Join-Path $Out 'negative-result.json') -Encoding UTF8
Write-Output 'PASS: disabled resume dispatch is rejected by the real worker scenario'

$accountOut=Join-Path $Out 'account-stale';New-Item -ItemType Directory -Path $accountOut -Force|Out-Null
$taskAccountPreference=$ErrorActionPreference;$ErrorActionPreference='Continue'
try{& (Join-Path $Out 'account-stale.exe') $accountOut 2>&1|Tee-Object -FilePath (Join-Path $Out 'account-stale.log');$taskAccountExit=$LASTEXITCODE}
finally{$ErrorActionPreference=$taskAccountPreference}
if($taskAccountExit -ne 1 -or [IO.File]::ReadAllText((Join-Path $Out 'account-stale.log')) -notmatch 'resume invalidates old shared mode before any CSS ensure can apply'){throw 'Stale-account root cause was not rejected by actual resume behavior'}
[pscustomobject]@{detected=$true;exitCode=$taskAccountExit;compiled=$true;mutation='restore process-only observeSteam deduplication';expectedAssertion='resume invalidates old shared mode before any CSS ensure can apply';realCssOperations=0;realSteamOperations=0}|ConvertTo-Json|Set-Content -LiteralPath (Join-Path $Out 'account-stale-result.json') -Encoding UTF8
Write-Output 'PASS: stale account reproduces the real wake refresh failure'
