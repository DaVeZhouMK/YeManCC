// Bounded export metadata evidence; raw periodic snapshots belong to the detailed log.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { withHwinfoFixtureOutput } from './fixtures/hwinfo_fixture_output.mjs';
import { calibrationToolchainPreamble } from './fixtures/hc_reviewed_calibration/toolchain.mjs';

const root = process.cwd();
const explicitOutput = process.env.YMCC_MONITOR_EXPORT_TEST_OUT;
const logName = 'EXPORT-STATE-BUILD.log';
const resultName = 'EXPORT-STATE-RESULT.json';
const code=`#include <iostream>
#include "${root.replaceAll('\\','/')}/native/monitor_export_state.h"
int main(){using json=nlohmann::json;int n=0,bad=0;auto check=[&](const char*name,bool ok){++n;if(!ok)++bad;std::cout<<(ok?"PASS ":"FAIL ")<<name<<"\\n";};const auto make=[](const json& c,const json& s,long long now=10000){return ymcc::monitorexport::snapshot(c,{{"processor","test-CPU"},{"deviceClass","test-device"}},s,now,"parsed");};
 const json cache={{"available",true},{"collectedAt",9000},{"session",123},{"generation",4},{"seq",9},{"hwDown",false},{"top","{\\"tdpW\\":30}"},{"fps",nullptr}},saved={{"rtss",{{"monitorOutput",{{"enabled",true},{"output","ymcc"},{"ymcc",{{"layout","capsule"},{"hideUnavailable",true}}}}}}}};
 auto r=make(cache,saved);check("export retains cache identity/timestamps without raw payload",r["snapshot"]["collectedAt"]==9000&&r["snapshot"]["generation"]==4&&!r["snapshot"].contains("top")&&r["snapshot"]["topPresent"]==true);check("cache age is observed, never reset to export time",r["cacheAgeMs"]==1000);check("no acquisition or new demand is claimed",r["hardwareProbes"]==false&&r["newCollectionDemand"]==false);check("no historical series is claimed",r["historicalSamplesIncluded"]==false);check("separate cache/preferences capture is not claimed atomic",r["cacheAndSettingsAtomic"]==false);check("actual saved monitor preferences are included",r["savedMonitorPreferencesPresent"]==true&&r["savedMonitorPreferences"]["enabled"]==true&&r["savedMonitorPreferences"]["ymcc"]["layout"]=="capsule");check("cached machine identity is labelled",r["machine"]["processor"]=="test-CPU"&&r["machineIdentitySource"]=="existing-native-startup-cache");
 auto disabled=saved;disabled["rtss"]["monitorOutput"]["enabled"]=false;r=make(cache,disabled);check("disabled monitor stays disabled",r["savedMonitorPreferences"]["enabled"]==false);check("export never modifies caller cache/settings",cache["collectedAt"]==9000&&saved["rtss"]["monitorOutput"]["enabled"]==true);
 r=make({{"available",false}},json::object());check("no demand cache remains unavailable",r["snapshot"]["available"]==false);check("missing preferences are not silently replaced by defaults",r["savedMonitorPreferencesPresent"]==false&&r["savedMonitorPreferences"].is_null());check("missing cache time is unknown",r["cacheAgeMs"].is_null());
 r=make({{"collectedAt",11000}},saved);check("future cache time is unknown, not negative age",r["cacheAgeMs"].is_null());r=make({{"collectedAt",0}},saved);check("zero cache time is unknown",r["cacheAgeMs"].is_null());r=make(cache,{{"rtss",{{"monitorOutput","invalid"}}}});check("malformed preferences stay unknown",r["savedMonitorPreferencesPresent"]==false);
 auto mapping=saved;auto& stored=mapping["rtss"]["monitorOutput"];
 stored["enabled"]=false;stored["gamepadStatusEnabled"]=true;stored["gamepadStatusAppearance"]="follow";
 stored["gamepadStatusScale"]=150;stored["gamepadStatusPosition"]={{"x",0.25},{"y",0.75},{"revision",7},{"private","omit"}};
 stored["ymcc"]["dragLocked"]=true;
 const auto prefs=[&](const json& doc){return make(cache,doc).at("savedMonitorPreferences");};
 r=prefs(mapping);check("saved mapping intent is independent of HUD and does not claim runtime visibility",
    r["enabled"]==false&&r["gamepadStatusEnabled"]==true&&r["gamepadStatusAppearance"]=="follow"&&r["gamepadStatusScale"]==150&&!r.contains("gamepadStatusVisible"));
 check("saved mapping placement exports only normalized position and revision",r["gamepadStatusPosition"]==json({{"x",0.25},{"y",0.75},{"revision",7}})&&r["ymcc"]["dragLocked"]==true);
 stored["gamepadStatusEnabled"]=false;r=prefs(mapping);check("explicit mapping OFF is retained",r["gamepadStatusEnabled"]==false);
 r=prefs(saved);check("absent mapping fields are not written as defaults",!r.contains("gamepadStatusEnabled")&&!r.contains("gamepadStatusPosition")&&!r.contains("gamepadStatusScale")&&!r.contains("gamepadStatusAppearance"));
 stored["gamepadStatusEnabled"]="true";stored["gamepadStatusAppearance"]=std::string(4096,'a');stored["gamepadStatusScale"]=500;
 stored["gamepadStatusPosition"]["x"]=2;stored["ymcc"]["dragLocked"]=0;r=prefs(mapping);
 check("invalid saved mapping data cannot masquerade as an admitted setting",!r.contains("gamepadStatusEnabled")&&!r.contains("gamepadStatusPosition")&&!r.contains("gamepadStatusScale")&&!r.contains("gamepadStatusAppearance")&&!r["ymcc"].contains("dragLocked"));
 stored["gamepadStatusPosition"]["x"]=0.5;stored["gamepadStatusPosition"]["revision"]=9007199254740992ULL;
 check("unsafe drag revision is not exported",!prefs(mapping).contains("gamepadStatusPosition"));
 auto hud=saved;auto& intent=hud["rtss"]["monitorOutput"];
 r=prefs(hud);
 check("absent timing and CPU switches are not synthesized",!r.contains("ymccVisibility")&&!r["ymcc"].contains("visibility")&&!r.contains("ymccTemplate")&&!r.contains("popupEnabled")&&!r.contains("cpuTemperatureLimit"));
 intent["ymccVisibility"]="game-running";intent["ymccTemplate"]="A";intent["ymcc"]["visibility"]="always";
 intent["ymccTemplates"]={{"B",{{"visibility","game-focused"},{"private","omit"}}}};
 r=prefs(hud);
 check("shared timing and conflicting mirror remain distinguishable",r["ymccVisibility"]=="game-running"&&r["ymccTemplate"]=="A"&&r["ymcc"]["visibility"]=="always"&&!r.contains("ymccTemplates"));
 intent["popupEnabled"]=false;intent["cpuThrottleAlert"]=true;intent["cpuTemperatureAlert"]=false;intent["cpuTemperatureLimit"]=85;
 r=prefs(hud);
 check("muted saved alert switches do not imply runtime state",r["popupEnabled"]==false&&r["cpuThrottleAlert"]==true&&r["cpuTemperatureAlert"]==false&&r["cpuTemperatureLimit"]==85&&!r.contains("visible"));
 bool limits=true;for(int limit:{80,85,90,95,100}){intent["cpuTemperatureLimit"]=limit;limits=limits&&prefs(hud)["cpuTemperatureLimit"]==limit;}
 check("all five supported CPU alert limits retained",limits);
 intent["ymccVisibility"]=std::string(4096,'a');intent["ymccTemplate"]="C";intent["ymcc"]["visibility"]=false;
 intent["popupEnabled"]=1;intent["cpuThrottleAlert"]="true";intent["cpuTemperatureAlert"]=nullptr;intent["cpuTemperatureLimit"]=86;
 r=prefs(hud);
 check("invalid timing template and alert values are omitted",!r.contains("ymccVisibility")&&!r.contains("ymccTemplate")&&!r["ymcc"].contains("visibility")&&!r.contains("popupEnabled")&&!r.contains("cpuThrottleAlert")&&!r.contains("cpuTemperatureAlert")&&!r.contains("cpuTemperatureLimit"));
 const auto temperature=[&](const json& top){return make({{"top",top.dump()}},saved)["snapshot"]["cpuTemperatureEvidenceV1"];};
 r=temperature({{"cpuTempValid",false},{"tempC",0},{"hwDown",false}});check("invalid zero and missing timestamp stay distinct",r==json({{"topState","parsed"},{"validity","reported-invalid"},{"valueState","in-display-range"},{"topHwDown",false},{"topTimestampState","missing"}}));
 r=temperature({{"cpuTempValid",true},{"tempC",151},{"hwDown",true}});check("flag range and hardware down remain independent",r["validity"]=="reported-valid"&&r["valueState"]=="out-of-display-range"&&r["topHwDown"]==true&&!r.contains("tempC"));
 r=temperature({{"cpuTempValid",1},{"tempC",nullptr}});check("wrong validity type and null value stay distinct",r["validity"]=="non-boolean"&&r["valueState"]=="null"&&r["topHwDown"].is_null());
 const auto timing=make({{"top",json({{"ts",3000},{"tempC",42}}).dump()},{"collectedAt",9833}},saved);
 r=temperature({{"ts",10001}});const auto fractional=temperature({{"ts",1.5}});
 check("sample age is independent of cache age and invalid times have no age",timing["cacheAgeMs"]==167&&timing["snapshot"]["cpuTemperatureEvidenceV1"]["topSampleAgeMs"]==7000&&r["topTimestampState"]=="future"&&!r.contains("topSampleAgeMs")&&fractional["topTimestampState"]=="invalid"&&!fractional.contains("topSampleAgeMs"));
 check("missing top is not a parsed sample",make(json::object(),saved)["snapshot"]["cpuTemperatureEvidenceV1"]["topState"]=="not-present");
 check("malformed top is rejected",make({{"top","{bad"}},saved)["snapshot"]["cpuTemperatureEvidenceV1"]["topState"]=="not-a-json-object");
 check("oversized top is skipped",make({{"top",std::string(65537,' ')}},saved)["snapshot"]["cpuTemperatureEvidenceV1"]["topState"]=="byte-limit");
 json gap={{"available",true},{"fpsActive",true},{"fpsGap",{{"presented","foreign-target"},{"displayed","matched-zero"}}}};
 const auto missing=make(gap,saved)["snapshot"]["frameEvidenceV1"];
 check("no packet preserves only the two HW attribution tags",missing["packet"]=="not-present"&&missing["presented"]=="foreign-target"&&missing["displayed"]=="matched-zero");
 gap["fpsGap"]["presented"]="PRIVATE_EXE";
 check("unknown gap tags cannot expose captions",make(gap,saved).dump().find("PRIVATE_EXE")==std::string::npos);
 gap["fpsActive"]=false;
 check("no gap tags after FPS stop",!make(gap,saved)["snapshot"]["frameEvidenceV1"].contains("displayed"));
 gap["fpsActive"]=true;gap["available"]=false;
 check("no gap tags from unavailable snapshots",!make(gap,saved)["snapshot"]["frameEvidenceV1"].contains("displayed"));
 const auto frames=[&](const std::string& raw){return make({{"fps",raw}},saved)["snapshot"]["frameEvidenceV1"];};
 json packet={{"fps",180},{"fpsSource","hwinfo-lossless-displayed"},{"fpsObservedAt",9000},{"fpsValidUntil",14000},
    {"fps1",0},{"fps1Source","hwinfo-presented-1percent-low"},{"fps1ObservedAt",5000},{"fps1ValidUntil",10000},{"game","PRIVATE_GAME"}};
 const auto active=frames(packet.dump());
 check("LS average and zero Low have independent deadlines",active["avg"]["window"]=="within"&&active["avg"]["source"]=="hwinfo-lossless-displayed"&&
    active["low"]["source"]=="hwinfo-presented-1percent-low"&&active["low"]["hasValue"]==true&&active["low"]["window"]=="expired");
 packet["fpsSource"]="PRIVATE_SOURCE";packet["fpsObservedAt"]=11000;packet["fps1"]=-1;packet["fps1ValidUntil"]=0;
 const auto unknown=frames(packet.dump());
 check("no game, raw reading or arbitrary source exported",unknown.dump().find("PRIVATE")==std::string::npos&&unknown["avg"]["source"]=="unknown"&&!unknown["avg"].contains("fps")&&unknown.dump().find("180")==std::string::npos);
 check("future sample and missing Low are not current",unknown["avg"]["window"]=="future"&&unknown["low"]["hasValue"]==false&&unknown["low"]["window"]=="unknown");
 check("missing, malformed and oversized frame packets distinguished",frames("")["packet"]=="not-present"&&frames("{")["packet"]=="not-a-json-object"&&frames(std::string(65537,' '))["packet"]=="byte-limit");
 std::cout<<"TOTAL "<<n<<" FAILED "<<bad<<"\\n";return bad?2:0;}
`;
function runFixture(evidence) {
  if (evidence) {
    for (const name of [logName, resultName]) {
      assert(!fs.lstatSync(path.join(evidence, name), {throwIfNoEntry: false}), `Existing monitor export receipt: ${name}`);
    }
  }
  return withHwinfoFixtureOutput(undefined, 'monitor-export-state', (out, env) => {
    for (const name of Object.keys(env)) {
      if (/^(CL|_CL_|LINK|_LINK_|LIBPATH|VSCMD_DEBUG)$/i.test(name)) delete env[name];
    }
    const source = path.join(out, 'export-state.cpp');
    const executable = path.join(out, 'export-state.exe');
    const batch = path.join(out, 'build-export-state.cmd');
    const vcvars = 'C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat';
    fs.writeFileSync(source, code, {flag: 'wx'});
    fs.writeFileSync(batch, calibrationToolchainPreamble(vcvars)
      + `cl /nologo /std:c++20 /utf-8 /EHsc /W4 "${source}" /Fo"${path.join(out, 'export-state.obj')}" /Fe"${executable}"\r\nexit /b %ERRORLEVEL%\r\n`, {flag: 'wx'});
    const childOptions = {cwd: out, env, windowsHide: true, encoding: 'utf8', maxBuffer: 2e6};
    const build = spawnSync('cmd.exe', ['/d', '/s', '/c', `""${batch}""`],
      {...childOptions, timeout: 60000, windowsVerbatimArguments: true});
    const native = build.status === 0 ? spawnSync(executable, [], {...childOptions, timeout: 10000}) : undefined;
    const diagnostics = [build, native].filter(Boolean).flatMap(child =>
      [child.stdout, child.stderr, child.error?.message]).filter(Boolean).join('\n');
    const cases = (native?.stdout ?? '').split(/\r?\n/).filter(line => /^(PASS|FAIL) /.test(line))
      .map(line => ({name: line.slice(5), ok: line.startsWith('PASS ')}));
    const main = fs.readFileSync('native/main.cpp', 'utf8');
    const start = main.indexOf('        // Export the sole publisher');
    const end = main.indexOf('        // Static export-time summaries', start);
    const integration = main.slice(start, end);
    const wiring = start >= 0 && end > start && integration.includes('monitorSnapshotServeFn(false, /*exportFpsGap=*/true)') &&
      integration.includes('monitorSnapshotSaved)addFile(') &&
      !/(?:monitorReadHWiNFO|nativeBatteryStatus|Pdh|monitor\.start|CreateThread|SetTimer)/.test(integration);
    const result = {
      ok: native?.status === 0 && cases.length === 41 && cases.every(test => test.ok) && wiring,
      cases, exportWiringUsesOnlyExistingCache: wiring, buildExitCode: build.status,
      exitCode: native?.status ?? null,
      scope: 'Native snapshot builder simulation and export wiring inspection.',
    };
    if (evidence) {
      fs.writeFileSync(path.join(evidence, logName), diagnostics, {flag: 'wx'});
      fs.writeFileSync(path.join(evidence, resultName), JSON.stringify(result, null, 2), {flag: 'wx'});
    }
    console.log(JSON.stringify({ok: result.ok, cases: cases.length, wiring}));
    if (!result.ok) {
      console.error(diagnostics.slice(-2500));
      process.exitCode = 2;
    }
  });
}

if (explicitOutput) withHwinfoFixtureOutput(explicitOutput, 'monitor-export-receipt', runFixture);
else runFixture(null);
