import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {resolveHwinfoInput,resolveHwinfoBaseline,withHwinfoFixtureOutput,monitorReportJson} from './hwinfo_fixture_output.mjs';
import {createFixtureCaseScratch} from '../boot_modes_fixture/harness.mjs';
import {monitorWorkspaceMsvc} from './monitor_workspace_msvc.mjs';
import {publicationParts} from './monitor_native_publication.mjs';

export const sha=x=>createHash('sha256').update(x).digest('hex');
const read=file=>fs.readFileSync(resolveHwinfoInput(file),'utf8').replaceAll('\r\n','\n');
export function publisherInputs(serializer){
 const root=process.cwd().replaceAll('\\','/');
 const args=process.argv.slice(2);
 const probe=args.includes('--probe'),projected=args.includes('--current-schema');
 const timing=process.argv[1].endsWith('monitor_top_string_timing_selftest.mjs');
 assert(args.every(a=>a==='--probe'||a==='--current-schema'||(timing&&a==='--verify-only'))&&new Set(args).size===args.length,'Unsupported top publisher arguments');
 const explicit=serializer?process.env.YMCC_TOP_SERIALIZER_OUT||process.env.YMCC_TOP_STRING_OUT:process.env.YMCC_TOP_STRING_OUT;
 const key=serializer?'text_serializer':'string_reuse';
 const baseline=resolveHwinfoBaseline('tools/fixtures/monitor_top_'+key+'_before_20261017.inc',serializer?
  '023faf1a4151c50de9ae95b98e0a83bdd4c6a42f4ab458b8f4620dc0ce82d3cc':'ce23a9b606b63f7951b4e0e0207ee9be899749f380c07677655fc142f4abe370');
 const candidate=probe?resolveHwinfoInput(process.env.YMCC_TOP_PROPOSED||path.join(explicit||'../../../Build/Tasks/YMCC-Steam-HUD-Probe/'+(serializer?'top-text-serializer':'top-string-reuse')+'-20261017','proposed-top.inc')):null;
 const main=read('native/main.cpp'),parts=publicationParts(main);
 const after=probe?read(candidate):parts.publisher,before=read(baseline),state=parts.structure;
 const template=read('tools/monitor_top_string_reuse_selftest.cpp');
 const headers=['monitor_hw_text','monitor_memory_network','monitor_voltage','monitor_presented_target'].map(h=>'#include "__ROOT__/native/'+h+'.h"').join('\n');
 const generated=template.replace('__STRUCTURE__',()=>headers+'\n'+state).replace('__BEFORE__',()=>before)
  .replace('__AFTER__',()=>after).replaceAll('__ROOT__',()=>root);
 const pins={before:sha(before),after:sha(after),structure:sha(state),main:sha(main),test:sha(template),generated:sha(generated)};
 return {root,probe,projected,explicit,serializer,generated,pins};
}

export function runPublisher(input,kind,code,verify,flags=[],fault=false){
 const {explicit,pins,probe,projected}=input;
 return withHwinfoFixtureOutput(explicit,'top-string',out=>{
  const scratch=explicit?createFixtureCaseScratch(out):null;
  const cwd=scratch?.root??out;
  try{
   const {vc,env}=monitorWorkspaceMsvc(cwd);
   const deadline=performance.now()+60000;
   const stem=path.join(cwd,'publisher'),exe=stem+'.exe';
   fs.writeFileSync(stem+'.cpp',code,{flag:'wx'});
   function invoke(file,args,limit,expected=0){
    assert(limit>0,'Top publisher deadline');
    const run=spawnSync(file,args,{cwd,env,windowsHide:true,encoding:'utf8',timeout:limit,maxBuffer:4e6});
    assert.ifError(run.error);
    assert.equal(run.status,expected,((run.stdout||'')+(run.stderr||'')).slice(-3200));
    return run;
   }
   const debug=flags.includes('/Zi');
   invoke(vc,['/nologo','/std:c++20','/utf-8','/EHsc','/MT','/O2',...flags,...(projected?['/DYMCC_CURRENT_SCHEMA']:[]),
    '/I'+path.resolve('native'),stem+'.cpp','/Fo'+stem+'.obj','/Fe'+exe,...(debug?['/Fd'+stem+'-vc.pdb','/link','/DEBUG','/PDB:'+stem+'.pdb']:[])],Math.floor(deadline-performance.now()));
   const execute=(side,expected=0)=>{
    const receipt=path.join(cwd,(side||'result')+'.json');
    const run=invoke(exe,side?[side,receipt]:[receipt],fault?15000:Math.floor(deadline-performance.now()),expected);
    if(expected)return {run};
    assert(fs.statSync(resolveHwinfoInput(receipt)).size<=1024*1024);
    const value=JSON.parse(fs.readFileSync(receipt,'utf8'));
    assert.equal(value.ok,true);
    return {run,value};
   };
   const value=verify(execute);
   assert.equal(value.ok,true);
   assert.deepEqual(publisherInputs(input.serializer).pins,pins,'Top publisher input changed');
   Object.assign(value,{kind,proposedOnly:probe,currentSchema:projected,sourcePins:{...pins,...value.sourcePins,unit:sha(code)}});
   if(explicit)fs.writeFileSync(path.join(out,'RESULT.json'),monitorReportJson(value),{flag:'wx'});
   console.log(JSON.stringify(value));
   return value;
  }finally{scratch?.remove()}
 });
}

export function requirePublisher(input){
 const parentFile=process.env.YMCC_TOP_PARENT;
 if(!parentFile){
  assert(!process.argv.includes('--verify-only'),'Provide YMCC_TOP_PARENT for verification');
  // A fresh comparison retains the original prerequisite when no receipt exists.
  return runPublisher({...input,explicit:undefined},input.serializer?'text_serializer':'string_reuse',input.generated,execute=>execute().value);
 }
 const file=resolveHwinfoInput(parentFile);
 assert(fs.statSync(file).size<=1024*1024,'Oversized parent receipt');
 const parent=JSON.parse(fs.readFileSync(file,'utf8'));
 assert(parent.ok===true&&parent.proposedOnly===input.probe&&parent.currentSchema===input.projected&&
  parent.kind===(input.serializer?'text_serializer':'string_reuse'),'Wrong publisher receipt');
 for(const [key,value]of Object.entries(input.pins))assert.equal(parent.sourcePins[key],value,'Publisher changed: '+key);
 assert.equal(parent.sourcePins.unit,sha(input.generated));
 return parent;
}
export function robustCode({generated,root}){
const begin=generated.indexOf('int main(int argc,char**argv)');assert(begin>0);let prefix=generated.slice(0,begin);
const fail='static thread_local std::size_t failAfter=SIZE_MAX;\n';prefix=prefix.replace('void* operator new(std::size_t n){',fail+'void* operator new(std::size_t n){if(failAfter!=SIZE_MAX){if(failAfter==0){failAfter=SIZE_MAX;throw std::bad_alloc();}--failAfter;}');
const ns='namespace after {\n';assert.equal(prefix.split(ns).length,2);prefix=prefix.replace(ns,ns+'static thread_local std::size_t scratchCapacity=0,serializerBuilds=0;\n');
const release='if (text.capacity() > retainedLimit()) std::string{}.swap(text);';assert.equal(prefix.split(release).length,2);prefix=prefix.replace(release,release+' scratchCapacity=text.capacity();');
const commit='thousands = nextThousands; decimal = nextDecimal;';assert.equal(prefix.split(commit).length,2);prefix=prefix.replace(commit,commit+' ++serializerBuilds;');
const large='std::string result; result.swap(text); return result;';assert.equal(prefix.split(large).length,2);prefix=prefix.replace(large,'std::string result; result.swap(text); scratchCapacity=text.capacity(); return result;');
const returned='            return text;';assert.equal(prefix.split(returned).length,2);prefix=prefix.replace(returned,'            scratchCapacity=text.capacity(); return text;');
const tests=String.raw`
#include <clocale>
#include "__CONTRACT_HEADER__"
static_assert(ymcc::monitorsnapshot::topMaxBytes==16u*1024u,"review serialized scratch limit when snapshot budget changes");
#include <dbghelp.h>
#pragma comment(lib,"dbghelp.lib")
static void same(const Input& input,const json& c){const auto expected=expectedSchema(oldCall(input,c),input),actual=legacyCall(input,c);check(actual==expected,"complete bytes match dump() under exceptional input");check(after::scratchCapacity<=16384,"serialized scratch retention remains bounded");++comparisons;}
int main(int argc,char**argv){std::set_terminate([]{try{if(auto e=std::current_exception())std::rethrow_exception(e);}catch(const std::exception&e){std::cerr<<"TERMINATE "<<e.what()<<"\n";}catch(...){std::cerr<<"TERMINATE unknown\n";}void* frames[32]{};const auto n=CaptureStackBackTrace(0,32,frames,nullptr);const auto proc=GetCurrentProcess();SymInitialize(proc,nullptr,TRUE);for(unsigned k=0;k<n;++k){alignas(SYMBOL_INFO) char storage[sizeof(SYMBOL_INFO)+512]{};auto* symbol=reinterpret_cast<SYMBOL_INFO*>(storage);symbol->SizeOfStruct=sizeof(SYMBOL_INFO);symbol->MaxNameLen=511;DWORD64 offset=0;if(SymFromAddr(proc,reinterpret_cast<DWORD64>(frames[k]),&offset,symbol))std::cerr<<symbol->Name<<"+"<<offset<<"\n";}std::_Exit(88);});check(argc==2,"result path");json rows=json::array();Input input=seed();same(input,core(16));
// Every byte plus incomplete/overlong/surrogate sequences from device labels.
for(unsigned value=0;value<256;++value){input=seed();input.hw.gpuName.fill(0);input.hw.gpuName[0]='G';input.hw.gpuName[1]=char(value);input.hw.gpuName[2]='X';same(input,core(value%129));}
for(const std::string bad:std::vector<std::string>{"\xc0\xaf","\xed\xa0\x80","\xf0\x80\x80\x80","\xf4\x90\x80\x80","\xf0\x9f\x92","\xe2\x82","\xe4\xb8\xad\xe6\x96\x87","\xf0\x9f\x8e\xae"}){input=seed();input.hw.gpuName.fill(0);std::memcpy(input.hw.gpuName.data(),bad.data(),bad.size());same(input,core(16));}
// Oversized documents retain old complete output, never a truncated JSON.
for(std::size_t size:{0U,16U,128U,256U,1024U,4096U,12000U}){
 input=seed();json c=json::array();for(std::size_t n=0;n<size;++n)c.push_back(double(n)+.123456789);
 const auto expected=expectedSchema(oldCall(input,c),input),actual=legacyCall(input,c);check(actual==expected,"oversized payload bytes preserved");check(after::scratchCapacity<=16384,"oversized capacity released at return");if(actual.size()>16384)check(after::scratchCapacity==std::string{}.capacity(),"large output buffer transferred to owned result");rows.push_back({{"coreSlots",size},{"outputBytes",actual.size()},{"retainedCapacity",after::scratchCapacity}});same(input,core(16));
}
std::cerr<<"PHASE byte/oversize passed\n";
// Legacy structured inputs keep the original recursive array behavior.
for(const json structured:std::vector<json>{json::array({json{{"slot",1}},json::array({1,2}),"legacy",nullptr}),json::array({json::array({json{{"nested",true}}})})}){
 same(seed(),structured);same(seed(),core(16));same(seed(),structured);same(seed(),json(nullptr));
}
// Cached characters match dump() across supported Windows numeric locales.
const auto* current=std::setlocale(LC_NUMERIC,nullptr);const std::string saved=current?current:"C";json locales=json::array();std::size_t supported=0;
for(const auto* name:{"C","German_Germany.1252","French_France.1252","Chinese_China.936","C"}){
 std::cerr<<"LOCALE "<<name<<"\n";const auto* selected=std::setlocale(LC_NUMERIC,name);if(!selected){locales.push_back({{"requested",name},{"supported",false}});continue;}++supported;input=seed();input.hw.gpuPowerW=123.456789;input.file.readMBps=12.345;input.file.writeMBps=.125;same(input,core(128));const auto* info=std::localeconv();locales.push_back({{"requested",name},{"supported",true},{"decimal",int(static_cast<unsigned char>(*info->decimal_point))},{"serializerBuilds",after::serializerBuilds}});
}
check(std::setlocale(LC_NUMERIC,saved.c_str())!=nullptr,"restore original numeric locale");check(supported>=3,"numeric locale branches actually executed");check(after::serializerBuilds>=3,"serializer rebuild occurs across locale characters");same(seed(),core(16));
std::cerr<<"PHASE locale passed\n";
// Fail the nth actual new() while building/serializing, then repair next input.
std::size_t faults=0,successes=0;for(bool owned:{false,true})for(std::size_t index=0;index<22;++index){
 same(seed(),core(16));input=seed();input.ts+=index;input.coreTs=input.ts;json large=json::array();for(unsigned n=0;n<12000;++n)large.push_back(double(n)+.123456789);
 const auto expected=expectedSchema(oldCall(input,large),input);std::cerr<<"FAIL-SCHEDULE "<<index<<"\n";failAfter=index;try{const auto result=owned?newCall(input,large,&large):legacyCall(input,large);failAfter=SIZE_MAX;check(result==expected,"successful fault-injection call still has complete output");++successes;std::cerr<<"CALL succeeded\n";}catch(const std::bad_alloc&){failAfter=SIZE_MAX;++faults;std::cerr<<"CALL caught bad_alloc\n";}
 check(after::scratchCapacity<=16384,"failure does not pin oversize serialized capacity");std::cerr<<"RECOVER begin\n";auto recovered=seed();recovered.healthy=index%2;recovered.hw.gpuSelectedPresent=index%3;same(recovered,core(index%129));std::cerr<<"RECOVER end\n";
}
check(faults>2&&successes>0,"fault and successful paths both execute");
json result={{"ok",true},{"checks",checks},{"completeExceptionalComparisons",comparisons},{"faults",faults},{"successfulFaultSchedules",successes},{"supportedLocaleCases",supported},{"serializerBuilds",after::serializerBuilds},{"locales",locales},{"oversizeCases",rows},{"hardwareReads",false},{"wholeProcessCpuMeasured",false},{"scope","Actual before/candidate publisher and existing Input builder. Only failure/capacity counters injected; no installed app or hardware. Size cap covers serialized scratch, not pre-existing topJson storage."}};std::ofstream(argv[1])<<result.dump(2);std::cout<<"ROBUSTNESS PASS "<<checks<<" checks / "<<comparisons<<" exceptional comparisons / "<<faults<<" allocation faults\n";
}
`;

return prefix+tests.replaceAll('__CONTRACT_HEADER__',root+'/native/monitor_snapshot_contract.h');
}
