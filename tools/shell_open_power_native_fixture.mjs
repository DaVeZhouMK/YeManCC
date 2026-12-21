import assert from 'node:assert/strict';
import fs from 'node:fs';
import {extract} from './fixtures/legion_motion_consumer/extract_main.mjs';

const main=fs.readFileSync(new URL('../native/main.cpp',import.meta.url),'utf8');
const section=(from,to)=>{
  const a=main.indexOf(from),b=main.indexOf(to,a+1);
  assert(a>=0&&b>a);
  return main.slice(a,b);
};
const preferences=fs.readFileSync(new URL('../native/boot_mode_preferences.h',import.meta.url),'utf8');
const origin=preferences.match(/enum class WriteOrigin [\s\S]*?^\}/m);
assert.ok(origin?.[0].includes('readOrigin('));
const cpp=fs.readFileSync(new URL('./shell_open_power_native_fixture.cpp.in',import.meta.url),'utf8');
console.log(cpp.replace('/* PRODUCTION_PERMIT */',()=>section('class PowerPolicyWriteScope {','static PowerPolicyWriteScope requireMediaReadPermit'))
  .replace('/* PRODUCTION_EXECUTE_BINDER */',()=>section('using ScopedShellExecute =','static json runQueuedScopedShell('))
  .replace('/* PRODUCTION_TARGET_BINDER */',()=>section('using QueuedShellTarget =','static json runGamepadVibration('))
  .replace('/* PRODUCTION_BATTERY_BINDER */',()=>section('using BatteryChargeRequest =','static IpcFn bindOptiMutation('))
  .replace('/* PRODUCTION_CHARGE_ORIGIN */',()=> 'using Json=json;\n'+origin[0])
  .replace('/* PRODUCTION_BATTERY_HANDLER */',()=>section('    g_batteryChargeRequest=[powerRoot,stateRoot]','    for (const auto* operation : {"get","refresh","set","release"})'))
  .replace('/* PRODUCTION_STEAM */',()=>extract(main,'dispatchGenericSteamShell').code)
  .replace('/* PRODUCTION_BOOT_STEAM */',()=>extract(main,'bootSelectedSteamLaunch').code)
  .replace('/* PRODUCTION_HANDLER */',()=>section('    const auto openShellTarget =','    g_optiPrepareCatalog=[]'))
  .replace('/* PRODUCTION_CATALOG */',()=>section('    g_optiPrepareCatalog=[]','    const auto executeShellProgram ='))
  .replace('/* PRODUCTION_EXECUTE */',()=>section('    const auto executeShellProgram =','    g_radialOpenWindowsTarget=['))
  .replace('/* PRODUCTION_RADIAL */',()=>section('    g_radialOpenWindowsTarget=[','    // Shell API runs in an exact owned'))
  .replace('/* PRODUCTION_FXSOUND */',()=>section('static json fxSoundStateJson(','static IpcFn bindGameDetection(')));
