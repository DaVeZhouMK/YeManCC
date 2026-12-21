"""Compile the product queue and brightness code with in-memory power and display ports."""
import sys
from pathlib import Path

main = (Path(__file__).resolve().parents[1] / 'native/main.cpp').read_text(encoding='utf-8')
def part(start, end):
    i = main.index(start)
    return main[i:main.index(end, i)] + '\n'

code = r'''
#define NOMINMAX
#include <windows.h>
#include <json.hpp>
#include <cassert>
#include <atomic>
#include <condition_variable>
#include <iostream>
#include <mutex>
#include "gamepad_serial_job.h"
#include "sleep_power_state.h"
using json=nlohmann::json;
using Power=ymcc::sleeppower::SharedPowerV1;
namespace ymcc::gyro_telemetry {struct Record{};}
namespace ymcc::logging {
struct NativeLogFailureEvidence {
    enum {preparationException};
    void record(int,const char*){}
};
NativeLogFailureEvidence nativeLogFailureEvidence(){return {};}
}
void appendNativeLifecycleLog(const char*,const json&){}
Power power;
bool captureSharedPowerLifecycle(Power& p){p=power;return true;}
bool sharedPowerLifecycleCurrent(const Power& p){
 return p.generation==power.generation && p.suspendSerial==power.suspendSerial &&
 p.publicationRevision==power.publicationRevision && p.observedNotificationSequence==power.observedNotificationSequence;
}
unsigned long long currentPowerGeneration(){return power.generation;}
std::atomic<bool> g_exitRequested{false};
bool gamepadSerialStartLocked(){return true;}
std::mutex g_gamepadSerialMx;
std::condition_variable g_gamepadSerialCv;
std::deque<ymcc::gamepad_serial::Job> g_gamepadSerialQ;
bool g_gamepadSerialStopping=false;
constexpr size_t GAMEPAD_SERIAL_QUEUE_LIMIT=64;
'''
code += part('struct GamepadSerialEvent {','static unsigned long long currentPowerGeneration();')
code += part('enum class SerialJobKind {','static bool joinThreadBoundedForExit(')
code += part('static bool gamepadSerialSubmitCurrentPower(', '// Fan has an actual OS wake')
code += part('static const GUID YM_GUID_YEMAN_SCHEME =','static void keyFeedbackRequest(')
code += r'''
bool g_hwnd=true,g_fpsShortcut=true;
bool nativeShortcutLegacyDefaultAllowed(const char*,bool b){return b;}
bool hardwareWriteAllowed(){return true;}
struct HardwareWriteLease{explicit HardwareWriteLease(const char*){}};
BYTE supply=1;
bool activePlan=true;
int activations=0,levelReads=0,cues=0;
std::string fault;
namespace ymcc::powerSource {bool read(SYSTEM_POWER_STATUS& s){s.ACLineStatus=supply;return true;}}
ULONG level=10;
int writes=0,preferences=0,visible=0;
DWORD PowerGetActiveScheme(void*,GUID** a){
 *a=(GUID*)LocalAlloc(LPTR,sizeof(GUID));**a=activePlan?YM_GUID_YEMAN_SCHEME:GUID{};return 0;
}
DWORD readLevel(void*,const GUID*,const GUID*,const GUID*,ULONG* v){
 *v=level;
 ++levelReads;
 if(levelReads==1 && fault=="initial-source")supply^=1;
 if(levelReads==1 && fault=="initial-plan")activePlan=false;
 if(levelReads==2 && fault=="written-source")supply^=1;
 if(levelReads==2 && fault=="written-plan")activePlan=false;
 if(levelReads==3 && fault=="final-source")supply^=1;
 if(levelReads==3 && fault=="final-plan")activePlan=false;
 return levelReads==3 && fault=="final-read"?ERROR_READ_FAULT:0;
}
DWORD writeLevel(void*,const GUID*,const GUID*,const GUID*,ULONG v){level=v;++writes;return 0;}
#define PowerReadACValueIndex readLevel
#define PowerReadDCValueIndex readLevel
#define PowerWriteACValueIndex writeLevel
#define PowerWriteDCValueIndex writeLevel
DWORD PowerSetActiveScheme(void*,const GUID*){
 ++activations;
 if(fault=="replaced")level=73;
 return fault=="activation"?ERROR_ACCESS_DENIED:0;
}
void keyFeedbackRequest(std::wstring_view,const Power&){++cues;}
bool nativeRememberDisplayPreference(const json&,const std::function<bool()>&){++preferences;return true;}
std::vector<GamepadSerialEvent> receipts;
void gamepadSerialPostEvent(const std::string& name,const json& data){
 GamepadSerialEvent ev{name,data};
 ev.brightnessSequence=GamepadSerialEvent::BoundBrightness;
 receipts.push_back(std::move(ev));
}
'''
code += part('static void nativeApplyBrightness(int dir, bool enabled, int step) {','static bool openTouchKeyboard(')
code += part('static void nativeAdjustBrightness(int dir) {','static bool nativeRememberDisplayPreference(')
code += r'''
auto take(){
 auto job=std::move(g_gamepadSerialQ.front().run);
 g_gamepadSerialQ.pop_front();return job;
}
void drain(){while(!g_gamepadSerialQ.empty())take()();}
int main(){
 power.generation=1;
 nativeAdjustBrightness(1);
 auto held=take();
 for(int i=0;i<12;i++)nativeAdjustBrightness(1);
 assert(g_gamepadSerialQ.size()==1);
 held();assert(level==15 && writes==1 && !receipts.front().currentBrightness());
 drain();assert(level==75 && writes==2 && preferences==2);
 for(auto& event:receipts)if(event.currentBrightness())++visible;
 assert(visible==1 && receipts.back().data["value"]==75);
 std::cout<<"PASS 13 inputs / 2 writes / 1 current receipt; final 75%"<<std::endl;
 for(int i=0;i<50;i++)nativeAdjustBrightness(1);
 nativeAdjustBrightness(-1);assert(g_gamepadSerialQ.size()==2);
 drain();assert(level==95);
 nativeAdjustBrightness(-1);
 gamepadSerialSubmit([]{assert(level==90);});
 nativeAdjustBrightness(-1);assert(g_gamepadSerialQ.size()==3);
 drain();assert(level==85);
 nativeAdjustBrightness(-1);++power.publicationRevision;nativeAdjustBrightness(-1);
 assert(g_gamepadSerialQ.size()==2);drain();assert(level==80);
 nativeAdjustBrightness(-1);++GamepadSerialEvent::ConfigurationRevision;nativeAdjustBrightness(-1);
 assert(g_gamepadSerialQ.size()==2);drain();assert(level==75);
 level=95;receipts.clear();
 nativeAdjustBrightness(1);auto nearLimit=take();nativeAdjustBrightness(1);
 nearLimit();drain();assert(level==100 && receipts.size()==1 && receipts.back().currentBrightness());
 nativeAdjustBrightness(-1);assert(!receipts.back().currentBrightness());drain();
 assert(level==95 && receipts.back().currentBrightness());
 assert(!GamepadSerialEvent::BoundBrightness && !GamepadSerialEvent::BoundRevision);
 std::cout<<"PASS saturation, reverse, queue barrier, power and revision retirement"<<std::endl;
 int failures=0,cases=0;
 for(int side:{0,1})for(const std::string name:{"valid","invalid","initial-source","initial-plan","written-source",
      "written-plan","final-source","final-plan","final-read","replaced","activation"}){
  ++cases;
  fault=name;supply=static_cast<BYTE>(side);activePlan=true;level=name=="invalid"?101:40;
  writes=preferences=cues=activations=levelReads=0;receipts.clear();
  nativeAdjustBrightness(1);drain();
  const bool write=name!="invalid" && !name.starts_with("initial");
  const bool activate=write && !name.starts_with("written");
  const bool confirmed=name=="valid";
  if(writes!=int(write)||activations!=int(activate)||preferences!=int(confirmed||name=="activation")||
     cues!=int(confirmed)||receipts.size()!=1||receipts.front().data.at("ok")!=confirmed){
   ++failures;
   std::cout<<side<<" "<<name<<" writes="<<writes<<" activations="<<activations<<" prefs="<<preferences
            <<" cues="<<cues<<" receipts="<<receipts.size()<<std::endl;
  }
 }
 std::cout<<"cases="<<cases<<" failures="<<failures<<std::endl;
 return failures?1:0;
}
'''
(Path(sys.argv[1])/'brightness.cpp').write_text(code,encoding='utf-8')
