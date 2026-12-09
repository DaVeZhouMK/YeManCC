import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';

const out=path.resolve(process.argv[2]??'');
const compiler=process.env.YMCC_OFFLINE_CL;
assert(process.argv.length===3 && compiler && !fs.existsSync(out),'Pass a fresh evidence directory and configured workspace compiler');
const mainFile='native/main.cpp';
const main=fs.readFileSync(mainFile,'utf8').replaceAll('\r\n','\n');
function part(start,end){
  const a=main.indexOf(start),b=main.indexOf(end,a+start.length);
  assert(a>=0&&b>a,start);
  return main.slice(a,b);
}
assert(part('if(cmd=="power.pcieSavings"){','if(cmd=="optiClient.mutate"){').includes('fn=ipc_withIsolationGuard(cmd,bindPcieSavingsWrite(args));'));
const source=String.raw`#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <iostream>
#include <optional>
#include <functional>
#include <json.hpp>
#include "sleep_power_revocation.h"
#include "yeman_pcie_power_savings.h"
using json=nlohmann::json;
using IpcFn=std::function<json(const json&)>;
using namespace ymcc::sleeppower;
static RevocationMirrors revocations;
static SharedPowerV1 snapshot;
static bool available=true,revokeAfterAc=false;
static unsigned leases=0,reads=0,writes=0,activations=0,saves=0;
static DWORD ac=0,dc=0;
static json settings;
static int __cdecl readPower(SharedPowerV1* out,uint32_t bytes){
    if(!available||bytes!=sizeof(*out))return 0;
    *out=snapshot;return 1;
}
static bool captureSharedPowerLifecycle(SharedPowerV1& out){return capturePower(&readPower,out);}
static bool sharedPowerLifecycleCurrent(const SharedPowerV1& power){return powerCurrent(&readPower,power);}
static auto observeSharedPowerRevocation(const SharedPowerV1& power){return revocations.observe(&readPower,power);}
${part('struct PowerWriteAdmissionRejected :','struct HardwareWriteLease {')}
struct HardwareWriteLease { explicit HardwareWriteLease(const char*){++leases;} };
${part('class PowerPolicyWriteScope {','static PowerPolicyWriteScope requireMediaReadPermit(')}
struct SettingsFileGuard {};
static json ymSettingsSectionReadCachedUnlocked(const char*){return settings.at("power");}
static bool ymSettingsWriteSection(const char*,const json&,const std::function<bool(json&,json&)>& prepare,const std::function<bool()>& current){
    json next;
    if(!prepare(next,settings)||!current())return false;
    settings["power"]=next;++saves;return true;
}
namespace ymcc::yeman_pcie_power_savings {
struct FixturePcieApi {
    explicit FixturePcieApi(const std::function<bool()>& = {}){}
    DWORD read(bool plugged,DWORD& value){++reads;value=plugged?ac:dc;return ERROR_SUCCESS;}
    DWORD write(bool plugged,DWORD value){++writes;(plugged?ac:dc)=value;if(plugged&&revokeAfterAc)revocations.revoke();return ERROR_SUCCESS;}
    DWORD activeIsYeman(bool& active){active=true;return ERROR_SUCCESS;}
    DWORD reactivateYeman(){++activations;return ERROR_SUCCESS;}
};
}
${part('static json runQueuedPcieSavings(const json&,','using ScopedShellRun =')}
#define WindowsPowerApi FixturePcieApi
${part('static json runQueuedPcieSavings(const json& a,','static void reg_extras() {')}
#undef WindowsPowerApi
static void reset(){
    snapshot={};snapshot.generation=41;snapshot.publicationRevision=17;snapshot.suspendSerial=3;
    snapshot.observedNotificationSequence=5;snapshot.flags=kKnown|kHardwareAllowed;
    available=true;revokeAfterAc=false;ac=dc=0;leases=reads=writes=activations=saves=0;
    settings={{"power",{{"pcieLinkSavings",1}}}};
}
static json request(const char* operation){return {{"operation",operation},{"level",1},{"powerScope",{41,3,5}},{"powerPublicationRevision",std::uint64_t{17}}};}
static bool noIo(){return !leases&&!reads&&!writes&&!activations&&!saves;}
static bool retry(const json& reply){return !reply.at("ok").get<bool>()&&reply.at("stage")=="power-admission-before-write"&&reply.at("code")==ERROR_RETRY&&reply.at("level")==1;}
template<class F> static bool rejected(F f){try{f();}catch(const PowerWriteAdmissionRejected&){return true;}return false;}
int main(){
    json rows=json::array();
    const auto check=[&](const char* name,bool ok){rows.push_back({{"name",name},{"ok",ok},{"leases",leases},{"reads",reads},{"writes",writes},{"saves",saves}});};
    reset();auto set=request("set");auto ensure=request("ensure");auto queued=bindPcieSavingsWrite(set);revocations.revoke();
    check("revoked queued set",rejected([&]{queued(set);})&&noIo());
    reset();queued=bindPcieSavingsWrite(ensure);revocations.revoke();
    check("revoked queued ensure preserves retry receipt",retry(queued(ensure))&&noIo());
    reset();queued=bindPcieSavingsWrite(ensure);++snapshot.publicationRevision;
    check("healthy republish before worker requires fresh ticket",retry(queued(ensure))&&noIo());
    reset();available=false;queued=bindPcieSavingsWrite(ensure);available=true;
    check("unavailable ingress cannot borrow worker Ready",retry(queued(ensure))&&noIo());
    reset();check("unbound set rejected",rejected([&]{runQueuedPcieSavings(set,nullptr);})&&noIo());
    reset();available=false;auto result=runQueuedPcieSavings({{"operation","get"}},nullptr);
    check("get is read only without Ready",result.at("ok")==true&&reads==2&&!leases&&!writes&&!saves);
    reset();queued=bindPcieSavingsWrite(set);revocations.revoke();result=bindPcieSavingsWrite(set)(set);
    check("new set can write after prior revocation",result.at("ok")==true&&result.at("saved")==true&&writes==2&&activations==1&&saves==1);
    reset();result=bindPcieSavingsWrite(ensure)(ensure);
    check("ensure honors selected level",result.at("ok")==true&&ac==1&&dc==1&&writes==2&&activations==1&&!saves);
    reset();queued=bindPcieSavingsWrite(set);revokeAfterAc=true;
    check("revocation after AC suppresses DC and preference",rejected([&]{queued(set);})&&writes==1&&ac==1&&dc==0&&!activations&&!saves);
    bool ok=true;for(const auto& row:rows)ok=ok&&row.at("ok").get<bool>();
    std::cout<<json{{"ok",ok},{"checks",rows}}.dump(2)<<'\n';return ok?0:1;
}
`;
fs.mkdirSync(out,{recursive:true});
fs.writeFileSync(path.join(out,'fixture.cpp'),source);
const hash=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const inputs=Object.fromEntries([mainFile,'native/sleep_power_revocation.h','native/sleep_power_state.h','native/sleep_power_observation.h','native/yeman_pcie_power_savings.h','native/sleep_wake_password.h','deps/json/json.hpp','tools/pcie_queue_power_selftest.mjs'].map(f=>[f,hash(f)]));
const build=spawnSync(compiler,['/nologo','/std:c++20','/EHsc','/utf-8','/MT','/O2','/I'+path.resolve('native'),'/I'+path.resolve('deps/json'),'fixture.cpp','/Fofixture.obj','/Fefixture.exe'],{cwd:out,env:{...process.env,TEMP:out,TMP:out},windowsHide:true,encoding:'utf8',timeout:60000});
fs.writeFileSync(path.join(out,'compile.log'),(build.stdout??'')+(build.stderr??'')+String(build.error??''));
assert.equal(build.status,0,'fixture compilation failed');
const run=spawnSync(path.join(out,'fixture.exe'),[],{cwd:out,windowsHide:true,encoding:'utf8',timeout:10000});
fs.writeFileSync(path.join(out,'execute.log'),(run.stdout??'')+(run.stderr??'')+String(run.error??''));
const result=JSON.parse(run.stdout);
for(const [file,before] of Object.entries(inputs))assert.equal(hash(file),before,file);
fs.writeFileSync(path.join(out,'RESULT.json'),JSON.stringify({...result,inputs,realDeviceOperations:0},null,2));
assert.equal(run.status,0);
assert.equal(result.checks.length,9);
console.log('PCIe queued power checks: '+result.checks.length);
