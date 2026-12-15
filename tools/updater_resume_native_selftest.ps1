[CmdletBinding()]
param([string]$OutputRoot='',[string]$ProductSourceRoot='',[switch]$ConfigStormOnly,[switch]$ManifestSerializationOnly,[switch]$ManifestLoopbackOnly,[switch]$WeakNetworkOnly,
 [ValidatePattern('^[A-Za-z0-9 -]*$')][string]$ConfigStormCase='')
$ErrorActionPreference='Stop'
if($ConfigStormCase -and !$ConfigStormOnly){throw 'An exact config case requires ConfigStormOnly'}
if(@($ConfigStormOnly,$ManifestSerializationOnly,$ManifestLoopbackOnly,$WeakNetworkOnly).Where({$_}).Count -gt 1){throw 'Select only one directed mode'}

# Windows PowerShell launched by pnpm/pwsh must resolve its own built-in modules first.
$ownModules = Join-Path $PSHOME 'Modules'
if (($env:PSModulePath -split ';')[0].TrimEnd('\') -ine $ownModules.TrimEnd('\')) {
  $env:PSModulePath = $ownModules + ';' + $env:PSModulePath
}
$project=if($ProductSourceRoot){[IO.Path]::GetFullPath($ProductSourceRoot)}else{Split-Path -Parent $PSScriptRoot}
if (!$OutputRoot) {$OutputRoot=Join-Path ([IO.Path]::GetFullPath((Join-Path $project '..\..'))) 'Build\Validation\UpdaterResume'}
$base=[IO.Path]::GetFullPath($OutputRoot).TrimEnd('\')
$run=Join-Path $base ([guid]::NewGuid().ToString('N'))
if (!$run.StartsWith($base+'\',[StringComparison]::OrdinalIgnoreCase)) {throw 'UNSAFE_TEST_ROOT'}
# No aliases are allowed for the output root. Never clean up any existing path.
$probe=$base
while($probe -and $probe.Length -gt 3){if(Test-Path -LiteralPath $probe){if((Get-Item -LiteralPath $probe -Force).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'REPARSE_TEST_ROOT'}};$probe=Split-Path -Parent $probe}
New-Item -ItemType Directory -Path $run -Force|Out-Null
$identityNames=@('native/main.cpp','native/update_config_state.h','native/update_download_resume.h','native/update_download_routes.h','native/update_download_control.h','native/update_cache_maintenance.h','native/update_install_recovery.h','native/version.h','native/shared_game_media_capacity.h','native/sleep_power_state.h','native/sleep_power_revocation.h','native/http_request_deadline.h','deps/json/json.hpp')
$sourceBefore=[ordered]@{}
$identityNames+=@('native/update_helper_startup.h')
foreach($name in $identityNames){$candidate=Join-Path $project $name;if(Test-Path -LiteralPath $candidate -PathType Leaf){$sourceBefore[$name]=(Get-FileHash -LiteralPath $candidate -Algorithm SHA256).Hash}}
$sourceBefore['harness']=(Get-FileHash -LiteralPath $PSCommandPath -Algorithm SHA256).Hash
$sourceBefore['template']=(Get-FileHash -LiteralPath (Join-Path $PSScriptRoot 'updater_resume_native_fixture.cpp') -Algorithm SHA256).Hash
$main=[IO.File]::ReadAllText((Join-Path $project 'native\main.cpp'))
$fixture=[IO.File]::ReadAllText((Join-Path $PSScriptRoot 'updater_resume_native_fixture.cpp'))
function Slice([string]$Start,[string]$End){$a=$main.IndexOf($Start);$b=$main.IndexOf($End,$a+1);if($a -lt 0 -or $b -le $a){throw ('PRODUCTION_BOUNDARY_MISSING '+$Start)};return $main.Substring($a,$b-$a)}
$fixture=$fixture.Replace('//__PRODUCTION_ACTIVITY_ADMISSION__',(Slice 'static std::mutex g_updateBackgroundActivityMutex;' 'static std::mutex                        g_updateOperationMtx;'))
$fixture=$fixture.Replace('//__PRODUCTION_POLICY_PERMIT__',((Slice 'struct PowerWriteAdmissionRejected : std::runtime_error {' 'struct HardwareWriteLease')+(Slice 'class PowerPolicyWriteScope {' 'static bool isPowerRegistryPath(')))
$declaration=Slice 'struct DownloadAttemptResult {' 'static bool downloadFile('
$fixture=$fixture.Replace('//__PRODUCTION_RESULT_DECLARATION__',$declaration)
$transport=Slice 'static std::string queryWinHttpHeader(' 'static bool downloadFile('
$fixture=$fixture.Replace('//__PRODUCTION_TRANSPORT__',$transport)
# A forward declaration exists earlier; the definition is the last occurrence.
$a=$main.LastIndexOf('static std::string sha256FileCancellable(');$b=$main.IndexOf('struct StrictUpdateVersion',$a)
if($a -lt 0 -or $b -le $a){throw 'PRODUCTION_SHA_BOUNDARY_MISSING'}
$fixture=$fixture.Replace('//__PRODUCTION_SHA256__',$main.Substring($a,$b-$a))
# Keep the actual version/repair-admission implementation. Only its protected
# journal IO is a scoped fixture provider; no ProgramData or installed root read.
$versionGate=Slice 'struct StrictUpdateVersion {' 'static std::string readPackagedUpdateVersion('
$journalCall='ymcc::updaterecovery::read('
if(([regex]::Matches($versionGate,[regex]::Escape($journalCall))).Count -ne 2){throw 'VERSION_GATE_JOURNAL_BOUNDARY_CHANGED'}
$versionGate=$versionGate.Replace($journalCall,'fixtureRecoveryRead(')
$fixture=$fixture.Replace('//__PRODUCTION_VERSION_ADMISSION__',$versionGate)

$fixture=$fixture.Replace('//__PRODUCTION_UPDATE_HANDLER__',(Slice 'static IpcFn bindUpdateDownload(const json& args) {' '// Install the complete release payload while preserving player-owned files.'))
$fixture=$fixture.Replace('//__PRODUCTION_INSTALL_ADMISSION__',(Slice 'static IpcFn bindUpdateInstall(const json& args) {' '        wchar_t recoveryExe[32768]'))
$installLaunchGate=[regex]::Match($main,'(?m)^        PROCESS_INFORMATION process\{\};\r?\n        if \(!installCurrent\(\)\) failPreparedInstall\(powerExpired, powerInterrupted\);(?=\r?\n        if \(!ymcc::processEfficiency::createProcess\(powershell\.c_str\(\), psCommand\.data\(\))')
if(!$installLaunchGate.Success){throw 'PRODUCTION_INSTALL_LAUNCH_GATE_MISSING'}
$fixture=$fixture.Replace('//__PRODUCTION_INSTALL_LAUNCH_GATE__',$installLaunchGate.Value)
$fixture=$fixture.Replace('//__PRODUCTION_PREDOWNLOAD_POLICY__',(Slice '// Dedicated updater policy;' 'static IpcFn bindUpdateManifestCheck(const json& args) {').Replace('ymcc::updateconfig::read','countPredownloadPolicyRead'))
$fixture=$fixture.Replace('//__PRODUCTION_MANIFEST_BINDER__',(Slice 'static IpcFn bindUpdateManifestCheck(const json& args) {' 'static IpcFn bindUpdateDownload(const json& args) {'))
$fixture=$fixture.Replace('//__PRODUCTION_ISOLATION_GUARD__',(Slice 'static IpcFn ipc_withIsolationGuard(' 'static IpcFn bindRtssInstallDiscovery('))
# Same production file readers and state projection, independent of the normal
# downloader's in-memory progress port. Only protected-journal IO is inert.
$stateFunctions=Slice 'static json updateProgressRead(const std::function<void()>& check) {' 'static bool queueFileDialogRequest('
$stateFunctions=$stateFunctions.Replace('updateProgressRead(const std::function<void()>& check)','updateProgressRead(const std::function<void()>& check = {})').Replace('ymcc::updateconfig::read(','countUpdateStateFileRead(')
$stateFunctions=$stateFunctions.Replace('updateProgressRead','fixtureActualProgressRead').Replace('updateTransactionStateRead','fixtureActualTransactionRead').Replace('updateStateReadWithTransaction','fixtureActualStateRead')
$boundJournalCall='ymcc::updaterecovery::readBoundJournal('
if(([regex]::Matches($stateFunctions,[regex]::Escape($boundJournalCall))).Count -ne 1 -or
    $stateFunctions.Contains('ymcc::updaterecovery::read(')){throw 'STATE_PROJECTION_JOURNAL_BOUNDARY_CHANGED'}
$stateFunctions=$stateFunctions.Replace($boundJournalCall,'fixtureRecoveryRead(')
$fixture=$fixture.Replace('//__PRODUCTION_CONFIG_READERS__',$stateFunctions)
$snapshotWriter=(Slice 'static void updateProgressPost(const json& data,const std::function<bool()>& current) {' 'static json updateProgressRead(const std::function<void()>& check) {').Replace('current) {','current={}) {').Replace('sgWriteFileAtomicFlags','fixtureDownloadAtomicFlags')
$fixture=$fixture.Replace('//__PRODUCTION_CONFIG_WRITER__',$snapshotWriter.Replace('updateProgressPost','fixtureActualProgressPost'))
$atomicWriter=Slice 'bool sgWriteFileAtomicFlags(const std::wstring& path, const std::string& content, bool durable,' 'static bool sgWriteFileAtomic(const std::wstring& path, const std::string& content) {'
$fixture=$fixture.Replace('//__PRODUCTION_ATOMIC_WRITER__',$atomicWriter.Replace('sgWriteFileAtomicFlags','fixtureAtomicFlags'))



$fixture=$fixture.Replace('//__PRODUCTION_PREDOWNLOAD_REGISTRATION__',(Slice '    ipc_on("app.updatePredownloadActivity"' '    ipc_on("app.version"'))
$fixture=$fixture.Replace('//__PRODUCTION_MANIFEST_TRANSPORT__',(Slice 'static json httpGet(' 'static std::string downloadWinHttpError('))
if($ManifestLoopbackOnly) {
    $fixture=$fixture.Replace('//__PRODUCTION_MANIFEST_SETUP__',(Slice 'static void setHttpTimeouts(' 'static std::string trim_ascii('))
    $fixture=$fixture.Replace('//__PRODUCTION_MANIFEST_CRACK_URL__',(Slice 'static bool crackHttpUrl(' 'static bool fanHttpNeedsPower('))
}
$fixture=$fixture.Replace('//__PRODUCTION_MANIFEST_REGISTRATION__',(Slice '    ipc_on("app.checkUpdate"' '    ipc_on("app.updateState"'))
$fixture=$fixture.Replace('//__PRODUCTION_CACHE_REGISTRATION__',(Slice '    ipc_on("app.updateState"' '    // ── 更新加速器'))
$source=Join-Path $run 'updater-resume-selftest.cpp'
[IO.File]::WriteAllText($source,$fixture,[Text.UTF8Encoding]::new($false))
$vcvars='C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat'
if (!(Get-Command cl.exe -ErrorAction SilentlyContinue) -and !(Test-Path -LiteralPath $vcvars)) { throw 'MSVC_TOOLCHAIN_UNAVAILABLE' }
$bat=Join-Path $run 'compile-and-test.bat'
$toolchainLine=''
if($env:YMCC_NATIVE_TOOLCHAIN_CMD){
  $toolchain=[IO.Path]::GetFullPath($env:YMCC_NATIVE_TOOLCHAIN_CMD)
  if(!(Test-Path -LiteralPath $toolchain -PathType Leaf)){throw 'DECLARED_TOOLCHAIN_MISSING'}
  $toolchainLine='call "'+$toolchain+'" >nul'
}

@"
@echo off
$toolchainLine
if errorlevel 1 exit /b 1
where cl.exe >nul 2>nul
if errorlevel 1 call "$vcvars" >nul
if errorlevel 1 exit /b 1
cl /nologo /std:c++20 /utf-8 /EHsc /W4 /MT $(if($ManifestLoopbackOnly){'/DYMCC_MANIFEST_LOOPBACK'}) /I"$project\deps\json" /I"$project\native" "$source" /Fo"$run\updater-resume-selftest.obj" /Fe"$run\updater-resume-selftest.exe" /link advapi32.lib user32.lib $(if($ManifestLoopbackOnly){'winhttp.lib ws2_32.lib'})
if errorlevel 1 exit /b 1
"$run\updater-resume-selftest.exe" "$run\fixtures" $(if($ConfigStormOnly){'--config-storm'}elseif($ManifestSerializationOnly){'--manifest-serialization'}elseif($ManifestLoopbackOnly){'--manifest-loopback'}elseif($WeakNetworkOnly){'--weak-network'}else{''}) $(if($ConfigStormCase){'"'+$ConfigStormCase+'"'}else{''})
"@ | Set-Content -LiteralPath $bat -Encoding ascii
& $bat *> (Join-Path $run 'compile-and-test.log')
$code=$LASTEXITCODE
Get-Content -LiteralPath (Join-Path $run 'compile-and-test.log') -Tail 12
$record=@{status=$(if($code -eq 0){'PASS'}else{'FAIL'});exit=$code;evidence=$run;mainSourceSha256=(Get-FileHash -LiteralPath (Join-Path $project 'native\main.cpp')).Hash;policySha256=(Get-FileHash -LiteralPath (Join-Path $project 'native\update_download_resume.h')).Hash;scope='No hardware or network/product operation; extracted production native logic with inert WinHTTP transport'}
$record['productSourceRoot']=$project;$record['harnessSha256']=(Get-FileHash -LiteralPath $PSCommandPath).Hash;$record['templateSha256']=(Get-FileHash -LiteralPath (Join-Path $PSScriptRoot 'updater_resume_native_fixture.cpp')).Hash
$record['versionAdmission']='Actual version/parser/repair-admission source with the two protected-journal reads supplied by a scoped inert fixture; actual authorizes/live functions and version.h compiled.'
$sourceAfter=[ordered]@{};$sourceDrift=@()
foreach($name in $identityNames){$candidate=Join-Path $project $name;if(Test-Path -LiteralPath $candidate -PathType Leaf){$sourceAfter[$name]=(Get-FileHash -LiteralPath $candidate -Algorithm SHA256).Hash}}
$sourceAfter['harness']=(Get-FileHash -LiteralPath $PSCommandPath -Algorithm SHA256).Hash
$sourceAfter['template']=(Get-FileHash -LiteralPath (Join-Path $PSScriptRoot 'updater_resume_native_fixture.cpp') -Algorithm SHA256).Hash
foreach($name in $sourceBefore.Keys){if($sourceAfter[$name] -ne $sourceBefore[$name]){$sourceDrift+=$name}}
$record['sourceInputsBefore']=$sourceBefore;$record['sourceInputsAfter']=$sourceAfter;$record['sourceDrift']=$sourceDrift;$record['configurationOnly']=[bool]$ConfigStormOnly
$record['selectedConfigCase']=$ConfigStormCase
$record['manifestSerializationOnly']=[bool]$ManifestSerializationOnly
$record['manifestLoopbackOnly']=[bool]$ManifestLoopbackOnly
$record['weakNetworkOnly']=[bool]$WeakNetworkOnly
if($ManifestLoopbackOnly){$record['scope']='Actual WinHTTP, test-local 127.0.0.1 only with direct proxy policy and inert product power input; no hardware or installer'}
if($toolchainLine){$record['toolchainPath']=$toolchain;$record['toolchainSha256']=(Get-FileHash -LiteralPath $toolchain -Algorithm SHA256).Hash}
if($sourceDrift.Count){$record['status']='SOURCE_DRIFT';if(!$code){$code=1}}

# Keep the build identities and preserve binaries from failed or drifting runs.
if ($code -eq 0) {
    try {
        $probe = $run
        while ($probe -and $probe.Length -gt 3) {
            if ((Get-Item -LiteralPath $probe -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {
                throw 'REPARSE_BUILD_ARTIFACT_PARENT'
            }
            $probe = Split-Path -Parent $probe
        }
        $record['buildArtifacts'] = @(foreach ($name in 'updater-resume-selftest.exe', 'updater-resume-selftest.obj') {
            $path = Join-Path $run $name
            $file = Get-Item -LiteralPath $path -Force
            if ($file.PSIsContainer -or $file.LinkType -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
                throw "UNEXPECTED_BUILD_ARTIFACT $name"
            }
            [ordered]@{name=$name;bytes=$file.Length;sha256=(Get-FileHash -LiteralPath $path).Hash;retired=$false}
        })
        foreach ($artifact in $record['buildArtifacts']) {
            Remove-Item -LiteralPath (Join-Path $run $artifact.name) -ErrorAction Stop
            $artifact.retired = $true
        }
    } catch {
        $record['status'] = 'CLEANUP_FAILED'
        $record['buildCleanupError'] = $_.Exception.Message
        $code = 1
    }
}
$record|ConvertTo-Json -Depth 4|Set-Content -LiteralPath (Join-Path $run 'run.json') -Encoding UTF8
Write-Output ('UPDATER_RESUME_TEST_EVIDENCE='+$run)
if($code){throw ('UPDATER_RESUME_NATIVE_TEST_FAILED '+$code)}
