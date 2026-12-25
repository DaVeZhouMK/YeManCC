// Concatenated after the original export PRELUDE and exact main archive helper.
#include "input_capture_log_evidence.h"
#include "log_snapshot_state.h"
#include <thread>
static std::mutex g_nativeLifecycleLogMx;
static std::ofstream g_nativeLifecycleLog, g_nativeDetailLog;
/* ACTUAL_NATIVE_LIFECYCLE_SOURCE_BOUNDARY */
static std::mutex g_domainLogMx;
/* ACTUAL_DOMAIN_LOG_SOURCE_BOUNDARY */
static std::mutex g_inputCaptureMx;
static std::ofstream g_inputCaptureLog;
static ymcc::logging::CaptureLogFailureEvidence g_inputCaptureLogFailureEvidence;
/* ACTUAL_INPUT_CAPTURE_SOURCE_BOUNDARY */
static std::mutex g_tdpObservationMx;
static ymcc::logging::BufferedDomainLog g_tdpObservationStreams[2];
/* ACTUAL_TDP_SOURCE_BOUNDARY */

int wmain(int argc,wchar_t** argv) {
    if(argc!=2)return 2;const fspath::path root(argv[1]);
    if(fspath::exists(root))return 3;fspath::create_directories(root);
    const auto active=root/L"input-capture.jsonl";
    put(active,"{\"event\":\"retained-current\"}\n");
    std::vector<std::wstring> discovered{active.wstring()};
    for(const wchar_t* suffix:{L".1",L".prev",L".previous"}) {
        const auto alias=active.wstring()+suffix;put(alias,"rotated-before-discovery\n");
        discovered.push_back(alias);
        check("fixture-discovered-rotation-removed-before-source-open",fspath::remove(alias));
    }
    const auto packed=createTarArchiveWithRetry((root/L"rotation.zip").wstring(),discovered);
    check("vanished-discovered-history-preserves-current-and-one-archive-attempt",
        packed.ok&&packed.attempts==1&&packed.snapshotBoundaryWarnings==3&&tarCalls==1&&packed.cleanupOk);
#ifdef YMCC_ROTATION_OLD_CONTROL
    unsigned failures=0;for(const auto& row:checks)if(!row["pass"].get<bool>())++failures;
    std::cout<<json({{"checks",checks},{"failures",failures},{"necessaryOldFailure",true},
        {"result",{{"ok",packed.ok},{"attempts",packed.attempts},{"reason",packed.reason},{"error",packed.win32Error}}}}).dump(2)<<'\n';
    return failures?2:0;
#else
    using namespace ymcc::logexport;
    SnapshotCopyEvidence observation;observation.stage="source-open";
    check("only-same-directory-discovered-base-makes-history-optional",
        !disappearedRotatedSnapshot((root/L"other"/L"input-capture.jsonl.prev").wstring(),discovered,2,observation));
    for(const DWORD error:{DWORD{ERROR_ACCESS_DENIED},DWORD{ERROR_SHARING_VIOLATION},DWORD{ERROR_OPERATION_ABORTED}})
        check("permission-sharing-and-cancel-errors-are-not-missing-history",
            !disappearedRotatedSnapshot(discovered[1],discovered,error,observation));
    observation.stage="source-read";
    check("missing-error-after-open-does-not-hide-read-failure",!disappearedRotatedSnapshot(discovered[1],discovered,2,observation));
    observation.stage="source-open";observation.destinationCreated=true;
    check("destination-created-is-not-a-before-snapshot-disappearance",!disappearedRotatedSnapshot(discovered[1],discovered,2,observation));
    observation.destinationCreated=false;observation.sourceSizeKnown=true;
    check("observed-source-size-prevents-missing-alias-shortcut",!disappearedRotatedSnapshot(discovered[1],discovered,2,observation));
    observation.sourceSizeKnown=false;
    check("missing-current-log-remains-mandatory",!disappearedRotatedSnapshot(active.wstring(),discovered,2,observation));
    check("missing-unknown-suffix-remains-mandatory",!disappearedRotatedSnapshot(active.wstring()+L".backup",discovered,2,observation));
    const auto mandatory=root/L"required.log";
    const auto failed=createTarArchiveWithRetry((root/L"mandatory.zip").wstring(),{mandatory.wstring()});
    check("real-missing-current-source-still-fails-two-attempts-with-original-error",
        !failed.ok&&failed.attempts==2&&failed.reason=="snapshot-copy-failed"&&failed.win32Error==2&&
        archiveSnapshotCopyFailureEvidence(failed)["retainedFailures"]==2&&!fspath::exists(root/L"mandatory.zip"));
    const auto locked=active.wstring()+L".prev";put(locked,"locked-history\n");
    HANDLE held=CreateFileW(locked.c_str(),GENERIC_WRITE,0,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
    check("private-rotation-sharing-control-handle-opened",held!=INVALID_HANDLE_VALUE);
    const auto denied=createTarArchiveWithRetry((root/L"denied.zip").wstring(),{active.wstring(),locked});
    if(held!=INVALID_HANDLE_VALUE)check("private-sharing-control-handle-returned",CloseHandle(held)!=FALSE);
    check("real-rotation-sharing-denial-still-fails-and-retains-copy-observation",
        !denied.ok&&denied.attempts==2&&denied.win32Error==ERROR_SHARING_VIOLATION&&
        archiveSnapshotCopyFailureEvidence(denied)["retainedFailures"]==2&&!fspath::exists(root/L"denied.zip"));
    const auto withoutBase=createTarArchiveWithRetry((root/L"unpaired.zip").wstring(),{(root/L"unpaired.log.prev").wstring()});
    check("real-unpaired-history-source-still-fails",!withoutBase.ok&&withoutBase.attempts==2&&withoutBase.win32Error==2);

    // Inject rotation after the real source boundary releases the writer lock.
    const auto gamepad=root/L"virtual-gamepad.log", previous=root/L"virtual-gamepad.log.1";
    const auto archivedWriter=root/L"writer-rotated.log", monitor=root/L"monitor-detail.log";
    const std::string firstRow=R"({"time":"2026-11-18T15:59:00.000","event":"input-capture-tick-cost"})";
    const std::string pendingRow=R"({"time":"2026-11-18T15:59:00.001","event":"input-idle-window"})";
    const std::string historicalTail="{\"prior-partial\":";
    put(previous,historicalTail);put(monitor,"{}\n");
    auto& stream=g_domainLogStreams[1];
    const auto noRotate=[](const std::wstring&,unsigned long long){};
    check("real-virtual-writer-has-an-unflushed-row",stream.append(gamepad.wstring(),firstRow,2000,false,512000,noRotate)&&
        stream.append(gamepad.wstring(),pendingRow,2001,false,512000,noRotate)&&stream.pendingRows()==1);
    const ymcc::logexport::SnapshotSourceSync gamepadBoundary=/* ACTUAL_VIRTUAL_GAMEPAD_SOURCE_BOUNDARY */;
    const ymcc::logexport::SnapshotSourceSync samplesBoundary=/* ACTUAL_VIRTUAL_GAMEPAD_SAMPLES_SOURCE_BOUNDARY */;
    const ymcc::logexport::SnapshotSourceSync gyroBoundary=/* ACTUAL_GYRO_SAMPLES_SOURCE_BOUNDARY */;
    const ymcc::logexport::SnapshotSourceSync framesBoundary=/* ACTUAL_VIRTUAL_GAMEPAD_FRAMES_SOURCE_BOUNDARY */;
    const auto frames=root/L"virtual-gamepad-frames.log", frameHistory=root/L"virtual-gamepad-frames.log.1";
    auto& framesStream=g_domainLogStreams[5];
    const std::string frameRow=R"({"event":"input-host-frame-evidence","formatVersion":2,"frameScopeSchema":1,"snapshotReason":"periodic","diagnosticOnly":true,"diagnosticRecoveryReoffer":false})";
    put(frameHistory,frameRow+'\n');
    put(root/L"expected-frames.log.1",frameRow+'\n');
    put(root/L"expected-frames.log",frameRow+'\n'+frameRow+'\n'+frameRow+'\n'+frameRow+'\n');
    check("frames-pending-before-open",framesStream.append(frames.wstring(),frameRow,2000,false,512000,noRotate)&&
          framesStream.append(frames.wstring(),frameRow,2001,false,512000,noRotate)&&
          framesStream.append(frames.wstring(),frameRow,2002,false,512000,noRotate)&&
          framesStream.append(frames.wstring(),frameRow,2003,false,512000,noRotate)&&framesStream.pendingRows()==3);
    const auto gyroSamples=root/L"gyro-motion-samples.log";
    auto& gyroStream=g_domainLogStreams[3];
    const std::string gyroRow=R"({"event":"gyro-status-second"})";
    for(unsigned i=0;i<3;++i)
        check("gyro-sample-accepted",gyroStream.append(gyroSamples.wstring(),gyroRow,2000+i,false,512000,noRotate));
    check("gyro-samples-pending-before-open",gyroStream.pendingRows()==2);
    put(root/L"expected-gyro-samples.log",gyroRow+'\n'+gyroRow+'\n'+gyroRow+'\n');
    const auto samples=root/L"virtual-gamepad-samples.log", sampleHistory=root/L"virtual-gamepad-samples.log.1";
    const auto sampleRotated=root/L"fixture-samples-captured.log";
    const std::string sampleRow=R"({"time":"2026-11-18T15:59:00.002","event":"input-idle-window"})";
    const std::string historicalSample=R"({"time":"2026-11-18T15:58:59.000","event":"input-capture-ui-cost"})";
    put(sampleHistory,historicalSample+'\n');
    auto& samplingStream=g_domainLogStreams[4];
    check("virtual sample and event streams both have pending rows",
        samplingStream.append(samples.wstring(),firstRow,2000,false,512000,noRotate)&&
        samplingStream.append(samples.wstring(),sampleRow,2001,false,512000,noRotate)&&
        samplingStream.pendingRows()==1&&stream.pendingRows()==1);
    const auto captureDir=root/L"capture";
    fspath::create_directory(captureDir);
    const auto captureLog=captureDir/L"input-capture.jsonl";
    const auto captureHistory=captureDir/L"input-capture.jsonl.prev";
    const auto captureRotated=captureDir/L"capture-rotated.jsonl";
    const std::string captureRow="{\"kind\":\"sample\",\"t\":17}\n";
    put(captureHistory,historicalTail);
    g_inputCaptureLog.open(captureLog,std::ios::binary);
    g_inputCaptureLog<<captureRow;
    check("real-capture-stream-has-buffered-bytes-before-the-boundary",
        g_inputCaptureLog.good()&&fspath::file_size(captureLog)==0);
    const auto tdpLog=root/L"tdp.log",tdpDetailLog=root/L"tdp-detail.log";
    const auto tdpHistory=root/L"tdp-detail.log.1",tdpRotated=root/L"tdp-rotated.log";
    const std::string tdpSeed=R"({"event":"tdp.lifecycle"})";
    const std::string tdpResident=R"({"event":"tdp.failed"})";
    const std::string tdpDetail=R"({"event":"tdp.backend-detail"})";
    const std::string tdpBroken=R"({"event":"tdp.backend-detail)";
    auto& residentStream=g_tdpObservationStreams[0];
    auto& detailStream=g_tdpObservationStreams[1];
    check("both-tdp-streams-start-with-pending-data",
        residentStream.append(tdpLog.wstring(),tdpSeed,2000,false,512000,noRotate)&&
        residentStream.append(tdpLog.wstring(),tdpResident,2001,false,512000,noRotate)&&
        detailStream.append(tdpDetailLog.wstring(),tdpSeed+'\n'+tdpBroken,2000,false,512000,noRotate)&&
        detailStream.append(tdpDetailLog.wstring(),tdpDetail,2001,false,512000,noRotate)&&
        residentStream.pendingRows()==1&&detailStream.pendingRows()==1);
    put(tdpHistory,historicalTail);
    unsigned gamepadCalls=0,monitorCalls=0,captureCalls=0;
    unsigned sampleCalls=0;
    bool sampleStillPending=false,sampleWriterUnlocked=false;
    unsigned tdpDetailCalls=0;
    bool writerUnlocked=false,captureWriterUnlocked=false,tdpOnlyResident=false,tdpWriterUnlocked=false;
    const std::vector<ArchiveWriterSource> writers{
        {monitor.wstring(),[&](const auto& capture){++monitorCalls;capture();return true;},"monitorWriterBoundary"},
        {gamepad.wstring(),[&](const auto& capture){
            ++gamepadCalls;const bool flushed=gamepadBoundary(capture);
            std::unique_lock<std::mutex> lock(g_domainLogMx,std::try_to_lock);
            if(lock){
                sampleStillPending=samplingStream.pendingRows()==1;
                writerUnlocked=true;stream.close();fspath::rename(gamepad,archivedWriter);
                put(gamepad,"{\"later-rotation\":true}\n");
            }
            return flushed;
        },"virtualGamepadWriterBoundary"},
        {samples.wstring(),[&](const auto& capture){
            ++sampleCalls;const bool flushed=samplesBoundary(capture);
            std::unique_lock<std::mutex> lock(g_domainLogMx,std::try_to_lock);
            if(lock){
                sampleWriterUnlocked=samplingStream.pendingRows()==0;
                samplingStream.close();fspath::rename(samples,sampleRotated);
                put(samples,"{\"later-samples\":true}\n");
            }
            return flushed;
        },"virtualGamepadSamplesWriterBoundary"},
        {frames.wstring(),framesBoundary,"virtualGamepadFramesWriterBoundary"},
        {gyroSamples.wstring(),gyroBoundary,"gyroMotionSamplesWriterBoundary"},
        {captureLog.wstring(),[&](const auto& capture){
            ++captureCalls;
            const bool flushed=inputCaptureExportSourceBoundary(capture);
            std::thread rotate([&]{
                std::unique_lock<std::mutex> lock(g_inputCaptureMx,std::try_to_lock);
                if(!lock)return;
                captureWriterUnlocked=true;
                g_inputCaptureLog.close();fspath::rename(captureLog,captureRotated);
                put(captureLog,"{\"later-capture\":true}\n");
            });
            rotate.join();
            return flushed;
        },"inputCaptureWriterBoundary"},
        {tdpLog.wstring(),{},"tdpWriterBoundary",[](const auto& capture,auto& witness){
            return tdpObservationExportSourceBoundary(false,capture,witness);
        }},
        {tdpDetailLog.wstring(),[&](const auto& capture){
            ++tdpDetailCalls;
            tdpOnlyResident=residentStream.pendingRows()==0&&detailStream.pendingRows()==1;
            SnapshotCopyEvidence::TdpFlushWitness witness;
            const bool flushed=tdpObservationExportSourceBoundary(true,capture,witness);
            std::thread rotate([&]{
                std::unique_lock<std::mutex> lock(g_tdpObservationMx,std::try_to_lock);
                if(!lock)return;
                detailStream.close();
                std::error_code ec;
                fspath::rename(tdpDetailLog,tdpRotated,ec);
                if(ec)return;
                put(tdpDetailLog,"{\"later-tdp-detail\":true}\n");
                tdpWriterUnlocked=true;
            });
            rotate.join();
            return flushed;
        },"tdpDetailWriterBoundary"},
    };
    put(root/L"expected-virtual.log",firstRow+'\n'+pendingRow+'\n');
    put(root/L"expected-virtual-samples.log",firstRow+'\n'+sampleRow+'\n');
    put(root/L"expected-virtual-samples.log.1",historicalSample+'\n');
    put(root/L"expected-capture.jsonl",captureRow);
    put(root/L"expected-tdp.log",tdpSeed+'\n'+tdpResident+'\n');
    put(root/L"expected-tdp-detail.log",tdpSeed+'\n'+tdpBroken+'\n'+tdpDetail+'\n');
    const auto boundaryZip=root/L"writer-boundary.zip";
    const auto boundaryArchive=createTarArchiveWithRetry(boundaryZip.wstring(),
        {gamepad.wstring(),previous.wstring(),samples.wstring(),sampleHistory.wstring(),monitor.wstring(),captureLog.wstring(),captureHistory.wstring(),
         tdpLog.wstring(),tdpDetailLog.wstring(),tdpHistory.wstring(),gyroSamples.wstring(),frames.wstring(),frameHistory.wstring()}, {}, {}, nullptr, nullptr, &writers);
    check("gyro-samples-flushed-at-open",gyroStream.pendingRows()==0);
    gyroStream.close();
    check("frames-flushed-at-open",framesStream.pendingRows()==0);
    framesStream.close();
    check("active-callbacks-ran-once-and-virtual-writer-unlocked-before-copy",writerUnlocked&&gamepadCalls==1&&monitorCalls==1);
    check("sample and event flushes are independent and only active source is synchronized",
          sampleStillPending&&sampleWriterUnlocked&&sampleCalls==1&&fspath::exists(sampleRotated));
    check("rotating-virtual-source-and-partial-history-still-produce-one-archive",
        boundaryArchive.ok&&boundaryArchive.attempts==1&&boundaryArchive.cleanupOk&&boundaryArchive.snapshotBoundaryWarnings==3);
    check("tdp-lanes-flush-separately-and-detail-writer-unlocks-before-rotation",
        tdpOnlyResident&&tdpWriterUnlocked&&tdpDetailCalls==1);
    check("active-capture-alone-runs-the-boundary-and-unlocks-before-rotation",
        captureWriterUnlocked&&captureCalls==1&&fspath::file_size(captureRotated)==captureRow.size());
    const auto failedTdpDir=root/L"tdp-flush-failure";
    fspath::create_directory(failedTdpDir);
    const auto failedTdp=failedTdpDir/L"tdp-detail.log";
    const auto failedTdpZip=root/L"tdp-flush-failure.zip";
    const auto oldFailureCount=detailStream.evidenceSnapshot().failureObservations;
    const bool seeded=detailStream.append(failedTdp.wstring(),tdpSeed,3000,true,512000,noRotate)&&
        detailStream.append(failedTdp.wstring(),tdpDetail,3001,false,512000,noRotate)&&detailStream.pendingRows()==1;
    detailStream.stream_.setstate(std::ios::badbit);
    const std::vector<ArchiveWriterSource> failedTdpWriter{{failedTdp.wstring(),{},"tdpDetailWriterBoundary",
        [](const auto& capture,auto& witness){return tdpObservationExportSourceBoundary(true,capture,witness);}}};
    const auto failedTdpArchive=createTarArchiveWithRetry(failedTdpZip.wstring(),{failedTdp.wstring()},
        {},{},nullptr,nullptr,&failedTdpWriter);
    const auto failedTdpFacts=detailStream.evidenceSnapshot();
    check("tdp-detail-flush-failure-still-creates-one-archive-and-records-failure",
        seeded&&failedTdpArchive.ok&&failedTdpArchive.attempts==1&&
        failedTdpFacts.failureObservations==oldFailureCount+1&&
        std::string_view(failedTdpFacts.last.stage)=="stream-flush"&&failedTdpFacts.last.bufferedRows==1);
    SnapshotCopyEvidence::TdpFlushWitness badStream;
    bool captured=false;
    const bool flushAgain=tdpObservationExportSourceBoundary(true,[&]{captured=true;},badStream);
    check("already-bad-tdp-stream-reports-failure-without-new-counter-increase",
        !flushAgain&&captured&&badStream.observed&&!badStream.flushed&&badStream.pendingRowsBefore==0&&
        badStream.failuresBefore==oldFailureCount+1&&badStream.failuresAfter==badStream.failuresBefore);
    detailStream.close();
    const SnapshotSourceSync failedFlush=inputCaptureExportSourceBoundary;
    g_inputCaptureLog.open(captureLog,std::ios::binary|std::ios::app);
    g_inputCaptureLog.setstate(std::ios::failbit);
    DWORD copyError=0;
    const auto preserved=root/L"capture-flush-failed.jsonl";
    const bool copied=snapshotSharedLog(captureLog,preserved,copyError,0,&observation,&failedFlush,"inputCaptureWriterBoundary");
    const auto failure=g_inputCaptureLogFailureEvidence.snapshot(g_inputCaptureLog.is_open(),g_inputCaptureLog.good());
    g_inputCaptureLog.clear();g_inputCaptureLog.close();
    check("capture-flush-failure-retains-available-source-bytes-and-original-failure-stage",
        copied&&copyError==0&&observation.copyComplete&&snapshotCopyEvidence(observation)["inputCaptureWriterBoundary"]=="flush-failed"&&
        failure.count==1&&failure.first.stage==ymcc::logging::CaptureLogFailureStage::ExportFlush);

    const auto focus=root/L"focus-trace.log", focusHistory=root/L"focus-trace.log.1";
    const auto focusRotated=root/L"focus-rotated.log", focusZip=root/L"focus-boundary.zip";
    const std::string focusFirst=R"({"event":"focus-state-change"})", focusPending=R"({"event":"input-edge-window"})";
    auto& focusStream=g_domainLogStreams[domainLogStreamIndex("focus")];
    put(focusHistory,historicalTail);
    check("focus-and-virtual-streams-have-distinct-pending-records",
        focusStream.append(focus.wstring(),focusFirst,4000,false,512000,noRotate)&&
        focusStream.append(focus.wstring(),focusPending,4001,false,512000,noRotate)&&
        stream.append(gamepad.wstring(),firstRow,4000,false,512000,noRotate)&&
        stream.append(gamepad.wstring(),pendingRow,4001,false,512000,noRotate)&&
        focusStream.pendingRows()==1&&stream.pendingRows()==1);
    const SnapshotSourceSync focusBoundary=/* ACTUAL_FOCUS_TRACE_SOURCE_BOUNDARY */;
    bool focusUnlocked=false, onlyFocusFlushed=false;
    unsigned focusCalls=0;
    const std::vector<ArchiveWriterSource> focusWriters{
        {focus.wstring(),[&](const auto& capture){
            ++focusCalls;
            const bool flushed=focusBoundary(capture);
            std::thread rotate([&]{
                std::unique_lock<std::mutex> lock(g_domainLogMx,std::try_to_lock);
                if(!lock)return;
                onlyFocusFlushed=focusStream.pendingRows()==0&&stream.pendingRows()==1;
                focusStream.close();
                std::error_code ec;
                fspath::rename(focus,focusRotated,ec);
                if(ec)return;
                put(focus,"{\"later-focus\":true}\n");
                focusUnlocked=true;
            });
            rotate.join();
            return flushed;
        },"focusTraceWriterBoundary"},
    };
    const auto focusPack=createTarArchiveWithRetry(focusZip.wstring(),{focus.wstring(),focusHistory.wstring()},
        {},{},nullptr,nullptr,&focusWriters);
    check("focus-boundary-flushes-only-the-active-focus-stream-and-unlocks-before-copy",
        focusCalls==1&&focusUnlocked&&onlyFocusFlushed);
    check("focus-boundary-produces-one-archive-and-reports-the-existing-history-tail",
        focusPack.ok&&focusPack.attempts==1&&focusPack.cleanupOk&&focusPack.snapshotBoundaryWarnings==1);
    put(root/L"expected-focus.log",focusFirst+'\n'+focusPending+'\n');
    put(root/L"expected-focus-history.log",historicalTail);

    const auto missingDir=root/L"missing-focus";
    fspath::create_directory(missingDir);
    const auto missingFocus=missingDir/L"focus-trace.log";
    const std::vector<ArchiveWriterSource> missingFocusWriters{{missingFocus.wstring(),focusBoundary,"focusTraceWriterBoundary"}};
    const auto missingFocusPack=createTarArchiveWithRetry((root/L"missing-focus.zip").wstring(),{missingFocus.wstring()},
        {},{},nullptr,nullptr,&missingFocusWriters);
    const auto focusFailures=archiveSnapshotCopyFailureEvidence(missingFocusPack);
    json carried=json::object();
    addPriorSnapshotCopyFailure(carried,{{"ok",false},{"attempts",2},{"snapshotCopyFailureEvidence",focusFailures}});
    check("missing-active-focus-retains-the-source-open-failure-on-both-attempts",
        !missingFocusPack.ok&&missingFocusPack.attempts==2&&missingFocusPack.win32Error==ERROR_FILE_NOT_FOUND&&
        focusFailures["failures"].size()==2&&
        focusFailures["failures"][0]["copyObservation"]["focusTraceWriterBoundary"]=="source-open-failed");
    check("previous-focus-copy-failure-preserves-the-existing-bounded-payload",
        carried.contains("snapshotCopyFailureEvidence")&&carried["snapshotCopyFailureEvidence"]==focusFailures);
    auto wrongFocus=focusFailures;wrongFocus["failures"][0]["entry"]="focus-trace.log.1";
    json rejected=json::object();
    addPriorSnapshotCopyFailure(rejected,{{"ok",false},{"attempts",2},{"snapshotCopyFailureEvidence",wrongFocus}});
    check("previous-copy-failure-rejects-a-focus-boundary-on-rotated-history",rejected.empty());

    const auto missingTdp=missingDir/L"tdp-detail.log";
    const std::vector<ArchiveWriterSource> missingTdpWriters{{missingTdp.wstring(),{},"tdpDetailWriterBoundary",
        [](const auto& capture,auto& witness){return tdpObservationExportSourceBoundary(true,capture,witness);}}};
    const auto missingTdpPack=createTarArchiveWithRetry((root/L"missing-tdp.zip").wstring(),{missingTdp.wstring()},
        {},{},nullptr,nullptr,&missingTdpWriters);
    const auto tdpFailures=archiveSnapshotCopyFailureEvidence(missingTdpPack);
    json tdpCarried=json::object();
    addPriorSnapshotCopyFailure(tdpCarried,{{"ok",false},{"attempts",2},{"snapshotCopyFailureEvidence",tdpFailures}});
    check("previous-tdp-copy-failure-retains-the-source-open-flush-witness",
        !missingTdpPack.ok&&missingTdpPack.attempts==2&&tdpFailures["failures"].size()==2&&
        tdpFailures["failures"][0]["copyObservation"]["tdpDetailWriterBoundary"]=="source-open-failed"&&
        tdpFailures["failures"][0]["copyObservation"]["tdpFlushAtSourceOpen"]["flushReturned"]==true&&
        tdpCarried.contains("snapshotCopyFailureEvidence")&&tdpCarried["snapshotCopyFailureEvidence"]==tdpFailures);

    const auto resident=root/L"native-lifecycle.log", residentHistory=root/L"native-lifecycle.log.1";
    const auto residentRenamed=root/L"resident-open-handle.log";
    const auto residentZip=root/L"resident.zip", residentBadZip=root/L"resident-flush-failed.zip";
    const std::string residentBytes="{\"event\":\"display-topology-request-result\"}\n"
                                    "{\"event\":\"rtss-stop-request-result\"}\n";
    const auto nativeLifecycleLogPath=resident.wstring();
    std::vector<ArchiveWriterSource> residentWriters{/* ACTUAL_NATIVE_LIFECYCLE_WRITER_SOURCE */};
    put(root/L"expected-resident.log",residentBytes);
    put(residentHistory,"{\"history\":true}\n");
    g_nativeLifecycleLog.open(resident,std::ios::binary|std::ios::app);
    g_nativeLifecycleLog<<residentBytes;
    const auto originalResidentSync=residentWriters[0].lockAndFlush;
    bool residentLocked=false,residentUnlocked=false;
    unsigned residentCalls=0;
    residentWriters[0].lockAndFlush=[&](const auto& capture){
        ++residentCalls;
        const bool ok=originalResidentSync([&]{
            std::thread observe([&]{
                std::unique_lock<std::mutex> lock(g_nativeLifecycleLogMx,std::try_to_lock);
                residentLocked=!lock.owns_lock();
            });
            observe.join();
            capture();
        });
        std::thread rotate([&]{
            std::unique_lock<std::mutex> lock(g_nativeLifecycleLogMx,std::try_to_lock);
            if(!lock)return;
            g_nativeLifecycleLog<<"{\"after-capture\":true}\n";
            g_nativeLifecycleLog.close();
            std::error_code ec;
            fspath::rename(resident,residentRenamed,ec);
            if(ec)return;
            put(resident,"{\"replacement\":true}\n");
            residentUnlocked=true;
        });
        rotate.join();
        return ok;
    };
    const auto residentPack=createTarArchiveWithRetry(residentZip.wstring(),{resident.wstring(),residentHistory.wstring()},
        {},{},nullptr,nullptr,&residentWriters);
    check("resident-captures-under-lock-then-copies-opened-prefix-after-unlock",
        residentPack.ok&&residentPack.attempts==1&&residentPack.cleanupOk&&residentPack.snapshotWriterFlushFailures==0&&
        residentCalls==1&&residentLocked&&
        residentUnlocked&&fspath::file_size(residentRenamed)>residentBytes.size());
    residentWriters[0].lockAndFlush=originalResidentSync;
    put(resident,residentBytes);
    g_nativeLifecycleLog.open(resident,std::ios::binary|std::ios::app);
    g_nativeLifecycleLog.setstate(std::ios::badbit);
    const auto badResidentPack=createTarArchiveWithRetry(residentBadZip.wstring(),{resident.wstring()},
        {},{},nullptr,nullptr,&residentWriters);
    g_nativeLifecycleLog.clear();g_nativeLifecycleLog.close();
    check("resident-flush-failure-still-packs-readable-source",
        badResidentPack.ok&&badResidentPack.attempts==1&&badResidentPack.cleanupOk&&badResidentPack.snapshotWriterFlushFailures==1&&
        badResidentPack.snapshotBoundaryWarnings==0&&badResidentPack.snapshotInspectionFailures==0);

    const auto nativeDetailLogPath=(root/L"native-detail.log").wstring();
    const auto detailCopy=root/L"detail-clock-copy.log";
    g_nativeDetailLog.open(fspath::path(nativeDetailLogPath),std::ios::binary|std::ios::app);
    g_nativeDetailLog<<"{}\n";
    ArchiveWriterSource actualDetail=/* ACTUAL_NATIVE_DETAIL_WRITER_SOURCE */;
    const auto beforeSize=GetTickCount64();
    SnapshotCopyEvidence detailObservation;
    DWORD detailError=0;
    const bool detailCopied=snapshotSharedLog(nativeDetailLogPath,detailCopy,detailError,0,&detailObservation,
        &actualDetail.lockAndFlush,actualDetail.boundaryField);
    const auto afterSize=GetTickCount64();
    g_nativeDetailLog.close();
    const auto clockCopy=snapshotCopyEvidence(detailObservation);
    check("native-detail-size-clock-at-locked-open",detailCopied&&detailError==0&&detailObservation.sourceBytesAtOpen==3&&
        beforeSize<=detailObservation.writerSizeTickMs&&detailObservation.writerSizeTickMs<=afterSize&&
        detailObservation.writerSizeUtc100ns>0&&clockCopy.contains("writerSizeClockV1")&&
        clockCopy.at("writerSizeClockV1").at("tickMs")==std::to_string(detailObservation.writerSizeTickMs)&&
        clockCopy.at("writerSizeClockV1").at("utc100ns")==std::to_string(detailObservation.writerSizeUtc100ns));

    // One synthetic operation, real locked source captures and ordinary packer.
    const auto clockZip=root/L"writer-clock-intake.zip";
    const auto clockManifest=root/L"YeManCC-export-manifest.txt";
    const auto clockAvailability=root/L"log-export-availability.json";
    const auto writeClockReceipts=[&](const std::string& ordinal){
        const auto tickText=std::to_string(GetTickCount64());
        const json clockOp={{"schema",1},{"id","37-"+tickText+"-"+ordinal},{"writerPid",37},
            {"writerProcessCreation100ns","92"},{"ordinal",ordinal},{"startedTickMs",tickText},
            {"scope","admitted-ordinary-log-export;diagnostic-correlation-only"}};
        put(clockManifest,"processId=37\nexportOperation="+clockOp.dump()+"\n");
        json buffer;
        {
            std::lock_guard<std::mutex> lock(g_domainLogMx);
            buffer={{"schemaVersion",1},{"writerPid",37},{"counterLimit",9007199254740991ULL},
                {"domainSnapshotTickMs",std::to_string(GetTickCount64())},
                {"evidenceScope","current-Native-owned-buffer-slots;not-file-write-or-whole-history-proof"},
                {"snapshotAtomicAcrossSinks",false},{"fileWriteProof",false},
                {"sinks",json::array({bufferedLogEvidence("gyro-motion-samples.log",gyroStream.evidenceSnapshot()),
                                      bufferedLogEvidence("virtual-gamepad-frames.log",framesStream.evidenceSnapshot()),
                                  bufferedLogEvidence("virtual-gamepad.log",stream.evidenceSnapshot())})}};
        }
        put(clockAvailability,json({{"schemaVersion",1},{"files",json::array()},{"exportOperation",clockOp},
            {"bufferedNativeLogEvidence",buffer},
            {"evidenceScope","discovery-before-snapshot-not-packed-byte-proof"}}).dump());
        return clockOp;
    };
    const auto beforeZip=root/L"before-rotation.zip";
    const auto beforeOp=writeClockReceipts("1");
    const std::vector<ArchiveWriterSource> beforeWriters{
        {frames.wstring(),framesBoundary,"virtualGamepadFramesWriterBoundary"},
        {gyroSamples.wstring(),gyroBoundary,"gyroMotionSamplesWriterBoundary"}};
    const auto beforePack=createTarArchiveWithRetry(beforeZip.wstring(),
        {gyroSamples.wstring(),frames.wstring(),clockAvailability.wstring()},
        root.wstring(),clockManifest.filename().wstring(),nullptr,&beforeOp,&beforeWriters);
    check("pre-rotation-gyro-packed",beforePack.ok&&beforePack.attempts==1&&beforePack.cleanupOk);
    Sleep(32); // Fixture only: separate the two GetTickCount64 observation windows.
    const auto clockOp=writeClockReceipts("2");
    // Drive a real active-file rollover after availability but before the
    // packer captures the gyro source. Other lanes must not inherit the delta.
    const auto gyroPrior=root/L"gyro-motion-samples.log.1";
    {
        std::lock_guard<std::mutex> lock(g_domainLogMx);
        check("gyro-rotated-between-availability-and-open",
            gyroStream.append(gyroSamples.wstring(),gyroRow,GetTickCount64(),true,64,
                ymcc::logging::rotateLogHistory) &&
            fspath::file_size(gyroPrior)==3*(gyroRow.size()+1));
    }
    // Hold only this fixture file without FILE_SHARE_DELETE. Append can
    // reopen it, but the real history replacement must fail independently.
    framesStream.close();
    const auto heldFrame=CreateFileW(frames.c_str(),GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_WRITE,
        nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
    check("frame-file-held-for-rotation",heldFrame!=INVALID_HANDLE_VALUE);
    {
        std::lock_guard<std::mutex> lock(g_domainLogMx);
        check("frame-replacement-failed-but-append-accepted",
            framesStream.append(frames.wstring(),frameRow,GetTickCount64(),true,1,ymcc::logging::rotateLogHistory) &&
            framesStream.evidenceSnapshot().rotation.replaceErrors==1);
    }
    if(heldFrame!=INVALID_HANDLE_VALUE)CloseHandle(heldFrame);
    const std::vector<ArchiveWriterSource> clockWriters{residentWriters[0],actualDetail,
        {frames.wstring(),framesBoundary,"virtualGamepadFramesWriterBoundary"},
        {gyroSamples.wstring(),gyroBoundary,"gyroMotionSamplesWriterBoundary"},
        {gamepad.wstring(),gamepadBoundary,"virtualGamepadWriterBoundary"}};
    const auto clockPack=createTarArchiveWithRetry(clockZip.wstring(),
        {resident.wstring(),nativeDetailLogPath,gyroSamples.wstring(),gyroPrior.wstring(),
         frames.wstring(),gamepad.wstring(),clockAvailability.wstring()},
        root.wstring(),clockManifest.filename().wstring(),nullptr,&clockOp,&clockWriters);
    gyroStream.close();
    framesStream.close();
    check("clock-operation-packed-all-three-active-files",clockPack.ok&&clockPack.attempts==1&&clockPack.cleanupOk&&
        clockPack.snapshotWriterFlushFailures==0&&clockPack.snapshotAttemptContextEvidenceBuildFailures==0);

    const auto missingResident=missingDir/L"native-lifecycle.log";
    residentWriters[0].path=missingResident.wstring();
    const auto missingResidentPack=createTarArchiveWithRetry((root/L"missing-resident.zip").wstring(),
        {missingResident.wstring()}, {},{},nullptr,nullptr,&residentWriters);
    const auto residentFailures=archiveSnapshotCopyFailureEvidence(missingResidentPack);
    json residentCarried=json::object();
    addPriorSnapshotCopyFailure(residentCarried,{{"ok",false},{"attempts",2},{"snapshotCopyFailureEvidence",residentFailures}});
    check("resident-source-open-failure-keeps-both-attempts-and-prior-receipt",
        !missingResidentPack.ok&&missingResidentPack.attempts==2&&residentFailures["failures"].size()==2&&
        residentFailures["failures"][0]["copyObservation"]["nativeLifecycleWriterBoundary"]=="source-open-failed"&&
        residentCarried.contains("snapshotCopyFailureEvidence")&&residentCarried["snapshotCopyFailureEvidence"]==residentFailures);
    auto wrongResident=residentFailures;wrongResident["failures"][0]["entry"]="native-lifecycle.log.1";
    json rejectedResident=json::object();
    addPriorSnapshotCopyFailure(rejectedResident,{{"ok",false},{"attempts",2},{"snapshotCopyFailureEvidence",wrongResident}});
    check("prior-copy-failure-rejects-resident-boundary-on-rotation",rejectedResident.empty());

    const auto stemLength=root.wstring().size()<230 ? 230-root.wstring().size() : 1;
    const auto longName=root/(std::wstring(stemLength,L'x')+L".zip");
    const auto longNamePack=createTarArchiveWithRetry(longName.wstring(),{active.wstring()});
    check("long-final-basename-does-not-inflate-the-staging-path",
        longNamePack.ok&&longNamePack.attempts==1&&longNamePack.cleanupOk&&fspath::exists(longName));
    const auto fanBase=(root/L"fan-lifecycle.log").wstring();
    std::vector<std::wstring> fanMembers;
    unsigned fanGeneration=4;
    for(const auto& [suffix,detail]:std::vector<std::pair<const wchar_t*,const char*>>{
            {L"","compat-route-callback-returned-no-scope"},{L".1","transported"},
            {L".prev","not-observed"},{L".previous","not-observed"}}) {
        const auto file=fanBase+suffix;
        put(file,json{{"event","lifecycle.resume-curve-restored"},{"caller","fanHost-lifecycle"},{"generation",fanGeneration--},
            {"intentRevision",4},{"reason","current-control-write-receipt"},{"detail",detail},
            {"ok",true},{"pid",12200},{"writerProcessCreation100ns","134409612382511832"},
            {"time","2026-12-06T15:48:49.159"}}.dump()+'\n');
        fanMembers.push_back(file);
    }
    const auto fanZip=root/L"fan-wake.zip";
    const auto fanPack=createTarArchiveWithRetry(fanZip.wstring(),fanMembers);
    check("fan-receipt-lane-packs-current-and-retained-rotations",fanPack.ok&&fanPack.attempts==1&&fanPack.cleanupOk);
    bool cleanup=true;
    for(const auto& entry:fspath::directory_iterator(root)) {
        const auto name=entry.path().filename().wstring();
        if(name.find(L".staging-")!=std::wstring::npos||name.find(L".attempt-")!=std::wstring::npos)cleanup=false;
    }
    check("all-owned-attempt-and-staging-files-returned",cleanup&&fspath::exists(active)&&fspath::exists(locked));
    unsigned failures=0;for(const auto& row:checks)if(!row["pass"].get<bool>())++failures;
    std::cout<<json({{"selection","rotation"},{"checks",checks},{"failures",failures},
        {"realApplicationSteamOrPowerActions",false},{"archive",W2U((root/L"rotation.zip").wstring())},
        {"beforeRotationArchive",W2U(beforeZip.wstring())},{"clockIntakeArchive",W2U(clockZip.wstring())},{"writerBoundaryArchive",W2U(boundaryZip.wstring())},{"focusBoundaryArchive",W2U(focusZip.wstring())},
        {"tdpFlushFailureArchive",W2U(failedTdpZip.wstring())},
        {"residentArchive",W2U(residentZip.wstring())},{"residentFlushFailureArchive",W2U(residentBadZip.wstring())},
        {"residentCopyFailures",residentCarried},
        {"fanWakeArchive",W2U(fanZip.wstring())},
        {"focusCopyFailures",carried},
        {"tdpCopyFailures",tdpCarried},
        {"initialArchiveOutcome",{{"ok",packed.ok},{"attempts",packed.attempts},{"reason",packed.reason},
            {"win32Error",packed.win32Error},{"completion",packed.completion}}}}).dump(2)<<'\n';
    return failures?2:0;
#endif
}
