"""Current native sender + mailbox check. Run from an x64 MSVC developer prompt."""
from pathlib import Path
import subprocess
import tempfile

from virtual_telemetry_hostframe_current_perf_selftest import function_body

ROOT = Path(__file__).resolve().parents[1]
PREFIX = r'''
#include <functional>
#include <atomic>
#include <thread>
#include <vector>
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
    // One immutable owner may alias different frames. Changes to live fields
    // always survive, and cached wire must not keep the owner alive.
    {
        Record r;
        auto frames=std::make_shared<const std::array<json,2>>(std::array<json,2>{
            json{{"tag",1}},json{{"tag",2},{"large",std::string(2100,'x')}}});
        std::weak_ptr<const std::array<json,2>> retired=frames;
        for(int i=0;i<12;i++){
            r.sequence=i;r.gyro[0]=i+0.5;
            r.immutableHostFrame=std::shared_ptr<const json>(frames,&(*frames)[(i/2)%2]);
            r.retainImmutableHostFields(i%2);
            const json expected={{"event","gyro.telemetry"},{"data",r.tree()}};
            if(r.envelope()!=expected.dump()||r.diagnosticEnvelope()!=expected.dump())return 6;
        }
        r.immutableHostFrame.reset();frames.reset();
        if(!retired.expired())return 7;
        r.immutableHostFrame=std::make_shared<const json>(json{{"text",std::string("\xff")}});
        using Handler=json::error_handler_t;
        for(auto handler:{Handler::ignore,Handler::replace}){
            const json expected={{"event","gyro.telemetry"},{"data",r.tree()}};
            if(r.envelope(handler)!=expected.dump(-1,' ',false,handler))return 8;
        }
        try{(void)r.envelope();return 9;}catch(const json::type_error&){}
    }
    // A host-backed output aliases the selected stick only within this record.
    // Exercise both sides across buffer growth and all UTF-8 error policies.
    for (bool left : {false,true}) for (int owner : {0,1,2}) for (int shape=0;shape<6;++shape) {
        Record r;
        r.leftStick="standalone-left";
        r.rightStick="standalone-right";
        r.output="independent";
        json h={{"leftStick","left"},{"rightStick","right"}};
        const char* selected=left?"leftStick":"rightStick";
        if(shape==0) h.erase(selected);
        if(shape==1) h[selected]=nullptr;
        if(shape==2) h[selected]=json::array({0.5,-0.0,"\\\""});
        if(shape==3) h[selected]=std::string(9000,'v');
        if(shape==4) h[selected]=std::string("bad\xff");
        r.motionAdmission=std::string(4500,'m');
        if(owner==1){r.immutableHostFrame=std::make_shared<const json>(h);r.retainImmutableHostFields(left);}
        if(owner==2){r.hostFrame=h;r.retainOwnedHostFields(h,left);}
        using Handler=json::error_handler_t;
        for(auto handler:{Handler::strict,Handler::ignore,Handler::replace}){
            const json expected={{"event","gyro.telemetry"},{"data",r.tree()}};
            std::string wire;
            try{wire=expected.dump(-1,' ',false,handler);}
            catch(const json::type_error&){
                try{(void)r.envelope(handler);return 10;}catch(const json::type_error&){}
                try{(void)r.diagnosticEnvelope();return 13;}catch(const json::type_error&){}
                continue;
            }
            if(r.envelope(handler)!=wire)return 11;
            if(handler==Handler::strict&&r.diagnosticEnvelope()!=wire)return 12;
        }
    }
    // Alternate all optional fields, empty frames and strict encoding faults.
    // A later diagnostic must always match a fresh tree and the live wire.
    {
        std::atomic<unsigned> completed{0};
        const auto exercise=[&](unsigned worker){
            for(unsigned i=0;i<512;++i){
                Record frame;
                frame.sequence=worker*512+i;
                frame.neptuneBuiltIn=(i&1)!=0;
                frame.neptuneRawCurrent=(i&2)!=0;
                if(i&4){
                    frame.sourcePower.generation=worker+1;
                    frame.sourcePower.suspendSerial=i+2;
                    frame.sourcePower.observedNotificationSequence=UINT64_MAX-i;
                    frame.sourcePower.flags=ymcc::sleeppower::kKnown|ymcc::sleeppower::kHardwareAllowed;
                }
                // Same-frame reuse must survive string growth without folding a signed zero
                // or copying any unequal raw axis from the processed sample.
                frame.accel={-0.0,static_cast<double>(i),-1.25};
                frame.rawAccel=frame.accel;
                if(worker&1)frame.rawAccel[0]=+0.0;
                if(worker&2)frame.rawAccel[1]+=0.25;
                if(worker&4)frame.rawAccel[2]=-2.5;
                frame.orientation={-0.0,static_cast<double>(i),1.0,0.0};
                if(i&8)frame.timestampUtc=std::string(i*4,'s');
                if(i&16)frame.gamepadMotionPlane=json::array({true,nullptr,worker,i});
                if(i&32)frame.hostFrame={{"long",std::string(i*8,'k')},{"worker",worker}};
                if(i&64)frame.motionAdmission=std::string(8192,'a');
                const json expected={{"event","gyro.telemetry"},{"data",frame.tree()}};
                const auto bytes=expected.dump();
                if(frame.diagnosticEnvelope()!=bytes||frame.envelope()!=bytes)return;
                if(i%8==0){
                    const auto timestamp=frame.timestampUtc;
                    frame.timestampUtc="\xff";
                    try{(void)frame.diagnosticEnvelope();return;}catch(const json::type_error& e){if(e.id!=316)return;}
                    frame.timestampUtc=timestamp;
                    if(frame.diagnosticEnvelope()!=bytes)return;
                }
                ++completed;
            }
        };
        std::vector<std::thread> workers;
        for(unsigned i=0;i<8;++i)workers.emplace_back(exercise,i);
        for(auto& worker:workers)worker.join();
        if(completed.load()!=4096)return 14;
    }
    // Exercise every fixed coordinate with distinct values. The independent
    // typed wire must match after optional fields appear and disappear.
    for(unsigned step=0;step<96;++step){
        Record frame;
        const double n=static_cast<double>(step);
        frame.gyro={n+1,n+2,n+3};
        frame.accel={n+4,n+5,n+6};
        frame.rawAccel={n+7,n+8,n+9};
        frame.gravity={n+10,n+11,n+12};
        frame.processedAcceleration={n+13,n+14,n+15};
        frame.playerSpace={n+16,n+17};
        frame.worldSpace={n+18,n+19};
        frame.orientation={n+20,n+21,n+22,n+23};
        frame.neptuneBuiltIn=step%2!=0;
        frame.neptuneRawCurrent=step%3!=0;
        if(step%4){
            frame.sourcePower.generation=step+1;
            frame.sourcePower.flags=ymcc::sleeppower::kKnown|ymcc::sleeppower::kHardwareAllowed;
        }
        if(step%2){
            json nested={{"sample",step}};
            for(unsigned depth=0;depth<step%20;++depth)
                nested=json::array({std::move(nested)});
            frame.gamepadMotionPlane=std::move(nested);
            frame.hostFrame={{"motionManager",{{"axis","x"}}},{"sequence",step}};
        }
        const auto wire=frame.envelope();
        if(frame.diagnosticEnvelope()!=wire||frame.tree()!=json::parse(wire).at("data"))return 15;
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
    print('PASS: 120 mailbox envelopes, 108 output/encoding cases, 4096 mixed diagnostic frames and 512 strict-error recoveries, 96 axis and nested payload cases, single take, callback invalidation, post failure, retirement')


if __name__ == '__main__':
    run()
