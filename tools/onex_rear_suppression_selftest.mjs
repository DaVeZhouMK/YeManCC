// Compile the two actual suppression paths against the extracted OEM profiles.
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
const out=path.resolve(process.argv[2]);
execFileSync(process.execPath,['tools/oem_capability_matrix_fixture.mjs',out]);
const main=fs.readFileSync('native/main.cpp','utf8');
const isolation=fs.readFileSync('native/virtual_controller_ui_output_runtime.h','utf8');
function isolate(from,to){
  const start=isolation.indexOf(from),end=isolation.indexOf(to,start);
  if(start<0||end<=start)throw Error(from);
  return isolation.slice(start,end+to.length);
}
const constants=isolate('static constexpr unsigned long long kFocusBarrierButtonBits','(kFocusBarrierBackBits << kFocusBarrierBackShift);');
const barriers=isolate('static unsigned long long focusIsolationBarrierPack(', 'return liveBackButtons & ~backMask;');
const assembly=section('std::optional<unsigned long long> frameBuildBackBits;', 'std::optional<unsigned long long> frameBuildBackBits;', 'gpdChordDiagnosticsTick(frameContent.backButtons);');
function section(fn,start,end){
  const base=main.indexOf(fn);
  const first=main.indexOf(start,base);
  const last=main.indexOf(end,first);
  if(base<0||first<base||last<first||last>main.indexOf('\n}',base))throw Error(fn);
  return main.slice(first,last);
}
const display=section('static int oemBackMergedDisplayState(', 'for (int i = 0; i < profile.count;', 'int kbDisp =');
const frame=section('static unsigned long long oemVirtualBackBits(', 'int suppress = 0;', 'keyboardBack &= ~suppress;');
const clicks=section('static void onexX2OwnerTick() noexcept {','const auto click = event->kind','unsigned rearBits = event->rearBits;');
const revoke=section('static void onexX2RevokeSources(bool clearBinding = true) noexcept {','const auto keys = g_oemKeyMask.load();','\n}');
const displayFn=section('static int oemBackMergedDisplayState(', 'static int oemBackMergedDisplayState(', '\n}');
const liveFn=section('static unsigned long long oemLiveBackBits(', 'static unsigned long long oemLiveBackBits(', '\n}');
const reservedFrame=section('static unsigned long long oemVirtualBackBits(', 'const int profileId =', '\n}');
const miniAdmission=section('if (rear && machine == Model::X2MiniPro)', 'g_miniRearEvidence.vendor(rearBits);','rearBits = g_miniRearRoute.vendorMask(rearBits);');
const raw=section('static void oemOneXMiniObserveRawRear(', 'static void oemOneXMiniObserveRawRear(', '\n}');
const recompute=section('static void oemBackHookRecompute() {','static void oemBackHookRecompute() {','\n}');
const sample=section('struct OemVirtualKeyboardSample {','struct OemVirtualKeyboardSample {','\n}');
const publish=section('static void oemVirtualPublishKeyboard(', 'static void oemVirtualPublishKeyboard(', '\n}');
const matrix=fs.readFileSync(path.join(out,'actual-oem-capability-matrix.cpp'),'utf8');
const cpp=matrix.slice(0,matrix.indexOf('int main('));
if(!cpp.includes('oemChordEvalRules(')||cpp.length>=matrix.length-1)throw Error('matrix extraction');
fs.writeFileSync(path.join(out,'mixed.cpp'),cpp+`
#include "${path.resolve('capabilities/OneXRearRoute.h').replaceAll('\\','/')}"
std::atomic<bool> g_oemRawPathActive{false},g_oemHooksWanted{true},g_keyboardModifierRawSubscribed{true},g_exitRequested{false};
std::atomic<unsigned> g_oemKbDownRaw{0},g_oemShortcutEdgeEpoch{1},g_gpdBackIfaceGen{0};
std::atomic<uint64_t> g_oemKeyMask{0};
enum class PowerLifecycle { Ready, Sleeping };
std::atomic<PowerLifecycle> g_powerLifecycle{PowerLifecycle::Ready};
int edges=0, back=0;
static uint64_t currentPowerGeneration(){return 1;}
struct Win5DiagnosticSink {void chord(uint64_t,uint64_t,bool,bool){}} g_win5HomeEvidence;
using namespace ymcc::capabilities::oem::onex;
MiniRearPair g_miniRearRoute;
MiniRearSelector g_x2TurboSource,g_x2KeyboardSource;
MiniRearEvidence g_miniRearEvidence;
std::atomic<int> g_oemBackProfileId{int(OemChordProfileId::OneXX2MiniPro)},g_oemBackStateKb{0};
uint32_t g_oemKbDown=0;
bool g_oemMouseLeft=false,g_oemMouseX2=false;
std::atomic<bool> g_gpdBackIfaceReady{false};
std::atomic<unsigned> g_gpdChordSnapPhysical{},g_gpdChordSnapBaseKey{},g_gpdChordSnapPrefix{},g_gpdChordPubGen{};
void modelAdaptationChord(int,uint32_t,uint64_t,bool,int){}
#include "sleep_power_state.h"
#include <memory>
ymcc::sleeppower::SharedPowerV1 power;
bool captureSharedPowerLifecycle(ymcc::sleeppower::SharedPowerV1& p){
    p=power;
    return ymcc::sleeppower::powerAdmitted(p);
}
${sample}
};
std::atomic<std::shared_ptr<const OemVirtualKeyboardSample>> g_oemVirtualKeyboardSample;
OemVirtualKeyboardSample g_oemVirtualKeyboardWriter;
std::atomic<bool> g_oemVirtualKeyboardSampleWanted{true};
std::atomic<uint64_t> g_oemVirtualKeyboardPressSequence{0};
${publish}
}
std::array<uint64_t,64> g_oemVirtualKeyboardLeases{};
std::atomic<bool> g_oemVirtualReservationsActive{false};
std::atomic<uint64_t> g_oemRearMapToL5{0},g_oemRearMapToR5{0};
bool sharedPowerLifecycleCurrent(const ymcc::sleeppower::SharedPowerV1& p){
    return ymcc::sleeppower::powerAdmitted(p)&&ymcc::sleeppower::samePowerRevocation(p, power);
}
unsigned long long reservedDeck(uint64_t authority=0,uint64_t mirrorConsumed=0){
    const auto sample=g_oemVirtualKeyboardSample.load();
    const uint64_t producerKeys=0,msiKeys=0,legionRear=0;
    const int producerBack=0;
    bool active=false;
    const bool reserve=true,deckPair=true;
    ${reservedFrame}
}
int changes=0;
void observe(){
    const auto s=g_oemVirtualKeyboardSample.load();
    if(!s&&g_oemVirtualKeyboardSampleWanted.load()) std::abort();
    const int state=s?s->currentBack(s->currentMask(power)):0;
    if(back!=state) ++changes;
    back=state;
}
${recompute}
}
void oemShortcutPostPhysicalEdge(uint64_t,unsigned,unsigned){++edges;}
${raw}
}
#include <mutex>
// No shortcut, no MSI/vendor producer and no remap. Exercise the normal
// SD frame reader, including the absent keyboard sample after release.
enum class OemProducerId { Msi };
struct EmptyMsi {
    unsigned generation=0;
    bool sampled=false;
    uint64_t scopedPhysical(OemProducerId,const ymcc::sleeppower::SharedPowerV1&)const{return 0;}
};
EmptyMsi g_oemProducerStates[1];
std::mutex g_oemProducerMx;
std::atomic<int> g_msiDinputBackBits{0};
int msiDinputBackAuthoritativeMask(){return 0;}
uint64_t oemProducerAuthorityMask(){return 0;}
int oemProducerPhysicalBackState(const ymcc::sleeppower::SharedPowerV1*){return 0;}
uint64_t oemBackMergedKeyMask(const ymcc::sleeppower::SharedPowerV1*,const uint64_t*,const uint64_t*){std::abort();}
${displayFn}
}
${liveFn}
}
#include <optional>
struct FocusIsolationState {
    uint64_t releaseBarrierMask=0;
    bool releaseBarrierActive=false,releaseBarrierUnresolved=false;
};
${constants}
${barriers}
}
uint64_t oemVirtualBackBits(const XINPUT_GAMEPAD*,bool reserve,bool deckPair){
    if(!reserve||!deckPair)std::abort();
    return oemLiveBackBits(&power,true);
}
int assembleDeck(uint64_t barrierMask,bool semanticNeutral=false,bool enabled=true){
    const bool physicalSourceAdmitted=true;
    struct {struct {unsigned neptuneRevision=0;} sample;} frameSubmission;
    struct Common {unsigned neptuneRear;};
    const Common* commonFrameSource=nullptr;
    struct {int backButtons=-1;} frameContent;
    XINPUT_GAMEPAD rawPad{};
    auto inputHostPersona=[](){return std::string("steamdeck");};
    std::atomic<bool> g_oemBackMappingEnabled{enabled};
    ${assembly}
    return frameContent.backButtons;
}
#include "onex_x2_session.h"
bool specialKeys(ymcc::onex_x2::Model machine,unsigned vendorFirst){
    using namespace ymcc::onex_x2;
    using Model=ymcc::onex_x2::Model;
    g_x2TurboSource.revoke(false);g_x2KeyboardSource.revoke(false);
    g_oemBackProfileId=int(machine==Model::X2?OemChordProfileId::OneXX1:
        machine==Model::OneXPlayer3?OemChordProfileId::OneXX3:OemChordProfileId::OneXX2MiniPro);
    Session session;
    session.request(machine,{1,1},0);
    if(!session.bind({InputLayout::ReportIdThenFrame,65,65},10000))return false;
    uint64_t tick=10000;
    auto vendor=[&](unsigned id)->uint64_t{
        const auto op=session.beginRead(power);
        if(!op)std::abort();
        auto* bytes=session.readBuffer();
        std::fill_n(bytes,65,0);
        bytes[1]=0xb2;bytes[2]=bytes[63]=0x3f;bytes[7]=BYTE(id);bytes[13]=1;
        if(!session.completeRead(*op,true,65,++tick))std::abort();
        while(const auto event=session.popEvent()){
            ${clicks}
            return click;
        }
        return 0;
    };
    for(unsigned side:{1u,2u}){
        const auto bit=side==1?kOemBitTurbo:kOemBitKeyboard;
        const unsigned id=side==1?0x20:machine==Model::X2MiniPro?0x21:0x24;
        const bool hid=(vendorFirst&side)&&!(side==2&&machine==Model::OneXPlayer3);
        if(hid&&vendor(id)!=bit)return false;
        g_oemKbDown=kVkCtrl|kVkWin|(side==1?kVkAlt:kVkO);
        oemBackHookRecompute();
        if(g_oemKeyMask.load()!=(hid?0:bit))return false;
        g_oemKbDown=0;oemBackHookRecompute();
        if(g_oemKeyMask.load()||(!hid&&vendor(id)))return false;
    }
    if(vendor(machine==Model::X2?0x21:0x24)!=(machine==Model::OneXPlayer3?0:kOemBitHome))return false;
    session.request(machine,{1,2},20000);
    ${revoke}
    if(!session.bind({InputLayout::ReportIdThenFrame,65,65},30000))return false;
    tick=30000;
    if(vendorFirst&1){
        g_oemKbDown=kVkCtrl|kVkWin|kVkAlt;
        oemBackHookRecompute();
        if(g_oemKeyMask.load()!=kOemBitTurbo||vendor(0x20))return false;
        g_oemKbDown=0;oemBackHookRecompute();
    }else if(vendor(0x20)!=kOemBitTurbo)return false;
    return true;
}
bool reconnectTest(bool left,unsigned generation,bool keyboard){
    using ymcc::onex_x2::Button;
    MiniRearPair g_miniRearRoute;
    const uint64_t key=left?kOemBitL4:kOemBitR4;
    const uint64_t other=left?kOemBitR4:kOemBitL4;
    auto& selector=left?g_miniRearRoute.left:g_miniRearRoute.right;
    if(keyboard&&!selector.accept(MiniRearRoute::Keyboard,true))return false;
    uint64_t g_onexX2RearReleaseFence=key|other;
    unsigned g_onexX2RearGeneration=generation;
    enum class OemProducerId { OneXX2Rear };
    struct State {unsigned generation;uint64_t armedMask;};
    State g_oemProducerStates[]={{1,0}};
    std::mutex g_oemProducerMx;
    namespace ox=ymcc::onex_x2;
    ox::Session session;
    const ox::TransportContract contract{ox::InputLayout::ReportIdThenFrame,65,65};
    session.request(ox::Model::X2MiniPro,{1,1},0);
    if(!session.bind(contract,10000))return false;
    auto report=[&](bool down,uint64_t now){
        const auto op=session.beginRead();
        if(!op)std::abort();
        auto* bytes=session.readBuffer();
        std::fill_n(bytes,65,0);
        bytes[1]=0xb2;bytes[2]=bytes[63]=0x3f;
        bytes[7]=left?0x22:0x23;bytes[13]=down?1:0;
        if(!session.completeRead(*op,true,65,now))std::abort();
        return session.popEvent();
    };
    const auto held=report(true,10001);
    if(!held||held->kind!=ox::EventKind::RearChanged)return false;
    session.request(ox::Model::X2MiniPro,{1,2},10002);
    if(!session.bind(contract,20000))return false;
    auto admit=[&](const ox::Event* event){
        unsigned rearBits=event->rearBits;
        do {
            ${miniAdmission}
            return true;
        }while(false);
        return false;
    };
    const auto up=report(false,20001);
    if(!up||up->kind!=ox::EventKind::RearObserved||up->generation==held->generation||
       up->button!=held->button||up->context.topology!=2)return false;
    if(admit(&*up)||g_onexX2RearReleaseFence!=other)return false;
    if(g_oemProducerStates[0].armedMask!=(generation==1?key:0))return false;
    if(selector.load()!=(keyboard?MiniRearRoute::Keyboard:MiniRearRoute::Unknown))return false;
    const auto next=report(true,20002);
    return next&&next->kind==ox::EventKind::RearChanged&&next->generation==up->generation&&admit(&*next)==!keyboard;
}
int main(){
    for(bool left:{false,true})for(unsigned gen:{0u,1u,2u})for(bool keyboard:{false,true})
        if(!reconnectTest(left,gen,keyboard))return 41;
    power.generation=1;power.flags=3;
    const int profileId=static_cast<int>(OemChordProfileId::OneXX2MiniPro);
    const auto& profile=oemChordProfileFor(profileId);
    int failures=0;
    for(int side=0;side<4;side++)for(int down=0;down<4;down++){
        const uint64_t authority=(side&1?kOemBitL4:0)|(side&2?kOemBitR4:0);
        const uint64_t producerAuthority=authority;
        const uint32_t vk=(down&1?kVkF15:0)|(down&2?kVkF16:0);
        uint64_t mask=0;int kb=0,phys=0;uint32_t base=0,prefix=0;
        oemChordEvalRules(profileId,vk,false,true,&mask,&kb,&phys,&base,&prefix);
        const auto ui=[&](){int suppress=0;${display} return kb&~suppress;}();
        const auto sd=[&](){${frame} return kb&~suppress;}();
        if(ui!=(down&~side)||sd!=(down&~side)){
            std::cout<<"authority="<<side<<" down="<<down<<" ui="<<ui<<" sd="<<sd<<std::endl;
            ++failures;
        }
    }
    unsigned code,scan,message,flags,extra,handle,expected;
    FocusIsolationState barrier;
    g_oemVirtualKeyboardSampleWanted=false;
    while(std::cin>>code>>scan>>message>>flags>>extra>>handle>>expected){
        RAWKEYBOARD k{};
        k.VKey=WORD(code); k.MakeCode=WORD(scan); k.Message=message; k.Flags=WORD(flags); k.ExtraInformation=extra;
        auto device=reinterpret_cast<HANDLE>(uintptr_t(handle));
        const int previous=edges;
        oemOneXMiniObserveRawRear(device,k);
        if(oemLiveBackBits(&power,true)!=expected||bool(g_oemVirtualKeyboardSample.load())!=bool(expected))return 42;
        observe();
        oemOneXMiniObserveRawRear(device,k);
        if(oemLiveBackBits(&power,true)!=expected)return 43;
        if(assembleDeck(0)!=int(expected)||assembleDeck(0,true)||assembleDeck(0,false,false))return 45;
        const auto live=oemLiveBackBits(&power,true);
        if(expected){
            if(barrier.releaseBarrierActive||assembleDeck(barrier.releaseBarrierMask)!=int(expected))return 47;
            focusIsolationNoteExitHoldLocked(barrier,true,0,live);
            focusIsolationAdvanceBarrierLocked(barrier,false,0,0);
            if(!barrier.releaseBarrierActive||assembleDeck(barrier.releaseBarrierMask))return 46;
        }else{
            if(!barrier.releaseBarrierActive)return 48;
            focusIsolationAdvanceBarrierLocked(barrier,true,0,live);
            if(barrier.releaseBarrierActive||barrier.releaseBarrierMask)return 49;
        }
        observe();
        if(back!=int(expected)||edges!=previous+1||reservedDeck()!=expected) return 21;
    }
    if(edges!=20||back!=0)return 22;
    g_oemVirtualKeyboardSampleWanted=true;
    RAWKEYBOARD k{}; k.VKey=126;k.MakeCode=102;k.Message=WM_KEYDOWN;
    oemOneXMiniObserveRawRear(reinterpret_cast<HANDLE>(1),k);
    k.MakeCode=103;oemOneXMiniObserveRawRear(nullptr,k);
    k.MakeCode=102;g_powerLifecycle=PowerLifecycle::Sleeping;oemOneXMiniObserveRawRear(nullptr,k);
    if(edges!=20||back!=0)return 23;
    if(changes!=20||g_oemVirtualKeyboardPressSequence.load()!=10)return 24;
    g_powerLifecycle=PowerLifecycle::Ready;
    for(int side:{1,2}) for(bool rawFirst:{false,true}) for(bool rawUpFirst:{false,true}){
        auto send=[&](bool isRaw,bool down){
            if(!isRaw){
                g_oemKbDown=down?(side==1?kVkF15:kVkF16):0;
                oemBackHookRecompute();
                observe();
                return;
            }
            RAWKEYBOARD key{};
            key.VKey=WORD(125+side);key.MakeCode=WORD(101+side);
            key.Message=down?WM_KEYDOWN:WM_KEYUP;key.Flags=down?0:RI_KEY_BREAK;
            oemOneXMiniObserveRawRear(nullptr,key);
            observe();
        };
        const int start=changes;
        send(rawFirst,true);
        if(back!=side)return 25;
        send(!rawFirst,true);
        send(rawUpFirst,false);
        if(back!=side||changes!=start+1)return 26;
        send(!rawUpFirst,false);
        if(back||changes!=start+2||g_oemKeyMask.load()!=0)return 27;
    }
    if(g_oemVirtualKeyboardPressSequence.load()!=18)return 28;
    g_oemKbDown=kVkF15;
    oemBackHookRecompute();observe();
    if(back!=1)return 29;
    ++power.suspendSerial;
    power.phase=2;
    observe();
    if(back!=0)return 30;
    power.phase=0;++power.generation;
    oemBackHookRecompute();observe();
    if(back!=0)return 31;
    g_oemKbDown|=kVkF16;
    oemBackHookRecompute();observe();
    if(back!=2)return 32;
    g_oemKbDown=0;
    oemBackHookRecompute();observe();
    if(back!=0)return 33;
    g_oemKbDown=kVkF15;
    oemBackHookRecompute();observe();
    if(back!=1||g_oemVirtualKeyboardPressSequence.load()!=21)return 34;
    for(unsigned held=1;held<=3;++held){
        g_oemKbDown=0;oemBackHookRecompute();
        if(reservedDeck()!=0)return 35;
        g_oemKbDown=kVkF15|kVkF16;oemBackHookRecompute();
        if(reservedDeck()!=3)return 36;
        const uint64_t consumed=(held&1?kOemBitL4:0)|(held&2?kOemBitR4:0);
        if(reservedDeck(consumed,consumed)!=(3u&~held))return 37;
        if(reservedDeck()!=(3u&~held)||!g_oemVirtualReservationsActive.load())return 38;
        g_oemKbDown=0;oemBackHookRecompute();
        if(reservedDeck()||g_oemVirtualReservationsActive.load())return 39;
        g_oemKbDown=kVkF15|kVkF16;oemBackHookRecompute();
        if(reservedDeck()!=3)return 40;
    }
    for(auto model:{ymcc::onex_x2::Model::X2,ymcc::onex_x2::Model::X2MiniPro,ymcc::onex_x2::Model::OneXPlayer3})
        for(unsigned first=0;first<4;++first)if(!specialKeys(model,first))return 44;
    return failures;
}
`);
execFileSync('cl',['/nologo','/std:c++20','/EHsc','/utf-8','/I'+path.resolve('deps/json'),
  '/I'+path.resolve('native'),'mixed.cpp'],{cwd:out,stdio:'inherit'});
const trace=process.argv[3] ? JSON.parse(fs.readFileSync(process.argv[3],'utf8')) :
  Array.from({length:20},(_,i)=>({code:126+((i>>1)&1),scan:102+((i>>1)&1),message:256+(i&1),
    flags:i&1,extraInfo:0,deviceHandle:0,down:!(i&1)}));
const input=trace.map(e=>[e.code,e.scan,e.message,e.flags,e.extraInfo,e.deviceHandle,
  e.down ? (e.code===126?1:2) : 0].join(' ')).join('\n');
execFileSync(path.join(out,'mixed.exe'),[],{cwd:out,input,stdio:['pipe','inherit','inherit']});
console.log('PASS 20 raw transitions plus repeats and rejects',process.argv[3]?'trace':'synthetic');
console.log('PASS 16 authority/keyboard pairs, display and virtual paths');
console.log('PASS 12 X2, Mini Pro, OP3 Turbo/Keyboard source combinations and Home separation');
console.log('PASS no bindings: production oemLiveBackBits, press and sample removal on release');
console.log('PASS SD frame assembly: neutral, disabled, missing sample and observed release');
console.log('PASS 8 overlapping hook/raw down and release orders, production recompute');
console.log('PASS production keyboard publication, press sequence and simulated power revocation');
console.log('PASS reserved Deck output: trace, mirror consumption, authority return, release and re-press');
console.log('PASS Mini reconnect: 12 side, generation and keyboard ownership cases');
