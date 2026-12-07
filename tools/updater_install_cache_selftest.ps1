param([Parameter(Mandatory)][string]$OutputRoot,
      [string]$ProductSourceRoot=(Split-Path -Parent $PSScriptRoot))
$ErrorActionPreference='Stop'
$root=[IO.DirectoryInfo]::new([IO.Path]::GetFullPath($OutputRoot))
if (!$root.Exists) { throw 'TEST_ROOT_MUST_EXIST' }
for ($p=$root; $p; $p=$p.Parent) {
    if ($p.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'TEST_ROOT_IS_REPARSE_POINT' }
}
$run=Join-Path $root.FullName ('install-cache-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $run | Out-Null
Write-Output $run
$main=[IO.File]::ReadAllText((Join-Path $ProductSourceRoot 'native/main.cpp'))
function Slice([string]$Start,[string]$End) {
    $a=$main.LastIndexOf($Start,[StringComparison]::Ordinal)
    if ($a -lt 0) { throw "MISSING_BOUNDARY $Start" }
    $b=$main.IndexOf($End,$a+1,[StringComparison]::Ordinal)
    if ($b -le $a) { throw "MISSING_BOUNDARY $End" }
    $main.Substring($a,$b-$a)
}
$fixture=@'
#include <windows.h>
#include <wincrypt.h>
#include <cstdlib>
#include <filesystem>
#include <functional>
#include <iostream>
#include <memory>
#include <stdexcept>
#include <string>
namespace fspath=std::filesystem;
static std::wstring app_data_dir(){return fspath::current_path().wstring();}
namespace ymcc::updateconfig { static std::wstring suffix(){return L"test";} }
//__SHA__
static int injected=0;
static bool replaceBlocked=false;
static const fspath::path zipPath=L"update/package.zip";
static bool validateZipArchiveEntries(const std::wstring&){
    if(injected==1)return false;
    replaceBlocked=!MoveFileExW(L"update/incoming.zip",zipPath.c_str(),MOVEFILE_REPLACE_EXISTING);
    return std::system("C:\\Windows\\System32\\tar.exe -tf update\\package.zip > NUL")==0;
}
static bool unzipTar(const std::wstring&,const std::wstring& dest){
    fspath::create_directory(dest);
    return injected!=2 && std::system("C:\\Windows\\System32\\tar.exe -xf update\\package.zip -C update\\staging-test")==0;
}
static bool updatePackageLayoutIsSafe(const std::wstring&){return injected!=3;}
static std::string readPackagedUpdateVersion(const std::wstring&){if(injected==4)throw std::runtime_error("fixture version read");return injected==5?"0.0.45":"0.0.46";}
static void stage(const std::string& sha){
    const std::string version="0.0.46";
    auto failInstall=[](const std::string& error,const std::string&){throw std::runtime_error(error);};
//__ADMISSION__
}
static std::string attempt(const std::string& sha){try{stage(sha);return {};}catch(const std::exception& e){return e.what();}}
int main(){
    const auto original=sha256File(zipPath.wstring());
    const std::string mismatch(64,'0');
    if(!isStrictUpdateSha256(original)||original==mismatch)return 2;
    int failures=0;
    auto check=[&](const char* name,bool ok){std::cout<<(ok?"PASS ":"FAIL ")<<name<<'\n';failures+=!ok;};
    const HANDLE held=CreateFileW(zipPath.c_str(),DELETE,FILE_SHARE_DELETE,nullptr,OPEN_EXISTING,0,nullptr);
    if(held==INVALID_HANDLE_VALUE)return 3;
    const auto busy=attempt(original);
    CloseHandle(held);
    check("sharing denial is not a checksum mismatch",busy.find("UPDATE_PACKAGE_UNREADABLE:")==0);
    check("sharing denial preserves verified bytes",sha256File(zipPath.wstring())==original);
    auto restore=[&]{if(!fspath::exists(zipPath))fspath::copy_file(L"reference.zip",zipPath);};
    restore();
    check("wrong SHA never stages",attempt(mismatch)=="Update package checksum mismatch before installation"&&!fspath::exists(L"update/staging-test"));
    check("mismatched cache is left for downloader replacement",sha256File(zipPath.wstring())==original);
    const char* errors[]={"Update package archive entries are unsafe","Failed to extract update package",
        "Update package contains an unsafe or unexpected layout","fixture version read","Update package version does not match requested version"};
    for(injected=1;injected<=5;++injected){
        restore();
        const auto error=attempt(original);
        check(errors[injected-1],error==errors[injected-1]&&sha256File(zipPath.wstring())==original&&!fspath::exists(L"update/staging-test"));
    }
    injected=0;
    restore();
    fspath::copy_file(L"reference.zip",L"update/incoming.zip");
    check("real tar reads and extracts after contention clears",attempt(original).empty()&&fspath::exists(L"update/staging-test/probe.txt"));
    check("same-name replacement denied during validation",replaceBlocked);
    std::error_code ec;
    fspath::rename(zipPath,L"update/finished.zip",ec);
    check("install staging releases the read handle",!ec);
    check("missing cache still signals download",attempt(original)=="No update package downloaded");
    fspath::create_directory(zipPath);
    check("wrong-type cache is eligible for downloader repair",attempt(original)=="No update package downloaded"&&fspath::is_directory(zipPath));
    return failures?1:0;
}
'@
$fixture=$fixture.Replace('//__SHA__',(Slice 'static std::string sha256FileCancellable(' 'struct StrictUpdateVersion')+(Slice 'static bool isStrictUpdateSha256(' 'static std::string readPackagedUpdateVersion('))
$fixture=$fixture.Replace('//__ADMISSION__',(Slice '        auto zip = app_data_dir() + L"\\update\\package.zip";' '        wchar_t exePath[MAX_PATH]; GetModuleFileNameW(nullptr, exePath, MAX_PATH);'))
[IO.File]::WriteAllText((Join-Path $run 'fixture.cpp'),$fixture)
$vcvars='C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat'
if (!(Test-Path -LiteralPath $vcvars -PathType Leaf)) { throw 'MSVC_TOOLCHAIN_UNAVAILABLE' }
Push-Location -LiteralPath $run
try {
    New-Item -ItemType Directory -Path 'update' | Out-Null
    [IO.File]::WriteAllText((Join-Path $run 'probe.txt'),'YMCC fixture')
    Compress-Archive -LiteralPath 'probe.txt' -DestinationPath 'reference.zip'
    Copy-Item -LiteralPath 'reference.zip' -Destination 'update/package.zip'
    cmd.exe /d /c ('call "'+$vcvars+'" >nul && cl.exe /nologo /std:c++20 /EHsc /utf-8 fixture.cpp /link advapi32.lib user32.lib')
    if ($LASTEXITCODE) { throw 'FIXTURE_COMPILE_FAILED' }
    & .\fixture.exe
    if ($LASTEXITCODE) { throw 'FIXTURE_ASSERTION_FAILED' }
} finally { Pop-Location }
