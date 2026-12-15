// Compare the actual sole native parser and actual PowerShell health probe.
// Isolated headers and bounded mappings only; no live HWiNFO or CPU benchmark.
import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';
import { withHwinfoFixtureOutput } from './fixtures/hwinfo_fixture_output.mjs';
const root=process.cwd().replaceAll('\\','/');
const explicit=process.env.YMCC_HWINFO_HEADER_OUT;
if (explicit) {
    assert.ok(!explicit.includes('%'), 'Percent expansion is not allowed in the fixture build path');
    assert.ok(!fs.existsSync(path.resolve(explicit)), 'Explicit header fixture output must be a new directory');
}
withHwinfoFixtureOutput(explicit, 'header-parity', (out, childEnv) => {
const safeEnv={...childEnv, NODE_DISABLE_COMPILE_CACHE:'1'};
for (const name of ['CL','_CL_','LINK','_LINK_','LIBPATH','VSCMD_DEBUG','PSModulePath','NODE_OPTIONS','NODE_PATH','NODE_V8_COVERAGE','NODE_COMPILE_CACHE','NODE_REDIRECT_WARNINGS']) delete safeEnv[name];
fs.mkdirSync(out+'/parser');
fs.copyFileSync('tools/fixtures/hwinfo_header_budget_cases.json',out+'/HEADER-CASES.json');
const gen=spawnSync(process.execPath,['tools/monitor_memory_publication_selftest.mjs'],{cwd:root,env:{...safeEnv,YMCC_MONITOR_MEMORY_OUT:out+'/parser'},windowsHide:true,encoding:'utf8'});assert.equal(gen.status,0,gen.stdout+gen.stderr);
let code=fs.readFileSync(out+'/parser/memory-publication.cpp','utf8');code=code.slice(0,code.indexOf('static std::string nativeMonitorTopPayloadText('));const copy='memcpy(parseScratch.data(), view + before.readingOffset, copyBytes);';if(!code.includes(copy))throw Error('Source copy anchor missing');code=code.replace(copy,copy+'++rowCopyCalls;rowCopyBytes+=copyBytes;');code='#include <iterator>\nstatic std::size_t rowCopyCalls=0,rowCopyBytes=0;\n'+code;
code+=String.raw`
template<class T>void write(std::vector<BYTE>&b,std::size_t at,T v){if(at+sizeof(v)>b.size())throw std::runtime_error("fixture write exceeds mapping");std::memcpy(b.data()+at,&v,sizeof(v));}
int main(int argc,char**argv){try{if(argc!=3)return 2;std::ifstream in(argv[1]);json cases;in>>cases;json results=json::array();for(const auto&c:cases){const auto capacity=c["capacity"].get<std::size_t>();if(capacity>34ULL*1024*1024)throw std::runtime_error("fixture capacity bound");std::vector<BYTE>b(capacity);write(b,0,std::uint32_t{0x53695748});write(b,4,c["version"].get<std::uint32_t>());write(b,8,std::uint32_t{1});write(b,12,std::uint64_t{1700000000});for(const auto&v:std::vector<std::pair<const char*,std::size_t>>{{"sensorOffset",20},{"sensorSize",24},{"sensorCount",28},{"readingOffset",32},{"readingSize",36},{"readingCount",40}})write(b,v.second,c[v.first].get<std::uint32_t>());if(c["sensorOffset"].get<unsigned>()>=48)write(b,44,std::uint32_t{3000});
 const auto offset=c["readingOffset"].get<std::size_t>();if(offset+316<=b.size()){const char*n="CPU Package Power";std::memcpy(b.data()+offset+12,n,std::strlen(n));b[offset+268]='W';write(b,offset+284,42.0);}NativeMonitorHw hw;bool unstable=false;rowCopyCalls=rowCopyBytes=0;const bool accepted=monitorParseHWiNFOView(b.data(),b.size(),hw,unstable);if(accepted!=c["expected"].get<bool>())throw std::runtime_error("Unexpected production native verdict: "+c["name"].get<std::string>());results.push_back({{"name",c["name"]},{"accepted",accepted},{"unstable",unstable},{"rowCopyCalls",rowCopyCalls},{"rowCopyBytes",rowCopyBytes},{"cpuPowerValid",hw.cpuPowerValid},{"cpuPower",hw.packagePower}});
 }std::ofstream(argv[2])<<results.dump(2);std::cout<<"Native parser bounds: "<<results.size()<<"\n";return 0;}catch(const std::exception&e){std::cerr<<e.what()<<"\n";return 1;}}
`;
fs.writeFileSync(out+'/native-budget.cpp',code);
const batch='@echo off\r\ncall "C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat" >nul\r\nif errorlevel 1 exit /b %ERRORLEVEL%\r\ncl /nologo /std:c++20 /utf-8 /EHsc /O2 "'+out+'/native-budget.cpp" /Fo"'+out+'/native-budget.obj" /Fe"'+out+'/native-budget.exe"\r\nif errorlevel 1 exit /b %ERRORLEVEL%\r\n"'+out+'/native-budget.exe" "'+out+'/HEADER-CASES.json" "'+out+'/NATIVE-HEADER-RESULT.json"\r\nexit /b %ERRORLEVEL%\r\n';fs.writeFileSync(out+'/native-budget.bat',batch.replaceAll('\\r\\n','\r\n'));

const build=spawnSync(process.env.ComSpec||'cmd.exe',['/d','/s','/c','""'+out+'/native-budget.bat""'],{cwd:out,env:safeEnv,windowsHide:true,windowsVerbatimArguments:true,encoding:'utf8',timeout:45000,maxBuffer:4e6});fs.writeFileSync(out+'/NATIVE-HEADER.log',(build.stdout||'')+(build.stderr||''));assert.equal(build.status,0,build.stdout+build.stderr);
const original=root+'/tools/fixtures/hwinfo_header_probe_before_20261016.ps1',current=root+'/PowerControl/YeManHWiNFO.ps1';
const helperResults={};for(const side of ['before','after']){const helper=side==='before'?original:current,helperOut=out+'/'+side+'-helper',result=helperOut+'/HELPER-RESULT.json';const run=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',root+'/tools/hwinfo_header_budget_selftest.ps1','-RecoveryScript',helper,'-CasesPath',out+'/HEADER-CASES.json','-OutputDirectory',helperOut],{cwd:root,env:safeEnv,windowsHide:true,encoding:'utf8',timeout:45000,maxBuffer:4e6});fs.writeFileSync(out+'/'+side+'-HELPER.log',(run.stdout||'')+(run.stderr||''));assert.equal(run.status,side==='before'?1:0,run.stdout+run.stderr);assert.ok(fs.existsSync(result),side+' probe did not write a receipt: '+run.stdout+run.stderr);helperResults[side]=JSON.parse(fs.readFileSync(result,'utf8').replace(/^\uFEFF/,''));}
const digest=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const native=JSON.parse(fs.readFileSync(out+'/NATIVE-HEADER-RESULT.json','utf8'));assert.equal(native.length,16);
assert.deepEqual(helperResults.before.mismatches.map(x=>x.name), ['zero-sensor-offset','short-sensor-offset','sensor-offset-out-of-view','reading-size-over-upper-bound','over-32MiB-rows']);
assert.equal(helperResults.after.mismatches.length,0);
for(const side of ['before','after']){
    assert.equal(helperResults[side].cases.length,native.length);
    assert.equal(helperResults[side].helperSha256.toLowerCase(),digest(fs.readFileSync(side==='before'?original:current)));
    assert.equal(helperResults[side].casesSha256.toLowerCase(),digest(fs.readFileSync(out+'/HEADER-CASES.json')));
}
assert.deepEqual(fs.readFileSync(out+'/HEADER-CASES.json'),fs.readFileSync('tools/fixtures/hwinfo_header_budget_cases.json'));
for(const row of native){const helper=helperResults.after.cases.find(x=>x.name===row.name);assert(helper);assert.equal(row.accepted,helper.accepted,row.name);if(!row.accepted){assert.equal(row.rowCopyCalls,0,row.name);assert.equal(row.rowCopyBytes,0,row.name)}else{assert.equal(row.cpuPowerValid,true,row.name);assert.equal(row.cpuPower,42,row.name);}}
const sha=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');const source=fs.readFileSync('native/main.cpp','utf8'),start=source.indexOf('static bool monitorParseHWiNFOView('),end=source.indexOf('static bool monitorReadHWiNFO(',start);
const compiledParser=source.slice(start,end).replace('memcpy(parseScratch.data(), view + before.readingOffset, copyBytes);','memcpy(parseScratch.data(), view + before.readingOffset, copyBytes);++rowCopyCalls;rowCopyBytes+=copyBytes;');assert(fs.readFileSync(out+'/native-budget.cpp','utf8').includes(compiledParser),'Actual compiled parser no longer matches current source');
const retiredObjects = [];
if (explicit) {
    const objectPath = path.join(out, 'native-budget.obj');
    const object = fs.lstatSync(objectPath);
    assert(object.isFile() && object.nlink === 1 &&
        path.relative(objectPath, fs.realpathSync.native(objectPath)) === '', 'Unexpected native build object');
    retiredObjects.push({ name: 'native-budget.obj', bytes: object.size, sha256: sha(objectPath) });
    const currentObject = fs.lstatSync(objectPath);
    assert.equal(currentObject.ino, object.ino, 'Native build object was replaced');
    assert.equal(currentObject.ctimeMs, object.ctimeMs, 'Native build object changed');
    fs.unlinkSync(objectPath);
    assert(!fs.existsSync(objectPath), 'Native build object remains');
}
const result={ok:true,retiredObjects,compiledParserMatchesCurrentSource:true,cases:native.length,baselineMismatchNames:helperResults.before.mismatches.map(x=>x.name),currentMismatches:helperResults.after.mismatches.length,native,sourcePins:{nativeParser:crypto.createHash('sha256').update(source.slice(start,end)).digest('hex'),currentHelper:sha(current),frozenProbe:sha(original),caseFixture:sha('tools/fixtures/hwinfo_header_budget_cases.json')},actualNativeParserAndHelperProbe:true,realNamedMappings:true,realHwinfoHardwareOrRegistryChanged:false,cpuTimingOrPercentageMeasured:false};fs.writeFileSync(out+'/HEADER-PARITY-RESULT.json',JSON.stringify(result,null,2));console.log(JSON.stringify({ok:true,cases:result.cases,baselineMismatchNames:result.baselineMismatchNames,currentMismatches:0,validNativeCases:native.filter(x=>x.accepted).length,rejectedBeforeRowCopy:native.filter(x=>!x.accepted&&x.rowCopyCalls===0).length},null,2));
});
