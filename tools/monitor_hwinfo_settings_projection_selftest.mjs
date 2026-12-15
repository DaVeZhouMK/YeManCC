// Current production settings projection and file read. All files are isolated.
import path from 'node:path';
import assert from 'node:assert/strict';
import {readSettingsResult,replaySettings} from './fixtures/monitor_settings_replay.mjs';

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

const selectors=new Map([
  ['--fixture-policy-write-preimage',[/^PASS: manual preference changes during the write guard survive ON and OFF$/]],
  ['--fixture-policy-write-boundaries',[/^PASS: policy producer boundary sweep cases=[1-9]\d*;/,/^PASS: policy receipt boundary sweep cases=[1-9]\d*;/]],
  ['--fixture-policy-receipt-boundaries',[/^PASS: policy receipt boundary sweep cases=[1-9]\d*;/]],
  ['--fixture-policy-final-readback',[/^PASS: stable policy receipt readback for ON and OFF, including initial absence and late changes$/,/^PASS: final settings readback checks$/]],
]);
const args=process.argv.slice(2);
assert(args.every(arg=>selectors.has(arg))&&new Set(args).size===args.length,'Unknown or duplicate offline settings selection');
assert(!args.includes('--fixture-policy-write-boundaries')||!args.includes('--fixture-policy-receipt-boundaries'),
  'Receipt boundaries already included in write boundaries');
const explicit=process.env.YMCC_HWINFO_PROJECTION_OUT;
const result=args.length?replaySettings({
  name:'settings-policy',explicit,inputs:['tools/monitor_hwinfo_settings_selftest.cpp'],
  execute(out,run){
    const cases=args.map(selector=>{
      const lines=run([selector],45000).trim().split(/\r?\n/);
      const expected=selectors.get(selector);
      assert.equal(lines.length,expected.length,selector);
      expected.forEach((pattern,i)=>assert.match(lines[i],pattern));
      return {name:selector,ok:true,lines};
    });
    return {ok:true,cases,scope:'Selected in-memory policy fixture checks only. No live settings, devices or producer.'};
  },
}):replaySettings({
  name:'settings-projection',explicit,inputs:[],source:()=>source,
  execute(out,run){
    const resultFile=path.join(out,'result.json');
    run([path.join(out,'settings'),resultFile],30000);
    const result=readSettingsResult(resultFile);
    assert(result.ok===true&&result.cases.length===32&&result.cases.every(test=>test.ok===true),
      'Unexpected projection receipt: '+result.cases.length+' cases');
    result.scope='Current production SAX policy and bounded file acquisition, with isolated workspace files and a real sharing denial. No legacy equivalence, live configuration, or CPU benchmark.';
    return result;
  },
});
console.log(JSON.stringify({ok:result.ok,cases:result.cases.length,selected:args,sourceSha256:result.sourceSha256,
  transientObjectBytes:result.build.objectBytes,scope:result.scope}));
