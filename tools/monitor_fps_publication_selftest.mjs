// Extract production code so publication tests cannot accidentally prove a mock.
import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';
const root=path.resolve(import.meta.dirname,'..'),workspace=fs.realpathSync(path.resolve(root,'../../..'));
const temp=path.join(workspace,'Temp'),requested=process.env.YMCC_FPS_AUDIT_OUT;
if(!requested)throw Error('Set YMCC_FPS_AUDIT_OUT to a new empty directory under workspace Temp');
const out=fs.realpathSync(path.resolve(requested)),relative=path.relative(temp,out);
if(!relative||path.isAbsolute(relative)||relative.split(path.sep)[0]==='..'||fs.readdirSync(out).length)
    throw Error('FPS publisher fixture requires an empty output directory under workspace Temp');
const sourceFile=path.join(root,'native/main.cpp'),s=fs.readFileSync(sourceFile,'utf8');
function definition(anchor,closing){
    const first=s.indexOf(anchor),last=s.indexOf(closing,first);
    if(first<0||last<first||s.indexOf(anchor,first+anchor.length)!==-1)throw Error('Missing or ambiguous definition: '+anchor);
    return s.slice(first,last+closing.length);
}
const structure=definition('struct NativeMonitorHw {','\n};');
const constructor=definition('static std::string nativeMonitorTopPayloadText(','\n}');
if(!/return topTextBuffer\.encode\(topJson\);\s*\}$/.test(constructor))throw Error('Unexpected publisher end');
const r=root.replaceAll('\\','/');
const tests=`
int main(int argc,char** argv) {
    assert(argc==2); NativeMonitorHw hw; json cases=json::array();
    auto check=[&](const char* name,ymcc::monitorrtss::Limit cap,const char* expected){
        auto top=json::parse(nativeMonitorTopPayloadText(hw,true,false,-1,-1,0,0,false,json::array(),0,{},0,0,{},cap));
        const bool known=std::string(expected)!="—";
        assert(top["fpsLimitValid"]==known);assert(top["fpsLimitTs"]==(known?1700000000000LL:0));
        assert(top["fpsLimitSource"]==(known?"rtss-global":"unavailable"));
        if(!known)assert(top["fpsLimit"].is_null());else assert(top["fpsLimit"].is_number());
        cases.push_back({{"name",name},{"top",top},{"expected",expected}});
    };
    check("integral",{true,120,1700000000000LL},"120");check("explicit-unlimited",{true,0,1700000000000LL},"不限");
    check("fractional",{true,59.94,1700000000000LL},"59.94");check("missing",{},"—");
    check("invalid-zero",{false,0,1700000000000LL},"—");check("missing-time",{true,120,0},"—");
    check("negative",{true,-1,1700000000000LL},"—");check("overflow",{true,1000001,1700000000000LL},"—");
    check("NaN",{true,std::numeric_limits<double>::quiet_NaN(),1700000000000LL},"—");
    check("tiny-nonzero-not-unlimited",{true,0.000001,1700000000000LL},"0.000001");
    std::ofstream(argv[1])<<cases.dump();std::cout<<"Actual native FPS-cap publication PASS: "<<cases.size()<<" fixtures\\n";
}`;
const header=`#include <cassert>\n#include <fstream>\n#include <iostream>\n#include <limits>\n#include "${r}/deps/json/json.hpp"\n#include "${r}/native/monitor_battery_energy.h"\n#include "${r}/native/monitor_rtss_global.h"\n#include "${r}/native/monitor_voltage.h"\n#include "${r}/native/monitor_fan_receipt.h"\n#include "${r}/native/monitor_memory_network.h"\n#include "${r}/native/monitor_filesystem_rates.h"\n#include "${r}/native/monitor_hw_text.h"\nusing json=nlohmann::json;\n`;
const publisherDependencies=`#include "${r}/native/monitor_gpu_selection.h"\n#include "${r}/native/monitor_freshness.h"\n`;
const write=(name,text)=>fs.writeFileSync(path.join(out,name),text,{flag:'wx'});
write('native-fps-publisher.cpp',header+publisherDependencies+structure+'\n'+constructor+tests);
write('FPS-PUBLISHER-PIN.json',JSON.stringify({file:sourceFile,constructorSha256:crypto.createHash('sha256').update(constructor).digest('hex'),scope:'Extracted unchanged real production constructor; synthetic arguments'},null,2));
write('build-fps-tests.cmd',`@echo off\r\ncd /d "%~dp0" || exit /b 1\r\nif exist "native-fps-payloads.json" exit /b 1\r\nif exist "rtss-global-fixture" exit /b 1\r\ncall "C:\\Program Files (x86)\\Microsoft Visual Studio\\2022\\BuildTools\\VC\\Auxiliary\\Build\\vcvars64.bat" >nul\r\nif errorlevel 1 exit /b 1\r\ncl /nologo /std:c++20 /utf-8 /EHsc /W4 /DUNICODE /D_UNICODE "${r}/tools/monitor_rtss_global_selftest.cpp" /Fo"reader-test.obj" /Fe"reader-selftest.exe"\r\nif errorlevel 1 exit /b 1\r\nreader-selftest.exe "rtss-global-fixture"\r\nif errorlevel 1 exit /b 1\r\ncl /nologo /std:c++20 /utf-8 /EHsc /W4 /DUNICODE /D_UNICODE "native-fps-publisher.cpp" /Fo"publisher-test.obj" /Fe"fps-publisher-selftest.exe"\r\nif errorlevel 1 exit /b 1\r\nfps-publisher-selftest.exe "native-fps-payloads.json"\r\nexit /b %errorlevel%\r\n`);
console.log('Actual native FPS publisher fixture generated.');
