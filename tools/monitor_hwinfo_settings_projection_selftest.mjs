// Current production settings projection and file read. All files are isolated.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { withHwinfoFixtureOutput } from './fixtures/hwinfo_fixture_output.mjs';

const source=String.raw`
#include <fstream>
#include <iostream>
#include <stdexcept>
#include "monitor_hwinfo_manager.h"
using namespace ymcc::hwinfo;
int main(int argc,char** argv) try {
 if(argc!=3)return 2;
 const fs::path dir=argv[1], file=dir/L"yeman-settings.json";
 fs::create_directory(dir);
 Json cases=Json::array(); bool all=true;
 const auto check=[&](const char* name,const AcquisitionRead& actual,const char* state,std::optional<bool> choice={},DWORD win32=ERROR_SUCCESS){
  const bool ok=std::string(actual.state)==state&&actual.snapshotPolling==choice&&actual.win32Error==win32;
  cases.push_back({{"name",name},{"ok",ok},{"state",actual.state},{"win32",actual.win32Error},
   {"choice",actual.snapshotPolling?Json(*actual.snapshotPolling):Json(nullptr)}});
  if(!ok)std::cerr<<name<<": expected "<<state<<", got "<<actual.state<<" win32="<<actual.win32Error<<'\n';
  all=all&&ok;
 };
 const auto parse=[&](const char* name,const std::string& bytes,const char* state,std::optional<bool> choice={}){check(name,acquisitionDocument(bytes),state,choice);};
 const std::string policy=R"("rtss":{"monitorAcquisition":{"version":1,"enabled":true,"snapshotPolling":true}})";
 const std::string valid="{"+policy+"}";
 parse("configured true",valid,"configured",true);
 parse("configured false",R"({"rtss":{"monitorAcquisition":{"version":1,"enabled":true,"snapshotPolling":false}}})","configured",false);
 parse("disabled without a snapshot choice",R"({"rtss":{"monitorAcquisition":{"version":1,"enabled":false}}})","default:disabled");
 parse("disabled but malformed known flag",R"({"rtss":{"monitorAcquisition":{"version":1,"enabled":false,"snapshotPolling":0}}})","default:corrupt");
 parse("missing policy","{}","default:absent");
 parse("null policy",R"({"rtss":{"monitorAcquisition":null}})","default:absent");
 parse("policy shape rejected",R"({"rtss":{"monitorAcquisition":[]}})","default:corrupt");
 parse("root shape rejected","[]","default:corrupt");
 parse("future policy version",R"({"rtss":{"monitorAcquisition":{"version":2,"enabled":true,"snapshotPolling":true}}})","default:future");
 parse("enabled requires snapshot choice",R"({"rtss":{"monitorAcquisition":{"version":1,"enabled":true}}})","default:corrupt");
 parse("schema and migration baseline accepted",R"({"schemaVersion":1,"configurationBaseline":{"id":"ymcc-settings","revision":1,"legacyImported":true},)"+policy+"}","configured",true);
 parse("future root version",R"({"schemaVersion":2,)"+policy+"}","default:future");
 parse("future baseline revision",R"({"configurationBaseline":{"id":"ymcc-settings","revision":2,"legacyImported":true},)"+policy+"}","default:future");
 parse("incomplete migration rejected",R"({"configurationBaseline":{"id":"ymcc-settings","revision":1,"legacyImported":false},)"+policy+"}","default:corrupt");
 parse("duplicate root rtss rejected","{"+policy+R"(,"rtss":{}})","default:corrupt");
 parse("duplicate decoded key inside discarded data",R"({"discarded":[{"a":1,"\u0061":2}],)"+policy+"}","default:corrupt");
 parse("same key in independent discarded objects",R"({"discarded":[{"a":1},{"a":2}],)"+policy+"}","configured",true);
 parse("malformed discarded data still rejected",R"({"discarded":[0,],)"+policy+"}","default:corrupt");
 parse("ignored numbers must still be valid",R"({"discarded":1e999999,)"+policy+"}","default:corrupt");
 parse("valid UTF-8 BOM",std::string("\xef\xbb\xbf \r\n")+valid,"configured",true);
 parse("invalid UTF-8 even in discarded data",std::string("{\"x\":\"\xff\", ")+policy+"}","default:encoding");
 parse("NUL is rejected",valid+std::string(1,'\0'),"default:corrupt");
 const auto depth=[&](std::size_t arrays){return "{\"x\":"+std::string(arrays,'[')+"0"+std::string(arrays,']')+","+policy+"}";};
 parse("exact 64 containers",depth(63),"configured",true);
 parse("65 containers rejected even in discarded data",depth(64),"default:depth");
 const auto write=[&](const std::string& bytes){std::ofstream out(file,std::ios::binary|std::ios::trunc);out.write(bytes.data(),static_cast<std::streamsize>(bytes.size()));if(!out)throw std::runtime_error("fixture write failed");};
 check("file absent",readAcquisition(dir.wstring()),"default:missing",{},ERROR_FILE_NOT_FOUND);
 write(valid);
 AcquisitionRead observation;const auto value=acquisition(dir.wstring(),&observation);
 check("actual read and wrapper observation",observation,"configured",true);
 all=all&&(value==observation.snapshotPolling);
 cases.push_back({{"name","wrapper returns observed choice"},{"ok",value==observation.snapshotPolling}});
 {
  Handle held(CreateFileW(file.c_str(),GENERIC_WRITE,0,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr));
  if(!held)throw std::runtime_error("fixture sharing lock failed");
  check("sharing denial does not reuse prior choice",readAcquisition(dir.wstring()),"default:read-fault",{},ERROR_SHARING_VIOLATION);
 }
 check("reopened file readable after sharing denial",readAcquisition(dir.wstring()),"configured",true);
 const std::string prefix="{\"padding\":\"",suffix="\","+policy+"}";
 constexpr std::size_t maxBytes=4U*1024U*1024U;
 const auto exact=prefix+std::string(maxBytes-prefix.size()-suffix.size(),'x')+suffix;
 write(exact);check("exact 4 MiB file budget",readAcquisition(dir.wstring()),"configured",true);
 write(exact+" ");check("one byte over 4 MiB ignored before parse",readAcquisition(dir.wstring()),"default:oversize");
 write("");check("empty file corrupt not absent",readAcquisition(dir.wstring()),"default:corrupt");
 std::ofstream out(argv[2]);out<<Json({{"ok",all},{"cases",cases}}).dump(2);return all&&out?0:1;
} catch(const std::exception& e){std::cerr<<e.what()<<'\n';return 2;}
`;

assert.equal(process.argv.length,2,'HWiNFO settings projection fixture takes no arguments');
const explicit=process.env.YMCC_HWINFO_PROJECTION_OUT;
function runFixture(evidence){
 const receipt=evidence&&path.join(evidence,'RESULT.json');
 if(receipt)assert(!fs.existsSync(receipt),'Refusing to overwrite existing HWiNFO projection receipt');
 return withHwinfoFixtureOutput(undefined,'settings-projection',(out,env)=>{
  const root=process.cwd().replaceAll('\\','/');
  const owner=path.join(root,'native/monitor_hwinfo_manager.h'), before=fs.readFileSync(owner);
  for(const key of Object.keys(env))if(/^(CL|_CL_|LINK|_LINK_|LIBPATH|VSCMD_DEBUG)$/i.test(key))delete env[key];
  fs.writeFileSync(`${out}/fixture.cpp`,source);
  const batch=`${out}/compile.cmd`;
  fs.writeFileSync(batch,`@echo off\r\ncall "C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat" >nul\r\nif errorlevel 1 exit /b 1\r\ncl /nologo /std:c++20 /utf-8 /EHsc /MT /O2 /DUNICODE /D_UNICODE /I"${root}/native" "${out}/fixture.cpp" /Fo"${out}/fixture.obj" /Fe"${out}/fixture.exe" /link advapi32.lib shell32.lib\r\nexit /b %errorlevel%\r\n`);
  const options={cwd:out,env,encoding:'utf8',windowsHide:true,maxBuffer:4e6};
  const check=(result,stage)=>{if(result.error)throw result.error;assert.equal(result.status,0,`${stage}\n${result.stdout??''}${result.stderr??''}`);};
  check(spawnSync('cmd.exe',['/d','/s','/c',`""${batch}""`],{...options,windowsVerbatimArguments:true,timeout:60000}),'compile');
  const resultFile=`${out}/result.json`;
  check(spawnSync(`${out}/fixture.exe`,[`${out}/settings`,resultFile],{...options,timeout:30000}),'run');
  const result=JSON.parse(fs.readFileSync(resultFile));
  assert(result.ok===true&&result.cases.length===32&&result.cases.every(test=>test.ok===true),`Unexpected projection receipt: ${result.cases.length} cases`);
  assert(fs.readFileSync(owner).equals(before),'Acquisition owner changed during compile/run');
  result.sourceSha256=createHash('sha256').update(before).digest('hex');
  result.scope='Current production SAX policy and bounded file acquisition, with isolated workspace files and a real sharing denial. No legacy equivalence, live configuration, or CPU benchmark.';
  if(receipt)fs.writeFileSync(receipt,JSON.stringify(result,null,2),{flag:'wx'});
  console.log(JSON.stringify({ok:true,cases:result.cases.length,sourceSha256:result.sourceSha256,scope:result.scope}));
 });
}
if(explicit)withHwinfoFixtureOutput(explicit,'settings-projection-receipt',runFixture);
else runFixture(null);
