import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

// Generate a C++ fixture from the actual reservation, MSI result and shared
// return-registration branches. Compile with native/ and deps/json/ includes.
// Power, clock, driver and stop scheduler are test ports; no hardware is used.
const [source, out] = process.argv.slice(2);
assert.ok(source && out, 'Usage: node key_feedback_attempt_fixture.mjs <repo root> <new fixture.cpp>');
const main = fs.readFileSync(path.join(source, 'native/main.cpp'), 'utf8').replaceAll('\r\n','\n');
const part = (start, end, from = 0) => {
  const i = main.indexOf(start, from), j = main.indexOf(end, i + start.length);
  assert.ok(i >= from && j > i, start);
  return main.slice(i, j);
};
const start = main.indexOf('static ymcc::touchhaptic::Receipt nativePhysicalFeedbackStart(');
assert.ok(start > 0);
const throttle = part('struct KeyFeedbackStartThrottle {', '\n\nstatic ymcc::touchhaptic::Receipt');
const reserve = part('    unsigned long long reservedKeyStop=0', '    if(gameCommand', start);
const msi = part('        if(!reserveKeyStop())return receipt;', '    }else{', start);
assert.match(msi, /msiDinputFeedbackWrite/);
assert.match(msi, /if\(!fb\.attempted\)return receipt;/);
const owner = part('    g_xinputDeferredFeedbackStop.clear();\n    target.keyPulse', '    if(!game&&!touch)', start);
assert.match(owner, /g_feedbackPulseTarget=target/);
const check = String.raw`
    const auto exactPower = baseline;
    auto laterPublication = baseline; ++laterPublication.publicationRevision;
    auto sameGenerationNewSleep = laterPublication; ++sameGenerationNewSleep.suspendSerial;
    {
        KeyFeedbackConfirm msi{exactPower,7};
        fixtureTick=1000; outcome={false,false};
        const auto first=attempt(&msi);
        fixtureTick=1001; outcome={true,true};
        const auto second=attempt(&msi);
        test("non-attempt may not consume the next valid motor write", !first.attempted&&second.attempted&&second.ok&&state.published==1&&state.writes==2);
    }
    state={};g_feedbackPulseActive=false;
    {
        KeyFeedbackConfirm newPublication{laterPublication,7}, oldPublication{exactPower,7}, newSleep{sameGenerationNewSleep,8};
        fixtureTick=2000; outcome={true,false};
        const auto rejected=attempt(&newPublication);
        test("a failed write attempt retains its exact return owner",rejected.attempted&&!rejected.ok&&state.published==1&&state.returnOwner==rejected.pulseGeneration);
        g_feedbackPulseActive=false; // Fixture stands in for successful zero of that owner.
        fixtureTick=2010;outcome={true,true};
        const auto older=attempt(&oldPublication);
        test("a valid earlier publication cannot bypass same-scope throttle",!older.attempted&&state.published==1&&state.writes==1);
        g_feedbackPulseActive=false;
        fixtureTick=2011;
        const auto fresh=attempt(&newSleep);
        test("a first current request after revocation can write with its own stop",fresh.attempted&&fresh.ok&&state.returnOwner==fresh.pulseGeneration&&state.stopEpoch==8);
    }
`;
fs.writeFileSync(out, `#include "key_feedback_wire.h"
#include <cstdio>
using ULONGLONG = unsigned long long;
static unsigned long long fixtureTick=0,g_rogVibratePulseGen=0;
static unsigned long long GetTickCount64(){return fixtureTick;}
struct State {unsigned published=0,writes=0;unsigned long long returnOwner=0,stopEpoch=0;} state;
struct KeyFeedbackConfirm {ymcc::sleeppower::SharedPowerV1 power; unsigned long long epoch;};
enum class Reason {Cancelled,StopUnavailable,ManualPulseActive};
struct Receipt {bool ok=false,attempted=false,written=false;int error=0,durationMs=30;Reason reason{};unsigned long long pulseGeneration=0;};
struct Driver {bool attempted,ok;bool written=false;int lastError=0;Reason reason{};} outcome;
template<class... Args> Driver msiDinputFeedbackWrite(Args...){++state.writes;return outcome;}
struct Target {bool keyPulse=false;} g_feedbackPulseTarget;
struct Clear {void clear(){}} g_xinputDeferredFeedbackStop;
bool g_feedbackPulseActive=false,g_feedbackPulseTouch=false;
bool keyFeedbackConfirmCurrent(const KeyFeedbackConfirm&){return true;}
bool gamepadSerialScheduleFeedbackStop(unsigned long long,int,unsigned long long epoch){state.stopEpoch=epoch;return true;}
void keyFeedbackPublishAttemptedReturn(unsigned long long generation,unsigned long long){++state.published;state.returnOwner=generation;}
${throttle}
static Receipt attempt(const KeyFeedbackConfirm* keyConfirm){
    Receipt receipt; Target target;
    constexpr bool game=false,touch=true,a1m=false;
    constexpr int right=50,left=50,record=1,token=2;
    constexpr auto gameCommand=nullptr;
    constexpr int motors[]{1,1};
    const auto* gameMotors=&motors;
${reserve}${msi}${owner}    return receipt;
}
int main(){
    ymcc::sleeppower::SharedPowerV1 baseline;
    baseline.generation=3;baseline.suspendSerial=1;
    baseline.flags=ymcc::sleeppower::kKnown|ymcc::sleeppower::kHardwareAllowed;
    int errors=0;
    const auto test=[&](const char* name,bool value){std::printf("%s %s\\n",value?"PASS":"FAIL",name);if(!value)++errors;};
${check}
    return errors ? 1 : 0;
}
`, {flag:'wx'});
