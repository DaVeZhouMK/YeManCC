// Extract production code so publication tests cannot accidentally prove a mock.
import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';
import {pinMonitorBuild} from './fixtures/baseline_build_storage.mjs';
import assert from 'node:assert/strict';
import {trackChild} from './fixtures/monitor_native_publication.mjs';
import {fileURLToPath} from 'node:url';
import {monitorWorkspaceMsvc} from './fixtures/monitor_workspace_msvc.mjs';
import {withHwinfoFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';
import {fixtureOutputDirectory} from './boot_modes_fixture/harness.mjs';

const root=path.resolve(import.meta.dirname,'..');
export function publishFpsFixtures(directory,tracker=trackChild()){
const out=fixtureOutputDirectory(directory);
assert.deepEqual(fs.readdirSync(out),[],'Empty output directory required');
const sourceFile=path.join(root,'native/main.cpp'),s=fs.readFileSync(sourceFile,'utf8');
function definition(anchor,closing){
    const first=s.indexOf(anchor),last=s.indexOf(closing,first);
    if(first<0||last<first||s.indexOf(anchor,first+anchor.length)!==-1)throw Error('Missing or ambiguous definition: '+anchor);
    return s.slice(first,last+closing.length);
}
const structure=definition('struct NativeMonitorHw {','\n};');
const constructor=definition('static std::string nativeMonitorTopPayloadText(','\n}');
if(!/return topTextBuffer\.encode\(topJson, publishText\);\s*\}$/.test(constructor))throw Error('Unexpected publisher end');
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
const header=`#define NOMINMAX\n#include <windows.h>\n#include <cassert>\n#include <fstream>\n#include <iostream>\n#include <limits>\n#include "${r}/deps/json/json.hpp"\n#include "${r}/native/monitor_battery_energy.h"\n#include "${r}/native/monitor_rtss_global.h"\n#include "${r}/native/monitor_voltage.h"\n#include "${r}/native/monitor_fan_receipt.h"\n#include "${r}/native/monitor_memory_network.h"\n#include "${r}/native/monitor_filesystem_rates.h"\n#include "${r}/native/monitor_hw_text.h"\nusing json=nlohmann::json;\n`;
const publisherDependencies=`#include "${r}/native/monitor_presented_target.h"\n#include "${r}/native/monitor_game_rates.h"\n#include "${r}/native/monitor_gpu_selection.h"\n#include "${r}/native/monitor_freshness.h"\n`;
const write=(name,text)=>fs.writeFileSync(path.join(out,name),text,{flag:'wx'});
write('native-fps-publisher.cpp',header+publisherDependencies+structure+'\n'+constructor+tests);
write('FPS-PUBLISHER-PIN.json',JSON.stringify({file:sourceFile,constructorSha256:crypto.createHash('sha256').update(constructor).digest('hex'),scope:'Extracted unchanged real production constructor; synthetic arguments'},null,2));
const {vc,env}=monitorWorkspaceMsvc(out);
const invoke=(cmd,args)=>{
 const child=tracker.run(cmd,args,{cwd:out,env,encoding:'utf8',maxBuffer:2e6,windowsHide:true,timeout:45000});
 assert.ifError(child.error);
 if(child.status!==0)throw Error((child.stdout+child.stderr).slice(-2400));
 return child.stdout;
};
for(const [name,cpp,output] of [
 ['reader',path.join(root,'tools/monitor_rtss_global_selftest.cpp'),'rtss-global-fixture'],
 ['publisher',path.join(out,'native-fps-publisher.cpp'),'native-fps-payloads.json']
]){
 const obj=path.join(out,name+'.obj'),exe=path.join(out,name+'.exe');
 invoke(vc,['/nologo','/std:c++20','/EHsc','/utf-8','/W4','/DUNICODE','/D_UNICODE','/I'+path.join(root,'native'),'/I'+path.join(root,'deps/json'),cpp,'/Fo'+obj,'/Fe'+exe]);
 const linked=pinMonitorBuild(out,name);
 linked.releaseObject();
 console.log(invoke(exe,[path.join(out,output)]).trim());
 linked.retire(false);
}
assert.equal(fs.readFileSync(sourceFile,'utf8'),s,'Production source changed during replay');
const receipt=path.join(out,'native-fps-payloads.json');
assert.equal(JSON.parse(fs.readFileSync(receipt,'utf8')).length,10);
return receipt;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const tracker=trackChild();
 await withHwinfoFixtureOutput(process.env.YMCC_FPS_AUDIT_OUT,'fps-publisher',
   dir=>publishFpsFixtures(dir,tracker),{retainScratch:tracker.pending});
}
