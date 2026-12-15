"""Current native sender + mailbox check. Run from an x64 MSVC developer prompt."""
from pathlib import Path
import subprocess
import tempfile

from virtual_telemetry_hostframe_current_perf_selftest import function_body

ROOT = Path(__file__).resolve().parents[1]
PREFIX = r'''
#include <functional>
#include <atomic>
#include "gyro_telemetry_record.h"
#include "ipc_result_mailbox.h"
using json = nlohmann::json;
using LPARAM = std::intptr_t;
constexpr int WM_GAMEPAD_SERIAL_EVENT = 1;
constexpr int FALSE = 0;
bool g_hwnd=true, allowPost=true;
std::atomic<bool> g_exitRequested{false};
std::uintptr_t posted=0;
int PostMessageW(bool,int,int,LPARAM token){posted=token;return allowPost;}
'''
CHECKS = r'''
int main(){
    using ymcc::gyro_telemetry::Record;
    auto& mailbox=*g_gamepadSerialEventMailbox;
    g_gamepadSerialActionPower=5;
    GamepadSerialEvent::BoundRevision=7;
    for(int i=0;i<120;++i){
        Record r;
        std::string timestamp=i%2?"2026-12-14T08:03:14.000Z":"";
        r.timestampUtc=std::move(timestamp);
        r.sequence=i;
        json frame={{"leftStick",{{"x",i}}},{"rightStick",{{"y",-i}}}};
        if(i%3==1){
            r.immutableHostFrame=std::make_shared<const json>(frame);
            r.retainImmutableHostFields(i%2);
        }else if(i%3==2){
            r.retainOwnedHostFields(frame,i%2);
            r.hostFrame=std::move(frame);
        }
        json expected={{"event","gyro.telemetry"},{"data",r.tree()}};
        gamepadSerialPostOwnedGyroTelemetry(std::move(r));
        auto p=mailbox.take(posted);
        if(!p||!p->gyroTelemetry||p->event!="gyro.telemetry"||p->actionPower!=5||
           p->actionRevision!=7||p->gyroTelemetry->envelope()!=expected.dump()||mailbox.take(posted))return 1;
    }
    bool valid=true;
    gamepadSerialPostOwnedEvent("center",json::object(),[&]{return valid;});
    auto center=mailbox.take(posted);
    if(!center||!center->calibrationCenterCurrent||!center->calibrationCenterCurrent())return 2;
    valid=false;
    if(center->calibrationCenterCurrent())return 3;
    for(bool ok:{false,true}){
        allowPost=ok;
        posted=0;
        Record r;
        r.immutableHostFrame=std::make_shared<const json>(json::object());
        std::weak_ptr<const json> owner=r.immutableHostFrame;
        gamepadSerialPostOwnedGyroTelemetry(std::move(r));
        if(!posted||owner.expired()==ok)return 4;
        if(ok)mailbox.retire();
        if(!owner.expired()||mailbox.take(posted))return 5;
    }
    delete g_gamepadSerialEventMailbox;
}
'''


def run():
    source = (ROOT / 'native/main.cpp').read_text(encoding='utf-8-sig')
    start = source.index('struct GamepadSerialEvent {')
    stop = source.index('static constexpr WPARAM kSteamTrackerCompletionMessageTag', start)
    marker = 'static void gamepadSerialPostOwnedEvent('
    ordinary = function_body(source, marker)[2]
    gyro = function_body(source, 'static void gamepadSerialPostOwnedGyroTelemetry(')[2]
    code = '\n'.join((PREFIX, source[start:stop], ordinary, gyro, CHECKS))
    with tempfile.TemporaryDirectory(prefix='ymcc-gyro-post-') as directory:
        work = Path(directory)
        (work / 'check.cpp').write_text(code, encoding='utf-8')
        subprocess.run(['cl.exe', '/nologo', '/std:c++20', '/utf-8', '/EHsc', '/O2',
                        f'/I{ROOT / "native"}', f'/I{ROOT / "deps/json"}', 'check.cpp'],
                       cwd=work, check=True, timeout=90)
        subprocess.run([work / 'check.exe'], cwd=work, check=True, timeout=10)
    print('PASS: 120 envelopes, single take, callback invalidation, post failure, retirement')


if __name__ == '__main__':
    run()
