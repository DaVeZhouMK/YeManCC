#requires -Version 7.4
[CmdletBinding()]
param([switch]$VerifyPrivateStage)
$ErrorActionPreference = 'Stop'

$workspace = 'G:\YeManCC-Work'
$scratch = Join-Path $workspace 'Scratch'
$export = Join-Path $workspace 'Build/Exports/20261206-123626-mainline-fast/Mainline'
$source = Join-Path $export 'YeManCC-source/YeManCC'
$native = Join-Path $source 'native'
$base = Join-Path $export 'Build/App/Native'
$evidence = Join-Path $workspace 'Testing/YMCC/Evidence/YmccPeakIndex-20261201'
$role = Join-Path $evidence 'Add-WebViewStartupRoleDiagnostic.ps1'
$factory = Join-Path $evidence 'Project-StartupFactoryTimeline.mjs'
$identity = Join-Path $source 'tools/native_build_identity.mjs'
$loader = Join-Path $source 'deps/webview2/build/native/x64/WebView2LoaderStatic.lib'
$manifest = Join-Path $native 'app.manifest'
$pins = [ordered]@{
    "$native/main.cpp" = 'BA3A900F5D318712D2C81704F458672D98429CB23F3FB020F6A1122D36D57CAD'
    "$native/monitor_desktop_hud.h" = '8CF4E18D7A7FDD90C78EEB8558D3061BFEAFCD57F32D579AB531945E7183C99B'
    "$native/radial_overlay.h" = 'D4B957BF604B8F504FD3A5DC8750B2669FF48398C3C8C7D479C3046685D13916'
    "$base/YeManCC.exe" = '9C919BEFBEA3650E298535F5615B651E2EDE15DF836847EDE5E2C542CB23945E'
    "$base/dsu_server.obj" = '043F65D63FB1ECE228F1C1E4DC8E8ECAAC578C2E519812C77B53637E94DF132E'
    "$base/steam_original_recovery_engine.obj" = 'DC8BF83B8744245B0D913D7324275775A3857D37F0C3498F13CBB68F4E96E9EA'
    "$base/app.res" = '660B1831B3E83F13DD1AA1F0E7E2AFA25D91B088ADDF2FF6FB53AA6413ABC6D8'
    $identity = '60970FC3637C8F5BF408EC6A2E2D47565FFC8792EAAEC5FEFDD7519FCFB1F516'
    $loader = '89C6B872783B8F6C3CEDBFF618ADB42082D455C615453AE10CFC753F1E8F25D8'
    $manifest = 'DFF2CDC9B56E6456D8ADE50752900432D8ABADAA1CC30DDA99E4B3F678B101DF'
    $role = 'FE092F735937B98C671BE3650A4BE99E124B8CE569610C3F4A2D049202AED83F'
    $factory = '73856E6CD8C833926A9CE2CC175F020C8C5F7C8073CECDEE9D2A03CAA23E9C42'
    "$evidence/StartupFactoryTimeline.h" = 'A4C94620026D1DDC2ED865789B3B34582006FDB3E3A2D8524DA7907233A2383F'
    "$evidence/StartupFactoryAuxiliary.h" = '74BFA3C3F1537AD854781124E4ECAE18A331F7F0B624064A6DB33ED253F64F1E'
}
function Read-Hash([string]$path) { (Get-FileHash -LiteralPath $path).Hash }
function Assert-Pins {
    foreach ($path in $pins.Keys) {
        if ((Read-Hash $path) -cne $pins[$path]) { throw "Frozen build input differs: $path" }
    }
}
function Assert-Space {
    if ([IO.DriveInfo]::new('G:\').AvailableFreeSpace -lt 55GB) { throw 'Insufficient G: diagnostic build headroom.' }
}
function Assert-OrdinaryDirectory([string]$path) {
    if ((Resolve-Path -LiteralPath $path).ProviderPath -ine $path) { throw "Unexpected directory: $path" }
    for ($entry = Get-Item -LiteralPath $path -Force; $entry; $entry = $entry.Parent) {
        if ($entry -isnot [IO.DirectoryInfo] -or $entry.Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)) {
            throw "Linked or invalid directory: $path"
        }
    }
}
function Invoke-logged([string]$exe, [string[]]$argv, [string]$log) {
    Assert-Space
    & $exe @argv *> $log
    if ($LASTEXITCODE) {
        $tail = (Get-Content -LiteralPath $log -Tail 18) -join "`n"
        throw "$(Split-Path -Leaf $exe) exited ${LASTEXITCODE}:`n$tail"
    }
}
function Add-PrivateRootProjection([string]$path, [string]$run) {
    Assert-OrdinaryDirectory $run
    $originalSha = Read-Hash $path
    $original = [IO.File]::ReadAllText($path)
    $entry = 'int WINAPI wWinMain(HINSTANCE hi, HINSTANCE, LPWSTR, int ns) {'
    $guard = @'
int WINAPI wWinMain(HINSTANCE hi, HINSTANCE, LPWSTR, int ns) {
    const fspath::path privateRoot(L"__RUN__");
    const auto stage = privateRoot / L"stage";
    const auto product = privateRoot / L"ProductData";
    const auto app = privateRoot / L"AppData";
    const auto web = privateRoot / L"Web";
    const auto temp = privateRoot / L"Temp";
    const auto same = [](const std::wstring& actual, const fspath::path& expected) {
        return CompareStringOrdinal(actual.c_str(), -1, expected.c_str(), -1, TRUE) == CSTR_EQUAL;
    };
    const auto ordinary = [](fspath::path dir) {
        for (;;) {
            const auto attributes = GetFileAttributesW(dir.c_str());
            if (attributes == INVALID_FILE_ATTRIBUTES || !(attributes & FILE_ATTRIBUTE_DIRECTORY) ||
                (attributes & FILE_ATTRIBUTE_REPARSE_POINT)) return false;
            auto parent = dir.parent_path();
            if (parent.empty() || parent == dir) return true;
            dir = std::move(parent);
        }
    };
    if (!same(exe_dir(), stage / L"YeManCC") ||
        !same(POWER_CONTROL_DIR, stage / L"PowerControl") ||
        !same(readEnvironmentString(L"YEMAN_WEBVIEW_DATA_DIR"), web) ||
        !same(readEnvironmentString(L"TEMP"), temp) || !same(readEnvironmentString(L"TMP"), temp) ||
        !ordinary(stage / L"YeManCC") || !ordinary(stage / L"PowerControl") ||
        !ordinary(product) || !ordinary(app) || !ordinary(web) || !ordinary(temp))
        return ERROR_INVALID_PARAMETER;
    g_yemanccDataDir = product.native();
    g_appDataDir = app.native();
    g_webviewDataDir = web.native();
    g_webviewDataDirInitialized = true;
'@
    $guard = $guard.Replace('__RUN__',$run.Replace('\','\\'))
    $nl = if ($original.Contains("`r`n")) { "`r`n" } else { "`n" }
    $pairs = @(@{from=$entry; to=($guard -replace '\r?\n',$nl)})
    foreach ($item in @(
        @{from='return L"C:\\SOFT\\YeMan\\PowerControl\\summon.json";'; to='return POWER_CONTROL_DIR + L"\\summon.json";'},
        @{from='return L"C:\\SOFT\\YeMan\\PowerControl\\autoclose.json";'; to='return POWER_CONTROL_DIR + L"\\autoclose.json";'},
        @{from='return L"C:\\SOFT\\YeMan\\PowerControl\\ui-background";'; to='return POWER_CONTROL_DIR + L"\\ui-background";'},
        @{from='return std::wstring{L"C:\\SOFT\\YeMan\\PowerControl\\music_player.json"};'; to='return POWER_CONTROL_DIR + L"\\music_player.json";'},
        @{from='g_stateFile = L"C:\\SOFT\\YeMan\\PowerControl\\window-state.json";'; to='g_stateFile = POWER_CONTROL_DIR + L"\\window-state.json";'}
    )) { $pairs += $item }
    $text = $original
    foreach ($pair in $pairs) {
        $at = $text.IndexOf($pair.from, [StringComparison]::Ordinal)
        if ($at -lt 0 -or $at -ne $text.LastIndexOf($pair.from, [StringComparison]::Ordinal)) { throw "Private root anchor changed: $($pair.from)" }
        $text = $text.Replace($pair.from, $pair.to, [StringComparison]::Ordinal)
    }
    $reverse = $text
    for ($i = $pairs.Count - 1; $i -ge 0; --$i) {
        $pair = $pairs[$i]
        $at = $reverse.IndexOf($pair.to, [StringComparison]::Ordinal)
        if ($at -lt 0 -or $at -ne $reverse.LastIndexOf($pair.to, [StringComparison]::Ordinal)) { throw 'Private root reverse anchor changed.' }
        $reverse = $reverse.Replace($pair.to, $pair.from, [StringComparison]::Ordinal)
    }
    $inverseSha = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($reverse)))
    if ($inverseSha -cne $originalSha) { throw 'Private root reverse bytes differ.' }
    [IO.File]::WriteAllText($path, $text)
    [ordered]@{edits=$pairs.Count; originalSha256=$originalSha; finalSha256=(Read-Hash $path); reverseExact=$true; runtimeQualified=$false}
}
function Assert-StageBaseline {
    $preflight = & "$PSScriptRoot/Read-StartupDiagnostic0045Preflight.ps1" | ConvertFrom-Json
    $decky = 'PowerControl\decky\plugins\ymcc-sidebar\dist\index.js'
    if ($preflight.status -cne 'READ_ONLY_PREFLIGHT' -or $preflight.exactFiles -ne 676 -or
        $preflight.installedExeSha256 -cne $pins["$base/YeManCC.exe"] -or $preflight.differences.Count -ne 1 -or
        $preflight.differences[0].path -cne $decky -or
        $preflight.differences[0].installedSha256 -cne '88A4DABAE9D6139BB82473FCF383A6D6BD854CCD9221D723D80C4C22A3CE9048' -or
        $preflight.differences[0].exportSha256 -cne '42CB65704786E16892968607F9419AFEC97BDC682B96DAD40316A0267EDDC312') {
        throw 'Current installed baseline is not the verified 0.0.45 plus Decky variant.'
    }
    $preflight
}
function Test-PrivateStage([string]$stage, [string]$diagnosticExe, [string]$sealPath, [string]$diagnosticSha) {
    Assert-Space
    $preflight = Assert-StageBaseline
    $decky = $preflight.differences[0]
    $sealSha = Read-Hash $sealPath
    $overrides = @{
        'YeManCC\YeManCC.exe' = @{path=$diagnosticExe; sha=$diagnosticSha}
        'YeManCC\native-build-identity.json' = @{path=$sealPath; sha=$sealSha}
        $decky.path = @{path=(Join-Path 'C:\SOFT\YeMan' $decky.path); sha=$decky.installedSha256}
    }
    $zipPath = Join-Path $workspace 'Deliverables/YMCC-TestPackage-20261206-123626/YeManCC.zip'
    $zipStream = [IO.File]::OpenRead($zipPath)
    $expected = [Collections.Generic.Dictionary[string,string]]::new([StringComparer]::OrdinalIgnoreCase)
    try {
        if ([Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($zipStream)) -cne $preflight.exportSha256) { throw 'Stage archive changed.' }
        $zipStream.Position = 0
        $zip = [IO.Compression.ZipArchive]::new($zipStream, [IO.Compression.ZipArchiveMode]::Read, $true)
        try {
            $null = New-Item -ItemType Directory -Path $stage
            foreach ($entry in $zip.Entries) {
                $name = $entry.FullName.Replace('/', '\')
                if ($name.EndsWith('\')) { continue }
                # The archive passed path and duplicate checks in the preflight and its bytes are pinned again above.
                $dest = [IO.Path]::GetFullPath((Join-Path $stage $name))
                if (!$dest.StartsWith("$stage\", [StringComparison]::OrdinalIgnoreCase)) { throw "Stage path escapes: $name" }
                $null = [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($dest))
                if ($overrides.ContainsKey($name)) {
                    $inputPath = $overrides[$name].path
                    $sha = $overrides[$name].sha
                    [IO.File]::Copy($inputPath, $dest, $false)
                } else {
                    $stream = $entry.Open()
                    try { $sha = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($stream)) }
                    finally { $stream.Dispose() }
                    [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $dest, $false)
                }
                $expected.Add($dest, $sha)
            }
        } finally { $zip.Dispose() }
    } finally { $zipStream.Dispose() }
    $files = @(Get-ChildItem -LiteralPath $stage -File -Recurse -Force)
    if ($files.Count -ne 677 -or $files.Count -ne $expected.Count) { throw 'Stage file inventory differs.' }
    foreach ($file in $files) {
        if (!$expected.ContainsKey($file.FullName) -or (Read-Hash $file.FullName) -ine $expected[$file.FullName]) {
            throw "Stage file differs: $($file.FullName)"
        }
    }
    foreach ($name in $overrides.Keys) {
        if (!$expected.ContainsKey((Join-Path $stage $name))) { throw "Missing stage override: $name" }
    }
    $null = Assert-StageBaseline
    [ordered]@{status='PRIVATE_STAGE_FILES_VERIFIED'; files=$files.Count; installedDeckySha256=$decky.installedSha256;
        baselineFileOverrides=@('YeManCC\YeManCC.exe','YeManCC\native-build-identity.json');
        stageSettingsCopied=$false; runtimeQualified=$false}
}

Assert-Space
Assert-Pins
if ($VerifyPrivateStage) { $null = Assert-StageBaseline }
Assert-OrdinaryDirectory $scratch
$vc = 'C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Tools\MSVC\14.44.35207'
$kit = 'C:\Program Files (x86)\Windows Kits\10'
$sdk = '10.0.26100.0'
$bin = Join-Path $vc 'bin/Hostx64/x64'
$node = 'G:\YeManCC-Work\Environment\Toolchains\nodejs\node-v22.14.0-win-x64\node.exe'
$run = Join-Path $scratch ('cpu-0045-build-' + [guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path $run
$environment = @{
    TEMP=$run; TMP=$run; CL=$null; _CL_=$null; LINK=$null; _LINK_=$null; VSLANG='1033'
    VSCMD_SKIP_SENDTELEMETRY='1'; VCTIP_NO_TELEMETRY='1'
    INCLUDE="$vc\include;$kit\Include\$sdk\um;$kit\Include\$sdk\shared;$kit\Include\$sdk\ucrt;$kit\Include\$sdk\winrt;$kit\Include\$sdk\cppwinrt"
    LIB="$vc\lib\x64;$kit\Lib\$sdk\ucrt\x64;$kit\Lib\$sdk\um\x64"
}
$previous = @{}
$result = $null
try {
    foreach ($key in $environment.Keys) {
        $previous[$key] = [Environment]::GetEnvironmentVariable($key, 'Process')
        [Environment]::SetEnvironmentVariable($key, $environment[$key], 'Process')
    }
    $private = Join-Path $run 'source/native'
    $null = New-Item -ItemType Directory -Path $private
    foreach ($name in 'main.cpp','monitor_desktop_hud.h','radial_overlay.h') {
        Copy-Item -LiteralPath "$native/$name" -Destination $private
        if ((Read-Hash "$private/$name") -cne $pins["$native/$name"]) { throw "Compiler input copy differs: $name" }
    }
    foreach ($path in $factory,"$evidence/StartupFactoryTimeline.h","$evidence/StartupFactoryAuxiliary.h") {
        Copy-Item -LiteralPath $path -Destination $run
        if ((Read-Hash (Join-Path $run (Split-Path -Leaf $path))) -cne $pins[$path]) { throw "Projector copy differs: $path" }
    }
    # Adapt only the two old role source hashes; the projector still checks all edit anchors itself.
    $roleText = [IO.File]::ReadAllText($role).Replace('2BC2F5843223C19609627264A392477867E53105114DDC2CC8C3D07BFEF12FE6', $pins["$native/main.cpp"])
    $roleText = $roleText.Replace('F26F6EC5AA42966E91A8014BFDCEF63C72DEE220F84CD41CAB43D4BA44B6E567', $pins["$native/monitor_desktop_hud.h"])
    $ports = & ([ScriptBlock]::Create($roleText)) -Source (Split-Path -Parent $private) -Output $run
    $projected = Join-Path $run 'projection'
    Invoke-logged $node @("$run/Project-StartupFactoryTimeline.mjs",$private,$projected,'--auxiliary') "$run/project.log"
    $projection = Get-Content -LiteralPath "$projected/PROJECTION.json" -Raw | ConvertFrom-Json
    if (!$projection.reverseExact -or $projection.coverage.Count -ne 16 -or $projection.editCount -ne 38) { throw 'Unexpected SDK projection coverage.' }
    foreach ($pin in $projection.outputs) { if ((Read-Hash "$projected/$($pin.name)") -cne $pin.sha256) { throw 'Projection output differs.' } }
    $privateRoots = Add-PrivateRootProjection "$projected/main.cpp" $run
    $obj = Join-Path $run 'main.obj'
    $exe = Join-Path $run 'YeManCC.exe'
    Invoke-logged $node @($identity,'prepare',$run) "$run/prepare.log"
    $compile = @('/nologo','/std:c++20','/utf-8','/EHsc','/MT','/O2','/bigobj','/DNDEBUG','/DUNICODE','/D_UNICODE',
        '/DYMCC_SCREEN_NATIVE_INPUT_CANDIDATE=1','/DYMCC_ROG_FSE_EXPERIMENTS=0','/DYMCC_ROG_FSE_DIAGNOSTICS=0',
        '/DYMCC_MSI_HOST_STAGE_DIAGNOSTIC','/DYMCC_MSI_VISIBILITY_DIAGNOSTIC','/DYMCC_MSI_USB_NAME_ORIGIN_DIAGNOSTIC',
        '/DYMCC_MSI_VISIBILITY_RAW_DIAGNOSTIC','/DYMCC_MSI_VISIBILITY_WAKE_DIAGNOSTIC','/showIncludes','/c',"$projected/main.cpp",
        "/FI$run/native-build-identity.generated.h","/I$native","/I$source/deps/webview2/build/native/include","/I$source/deps/json","/Fo$obj")
    Invoke-logged "$bin/cl.exe" $compile "$run/compile.log"
    $includeLog = [IO.File]::ReadAllText("$run/compile.log").Replace('/','\')
    foreach ($name in 'monitor_desktop_hud.h','radial_overlay.h','StartupFactoryTimeline.h','StartupFactoryAuxiliary.h') {
        if (!$includeLog.Contains([IO.Path]::GetFullPath("$projected/$name"), [StringComparison]::OrdinalIgnoreCase) -or
            $includeLog.Contains([IO.Path]::GetFullPath("$native/$name"), [StringComparison]::OrdinalIgnoreCase)) { throw "Unexpected compiler include selection: $name" }
    }
    $link = @('/NOLOGO','/SUBSYSTEM:WINDOWS','/MACHINE:x64','/INCREMENTAL:NO','/OPT:REF','/OPT:ICF',"/OUT:$exe",$obj,
        "$base/dsu_server.obj","$base/steam_original_recovery_engine.obj","$base/app.res",$loader,
        'WindowsApp.lib','user32.lib','gdi32.lib','shell32.lib','shlwapi.lib','ole32.lib','oleaut32.lib','uuid.lib',
        'dwmapi.lib','winhttp.lib','advapi32.lib','shcore.lib','version.lib','psapi.lib','PowrProf.lib','ws2_32.lib','bcrypt.lib')
    Invoke-logged "$bin/link.exe" $link "$run/link.log"
    Invoke-logged "$kit/bin/$sdk/x64/mt.exe" @('-manifest',$manifest,"-outputresource:$exe;#1") "$run/manifest.log"
    Invoke-logged $node @($identity,'seal',$run,$exe) "$run/seal.log"
    $seal = Get-Content -LiteralPath "$run/native-build-identity.json" -Raw | ConvertFrom-Json
    if ((Read-Hash $exe) -ine $seal.nativeSha256) { throw 'Diagnostic executable seal differs.' }
    Assert-Pins
    $result = [ordered]@{status='DIAGNOSTIC_BUILD_ONLY'; baselineSha256=$pins["$base/YeManCC.exe"];
        coverage=$projection.coverage.Count; sdkProjectedFiles=$projection.outputs; privateRoots=$privateRoots; diagnostic=$seal;
        roleEditsBound=($ports.generated.Count -eq 2); runtimeQualified=$false}
    if ($VerifyPrivateStage) {
        $result['privateStage'] = Test-PrivateStage (Join-Path $run 'stage') $exe "$run/native-build-identity.json" $seal.nativeSha256
    }
} finally {
    foreach ($key in $previous.Keys) { [Environment]::SetEnvironmentVariable($key, $previous[$key], 'Process') }
    Assert-OrdinaryDirectory $run
    if ((Split-Path -Parent $run) -ine $scratch -or (Split-Path -Leaf $run) -cnotmatch '^cpu-0045-build-[0-9a-f]{32}$' -or
        @(Get-ChildItem -LiteralPath $run -Recurse -Force -Attributes ReparsePoint).Count) { throw 'Unexpected build cache tree; inspect manually.' }
    Remove-Item -LiteralPath $run -Recurse -Force
    if (Test-Path -LiteralPath $run) { throw 'Diagnostic build cache was not removed.' }
}
$result['scratchRemoved'] = $true
$result | ConvertTo-Json -Depth 6
