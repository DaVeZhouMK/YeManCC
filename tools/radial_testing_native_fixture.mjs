import assert from 'node:assert/strict';
import fs from 'node:fs';
const main=fs.readFileSync(new URL('../native/main.cpp',import.meta.url),'utf8');
const section=(from,to)=>{const a=main.indexOf(from),b=main.indexOf(to,a+1);assert(a>=0&&b>a);return main.slice(a,b);};
const bindings=fs.readFileSync(new URL('./shell_open_power_native_fixture.cpp.in',import.meta.url),'utf8').split('/* PRODUCTION_PERMIT */')[0];
// Inert snapshots and sticky serial revocation from the standard shell fixture.
const source=bindings.replace('bool ready=true;','bool ready=true; unsigned captures=0, retireAt=0;').replace('s=live;return ready;','if(++captures==retireAt)++live.publicationRevision;s=live;return ready;');
console.log(source+section('class PowerPolicyWriteScope {','struct ShortcutRecordingSession {')+`
#include "radial_release.h"
static bool g_radialEnabled=false,g_radialMonitorHold=false,g_radialFullScreenRequested=false;
static unsigned effects=0;
static struct {void shutdown(){++effects;}} g_radialOverlay;
static bool radialRetireTouchObservers(){++effects;return true;}
static void radialInputIsolationInvalidate(){++effects;}
static IpcFn handler;
static void ipc_on(const char*,IpcFn fn){handler=std::move(fn);}
static void install(){
`+section('    ipc_on("radial.testing.configure",','    const auto radialInitialize=')+`
}
int main(){
 install();
 unsigned checks=0;
 const auto check=[&](bool ok){assert(ok);++checks;};
 const auto make=[](bool on){return json{{"enabled",on},{"powerScope",json::array({live.generation,live.suspendSerial,live.observedNotificationSequence})},{"powerPublicationRevision",live.publicationRevision}};};
 try{handler({{"enabled",true}});assert(false);}catch(const std::runtime_error&){}
 check(!ymcc::radial::userAvailable()&&effects==0);
 const auto old=make(true);++live.publicationRevision;
 check(handler(old).at("reason")=="radial-power-transition"&&!ymcc::radial::userAvailable());
 ready=false;
 check(handler(make(true)).at("reason")=="radial-power-transition"&&!ymcc::radial::userAvailable());
 ready=true;g_exitRequested=true;
 check(handler(make(true)).at("reason")=="radial-power-transition"&&!ymcc::radial::userAvailable());
 g_exitRequested=false;
 // Bind, check the sticky registration, check immediately before enable, then retire the reply.
 retireAt=captures+4;
 check(handler(make(true)).at("reason")=="radial-power-transition"&&!ymcc::radial::userAvailable()&&effects==0);
 retireAt=0;
 check(handler(make(true)).at("ok")==true&&ymcc::radial::userAvailable()&&effects==0);
 // A withdrawn user OFF does not run its old side effects; safe teardown is still possible.
 auto oldOff=make(false);++live.observedNotificationSequence;
 check(handler(oldOff).at("reason")=="radial-power-transition"&&ymcc::radial::userAvailable()&&effects==0);
 g_radialEnabled=g_radialMonitorHold=g_radialFullScreenRequested=true;
 ready=false;g_exitRequested=true;
 check(handler({{"enabled",false}}).at("ok")==true&&!ymcc::radial::userAvailable()&&effects==3);
 check(!g_radialEnabled&&!g_radialMonitorHold&&!g_radialFullScreenRequested);
 ready=true;g_exitRequested=false;
 check(handler(make(true)).at("ok")==true&&handler(make(false)).at("ok")==true&&!ymcc::radial::userAvailable()&&effects==6);
 std::cout<<"PASS "<<checks<<" native radial admission checks; inert IO\\n";
}
`);
