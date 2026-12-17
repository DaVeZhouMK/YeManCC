// One original source collector shared by the baseline executor and its declaration.
// Filesystem inspection only: no compiler, worker or product is started.
import fs from 'node:fs';import path from 'node:path';
import {NATIVE_LAUNCH_NOIO_SOURCE_INPUTS} from './native-launch-noio/index.mjs';
import {NATIVE_LAUNCH_WORKER_SOURCE_INPUTS} from './native-launch-worker.mjs';
import {CSS_APPEARANCE_WORKER_SOURCE_INPUTS} from './css-appearance-worker.mjs';
import {getCssAppearanceInputs} from './css-appearance-sequence.mjs';
import {officialLoaderRelativePath} from './official-loader-data.mjs';
export function getBaselineSourceFiles(repoRoot,{externalLoader=false}={}){
const root=path.resolve(repoRoot),here=path.join(root,'tools/ymcc_sim/global/decky-update-recovery');
function closure(file,seen=new Set()) {if(seen.has(file)||!fs.existsSync(file))return seen;seen.add(file);for(const m of fs.readFileSync(file,'utf8').matchAll(/^\s*#include\s+"([^"\n]+)"/gm)){const candidate=[path.resolve(path.dirname(file),m[1]),path.join(root,'native',m[1]),path.join(root,'deps/json',m[1])].find(fs.existsSync);if(candidate&&candidate.startsWith(root+path.sep))closure(candidate,seen);}return seen;}
const files=[path.join(root,'tools/ymcc_sim/global/decky-persistent-lifecycle/baseline-environment.mjs'),path.join(root,'tools/decky_wake_chain_selftest.mjs'),path.join(root,'tools/fixtures/decky_mirror_host_fixture.mjs'),path.join(root,'src/bridge/deckyMirrorRelay.ts'),path.join(root,'tools/decky_sidebar_frontend_boot_selftest.mjs'),path.join(root,'native/decky_sidebar_frontend_update.js'),path.join(root,'native/decky_sidebar_frontend_update_script.h'),path.join(root,'tools/decky_manual_repair_selftest.mjs'),path.join(root,'src/bridge/deckySidebar.ts'),path.join(root,'src/bridge/powerLifecycleState.ts'),path.join(root,'native/decky_sidebar_manual_repair.h'),...new Set([...closure(path.join(here,'native-fixture.cpp')),...closure(path.join(root,'native/decky_update_recovery.h')),path.join(root,'native/main.cpp'),path.join(root,'native/steam_live.js'),path.join(root,'native/steam_live_script.h'),path.join(root,'native/steam_ui_mode.h'),...fs.readdirSync(here).filter(f=>!f.endsWith('.md')&&fs.statSync(path.join(here,f)).isFile()).map(f=>path.join(here,f))])];
for(const relative of ["native/steam_native_launch.h","native/steam_native_launch_windows.h","tools/steam_native_launch_selftest.cpp","tools/steam_native_launch_selftest.ps1","tools/steam_native_launch_regression.mjs","tools/steam_launch_admission_selftest.mjs","tools/steam_linked_launch_selftest.mjs","src/views/PowerView.vue",'tools/decky_no_repeat_context_selftest.mjs','decky-plugin/vendor/decky-loader.lock.json','tools/steam_appearance_automatic_refresh_selftest.ps1','tools/ymcc_sim/global/decky-update-recovery/appearance-library-fixture.ps1','tools/steam_startup_observation_selftest.ps1','tools/steam_startup_observation_extract.mjs','tools/steam_startup_observation_selftest.cpp','tools/steam_cssloader_use_selftest.ps1','tools/steam_cssloader_resume_selftest.ps1','tools/steam_cssloader_resume_selftest.cpp','tools/steam_cssloader_resume_extract.mjs','tools/steam_appearance_render_plan_selftest.ps1','native/steam_cssloader_legacy_links.h','tools/steam_cssloader_legacy_links_selftest.cpp','tools/steam_cssloader_legacy_links_selftest.ps1','tools/steam_css_addon_retired_selftest.mjs','src/bridge/yeman.ts','src/views/SteamView.vue','PowerControl/YeManSteam.vbs','native/steam_cssloader_mode.h','native/steam_cssloader_guard.h','PowerControl/steam-appearance.ps1','PowerControl/steam-appearance/preset.ps1','PowerControl/steam-appearance/idle.ps1','PowerControl/steam-appearance/resident.ps1','PowerControl/steam-appearance/manifest.json'])files.push(path.join(root,relative));
for(const relative of ["native/decky_sidebar_setup.h","tools/decky_sidebar_setup_selftest.cpp","tools/decky_sidebar_runtime_preparation_selftest.cpp","tools/decky_sidebar_runtime_regression.mjs","tools/decky_sidebar_runtime_lifecycle_probe.mjs","tools/ymcc_sim/global/decky-update-recovery/field-record-native-startup-20261022.json"]){const file=path.join(root,relative);if(!files.includes(file))files.push(file);}
for(const relative of NATIVE_LAUNCH_NOIO_SOURCE_INPUTS){const file=path.join(root,relative);if(!files.includes(file))files.push(file);}
for(const relative of ["decky-plugin/src/index.tsx","decky-plugin/src/PerformanceControls.tsx","decky-plugin/src/performanceIntentQueue.ts","decky-plugin/src/performanceModel.ts","decky-plugin/src/fanChoiceDebounce.ts","tools/decky_slider_stability_selftest.mjs","tools/decky_sidebar_client_selftest.mjs","tools/fixtures/decky_game_memory_store.mjs","tools/decky_performance_intent_selftest.mjs","tools/decky_sidebar_slider_drag_selftest.mjs","tools/fixtures/decky_task_paths.mjs"]){const file=path.join(root,relative);if(!files.includes(file))files.push(file);}
const sliderScratchHelper=path.join(root,'tools/fixtures/hc_reviewed_calibration/toolchain.mjs');
if(!files.includes(sliderScratchHelper))files.push(sliderScratchHelper);
for(const relative of ['tools/decky_trainer_foreground_selftest.mjs','tools/game_trainer_foreground_selftest.ps1','src/bridge/gameTrainer.ts','src/bridge/trainerLifecycle.ts','src/bridge/deckyTrainerActions.ts','src/bridge/deckyMirrorHost.ts','PowerControl/Trainer/TrainerForeground.ps1','PowerControl/Trainer/TrainerLaunch.ps1','PowerControl/Trainer/TrainerBackend.psm1','PowerControl/YeManTrainerLaunch.ps1']){const file=path.join(root,relative);if(!files.includes(file))files.push(file);}
for(const relative of ["tools/decky_trainer_recovery_selftest.mjs","tools/fixtures/game_trainer_recovery_fixture.mjs","tools/fixtures/trainer_ready_tmnt_20261022.json","src/bridge/gameTrainerRecovery.ts","src/bridge/gameTrainerAuto.ts"]){const file=path.join(root,relative);if(!files.includes(file))files.push(file);}
// The unchanged foreground consumer imports the Trainer module and copies all
// of its PowerShell files into a negative fixture. These are runtime inputs too.
for(const relative of [...fs.readdirSync(path.join(root,'PowerControl/Trainer')).filter(name=>/\.(?:ps1|psm1)$/.test(name)).map(name=>'PowerControl/Trainer/'+name),'PowerControl/GameTitlePolicy.ps1','PowerControl/GameTitlePolicy.json']){const file=path.join(root,relative);if(!files.includes(file))files.push(file);}
for(const relative of ['tools/steam_cssloader_exit_selftest.ps1','tools/steam_cssloader_exit_selftest.cpp','tools/steam_cssloader_exit_extract.mjs']){const file=path.join(root,relative);if(!files.includes(file))files.push(file);}
for(const relative of ["native/steam_cssloader_launch.h","tools/steam_cssloader_manual_observation_selftest.cpp","tools/steam_cssloader_manual_observation_selftest.ps1","tools/steam_cssloader_manual_observation_extract.mjs","tools/steam_appearance_manual_observation_selftest.ps1","tools/steam_appearance_content_update.mjs","tools/steam_appearance_use_service_selftest.mjs"]){const file=path.join(root,relative);if(!files.includes(file))files.push(file);}
// Original resource consumers freeze their reviewed compiler authority as data.
files.push(path.join(root,'tools/ymcc_sim/global/decky-persistent-lifecycle/owned-tools.json'));
// Bundler alias configuration is an input even for wholly inert consumers.
for(const relative of ['tsconfig.json','tsconfig.node.json','package.json']){const file=path.join(root,relative);if(!files.includes(file))files.push(file);}
// The unchanged memory-store consumer reads these source modules directly.
// Declare them as inputs so selected-source runs and drift checks cover them.
for(const relative of ['src/bridge/performanceControls.ts','src/bridge/controllerPersona.ts','src/bridge/virtualTargetPolicy.ts','src/bridge/settingsSnapshot.ts','src/bridge/settingsRepository.ts','src/bridge/performanceSchedule.ts','src/bridge/quickActionLock.ts','src/bridge/gamePolicyHysteresis.ts','PowerControl/GameTitlePolicy.json','src/bridge/gamedetect.ts','src/bridge/frameRateModel.ts','PowerControl/decky/PluginLoader_noconsole.exe']){const file=path.join(root,relative);if(!files.includes(file))files.push(file);}
const appearancePack=JSON.parse(fs.readFileSync(path.join(root,'PowerControl/steam-appearance/manifest.json'),'utf8'));for(const file of appearancePack.files)files.push(path.join(root,'PowerControl/steam-appearance/themes',file.path));
files.push(path.join(root,'tools/fixtures/steam_session_observer_publication.mjs'),path.join(root,'tools/decky_retained_session_repair_selftest.mjs'),path.join(root,'native/decky_package_maintenance.ps1'),path.join(root,'native/decky_package_maintenance_script.h'),path.join(root,'tools/decky_package_maintenance_embed.mjs'),path.join(root,'tools/decky_package_maintenance_selftest.ps1'));
// The original Decky package ownership case also executes these ordinary rollback functions.
files.push(path.join(root,'native/update_install_recovery.ps1'),path.join(root,'native/update_install_recovery_script.h'));
files.push(...NATIVE_LAUNCH_WORKER_SOURCE_INPUTS.map(relative=>path.join(root,relative)));
for(const relative of ['tools/ymcc_sim/global/decky-update-recovery/css-required-forwarding.mjs',...CSS_APPEARANCE_WORKER_SOURCE_INPUTS,...getCssAppearanceInputs(root)]){const file=path.join(root,relative);if(!files.includes(file))files.push(file);}
files.push(path.join(root,'tools/ymcc_sim/global/decky-update-recovery/resource-fixture-tools.json'),path.join(root,'tools/ymcc_sim/global/decky-update-recovery/resource-fixture-tools.mjs'));
files.push(...['tools/decky_resource_cache_selftest.mjs','tools/decky_resource_cache_selftest.cpp','tools/decky_resource_worker_selftest.mjs','tools/decky_resource_worker_selftest.cpp','native/decky_resource_worker.h','native/decky_sidebar_resource_cache.h','native/decky_binding_worker_entry.h','native/decky_binding_process_owner.h','native/decky_binding_client.h'].map(relative=>path.join(root,relative)));
// Close repository-local literal reads and static local module imports. This
// includes source modules bundled by nested consumers; assertions stay unchanged.
const literalSeen=new Set();
// These are not source dependencies: the appearance fixtures supply a private
// runtime link, and the snapshot manifest describes the capture, not Decky.
const incidentalLiteralPaths=new Set(['PowerControl/steam-appearance/backend.path','.ymcc-source-snapshot/manifest.json'].map(relative=>path.join(root,relative).toLowerCase()));
const resolveLocalInput=candidate=>[candidate,...['.mjs','.js','.ts','.tsx','.vue','.json','.css','/index.mjs','/index.js','/index.ts'].map(ext=>candidate+ext)].find(file=>fs.existsSync(file)&&fs.statSync(file).isFile());
for(let index=0;index<files.length;index++){
 const owner=files[index];if(!/\.(?:mjs|js|ts|tsx|vue)$/.test(owner)||literalSeen.has(owner))continue;literalSeen.add(owner);
 const source=fs.readFileSync(owner,'utf8'),candidates=[];
 for(const match of source.matchAll(/(?:path\.join\(root,\s*|functions\(\s*)['"]([^'"\r\n]+)['"]/g)){
  const relative=match[1];if(path.isAbsolute(relative)||relative.split(/[\\/]/).includes('..'))throw Error('Literal source input escaped repository: '+relative);
  candidates.push(path.resolve(root,relative));
 }
 for(const match of source.matchAll(/(?:from\s*|import\s*(?:\(\s*)?|require\(\s*|new URL\(\s*)['"]((?:\.|@\/)[^'"\r\n]+)['"]/g)){
  const specifier=match[1].split('?')[0];candidates.push(specifier.startsWith('@/')?path.resolve(root,'src',specifier.slice(2)):path.resolve(path.dirname(owner),specifier));
 }
 for(const candidate of candidates){if(!candidate.toLowerCase().startsWith((root+path.sep).toLowerCase()))throw Error('Local module input escaped repository: '+candidate);if(incidentalLiteralPaths.has(candidate.toLowerCase()))continue;const resolved=resolveLocalInput(candidate);if(resolved&&!files.includes(resolved))files.push(resolved);}
}
// Nested native consumers compile their own source trees, not only the main
// recovery fixture. Close every declared native translation unit/header too.
files.push(path.join(root,'native/steam_window_event_budget.h'),path.join(root,'native/steam_startup_capture_diagnostic.h'));
const nestedNative=new Set();for(const file of [...files])if(/\.(?:cpp|h)$/.test(file)&&file!==path.join(root,'native/main.cpp'))closure(file,nestedNative);
for(const file of nestedNative)if(!files.includes(file))files.push(file);
// Existing explicit shared-power variant; no default producer or new ID.
for(const relative of ["native/sleep_power_observation.h","native/sleep_power_remote_contract.h","native/sleep_power_remote_provider.h","tools/ymcc_sim/global/decky-update-recovery/shared-power-remote-provider.h","native/recovery_power_projection.h","native/recovery_resume_commit.h","native/recovery_state_publisher.h","native/recovery_power_boundary.h","native/steam_original_recovery_runtime.h","native/steam_original_recovery_policy.h","native/sleep_recovery_auto.h","native/sleep_resume_classification_native.inc","native/sleep_power_revocation.h","native/recovery_service.cpp","native/recovery_ui_progress.h","native/sleep_power_state.h","tools/recovery_ui_progress_win32_selftest.cpp","tools/fixtures/recovery_shared_power.mjs","tools/fixtures/recovery_shared_power_cases.h"]){const file=path.join(root,relative);if(!files.includes(file))files.push(file);}
for(const relative of ['tools/ymcc_sim/global/decky-update-recovery/official-loader-data.mjs','tools/decky-loader-contract.mjs']){
 const file=path.join(root,relative);
 if(!files.includes(file))files.push(file);
}
return externalLoader?files.filter(file=>file!==path.join(root,officialLoaderRelativePath)):files;
}
