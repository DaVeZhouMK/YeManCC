// Actual read-only native endpoint and unified UI presentation; no app/Host/device.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {calibrationToolchainPreamble} from './fixtures/hc_reviewed_calibration/toolchain.mjs';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),args=process.argv.slice(2);
const selectedCase=args.length===4&&args[2]==='--case'?args[3]:'all';
if(![2,4].includes(args.length)||args[0]!=='--out'||(args.length===4&&args[2]!=='--case')||!['all','gpd-short-edge'].includes(selectedCase))throw Error('--out fresh external directory [--case gpd-short-edge] required');
const out=path.resolve(args[1]);if(fs.existsSync(out)||out===repo||out.startsWith(repo+path.sep))throw Error('FRESH_EXTERNAL_EVIDENCE_REQUIRED');fs.mkdirSync(out,{recursive:true});
const require=createRequire(path.join(repo,'package.json')),hash=b=>createHash('sha256').update(b).digest('hex');
const files=['native/main.cpp','native/win5_menu_shortcut_policy.h','capabilities/HcOneXVendorInputContract.h','capabilities/HcOemInputCapabilityBinding.h','capabilities/hc-device-catalog.generated.h','native/msi_native_rear_keyboard.h','src/bridge/controllerFeatureStatus.ts','src/bridge/controllerShortcutRules.ts','src/components/ControllerChannelStatus.vue','src/views/ButtonMappingView.vue','tools/controller_feature_status_selftest.mjs'];
const before=files.map(file=>({path:file,sha256:hash(fs.readFileSync(path.join(repo,file)))}));
const checks=[],native=[];const result={schemaVersion:1,status:'FAIL',selection:selectedCase,checks,native,sourceHashes:before,hardwareIo:false,productAppExecuted:false,gyroSourceOrControlChanged:false};
try{
 const bundle=path.join(out,'presentation.cjs');require('esbuild').buildSync({entryPoints:[path.join(repo,'src/bridge/controllerFeatureStatus.ts')],bundle:true,platform:'node',format:'cjs',outfile:bundle,logLevel:'silent'});
 const {normalizeOemInputUsage:normalize,controllerFeatureStatuses:statuses,oneXOemObservationKeys:observationKeys}=require(bundle);
 const run=(id,fn)=>{fn();checks.push({id,status:'PASS'});};
 run('deck-native-session-status',()=>{
  const buttons=['Steam','QAM','L4','R4','L5','R5'].map(name=>({name,captureImplemented:true,pressedThisSession:['L4','Steam'].includes(name)}));
  const nativeButtons={source:'neptune-hid',buttons,current:true};
  const view=()=>statuses({usage:normalize({schemaVersion:1,familyId:'valve-steam-deck',deviceClass:'HandheldCompanion.Devices.SteamDeck',supported:true,keys:[],runtime:{nativeButtons}})});
  assert.deepEqual(view().slice(0,2).map(s=>s.value),['已收到 1/4','已收到 1/2']);
  assert.deepEqual(view().map(s=>s.keyCount),['1/4','1/2',undefined]);
  nativeButtons.current=false;
  assert.equal(view()[0].keyCount,'1/4');
  assert.equal(view()[0].value,'等待输入');
  buttons.pop();
  assert.notEqual(view()[0].value,'等待输入');
 });
 const keys=[{keyId:'m1',label:'M1',backIndex:1,captureImplemented:true,physicalForm:'keyboard-vk'},{keyId:'m2',label:'M2',backIndex:2,captureImplemented:true,physicalForm:'keyboard-vk'},{keyId:'claw',label:'CLAW',backIndex:0,captureImplemented:true,triggerCapability:'click-only'},{keyId:'qs',label:'QS',backIndex:0,captureImplemented:true,triggerCapability:'click-only'}];
 const raw={schemaVersion:1,familyId:'msi-claw',deviceClass:'HandheldCompanion.Devices.ClawCG3EM',supported:true,keys,runtime:{keyboardActive:true,msiWmiState:2,msiWmiCurrent:true,nativeRearAutomaticMapping:'held'},officialFrontend:{}};
 const context={usage:normalize(raw),virtualEnabled:false,persona:'disabled',gyroEnabled:false,gyroSupported:false,observedKeys:[]};
 const feature=(c,id)=>statuses(c).find(x=>x.id===id);
 run('button counts use observed distinct keys and retain zero before first input',()=>{
  const counts=c=>statuses(c).map(s=>s.keyCount);
  assert.deepEqual(counts(context),['0/2','0/2',undefined]);
  assert.deepEqual(counts({...context,observedKeys:['m1','m1','claw','unknown']}),['1/2','1/2',undefined]);
  assert.deepEqual(counts({...context,observedKeys:['m1','m2','claw','qs']}),['2/2','2/2',undefined]);
  assert.deepEqual(counts({...context,usage:null}),[undefined,undefined,undefined]);
  const usage=normalize({...raw,keys:keys.slice(0,2).map(k=>({...k,captureImplemented:false}))});
  assert.deepEqual(counts({...context,usage,observedKeys:['m1']}),['0/2',undefined,undefined]);
 });
 run('GPD declared short-edge receipts reach native and virtual UI without claiming actions',()=>{
  const source=fs.readFileSync(path.join(repo,'native/main.cpp'),'utf8');
  const body=source.match(/static const OemKeyDef kGpdWin5Keys\[\] = \{([\s\S]*?)\n\};/)?.[1];assert(body,'actual GPD Win5 key catalog');
  const gpdKeys=[...body.matchAll(/\{"([^"]+)", "([^"]+)", (\d+), OemKeyForm::(\w+), (true|false)\}/g)].map(m=>({keyId:m[1],label:m[2],backIndex:Number(m[3]),physicalForm:m[4]==='HidButton'?'hid-button':'keyboard-vk',triggerCapability:m[5]==='true'?'click-only':'full',captureImplemented:true}));
  const usage=normalize({...raw,familyId:'gpd',deviceClass:'HandheldCompanion.Devices.GPDWin5',keys:gpdKeys,officialFrontend:{}});
  assert.equal(usage.keys.length,5);assert.equal(usage.keys.filter(key=>key.backIndex!==null).length,2);
  for(const key of usage.keys){
   const receipt={schemaVersion:1,familyId:usage.familyId,deviceClass:usage.deviceClass,observedKeys:[key.keyId,'unknown',key.keyId],actionExecutionProven:false};
   const observedKeys=observationKeys(receipt,usage);assert.deepEqual(observedKeys,[key.keyId]);
   for(const virtualEnabled of [false,true]){
    const item=feature({...context,usage,virtualEnabled,observedKeys},key.backIndex===null?'dedicated':'back');
    assert.equal(item.value,key.backIndex===null?'已收到 1/3':'已收到 1/2');assert.match(item.detail,/不等于/);
   }
   for(const bad of [null,{...receipt,schemaVersion:2},{...receipt,familyId:'onexplayer'},{...receipt,deviceClass:'HandheldCompanion.Devices.GPDWin4'},{...receipt,observedKeys:'gamepad'}])assert.deepEqual(observationKeys(bad,usage),[]);
   assert.deepEqual(observationKeys(receipt,{...usage,supported:false}),[]);
   assert.deepEqual(observationKeys(receipt,{...usage,keys:usage.keys.map(k=>({...k,captureImplemented:false}))}),[]);
  }
  assert.deepEqual(observationKeys({schemaVersion:1,familyId:'unknown',deviceClass:'unknown',observedKeys:['gamepad']},{...usage,familyId:'unknown',deviceClass:'unknown'}),[]);
  assert.deepEqual(observationKeys({schemaVersion:1,familyId:'gpd',deviceClass:usage.deviceClass,observedKeys:['unknown']},usage),[]);
 });
 if(selectedCase==='all'){

 run('MSI A2VM field receipt confirms only the observed rear key',()=>{
  const usage=normalize({...raw,deviceClass:'HandheldCompanion.Devices.ClawA2VM'});
  const receipt={schemaVersion:1,familyId:usage.familyId,deviceClass:usage.deviceClass,route:'msi-dinput',observedKeys:['m1','claw','qs','m1'],actionExecutionProven:false};
  const observedKeys=observationKeys(receipt,usage);
  assert.deepEqual(observedKeys,['m1']);
  assert.equal(feature({...context,usage,virtualEnabled:true,persona:'dualsense-edge',observedKeys},'back').value,'\u5df2\u6536\u5230 1/2');
  assert.deepEqual(observationKeys({...receipt,observedKeys:['m2']},usage),['m2']);
  for(const bad of [{...receipt,route:'keyboard-chord'},{...receipt,route:undefined},{...receipt,deviceClass:raw.deviceClass},{...receipt,familyId:'gpd'}])assert.deepEqual(observationKeys(bad,usage),[]);
  assert.deepEqual(observationKeys(receipt,{...usage,keys:usage.keys.map(key=>({...key,captureImplemented:false}))}),[]);
 });
 run('unknown receipt cannot become absent hardware or a successful input',()=>{assert.equal(normalize({}),null);assert(statuses({...context,usage:null}).slice(0,2).every(x=>x.value==='待确认'));});
 run('MSI native rear stays admitted while automatic firmware writing is held',()=>{const r=feature(context,'back');assert.equal(r.value,'待按键确认');assert.equal(r.hint,'采集路线已接入');assert.match(r.detail,/F11／F14/);assert.match(r.detail,/不限制已有键盘输入/);assert.notEqual(r.tone,'on');});
 run('native dedicated source remains available for testing without a virtual target',()=>{const r=feature(context,'dedicated');assert.equal(r.value,'待按键确认');assert.match(r.detail,/不要求虚拟手柄/);});
 run('native gyro is UI-only and does not claim hardware absence',()=>{const r=feature(context,'gyro');assert.equal(r.value,'需虚拟手柄');assert.match(r.detail,/需要开启虚拟手柄.*体感功能/);});
 run('real native rear and dedicated observations promote only the received known keys',()=>{const c={...context,observedKeys:['m1','claw','unknown']};assert.equal(feature(c,'back').value,'已收到 1/2');assert.equal(feature(c,'dedicated').value,'已收到 1/2');assert.match(feature(c,'back').detail,/不等于/);});
 run('unknown key cannot create successful capture',()=>assert.equal(feature({...context,observedKeys:['unknown']},'back').value,'待按键确认'));
 run('Steam Deck and PS5 preserve their existing virtual rear paths',()=>{for(const persona of ['steamdeck','dualsense-edge']){const r=feature({...context,virtualEnabled:true,persona},'back');assert.equal(r.value,'待按键确认');assert.match(r.detail,/两个背键通道/);}});
 run('Xbox rear limitation describes output without disabling shortcut input',()=>{const r=feature({...context,virtualEnabled:true,persona:'elite'},'back');assert.match(r.detail,/没有独立背键通道/);assert.match(r.detail,/YMCC快捷动作/);assert.notEqual(r.value,'无适配');});
 run('virtual gyro is retained even while passive telemetry is still unknown',()=>{const c={...context,virtualEnabled:true,persona:'steamdeck',gyroSupported:true,gyroEnabled:true};assert.equal(feature(c,'gyro').value,'等待输入');assert.equal(feature({...c,physicalGyroSupported:true},'gyro').value,'已识别体感源');});
 run('Xbox gyro to stick is not mislabeled unsupported',()=>{const r=feature({...context,virtualEnabled:true,persona:'elite',gyroEnabled:true},'gyro');assert.equal(r.value,'等待输入');assert.match(r.detail,/摇杆映射仍保留/);});
 run('disabled virtual gyro never auto-promotes merely from a sensor receipt',()=>assert.equal(feature({...context,virtualEnabled:true,physicalGyroSupported:true},'gyro').value,'未开启'));
 run('WMI failure leaves the existing QS keyboard fallback admitted without inventing input success',()=>{const usage=normalize({...raw,runtime:{...raw.runtime,msiWmiState:3,msiWmiCurrent:false}});for(const virtualEnabled of [false,true]){const r=feature({...context,usage,virtualEnabled},'dedicated');assert.equal(r.value,'待按键确认');assert.match(r.detail,/WMI事件订阅失败/);assert.match(r.detail,/Win\+G／Win\+Tab兼容采集/);assert.match(r.detail,/CLAW仍需WMI事件/);assert.notEqual(r.tone,'on');}});
 run('WMI failure without a keyboard fallback reports an actual unavailable collector',()=>{const usage=normalize({...raw,runtime:{...raw.runtime,keyboardActive:false,msiWmiState:3,msiWmiCurrent:false}});assert.equal(feature({...context,usage},'dedicated').value,'采集受阻');});
 run('MSI native rear still reports an unavailable keyboard reader',()=>{const usage=normalize({...raw,runtime:{...raw.runtime,keyboardActive:false}});assert.equal(feature({...context,usage},'back').value,'等待采集');});
 run('stale WMI is visible while the existing QS fallback remains available',()=>{const usage=normalize({...raw,runtime:{...raw.runtime,msiWmiCurrent:false}});const r=feature({...context,usage},'dedicated');assert.equal(r.value,'待按键确认');assert.match(r.hint,/QS/);assert.match(r.detail,/订阅尚未有效/);});
 run('firmware experimental route is not promoted to measured key success',()=>{const usage=normalize({...raw,runtime:{...raw.runtime,nativeRearAutomaticMapping:'experimental'}});assert.notEqual(feature({...context,usage},'back').tone,'on');});
 run('ROG preserves native keyboard and HID input independently of output persona',()=>{const usage=normalize({...raw,familyId:'asus-rog-ally-x',deviceClass:'HandheldCompanion.Devices.XboxROGAllyX',runtime:{keyboardActive:false,rawKeyboardActive:true}});for(const virtualEnabled of [false,true])assert.equal(feature({...context,usage,virtualEnabled},'back').value,'待按键确认');});
 run('missing keyboard reader is visible rather than called working',()=>{const usage=normalize({...raw,familyId:'asus-rog-ally-x',runtime:{}});assert.equal(feature({...context,usage},'back').value,'等待采集');});
 run('declaration-only controls remain unconnected in both modes',()=>{const usage=normalize({...raw,familyId:'valve-steam-deck',keys:keys.map(k=>({...k,captureImplemented:false}))});for(const virtualEnabled of [false,true])assert.equal(feature({...context,usage,virtualEnabled},'back').value,'采集未接入');});
 run('an unimplemented key cannot be promoted by a stray observed ID',()=>{const usage=normalize({...raw,keys:keys.map(k=>({...k,captureImplemented:false}))});assert.equal(feature({...context,usage,observedKeys:['m1']},'back').value,'采集未接入');});
 run('partial implementation is visible',()=>{const usage=normalize({...raw,familyId:'gpd',keys:keys.map(k=>({...k,captureImplemented:k.keyId!=='m2'}))});assert.equal(feature({...context,usage},'back').hint,'1/2 键已接入');});
 run('frontend failure is reported as an operation failure without inventing input causality',()=>{const usage=normalize({...raw,officialFrontend:{effective:true,pending:false,lastOutcomeKnown:true,lastOutcomeOk:false}});assert.match(feature({...context,usage},'dedicated').detail,/隔离未完成/);assert.match(feature({...context,usage},'dedicated').detail,/不能确认它已阻断/);});
 run('frontend apply is not suppression proof',()=>{const usage=normalize({...raw,officialFrontend:{effective:true,applied:true}});assert.match(feature({...context,usage},'dedicated').detail,/仍需确认原厂默认动作/);});
 run('no dedicated listing is not a claim that physical hardware has no key',()=>{const usage=normalize({...raw,keys:keys.slice(0,2)});assert.match(feature({...context,usage},'dedicated').detail,/不能据此断言硬件不存在/);});
 const page=fs.readFileSync(path.join(repo,'src/views/ButtonMappingView.vue'),'utf8');
 run('page never requests gyro detection for presentation',()=>assert(!page.includes('gyro.windowsSensors.get')));
 run('built-in Deck motion is independent of virtual persona and mapping',()=>{
   for(const persona of ['disabled','elite','steamdeck','dualsense-edge'])for(const live of [true,false]){
     const r=feature({...context,virtualEnabled:persona!=='disabled',persona,deckMotionCurrent:live},'gyro');
     assert.equal(r.value,'内置陀螺仪');assert.equal(r.hint,live?'当前有读数':'等待读数');
     assert.equal(r.tone,live?'on':'pending');
   }
   const usage=normalize({...raw,deviceClass:'HandheldCompanion.Devices.SteamDeck',familyId:'valve-steam-deck'});
   assert.equal(feature({...context,usage},'gyro').hint,'等待读数');
   assert.equal(feature({...context,persona:'steamdeck'},'gyro').value,'需虚拟手柄');
 });
 run('passive Deck telemetry precedes virtual gate but follows active and power checks',()=>{
   const block=page.slice(page.indexOf('stopPhysicalGyro = on<'),page.indexOf('setGyroTelemetryInterest(physicalGyroSupported, true)'));
   let i=-1;
   for(const token of ['!controllerActive || !channelPowerReady','gyroTelemetryReceiptCurrent','state?.neptuneBuiltIn === true','deckMotionCurrent.value = state.sensorPresent === true','if (!displayTargetEnabled.value) return;','physicalGyroSupported.value = true']){
     const next=block.indexOf(token);assert(next>i,token);i=next;
   }
 });
 const main=fs.readFileSync(path.join(repo,'native/main.cpp'),'utf8'),begin=main.indexOf('    ipc_on("oem.keys.status",'),end=main.indexOf('\n    // MSI-only controller shield.',begin);assert(begin>=0&&end>begin);const endpoint=main.slice(begin,end).trim();fs.writeFileSync(path.join(out,'actual-endpoint.cpp.inc'),endpoint);
 const logBegin=main.indexOf('static bool nativeLifecycleEventIsBase(const char* event) {');assert(logBegin>=0);const baseLogPredicate=main.slice(logBegin,main.indexOf('\n}',logBegin)+2);fs.writeFileSync(path.join(out,'actual-log-predicate.cpp.inc'),baseLogPredicate);
 run('read-only endpoint consumes existing total binding and source snapshots only',()=>{assert(endpoint.includes('oemUnifiedInputBindingFor('));assert(endpoint.includes('oemKeyCaptureImplemented('));assert(!/SwitchMode|SetFeature|CreateFile|setEnabled|QueueLifecycle|SetValue|StartContinuousCalibration/.test(endpoint));});
 const snapshot=path.join(out,'msi_native_rear_keyboard.h');fs.copyFileSync(path.join(repo,'native/msi_native_rear_keyboard.h'),snapshot);fs.copyFileSync(path.join(repo,'deps/json/json.hpp'),path.join(out,'json.hpp'));
 fs.copyFileSync(path.join(repo,'capabilities/HcOneXVendorInputContract.h'),path.join(out,'HcOneXVendorInputContract.h'));
 for(const name of ['HcOemInputCapabilityBinding.h','hc-device-catalog.generated.h'])fs.copyFileSync(path.join(repo,'capabilities',name),path.join(out,name));
 const apexBlock=main.match(/static const OemKeyDef kOneXApexKeys\[\] = \{([\s\S]*?)\n\};/);assert(apexBlock);
 const apexKeys=[...apexBlock[1].matchAll(/\{"([^"]+)", "([^"]+)", (\d+), OemKeyForm::(\w+), (true|false)\}/g)].map(m=>({keyId:m[1],label:m[2],backIndex:Number(m[3]),physicalForm:m[4]==='HidButton'?'hid-button':'keyboard-vk',triggerCapability:m[5]==='true'?'click-only':'full',captureImplemented:true}));
 for(const [table,deviceClass] of [['kAyaneoCecKeys','AYANEOAIR1S'],['kAyaneoKunKeys','AYANEOKUN'],['kAyaneo3Keys','AYANEO3'],['kAyaneoNext2Keys','AYANEONEXT2']]){
  const body=main.match(new RegExp('static const OemKeyDef '+table+'\\[\\] = \\{([\\s\\S]*?)\\n\\};'))?.[1];assert(body,table);
  const ayaKeys=[...body.matchAll(/\{"([^"]+)", "([^"]+)", (\d+), OemKeyForm::(\w+), (true|false)\}/g)].map(m=>({keyId:m[1],label:m[2],backIndex:Number(m[3]),physicalForm:'keyboard-vk',captureImplemented:true,triggerCapability:'full'}));
  run('AYA short receipts retain exact family/model guards '+deviceClass,()=>{
   const usage=normalize({...raw,familyId:'ayanero',deviceClass:'HandheldCompanion.Devices.'+deviceClass,keys:ayaKeys,runtime:{keyboardActive:true},officialFrontend:{}});
   assert(usage.keys.length>0);
   for(const key of usage.keys){
    const receipt={schemaVersion:1,familyId:'ayanero',deviceClass:usage.deviceClass,observedKeys:[key.keyId,'unregistered',key.keyId],actionExecutionProven:false};
    assert.deepEqual(observationKeys(receipt,usage),[key.keyId]);
    for(const virtualEnabled of [false,true])assert.match(feature({...context,usage,virtualEnabled,observedKeys:[key.keyId]},key.backIndex===null?'dedicated':'back').value,/已收到/);
    assert.deepEqual(observationKeys({...receipt,deviceClass:usage.deviceClass+'Wrong'},usage),[]);
    assert.deepEqual(observationKeys({...receipt,familyId:'onexplayer'},usage),[]);
    assert.deepEqual(observationKeys({...receipt,schemaVersion:2},usage),[]);
   }
  });
 }
 const aokzoeBody=main.match(/static const OemKeyDef kAokzoeKeys\[\] = \{([\s\S]*?)\n\};/)?.[1];assert(aokzoeBody);
 const aokzoeKeys=[...aokzoeBody.matchAll(/\{"([^"]+)", "([^"]+)", (\d+), OemKeyForm::(\w+), (true|false)\}/g)].map(m=>({keyId:m[1],label:m[2],backIndex:Number(m[3])}));assert.equal(aokzoeKeys.length,6);
 const scope=main.match(/^struct PowerWriteAdmissionRejected [\s\S]*?^};/m)?.[0],permit=main.match(/^class PowerPolicyWriteScope [\s\S]*?^};/m)?.[0];assert(scope&&permit);
 const scopedFixture=`
#include "${repo.replaceAll('\\','/')}/capabilities/SteamDeckCapability.h"
#include "${repo.replaceAll('\\','/')}/native/onex_x2_protocol.h"
namespace ymcc::neptune_source{
inline std::atomic<unsigned> observedButtons{0};
bool chassis(){return false;}
bool online(){return false;}
}
namespace sleep=ymcc::sleeppower;
static sleep::SharedPowerV1 fact;
static sleep::RevocationMirrors mirrors;
static int __cdecl readPower(sleep::SharedPowerV1* out,std::uint32_t size){if(size!=sizeof(fact))return 0;*out=fact;return 1;}
static bool captureSharedPowerLifecycle(sleep::SharedPowerV1& out) noexcept{return sleep::capturePower(readPower,out);}
static bool sharedPowerLifecycleCurrent(const sleep::SharedPowerV1& old) noexcept{return sleep::powerCurrent(readPower,old);}
static auto observeSharedPowerRevocation(const sleep::SharedPowerV1& old) noexcept{return mirrors.observe(readPower,old);}
${scope}
${permit}
`;
 const preamble=`#include "win5_menu_shortcut_policy.h"\n#include "HcOemInputCapabilityBinding.h"\n#include "json.hpp"\n#include "msi_native_rear_keyboard.h"\n#include <atomic>\n#include <algorithm>\n#include <string_view>\n#include <functional>\n#include <iostream>\n#include <fstream>\n#include <set>\n#include <optional>\n#include "sleep_power_revocation.h"\nusing json=nlohmann::json;${scopedFixture}${baseLogPredicate}\nenum class YmccFamily{Unknown,MsiClaw,Rog,OneXPlayer,Ayanero,Aokzoe,ValveSteamDeck};enum class OemKeyForm{KeyboardVk,HidButton,WmiEvent,Embedded};struct Key{const char* keyId;const char* label;int backIndex;bool clickOnly;OemKeyForm form;};struct OemCatalogRef{const Key* keys;int count;};struct Model{std::string consumerClass;};struct Binding{const Model* model;OemCatalogRef catalog;};struct Identity{YmccFamily family;std::string deviceClass;}g_machineIdentity;\nstd::atomic<bool>g_oemKeyHooksActive{false},g_oemRawPathActive{false},g_keyboardModifierRawSubscribed{false};std::atomic<int>g_msiWmiState{0};std::atomic<unsigned long long>g_ayaOemKeyboardEvidenceBinding{0};bool wmiCurrent=false,capture=true,logging=false,retireDuringCatalog=false;json frontend=json::object(),lastLog;std::string usedClass;unsigned queryCount=0;Model model{"canonical-msi"};Key keys[]={{"m1","M1",1,false,OemKeyForm::KeyboardVk},{"claw","CLAW",0,true,OemKeyForm::WmiEvent}};Binding binding{&model,{keys,2}};\nconst Binding& oemUnifiedInputBindingFor(YmccFamily,const std::string&){++queryCount;if(retireDuringCatalog)++fact.publicationRevision;return binding;}std::string ymccFamilyName(YmccFamily f){return f==YmccFamily::MsiClaw?"msi-claw":f==YmccFamily::Rog?"asus-rog-ally-x":f==YmccFamily::OneXPlayer?"onexplayer":f==YmccFamily::Aokzoe?"aokzoe":"unknown";}bool oemKeyCaptureImplemented(YmccFamily,const std::string& c,const std::string&){usedClass=c;return capture;}bool msiWmiShortcutAuthoritative(){return wmiCurrent;}json oemVendorStackShieldRuntimeSnapshot(){return frontend;}bool domainLogEnabled(const char*){return logging;}void appendNativeLifecycleLog(const char*,const json& j){lastLog=j;}std::function<json(const json&)>callback;void ipc_on(const char*,std::function<json(const json&)>f){callback=f;}void need(bool b,const char* n){if(!b)throw std::runtime_error(n);}\nint main(){try{`;
 const tail=`\nfact.flags=sleep::kKnown|sleep::kHardwareAllowed;fact.generation=4;fact.suspendSerial=2;fact.observedNotificationSequence=9;fact.publicationRevision=11;const auto wire=[](){return json{{"powerScope",json::array({4,2,9})},{"powerPublicationRevision",fact.publicationRevision}};};need(callback({})["ok"]==false&&queryCount==0,"unstamped status must not derive runtime evidence");const auto stale=wire();++fact.publicationRevision;need(callback(stale)["ok"]==false&&queryCount==0,"retired publication must not derive runtime evidence");retireDuringCatalog=true;need(callback(wire())["ok"]==false&&lastLog.is_null(),"publication moved during status; no stale runtime fact");retireDuringCatalog=false;queryCount=0;g_machineIdentity={YmccFamily::MsiClaw,"alias-msi"};g_oemKeyHooksActive=true;g_msiWmiState=2;wmiCurrent=true;auto j=callback(wire());need(j["schemaVersion"]==1,"schema");need(queryCount==1&&usedClass=="canonical-msi","total binding canonical identity");need(j["keys"].size()==2&&j["keys"][0]["captureImplemented"]==true,"existing capture predicate");need(j["runtime"]["nativeRearAutomaticMapping"]=="held","known failed native automatic mapping stays held");need(j["runtime"]["msiWmiCurrent"]==true,"current WMI");need(lastLog==j&&!logging&&nativeLifecycleEventIsBase("oem-key-usage-query"),"ordinary log retains capability status while detail logging is off");need(j["inputObserved"]==false&&j["defaultActionSuppressionVerified"]==false,"declaration and action evidence must not be invented");wmiCurrent=false;j=callback(wire());need(j["runtime"]["msiWmiCurrent"]==false,"stale WMI not current");capture=false;j=callback(wire());need(j["keys"][0]["captureImplemented"]==false,"unimplemented cannot be promoted");capture=true;g_machineIdentity.family=YmccFamily::Rog;g_oemKeyHooksActive=false;g_oemRawPathActive=true;frontend={{"effective",true},{"pending",true},{"lastOutcomeOk",false}};logging=true;j=callback(wire());need(j["runtime"]["msiWmiState"]==0&&j["runtime"]["msiWmiCurrent"]==false,"MSI status not leaked to ROG");need(j["runtime"]["rawKeyboardActive"]==true,"independent raw keyboard source");need(j["runtime"]["nativeRearAutomaticMapping"]=="not-applicable","MSI native hold not leaked");need(j["officialFrontend"]==frontend&&lastLog==j,"actual frontend snapshot and log receipt retained");Key rear[]={{"l4","L4",1,false,OemKeyForm::HidButton},{"r4","R4",2,false,OemKeyForm::HidButton}};model.consumerClass="HandheldCompanion.Devices.OneXPlayerApex";binding={&model,{rear,2}};g_machineIdentity={YmccFamily::OneXPlayer,"apex-alias"};j=callback(wire());need(j["keys"].size()==2&&j["keys"][0]["captureRoute"]=="onex-vendor-held","actual OneX descriptor route reaches usage reply");need(lastLog==j,"normal exported log retains OneX capture route");need(j["inputObserved"]==false&&j["defaultActionSuppressionVerified"]==false,"OneX source registration is not measured action or suppression");Key actualApexKeys[]={${apexKeys.map(k=>'{'+[JSON.stringify(k.keyId),JSON.stringify(k.label),k.backIndex,k.triggerCapability==='click-only'?'true':'false','OemKeyForm::'+(k.physicalForm==='hid-button'?'HidButton':'KeyboardVk')].join(',')+'}').join(',')}};binding={&model,{actualApexKeys,static_cast<int>(std::size(actualApexKeys))}};g_machineIdentity={YmccFamily::OneXPlayer,"HandheldCompanion.Devices.OneXPlayerApex"};j=callback(wire());need(j["keys"].size()==8,"Apex operations and rear keys remain in the actual endpoint");std::set<std::string> physical;for(const auto& key:j["keys"])if(key["backIndex"]==0){need(key.contains("physicalKeyIds"),"Apex gesture has declared physical identity");for(const auto& id:key["physicalKeyIds"])physical.insert(id.get<std::string>());}need(physical==std::set<std::string>{"turbo","keyboard","orange"},"Apex actual endpoint exposes three physical special keys");need(j["keys"][5]["physicalKeyIds"]==json::array({"orange"}),"long press shares Orange physical identity");need(j["keys"][3]["physicalKeyIds"]==json::array({"keyboard","orange"}),"combination references two existing physical keys");need(lastLog==j,"ordinary log includes the actual physical key identity");std::ofstream("apex-oem-status.json")<<j.dump(2);Key actualAokzoeKeys[]={${aokzoeKeys.map(k=>'{'+[JSON.stringify(k.keyId),JSON.stringify(k.label),0,'false','OemKeyForm::KeyboardVk'].join(',')+'}').join(',')}};binding={&model,{actualAokzoeKeys,6}};
for(const auto name:{"AOKZOEA1","AOKZOEA1Pro","AOKZOEA1X","AOKZOEA2"}){model.consumerClass=std::string("HandheldCompanion.Devices.")+name;g_machineIdentity={YmccFamily::Aokzoe,model.consumerClass};j=callback(wire());need(j["familyId"]=="aokzoe"&&j["keys"].size()==6,"AOKZOE actual status has six operations");physical.clear();for(const auto& key:j["keys"]){need(key["backIndex"]==0,"no fabricated AOKZOE rear key");need(key.contains("physicalKeyIds"),"AOKZOE operation has physical identity");for(const auto& id:key["physicalKeyIds"])physical.insert(id.get<std::string>());}need(physical==std::set<std::string>{"home","keyboard","turbo"},"AOKZOE counts three physical controls");need(j["keys"][5]["physicalKeyIds"]==json::array({"home"}),"AOKZOE long press reuses Home");need(j["keys"][3]["physicalKeyIds"]==json::array({"home","keyboard"}),"AOKZOE combination reuses two controls");std::ofstream(std::string(name)+"-oem-status.json")<<j.dump(2);}
need(ymcc::capabilities::oem::aokzoe::physicalKeyIds("HandheldCompanion.Devices.AOKZOEUnknown","home")[0].empty(),"unknown model gains no physical key metadata");
binding={nullptr,{nullptr,0}};g_machineIdentity={YmccFamily::Unknown,"unknown"};j=callback(wire());need(j["supported"]==false&&j["keys"].empty(),"unknown not admitted");std::cout<<"OEM_STATUS_PASS checks=17 hardwareIo=false\\n";return 0;}catch(const std::exception&e){std::cerr<<"OEM_STATUS_FAIL "<<e.what()<<"\\n";return 1;}}`;
 const vc='C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat';
 const controls=[['positive',endpoint,false],['fabricated-input-observation',endpoint.replace('{"inputObserved",false}','{"inputObserved",true}'),true],['fabricated-capture-support',endpoint.replace('oemKeyCaptureImplemented(g_machineIdentity.family,captureClass,key.keyId)','true'),true],['stale-wmi-promoted',endpoint.replace('msi&&msiWmiShortcutAuthoritative()','msi'),true]];
 for(const [id,code,negative]of controls){assert(!negative||code!==endpoint);for(const config of ['Release','Checked']){const dir=path.join(out,id,config);fs.mkdirSync(dir,{recursive:true});const source=path.join(dir,'consumer.cpp'),exe=path.join(dir,'consumer.exe'),batch=path.join(dir,'build.cmd');fs.writeFileSync(source,preamble+code+tail);fs.writeFileSync(batch,calibrationToolchainPreamble(vc)+'cl /nologo /std:c++20 /EHsc /utf-8 '+(config==='Release'?'/O2 /MT':'/Od /RTC1 /MTd')+' /I"'+out+'" /I"'+path.join(repo,'native')+'" "'+source+'" /Fo"'+path.join(dir,'consumer.obj')+'" /Fe"'+exe+'"\r\nexit /b %errorlevel%\r\n');const compiled=spawnSync('cmd.exe',['/d','/c',batch],{cwd:dir,windowsHide:true,encoding:'utf8',timeout:60000,maxBuffer:1024*1024});fs.writeFileSync(path.join(dir,'compile.log'),(compiled.stdout||'')+(compiled.stderr||''));assert.equal(compiled.status,0,'native status '+id+' '+config+' must compile');const call=spawnSync(exe,[],{cwd:dir,windowsHide:true,encoding:'utf8',timeout:15000});fs.writeFileSync(path.join(dir,'execute.log'),(call.stdout||'')+(call.stderr||''));assert.equal(call.status,negative?1:0);assert.match(negative?call.stderr:call.stdout,negative?/OEM_STATUS_FAIL/:/OEM_STATUS_PASS/);native.push({id,configuration:config,status:'PASS',semanticRejection:negative,exitCode:call.status,executableSha256:hash(fs.readFileSync(exe))});}}
 for(const model of ['AOKZOEA1','AOKZOEA1Pro','AOKZOEA1X','AOKZOEA2'])run('AOKZOE actual status and short receipt use three physical controls '+model,()=>{
  const actual=JSON.parse(fs.readFileSync(path.join(out,'positive/Release',model+'-oem-status.json'),'utf8')),usage=normalize(actual);
  assert.equal(usage.familyId,'aokzoe');assert.equal(usage.keys.length,6);
  for(const virtualEnabled of [false,true])for(const [ids,value]of [[['home'],'已收到 1/3'],[['homelp','home'],'已收到 1/3'],[['homekb'],'已收到 2/3'],[['hometb'],'已收到 2/3'],[['home','keyboard','turbo'],'已收到 3/3']]){
   const receipt={schemaVersion:1,familyId:'aokzoe',deviceClass:usage.deviceClass,observedKeys:[...ids,'unknown',ids[0]],actionExecutionProven:false};
   const observedKeys=observationKeys(receipt,usage);assert.deepEqual(observedKeys,ids);
   const c={...context,usage,virtualEnabled,observedKeys};assert.equal(feature(c,'dedicated').value,value);assert.match(feature(c,'dedicated').detail,/组合与长按不额外计数/);assert.equal(feature(c,'back').value,'无适配');
   for(const bad of [{...receipt,deviceClass:usage.deviceClass+'Wrong'},{...receipt,familyId:'onexplayer'},{...receipt,schemaVersion:2}])assert.deepEqual(observationKeys(bad,usage),[]);
  }
 });
 const apexActual=JSON.parse(fs.readFileSync(path.join(out,'positive/Release/apex-oem-status.json'),'utf8'));
 run('field Apex real total-catalog keys remove the no-rear-capability UI blocker',()=>{
  const usage=normalize(apexActual);
  assert.equal(apexKeys.filter(k=>k.backIndex>0).length,2);
  for(const virtualEnabled of [false,true]){const c={...context,usage,virtualEnabled};assert.equal(feature(c,'back').value,'待按键确认');assert.equal(feature({...c,observedKeys:['l4','orange']},'back').value,'已收到 1/2');assert.equal(feature({...c,observedKeys:['l4','orange']},'dedicated').value,'已收到 1/3');}
 });
 run('OneX short receipt reaches observed UI status without relying on a held snapshot',()=>{
  const usage=normalize(apexActual);
  const receipt={schemaVersion:1,familyId:usage.familyId,deviceClass:usage.deviceClass,observedKeys:['keyboard','orange','l4','keyboard','unknown',4],actionExecutionProven:false};
  const observedKeys=observationKeys(receipt,usage);assert.deepEqual(observedKeys,['keyboard','orange','l4']);
  for(const virtualEnabled of [false,true]){const c={...context,usage,virtualEnabled,observedKeys};assert.equal(feature(c,'dedicated').value,'已收到 2/3');assert.equal(feature(c,'back').value,'已收到 1/2');}
  for(const bad of [null,{...receipt,schemaVersion:2},{...receipt,familyId:'msi-claw'},{...receipt,deviceClass:'HandheldCompanion.Devices.OneXPlayer3'},{...receipt,observedKeys:'keyboard'}])assert.deepEqual(observationKeys(bad,usage),[]);
  assert.deepEqual(observationKeys(receipt,normalize(raw)),[]);
  assert.deepEqual(observationKeys({...receipt,observedKeys:['keyboard']},{...usage,keys:usage.keys.map(k=>({...k,captureImplemented:false}))}),[]);
  const page=fs.readFileSync(path.join(repo,'src/views/ButtonMappingView.vue'),'utf8');
  assert.match(page,/stopOemObserved = on<unknown>\('oem.keys.observed'/);assert.match(page,/const keys = rogSharedVolumeObserved\(receipt, oemUsage\.value\)\s*\? \['rog-shared-volume'\] : oneXOemObservationKeys\(receipt, oemUsage\.value\)/);assert.match(page,/stopOemObserved\?\.\(\)/);
 });
 run('Apex three physical special keys remain three across long press and combined operations',()=>{
  const usage=normalize(apexActual);assert.equal(usage.keys.length,8);assert.equal(usage.keys.filter(k=>k.backIndex===null).length,6);
  for(const virtualEnabled of [false,true])for(const [observedKeys,expected] of [
   [['orange'],'已收到 1/3'],[['orangelp'],'已收到 1/3'],[['orange','orangelp'],'已收到 1/3'],[['orangekb'],'已收到 2/3'],[['orangetb'],'已收到 2/3'],[['keyboard','turbo','orange'],'已收到 3/3'],[['orangekb','orangetb','orangelp','keyboard','turbo','orange'],'已收到 3/3']]){
    const c={...context,usage,virtualEnabled,observedKeys};const f=feature(c,'dedicated');assert.equal(f.value,expected);assert.equal(f.keyCount,expected.split(' ')[1]);assert.match(f.detail,/组合与长按不额外计数/);assert.equal(feature(c,'back').value,'待按键确认');
  }
  const invalid=normalize({...apexActual,keys:apexActual.keys.map(k=>({...k,physicalKeyIds:[k.backIndex?'keyboard':'l4']}))});assert(invalid.keys.every(k=>k.physicalKeyIds===undefined));
  const unknown=normalize({...apexActual,keys:apexActual.keys.map(k=>({...k,physicalKeyIds:['not-declared']}))});assert(unknown.keys.every(k=>k.physicalKeyIds===undefined));
  assert.deepEqual(usage.keys.find(k=>k.keyId==='orangekb').physicalKeyIds,['keyboard','orange']);assert.deepEqual(usage.keys.find(k=>k.keyId==='orangelp').physicalKeyIds,['orange']);
 });
 result.nativeEndpoint={sha256:hash(Buffer.from(endpoint)),actualSourceCopied:true,baseLogPredicateSha256:hash(Buffer.from(baseLogPredicate)),ioBoundary:'existing machine/catalog/source snapshots and log output supplied in memory; actual query and ordinary-log admission implementations execute unchanged'};
 }
 const changed=before.filter(r=>hash(fs.readFileSync(path.join(repo,r.path)))!==r.sha256);assert.equal(changed.length,0,'source changed during test');result.status='PASS';
}catch(error){result.error=String(error.stack||error);}
result.summary={presentationChecks:checks.length,nativeExecutions:native.length,nativeSemanticRejections:native.filter(x=>x.semanticRejection).length};fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify({status:result.status,...result.summary,error:result.error}));if(result.status!=='PASS')process.exitCode=2;
