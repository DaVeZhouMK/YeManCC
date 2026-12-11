import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { extract } from './fixtures/legion_motion_consumer/extract_main.mjs';
import { calibrationToolchainPreamble } from './fixtures/hc_reviewed_calibration/toolchain.mjs';

const repo = path.resolve(import.meta.dirname, '..');
const evidence = path.resolve(repo, '../../../Testing/YMCC/Evidence');
assert.equal(path.parse(evidence).root.toLowerCase(), 'g:\\');
assert.equal(path.relative(evidence, fs.realpathSync.native(evidence)), '');
const [name] = process.argv.slice(2);
assert(process.argv.length === 3 && /^Win5HidHideLaunchStage-[A-Za-z0-9-]+$/.test(name ?? ''));
const out = path.join(evidence, name);
const hash = data => createHash('sha256').update(data).digest('hex');
const main = path.join(repo, 'native/main.cpp');
function select() {
  const { code } = extract(fs.readFileSync(main, 'utf8'), 'hidHideRun');
  const start = 'failureReceipt.stage="pipe-create";', end = 'scope.pi.hThread=nullptr;';
  assert.equal(code.split(start).length, 2);
  assert.equal(code.split(end).length, 2);
  const body = code.slice(code.indexOf(start), code.indexOf(end) + end.length);
  assert(body.startsWith(start) && body.endsWith(end) && body.includes('markMayRun'));
  return body;
}
const block = select();
const fixture = String.raw`
#define NOMINMAX
#include <windows.h>
#include <iostream>
#include <optional>
#include <string>
#include <vector>
#include "json.hpp"
using json=nlohmann::json;
enum Fault { Pipe, Inherit, JobPrepare, Reserve, ReserveTimeout, ReserveStale, Create, CloseWrite,
             Publish, ResumeTimeout, ResumeStale, Resume, CloseThread, Ok };
static Fault fault;
static int deadlines, requests, creates, resumes;
static BOOL pipe(HANDLE*,HANDLE*,LPSECURITY_ATTRIBUTES,DWORD){return fault!=Pipe;}
static BOOL inherit(HANDLE,DWORD,DWORD){return fault!=Inherit;}
static DWORD lastError(){return ERROR_ACCESS_DENIED;}
static BOOL close(HANDLE h){return !(fault==CloseWrite&&h==reinterpret_cast<HANDLE>(1))&&!(fault==CloseThread&&h==reinterpret_cast<HANDLE>(2));}
static DWORD resume(HANDLE){++resumes;return fault==Resume?DWORD(-1):1;}
static bool expired(){++deadlines;return (fault==ReserveTimeout&&deadlines==1)||(fault==ResumeTimeout&&deadlines==2);}
static bool currentRequest(){++requests;return !((fault==ReserveStale&&requests==1)||(fault==ResumeStale&&requests==2));}
static std::optional<int> hidHideCliWriterCapture(HANDLE){return 7;}
static std::string inputHostNewId(){return "synthetic-reservation";}
static std::wstring U2W(const std::string& s){return {s.begin(),s.end()};}
namespace ymcc::hidhideCliWriter {
inline constexpr char jobPrefix[]="private-";
struct Attempt { std::string attemptId, jobName; int parent=0; };
}
namespace ymcc::hidHideCliWriterRuntime { static void note(int,const char*,const char*){} }
namespace ymcc::processEfficiency { static BOOL createProcess(LPCWSTR,LPWSTR,LPSECURITY_ATTRIBUTES,LPSECURITY_ATTRIBUTES,BOOL,DWORD,LPVOID,LPCWSTR,LPSTARTUPINFOW,PROCESS_INFORMATION* p){++creates;p->hThread=reinterpret_cast<HANDLE>(2);return fault!=Create;} }
struct Writer {
 int recordPath(){return 0;} Writer* record(){return this;} int revision=0;
 Writer& error(){return *this;} std::string reason="model-reject";
 bool reserve(int,const ymcc::hidhideCliWriter::Attempt&){return fault!=Reserve;}
 bool markMayRun(int,const std::string&,int){return fault!=Publish;}
};
struct Job {
 bool prepare(STARTUPINFOW&,const std::wstring&){return fault!=JobPrepare;}
 DWORD flags(){return 0;} DWORD error(){return ERROR_ACCESS_DENIED;}
 LPSTARTUPINFOW startup(){return nullptr;}
};
struct Receipt { std::string stage, writerAttemptId; };
#define CreatePipe pipe
#define SetHandleInformation inherit
#define GetLastError lastError
#define CloseHandle close
#define ResumeThread resume
static bool launch(Receipt& failureReceipt,DWORD* exitCodeOut){
 const int onboarding=9;const int* parent=&onboarding;
 const std::wstring cli=L"fake-cli",arguments=L"--dev-list";
 Writer w;
 struct Scope { HANDLE readPipe=nullptr,writePipe=reinterpret_cast<HANDLE>(1); PROCESS_INFORMATION pi{}; Job job; Writer* writer; std::string attemptId; } scope{nullptr,reinterpret_cast<HANDLE>(1),{}, {}, &w, {}};
 #include "launch.inc"
 return true;
}
int main(){
 struct Case {Fault fault;const char* name;const char* stage;DWORD error;int creates,resumes;bool reserved;};
 const Case cases[]={
  {Pipe,"create-pipe-failed","pipe-create",ERROR_ACCESS_DENIED,0,0,false},
  {Inherit,"read-inheritance-failed","pipe-inheritance",ERROR_ACCESS_DENIED,0,0,false},
  {JobPrepare,"job-prepare-failed","job-prepare",ERROR_ACCESS_DENIED,0,0,false},
  {Reserve,"reservation-failed","writer-reservation",ERROR_GEN_FAILURE,0,0,false},
  {ReserveTimeout,"reserved-before-create-timeout","pre-create-admission",WAIT_TIMEOUT,0,0,true},
  {ReserveStale,"reserved-before-create-stale","pre-create-admission",ERROR_CANCELLED,0,0,true},
  {Create,"create-process-failed","process-create",ERROR_ACCESS_DENIED,1,0,true},
  {CloseWrite,"write-pipe-close-failed","pipe-write-close",ERROR_GEN_FAILURE,1,0,true},
  {Publish,"child-commit-failed","writer-child-publication",ERROR_GEN_FAILURE,1,0,true},
  {ResumeTimeout,"suspended-before-resume-timeout","pre-resume-admission",WAIT_TIMEOUT,1,0,true},
  {ResumeStale,"suspended-before-resume-stale","pre-resume-admission",ERROR_CANCELLED,1,0,true},
  {Resume,"resume-failed","process-resume",ERROR_GEN_FAILURE,1,1,true},
  {CloseThread,"thread-close-failed","primary-thread-close",ERROR_GEN_FAILURE,1,1,true},
  {Ok,"normal-launch",nullptr,ERROR_GEN_FAILURE,1,1,true}};
 auto rows=json::array();unsigned mismatch=0, changedBehavior=0;
 for(const auto& c:cases){
  fault=c.fault;deadlines=requests=creates=resumes=0;Receipt receipt;DWORD ec=ERROR_GEN_FAILURE;
  const bool ok=launch(receipt,&ec);
  const bool behavior=ok==(fault==Ok)&&ec==c.error&&creates==c.creates&&resumes==c.resumes&&(!receipt.writerAttemptId.empty())==c.reserved;
  const bool accurate=!c.stage||receipt.stage==c.stage;
  mismatch+=!accurate;changedBehavior+=!behavior;
  rows.push_back({{"case",c.name},{"stage",receipt.stage},{"expectedStage",c.stage?json(c.stage):json(nullptr)},
   {"code",ec},{"creates",creates},{"resumeCalls",resumes},{"attemptIdPresent",!receipt.writerAttemptId.empty()},
   {"behavior",behavior},{"accurateStage",accurate}});
 }
 std::cout<<json{{"rows",rows},{"stageMismatches",mismatch},{"behaviorMismatches",changedBehavior}}.dump()<<'\n';
 return mismatch||changedBehavior?1:0;
}
`;
const sourceFile = path.join(import.meta.dirname, 'hidhide_cli_launch_stage_selftest.mjs');
const command = calibrationToolchainPreamble('C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat', { boundInheritedPath:true }) +
  `cl /nologo /std:c++20 /utf-8 /EHsc /W4 /WX /O2 /MT /I"${path.join(repo,'deps/json')}" cases.cpp /Fo:cases.obj /Fe:cases.exe\r\nexit /b %errorlevel%\r\n`;
const env = { ...process.env, TEMP:out, TMP:out, TMPDIR:out };
for(const key of Object.keys(env)) if(/^(CL|_CL_|LINK|_LINK_)$/i.test(key)) delete env[key];
const report={ scope:'Actual contiguous Native launch block with modeled process, pipe, writer, request and deadline; no HidHideCLI, Job, output/capture, lifecycle or device exercised', selectedSha256:hash(block), fixtureSha256:hash(fs.readFileSync(sourceFile)), removed:[] };
function run(exe,args){return spawnSync(exe,args,{cwd:out,env,windowsHide:true,encoding:'utf8',timeout:40000});}
fs.mkdirSync(out);
try{
  fs.writeFileSync(path.join(out,'launch.inc'),block,{flag:'wx'});
  fs.writeFileSync(path.join(out,'cases.cpp'),fixture,{flag:'wx'});
  fs.writeFileSync(path.join(out,'build.cmd'),command,{flag:'wx'});
  const build=run(process.env.ComSpec??'cmd.exe',['/d','/c','build.cmd']);
  fs.writeFileSync(path.join(out,'build.log'),(build.stdout??'')+(build.stderr??'')+(build.error?.message??''));
  report.compileExit=build.status;
  assert.equal(build.status,0,'fixture compile');
  const result=run(path.join(out,'cases.exe'),[]);
  report.runExit=result.status;
  assert(result.status===0||result.status===1, result.error?.message??'unrecognized fixture exit');
  report.result=JSON.parse(result.stdout);
  assert.equal(report.result.rows.length,14);
  assert.equal(result.status, Number(report.result.stageMismatches+report.result.behaviorMismatches>0));
  assert.equal(select(),block,'launch block changed during run');
  process.exitCode=result.status;
  console.log(JSON.stringify({cases:report.result.rows.length,mismatches:report.result.stageMismatches,behaviorMismatches:report.result.behaviorMismatches}));
}finally{
  assert.equal(path.relative(out,fs.realpathSync.native(out)),'');
  for(const name of ['launch.inc','cases.cpp','build.cmd','cases.obj','cases.exe']){
    const target=path.join(out,name), item=fs.lstatSync(target,{throwIfNoEntry:false});
    if(!item)continue;
    assert(item.isFile()&&item.nlink===1&&path.relative(target,fs.realpathSync.native(target))==='');
    report.removed.push({file:name,bytes:item.size,sha256:hash(fs.readFileSync(target))});
    fs.unlinkSync(target);assert(!fs.existsSync(target));
  }
  fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(report,null,2)+'\n');
}
