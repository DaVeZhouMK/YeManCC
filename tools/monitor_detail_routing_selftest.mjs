// Compiles actual IPC routing and checks the single diagnostic producer wiring.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';
import {makeFreshCalibrationFixtureOutput} from './fixtures/hc_reviewed_calibration/toolchain.mjs';
import {withHwinfoFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';
import {trackChild} from './fixtures/monitor_native_publication.mjs';
import {monitorWorkspaceMsvc} from './fixtures/monitor_workspace_msvc.mjs';
const root = process.cwd();
const workspace = 'G:/YeManCC-Work';
const requestedOut = process.env.YMCC_MONITOR_DETAIL_ROUTE_OUT;
assert(!requestedOut || /^[A-Za-z]:[\\/]/.test(path.resolve(requestedOut)) &&
  !/["%&|<>^!\x00-\x1f]/.test(requestedOut), 'Unsupported routing fixture output path');
const child=trackChild();
if(requestedOut) runRouting(makeFreshCalibrationFixtureOutput(workspace,requestedOut));
else await withHwinfoFixtureOutput(null,'detail-routing',runRouting,{retainScratch:child.pending});
function runRouting(out) {
  const source=fs.readFileSync('native/main.cpp','utf8'),cut=(a,b)=>{const i=source.indexOf(a),j=source.indexOf(b,i);assert(i>=0&&j>i,a);return source.slice(i,j);};
  const fn=cut('static bool ipc_cmd_async(const std::string& cmd) {','\n//  IPC bridge');
  // The surrounding source may include transport declarations after this function;
  // count braces with strings/comments masked, then compile only the real function.
  const masked=fn.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g,m=>' '.repeat(m.length));let depth=0,end=0;for(let i=masked.indexOf('{');i<masked.length;i++){if(masked[i]==='{')depth++;if(masked[i]==='}'&&!--depth){end=i+1;break;}}
  assert(end>0);const body=fn.slice(0,end),program=`#include <string>\n#include <unordered_set>\n#include <iostream>\nstatic int g_asyncMode=0;\nstruct FixtureMachineIdentity { int family=0; };\nstatic FixtureMachineIdentity g_machineIdentity;\nstatic const char* ymccFamilyName(int){return "unknown";}\n${body}\nint main(){int failed=0;for(int mode:{-1,0,1,2}){g_asyncMode=mode;if(!ipc_cmd_async("logs.exportAll"))++failed;if(ipc_cmd_async("monitor.snapshot"))++failed;}std::cout<<"Actual IPC routing: 8 assertions, "<<failed<<" failed\\n";return failed?2:0;}\n`;
  const {vc,env}=monitorWorkspaceMsvc(out);
  fs.writeFileSync(out+'/route.cpp',program);fs.writeFileSync(out+'/build-route.cmd',`@echo off\r\nsetlocal DisableDelayedExpansion\r\n"${vc}" /nologo /std:c++20 /utf-8 /EHsc "${out}/route.cpp" /Fo"${out}/route.obj" /Fe"${out}/route.exe"\r\nif errorlevel 1 exit /b 1\r\n"${out}/route.exe"\r\nexit /b %errorlevel%\r\n`);const run=child.run('cmd.exe',['/d','/c','build-route.cmd'],{cwd:out,env,windowsHide:true,timeout:45000,encoding:'utf8',maxBuffer:1e6});fs.writeFileSync(out+'/ROUTING-BUILD.log',(run.stdout||'')+(run.stderr||''));
  const worker=cut('static void nativeMonitorLoop()','static bool nativeMonitorSetMode('),cadence=worker.indexOf('const auto cadence = fps && pmReading.starting ?');
  const hook=cut('static void monitorRecordDetailedSnapshot(long long nowMs,unsigned long long pollTime,unsigned long long periodMs,bool periodKnown,bool readable,bool healthy,const ymcc::monitorgpu::Device* selectedGpu,const NativeMonitorHw& hw,bool pmRequested,const char* losslessWindowEvidence,const ymcc::sleeppower::SharedPowerV1& collectionPower,const ymcc::pm::Result& pmReading,std::uint64_t pmLogEpoch){','\n// Fan lifecycle evidence');
  const precedes = (first, second) => {
    const start = hook.indexOf(first);
    return start >= 0 && start < hook.indexOf(second);
  };
  const wiring={idleAndStopCloseOnlyOnExistingEdges:(worker.match(/monitorDetailIdle\(/g)||[]).length===2,localTimeSupportsExportIndex:hook.includes('row["time"]=nativeLifecycleTimestamp();'),oneDiagnosticCallInExistingWorker:(worker.match(/monitorRecordDetailedSnapshot\(/g)||[]).length===1,fastCurveNeverCallsRecorder:cadence>worker.indexOf('monitorRecordDetailedSnapshot(')&&cadence>=0&&!worker.slice(cadence).includes('monitorRecordDetailedSnapshot('),
    pmEvidenceBoundToIterationAndEpoch:precedes('if(captured.sameIteration&&pmRequested&&pmLogEpoch==g_pmDetailEpoch.load(std::memory_order_acquire)){','row["presentMon"]=pmReading.evidence'),
    pmRecorderUsesWorkerSample:/if\(top\|\|pmDetailed\|\|!hwReadable\|\|hw\.cpuTemperatureCandidates\.collected\)\s*monitorRecordDetailedSnapshot\([^;]*pmRequested,\s*losslessWindowEvidence,collectionPower,pmReading,pmLogEpoch\);/.test(worker),gateBeforeCacheCopy:precedes('if (!domainLogEnabled("virtual") || !sharedPowerLifecycleCurrent(collectionPower)) return;', 'monitorSnapshotRecordForDetail('),ratePermitBeforeCacheCopy:precedes('queue.permit(', 'monitorSnapshotRecordForDetail('),workerNoDirectDiskInHook:!/(ofstream|flush\(|appendNativeLifecycleLog|appendDomainLog|monitorReadHWiNFO|nativeBatteryStatus)/.test(hook),poolOwnsSink:source.includes('return poolSubmit(std::move(job));'),gateEdgeFencesQueue:source.includes('monitorDetailGateChanged(enabled);'),exportIncludesBoundedDetailPair:source.includes('monitorLogPath = appDir + L"\\\\monitor-detail.log"')&&source.includes('addRotated(monitorLogPath);'),writerBoundaryOnlyForExactSource:source.includes('source == candidate.path')&&source.includes('{monitorLogPath, [](const auto& capture)')&&source.includes('queue.withExportSourceBoundary(capture)'),exportFlushesOnWorker:source.includes('monitorDetailState().queue.flushForExport(&monitorPreSummaryLastWritten);'),sampleKeyTravelsWithRow:/state\.queue\.offer\(std::move\(text\),\s*\*permit,\s*captured\.sample\);/.test(hook),noSnapshotNameInLowLane:!cut('static bool nativeLifecycleEventIsBase(const char* event) {','static void flushNativeLifecycleLogs(bool closeDetail) {').includes('monitor-data-snapshot')};
  const result={ok:run.status===0&&Object.values(wiring).every(Boolean),ipcAssertions:8,wiring,scope:'Actual compiled async routing in all legacy modes plus production recorder/worker/export wiring. No installed process or device execution.'};fs.writeFileSync(out+'/ROUTING-RESULT.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));if(!result.ok){console.log((run.stdout||'')+(run.stderr||''));process.exitCode=2;}
}
