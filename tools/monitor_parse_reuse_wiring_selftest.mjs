// Static production-owner routing complements the compiled parser/wrapper tests.
import fs from'node:fs';import path from'node:path';import assert from'node:assert/strict';
const args = process.argv.slice(2);
assert(args.length === 0 || (args.length === 1 && args[0] === '--stdout'));
const task = args.length === 0
  ? path.resolve(process.env.YMCC_PARSE_REUSE_OUT || '../../../Build/Tasks/YMCC-Steam-HUD-Probe/hwinfo-source-reuse-20261016')
  : undefined;
const main=fs.readFileSync('native/main.cpp','utf8'),cut=(a,b)=>{const i=main.indexOf(a),j=main.indexOf(b,i);assert(i>=0&&j>i);return main.slice(i,j)};
const worker=cut('static void nativeMonitorLoop() {','static bool nativeMonitorSetMode('),reader=cut('static bool monitorReadHWiNFO(','// Remains the sole CPU sampling entry'),parser=cut('static bool monitorParseHWiNFOView(','static bool monitorReadHWiNFO('),idle=worker.slice(worker.indexOf('if (!top && !fps) {'),worker.indexOf('idleCleanupDone = false;',worker.indexOf('if (!top && !fps) {')));
const ordered=(text,...anchors)=>{
  let at=0;
  return anchors.every(anchor=>{const next=text.indexOf(anchor,at);if(next<0)return false;at=next+anchor.length;return true;});
};
const readCall='monitorReadHWiNFO(hw,&hwParseReuse,';
const checks={
  oneExistingWorkerOwner:(worker.match(/Reuse<NativeMonitorHw> hwParseReuse/g)||[]).length===1,
  oneReadPerOrdinaryIteration:(worker.match(/monitorReadHWiNFO\(/g)||[]).length===1,
  frameParsingFollowsFpsDemand:worker.includes(readCall+'fps&&game.pid?std::wstring_view(game.name):std::wstring_view{},top,fps,g_monitorLastFreshMs)') &&
    reader.includes('nowMs,deferStale&&candidateReuse?&deferredStale:nullptr,frameDemand);'),
  cacheSeparatesFrameDemand:ordered(parser,'projection | (frameDemand ? 0 : 4)',
    'reuse->matchesKey(reuseKey,cacheProjection)','reuse->stage(reuseKey,cacheProjection,'),
  authoritativeGenerationBeforeRead:ordered(worker,'iterGeneration = monitorSnapshotGeneration();','hwParseReuse.begin(iterGeneration);',readCall),
  idleClearsBeforePredicateWait:ordered(idle,'hwParseReuse.reset();','g_nativeMonitorCv.wait('),
  idleRetryChecksCurrentDemandAndPower:ordered(idle,
    'const auto idleRetiredLocked',
    'monitorIdleWaitPredicate(g_nativeMonitorStop, g_nativeMonitorTop, g_nativeMonitorFps)',
    'g_monitorHWiNFODemandGeneration.load(std::memory_order_acquire) != idleDemandGeneration',
    '!sharedPowerLifecycleCurrent(collectionPower)',
    'const auto idleCurrent', 'if (!idleCurrent()) continue;',
    'monitorIdleCleanupBounded(', 'nativeMonitorDeleteOutputs(idleCurrent)',
    'idleCurrent() && nativeMonitorOutputsExist()',
    '!g_nativeMonitorCv.wait_for(lock, std::chrono::milliseconds(ms), idleRetiredLocked)'),
  idleRetirementGuardsSnapshotInvalidation:ordered(idle,
    '!g_nativeMonitorCv.wait_for(lock, std::chrono::milliseconds(ms), idleRetiredLocked)',
    'std::lock_guard<std::mutex> lock(g_nativeMonitorMx);', 'if (idleRetiredLocked()) continue;',
    'monitorSnapshotInvalidate();', 'monitorDetailIdle();', 'idleCleanupDone = true;'),
  mappingSourceBoundBeforeParsing:ordered(reader,'!reuse->isBoundTo(sourceIndex)',
    'parseReuse=&candidateReuse.emplace();','parseReuse->bindSource(sourceIndex)',
    'NativeMonitorHw parsed;','monitorParseHWiNFOView(view,mappedSize,parsed,unstable,memoryEvidence,parseReuse,'),
  onlyFreshCandidateReplacesCache:ordered(reader,'if(accepted){','const auto age=monitorProducerAgeMs(parsed.producerPollTime,nowMs);',
    'age<monitorFreshnessThresholdMs(parsed.producerPeriodMs)','nowMs<lastFreshMs || parsed.producerPollTime*1000ULL>=lastFreshMs || age<=1000',
    'if(candidateReuse)reuse->adopt(*candidateReuse);','out=parsed;return true;',
    'parsed.producerBehind=true;',
    'if (!stale || parsed.producerPollTime > stale->producerPollTime ||',
    '(parsed.producerPollTime == stale->producerPollTime && sourceIndex < staleSourceIndex)'),
  unavailableMappingReleasesAndReturnsToScan:ordered(reader,
    'const auto readSource =', 'if(!mapping)return false;',
    'if(!view){CloseHandle(mapping);return false;}','VirtualQuery(view,',
    'UnmapViewOfFile(view);CloseHandle(mapping);'),
  deferralUsesOnlyCachePresentBeforeScan:ordered(reader,
    'bool waitingForCachedSource = reuse && reuse->hasPacket();',
    'if (waitingForCachedSource && reuse->isBoundTo(sourceIndex)) waitingForCachedSource = false;',
    'if (readSource(sourceIndex, waitingForCachedSource)) return true;') &&
    reader.includes('nowMs,deferStale&&candidateReuse?&deferredStale:nullptr'),
  deferredSourcesReplayedBeforeReturningStaleEvidence:ordered(reader,
    'if (deferredStale) deferredSources |= 1u << sourceIndex;',
    'if ((deferredSources & (1u << sourceIndex)) && readSource(sourceIndex, false)) return true;',
    'if(reuse)reuse->reset();','if(stale){out=*stale;return true;}','return false;'),
  boundedExistingRetry:ordered(reader,'attempt<3','if(!accepted&&unstable&&attempt<2){','Sleep(15);','continue;'),
  gpuLatchAfterRead:ordered(worker,readCall,'g_monitorGpuSelection.select(hw.gpuReadings,hwHealthy)'),
  freshnessStillUsesProducerTime:worker.includes('monitorFreshnessTick(g_monitorFreshness, hw.producerPollTime,'),
  cacheHitNeedsFinalStampAndSensorProof:ordered(parser,
    'reuseEligible&&reuse->matchesKey(reuseKey,cacheProjection)&&reuse->sensorsMatch(reuseSensors,reuseSensorBytes)',
    'if(reuse->rowsMatch(view + before.readingOffset,copyBytes))',
    'if(!reuse->sensorsMatch(reuseSensors,reuseSensorBytes)||',
    '!readStamp(after)||!monitorHeaderStable(before,after)||!periodUnchanged()',
    'unstable=true;return false;', 'reuse->restore(out)'),
  stagedMetadataProofPrecedesPublication:ordered(parser,
    'if (stagedSensors) {', 'if (!reuse->rowsMatch(view + before.readingOffset, copyBytes) ||',
    '!reuse->sensorsMatch(reuseSensors, reuseSensorBytes)', 'unstable = true;', 'break;',
    'if (!readStamp(after) || !monitorHeaderStable(before, after) || !periodUnchanged())',
    'unstable = true;', 'break;', 'out.sharedOk = true;',
    'if (ok && stagedSensors && reuseEligible) reuse->commit(out);'),
  allocationOrUnsupportedCacheNeverAddsHardwareReader:!fs.readFileSync('native/monitor_parse_reuse.h','utf8').match(/OpenFileMapping|MapViewOfFile|std::thread|SetTimer|Sleep\(/),
};
const result={ok:Object.values(checks).every(Boolean),checks,scope:'Source routing assertions only; compiled fake-wrapper test proves actual cache read/failure/retry paths. Not a full application or hardware test.'};
if (task) {
  fs.mkdirSync(task, { recursive: true });
  fs.writeFileSync(path.join(task, 'WIRING-RESULT.json'), JSON.stringify(result, null, 2));
}
console.log(JSON.stringify(result,null,2));assert(result.ok);
