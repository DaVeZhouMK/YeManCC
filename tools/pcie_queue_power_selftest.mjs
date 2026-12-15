import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { withHwinfoFixtureOutput } from './fixtures/hwinfo_fixture_output.mjs';

const [explicit, ...extra] = process.argv.slice(2);
const compiler = process.env.YMCC_OFFLINE_CL;
assert(compiler && !extra.length && (explicit === undefined || (explicit && !explicit.startsWith('--') && !fs.existsSync(path.resolve(explicit)))),
  'Configure the workspace compiler and optionally pass one fresh evidence directory');
const mainFile='native/main.cpp';
const main=fs.readFileSync(mainFile,'utf8').replaceAll('\r\n','\n');
function part(start,end){
  const a=main.indexOf(start),b=main.indexOf(end,a+start.length);
  assert(a>=0&&b>a,start);
  return main.slice(a,b);
}
assert(part('if(cmd=="power.pcieSavings"){','if(cmd=="optiClient.mutate"){').includes('fn = ipc_withIsolationGuard(cmd, bindQueuedPcieSavings(args));'));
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
static bool available=true,revokeAfterAc=false,revokeAfterAcRead=false,republishAtSettingsRead=false;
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
static json ymSettingsSectionReadCachedUnlocked(const char*){
    if (republishAtSettingsRead) ++snapshot.publicationRevision;
    return settings.at("power");
}
static bool ymSettingsWriteSection(const char*,const json&,const std::function<bool(json&,json&)>& prepare,const std::function<bool()>& current){
    json next;
    if(!prepare(next,settings)||!current())return false;
    settings["power"]=next;++saves;return true;
}
namespace ymcc::yeman_pcie_power_savings {
struct FixturePcieApi {
    explicit FixturePcieApi(const std::function<bool()>& = {}){}
    DWORD read(bool plugged,DWORD& value){
        ++reads;value=plugged?ac:dc;
        if (plugged&&revokeAfterAcRead) revocations.revoke();
        return ERROR_SUCCESS;
    }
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
    available=true;revokeAfterAc=revokeAfterAcRead=republishAtSettingsRead=false;
    ac=dc=0;leases=reads=writes=activations=saves=0;
    settings={{"power",{{"pcieLinkSavings",1}}}};
}
static json request(const char* operation){return {{"operation",operation},{"level",1},{"powerScope",{41,3,5}},{"powerPublicationRevision",std::uint64_t{17}}};}
static bool noIo(){return !leases&&!reads&&!writes&&!activations&&!saves;}
static bool retry(const json& reply){return !reply.at("ok").get<bool>()&&reply.at("stage")=="power-admission-before-write"&&reply.at("code")==ERROR_RETRY&&reply.at("level")==1;}
template<class F> static bool rejected(F f){try{f();}catch(const PowerWriteAdmissionRejected&){return true;}return false;}
int main(){
    json rows=json::array();
    const auto check=[&](const char* name,bool ok){rows.push_back({{"name",name},{"ok",ok},{"leases",leases},{"reads",reads},{"writes",writes},{"saves",saves}});};
    reset();auto set=request("set");auto ensure=request("ensure");auto queued=bindQueuedPcieSavings(set);revocations.revoke();
    check("revoked queued set",rejected([&]{queued(set);})&&noIo());
    reset();queued=bindQueuedPcieSavings(ensure);revocations.revoke();
    check("revoked queued ensure preserves retry receipt",retry(queued(ensure))&&noIo());
    reset();queued=bindQueuedPcieSavings(ensure);++snapshot.publicationRevision;
    check("healthy republish before worker requires fresh ticket",retry(queued(ensure))&&noIo());
    reset();available=false;queued=bindQueuedPcieSavings(ensure);available=true;
    check("unavailable ingress cannot borrow worker Ready",retry(queued(ensure))&&noIo());
    reset();check("unbound set rejected",rejected([&]{runQueuedPcieSavings(set,nullptr);})&&noIo());
    reset();available=false;auto result=runQueuedPcieSavings({{"operation","get"}},nullptr);
    check("get is read only without Ready",result.at("ok")==true&&reads==2&&!leases&&!writes&&!saves);
    const auto get=request("get");
    reset();queued=bindQueuedPcieSavings(get);revocations.revoke();
    check("revoked queued get performs no IO",rejected([&]{queued(get);})&&noIo());
    reset();queued=bindQueuedPcieSavings(get);++snapshot.publicationRevision;
    check("same-scope republish retires queued get",rejected([&]{queued(get);})&&noIo());
    reset();available=false;
    check("get without Ready rejected at ingress",rejected([&]{bindQueuedPcieSavings(get);})&&noIo());
    reset();auto partial=get;partial.erase("powerPublicationRevision");
    check("partial get ticket cannot bypass direct handler",rejected([&]{runQueuedPcieSavings(partial,nullptr);})&&noIo());
    reset();check("direct handler cannot admit scoped get",rejected([&]{runQueuedPcieSavings(get,nullptr);})&&noIo());
    reset();queued=bindQueuedPcieSavings(get);republishAtSettingsRead=true;
    check("republish during settings read prevents system reads",rejected([&]{queued(get);})&&noIo());
    reset();queued=bindQueuedPcieSavings(get);revokeAfterAcRead=true;
    check("get retired during AC read skips DC and discards reply",rejected([&]{queued(get);})&&reads==1&&!leases&&!writes&&!saves);
    reset();ac=1;dc=2;queued=bindQueuedPcieSavings(get);result=queued(get);
    check("current scoped get reports AC and DC without a write lease",result.at("ok")==true&&result.at("ac")==1&&result.at("dc")==2&&reads==2&&!leases&&!writes&&!saves);
    reset();queued=bindQueuedPcieSavings(set);revocations.revoke();result=bindQueuedPcieSavings(set)(set);
    check("new set can write after prior revocation",result.at("ok")==true&&result.at("saved")==true&&writes==2&&activations==1&&saves==1);
    reset();result=bindQueuedPcieSavings(ensure)(ensure);
    check("ensure honors selected level",result.at("ok")==true&&ac==1&&dc==1&&writes==2&&activations==1&&!saves);
    reset();queued=bindQueuedPcieSavings(set);revokeAfterAc=true;
    check("revocation after AC suppresses DC and preference",rejected([&]{queued(set);})&&writes==1&&ac==1&&dc==0&&!activations&&!saves);
    bool ok=true;for(const auto& row:rows)ok=ok&&row.at("ok").get<bool>();
    std::cout<<json{{"ok",ok},{"checks",rows}}.dump(2)<<'\n';return ok?0:1;
}
`;
process.exitCode = withHwinfoFixtureOutput(explicit, 'pcie-queue', (out, env) => {
  assert.equal(fs.readdirSync(out).length, 0, 'Output directory must be empty');
  for (const key of Object.keys(env)) if (/^(CL|_CL_|LINK|_LINK_)$/i.test(key)) delete env[key];
  fs.writeFileSync(path.join(out,'fixture.cpp'),source,{flag:'wx'});
  const hash=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  const inputs=Object.fromEntries([mainFile,'native/sleep_power_revocation.h','native/sleep_power_state.h','native/sleep_power_observation.h','native/yeman_pcie_power_savings.h','native/sleep_wake_password.h','deps/json/json.hpp','tools/pcie_queue_power_selftest.mjs'].map(f=>[f,hash(f)]));
  function retireBuildArtifacts(buildArtifacts, allowMissing = false) {
    for (const name of ['fixture.exe', 'fixture.obj']) {
      const file = path.join(out, name);
      const info = fs.lstatSync(file, {bigint:true, throwIfNoEntry:false});
      if (!info && allowMissing) continue;
      assert(info.isFile() && info.nlink === 1n && !path.relative(file, fs.realpathSync(file)), `Unexpected build output: ${name}`);
      const sha256 = hash(file);
      const current = fs.lstatSync(file, {bigint:true});
      assert(current.isFile() && current.nlink === 1n && current.dev === info.dev && current.ino === info.ino &&
        current.size === info.size && current.mtimeNs === info.mtimeNs && !path.relative(file, fs.realpathSync(file)),
        `Build output changed before cleanup: ${name}`);
      fs.unlinkSync(file);
      buildArtifacts.push({name, bytes:Number(info.size), sha256, retired:true});
    }
  }
  const build=spawnSync(compiler,['/nologo','/std:c++20','/EHsc','/utf-8','/MT','/O2','/I'+path.resolve('native'),'/I'+path.resolve('deps/json'),'fixture.cpp','/Fofixture.obj','/Fefixture.exe'],{cwd:out,env,windowsHide:true,encoding:'utf8',timeout:60000});
  fs.writeFileSync(path.join(out,'compile.log'),(build.stdout??'')+(build.stderr??'')+String(build.error??''));
  if (build.status !== 0) {
    const receipt = {ok:false, phase:'compile', exitCode:build.status, signal:build.signal, inputs, realDeviceOperations:0};
    if (!build.error && !build.signal && build.status > 0 && build.status < 256) {
      try {
        receipt.buildArtifacts = [];
        retireBuildArtifacts(receipt.buildArtifacts, true);
      } catch (error) {
        receipt.buildCleanupError = String(error);
      }
    }
    fs.writeFileSync(path.join(out,'RESULT.json'), JSON.stringify(receipt,null,2), {flag:'wx'});
    console.error((build.stdout ?? '') + (build.stderr ?? '') + (build.error ?? ''));
    return build.status > 0 && build.status < 256 ? build.status : 1;
  }
  const run = spawnSync(path.join(out, 'fixture.exe'), [], {
    cwd: out, env,
    windowsHide: true, encoding: 'utf8', timeout: 10000,
  });
  fs.writeFileSync(path.join(out, 'execute.log'), (run.stdout ?? '') + (run.stderr ?? '') + String(run.error ?? ''), {flag:'wx'});
  const buildArtifacts = [];
  const receipt = {ok:false, phase:'execute', exitCode:run.status, signal:run.signal, inputs, realDeviceOperations:0, buildArtifacts};
  try {
    if (run.error) throw run.error;
    assert.equal(run.status, 0, 'PCIe queued power fixture execution failed');
    const result = JSON.parse(run.stdout);
    for (const [file, before] of Object.entries(inputs)) assert.equal(hash(file), before, `Input changed: ${file}`);
    assert.equal(result.ok, true);
    assert.equal(result.checks.length, 17);
    Object.assign(receipt, result);
  } catch (error) {
    receipt.executionError = String(error);
  }
  if (!run.error && !run.signal && run.status !== null) {
    try {
      retireBuildArtifacts(buildArtifacts);
    } catch (error) {
      receipt.ok = false;
      receipt.buildCleanupError = String(error);
    }
  }
  fs.writeFileSync(path.join(out, 'RESULT.json'), JSON.stringify(receipt, null, 2), {flag:'wx'});
  if (!receipt.ok) {
    console.error(receipt.executionError ?? receipt.buildCleanupError);
    return run.status > 0 && run.status < 256 ? run.status : 1;
  }
  console.log('PCIe queued power checks: ' + receipt.checks.length);
  return 0;
});
