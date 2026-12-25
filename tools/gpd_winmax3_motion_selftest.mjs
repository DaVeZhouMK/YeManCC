// Compile the production identity, selector, transform and source checks; no devices or app startup.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { extract } from './fixtures/legion_motion_consumer/extract_main.mjs';
import { calibrationToolchainPreamble } from './fixtures/hc_reviewed_calibration/toolchain.mjs';
import { omitGenericFreshnessGuard } from './fixtures/hc_generic_windows/rebind.mjs';
import { buildMotionArtifacts } from './lib/hc_motion_catalog.mjs';

const repo = path.resolve(import.meta.dirname, '..');
const read = file => fs.readFileSync(path.join(repo, file), 'utf8');
const freshnessMutant=process.argv[4]==='--owner-freshness-mutant',releaseMutant=process.argv[4]==='--owner-release-mutant',rollbackMutant=process.argv[4]==='--owner-rollback-mutant',finalizeMutant=process.argv[4]==='--owner-finalize-mutant';
const mutation=freshnessMutant||releaseMutant||rollbackMutant||finalizeMutant;
assert((process.argv.length===4||(process.argv.length===5&&(mutation)))&&process.argv[2]==='--out',
       'Use --out <fresh directory> [--owner-freshness-mutant|--owner-release-mutant|--owner-rollback-mutant|--owner-finalize-mutant]');
const out = path.resolve(process.argv[3]);
const workspace=path.resolve(repo,'../../..'),rel=path.relative(workspace,out);
assert(rel&&!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith(`..${path.sep}`),'Output must be within the workspace');
const parent=path.dirname(out);
assert.equal(fs.realpathSync(parent).toLowerCase(),parent.toLowerCase(),'Output parent must not be redirected');
assert.equal(fs.realpathSync(repo).toLowerCase(),repo.toLowerCase(),'Source must not be redirected');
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
const pitchGate = onGamepad.match(/^    const bool max3WindowsMotion = [^;]+;/m)?.[0];
const projection = onGamepad.match(/^    MotionSensorFrame motionSensor;[\s\S]+?    const MotionContribution motionContribution = inputCaptureProcessMotionContribution\([^;]+;/m)?.[0];
const a1Gate = onGamepad.match(/^    const bool a1ProWindowsMotion = [^;]+;\s+const bool a1ProSteering = [^;]+;/m)?.[0];
assert(a1Gate && pitchGate && projection, 'Compile the production MAX 3 direction decision and contribution call');

const ownerMotion=['inputCaptureMotionDeviceClass','inputCaptureWindowsProcessingRetire','inputCaptureWindowsProcessingRecipeMatches',
    'inputCaptureWindowsProcessingMetadataMatches','inputCaptureWindowsProcessingInputMatchesImpl','inputCaptureWindowsProcessingInputMatches',
    'inputCaptureWindowsProcessingFrameCurrentImpl','inputCaptureWindowsProcessingFrameCurrent','inputCaptureWindowsProcessingAdopt',
    'inputCaptureWindowsProcessingProcess','inputCaptureWindowsProcessingNoteFrame','inputCaptureManualGyroRelease',
    'inputCaptureReviewedCalibrationReject',
    'inputCaptureReviewedCalibrationOwnerMatches','inputCaptureReviewedCalibrationFinish','inputCaptureWindowsProcessingAbortCalibration'];
const gyroCalibStage=main.match(/^enum class GyroCalibStage : int \{[^\r\n]+\};/m)?.[0];
assert(gyroCalibStage,'Missing actual calibration stage declaration');
const ownerFixture=read('tools/fixtures/hc_generic_windows/apex_owner.inc');
const ownerBodies=ownerMotion.map(name=>{
    const body=fn(name);
    if(name.endsWith('Impl'))return 'template<bool metadataAlreadyMatched>\n'+body;
    if(name==='inputCaptureReviewedCalibrationFinish'&&finalizeMutant){
        const gate='&&inputCaptureReviewedCalibrationSourceCurrent(transaction.source)';
        assert.equal(body.split(gate).length,2,'Expected exactly one original finalization source gate');
        return body.replace(gate,'&&(inputCaptureReviewedCalibrationSourceCurrent(transaction.source)||sourceCurrent)');
    }
    if(name==='inputCaptureReviewedCalibrationFinish'&&rollbackMutant){
        const gate='if(!accepted&&inputCaptureReviewedCalibrationOwnerMatches(transaction))';
        assert.equal(body.split(gate).length,2,'Expected exactly one original rollback owner check');
        return body.replace(gate,'if(!accepted)');
    }
    if(name==='inputCaptureManualGyroRelease'&&releaseMutant){
        const fence='g_windowsManualGyroRequest.compare_exchange_strong(request,{})';
        assert.equal(body.split(fence).length,2,'Expected exactly one original manual request fence');
        return body.replace(fence,'g_windowsManualGyroRequest.store({})');
    }
    return name==='inputCaptureWindowsProcessingAdopt'&&freshnessMutant?omitGenericFreshnessGuard(body):body;
}).join('\n');
const cpp = `#define NOMINMAX
#include <windows.h>
#include <Xinput.h>
#include <algorithm>
#include <cmath>
#include <iostream>
#include <limits>
#include <tuple>
#include "HcOemInputCapabilityBinding.h"
#include "HcMotionCapabilityCatalog.h"
#include "hc_model_motion_catalog.h"
#include "hc_default_motion_catalog.h"
#include "hc_generic_motion_catalog.h"
#include "hc_legacy_motion_catalog.h"
#include "msi_motion_capabilities.h"
#include "hc_oem_windows_motion_catalog.h"
#include "windows_source_view.h"
#include "windows_motion_processing.h"
#include "reviewed_gyro_calibration.h"
#include <utility>
#include "json.hpp"
#include <string_view>
using json=nlohmann::json;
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
${['trim_ascii','normalizeHcDmi','ymccResolveFamily','inputCaptureSensorProviderKey','inputCaptureSensorProviderPair',
    'inputCaptureGenericHcMotionRecipe','inputCaptureResolveGenericHcMotionSelector','inputCaptureGenericHcMotionSelectorBound',
    'inputCaptureDefaultHcMotionIdentity','inputCaptureResolveDefaultHcMotionSelector','inputCaptureDefaultHcMotionSelectorBound',
    'inputCaptureResolveNewHcMotionSelector','inputCaptureNewHcMotionSelectorBound',
    'inputCaptureResolveLegacyHcMotionSelector','inputCaptureLegacyHcMotionSelectorBound',
    'inputCaptureResolveMsiMotionSelector','inputCapturePrivateHcMotionSelectorRecipe','inputCaptureMotionSelectorBound',
    'inputCaptureResolveHcMotionSelector','inputCaptureHcWindowsLegacyNeeded','ymccApplyNamedImuMatrix',
    'inputCaptureWindowsStrictPairCurrent','inputHostClampShort','inputCaptureHcSteering',
    'inputCaptureHcSteeringAxisResolvesYaw','inputCaptureApplyCustomSensitivity','inputCaptureProcessMotionContribution'].map(fn).join('\n')}
static InputCaptureSensorMeta sensorMeta;
static WindowsSensorView windowsSensorView;
static MotionContribution project(double cgx,double cgy,double cgz,bool controllerMotionRoute=false,
                                  bool gyroSubmitAllowed=true,bool frameSteeringYaw=false,
                                  double maxa=0,double may=0,double maz=-1) {
    const XINPUT_GAMEPAD pad{};
    const double motionDeltaSeconds=1.0/60.0;
    const bool motionTriggered=true,motionProcessorReady=true;
    const float psx=9,psy=7,wsx=-8,wsy=-10,gravityX=0.25f,gravityY=0,gravityZ=-1,frameAccelMultiplier=1;
${pitchGate}
${a1Gate}
${projection}
    return motionContribution;
}
static int checks=0;
static void check(bool ok, const char* message) {
    if(!ok){std::cerr<<message<<'\\n';std::exit(1);} ++checks;
}
${gyroCalibStage}
${ownerFixture}
#define GetTickCount64 fixtureOwnerTick
${ownerBodies}
#undef GetTickCount64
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
    {
        // AOKZOE A1 Pro 7840U, PID 7152: calOut sequences 599,674,1033,1151.
        // Simulated trigger held; the field recording only shows sensor motion.
        const auto identity=g_machineIdentity;
        const auto selector=g_hcMotionSelector;
        g_machineIdentity.deviceClass="HandheldCompanion.Devices.AOKZOEA1Pro";
        g_hcMotionSelector.gyroMatrixId="hc-06c0b954:aokzoe-a1:gyro:x-neg-z-y";
        sensorMeta.gyroFamily=sensorMeta.accelFamily="winrt";
        sensorMeta.gyroDeviceId=sensorMeta.accelDeviceId="ACPI#BMI0160#1#";
        for(const auto& s : {Recorded{15.766,-2.380,0.082,true},Recorded{-22.991,2.258,-0.284,true},
                             Recorded{0.446,-0.244,-16.092,false},Recorded{0.507,-0.244,25.961,false}}){
            const auto out=project(s.gx,s.gy,s.gz);
            const auto old=project(s.gx,s.gy,s.gz,true);
            check(out.mapped && out.shortX==old.shortY && out.shortY==old.shortX,"A1 Pro swaps only local roll");
            check(s.horizontal ? std::abs(out.shortX)>10*std::abs(out.shortY) : std::abs(out.shortY)>10*std::abs(out.shortX),"A1 Pro recorded dominant axis");
        }
        check(project(20,0,0,false,true,true).shortX==0,"A1 Pro yaw unchanged");
        windowsSensorView.privateSource=true;
        check(project(20,0,0).shortX==0,"A1 Pro alternate source unchanged");
        windowsSensorView.privateSource=false;
        g_realStickTest.motionInput="joystick-steering";
        g_hcMotionSelector.accelMatrixId="hc-06c0b954:aokzoe-a1:accel:x-neg-y-neg-z-swap-yz";
        // Synthetic WinRT gravity vectors, through the real A1 Pro HC transform.
        const auto wheel=[&](double fore,double lateral,double normal,bool yaw=false,bool controller=false){
            double x,y,z;
            check(ymccApplyNamedImuMatrix(g_hcMotionSelector.accelMatrixId,fore,lateral,normal,x,y,z),"A1 Pro accel matrix");
            return project(0,0,0,controller,true,yaw,x,y,z).shortX;
        };
        check(wheel(0,0,-1)==0&&wheel(0.6,0,-0.8)==0&&wheel(-0.6,0,-0.8)==0,"A1 Pro pitch must not steer");
        const auto turn=wheel(0,0.25,-0.968);
        check(turn>0&&wheel(0,-0.25,-0.968)==-turn,"A1 Pro symmetric lateral steer");
        check(wheel(0.4,0.25,-0.88)==wheel(-0.4,0.25,-0.88,true),"pitch and yaw selection do not reverse steering");
        g_realStickTest.invertHorizontal=true;
        check(wheel(0,0.25,-0.968)==-turn,"horizontal inversion applies once");
        g_realStickTest.invertHorizontal=false;
        const auto generic=wheel(0,0,-1,false,true);
        check(generic!=0,"external controller retains its own fused gravity");
        g_hcMotionSelector.accelMatrixId="other";
        check(project(0,0,0).shortX==generic,"unreviewed accel matrix stays unchanged");
        g_realStickTest.motionInput="local-space";
        sensorMeta.gyroDeviceId="ACPI#BMI0160#2#";
        check(project(20,0,0).shortX==0,"other IMU unchanged");
        g_machineIdentity=identity;g_hcMotionSelector=selector;
    }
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
    g_realStickTest.motionInput="joystick-steering";
    const auto race=[&](double lateral,double pitch,double vertical,bool yaw=false){
        double a,b,c;
        check(ymccApplyNamedImuMatrix(g_hcMotionSelector.accelMatrixId,lateral,pitch,vertical,a,b,c),"MAX3 racing matrix");
        return project(30,-35,50,false,true,yaw,a,b,c).shortX;
    };
    check(race(0,0,-1)==0&&race(0,-0.6,-0.8)==0&&race(0,0.6,-0.8)==0,"level and pitch do not steer despite biased fused X");
    const auto right=race(0.25,-0.3,-0.92);
    check(right>0&&race(-0.25,-0.3,-0.92)==-right&&race(0.25,0.3,-0.92,true)==right,"symmetric lateral steering independent of pitch sign and yaw swap");
    g_realStickTest.invertHorizontal=true;
    check(race(0.25,-0.3,-0.92)==-right,"manual steering inversion");
    g_realStickTest.invertHorizontal=false;
    check(project(30,-35,50,true).shortX>0&&!project(30,-35,50,false,false).mapped,"controller gravity and admission unchanged");
    for(const char* mode:{"player-space","world-space"}){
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
    g_realStickTest.motionInput="joystick-steering";
    const auto win5Race=project(0,0,0,false,true,false,0,0.5,-0.866);
    check(win5Race.shortX>0&&win5Race.shortX==project(0,0,0,true).shortX,"Win5 retains fused steering even with opposite lateral input");
    g_realStickTest.motionInput="local-space";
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
    {
        std::array<std::string,2> pair{"old","old"};
        const auto comparePair=[&](const std::string& gyro,const std::string& accel) {
            inputCaptureSensorProviderPair(pair,gyro,accel);
            check(pair[0]==inputCaptureSensorProviderKey(gyro)&&pair[1]==inputCaptureSensorProviderKey(accel),
                  "provider pair agrees with independent parsing");
        };
        comparePair(view.metadata.gyroDeviceId,view.metadata.accelDeviceId);
        // Exactly 15 provider bytes, one byte beyond, empty body, mixed case,
        // and a second marker that must invalidate the shared class prefix.
        const std::string shortAcpi=R"(\\\\?\\ACPI#bosc0200#1)";
        const std::string gyroSuffix="#{09485f5a-759e-42c2-bd4b-a349b75c8643}";
        const std::string accelSuffix="#{c2fb0f5f-e2d2-4c78-bcd0-352a9582819d}";
        comparePair(shortAcpi+gyroSuffix,shortAcpi+accelSuffix);
        check(pair[0]=="ACPI#BOSC0200#1" && pair[1]==pair[0],"short ACPI preserves the instance and casing");
        comparePair(shortAcpi+gyroSuffix,shortAcpi+"2"+accelSuffix);
        check(pair[0]!=pair[1],"short ACPI never joins another instance");
        comparePair(shortAcpi+"2"+gyroSuffix,shortAcpi+"2"+accelSuffix);
        comparePair(R"(\\\\?\\ACPI#)"+gyroSuffix,shortAcpi+accelSuffix);
        comparePair(shortAcpi+gyroSuffix+"#tail",shortAcpi+accelSuffix);
        std::size_t shared=99;
        (void)inputCaptureSensorProviderKey(shortAcpi+gyroSuffix+"#tail",&shared);
        check(shared==0,"nonterminal class cannot share a prefix");
        (void)inputCaptureSensorProviderKey(shortAcpi+gyroSuffix,&shared);
        check(shared==shortAcpi.size()+2,"short ACPI terminal prefix ends after opening brace");
        const std::string hid="HID#pad#one#{09485f5a-759e-42c2-bd4b-a349b75c8643}";
        comparePair(hid,hid+"other");
        comparePair(hid,hid+"ACPI#bosc0200#2#{class}");
        comparePair(hid,"HID#pad#two#{09485f5a-759e-42c2-bd4b-a349b75c8643}");
        comparePair("unknown-source#{class}","unknown-source#{other}");
        comparePair(hid,"");comparePair("",hid);comparePair("","");
    }
    for(const auto age:{351,422,438,485})check(!inputCaptureWindowsStrictPairCurrent(view,true,1000+age),"stale samples never admitted");
    // WinMax3 2026-12-09 15:13:19-21: gyro seq 9230 was fixed while accel advanced.
    // Replay receipt ages in virtual ticks; not evidence of the cause of the stalled stream.
    auto split=view;
    split.parts[0].sequence=9230;split.parts[0].receipt=1000;
    for(const auto& [now,seq,accelAge]:{std::tuple<UINT64,UINT64,UINT64>{14906,17858,15},
                                         {15906,17923,0},{16906,17987,15}}){
        split.parts[1].sequence=seq;split.parts[1].receipt=now-accelAge;
        check(!inputCaptureWindowsStrictPairCurrent(split,true,now),"MAX3 live accel cannot refresh stalled gyro");
    }
    split.parts[0].sequence=9231;split.parts[0].receipt=16906;
    check(inputCaptureWindowsStrictPairCurrent(split,true,16906),"MAX3 fresh gyro and accel restore pair eligibility");
    split.parts[0].sequence=9232;split.parts[0].receipt=17300;
    check(!inputCaptureWindowsStrictPairCurrent(split,true,17300),"MAX3 fresh gyro cannot refresh stale accel either");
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
    // APEX AIR field shape: a live accel receipt must not refresh an old gyro.
    // These are synthetic queue ticks, not a WinRT capture or sensor event replay.
    auto apex=view;
    apex.metadata.gyroDeviceId="ACPI#GENERIC-IMU#1#{gyro}";
    apex.metadata.accelDeviceId="ACPI#GENERIC-IMU#1#{accel}";
    apex.parts[0].sequence=283;
    const auto accelAt=[&](UINT64 tick,UINT64 sequence){auto& a=apex.parts[1];a.receipt=tick;a.timestamp100ns=tick*10000;a.sequence=sequence;};
    accelAt(1350,901);
    check(inputCaptureWindowsStrictPairCurrent(apex,false,1350),"APEX: old gyro accepted at exact 350 ms with new accel");
    for(const auto [tick,sequence]:{std::pair<UINT64,UINT64>{1351,902},{2000,903},{52000,904}}){
        accelAt(tick,sequence);
        check(!inputCaptureWindowsStrictPairCurrent(apex,false,tick),"APEX: advancing accel never renews stopped gyro");
    }
    apex.parts[0].sequence=284;apex.parts[0].receipt=52000;apex.parts[0].timestamp100ns=520000000;
    check(inputCaptureWindowsStrictPairCurrent(apex,false,52000),"APEX: next gyro receipt restores a matched current pair");
    accelAt(52001,905);
    check(!inputCaptureWindowsStrictPairCurrent(apex,false,52000),"APEX: future accel cannot complete the pair");
    accelAt(52000,905);apex.parts[1].sequence=0;
    check(!inputCaptureWindowsStrictPairCurrent(apex,false,52000),"APEX: absent accel sequence cannot complete the pair");
    auto selected=view;
    selected.privateSource=true;
    selected.providers={inputCaptureSensorProviderKey(view.metadata.gyroDeviceId),inputCaptureSensorProviderKey(view.metadata.accelDeviceId)};
    check(inputCaptureWindowsStrictPairCurrent(selected,true,1350),"explicit source admits the observed pair");
    check(!inputCaptureWindowsStrictPairCurrent(selected,true,1351),"explicit source must also stay fresh");
    selected.providers[1]="ACPI#BMI0160#2";
    check(!inputCaptureWindowsStrictPairCurrent(selected,true,1001),"explicit source cannot mix IMUs");
    select("ONE-NETBOOK","ONEXPLAYER APEX AIR");
    check(inputCaptureGenericHcMotionRecipe(g_machineIdentity)!=nullptr,"APEX owner: live generic recipe");
    apex.parts[1].sequence=1;
    exerciseApexOwner(apex);
    exerciseApexAbortPreservesNewerRequest();
    exerciseApexReviewedRollback();
    exerciseApexReviewedFinalize();
    std::cout<<"PASS "<<checks<<" checks; no hardware IO\\n";
}
`;
fs.mkdirSync(out);
fs.writeFileSync(path.join(out,'test.cpp'),cpp);
const vcvars = 'C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat';
fs.writeFileSync(path.join(out,'run.cmd'), calibrationToolchainPreamble(vcvars) +
    `cl /nologo /std:c++20 /EHsc /utf-8 /I"${path.join(repo,'native')}" /I"${path.join(repo,'capabilities')}" /I"${path.join(repo,'deps/json')}" test.cpp\r\nif errorlevel 1 exit /b 1\r\ntest.exe\r\n`);
const env={...process.env,TEMP:out,TMP:out,TMPDIR:out};
for(const key of Object.keys(env))if(/^(CL|_CL_|LINK|_LINK_)$/i.test(key))delete env[key];
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const result={status:'failed',freshnessMutant,releaseMutant,rollbackMutant,finalizeMutant,scope:'Exact Native owner, abort/release/reject and reviewed finish/owner match; simulated samples, GM callbacks, legacy prior restore, event/power/source seams and supplied storage receipts; no real WinRT or product launch',
    ownerFixtureSha256:sha(ownerFixture),ownerBodies:ownerMotion.map(name=>({name,sha256:sha(fn(name))})),
    mainSha256:sha(main),strictPairSha256:sha(fn('inputCaptureWindowsStrictPairCurrent')),generatedSha256:sha(cpp),removed:[]};
try{
    const run=spawnSync(process.env.ComSpec||'cmd.exe',['/d','/c','run.cmd'],{cwd:out,env,encoding:'utf8',timeout:60000,windowsHide:true});
    const output=(run.stdout||'')+(run.stderr||'');
    fs.writeFileSync(path.join(out,'run.log'),output);
    result.exit=run.status;
    if(mutation){
        assert.equal(run.status,1,output||String(run.error));
        const witness=finalizeMutant?/^APEX finalize: revalidate source after verified apply before accepting result\r?$/m:rollbackMutant?/^APEX rollback: retired transaction cannot touch a different current GM owner\r?$/m:releaseMutant?/^APEX abort: old exit-manual cannot consume successor or repeat the result\r?$/m:
            /^APEX owner: stale gyro prevents reuse of live owner\r?$/m;
        assert.match(output,witness,'Mutation must fail the named runtime assertion');
    }else{
    assert.equal(run.status,0,output||String(run.error));
    result.checks=Number(output.match(/PASS (\d+) checks; no hardware IO/)?.[1]);
    assert(Number.isSafeInteger(result.checks)&&result.checks>0,'Actual scenario summary missing');
    }
    assert.equal(sha(read('native/main.cpp')),result.mainSha256,'main.cpp changed during the fixture run');
    result.executableSha256=sha(fs.readFileSync(path.join(out,'test.exe')));
    result.status=(mutation)?'mutant-detected':'passed';console.log(output.trim());
}finally{
    assert.equal(fs.realpathSync(out).toLowerCase(),out.toLowerCase(),'Fixture output was redirected');
    for(const name of ['test.exe','test.obj']){
        const file=path.join(out,name),entry=fs.lstatSync(file,{throwIfNoEntry:false});
        if(entry){assert(entry.isFile()&&!entry.isSymbolicLink(),'Unexpected build output');fs.unlinkSync(file);result.removed.push({name,bytes:entry.size});}
    }
    fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(result,null,2)+'\n');
}
