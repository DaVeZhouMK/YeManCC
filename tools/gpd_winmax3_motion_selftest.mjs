// Compile the production identity, selector, transform and source checks; no devices or app startup.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { extract } from './fixtures/legion_motion_consumer/extract_main.mjs';
import { calibrationToolchainPreamble } from './fixtures/hc_reviewed_calibration/toolchain.mjs';
import { buildMotionArtifacts } from './lib/hc_motion_catalog.mjs';

const repo = path.resolve(import.meta.dirname, '..');
const read = file => fs.readFileSync(path.join(repo, file), 'utf8');
assert(process.argv.length === 4 && process.argv[2] === '--out', 'Use --out <fresh directory>');
const out = path.resolve(process.argv[3]);
fs.mkdirSync(out);
const catalog = JSON.parse(read('capabilities/hc-device-catalog.json'));
const generated = buildMotionArtifacts({ repo, catalog });
assert.deepEqual(generated.metadata, catalog.domains.motion);
for (const [file, content] of Object.entries(generated.artifacts)) assert.equal(read(file), content);
const max3Recipe = generated.metadata.rows.find(row => row.deviceId === 'ymcc.device.GPDWinMax3');
assert.equal(max3Recipe.sourceSha256, createHash('sha256').update(read('capabilities/GPD-WINMAX3-MOTION-AXES.md')).digest('hex'));

const main = read('native/main.cpp');
const fn = name => extract(main, name).code;
const struct = name => extract(main, name, 'struct').code;
const families = main.match(/^enum class YmccFamily : int \{[\s\S]*?^\};/m)?.[0];
assert(families);
assert.match(fn('inputCaptureWindowsProcessingAdopt'), /if\(\(max3\|\|inputCaptureGenericHcMotionRecipe\(g_machineIdentity\)\)&&\s*!inputCaptureWindowsStrictPairCurrent\(view,max3,GetTickCount64\(\)\)\)return unavailable\(\);/);
const onGamepad = fn('inputCaptureOnGamepad');
const pitchGate = onGamepad.match(/^    const bool reverseMax3LocalPitch = [^;]+;/m)?.[0];
const projection = onGamepad.match(/^    MotionSensorFrame motionSensor;[\s\S]+?    const MotionContribution motionContribution = inputCaptureProcessMotionContribution\([^;]+;/m)?.[0];
assert(pitchGate && projection, 'Compile the production MAX 3 direction decision and contribution call');

const cpp = `#define NOMINMAX
#include <windows.h>
#include <Xinput.h>
#include <algorithm>
#include <cmath>
#include <iostream>
#include <limits>
#include "HcOemInputCapabilityBinding.h"
#include "HcMotionCapabilityCatalog.h"
#include "hc_model_motion_catalog.h"
#include "hc_default_motion_catalog.h"
#include "hc_generic_motion_catalog.h"
#include "hc_legacy_motion_catalog.h"
#include "msi_motion_capabilities.h"
#include "hc_oem_windows_motion_catalog.h"
#include "windows_source_view.h"
#include "windows_source_eligibility.h"
#include "gyro_calibration_policy.h"
${families}
${struct('MachineIdentity')}
${struct('HcMotionSelectorReceipt')}
${struct('InputCaptureSensorMeta')}
${struct('RealStickTestConfig')}
${struct('MotionSensorFrame')}
${struct('MotionContribution')}
using WindowsSensorView=ymcc::sensors::view::Snapshot<InputCaptureSensorMeta>;
static MachineIdentity g_machineIdentity;
static HcMotionSelectorReceipt g_hcMotionSelector;
static RealStickTestConfig g_realStickTest;
static std::string sgRegSZ(HKEY,const wchar_t*,const wchar_t*) { std::abort(); }
static bool inputCaptureMotionTriggerPressed(const std::string&,const XINPUT_GAMEPAD&) { std::abort(); }
${['trim_ascii','normalizeHcDmi','ymccResolveFamily','inputCaptureSensorProviderKey',
    'inputCaptureGenericHcMotionRecipe','inputCaptureResolveGenericHcMotionSelector','inputCaptureGenericHcMotionSelectorBound',
    'inputCaptureDefaultHcMotionIdentity','inputCaptureResolveDefaultHcMotionSelector','inputCaptureDefaultHcMotionSelectorBound',
    'inputCaptureResolveNewHcMotionSelector','inputCaptureNewHcMotionSelectorBound',
    'inputCaptureResolveLegacyHcMotionSelector','inputCaptureLegacyHcMotionSelectorBound',
    'inputCaptureResolveMsiMotionSelector','inputCapturePrivateHcMotionSelectorRecipe','inputCaptureMotionSelectorBound',
    'inputCaptureResolveHcMotionSelector','inputCaptureHcWindowsLegacyNeeded','ymccApplyNamedImuMatrix',
    'inputCaptureWindowsStrictPairCurrent','inputHostClampShort','inputCaptureHcSteering',
    'inputCaptureHcSteeringAxisResolvesYaw','inputCaptureApplyCustomSensitivity','inputCaptureProcessMotionContribution'].map(fn).join('\n')}
static MotionContribution project(double cgx,double cgy,double cgz,bool controllerMotionRoute=false,
                                  bool gyroSubmitAllowed=true,bool frameSteeringYaw=false) {
    const XINPUT_GAMEPAD pad{};
    const double motionDeltaSeconds=1.0/60.0;
    const bool motionTriggered=true,motionProcessorReady=true;
    const float psx=9,psy=7,wsx=-8,wsy=-10,gravityX=0.25f,gravityY=0,gravityZ=-1,frameAccelMultiplier=1;
${pitchGate}
${projection}
    return motionContribution;
}
static int checks=0;
static void check(bool ok, const char* message) {
    if(!ok){std::cerr<<message<<'\\n';std::exit(1);} ++checks;
}
int main(){
    using namespace ymcc::capabilities::motion;
    auto select=[](const char* vendor,const char* board){
        g_machineIdentity={vendor,board,board,"AMD RYZEN AI MAX+ 388", "STANDARD"};
        g_machineIdentity.attempted=true;
        ymccResolveFamily(g_machineIdentity);g_hcMotionSelector={};inputCaptureResolveHcMotionSelector();
        return descriptor(g_hcMotionSelector.unifiedBinding);
    };
    auto row=select("GPD","G1638-01");
    check(row&&row->deviceId=="ymcc.device.GPDWinMax3"&&row->primaryKind==Kind::Default,"MAX3 exact catalog binding");
    check(inputCaptureMotionSelectorBound(),"MAX3 live selector");
    check(!inputCaptureGenericHcMotionRecipe(g_machineIdentity),"MAX3 is no longer an unknown machine");
    check(!inputCaptureHcWindowsLegacyNeeded(g_machineIdentity,false,false),"MAX3 does not start unproven SensorAPI fallback");
    for(bool accel:{false,true}){
        auto id=accel?g_hcMotionSelector.accelMatrixId:g_hcMotionSelector.gyroMatrixId;
        double x,y,z;
        check(ymccApplyNamedImuMatrix(id,2,-3,5,x,y,z)&&x==-3&&y==-2&&z==5,"gyro and accel use the same proper body rotation");
    }
    // Raw dated capture excerpts (first left/right, up/down, second left/right).
    // Assert axis assignment without calling either motion sign a physical direction.
    struct Recorded { double gx,gy,gz; bool horizontal; };
    for(const auto& s : {Recorded{12.20703125,7.87353515625,45.5322265625,true},   // seq 3969
                        Recorded{-10.8642578125,-0.6103515625,-45.7763671875,true}, // seq 3997
                        Recorded{-2.86865234375,68.4814453125,5.67626953125,false}, // seq 1477
                        Recorded{0.67138671875,-56.21337890625,1.953125,false},    // seq 1645
                        Recorded{-9.033203125,2.8076171875,63.41552734375,true},  // seq 2051
                        Recorded{-15.13671875,0.732421875,-86.669921875,true}}){ // seq 2093
        double x,y,z,oldX,oldY,oldZ;
        check(ymccApplyNamedImuMatrix(g_hcMotionSelector.gyroMatrixId,s.gx,s.gy,s.gz,x,y,z),"field sample transform");
        check(ymccApplyNamedImuMatrix("legacy:gyro:x-z-y",s.gx,s.gy,s.gz,oldX,oldY,oldZ),"legacy transform control");
        // Default Local Space short-axis projection is (Z, X).
        check(s.horizontal ? std::abs(z)>3*std::abs(x) : std::abs(x)>3*std::abs(z),"default output follows measured movement axis");
        check(s.horizontal ? std::abs(z)>3*std::abs(oldZ) : std::abs(oldZ)>3*std::abs(oldX),"old mapping misses or crosses the recorded axis");
    }
    double ax,ay,az;
    check(ymccApplyNamedImuMatrix(g_hcMotionSelector.accelMatrixId,0.00103759765625,-0.093017578125,-0.972900390625,ax,ay,az)&&
        ax==-0.093017578125&&ay==-0.00103759765625&&az==-0.972900390625,"rest gravity stays on body Z");
    // Second field capture, gyro sequences 7631 and 7766. The report supplies
    // the direction judgment; the signed WinRT samples exercise both halves.
    g_realStickTest.motionActionEnabled=g_realStickTest.targetGyroEnabled=true;
    g_realStickTest.motionSensitivityX=g_realStickTest.motionSensitivityY=0.25;
    for(const auto& s : {Recorded{0.732421875,-130.92041015625,0.6103515625,false},
                        Recorded{-3.35693359375,129.7607421875,-3.23486328125,false}}){
        double x,y,z;
        check(ymccApplyNamedImuMatrix(g_hcMotionSelector.gyroMatrixId,s.gx,s.gy,s.gz,x,y,z),"second field capture transform");
        for(bool yaw:{false,true}){
            const auto fixed=project(x,y,z,false,true,yaw);
            const auto controller=project(x,y,z,true,true,yaw);
            check(fixed.mapped&&controller.mapped&&fixed.shortX==controller.shortX&&fixed.shortX!=0,"left/right unchanged");
            check(fixed.shortY==-controller.shortY&&fixed.shortY*s.gy<0,"MAX3 vertical output reverses raw Y in both directions");
            g_realStickTest.invertVertical=true;
            const auto manual=project(x,y,z,false,true,yaw);
            check(manual.shortX==fixed.shortX&&manual.shortY==controller.shortY,"manual reversal remains relative to MAX3 default");
            g_realStickTest.invertVertical=false;
        }
    }
    for(const char* mode:{"player-space","world-space","joystick-steering"}){
        g_realStickTest.motionInput=mode;
        const auto fixed=project(30,-35,50),control=project(30,-35,50,true);
        check(fixed.mapped&&fixed.shortX==control.shortX&&fixed.shortY==control.shortY,"other motion modes remain unchanged");
    }
    g_realStickTest.motionInput="local-space";
    const auto unavailable=project(30,-35,50,false,false);
    check(!unavailable.mapped&&unavailable.shortX==0&&unavailable.shortY==0,"missing source still produces no motion contribution");
    g_realStickTest.steamControlled=true;
    check(!project(30,-35,50).mapped,"Steam raw motion does not enable the YMCC local-space mapper");
    g_realStickTest.steamControlled=false;
    namespace selection = ymcc::sensors::selection;
    const std::string oldHash="c5c539950e9bc737bff519b4bfd6879669f5e3d952e4dd2fdc7ee9f78528ccd7";
    const selection::ModelRecipe oldModel{g_hcMotionSelector.deviceClass,"hc-a250b19a:generic-DefaultDevice:gyro:x-z-y",
        "hc-a250b19a:generic-DefaultDevice:accel:x-z-y",oldHash,oldHash,true,true};
    const selection::ModelRecipe newModel{g_hcMotionSelector.deviceClass,g_hcMotionSelector.gyroMatrixId,g_hcMotionSelector.accelMatrixId,
        g_hcMotionSelector.matrixSourceSha256,g_hcMotionSelector.matrixSourceSha256,true,true};
    check(oldModel.valid()&&newModel.valid()&&selection::fingerprint(oldModel)!=selection::fingerprint(newModel),"explicit source cannot reuse old calibration fingerprint");
    g_hcMotionSelector.selectorId="ymcc:observed-default:GPDWinMax3";
    check(!inputCaptureMotionSelectorBound(),"old default calibration selector is not current");
    select("GPD","G1638-01");
    g_hcMotionSelector.matrixSourceSha256="wrong";
    check(!inputCaptureMotionSelectorBound(),"reject stale or foreign receipt");
    row=select("GPD","G1618-05");check(row&&row->deviceId=="hc.device.GPDWin5"&&inputCaptureMotionSelectorBound(),"Win5 unchanged");
    const auto win5=project(30,-35,50),win5Control=project(30,-35,50,true);
    check(win5.shortY>0&&win5.shortX==win5Control.shortX&&win5.shortY==win5Control.shortY,"Win5 output signs remain unchanged");
    row=select("GPD","G1618-03");check(row&&row->deviceId=="hc.device.GPDWin3"&&inputCaptureMotionSelectorBound(),"Win3 default unchanged");
    row=select("ONE-NETBOOK","ONEXPLAYER APEX AIR");
    check(g_machineIdentity.resolved&&row&&row->primaryKind==Kind::Generic&&
          g_hcMotionSelector.selectorId=="hc-a250b19a:generic:DefaultDevice"&&inputCaptureMotionSelectorBound(),
          "Apex Air keeps the same generic Windows motion selector after exact recognition");
    check(!inputCaptureHcWindowsLegacyNeeded(g_machineIdentity,true,true),"Apex Air complete WinRT pair remains primary");
    auto spoofed=g_machineIdentity;spoofed.product="ONEXPLAYER APEX I";
    check(!inputCaptureGenericHcMotionRecipe(spoofed),"Apex Air class alone cannot authorize generic motion");
    spoofed=g_machineIdentity;spoofed.gyroMatrixId="foreign";
    check(!inputCaptureGenericHcMotionRecipe(spoofed),"Apex Air rejects copied model axes");
    g_hcMotionSelector.dmiProduct="ONEXPLAYER APEX I";
    check(!inputCaptureMotionSelectorBound(),"Apex Air requires the current matching selector receipt");
    for(const auto& [vendor,board]:{std::pair{"GPD","G1638-01-PRO"},std::pair{"OTHER","G1638-01"},std::pair{"GPD","OTHER"}}){
        row=select(vendor,board);check(!row||row->deviceId!="ymcc.device.GPDWinMax3","reject board, vendor or CPU alias");
    }
    WindowsSensorView view{};
    view.metadata.gyroDeviceId=R"(\\\\?\\ACPI#BMI0160#1#{09485f5a-759e-42c2-bd4b-a349b75c8643}\\{sensor})";
    view.metadata.accelDeviceId=R"(\\\\?\\ACPI#BMI0160#1#{c2fb0f5f-e2d2-4c78-bcd0-352a9582819d}\\{sensor})";
    view.metadata.gyroFamily=view.metadata.accelFamily="winrt";
    view.submission.bindingGeneration=6;
    for(auto& part:view.parts){part.usable=true;part.generation=6;part.timestamp100ns=1;part.sequence=1;part.receipt=1000;}
    check(inputCaptureWindowsStrictPairCurrent(view,true,1350),"MAX3 current exact pair");
    for(const auto age:{351,422,438,485})check(!inputCaptureWindowsStrictPairCurrent(view,true,1000+age),"stale samples never admitted");
    auto bad=view;bad.parts[1].generation=5;
    check(!inputCaptureWindowsStrictPairCurrent(bad,true,1001),"previous binding generation rejected");
    bad=view;bad.parts[1].axes[0]=std::numeric_limits<double>::quiet_NaN();
    check(!inputCaptureWindowsStrictPairCurrent(bad,true,1001),"invalid axis rejected");
    bad=view;bad.metadata.accelDeviceId="ACPI#BMI0160#2#{accel}";
    check(!inputCaptureWindowsStrictPairCurrent(bad,true,1001),"do not mix providers");
    bad=view;bad.metadata.gyroDeviceId=bad.metadata.accelDeviceId="ACPI#OTHER#1#{sensor}";
    check(!inputCaptureWindowsStrictPairCurrent(bad,true,1001),"unobserved MAX3 provider rejected");
    check(inputCaptureWindowsStrictPairCurrent(bad,false,1001),"existing generic provider behavior unchanged");
    bad=view;bad.metadata.gyroFamily=bad.metadata.accelFamily="sensorapi";
    check(!inputCaptureWindowsStrictPairCurrent(bad,true,1001),"unobserved MAX3 SensorAPI route rejected");
    check(inputCaptureWindowsStrictPairCurrent(bad,false,1001),"existing generic SensorAPI unchanged");
    auto selected=view;
    selected.privateSource=true;
    selected.providers={inputCaptureSensorProviderKey(view.metadata.gyroDeviceId),inputCaptureSensorProviderKey(view.metadata.accelDeviceId)};
    check(inputCaptureWindowsStrictPairCurrent(selected,true,1350),"explicit source admits the observed pair");
    check(!inputCaptureWindowsStrictPairCurrent(selected,true,1351),"explicit source must also stay fresh");
    selected.providers[1]="ACPI#BMI0160#2";
    check(!inputCaptureWindowsStrictPairCurrent(selected,true,1001),"explicit source cannot mix IMUs");
    std::cout<<"PASS "<<checks<<" checks; no hardware IO\\n";
}
`;
fs.writeFileSync(path.join(out,'test.cpp'),cpp);
const vcvars = 'C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat';
fs.writeFileSync(path.join(out,'run.cmd'), calibrationToolchainPreamble(vcvars) +
    `cl /nologo /std:c++20 /EHsc /utf-8 /I"${path.join(repo,'native')}" /I"${path.join(repo,'capabilities')}" test.cpp\r\nif errorlevel 1 exit /b 1\r\ntest.exe\r\n`);
const run = spawnSync(process.env.ComSpec || 'cmd.exe', ['/d','/c','run.cmd'], { cwd:out, encoding:'utf8', timeout:60000, windowsHide:true });
const output = (run.stdout || '') + (run.stderr || '');
fs.writeFileSync(path.join(out,'run.log'),output);
assert.equal(run.status,0,output || String(run.error));
assert.match(output,/PASS \d+ checks; no hardware IO/);
console.log(output.trim());
