"""Exercise the native OneX remap policy with the existing memory HID transport."""
from pathlib import Path
import sys, subprocess, json
root = Path(__file__).resolve().parents[1]
out = Path(sys.argv[1]).resolve()
out.mkdir(exist_ok=False,parents=True)
src = (root/'native/main.cpp').read_text(encoding='utf-8')
fixture = (root/'tools/fixtures/hc_onex_x2_windows/harness.cpp').read_text()
def function(name):
    i = src.index('static bool '+name+'() {')
    return src[i:src.index('\n}',i)+2]
start = src.index('    g_oneXRearRuleDemand.store(')
publication = src[start:src.index(';\n',start)+1]
bits = next(line for line in src.splitlines() if line.startswith('static constexpr uint64_t kOemBitR4 ='))
wireStart = src.index("                message += '[';", src.index('if (name == "buttons" && value.is_number_unsigned())'))
wire = src[wireStart:src.index("                continue;",wireStart)]
body = '''#define NOMINMAX
#include "monitor_gamepad_state.h"
#include <atomic>
#include <algorithm>
''' + fixture[:fixture.index('static void noIo')] + '''
static std::atomic<bool> g_oemBackMappingEnabled{false},g_oneXRearRuleDemand{false};
static bool hardwareWriteAllowed(){return true;}
static bool g_oxp3OwnerLease=false;
namespace ymcc::oxp3_owner {bool writeAllowed(bool ok,bool lease){return ok&&!lease;}}
''' + bits + '''
struct Rule { uint64_t requiredMask; };
void publish(std::vector<Rule> g_nativeKeyboardShortcuts){
''' + publication + '\n}\n' + function('oneXRearRemapRequested') + '\n' + function('onexX2OwnerWriteAllowed') + '''
// Official rear assignments arrive as ordinary XInput stick clicks.
void stickClicks(Time now,WORD bits){
 XINPUT_GAMEPAD pad{};pad.wButtons=bits;
 const auto mask=ymcc::monitorgamepad::buttons(pad);
 std::string message;
''' + wire + '''
 std::printf("%llu %u %s\\n",static_cast<unsigned long long>(now),unsigned(bits),message.c_str());
}
int main(){
 for(auto model:{p::Model::X2MiniPro,p::Model::X2,p::Model::OneXPlayer3}){
  for(bool useVirtual:{false,true}){
   oneDevice();mock::w.devices[0].input=65;mock::w.devices[0].output=65;
   g_oemBackMappingEnabled=false;publish({});p::WindowsTransport t;boot(t,model);
   auto run=[&](Time now){t.tick(now,onexX2OwnerWriteAllowed);};
   for(Time now:{4099,4100,4113,4160,4220,4300,6000,11000}){
    run(now);
    for(WORD bits:std::array<WORD,7>{0,0x40,0,0x80,0xc0,0x40,0})stickClicks(now,bits);
    eq(mock::w.writesCalled,0u,"official preset overwritten");check(t.snapshot().readPending,"reader stopped");
   }
   publish({{1ull<<26},{XINPUT_GAMEPAD_LEFT_THUMB},{XINPUT_GAMEPAD_RIGHT_THUMB}});
   auto receive=[&](Time now,std::vector<unsigned char> data){
    auto& io=mock::pending(false);mock::complete(io,true,io.size,ERROR_SUCCESS,data);run(now);
   };
   receive(11100,statusFrame(65));run(11400);
   receive(11500,frame(0x22,true,65));check(t.popEvent().has_value(),"passive press");
   receive(11600,frame(0x22,false,65));check(t.popEvent().has_value(),"passive release");
   eq(mock::w.writesCalled,0u,"unrelated rule or status wrote preset");
   if(useVirtual)g_oemBackMappingEnabled=true;else publish({{kOemBitR4|1ull}});
   run(12000);eq(mock::w.writesCalled,1u,"explicit owner not admitted");
   g_oemBackMappingEnabled=false;publish({});
   mock::complete(mock::pending(true),true);run(12001);run(13000);
   eq(mock::w.writesCalled,1u,"removed demand submitted another page");
   drain(t,14000);
   // Reconnect in a new topology with no YMCC rear owner.
   t.request(model,{11,24},reportLayout,17000);
   run(17000);run(21000);run(21500);
   check(t.snapshot().readPending && t.snapshot().initIndex==0,"reconnect did not stay passive");
   eq(mock::w.writesCalled,1u,"reconnect wrote a preset");
   receive(21600,frame(0x23,true,65));check(t.popEvent().has_value(),"reconnect right press");
   receive(21700,frame(0x23,false,65));check(t.popEvent().has_value(),"reconnect right release");
   // Drop the sole L4 rule between preparing and submitting a write.
   publish({{kOemBitL4}});
   static unsigned permissions;
   permissions=0;
   t.tick(21800,[](){
    if(++permissions==2)publish({});
    return onexX2OwnerWriteAllowed();
   });
   eq(permissions,2u,"write permission not checked twice");
   eq(mock::w.writesCalled,1u,"withdrawn L4 rule submitted a preset");
   run(24000);
   check(t.snapshot().readPending&&!t.snapshot().writePending,"withdrawal lost passive input");
   eq(mock::w.writesCalled,1u,"late reinit after withdrawal");
   drain(t,25000);
  }
 }
 std::printf("PASS OneX passive and active HID checks=%llu\\n",static_cast<unsigned long long>(test::checks));
}
'''
(out/'probe.cpp').write_text(body,encoding='utf-8')

# Run under the Visual Studio x64 developer environment.
subprocess.run(['cl','/nologo','/utf-8','/std:c++20','/EHsc',
                '/I'+str(root/'native'),'/I'+str(root/'tools/fixtures/hc_onex_x2_windows'),
                'probe.cpp'],cwd=out,check=True)
result = subprocess.run([str(out/'probe.exe')],cwd=out,capture_output=True,text=True)
lines = result.stdout.splitlines()
if result.returncode:
    sys.exit(result.stderr or lines[-1])
rows = []
for row in lines[:-1]:
    now,bits,buttons = row.split(maxsplit=2)
    states = json.loads(buttons)
    expected = [False]*16
    expected[10],expected[11] = bool(int(bits)&64),bool(int(bits)&128)
    if states != expected:
        raise ValueError(row)
    rows.append([int(now),int(bits),states])
if len(rows)!=3*2*8*7:
    raise ValueError("missing frames")
(out/'frames.json').write_text(json.dumps(rows))
print(lines[-1],len(rows),'simulated stick-click frames')
subprocess.run(['node',str(root/'tools/onex_passive_rear_ui_selftest.mjs'),str(out/'frames.json')],check=True)
