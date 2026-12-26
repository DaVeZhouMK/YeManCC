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
json inputCaptureMotionCapabilityReceipt(Meta, bool active) {
    if(!useDeckCapability)return {{"active",active}};
    return {{"schema",1},{"deviceClass","HandheldCompanion.Devices.SteamDeck"},
        {"controllerProvider","neptune-hid"},{"sourceRoute","controller-specific"},
        {"controllerSampleObserved",active},{"virtualOutputProven",false},
        {"reason","controller-route-implemented;fresh-selected-source-and-runtime-owner-still-required"},
        {"verificationScope","software-route-and-current-model-binding;not-physical-or-output-acceptance"}};
}
json inputCaptureCandidateMatrixReceipt(Meta m, bool compactSample) {
    ++calls;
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
        // INSERT_SAMPLE
        rec["controllerMotion"]={{"sampleObserved",controllerMotion.has_value()}};
        rec["kind"]="sample";
        rec["inputSource"]="neptune-hid";
        const ULONGLONG gyroSequence=0,accelSequence=0,gyroRejectedSamples=0,accelRejectedSamples=0,
            gyroTimestamp100ns=0,accelTimestamp100ns=0,gyroReceiptTick=0,accelReceiptTick=0,
            gyroBindingGeneration=0,accelBindingGeneration=0,activeBindingGeneration=2;
        const double gyroTimeOfDayMs=0,accelTimeOfDayMs=0;
        const bool sameBindingGeneration=false,currentBindingGeneration=false;
        // INSERT_EVENT
        if(i==0){
            const auto full=rec.at("event");
            const auto unchanged=[](json copy){
                const auto before=copy.dump();
                ymcc::inputCaptureRecipeLog::compactDeckEvent(copy);
                return before==copy.dump();
            };
            for(const auto axis:{"gyro","accel"}){
                for(const auto& field:full.at(axis).items()){
                    auto changed=full;
                    changed[axis][field.key()]=1u;
                    if(!unchanged(changed))return 3;
                    changed[axis].erase(field.key());
                    if(!unchanged(changed))return 4;
                }
                auto extra=full;
                extra[axis]["additional"]=0u;
                if(!unchanged(extra))return 5;
                for(const json& value:{json(-0.0),json(0),json(false),json(nullptr),json(1.5)}){
                    auto wrong=full;
                    wrong[axis]["hcTimeOfDayMs"]=value;
                    if(!unchanged(wrong))return 6;
                }
            }
            for(const auto key:{"sameBindingGeneration","currentBindingGeneration","activeBindingGeneration"}){
                auto bad=full;
                bad[key]=true;
                if(!unchanged(bad))return 7;
            }
        }
        if(i==32){
            const auto original=rec.at("hcMatrixCandidate").at("motionCapability");
            for(const auto key:{"schema","deviceClass","controllerProvider","sourceRoute","reason","verificationScope","deckTextV1"}){
                auto bad=original;
                bad[key]="changed";
                const auto before=bad.dump();
                ymcc::inputCaptureRecipeLog::compactDeckCapabilityText(bad);
                if(bad.dump()!=before)return 8;
            }
        }
        if(calls!=1) return 2;
        std::cout<<rec.dump()<<'\n';
    }
}
'''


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
    start=source.index('json eventObj =',source.index('if (wantFullSample)'))
    stop=source.index('eventObj["activeBindingGeneration"] = activeBindingGeneration;',start)
    owner=source.index('rec["event"] = std::move(eventObj);',stop)
    guard=source.index('if (!(gyroSequence != 0 || accelSequence != 0)) {',owner)
    event=source[start:source.index('\n',stop)]+source[owner:source.index('\n',owner)]+source[guard:source.index('\n        }',guard)+10]
    with tempfile.TemporaryDirectory(prefix='ymcc-recipe-') as folder:
        work = Path(folder)
        (work / 'test.cpp').write_text(HARNESS.replace('// INSERT_SAMPLE', sample).replace('// INSERT_EVENT', event), encoding='utf-8')
        subprocess.run(['cl.exe', '/nologo', '/std:c++20', '/utf-8', '/EHsc', '/O2',
                        f'/I{ROOT / "native"}', f'/I{ROOT / "deps/json"}', 'test.cpp'],
                       cwd=work, check=True, timeout=90)
        output = subprocess.check_output([work / 'test.exe'], cwd=work, timeout=10)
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
    from ai_log_reader import observe_sample_context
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
    print('PASS: 300 samples, one recipe per sample; Deck refresh rows',refresh)


if __name__ == '__main__':
    run()
