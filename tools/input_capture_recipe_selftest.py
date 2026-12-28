"""Run with Python from an x64 MSVC developer prompt. No hardware or live logs."""
import json
from pathlib import Path
import subprocess
import tempfile

from input_capture_recipe import expand_recipe_receipt

ROOT = Path(__file__).resolve().parents[1]

HARNESS = r'''
#include "input_capture_recipe_log.h"
#include "input_capture_log_evidence.h"
static ymcc::logging::CaptureLogFailureEvidence g_inputCaptureLogFailureEvidence;
#include <iostream>
#include <fstream>
#include <string_view>
#include <bit>
#include <limits>
#include <optional>
using json = nlohmann::json;
struct Selector {
    std::string dmiManufacturer, dmiProduct, dmiSystemProduct, selectorId, deviceClass,
                gyroMatrixId, accelMatrixId, matrixSourceSha256;
    bool resolved = true;
} g_hcMotionSelector;
struct Meta { bool gyroHcLegacyFields, accelHcLegacyFields; std::string gyroFamily, accelFamily; } sensorMeta;
double hcCandidateGx=1, hcCandidateGy=2, hcCandidateGz=3, hcCandidateAx=4, hcCandidateAy=5, hcCandidateAz=6;
std::optional<int> controllerMotion;
bool inputCaptureNewHcMotionSelectorBound() { return true; }
bool inputCaptureLegacyHcMotionSelectorBound() { return false; }
int calls;
bool useDeckCapability=false;
json inputCaptureMotionCapabilityReceipt(Meta, bool active, bool compactDeckSample=false) {
    if(!useDeckCapability)return {{"active",active}};
    json cap={{"schema",1},{"deviceClass","HandheldCompanion.Devices.SteamDeck"},
        {"controllerProvider","neptune-hid"},{"sourceRoute","controller-specific"},
        {"controllerSampleObserved",active},{"virtualOutputProven",false}};
    if(compactDeckSample){cap["deckTextV1"]=true;cap["deckImplV1"]=true;}
    else {
        cap["modelSelectorImplemented"]=false;
        cap["inputConsumerImplemented"]=true;
        cap["controllerReportCaptureImplemented"]=true;
        cap["calibrationOwnerImplemented"]=true;
        cap["reason"]="controller-route-implemented;fresh-selected-source-and-runtime-owner-still-required";
        cap["verificationScope"]="software-route-and-current-model-binding;not-physical-or-output-acceptance";
    }
    return cap;
}
std::optional<json> emptyFixture;
bool useEmptyFixture=false;
json inputCaptureCandidateMatrixReceipt(Meta m, bool compactSample) {
    ++calls;
    if(useEmptyFixture)return *emptyFixture;
    json r;
    for (bool gyro : {true,false}) {
        r[gyro?"gyro":"accel"]={{"id",gyro?"g":"a"},{"sourceSha256","hash"},
            {"sourceScope","scope"},{"sourcePath","path"},{"validationScope","test"},
            {"provider",gyro?m.gyroFamily:m.accelFamily},{"legacyFieldOverride",gyro?m.gyroHcLegacyFields:m.accelHcLegacyFields}};
    }
    r["admissionIndependent"]=true;
    if (compactSample) ymcc::inputCaptureRecipeLog::compact(r);
    return r;
}
using ULONGLONG=unsigned long long;
struct Config {
    bool standaloneTestLane=false, enabled=true, virtualTargetEnabled=true,
         targetGyroEnabled=true, motionActionEnabled=true, motionEnabled=true;
    std::string motionMode="off", motionTrigger="lt", targetStick="right";
} g_realStickTest;
std::string inputHostConfiguredPersona(){return "fixture";}
int main() {
    // CHECK_CAPABILITY
    {
        const json axis={{"id",""},{"provider",""},{"sourceSha256",""},{"legacyFieldOverride",false},
            {"sourceScope","frozen-hc-device-source"},{"validationScope","declared-source-recipe;physical-axis-not-claimed"}};
        const json base={{"gyro",axis},{"accel",axis},{"admissionIndependent",true}};
        emptyFixture=base;
        std::ofstream cases("recipe-cases.jsonl");
        const auto emit=[&](json value,bool deck){
            const json original=value;
            ymcc::inputCaptureRecipeLog::compact(value,deck);
            const bool expected=deck && original==base;
            if((value.value("accelSharedRecipeSchema",0)==2)!=expected)throw std::logic_error("wrong recipe dictionary");
            cases<<json::array({original,value}).dump()<<'\n';
        };
        emit(base,true);
        emit(base,false);
        for(const auto* key:{"id","provider","sourceSha256","sourceScope","validationScope",
                             "sourceBundle","sourcePath","legacyFieldOverride","extra"}){
            for(unsigned mask=1;mask<=3;++mask){
                auto changed=base;
                const json replacement=std::string_view(key)=="legacyFieldOverride"?json(true):json("different");
                if(mask&1)changed["gyro"][key]=replacement;
                if(mask&2)changed["accel"][key]=replacement;
                emit(changed,true);
            }
        }
        auto extra=base;extra["extra"]=false;emit(extra,true);
        auto flag=base;flag["admissionIndependent"]=false;emit(flag,true);
        if(!cases)return 12;
    }
    const std::string gyroProvider="g",accelProvider="a";
    ULONGLONG now=5000;
    for (int i=0; i<300; ++i) {
        const bool deckMotionRoute=i>=32 && i!=295;
        now+=i==166 || i==298 ? 1000 : i==165 ? 999 : 50;
        if(i==297)now-=51; // scripted one-ms regression
        if(i==296 || i==298)g_inputCaptureLogFailureEvidence.contextEvictionDrained();
        if(i==175)g_realStickTest.motionEnabled=false;
        calls=0;
        g_hcMotionSelector.selectorId=std::to_string(i<32 ? i/8 : (i<180 ? 3 : 4));
        sensorMeta=i<32 ? Meta{bool(i&2),bool(i&4),"sensorapi",(i&16)?"winrt":"sensorapi"}
                        : Meta{true,true,"sensorapi",i<180?"winrt":"sensorapi"};
        // Change one provider family without changing selector IDs, legacy
        // flags or test-lane configuration, then return to the original pair.
        if(i==200 || i==201)sensorMeta.gyroFamily="winrt";
        if(i==202 || i==203)sensorMeta.accelFamily="winrt";
        if(i&1) controllerMotion=1; else controllerMotion.reset();
        json rec;
        useDeckCapability=i>=32;
        // Script a frozen empty recipe through the extracted production
        // selector-delta, non-Deck, refresh, and unchanged Deck branches.
        useEmptyFixture=i>=294;
        const bool live=true,hcMatrixAdmitted=false;
        // INSERT_SAMPLE
        rec["controllerMotion"]={{"sampleObserved",controllerMotion.has_value()}};
        rec["kind"]="sample";
        rec["connected"]=true;
        rec["inputSource"]="neptune-hid";
        const ULONGLONG gyroSequence=0,accelSequence=0,gyroRejectedSamples=0,accelRejectedSamples=0,
            gyroTimestamp100ns=0,accelTimestamp100ns=0,gyroReceiptTick=0,accelReceiptTick=0,
            gyroBindingGeneration=0,accelBindingGeneration=0,activeBindingGeneration=2;
        const double gyroTimeOfDayMs=0,accelTimeOfDayMs=0;
        const bool sameBindingGeneration=false,currentBindingGeneration=false;
        // INSERT_EVENT
        // INSERT_LANE
        if(i==0){
            // Exercise all integer-field/binding/route guards independently,
            // plus signed zero and nonfinite clock values for either channel.
            const auto verifyEvent=[](unsigned bits,double gyroTimeOfDayMs,double accelTimeOfDayMs,bool expectedShort) {
                const auto bit=[bits](unsigned n){return (bits & (1u<<n))!=0;};
                const auto value=[&](unsigned n){return bit(n)?(1ull<<63)+n:0ull;};
                const ULONGLONG gyroSequence=value(0),accelSequence=value(1),
                    gyroRejectedSamples=value(2),accelRejectedSamples=value(3),
                    gyroTimestamp100ns=value(4),accelTimestamp100ns=value(5),
                    gyroReceiptTick=value(6),accelReceiptTick=value(7),
                    gyroBindingGeneration=value(8),accelBindingGeneration=value(9),
                    activeBindingGeneration=value(14);
                const bool sameBindingGeneration=bit(10),currentBindingGeneration=bit(11),
                    deckMotionRoute=bit(12),deckContextRefresh=bit(13);
                json rec=json::object();
                // INSERT_EVENT
                json expected={{"activeBindingGeneration",value(14)},{"sameBindingGeneration",bit(10)},
                               {"currentBindingGeneration",bit(11)}};
                if(expectedShort)expected["deckZeroAxesV1"]=true;
                else for(unsigned j=0;j<2;++j){
                    expected[j?"accel":"gyro"]={{"sequence",value(j)},{"rejectedNumericSamples",value(j+2)},
                        {"timestamp100ns",value(j+4)},{"hcTimeOfDayMs",j?accelTimeOfDayMs:gyroTimeOfDayMs},
                        {"receiptTick",value(j+6)},{"bindingGeneration",value(j+8)}};
                }
                return rec.at("event").dump()==expected.dump() &&
                    rec.contains("imu")==(!bit(0)&&!bit(1));
            };
            for(unsigned bits=0;bits<(1u<<15);++bits)
                if(!verifyEvent(bits,0.0,0.0,(bits & ~(1u<<14))==(1u<<12)))return 3;
            for(double unusual:{-0.0,1.5,-1.5,std::numeric_limits<double>::infinity(),
                                std::numeric_limits<double>::quiet_NaN(),std::numeric_limits<double>::denorm_min()})
                if(!verifyEvent(1u<<12,unusual,0.0,false)||!verifyEvent(1u<<12,0.0,unusual,false))return 4;
        }
        if(calls!=1) return 2;
        std::cout<<rec.dump()<<'\n';
    }
}
'''


CAPABILITY_PORTS = r"""
namespace capabilityFixture {
struct InputCaptureSensorMeta { bool gyroPresent,accelPresent; };
struct Identity {
    std::string deviceClass,gyroMatrixId,accelMatrixId,product;
    bool resolved=true;
} g_machineIdentity;
struct { unsigned unifiedBinding=0; } g_hcMotionSelector;
bool generic=false,model=false,binding=false;
const Identity* inputCaptureGenericHcMotionRecipe(const Identity& value){return generic?&value:nullptr;}
bool inputCaptureGenericHcMotionSelectorBound(){return binding;}
bool inputCaptureDefaultHcMotionIdentity(const Identity&){return model;}
bool inputCaptureMotionSelectorBound(){return binding;}
namespace ymcc {
namespace capabilities::motion {
struct Descriptor {std::string_view capabilityId;};
const Descriptor* descriptor(unsigned){return nullptr;}
inline constexpr char catalogSha256[]="test";
}
namespace capabilities::deck { const char* motionProvider="neptune-hid"; }
namespace capabilities::oem::gpd { bool isWinMax3(const std::string&){return false;} }
namespace hc_legacy_motion {
struct Record{bool controllerPreferred;};
const Record* find(const std::string&,const std::string&,const std::string&){return nullptr;}
}
namespace hc_model_motion { const int* find(const std::string&){return nullptr;} }
namespace msi_sensor { const int* motionCapability(const std::string&,const std::string&){return nullptr;} }
}
"""
CAPABILITY_CHECK = r"""
bool check(){
    for(const char* device:{"SteamDeck","LegionGoTablet","LegionGoSZ1","XboxROGAlly","Unknown"}){
        g_machineIdentity.deviceClass=std::string("HandheldCompanion.Devices.")+device;
        for(unsigned mask=0;mask<128;++mask){
            generic=bool(mask&1);model=bool(mask&2);binding=bool(mask&4);
            ymcc::capabilities::deck::motionProvider=(mask&8)?"other":"neptune-hid";
            const InputCaptureSensorMeta meta{bool(mask&16),bool(mask&32)};
            const auto full=inputCaptureMotionCapabilityReceipt(meta,bool(mask&64));
            if(full.contains("deckTextV1") || !full.contains("reason") || !full.contains("verificationScope"))return false;
            auto expected=full;
            if(std::string_view(device)=="SteamDeck" && !generic && !model && !(mask&8)){
                if(full.at("schema")!=1 || full.at("sourceRoute")!="controller-specific" ||
                   full.at("controllerProvider")!="neptune-hid" ||
                   full.at("reason")!="controller-route-implemented;fresh-selected-source-and-runtime-owner-still-required" ||
                   full.at("verificationScope")!="software-route-and-current-model-binding;not-physical-or-output-acceptance")return false;
                expected.erase("reason");expected.erase("verificationScope");expected["deckTextV1"]=true;
                if(full.at("modelSelectorImplemented")!=false || full.at("inputConsumerImplemented")!=true ||
                   full.at("controllerReportCaptureImplemented")!=true || full.at("calibrationOwnerImplemented")!=true)return false;
                for(auto key:{"modelSelectorImplemented","inputConsumerImplemented",
                              "controllerReportCaptureImplemented","calibrationOwnerImplemented"})expected.erase(key);
                expected["deckImplV1"]=true;
            }
            if(expected.dump()!=inputCaptureMotionCapabilityReceipt(meta,bool(mask&64),true).dump())return false;
        }
    }
    return true;
}
}
"""


def context_source(source):
    start = source.index('json hcCandidateObj =', source.index('if (wantFullSample)'))
    end = source.index('json eventObj =', start)
    delta = source.index('auto& sampleRecipe = hcCandidateObj.at("recipeReceipt");', end)
    stop = source.index('const char testLaneFlagText[]', delta)
    config=source.index('const std::string sampleConfiguredPersona =',end)
    config_end=source.index('json testLaneLiveObj =',config)
    finish=source.index('lastDeckDetailTick = now;',stop)+len('lastDeckDetailTick = now;')
    assert source.index('if (wantFullSample) {')<start<finish
    assert source.index('inputCaptureQueueSample(std::move(rec));',finish)>finish
    return source[start:end] + source[config:config_end] + source[delta:finish]


def run():
    source=(ROOT / 'native/main.cpp').read_text(encoding='utf-8-sig')
    sample=context_source(source)
    begin=source.index('        if (deckMotionRoute && sameSelector && live && !hcMatrixAdmitted')
    candidate=source[begin:source.index('        rec["hcMatrixCandidate"] = ',begin)]
    candidate=candidate[:candidate.index('        if (!sameSelector)')]
    probe=r"""
    for(unsigned bits=0;bits<64;++bits)for(unsigned j=0;j<6;++j)
        for(double v:{0.0,-0.0,1.0,-1.0,std::numeric_limits<double>::denorm_min(),
                      std::numeric_limits<double>::infinity(),std::numeric_limits<double>::quiet_NaN()}){
            const bool deckMotionRoute=bits&1,sameSelector=bits&2,live=bits&4,hcMatrixAdmitted=bits&8;
            Selector g_hcMotionSelector;g_hcMotionSelector.resolved=bool(bits&16);
            json rec=json::object(),hcCandidateObj=json::object();
            if(bits&32)rec["deckZeroSpacesV1"]=true;
            double axes[6]={};axes[j]=v;
            const auto [hcCandidateGx,hcCandidateGy,hcCandidateGz,hcCandidateAx,hcCandidateAy,hcCandidateAz]=axes;
    """+candidate+r"""
            if(bits==39 && std::bit_cast<std::uint64_t>(v)==0){
                if(hcCandidateObj!=json{{"deckZeroCandidateV1",true}})return 15;
            }else{
                if(hcCandidateObj.size()!=2)return 16;
                const char* keys[]={"gx","gy","gz","x","y","z"};
                for(unsigned k=0;k<6;++k){
                    double value=hcCandidateObj.at(k<3?"gyro":"accel").at(keys[k]).get<double>();
                    if(std::bit_cast<std::uint64_t>(value)!=std::bit_cast<std::uint64_t>(axes[k]))return 17;
                }
            }
        }
    """
    begin=source.index('static json inputCaptureMotionCapabilityReceipt(')
    capability=source[begin:source.index('static const char* inputCaptureMotionProofId(',begin)]
    harness=HARNESS.replace('int main() {',CAPABILITY_PORTS+capability+CAPABILITY_CHECK+'int main() {')
    harness=harness.replace('// CHECK_CAPABILITY','if(!capabilityFixture::check())return 8;')
    lane_start=source.index('json testLaneLiveObj =',source.index('if (wantFullSample)'))
    lane_stop=source.index('rec = json::object();',lane_start)
    # Exercise the exact producer fragment with independently varied gates.
    # Every other combination must retain all nine fields unchanged.
    fragment=source[lane_start:lane_stop]
    lane="""{
        if(i==0)for(unsigned bits=0;bits<4096;++bits){
            const auto bit=[bits](unsigned n){return (bits & (1u<<n))!=0;};
            struct { bool motionTriggerResolved,aimingSightsTriggerResolved; } g_realStickTest{bit(0),bit(1)};
            const bool motionTriggered=bit(2),pairProven=bit(3),calibrationPairProven=bit(4),
                g_gmProcessedThisTick=bit(5),hcMatrixAdmitted=bit(6),sameProvider=bit(7),
                selectorBound=bit(8),deckMotionRoute=bit(9),deckContextRefresh=bit(10);
            const char* expectedProof=bit(11)?"other":"pair-unproven-safe-zero";
            unsigned proofCalls=0;
            const auto inputCaptureMotionProofId=[&](bool admitted){
                ++proofCalls; return admitted==pairProven?expectedProof:"wrong";
            };
    """+fragment+"""
            // Only the two resolved flags and Deck route are set. With
            // calibrationPairProven off, processed and matrix bits are inert.
            constexpr unsigned neutral=(1u<<0)|(1u<<1)|(1u<<9);
            constexpr unsigned ignored=(1u<<5)|(1u<<6);
            const bool compact=(bits & ~ignored)==neutral;
            json expected={{"motionTriggered",bit(2)},{"pairProven",bit(3)},{"proofId",expectedProof}};
            if(compact)expected["deckLaneV1"]=true;
            else expected.update(json{{"motionTriggerResolved",bit(0)},{"aimingSightsTriggerResolved",bit(1)},
                {"calibrationPairProven",bit(4)},{"calibrationOnlyProcess",bit(4)&&bit(5)&&!bit(6)},
                {"sameProvider",bit(7)},{"selectorBound",bit(8)}});
            if(proofCalls!=1 || testLaneLiveObj.dump()!=expected.dump())return 10;
        }

        struct { bool motionTriggerResolved=true,aimingSightsTriggerResolved=true; } g_realStickTest;
        const bool motionTriggered=false,pairProven=false,calibrationPairProven=false,
            g_gmProcessedThisTick=false,hcMatrixAdmitted=false,sameProvider=false,selectorBound=false;
        const auto inputCaptureMotionProofId=[](bool){return "pair-unproven-safe-zero";};
    """+fragment+"""
        rec["testLane"]=std::move(testLaneLiveObj);
    }"""
    start=source.index('json eventObj =',source.index('if (wantFullSample)'))
    stop=source.index('eventObj["activeBindingGeneration"] = activeBindingGeneration;',start)
    owner=source.index('rec["event"] = std::move(eventObj);',stop)
    guard=source.index('if (!(gyroSequence != 0 || accelSequence != 0)) {',owner)
    event=source[start:source.index('\n',stop)]+source[owner:source.index('\n',owner)]+source[guard:source.index('\n        }',guard)+10]
    begin=source.index('        if (deckZeroEvent && sameSelector')
    end=source.index('        rec["confidence"]',begin)
    spaces=source[begin:end]
    checks=r"""
    {
        auto check=[](unsigned bits, int field, float value){
            const bool deckZeroEvent=bits&1,sameSelector=bits&2,controllerMotion=bits&4,
                controllerProcessed=bits&8,controllerMotionPair=bits&16;
            float v[7]={};
            if(field>=0)v[field]=value;
            const auto [ox,oy,oz,psx,psy,wsx,wsy]=v;
            json rec;
            // INSERT_SPACES
            const bool allowed=bits==3 && (field<0 || std::bit_cast<std::uint32_t>(value)==0);
            if(allowed)return rec==json{{"deckZeroSpacesV1",true}};
            if(rec.size()!=3 || rec.contains("deckZeroSpacesV1"))return false;
            const auto same=[](const json& item,float x){
                const auto y=item.get<float>();
                return std::isnan(x)?std::isnan(y):std::bit_cast<std::uint32_t>(x)==std::bit_cast<std::uint32_t>(y);
            };
            return same(rec["offset"]["x"],ox)&&same(rec["offset"]["y"],oy)&&same(rec["offset"]["z"],oz)&&
                same(rec["playerSpace"]["x"],psx)&&same(rec["playerSpace"]["y"],psy)&&
                same(rec["worldSpace"]["x"],wsx)&&same(rec["worldSpace"]["y"],wsy);
        };
        for(unsigned i=0;i<32;++i)if(!check(i,-1,0))return 13;
        for(int i=0;i<7;++i)for(float v:{0.f,-0.f,1.f,-1.f,std::numeric_limits<float>::denorm_min(),
            std::numeric_limits<float>::infinity(),-std::numeric_limits<float>::infinity(),
            std::numeric_limits<float>::quiet_NaN()})if(!check(3,i,v))return 14;
    }
    """
    harness=harness.replace('    const std::string gyroProvider="g",accelProvider="a";',
        probe+checks.replace('// INSERT_SPACES',spaces)+'    const std::string gyroProvider="g",accelProvider="a";')
    assert spaces in harness
    with tempfile.TemporaryDirectory(prefix='ymcc-recipe-') as folder:
        work = Path(folder)
        (work / 'test.cpp').write_text(harness.replace('// INSERT_SAMPLE', sample).replace('// INSERT_EVENT', event).replace('// INSERT_LANE',lane), encoding='utf-8')
        subprocess.run(['cl.exe', '/nologo', '/std:c++20', '/utf-8', '/EHsc', '/O2',
                        f'/I{ROOT / "native"}', f'/I{ROOT / "deps/json"}', 'test.cpp'],
                       cwd=work, check=True, timeout=90)
        output = subprocess.check_output([work / 'test.exe'], cwd=work, timeout=10)
        pairs=[json.loads(line) for line in (work/'recipe-cases.jsonl').read_bytes().splitlines()]
        assert len(pairs)==31
        for original,short in pairs:
            expanded=expand_recipe_receipt(short)
            assert expanded==original and expanded['gyro'] is not expanded['accel']
        assert pairs[0][1]==dict(accelSharedRecipeSchema=2,admissionIndependent=True,gyro=dict(id=''),accel=dict(id=''))
        assert pairs[1][1]['accelSharedRecipeSchema']==1
        print('PASS: 31 Native recipe dictionary cases, exact Python restoration')
        from hashlib import sha256
        from zipfile import ZipFile
        from verify_log_line_locator import verify_line
        archive=work/'sample.zip'
        member='input-capture.jsonl'
        with ZipFile(archive,'x') as z:
            z.writestr(member,output)
        digest=sha256(archive.read_bytes()).hexdigest()
        lines=output.splitlines(keepends=True)
        for i in (32,33,160,161,295,299):
            record=verify_line(archive,digest,member,0,i+1,sum(map(len,lines[:i])),
                               len(lines[i]),sha256(lines[i]).hexdigest(),deck_defaults=True)
            defaults=record['deckSampleDefaultsV1']
            if i in (32,160,295):
                expected={'state':'unmarked'}
                if i in (32,160):
                    expected['contextRefreshV1']='cadence'
                assert defaults==expected,(i,defaults)
                continue
            assert defaults['state']=='restored'
            restored=json.loads(lines[i])
            for key,patch in defaults['byObject'].items():
                obj=restored
                for part in key.split('.'):
                    obj=obj[part]
                marker=obj.pop(patch['removeMarker'])
                if 'axisFields' in patch:
                    assert type(marker) is int and marker==patch['markerValue']==2 and i==299
                    for axis,defaults_for_axis in patch['axisFields'].items():
                        assert not defaults_for_axis.keys() & obj[axis].keys()
                        obj[axis].update(defaults_for_axis)
                else:
                    assert marker is True
                for marker in patch.get('additionalRemoveMarkers',[]):
                    assert obj.pop(marker) is True
                assert not patch['fields'].keys() & obj.keys()
                obj.update(patch['fields'])
            if i==299:
                assert restored['hcMatrixCandidate']['recipeReceipt']==pairs[0][0]
            original=json.loads(lines[32])
            assert restored['event']==original['event'] and restored['testLane']==original['testLane']
            assert restored['hcMatrixCandidate']['motionCapability']==dict(
                original['hcMatrixCandidate']['motionCapability'],controllerSampleObserved=bool(i&1))

    rows = [json.loads(line) for line in output.splitlines()]
    if len(rows) != 300:
        raise AssertionError('missing sample')
    for i, row in enumerate(rows[:32]):
        expected = {
            axis: dict(id=axis[0], sourceSha256='hash', sourceScope='scope', sourcePath='path',
                       validationScope='test', provider=('winrt' if axis == 'accel' and i & 16 else 'sensorapi'), legacyFieldOverride=bool(i & flag))
            for axis, flag in [('gyro', 2), ('accel', 4)]
        }
        expected['admissionIndependent']=True
        actual = row['hcMatrixCandidate']
        receipt = actual['recipeReceipt']
        if ('accelSharedRecipeSchema' in receipt) != (not (i & 16) and bool(i & 2) == bool(i & 4)):
            raise AssertionError(f'wrong sharing decision at {i}')
        restored = dict(actual, recipeReceipt=expand_recipe_receipt(receipt))
        if restored != dict(gyro=dict(gx=1, gy=2, gz=3), accel=dict(x=4, y=5, z=6),
                            resolved=True, providerBindingProven=False, recipeReceipt=expected,
                            motionCapability=dict(active=bool(i & 1))):
            raise AssertionError(f'wrong sample at {i}')
        if ('hcSelectorCandidate' in row) != (i % 2 == 0):
            raise AssertionError(f'wrong selector delta at {i}')
        if i % 2 == 0 and row['hcSelectorCandidate']['effectiveRecipeReceipt'] != expected:
            raise AssertionError(f'incomplete selector at {i}')
    from ai_log_reader import observe_sample_context,sample_recipe_state
    for i in range(294,300):
        short=rows[i]['hcMatrixCandidate']['recipeReceipt']
        assert short['accelSharedRecipeSchema']==(2 if i==299 else 1)
        assert expand_recipe_receipt(short)==pairs[0][0]
        assert sample_recipe_state(rows[i])==('selectorMatch' if i in (294,296,297,298) else 'matrixOnlyCompact')
    from collections import Counter
    context=Counter()
    refresh=[32,160,166,294,296,297,298]
    for i,row in enumerate(rows):
        assert observe_sample_context(context,row)==('refreshRows' if i in refresh else None)
    from input_capture_recipe import expand_sample_event,expand_sample_capability
    for candidate,key in [({},'Incomplete'),({'motionCapability':None},'Invalid'),
                          ({'motionCapability':{'controllerSampleObserved':0}},'Invalid')]:
        counter=Counter()
        observe_sample_context(counter,dict(rows[33],hcMatrixCandidate=candidate))
        assert counter['deckObservation'+key]==1 and not counter['deckObservationBothTrue']
    assert context['deckTextRows']==260 and not context['invalidDeckTextRows']
    assert context['deckObservationBothTrue']==context['deckObservationBothFalse']==134
    for i,row in enumerate(rows[32:],32):
        cap=row['hcMatrixCandidate']['motionCapability']
        assert ('deckTextV1' in cap)==(i!=295 and i not in refresh)
        expected=dict(rows[32]['hcMatrixCandidate']['motionCapability'],controllerSampleObserved=bool(i&1))
        assert expand_sample_capability(row)==expected
        assert cap['controllerSampleObserved'] is bool(i&1) and cap['virtualOutputProven'] is False
    compact_row=rows[33]
    from input_capture_recipe import DECK_IMPL_DEFAULTS,deck_sample_defaults
    cap=compact_row['hcMatrixCandidate']['motionCapability']
    assert cap['deckImplV1'] is True
    for patch in [dict(deckImplV1=1),dict(deckImplV1=False),*({k:v} for k,v in DECK_IMPL_DEFAULTS.items())]:
        bad=dict(compact_row,hcMatrixCandidate=dict(motionCapability=dict(cap,**patch)))
        assert expand_sample_capability(bad) is None
        assert deck_sample_defaults(bad)['state']=='invalid-marker'
    orphan=dict(cap)
    del orphan['deckTextV1']
    assert expand_sample_capability(dict(compact_row,hcMatrixCandidate=dict(motionCapability=orphan))) is None
    legacy=dict(cap)
    del legacy['deckImplV1']
    assert not DECK_IMPL_DEFAULTS.keys() & expand_sample_capability(
        dict(compact_row,hcMatrixCandidate=dict(motionCapability=legacy))).keys()
    for patch in [dict(reason='duplicate'),dict(verificationScope='duplicate'),dict(schema=True),
                  dict(controllerProvider='other'),dict(sourceRoute=[]),dict(deckTextV1=1)]:
        matrix=compact_row['hcMatrixCandidate']
        bad=dict(compact_row,hcMatrixCandidate=dict(matrix,motionCapability=dict(matrix['motionCapability'],**patch)))
        assert expand_sample_capability(bad) is None
        counts=Counter()
        observe_sample_context(counts,bad)
        assert counts['invalidDeckTextRows']==1
    for changes in [dict(inputSource='other'),dict(deckContextRefreshV1=True),dict(kind='other')]:
        assert expand_sample_capability(dict(compact_row,**changes)) is None
    for observation,key in [({},'Incomplete'),({'sampleObserved':1},'Invalid'),({'sampleObserved':False},'Conflict')]:
        counts=Counter()
        observe_sample_context(counts,dict(compact_row,controllerMotion=observation))
        assert counts['deckObservation'+key]==1 and not counts['deckObservationBothTrue']
    from input_capture_recipe import expand_sample_lane
    assert context['deckLaneRows']==260 and not context['invalidDeckLaneRows']
    for i,row in enumerate(rows):
        assert ('deckLaneV1' in row['testLane'])==(i>=32 and i!=295 and i not in refresh)
        assert expand_sample_lane(row)==rows[0]['testLane']
    for patch in [dict(inputSource='other'),dict(kind='other'),dict(deckContextRefreshV1=True),
                  dict(deckRefreshReasonV1='gap'),*(dict(testLane=dict(rows[33]['testLane'],**v))
                  for v in [dict(deckLaneV1=1),dict(pairProven=0),dict(motionTriggered=True),
                            dict(proofId='other'),dict(selectorBound=False)])]:
        invalid=dict(rows[33],**patch)
        assert expand_sample_lane(invalid) is None
        counts=Counter()
        observe_sample_context(counts,invalid)
        assert counts['invalidDeckLaneRows']==1
    assert context['deckZeroAxesRows']==260 and not context['invalidDeckZeroAxesRows']
    for i,row in enumerate(rows):
        assert ('deckZeroAxesV1' in row['event'])==(i>=32 and i!=295 and i not in refresh)
        assert expand_sample_event(row)==rows[0]['event']
    compact=rows[33]
    for patch in [dict(inputSource='none'),dict(imu={}),dict(deckContextRefreshV1=True),
                  *(dict(event=dict(compact['event'],**bad)) for bad in
                    [dict(gyro={}),dict(accel={}),dict(deckZeroAxesV1=1),dict(activeBindingGeneration=True),
                     dict(activeBindingGeneration=1<<64),dict(sameBindingGeneration=True),dict(currentBindingGeneration=0)])]:
        invalid=dict(compact,**patch)
        assert expand_sample_event(invalid) is None
        bad_counts=Counter()
        observe_sample_context(bad_counts,invalid)
        assert bad_counts['invalidDeckZeroAxesRows']==1
    assert context['refreshRows']==len(refresh) and not context['invalidRefreshRows']
    assert [(i,r['deckRefreshReasonV1']) for i,r in enumerate(rows) if 'deckRefreshReasonV1' in r]==[
        (32,'cadence'),(160,'cadence'),(166,'gap'),(294,'cadence'),(296,'cadence'),
        (297,'clock-regression'),(298,'revision')]
    assert context['refreshCadence']==4 and context['refreshGap']==1
    assert context['refreshClockRegression']==1 and context['refreshRevision']==1
    assert [i for i,r in enumerate(rows) if r.get('deckContextRefreshV1') is True]==refresh
    assert [i for i,r in enumerate(rows) if 'testLaneConfig' in r]==sorted([0,175]+refresh)
    changes=[i for i,r in enumerate(rows[32:],32) if 'hcSelectorCandidate' in r]
    assert changes==sorted([180,200,202,204]+refresh),changes
    for i in range(199,206):
        effective=rows[max(j for j in changes if j<=i)]['hcSelectorCandidate']['effectiveRecipeReceipt']
        assert effective==expand_recipe_receipt(rows[i]['hcMatrixCandidate']['recipeReceipt'])
        assert effective['gyro']['provider']==('winrt' if i in (200,201) else 'sensorapi')
        assert effective['accel']['provider']==('winrt' if i in (202,203) else 'sensorapi')
    for i in refresh:
        assert rows[i]['testLaneConfig']['motionEnabled']==(i<175)
        receipt=rows[i]['hcMatrixCandidate']['recipeReceipt']
        assert rows[i]['hcSelectorCandidate']['effectiveRecipeReceipt']==expand_recipe_receipt(receipt)
        assert ('accelSharedRecipeSchema' in receipt)==(i>=180)
    print('PASS: 2688 candidate cases, 32 space guards, 56 space values, 640 capability combinations, 32768 event combinations + 12 clock exceptions, 4096 lane combinations, 300 samples, one recipe per sample; Deck refresh rows',refresh)


if __name__ == '__main__':
    run()
