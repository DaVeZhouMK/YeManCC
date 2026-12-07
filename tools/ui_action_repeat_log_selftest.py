"""Compile the current UI emitter with in-memory ports; verify the log/IPC contract."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import zipfile

from log_frequency_selftest import ROOT, extract
from ai_log_reader import native_ui_action_link_projection
from log_lane_audit import audit_zip
from verify_log_decision_summary import verify_lane_finding_locations


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output-dir', required=True, type=Path)
    out = parser.parse_args().output_dir.resolve()
    out.mkdir(parents=True, exist_ok=False)
    path = ROOT / 'native/main.cpp'
    signature = ('static void gamepadEmitUiAction(const char* action, bool repeat = false, ULONGLONG heldMs = 0,\n'
                 '                               const UiActionSharedHidSample& sample = {},\n'
                 '                               const ymcc::touchhaptic::SourceToken* confirmSource = nullptr) {')
    def read_emitter():
        source = path.read_text(encoding='utf-8-sig')
        body_start = source.index(signature) + len(signature) - 1
        return signature[:-1] + extract(source[body_start:], '{')

    emitter = read_emitter()
    source = path.read_text(encoding='utf-8-sig')
    ticket = extract(source, 'struct KeyFeedbackConfirm {')
    base_selector = extract(source, 'static bool nativeLifecycleEventIsBase(const char* event) {')
    drop_branch = ('if (std::strcmp(event,"gamepad-ui-input-dropped")==0)\n'
                   '            return ymcc::logging::uiAdmissionDropIsDetail(detail);')
    streaming = extract(source, 'static bool nativeLifecycleRecordIsStreaming(const char* event, const json& detail) {')
    if streaming.count(drop_branch) != 1:
        raise ValueError('Expected exactly one production admission-drop dispatch')
    code = r'''
#include "json.hpp"
#include "log_frequency_policy.h"
#include <atomic>
#include <cstring>
#include <iostream>
#include <optional>
#include <vector>
using json=nlohmann::json;
using ULONGLONG=unsigned long long;
using HWND=unsigned;
namespace ymcc::touchhaptic {struct SourceToken {unsigned power=1;bool ready()const{return true;}};}
namespace ymcc::sleeppower {struct SharedPowerV1 {unsigned generation=1,suspendSerial=0,observedNotificationSequence=0;};}
struct UiActionSharedHidSample {ULONGLONG sequence=0,observedTick=0;};
static unsigned g_hwnd=1;
static bool child=false,eligible=true,failLog=false;
static unsigned childEvents=0;
static unsigned windowLogReads=0, eligibilityReads=0;
static std::atomic<unsigned> g_uiActionSeq{0},g_inputHostGameMotorBindingGeneration{0},g_keyFeedbackConfirmEpoch{0};
static std::atomic<int> g_keyFeedbackStrength{0};
static std::atomic<bool> g_domainLogEnabled[]{false,true},g_keyFeedbackSoundEnabled{false};
static std::vector<json> records,ipc;
static bool radialHasInputOwner(){return false;}
static bool customSteamLibraryInputSuppressed(){return child;}
static bool IsWindow(unsigned){++windowLogReads;return true;}
static bool IsWindowVisible(unsigned){++windowLogReads;return true;}
static bool IsIconic(unsigned){++windowLogReads;return false;}
static bool focusMainWindowIsForeground(){return true;}
static bool gamepadUiInputEligible(){++eligibilityReads;return eligible;}
static const std::string& gamepadUiSessionKey(){static const std::string key="4:5";return key;}
''' + base_selector + r'''
static bool admissionDropIsStreaming(const char* event,const json& detail){
    ''' + drop_branch + r'''
    return false;
}
static std::vector<std::string> dropLanes;
static void appendNativeLifecycleLog(const char* event,const json& detail){
    if(failLog)throw std::runtime_error("log port failed");
    records.push_back({{"event",event},{"detail",detail}});
    if(std::strcmp(event,"gamepad-ui-input-dropped")==0){
        using namespace ymcc::logging;
        const auto lane=nativeLane(nativeLifecycleEventIsBase(event),admissionDropIsStreaming(event,detail),
                                   g_domainLogEnabled[1].load());
        dropLanes.push_back(lane==NativeLane::event?"resident":lane==NativeLane::detail?"detail":"suppressed");
    }
}
static bool customSteamLibrarySendSemanticAction(const char*,bool){++childEvents;return true;}
static struct {struct Sample{unsigned session;};std::optional<Sample> snapshot() const {return std::nullopt;}} g_gameOverlay;
static bool captureSharedPowerLifecycle(ymcc::sleeppower::SharedPowerV1&){return true;}
static ULONGLONG GetTickCount64(){return 55;}
''' + ticket + r''';
static std::optional<KeyFeedbackConfirm> g_keyFeedbackConfirm;
static void ipc_emit(const char* event,const json& detail){ipc.push_back({{"event",event},{"detail",detail},{"logCount",records.size()}});}
''' + emitter + r'''
int main(){
    gamepadEmitUiAction("nav-down",false,0,{9,10});
    gamepadEmitUiAction("nav-down",true,450,{9,10});
    eligible=false;gamepadEmitUiAction("nav-down",true,500);eligible=true;
    child=true;gamepadEmitUiAction("nav-down",true,550);child=false;
    failLog=true;gamepadEmitUiAction("nav-down",true,600);failLog=false;
    child=true;gamepadEmitUiAction("nav-down",false);child=false;
    eligible=false;gamepadEmitUiAction("nav-down",false);
    g_domainLogEnabled[1]=false;
    gamepadEmitUiAction("nav-down",true);gamepadEmitUiAction("nav-down",false);
    eligible=true;
    gamepadEmitUiAction("nav-down",true,650,{9,10});
    ymcc::touchhaptic::SourceToken source;
    g_keyFeedbackSoundEnabled=true;g_keyFeedbackStrength=1;
    gamepadEmitUiAction("confirm",false,0,{9,10},&source);
    child=true;gamepadEmitUiAction("nav-down",true,700);
    std::cout<<json{{"records",records},{"ipc",ipc},{"childEvents",childEvents},{"dropLanes",dropLanes},
        {"windowLogReads",windowLogReads},{"eligibilityReads",eligibilityReads},
        {"hapticConfirmedSequence",g_keyFeedbackConfirm?g_keyFeedbackConfirm->sequence:0}}.dump()<<'\n';
}
'''
    (out / 'test.cpp').write_text(code, encoding='utf-8')
    recipe = json.loads((ROOT / 'tools/ymcc_sim/global/decky-update-recovery/native-launch-noio/native-tools.json')
                        .read_text(encoding='utf-8-sig'))['native']
    cmd = [recipe['compiler'], '/nologo', '/std:c++20', '/EHsc', '/utf-8', '/MT', '/W4', '/WX',
           *[f'/I{directory}' for directory in recipe['include']], f'/I{ROOT / "deps/json"}', f'/I{ROOT / "native"}',
           'test.cpp', '/Fetest.exe', '/link', *[f'/LIBPATH:{directory}' for directory in recipe['lib']]]
    with (out / 'compile.log').open('wb') as log:
        subprocess.run(cmd, cwd=out, stdout=log, stderr=subprocess.STDOUT, timeout=90, check=True)
    result = subprocess.run([out / 'test.exe'], cwd=out, capture_output=True, timeout=10, check=True)
    (out / 'native-result.json').write_bytes(result.stdout)
    raw = json.loads(result.stdout)
    assert len(raw['records']) == 7 and len(raw['ipc']) == 5 and raw['childEvents'] == 3
    assert raw['windowLogReads'] == 9 and raw['eligibilityReads'] == 12
    for i, repeat in enumerate((False, True)):
        log, sent = raw['records'][i], raw['ipc'][i]
        assert log['event'] == 'gamepad-ui-input-emitted' and sent['event'] == 'gamepad.ui-input'
        assert log['detail']['repeat'] is sent['detail']['repeat'] is repeat and sent['logCount'] == i + 1
        row = dict(log['detail'], event=log['event'], pid=4)
        assert 'uiActionLink' not in row
        assert row['uiActionLinkV3'] == ['5', i + 1]
        link = native_ui_action_link_projection(row)['fields']['uiActionLink']
        assert link['sequence'] == sent['detail']['uiSeq'] == i + 1
        assert link['session'] == sent['detail']['provenance']['session']
    assert 'sharedHidSample' in raw['records'][0]['detail'] and 'sharedHidSample' not in raw['records'][1]['detail']
    assert raw['records'][2]['event'] == 'gamepad-ui-input-dropped' and raw['records'][2]['detail']['repeat'] is True
    assert raw['records'][3]['detail']['target'] == 'custom-steam-library' and raw['records'][3]['detail']['repeat'] is True
    assert raw['records'][4]['detail']['target'] == 'custom-steam-library' and raw['records'][4]['detail']['repeat'] is False
    assert raw['dropLanes'] == ['detail', 'resident', 'resident']  # Disabled repeat never reaches append.
    for record in raw['records'][2:]:
        assert not {'uiActionLink', 'uiActionLinkV2', 'uiActionLinkV3', 'sharedHidSample'} & record['detail'].keys()
    assert raw['ipc'][2]['detail']['repeat'] is True and raw['ipc'][2]['detail']['uiSeq'] == 3
    assert raw['ipc'][3]['detail']['repeat'] is True and raw['ipc'][3]['detail']['uiSeq'] == 4
    assert raw['ipc'][3]['detail']['heldMs'] == 650 and raw['ipc'][3]['logCount'] == 7
    assert raw['ipc'][4]['detail']['uiSeq'] == raw['hapticConfirmedSequence'] == 5
    assert raw['ipc'][4]['detail']['provenance']['keyFeedbackConfirm'] is True
    assert raw['ipc'][4]['detail']['provenance']['keyFeedbackPower'] == [1, 0, 0]

    repeated, refused = [dict(record['detail'], event=record['event']) for record in (raw['records'][2], raw['records'][5])]
    assert repeated['uiAdmissionDropLaneV1'] == refused['uiAdmissionDropLaneV1'] == 1
    assert refused['uiAdmissionWindowObservedAfterDecision'] is True
    assert refused['reason'] == 'not-foreground' and refused['windowValid'] is True
    legacy = {k: v for k, v in repeated.items() if k != 'uiAdmissionDropLaneV1'}
    malformed = dict(refused, uiAdmissionDropLaneV1=True)
    malformed_repeat = dict(repeated, repeat=1)
    for swapped in (False, True):
        package = out / ('swapped.zip' if swapped else 'correct.zip')
        low, detail = (repeated, refused) if swapped else (refused, repeated)
        with zipfile.ZipFile(package, 'w') as archive:
            for member, rows in (('native-lifecycle.log', [legacy, malformed_repeat, low]),
                                 ('native-detail.log', [malformed, detail])):
                archive.writestr(member, ''.join(json.dumps(row) + '\n' for row in rows))
        report = audit_zip(package, {'baseEvents': ['gamepad-ui-input-dropped']})
        findings = {(x['file'], x['kind']): x for x in report['violations']}
        assert set(findings) == ({('native-lifecycle.log', 'ui-admission-repeat-in-native-low'),
                                  ('native-detail.log', 'ui-admission-refusal-in-native-detail')} if swapped else set())
        if swapped:
            for key, row, line in ((('native-lifecycle.log', 'ui-admission-repeat-in-native-low'), repeated, 3),
                                  (('native-detail.log', 'ui-admission-refusal-in-native-detail'), refused, 2)):
                finding = findings[key]
                assert finding['exampleLines'] == [line], finding
                witness, = finding['rawLineWitnesses']['rows']
                assert witness['rawLineSha256'] == hashlib.sha256((json.dumps(row) + '\n').encode()).hexdigest()
            verified = verify_lane_finding_locations({'archives': [report]}, [package])
            assert verified['countsByState'] == {'verified-rule-and-bytes': 2}, verified
    assert read_emitter() == emitter
    assert extract(path.read_text(encoding='utf-8-sig'), 'struct KeyFeedbackConfirm {') == ticket
    receipt = dict(passed=True, noDeviceIo=True, extractedEmitterSha256=hashlib.sha256(emitter.encode()).hexdigest())
    (out / 'receipt.json').write_text(json.dumps(receipt, indent=2)+'\n', encoding='utf-8')
    print(json.dumps(receipt))


if __name__ == '__main__':
    main()
