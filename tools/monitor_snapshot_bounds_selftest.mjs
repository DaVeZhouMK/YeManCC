// Static routing checks complement the executed publication regression fixture.
// No app, hardware, Steam, or installed process execution.
import fs from 'node:fs';import assert from 'node:assert/strict';
const header=fs.readFileSync('native/monitor_snapshot_contract.h','utf8'),main=fs.readFileSync('native/main.cpp','utf8'),detail=fs.readFileSync('native/monitor_detail_log.h','utf8'),checks={};
const check=(name,value)=>{checks[name]=Boolean(value);assert(value,name);};
function cut(a,b){const i=main.indexOf(a),j=main.indexOf(b,i);assert(i>=0&&j>i,a);return main.slice(i,j);}
const publish=cut('static void monitorSnapshotPublish(','static json monitorSnapshotServeFn(');
const commit=cut('static void monitorWriteSnapshotGuarded(','static void monitorDeleteSnapshotGuarded(');
const worker=cut('static void nativeMonitorLoop()','static bool nativeMonitorSetMode(');
check('independent-top-and-fps-caps-are-16-kib',header.includes('topMaxBytes = 16 * 1024')&&header.includes('fpsMaxBytes = 16 * 1024'));
check('combined-text-cap-is-24-kib',header.includes('combinedMaxBytes = 24 * 1024'));
check('full-publication-releases-or-compacts-before-lock',publish.indexOf('monitorsnapshot::retain(topText')<publish.indexOf('std::lock_guard')&&publish.indexOf('monitorsnapshot::retain(fpsText')<publish.indexOf('std::lock_guard'));
const combinedAt=publish.indexOf('monitorsnapshot::textFits(topText, fpsText)');
const discardAt=publish.indexOf('monitorsnapshot::discard(topText); ++drops;',combinedAt);
const lockAt=publish.indexOf('std::lock_guard');
const fenceAt=publish.indexOf('g_monitorSnapshot.generation != expectedGeneration || !sharedPowerLifecycleCurrent(collectionPower)');
const fpsCommitAt=publish.indexOf('g_monitorSnapshot.fpsText.swap(fpsText)');
check('combined-cap-and-power-fence-precede-unified-cache-commit',
  combinedAt>=0&&combinedAt<discardAt&&discardAt<lockAt&&lockAt<fenceAt&&fenceAt<fpsCommitAt);
check('completed-file-content-is-checked-at-commit-before-writing',commit.indexOf('monitorsnapshot::topFits(content)')<commit.indexOf('sgWriteMonitorSnapshotDurable(')&&commit.indexOf('monitorsnapshot::fpsFits(content)')<commit.indexOf('sgWriteMonitorSnapshotTransient('));
const topBuildAt=worker.indexOf('nativeMonitorTopPayloadText(');
const topOutputAt=worker.indexOf('&monitorTopText, original.is_null()?nullptr:&original,rates,controlOutput && (*controlOutput)[0]);',topBuildAt);
const topWriteAt=worker.indexOf('monitorWriteSnapshotGuarded(MONITOR_TOP_JSON');
check('top-construction-is-not-gated-by-empty-unconstructed-text',
  !worker.includes('topFits(monitorTopText)')&&topBuildAt>=0&&topBuildAt<topOutputAt&&topOutputAt<topWriteAt);
const fpsTextWrites=worker.match(/frameOutput\.writePacketText\(nowMs,monitorFpsText\);/g);
check('fps-text-is-serialized-once-and-moved-without-an-extra-copy',
  fpsTextWrites?.length===1&&!/monitorFpsText\s*=/.test(worker)&&
  /monitorSnapshotPublish\(iterGeneration,[\s\S]*?monitorTopText, monitorFpsText, collectionPower, fpsGap\);/.test(worker)&&fpsCommitAt>=0);
check('oversized-buffers-are-released-instead-of-cleared',header.includes('std::string{}.swap(text)')&&header.includes('text.capacity() > maxBytes'));
check('diagnostic-snapshots-use-only-high-frequency-stream',detail.includes('{"lane","high-frequency"}')&&!cut('static bool nativeLifecycleEventIsBase(const char* event) {','static void flushNativeLifecycleLogs(bool closeDetail) {').includes('monitor-data-snapshot'));
check('bounded-diagnostic-queue-and-file-caps-remain',detail.includes('recordBytes=32*1024')&&detail.includes('queueBytes=256*1024')&&detail.includes('fileBytes=2*1024*1024'));
const diagnosticCalls=[...worker.matchAll(/monitorRecordDetailedSnapshot\(/g)];
check('diagnostic-snapshot-is-only-emitted-after-unified-publication',
  diagnosticCalls.length===1&&diagnosticCalls[0].index>worker.indexOf('monitorSnapshotPublish(iterGeneration'));
const diagnosticDefinition=main.lastIndexOf('static void monitorRecordDetailedSnapshot(');
const diagnosticEnd=main.indexOf('// Fan lifecycle evidence',diagnosticDefinition);
assert(diagnosticDefinition>=0&&diagnosticEnd>diagnosticDefinition);
const diagnostic=main.slice(diagnosticDefinition,diagnosticEnd);
const diagnosticBuild=diagnostic.indexOf('monitorSnapshotRecordForDetail(');
const diagnosticDump=diagnostic.indexOf('row.dump(');
const diagnosticOffer=diagnostic.indexOf('state.queue.offer(');
const diagnosticFence='!sharedPowerLifecycleCurrent(collectionPower)';
const firstDiagnosticFence=diagnostic.indexOf(diagnosticFence);
const finalDiagnosticFence=diagnostic.indexOf(diagnosticFence,firstDiagnosticFence+1);
check('diagnostic-queue-rechecks-captured-power-after-serialization',
  /monitorRecordDetailedSnapshot\([\s\S]*?losslessWindowEvidence,collectionPower\);/.test(worker)&&
  firstDiagnosticFence>=0&&firstDiagnosticFence<diagnosticBuild&&diagnosticBuild<diagnosticDump&&
  diagnosticDump<finalDiagnosticFence&&finalDiagnosticFence<diagnosticOffer);
// Export now names diagnostic raw bytes separately from the general snapshot
// payload cap. Verify each ordered binding in the actual manifest expression;
// do not require the obsolete single hard-coded 24 KiB export string.
check('diagnostic-raw-text-cap-is-12-kib',detail.includes('rawSnapshotBytes=12*1024'));
const exportCaps=cut('                manifest << "monitorSnapshots=', '                manifest << "monitorExportSummaryMaxBytes=');
const exportBindings=['monitor-detail.log;high-frequency-gate;max1Hz;payloadMax',
 'ymcc::monitordetail::rawSnapshotBytes','";snapshotPayloadMax" << ymcc::monitorsnapshot::combinedMaxBytes',
 '";recordMax" << ymcc::monitordetail::Limits{}.recordBytes',
 '";queueMax" << ymcc::monitordetail::Limits{}.queueBytes',
 '";queueRowsMax" << ymcc::monitordetail::Limits{}.queueRows',
 '";fileMax" << ymcc::monitordetail::Limits{}.fileBytes',';retainedFiles2'];
let exportAt=-1;
check('export-retains-explicit-snapshot-caps',exportBindings.every(binding=>{
 const next=exportCaps.indexOf(binding,exportAt+1);if(next<0)return false;exportAt=next;return true;
}));
console.log(JSON.stringify({ok:true,checks,scope:'Static routing only. The native coherence fixture separately exercises the recorder and queue.'},null,2));
