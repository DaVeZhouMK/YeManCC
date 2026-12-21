"""Run with Python from an x64 MSVC developer prompt. No hardware or live logs."""
import json
from pathlib import Path
import subprocess
import tempfile

from input_capture_recipe import expand_recipe_receipt

ROOT = Path(__file__).resolve().parents[1]

HARNESS = r'''
#include "input_capture_recipe_log.h"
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
json inputCaptureMotionCapabilityReceipt(Meta, bool active) { return {{"active",active}}; }
json inputCaptureCandidateMatrixReceipt(Meta m, bool compactSample) {
    ++calls;
    json r;
    for (bool gyro : {true,false}) {
        r[gyro?"gyro":"accel"]={{"id",gyro?"g":"a"},{"sourceSha256","hash"},
            {"sourceScope","scope"},{"sourcePath","path"},{"validationScope","test"},
            {"provider",gyro?m.gyroFamily:m.accelFamily},{"legacyFieldOverride",gyro?m.gyroHcLegacyFields:m.accelHcLegacyFields}};
    }
    if (compactSample) ymcc::inputCaptureRecipeLog::compact(r);
    return r;
}
int main() {
    for (int i=0; i<32; ++i) {
        calls=0;
        g_hcMotionSelector.selectorId=std::to_string(i/8);
        sensorMeta={bool(i&2),bool(i&4),"sensorapi",(i&16)?"winrt":"sensorapi"};
        if(i&1) controllerMotion=1; else controllerMotion.reset();
        json rec;
        // INSERT_SAMPLE
        if(calls!=1) return 2;
        std::cout<<rec.dump()<<'\n';
    }
}
'''


def run():
    source = (ROOT / 'native/main.cpp').read_text(encoding='utf-8-sig')
    start = source.index('json hcCandidateObj =', source.index('if (wantFullSample)'))
    end = source.index('json eventObj =', start)
    delta = source.index('auto& sampleRecipe = hcCandidateObj.at("recipeReceipt");', end)
    stop = source.index('const char testLaneFlagText[]', delta)
    sample = source[start:end] + source[delta:stop]
    with tempfile.TemporaryDirectory(prefix='ymcc-recipe-') as folder:
        work = Path(folder)
        (work / 'test.cpp').write_text(HARNESS.replace('// INSERT_SAMPLE', sample), encoding='utf-8')
        subprocess.run(['cl.exe', '/nologo', '/std:c++20', '/utf-8', '/EHsc', '/O2',
                        f'/I{ROOT / "native"}', f'/I{ROOT / "deps/json"}', 'test.cpp'],
                       cwd=work, check=True, timeout=90)
        output = subprocess.check_output([work / 'test.exe'], cwd=work, timeout=10)
    rows = [json.loads(line) for line in output.splitlines()]
    if len(rows) != 32:
        raise AssertionError('missing sample')
    for i, row in enumerate(rows):
        expected = {
            axis: dict(id=axis[0], sourceSha256='hash', sourceScope='scope', sourcePath='path',
                       validationScope='test', provider=('winrt' if axis == 'accel' and i & 16 else 'sensorapi'), legacyFieldOverride=bool(i & flag))
            for axis, flag in [('gyro', 2), ('accel', 4)]
        }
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
    print('PASS: 32 samples, 16 selector deltas, one recipe per sample')


if __name__ == '__main__':
    run()
