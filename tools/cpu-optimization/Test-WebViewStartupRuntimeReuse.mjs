import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [scratch, mode, ...extra] = process.argv.slice(2);
assert.ok(scratch && (!mode || mode === '--measure-loader') && !extra.length,
  'Usage: node Test-WebViewStartupRuntimeReuse.mjs <existing-scratch-directory> [--measure-loader]');
const root = path.resolve(import.meta.dirname, '../..');
const source = fs.readFileSync(path.join(root, 'native/main.cpp'), 'utf8');
const declaration = source.match(/^static void logWebViewEnvironmentVersion\([^;]+;/m)?.[0];
assert.ok(declaration);
const definition = source.match(/^static void logWebViewEnvironmentVersion\([^;{]+\)\s*\{[\s\S]*?^}/m)?.[0];
assert.ok(definition);
const init = source.match(/^static void init_webview\([^;{]+\)\s*\{[\s\S]*?^}/m)?.[0];
assert.ok(init);
const persisted = source.match(/^static WebViewGpuMode persistedWebViewGpuMode\([^;{]+\{[\s\S]*?^}/m)?.[0];
const startupProbe = init.match(/const auto configuredGpuMode[\s\S]*?if \(!runtimeQueried\) observedRuntime = available_webview_runtime_version\(\);/)?.[0];
assert.ok(persisted && startupProbe);
assert.match(init, /\[generation, startupRuntime = std::move\(observedRuntime\)\]/);
assert.match(init, /g_env = env2;\s*[^\n]+\n\s*logWebViewEnvironmentVersion\(g_env.Get\(\), generation\);/);
assert.match(init, /g_env = env;\s*[^\n]+\n\s*logWebViewEnvironmentVersion\(g_env.Get\(\), generation, startupRuntime\);/);

function run(exe, args, options = {}) {
  const result = spawnSync(exe, args, { windowsHide: true, encoding: 'utf8', timeout: 60000, ...options });
  assert.equal(result.status, 0, `${exe}: ${result.error ?? ''}\n${result.stdout ?? ''}${result.stderr ?? ''}`);
  return result.stdout.trim();
}

const programs = process.env['ProgramFiles(x86)'];
const vswhere = path.join(programs, 'Microsoft Visual Studio/Installer/vswhere.exe');
const cl = run(vswhere, ['-latest', '-products', '*', '-find', 'VC/Tools/MSVC/**/bin/Hostx64/x64/cl.exe']).split(/\r?\n/, 1)[0];
assert.ok(fs.existsSync(cl), 'x64 MSVC is required');
const vc = path.resolve(path.dirname(cl), '../../..');
const sdk = path.join(programs, 'Windows Kits/10');
const version = fs.readdirSync(path.join(sdk, 'Include')).filter(v => /^\d+(?:\.\d+){3}$/.test(v))
  .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
  .find(v => ['Include/'+v+'/ucrt/crtdbg.h', 'Include/'+v+'/um/Windows.h', 'Lib/'+v+'/ucrt/x64/ucrt.lib', 'Lib/'+v+'/um/x64/kernel32.lib']
    .every(file => fs.existsSync(path.join(sdk, file))));
assert.ok(version, 'Windows SDK required');

const base = fs.realpathSync(scratch);
const volume = fs.statfsSync(base, { bigint: true });
assert.ok(volume.bavail * volume.bsize >= 3n * 1024n ** 3n, 'Scratch volume has less than 3 GiB free');
const dir = fs.mkdtempSync(path.join(base, 'cpu-webview-runtime-'));
let loaderMeasurement;
try {
  const env = { ...process.env, TEMP: dir, TMP: dir, CL: '', _CL_: '', LINK: '', _LINK_: '',
    INCLUDE: [path.join(vc, 'include'), ...['ucrt','shared','um','winrt'].map(x => path.join(sdk, 'Include', version, x)), path.join(root, 'deps/json')].join(';'),
    LIB: [path.join(vc, 'lib/x64'), ...['ucrt','um'].map(x => path.join(sdk, 'Lib', version, x, 'x64'))].join(';') };
  fs.writeFileSync(path.join(dir, 'fixture.cpp'), `#include "json.hpp"
#include <ctime>
using json=nlohmann::json;
using LPWSTR=wchar_t*;
struct ICoreWebView2Environment {
    wchar_t value[12]=L"loaded";
    int hr=0,calls=0;
    int get_BrowserVersionString(LPWSTR* p){++calls;*p=hr?nullptr:value;return hr;}
};
static bool SUCCEEDED(int hr){return hr>=0;}
static void CoTaskMemFree(LPWSTR){}
static std::string W2U(LPWSTR s){std::string out;for(;*s;++s)out.push_back(static_cast<char>(*s));return out;}
static json entry;
static int probes=0;
static std::string fixtureRuntime="callback";
static std::string available_webview_runtime_version(){++probes;return fixtureRuntime;}
enum class WebViewGpuMode { Default, Software };
static WebViewGpuMode g_webviewGpuMode, configured=WebViewGpuMode::Default;
static auto configuredWebViewGpuMode(){return configured;}
static bool hasState=false;
struct GpuStatePath { std::wstring wstring() const{return L"gpu.json";} };
static auto webview_gpu_state_path(){return GpuStatePath{};}
static auto webview_data_dir(){return std::wstring{};}
static bool startupReadJsonFile(const std::wstring&,json& state){state={{"runtimeVersion","callback"}};return hasState;}
static bool webViewGpuStateValid(const json&){return true;}
static bool webViewBrowserFailureCooldown(const json&,int64_t){return false;}
${persisted}
static std::string initialProbe(){
    ${startupProbe}
    (void)dataDir;
    return observedRuntime;
}
static void appendWebViewDiagnostic(json j){entry=std::move(j);}
${declaration}
${definition}
int main(){
    ICoreWebView2Environment env;
    logWebViewEnvironmentVersion(&env,7,"init");
    if(probes || env.calls!=1 || entry["availableRuntime"]!="init" || entry["availableRuntimeSource"]!="environment-init" || entry["browserVersion"]!="loaded" || entry["generation"]!=7) return 1;
    logWebViewEnvironmentVersion(&env,8,"");
    if(probes!=1 || env.calls!=2 || entry["availableRuntime"]!="callback" || entry["availableRuntimeSource"]!="environment-callback" || entry["browserVersion"]!="loaded") return 2;
    env.hr=-1;
    logWebViewEnvironmentVersion(&env,9);
    if(probes!=2 || env.calls!=3 || entry["availableRuntime"]!="callback" || entry["availableRuntimeSource"]!="environment-callback" || entry["browserVersion"]!="") return 3;
    probes=0;
    if(initialProbe()!="callback"||probes!=1||g_webviewGpuMode!=WebViewGpuMode::Default) return 4;
    hasState=true;probes=0;
    if(initialProbe()!="callback"||probes!=1||g_webviewGpuMode!=WebViewGpuMode::Software) return 5;
    fixtureRuntime.clear();probes=0;
    const auto empty=initialProbe();
    if(!empty.empty()||probes!=1||g_webviewGpuMode!=WebViewGpuMode::Default) return 6;
    fixtureRuntime="callback";
    logWebViewEnvironmentVersion(&env,10,empty);
    if(probes!=2||entry["availableRuntime"]!="callback"||entry["availableRuntimeSource"]!="environment-callback") return 7;
    configured=WebViewGpuMode::Software;probes=0;
    if(initialProbe()!="callback"||probes!=1||g_webviewGpuMode!=WebViewGpuMode::Software) return 8;
}
`);
  const options = { cwd: dir, env };
  run(cl, ['/nologo', '/EHsc', '/std:c++20', '/W4', '/WX', 'fixture.cpp', '/Fe:fixture.exe', '/link', '/INCREMENTAL:NO'], options);
  run(path.join(dir, 'fixture.exe'), [], options);
  if (mode) {
    const probe = source.match(/^static std::string available_webview_runtime_version\(\) \{[\s\S]*?^}/m)?.[0];
    assert.ok(probe);
    fs.writeFileSync(path.join(dir, 'loader.cpp'), `#include <windows.h>
#include <WebView2.h>
#include <cstdio>
#include <string>
static std::string W2U(const wchar_t* p){
    const int size=WideCharToMultiByte(CP_UTF8,0,p,-1,nullptr,0,nullptr,nullptr);
    if(size<=1)return {};
    std::string result(static_cast<size_t>(size),'\\0');
    if(WideCharToMultiByte(CP_UTF8,0,p,-1,result.data(),size,nullptr,nullptr)!=size)return {};
    result.pop_back();return result;
}
${probe}
int main(int argc,char** argv){
    if(argc!=2||(argv[1][0]!='1'&&argv[1][0]!='2'))return 1;
    const bool repeat=argv[1][0]=='2';
    constexpr int batches=256;
    const HANDLE thread=GetCurrentThread();
    LARGE_INTEGER hz{},start{},end{};ULONG64 first=0,last=0;
    if(!QueryPerformanceFrequency(&hz)||!QueryThreadCycleTime(thread,&first)||!QueryPerformanceCounter(&start))return 2;
    std::string observed;
    for(int i=0;i<batches;++i){
        const auto initial=available_webview_runtime_version();
        if(initial.empty()||(!observed.empty()&&initial!=observed))return 3;
        if(repeat&&available_webview_runtime_version()!=initial)return 4;
        observed=initial;
    }
    if(!QueryPerformanceCounter(&end)||!QueryThreadCycleTime(thread,&last)||last<=first||end.QuadPart<=start.QuadPart)return 5;
    std::printf("%s %llu %.9f\\n",observed.c_str(),last-first,1000.0*static_cast<double>(end.QuadPart-start.QuadPart)/static_cast<double>(hz.QuadPart));
}
`);
    const sdkRoot = path.join(root, 'deps/webview2/build/native');
    run(cl, ['/nologo','/EHsc','/std:c++20','/W4','/WX','/MT','/O2',`/I${path.join(sdkRoot,'include')}`,
      'loader.cpp','/Fe:loader.exe','/link','/INCREMENTAL:NO',path.join(sdkRoot,'x64/WebView2LoaderStatic.lib'),
      'ole32.lib','oleaut32.lib','shlwapi.lib','version.lib','advapi32.lib','user32.lib','shell32.lib'], options);
    const exe = path.join(dir, 'loader.exe');
    const measure = lookups => {
      const [version, cycles, elapsedMs, ...extra] = run(exe, [String(lookups)], options).split(/\s+/);
      assert.match(version, /^\d+(?:\.\d+){3}$/);
      assert.ok(Number.isSafeInteger(Number(cycles)) && Number(cycles)>0 && Number(elapsedMs)>0 && !extra.length);
      return { version, cycles: Number(cycles), elapsedMs: Number(elapsedMs) };
    };
    const pairs = Array.from({length: 12}, (_, i) => {
      const order = i % 2 ? [1,2] : [2,1];
      const measured = Object.fromEntries(order.map(lookups => [lookups,measure(lookups)]));
      return { order, one: measured[1], two: measured[2] };
    });
    const versions = new Set(pairs.flatMap(p => [p.one.version,p.two.version]));
    assert.equal(versions.size,1,'Runtime changed during measurement');
    const summary = metric => {
      const ratios = pairs.map(p => p.one[metric]/p.two[metric]).sort((a,b) => a-b);
      return { medianOneOverTwo: (ratios[5]+ratios[6])/2, min: ratios[0], max: ratios.at(-1), wins: ratios.filter(r => r<1).length };
    };
    loaderMeasurement = { scope: 'repeated version lookup in standalone processes, no browser environment or product',
      runtime: [...versions][0], batchesPerProcess: 256, cycles: summary('cycles'), wallMs: summary('elapsedMs'), pairs };
  }
} finally {
  assert.equal(path.dirname(fs.realpathSync(dir)), base);
  for (const name of fs.readdirSync(dir)) {
    const file = path.join(dir, name);
    assert.ok(fs.lstatSync(file).isFile(), `Unexpected fixture output: ${file}`);
    fs.unlinkSync(file);
  }
  fs.rmdirSync(dir);
}
console.log(JSON.stringify({ nativeCases: 8, scope: 'extracted startup probe, GPU state reader and version logger with counted SDK ports', scratchRemoved: !fs.existsSync(dir), loaderMeasurement }));
