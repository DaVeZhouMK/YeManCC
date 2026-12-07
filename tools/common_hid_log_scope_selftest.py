"""Compile the actual Common HID log producer with inert I/O ports (MSVC)."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import zipfile

from ai_log_reader import common_hid_read_scope_projection, iter_ai_records
from log_frequency_selftest import ROOT, extract


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output-dir', type=Path, required=True)
    out = parser.parse_args().output_dir.resolve()
    out.mkdir(parents=True, exist_ok=False)
    runtime_file = ROOT / 'native/controller_hid_source_runtime.h'
    main_file = ROOT / 'native/main.cpp'
    index_file = ROOT / 'native/log_ai_index.h'
    scope = ROOT / 'native/input_host_diagnostic_dispatch.h'
    json_file = ROOT / 'deps/json/json.hpp'
    inputs = {p: p.read_bytes() for p in (runtime_file, main_file, index_file, scope, json_file, Path(__file__).resolve())}
    runtime, index = (inputs[p].decode('utf-8').replace('\r\n', '\n') for p in (runtime_file, index_file))
    start = index.index('        {"commonHidReadScope",')
    end = index.index('        {"xinputAnalogZeros",', start)
    code = r'''
#include "json.hpp"
#include "input_host_diagnostic_dispatch.h"
#include <iostream>
using json=nlohmann::json;
using EvidenceJson=json;
using DWORD=unsigned long;
using ULONGLONG=unsigned long long;
static DWORD lastError=77;
static ULONGLONG tick=50000;
static bool enabled=true;
static unsigned clocks=0,registrations=0;
static json rows=json::array();
static DWORD GetLastError(){return lastError;}
static void SetLastError(DWORD e){lastError=e;}
static ULONGLONG GetTickCount64(){++clocks;return tick;}
static bool domainLogEnabled(const char*){return enabled;}
struct Epoch {unsigned slot=1,power=2,topology=3,identity=4;};
namespace isolationDirect {
    static unsigned reportSequence=1;
    static struct Port {
        unsigned lastError=5;
        bool bound() const {return true;}
        bool pending() const {return false;}
    } port;
    static struct Reader {const Port& port() const {return isolationDirect::port;}} reader;
}
using UINT=unsigned int;
using HWND=void*;
struct RAWINPUTDEVICE {unsigned short usUsagePage, usUsage; DWORD dwFlags; HWND hwndTarget;};
constexpr DWORD RIDEV_INPUTSINK=0x100, ERROR_SUCCESS=0;
static int sinkWindow, mainWindow;
static HWND g_rawInputSinkHwnd=&sinkWindow, g_hwnd=&mainWindow;
static bool registrationReadOk=false;
static UINT GetRegisteredRawInputDevices(RAWINPUTDEVICE* out, UINT* count, UINT) {
    ++registrations;
    if(!registrationReadOk) { *count=40; lastError=5; return ~0u; }
    out[0]={1,5,RIDEV_INPUTSINK,g_rawInputSinkHwnd}; *count=1; return 1;
}
static bool IsWindow(HWND window){return window==g_rawInputSinkHwnd;}
static DWORD GetWindowThreadProcessId(HWND,DWORD* pid){*pid=37;return 42;}
''' + extract(inputs[main_file].decode('utf-8-sig'), 'static json gamepadRawInputRegistrationEvidence(') + r'''
static void appendNativeLifecycleLog(const char* event,const json& row){
    if(!ymcc::inputHost::diagnostics::Scope::active())throw std::logic_error("scope missing");
    auto record=row;record["event"]=event;rows.push_back(record);lastError=16;
}
''' + runtime[runtime.index('enum class PipelineStage'):runtime.index('// Physical reading is independent')] + '\n' + \
        extract(runtime, 'struct EligibilityEvidence {') + ';\n' + \
        runtime[runtime.index('enum class ReadObservation'):runtime.index('} // namespace ymccCommonHid\n',
            runtime.index('enum class ReadObservation'))] + '\n' + r'''
int main(){
    Epoch epoch;
    EligibilityEvidence eligibility{1,1};
    const auto read=[&](auto reason){observeRead(reason,epoch,true,true,false,false,&eligibility);};
    using R=ReadObservation;
    read(R::AwaitingHid);
    if(rows.size()!=1||clocks!=1||registrations!=1||lastError!=77)return 1;
    observePipeline(PipelineStage::Observed,19);
    tick+=9999;read(R::AwaitingHid);
    if(rows.size()!=1||registrations!=1)return 2;
    ++tick;read(R::AwaitingHid);
    if(rows.size()!=2||registrations!=2||lastError!=77)return 3;
    eligibility={3,1};tick+=999;read(R::AwaitingHid);
    if(rows.size()!=2)return 4;
    ++tick;read(R::AwaitingHid);
    if(rows.size()!=3||registrations!=3)return 5;
    enabled=false;tick+=10000;read(R::SessionInactive);
    if(rows.size()!=3||registrations!=3||clocks!=5||lastError!=77)return 6;
    const json legacyFailure=gamepadRawInputRegistrationEvidence();
    registrationReadOk=true;
    const json legacySuccess=gamepadRawInputRegistrationEvidence(), compactSuccess=gamepadRawInputRegistrationEvidence(true);
    if(registrations!=6||lastError!=77)return 7;
    enabled=true;
    const auto inactive=[&]{observeRead(R::SessionInactive,epoch,true,false,false,false);};
    inactive();
    if(rows.size()!=4||registrations!=7)return 8;
    tick+=10000;inactive();
    if(rows.size()!=4||registrations!=7)return 9;
    observePipeline(PipelineStage::SessionInactive);inactive();
    if(rows.size()!=5||registrations!=8||lastError!=77)return 10;
    const json index={
''' + index[start:end] + r'''
    };
    std::cout<<json{{"rows",rows},{"index",index},{"legacyFailure",legacyFailure},
        {"legacySuccess",legacySuccess},{"compactSuccess",compactSuccess}}.dump()<<'\n';
}
'''
    (out / 'test.cpp').write_text(code, encoding='utf-8')
    vcvars = Path(r'C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat')
    cmd = (f'call "{vcvars}" >nul && cl /nologo /std:c++20 /EHsc /utf-8 /MT /W4 /WX '
           f'/I"{json_file.parent}" /I"{scope.parent}" test.cpp /Fetest.exe')
    with (out / 'compile.log').open('wb') as log:
        subprocess.run(f'"{os.environ["COMSPEC"]}" /d /c {cmd}', cwd=out,
                       stdout=log, stderr=subprocess.STDOUT, timeout=90, check=True)
    result = subprocess.run([out / 'test.exe'], cwd=out, capture_output=True, timeout=10)
    (out / 'native-result.json').write_bytes(result.stdout)
    result.check_returncode()
    raw = json.loads(result.stdout)
    rows = raw['rows']
    decoded = [common_hid_read_scope_projection(row) for row in rows]
    spec = raw['index']['commonHidReadScope']
    assert [row['observationKind'] for row in decoded] == [
        'first-or-changed', 'steady-sample', 'first-or-changed', 'first-or-changed', 'pipeline-update']
    for ordinal, (row, view) in enumerate(zip(rows, decoded, strict=True)):
        assert view['state'] == 'restored' and row[spec['markerField']] == spec['markerValue']
        defaults = spec['registrationDefaults']['fields']
        assert view['fields'] == spec['topLevelDefaults']
        expected = dict(spec['nestedDefaults'], registration=defaults)
        expected['eligibility'] = dict(expected['eligibility'], captureEnabled=True if ordinal < 3 else None,
            externalPriorityPermits=False if ordinal == 2 else None, physicalReleasePermits=None, fseActive=None)
        assert view['nestedFields'] == expected
        assert row['eligibility'] == dict(evaluatedMask=(1, 1, 3, 0, 0)[ordinal], valueMaskV1=int(ordinal < 3))
        compact = row['registration'].copy()
        assert compact.pop('commonHidRegistrationV1') == 1
        assert dict(compact, **defaults) == raw['legacyFailure' if ordinal < 3 else 'legacySuccess']
        if ordinal < 3:
            assert compact['readOk'] is False and compact['readError'] == 5 and compact['requiredOrReturnedCount'] == 40
        assert row['isolationSharedReader']['lastError'] == 5
    compact = raw['compactSuccess'].copy()
    assert compact.pop('commonHidRegistrationV1') == 1
    assert dict(compact, **spec['registrationDefaults']['fields']) == raw['legacySuccess']
    assert compact['readOk'] is True and compact['gamepadRegistrations'][0]['usage'] == 5
    assert rows[1]['pipeline']['lastObservedSequence'] == 19 and rows[1]['pipeline']['reportsObserved'] == 1
    assert rows[4]['pipeline']['sessionInactive'] == rows[3]['pipeline']['sessionInactive'] + 1
    member = 'native-detail.log'
    conflict = dict(rows[2], eligibility=dict(rows[2]['eligibility'], externalPriorityPermits=False))
    invalid = dict(rows[4], applicableSession=True, selected=False)
    zip_rows = [*rows, conflict, invalid]
    lines = [(json.dumps(row, separators=(',', ':')) + '\n').encode() for row in zip_rows]
    bundle, control = out / 'common-hid.zip', out / 'control.zip'
    with zipfile.ZipFile(bundle, 'w', compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr(member, b''.join(lines))
    with zipfile.ZipFile(control, 'w') as archive:
        archive.writestr(member, '{}\n')
    records = [r for r in iter_ai_records(bundle) if r.get('record') == 'json_record']
    assert [r['value'] for r in records] == zip_rows
    assert [r['commonHidReadScope'] for r in records] == [
        *decoded, {'state': 'conflicting-inline-eligibility-fields'}, {'state': 'invalid-pipeline-update-context'}]
    audit = out / 'joint-audit'
    command = '''& $env:YMCC_TEST_WRAPPER -Zip @($env:YMCC_TEST_ZIP, $env:YMCC_TEST_CONTROL) `
      -OutputDirectory $env:YMCC_TEST_AUDIT'''
    with (out / 'joint-audit.log').open('wb') as log:
        subprocess.run(['pwsh', '-NoProfile', '-Command', command], cwd=out, env={**os.environ,
            'YMCC_TEST_WRAPPER': str(ROOT / 'tools/Invoke-JointLogAudit.ps1'), 'YMCC_TEST_ZIP': str(bundle),
            'YMCC_TEST_CONTROL': str(control), 'YMCC_TEST_AUDIT': str(audit)}, stdout=log,
            stderr=subprocess.STDOUT, timeout=90, check=True)
    lane = json.loads((audit / 'ai-handoff.json').read_bytes())['lane']
    assert lane['checks']['commonHidReadScopeEncodingWitnesses'] == 'verified'
    sha = hashlib.sha256(bundle.read_bytes()).hexdigest()
    observations, = lane['commonHidReadObservationsV1']['byArchiveSha256'][sha]
    assert (observations['member'], observations['archiveEntryOccurrence']) == (member, 0)
    by_kind = {}
    for group in observations['groups']:
        kind = group['observationKind']
        by_kind[kind] = by_kind.get(kind, 0) + group['rows']
    assert by_kind == {'first-or-changed': 3, 'steady-sample': 1, 'pipeline-update': 1, 'unverified-kind': 2}
    pipeline, = [g for g in observations['groups'] if g['observationKind'] == 'pipeline-update']
    assert (pipeline['reportedReason'], pipeline['selection'], pipeline['physicalLineBytes']) == (
        'session-inactive', 'reported-not-selected', len(lines[4]))
    assert pipeline['example'] == dict(line=5, byteOffset=sum(map(len, lines[:4])), byteLength=len(lines[4]),
                                      rawLineSha256=hashlib.sha256(lines[4]).hexdigest())
    volume, = lane['commonHidReadScopeEncodingV1']['byArchiveSha256'][sha]
    assert volume['member'] == member and volume['archiveEntryOccurrence'] == 0
    groups = {g['encodingState']: g for g in volume['groups']}
    assert set(groups) == {'restored-with-eligibility-v1-and-registration-v1', 'conflicting-inline-eligibility-fields',
                           'invalid-pipeline-update-context'}
    for state, ordinal, count in (('restored-with-eligibility-v1-and-registration-v1', 0, 5),
                                  ('conflicting-inline-eligibility-fields', 5, 1), ('invalid-pipeline-update-context', 6, 1)):
        group = groups[state]
        assert group['rows'] == count
        assert group['example'] == dict(line=ordinal + 1, byteOffset=sum(map(len, lines[:ordinal])),
            byteLength=len(lines[ordinal]), rawLineSha256=hashlib.sha256(lines[ordinal]).hexdigest())
    assert all(path.read_bytes() == before for path, before in inputs.items())
    report = dict(passed=True, nativeRows=len(rows), noDeviceIo=True, jointAuditVerified=True,
                  zipSha256=sha, conflictControls=2, verifiedRawLineWitnesses=4, observationRowsByKind=by_kind,
                  inputs={str(p): hashlib.sha256(b).hexdigest() for p, b in inputs.items()})
    (out / 'receipt.json').write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
    print(json.dumps(report))


if __name__ == '__main__':
    main()
