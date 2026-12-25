// Actual folded view versus the frozen view, including unterminated bounded
// bytes, embedded zeros, non-ASCII bytes, large offsets and lvalue mutation.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {trackChild} from './fixtures/monitor_native_publication.mjs';import crypto from 'node:crypto';
import {withHwinfoFixtureOutput,retireMonitorScratch,withFinalCheck,monitorReportJson,resolveHwinfoInput} from './fixtures/hwinfo_fixture_output.mjs';
import {monitorWorkspaceMsvc} from './fixtures/monitor_workspace_msvc.mjs';
import {createFixtureCaseScratch} from './boot_modes_fixture/harness.mjs';
const root=process.cwd().replaceAll('\\','/');
const reference=process.argv[2]==='--reference-only';
assert(process.argv.length===(reference?3:2),'Use [--reference-only]');
const original=reference?'tools/fixtures/monitor_text_fold_before_20261016.h':
 path.join(process.env.YMCC_GPU_ROUTING_INPUT??'../../../Build/Tasks/YMCC-Steam-HUD-Probe/gpu-family-routing-20261016','before/native/monitor_text_fold.h');
const before=resolveHwinfoInput(original).replaceAll('\\','/');
const explicit=process.env.YMCC_TEXT_BOUNDS_OUT??process.env.YMCC_GPU_ROUTING_OUT;
const sha=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const current=root+'/native/monitor_text_fold.h';
const pins=[sha(before),sha(current)];
const code=String.raw`
#define MonitorFoldedText BeforeFoldedText
#define monitorTextFieldView beforeTextFieldView
#include "__BEFORE__"
#undef MonitorFoldedText
#undef monitorTextFieldView
#include "__CURRENT__"
#include <array>
#include <iostream>
#include <fstream>
#include <limits>
#include <stdexcept>
#include "__JSON__"
using json=nlohmann::json;
int main(int argc,char**argv){if(argc!=2)return 2;json checks=json::array();auto check=[&](const std::string&n,bool ok){if(!ok)throw std::runtime_error(n);checks.push_back(n);};
 const std::vector<std::string> rows={"","G","GPU","GPU ","gPu ClOcK","GPU Core Voltage",std::string({'G','P','U',char(0),'P','o','w','e','r'}),std::string(128,'A'),std::string("GPU ")+char(0xe9)+" Power"};
 for(size_t n=0;n<rows.size();++n){const auto&raw=rows[n];const std::string_view bytes(raw.data(),raw.size());MonitorFoldedText current(bytes);BeforeFoldedText before(bytes);
  for(size_t i=0;i<raw.size()+2;++i){char expected=0;if(i<raw.size()){expected=raw[i];if(expected>='A'&&expected<='Z')expected+='a'-'A';}check("bounded classification byte "+std::to_string(n)+"/"+std::to_string(i),current.asciiAt(i)==expected);}
  check("maximum byte offset is rejected "+std::to_string(n),current.asciiAt((std::numeric_limits<size_t>::max)())==0);
  for(size_t offset:std::vector<size_t>{0,1,3,4,5,raw.size(),raw.size()+1,(std::numeric_limits<size_t>::max)()}){
   const auto tail=current.after(offset);const auto expected=offset<=bytes.size()?bytes.substr(offset):std::string_view{};const BeforeFoldedText oracle(expected);
   const std::vector<std::string>queries={"","clock","ore voltage",std::string(expected),"not present",std::string(128,'a')};
   for(const auto&q:queries)if((tail==q.c_str())!=(oracle==q.c_str()))throw std::runtime_error("suffix changed exact-match semantics");
   check("suffix exact matches agree with frozen oracle "+std::to_string(n)+"/"+std::to_string(offset),true);
  }
  for(const auto*q:{"","gpu","power","clock","not present"})check("full original equality/find/prefix behavior "+std::to_string(n)+"/"+q,(current==q)==(before==q)&&current.find(q)==before.find(q)&&current.startsWith(q)==before.startsWith(q));
 }
 std::string mutableName="GPU Clock";MonitorFoldedText live(mutableName);BeforeFoldedText old(mutableName);mutableName="GPU Core Voltage Longer";check("original lvalue view still follows current string bytes",(live=="gpu core voltage longer")&&(old=="gpu core voltage longer")&&live.asciiAt(9)=='v');
 std::array<char,128> noZero;noZero.fill('A');check("unterminated bounded field retains its full safe size",monitorTextFieldView(noZero.data(),noZero.size()).size()==128);check("null field remains empty",monitorTextFieldView(nullptr,128).empty());
 std::ofstream(argv[1])<<json({{"ok",true},{"checks",checks.size()},{"cases",checks},{"hardwareReads",false}}).dump(2);std::cout<<"TEXT_ROUTING_BOUNDS "<<checks.size()<<" checks\n";
}
`;
const child=trackChild();
withHwinfoFixtureOutput(explicit,'text-routing-bounds',(owner,_env,measure)=>{
 const scratch=createFixtureCaseScratch(owner);
 return withFinalCheck(()=>{
  const dir=scratch.root,{vc,env}=monitorWorkspaceMsvc(dir);
  const run=(exe,args)=>{
   const result=child.run(exe,args,{cwd:dir,env,encoding:'utf8',windowsHide:true,timeout:45000,maxBuffer:2097152});
   assert.ifError(result.error);
   assert.equal(result.status,0,(result.stdout+result.stderr).slice(-1600));
  };
  fs.writeFileSync(path.join(dir,'test.cpp'),code.replace('__BEFORE__',before).replace('__CURRENT__',current).replace('__JSON__',root+'/deps/json/json.hpp'),{flag:'wx'});
  run(vc,['/nologo','/std:c++20','/utf-8','/EHsc','/MT','/O2','test.cpp','/Fotest.obj','/Fetest.exe']);
  run(path.join(dir,'test.exe'),['report.json']);
  const result=JSON.parse(fs.readFileSync(path.join(dir,'report.json')));
  assert(result.ok&&result.checks>0&&result.cases.length===result.checks);
  assert.deepEqual([sha(before),sha(current)],pins);
  Object.assign(result,{referenceOnly:reference,beforeSha256:pins[0],headerSha256:pins[1]});
  if(explicit)fs.writeFileSync(path.join(owner,'TEXT-BOUNDS-RESULT.json'),monitorReportJson(result),{flag:'wx'});
  console.log(JSON.stringify({checks:result.checks,referenceOnly:reference,headerSha256:pins[1]}));
 },()=>{if(!child.pending())retireMonitorScratch(scratch,measure);});
},{retainScratch:child.pending});
