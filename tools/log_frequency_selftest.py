"""Offline logging test: compile extracted real native writers, no product/device calls.

Uses the existing MSVC toolchain. All fixture logs and binaries remain under
--output-dir. No execution-policy changes, privilege elevation or recursive cleanup.
"""
from __future__ import annotations
import argparse, datetime, hashlib, json, os, pathlib, re, subprocess, sys

ROOT = pathlib.Path(__file__).resolve().parents[1]

def extract(source: str, signature: str) -> str:
    start = source.index(signature)
    opening = source.index("{", start)
    # Mask strings and comments without moving offsets; brackets in a comment or
    # JSON string must not end the extracted production function.
    masked = re.sub(r'//[^\n]*|/\*.*?\*/|"(?:\\.|[^"\\])*"|\'(?:\\.|[^\'\\])*\'',
                    lambda m: " " * len(m.group(0)), source, flags=re.S)
    depth = 0
    for i in range(opening, len(masked)):
        if masked[i] == "{": depth += 1
        elif masked[i] == "}":
            depth -= 1
            if depth == 0: return source[start:i + 1]
    raise ValueError("Unclosed function: " + signature)


def postflight_labels_preserved(source):
    # Both labels must reach the real reader in their original action order.
    selector='const auto inspectAfterAction=[&](const char* purpose){'
    if source.count(selector)!=1:
        return False
    helper=extract(source,selector)
    if 'report=SleepSteamRecovery::inspect(gen,purpose);' not in helper:
        return False
    order=(selector,'receipt=SleepSteamRecovery::reconcile(',
           'if(!inspectAfterAction("reconcile-postflight"))return;',
           'auto inputReceipt=SleepSteamRecovery::resumeInputContext(',
           'if(!inspectAfterAction("input-postflight"))return;')
    positions=[source.find(s) for s in order]
    return all(source.count(s)==1 for s in order) and positions==sorted(positions)


def check_neptune_writer_readback(folder, bundle, *, control=None):
    """Replay the writer's two actual files. Only the manifest/operation and named controls are synthetic."""
    import zipfile
    from log_lane_audit import audit_zip
    from route_log_field_returns import intake_receipt, broadcast_summary
    from steamdeck_field_fixture import read_input
    from verify_log_decision_summary import verify_neptune_streams

    status_name, capture_name = 'gyro-motion-samples.log', 'input-capture.jsonl'
    status = (folder / status_name).read_bytes()
    capture = (folder / capture_name).read_bytes()
    first = json.loads(status.splitlines()[0])
    pid, birth = first['writerPid'], first['writerProcessCreation100ns']
    end = json.loads(status.splitlines()[-1])['sampleTickMs']
    op = dict(schema=1,id=f'{pid}-{end}-1',writerPid=pid,writerProcessCreation100ns=birth,
              ordinal='1',startedTickMs=str(end),scope='admitted-ordinary-log-export;diagnostic-correlation-only')
    if control is not None:
        # Keep every later byte unchanged. Never modify the source member.
        head, separator, rest = capture.partition(b'\n')
        event = json.loads(head)
        if control == 'axis':
            event['dps']['x'] += 1
        elif control == 'generation':
            event['rawGeneration'] += 1
        else:
            raise ValueError('unknown writer control')
        capture = json.dumps(event).encode() + (b'\r' if head.endswith(b'\r') else b'') + separator + rest
    with zipfile.ZipFile(bundle,'x') as z:
        z.writestr('YeManCC-export-manifest.txt',f'processId={pid}\nexportOperation='+json.dumps(op)+'\n')
        z.writestr('log-export-availability.json',json.dumps(dict(exportOperation=op)))
        z.writestr(status_name,status)
        z.writestr(capture_name,capture)
    sd = {}
    with zipfile.ZipFile(bundle) as z:
        read_input(z,(pid,birth),end,backlog=sd)
    audit = audit_zip(bundle,{'baseEvents':[]})
    replay = verify_neptune_streams(dict(archives=[audit],neptuneStreamReplayVersion=3),[bundle])
    quick = intake_receipt(bundle,neptune_status=True,capture_volume=True)
    if replay['state']!='verified' or quick.get('zipSha256')!=audit['zipSha256']:
        return False
    joint = replay['statusMatchTimingV1'][audit['zipSha256']]['processorReadinessV1']
    views = (quick['neptuneStatusIntakeV1'],sd['neptuneReceiptJoin'],joint)
    expected = {None:'same','axis':'different','generation':'not-compared'}[control]
    for view in views:
        summary = view['processorInputsV1']
        if summary['comparisons']!={expected:1} or ('firstDifferenceV1' in summary)!=(control=='axis'):
            return False
        if control=='axis':
            for label,name,data in (('status',status_name,status),('capture',capture_name,capture)):
                ref = summary['firstDifferenceV1'][label]
                raw = data.splitlines(keepends=True)[0]
                if (ref['member']!=name or ref['line']!=1 or ref['byteOffset']!=0
                        or ref['byteLength']!=len(raw) or ref['rawLineSha256']!=hashlib.sha256(raw).hexdigest()):
                    return False
    draft = broadcast_summary(quick)
    return (draft['state']=='draft' and not draft['sent'] and 'axisSha256' not in draft['message']
            and ('六轴不一致' in draft['message'])==(control=='axis'))


def run_input_capture_writer_identity_case(args):
    import zipfile
    from log_lane_audit import audit_zip

    run = args.output_dir.resolve() / ('run-' + datetime.datetime.now().strftime('%Y%m%d-%H%M%S') + '-' + str(os.getpid()))
    run.mkdir(parents=True, exist_ok=False)
    source = args.source.resolve() if args.source else ROOT / 'native/main.cpp'
    raw = source.read_bytes()
    main = raw.decode('utf-8-sig').replace('\r\n', '\n')
    extracted = run / 'input-capture-writer-extracted.h'
    signatures = ('template<class Record>\nstatic auto inputCaptureAppendRecord(Record&& rec, const ymcc::logging::CaptureDrainEvidence::Batch* batch=nullptr) {',
                  'static void inputCaptureAppend(const json& rec) {',
                  'static auto inputCaptureAppendOwned(json&& rec, const ymcc::logging::CaptureDrainEvidence::Batch* batch=nullptr) {',
                  'static bool inputCaptureFlushLockedForExport() noexcept {',
                  'static bool inputCaptureExportSourceBoundary(const std::function<void()>& capture) {',
                  'static json inputCaptureIoEvidenceForExport() {',
                  'static json inputCaptureQueueEvidenceForExport() {',
                  'static void inputCaptureQueueLocked(json rec, const ymcc::logging::NeptuneCapture* deck) {',
                  'static void inputCaptureQueueSample(json rec) {',
                  'static void inputCaptureQueueNeptune(const ymcc::logging::NeptuneCapture& offer) {',
                  'static void inputCaptureDrainQueuedSamples() {')
    start = main.index('static std::mutex g_inputCaptureSampleQueueMx;')
    end = main.index(';',main.index('static constexpr size_t kInputCaptureSampleQueueLimit',start))+1
    init_start = main.index('    const auto captureLogPath = app_data_dir()', main.index('static void inputCaptureInit() {'))
    init_end = main.index('    if (!g_oemInputCaptureOnly.load(', init_start)
    clear = extract(main,'ipc_on("logs.clearInputCapture", [](const json& args) -> json {')
    domain = ('static bool domainLogEnabled(const char* domain) {','static bool sensorDetailLoggingGate() {',
              'static std::wstring domainLogPath(', 'static int domainLogStreamIndex(',
              'static bool domainLogExportSourceBoundary(',
              'static void decorateDomainLogWriter(', 'template<class Detail>\nstatic void appendDomainLogRecord(',
              'static void appendDomainLog(const char* domain, const char* event, const json& detail) {')
    # Real close branch and field writes; replace unrelated UI/BUS counter
    # collection by empty trees, not the shared domain writer.
    cost_guard=extract(main[main.index('g_inputCaptureBusWindowStart = tickNow;',main.index('const auto busWindowMs =')):],
                       'if (tickCostEnabled()) {')
    assert cost_guard.count('g_inputCaptureBusTickGlobal')==1
    ports=[]
    for kind,var,event in (('Tick','tickDetail','tick'),('Ui','detail','ui')):
        signature='static void emit'+kind+'CostWindow(long long windowMs, unsigned long long busWindowV1 = 0) {'
        body=extract(main,signature)
        begin=body.index(var+'["windowMs"] = windowMs;')
        fields=body[begin:body.index('\n',body.index('catch (...) {}',begin))]
        sink='appendDomainLogRecord("virtual", "input-capture-'+event+'-cost", std::move('+var+'));'
        assert body.count(sink)==1 and 'busWindowV1' in fields
        ports.append('auto emit'+kind+'CostWindow=[&](long long windowMs, unsigned long long busWindowV1){json '+
                     var+'=json::object();\n'+fields+'\n'+sink+'\n};')
    (run/'cost-window.inc').write_text('\n'.join(ports+[cost_guard]),encoding='utf-8')
    sensor_guard = 'if (g_sensorDetailLogging.load(std::memory_order_acquire)) {'
    imu_body = extract(main[main.index('// This is a per-frame diagnostic, not a lifecycle event.'):], sensor_guard)
    status_guard = main.index(sensor_guard,main.index(imu_body)+len(imu_body))
    declaration=main.rindex('    std::uint64_t statusAdmission = 0;',0,status_guard)
    cadence = main[declaration:main.index('            if (gyroSequence > 0',status_guard)]
    decision=main.index('    const bool detailSampleGate = domainLogEnabled("virtual");',status_guard)
    (run/'detail-decision.inc').write_text(main[decision:main.index('    if (wantFullSample) {',decision)],encoding='utf-8')
    submit=main.index('            inputCaptureQueueSample(std::move(rec));',decision)
    completed=main.index('        if (statusAdmission) g_inputCaptureDrainEvidence.noteDetailQueued(statusAdmission);',submit)
    # Keep actual queue call and publication, excluding only the timing scope's closing brace.
    assert [s.strip() for s in main[main.index('\n',submit):completed].splitlines()
            if s.strip() and not s.strip().startswith('//')]==['}']
    marker=main.index('        if (statusAdmission && statusAdmission <',decision,submit)
    marker_end=main.index('\n',main.index('rec["detailAdmissionV1"] = statusAdmission;',marker,submit))
    (run/'detail-queued.inc').write_text(main[marker:marker_end+1]+main[submit:main.index('\n',submit)+1]+
        main[completed:main.index('\n',completed)+1],encoding='utf-8')
    if 'statusTick - g_gyroStatusLastTick >= 1000' not in cadence or cadence.count('GetTickCount64()')!=1:
        raise ValueError('unexpected status gate or cadence')
    (run/'neptune-cadence.inc').write_text(cadence.replace('GetTickCount64()','fixtureTick'),encoding='utf-8')
    pair_guard='if (!controllerMotionRoute && g_gm && gyro && accel && !pairProven && !g_gmPairUnprovenLogged) {'
    (run/'windows-pair.inc').write_text(extract(main,pair_guard),encoding='utf-8')
    process=extract(main,'static bool inputCaptureWindowsProcessingProcess(')
    if process.count('GetTickCount64()')!=2:
        raise ValueError('unexpected Windows processor clocks')
    (run/'windows-age-process.inc').write_text(process,encoding='utf-8')
    (run/'windows-age-field.inc').write_text(extract(main,'{"windowsAgeGateV1",windowsAgeGate ?'),encoding='utf-8')
    (run/'windows-probe.inc').write_text(extract(main,'if (!gyroOk) {'),encoding='utf-8')
    mouse=extract(main,'static void mousePolicyLogContext(const json& state,const json& pendingRequest) noexcept {')
    (run/'mouse-observer.inc').write_text(extract(mouse,'if(request){'),encoding='utf-8')
    actor=extract(main,'while (const auto ticket=g_sensorThreadMailbox.take()) {')
    branch=actor[actor.index('bool success=true;'):actor.index('try {\n')]
    branch+='try { switch(ticket->request){\n'+actor[actor.index('case SensorThreadRequest::Resume:'):
             actor.index('case SensorThreadRequest::Resubscribe:')]+ '}}'
    for sig in ('catch (const std::exception& error) {','catch (...) {'):
        handler=extract(actor[actor.index('} catch (const std::exception& error) {'):],sig)
        if sig=='catch (...) {':
            handler=extract(actor[actor.index('} catch (...) {\n                    success=false;'):],sig)
        branch+=handler[:handler.index('try {writeLog')]+(' (void)error;' if 'error' in sig else '')+'}'
    (run/'resume-gate.inc').write_text(branch,encoding='utf-8')
    (run/'resume-field.inc').write_text(extract(actor,'{"resumeGateV1",'),encoding='utf-8')
    note=extract(main,'static void inputCaptureNoteWindowsSensorDeviceChange() noexcept {')
    tail=note[note.index('std::uint64_t queuedHint=0;'):note.index('}catch')]
    (run/'device-hint.inc').write_text(tail.replace('GetTickCount64()','now').replace(
        'SetEvent(g_sensorThreadWake)','wake()'),encoding='utf-8')
    admission_guard='if (g_realStickTest.enabled && !g_realStickTestAdmissionLogged) {'
    if main.count(admission_guard)!=1:
        raise ValueError('unexpected motion admission guard')
    (run/'runtime-admission.inc').write_text(extract(main,admission_guard),encoding='utf-8')
    deck_guard='if (deckVirtual && deckRead.tick) {'
    if main.count(deck_guard)!=1:
        raise ValueError('unexpected Deck source guard')
    (run/'deck-source.inc').write_text(extract(main,deck_guard),encoding='utf-8')
    power_guard='if (!sharedPowerLifecycleCurrent(receipt.observationPower)) {'
    cancel_guard='const char* oemCancelGate = !oemProducerCurrent('
    if main.count(cancel_guard)!=1 or main.count(power_guard)!=1:
        raise ValueError('unexpected OEM cancellation gate')
    (run/'deck-cancel.inc').write_text(extract(main,power_guard)+'\n'+extract(main,cancel_guard),encoding='utf-8')
    for edge in ('wake','sleep'):
        tag='inputCaptureAppend({{"t", (unsigned long long)GetTickCount64()}, {"kind", "controller-'+edge+'"}'
        if main.count(tag)!=1:raise ValueError('unexpected controller edge append')
        capture_call=extract(main,tag)+');'
        resident_tag='gamepadLogControllerConnectionEdge('+('true' if edge=='wake' else 'false')+',connectionChanged,{'
        adjacent=main[main.index(tag)+len(capture_call):].lstrip()
        if not adjacent.startswith(resident_tag):
            raise ValueError('unexpected controller lifecycle append')
        resident_call=extract(adjacent,resident_tag)+');'
        calls=capture_call+'\n'+resident_call
        if not main.startswith(capture_call,main.index(tag)) or not adjacent.startswith(resident_call):
            raise ValueError('controller edge call boundary changed')
        (run/('controller-'+edge+'.inc')).write_text(calls+'\n',encoding='utf-8')
    admission = main.index('                {"gyroStatusAdmissionV1", statusAdmission},',status_guard)
    (run/'neptune-admission.inc').write_text(main[admission:main.index('\n',admission)]+'\n',encoding='utf-8')
    status_start = main.index('                {"sourceFamily", deckMotionRoute ?')
    status_end = main.index('                {"reportIntervalMs", sensorMeta.gyroIntervalMs}', status_start)
    # Compile the Deck branch and the shared export body, excluding only Legion activation.
    sensor = extract(main,'static json inputCaptureControllerSensorStatus() {')
    deck = extract(sensor,'if (ymcc::neptune_source::chassis()) {')
    exporter = extract(main,'static std::wstring exportControllerMotionEvidence(const json& exportOperation) noexcept {')
    legion = extract(exporter,'if (!ymcc::neptune_source::chassis()) {')
    (run/'neptune-snapshot.h').write_text('static json inputCaptureControllerSensorStatus(){\n'+deck+
        '\nreturn {};}\n'+exporter.replace(legion,'',1),encoding='utf-8')
    (run/'neptune-domain.h').write_text('\n'.join(extract(main, s) for s in domain), encoding='utf-8')
    (run/'neptune-capture.inc').write_text(imu_body, encoding='utf-8')
    ready=main.index('                {"processorReady", motionProcessorReady},',status_guard,status_start)
    (run/'neptune-status.inc').write_text(main[ready:main.index('\n',ready)+1]+main[status_start:status_end], encoding='utf-8')
    finish_start=main.index('            // Bind this BUS iteration',status_end)
    window=extract(main,'const auto detailWindowOpen=[&]() noexcept {')
    (run/'neptune-detail-window.inc').write_text(window+';',encoding='utf-8')
    if 'if (detailSampleGate && detailWindowOpen()) {' not in main:
        raise ValueError('periodic status and detail producer must share the time predicate')
    finish_end=main.index('            appendDomainLogRecord("gyro", "gyro-status-second", std::move(gyroStatus));',finish_start)
    (run/'neptune-status-finish.inc').write_text(main[finish_start:main.index('\n',finish_end)+1],encoding='utf-8')
    (run/'neptune-prior.inc').write_text(main[finish_start:main.index(
        '            if (deckMotionRoute && !controllerMotion) {',finish_start,finish_end)],encoding='utf-8')
    section=main[main.index('rec["matrixAdmission"] = hcMatrixAdmitted;',status_end):]
    (run/'neptune-selection.inc').write_text(extract(main,'static const char* neptuneSubmissionRefusal(')+
        '\n'+extract(main,'static std::optional<ymcc::legion_motion::Sample> neptuneMotionSnapshot('),encoding='utf-8')
    (run/'neptune-missing-selection.inc').write_text(extract(main,'static const char* neptuneMissingSelectionReason('),encoding='utf-8')
    (run/'neptune-controller.inc').write_text(extract(section,'if (controllerMotionRoute) {'),encoding='utf-8')
    from input_capture_recipe_selftest import HARNESS, context_source
    declarations=HARNESS[HARNESS.index('struct Selector {'):HARNESS.index('int main() {')]
    (run/'deck-context-ports.inc').write_text(declarations,encoding='utf-8')
    (run/'deck-context-sample.inc').write_text(context_source(main),encoding='utf-8')
    extracted.write_text(main[start:end]+'\n\n'+'\n\n'.join(extract(main, signature) for signature in signatures)
        + '\nstatic void resetFixture(){\n'+main[init_start:init_end]+'}\n'
        + 'static json clearFixture(const json& args) '+clear[clear.index('{'):]+'\n',encoding='utf-8')
    reset_lock='std::lock_guard<std::mutex> queueLock(g_inputCaptureSampleQueueMx);'
    reset_block=main[init_start:init_end]
    queue_only=extract(reset_block[reset_block.rindex('{',0,reset_block.index(reset_lock)):],'{')
    if 'g_inputCaptureDrainEvidence.resetQueued(' not in queue_only:
        raise ValueError('missing startup queue reset')
    with extracted.open('a',encoding='utf8') as out:
        out.write('static void resetQueueOnlyFixture(){ [[maybe_unused]] std::uint64_t resetQueueOrdinal=0; '+queue_only+'}\n')
    recipe = json.loads((ROOT / 'tools/ymcc_sim/global/decky-update-recovery/native-launch-noio/native-tools.json')
                        .read_text(encoding='utf-8-sig'))['native']
    fixture = ROOT / 'tools/fixtures/input_capture_writer_identity.cpp'
    exe, capture = run / 'Fixture.exe', run / 'input-capture.jsonl'
    command = [recipe['compiler'], '/nologo', '/std:c++20', '/utf-8', '/EHsc', '/W4', '/WX', '/O2', '/MD',
               *['/I' + directory for directory in recipe['include']], '/I' + str(run), '/I' + str(ROOT / 'native'),
               '/I' + str(ROOT / 'deps/json'), str(fixture), '/Fo' + str(run / 'Fixture.obj'), '/Fe' + str(exe),
               '/link', *['/LIBPATH:' + directory for directory in recipe['lib']]]
    for name, invocation, timeout in (('compile', command, 75), ('fixture', [str(exe), str(capture)], 15)):
        result = subprocess.run(invocation, cwd=run, capture_output=True, timeout=timeout)
        (run / f'{name}.stdout').write_bytes(result.stdout)
        (run / f'{name}.stderr').write_bytes(result.stderr)
        if result.returncode:
            raise RuntimeError(f'{name} failed with exit {result.returncode}: {run}')
    writer = json.loads(result.stdout)
    motion_checks = {}
    cut_dir=run/'deck-clear-history'
    cut_dir.mkdir()
    cut_run=subprocess.run([str(exe),'--neptune','deck-clear-history'],cwd=cut_dir,
                           capture_output=True,timeout=15,check=True)
    (cut_dir/'snapshots.json').write_bytes(cut_run.stdout)
    cuts=json.loads(cut_run.stdout)
    motion_checks['deckClearHistory']=(
        [s['failureObservations'] for s in cuts]==[0,1,2,3,3]
        and [s.get('deckAppendObservationV1') for s in cuts]==[None,1,None,3,3]
        and [s['deckClearObservationV1'] for s in cuts]==[0,0,2,2,2]
        and all(a['snapshotTickMs']<b['snapshotTickMs'] for a,b in zip(cuts,cuts[1:]))
        and 'lastDeckAppendFailureV1' not in cuts[2])
    history_dir=run/'deck-fault-history'
    history_dir.mkdir()
    history_run=subprocess.run([str(exe),'--neptune','deck-fault-history'],cwd=history_dir,
                               capture_output=True,timeout=15,check=True)
    (history_dir/'snapshots.json').write_bytes(history_run.stdout)
    history_views=json.loads(history_run.stdout)
    motion_checks['deckFaultHistory']=(
        [s['failureObservations'] for s in history_views]==[1,1,2,3]
        and [s['deckAppendObservationV1'] for s in history_views]==[1,1,1,3]
        and all(a['snapshotTickMs']<b['snapshotTickMs'] for a,b in zip(history_views,history_views[1:]))
        and all(s['lastDeckAppendFailureV1']['busTick']==9 for s in history_views))
    motion_checks['deckFaultRows']=True
    for suffix,slots,append_batch in (('one',[1,1,1],1),('two',[2,1,2],1),('separate',None,2)):
        case='deck-fault-'+suffix
        fault_rows=run/case
        fault_rows.mkdir()
        fault_run=subprocess.run([str(exe),'--neptune',case],cwd=fault_rows,capture_output=True,timeout=15,check=True)
        (fault_rows/'snapshots.json').write_bytes(fault_run.stdout)
        pair=json.loads(fault_run.stdout)
        io=pair['inputCaptureLogFailureEvidence']
        motion_checks['deckFaultRows'] &= (
            io['deckRotationBatchV1']==[1,0,0] and io['deckAppendBatchV1']==[append_batch,0,0]
            and io.get('deckFaultRowsV1')==slots and io['rotationV1']['lastFailure']['win32Error']==32
            and io['lastDeckAppendFailureV1']['stage']=='stream-open-or-tail'
            and io['lastRotationDeckSampleV1']['sampleTick']==io['lastDeckAppendFailureV1']['sampleTick']
            and io['failureObservations']==(1 if suffix=='one' else 2))
        from verify_log_decision_summary import verify_neptune_streams
        from steamdeck_field_fixture import capture_queue_snapshot
        from route_log_field_returns import intake_receipt
        fault_pid=io['writerPid']
        fault_tick=io['snapshotTickMs']
        op=dict(schema=1,id=f'{fault_pid}-{fault_tick}-1',ordinal='1',startedTickMs=str(fault_tick),
                writerPid=fault_pid,writerProcessCreation100ns=io['writerProcessCreation100ns'],
                scope='admitted-ordinary-log-export;diagnostic-correlation-only')
        pair.update(schemaVersion=1,files=[],exportOperation=op,
                    evidenceScope='discovery-before-snapshot-not-packed-byte-proof')
        zipped=fault_rows/'pair.zip'
        with zipfile.ZipFile(zipped,'x') as z:
            z.writestr('YeManCC-export-manifest.txt',f'processId={fault_pid}\nexportOperation={json.dumps(op)}\n')
            z.writestr('log-export-availability.json',json.dumps(pair))
        backlog={}
        with zipfile.ZipFile(zipped) as z:
            capture_queue_snapshot(z,(fault_pid,op['writerProcessCreation100ns']),op,backlog=backlog)
        ar=audit_zip(zipped,{'baseEvents':[]})
        stream=verify_neptune_streams(dict(archives=[ar],neptuneStreamReplayVersion=3),[zipped])
        match=stream['captureIoByArchiveV1'][ar['zipSha256']]['deckFaultPairV1']
        motion_checks['deckFaultRows'] &= (
            match==intake_receipt(zipped)['deckFaultPairV1']==backlog['ioSnapshot']['deckFaultPairV1']
            and match['state']=={'one':'same-append-attempt','two':'different-batch-rows',
                                 'separate':'different-batches'}[suffix])
    stamp_dir=run/'deck-fault-batch'
    stamp_dir.mkdir()
    stamped=subprocess.run([str(exe),'--neptune','deck-fault-batch'],cwd=stamp_dir,
                           capture_output=True,timeout=15,check=True)
    (stamp_dir/'snapshots.json').write_bytes(stamped.stdout)
    stamps=[s['inputCaptureLogFailureEvidence'] for s in json.loads(stamped.stdout)]
    motion_checks['deckFaultBatch']=(
        [s.get('deckAppendBatchV1') for s in stamps]==[[1,1,2],[2,2,2],[3,3,2],[3,3,2],None]
        and [s['lastDeckAppendFailureV1']['busTick'] for s in stamps]==[11,12,13,13,15]
        and all('deckRotationBatchV1' not in s for s in stamps))
    link_dir=run/'queue-file-reset'
    link_dir.mkdir()
    linked=subprocess.run([str(exe),'--neptune','queue-file-reset'],cwd=link_dir,
                          capture_output=True,timeout=15,check=True)
    (link_dir/'snapshots.json').write_bytes(linked.stdout)
    from ai_log_reader import capture_detail_gates
    pairs=[]
    for item in json.loads(linked.stdout):
        q=item['inputCaptureQueueEvidence']
        io=item['inputCaptureLogFailureEvidence']
        item['exportOperation']=dict(writerPid=q['writerPid'],writerProcessCreation100ns=q['writerProcessCreation100ns'],
                                     startedTickMs=str(io['snapshotTickMs']))
        pairs.append(capture_detail_gates(q,item)['queueFileResetV1'])
    motion_checks['queueFileReset']=(
        all(left['queueTick']<right['ioTick'] for left,right in zip(pairs,pairs[1:])) and
        [p['state'] for p in pairs]==['same-reset','later-queue-reset','same-reset','same-reset']
        and [p['fileQueueOrdinal'] for p in pairs]==[1,1,3,4]
        and [p['fileAttempts'] for p in pairs]==[1,1,2,3]
        and [p['fileFailures'] for p in pairs]==[0,0,1,1]
        and [p['lastFileOk'] for p in pairs]==[True,True,False,True])
    detached_dir=run/'queue-reset-drain'
    detached_dir.mkdir()
    overlap=subprocess.run([str(exe),'--neptune','queue-reset-drain'],cwd=detached_dir,
                           capture_output=True,timeout=15,check=True)
    (detached_dir/'snapshots.json').write_bytes(overlap.stdout)
    idle,blocked,retired,again=json.loads(overlap.stdout)
    motion_checks['queueResetDrain']=(
        idle['resetDrainV1']==dict(resetsWithActive=0,lastResetActive=0,lastResetStarted=0)
        and blocked['resetDrainV1']==retired['resetDrainV1']==dict(resetsWithActive=1,lastResetActive=1,lastResetStarted=1)
        and again['resetDrainV1']==dict(resetsWithActive=1,lastResetActive=0,lastResetStarted=1)
        and [v['activeDrainBatches'] for v in (idle,blocked,retired,again)]==[0,1,0,0]
        and [v['queueStartupResetV1']['resets'] for v in (idle,blocked,retired,again)]==[1,2,2,3]
        and blocked['queuedRows']==0 and blocked['queueStartupResetV1']['queuedRowsRemoved']==1)
    from ai_log_reader import capture_queue_progress
    reset_seen={}
    intervals=[]
    for n,snap in enumerate((idle,blocked,retired,again),1):
        progress,updates=capture_queue_progress(snap,n,(snap['writerPid'],snap['writerProcessCreation100ns']),reset_seen)
        reset_seen.update(updates)
        intervals.append(progress.get('resetDrainIntervalV1',{}))
    (detached_dir/'intervals.json').write_text(json.dumps(intervals,indent=2),encoding='utf8')
    motion_checks['resetDrainIntervals']=(
        [item.get('comparison') for item in intervals]==['initial','later','later','later']
        and [item['delta']['resetsWithActive'] for item in intervals[1:]]==[1,0,0]
        and [item['delta']['batchesRetired'] for item in intervals[1:]]==[0,1,0]
        and intervals[2]['priorStillActiveMax']==0)
    reset_dir=run/'deck-reset-order'
    reset_dir.mkdir()
    reset_probe=subprocess.run([str(exe),'--neptune','deck-reset-order'],cwd=reset_dir,
                               capture_output=True,timeout=15,check=True)
    (reset_dir/'snapshots.json').write_bytes(reset_probe.stdout)
    initial,blocked_reset,moved_reset,new_append=json.loads(reset_probe.stdout)
    motion_checks['deckResetOrder']=(
        'deckResetOrderV1' not in initial and blocked_reset['restartV1']['state']=='open-failed'
        and moved_reset['restartV1']['state']=='moved-to-previous'
        and all(s['deckResetOrderV1']==dict(resetTickMs=s['restartV1']['tickMs'],
                    appendBeforeReset=True,rotationBeforeReset=True) for s in (blocked_reset,moved_reset))
        and new_append['deckResetOrderV1']==dict(moved_reset['deckResetOrderV1'],appendBeforeReset=False)
        and new_append['lastDeckAppendFailureV1']['busTick']==3
        and all(s['lastRotationDeckSampleV1']['busTick']==2 for s in (initial,blocked_reset,moved_reset,new_append))
        and (reset_dir/'before.jsonl').read_bytes()==(reset_dir/'input-capture.jsonl.prev').read_bytes())
    fence_dir=run/'deck-clear-fence'
    fence_dir.mkdir()
    fence=subprocess.run([str(exe),'--neptune','deck-clear-fence'],cwd=fence_dir,
                         capture_output=True,timeout=15,check=True)
    (fence_dir/'snapshots.json').write_bytes(fence.stdout)
    first,second,partial,recovered,cleared,fresh,denied,new_fault=json.loads(fence.stdout)
    rot_key='lastRotationDeckSampleV1'
    app_key='lastDeckAppendFailureV1'
    motion_checks['deckClearFence']=(
        [r[rot_key]['busTick'] for r in (first,second,partial,recovered)]==[2,3,3,3] and
        all(r[app_key]['busTick']==1 for r in (first,second,partial,recovered)) and
        second['rotationRetryV1']['sharingFailures']==second['rotationRetryV1']['failedAttempts']==2 and
        partial['maintenanceV1']['lastClear']['queueBoundaryApplied'] is False and
        recovered['rotationV1']['replaced']==1 and recovered['rotationV1']['lastAttemptFailed'] is False and
        cleared['maintenanceV1']['lastClear']['queueBoundaryApplied'] is True and
        cleared['rotationV1']==recovered['rotationV1'] and cleared['rotationRetryV1']==recovered['rotationRetryV1'] and
        cleared['failureObservations']==1 and fresh['failureObservations']==2 and
        rot_key not in cleared and app_key not in cleared and 'deckClearBoundaryV1' not in partial and
        cleared['deckClearBoundaryV1']==dict(startTickMs=cleared['maintenanceV1']['lastClear']['tickMs'],
                                           rotationFailureBeforeClear=True) and
        rot_key not in fresh and fresh[app_key]['busTick']==5 and
        all(s['deckClearObservationV1']==1 for s in (cleared,fresh,denied,new_fault)) and
        cleared['deckClearBoundaryV1']==fresh['deckClearBoundaryV1']==denied['deckClearBoundaryV1'] and
        denied['maintenanceV1']['lastClear']['queueBoundaryApplied'] is False and
        new_fault[rot_key]['busTick']==6 and new_fault['rotationRetryV1']['failedAttempts']==1 and
        new_fault['deckClearBoundaryV1']==dict(cleared['deckClearBoundaryV1'],rotationFailureBeforeClear=False))
    rotation_dir=run/'deck-rotation-retention'
    rotation_dir.mkdir()
    rot=subprocess.run([str(exe),'--neptune','deck-rotation-retention'],cwd=rotation_dir,
                       capture_output=True,timeout=15,check=True)
    (rotation_dir/'snapshots.json').write_bytes(rot.stdout)
    from verify_log_decision_summary import verify_neptune_streams
    from steamdeck_field_fixture import capture_io_evidence
    from route_log_field_returns import intake_receipt
    blocked,retried=json.loads(rot.stdout)
    field='lastRotationDeckSampleV1'
    retained=(rotation_dir/'blocked.jsonl').read_bytes()
    previous=(rotation_dir/'input-capture.jsonl.prev').read_bytes()
    active=(rotation_dir/'input-capture.jsonl').read_bytes()
    rotation_ok=(retained==previous and blocked[field]==retried[field] and
        blocked['deckRotationBatchV1']==retried['deckRotationBatchV1']==[1,0,0] and
        blocked['rotationV1']['lastFailure']['win32Error']==32 and
        blocked['rotationV1']['lastAttemptFailed'] and not retried['rotationV1']['lastAttemptFailed']
        and retried['rotationV1']['replaced']==1 and retried['failureObservations']==0 and
        json.loads(active)['busTick']==2**53+2)
    for tag,io,files,expected in (
            ('blocked',blocked,{'input-capture.jsonl':retained},'input-capture.jsonl'),
            ('retried',retried,{'input-capture.jsonl':active,'input-capture.jsonl.prev':previous},'input-capture.jsonl.prev')):
        pid=io['writerPid']
        end=io['snapshotTickMs']
        op=dict(schema=1,writerPid=pid,writerProcessCreation100ns=io['writerProcessCreation100ns'],
                id=f'{pid}-{end}-1',startedTickMs=str(end),ordinal='1',
                scope='admitted-ordinary-log-export;diagnostic-correlation-only')
        doc=dict(schemaVersion=1,files=[],evidenceScope='discovery-before-snapshot-not-packed-byte-proof',
                 exportOperation=op,inputCaptureLogFailureEvidence=io)
        path=rotation_dir/(tag+'.zip')
        with zipfile.ZipFile(path,'x',compression=zipfile.ZIP_DEFLATED) as z:
            z.writestr('YeManCC-export-manifest.txt',f'processId={pid}\nexportOperation={json.dumps(op)}\n')
            z.writestr('log-export-availability.json',json.dumps(doc))
            for name,data in files.items():
                z.writestr(name,data)
        ar=audit_zip(path,{'baseEvents':[]})
        verified=verify_neptune_streams(dict(archives=[ar],neptuneStreamReplayVersion=3),[path])
        view=verified['captureIoByArchiveV1'][ar['zipSha256']]
        result=view['deckSampleRetentionV1'][field]
        ref=result['members'][expected]['first']
        line=files[expected][ref['byteOffset']:][:ref['byteLength']]
        rotation_ok &= (verified['state']=='verified' and result['state']=='retained' and result['rows']==1
            and json.loads(line)['busTick']==2**53+1 and ref['rawLineSha256']==hashlib.sha256(line).hexdigest()
            and capture_io_evidence(doc,(pid,op['writerProcessCreation100ns']),op)[field]==view[field]==intake_receipt(path)[field])
        (rotation_dir/(tag+'-view.json')).write_text(json.dumps(view,indent=2),encoding='utf8')
    motion_checks['deckRotationRetention']=rotation_ok
    fault_dir=run/'deck-append-fault'
    fault_dir.mkdir()
    faults=subprocess.run([str(exe),'--neptune','deck-append-fault'],cwd=fault_dir,
                          capture_output=True,timeout=15,check=True)
    (fault_dir/'snapshots.json').write_bytes(faults.stdout)
    snapshots=json.loads(faults.stdout)
    stages=('stream-open-or-tail','stream-not-ready','stream-write','stream-flush')
    motion_checks['deckAppendFault']=(len(snapshots)==5 and all(
        s['lastDeckAppendFailureV1']==dict(s['last'],sampleTick=1,busTick=bus)
        and s['last']['stage']==stage and s['failureObservations']==i
        for i,(s,stage,bus) in enumerate(zip(snapshots[:4],stages,(0,1,2,2**53+1)),1))
        and snapshots[4]['lastDeckAppendFailureV1']==snapshots[3]['lastDeckAppendFailureV1']
        and snapshots[4]['last']['stage']=='stream-not-ready' and snapshots[4]['failureObservations']==5)
    mouse_result=subprocess.run([str(exe),'--neptune','mouse-observer'],cwd=run,capture_output=True,timeout=15)
    (run/'mouse-observer.stdout').write_bytes(mouse_result.stdout)
    (run/'mouse-observer.stderr').write_bytes(mouse_result.stderr)
    mouse_result.check_returncode()
    snapshots=[json.loads(row) for row in mouse_result.stdout.splitlines()]
    motion_checks['mouseObserver']=(len(snapshots)==6 and snapshots[-1]=={} and
        snapshots[0].get('desktopIsolationSequenceV1')==2**53+1 and
        all('desktopIsolationSequenceV1' not in item for item in snapshots[1:]) and
        all(item.get('desktopIsolationRequestPower')==17 for item in snapshots[:-1]))
    resume=subprocess.run([str(exe),'--neptune','resume-gate'],cwd=run,capture_output=True,timeout=15)
    (run/'resume-gate.stdout').write_bytes(resume.stdout)
    (run/'resume-gate.stderr').write_bytes(resume.stderr)
    resume.check_returncode()
    expected=['scope-not-current','owner-changed','stop-requested','retry-superseded',
              'public-power-retired','repair-power-retired','owner-changed-after-call','suspended-after-call',
              'checks-passed','checks-passed','standard-exception','unknown-exception']
    traces=['S','SO','SOT','SOTL','SOTWRP','SOTWRPH','SOTWRPHO','SOTWRPHOA',
            'SOTWRPHOA','SOTLWRPOA','SOTWR','SOTWR']
    motion_checks['resumeGate']=[json.loads(row) for row in resume.stdout.splitlines()]==[
        dict(resumeGateV1=gate,success=gate=='checks-passed',trace=trace)
        for gate,trace in zip(expected,traces)]
    hint=subprocess.run([str(exe),'--neptune','device-hint'],cwd=run,capture_output=True,timeout=15)
    (run/'device-hint.stdout').write_bytes(hint.stdout)
    (run/'device-hint.stderr').write_bytes(hint.stderr)
    hint.check_returncode()
    motion_checks['queuedHint']=[json.loads(row) for row in hint.stdout.splitlines()]==[
        dict(phase='hint-queued',wakeSignalled=i!=2,queuedHintV1=i,bindingGeneration=73,
             powerGeneration=7,completed=False) for i in (1,2,3)]
    probe=subprocess.run([str(exe),'--neptune','windows-probe'],cwd=run,capture_output=True,timeout=15)
    (run/'windows-probe.stdout').write_bytes(probe.stdout)
    (run/'windows-probe.stderr').write_bytes(probe.stderr)
    probe.check_returncode()
    motion_checks['windowsProbe']=[json.loads(row) for row in probe.stdout.splitlines()]==[
        dict(family='winrt',reason='no-default-gyrometer',sensorApiFallbackPending=i==1,
             winrtProbeV1=dict(generation=4294967297+i,caught=kind,accelPresent=i==0,hcFallbackPending=i==2))
        for i,kind in enumerate(('none','winrt-hresult','unknown-exception'))]
    age=subprocess.run([str(exe),'--neptune','windows-age'],cwd=run,capture_output=True,timeout=15)
    (run/'windows-age.stdout').write_bytes(age.stdout)
    (run/'windows-age.stderr').write_bytes(age.stderr)
    age.check_returncode()
    motion_checks['windowsAgeGate']=[json.loads(row) for row in age.stdout.splitlines()]==[
        dict(windowsAgeGateV1=None if accepted is None else dict(checkedAt=10000,accepted=accepted))
        for accepted in (True,False,False,True,True,None)]
    cancellation=subprocess.run([str(exe),'--neptune','deck-cancel'],cwd=run,capture_output=True,timeout=15)
    (run/'deck-cancel.stdout').write_bytes(cancellation.stdout)
    (run/'deck-cancel.stderr').write_bytes(cancellation.stderr)
    cancellation.check_returncode()
    gates=['power-range-retired','source-not-current','rule-epoch-changed','exit-requested','recording-active']
    motion_checks['deckCancelGate']=[json.loads(v) for v in cancellation.stdout.splitlines()]==[
        dict(source='neptune-hid',sourceGeneration=17,sequence=i+1,ruleEpoch=9,capturedAt=4294967297,
             status='cancelled',reason='source-rule-recording-or-exit-cancel' if i else gates[0],
             oemCancelGateV1=gate) for i,gate in enumerate(gates)]
    source_result=subprocess.run([str(exe),'--neptune','deck-source'],cwd=run,
                                 capture_output=True,timeout=15)
    (run/'deck-source.stdout').write_bytes(source_result.stdout)
    (run/'deck-source.stderr').write_bytes(source_result.stderr)
    source_result.check_returncode()
    source_rows=[json.loads(line) for line in source_result.stdout.splitlines()]
    motion_checks['deckSourceRead']=source_rows==[
        dict(sourceKind='neptune-hid',sourceMask=0,sourceSlot=-1,generation=revision,
             policy='deck-physical-hid-no-xinput',neptuneSourceReadV1=dict(
                 readSequence=t,sourceTick=t+100,powerGeneration=7,rawGeneration=8,topology=9,identity=10,
                 motionObserved=sequence is not None,motionSequence=sequence))
        for t,revision,sequence in [(3,21,0),(5,22,None),(7,23,4294967295)]]
    admission_dir=run/'runtime-admission'
    admission_dir.mkdir()
    subprocess.run([str(exe),'--neptune','runtime-admission'],cwd=admission_dir,timeout=15,check=True)
    from ai_log_reader import capture_volume_key,capture_volume_add,_reported_writer_bucket
    groups={}
    offset=0
    for number,admission_line in enumerate((admission_dir/'input-capture.jsonl').read_bytes().splitlines(True),1):
        row=json.loads(admission_line)
        if number==1:
            identity=str(row['writerPid']),row['writerProcessCreation100ns']
        owner=_reported_writer_bucket(row['writerPid'],row['writerProcessCreation100ns'],identity)
        key=capture_volume_key(row,owner,20)
        capture_volume_add(groups,key,'input-capture.jsonl',number,offset,admission_line,row=row)
        offset+=len(admission_line)
    routes=['neptune-snapshot','neptune-no-snapshot','legion-snapshot','legion-no-snapshot','windows']
    motion_checks['selectorObservation']=len(groups)==5 and all(
        g['kind']=='hc-motion-runtime-admission' and g['reportedWriter']=='export-writer' and g['rows']==1
        and g['motionAdmissionRouteV1']==routes[i] and g['windowsPairState']==('proven' if i==4 else 'not-applicable')
        and g['triggerOwner']==('steam' if i<2 else 'ymcc')
        and g['first']['selectorContextV1']==dict(writerPid=int(identity[0]),writerProcessCreation100ns=identity[1],
            powerGeneration=2*i+1,sensorBindingGeneration=i)
        for i,g in enumerate(groups.values()))
    edge_dir=run/'controller-edges'
    edge_dir.mkdir()
    edge_result=subprocess.run([str(exe),'--neptune','controller-edges'],cwd=edge_dir,timeout=15,capture_output=True)
    (edge_dir/'resident-arguments.jsonl').write_bytes(edge_result.stdout)
    (edge_dir/'fixture.stderr').write_bytes(edge_result.stderr)
    edge_result.check_returncode()
    edges=[json.loads(line) for line in (edge_dir/'input-capture.jsonl').read_bytes().splitlines()]
    resident_args=[json.loads(line) for line in edge_result.stdout.splitlines()]
    motion_checks['controllerResidentAttempts']=len(edges)==2 and resident_args==[
        dict(connected=True,cacheChanged=True,row=dict(connectedMask=3,admittedMask=1,slots=[0,1],
            controllerReadAttemptV1=edges[0]['controllerEdgeV1']['readAttemptSequenceV1'])),
        dict(connected=False,cacheChanged=False,row=dict(reason='xinput-disconnect',
            controllerReadAttemptV1=edges[1]['controllerEdgeV1']['readAttemptSequenceV1']))]
    motion_checks['controllerEdges']=([r['kind'] for r in edges]==['controller-wake','controller-sleep'] and
        [r.get('controllerEdgeV1') for r in edges]==[
            dict(readAttemptSequenceV1=4294967296,rawMask=3,physicalMaskV1=3,previousAdmittedMask=0,admittedMask=1,live=True,cacheChanged=True),
            dict(readAttemptSequenceV1=4294967297,rawMask=2,physicalMaskV1=0,previousAdmittedMask=1,admittedMask=0,live=False,cacheChanged=False)]
        and edges[0]['slots']==[0,1] and 'slots' not in edges[1])
    pair_dir=run/'windows-pair'
    pair_dir.mkdir()
    subprocess.run([str(exe),'--neptune','windows-pair'],cwd=pair_dir,timeout=15,check=True)
    from ai_log_reader import _windows_pair_notice
    pair_rows=[json.loads(line) for line in (pair_dir/'input-capture.jsonl').read_bytes().splitlines()]
    motion_checks['windowsPairGate']=(
        [r.get('motionRuntimeEnabledV1') for r in pair_rows]==[False,True] and
        [_windows_pair_notice(r) for r in pair_rows]==[('motion-runtime-disabled','consistent'),
                                                       ('physical-input-not-live','consistent')])
    # Real Native queue snapshots and flushed members; only the export
    # envelope is synthetic. Never attach a later file to a pending snapshot.
    from verify_log_decision_summary import verify_neptune_streams
    sequence_dir=run/'sample-sequence-rotation'
    sequence_dir.mkdir()
    subprocess.run([str(exe),'--neptune','sample-sequence-rotation'],cwd=sequence_dir,timeout=15,check=True)
    previous=(sequence_dir/'input-capture.jsonl.prev').read_bytes()
    active=(sequence_dir/'input-capture.jsonl').read_bytes()
    first=json.loads(previous[5*1024**2:])
    sample_rows=[json.loads(line) for line in active.splitlines()]
    seq_op=dict(schema=1,id=f"{first['writerPid']}-30-1",writerPid=first['writerPid'],
        writerProcessCreation100ns=first['writerProcessCreation100ns'],ordinal='1',startedTickMs='30',
        scope='admitted-ordinary-log-export;diagnostic-correlation-only')
    seq_path=sequence_dir/'rotated.zip'
    with zipfile.ZipFile(seq_path,'x',compression=zipfile.ZIP_DEFLATED) as z:
        z.writestr('YeManCC-export-manifest.txt',f"processId={first['writerPid']}\nexportOperation={json.dumps(seq_op)}\n")
        z.writestr('input-capture.jsonl',active)
        z.writestr('input-capture.jsonl.prev',previous)
    from steamdeck_field_fixture import read_input as read_deck_input
    sequence_backlog={}
    with zipfile.ZipFile(seq_path) as z:
        read_deck_input(z,(first['writerPid'],first['writerProcessCreation100ns']),30,backlog=sequence_backlog)
    paths=sequence_backlog['controllerMotionCandidates']['processorEvidenceV1']['byPath']
    motion_checks['processorAxisRotation']=(
        paths['processed']['exactAxisStates']=={'matchedWithAxes':1,'noRetainedKey':1} and
        paths['reused']['exactAxisStates']=={'matchedWithAxes':1} and
        paths['reused']['exactReadClocks']=={'sameReadAndLogTick':1} and
        paths['reused']['first']['rawLineSha256']==hashlib.sha256(active.splitlines(keepends=True)[2]).hexdigest())
    seq_audit=audit_zip(seq_path,{'baseEvents':[]})
    seq_summary=verify_neptune_streams(dict(archives=[seq_audit],neptuneStreamReplayVersion=3),[seq_path])
    seq_view=seq_summary['controllerSamplesV1'][seq_audit['zipSha256']]
    seq_ref=seq_view['firstByOutcomeV1']['matchedWithAxes']['captureRowsV1'][0]
    motion_checks['controllerRotation']=(first['neptuneRevSeqV1']==[17,0] and first['neptuneCopiesV1']==16
        and len(sample_rows)==4 and sample_rows[1]['neptuneRevSeqV1']==[17,1]
        and [r['controllerMotion']['seqV1'] for r in sample_rows if r['kind']=='sample']==[0,1,4294967295]
        and seq_view['bySample']==dict(matchedWithAxes=2,noRetainedKey=1)
        and seq_ref['member']=='input-capture.jsonl.prev' and seq_ref['byteOffset']==5*1024**2
        and seq_ref['rawLineSha256']==hashlib.sha256(previous[5*1024**2:]).hexdigest())
    context_dir=run/'sample-context-rotation'
    context_dir.mkdir()
    subprocess.run([str(exe),'--neptune','sample-context-rotation'],cwd=context_dir,timeout=15,check=True)
    context_path=context_dir/'context.zip'
    active_name='input-capture.jsonl'
    old_name=active_name+'.prev'
    first_context=json.loads((context_dir/old_name).read_bytes()[5*1024**2:])
    ctx_pid=first_context['writerPid']
    ctx_op=dict(seq_op,id=f'{ctx_pid}-20000-1',writerPid=ctx_pid,
                writerProcessCreation100ns=first_context['writerProcessCreation100ns'],startedTickMs='20000')
    with zipfile.ZipFile(context_path,'x',compression=zipfile.ZIP_DEFLATED) as z:
        z.writestr('YeManCC-export-manifest.txt',f'processId={ctx_pid}\nexportOperation={json.dumps(ctx_op)}\n')
        for member in (active_name,old_name):
            z.write(context_dir/member,member)
    ctx_audit=audit_zip(context_path,{'baseEvents':[]})
    ctx_summary=verify_neptune_streams(dict(archives=[ctx_audit],neptuneStreamReplayVersion=3),[context_path])
    context=ctx_summary['sampleContextV1'][ctx_audit['zipSha256']]
    active_context=context['members'][active_name]
    context_ref=context['firstRefreshByStateV1'][active_name]['refreshRows']
    written=(context_dir/active_name).read_bytes().splitlines(keepends=True)
    motion_checks['contextRotation']=(first_context['deckContextRefreshV1'] is True
        and context['members'][old_name]['refreshRows']==1 and len(written)==128
        and active_context==dict(samples=128,testLaneConfigMissingPrefix=127,hcSelectorCandidateMissingPrefix=127,
            testLaneConfig=1,hcSelectorCandidate=1,refreshRows=1,refreshCadence=1)
        and context_ref['line']==128 and context_ref['byteOffset']==sum(map(len,written[:-1]))
        and context_ref['rawLineSha256']==hashlib.sha256(written[-1]).hexdigest())
    early=run/'context-early-drain'
    early.mkdir()
    subprocess.run([str(exe),'--neptune','context-early-drain'],cwd=early,timeout=15,check=True)
    early_lines=(early/active_name).read_bytes().splitlines(keepends=True)
    early_first=json.loads((early/old_name).read_bytes()[5*1024**2:])
    early_pid=early_first['writerPid']
    early_op=dict(ctx_op,writerPid=early_pid,id=f'{early_pid}-20000-1',
                  writerProcessCreation100ns=early_first['writerProcessCreation100ns'])
    early_zip=early/'early.zip'
    with zipfile.ZipFile(early_zip,'x',compression=zipfile.ZIP_DEFLATED) as z:
        z.writestr('YeManCC-export-manifest.txt',f'processId={early_pid}\nexportOperation={json.dumps(early_op)}\n')
        for member in (active_name,old_name):
            z.write(early/member,member)
    early_audit=audit_zip(early_zip,{'baseEvents':[]})
    early_result=verify_neptune_streams(dict(archives=[early_audit],neptuneStreamReplayVersion=3),[early_zip])
    early_context=early_result['sampleContextV1'][early_audit['zipSha256']]
    early_ref=early_context['firstRefreshByStateV1'][active_name]['refreshRows']
    motion_checks['validConfigAfterRotation']=all(
        view['configRowsV1'][active_name]==dict(absent=127,missingValidPrefix=prefix,withSelectorMatch=1)
        and view['firstConfigByStateV1'][active_name]['withSelectorMatch']==ref
        for view,prefix,ref in ((context,127,context_ref),(early_context,1,early_ref)))
    motion_checks['contextEarlyDrain']=(early_first['deckContextRefreshV1'] is True
        and len(early_lines)==128 and early_context['members'][active_name]==dict(
            samples=128,refreshRows=1,refreshRevision=1,testLaneConfig=1,hcSelectorCandidate=1,
            testLaneConfigMissingPrefix=1,hcSelectorCandidateMissingPrefix=1)
        and early_ref['line']==2 and early_ref['byteOffset']==len(early_lines[0])
        and early_ref['rawLineSha256']==hashlib.sha256(early_lines[1]).hexdigest()
        and [json.loads(l)['busTick'] for l in early_lines]==list(range(1,129)))
    evicted=run/'context-eviction'
    evicted.mkdir()
    subprocess.run([str(exe),'--neptune','context-eviction'],cwd=evicted,timeout=15,check=True)
    evicted_rows=[json.loads(line) for line in (evicted/active_name).read_bytes().splitlines()]
    before_context=json.loads((evicted/'before-drain.json').read_bytes())
    after_context=json.loads((evicted/'after-drain.json').read_bytes())
    later_context=json.loads((evicted/'later-drain.json').read_bytes())
    from ai_log_reader import capture_queue_progress
    history={}
    for ordinal,doc in enumerate((before_context,later_context),1):
        progress,updates=capture_queue_progress(doc,ordinal,(doc['writerPid'],doc['writerProcessCreation100ns']),history)
        history.update(updates)
    motion_checks['contextProgress']=(later_context['snapshotTickMs']>after_context['snapshotTickMs']
        and later_context['contextEvictionsV1']==after_context['contextEvictionsV1']
        and progress['contextEvictionsV1']['delta']==dict(drainedSlots=3,evictionsTakenByDrains=4))
    motion_checks['contextSnapshots']=(
        before_context['contextEvictionsV1']==dict(pendingSlots=3,drainedSlots=0)
        and before_context['evictionsSinceLastDrainOrReset']==3 and before_context['evictionsTakenByDrains']==0
        and after_context['contextEvictionsV1']==dict(pendingSlots=0,drainedSlots=3)
        and after_context['evictionsSinceLastDrainOrReset']==0 and after_context['evictionsTakenByDrains']==4)
    eviction_zip=evicted/'context-eviction.zip'
    eviction_pid=before_context['writerPid']
    eviction_op=dict(ctx_op,writerPid=eviction_pid,id=f'{eviction_pid}-20000-1',
                     writerProcessCreation100ns=before_context['writerProcessCreation100ns'])
    with zipfile.ZipFile(eviction_zip,'x') as z:
        z.writestr('YeManCC-export-manifest.txt',f'processId={eviction_pid}\nexportOperation={json.dumps(eviction_op)}\n')
        z.write(evicted/active_name,active_name)
    eviction_audit=audit_zip(eviction_zip,{'baseEvents':[]})
    eviction_view=verify_neptune_streams(dict(archives=[eviction_audit],neptuneStreamReplayVersion=3),[eviction_zip])
    context_break=eviction_view['sampleContextV1'][eviction_audit['zipSha256']]['configComparisonsV1'][active_name]
    first_drop=(evicted/active_name).read_bytes().splitlines(keepends=True)[0]
    after_drop=context_break['afterDropV1']
    restored=after_drop['examples'][0]
    motion_checks['contextAfterDrop']=(after_drop['notices']==after_drop['withLaterConfig']==1
        and after_drop['withoutConfigRows']==0 and restored['end']=='valid-config'
        and after_drop['withLaterRefresh']==1 and after_drop['withoutRefreshRows']==0
        and restored['refreshEnd']=='valid-refresh' and restored['refresh']==restored['config']
        and restored['refreshReason']=='revision' and after_drop['refreshReasonsV1']==dict(revision=1)
        and after_drop['windowStatesV1']==dict(validatedRefresh=1)
        and restored['configState']=='withSelectorMatch' and restored['config']['line']==258
        and restored['config']['rawLineSha256']==hashlib.sha256(
            (evicted/active_name).read_bytes().splitlines(keepends=True)[257]).hexdigest())
    motion_checks['contextDropBoundary']=(eviction_view['state']=='verified' and
        context_break['breaks']==dict(contextDropReported=1) and
        context_break['firstBreakV1']['contextDropReported']==dict(line=1,byteOffset=0,byteLength=len(first_drop),
            rawLineSha256=hashlib.sha256(first_drop).hexdigest()))
    motion_checks['deckRefreshWitness']=(
        context['firstRefreshByReasonV1'][active_name]=={'cadence':context_ref} and
        early_context['firstRefreshByReasonV1'][active_name]=={'revision':early_ref} and
        eviction_view['sampleContextV1'][eviction_audit['zipSha256']]['firstRefreshByReasonV1'][active_name]
            =={'revision':restored['refresh']})
    motion_checks['deckRefreshReason']=(first_context['deckRefreshReasonV1']=='cadence' and
        json.loads(written[-1])['deckRefreshReasonV1']=='cadence' and
        json.loads(early_lines[1])['deckRefreshReasonV1']=='revision' and
        [r['deckRefreshReasonV1'] for r in evicted_rows if 'deckRefreshReasonV1' in r]==['revision'])
    motion_checks['contextEviction']=(
        [r.get('firstDeckSampleDropV1') for r in evicted_rows if r['kind']=='sample-queue-drop']
            ==[[5000,9007199254740993],None] and
        [(r['dropped'],r['contextSlotsDroppedV1'],r['evictionBatchV1']) for r in evicted_rows
         if r['kind']=='sample-queue-drop']==[(3,3,1),(1,0,2)]
        and [r['busTick'] for r in evicted_rows if r.get('deckContextRefreshV1') is True]==[1]
        and [r['busTick'] for r in evicted_rows if r['kind']=='sample']==list(range(1,129)))
    windows = run/'repeat-window'
    windows.mkdir()
    subprocess.run([str(exe),'--neptune','repeat-window'],cwd=windows,timeout=15,check=True)
    bundles, audits = [], []
    for ordinal, entry in enumerate(json.loads((windows/'windows.json').read_bytes()),1):
        snap = entry['queue']
        pid, tick = snap['writerPid'],entry['start']
        op = dict(schema=1,writerPid=pid,writerProcessCreation100ns=snap['writerProcessCreation100ns'],
                  ordinal=str(ordinal),startedTickMs=str(tick),id=f'{pid}-{tick}-{ordinal}',
                  scope='admitted-ordinary-log-export;diagnostic-correlation-only')
        path = windows/f'window-{ordinal}.zip'
        with zipfile.ZipFile(path,'x') as z:
            z.writestr('YeManCC-export-manifest.txt',f'processId={pid}\nexportOperation={json.dumps(op)}\n')
            z.writestr('log-export-availability.json',json.dumps(dict(exportOperation=op,detailEnabled=True,gyroDetailEnabled=True,inputCaptureQueueEvidence=snap)))
            if ordinal >= 3:
                member = {3:'first.jsonl',7:'mixed.jsonl'}.get(ordinal,'last.jsonl')
                z.write(windows/member,'input-capture.jsonl')
        bundles.append(path)
        audits.append(audit_zip(path,{'baseEvents':[]}))
    replay = verify_neptune_streams(dict(archives=audits,neptuneStreamReplayVersion=3),bundles[::-1])
    (windows/'replay.json').write_text(json.dumps(replay,indent=2),encoding='utf-8')
    all_views = replay.get('queueWindowsV1',[])
    views = all_views[:4]
    origins = [v['progress']['neptunePackingV1'].get('foldOriginsV1') for v in all_views]
    intervals=[v['progress'].get('neptuneDrainIntervalV1') for v in all_views]
    motion_checks['drainIntervals']=(
        len(intervals)==7 and intervals[0] is None
        and all(v and v['comparison']=='later' and v['previousOrdinal']==i for i,v in enumerate(intervals[1:],1))
        and [v['offers'] for v in intervals[1:]]==[0,1,7,0,0,3]
        and [v['tails'] for v in intervals[1:]]==[0,1,1,0,0,1])
    mixed_rows = [json.loads(line) for line in (windows/'mixed.jsonl').read_bytes().splitlines()]
    motion_checks['mixedOrigins'] = (
        origins == [None,dict(priorTailMin=9,priorTailMax=9,newSlotsMin=0,newSlotsMax=0),
                    dict(priorTailMin=0,priorTailMax=0,newSlotsMin=0,newSlotsMax=0),
                    dict(priorTailMin=0,priorTailMax=0,newSlotsMin=6,newSlotsMax=6),
                    dict(priorTailMin=0,priorTailMax=0,newSlotsMin=6,newSlotsMax=6),
                    dict(priorTailMin=1,priorTailMax=9,newSlotsMin=9,newSlotsMax=17),
                    dict(priorTailMin=0,priorTailMax=0,newSlotsMin=0,newSlotsMax=0)] and
        [(v['snapshot']['queuedRows'],v['snapshot']['neptuneTailCopiesV1'],
          v['snapshot']['rowsTakenByDrains']) for v in all_views[4:]]==[(1,7,3),(3,3,3),(0,0,6)] and
        len(mixed_rows)==6 and [(r['neptuneRevSeqV1'][1],r['neptuneCopiesV1'])
                                  for r in mixed_rows[3:]]==[(0,11),(1,13),(2,3)])
    motion_checks['liveTailWindow'] = (replay['state']=='verified' and
        [v['snapshot']['queuedRows'] for v in views]==[1,1,0,0] and
        [v['progress']['neptunePackingV1']['delta'] for v in views]==[
            None,dict(queuedSlots=0,foldedOffers=9),dict(queuedSlots=1,foldedOffers=0),
            dict(queuedSlots=1,foldedOffers=6)] and
        [v['snapshot']['rowsTakenByDrains'] for v in views]==[0,0,2,3])
    motion_checks['retainedPackedWindow'] = (
        all('neptuneReportLinksV1' not in ar['commonEvidence'] for ar in audits[:2]) and
        [(ar['commonEvidence']['neptuneReportLinksV1']['captureKeys'],
          ar['commonEvidence']['neptuneExportTimingV1']['captureRows']['before'],
          ar['commonEvidence']['neptuneExportTimingV1']['captureOffers']['before'])
         for ar in audits[2:]]==[(1,2,17),(1,3,24),(1,3,24),(1,3,24),(3,6,51)])
    concurrent = run/'repeat-concurrent'
    concurrent.mkdir()
    subprocess.run([str(exe), '--neptune', 'repeat-concurrent'], cwd=concurrent, timeout=15, check=True)
    rows = [json.loads(line) for line in (concurrent/'input-capture.jsonl').read_bytes().splitlines()]
    final = json.loads((concurrent/'after.json').read_bytes())
    motion_checks['detachedRun'] = ([row.get('neptuneCopiesV1') for row in rows[:2]] == [7,7]
        and all(row.get('rawGeneration')==2 and row.get('t')==100 for row in rows[:2]))
    streams = {3:[],4:[]}
    for row in rows[2:]:
        copies = row.get('neptuneCopiesV1',1)
        if type(copies) is not int or not 1 <= copies <= 16:
            raise ValueError('invalid concurrent multiplicity')
        streams[row['rawGeneration']].extend([(row['t'],row['neptuneRevSeqV1'])]*copies)
    expected = [(101+round_id,[22,(i//12-1) % (1<<32)]) for round_id in range(32) for i in range(96)]
    motion_checks['concurrentRuns'] = (all(stream==expected for stream in streams.values())
        and not final['activeDrainBatches'] and not final['queuedRows'] and not final['pendingSignal']
        and final['evictionsTakenByDrains']==0 and final['rowsTakenByDrains']==len(rows))
    overflow = run/'repeat-overflow'
    overflow.mkdir()
    subprocess.run([str(exe), '--neptune', 'repeat-overflow'], cwd=overflow, timeout=15, check=True)
    notices = [row for row in map(json.loads, (overflow/'input-capture.jsonl').read_bytes().splitlines())
               if row['kind']=='sample-queue-drop']
    snapshots = [json.loads((overflow/name).read_bytes()) for name in ('before.json','next.json')]
    later_overflow=json.loads((overflow/'later.json').read_bytes())
    fold_history={}
    fold_windows=[]
    for ordinal,doc in enumerate((*snapshots,later_overflow),1):
        observation,updates=capture_queue_progress(doc,ordinal,(doc['writerPid'],doc['writerProcessCreation100ns']),fold_history)
        fold_history.update(updates)
        fold_windows.append(observation)
    (overflow/'fold-progress.json').write_text(json.dumps(fold_windows,indent=2),encoding='utf-8')
    accepted_folds=[w['neptuneEvictedFoldsV1'] for w in fold_windows if w['comparison']=='later']
    motion_checks['foldTransfer']=(later_overflow['snapshotTickMs']>snapshots[1]['snapshotTickMs']
        and bool(accepted_folds) and all(w['comparison']=='later' and w['newlyEvictedFolds']==0 for w in accepted_folds)
        and accepted_folds[0]['pendingBefore']==17 and accepted_folds[0]['pendingAfter']==0
        and sum(w['delta']['drained'] for w in accepted_folds)==17)
    startup=json.loads((overflow/'startup-queue.json').read_bytes())
    pre,post=startup['before'],startup['after']
    from ai_log_reader import capture_drain_problems
    reset_history={}
    reset_windows=[]
    for ordinal,doc in enumerate((pre,post,startup['later']),1):
        observation,updates=capture_queue_progress(doc,ordinal,(doc['writerPid'],doc['writerProcessCreation100ns']),reset_history)
        reset_history.update(updates)
        reset_windows.append(observation)
    (overflow/'startup-progress.json').write_text(json.dumps(reset_windows,indent=2),encoding='utf-8')
    advances=[w for w in reset_windows if w['comparison']=='later']
    motion_checks['startupInterval'] = (
        startup['later']['snapshotTickMs']>post['snapshotTickMs'] and bool(advances)
        and all(w['queueStartupResetV1']['comparison']=='later'
                and w['neptuneEvictedFoldsV1']['newlyEvictedFolds']==0 for w in advances)
        and advances[0]['queueStartupResetV1']['delta']==post['queueStartupResetV1']
        and sum(w['neptuneEvictedFoldsV1']['delta']['startupReset'] for w in advances)==15)
    motion_checks['startupQueue'] = (
        not capture_drain_problems(pre) and not capture_drain_problems(post)
        and pre['queuedRows']==256 and pre['evictionsSinceLastDrainOrReset']==2
        and pre['contextEvictionsV1']['pendingSlots']==1 and pre['neptuneExtraCopiesDroppedV1']==15
        and not any(pre['queueStartupResetV1'].values())
        and post['queueStartupResetV1']==dict(resets=1,queuedRowsRemoved=256,queuedEvictionsRemoved=2,contextSlotsRemoved=1)
        and post['queuedRows']==post['neptuneExtraCopiesDroppedV1']==post['evictionsSinceLastDrainOrReset']==0
        and post['neptuneEvictedFoldsV1']==dict(drained=17,cleared=0,startupReset=15)
        and all(pre[k]==post[k] for k in ('queueClearV1','drainBatchesStarted','evictionsTakenByDrains')))
    motion_checks['evictionSources'] = (
        [v['neptuneSlotsEvictedV1'] for v in (*snapshots,later_overflow,pre,post)]==[2,2,2,3,3]
        and fold_windows[0]['slotBalanceV1']['evictionSourcesV1']['totals']==dict(
            neptuneSlots=2,otherSlots=0,neptuneExtraOffers=17)
        and fold_windows[-1]['slotBalanceV1']['evictionSourcesV1']['totals']==dict(
            neptuneSlots=2,otherSlots=1,neptuneExtraOffers=17)
        and advances[0]['slotBalanceV1']['evictionSourcesV1']['delta']==dict(
            neptuneSlots=0,otherSlots=0,neptuneExtraOffers=0))
    fault=json.loads((overflow/'notice-failure.json').read_bytes())
    notice_result,_=capture_queue_progress(fault,1,(fault['writerPid'],fault['writerProcessCreation100ns']),{})
    motion_checks['noticeFailures']=(
        fault['evictionNoticeFailuresV1']['no-path']==sum(fault['evictionNoticeFailuresV1'].values())==1
        and fault['drainFailuresV1']['no-path']==256 and notice_result['noticeOutcomeV1']['failed']==1
        and notice_result['noticeOutcomeV1']['returnedWithoutError']==2
        and notice_result['drainOutcomeV1']['totals']['appendFailures']==256)
    motion_checks['packedOverflow'] = (
        [(row['dropped'],row['neptuneSlotsDroppedV1'],row.get('neptuneExtraCopiesDroppedV1'))
         for row in notices]==[(2,2,17),(1,0,0)]
        and [(row['evictionsSinceLastDrainOrReset'],row.get('neptuneExtraCopiesDroppedV1'))
             for row in snapshots]==[(2,17),(1,0)]
        and [row.get('neptuneEvictedFoldsV1') for row in snapshots]==[
            dict(drained=0,cleared=0,startupReset=0),dict(drained=17,cleared=0,startupReset=0)])
    def verify_drain_boundary(interval):
        boundary=run/f'drain-{interval}'
        boundary.mkdir()
        subprocess.run([str(exe),'--neptune',boundary.name],cwd=boundary,timeout=15,check=True)
        raw=(boundary/'input-capture.jsonl').read_bytes().splitlines(keepends=True)
        queue=json.loads((boundary/'boundary.json').read_bytes())
        width=min(interval,16)
        expected=[min(width,109-i) for i in range(0,109,width)]
        return (
            [json.loads(r).get('neptuneCopiesV1',1) for r in raw]==expected
            and len(set(raw[:109//width]))==1
            and all(json.loads(r)['neptuneRevSeqV1']==[22,7] for r in raw)
            and queue['neptunePackingV1']==dict(queuedSlots=len(expected),foldedOffers=109-len(expected))
            and queue.get('neptuneDrainTailsV1')==[sum(1 for i in range(0,109,interval)
                if ((min(interval,109-i)-1)%16)+1==copies) for copies in range(1,17)]
            and queue['drainBatchesStarted']==(109+interval-1)//interval and queue['queuedRows']==0
            and queue['evictionsTakenByDrains']==0 and not any(queue['drainFailuresV1'].values()))
    for interval in (1,2,16,109):
        motion_checks[f'drain{interval}']=verify_drain_boundary(interval)
    burst=run/'repeat-burst'
    burst.mkdir()
    subprocess.run([str(exe),'--neptune','repeat-burst'],cwd=burst,timeout=15,check=True)
    burst_rows=list(map(json.loads,(burst/'input-capture.jsonl').read_bytes().splitlines()))
    burst_queue=json.loads((burst/'burst.json').read_bytes())
    # Verify the exact split at both drains, not just the total offers.
    expected_burst=[(age,min(16,count-i)) for age,count in
                    ((0,116),(15,250),(15,255),(31,1),(31,277),(46,1)) for i in range(0,count,16)]
    motion_checks['burstPacking']=(
        [(r['sampleAgeMs'],r.get('neptuneCopiesV1',1)) for r in burst_rows]==expected_burst
        and all(r['kind']=='controller-family-imu' and r['neptuneRevSeqV1']==[22,0]
                and r['t']==100+r['sampleAgeMs'] and r['capturedAt']==100
                and json.dumps(r['dps']['y'])=='-0.0' for r in burst_rows)
        and burst_queue['neptunePackingV1']==dict(queuedSlots=60,foldedOffers=840)
        and burst_queue['evictionsTakenByDrains']==0 and burst_queue['queuedRows']==0
        and burst_queue['drainBatchesStarted']==3 and not any(burst_queue['drainFailuresV1'].values()))
    repeated = run/'repeat'
    repeated.mkdir()
    subprocess.run([str(exe), '--neptune', 'repeat'], cwd=repeated, timeout=15, check=True)
    packed = [json.loads(line) for line in (repeated/'input-capture.jsonl').read_bytes().splitlines()]
    deck_rows = [row for row in packed if row.get('family')=='neptune-hid']
    motion_checks['repeatTiming'] = (sum(row.get('neptuneCopiesV1', 1) for row in deck_rows)==42
        and all(0 <= row['sampleAgeMs'] <= row['t'] - row['capturedAt'] for row in deck_rows))
    motion_checks['repeat'] = ([row.get('neptuneCopiesV1', 1) for row in packed] == [16, 16] + [1]*13
        and packed[10]['kind']=='controller-motion-owner' and packed[11]==packed[12]
        and packed[13]==packed[14] and packed[14]['family']=='legion-controller')
    gate_dir=run/'gate-cycle'
    gate_dir.mkdir()
    subprocess.run([str(exe),'--neptune','gate-cycle'],cwd=gate_dir,timeout=15,check=True)
    gates=json.loads((gate_dir/'gate-cycle.json').read_bytes())
    # Real close/replace/reopen files and Native IO receipt. Only the outer
    # export operation is a fixture; no periodic status member is supplied.
    from route_log_field_returns import intake_receipt
    actual_io=json.loads((gate_dir/'detail-physical.json').read_bytes())
    actual_pid=actual_io['writerPid']
    cut=str(actual_io['snapshotTickMs'])
    actual_op=dict(schema=1,id=f'{actual_pid}-{cut}-1',writerPid=actual_pid,
        writerProcessCreation100ns=actual_io['writerProcessCreation100ns'],startedTickMs=cut,ordinal='1',
        scope='admitted-ordinary-log-export;diagnostic-correlation-only')
    physical_zip=run/'detail-physical.zip'
    with zipfile.ZipFile(physical_zip,'w') as archive:
        archive.writestr('YeManCC-export-manifest.txt',f'processId={actual_pid}\nexportOperation={json.dumps(actual_op)}\n')
        archive.writestr('log-export-availability.json',json.dumps(dict(exportOperation=actual_op,
            inputCaptureLogFailureEvidence=actual_io)))
        for suffix in ('','.prev'):
            archive.write(gate_dir/('detail-physical.jsonl'+suffix),'input-capture.jsonl'+suffix)
    physical_capture=intake_receipt(physical_zip,capture_volume=True)['captureVolumeIntakeV1']
    physical_view=physical_capture['rotationCarriersV1']
    active_marker=physical_capture['unrotatedCarriersV1']['byOrdinal']['47']
    motion_checks['unrotatedCarrierJoin']=(active_marker['state']=='retained'
        and active_marker['first']['member']=='input-capture.jsonl' and active_marker['laterReplacements']=='none')
    keys=physical_view['byOrdinal']
    motion_checks['rotationCarrierJoin']=(physical_view['counts']=={'no-retained-key':1,'retained':1}
        and keys['45']['state']=='no-retained-key' and keys['45']['laterReplacements']=='at-least-two'
        and keys['46']['state']=='retained' and keys['46']['laterReplacements']=='one'
        and keys['46']['first']['member']=='input-capture.jsonl.prev' and '47' not in keys)
    decisions=json.loads((gate_dir/'detail-decisions.json').read_bytes())
    motion_checks['detailDecision']=('gyroDetailDecisionV1' not in gates[0] and
        [q.get('gyroDetailDecisionV1') for q in decisions]==[[1,'build'],[2,'window-closed'],[3,'gate-off']] and
        all(q['gyroStatusDueV1']==i for i,q in enumerate(decisions,1)) and
        all(q['gyroDetailDecisionV1']==[2,'window-closed'] for q in gates[1:]))
    steps=json.loads((gate_dir/'detail-queued.json').read_bytes())
    motion_checks['detailQueued']=(
        [q.get('gyroLastDetailQueuedV1') for q in steps]==[None,4,4,4,4,4] and
        [q['gyroDetailDecisionV1'] for q in steps]==[[4,'build']]*2+[[5,'window-closed']]*4 and
        [q['queuedRows']-steps[0]['queuedRows'] for q in steps]==[0,1,1,1,1,2] and
        all('gyroLastDetailQueuedV1' not in q for q in decisions))
    retained=list(map(json.loads,(gate_dir/'detail-retained.jsonl').read_bytes().splitlines()))
    drained=json.loads((gate_dir/'detail-drained.json').read_bytes())
    motion_checks['detailRetained']=([r.get('detailAdmissionV1') for r in retained]==[4,None] and
        'detailAdmissionV1' not in retained[1] and drained['gyroLastDetailQueuedV1']==4 and
        drained['queuedRows']==0 and drained['rowsTakenByDrains']==steps[0]['rowsTakenByDrains']+2 and
        all(r['writerPid']==drained['writerPid'] and r['writerProcessCreation100ns']==drained['writerProcessCreation100ns']
            for r in retained))
    attempts=json.loads((gate_dir/'detail-append.json').read_bytes())
    motion_checks['detailAppend']=(
        json.loads((gate_dir/'detail-progress.json').read_bytes())==[
            [4,True,'accepted'],[5,False,'unobserved'],[6,True,'no-path'],
            [7,True,'stream-open-or-tail'],[8,True,'accepted'],[7,False,'unobserved']] and
        all('gyroDetailAppendV1' not in q for q in steps) and
        drained.get('gyroDetailAppendV1')==[4,'accepted'] and
        [q.get('gyroDetailAppendV1') for q in attempts]==[[6,'no-path'],[7,'stream-open-or-tail'],[8,'accepted']] and
        [q['gyroLastDetailQueuedV1'] for q in attempts]==[6,7,8] and
        attempts[-1]['drainFailuresV1']['no-path']==1 and
        attempts[-1]['drainFailuresV1']['stream-open-or-tail']==1 and
        json.loads((gate_dir/'recovered-detail.jsonl').read_bytes())['detailAdmissionV1']==8)
    begin,end=json.loads((gate_dir/'virtual-clock.json').read_bytes())
    periodic=[json.loads(line) for line in (gate_dir/'virtual-gamepad-samples.log').read_bytes().splitlines()]
    urgent=json.loads((gate_dir/'virtual-gamepad.log').read_bytes())
    motion_checks['virtualClock']=(
        [r['event'] for r in periodic]==['input-capture-tick-cost','input-capture-ui-cost',
                                       'system-xinput-heartbeat','input-idle-window']
        and all(type(r['domainEncodeTickV1']) is int and begin<=r['domainEncodeTickV1']<=end for r in periodic[:3])
        and [r.get('busWindowV1') for r in periodic]==[9007199254740993,9007199254740993,None,None]
        and [r.get('windowMs') for r in periodic[:2]]==[1007,1007]
        and periodic[-1]['windowEndTick']==begin and 'domainEncodeTickV1' not in periodic[-1]
        and urgent['ok'] is False and 'domainEncodeTickV1' not in urgent)
    gate_capture=[json.loads(line) for line in (gate_dir/'input-capture.jsonl').read_bytes().splitlines()]
    samples=json.loads((gate_dir/'controller-samples.json').read_bytes())
    motion_checks['deckBusPower']=(len(samples)==6 and
        [s.get('controllerMotion',{}).get('busPowerV1') for s in samples]==
        [9007199254740993]*3+[None,9007199254740993,None] and
        all(s['controllerMotion']['powerGeneration']==1 for s in samples[:3]) and
        'powerGeneration' not in samples[4]['controllerMotion'])
    gate_status=[json.loads(line) for line in (gate_dir/'gyro-motion-samples.log').read_bytes().splitlines()]
    motion_checks['detailDecision'] &= ([row.get('priorDetailDecisionV1') for row in gate_status]==
        [None,[1,'build']] and 'priorDetailDecisionV1' not in gate_status[0] and
        'priorDetailProgressV1' not in gate_status[0] and
        gate_status[1].get('priorDetailProgressV1')==[1,False,'unobserved'])
    gap_dir=run/'gate-divergence'
    gap_dir.mkdir()
    subprocess.run([str(exe),'--neptune','gate-divergence'],cwd=gap_dir,timeout=15,check=True)
    gap=json.loads((gap_dir/'gate-cycle.json').read_bytes())
    motion_checks['sensorOffDomainOn']=(
        [q['sensorDetailEnabledV1'] for q in gap]==[False,True,False] and
        [q['neptunePackingV1']['queuedSlots'] for q in gap]==[0,5,5] and
        [q['queuedRows'] for q in gap]==[0,5,0] and
        [json.loads(line)['neptuneReceiptV1']['sequence'] for line in
         (gap_dir/'gyro-motion-samples.log').read_bytes().splitlines()]==[1000,1004] and
        [json.loads(line)['neptuneRevSeqV1'][1] for line in
         (gap_dir/'input-capture.jsonl').read_bytes().splitlines()]==list(range(1000,1005)))
    off_dir=run/'gyro-domain-off'
    off_dir.mkdir()
    subprocess.run([str(exe),'--neptune','gyro-domain-off'],cwd=off_dir,timeout=15,check=True)
    off=json.loads((off_dir/'gate-cycle.json').read_bytes())
    motion_checks['gyroDomainOff']=([q['gyroStatusDueV1'] for q in off]==[0,2,2] and
        [q['sensorDetailEnabledV1'] for q in off]==[False,True,False] and
        not (off_dir/'gyro-motion-samples.log').exists() and not (off_dir/'gyro-motion.log').exists())
    motion_checks['gyroGateOffOrdinal']=(
        [q['gyroLastGateOffOrdinalV1'] for q in off]==[0,2,2] and
        all(q['gyroLastGateOffOrdinalV1']==0 for q in gates+gap))
    def due_windows(series):
        history={}
        windows=[]
        for ordinal,snapshot in enumerate(series,1):
            writer=(snapshot['writerPid'],snapshot['writerProcessCreation100ns'])
            observed,updates=capture_queue_progress(snapshot,ordinal,writer,history)
            history.update(updates)
            windows.append(observed.get('gyroStatusDueV1',{}))
        return windows
    due_results={name:due_windows(series) for name,series in
                 (('cycle',gates),('divergence',gap),('gyroOff',off))}
    (run/'gyro-due-progress.json').write_text(json.dumps(due_results,indent=2),encoding='utf8')
    motion_checks['gyroDueProgress']=all(series[0].get('comparison')=='initial' and
        [v.get('previousOrdinal') for v in series[1:]]==[1,2] and
        [v.get('delta') for v in series[1:]]==[dict(admissions=2),dict(admissions=0)]
        for series in due_results.values())
    motion_checks['gyroStatusDue']=all([q['gyroStatusDueV1'] for q in series]==[0,2,2]
                                         for series in (gap,gates))
    motion_checks['gyroStatusAdmission']=all(
        [r['gyroStatusAdmissionV1'] for r in rows]==[1,2] and
        all(type(r['gyroStatusAdmissionV1']) is int for r in rows)
        for rows in (gate_status,[json.loads(line) for line in
                                 (gap_dir/'gyro-motion-samples.log').read_bytes().splitlines()]))
    from steamdeck_field_fixture import neptune_receipt_join, NeptuneImuFootprint
    import zipfile as admission_zip
    for case,folder,series in (('cycle',gate_dir,gates),('divergence',gap_dir,gap)):
        payload=folder/'gyro-motion-samples.log'
        admission_writer=(series[1]['writerPid'],series[1]['writerProcessCreation100ns'])
        with admission_zip.ZipFile(run/('gyro-status-'+case+'.zip'),'x') as archive:
            archive.write(payload,payload.name)
            last=json.loads(payload.read_bytes().splitlines()[-1])['sampleTickMs']
            view=neptune_receipt_join(archive,admission_writer,last,NeptuneImuFootprint())['gyroStatusAdmissionsV1']
        motion_checks['gyroAdmission-'+case]=(view['state']=='observed' and view['interiorMissing']==0 and
            view['uniqueThroughStart']==2 and view['first']['ordinal']==1 and
            view['last']['ordinal']==series[1]['gyroStatusDueV1']==2)
    from ai_log_reader import neptune_not_ready_axes,neptune_axis_bytes,compare_neptune_input
    def check_status_input(statuses,captures):
        if len(statuses)!=2 or not captures:
            return False
        first,last=statuses
        receipt=first['neptuneReceiptV1']
        captured=captures[0]
        return (first['processorReady'] is False and last['processorReady'] is True
                and first['neptuneProcessorPathV1']=='empty-result' and last['neptuneProcessorPathV1']=='processed'
                and first['neptunePairGateV1']=='no-processor-result' and last['neptunePairGateV1']=='admitted'
                and 'notReadyAxesV1' not in last['neptuneReceiptV1']
                and all(first[k]==captured[k] for k in ('writerPid','writerProcessCreation100ns'))
                and all(receipt[k]==captured[k] for k in ('powerGeneration','rawGeneration'))
                and receipt['capturedTickMs']==captured['capturedAt']
                and [receipt['revision'],receipt['sequence']]==captured['neptuneRevSeqV1']
                and compare_neptune_input(neptune_not_ready_axes(receipt),neptune_axis_bytes(captured))=='same')
    motion_checks['statusInput']=check_status_input(gate_status,gate_capture) and check_status_input(
        list(map(json.loads,(gap_dir/'gyro-motion-samples.log').read_bytes().splitlines())),
        list(map(json.loads,(gap_dir/'input-capture.jsonl').read_bytes().splitlines())))
    for label,folder,control in (('cycle',gate_dir,None),('divergence',gap_dir,None),
                                 ('axis',gate_dir,'axis'),('generation',gate_dir,'generation')):
        motion_checks['inputReadback-'+label]=check_neptune_writer_readback(
            folder,run/('status-input-'+label+'.zip'),control=control)
    motion_checks['gateCycle']=(
        [q['sensorDetailEnabledV1'] for q in gates]==[False,True,False] and
        [q['neptunePackingV1']['queuedSlots'] for q in gates]==[0,5,5] and
        [q['queuedRows'] for q in gates]==[0,5,0] and
        [r['neptuneRevSeqV1'][1] for r in gate_capture]==list(range(1000,1005)) and
        [r['neptuneReceiptV1']['sequence'] for r in gate_status]==[1000,1004])
    for case, count in (('normal', 5), ('overflow', 257), ('mixed', 256), ('pending', 5)):
        folder = run / case
        folder.mkdir()
        output = subprocess.run([str(exe), '--neptune', case], cwd=folder,
                                capture_output=True, timeout=15, check=True)
        owner = json.loads(output.stdout)
        queue_snapshot = json.loads((folder/'queue.json').read_bytes())
        motion_checks[case+'-gate']=queue_snapshot.get('sensorDetailEnabledV1') is True
        motion_checks['evictionSources'] &= queue_snapshot['neptuneSlotsEvictedV1']==int(case=='overflow')
        operation = dict(owner, schema=1, id=f"{owner['writerPid']}-1000-1", ordinal='1', startedTickMs='1000',
                         scope='admitted-ordinary-log-export;diagnostic-correlation-only')
        with zipfile.ZipFile(folder/'motion.zip', 'x') as bundle:
            bundle.writestr('log-export-availability.json',json.dumps(dict(exportOperation=operation,
                inputCaptureQueueEvidence=queue_snapshot)))
            bundle.writestr('YeManCC-export-manifest.txt', f"processId={owner['writerPid']}\nexportOperation={json.dumps(operation)}\n")
            bundle.write(folder/'capture-boundary.log','input-capture.jsonl')
            bundle.write(folder/'status-boundary.log','gyro-motion-samples.log')
            bundle.write(folder/'controller-motion-evidence.json','controller-motion-evidence.json')
        audit = audit_zip(folder/'motion.zip', {'baseEvents': []})
        snapshot = audit['commonEvidence']['neptuneMotionSnapshotV1']
        motion_checks[case+'-snapshot'] = (snapshot['state']=='reported' and
            snapshot['operationBindingV1']=='reported-operation-matched' and
            snapshot['reportsWithMotion']==count and snapshot['sampleCurrent'] and
            snapshot['captureEpoch']==22 and snapshot['lastNonzeroRelationV1']=='same-revision')
        links = audit['commonEvidence']['neptuneReportLinksV1']
        detail = [json.loads(line) for line in (folder/'input-capture.jsonl').read_bytes().splitlines()]
        notices = [r['dropped'] for r in detail if r['kind']=='sample-queue-drop']
        sequences = [r['neptuneRevSeqV1'] for r in detail if r['kind']=='controller-family-imu']
        if case == 'pending':
            observed = links['captureQueueSnapshotV1']
            evidence = next(f['gyroNeptuneEvidenceV1'] for f in audit['files'] if f['file']=='gyro-motion-samples.log')
            labels = evidence['byWriter']['export-writer']['selectionByConditionV1']
            status_rows=list(map(json.loads,(folder/'status-boundary.log').read_bytes().splitlines()))
            omitted=[json.loads(line)['controllerMotion'] for line in (folder/'missing-selections.jsonl').read_bytes().splitlines()]
            from ai_log_reader import NEPTUNE_NO_SNAPSHOT_REASONS
            motion_checks['deckSampleProcessorPath']=(
                [s['controllerMotion'].get('processorV1') for s in samples[:3]]==['processed','reused','processed']
                and all('processorV1' not in s.get('controllerMotion',{}) for s in samples[3:])
                and all('processorV1' not in m for m in omitted))
            report_tick,=(r['neptuneMissingBusV1'][0] for r in status_rows
                          if r.get('neptuneSelectionV1')=='submission-check-rejected')
            expected_guard=('report-future' if report_tick<123 else
                            'report-expired' if report_tick-123>50 else 'report-unpublished')
            motion_checks['missingSelection']=(tuple(m['missingSelectionV1'] for m in omitted)==NEPTUNE_NO_SNAPSHOT_REASONS
                and [m['missingSelectionV1'] for m in omitted]==[r['neptuneSelectionV1'] for r in status_rows if not r['neptuneSampleCurrent']]
                and all(m['sampleObserved'] is False and 'seqV1' not in m for m in omitted)
                and [m.get('submissionGuardV1') for m in omitted]==[None]*6+[expected_guard]
                and [r.get('neptuneSubmissionGuardV1') for r in status_rows if not r['neptuneSampleCurrent']]==[None]*6+[expected_guard]
                and all('neptuneSubmissionGuardV1' not in r for r in status_rows if r['neptuneSampleCurrent'])
                and all('submissionGuardV1' not in s.get('controllerMotion',{}) for s in samples)
                and omitted[-1]['submissionClockV1']==[123,50]
                and omitted[-1]['rejectedReportV1']==[1,8,22,4294967295]
                and all('rejectedReportV1' not in m for m in omitted[:-1])
                and all('rejectedReportV1' not in s.get('controllerMotion',{}) for s in samples)
                and all('submissionClockV1' not in m for m in omitted[:-1])
                and all('submissionClockV1' not in s.get('controllerMotion',{}) for s in samples)
                and all('missingSelectionV1' not in s['controllerMotion'] for s in samples[:4])
                and samples[4]['controllerMotion']['missingSelectionV1']=='frame-unavailable')
            motion_checks['zeroReadClockOnly']=(sum('neptuneZeroClockV1' in r for r in status_rows)==1 and
                all((type(r.get('neptuneZeroClockV1')) is int and r['neptuneZeroClockV1']==1)
                    if 'neptuneZeroTailV1' in r else 'neptuneZeroClockV1' not in r for r in status_rows)
                and all('neptuneZeroClockV1' not in m for m in omitted))
            motion_checks['zeroTailOnly']=([r.get('neptuneZeroBatchV1') for r in status_rows]==[
                'earlier-motion-invalid' if r['neptuneSelectionV1']=='motion-unobserved' else None for r in status_rows] and
                sum('neptuneZeroTailV1' in r for r in status_rows)==1 and
                all((r.get('neptuneZeroTailV1')==[8,22,0,r['neptuneMissingBusV1'][0]]
                     if r['neptuneSelectionV1']=='motion-unobserved' else 'neptuneZeroTailV1' not in r)
                    for r in status_rows) and all('neptuneZeroTailV1' not in m for m in omitted))
            motion_checks['gyroBusPower']=(len(status_rows)==9 and
                all(r.get('gyroBusPowerV1')==2**53+1 if r['neptuneSampleCurrent'] else
                    'gyroBusPowerV1' not in r for r in status_rows))
            motion_checks['periodicPower']=(len(status_rows)==9 and len(omitted)==7 and
                all('neptuneBusPowerV1' not in r for r in status_rows if r['neptuneSampleCurrent']) and
                [r.get('neptuneBusPowerV1') for r in status_rows if not r['neptuneSampleCurrent']]==
                [m.get('busPowerV1') for m in omitted]==[2**53+1]*7)
            selected_frames=[r['neptuneReceiptV1'].get('detailFrameV1') for r in status_rows if r['neptuneSampleCurrent']]
            motion_checks['detailElapsed']=(len(status_rows)==9 and
                [f[1:] if isinstance(f,list) else None for f in selected_frames]==
                    [[2**53,True,None],[2**53+7,True,99]] and
                all(0<r['neptuneReceiptV1']['detailFrameV1'][0]<=r['sampleTickMs']
                    for r in status_rows if r['neptuneSampleCurrent']) and
                all('neptuneDetailElapsedMsV1' not in r for r in status_rows if r['neptuneSampleCurrent']) and
                [r['neptuneDetailElapsedMsV1'] for r in status_rows if not r['neptuneSampleCurrent']]==
                [None,49,50,51,0,-1,99])
            motion_checks['unselectedRead']=(len(status_rows)==9 and
                [r.get('neptuneDetailWindowV1') for r in status_rows if not r['neptuneSampleCurrent']]
                    ==[True,False,True,True,False,False,True] and
                all('neptuneDetailWindowV1' not in r for r in status_rows if r['neptuneSampleCurrent']) and
                [r['neptuneMissingBusV1'][1] for r in status_rows if not r['neptuneSampleCurrent']]
                    ==list(range(2**53+1,2**53+8)) and
                all('neptuneMissingBusV1' not in r if r['neptuneSampleCurrent'] else
                    0<r['neptuneMissingBusV1'][0]<=r['sampleTickMs'] for r in status_rows) and
                all((r.get('neptuneNoSampleReadV1')==[1,71,9000] if r['neptuneSelectionV1'] in
                    ('revision-unavailable','motion-unobserved','submission-check-rejected')
                    else 'neptuneNoSampleReadV1' not in r)
                    and (r['neptuneReceiptV1'] is None)==(not r['neptuneSampleCurrent']) for r in status_rows))
            motion_checks['selection'] = (labels['unknown']=={'current':2} and
                labels['enabled-host-alive']==dict.fromkeys(('frame-unavailable','frame-ineligible',
                'context-unstable','revision-unavailable','provider-mismatch','motion-unobserved',
                'submission-check-rejected'),1))
            motion_checks[case] = (observed['state']=='observed' and observed['queuedRows']==1
                and observed['activeDrainBatches']==0 and links['statusKeys']==2 and links['matchedKeys']==1
                and links['captureKeys']==4 and not notices and len(detail)==5
                and sequences==[[22,i] for i in range(5)])
            (folder/'links.json').write_text(json.dumps(links,indent=2),encoding='utf-8')
            continue
        motion_checks[case] = (audit['memberReadCoverageComplete'] and links['captureKeys']==min(count,256)
            and sequences==[[22,i] for i in range(max(0,count-256),count)]
            and links['statusKeys']==2 and links['matchedKeys']==(1 if case=='overflow' else 2)
            and links['statusKeysWithoutRetainedCapture']==(1 if case=='overflow' else 0)
            and links['captureQueueNoticesV1']['members']==({} if case=='normal' else
                {'input-capture.jsonl':dict(validRows=1,invalidRows=0,reportedEvictions=1,
                                              extraCopyRows=1,extraCopiesDropped=0,contextRows=1,contextSlotsDropped=0,
                                              neptuneSlotRows=1,neptuneSlotsDropped=int(case=='overflow'))})
            and notices==([] if case=='normal' else [1]))
        (folder/'links.json').write_text(json.dumps(links,indent=2),encoding='utf-8')
    # Keep both writer tuples intact, replacing only the snapshot with a different process's file.
    cross = run/'cross-writer.zip'
    with zipfile.ZipFile(run/'normal/motion.zip') as original, zipfile.ZipFile(cross,'x') as bundle:
        for name in original.namelist():
            if name == 'controller-motion-evidence.json':
                bundle.write(run/'pending'/name,name)
            else:
                bundle.writestr(name,original.read(name))
    mixed_archive = audit_zip(cross, {'baseEvents': []})['commonEvidence']
    motion_checks['cross-writer'] = (
        mixed_archive['neptuneMotionSnapshotV1']['operationBindingV1']=='operation-mismatch'
        and mixed_archive['neptuneReportLinksV1']['matchedKeys']==2)
    activity = json.loads((run / 'input-capture.jsonl.queue-evidence.json').read_bytes())
    rotation = json.loads((run / 'input-capture.jsonl.rotation.json').read_bytes())
    maintenance = json.loads((run / 'input-capture.jsonl.maintenance.json').read_bytes())
    cleared = json.loads((run / 'input-capture.jsonl.queue-clear.json').read_bytes())
    restart = json.loads((run / 'input-capture.jsonl.restart.json').read_bytes())
    window = json.loads((run / 'input-capture.jsonl.window.json').read_bytes())
    pid = writer['writerPid']
    operation = dict(writer, schema=1, id=f'{pid}-1000-1', ordinal='1', startedTickMs='1000',
                     scope='admitted-ordinary-log-export;diagnostic-correlation-only')
    from log_lane_audit import capture_io_handoff
    io_views=[capture_io_handoff(dict(exportOperation=operation,inputCaptureLogFailureEvidence=rotation[k]),
                dict(status='selected',selectedOccurrence=0),str(pid),operation) for k in ('blockedIo','recoveredIo')]
    # Actual adjacent Native snapshots; synthetic ordinary-export envelope.
    from verify_log_decision_summary import verify_neptune_streams
    from route_log_field_returns import classify_manifest
    from steamdeck_field_fixture import capture_queue_snapshot
    paired=run/'io-queue-clock.zip'
    document=dict(schemaVersion=1,files=[],evidenceScope='discovery-before-snapshot-not-packed-byte-proof',
                  exportOperation=operation,inputCaptureLogFailureEvidence=rotation['recoveredIo'],
                  inputCaptureQueueEvidence=rotation['recoveredQueue'])
    with zipfile.ZipFile(paired,'x') as bundle:
        bundle.writestr('YeManCC-export-manifest.txt',f'processId={pid}\nexportOperation={json.dumps(operation)}\n')
        bundle.writestr('log-export-availability.json',json.dumps(document))
    with zipfile.ZipFile(paired) as bundle:
        sd=capture_queue_snapshot(bundle,(pid,operation['writerProcessCreation100ns']),operation,backlog={})
    quick=classify_manifest(paired,marker_targets={})['motionIntakeV1']
    joint=verify_neptune_streams(dict(archives=[audit_zip(paired,{'baseEvents':[]})],neptuneStreamReplayVersion=3),[paired])
    clocks=[v['detailGatesV1']['ioQueueClockV1'] for v in (sd,quick,joint['queueWindowsV1'][0])]
    from route_log_field_returns import intake_receipt
    starts=intake_receipt(paired)['captureIoSummaryV1']['rotationStartsV1']
    archive = run / 'fixture.zip'
    with zipfile.ZipFile(archive, 'x') as bundle:
        bundle.writestr('YeManCC-export-manifest.txt', f'processId={pid}\nexportOperation={json.dumps(operation)}\n')
        bundle.write(capture, 'input-capture.jsonl')
        bundle.writestr('log-export-availability.json', json.dumps(dict(
            inputCaptureQueueEvidence=activity['detached'],inputCaptureLogFailureEvidence=maintenance['recovered'])))
    audited = audit_zip(archive, {'baseEvents': []})
    queue = audited['commonEvidence']['inputCaptureQueueEvidence']
    rotation_view = audited['commonEvidence']['inputCaptureLogFailureEvidence']['rotationV1']
    reset_view = audited['commonEvidence']['inputCaptureLogFailureEvidence']['maintenanceV1']
    after_clear = run / 'after-clear.zip'
    with zipfile.ZipFile(after_clear, 'x') as bundle:
        bundle.writestr('YeManCC-export-manifest.txt', f'processId={pid}\nexportOperation={json.dumps(operation)}\n')
        bundle.write(run / 'input-capture.jsonl.queue-clear' / 'input-capture.jsonl','input-capture.jsonl')
        bundle.writestr('log-export-availability.json',json.dumps(dict(inputCaptureQueueEvidence=cleared['afterFresh'])))
    clear_view = audit_zip(after_clear,{'baseEvents':[]})['commonEvidence']['inputCaptureQueueEvidence']
    counters = clear_view['reported']['queueClearV1']
    clear_history={}
    for ordinal,doc in enumerate((cleared['beforeClear'],clear_view['reported']),1):
        clear_progress,updates=capture_queue_progress(doc,ordinal,
            (doc['writerPid'],doc['writerProcessCreation100ns']),clear_history)
        clear_history.update(updates)
    motion_checks['clearContextProgress']=(
        clear_progress['contextEvictionsClearedV1']['delta']==dict(clearedSlots=1,queuedEvictionsRemoved=2)
        and clear_progress['queueClearV1']['delta']['clears']==1
        and clear_progress['contextEvictionsV1']['delta']==dict(drainedSlots=0,evictionsTakenByDrains=1))
    restart_views = {}
    for i, case in enumerate(restart):
        if case['mode']=='stop-fragment':
            continue  # explicitly cleared in the Native test
        folder = run / f'input-capture.jsonl.restart-{i}'
        replay = run / f'restart-{i}.zip'
        with zipfile.ZipFile(replay,'x') as bundle:
            bundle.writestr('YeManCC-export-manifest.txt', f'processId={pid}\nexportOperation={json.dumps(operation)}\n')
            bundle.writestr('log-export-availability.json',json.dumps(dict(inputCaptureLogFailureEvidence=case['receipt'])))
            for name in ('input-capture.jsonl','input-capture.jsonl.prev'):
                bundle.write(folder/name,name)
        item = audit_zip(replay,{'baseEvents':[]})
        view = item['commonEvidence']['inputCaptureLogFailureEvidence']['restartV1']
        restart_views[case['mode']] = (view['reported']['state'],view['previousComparison'])
        if case['priorInPrev']:
            assert item['commonEvidence']['inputCaptureLogFailureEvidence']['restartWindowV1']['state']=='corroborated'
    window_replay=run/'window-after-rotation.zip'
    with zipfile.ZipFile(window_replay,'x') as bundle:
        bundle.writestr('YeManCC-export-manifest.txt',f'processId={pid}\nexportOperation={json.dumps(operation)}\n')
        bundle.writestr('log-export-availability.json',json.dumps(dict(inputCaptureLogFailureEvidence=window['rotated'])))
    retained=audit_zip(window_replay,{'baseEvents':[]})['commonEvidence']['inputCaptureLogFailureEvidence']['restartWindowV1']
    evidence, = [member['mouseDefaultChordSampleEvidence'] for member in audited['files']
                 if 'mouseDefaultChordSampleEvidence' in member]
    checks = dict(currentSourceUnchanged=source.read_bytes() == raw,
                  neptuneSnapshotThroughZip=all(motion_checks[k+'-snapshot'] for k in
                                                ('normal','overflow','mixed','pending')),
                  neptuneForeignSnapshotRejected=motion_checks['cross-writer'],
                  neptuneBothWritersThroughZip=motion_checks['normal'],
                  neptuneOverflowThroughZip=motion_checks['overflow'],
                  neptuneMixedQueueThroughZip=motion_checks['mixed'],
                  neptunePendingAtExport=motion_checks['pending'],
                  neptuneRepeatBoundaries=motion_checks['repeat'],
                  neptuneRepeatTiming=motion_checks['repeatTiming'],
                  neptuneDrainBoundary=all(motion_checks[f'drain{n}'] for n in (1,2,16,109)),
                  neptuneDrainIntervalsThroughZip=motion_checks['drainIntervals'],
                  neptuneBurstPacking=motion_checks['burstPacking'],
                  neptunePackedOverflow=motion_checks['packedOverflow'],
                  neptuneFoldTransfer=motion_checks['foldTransfer'],
                  neptuneStartupQueue=motion_checks['startupQueue'],
                  neptuneStartupInterval=motion_checks['startupInterval'],
                  neptuneEvictionSources=motion_checks['evictionSources'],
                  evictionNoticeFailures=motion_checks['noticeFailures'] and
                    not any(cleared['afterFresh']['evictionNoticeFailuresV1'].values()),
                  neptuneProcessPacking=final.get('neptunePackingV1')==dict(
                      queuedSlots=len(rows),foldedOffers=6158-len(rows)),
                  neptunePackingSurvivesEviction=all(s.get('neptunePackingV1')==dict(
                      queuedSlots=2,foldedOffers=17) for s in snapshots),
                  neptuneDetachedRun=motion_checks['detachedRun'],
                  neptuneConcurrentRuns=motion_checks['concurrentRuns'],
                  neptuneLiveTailWindow=motion_checks['liveTailWindow'],
                  neptuneMixedOrigins=motion_checks['mixedOrigins'],
                  neptuneGateCycle=motion_checks['gateCycle'],
                  virtualEncodeClock=motion_checks['virtualClock'],
                  neptuneNotReadyInput=motion_checks['statusInput'],
                  neptuneInputBothReadersAndIntake=motion_checks['inputReadback-cycle'] and motion_checks['inputReadback-divergence'],
                  neptuneInputAxisControl=motion_checks['inputReadback-axis'],
                  neptuneInputGenerationControl=motion_checks['inputReadback-generation'],
                  gyroStatusDue=motion_checks['gyroStatusDue'],
                  gyroStatusAdmission=motion_checks['gyroStatusAdmission'],
                  gyroStatusAdmissionReplay=motion_checks['gyroAdmission-cycle'] and motion_checks['gyroAdmission-divergence'],
                  gyroDomainOff=motion_checks['gyroDomainOff'],
                  windowsPairGate=motion_checks['windowsPairGate'],
                  controllerEdges=motion_checks['controllerEdges'],
                  controllerResidentAttempts=motion_checks['controllerResidentAttempts'],
                  selectorObservation=motion_checks['selectorObservation'],
                  deckSourceRead=motion_checks['deckSourceRead'],
                  deckCancelGate=motion_checks['deckCancelGate'],
                  windowsAgeGate=motion_checks['windowsAgeGate'],
                  windowsProbe=motion_checks['windowsProbe'],
                  queuedHint=motion_checks['queuedHint'],
                  resumeGate=motion_checks['resumeGate'],
                  mouseObserver=motion_checks['mouseObserver'],
                  gyroGateOffOrdinal=motion_checks['gyroGateOffOrdinal'],
                  gyroDueProgress=motion_checks['gyroDueProgress'],
                  deckControllerRotation=motion_checks['controllerRotation'],
                  deckContextRotation=motion_checks['contextRotation'],
                  deckContextEarlyDrain=motion_checks['contextEarlyDrain'],
                  validConfigAfterRotation=motion_checks['validConfigAfterRotation'],
                  resetDrainIntervals=motion_checks['resetDrainIntervals'],
                  deckClearHistory=motion_checks['deckClearHistory'],
                  deckFaultHistory=motion_checks['deckFaultHistory'],
                  deckFaultRows=motion_checks['deckFaultRows'],
                  deckFaultBatch=motion_checks['deckFaultBatch'],
                  queueFileReset=motion_checks['queueFileReset'],
                  queueResetDrain=motion_checks['queueResetDrain'],
                  deckResetOrder=motion_checks['deckResetOrder'],
                  deckClearFence=motion_checks['deckClearFence'],
                  deckRotationRetention=motion_checks['deckRotationRetention'],
                  deckAppendFault=motion_checks['deckAppendFault'],
                  deckContextEviction=motion_checks['contextEviction'],
                  deckContextDropBoundary=motion_checks['contextDropBoundary'],
                  deckRefreshReason=motion_checks['deckRefreshReason'],
                  deckRefreshWitness=motion_checks['deckRefreshWitness'],
                  deckContextAfterDrop=motion_checks['contextAfterDrop'],
                  deckContextSnapshots=motion_checks['contextSnapshots'],
                  deckContextProgress=motion_checks['contextProgress'],
                  deckClearContextProgress=motion_checks['clearContextProgress'],
                  deckControllerSequence=([s['controllerMotion'].get('seqV1') for s in samples[:3]]==[0,1,4294967295]
                      and all('seqV1' not in s['controllerMotion'] for s in samples[3:5]) and samples[5]=={}),
                  neptuneBusTicksAtStatus=(len(gate_status)==2 and all(
                      r['neptuneReceiptV1'].get('busTicksV1')==[r['neptuneReceiptV1']['capturedTickMs']-index,
                          r['neptuneReceiptV1']['capturedTickMs']] for index,r in enumerate(gate_status))),
                  neptuneFrameReadAtStatus=([r['neptuneReceiptV1'].get('frameReadV1') for r in gate_status]
                      ==[dict(attempt=10000,topology=71),dict(attempt=10004,topology=71)]),
                  neutralPlanAtStatus=([r.get('outputNeutralPlanV1') for r in gate_status]==['deck-ui','none']
                      and [r.get('outputNeutralPlanV1') for r in map(json.loads,
                          (gap_dir/'gyro-motion-samples.log').read_bytes().splitlines())]==['deck-ui+cleanup','cleanup']
                      and [r.get('outputNeutralPlanV1') for r in map(json.loads,
                          (run/'normal'/'status-boundary.log').read_bytes().splitlines())]==['other-neutral','none']),
                  neptuneSensorOffDomainOn=motion_checks['sensorOffDomainOn'],
                  neptuneActiveGate=all(motion_checks[k+'-gate'] for k in ('normal','overflow','mixed','pending')),
                  sensorGateAtQueueSnapshot=([v['snapshot'].get('sensorDetailEnabledV1') for v in views]==[True,False,True,False]
                      and [v.get('detailGatesV1',{}).get('comparison') for v in views]==['agree','differ','agree','differ']),
                  neptuneTailCapacity=([v['snapshot'].get('neptuneTailCopiesV1') for v in views]==[7,16,0,0]
                      and all(s.get('neptuneTailCopiesV1')==0 for s in snapshots)),
                  neptuneRetainedPackedWindow=motion_checks['retainedPackedWindow'],
                  neptuneClearPendingCopies=cleared['beforeFresh'].get('neptuneExtraCopiesDroppedV1')==0,
                  neptuneZeroReadClockOnly=motion_checks['zeroReadClockOnly'],
                  neptuneZeroTailOnly=motion_checks['zeroTailOnly'],
                  neptuneNoSampleReadThroughZip=motion_checks['unselectedRead'],
                  captureRuntimeFlags=(activity['queued']['captureRuntimeV1']==dict(oemOnly=True,ready=False,initRequested=True,stopRequested=False)
                    and activity['detached']['captureRuntimeV1']==dict(oemOnly=False,ready=True,initRequested=False,stopRequested=False)
                    and activity['retired']['captureRuntimeV1']==dict(oemOnly=False,ready=True,initRequested=False,stopRequested=True)),
                  neptuneMissingSelectionSample=motion_checks['missingSelection'],
                  deckBusPower=motion_checks['deckBusPower'],
                  periodicPower=motion_checks['periodicPower'],
                  gyroBusPower=motion_checks['gyroBusPower'],
                  detailElapsed=motion_checks['detailElapsed'],
                  detailDecision=motion_checks['detailDecision'],
                  detailQueued=motion_checks['detailQueued'],
                  detailRetained=motion_checks['detailRetained'],
                  rotationCarrierJoin=motion_checks['rotationCarrierJoin'],
                  unrotatedCarrierJoin=motion_checks['unrotatedCarrierJoin'],
                  detailAppend=motion_checks['detailAppend'],
                  neptuneSampleProcessorPath=motion_checks['deckSampleProcessorPath'],
                  neptuneProcessorAxisRotation=motion_checks['processorAxisRotation'],
                  neptuneSelectionThroughZip=motion_checks['selection'],
                  windowSurvivedRotation=window['replaced'] and retained['state']=='receipt-only' and
                    retained['previousComparison']=='missing' and retained['reported']==window['moved']['restartWindowV1']
                    and 'restartWindowV1' not in window['cleared'],
                  restartThroughZip=restart_views=={
                      'no-stop':('moved-to-previous','size-and-tail-match'),
                      'fragment':('moved-to-previous','size-and-tail-match'),
                      'duplicate-stop':('moved-to-previous','size-and-tail-match'),
                      'unbound-stop':('moved-to-previous','size-and-tail-match'),
                      'short':('moved-to-previous','size-and-tail-match'),
                      'history-held':('replace-failed','not-applicable'),
                      'normal-stop':('stop-reset','not-applicable'),'empty':('empty','not-applicable')},
                  queueClearThroughZip=clear_view['queueClearState']=='clear-observed' and
                    clear_view['exportWriterRelation']=='export-writer' and clear_view['reported']==cleared['afterFresh'] and
                    counters['queuedRowsRemoved']==256 and counters['takenRowsSkipped']==256 and
                    counters['queuedEvictionsRemoved']==2 and counters['takenDropNoticesSkipped']==1 and
                    cleared['beforeFresh']['contextEvictionsClearedV1']==cleared['afterFresh']['contextEvictionsClearedV1']==1 and
                    cleared['afterFresh']['contextEvictionsV1']==dict(pendingSlots=0,drainedSlots=0) and
                    clear_view['appendReturnedWithoutErrorRows']==259 and not clear_view['completeDeliveryProven'],
                  maintenanceThroughZip=reset_view['resetState']=='reset-after-failure' and
                    reset_view['queueBoundaryApplied'] is True and
                    reset_view['clearState']=='both-cleared-or-missing' and
                    reset_view['reported']==maintenance['recovered']['maintenanceV1'],
                  rotationHistoryThroughZip=rotation_view['state']=='replacement-after-failure' and
                    rotation_view['reported']==rotation['recovered']['rotationV1'],
                  ioQueueClocks=(joint['state']=='verified' and clocks[0]==clocks[1]==clocks[2]
                    and clocks[0]['atomic'] is False and clocks[0]['gapMs']==
                    rotation['recoveredQueue']['snapshotTickMs']-rotation['recoveredIo']['snapshotTickMs']),
                  ioWriterLifetime=(all(v and v['binding']=='writer-bound' and
                    v['writerProcessCreation100ns']==operation['writerProcessCreation100ns'] for v in io_views)
                    and io_views[0]['snapshotTickMs']<=io_views[1]['snapshotTickMs']
                    and io_views[1]['rotationRetryV1']['reported']['successStartTickMs']<=io_views[1]['snapshotTickMs']),
                  rotationStartsThroughZip=('rotationStartsV1' not in io_views[0]
                    and starts==io_views[1]['rotationStartsV1']==next(iter(joint['captureIoByArchiveV1'].values()))['rotationStartsV1']
                    and starts['ticks']==[rotation['recoveredIo']['rotationRetryV1']['successStartTickMs']]),
                  rotationRetryThroughZip=(
                    audited['commonEvidence']['inputCaptureLogFailureEvidence']['rotationRetryV1']['lastFailureToSuccessStartMs']>=1000
                    and audited['commonEvidence']['inputCaptureLogFailureEvidence']['rotationRetryV1']['reported']
                        ==rotation['recovered']['rotationRetryV1']),
                  detachedBatchThroughZip=queue.get('exportWriterRelation')=='export-writer' and
                    queue.get('drainObservationStatus')=='active-batches-observed' and
                    queue['queueObservationStatus']=='no-queued-rows-observed' and
                    queue['reported']==activity['detached'] and not queue['completeDeliveryProven'],
                  archiveReadable=audited['memberReadCoverageComplete'],
                  writerMatches=evidence['reportedExportWriter'] == writer,
                  exactOwnerSamples=evidence['backAndYSetSamplesByWriter'] == {'export-writer': 16},
                  oneSampleWindow=evidence['sampledWindows'] == 1 and
                  evidence['lastSampledWindows'][0]['observedSpanMs'] == 750)
    for edge in evidence['lastSampledWindows']:
        data = capture.read_bytes()
        checks['sampleWitnessesMatchNativeBytes'] = all(
            hashlib.sha256(data[row['byteOffset']:row['byteOffset']+row['byteLength']]).hexdigest() == row['rawLineSha256']
            for row in (edge['first'], edge['last']))
    report = run / 'report.json'
    report.write_text(json.dumps(dict(checks=checks, sourceSha256=hashlib.sha256(raw).hexdigest(),
                                     evidence=evidence), indent=2) + '\n', encoding='utf-8')
    print(json.dumps(dict(report=str(report), checks=checks)))
    return 0 if all(checks.values()) else 1


def run_http_failure_reason_case(args):
    """Original log-frequency consumer,only the HTTP failure metadata producer."""
    import time
    if any((args.native_sink_case,args.aya_keyboard_case,args.sensor_retirement_phase,args.fan_lifecycle_case,
            args.exit_event_case,args.exit_event_phase,args.adaptation_export_only,args.adaptation_selector_only,
            args.gpu_windows_result,args.sdk_first_response,args.review_existing_run,args.native_sink_before)):
        raise ValueError('http-failure-reason requires an exclusive directed selection')
    output=args.output_dir.resolve();output.mkdir(parents=True,exist_ok=True)
    run=output/('run-'+datetime.datetime.now().strftime('%Y%m%d-%H%M%S')+'-'+str(os.getpid()));run.mkdir(exist_ok=False)
    def put(p,b):
        with p.open('xb') as f:f.write(b.encode('utf-8') if isinstance(b,str) else b)
    def ident(p):
        b=p.read_bytes();return dict(path=str(p.resolve()),bytes=len(b),sha256=hashlib.sha256(b).hexdigest())
    source=args.source.resolve() if args.source else ROOT/'native/main.cpp'
    files=[source,ROOT/'native/log_snapshot_state.h',ROOT/'deps/json/json.hpp',ROOT/'tools/fixtures/log_frequency_http_failure.cpp.in',pathlib.Path(__file__)]
    bound={p:p.read_bytes() for p in files};main=bound[source].decode('utf-8-sig')
    marker='appendNativeLifecycleLog("http-request-failed", {';start=main.index(marker);assert main.count(marker)==1
    end=main.index('});',start)+3;producer=main[start:end]
    template=bound[files[3]].decode('utf-8-sig');assert template.count('@@PRODUCER@@')==1
    begin=main.index('        const auto record=[&](const char* route,const char* outcome',main.index('static IpcFn bindUpdateManifestCheck('))
    record=main[begin:main.index('        // A manual official check',begin)]
    assert record.count('appendNativeLifecycleLog("update-manifest"')==1
    cpp=run/'Actual.cpp';put(cpp,template.replace('@@PRODUCER@@',producer).replace('@@MANIFEST_RECORD@@',record))
    recipe=json.loads((ROOT/'tools/ymcc_sim/global/decky-update-recovery/native-launch-noio/native-tools.json').read_text(encoding='utf-8-sig'))['native']
    compiler=pathlib.Path(recipe['compiler']);exe=run/'Fixture.exe'
    args=[str(compiler),'/nologo','/std:c++20','/utf-8','/EHsc','/O2','/MD','/showIncludes','/sourceDependencies',str(run/'dependencies.json'),
        *['/I'+p for p in recipe['include']],'/I'+str(ROOT/'native'),'/I'+str(ROOT/'deps/json'),str(cpp),'/Fo'+str(run/'Fixture.obj'),'/Fe'+str(exe),'/link','/VERBOSE:LIB','/INCREMENTAL:NO',*['/LIBPATH:'+p for p in recipe['lib']]]
    started=time.monotonic();build=subprocess.run(args,cwd=run,capture_output=True,timeout=75)
    put(run/'compile.stdout.raw',build.stdout);put(run/'compile.stderr.raw',build.stderr)
    if build.returncode:raise RuntimeError('HTTP failure metadata compile failed: '+str(run))
    executed=subprocess.run([str(exe)],cwd=run,capture_output=True,timeout=15)
    put(run/'native.stdout.raw',executed.stdout);put(run/'native.stderr.raw',executed.stderr)
    result=json.loads(executed.stdout);result.update(nativeExitCode=executed.returncode,sourceStable=all(p.read_bytes()==b for p,b in bound.items()),sourceInputs=[ident(p) for p in files],generatedCpp=ident(cpp),executable=ident(exe),runDirectory=str(run),elapsedMs=int((time.monotonic()-started)*1000))
    put(output/'report.json',json.dumps(result,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps(dict(report=str(output/'report.json'),checks=result['checks'],nativeExitCode=executed.returncode)))
    return executed.returncode if result['sourceStable'] else 4


def session_marker_source(source, failure_header=None):
    """Original session marker IO/producer with an owned directory and optional log sink."""
    parts={s:extract(source,s) for s in ('static std::wstring sessionMarkerPath() {','static bool sessionMarkerWrite(bool clean) {','static bool sessionMarkerMarkClean() {')}
    writer=parts['static bool sessionMarkerWrite(bool clean) {'];assert writer.count('sessionMarkerWrite(')==1
    parts['static bool sessionMarkerWrite(bool clean) {']=writer.replace('sessionMarkerWrite(','fixtureOriginalSessionMarkerWrite(',1)
    template=(ROOT/'tools/fixtures/log_frequency_session_marker.cpp.in').read_text('utf-8-sig')
    for tag,body in [('PATH',parts['static std::wstring sessionMarkerPath() {']),('WRITE',parts['static bool sessionMarkerWrite(bool clean) {']),('PRODUCER',parts['static bool sessionMarkerMarkClean() {'])]:
        token='@@'+tag+'@@';assert template.count(token)==1;template=template.replace(token,body,1)
    header=(ROOT/'native/log_snapshot_state.h').read_text('utf-8-sig') if failure_header is None else failure_header
    has_counter='struct SessionMarkerDiagnosticExceptionEvidence {' in header
    signature='static json sessionMarkerDiagnosticExceptionAvailability(const json& writer) {'
    assert has_counter==(signature in source),'main/header session diagnostic counter mismatch'
    helper=extract(source,signature) if has_counter else ''
    marker='        try {availability["sessionMarkerDiagnosticExceptionEvidence"]='
    if has_counter:
        assert source.count(marker)==1;start=source.index(marker);end=source.index('\n',source.index('catch(...){/* Optional evidence may remain missing/null',start))
        assignment=source[start:end]
    else:assignment='static_cast<void>(availability);'
    for tag,body in [('FAILURE_EVIDENCE',header),('HAS_COUNTER','1' if has_counter else '0'),('DIAGNOSTIC_EXPORT',helper),('EXPORT_ASSIGNMENT',assignment)]:
        token='@@'+tag+'@@';assert template.count(token)==1;template=template.replace(token,body,1)
    return template


def run_session_marker_case(args):
    """Existing exit-event-owner selection, seven finite owned IO/diagnostic cases only."""
    import time
    if any((args.native_sink_case,args.native_sink_before,args.exit_event_phase,args.sensor_retirement_phase,args.review_existing_run)):
        raise ValueError('session-marker requires an exclusive exit-event-owner selection')
    source=args.source.resolve() if args.source else ROOT/'native/main.cpp';data=source.read_bytes();header=(ROOT/'native/log_snapshot_state.h').read_bytes();code=session_marker_source(data.decode('utf-8-sig').replace('\r\n','\n'),header.decode('utf-8-sig').replace('\r\n','\n'))
    output=args.output_dir.resolve();output.mkdir(parents=True,exist_ok=True);run=output/('run-'+datetime.datetime.now().strftime('%Y%m%d-%H%M%S-%f'));run.mkdir()
    def put(p,b):
        with p.open('xb') as f:f.write(b.encode() if isinstance(b,str) else b)
    cpp=run/'session-marker.cpp';exe=run/'session-marker.exe';put(cpp,code);put(run/'bound-main.cpp',data);put(run/'bound-log_snapshot_state.h',header)
    recipe=json.loads((ROOT/'tools/ymcc_sim/global/decky-update-recovery/native-launch-noio/native-tools.json').read_text('utf-8-sig'))['native']
    command=[recipe['compiler'],'/nologo','/std:c++20','/utf-8','/EHsc','/O2','/MT','/W4','/WX','/showIncludes',*['/I'+p for p in recipe['include']],'/I'+str(ROOT/'deps/json'),str(cpp),'/Fo'+str(run/'session-marker.obj'),'/Fe'+str(exe),'/link','/VERBOSE:LIB',*['/LIBPATH:'+p for p in recipe['lib']],'kernel32.lib']
    started=time.monotonic();built=subprocess.run(command,cwd=run,capture_output=True,timeout=90);put(run/'compile.stdout.raw',built.stdout);put(run/'compile.stderr.raw',built.stderr)
    if built.returncode:return built.returncode
    records=[]
    for case in ('normal','marker-io-failure','prepare-failure','sink-failure','failed-marker-prepare','counter-contention','counter-limits'):
        r=subprocess.run([str(exe),case,str(run/case)],cwd=run,capture_output=True,timeout=15);put(run/(case+'.stdout.raw'),r.stdout);put(run/(case+'.stderr.raw'),r.stderr);value=json.loads(r.stdout);records.append(dict(case=case,exitCode=r.returncode,result=value))
        if r.returncode:break
    stable=source.read_bytes()==data and (ROOT/'native/log_snapshot_state.h').read_bytes()==header;value=dict(selectedCase='exit-event-owner',boundarySelection='session-marker',cases=records,sourceStable=stable,sourceSha256=hashlib.sha256(data).hexdigest(),generatedCppSha256=hashlib.sha256(code.encode()).hexdigest(),elapsedMs=int((time.monotonic()-started)*1000),defaultSuiteExecuted=False,productOrDeviceUsed=False,markerIoOnlyOwnedDirectory=True)
    put(run/'RESULT.json',json.dumps(value,indent=2)+'\n');put(output/'report.json',json.dumps(value,indent=2)+'\n');print(json.dumps(value));return 0 if stable and len(records)==7 and all(x['exitCode']==0 for x in records) else 3


def run_exit_event_owner_case(args):
    if args.exit_event_case=='session-marker':return run_session_marker_case(args)
    # Existing log-frequency consumer, explicit small selection; never enters default suite.
    import ast
    from pathlib import Path
    output=args.output_dir.resolve();output.mkdir(parents=True,exist_ok=True)
    run=output/('run-'+datetime.datetime.now().strftime('%Y%m%d-%H%M%S')+'-'+str(os.getpid()))
    run.mkdir(exist_ok=False)
    def put(p,b):
        with p.open('xb') as f:f.write(b)
    def save(p,j):put(p,(json.dumps(j,ensure_ascii=False,indent=2)+'\n').encode())
    def ident(p):
        b=p.read_bytes();return {'path':str(p),'bytes':len(b),'sha256':hashlib.sha256(b).hexdigest()}
    raw=(ROOT/'native/main.cpp').read_bytes();source=raw.decode('utf-8-sig').replace('\r\n','\n')
    before_path=ROOT.parent/'before/native/main.cpp'
    before=before_path.read_bytes().decode('utf-8-sig').replace('\r\n','\n')
    tree=ast.parse(Path(__file__).read_text(encoding='utf-8-sig'))
    main_fn=next(n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name=='main')
    original_tests=next(n.value.value for n in main_fn.body if isinstance(n,ast.Assign) and any(isinstance(t,ast.Name) and t.id=='tests' for t in n.targets))
    shared_test_helpers=original_tests[:original_tests.index('int wmain(')]
    original_off=original_tests[original_tests.index('    reset(root, L"off");'):original_tests.index('    reset(root, L"on");')]
    signatures=[
        'static bool domainLogEnabled(const char* domain) {',
        'static void rotateOneLogFile(const std::wstring& path, unsigned long long maxBytes) {',
        'static void mirrorLifecycleToDomains(const char* event, const json& detail) {',
        'static bool nativeLifecycleEventIsBase(const char* event) {',
        'static void flushNativeLifecycleLogs(bool closeDetail) {',
        'static json nativeSteamGameLinkLogDetail(const json& detail) {',
        'static bool nativeLifecycleRecordIsStreaming(const char* event, const json& detail) {',
        'static void appendNativeLifecyclePrepared(const char* event,const json& detail,bool baseEvent,const std::string* encoded) {',
        'static void appendNativeLifecycleLog(const char* event, const json& observed) {']
    functions=[extract(source,s) for s in signatures]
    original_classifier=extract(before,signatures[3]).replace('nativeLifecycleEventIsBase(','nativeLifecycleEventIsBaseBefore(',1)
    original_wait_failure_support=''
    if args.exit_event_case=='wait-failure':
        assert extract(before,signatures[7])==functions[7]
        old_stream=extract(before,signatures[6]).replace('nativeLifecycleRecordIsStreaming(','nativeLifecycleRecordIsStreamingBefore(',1)
        old_append=extract(before,signatures[8])
        for old_name,new_name in [('appendNativeLifecycleLog(', 'appendNativeLifecycleLogBefore('),
                ('nativeLifecycleEventIsBase(event)','nativeLifecycleEventIsBaseBefore(event)'),
                ('nativeLifecycleRecordIsStreaming(event,*evidence)','nativeLifecycleRecordIsStreamingBefore(event,*evidence)')]:
            assert old_append.count(old_name)==1
            old_append=old_append.replace(old_name,new_name,1)
        original_wait_failure_support=old_stream+'\n'+old_append+'\n'

    prelude=r"""
#define NOMINMAX
#define YMCC_ROG_FSE_DIAGNOSTICS 0
#include <windows.h>
#include <algorithm>
#include <array>
#include <atomic>
#include <cctype>
#include <cstring>
#include <cstdint>
#include <deque>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <mutex>
#include <sstream>
#include <string>
#include <vector>
#include "json.hpp"
#include "log_frequency_policy.h"
#include "log_snapshot_state.h"
#include "log_jsonl_boundary.h"
#include "sleep_fact_log_record.h"
using json=nlohmann::json;
namespace fspath=std::filesystem;
static std::wstring g_testRoot,SG_FACT_LOG,g_inputCapturePath;
static std::mutex g_nativeLifecycleLogMx;
static std::ofstream g_nativeLifecycleLog,g_nativeDetailLog,g_inputCaptureLog;
static uint32_t g_nativeLifecycleFrameWrites=0,g_nativeDetailWrites=0,g_inputCaptureSampleWrites=0;
static uint64_t g_inputCaptureBytes=0,g_inputCaptureSampleQueueDrops=0;
static ULONGLONG g_nativeDetailLastFlushTick=0;
static unsigned long long kLogMaxBytes=256;
static std::atomic<bool> g_domainLogEnabled[2]={false,false},g_sensorDetailLogging{false},g_fanLogEnabled{false};
static std::atomic<int> g_powerLifecycle{0};
static std::atomic<unsigned long long> g_powerGeneration{0};
static HWND g_hwnd=nullptr;
static bool g_domainLogGateKnown=false;
static std::vector<std::string> g_domainLogGateTimeline;
static std::deque<json> g_inputCaptureSampleQueue;
static std::deque<std::string> g_sgFacts;
static unsigned configWrites=0,domainRows=0;
static std::wstring app_data_dir(){return g_testRoot;}
static std::string nativeLifecycleTimestamp(){return "2000-01-01T00:00:00.000";}
static const char* powerLifecycleName(int){return "offline-fixture";}
static void appendDomainLog(const char*,const char*,const json&){++domainRows;}
static void flushDomainLogs(bool){}
static void flushTdpObservationLogs(bool=false){}
static void modelAdaptationFlush(){}
static void modelAdaptationObserveRecord(const char*,const json&){}
static void virtualAdaptationObserveRecord(const char*,const json&){}
namespace ymcc::inputHost::diagnostics {struct Scope{static bool active(){return false;}};}
static void inputHostDeferNativeDiagnostic(const char*,json,bool,bool=false){throw std::runtime_error("Unexpected deferred scope");}
static void flushNativeLifecycleLogs(bool closeDetail=false);
static void rotateOneLogFile(const std::wstring&,unsigned long long maxBytes=kLogMaxBytes);
"""
    selected=r"""
int wmain(int argc,wchar_t** argv){
    if(argc!=2)return 2;const fspath::path root(argv[1]);
    using ymcc::logging::NativeLane;using ymcc::logging::nativeLane;
    check("lane-policy-base-stays-event-on-and-off",nativeLane(true,false,false)==NativeLane::event&&nativeLane(true,false,true)==NativeLane::event);
    check("lane-policy-details-off-suppressed-on-detailed",nativeLane(false,false,false)==NativeLane::suppressed&&nativeLane(false,false,true)==NativeLane::detail);
    check("lane-policy-successful-frame-never-base",nativeLane(true,true,false)==NativeLane::suppressed&&nativeLane(true,true,true)==NativeLane::detail);
/*ORIGINAL_OFF_CASE*/
    const char* names[]={"exit-serial-owner-retained","exit-cleanup-waiting","exit-cleanup-finished"};
    for(const char* event:names){
        check((std::string(event)+"-old-exact-classifier-rejects").c_str(),!nativeLifecycleEventIsBaseBefore(event));
        check((std::string(event)+"-new-exact-classifier-base").c_str(),nativeLifecycleEventIsBase(event));
        check((std::string(event)+"-not-streaming").c_str(),!nativeLifecycleRecordIsStreaming(event,json::object()));
        appendNativeLifecycleLog(event,{{"exitSessionId",37},{"elapsedMs",1234},{"stage","logging-fixture"},{"workerReturned",false},{"uiThreadWaiting",false},{"threadDetached",false}});
        const auto rows=readRows(L"native-lifecycle.log");
        check((std::string(event)+"-off-real-writer-retains-fields").c_str(),!rows.empty()&&rows.back()["event"]==event&&rows.back()["exitSessionId"]==37&&rows.back()["elapsedMs"]==1234&&rows.back()["stage"]=="logging-fixture"&&rows.back()["workerReturned"]==false&&rows.back()["uiThreadWaiting"]==false&&rows.back()["threadDetached"]==false);
    }
    for(const char* event:{"exit-serial-owner-retained-typo","exit-cleanup-waiting-typo","exit-cleanup-finished-typo"})appendNativeLifecycleLog(event,json::object());
    check("exit-exact-names-only-no-prefix-promotion",!nativeLifecycleEventIsBase("exit-serial-owner-retained-typo")&&!nativeLifecycleEventIsBase("exit-cleanup-waiting-typo")&&!nativeLifecycleEventIsBase("exit-cleanup-finished-typo"));
    check("exit-off-exact-four-rows-with-existing-base-control",readRows(L"native-lifecycle.log").size()==4);
    check("exit-off-no-detail-or-domain-mirror",!g_domainLogEnabled[0]&&!g_domainLogEnabled[1]&&!fspath::exists(fspath::path(g_testRoot)/L"native-detail.log")&&domainRows==0);
    flushNativeLifecycleLogs(true);unsigned failed=0;for(const auto& row:checks)failed+=!row["pass"].get<bool>();
    std::cout<<json{{"selectedCase","exit-event-owner"},{"checks",checks},{"failures",failed},{"scope","EXTRACTED_REAL_CLASSIFIER_STREAMING_WRITER;ORIGINAL_OFF_AND_SUPPRESSED_CONTROLS;NO_PRODUCT_OR_DEVICE"}}.dump(2)<<std::endl;
    return failed?3:0;
}
""".replace('/*ORIGINAL_OFF_CASE*/',original_off)
    if args.exit_event_case=='wait-failure':
        selected=r"""
int wmain(int argc,wchar_t** argv){
    if(argc!=2&&argc!=3)return 2;const fspath::path root(argv[1]);
    using ymcc::logging::NativeLane;using ymcc::logging::nativeLane;
    reset(root,L"exit-wait-failure");
    const auto sessionPrefix=std::to_string(GetCurrentProcessId())+"-";
    const json wait={{"exitSessionId",sessionPrefix+"37"},{"win32",6},{"ownerRetained",true},{"retryWithMessageWait",true}};
    const json kernel={{"exitSessionId",sessionPrefix+"37"},{"win32",6}};
    const json marker={{"pid",GetCurrentProcessId()},{"reason","session-marker-write-failed"}};
    const bool recoveryOnly=argc==3&&std::wstring(argv[2])==L"--recovery-only";
    if(argc==3&&!recoveryOnly){
        if(std::wstring(argv[2])!=L"--old-source-control")return 2;
        const auto count=readRows(L"native-lifecycle.log").size();
        appendNativeLifecycleLogBefore("exit-cleanup-wait-failed",wait);
        check("old-source-first-exit-failure-survives-detail-off",readRows(L"native-lifecycle.log").size()==count+1);
        flushNativeLifecycleLogs(true);
        const bool pass=checks[0]["pass"].get<bool>();
        std::cout<<json{{"selectedCase","exit-event-owner"},{"boundarySelection","wait-failure-old-source"},{"checks",checks},{"failures",pass?0:1}}.dump(2)<<std::endl;return pass?0:3;
    }
    auto count=readRows(L"native-lifecycle.log").size();json changed=wait;
    if(recoveryOnly){appendNativeLifecycleLog("session-clean-exit",{{"fixture","existing-good-seed"}});count=readRows(L"native-lifecycle.log").size();}
    else {
    check("exit-wait-failure-exact-three-registered",nativeLifecycleEventIsBase("exit-cleanup-wait-failed")&&nativeLifecycleEventIsBase("exit-kernel-wait-failed")&&nativeLifecycleEventIsBase("session-clean-exit-failed")&&!nativeLifecycleEventIsBase("exit-cleanup-wait-failed-typo"));
    count=readRows(L"native-lifecycle.log").size();
    appendNativeLifecycleLog("exit-cleanup-wait-failed",wait);appendNativeLifecycleLog("exit-kernel-wait-failed",kernel);appendNativeLifecycleLog("session-clean-exit-failed",marker);
    check("exit-wait-failure-first-three-default-off-retained",readRows(L"native-lifecycle.log").size()==count+3);
    count=readRows(L"native-lifecycle.log").size();
    for(unsigned i=0;i<50000;++i){appendNativeLifecycleLog("exit-cleanup-wait-failed",wait);appendNativeLifecycleLog("exit-kernel-wait-failed",kernel);appendNativeLifecycleLog("session-clean-exit-failed",marker);}
    check("exit-wait-failure-50000-repeats-default-off-no-file-writes",readRows(L"native-lifecycle.log").size()==count&&!fspath::exists(fspath::path(g_testRoot)/L"native-detail.log"));
    changed=wait;changed["win32"]=5;appendNativeLifecycleLog("exit-cleanup-wait-failed",changed);
    check("exit-wait-failure-error-change-retained",readRows(L"native-lifecycle.log").size()==++count);
    changed["exitSessionId"]=sessionPrefix+"38";appendNativeLifecycleLog("exit-cleanup-wait-failed",changed);
    check("exit-wait-failure-session-change-retained",readRows(L"native-lifecycle.log").size()==++count);
    ++g_powerGeneration;appendNativeLifecycleLog("exit-cleanup-wait-failed",changed);
    check("exit-wait-failure-power-change-retained",readRows(L"native-lifecycle.log").size()==++count);
    auto invalid=changed;invalid["win32"]=false;appendNativeLifecycleLog("exit-cleanup-wait-failed",invalid);appendNativeLifecycleLog("exit-cleanup-wait-failed",invalid);count+=2;
    check("exit-wait-failure-invalid-fields-stay-resident",readRows(L"native-lifecycle.log").size()==count);
    appendNativeLifecycleLog("exit-cleanup-wait-failed",changed);++count;
    check("exit-wait-failure-unknown-rearms-first-supported",readRows(L"native-lifecycle.log").size()==count);
    g_domainLogEnabled[1]=true;appendNativeLifecycleLog("exit-cleanup-wait-failed",changed);flushNativeLifecycleLogs(false);
    const auto detailRows=readRows(L"native-detail.log");
    const auto residentRows=readRows(L"native-lifecycle.log");
    check("exit-wait-failure-repeat-on-is-detail",readRows(L"native-lifecycle.log").size()==count&&detailRows.size()==1);
    check("exit-wait-failure-only-detail-marked",detailRows.size()==1&&detailRows.front().value("exitFailureRepeatSample",false)&&
        std::none_of(residentRows.begin(),residentRows.end(),[](const json& row){return row.contains("exitFailureRepeatSample");}));
    g_domainLogEnabled[1]=false;
    }
    changed["win32"]=123;g_nativeLifecycleLog.setstate(std::ios::badbit);appendNativeLifecycleLog("exit-cleanup-wait-failed",changed);
    check("exit-wait-failure-controlled-stream-fault-does-not-write-row",readRows(L"native-lifecycle.log").size()==count);
    const auto epoch=ymcc::logging::nativeLogFailureEvidence().recoveryEpoch();g_nativeLifecycleLog.clear();appendNativeLifecycleLog("session-clean-exit",{{"fixture","original-good-append"}});
    appendNativeLifecycleLog("exit-cleanup-wait-failed",changed);count+=2;
    check("exit-wait-failure-original-good-append-rearms",ymcc::logging::nativeLogFailureEvidence().recoveryEpoch()>epoch&&readRows(L"native-lifecycle.log").size()==count);
    appendNativeLifecycleLog("exit-cleanup-wait-failed",changed);
    check("exit-wait-failure-after-rearm-repeat-is-quiet",readRows(L"native-lifecycle.log").size()==count);
    if(!recoveryOnly)check("exit-wait-failure-no-domain-or-new-owner-actions",domainRows==0&&!g_domainLogEnabled[0]&&!g_domainLogEnabled[1]);
    flushNativeLifecycleLogs(true);unsigned failed=0;for(const auto& row:checks)failed+=!row["pass"].get<bool>();
    std::cout<<json{{"selectedCase","exit-event-owner"},{"boundarySelection","wait-failure"},{"checks",checks},{"failures",failed},{"scope","actual logging classifier and writer;controlled error payload/stream state;no OS wait or product/device action"}}.dump(2)<<std::endl;
    return failed?3:0;
}
"""
    code=prelude+'\n'+'\n\n'.join(functions)+'\n'+original_classifier+'\n'+original_wait_failure_support+shared_test_helpers+'\n'+selected
    cpp=run/'log-frequency-harness.cpp';exe=run/'log-frequency-harness.exe'
    put(cpp,code.encode());put(run/'bound-main.cpp',raw)
    save(run/'extracted-source.json',{'functions':[{'signature':s,'sha256':hashlib.sha256(f.encode()).hexdigest()} for s,f in zip(signatures,functions)],'existingOffCase':original_off,'isolatedPorts':['adaptation observers not selected by these event names','inactive deferred diagnostic scope','domain sink counter','timestamp and power facts'],'source':ident(ROOT/'native/main.cpp'),'test':ident(Path(__file__))})
    node=Path('C:/Users/DaVe/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe')
    toolchain=ROOT/'tools/fixtures/hc_reviewed_calibration/toolchain.mjs'
    vcvars=Path('C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat')
    env_script='import {calibrationToolchainPreamble} from "./tools/fixtures/hc_reviewed_calibration/toolchain.mjs";process.stdout.write(calibrationToolchainPreamble(process.argv[1]));'
    env=subprocess.run([str(node),'--input-type=module','-e',env_script,str(vcvars)],cwd=ROOT,capture_output=True,timeout=15)
    put(run/'environment.stdout.raw',env.stdout);put(run/'environment.stderr.raw',env.stderr)
    if env.returncode:return env.returncode
    command=env.stdout.decode()+f'where cl.exe > "{run / "compiler-paths.txt"}"\r\nwhere link.exe > "{run / "linker-paths.txt"}"\r\ncl /nologo /std:c++20 /utf-8 /EHsc /MT /O2 /sourceDependencies "{run / "dependencies.json"}" "{cpp}" /I"{ROOT / "deps/json"}" /I"{ROOT / "native"}" /Fo"{run / "harness.obj"}" /Fe"{exe}"\r\nexit /b %errorlevel%\r\n'
    batch=run/'build.cmd';put(batch,command.encode())
    tools=[ident(Path(sys.executable)),ident(node),ident(vcvars),ident(toolchain),ident(Path(os.environ.get('SystemRoot','C:/Windows'))/'System32/cmd.exe')]
    started=datetime.datetime.now(datetime.timezone.utc)
    build=subprocess.run(['cmd.exe','/d','/c',str(batch)],cwd=run,capture_output=True,timeout=75)
    put(run/'compile.stdout.raw',build.stdout);put(run/'compile.stderr.raw',build.stderr)
    for name in ('compiler-paths.txt','linker-paths.txt'):
        for p in (run/name).read_text().splitlines():
            if Path(p).is_file():tools.append(ident(Path(p)))
    save(run/'tool-identity.json',{'tools':tools,'compilerExitCode':build.returncode})
    if build.returncode:print(build.stdout.decode(errors='replace')+build.stderr.decode(errors='replace'));return build.returncode
    old_control=None
    if args.exit_event_case=='wait-failure' and args.exit_event_phase is None:
        old_result=subprocess.run([str(exe),str(run/'fixtures-old-source'),'--old-source-control'],cwd=run,capture_output=True,timeout=15)
        put(run/'old-source.stdout.raw',old_result.stdout);put(run/'old-source.stderr.raw',old_result.stderr)
        old_report=json.loads(old_result.stdout)
        old_control={'exitCode':old_result.returncode,'report':old_report,'stdout':ident(run/'old-source.stdout.raw'),'stderr':ident(run/'old-source.stderr.raw')}
        if old_result.returncode!=3 or old_report['failures']!=1 or len(old_report['checks'])!=1 or old_report['checks'][0]['pass'] is not False:
            save(run/'old-source-control-failed.json',old_control);return 4
    result=subprocess.run([str(exe),str(run/'fixtures')]+(['--recovery-only'] if args.exit_event_phase=='recovery' else []),cwd=run,capture_output=True,timeout=15)
    put(run/'result.stdout.raw',result.stdout);put(run/'result.stderr.raw',result.stderr)
    report=json.loads(result.stdout);report['nativeExitCode']=result.returncode
    report['sourceStable']=(ROOT/'native/main.cpp').read_bytes()==raw
    report['testSource']=ident(Path(__file__));report['mainSource']=ident(ROOT/'native/main.cpp')
    report['executable']=ident(exe);report['startedAtUtc']=started.isoformat();report['endedAtUtc']=datetime.datetime.now(datetime.timezone.utc).isoformat()
    report['checksActuallyExecuted']=len(report['checks']);report['defaultSuiteExecuted']=False
    if old_control is not None:report['oldSourceControl']=old_control
    save(run/'result.json',report);save(output/'report.json',report)
    print(json.dumps(report,ensure_ascii=False,indent=2))
    return result.returncode if report['sourceStable'] else 4


def run_journal_failure_case(args):
    """Existing adaptation logging case: Journal branch evidence only."""
    import time
    output=args.output_dir.resolve();output.mkdir(parents=True,exist_ok=True)
    run=output/('run-'+datetime.datetime.now().strftime('%Y%m%d-%H%M%S')+'-'+str(os.getpid()));run.mkdir(exist_ok=False)
    def put(p,b):
        with p.open('xb') as f:f.write(b.encode('utf8') if isinstance(b,str) else b)
    def ident(p):
        b=p.read_bytes();return dict(path=str(p.resolve()),bytes=len(b),sha256=hashlib.sha256(b).hexdigest())
    files=[ROOT/'native'/n for n in ('model_adaptation_log.h','log_jsonl_boundary.h','sleep_fact_log_record.h','virtual_adaptation_journal_scope.h')]+[ROOT/'deps/json/json.hpp',ROOT/'tools/fixtures/log_frequency_journal_failure.cpp',pathlib.Path(__file__)]
    if getattr(args,'journal_failure_phase',None) in ('stores','stores-control','prefix','prefix-control','prefix-faults','prefix-utf8'):
        originalStoreHeader=pathlib.Path(args.store_status_before).resolve() if getattr(args,'store_status_before',None) else ROOT/'native/model_adaptation_log.h'
        files.append(originalStoreHeader)
    bound={p:p.read_bytes() for p in files}
    for p,b in bound.items():
        leaf="bound-original-store.h" if getattr(args,"journal_failure_phase",None) in ("stores","stores-control","prefix","prefix-control","prefix-faults","prefix-utf8") and p==originalStoreHeader and p!=ROOT/"native/model_adaptation_log.h" else p.name
        put(run/leaf,b)
    metadata=getattr(args,'journal_failure_phase',None) in ('budget','budget-tail','meta','meta-fields','stores','stores-control','prefix','prefix-control','prefix-faults','prefix-utf8')
    if metadata:
        header=bound[ROOT/'native/model_adaptation_log.h'].decode('utf-8-sig').replace('\r\n','\n')
        control=extract(header,'class Journal {')
        optional='        try {result["failureEvidence"]=failureEvidence_.snapshot();}catch(...){}\n'
        assert control.count(optional)==1
        budget_optional='        try {result["budgetEvidence"]=budgetEvidence();}catch(...){}\n'
        assert control.count(budget_optional)==1
        control=control.replace(budget_optional,'',1)
        control=control.replace(optional,'',1).replace('class Journal {','class JournalStatusControl {',1).replace('explicit Journal(','explicit JournalStatusControl(',1)
        text='namespace ymcc::adaptlog {\n'+control+';\n}\n'
        put(run/'journal-status-control.inc',text)
        if getattr(args,'journal_failure_phase',None) in ('stores','stores-control','prefix','prefix-control','prefix-faults','prefix-utf8'):
            signals=extract(header,'class Signals {').replace('class Signals {','class SignalsStatusControl {',1)
            facts=extract(header,'template<size_t Capacity> class BasicFacts {').replace('class BasicFacts {','class BasicFactsStatusControl {',1)
            for block in (signals,facts):assert block.count('        appendRejectedEvidence(result);return result;')==1
            signals=signals.replace('        appendRejectedEvidence(result);return result;','        return result;',1)
            facts=facts.replace('        appendRejectedEvidence(result);return result;','        return result;',1)
            controlText='namespace ymcc::adaptlog {\n'+signals+';\n'+facts+';\n}\n'
            put(run/'adaptation-status-controls.inc',controlText)
            originalHeader=bound[originalStoreHeader].decode('utf-8-sig').replace('\r\n','\n')
            originalSignals=extract(originalHeader,'class Signals {').replace('class Signals {','class SignalsOriginal {',1)
            originalFacts=extract(originalHeader,'template<size_t Capacity> class BasicFacts {').replace('class BasicFacts {','class BasicFactsOriginal {',1)
            originalText='namespace ymcc::adaptlog {\n'+originalSignals+';\n'+originalFacts+';\n}\n'
            put(run/'adaptation-original-stores.inc',originalText)
            put(run/'ORIGINAL-STORE-BINDING.json',json.dumps(dict(source=ident(originalStoreHeader),sha256=hashlib.sha256(originalText.encode()).hexdigest(),transformation='rename actual old Signals and BasicFacts classes only;normalized EOL')))
        put(run/'STATUS-CONTROL-BINDING.json',json.dumps(dict(source=ident(ROOT/'native/model_adaptation_log.h'),sha256=hashlib.sha256(text.encode()).hexdigest(),transformation='remove only optional status append;rename class and constructor;normalize source EOL')))
    recipe=json.loads((ROOT/'tools/ymcc_sim/global/decky-update-recovery/native-launch-noio/native-tools.json').read_text(encoding='utf-8-sig'))['native']
    exe=run/'Journal.exe';compiler=pathlib.Path(recipe['compiler']);cpp=run/'log_frequency_journal_failure.cpp'
    arguments=[str(compiler),'/nologo','/std:c++20','/utf-8','/EHsc','/O2','/MT','/W4','/WX','/showIncludes','/sourceDependencies',str(run/'dependencies.json'),
        *(['/DYMCC_JOURNAL_METADATA_FIXTURE'] if metadata else []),*['/I'+p for p in recipe['include']],'/I'+str(run),str(cpp),'/Fo'+str(run/'Journal.obj'),'/Fe'+str(exe),'/link','/VERBOSE:LIB','/INCREMENTAL:NO',*(['/MAP:'+str(run/'Journal.map')] if metadata else []),*['/LIBPATH:'+p for p in recipe['lib']],'kernel32.lib','user32.lib','advapi32.lib']
    started=time.monotonic();build=subprocess.run(arguments,cwd=run,capture_output=True,timeout=100)
    put(run/'compile.stdout.raw',build.stdout);put(run/'compile.stderr.raw',build.stderr)
    put(run/'COMPILE.json',json.dumps(dict(arguments=arguments,exitCode=build.returncode,elapsedMs=round((time.monotonic()-started)*1000,3))))
    if build.returncode:print(build.stdout.decode(errors='replace')+build.stderr.decode(errors='replace'));return build.returncode
    native=subprocess.run([str(exe),str(run/'fixtures')]+(['--'+getattr(args,'journal_failure_phase',None)] if getattr(args,'journal_failure_phase',None) else ['--control'] if args.journal_failure_control else []),cwd=run,capture_output=True,timeout=25)
    put(run/'native.stdout.raw',native.stdout);put(run/'native.stderr.raw',native.stderr);put(run/'NATIVE-EXIT.json',json.dumps(dict(exitCode=native.returncode,stdoutBytes=len(native.stdout),stderrBytes=len(native.stderr))));report=(json.loads(native.stdout) if native.stdout.strip() else {'checks':[],'failures':None,'nativeOutputState':'empty-output;outcome-unproven'})
    report.update(nativeExitCode=native.returncode,sourceStable=all(p.read_bytes()==b for p,b in bound.items()),boundInputs=[ident(p) for p in files],executable=ident(exe),runDirectory=str(run),defaultSuiteExecuted=False,productOrHardwareExecuted=False,wallMs=round((time.monotonic()-started)*1000,3))
    put(run/'result.json',json.dumps(report,ensure_ascii=False,indent=2)+'\n');put(output/'report.json',json.dumps(report,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps(dict(result=ident(run/'result.json'),failures=report['failures'],nativeExitCode=native.returncode)))
    return native.returncode if report['sourceStable'] else 4


def open_visibility_source(start_source):
    """Original low-frequency Start log initializer only;no Start/device execution."""
    marker='    appendNativeLifecycleLog("input-host-open-result", {'
    assert start_source.count(marker)==1
    producer=extract(start_source,marker)+');'
    template=(ROOT/'tools/fixtures/log_frequency_open_visibility.cpp.in').read_text('utf-8-sig')
    assert template.count('@@PRODUCER@@')==1
    return template.replace('@@PRODUCER@@',producer,1)


def run_open_visibility_case(args):
    """Existing adaptation-facts consumer,only original open-result log arguments."""
    import time
    output=args.output_dir.resolve();output.mkdir(parents=True,exist_ok=True)
    run=output/('run-'+datetime.datetime.now().strftime('%Y%m%d-%H%M%S-%f'));run.mkdir()
    def put(p,b):
        with p.open('xb') as f:f.write(b.encode() if isinstance(b,str) else b)
    source=ROOT/'native/virtual_controller_start_runtime.h';bound=source.read_bytes();code=open_visibility_source(bound.decode('utf-8-sig').replace('\r\n','\n'))
    cpp=run/'open-visibility.cpp';exe=run/'open-visibility.exe';put(cpp,code);put(run/'bound-start.h',bound)
    recipe=json.loads((ROOT/'tools/ymcc_sim/global/decky-update-recovery/native-launch-noio/native-tools.json').read_text('utf-8-sig'))['native']
    command=[recipe['compiler'],'/nologo','/std:c++20','/utf-8','/EHsc','/O2','/MT','/W4','/WX','/showIncludes',*['/I'+p for p in recipe['include']],'/I'+str(ROOT/'deps/json'),str(cpp),'/Fo'+str(run/'open-visibility.obj'),'/Fe'+str(exe),'/link','/VERBOSE:LIB',*['/LIBPATH:'+p for p in recipe['lib']]]
    started=time.monotonic();built=subprocess.run(command,cwd=run,capture_output=True,timeout=90);put(run/'compile.stdout.raw',built.stdout);put(run/'compile.stderr.raw',built.stderr)
    if built.returncode:return built.returncode
    result=subprocess.run([str(exe),'all'],cwd=run,capture_output=True,timeout=15);put(run/'native.stdout.raw',result.stdout);put(run/'native.stderr.raw',result.stderr)
    stable=source.read_bytes()==bound;value=dict(selectedCase='adaptation-facts',boundarySelection='open-visibility',nativeExitCode=result.returncode,result=json.loads(result.stdout),sourceStable=stable,sourceSha256=hashlib.sha256(bound).hexdigest(),generatedCppSha256=hashlib.sha256(code.encode()).hexdigest(),elapsedMs=int((time.monotonic()-started)*1000),defaultSuiteExecuted=False,completeStartExecuted=False,productOrDeviceUsed=False)
    put(run/'RESULT.json',json.dumps(value,indent=2)+'\n');put(output/'report.json',json.dumps(value,indent=2)+'\n');print(json.dumps(value));return result.returncode if stable else 4


def run_adaptation_facts_case(args):
    """Original logging consumer, directed first-fact storage/observer boundary only."""
    if args.adaptation_record_boundary:return run_open_visibility_case(args)
    import time
    output=args.output_dir.resolve();output.mkdir(parents=True,exist_ok=True)
    run=output/('run-'+datetime.datetime.now().strftime('%Y%m%d-%H%M%S')+'-'+str(os.getpid()))
    run.mkdir(exist_ok=False)
    started=time.monotonic();deadline=started+120
    def put(p,b):
        with p.open('xb') as f:f.write(b)
    def save(p,value):put(p,(json.dumps(value,ensure_ascii=False,indent=2)+'\n').encode())
    def ident(p):
        b=p.read_bytes();return {'path':str(p),'bytes':len(b),'sha256':hashlib.sha256(b).hexdigest()}
    files=[ROOT/'native'/n for n in ('model_adaptation_log.h','virtual_adaptation_log_native.inc','virtual_adaptation_evidence.h','log_jsonl_boundary.h','sleep_fact_log_record.h','log_snapshot_state.h','log_frequency_policy.h')]+[ROOT/'native/main.cpp',ROOT/'deps/json/json.hpp',pathlib.Path(__file__)]
    files += [ROOT/'native'/n for n in ('virtual_adaptation_journal_scope.h','gamepad_driver_setup.h',
        'gamepad_driver_setup_notice.h','process_efficiency.h','process_handle_inheritance.h')]
    if args.adaptation_export_only:files += [ROOT/'native'/n for n in ('adaptation_process_export.h','log_ai_index.h','log_export_evidence.h','buffered_domain_log.h')]+[ROOT/'tools/fixtures/log_frequency_adaptation_export.cpp']
    files.append(ROOT/'native/diagnostic_log_epoch.h')
    if args.adaptation_export_only or args.adaptation_selector_only:
        files += [ROOT/'native'/n for n in (
            'common_frame_log_scope.h','gamepad_backend_cost.h',
            'gamepad_backend_cost_json.h','hidhide_snapshot_target_log.h','input_callback_cost.h',
            'input_capture_recipe_log.h','input_edge_log_scope.h','input_idle_scope.h',
            'input_signal_activity_log_scope.h','input_source_readback_log_scope.h','monitor_detail_log.h',
            'native_process_cost.h','native_signal_window_log_scope.h','oem_key_catalog_log.h',
            'screen_touchpad_log_scope.h','ui_gamepad_cycle_log.h','virtual_signal_evidence.h')]
    if args.adaptation_selector_only:
        files += [ROOT/'tools/fixtures/log_frequency_frame_context.cpp']+[ROOT/'native'/n for n in (
            'log_ai_index.h','log_export_evidence.h','buffered_domain_log.h')]
    else:
        files.append(ROOT/'native/sleep_steam_recovery.h')
    bound={p:p.read_bytes() for p in files}
    for p,b in bound.items():
        if (args.adaptation_export_only or args.adaptation_selector_only) and p.name=='monitor_detail_log.h':
            # Preserve the original relative ../deps/json/json.hpp include.
            (run/'native').mkdir(exist_ok=True)
            (run/'deps/json').mkdir(parents=True,exist_ok=True)
            put(run/'native'/p.name,b)
            put(run/'deps/json/json.hpp',bound[ROOT/'deps/json/json.hpp'])
            put(run/p.name,b'#include "native/monitor_detail_log.h"\n')
        else:put(run/p.name,b)
    observer=bound[ROOT/'native/virtual_adaptation_log_native.inc'].decode('utf-8-sig').replace('\r\n','\n')
    selected=['static json virtualAdaptationSanitized(', 'static ymcc::adaptlog::VirtualFacts& virtualAdaptationFacts()',
              'static ymcc::adaptlog::Journal& virtualAdaptationJournal()', 'static ymcc::virtualAdaptation::FrameSelector& virtualAdaptationSelector()',
              'static void virtualAdaptationObserveRecord(', 'static json virtualAdaptationCapacityWitness(',
              'static json virtualAdaptationContextEvidence(', 'static json virtualAdaptationStatus()']
    functions={s:extract(observer,s) for s in selected}
    main_source=bound[ROOT/'native/main.cpp'].decode('utf-8-sig').replace('\r\n','\n')
    reader_code=''
    if not args.adaptation_selector_only:
        reader_signatures=['static bool nativeLifecycleEventIsBase(const char* event) {',
            'static bool nativeLifecycleRecordIsStreaming(const char* event, const json& detail) {',
            'static void systemXInputReadbackTick() {']
        reader_functions=[extract(main_source,sig) for sig in reader_signatures]
        classifier_helpers=[extract(main_source,sig) for sig in (
            'static bool nativeCalibrationWaitIsStreaming(', 'static bool nativeLateHideOffIsStreaming(')]
        gate='if (wasFirst || maskChanged || domainLogEnabled("virtual")) {'
        branch='    if (std::strcmp(event, "system-xinput-readback") == 0)\n        return ymcc::logging::logJsonText(detail, "reason") == "buttons-change";\n'
        assert reader_functions[2].count(gate)==1 and reader_functions[1].count(branch)==1
        old_reader=reader_functions[2].replace('systemXInputReadbackTick()', 'systemXInputReadbackTickUngated()',1).replace(gate,'if (true) {',1)
        failed_reader=reader_functions[2].replace('systemXInputReadbackTick()', 'systemXInputReadbackTickUnavailable()',1)
        old_classifier=reader_functions[1].replace('nativeLifecycleRecordIsStreaming(', 'nativeLifecycleRecordIsStreamingUngated(',1).replace(branch,'',1)
        reader_code='#define GetTickCount64 fixtureGetTickCount64\n'+'\n'.join(classifier_helpers+reader_functions[:2])+'\n'+old_classifier+'\n#define LoadLibraryW fixtureLoadLibraryW\n#define GetProcAddress fixtureGetProcAddress\n'+'\n'.join([reader_functions[2],old_reader,failed_reader])+'\n#undef GetTickCount64\n#undef LoadLibraryW\n#undef GetProcAddress\n'
        device_log_begin = '            const auto deviceChangeCode = static_cast<unsigned long long>(w);'
        assert main_source.count(device_log_begin) == 1
        device_log_start = main_source.index(device_log_begin)
        device_log_end = main_source.index('            if (retryCandidate) {', device_log_start)
        reader_code += '''
static json fixtureSleepRecord;
static unsigned fixtureSleepRecords=0;
static void sgRecordFact(const char* event,const json& details){
    ++fixtureSleepRecords;
    fixtureSleepRecord={{"event",event},{"details",details}};
}
static void fixtureDeviceChangeLog(unsigned long long w,bool standby,bool standbyAgeEligible){
    const std::atomic<unsigned long long> g_sgLastPowerButtonSleepIntentFileTime{standby?1ULL:0ULL};
    const unsigned long long standbyAgeMs=55;
    const bool g_guardEnabled=true,g_sgResleepEnabled=false,retryCandidate=w==7;
''' + main_source[device_log_start:device_log_end] + '}\n'
        inspection_source = bound[ROOT/'native/sleep_steam_recovery.h'].decode('utf-8-sig').replace('\r\n','\n')
        reader_code += extract(inspection_source, 'static void recordInspection(unsigned long long generation, const char* purpose, const json& observed) noexcept {') + '\n'
        save(run/'extracted-source.json',{'functions':[{'signature':sig,'sha256':hashlib.sha256(f.encode()).hexdigest()} for sig,f in zip(reader_signatures,reader_functions)],
            'ports':['clock','System32 module resolution and four XInput slot results','readback evidence sink','backend cost sink','focus snapshot','domain sink'],
            'negative':'remove only button prebuild gate and exact streaming predicate;full original functions otherwise retained'})
    prelude=r"""
#define NOMINMAX
#include <windows.h>
#include <array>
#include <atomic>
#include <barrier>
#include <cstdlib>
#include <iostream>
#include <new>
#include <stdexcept>
#include <thread>
#include <vector>
#include "model_adaptation_log.h"
#include "virtual_adaptation_evidence.h"
#include "log_snapshot_state.h"
#include "log_frequency_policy.h"
#include <algorithm>
#include <cstring>
#include <xinput.h>
using json=nlohmann::json;
static thread_local bool tracking=false;
static thread_local unsigned long long allocationCount=0;
void* operator new(std::size_t n){if(tracking)++allocationCount;if(auto p=std::malloc(n?n:1))return p;throw std::bad_alloc();}
void* operator new[](std::size_t n){return ::operator new(n);}
void operator delete(void* p) noexcept{std::free(p);}
void operator delete[](void* p) noexcept{std::free(p);}
void operator delete(void* p,std::size_t) noexcept{std::free(p);}
void operator delete[](void* p,std::size_t) noexcept{std::free(p);}
static std::atomic<unsigned long long> g_virtualAdaptationBuildFailures{0},g_virtualAdaptationStepBuildFailures{0};
static json modelAdaptationMachine(){return {{"class","fixture"}};}
static json checks=json::array();
static void check(const char* name,bool pass){checks.push_back({{"name",name},{"pass",pass}});}
struct EagerFactsFixture:ymcc::adaptlog::VirtualFacts{
    template<class Build>void offerLazy(json model,json identity,std::string category,Build&& build,const json* detail=nullptr){
        offer({std::move(model),std::move(identity),std::forward<Build>(build)(),std::move(category)},detail);
    }
};
static EagerFactsFixture& virtualAdaptationFactsEager(){static EagerFactsFixture value;return value;}
"""
    reader_prelude=r"""
#include <charconv>
#include "gamepad_driver_setup.h"
#define YMCC_ROG_FSE_DIAGNOSTICS 0
using HidHideQuarantineResultLog = ymcc::logging::HidHideQuarantineResultLogState;
static std::atomic<unsigned long long> g_powerGeneration{0},g_systemXInputHeartbeatUntilTick{0};
static std::atomic<int> g_powerLifecycle{0};
static std::atomic<unsigned> g_xinputTopologyEpoch{1};
static ULONGLONG fixtureTick=1000;
static unsigned fixtureMask=1,fixtureButtons=0,fixtureReads=0,fixturePhysical=0,fixtureEvidence=0,fixtureFinishes=0,fixtureFocus=0;
static bool fixtureDetail=false,fixtureUnavailable=false,fixtureUseOldClassifier=false,fixtureEvidenceExact=true;
static json fixtureLow=json::array(),fixtureHigh=json::array(),fixtureBeats=json::array();
static struct{bool virtualTargetEnabled=true;}g_realStickTest;
static bool g_inputHostPrepared=true;
static struct{int system32=0;}g_gamepadBackendCost;
static ULONGLONG fixtureGetTickCount64(){return fixtureTick;}
static bool domainLogEnabled(const char*){return fixtureDetail;}
static bool tickCostEnabled(){return fixtureDetail;}
static bool focusMainWindowIsForeground(){++fixtureFocus;return false;}
static void physicalSourceReaderTick(){++fixturePhysical;}
static unsigned long WINAPI fixtureGetState(unsigned long slot,void* data){
    ++fixtureReads;auto& state=*static_cast<XINPUT_STATE*>(data);
    if(!(fixtureMask&(1u<<slot)))return ERROR_DEVICE_NOT_CONNECTED;
    state.dwPacketNumber=static_cast<DWORD>(fixtureTick+slot);state.Gamepad.wButtons=static_cast<WORD>(fixtureButtons);return ERROR_SUCCESS;
}
static HMODULE fixtureLoadLibraryW(LPCWSTR){return fixtureUnavailable?nullptr:reinterpret_cast<HMODULE>(1);}
static FARPROC fixtureGetProcAddress(HMODULE,LPCSTR){return reinterpret_cast<FARPROC>(fixtureGetState);}
static void inputSourceReadbackEvidenceTick(ULONGLONG begin,ULONGLONG end,const std::array<DWORD,4>& results,const std::array<XINPUT_STATE,4>& states,FARPROC api){
    ++fixtureEvidence;fixtureEvidenceExact&=begin==fixtureTick&&end==fixtureTick&&api==reinterpret_cast<FARPROC>(fixtureGetState);
    for(unsigned i=0;i<4;++i)fixtureEvidenceExact&=results[i]==((fixtureMask&(1u<<i))?ERROR_SUCCESS:ERROR_DEVICE_NOT_CONNECTED)&&
        (!(fixtureMask&(1u<<i))||(states[i].Gamepad.wButtons==fixtureButtons&&states[i].dwPacketNumber==fixtureTick+i));
}
namespace ymcc::input::backendCost{template<class=void>struct Span{
    explicit Span(bool){}template<class Enable>void finish(int&,std::uint32_t,bool,Enable&&){++fixtureFinishes;}
};}
static bool nativeLifecycleEventIsBase(const char*);
static bool nativeLifecycleRecordIsStreaming(const char*,const json&);
static bool nativeLifecycleRecordIsStreamingUngated(const char*,const json&);
static void appendNativeLifecycleLog(const char* event,const json& value){
    const auto streaming=fixtureUseOldClassifier?nativeLifecycleRecordIsStreamingUngated(event,value):nativeLifecycleRecordIsStreaming(event,value);
    const auto lane=ymcc::logging::nativeLane(nativeLifecycleEventIsBase(event),streaming,fixtureDetail);
    if(lane==ymcc::logging::NativeLane::event)fixtureLow.push_back(value);
    if(lane==ymcc::logging::NativeLane::detail)fixtureHigh.push_back(value);
}
static void appendDomainLog(const char*,const char*,const json& value){fixtureBeats.push_back(value);}
"""
    reader_tests=r"""
    systemXInputReadbackTick();
    check("system-readback-detail-off-first-resident-and-four-existing-reads",fixtureLow.size()==1&&fixtureLow[0]["reason"]=="first"&&fixtureReads==4&&fixturePhysical==1&&fixtureEvidence==1&&fixtureFocus==1);
    fixtureTick=1500;systemXInputReadbackTick();
    check("system-readback-original-one-hertz-bound-preserved",fixtureReads==4&&fixtureEvidence==1&&fixturePhysical==1);
    fixtureTick=2000;fixtureButtons=XINPUT_GAMEPAD_A;systemXInputReadbackTick();
    check("system-readback-detail-off-unchanged-topology-skips-fast-system-probe",fixtureReads==4&&fixtureEvidence==1&&fixturePhysical==2);
    fixtureTick=3000;++g_xinputTopologyEpoch;systemXInputReadbackTick();
    check("system-readback-detail-off-button-change-no-json-sink-or-focus",fixtureLow.size()==1&&fixtureHigh.empty()&&fixtureFocus==1&&fixtureReads==8&&fixtureEvidence==2&&fixtureBeats.empty());
    fixtureTick=4000;fixtureDetail=true;systemXInputReadbackTick();
    check("system-readback-detail-off-still-updated-last-button-state",fixtureLow.size()==1&&fixtureHigh.empty()&&fixtureBeats.size()==1&&fixtureFocus==2&&fixtureReads==12);
    fixtureTick=5000;fixtureButtons=XINPUT_GAMEPAD_B;systemXInputReadbackTick();
    check("system-readback-detail-on-button-change-in-detail-only",fixtureLow.size()==1&&fixtureHigh.size()==1&&fixtureHigh[0]["reason"]=="buttons-change"&&fixtureHigh[0]["buttons0"]==XINPUT_GAMEPAD_B);
    check("system-readback-detail-scope-marker-only-on-button-change",fixtureHigh[0].value("observerScopeSchema",0)==1&&
          !fixtureHigh[0].contains("observerScope")&&fixtureLow[0].contains("observerScope")&&!fixtureLow[0].contains("observerScopeSchema"));
    fixtureTick=6000;fixtureDetail=false;fixtureMask=0;systemXInputReadbackTick();
    check("system-readback-detail-off-disconnection-resident-and-heartbeat-armed",fixtureLow.size()==2&&fixtureLow[1]["reason"]=="mask-change"&&fixtureLow[1]["connectedMask"]==0&&g_systemXInputHeartbeatUntilTick==66000);
    fixtureTick=7000;fixtureMask=1;++g_xinputTopologyEpoch;systemXInputReadbackTick();
    check("system-readback-detail-off-reconnection-resident",fixtureLow.size()==3&&fixtureLow[2]["connectedMask"]==1&&g_systemXInputHeartbeatUntilTick==67000);
    fixtureTick=8000;fixtureDetail=true;fixtureButtons=XINPUT_GAMEPAD_A;systemXInputReadbackTick();
    check("system-readback-original-armed-heartbeat-and-observer-payload-preserved",fixtureHigh.size()==2&&fixtureBeats.size()==3&&fixtureEvidence==7&&fixtureReads==28&&fixtureFinishes==28&&fixtureEvidenceExact);
    fixtureTick=68000;systemXInputReadbackTick();
    check("system-readback-heartbeat-expiry-still-clears-window",fixtureBeats.size()==3&&g_systemXInputHeartbeatUntilTick==0&&fixtureReads==32&&fixtureEvidence==8);
    bool resident=true;for(const char* reason:{"first","mask-change","module-or-entrypoint-unavailable","future-unknown"})resident&=
        ymcc::logging::nativeLane(nativeLifecycleEventIsBase("system-xinput-readback"),nativeLifecycleRecordIsStreaming("system-xinput-readback",{{"reason",reason}}),false)==ymcc::logging::NativeLane::event;
    check("system-readback-errors-and-unknown-retain-resident-lane",resident);
    using ymcc::logging::NativeLane;
    const auto chordLane=[](const char* event,const json& record,bool detailed){
        return ymcc::logging::nativeLane(nativeLifecycleEventIsBase(event),nativeLifecycleRecordIsStreaming(event,record),detailed);
    };
    const json treeSample={{"code",7ULL},{"userStandby",false},{"standbyAgeEligible",false},{"retryCandidate",true}};
    auto routesToSample=[](const json& details){return ymcc::logging::sleepDeviceTreeSample(details);};
    const json deviceSample={{"factEvent","device-change"},{"details",treeSample}};
    check("sleep-device-tree-sample-suppressed-or-detailed",routesToSample(treeSample)&&
          chordLane("sleep-device-tree-sample",deviceSample,false)==NativeLane::suppressed&&
          chordLane("sleep-device-tree-sample",deviceSample,true)==NativeLane::detail);
    auto idle=treeSample;idle.update({{"guardEnabled",true},{"resleepEnabled",false},{"standbyAgeMs",0}});
    const json packed={{"factEvent","device-change"},{"idleDetailsV1",1}};
    check("sleep-device-tree-compact-exact-idle-and-same-lane",ymcc::logging::sleepDeviceTreeIdleDefaultsV1(idle)&&
          chordLane("sleep-device-tree-sample",packed,false)==NativeLane::suppressed&&
          chordLane("sleep-device-tree-sample",packed,true)==NativeLane::detail);
    bool inlineRequired=true;
    for(auto field=idle.begin();field!=idle.end();++field){
        auto missing=idle;missing.erase(field.key());
        auto changed=idle;changed[field.key()]=nullptr;
        inlineRequired &= !ymcc::logging::sleepDeviceTreeIdleDefaultsV1(missing)&&!ymcc::logging::sleepDeviceTreeIdleDefaultsV1(changed);
    }
    auto extra=idle;extra["future"]=true;
    auto floatAge=idle;floatAge["standbyAgeMs"]=0.0;
    auto retryOff=idle;retryOff["retryCandidate"]=false;
    check("sleep-device-tree-preserves-missing-changed-and-extra-fields",inlineRequired&&
          !ymcc::logging::sleepDeviceTreeIdleDefaultsV1(extra)&&!ymcc::logging::sleepDeviceTreeIdleDefaultsV1(floatAge)&&
          !ymcc::logging::sleepDeviceTreeIdleDefaultsV1(retryOff));
    auto changed=treeSample;changed["code"]=7;
    check("sleep-device-tree-signed-integer-code",routesToSample(changed));
    changed["code"]=32768;
    check("sleep-device-arrival-stays-resident",!routesToSample(changed));
    for(const char* field:{"userStandby","standbyAgeEligible"}){
        auto absent=treeSample;absent.erase(field);
        auto standby=treeSample;standby[field]=true;
        auto wrong=treeSample;wrong[field]=0;
        auto nullValue=treeSample;nullValue[field]=nullptr;
        check((std::string("sleep-device-context-preserved-")+field).c_str(),
            !routesToSample(absent)&&!routesToSample(standby)&&!routesToSample(wrong)&&!routesToSample(nullValue));
    }
    bool invalidCodeResident=!routesToSample(nullptr)&&!routesToSample(json::object());
    for(const json& code:{json(7.0),json(true),json("7"),json(-7),json(nullptr)}){
        changed=treeSample;changed["code"]=code;invalidCodeResident&=!routesToSample(changed);
    }
    check("sleep-device-invalid-code-stays-resident",invalidCodeResident);
    const auto inspection=[](const json& log){return json{{"nativePrimary",{{"log",log}}}};};
    const json completeRead={{"available",true},{"truncated",false},{"copiedBytes",10ULL},
        {"originalBytes",10ULL},{"limitBytes",64ULL},{"sourceRevision",1ULL}};
    auto grownRead=completeRead;grownRead["copiedBytes"]=20ULL;grownRead["originalBytes"]=20ULL;grownRead["sourceRevision"]=2ULL;
    using ymcc::logging::SnapshotKind;
    const auto equalRead=[&](const json& a,const json& b){return ymcc::logging::observationEqual(inspection(a),inspection(b),SnapshotKind::sleepInspection);};
    check("sleep-inspection-complete-growth-and-revision-stay-samples",equalRead(completeRead,grownRead));
    for(const char* mode:{"truncated","failed","short","missing-limit"}){
        auto partial=completeRead;
        auto next=grownRead;
        const std::string_view shape=mode;
        if(shape=="truncated")partial["truncated"]=next["truncated"]=true;
        if(shape=="failed")partial["win32Error"]=next["win32Error"]=5;
        if(shape=="short")partial["originalBytes"]=next["originalBytes"]=30ULL;
        if(shape=="missing-limit"){partial.erase("limitBytes");next.erase("limitBytes");}
        next["sourceRevision"]=partial["sourceRevision"];
        ymcc::logging::JsonSnapshotLogState memo;
        const bool first=memo.observe(inspection(partial),7,SnapshotKind::sleepInspection);
        const bool changedRead=memo.observe(inspection(next),7,SnapshotKind::sleepInspection);
        const bool repeated=memo.observe(inspection(next),7,SnapshotKind::sleepInspection);
        check((std::string("sleep-inspection-preserves-read-progress-")+mode).c_str(),first&&changedRead&&!repeated);
    }
    fixtureDetail=false;
    allocationCount=0;tracking=true;
    for(unsigned i=0;i<10000;++i)fixtureDeviceChangeLog(7,false,false);
    tracking=false;
    check("sleep-device-off-skips-payload-construction",allocationCount==0&&fixtureSleepRecords==0);
    fixtureDeviceChangeLog(7,true,false);
    const bool standbyKept=fixtureSleepRecords==1&&fixtureSleepRecord["details"]["userStandby"]==true;
    fixtureDeviceChangeLog(7,false,true);
    const bool ageKept=fixtureSleepRecords==2&&fixtureSleepRecord["details"]["standbyAgeEligible"]==true;
    fixtureDeviceChangeLog(32768,false,false);
    check("sleep-device-resident-records-bypass-detail-gate",standbyKept&&ageKept&&fixtureSleepRecords==3&&
          fixtureSleepRecord["details"]["code"]==32768&&!routesToSample(fixtureSleepRecord["details"]));
    fixtureDetail=true;fixtureDeviceChangeLog(7,false,false);
    auto expectedDeviceDetail=treeSample;
    expectedDeviceDetail.update(json{{"standbyAgeMs",55},{"guardEnabled",true},{"resleepEnabled",false}});
    check("sleep-device-detail-on-preserves-original-payload",fixtureSleepRecords==4&&
          fixtureSleepRecord==json{{"event","device-change"},{"details",expectedDeviceDetail}});
    const json steamFacts={{"pid",2596},{"gameCreated","134404382034175543"}};
    const auto highBefore=fixtureHigh.size();
    recordInspection(44,"input-postflight",steamFacts);
    const bool actionRetained=fixtureSleepRecords==5&&fixtureSleepRecord["details"]["pid"]==2596&&
        !fixtureSleepRecord["details"].contains("gamePid")&&fixtureSleepRecord["details"]["snapshotReason"]=="action-boundary";
    recordInspection(44,"observation",steamFacts);
    check("sleep-inspection-detail-preserves-game-pid-without-changing-action-baseline",actionRetained&&
          fixtureSleepRecords==5&&fixtureHigh.size()==highBefore+1&&fixtureHigh.back()["gamePid"]==2596&&
          fixtureHigh.back()["gameCreated"]=="134404382034175543"&&fixtureHigh.back()["snapshotReason"]=="periodic");
    recordInspection(45,"observation",json::object());recordInspection(45,"observation",json::object());
    check("sleep-inspection-detail-does-not-invent-missing-game-pid",fixtureHigh.size()==highBefore+2&&
          !fixtureHigh.back().contains("gamePid"));
    for(const char* event:{"gpd-back-chord-match","virtual-pad-backbuttons"}) {
        for(const char* reason:{"press","release","masked"}) {
            const json row={{"reason",reason}};
            check((std::string(event)+"-detail-only-"+reason).c_str(),
                  chordLane(event,row,false)==NativeLane::suppressed&&chordLane(event,row,true)==NativeLane::detail);
        }
    }
    const json physicalEdge={{"reason","physical-edge"}};
    check("gpd-chord-physical-edge-detail-only",
          chordLane("gpd-back-chord-state",physicalEdge,false)==NativeLane::suppressed&&
          chordLane("gpd-back-chord-state",physicalEdge,true)==NativeLane::detail);
    for(const char* reason:{"gate-enabled","gate-disabled","gate-rebound","gate-iface-lost"}) {
        const json row={{"reason",reason}};
        check((std::string("gpd-chord-resident-")+reason).c_str(),
              chordLane("gpd-back-chord-state",row,false)==NativeLane::event&&
              chordLane("gpd-back-chord-state",row,true)==NativeLane::event);
    }
    const auto writerLane=[](const json& record,bool detailed){
        constexpr const char* event="hidhide-cli-writer";
        return ymcc::logging::nativeLane(nativeLifecycleEventIsBase(event),nativeLifecycleRecordIsStreaming(event,record),detailed);
    };
    const json owned={{"phase","settled"},{"reason","exact-owned-CLI-root-and-subtree-exited"}};
    for(const char* query:{"dev-list","app-list","cloak-state","inv-state"}) {
        auto record=owned;record["writerReadSettlementV1"]=query;
        check((std::string("hidhide-query-detail-only-")+query).c_str(),
              writerLane(record,false)==NativeLane::suppressed&&writerLane(record,true)==NativeLane::detail);
    }
    for(const char* route:{"normal-other-command","normal-nonzero-exit","cleanup","pending-reap"}) {
        auto record=owned;record["writerResidentSettlementV1"]=route;
        check((std::string("hidhide-resident-settlement-")+route).c_str(),
              writerLane(record,false)==NativeLane::event&&writerLane(record,true)==NativeLane::event);
    }
    const json deferred={{"phase","deferred"},{"reason","recorded-CLI-child-alive-or-unknown"}};
    auto badQuery=owned;badQuery["writerReadSettlementV1"]="dev-hide";
    auto wrongPhase=owned;wrongPhase["writerReadSettlementV1"]="dev-list";wrongPhase["phase"]="deferred";
    check("hidhide-legacy-deferred-and-invalid-markers-retain-resident-lane",
          writerLane(owned,false)==NativeLane::event&&writerLane(owned,true)==NativeLane::event&&
          writerLane(deferred,false)==NativeLane::event&&writerLane(deferred,true)==NativeLane::event&&
          writerLane(badQuery,false)==NativeLane::event&&writerLane(badQuery,true)==NativeLane::event&&
          writerLane(wrongPhase,false)==NativeLane::event&&writerLane(wrongPhase,true)==NativeLane::event);
    fixtureUnavailable=true;fixtureDetail=false;fixtureTick=1000;const auto beforeUnavailable=fixtureLow.size();const auto beforeReads=fixtureReads;
    systemXInputReadbackTickUnavailable();fixtureTick=2000;systemXInputReadbackTickUnavailable();
    check("system-readback-unavailable-emitted-once-off-without-api-calls",fixtureLow.size()==beforeUnavailable+1&&fixtureLow.back()["reason"]=="module-or-entrypoint-unavailable"&&fixtureReads==beforeReads);
    fixtureUnavailable=false;fixtureUseOldClassifier=true;fixtureTick=1000;fixtureButtons=0;systemXInputReadbackTickUngated();
    const auto oldLow=fixtureLow.size();const auto oldFocus=fixtureFocus;fixtureTick=2000;fixtureButtons=XINPUT_GAMEPAD_A;++g_xinputTopologyEpoch;systemXInputReadbackTickUngated();
    check("system-readback-old-gate-and-classifier-negative-reproduces-low-leak-and-focus",fixtureLow.size()==oldLow+1&&fixtureLow.back()["reason"]=="buttons-change"&&fixtureFocus==oldFocus+1);
"""
    eager=functions[selected[4]].replace('virtualAdaptationObserveRecord(', 'virtualAdaptationObserveRecordEager(',1).replace('virtualAdaptationFacts()', 'virtualAdaptationFactsEager()')
    tests=r"""
int main(){
    using ymcc::adaptlog::BasicFacts;using ymcc::adaptlog::Fact;
    BasicFacts<3> facts;unsigned builds=0;
    for(unsigned i=0;i<50000;++i)facts.offerLazy({{"model",1}},{{"type",i%3}},"key",[&]{++builds;return json{{"first",i}};});
    check("adaptation-50000-three-types-only-three-sample-builds",builds==3&&facts.status()["knownFacts"]==3&&facts.status()["pendingFacts"]==3);
    facts.offerLazy({{"model",1}},{{"type",0}},"key",[&]{++builds;return json::object();});
    check("adaptation-full-journal-known-type-does-not-build-or-count-drop",builds==3&&facts.status()["boundedDrops"]==0);
    facts.offerLazy({{"model",1}},{{"type",3}},"key",[&]{++builds;return json::object();});
    auto status=facts.status();
    check("adaptation-capacity-drop-is-separate-from-busy-and-prebuild",builds==3&&status["capacityDrops"]==1&&status["busyDrops"]==0&&status["boundedDrops"]==1);
    size_t index=0;Fact first;
    bool taken=facts.take(index,first);facts.finish(index,false);Fact retried;size_t retryIndex=0;
    const bool retry=facts.take(retryIndex,retried);
    check("adaptation-retry-keeps-original-sample-and-pending",taken&&retry&&index==retryIndex&&first.sample==retried.sample&&first.sample["first"]==0&&facts.status()["pendingFacts"]==3);
    facts.finish(retryIndex,true);
    unsigned n=1;bool originals=true;Fact row;
    while(facts.take(index,row)){originals&=row.sample["first"]==n++;facts.finish(index,true);}
    check("adaptation-committed-facts-stay-known-with-zero-pending",originals&&n==3&&facts.status()["knownFacts"]==3&&facts.status()["pendingFacts"]==0&&!facts.pending());
    BasicFacts<8> contexts;
    for(unsigned i=0;i<3;++i)contexts.offerLazy({{"model",i==1?2:1}},{{"type",0}},i==2?"other":"key",[&]{return json{{"seen",true}};});
    check("adaptation-model-and-category-remain-exact-identity",contexts.status()["knownFacts"]==3);
    BasicFacts<2> throwing;bool caught=false;
    try{throwing.offerLazy({},{{"type",1}},"key",[]{throw std::runtime_error("fixture");return json::object();});}catch(...){caught=true;}
    throwing.offerLazy({},{{"type",1}},"key",[&]{return json{{"statusSnapshot",throwing.status()}};});
    check("adaptation-sample-build-outside-lock-and-exception-does-not-reserve-slot",caught&&throwing.status()["knownFacts"]==1&&throwing.status()["pendingFacts"]==1);
    std::barrier gate(8);BasicFacts<16> concurrent;std::vector<std::thread> threads;
    for(unsigned t=0;t<8;++t)threads.emplace_back([&,t]{gate.arrive_and_wait();for(unsigned n=0;n<2000;++n)concurrent.offerLazy({{"model",1}},{{"type",t}},"key",[t]{return json{{"thread",t}};});});
    for(auto& thread:threads)thread.join();
    auto concurrentStatus=concurrent.status();
    check("adaptation-concurrent-accounting-no-capacity-or-eviction",concurrentStatus["capacityDrops"]==0&&concurrentStatus["boundedDrops"]==concurrentStatus["busyDrops"]&&concurrentStatus["knownFacts"].get<unsigned>()<=8&&concurrentStatus["eviction"]==false);
    json detail={{"phase","first"},{"requestId",1},{"payload",{{"large",std::string(8192,'X')},{"nested",json::array({1,2,3})}}},{"startupNonce","transport-secret"}};
    for(unsigned i=0;i<3;++i){detail["phase"]=std::to_string(i);virtualAdaptationObserveRecord("input-host-open-result",detail);virtualAdaptationObserveRecordEager("input-host-open-result",detail);}
    allocationCount=0;tracking=true;
    for(unsigned i=0;i<5000;++i){detail["phase"]=std::to_string(i%3);virtualAdaptationObserveRecord("input-host-open-result",detail);}
    tracking=false;const auto lazyAllocations=allocationCount;allocationCount=0;tracking=true;
    for(unsigned i=0;i<5000;++i){detail["phase"]=std::to_string(i%3);virtualAdaptationObserveRecordEager("input-host-open-result",detail);}
    tracking=false;const auto eagerAllocations=allocationCount;
    check("adaptation-real-observer-duplicate-sample-lazy-control-reduces-allocations",lazyAllocations<eagerAllocations&&virtualAdaptationFacts().status()["knownFacts"]==3);
    bool same=true,secretsRemoved=true;Fact eagerRow,actualRow;size_t eagerIndex=0,actualIndex=0;
    for(unsigned i=0;i<3;++i){same&=virtualAdaptationFacts().take(actualIndex,actualRow)&&virtualAdaptationFactsEager().take(eagerIndex,eagerRow);
        same&=actualRow.model==eagerRow.model&&actualRow.identity==eagerRow.identity&&actualRow.sample==eagerRow.sample;
        secretsRemoved&=!actualRow.sample["producer"].contains("startupNonce");
        virtualAdaptationFacts().finish(actualIndex,true);virtualAdaptationFactsEager().finish(eagerIndex,true);}
    check("adaptation-real-observer-sample-and-identity-match-eager-control",same&&secretsRemoved);
    const auto failuresBefore=g_virtualAdaptationStepBuildFailures.load();
    virtualAdaptationObserveRecord("input-host-command-result",{{"command",17}});
    check("adaptation-real-observer-build-exception-is-explicit",g_virtualAdaptationStepBuildFailures.load()==failuresBefore+1&&virtualAdaptationStatus()["stepBuildFailures"]==failuresBefore+1&&virtualAdaptationStatus()["frameBuildFailures"]==0);
    json slot={{"slot",0},{"stage","target-mismatch"},{"stateAttempted",true},{"pathAttempted",true},{"targetInterfaceAttempted",true},{"targetInterfaceMatched",false},{"indexAttempted",false},{"confirmAttempted",false},{"stateResult",0},{"confirmResult",1167},{"mappedSlot",255}};
    json startup={{"phase","xinput-missing"},{"slotReadback",json::array({slot})}};
    const auto beforeStartup=virtualAdaptationFacts().status()["knownFacts"].get<unsigned>();
    for(unsigned i=0;i<50000;++i){startup["elapsedMs"]=i;startup["slotReadback"][0]["confirmAttempted"]=i%3==2;
        startup["slotReadback"][0]["indexAttempted"]=i%3!=0;virtualAdaptationObserveRecord("input-host-xbox-startup",startup);}
    check("adaptation-real-startup-50000-three-shapes-retained",virtualAdaptationFacts().status()["knownFacts"]==beforeStartup+3);


    const auto cleanupStart=virtualAdaptationFacts().status()["knownFacts"].get<unsigned>();
    json cleanup={{"reason","virtual-target-disabled"},{"closingRequestId",5},{"localCleanupResult","success"},
        {"cleanupEvidence",{{"checks",{{"hostProcessAbsent",true},{"configuredOff",true}}},{"blockers",json::array()},{"unknown",json::array()},
            {"observedTick",100},{"physicalReturnVerified",false}}}};
    virtualAdaptationObserveRecord("input-host-cleanup-evidence",cleanup);
    cleanup["closingRequestId"]=7;virtualAdaptationObserveRecord("input-host-cleanup-evidence",cleanup);
    for(unsigned i=0;i<50000;++i){cleanup["cleanupEvidence"]["observedTick"]=i;virtualAdaptationObserveRecord("input-host-cleanup-evidence",cleanup);}
    check("terminal-cleanup-distinct-closing-requests-not-collapsed-and-repeats-bounded",virtualAdaptationFacts().status()["knownFacts"]==cleanupStart+2);
    cleanup["closingRequestId"]=0;virtualAdaptationObserveRecord("input-host-cleanup-evidence",cleanup);
    cleanup["localCleanupResult"]="failure";cleanup["cleanupEvidence"]["checks"]["hostProcessAbsent"]=false;
    cleanup["cleanupEvidence"]["blockers"]=json::array({"hostProcessAbsent"});virtualAdaptationObserveRecord("input-host-cleanup-evidence",cleanup);
    cleanup["cleanupEvidence"].erase("checks");cleanup["cleanupEvidence"]["unknown"]=json::array({"pipe-snapshot"});virtualAdaptationObserveRecord("input-host-cleanup-evidence",cleanup);
    check("terminal-cleanup-success-failure-and-unknown-shapes-distinct",virtualAdaptationFacts().status()["knownFacts"]==cleanupStart+5);
    json visibility={{"reason","virtual-target-disabled"},{"readback",true},{"snapshotPhase","before-restore"},{"localReleaseAck",true},
        {"shutdownAck",true},{"hostAlive",true},{"physicalHiddenByHidHide",false},{"virtualEndpointAbsent",true}};
    virtualAdaptationObserveRecord("input-host-release-visibility",visibility);
    visibility["localReleaseAck"]=false;visibility["shutdownAck"]=false;visibility["hostAlive"]=false;
    virtualAdaptationObserveRecord("input-host-release-visibility",visibility);
    check("terminal-visibility-same-readback-different-ack-and-host-state-retained",virtualAdaptationFacts().status()["knownFacts"]==cleanupStart+7);
    bool scoped=false,unknownScope=false,originalPreserved=false;Fact terminal;size_t terminalIndex=0;
    const auto& thisWriter=ymcc::sleepfactlog::writerIdentity();
    while(virtualAdaptationFacts().take(terminalIndex,terminal)){
        if(terminal.sample.value("observedFrom","")=="input-host-cleanup-evidence"){
            const auto& request=terminal.identity["cleanupRequestContext"];
            if(request.is_object())scoped|=request["closingRequestId"]==5&&request["writerPid"]==thisWriter.pid&&terminal.sample["operationContextKnown"]==true;
            else unknownScope|=request.is_null()&&terminal.sample["operationContextKnown"]==false;
            originalPreserved|=terminal.sample["producer"].contains("closingRequestId")&&!terminal.sample["producer"].contains("writerProcessCreation100ns");
        }
        virtualAdaptationFacts().finish(terminalIndex,true);
    }
    check("terminal-request-scope-known-only-for-positive-producer-id-and-original-preserved",scoped&&unknownScope&&originalPreserved);
    // Existing frame-context/outcome budget case, parameterized for saturation.
    struct LinearSelectorReference {
        struct Entry {std::uint64_t epoch=0,power=0,source=0,topology=0;unsigned seen=0;};
        std::array<Entry,64> entries{};unsigned known=0;unsigned long long drops=0,unknown=0,selected=0;
        bool select(const ymcc::virtualAdaptation::FrameStamp& s){
            if(!s.epoch){++unknown;return false;}Entry* found=nullptr;
            for(unsigned i=0;i<known;++i){auto& e=entries[i];if(e.epoch==s.epoch&&e.power==s.power&&e.source==s.sourceGeneration&&e.topology==s.topology){found=&e;break;}}
            if(!found){if(known==entries.size()){++drops;return false;}found=&entries[known++];*found={s.epoch,s.power,s.sourceGeneration,s.topology,0};}
            const auto bit=1u<<((s.neutral?1:0)|(s.accepted?2:0)|(s.sourceAdmitted?4:0));
            if(found->seen&bit)return false;found->seen|=bit;++selected;return true;
        }
    };
    using ymcc::virtualAdaptation::FrameStamp;using ymcc::virtualAdaptation::FrameSelector;
    FrameSelector indexed;LinearSelectorReference linear;bool equal=true;FrameStamp frame;
    // Fill with deliberately colliding hashes, verifying exact tuple equality.
    const auto hash=[](const FrameStamp& s){std::uint64_t h=14695981039346656037ull;
        for(auto word:{s.epoch,s.power,s.sourceGeneration,s.topology}){h^=word;h*=1099511628211ull;}h^=h>>32;return h&127u;};
    std::vector<FrameStamp> collisionContexts;frame.epoch=1;frame.power=7;frame.topology=9;const auto targetBucket=hash(frame);
    for(unsigned source=0;collisionContexts.size()<64;++source){frame.sourceGeneration=source;if(hash(frame)==targetBucket)collisionContexts.push_back(frame);}
    for(auto stamp:collisionContexts){equal&=indexed.select(stamp)==linear.select(stamp);}
    auto overflow=frame;overflow.epoch=99;equal&=indexed.select(overflow)==linear.select(overflow);
    for(auto stamp:collisionContexts)for(unsigned flags=0;flags<8;++flags){stamp.neutral=flags&1;stamp.accepted=flags&2;stamp.sourceAdmitted=flags&4;equal&=indexed.select(stamp)==linear.select(stamp);}
    check("virtual-context-collisions-retain-all-64-and-eight-outcomes",equal&&indexed.selected()==512&&indexed.knownContexts()==64&&indexed.capacityDrops()==1);
    for(unsigned i=0;i<100000;++i){auto stamp=collisionContexts[i%64];stamp.epoch=i%5?1:2;stamp.power=i%7?7:8;stamp.topology=i%11?9:10;
        stamp.neutral=i&1;stamp.accepted=i&2;stamp.sourceAdmitted=i&4;if(i%13==0)stamp.epoch=0;
        equal&=indexed.select(stamp)==linear.select(stamp);}
    check("virtual-context-index-matches-linear-rejection-and-exact-tuple-control",equal&&indexed.selected()==linear.selected&&indexed.capacityDrops()==linear.drops&&indexed.unknownDrops()==linear.unknown&&indexed.knownContexts()==linear.known);
    FrameSelector full;for(unsigned i=1;i<=64;++i){FrameStamp stamp;stamp.epoch=i;full.select(stamp);}
    FrameStamp retained;retained.epoch=1;retained.accepted=true;
    check("virtual-context-full-budget-still-allows-new-known-context-outcome",full.select(retained)&&!full.select(retained)&&full.knownContexts()==64);
    FrameStamp newContext;newContext.epoch=65;const auto dropsBefore=full.capacityDrops();allocationCount=0;tracking=true;
    for(unsigned i=0;i<69510;++i){newContext.sourceGeneration=i;full.select(newContext);}
    tracking=false;
    check("virtual-context-69510-saturation-rejections-no-heap-no-eviction",allocationCount==0&&full.capacityDrops()==dropsBefore+69510&&full.knownContexts()==64&&full.selected()==65);
    const auto coverage=virtualAdaptationStatus();
    check("virtual-context-export-exposes-count-limit-and-rejection-scope",coverage["frameMaxContexts"]==64&&coverage["frameKnownContexts"]==virtualAdaptationSelector().knownContexts()&&coverage.contains("frameContextLimitReached")&&coverage["frameCapacityDropScope"].get<std::string>().find("not-unique-input-types")!=std::string::npos);
    unsigned long long indexedCycles=0,linearCycles=0;FrameSelector fast;LinearSelectorReference slow;
    for(unsigned i=1;i<=64;++i){FrameStamp stamp;stamp.epoch=i;fast.select(stamp);slow.select(stamp);}
    ULONG64 begin=0,end=0;const bool beginOk=QueryThreadCycleTime(GetCurrentThread(),&begin)!=0;
    for(unsigned i=0;i<200000;++i){FrameStamp stamp;stamp.epoch=65;stamp.sourceGeneration=i;fast.select(stamp);}
    const bool endOk=QueryThreadCycleTime(GetCurrentThread(),&end)!=0;if(beginOk&&endOk)indexedCycles=end-begin;
    const bool slowBegin=QueryThreadCycleTime(GetCurrentThread(),&begin)!=0;
    for(unsigned i=0;i<200000;++i){FrameStamp stamp;stamp.epoch=65;stamp.sourceGeneration=i;slow.select(stamp);}
    const bool slowEnd=QueryThreadCycleTime(GetCurrentThread(),&end)!=0;if(slowBegin&&slowEnd)linearCycles=end-begin;
    check("virtual-context-saturated-control-matches-rejected-attempt-total",fast.capacityDrops()==slow.drops&&slow.drops==200000);
    const json selectorControl={{"iterations",200000},{"indexedCycles",indexedCycles},{"linearCycles",linearCycles},{"cycleCountersAvailable",beginOk&&endOk&&slowBegin&&slowEnd},{"scope","same-context-budget selector-only;linear exact reference;not whole-app CPU"}};
    unsigned failed=0;for(const auto& item:checks)failed+=!item["pass"].get<bool>();
    std::cout<<json{{"selectedCase","adaptation-facts"},{"checks",checks},{"failures",failed},{"selectorControl",selectorControl},{"duplicateObserverAllocationControl",{{"iterations",5000},{"lazyAllocations",lazyAllocations},{"eagerAllocations",eagerAllocations},{"scope","same source observer; eager-sample-only mutation;not whole-app CPU"}}},{"concurrentStatus",concurrentStatus}}.dump(2)<<std::endl;
    return failed?3:0;
}
"""
    tests=tests.replace('    unsigned failed=0;for(const auto& item:checks)',reader_tests+'\n    unsigned failed=0;for(const auto& item:checks)',1)
    code=prelude+'\n'+'\n'.join(functions.values())+'\n'+eager+'\n'+reader_prelude+'\n'+reader_code+'\n'+tests
    if args.adaptation_export_only:
        export_start='        const auto virtualProcessExport=ymcc::adaptlog::exportRetainedFacts('
        export_end='            {"missingReason","current-process-evidence-export-failed"}});'
        assert main_source.count(export_start)==1 and main_source.count(export_end)==1
        block=main_source[main_source.index(export_start):main_source.index(export_end)+len(export_end)]
        # The optional controller/catalog summary reads application globals.
        # Bind the original export call and file registration on either side.
        summary_start=block.index('        try {\n            auto& summary=availability.at("modelAdaptation")')
        register=block.index('        availability["virtualAdaptation"]["currentProcessExport"]',summary_start)
        block=block[:summary_start]+block[register:]
        template=bound[ROOT/'tools/fixtures/log_frequency_adaptation_export.cpp'].decode('utf-8-sig')
        assert template.count('// ACTUAL_EXPORT_BLOCK')==1
        code=template.replace('// ACTUAL_EXPORT_BLOCK',block,1)
        model_start='        const auto modelFactsProcessExport='
        assert main_source.count(model_start)==1 and template.count('// ACTUAL_MODEL_EXPORT_BLOCK')==1
        model_block=main_source[main_source.index(model_start):main_source.index(export_start)]
        code=code.replace('// ACTUAL_MODEL_EXPORT_BLOCK',model_block,1)
        save(run/'export-binding.json',{'block':block,'sha256':hashlib.sha256(block.encode()).hexdigest(),'productionHeader':ident(ROOT/'native/adaptation_process_export.h'),'scope':'actual logs.exportAll call/add-file/availability with fixture operation;optional controller/catalog summary and full UI excluded'})
    if args.adaptation_selector_only:
        header=bound[ROOT/'native/virtual_adaptation_evidence.h'].decode('utf-8-sig').replace('\r\n','\n')
        original=extract(header,'class FrameSelector {')
        metadata_start=original.index('    // First capacity rejection per outcome shape only.')
        metadata_end=original.index('public:',metadata_start)
        original=original[:metadata_start]+original[metadata_end:]
        export_start=original.index('public:')+len('public:')
        export_end=original.index('    bool select(const FrameStamp& s) noexcept {',export_start)
        original=original[:export_start]+'\n'+original[export_end:]
        rejection_start=original.index('                if(used==contexts_.size()){')
        rejection=extract(original[rejection_start:],'                if(used==contexts_.size()){')
        original=original[:rejection_start]+original[rejection_start:].replace(rejection,'                if(used==contexts_.size()){++capacity_;return false;}',1)
        original=original.replace('class FrameSelector {','class FrameSelectorBefore {',1)
        control='namespace ymcc::virtualAdaptation {\n'+original+';\n}\n'
        put(run/'selector-before-control.inc',control.encode())
        actual_receipt=extract(observer,'static void virtualAdaptationFrameReceipt(')
        template=bound[ROOT/'tools/fixtures/log_frequency_frame_context.cpp'].decode('utf-8-sig')
        assert template.count('// ORIGINAL_SELECTOR_CONTROL')==1 and template.count('// ACTUAL_ADAPTATION_FUNCTIONS')==1
        code=template.replace('// ORIGINAL_SELECTOR_CONTROL',control,1).replace('// ACTUAL_ADAPTATION_FUNCTIONS','\n'.join(functions.values())+'\n'+actual_receipt,1)
        save(run/'selector-binding.json',{'controlSha256':hashlib.sha256(control.encode()).hexdigest(),
            'controlAdaptation':'remove only new capacity first-witness metadata,export API and reject-capture branch;old exact select algorithm retained',
            'actualProjectionSha256':hashlib.sha256(functions['static json virtualAdaptationContextEvidence('].encode()).hexdigest(),
            'actualReceiptSha256':hashlib.sha256(actual_receipt.encode()).hexdigest(),
            'scope':'complete actual selector+existing receipt observer/status with cached fixture machine and simulated source leaf;no devices'})
    cpp=run/'log-frequency-harness.cpp';exe=run/'log-frequency-harness.exe';put(cpp,code.encode())
    node=pathlib.Path('C:/Users/DaVe/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe')
    if not node.is_file():
        import shutil
        runtime=shutil.which('node.exe')
        if not runtime:raise FileNotFoundError('Node runtime unavailable for adaptation fixture')
        node=pathlib.Path(runtime)
    toolchain=ROOT/'tools/fixtures/hc_reviewed_calibration/toolchain.mjs';vcvars=pathlib.Path('C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat')
    env_script='import {calibrationToolchainPreamble} from "./tools/fixtures/hc_reviewed_calibration/toolchain.mjs";process.stdout.write(calibrationToolchainPreamble(process.argv[1]));'
    env=subprocess.run([str(node),'--input-type=module','-e',env_script,str(vcvars)],cwd=ROOT,capture_output=True,timeout=min(15,deadline-time.monotonic()))
    put(run/'environment.stdout.raw',env.stdout);put(run/'environment.stderr.raw',env.stderr)
    if env.returncode:return env.returncode
    command=env.stdout.decode()+f'where cl.exe > "{run / "compiler-paths.txt"}"\r\nwhere link.exe > "{run / "linker-paths.txt"}"\r\ncl /nologo /std:c++20 /utf-8 /EHsc /MT /O2 /sourceDependencies "{run / "dependencies.json"}" "{cpp}" /I"{run}" /Fo"{run / "harness.obj"}" /Fe"{exe}"\r\nexit /b %errorlevel%\r\n'
    if args.adaptation_export_only:
        command=command.replace('cl /nologo ','cl /nologo /bigobj ',1)
    batch=run/'build.cmd';put(batch,command.encode())
    build=subprocess.run(['cmd.exe','/d','/c',str(batch)],cwd=run,capture_output=True,timeout=min(75,deadline-time.monotonic()))
    put(run/'compile.stdout.raw',build.stdout);put(run/'compile.stderr.raw',build.stderr)
    tools=[ident(p) for p in [pathlib.Path(sys.executable),node,vcvars,toolchain,pathlib.Path(os.environ.get('SystemRoot','C:/Windows'))/'System32/cmd.exe']]
    for name in ['compiler-paths.txt','linker-paths.txt']:
        for path in (run/name).read_text().splitlines():
            if pathlib.Path(path).is_file():tools.append(ident(pathlib.Path(path)))
    save(run/'tool-identity.json',{'tools':tools,'compilerExitCode':build.returncode})
    if build.returncode:print(build.stdout.decode(errors='replace')+build.stderr.decode(errors='replace'));return build.returncode
    result=subprocess.run([str(exe)]+([str(run/'fixtures')]+(['--index-only'] if args.adaptation_export_boundary=='index' else ['--model-only'] if args.adaptation_export_boundary=='model' else ['--facts-rejected-only'] if args.adaptation_export_boundary=='facts-rejected' else ['--signals-rejected-only'] if args.adaptation_export_boundary=='signals-rejected' else ['--facts-rejected-resume'] if args.adaptation_export_boundary=='facts-rejected-resume' else []) if args.adaptation_export_only else ['--guide-only'] if args.adaptation_selector_boundary=='guide' else []),cwd=run,capture_output=True,timeout=min(45 if args.adaptation_selector_only else 20,deadline-time.monotonic()))
    put(run/'result.stdout.raw',result.stdout);put(run/'result.stderr.raw',result.stderr)
    report=json.loads(result.stdout);report['nativeExitCode']=result.returncode
    report['sourceStable']=all(p.read_bytes()==b for p,b in bound.items());report['boundInputs']=[ident(p) for p in files]
    report['executable']=ident(exe);report['generatedCpp']=ident(cpp);report['rawResult']=ident(run/'result.stdout.raw');report['compileDependencies']=ident(run/'dependencies.json');report['runDirectory']=str(run)
    report['checksActuallyExecuted']=len(report['checks']);report['defaultSuiteExecuted']=False;report['productOrHardwareExecuted']=False;report['wallMs']=(time.monotonic()-started)*1000
    save(run/'result.json',report);save(output/'report.json',report);print(json.dumps(report,ensure_ascii=False,indent=2))
    return result.returncode if report['sourceStable'] else 4

def run_decky_mode_health_case(args):
    # Directed original log-frequency writer; ordinary/default suite stays separate.
    phase=getattr(args,'decky_log_phase',None)
    if phase not in (None,'memo-exception','memo-last-commit','jsonl-boundary','failure-counters','loader-lifecycle','lossless-action-trace'):raise ValueError('unknown original Decky logging phase')
    phaseInputs={ROOT/'native/log_jsonl_boundary.h':(ROOT/'native/log_jsonl_boundary.h').read_bytes()}
    phaseInputs[ROOT/'native/decky_sidebar_diagnostics.h']=(ROOT/'native/decky_sidebar_diagnostics.h').read_bytes()
    import ast, shutil, time
    started=time.monotonic()
    output=args.output_dir.resolve();output.mkdir(parents=True,exist_ok=True)
    run=output/('run-'+datetime.datetime.now().strftime('%Y%m%d-%H%M%S')+'-'+str(os.getpid()))
    run.mkdir(exist_ok=False)
    def put(p,b):
        with p.open('xb') as stream:stream.write(b)
    def save(p,value):put(p,(json.dumps(value,ensure_ascii=False,indent=2)+'\n').encode())
    def ident(p):
        p=pathlib.Path(p);data=p.read_bytes();return {'path':str(p.resolve()),'bytes':len(data),'sha256':hashlib.sha256(data).hexdigest()}
    source_file=ROOT/'native/main.cpp';raw=source_file.read_bytes();source=raw.decode('utf-8-sig').replace('\r\n','\n')
    own_file=pathlib.Path(__file__);own=own_file.read_bytes();tree=ast.parse(own.decode('utf-8-sig'))
    main_fn=next(node for node in tree.body if isinstance(node,ast.FunctionDef) and node.name=='main')
    original=next(node.value.value for node in main_fn.body if isinstance(node,ast.Assign) and any(isinstance(target,ast.Name) and target.id=='tests' for target in node.targets))
    original_decky=original[original.index('        const auto beforeDecky='):original.index('        bool survived=true;try{recordInspection')]
    original_sink=original[original.index('    reset(root,L"decky-sink-recovery");'):original.index('    {\n    reset(root,L"model-adaptation");')]
    signatures=['static std::string W2U(const wchar_t* w, int len = -1) {',
                'static std::string W2U(const std::wstring& w) {',
                'static void rotateOneLogFile(const std::wstring& path, unsigned long long maxBytes) {',
                'static std::wstring deckySidebarLogPath() {',
                'static void deckySidebarDiagnostic(const char* event,const json& detail,bool force,const ymcc::steamfailure::FailureContext* failure) {']
    functions=[extract(source,signature) for signature in signatures]
    prelude=r'''
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <algorithm>
#include <atomic>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <map>
#include <mutex>
#include <string>
#include <vector>
#include "json.hpp"
#include "decky_sidebar_diagnostics.h"
#include "log_snapshot_state.h"
#include "log_jsonl_boundary.h"
using json=nlohmann::json;
namespace fspath=std::filesystem;
static std::wstring g_testRoot;
static const std::wstring POWER_CONTROL_DIR=L"isolated-log-fixture";
static std::atomic<unsigned long long> g_powerGeneration{1};
static bool g_detail=false;
static unsigned detailRows=0;
static bool domainLogEnabled(const char*) {return g_detail;}
static void appendNativeLifecycleLog(const char*,const json&) {++detailRows;}
static std::wstring yemancc_data_dir(){return g_testRoot;}
static std::string nativeLifecycleTimestamp(){return "2000-01-01T00:00:00.000";}
static unsigned long long recoveryStateOwnProcessStartKey(){FILETIME born{},end{},kernel{},user{};if(!GetProcessTimes(GetCurrentProcess(),&born,&end,&kernel,&user))return 0;return (static_cast<unsigned long long>(born.dwHighDateTime)<<32)|born.dwLowDateTime;}
static void deckySidebarDiagnostic(const char*,const json&,bool,const ymcc::steamfailure::FailureContext* = nullptr);
static json checks=json::array();
static void check(const char* name,bool pass){checks.push_back({{"name",name},{"pass",pass}});}
static std::vector<json> readRows(const wchar_t* name){std::ifstream input(fspath::path(g_testRoot)/name);std::vector<json> rows;for(std::string line;std::getline(input,line);)if(!line.empty())rows.push_back(json::parse(line));return rows;}
static void reset(const fspath::path& root,const wchar_t* name){g_testRoot=(root/name).wstring();fspath::create_directories(g_testRoot);++g_powerGeneration;detailRows=0;g_detail=false;}
'''
    tests=r'''
int wmain(int argc,wchar_t** argv){
    if(argc!=2)return 2;const fspath::path root(argv[1]);
    for(const bool detailed:{false,true}){
        reset(root,detailed?L"old-controls-on":L"old-controls-off");g_detail=detailed;
/*ORIGINAL_DECKY*/
    }
/*ORIGINAL_SINK*/
    reset(root,L"menu-reuse");
    json menuCheck={{"scope","steam-menu-completion"},{"source","ymcc-steam-button"},{"attempted",true},
        {"connectionRequested",false},{"readSlotWaitMs",0u},{"readCoalesced",false},{"readInFlight",false},
        {"readReusedHealthy",true}};
    deckySidebarDiagnostic("connection-check",menuCheck,true);
    menuCheck["source"]="ymcc-quick-access";
    deckySidebarDiagnostic("connection-check",menuCheck,true);
    menuCheck["readReusedHealthy"]=false;
    deckySidebarDiagnostic("connection-check",menuCheck,true);
    menuCheck["scope"]="qam-open";menuCheck["source"]="probe-result";menuCheck["readReusedHealthy"]=true;
    deckySidebarDiagnostic("connection-check",menuCheck,true);
    const auto menuRows=readRows(L"decky-sidebar.log");
    check("menu-reuse-no-extra-rows",menuRows.size()==4);
    check("menu-reuse-main",menuRows.size()==4&&menuRows[0].value("readReusedHealthy",false));
    check("menu-reuse-quick",menuRows.size()==4&&menuRows[1].value("readReusedHealthy",false));
    check("menu-reuse-false-and-probe-omitted",menuRows.size()==4&&!menuRows[2].contains("readReusedHealthy")&&!menuRows[3].contains("readReusedHealthy"));
    reset(root,L"manual-open");
    menuCheck.erase("readReusedHealthy");
    menuCheck["manualOpen"]=true;
    deckySidebarDiagnostic("connection-check",menuCheck,true);
    menuCheck["scope"]="steam-menu-completion";menuCheck["source"]="ymcc-quick-access";
    deckySidebarDiagnostic("connection-check",menuCheck,true);
    menuCheck["source"]="ymcc-steam-button";menuCheck["manualOpen"]=false;
    deckySidebarDiagnostic("connection-check",menuCheck,true);
    menuCheck["manualOpen"]=1;
    deckySidebarDiagnostic("connection-check",menuCheck,true);
    const auto manualRows=readRows(L"decky-sidebar.log");
    check("manual-open-no-extra-rows",manualRows.size()==4);
    check("manual-open-quick-true",manualRows.size()==4&&manualRows[1].value("manualOpen",false));
    check("manual-open-steam-false",manualRows.size()==4&&!manualRows[2].value("manualOpen",true));
    check("manual-open-probe-and-nonboolean-omitted",manualRows.size()==4&&!manualRows[0].contains("manualOpen")&&!manualRows[3].contains("manualOpen"));
    reset(root,L"cached-mode");
    json healthy={{"elapsedMs",0u},{"modeReadPath","budget-cache"},{"reason",""},{"launchMode","bigpicture"},{"modeKnown",true},{"modeRunning",true},{"modeIdentityConfirmed",true},
        {"deckyBackendKnown",true},{"deckyBackendConnected",true},{"deckyClientKnown",true},{"deckyClientConnected",true},{"deckyHooksKnown",true},{"deckyHooksInstalled",true},
        {"deckyClientCheckingKnown",true},{"deckyClientChecking",false},{"steamPid",37u},{"steamBirth","400"},{"proofStage","registry-account"}};
    for(unsigned i=0;i<128;++i)deckySidebarDiagnostic("steam-mode-read",healthy,true);
    const auto observedHealthyRows=readRows(L"decky-sidebar.log").size();
    check("decky-healthy-cached-mode-repetition-bounded",observedHealthyRows==1);
    auto count=readRows(L"decky-sidebar.log").size();healthy["steamPid"]=38u;healthy["steamBirth"]="401";deckySidebarDiagnostic("steam-mode-read",healthy,true);
    check("decky-healthy-new-steam-birth-retained",readRows(L"decky-sidebar.log").size()==count+1);
    count=readRows(L"decky-sidebar.log").size();++g_powerGeneration;deckySidebarDiagnostic("steam-mode-read",healthy,true);
    check("decky-healthy-same-payload-new-power-retained",readRows(L"decky-sidebar.log").size()==count+1);
    auto live=healthy;live["modeReadPath"]="live-path";live["elapsedMs"]=7u;count=readRows(L"decky-sidebar.log").size();
    for(unsigned i=0;i<2;++i)deckySidebarDiagnostic("steam-mode-read",live,true);
    check("decky-real-read-duration-each-preserved-without-time-threshold",readRows(L"decky-sidebar.log").size()==count+2);
    count=readRows(L"decky-sidebar.log").size();live["elapsedMs"]=0u;for(unsigned i=0;i<2;++i)deckySidebarDiagnostic("steam-mode-read",live,true);
    auto zeroRows=readRows(L"decky-sidebar.log");
    check("decky-two-zero-ms-live-reads-kept-with-source",zeroRows.size()==count+2&&zeroRows[count]["modeReadPath"]=="live-path"&&zeroRows.back()["modeReadPath"]=="live-path");
    for(const auto& label:std::vector<json>{nullptr,true,"private-path","pre-live","budget-paused","budget-cache "}) {
        auto probe=healthy;probe["modeReadPath"]=label;count=readRows(L"decky-sidebar.log").size();
        for(unsigned i=0;i<2;++i)deckySidebarDiagnostic("steam-mode-read",probe,true);
        const auto rows=readRows(L"decky-sidebar.log");const bool valid=label=="pre-live"||label=="budget-paused";
        check("decky-non-cache-or-unrecognized-source-not-deduplicated",rows.size()==count+2&&rows.back().contains("modeReadPath")==valid);
    }
    auto legacy=healthy;legacy.erase("modeReadPath");count=readRows(L"decky-sidebar.log").size();
    for(unsigned i=0;i<2;++i)deckySidebarDiagnostic("steam-mode-read",legacy,true);
    check("decky-legacy-zero-ms-does-not-assert-cache",readRows(L"decky-sidebar.log").size()==count+2&&!readRows(L"decky-sidebar.log").back().contains("modeReadPath"));
    count=readRows(L"decky-sidebar.log").size();healthy["elapsedMs"]=0u;for(unsigned i=0;i<2;++i)deckySidebarDiagnostic("steam-mode-read",healthy,true);
    check("decky-cached-health-reentry-after-real-read-retained-once",readRows(L"decky-sidebar.log").size()==count+1);
    auto failed=healthy;failed["modeKnown"]=false;failed["reason"]="steam-session-unconfirmed";count=readRows(L"decky-sidebar.log").size();
    for(unsigned i=0;i<2;++i)deckySidebarDiagnostic("steam-mode-read",failed,true);
    check("decky-mode-failure-evidence-never-health-suppressed",readRows(L"decky-sidebar.log").size()==count+2);
    count=readRows(L"decky-sidebar.log").size();for(unsigned i=0;i<2;++i)deckySidebarDiagnostic("steam-mode-read",healthy,true);
    check("decky-health-return-after-failure-retained-once",readRows(L"decky-sidebar.log").size()==count+1);
    count=readRows(L"decky-sidebar.log").size();healthy["deckyBackendConnected"]=false;deckySidebarDiagnostic("steam-mode-read",healthy,true);healthy["deckyBackendConnected"]=true;deckySidebarDiagnostic("steam-mode-read",healthy,true);
    check("decky-official-channel-loss-and-return-both-retained",readRows(L"decky-sidebar.log").size()==count+2);
    count=readRows(L"decky-sidebar.log").size();healthy["proofStage"]="ui-account";deckySidebarDiagnostic("steam-mode-read",healthy,true);
    check("decky-healthy-proof-source-change-retained",readRows(L"decky-sidebar.log").size()==count+1);
    auto unknown=healthy;unknown["deckyHooksKnown"]="unknown";count=readRows(L"decky-sidebar.log").size();for(unsigned i=0;i<2;++i)deckySidebarDiagnostic("steam-mode-read",unknown,true);
    check("decky-malformed-or-unknown-health-not-promoted-to-cache",readRows(L"decky-sidebar.log").size()==count+2);
    auto noDuration=healthy;noDuration.erase("elapsedMs");auto signedZero=healthy;signedZero["elapsedMs"]=0;count=readRows(L"decky-sidebar.log").size();
    for(unsigned i=0;i<2;++i){deckySidebarDiagnostic("steam-mode-read",noDuration,true);deckySidebarDiagnostic("steam-mode-read",signedZero,true);}
    check("decky-missing-or-untyped-cache-duration-not-invented",readRows(L"decky-sidebar.log").size()==count+4);
    ymcc::steamfailure::FailureContext context;context.actionId=31;context.operation=ymcc::steamfailure::Operation::Reconnect;
    const json trace={{"ok",false},{"steamFailure",ymcc::steamfailure::native(ymcc::steamfailure::Domain::WinHttp,12002,ymcc::steamfailure::SourceStage::Receive)}};
    count=readRows(L"decky-sidebar.log").size();for(unsigned i=0;i<2;++i)deckySidebarDiagnostic("steam-recovery-trace",trace,true,&context);
    check("decky-failure-action-correlation-writes-are-unchanged",readRows(L"decky-sidebar.log").size()==count+2&&readRows(L"decky-sidebar.log").back()["actionId"]=="31");
    reset(root,L"backend-probe-gap");
    auto gap=healthy;gap["modeReadPath"]="live-path";gap["deckyBackendKnown"]=false;gap.erase("deckyBackendConnected");
    const std::vector<json> gapValues={"document-ineligible","loader-not-present","version-unavailable","version-unreviewed","probe-read-failed",nullptr,true,"PRIVATE URL / token","socket-closed"};
    for(size_t i=0;i<gapValues.size();++i){
        gap["deckyBackendProbeGap"]=gapValues[i];deckySidebarDiagnostic("steam-mode-read",gap,true);
        const auto row=readRows(L"decky-sidebar.log").back();
        check("decky-backend-gap-vocabulary-and-no-connection-proof",(i<5?row.value("deckyBackendProbeGap",json())==gapValues[i]:!row.contains("deckyBackendProbeGap"))&&
              row.value("deckyBackendKnown",true)==false&&!row.contains("deckyBackendConnected")&&!row.contains("deckyBackendState"));
    }
    gap["deckyBackendProbeGap"]="version-unavailable";gap["deckyBackendState"]="socket-open";
    deckySidebarDiagnostic("steam-mode-read",gap,true);
    check("decky-backend-gap-cannot-contradict-existing-receipt",!readRows(L"decky-sidebar.log").back().contains("deckyBackendProbeGap"));
    gap.erase("deckyBackendState");
    gap["launchMode"]="desktop";gap["deckyBackendProbeGap"]="version-unavailable";deckySidebarDiagnostic("steam-mode-read",gap,true);
    check("decky-backend-gap-only-for-bigpicture",!readRows(L"decky-sidebar.log").back().contains("deckyBackendProbeGap"));
    check("decky-backend-gap-keeps-existing-one-row-per-live-read",readRows(L"decky-sidebar.log").size()==gapValues.size()+2);
    reset(root,L"mode-sink-recovery");g_testRoot+=L"\\missing";deckySidebarDiagnostic("steam-mode-read",healthy,true);fspath::create_directories(g_testRoot);deckySidebarDiagnostic("steam-mode-read",healthy,true);
    check("decky-healthy-failed-write-does-not-consume-first-evidence",readRows(L"decky-sidebar.log").size()==1);
    unsigned failures=0;for(const auto& row:checks)failures+=!row["pass"].get<bool>();
    std::cout<<json{{"selectedCase","decky-mode-health"},{"checks",checks},{"failures",failures},{"originalDeckyControls",7},{"cachedHealthyObservations",128},{"actualHealthyRows",observedHealthyRows},{"scope","EXTRACTED_REAL_DECKY_WRITER_AND_ROTATION;ISOLATED_REAL_FILES;NO_STEAM_OR_PRODUCT"}}.dump(2)<<std::endl;
    return failures?3:0;
}
'''.replace('/*ORIGINAL_DECKY*/',original_decky).replace('/*ORIGINAL_SINK*/',original_sink)
    if phase=='lossless-action-trace':
        for p in [ROOT/'native/decky_sidebar_diagnostics.h',ROOT/'native/log_snapshot_state.h',
                  ROOT/'native/decky_frontend_state.h',ROOT/'native/steam_failure_diagnostics.h',
                  ROOT/'deps/json/json.hpp',ROOT/'src/bridge/losslessScaling.ts',ROOT/'src/bridge/deckyLosslessState.ts',
                  ROOT/'tools/decky_sidebar_lossless_resilience_selftest.mjs']:
            phaseInputs[p]=p.read_bytes()
        vm=subprocess.run(['node',str(ROOT/'tools/decky_sidebar_lossless_resilience_selftest.mjs'),'--case',
            'action trace links two identical failures and one timeout without changing actions'],cwd=ROOT,
            env=dict(os.environ,YMCC_DECKY_ARTIFACT_ROOT=str(run)),capture_output=True,timeout=30)
        put(run/'vm.stdout',vm.stdout);put(run/'vm.stderr',vm.stderr)
        if vm.returncode:raise RuntimeError('Lossless trace VM failed: '+str(run))
        trace=run/'validation/lossless-action-traces.jsonl'
        phaseInputs[trace]=trace.read_bytes()
        registration=extract(source,'ipc_on("deckySidebar.mirrorDiagnostic", [](const json& args) -> json {')
        declaration=next(line for line in source.splitlines() if line.startswith('static void deckySidebarDiagnostic(') and line.endswith(';'))
        prelude=prelude.replace('static void deckySidebarDiagnostic(const char*,const json&,bool,const ymcc::steamfailure::FailureContext* = nullptr);',declaration)
        tests=r'''
int wmain(int argc,wchar_t** argv){
    if(argc!=2)return 2;
    const fspath::path root(argv[1]);
    json (*deliver)(const json&)=nullptr;
    const auto ipc_on=[&](const char*,json (*handler)(const json&)){deliver=handler;};
    /*REGISTRATION*/);
    std::ifstream input(root.parent_path()/L"validation/lossless-action-traces.jsonl");
    std::vector<json> events;
    for(std::string line;std::getline(input,line);)events.push_back(json::parse(line));
    if(!deliver||events.size()!=7)return 3;
    const auto log=L"decky-sidebar.log";
    reset(root,L"legacy");
    for(unsigned i=0;i<4;++i){
        auto legacy=events[i];legacy.erase("actionTraceV1");
        check("legacy-handler-admitted",deliver(legacy)==true);
    }
    check("identical-legacy-pair-deduped",readRows(log).size()==2);
    reset(root,L"traced");
    for(unsigned i=0;i<6;++i)check("traced-handler-admitted",deliver(events[i])==true);
    const auto first=readRows(log);
    check("two-identical-failures-and-timeout-preserved",first.size()==6);
    {
        std::ofstream pad(fspath::path(g_testRoot)/log,std::ios::app|std::ios::binary);
        const auto filler=json{{"fixturePadding",std::string(4096,'x')}}.dump();
        for(unsigned i=0;i<256;++i)pad<<filler<<"\n";
        pad.close();check("rotation-fixture-written",pad.good());
    }
    check("late-handler-admitted",deliver(events[6])==true);
    const auto older=readRows(L"decky-sidebar.log.1"),active=readRows(log);
    check("active-and-rotated-counts",older.size()==262&&active.size()==1);
    bool fields=older.size()==262&&active.size()==1;
    for(unsigned i=0;i<7&&fields;++i){
        const auto& row=i<6?older[i]:active[0];
        for(const auto& kv:events[i].items())fields=fields&&row.contains(kv.key())&&row.at(kv.key())==kv.value();
        fields=fields&&row.at("processPid")==GetCurrentProcessId()&&row.at("writerProcessCreation100ns")==std::to_string(recoveryStateOwnProcessStartKey());
    }
    check("all-trace-fields-and-writer-retained",fields);
    check("no-detailed-sink-activity",detailRows==0);
    unsigned failures=0;for(const auto& row:checks)failures+=!row["pass"].get<bool>();
    std::cout<<json{{"selectedCase","decky-mode-health"},{"selectedPhase","lossless-action-trace"},
        {"checks",checks},{"failures",failures},{"scope","VM requests, extracted IPC handler and real file writer, isolated path, synthetic rotation pressure; no product or device"}}.dump();
    return failures?4:0;
}
'''.replace('/*REGISTRATION*/',registration)
    if phase=='loader-lifecycle':
        for p in [ROOT/'native/decky_sidebar_diagnostics.h',ROOT/'native/log_snapshot_state.h',ROOT/'native/decky_frontend_state.h',ROOT/'native/steam_failure_diagnostics.h',ROOT/'deps/json/json.hpp']:
            phaseInputs[p]=p.read_bytes()
        export_start=source.index(r'        addRotated(dataDir + L"\\decky-sidebar.log");')
        export_end=source.index(r'        addRotated(dataDir + L"\\steam-launch.log");',export_start)
        tests=r'''
int wmain(int argc,wchar_t** argv){
    if(argc!=2)return 2;const fspath::path root(argv[1]);
    const auto retained=L"decky-loader-lifecycle.log",backup=L"decky-loader-lifecycle.log.1",ordinary=L"decky-sidebar.log";
    const auto blockWrite=[](const wchar_t* name){fspath::create_directory(fspath::path(g_testRoot)/name);};
    const auto fill=[](const wchar_t* name,size_t bytes){
        std::ofstream out(fspath::path(g_testRoot)/name,std::ios::binary|std::ios::trunc);
        out<<json{{"testPadding",std::string(bytes,'x')}}.dump()<<'\n';
    };
    const auto emit=[](const json& detail){deckySidebarDiagnostic("bootstrap-watch",detail,false);};
    const auto readMode=[](unsigned duration){deckySidebarDiagnostic("steam-mode-read",{{"modeReadPath","live-path"},{"elapsedMs",duration}},true);};
    const json exit={{"scope","loader-exit"},{"bootstrapStage","loader-exited"},{"pid",125u},{"error",42u},
        {"loaderUptimeMs",1250u},{"crashFailures",1u},{"loaderPath","must-not-retain"},{"steamDirectory","must-not-retain"}};
    const json start={{"scope","loader-stop"},{"bootstrapStage","loader-stop-started"},{"pid",125u},
        {"loaderBirth100ns","123456789"},{"loaderStopCause","launch-policy-blocked"}};
    auto finish=start;finish["bootstrapStage"]="loader-stop-finished";finish["loaderStopRootExited"]=true;
    finish["loaderStopJobEmptyConfirmed"]=false;finish["loaderStopExitKnown"]=true;finish["loaderStopExitCode"]=42u;
    reset(root,L"isolated-rotation");
    const auto dir=fspath::path(g_testRoot);
    readMode(1u);
    emit({{"scope","loader-environment"},{"bootstrapStage","loader-temp-prepared"},{"pid",125u}});
    emit({{"scope","loader-stop"},{"bootstrapStage","loader-exited"},{"pid",125u}});
    auto withoutPid=exit;withoutPid["pid"]=0u;emit(withoutPid);
    check("loader-retention-unrelated-or-invalid-does-not-open-sink",!fspath::exists(dir/retained));
    emit(exit);emit(start);emit(start);emit(finish);
    const auto rows=readRows(retained);
    check("loader-retention-exit-and-two-stop-receipts",rows.size()==3&&rows[0]["error"]==42u&&rows[0]["loaderUptimeMs"]==1250u&&
        rows[1]["loaderStopCause"]=="launch-policy-blocked"&&rows[1]["loaderBirth100ns"]=="123456789"&&
        rows[2]["loaderStopExitCode"]==42u&&rows[2]["loaderStopRootExited"]==true&&rows[2]["loaderStopJobEmptyConfirmed"]==false);
    check("loader-retention-minimal-fields-and-writer-identity",rows.size()==3&&rows[0]["processPid"]==GetCurrentProcessId()&&
        rows[0].contains("writerProcessCreation100ns")&&rows[0].contains("nativePowerGeneration")&&rows[0].contains("time")&&
        !rows[0].contains("loaderPath")&&!rows[0].contains("steamDirectory")&&!rows[0].contains("powerControlDirectory"));
    const auto both=readRows(ordinary);
    check("retention-result-only-on-ordinary-loader-rows",both.size()>=3&&
        std::count_if(both.begin(),both.end(),[](const auto& v){return v.value("loaderRetentionV1","")=="flushed";})==3&&
        std::none_of(rows.begin(),rows.end(),[](const auto& v){return v.contains("loaderRetentionV1");}));
    for(unsigned i=0;i<2;++i){fill(ordinary,1024u*1024u);readMode(i);}
    check("loader-retention-survives-two-ordinary-rotations",fspath::exists(dir/L"decky-sidebar.log.1")&&readRows(ordinary).size()==1&&rows.size()==3&&readRows(retained)==rows);
    fill(retained,256u*1024u);emit(exit);
    const auto rotated=readRows(retained);
    check("loader-retention-rotates-own-active",rotated.size()==1&&rotated[0].value("bootstrapStage",std::string{})=="loader-exited"&&fspath::exists(dir/backup));
    fill(retained,256u*1024u);emit(finish);
    const auto active=readRows(retained),previous=readRows(backup);
    check("loader-retention-replaces-backup-and-appends-active",active.size()==1&&active[0].value("bootstrapStage",std::string{})=="loader-stop-finished"&&previous.size()==1&&previous[0].contains("testPadding"));
    reset(root,L"retained-unavailable");blockWrite(retained);emit(exit);
    const auto regular=readRows(ordinary);
    check("loader-retention-open-failure-keeps-ordinary-receipt",regular.size()==1&&regular[0]["bootstrapStage"]=="loader-exited");
    check("retention-directory-refusal-visible",regular.size()==1&&
        (regular[0].value("loaderRetentionV1","")=="size-failed"||regular[0].value("loaderRetentionV1","")=="append-failed"));
    reset(root,L"rotation-refused");blockWrite(backup);fill(retained,256u*1024u);
    const auto path=fspath::path(g_testRoot)/retained;
    const auto originalSize=fspath::file_size(path);
    emit(start);
    check("loader-retention-rotation-refusal-does-not-grow-or-skip-ordinary",fspath::file_size(path)==originalSize&&readRows(ordinary).size()==1);
    const auto refused=readRows(ordinary);
    check("retention-rotation-failure-visible",refused.size()==1&&refused[0].value("loaderRetentionV1","")=="rotation-failed");
    reset(root,L"ordinary-unavailable");blockWrite(ordinary);emit(finish);
    const auto kept=readRows(retained);
    check("loader-retention-independent-of-ordinary-open-failure",kept.size()==1&&kept[0]["bootstrapStage"]=="loader-stop-finished");
    const std::wstring dataDir=L"fixture";std::vector<std::wstring> exported;
    auto addFile=[&](const std::wstring& name){exported.push_back(name);};
    auto addRotated=[&](const std::wstring& name){addFile(name);addFile(name+L".1");addFile(name+L".prev");addFile(name+L".previous");};
/*ACTUAL_DECKY_EXPORT*/
    check("loader-retention-both-files-in-export-list",std::count(exported.begin(),exported.end(),dataDir+L"\\decky-loader-lifecycle.log")==1&&
        std::count(exported.begin(),exported.end(),dataDir+L"\\decky-loader-lifecycle.log.1")==1);
    unsigned failures=0;for(const auto& row:checks)failures+=!row["pass"].get<bool>();
    std::cout<<json{{"selectedCase","decky-mode-health"},{"selectedPhase","loader-lifecycle"},{"checks",checks},{"failures",failures}}.dump(2)<<std::endl;
    return failures?3:0;
}
'''.replace('/*ACTUAL_DECKY_EXPORT*/',source[export_start:export_end])
    if phase in ('memo-exception','memo-last-commit','jsonl-boundary','failure-counters'):
        fixture=ROOT/'tools/fixtures/log_frequency_decky_memo_exception.inc'
        paths=[fixture,ROOT/'tools/input_pipe_test_allocation_fault.h',ROOT/'native/log_snapshot_state.h',ROOT/'native/log_jsonl_boundary.h',ROOT/'native/decky_sidebar_diagnostics.h',ROOT/'native/decky_frontend_state.h',ROOT/'native/steam_failure_diagnostics.h',ROOT/'deps/json/json.hpp']
        phaseInputs={p:p.read_bytes() for p in paths}
        prelude=prelude.replace('#include "json.hpp"','#include "input_pipe_test_allocation_fault.h"\n#include <thread>\n#include "json.hpp"',1)
        prelude=prelude.replace('static std::wstring yemancc_data_dir(){return g_testRoot;}','''enum class FaultSite {none,path,timestamp};
static FaultSite fixtureFault=FaultSite::none;static unsigned fixtureFaults=0;
static std::wstring yemancc_data_dir(){if(fixtureFault==FaultSite::path){++fixtureFaults;ymcc::testing::allocationFault::failAfter(0);}return g_testRoot;}''',1)
        prelude=prelude.replace('static std::string nativeLifecycleTimestamp(){return "2000-01-01T00:00:00.000";}','''static std::string nativeLifecycleTimestamp(){if(fixtureFault==FaultSite::timestamp){++fixtureFaults;ymcc::testing::allocationFault::failAfter(0);return std::string(128,'T');}return "2000-01-01T00:00:00.000";}''',1)
        tests=phaseInputs[fixture].decode('utf-8-sig').replace('\r\n','\n')
        if phase=='jsonl-boundary':
            prelude='#define YMCC_DECKY_JSONL_BOUNDARY_ONLY 1\n'+prelude
            prelude=prelude.replace('static std::wstring yemancc_data_dir(){','static unsigned boundaryPathQueries=0;\nstatic std::wstring yemancc_data_dir(){++boundaryPathQueries;',1)
        if phase=='failure-counters':
            prelude='#define YMCC_DECKY_FAILURE_COUNTERS_ONLY 1\n'+prelude
            prelude=prelude.replace('static std::wstring yemancc_data_dir(){','static unsigned failurePathQueries=0;\nstatic std::wstring yemancc_data_dir(){++failurePathQueries;',1)
            exportStart=source.index('        try {\n            availability["deckyLogFailureEvidence"]')
            exportEnd=source.index('        availability["nativeIpcFailureEvidence"]',exportStart)
            exportBlock=source[exportStart:exportEnd]
            prelude+='\n'+'enum class OutputFault {none,openException,writeFailure,writeException,flushFailure,flushException};\nstatic OutputFault outputFault=OutputFault::none;\nstruct FailureOutput:std::ofstream {\n    struct Buffer:std::streambuf {\n        std::streambuf* original=nullptr;\n        std::streamsize xsputn(const char* text,std::streamsize size) override {\n            if(outputFault==OutputFault::writeFailure)return 0;\n            if(outputFault==OutputFault::writeException)throw std::runtime_error("fixture-write");\n            return original->sputn(text,size);\n        }\n        int_type overflow(int_type value) override {\n            if(traits_type::eq_int_type(value,traits_type::eof()))return traits_type::not_eof(value);\n            return original->sputc(traits_type::to_char_type(value));\n        }\n        int sync() override {\n            if(outputFault==OutputFault::flushFailure)return -1;\n            if(outputFault==OutputFault::flushException)throw std::runtime_error("fixture-flush");\n            return original->pubsync();\n        }\n    } buffer;\n    bool attached=false;\n    FailureOutput(){\n        buffer.original=std::ofstream::rdbuf();\n        if(outputFault==OutputFault::openException)exceptions(std::ios::failbit|std::ios::badbit);\n        else if(outputFault==OutputFault::writeException||outputFault==OutputFault::flushException)exceptions(std::ios::badbit);\n    }\n    FailureOutput& operator<<(const std::string& value){\n        if(outputFault!=OutputFault::none&&outputFault!=OutputFault::openException&&!attached){\n            static_cast<std::ostream&>(*this).rdbuf(&buffer);attached=true;\n        }\n        static_cast<std::ostream&>(*this)<<value;return *this;\n    }\n    FailureOutput& operator<<(const char* value){static_cast<std::ostream&>(*this)<<value;return *this;}\n    ~FailureOutput(){\n        ymcc::testing::allocationFault::failAfter(-1);\n        exceptions(std::ios::goodbit);\n        if(attached)static_cast<std::ostream&>(*this).rdbuf(buffer.original);\n    }\n};\nnamespace ymcc::sleepfactlog {\nstruct FixtureWriter {DWORD pid;};\nstatic const FixtureWriter& writerIdentity(){static const FixtureWriter value{GetCurrentProcessId()};return value;}\nstatic json writerCreation100nsJson(){return std::to_string(recoveryStateOwnProcessStartKey());}\n}\nstatic void appendFailureAvailability(json& availability){\n// ACTUAL_DECKY_FAILURE_EXPORT\n}\nstatic json failureAvailability(){json availability=json::object();appendFailureAvailability(availability);return availability;}\n\n'.replace('// ACTUAL_DECKY_FAILURE_EXPORT',exportBlock,1)
            needle='std::ofstream output;'
            if functions[-1].count(needle)!=1:raise ValueError('original Decky output port changed')
            functions[-1]=functions[-1].replace(needle,'FailureOutput output;',1)
        if phase=='memo-last-commit':
            prelude='#define YMCC_DECKY_LAST_COMMIT_ONLY 1\n'+prelude+'\n'+'''static unsigned fixtureSuccessfulFlushes=0;static int fixtureArmAtDestruction=-2;
struct FixtureOutput:std::ofstream {
    using std::ofstream::ofstream;
    void flush(){std::ofstream::flush();if(good()){++fixtureSuccessfulFlushes;ymcc::testing::allocationFault::failAfter(0);}}
    ~FixtureOutput(){fixtureArmAtDestruction=ymcc::testing::allocationFault::countdown.load();ymcc::testing::allocationFault::failAfter(-1);}
};'''
            needle='std::ofstream output;'
            if functions[-1].count(needle)!=1:raise ValueError('original Decky output port changed')
            functions[-1]=functions[-1].replace(needle,'FixtureOutput output;',1)

    code=prelude+'\n'+'\n\n'.join(functions)+'\n'+tests
    cpp=run/'log-frequency-harness.cpp';exe=run/'log-frequency-harness.exe';put(cpp,code.encode())
    save(run/'extracted-source.json',{'source':ident(source_file),'generator':ident(own_file),'functions':[{'signature':s,'sha256':hashlib.sha256(f.encode()).hexdigest()} for s,f in zip(signatures,functions)],'originalDeckyControlsUnchanged':original_decky,'originalSinkControlUnchanged':original_sink,'sourcePorts':['isolated path','timestamp','existing detail sink counter','actual self-process birth query'],'selectedPhase':phase,'phaseSourceInputs':[ident(p) for p in phaseInputs],'originalDeckyControlsExecuted':phase is None,'generatedCpp':ident(cpp)})
    compiler=shutil.which('cl.exe');assert compiler,'Reviewed compiler must be supplied in PATH'
    compile_args=[compiler,'/nologo','/Bv','/std:c++20','/utf-8','/EHsc','/MT','/O2','/WX','/DNOMINMAX','/DUNICODE','/D_UNICODE','/sourceDependencies',str(run/'dependencies.json'),str(cpp),'/I'+str(ROOT/'native'),'/I'+str(ROOT/'deps/json'),'/I'+str(ROOT/'tools'),'/Fo'+str(run/'harness.obj'),'/Fe'+str(exe),'/link','/verbose:lib']
    compile_start=time.monotonic();build=subprocess.run(compile_args,cwd=run,capture_output=True,timeout=60)
    put(run/'compile.stdout.raw',build.stdout);put(run/'compile.stderr.raw',build.stderr)
    save(run/'compile-process.json',{'program':ident(compiler),'arguments':compile_args[1:],'cwd':str(run),'exitCode':build.returncode,'elapsedMs':(time.monotonic()-compile_start)*1000,'timeoutMs':60000})
    if build.returncode:print(build.stdout.decode(errors='replace')+build.stderr.decode(errors='replace'));return build.returncode
    execute_start=time.monotonic();result=subprocess.run([str(exe),str(run/'logs')],cwd=run,capture_output=True,timeout=20)
    put(run/'result.stdout.raw',result.stdout);put(run/'result.stderr.raw',result.stderr)
    report=json.loads(result.stdout);report['nativeExitCode']=result.returncode;report['sourceStable']=source_file.read_bytes()==raw and own_file.read_bytes()==own and all(p.read_bytes()==b for p,b in phaseInputs.items())
    report['actualProcess']={'program':ident(exe),'arguments':[str(run/'logs')],'cwd':str(run),'exitCode':result.returncode,'elapsedMs':(time.monotonic()-execute_start)*1000,'timeoutMs':20000}
    report['executable']=ident(exe);report['generatedCpp']=ident(cpp);report['rawResult']=ident(run/'result.stdout.raw');report['compileDependencies']=ident(run/'dependencies.json');report['runDirectory']=str(run)
    report['pythonRuntimeFiles']=[ident(p) for p in sorted({getattr(module,'__file__','') for module in sys.modules.values() if getattr(module,'__file__','') and pathlib.Path(getattr(module,'__file__','')).is_file()})]
    report['checksActuallyExecuted']=len(report['checks']);report['defaultSuiteExecuted']=False;report['productOrHardwareExecuted']=False;report['wallMs']=(time.monotonic()-started)*1000
    save(run/'result.json',report);save(output/'report.json',report)
    summary={'selectedCase':'decky-mode-health','failures':report['failures'],'checks':len(report['checks']),'report':str(output/'report.json')}
    if phase is None:summary.update(healthyObservations=128,actualHealthyRows=report['actualHealthyRows'])
    else:summary['selectedPhase']=phase
    print(json.dumps(summary))
    return result.returncode if report['sourceStable'] else 4


def fan_gate_interleave(writer):
    # Deterministic port between the fast check and the real writer lock.
    lock='std::lock_guard<std::mutex> lock(g_fanLogMtx);'
    if writer.count(lock)!=1:
        raise ValueError('Fan writer lock changed')
    return writer.replace(lock,'fanBeforeLock(); '+lock,1)


def coordinator_rewrite_fixture(source: str) -> str:
    """Full original coordinator source read and owned staged-commit ports."""
    common=(ROOT/'tools/fixtures/log_frequency_fan_failure.cpp.in').read_text(encoding='utf-8-sig').split('@@ACTUAL_WRITER@@',1)[0]
    common=common.replace('#include <fstream>','#include <fstream>\n#include <deque>',1)
    common=common.replace('static std::string nativeLifecycleTimestamp','[[maybe_unused]] static std::string nativeLifecycleTimestamp',1)
    template=common+(ROOT/'tools/fixtures/log_frequency_coordinator_rewrite.inc').read_text(encoding='utf-8-sig')
    writer=extract(source,'static void writeCoordinatorDiagnosticLog(const std::string& event, const json& details,')
    if writer.count('std::ifstream in')!=1 or writer.count('std::ofstream out') not in (0,1):raise ValueError('coordinator source stream port changed')
    writer=fan_gate_interleave(writer).replace('std::ifstream in','CoordinatorInput in',1).replace('std::ofstream out','CoordinatorOutput out',1)
    writer='[[maybe_unused]] '+extract(source,'static void decorateDomainLogWriter(json& line) {')+'\n'+writer
    declaration=extract(source,'enum class CoordinatorRewriteResult {')+';'
    helper=extract(source,'static CoordinatorRewriteResult commitCoordinatorLogRewrite(const std::wstring& path,const std::string& content,const char* event) noexcept {')
    transaction=declaration+'\n#define CreateFileW coordinatorCreatePort\n#define WriteFile coordinatorWritePort\n#define CloseHandle coordinatorClosePort\n#define MoveFileExW coordinatorMovePort\n#define GetFileInformationByHandle coordinatorInformationPort\n#define SetFileInformationByHandle coordinatorDispositionPort\n[[maybe_unused]] '+helper+'\n#undef CreateFileW\n#undef WriteFile\n#undef CloseHandle\n#undef MoveFileExW\n#undef GetFileInformationByHandle\n#undef SetFileInformationByHandle\n'
    marker='        try {\n            availability["coordinatorRewriteCommitEvidence"]';start=source.index(marker);end=source.index('        try {\n            availability["fanDetailLogFailureEvidence"]',start)
    for token,value in (('@@ACTUAL_TRANSACTION@@',transaction),('@@ACTUAL_CLASSIFIER@@',extract(source,'static bool isCoordinatorDiagnosticEvent(const std::string& event) {')),('@@ACTUAL_WRITER@@',writer),('@@ACTUAL_EXPORT@@',source[start:end])):
        if template.count(token)!=1:raise ValueError('coordinator fixture token changed:'+token)
        template=template.replace(token,value,1)
    return template


def fan_detail_failure_fixture(source: str) -> str:
    """Original detailed writer with the existing owned stream-fault port."""
    common=(ROOT/'tools/fixtures/log_frequency_fan_failure.cpp.in').read_text(encoding='utf-8-sig').split('@@ACTUAL_WRITER@@',1)[0]
    common=common.replace(' FailureOutput(){',' using std::ofstream::ofstream;\n FailureOutput(){',1)
    common=common.replace('static std::wstring yemancc_data_dir','[[maybe_unused]] static std::wstring yemancc_data_dir',1).replace('static std::string nativeLifecycleTimestamp','[[maybe_unused]] static std::string nativeLifecycleTimestamp',1)
    common=common.replace(' FailureOutput& operator<<(char value){',' FailureOutput& operator<<(const char* value){static_cast<std::ostream&>(*this)<<value;return *this;}'+chr(10)+' FailureOutput& operator<<(char value){',1)
    template=common+(ROOT/'tools/fixtures/log_frequency_fan_detail_failure.inc').read_text(encoding='utf-8-sig')
    writer=extract(source,'static bool writeFanDiagnosticLog(const std::string& event, const json& details,')
    registration='ipc_on("fanLog.write", '
    handler=extract(source,registration+'[](const json& a) -> json {')
    assert template.count('@@DETAIL_HANDLER@@')==1
    template=template.replace('@@DETAIL_HANDLER@@','static const auto fanWrite='+handler[len(registration):]+';',1)
    if writer.count('std::ofstream f')!=1:raise ValueError('original Fan detail stream port changed')
    writer=fan_gate_interleave(writer).replace('std::ofstream f','DetailOutput f',1)
    writer='[[maybe_unused]] '+extract(source,'static void decorateDomainLogWriter(json& line) {')+'\n'+writer
    marker='        try {\n            availability["fanDetailLogFailureEvidence"]'
    start=source.index(marker);end=source.index('        try {\n            availability["fanLifecycleLogFailureEvidence"]',start)
    for token,value in (('@@ACTUAL_WRITER@@',writer),('@@ACTUAL_EXPORT@@',source[start:end])):
        if template.count(token)!=1:raise ValueError('Fan detail fixture token changed:'+token)
        template=template.replace(token,value,1)
    return template


def fan_lifecycle_failure_fixture(source: str) -> str:
    """Full original Fan writer and original optional export block,owned file ports."""
    template=(ROOT/'tools/fixtures/log_frequency_fan_failure.cpp.in').read_text(encoding='utf-8-sig')
    writer=extract(source,'static void appendFanLifecycleLog(const char* event, json detail) {')
    if writer.count('std::ofstream out;')!=1:raise ValueError('original Fan stream port changed')
    writer=writer.replace('std::ofstream out;','LifecycleOutput out;',1)
    marker='        try {\n            availability["fanLifecycleLogFailureEvidence"]'
    start=source.index(marker);end=source.index('        try {\n            availability["touchHapticSummaryPreparationEvidence"]',start)
    for token,value in (('@@ACTUAL_WRITER@@',writer),('@@ACTUAL_EXPORT@@',source[start:end])):
        if template.count(token)!=1:raise ValueError('Fan failure fixture token changed:'+token)
        template=template.replace(token,value,1)
    return template


def fan_lifecycle_envelope_fixture(source: str) -> str:
    """Existing log-frequency consumer: Fan write handler/projector/writer, private files."""
    template = (ROOT / 'tools/fixtures/log_frequency_fan_lifecycle.cpp').read_text(encoding='utf-8-sig')
    start = source.index('static const char* const kFanLifecycleEvidenceFields[] = {')
    end = source.index('static json projectFanLifecycleEvidence(', start)
    registration = 'ipc_on("fanLog.write", '
    if source.count(registration) != 1:
        raise ValueError('Fan log write registration changed')
    handler = extract(source, registration + '[](const json& a) -> json {')
    parts = {'FIELDS': source[start:end],
        'HANDLER': 'static const auto fanLogWrite = ' + handler[len(registration):] + ';',
        'CLASSIFIER': extract(source, 'static bool fanLifecycleEvidenceAlwaysLogged(const std::string& event) {'),
        'PROJECTOR': extract(source, 'static json projectFanLifecycleEvidence(const json& details) {') + '\n' +
                     extract(source, 'static json projectFanHeartbeatFailureWindow(const json& details) {'),
        'WRITER': extract(source, 'static void appendFanLifecycleLog(const char* event, json detail) {')}
    for name, code in parts.items():
        marker = '// ACTUAL_' + name
        assert template.count(marker) == 1
        template = template.replace(marker, code, 1)
    return template


def run_fan_lifecycle_envelope_case(args):
    import shutil, time
    source_file = (args.source or ROOT / 'native/main.cpp').resolve()
    raw = source_file.read_bytes()
    source = raw.decode('utf-8-sig').replace('\r\n', '\n')
    out = args.output_dir.resolve()
    out.mkdir(parents=True, exist_ok=True)
    run = out / ('fan-envelope-' + datetime.datetime.now().strftime('%Y%m%d-%H%M%S') + '-' + str(os.getpid()))
    run.mkdir(exist_ok=False)
    def put(name, data):
        with (run / name).open('xb') as stream: stream.write(data)
    def save(name, value): put(name, (json.dumps(value, ensure_ascii=False, indent=2) + '\n').encode())
    cpp = run / 'fixture.cpp'; exe = run / 'fixture.exe'
    put('fixture.cpp', (coordinator_rewrite_fixture(source) if args.fan_lifecycle_case=='coordinator-rewrite' else fan_detail_failure_fixture(source) if args.fan_lifecycle_case=='detail-failures' else fan_lifecycle_failure_fixture(source) if args.fan_lifecycle_case=='failures' else fan_lifecycle_envelope_fixture(source)).encode())
    compiler = shutil.which('cl.exe')
    assert compiler, 'Reviewed compiler must be supplied in PATH'
    arguments = [compiler, '/nologo', '/std:c++20', '/utf-8', '/EHsc', '/MT', '/O2', '/W4', '/WX',
        '/showIncludes', str(cpp), '/I' + str(ROOT / 'native'), '/I' + str(ROOT / 'deps/json'), '/I' + str(ROOT / 'tools'),
        '/Fo' + str(run / 'fixture.obj'), '/Fe' + str(exe), '/link', '/verbose:lib']
    tick = time.monotonic()
    built = subprocess.run(arguments, cwd=run, capture_output=True, timeout=90)
    put('compile.stdout.raw', built.stdout); put('compile.stderr.raw', built.stderr)
    save('COMPILE.json', {'exitCode': built.returncode, 'arguments': arguments, 'elapsedMs': (time.monotonic()-tick)*1000})
    if built.returncode: return built.returncode
    selection = {'text': 'text-only', 'boundary': 'boundary-only'}.get(args.fan_lifecycle_case, 'all')
    modes = ('known',) if args.fan_lifecycle_case else ('known', 'unknown')
    for mode in modes:
        arguments = [str(exe), str(run / mode)] if args.fan_lifecycle_case in ('failures','detail-failures','coordinator-rewrite') else [str(exe), str(run / mode), mode, selection]
        result = subprocess.run(arguments, cwd=run, capture_output=True, timeout=30)
        put(mode + '.stdout.raw', result.stdout); put(mode + '.stderr.raw', result.stderr)
        report = json.loads(result.stdout)
        save(mode + '.json', {'exitCode': result.returncode, 'report': report})
        if result.returncode or report['failures']: return result.returncode or 3
    assert source_file.read_bytes() == raw, 'Bound Fan source changed during selected execution'
    print(json.dumps({'selectedCase': 'fan-lifecycle-envelope', 'runDirectory': str(run), 'failures': 0}))
    return 0


def run_primary_log_retry_case(args):
    # Logging-only selection in this existing consumer. The resource matrix and
    # its strict source contract keep their own entry and historical receipts.
    import importlib.util
    output=args.output_dir.resolve();output.mkdir(parents=True,exist_ok=True)
    run=output/('primary-log-'+datetime.datetime.now().strftime('%Y%m%d-%H%M%S-%f')+'-'+str(os.getpid()));run.mkdir()
    def put(p,b):
        with p.open('xb') as f:f.write(b.encode('utf8') if isinstance(b,str) else b)
    def save(p,v):put(p,json.dumps(v,ensure_ascii=False,indent=2)+'\n')
    def pin(p):
        b=p.read_bytes();return {'path':str(p.resolve()),'bytes':len(b),'sha256':hashlib.sha256(b).hexdigest()}
    sourcePath=args.source.resolve() if args.source else ROOT/'native/main.cpp'
    source=sourcePath.read_bytes();text=source.decode('utf-8-sig').replace('\r\n','\n')
    fixturePath=ROOT/'tools/fixtures/input_host_primary_thread/suite.cpp.in';fixture=fixturePath.read_bytes();ft=fixture.decode('utf-8-sig').replace('\r\n','\n')
    helper=extract(text,'static bool inputHostPrimaryThreadRetirementProvenLocked(const char* phase) noexcept {')
    base=extract(text,'static bool nativeLifecycleEventIsBase(const char* event) {')
    currentCatch='''        catch (...) {
            lastFailed = nullptr; lastError = ERROR_SUCCESS; // Retry a missing failure witness on the next original call.
            /* evidence failure cannot discard or rebind this owner */
        }'''
    previousCatch='        catch (...) { /* evidence failure cannot discard or rebind this owner */ }'
    if helper.count(currentCatch)!=1:raise ValueError('primary log retry source guard missing or ambiguous')
    oldHelper=helper.replace(currentCatch,previousCatch,1)
    classStart=ft.index('struct PrivateThread {');classEnd=ft.index('static void threadFacts(',classStart)
    originalClass=ft[classStart:classEnd]
    prelude=r'''
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <algorithm>
#include <array>
#include <atomic>
#include <iostream>
#include <stdexcept>
#include <string>
#include <vector>
#include "json.hpp"
#include "input_host_process_retirement.h"
#include "input_pipe_test_allocation_fault.h"
using json=nlohmann::json;
static json checks=json::array();
static void check(bool value,const char* name){checks.push_back({{"name",name},{"pass",value}});}
static void require(bool value,const char* name){if(!value)throw std::runtime_error(name);}
static HANDLE g_inputHostPrimaryThread=nullptr,g_inputHostProcess=nullptr;
static std::string g_inputHostRunId="old-run";
static unsigned long long g_inputHostEpoch=17;
static struct{json logs=json::array();}ports;
static bool primaryLoggerThrows=false;
static unsigned sinkExceptions=0,primaryNegativeSalvage=0,primaryThreadJoins=0;
static void appendNativeLifecycleLog(const char* event,const json& data){
 if(primaryLoggerThrows){++sinkExceptions;throw std::runtime_error("injected-log-failure");}
 ports.logs.push_back({{"event",event},{"data",data}});
}
'''
    selected=r'''
int main(){try{
 DWORD before=0,after=0;require(GetProcessHandleCount(GetCurrentProcess(),&before)!=FALSE,"baseline handles");
 check(nativeLifecycleEventIsBase("input-host-primary-thread-retirement"),"primary event is already resident");
 check(!nativeLifecycleEventIsBase("input-host-primary-thread-retirement-extra"),"primary event registry remains exact");
 PrivateThread owner;owner.protect();g_inputHostPrimaryThread=owner.thread;
 primaryLoggerThrows=true;const bool first=inputHostPrimaryThreadRetirementProvenLocked("throwing-log");primaryLoggerThrows=false;
 check(!first&&g_inputHostPrimaryThread==owner.thread&&sinkExceptions==1&&ports.logs.empty(),"sink failure keeps actual protected primary owner without row");
 const bool retry=inputHostPrimaryThreadRetirementProvenLocked("throwing-log");
 check(!retry&&g_inputHostPrimaryThread==owner.thread&&ports.logs.size()==1,"same failed Close retries missing primary witness after sink exception");
#ifndef YMCC_PRIMARY_LOG_PREFIX_ONLY
 check(ports.logs.size()==1&&ports.logs[0]["data"]["handleClosed"]==false&&ports.logs[0]["data"]["ownerRetained"]==true&&ports.logs[0]["data"]["runId"]=="old-run"&&ports.logs[0]["data"]["epoch"]==17,"retried row preserves owner tuple and failure facts");
#endif
 const auto rows=ports.logs.size();ymcc::testing::allocationFault::failAfter(0);bool failed=true;
 for(unsigned i=0;i<1000;++i)failed=(!inputHostPrimaryThreadRetirementProvenLocked("repeat"))&&failed;
 const auto armed=ymcc::testing::allocationFault::countdown.load();ymcc::testing::allocationFault::failAfter(-1);
 check(failed&&armed==0&&ports.logs.size()==rows,"1000 unchanged failures have no new JSON allocation or log rows");
 owner.unprotect();check(inputHostPrimaryThreadRetirementProvenLocked("returned")&&g_inputHostPrimaryThread==nullptr,"same real protected handle returns after restriction removed");
 check(owner.alive(),"closing handle is not thread exit");owner.finish();
#ifndef YMCC_PRIMARY_LOG_PREFIX_ONLY
 g_inputHostRunId="allocation-run";g_inputHostEpoch=18;PrivateThread allocationOwner;allocationOwner.protect();g_inputHostPrimaryThread=allocationOwner.thread;
 const auto beforeAllocation=ports.logs.size();const auto priorSinkThrows=sinkExceptions;
 ymcc::testing::allocationFault::failAfter(0);const bool allocationFailed=inputHostPrimaryThreadRetirementProvenLocked("allocation");
 const auto consumed=ymcc::testing::allocationFault::countdown.load();ymcc::testing::allocationFault::failAfter(-1);
 check(!allocationFailed&&consumed==-1&&g_inputHostPrimaryThread==allocationOwner.thread&&ports.logs.size()==beforeAllocation&&sinkExceptions==priorSinkThrows,"JSON allocation failure keeps actual owner and does not enter sink");
 check(!inputHostPrimaryThreadRetirementProvenLocked("allocation")&&ports.logs.size()==beforeAllocation+1,"same failed Close retries missing primary witness after JSON allocation exception");
 allocationOwner.unprotect();check(inputHostPrimaryThreadRetirementProvenLocked("allocation-return")&&g_inputHostPrimaryThread==nullptr,"allocation-arm same actual handle returns");
 check(allocationOwner.alive(),"allocation-arm handle close does not end live thread");allocationOwner.finish();
 const auto finalRows=ports.logs.size();ymcc::testing::allocationFault::failAfter(0);bool empty=true;
 for(unsigned i=0;i<1000;++i)empty=inputHostPrimaryThreadRetirementProvenLocked("empty")&&empty;
 const auto emptyArmed=ymcc::testing::allocationFault::countdown.load();ymcc::testing::allocationFault::failAfter(-1);
 check(empty&&emptyArmed==0&&ports.logs.size()==finalRows,"1000 empty owner calls have no new JSON allocation or logs");
#endif
 require(GetProcessHandleCount(GetCurrentProcess(),&after)!=FALSE,"closing handles");
 check(before==after&&g_inputHostPrimaryThread==nullptr&&primaryNegativeSalvage==0,"all actual private owner handles returned before exit without salvage");
 unsigned failures=0;for(const auto& row:checks)failures+=!row["pass"].get<bool>();
 std::cout<<json{{"selectedCase","primary-log-retry"},{"pass",failures==0},{"checks",checks},{"failures",failures},{"operationLogs",ports.logs},
 {"handlesBefore",before},{"handlesAfter",after},{"privateThreadsJoinedBeforeExit",primaryThreadJoins},{"negativeOnlySalvage",primaryNegativeSalvage},
 {"fullPrimaryResourceMatrix",false},{"productSdkDeviceExecuted",false}}.dump(2)<<'\n';return failures?2:0;
}catch(const std::exception& e){std::cerr<<e.what()<<'\n';return 3;}}
'''
    spec=importlib.util.spec_from_file_location('logging_existing_native_tools',ROOT/'tools/input_host_clear_retirement_selftest.py');m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
    tc=m.CAPTURE;capture=json.loads((tc/'build-environment.json').read_text(encoding='utf-8-sig'));manifest=json.loads((tc/'toolchain-manifest.json').read_text(encoding='utf-8-sig'))
    env=dict(capture['environment']);env['INCLUDE']=';'.join(r['frozen'] for r in manifest['roots'] if r['category']=='INCLUDE');env['LIB']=';'.join(r['frozen'] for r in manifest['roots'] if r['category']=='LIB');env['LIBPATH']=env['LIB'];env['VSLANG']='1033'
    for key in list(env):
        if key.upper() in ('CL','_CL_','LINK','_LINK_'):del env[key]
    temp=run/'temp';temp.mkdir();env['TEMP']=str(temp);env['TMP']=str(temp)
    cl=pathlib.Path(capture['tools']['cl.exe']['paths'][0]);approved={str(pathlib.Path(r['frozen']).resolve()).lower():r['sha256'] for r in manifest['files']}
    tools=[]
    # Capture binds historical include/lib roots; executable identity is the
    # current observed tool epoch, pinned before/after this new execution.
    env['PATH']=str(cl.parent)+';'+str(pathlib.Path(sys.executable).parent)+';C:/Windows/System32;C:/Windows'
    for name in ('cl.exe','link.exe'):
        file=pathlib.Path(capture['tools'][name]['paths'][0]);tools.append(pin(file))
    inputs=[sourcePath,fixturePath,ROOT/'native/input_host_process_retirement.h',ROOT/'deps/json/json.hpp',ROOT/'tools/input_pipe_test_allocation_fault.h',ROOT/'tools/input_host_clear_retirement_selftest.py']
    sourcePins=[pin(p) for p in inputs];allowed={str(p.resolve()).lower():pin(p)['sha256'] for p in inputs}
    results=[]
    for variant,body in [('current',helper),('old-catch',oldHelper)]:
        cpp=run/(variant+'.cpp');exe=run/(variant+'.exe');code=prelude+'\n'+body+'\n'+base+'\n'+originalClass+'\n'+selected
        if variant=='old-catch':code='#define YMCC_PRIMARY_LOG_PREFIX_ONLY 1\n'+code
        put(cpp,code);dep=run/(variant+'.dependencies.json')
        command=[str(cl),'/nologo','/std:c++20','/utf-8','/EHsc','/W4','/WX','/wd4505','/MT','/O2','/I'+str(ROOT/'native'),'/I'+str(ROOT/'deps/json'),'/I'+str(ROOT/'tools'),'/sourceDependencies',str(dep),str(cpp),'/Fo'+str(run/(variant+'.obj')),'/Fe'+str(exe),'/link','/VERBOSE:LIB']
        save(run/(variant+'.command.json'),command);p=subprocess.run(command,cwd=run,env=env,capture_output=True,timeout=75)
        put(run/(variant+'.compile.stdout.raw'),p.stdout);put(run/(variant+'.compile.stderr.raw'),p.stderr)
        save(run/(variant+'.COMPILE.json'),{'exitCode':p.returncode})
        if p.returncode:raise RuntimeError('primary log compile failed '+variant)
        data=json.loads(dep.read_text(encoding='utf-8-sig'))['Data'];includes=[]
        for file in data['Includes']:
            q=pin(pathlib.Path(file));key=str(pathlib.Path(file).resolve()).lower()
            if q['sha256']!=allowed.get(key,approved.get(key)):raise ValueError('undeclared primary log include '+file)
            includes.append(q)
        libs=[]
        for file in re.findall(r'^\s*Searching (.+\.lib):?\s*$',(p.stdout+p.stderr).decode('utf8',errors='replace'),re.M|re.I):
            q=pin(pathlib.Path(file));key=str(pathlib.Path(file).resolve()).lower()
            if q['sha256']!=approved.get(key):raise ValueError('undeclared primary log library '+file)
            libs.append(q)
        if not libs:raise ValueError('primary log link graph missing')
        save(run/(variant+'.GRAPH.json'),{'source':pin(cpp),'includes':includes,'libraries':libs,'executable':pin(exe)})
        p=subprocess.run([str(exe)],cwd=run,env=env,capture_output=True,timeout=25);put(run/(variant+'.stdout.raw'),p.stdout);put(run/(variant+'.stderr.raw'),p.stderr)
        result=json.loads(p.stdout);save(run/(variant+'.RESULT.json'),result)
        failed=[q['name'] for q in result['checks'] if not q['pass']]
        if variant=='current':
            if p.returncode!=0 or failed or result['privateThreadsJoinedBeforeExit']!=2:raise ValueError('current primary log checks failed')
        elif p.returncode!=2 or failed!=['same failed Close retries missing primary witness after sink exception'] or result['privateThreadsJoinedBeforeExit']!=1:raise ValueError('necessary old primary log assertion not rejected')
        if result['handlesBefore']!=result['handlesAfter'] or result['negativeOnlySalvage']:raise ValueError('primary log private handles not returned')
        results.append({'variant':variant,'nativeExitCode':p.returncode,'result':pin(run/(variant+'.RESULT.json')),'graph':pin(run/(variant+'.GRAPH.json'))})
    for q in sourcePins+tools:
        if pin(pathlib.Path(q['path']))!=q:raise ValueError('primary log source/tool drift')
    report={'selectedCase':'primary-log-retry','pass':True,'runs':results,'sourcePins':sourcePins,'tools':tools,
            'toolchainManifest':pin(tc/'toolchain-manifest.json'),'toolchainCapture':pin(tc/'build-environment.json'),
            'compilerIdentityAuthority':'current observed before/after tool pins;capture used only for frozen include/lib layout',
            'primaryDefaultMatrixExecuted':False,'fullProductSdkDeviceExecuted':False,'out':str(run)}
    save(run/'RESULT.json',report);print(json.dumps(report,ensure_ascii=False));return 0


def run_deferred_post_witness_case(args):
    """Original native-sink test selection;complete diagnostic queue headers only."""
    import time
    if any((args.source,args.native_sink_before,args.review_existing_run,args.sensor_retirement_phase,args.ipc_reoffer_phase)):
        raise ValueError('deferred-post-witness requires its original current headers and exclusive directed selection')
    output=args.output_dir.resolve();output.mkdir(parents=True,exist_ok=True)
    run=output/('deferred-post-witness-'+datetime.datetime.now().strftime('%Y%m%d-%H%M%S-%f')+'-'+str(os.getpid()));run.mkdir(exist_ok=False)
    def put(p,b):
        with p.open('xb') as stream:stream.write(b.encode('utf-8') if isinstance(b,str) else b)
    def pin(p):
        b=p.read_bytes();return dict(path=str(p.resolve()),bytes=len(b),sha256=hashlib.sha256(b).hexdigest())
    template=ROOT/'tools/fixtures/log_frequency_deferred_post_witness.cpp'
    toolRecipe=ROOT/'tools/ymcc_sim/global/decky-update-recovery/native-launch-noio/native-tools.json'
    inputs=[pathlib.Path(__file__),template,toolRecipe,ROOT/'deps/json/json.hpp',ROOT/'native/input_host_diagnostic_runtime.h',ROOT/'native/input_host_diagnostic_dispatch.h',ROOT/'native/diagnostic_log_epoch.h']
    main_path=ROOT/'native/main.cpp'
    signature='static void decorateDomainLogWriter(json& line) {'
    decorator=extract(main_path.read_text(encoding='utf-8-sig'),signature)
    frozen={p:p.read_bytes() for p in inputs};cpp=run/'Actual.cpp'
    token=b'// ACTUAL_DOMAIN_WRITER_IDENTITY'
    if frozen[template].count(token)!=1:raise ValueError('missing writer identity port')
    put(cpp,frozen[template].replace(token,decorator.encode('utf-8')))
    recipe=json.loads(frozen[toolRecipe])['native'];exe=run/'Fixture.exe'
    command=[recipe['compiler'],'/nologo','/std:c++20','/utf-8','/EHsc','/O2','/MT','/W4','/WX','/wd4505','/showIncludes',
        *['/I'+p for p in recipe['include']],'/I'+str(ROOT/'native'),'/I'+str(ROOT/'deps/json'),str(cpp),'/Fo'+str(run/'Fixture.obj'),'/Fe'+str(exe),
        '/link','/VERBOSE:LIB','/INCREMENTAL:NO',*['/LIBPATH:'+p for p in recipe['lib']],'kernel32.lib']
    started=time.monotonic();built=subprocess.run(command,cwd=run,capture_output=True,timeout=180)
    put(run/'compile.stdout.raw',built.stdout);put(run/'compile.stderr.raw',built.stderr)
    metadata={'arguments':command,'exitCode':built.returncode,'timeoutSeconds':180,'elapsedMs':int((time.monotonic()-started)*1000)}
    put(run/'BUILD.json',json.dumps(metadata,indent=2)+'\n')
    if built.returncode:raise RuntimeError('deferred post witness compile failed: '+str(run))
    ran=subprocess.run([str(exe)]+(['--submission-kinds'] if args.deferred_post_phase=='submission-kinds' else []),cwd=run,capture_output=True,timeout=45)
    put(run/'native.stdout.raw',ran.stdout);put(run/'native.stderr.raw',ran.stderr);result=json.loads(ran.stdout)
    result.update(nativeExitCode=ran.returncode,sourceStable=all(p.read_bytes()==b for p,b in frozen.items()) and
        decorator==extract(main_path.read_text(encoding='utf-8-sig'),signature),
        domainWriterIdentitySha256=hashlib.sha256(decorator.encode('utf-8')).hexdigest(),sourceInputs=[pin(p) for p in inputs],
        generatedCpp=pin(cpp),executable=pin(exe),runDirectory=str(run),elapsedMs=int((time.monotonic()-started)*1000))
    put(output/'report.json',json.dumps(result,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps(dict(report=str(output/'report.json'),checks=result['checks'],nativeExitCode=ran.returncode)))
    return ran.returncode if result['sourceStable'] else 4


def run_intent_observation_preflight_case(args):
    """Original target-intent fixture plus exact Native producers;value ports only."""
    import time
    if any((args.source,args.native_sink_before,args.review_existing_run,args.sensor_retirement_phase,args.ipc_reoffer_phase,args.deferred_post_phase,args.finite_terminal_phase)):
        raise ValueError('intent-preflight requires only its current original Native sources')
    output=args.output_dir.resolve();output.mkdir(parents=True,exist_ok=True)
    run=output/('intent-preflight-'+datetime.datetime.now().strftime('%Y%m%d-%H%M%S-%f')+'-'+str(os.getpid()));run.mkdir(exist_ok=False)
    def put(p,b):
        with p.open('xb') as stream:stream.write(b.encode('utf-8') if isinstance(b,str) else b)
    def pin(p):
        b=p.read_bytes();return dict(path=str(p.resolve()),bytes=len(b),sha256=hashlib.sha256(b).hexdigest())
    main=ROOT/'native/main.cpp';fixture=ROOT/'tools/msi_target_intent_evidence_selftest.cpp';extra=ROOT/'tools/fixtures/msi_target_intent_observation.inc';header=ROOT/'native/msi_target_intent_evidence.h';recipePath=ROOT/'tools/ymcc_sim/global/decky-update-recovery/native-launch-noio/native-tools.json'
    inputs=[pathlib.Path(__file__),main,fixture,extra,header,ROOT/'deps/json/json.hpp',recipePath];bound={p:p.read_bytes() for p in inputs};source=bound[main].decode('utf-8-sig').replace('\r\n','\n')
    signatures=('static void msiTargetIntentObserveInput(const json& saved,const json& effective,bool shortcut,bool overrideActive) noexcept {','static void msiTargetIntentDocumentWrite(const json& args,const json& committed,bool ok,bool conflict,long long stale,long long expected) noexcept {')
    functions='\n\n'.join(extract(source,signature) for signature in signatures)
    body=bound[extra].decode('utf-8-sig').replace('\r\n','\n');assert body.count('// ACTUAL_NATIVE_INTENT_FUNCTIONS')==1;body=body.replace('// ACTUAL_NATIVE_INTENT_FUNCTIONS',functions,1)
    code=bound[fixture].decode('utf-8-sig').replace('\r\n','\n');needle='#include "fixtures/msi_target_intent_observation.inc"';assert code.count(needle)==1
    code='#define YMCC_INTENT_PREFLIGHT_ONLY 1\n'+code.replace('#include "../native/msi_target_intent_evidence.h"','#include "msi_target_intent_evidence.h"',1).replace(needle,body,1)
    cpp=run/'Actual.cpp';put(cpp,code);recipe=json.loads(bound[recipePath])['native'];exe=run/'Fixture.exe'
    command=[recipe['compiler'],'/nologo','/std:c++20','/utf-8','/EHsc','/O2','/MT','/W4','/WX','/wd4505','/showIncludes',*['/I'+p for p in recipe['include']],'/I'+str(ROOT/'native'),'/I'+str(ROOT/'deps/json'),'/I'+str(ROOT/'tools'),str(cpp),'/Fo'+str(run/'Fixture.obj'),'/Fe'+str(exe),'/link','/VERBOSE:LIB','/INCREMENTAL:NO',*['/LIBPATH:'+p for p in recipe['lib']],'kernel32.lib']
    started=time.monotonic();built=subprocess.run(command,cwd=run,capture_output=True,timeout=180);put(run/'compile.stdout.raw',built.stdout);put(run/'compile.stderr.raw',built.stderr)
    put(run/'BUILD.json',json.dumps(dict(arguments=command,exitCode=built.returncode,elapsedMs=int((time.monotonic()-started)*1000),timeoutSeconds=180),indent=2)+'\n')
    if built.returncode:raise RuntimeError('intent preflight compile failed:'+str(run))
    ran=subprocess.run([str(exe),'--observation-preflight'],cwd=run,capture_output=True,timeout=60);put(run/'native.stdout.raw',ran.stdout);put(run/'native.stderr.raw',ran.stderr);result=json.loads(ran.stdout)
    result.update(nativeExitCode=ran.returncode,sourceStable=all(p.read_bytes()==b for p,b in bound.items()),sourceInputs=[pin(p) for p in inputs],generatedCpp=pin(cpp),executable=pin(exe),runDirectory=str(run))
    put(output/'report.json',json.dumps(result,ensure_ascii=False,indent=2)+'\n');print(json.dumps(dict(report=str(output/'report.json'),nativeExitCode=ran.returncode,checks=result['checks'])))
    return ran.returncode if result['sourceStable'] else 4


def domain_truth_observation_region(source):
    marker='appendNativeLifecycleLog("domain-pad-truth", {'
    assert source.count(marker)==1
    at=source.index(marker);start=source.rfind('    const bool leftTriggerCrossed =',0,at)
    end=source.index('    if (!publishUi || !g_view) return;',at)
    region=source[start:end]
    assert start>=0 and region.count(marker)==1 and region.count('appendNativeLifecycleLog("gamepad-xinput-input", inputEvidence)')==1
    return region


def domain_truth_block(source):
    marker='appendNativeLifecycleLog("domain-pad-truth", {'
    assert source.count(marker)==1
    at=source.index(marker);start=source.rfind('        {',0,at)
    block=extract(source[start:],'        {')
    assert block.count(marker)==1 and 'static bool lastInit = false;' in block
    return block


def run_native_sink_failure_case(args):
    if args.native_sink_case=='intent-preflight':return run_intent_observation_preflight_case(args)
    if args.native_sink_case=='deferred-post-witness':return run_deferred_post_witness_case(args)
    output=args.output_dir.resolve();output.mkdir(parents=True,exist_ok=True)
    run=output/('native-sink-'+datetime.datetime.now().strftime('%Y%m%d-%H%M%S-%f')+'-'+str(os.getpid()));run.mkdir()
    def put(p,b):
        with p.open('xb') as stream:stream.write(b.encode('utf8') if isinstance(b,str) else b)
    def save(p,value):put(p,json.dumps(value,ensure_ascii=False,indent=2)+'\n')
    def pin(p):
        b=p.read_bytes();return dict(path=str(p.resolve()),bytes=len(b),sha256=hashlib.sha256(b).hexdigest())
    sourcePath=args.source.resolve() if args.source else ROOT/'native/main.cpp'
    templatePath=ROOT/'tools/fixtures/log_frequency_native_failure.cpp.in'
    source=sourcePath.read_text(encoding='utf-8-sig').replace('\r\n','\n');template=templatePath.read_text(encoding='utf-8-sig').replace('\r\n','\n')
    signatures=['static void flushNativeLifecycleLogs(bool closeDetail) {','static bool nativeLifecycleEventIsBase(const char* event) {',
        'static bool nativeLifecycleRecordIsStreaming(const char* event, const json& detail) {',
        'static void appendNativeLifecyclePrepared(const char* event,const json& detail,bool baseEvent,const std::string* encoded) {',
        'static void appendNativeLifecycleLog(const char* event, const json& observed) {',
        'static void logScreenTouchpadObservation(const char* site, const std::string& persona, const json& state) noexcept {']
    if args.native_sink_case=='sensor-retirement':signatures=['static bool domainLogEnabled(const char* domain) {','static void mirrorLifecycleToDomains(const char* event, const json& detail) {']+signatures
    functions='\n\n'.join(extract(source,signature) for signature in signatures)
    exportStart='        availability["nativeLogFailureEvidence"]=[]()->json {'
    start=source.index(exportStart);end=source.index('        }();',start)+len('        }();')
    export=source[start:end]
    if template.count('// ACTUAL_FUNCTIONS')!=1 or template.count('// ACTUAL_EXPORT')!=1:raise ValueError('native sink fixture token changed')
    code=template.replace('// ACTUAL_FUNCTIONS',functions,1).replace('// ACTUAL_EXPORT',export,1)
    if args.native_sink_case=='msi-feedback' and args.msi_feedback_phase=='classification':
        msiTemplate=ROOT/'tools/fixtures/log_frequency_msi_classifier.inc'
        code=code[:code.index('int wmain(')]+msiTemplate.read_text(encoding='utf-8-sig').replace('\r\n','\n')
    elif args.native_sink_case=='msi-feedback':
        msiTemplate=ROOT/'tools/fixtures/log_frequency_msi_failure.inc'
        sourceMsiParts=[extract(source,s) for s in ('struct MsiClawHidDiag {','struct MsiDinputFeedbackResult {','static MsiDinputFeedbackResult msiDinputFeedbackWrite(BYTE smallMotor, BYTE largeMotor,')]
        msiBody=sourceMsiParts[2];needle='    if(logDetail)try{result.interfacePath=record.interfacePath;'
        assert msiBody.count(needle)==1
        msiBody=msiBody.replace(needle,'    if(logDetail)try{msiFailurePreparationFaultPoint();result.interfacePath=record.interfacePath;',1)
        templateMsi=msiTemplate.read_text(encoding='utf-8-sig').replace('\r\n','\n')
        for token,part in zip(('@@MSI_DIAG@@','@@MSI_RESULT@@','@@MSI_WRITE@@'),sourceMsiParts[:2]+[msiBody]):
            assert templateMsi.count(token)==1;templateMsi=templateMsi.replace(token,part,1)
        code=code[:code.index('int wmain(')]+templateMsi
    if args.native_sink_case=='touch-haptic-preparation':
        name='log_frequency_touch_haptic_queue_clear.inc' if args.haptic_preparation_phase=='queue-clear' else 'log_frequency_touch_haptic_preparation.inc'
        selected=(ROOT/'tools/fixtures'/name).read_text(encoding='utf-8-sig').replace('\r\n','\n')
        original=extract(source,'static void nativeTouchHapticSummaryEnd() {')
        probes=[('if(g_touchHapticSummaryTestRows)','sourceBeforeOfferProbe();if(g_touchHapticSummaryTestRows)'),
            ('else appendNativeLifecycleLog("gamepad-touch-haptics-summary",std::move(row));','else appendNativeLifecycleLog("gamepad-touch-haptics-summary",std::move(row));sourceAfterOfferProbe();')]
        measured=original
        for before,after in probes:
            if measured.count(before)!=1:raise ValueError('haptic preparation source probe changed')
            measured=measured.replace(before,after,1)
        inverse=measured
        for before,after in reversed(probes):inverse=inverse.replace(after,before,1)
        if inverse!=original:raise ValueError('haptic source probes do not reverse')
        exportStart=source.index('        try {\n            availability["touchHapticSummaryPreparationEvidence"]')
        exportEnd=source.index('        availability["nativeIpcFailureEvidence"]',exportStart)
        limit=next(line for line in source.splitlines() if line.startswith('static constexpr size_t GAMEPAD_SERIAL_QUEUE_LIMIT ='))
        values={'@@ACTUAL_KIND@@':extract(source,'enum class SerialJobKind {')+';',
            '@@ACTUAL_LIMIT@@':limit,'@@ACTUAL_SUBMIT@@':extract(source,'static bool gamepadSerialSubmit(std::function<void()> job,'),
            '@@ACTUAL_SOURCE@@':measured,'@@ACTUAL_SOURCE_EXPORT@@':source[exportStart:exportEnd]}
        if args.haptic_preparation_phase=='queue-clear':
            worker=extract(source,'static bool gamepadSerialStartLocked() {')
            closing='if(closing){discarded.clear(g_gamepadSerialQ,GetTickCount64);nativeTouchHapticSummaryQueueCleared();}'
            if worker.count(closing)!=1:raise ValueError('original worker closing clear changed')
            claim=extract(worker,'if(!g_exitRequested.compare_exchange_strong(exiting,false,std::memory_order_acq_rel,std::memory_order_acquire))')
            values.update({'@@ACTUAL_QUEUE_CLEAR_HELPER@@':extract(source,'static void nativeTouchHapticSummaryQueueCleared() noexcept {'),
                '@@ACTUAL_STOP@@':extract(source,'static bool gamepadSerialStop(DWORD timeoutMs = INFINITE) {'),
                '@@ACTUAL_CLOSING_BLOCK@@':closing,'@@ACTUAL_CLAIM_REFUSAL@@':'bool exiting=false;\n'+claim})
        for token,value in values.items():
            if selected.count(token)!=1:raise ValueError('haptic source fixture token changed')
            selected=selected.replace(token,value,1)
        code=code[:code.index('int wmain(')]+selected
    if args.native_sink_case=='touch-haptic-lanes':
        selected=(ROOT/'tools/fixtures/log_frequency_touch_haptic_lanes.inc').read_text(encoding='utf-8-sig').replace('\r\n','\n')
        original=extract(source,'static void nativeTouchHapticSummaryEnd() {')
        if selected.count('@@ACTUAL_SUMMARY@@')!=1:raise ValueError('original haptic summary token changed')
        code=code[:code.index('int wmain(')]+selected.replace('@@ACTUAL_SUMMARY@@',original,1)
    if args.native_sink_case=='classifier-text':
        if args.classifier_phase=='command-result':
            selected=(ROOT/'tools/fixtures/log_frequency_command_boolean.inc').read_text(encoding='utf-8-sig').replace('\r\n','\n')
            if selected.count('@@ACTUAL_COMMAND_WRAPPER@@')!=1:raise ValueError('command logger fixture token changed')
            code=code[:code.index('int wmain(')]+selected.replace('@@ACTUAL_COMMAND_WRAPPER@@',extract(source,'static void inputHostCommandResultLog(const json& row) noexcept {'),1)
        else:code=code[:code.index('int wmain(')]+(ROOT/'tools/fixtures/log_frequency_classifier_text.inc').read_text(encoding='utf-8-sig').replace('\r\n','\n')
    current_writer_dependencies=args.native_sink_case in ('common-frame-recovery','quarantine-source','snapshots')
    if current_writer_dependencies:
        # Use the production dependencies of the current Native classifier and log writer.
        frame_headers = ['hidhide_snapshot_target_log.h', 'model_adaptation_summary.h',
                         'gamepad_driver_setup.h', 'screen_touchpad_log_scope.h',
                         'oem_key_catalog_log.h', 'controller_hid_source_lane.h']
        # Only the enum is referenced. Avoid pulling in installer and worker code.
        setup = (ROOT/'native/gamepad_driver_setup.h').read_text(encoding='utf-8-sig')
        states = extract(setup, 'enum State {')
        dependencies = 'namespace ymcc { struct GamepadDriverSetup { ' + states + '; }; }\n'
        dependencies += '\n'.join(f'#include "{header}"' for header in frame_headers if header != 'gamepad_driver_setup.h')
        code = code.replace('#include "log_snapshot_state.h"', '#include "log_snapshot_state.h"\n#include "log_ai_index.h"', 1)
        dependencies += '\nusing HidHideQuarantineResultLog = ymcc::logging::HidHideQuarantineResultLogState;\n'
        for signature in ('static bool nativeLateHideOffIsStreaming(', 'static bool nativeCalibrationWaitIsStreaming('):
            dependencies += extract(source, signature) + '\n'
        code = code.replace(functions, dependencies + functions, 1)
    if args.native_sink_case=='common-frame-recovery':
        selected=(ROOT/'tools/fixtures/log_frequency_common_frame_recovery.inc').read_text(encoding='utf-8-sig').replace('\r\n','\n')
        producer=extract(source,'static void inputCaptureCommonFrameEvidence(const json& hostFrame,bool semanticNeutral')
        if selected.count('@@PRODUCER@@')!=1:raise ValueError('common frame source fixture token changed')
        begin=source.index('    bool cadenceSkipped=false;',source.index(producer)+len(producer))
        call=source[begin:source.index('    virtualUiOutputNote(',begin)]
        prior=source.index('            // Bind this BUS iteration, not the later periodic status clock.')
        carry=source[prior:source.index('            if (deckMotionRoute && !controllerMotion) {',prior)]
        if selected.count('@@QUIET_CALL@@')!=1 or selected.count('@@QUIET_PRIOR@@')!=1:
            raise ValueError('Deck frame cadence fixture token changed')
        selected=selected.replace('@@QUIET_CALL@@',call).replace('@@QUIET_PRIOR@@',carry)
        rate_start=source.index('        const auto buildRateEvidence = [&](bool sample) -> json {')
        rate_end=source.index('        if (abnormal) {',rate_start)
        rate=source[rate_start:rate_end]
        assert rate.count('GetTickCount64();')==1 and rate.count('appendNativeLifecycleLog(')==3
        assert selected.count('@@BUS_RATE@@')==1
        selected=selected.replace('@@BUS_RATE@@',rate)
        code=code[:code.index('int wmain(')]+selected.replace('@@PRODUCER@@',producer,1)
    if args.native_sink_case=='quarantine-source':
        selected=(ROOT/'tools/fixtures/log_frequency_quarantine_source_recovery.inc').read_text(encoding='utf-8-sig').replace('\r\n','\n')
        declarations=extract(source,'struct InputHostQuarantineLogState : ymcc::logging::FrameEvidenceLogState {')+';\n'
        for name in ('g_inputHostQuarantineBusLogState','g_inputHostQuarantineLifecycleLogState','g_inputHostQuarantineHeldLogState'):
            line='static InputHostQuarantineLogState '+name+';'
            if source.count(line)!=1:raise ValueError('quarantine source declaration changed')
            declarations+=line+'\n'
        producer='template<class Build>\n'+extract(source,'static void inputHostLogQuarantineObservationLocked(')
        if selected.count('@@ACTUAL_SOURCE@@')!=1:raise ValueError('quarantine source fixture token changed')
        code=code[:code.index('int wmain(')]+selected.replace('@@ACTUAL_SOURCE@@',declarations+producer,1)
    if args.native_sink_case=='retained-session':
        selected=(ROOT/'tools/fixtures/log_frequency_retained_session_recovery.inc').read_text(encoding='utf-8-sig').replace('\r\n','\n')
        leaves=(ROOT/'tools/input_pipe_retirement_memory_selftest.cpp').read_text(encoding='utf-8-sig').replace('\r\n','\n')
        if leaves.count('using json=nlohmann::json;')!=1:raise ValueError('original memory leaf prefix changed')
        leaves=leaves[:leaves.index('using json=nlohmann::json;')]
        suite=(ROOT/'tools/fixtures/input_host_clear_retirement/suite.cpp.in').read_text(encoding='utf-8-sig').replace('\r\n','\n')
        ports=suite[suite.index('struct Ports {'):suite.index('@@PIPE_CLOSE@@')]
        for signature in ('static void appendNativeLifecycleLog(','static bool domainLogEnabled('):
            original=extract(ports,signature)
            if ports.count(original)!=1:raise ValueError('original Clear port function changed')
            ports=ports.replace(original,'',1)
        power='static std::atomic<unsigned long long> g_powerGeneration{0};'
        if ports.count(power)!=1:raise ValueError('original Clear power port changed')
        ports='namespace tr=ymcc::inputHost::pipeTransport;\nusing InputHostMutex=std::mutex;static InputHostMutex g_inputHostMx;\n'+ports.replace(power,'',1)
        declarations=extract(source,'struct InputHostQuarantineLogState : ymcc::logging::FrameEvidenceLogState {')+';\n'
        for name in ('g_inputHostQuarantineBusLogState','g_inputHostQuarantineLifecycleLogState','g_inputHostQuarantineHeldLogState'):
            line='static InputHostQuarantineLogState '+name+';'
            if source.count(line)!=1:raise ValueError('original quarantine source declaration changed')
            declarations+=line+'\n'
        values={'@@ACTUAL_MEMORY_LEAVES@@':leaves,'@@ORIGINAL_CLEAR_PORTS@@':ports,'@@ACTUAL_QUARANTINE_DECLARATIONS@@':declarations,
            '@@ACTUAL_PIPE_CLOSE@@':extract(source,'static void inputHostPipeCloseOwned(HANDLE pipe) noexcept {'),
            '@@ACTUAL_PIPE_WRAPPER@@':'static HANDLE g_inputHostUnadoptedPipe = nullptr;\n'+extract(source,'static bool inputHostPipeRetirementProvenLocked() noexcept {'),
            '@@ACTUAL_PRIMARY_HELPER@@':extract(source,'static bool inputHostPrimaryThreadRetirementProvenLocked(const char* phase) noexcept {'),
            '@@ACTUAL_CLEAR@@':extract(source,'static void inputHostClearLocked() {')}
        for token,value in values.items():
            if selected.count(token)!=1:raise ValueError('retained-session source fixture token changed')
            selected=selected.replace(token,value,1)
        code=code[:code.index('int wmain(')]+selected
    if args.native_sink_case=='ui-output-recovery':
        if getattr(args,'ui_output_recovery_phase',None)=='connection-truth':
            # Bind the current writer/classifier dependencies; only the outer
            # fixture ports (paths, clocks and devices) are substituted.
            headers=('gamepad_driver_setup.h','hidhide_snapshot_target_log.h',
                     'oem_key_catalog_log.h','screen_touchpad_log_scope.h')
            includes='#include <charconv>\n#pragma warning(push)\n#pragma warning(disable:4996)\n'
            includes+=f'#include "{headers[0]}"\n#pragma warning(pop)\n'
            includes+=''.join(f'#include "{name}"\n' for name in headers[1:])
            includes+='using HidHideQuarantineResultLog = ymcc::logging::HidHideQuarantineResultLogState;\n'
            helpers='\n'.join(extract(source, signature) for signature in (
                'static bool nativeCalibrationWaitIsStreaming(', 'static bool nativeLateHideOffIsStreaming('))
            header_anchor='#include "input_pipe_test_allocation_fault.h"\n'
            writer_anchor='static bool nativeLifecycleRecordIsStreaming(const char* event, const json& detail) {'
            if code.count(header_anchor)!=1 or code.count(writer_anchor)!=1:
                raise ValueError('connection truth writer dependency anchors changed')
            code=code.replace(header_anchor,header_anchor+includes,1).replace(writer_anchor,helpers+'\n'+writer_anchor,1)
            selected=(ROOT/'tools/fixtures/log_frequency_connection_truth_recovery.inc').read_text(encoding='utf-8-sig').replace('\r\n','\n')
            if selected.count('@@DOMAIN_TRUTH_REGION@@')!=1:raise ValueError('connection truth producer token changed')
            code=code[:code.index('int wmain(')]+selected.replace('@@DOMAIN_TRUTH_REGION@@',domain_truth_observation_region(source),1)
        else:
            runtime=(ROOT/'native/virtual_controller_ui_output_runtime.h').read_text(encoding='utf-8-sig').replace('\r\n','\n')
            selected=(ROOT/'tools/fixtures/log_frequency_ui_output_recovery.inc').read_text(encoding='utf-8-sig').replace('\r\n','\n')
            producerSignatures=('static void dsuUiOutputNote(','static void virtualUiOutputNote(','static void steamDeckUiOutputNote(','static void msiUiOutputNote(','static void ps5UiOutputNote(')
            producer='\n\n'.join(extract(runtime,sig) for sig in producerSignatures)
            helper=extract(runtime,'struct UiOutputLogRecoveryMemo {')+';'
            if selected.count('@@PRODUCERS@@')!=1:raise ValueError('UI output producer token changed')
            code=code[:code.index('int wmain(')]+selected.replace('@@PRODUCERS@@',helper+'\n'+producer,1)
    if args.native_sink_case=='foreground-wait':
        selected=(ROOT/'tools/fixtures/log_frequency_foreground_wait.inc').read_text(encoding='utf-8-sig').replace('\r\n','\n')
        replayBytes=args.foreground_wait_replay.read_bytes()
        if len(replayBytes)>2*1024*1024:raise ValueError('foreground replay exceeds bounded input')
        replay=json.loads(replayBytes)
        if not isinstance(replay,dict) or not isinstance(replay.get('rows'),list) or len(replay['rows'])>512:raise ValueError('foreground replay row contract')
        data=json.dumps(replay,ensure_ascii=False)
        if ')YMCC_WAIT_FIELDS"' in data or selected.count('@@FIELD_DECLARATION@@')!=1:raise ValueError('foreground replay literal boundary')
        chunks=[data[i:i+3000] for i in range(0,len(data),3000)]
        declaration='static std::string foregroundReplay(){std::string value;value.reserve('+str(len(data.encode('utf8')))+');\n'+''.join('value.append(R"YMCC_WAIT_FIELDS('+chunk+')YMCC_WAIT_FIELDS");\n' for chunk in chunks)+'return value;}\n'
        code=code[:code.index('int wmain(')]+selected.replace('@@FIELD_DECLARATION@@',declaration,1)
    if args.native_sink_case=='power-leaf-failures':
        selected=(ROOT/'tools/fixtures/log_frequency_power_leaf_failures.inc').read_text(encoding='utf-8-sig').replace('\r\n','\n')
        resumeSignatures=('static void handlePowerResumeNotification(SgWork work, const char* reason) {',
            'static void handlePowerResumeNotification(SgWork work, const char* reason, SgWorkItem* originalS4=nullptr) {')
        matches=[signature for signature in resumeSignatures if signature in source]
        if len(matches)!=1 or source.count(matches[0])!=1:
            raise ValueError('original power resume definition identity changed')
        resume=extract(source,matches[0])
        broadcast=source[source.index('    case kSleepPowerForwardMessage:'):source.index('    case kSleepPowerForwardMessage:')+24000]
        values={'@@ACTUAL_SGWORK@@':extract(source,'enum class SgWork : uint8_t {')+';',
            '@@ACTUAL_POWER_GETTER@@':extract(source,'static unsigned long long currentPowerGeneration() {'),
            '@@ACTUAL_RESUME_GUARD@@':extract(resume,'const auto consume=[&](const char* name,auto&& call) noexcept {')+';',
            '@@ACTUAL_BROADCAST_GUARD@@':extract(broadcast,'const auto powerConsumer=[&](const char* name,auto&& consume) noexcept {')+';'}
        for token,value in values.items():
            if selected.count(token)!=1:raise ValueError('original power consumer guard fixture token changed')
            selected=selected.replace(token,value,1)
        prefix=code[:code.index('int wmain(')]
        # This case includes log_export_evidence.h after the fixture globals.
        # Keep the fixture's counter distinct from the product's local checks.
        for before,after in (('static json checks=', 'static json powerLeafFixtureChecks='),
                             ('{checks.push_back(', '{powerLeafFixtureChecks.push_back(')):
            if prefix.count(before)!=1:raise ValueError('original power consumer fixture counter changed')
            prefix=prefix.replace(before,after,1)
        code=prefix+selected.replace(':checks)',':powerLeafFixtureChecks)').replace('{"checks",checks}', '{"checks",powerLeafFixtureChecks}')    if args.native_sink_case=='startup-finite' and getattr(args,'startup_finite_phase',None)=='calibration-restore':
        selected=(ROOT/'tools/fixtures/log_frequency_calibration_restore.inc').read_text(encoding='utf-8-sig').replace('\r\n','\n')
        for token,signature in (('@@ACTUAL_FRAME_CURRENT@@','static bool inputCaptureWindowsCalibrationFrameCurrent(const ymcc::windows_motion::Stamp& sample) {'),
            ('@@ACTUAL_NOTE_APPLIED@@','static void inputCaptureReviewedCalibrationNoteApplied(const std::string& deviceId,int weight) {'),
            ('@@ACTUAL_INVALIDATE@@','static void inputCaptureExtendedCalibrationInvalidateOnce(const InputCaptureSensorMeta& meta) {'),
            ('@@ACTUAL_RESTORE@@','static void inputCaptureReviewedCalibrationRestoreOnce(const ymcc::hc_model_motion::Recipe& recipe) {')):
            if selected.count(token)!=1:raise ValueError('original calibration fixture token changed:'+token)
            selected=selected.replace(token,extract(source,signature),1)
        code=code[:code.index('int wmain(')]+selected
    elif args.native_sink_case=='startup-finite' and getattr(args,'startup_finite_phase',None)=='lifecycle-outcomes':
        selected=(ROOT/'tools/fixtures/log_frequency_lifecycle_outcomes.inc').read_text(encoding='utf-8-sig').replace('\r\n','\n')
        calls=[]
        for index,event in enumerate(('gyro-power-early-pause-completed','gyro-power-start-current','fxsound-toggle','settings-upgrade-repaired')):
            needle='appendNativeLifecycleLog("'+event+'",'
            if source.count(needle)!=1:raise ValueError('original lifecycle receipt ambiguous:'+event)
            if event=='settings-upgrade-repaired':
                call=needle+' recovery);'
                if source.count(call)!=1:raise ValueError('original settings receipt statement changed')
            else:
                call=extract(source,needle);end=source.index(call)+len(call)
                if not re.match(r'\s*\);',source[end:]):raise ValueError('original lifecycle receipt boundary changed:'+event)
                call+=');'
            calls.append('    if(index=='+str(index)+'){'+call+'return;}')
        if selected.count('@@PRODUCERS@@')!=1:raise ValueError('lifecycle receipt fixture token changed')
        code=code[:code.index('int wmain(')]+selected.replace('@@PRODUCERS@@','\n'.join(calls),1)
    elif args.native_sink_case=='startup-finite' and getattr(args,'startup_finite_phase',None)=='feedback-stop':
        selected=(ROOT/'tools/fixtures/log_frequency_feedback_stop.inc').read_text(encoding='utf-8-sig').replace('\r\n','\n')
        if selected.count('@@ACTUAL_FINISH@@')!=1:raise ValueError('original feedback finish token changed')
        selected=selected.replace('@@ACTUAL_FINISH@@',extract(source,'static void physicalFeedbackFinish(unsigned long long generation) {'),1)
        code=code[:code.index('int wmain(')]+selected
    elif args.native_sink_case=='startup-finite':
        selected=(ROOT/'tools/fixtures/log_frequency_startup_finite.inc').read_text(encoding='utf-8-sig').replace('\r\n','\n')
        overlay=(ROOT/'native/steam_overlay_startup.h').read_text(encoding='utf-8-sig').replace('\r\n','\n')
        redaction='    auto diagnostic=result;diagnostic.erase("targetPath");diagnostic.erase("targetAccount");\n    appendNativeLifecycleLog("steam-overlay-startup",diagnostic);'
        if overlay.count(redaction)!=1:raise ValueError('original Steam startup redaction changed')
        calls=['    if(index==0){'+redaction+'return;}']
        for index,event in enumerate(('process-efficiency-startup','input-module-replay-unverified','hwinfo-recovery-result-discarded','controller-motion-raw-registration'),1):
            needle='appendNativeLifecycleLog("'+event+'",'
            if source.count(needle)!=1:raise ValueError('original startup producer ambiguous:'+event)
            call=extract(source,needle);end=source.index(call)+len(call)
            if not re.match(r'\s*\);',source[end:]):raise ValueError('original startup initializer boundary changed:'+event)
            calls.append('    if(index=='+str(index)+'){'+call+');return;}')
        if selected.count('@@PRODUCERS@@')!=1:raise ValueError('startup finite fixture token changed')
        code=code[:code.index('int wmain(')]+selected.replace('@@PRODUCERS@@','\n'.join(calls),1)
    if args.native_sink_case=='msi-return-debt':
        selected=(ROOT/'tools/fixtures/log_frequency_msi_return_debt.inc').read_text(encoding='utf-8-sig').replace('\r\n','\n')
        beginning=source.index('static bool msiDinputTryDischargeReturnDebt(')
        opening=source.index(') {',beginning)+2
        producer=extract(source[opening:],'{')
        needle='appendNativeLifecycleLog("msi-claw-return-debt",'
        if producer.count(needle)!=2:raise ValueError('MSI return debt original producer count changed')
        first=extract(producer,needle);remaining=producer[producer.index(first)+len(first):];second=extract(remaining,needle)
        parts=(extract(source,'enum class MsiReturnDebtBasis {'),extract(source,'static const char* msiReturnDebtBasisName('),first+');',second+');')
        for token,part in zip(('@@BASIS_ENUM@@','@@BASIS_NAME@@','@@RETAINED@@','@@DISCHARGED@@'),parts):
            if selected.count(token)!=1:raise ValueError('MSI return debt fixture token changed:'+token)
            selected=selected.replace(token,part,1)
        code=code[:code.index('int wmain(')]+selected
    if args.native_sink_case=='shortcut-outcomes':
        runtime=(ROOT/'native/shortcut_action_runtime.h').read_text(encoding='utf-8-sig').replace('\r\n','\n')
        selected=(ROOT/'tools/fixtures/log_frequency_shortcut_outcomes.inc').read_text(encoding='utf-8-sig').replace('\r\n','\n')
        needles=('appendNativeLifecycleLog("shortcut-action-request",{{"actionId",action}',
            'appendNativeLifecycleLog("shortcut-action-request",{{"id",request["id"]}',
            'appendNativeLifecycleLog("shortcut-action-result",feedback);')
        for token,needle in zip(('@@REQUEST_REFUSED@@','@@REQUEST_ISSUED@@','@@RESULT@@'),needles):
            if runtime.count(needle)!=1 or selected.count(token)!=1:raise ValueError('shortcut original producer changed:'+token)
            if token=='@@RESULT@@':call=needle
            else:
                call=extract(runtime,needle);end=runtime.index(call)+len(call)
                if not re.match(r'\s*\);',runtime[end:]):raise ValueError('shortcut initializer boundary changed:'+token)
                call+=');'
            selected=selected.replace(token,call,1)
        code=code[:code.index('int wmain(')]+selected
    if args.native_sink_case=='finite-terminals':
        events=('onex-back-write-late','onex-back-write-stuck','onex-back-read-stuck','onex-back-read-late','onex-back-read-fault','settings-reset-refresh-warning','settings-write-refresh-warning')
        producers=[]
        for index,event in enumerate(events):
            needle='appendNativeLifecycleLog("'+event+'",'
            if source.count(needle)!=1:raise ValueError('finite terminal producer missing or ambiguous:'+event)
            call=extract(source,needle);end=source.index(call)+len(call)
            if not re.match(r'\s*\);',source[end:]):raise ValueError('finite terminal initializer boundary changed:'+event)
            producers.append('    if(index=='+str(index)+'){'+call+');return;}')
        selected=(ROOT/'tools/fixtures/log_frequency_finite_terminals.inc').read_text(encoding='utf-8-sig').replace('\r\n','\n')
        if selected.count('@@PRODUCERS@@')!=1:raise ValueError('finite terminal fixture token changed')
        dynamicCalls=[]
        for selector in ('stopped','recovered'):
            needle='appendNativeLifecycleLog('+selector
            if source.count(needle)!=1:raise ValueError('startup dynamic producer missing or ambiguous:'+selector)
            call=extract(source,needle);end=source.index(call)+len(call)
            if not re.match(r'\s*\);',source[end:]):raise ValueError('startup dynamic producer boundary changed:'+selector)
            dynamicCalls.append(call+');')
        for token,call in zip(('@@STARTUP_STOPPED@@','@@STARTUP_RECOVERED@@'),dynamicCalls):
            if selected.count(token)!=1:raise ValueError('startup dynamic fixture token changed:'+token)
            selected=selected.replace(token,call,1)
        recoveryWrapper=extract(source,'static void rogRemapLog(const char* event, json detail) {')
        if selected.count('@@ROG_LOG_WRAPPER@@')!=1:raise ValueError('ROG recovery wrapper fixture token changed')
        selected=selected.replace('@@ROG_LOG_WRAPPER@@',recoveryWrapper,1)
        recoveryCalls=[]
        for index,event in enumerate(('rog.recover-bind-deferred','rog.recover-bind-executed','rog.recover-bind-dropped','rog.recover-bind-consumed')):
            needle='rogRemapLog("'+event+'",'
            if source.count(needle)!=1:raise ValueError('ROG recovery outcome missing or ambiguous:'+event)
            call=extract(source,needle);end=source.index(call)+len(call)
            if not re.match(r'\s*\);',source[end:]):raise ValueError('ROG recovery outcome initializer changed:'+event)
            recoveryCalls.append('    if(index=='+str(index)+'){'+call+');return;}')
        if selected.count('@@ROG_RECOVERY_CALLS@@')!=1:raise ValueError('ROG recovery initializer fixture token changed')
        selected=selected.replace('@@ROG_RECOVERY_CALLS@@','\n'.join(recoveryCalls),1)
        intentGate=extract(source,'static bool msiTargetIntentEvidenceEnabled() noexcept {')
        intentFunctions='\n\n'.join(extract(source,signature) for signature in (
            'static void msiTargetIntentObserveInput(const json& saved,const json& effective,bool shortcut,bool overrideActive) noexcept {',
            'static void msiTargetIntentDocumentWrite(const json& args,const json& committed,bool ok,bool conflict,long long stale,long long expected) noexcept {'))
        for token,value in (('@@ACTUAL_INTENT_GATE@@',intentGate),('@@ACTUAL_INTENT_PRODUCERS@@',intentFunctions)):
            if selected.count(token)!=1:raise ValueError('original intent file-delivery fixture token changed:'+token)
            selected=selected.replace(token,value,1)
        code=code[:code.index('int wmain(')]+selected.replace('@@PRODUCERS@@','\n'.join(producers),1)
    if args.native_sink_case=='boundary-failures':
        code=code[:code.index('int wmain(')]+(ROOT/'tools/fixtures/log_frequency_boundary_failures.inc').read_text(encoding='utf-8-sig').replace('\r\n','\n')
    if args.native_sink_case=='preselection-stages':
        helpers=('static bool nativeCalibrationWaitIsStreaming(', 'static bool nativeLateHideOffIsStreaming(')
        functions='\n'.join(extract(source,signature) for signature in helpers)
        anchor=signatures[0]
        if code.count(anchor)!=1:raise ValueError('preselection fixture helper anchor changed')
        code=code.replace(anchor,functions+'\n'+anchor,1)
        code='''#include <charconv>
#pragma warning(push)
#pragma warning(disable:4996)
#include "gamepad_driver_setup.h"
#pragma warning(pop)
#include "hidhide_snapshot_target_log.h"
#include "log_snapshot_state.h"
#include "oem_key_catalog_log.h"
#include "screen_touchpad_log_scope.h"
#include "steam_game_link_log_policy.h"
using HidHideQuarantineResultLog = ymcc::logging::HidHideQuarantineResultLogState;
'''+code
        projection=extract(source,'static json nativeSteamGameLinkLogDetail(const json& detail) {')
        inner=extract(projection,'            for (const auto& fields : *candidates) {')
        renamed=re.sub(r'\bfields\b','candidateFields',inner)
        if renamed==inner or projection.count(inner)!=1:raise ValueError('preselection projection shadow adapter anchor changed')
        projection=projection.replace(inner,renamed,1)
        stub='static json nativeSteamGameLinkLogDetail(const json& value){return value;}'
        if code.count(stub)!=1:raise ValueError('preselection projection fixture anchor changed')
        code=code.replace(stub,projection,1)
        code=code[:code.index('int wmain(')]+(ROOT/'tools/fixtures/log_frequency_preselection_stages.inc').read_text(encoding='utf-8-sig').replace('\r\n','\n')
    if args.native_sink_case=='path-preparation':
        extra=(ROOT/'tools/fixtures/log_frequency_path_preparation.inc').read_text(encoding='utf-8-sig').replace('\r\n','\n')
        ipcExport='        availability["nativeIpcFailureEvidence"]=ymcc::logging::ipcFailureLogStats();'
        if source.count(ipcExport)!=1 or extra.count('@@ACTUAL_IPC_EXPORT@@')!=1:raise ValueError('path preparation IPC stats anchor changed')
        code=code[:code.index('int wmain(')]+extra.replace('@@ACTUAL_IPC_EXPORT@@',ipcExport,1)
    if args.native_sink_case=='record-preparation':
        extra=(ROOT/'tools/fixtures/log_frequency_record_preparation.inc').read_text(encoding='utf-8-sig').replace('\r\n','\n')
        ipcExport='        availability["nativeIpcFailureEvidence"]=ymcc::logging::ipcFailureLogStats();'
        if source.count(ipcExport)!=1 or extra.count('@@ACTUAL_IPC_EXPORT@@')!=1:raise ValueError('record preparation IPC stats anchor changed')
        code=code[:code.index('int wmain(')]+extra.replace('@@ACTUAL_IPC_EXPORT@@',ipcExport,1)
    if args.native_sink_case=='ipc-reoffer':
        extra=(ROOT/'tools/fixtures/log_frequency_ipc_reoffer.inc').read_text(encoding='utf-8-sig').replace('\r\n','\n')
        ipcExport='        availability["nativeIpcFailureEvidence"]=ymcc::logging::ipcFailureLogStats();'
        if source.count(ipcExport)!=1 or extra.count('@@ACTUAL_IPC_EXPORT@@')!=1:raise ValueError('IPC stats export anchor changed')
        code=code[:code.index('int wmain(')]+extra.replace('@@ACTUAL_IPC_EXPORT@@',ipcExport,1)
        if getattr(args,'ipc_reoffer_phase',None)=='event-gates':code='#define YMCC_IPC_REOFFER_EVENT_GATES_ONLY 1\n'+code
    if args.native_sink_case=='diagnostic-memos':
        code=code[:code.index('int wmain(')]+(ROOT/'tools/fixtures/log_frequency_diagnostic_memo_recovery.inc').read_text(encoding='utf-8-sig').replace('\r\n','\n')
    if args.native_sink_case=='snapshots':
        extra=(ROOT/'tools/fixtures/log_frequency_snapshot_recovery.inc').read_text(encoding='utf-8-sig').replace('\r\n','\n')
        timer=extract(source,'static void gamepadLogFallbackConnectionLocked(UINT_PTR timer) noexcept {')
        edge=extract(source,'static void gamepadLogControllerConnectionEdge(bool connected, bool updatesCachedState, json row) {')
        wmi=extract(source,'static void msiWmiLogSourceCapability(')
        wake=(ROOT/'native/virtual_wake_execution_runtime.h').read_text(encoding='utf-8-sig').replace('\r\n','\n')
        wake_parts=[extract(wake,'struct Work {')+';',extract(wake,'struct QueueReceipt {')+';',
                    extract(wake,'static void retry('),extract(wake,'template<class Submit>\nstatic bool queue(')]
        wake_log=extract(source,'static void logInputHostWakeRescanQueued(')
        reprobe=extract(source,'static void msiDinputLogExhaustedReprobe(')
        no_journal=extract(source,'static void logHidHideDisconnectWithoutWrite(')
        rog_noise=extract(source,'static void rogRemapLogDeviceTreeNoise(')
        visibility_snapshot=extract(source,'static void logHidHideVisibilitySnapshot(')
        rog_throttle=extract(source,'struct RogRemapThrottle {')+';'
        rog_dirty=extract(source,'static RogRemapDirty rogRemapResolveDirty(')
        extra=extra.replace('// ACTUAL_WAKE_TYPES','\n'.join(wake_parts[:2]),1)
        extra=extra.replace('// ACTUAL_WAKE_QUEUE','\n'.join(wake_parts[2:]),1).replace('// ACTUAL_WAKE_LOG',wake_log,1)
        extra=extra.replace('// ACTUAL_ROG_DEVICE_TREE','\n'.join([rog_throttle,rog_dirty,rog_noise]),1)
        extra=extra.replace('// ACTUAL_HIDHIDE_VISIBILITY_LOG',visibility_snapshot,1)
        code=code[:code.index('int wmain(')]+extra.replace('// ACTUAL_CONTROLLER_CONNECTION_FUNCTIONS',edge+'\n'+timer+'\n'+wmi+'\n'+no_journal,1).replace('// ACTUAL_DINPUT_REPROBE_LOG',reprobe,1)
    if args.native_sink_case=='mirror':code='#define YMCC_NATIVE_FAILURE_MIRROR_ONLY 1\n'+code
    if args.native_sink_case=='flush':code='#define YMCC_NATIVE_FAILURE_FLUSH_ONLY 1\n'+code
    if args.native_sink_case=='recovery':code='#define YMCC_SCREEN_RECOVERY_ONLY 1\n'+code
    if args.native_sink_case=='preparation':code='#define YMCC_SCREEN_PREPARATION_ONLY 1\n'+code
    if args.native_sink_case=='sensor-retirement':
        code='#define YMCC_SENSOR_RETIREMENT_ONLY 1\n'+code
        guards=[]
        for relative,signature,counter in [('native/model_adaptation_log_native.inc','static void modelAdaptationObserveRecord(const char* event,const json& detail) noexcept {','modelObserverEntered'),
                ('native/virtual_adaptation_log_native.inc','static void virtualAdaptationObserveRecord(const char* event,const json& detail) noexcept {','virtualObserverEntered')]:
            observed=(ROOT/relative).read_text(encoding='utf-8-sig').replace('\r\n','\n')
            body=extract(observed,signature);guard=body[:body.index('    try {')]
            guards.append(guard+'    ++'+counter+';\n}')
        if code.count('// ACTUAL_SENSOR_OBSERVER_GUARDS')!=1:raise ValueError('sensor observer guard token changed')
        code=code.replace('// ACTUAL_SENSOR_OBSERVER_GUARDS','\n'.join(guards),1)
        retirement=extract(source,'static void inputCaptureUnsubscribeWinRtSensorsImpl() {')
        helper=extract(source,'static void logSensorRetirementFailure(const char* event,const char* sensor) noexcept {')
        if args.sensor_retirement_phase=='source-preparation':code='#define YMCC_SENSOR_SOURCE_PREPARATION_ONLY 1\n'+code
        if args.sensor_retirement_phase=='source-gate':code='#define YMCC_SENSOR_SOURCE_GATE_ONLY 1\n'+code
        if args.sensor_retirement_phase=='error-detail':code='#define YMCC_SENSOR_ERROR_DETAIL_ONLY 1\n'+code
        code=code.replace('static json exportEvidence(){',helper+'\n'+retirement+'\nstatic json exportEvidence(){',1)
    omitted='ymcc::logging::nativeLogFailureEvidence().record(baseEvent?Failure::eventOpen:Failure::detailOpen,event);'
    if code.count(omitted)!=2:raise ValueError('native sink open evidence control anchors changed')
    toolsPath=ROOT/'tools/ymcc_sim/global/decky-update-recovery/native-launch-noio/native-tools.json'
    recipe=json.loads(toolsPath.read_text(encoding='utf-8-sig'))['native']
    env=dict(os.environ);env['PATH']=str(pathlib.Path(recipe['compiler']).parent)+';C:/Windows/System32;C:/Windows';env['INCLUDE']=';'.join(recipe['include']);env['LIB']=';'.join(recipe['lib']);env['VSLANG']='1033'
    for key in list(env):
        if key.upper() in ('CL','_CL_','LINK','_LINK_'):del env[key]
    sourcePaths=[sourcePath,templatePath,ROOT/'native/log_snapshot_state.h',ROOT/'native/log_frequency_policy.h',ROOT/'native/log_jsonl_boundary.h',ROOT/'native/sleep_fact_log_record.h',ROOT/'deps/json/json.hpp',ROOT/'tools/input_pipe_test_allocation_fault.h',toolsPath]
    if args.native_sink_case=='shortcut-outcomes':sourcePaths.extend([ROOT/'tools/fixtures/log_frequency_shortcut_outcomes.inc',ROOT/'native/shortcut_action_runtime.h',ROOT/'native/shortcut_action_protocol.h'])
    if args.native_sink_case=='msi-return-debt':sourcePaths.append(ROOT/'tools/fixtures/log_frequency_msi_return_debt.inc')
    if args.native_sink_case=='power-leaf-failures':sourcePaths.extend([ROOT/'tools/fixtures/log_frequency_power_leaf_failures.inc',ROOT/'native/log_ai_index.h',ROOT/'native/log_export_evidence.h',ROOT/'native/buffered_domain_log.h'])
    if args.native_sink_case=='startup-finite' and getattr(args,'startup_finite_phase',None)=='calibration-restore':sourcePaths.extend([ROOT/'tools/fixtures/log_frequency_calibration_restore.inc',ROOT/'native/hc_model_motion_catalog.h',ROOT/'native/reviewed_gyro_calibration.h',ROOT/'native/windows_motion_submission.h'])
    elif args.native_sink_case=='startup-finite' and getattr(args,'startup_finite_phase',None)=='lifecycle-outcomes':sourcePaths.append(ROOT/'tools/fixtures/log_frequency_lifecycle_outcomes.inc')
    elif args.native_sink_case=='startup-finite':sourcePaths.extend([ROOT/'tools/fixtures/log_frequency_feedback_stop.inc',ROOT/'native/xinput_identity_refresh_policy.h'] if getattr(args,'startup_finite_phase',None)=='feedback-stop' else [ROOT/'tools/fixtures/log_frequency_startup_finite.inc',ROOT/'native/steam_overlay_startup.h'])
    if args.native_sink_case=='snapshots':
        sourcePaths.extend(ROOT/'native'/name for name in (*frame_headers,'log_ai_index.h','log_export_evidence.h'))
    if args.native_sink_case=='common-frame-recovery':
        sourcePaths.extend(ROOT/'native'/name for name in frame_headers)
        sourcePaths.extend([ROOT/'tools/fixtures/log_frequency_common_frame_recovery.inc',ROOT/'native/input_capture_log_evidence.h',ROOT/'native/log_ai_index.h',ROOT/'native/log_export_evidence.h',ROOT/'native/common_frame_log_scope.h'])
    if args.native_sink_case=='quarantine-source':
        sourcePaths.extend(ROOT/'native'/name for name in frame_headers)
        sourcePaths.extend([ROOT/'tools/fixtures/log_frequency_quarantine_source_recovery.inc',ROOT/'native/log_ai_index.h',ROOT/'native/log_export_evidence.h'])
    if args.native_sink_case=='retained-session':sourcePaths.extend([ROOT/'tools/fixtures/log_frequency_retained_session_recovery.inc',ROOT/'tools/input_pipe_retirement_memory_selftest.cpp',ROOT/'tools/fixtures/input_host_clear_retirement/suite.cpp.in',ROOT/'native/input_host_shared_power.h',ROOT/'native/sleep_power_observation.h',ROOT/'native/sleep_power_revocation.h',ROOT/'native/sleep_power_state.h',ROOT/'native/input_host_pipe_transport.h',ROOT/'native/input_host_process_retirement.h',ROOT/'native/log_ai_index.h',ROOT/'native/log_export_evidence.h'])
    if args.native_sink_case=='ui-output-recovery':sourcePaths.extend([ROOT/'tools/fixtures/log_frequency_connection_truth_recovery.inc'] if getattr(args,'ui_output_recovery_phase',None)=='connection-truth' else [ROOT/'native/virtual_controller_ui_output_runtime.h',ROOT/'tools/fixtures/log_frequency_ui_output_recovery.inc'])
    if args.native_sink_case=='ui-output-recovery' and getattr(args,'ui_output_recovery_phase',None)=='connection-truth':
        sourcePaths.extend(ROOT/'native'/name for name in headers)
    if args.native_sink_case=='foreground-wait':sourcePaths.extend([ROOT/'tools/fixtures/log_frequency_foreground_wait.inc',ROOT/'native/msi_native_foreground_isolation_runtime.h',args.foreground_wait_replay])
    if args.native_sink_case=='touch-haptic-preparation':sourcePaths.extend([ROOT/'tools/fixtures'/('log_frequency_touch_haptic_queue_clear.inc' if args.haptic_preparation_phase=='queue-clear' else 'log_frequency_touch_haptic_preparation.inc'),ROOT/'native/touch_haptic_dispatch.h',ROOT/'native/gamepad_serial_job.h'])
    if args.native_sink_case=='touch-haptic-lanes':sourcePaths.extend([ROOT/'tools/fixtures/log_frequency_touch_haptic_lanes.inc',ROOT/'native/touch_haptic_dispatch.h',ROOT/'native/log_ai_index.h',ROOT/'native/log_export_evidence.h',ROOT/'native/buffered_domain_log.h'])
    if args.native_sink_case=='classifier-text':sourcePaths.append(ROOT/'tools/fixtures'/('log_frequency_command_boolean.inc' if args.classifier_phase=='command-result' else 'log_frequency_classifier_text.inc'))
    if args.native_sink_case=='finite-terminals':sourcePaths.extend([ROOT/'tools/fixtures/log_frequency_finite_terminals.inc',ROOT/'native/msi_target_intent_evidence.h'])
    if args.native_sink_case=='boundary-failures':sourcePaths.append(ROOT/'tools/fixtures/log_frequency_boundary_failures.inc')
    if args.native_sink_case=='preselection-stages':
        sourcePaths.extend([ROOT/'tools/fixtures/log_frequency_preselection_stages.inc', *[ROOT/'native'/name for name in (
            'gamepad_driver_setup.h','hidhide_snapshot_target_log.h','oem_key_catalog_log.h',
            'screen_touchpad_log_scope.h','steam_game_link_log_policy.h')]])
    if args.native_sink_case=='path-preparation':sourcePaths.append(ROOT/'tools/fixtures/log_frequency_path_preparation.inc')
    if args.native_sink_case=='record-preparation':sourcePaths.append(ROOT/'tools/fixtures/log_frequency_record_preparation.inc')
    if args.native_sink_case=='ipc-reoffer':sourcePaths.append(ROOT/'tools/fixtures/log_frequency_ipc_reoffer.inc')
    if args.native_sink_case=='diagnostic-memos':sourcePaths.append(ROOT/'tools/fixtures/log_frequency_diagnostic_memo_recovery.inc')
    if args.native_sink_case=='snapshots':sourcePaths.extend([ROOT/'tools/fixtures/log_frequency_snapshot_recovery.inc',ROOT/'native/msi_key_event_class.h',ROOT/'native/virtual_wake_execution_runtime.h',ROOT/'native/msi_dinput_reprobe_log.h'])
    if args.native_sink_case=='sensor-retirement':sourcePaths.extend([ROOT/'native/model_adaptation_log_native.inc',ROOT/'native/virtual_adaptation_log_native.inc'])
    if args.native_sink_case=='msi-feedback':sourcePaths.extend([msiTemplate]+([] if args.msi_feedback_phase=='classification' else [ROOT/'native/touch_feedback_lease.h',ROOT/'native/touch_haptic_dispatch.h']))
    pins=[pin(p) for p in sourcePaths];tools=[pin(pathlib.Path(recipe[k])) for k in ('compiler','linker')];results=[]
    variants=[('current',code),('missing-open-evidence','#define YMCC_NATIVE_FAILURE_PREFIX_ONLY 1\n'+code.replace(omitted,'/* necessary missing-open-evidence control */',1))]
    if args.native_sink_before:sourcePaths.append(args.native_sink_before.resolve());pins=[pin(p) for p in sourcePaths]
    if args.native_sink_case=='sensor-retirement':
        variants=[('current-sensor-retirement',code)]
        if args.native_sink_before:
            before=args.native_sink_before.read_text(encoding='utf-8-sig').replace('\r\n','\n')
            old=code
            for signature in signatures:
                old=old.replace(extract(source,signature),extract(before,signature),1)
            old=old.replace(retirement,extract(before,'static void inputCaptureUnsubscribeWinRtSensorsImpl() {'),1)
            variants.insert(0,('old-sensor-source','#define YMCC_SENSOR_OLD_PREFIX_ONLY 1\n'+old))
        missing=re.sub(r'ymcc::logging::sensorRetirementLogState\(\)\.succeeded\([^;]+;', '', retirement)
        if missing==retirement:raise ValueError('sensor success control hook missing')
        variants.append(('missing-sensor-success','#define YMCC_SENSOR_SUCCESS_PREFIX_ONLY 1\n'+code.replace(retirement,missing,1)))
    if args.sensor_retirement_phase=='source-preparation':
        marker='ymcc::logging::nativeLogFailureEvidence().record(ymcc::logging::NativeLogFailureEvidence::preparationException,event);'
        if helper.count(marker)!=1:raise ValueError('source preparation helper arm anchor missing')
        variants=[('current-sensor-source-preparation',code),('missing-sensor-source-preparation','#define YMCC_SENSOR_SOURCE_PREP_PREFIX_ONLY 1\n'+code.replace(helper,helper.replace(marker,''),1))]
    if args.sensor_retirement_phase=='error-detail':
        marker='return !state.retain(slot,g_powerGeneration.load(std::memory_order_acquire),error.kind,error.code);'
        if code.count(marker)!=1:raise ValueError('sensor exception key control anchor missing')
        variants=[('current-sensor-error-detail',code),
            ('missing-sensor-error-key','#define YMCC_SENSOR_ERROR_KEY_PREFIX_ONLY 1\n'+code.replace(marker,'return !state.retain(slot,g_powerGeneration.load(std::memory_order_acquire));',1))]
        if args.native_sink_before:
            before=args.native_sink_before.read_text(encoding='utf-8-sig').replace('\r\n','\n')
            variants.insert(0,('old-sensor-error-detail','#define YMCC_SENSOR_ERROR_OLD_PREFIX_ONLY 1\n'+code.replace(retirement,extract(before,'static void inputCaptureUnsubscribeWinRtSensorsImpl() {'),1)))
    if args.sensor_retirement_phase=='source-gate':
        variants=[('current-sensor-source-gate',code)]
        if args.native_sink_before:
            before=args.native_sink_before.read_text(encoding='utf-8-sig').replace('\r\n','\n')
            oldHelper=extract(before,'static void logSensorRetirementFailure(const char* event,const char* sensor) noexcept {')
            variants.insert(0,('old-sensor-source-gate','#define YMCC_SENSOR_SOURCE_GATE_OLD_PREFIX_ONLY 1\n'+code.replace(helper,oldHelper,1)))
    if args.native_sink_case=='mirror':
        marker='if(!fileExitCompleted)ymcc::logging::nativeLogFailureEvidence().record('
        if code.count(marker)!=1:raise ValueError('mirror exception scope guard missing')
        variants=[('current-mirror',code),('missing-mirror-scope',code.replace(marker,'ymcc::logging::nativeLogFailureEvidence().record(',1))]
    if args.native_sink_case=='flush':
        flushMarker='ymcc::logging::nativeLogFailureEvidence().record(Failure::eventFlush,nullptr);'
        closeMarker='ymcc::logging::nativeLogFailureEvidence().recordBoundary(Failure::closeFailure);'
        if code.count(flushMarker)!=1 or code.count(closeMarker)!=1:raise ValueError('flush/close control anchor changed')
        variants=[('current-flush',code),
            ('missing-explicit-flush-evidence','#define YMCC_NATIVE_FLUSH_PREFIX_ONLY 1\n'+code.replace(flushMarker,'(void)0; /* missing explicit flush evidence control */',1)),
            ('missing-close-evidence','#define YMCC_NATIVE_CLOSE_CONTROL 1\n'+code.replace(closeMarker,'(void)0; /* missing close evidence control */',1))]
    if args.native_sink_case=='recovery':
        producer=extract(source,'static void logScreenTouchpadObservation(const char* site, const std::string& persona, const json& state) noexcept {')
        oldProducer=producer
        producerEdits=[('unsigned long long generation=0;bool known=false;', 'unsigned long long generation=0,deliveryEpoch=0;bool known=false;'), ('            auto& last=previous[ymcc::logging::screenObservationSlot(persona)];', '            const auto deliveryEpoch=ymcc::logging::nativeLogFailureEvidence().recoveryEpoch();\n            auto& last=previous[ymcc::logging::screenObservationSlot(persona)];'), ('if(last.known && generation==last.generation && persona==last.persona &&', 'if(last.known && generation==last.generation && deliveryEpoch==last.deliveryEpoch && persona==last.persona &&'), ('last.generation=generation;last.known=true;', 'last.generation=generation;last.deliveryEpoch=deliveryEpoch;last.known=true;')]
        for before,after in reversed(producerEdits):
            if oldProducer.count(after)!=1:raise ValueError('source recovery control anchor changed')
            oldProducer=oldProducer.replace(after,before,1)
        classifier=extract(source,'static bool nativeLifecycleRecordIsStreaming(const char* event, const json& detail) {')
        screenReset='screenState.known='
        personaReset='        for(auto& memo:screenPersonaStates)memo.known=false;\n'
        if classifier.count(screenReset)!=1 or classifier.count(personaReset)!=1:raise ValueError('classifier recovery control anchor changed')
        oldClassifier=classifier.replace(screenReset,'',1).replace(personaReset,'',1)
        variants=[('current-recovery',code),
            ('old-screen-source-memo','#define YMCC_SCREEN_RECOVERY_PREFIX_ONLY 1\n'+code.replace(producer,oldProducer,1)),
            ('old-screen-classifier-memo','#define YMCC_SCREEN_RECOVERY_PREFIX_ONLY 1\n'+code.replace(classifier,oldClassifier,1))]
    if args.native_sink_case=='preparation':
        producer=extract(source,'static void logScreenTouchpadObservation(const char* site, const std::string& persona, const json& state) noexcept {')
        currentCatch='    } catch (...) {ymcc::logging::nativeLogFailureEvidence().record(ymcc::logging::NativeLogFailureEvidence::preparationException,"screen-touchpads-state");}'
        oldCatch='    } catch (...) { /* A diagnostic allocation/sink failure cannot change the IPC result. */ }'
        guard='            if(ymcc::logging::nativeLogFailureEvidence().screenPreparationFailurePending.load(std::memory_order_acquire))return;\n'
        oldProducer=producer
        for before,after in [(currentCatch,oldCatch),(guard,'')]:
            if oldProducer.count(before)!=1:raise ValueError('screen preparation source control anchor changed')
            oldProducer=oldProducer.replace(before,after,1)
        disarm='            if(kind==preparationException&&event&&std::string_view(event)=="screen-touchpads-state")\n                screenPreparationFailurePending.store(true,std::memory_order_release);\n'
        header=(ROOT/'native/log_snapshot_state.h').read_text(encoding='utf-8-sig').replace('\r\n','\n')
        if header.count(disarm)!=1:raise ValueError('preparation arm header control changed')
        oldHeader=header.replace(disarm,'',1).replace('#pragma once\n','',1)
        # Inline one exact private header variant into the control translation
        # unit. The product header has no test conditional or private include.
        oldArmCode=code.replace('#include "log_snapshot_state.h"',oldHeader,1)
        variants=[('current-preparation',code),
            ('old-screen-preparation-source','#define YMCC_SCREEN_PREP_SOURCE_PREFIX_ONLY 1\n'+code.replace(producer,oldProducer,1)),
            ('old-screen-preparation-arm','#define YMCC_SCREEN_PREP_NATIVE_PREFIX_ONLY 1\n'+oldArmCode)]
    if args.native_sink_case=='ipc-reoffer':variants=[('current-ipc-reoffer-event-gates' if getattr(args,'ipc_reoffer_phase',None)=='event-gates' else 'current-ipc-reoffer',code)]
    if args.native_sink_case=='shortcut-outcomes':variants=[('current-shortcut-outcomes',code)]
    if args.native_sink_case=='msi-return-debt':variants=[('current-msi-return-debt',code)]
    if args.native_sink_case=='power-leaf-failures':variants=[('current-power-leaf-failures',code)]
    if args.native_sink_case=='startup-finite':variants=[('current-startup-finite',code)]
    if args.native_sink_case=='common-frame-recovery':variants=[('current-common-frame-recovery',code)]
    if args.native_sink_case=='quarantine-source':variants=[('current-quarantine-source',code)]
    if args.native_sink_case=='retained-session':variants=[('current-retained-session',code)]
    if args.native_sink_case=='ui-output-recovery':variants=[('current-ui-output-recovery',code)]
    if args.native_sink_case=='foreground-wait':variants=[('current-foreground-wait',code)]
    if args.native_sink_case=='touch-haptic-preparation':variants=[('current-touch-haptic-queue-clear' if args.haptic_preparation_phase=='queue-clear' else 'current-touch-haptic-preparation',code)]
    if args.native_sink_case=='touch-haptic-lanes':variants=[('current-touch-haptic-lanes',code)]
    if args.native_sink_case=='classifier-text':variants=[('current-classifier-text',code)]
    if args.native_sink_case=='finite-terminals':variants=[('current-finite-terminals',code)]
    if args.native_sink_case=='boundary-failures':variants=[('current-boundary-failures',code)]
    if args.native_sink_case=='preselection-stages':variants=[('current-preselection-stages',code)]
    if args.native_sink_case=='path-preparation':variants=[('current-path-preparation',code)]
    if args.native_sink_case=='record-preparation':variants=[('current-record-preparation',code)]
    if args.native_sink_case=='diagnostic-memos':variants=[('current-diagnostic-memos',code)]
    if args.native_sink_case=='snapshots':variants=[('current-snapshots',code)]
    if args.native_sink_case=='msi-feedback':
        variants=[('current-msi-feedback',code)]
        if args.native_sink_before:
            before=args.native_sink_before.read_text(encoding='utf-8-sig').replace('\r\n','\n');oldCode=code
            for signature in signatures:
                oldCode=oldCode.replace(extract(source,signature),extract(before,signature),1)
            oldMsi=extract(before,'static MsiDinputFeedbackResult msiDinputFeedbackWrite(BYTE smallMotor, BYTE largeMotor,')
            oldMsi=oldMsi.replace(needle,'    if(logDetail)try{msiFailurePreparationFaultPoint();result.interfacePath=record.interfacePath;',1)
            oldCode=oldCode.replace(msiBody,oldMsi,1)
            variants.insert(0,('old-msi-feedback','#define YMCC_MSI_OLD_PREFIX_ONLY 1\n'+oldCode))
    if args.review_existing_run:
        if args.native_sink_case!='flush':raise ValueError('native existing source reference only supports flush controls')
        original=args.review_existing_run.resolve()/'current-flush.cpp'
        if original.read_bytes()!=code.encode('utf8'):raise ValueError('positive flush fixture changed;cannot reference existing execution')
        variants=variants[1:]
    for variant,text in variants:
        cpp=run/(variant+'.cpp');exe=run/(variant+'.exe');put(cpp,text)
        command=[recipe['compiler'],'/nologo','/std:c++20','/utf-8','/EHsc','/MT','/O2','/W4','/WX','/wd4505','/showIncludes',
            '/I'+str(ROOT/'native'),'/I'+str(ROOT/'deps/json'),'/I'+str(ROOT/'tools'),str(cpp),'/Fo'+str(run/(variant+'.obj')),'/Fe'+str(exe),'/link','/VERBOSE:LIB','kernel32.lib','advapi32.lib','user32.lib']
        if current_writer_dependencies:command.insert(1,'/bigobj')
        if args.native_sink_case=='sensor-retirement':command+=['runtimeobject.lib','oleaut32.lib']
        save(run/(variant+'.command.json'),command);built=subprocess.run(command,cwd=run,env=env,capture_output=True,timeout=90)
        put(run/(variant+'.compile.stdout.raw'),built.stdout);put(run/(variant+'.compile.stderr.raw'),built.stderr);save(run/(variant+'.COMPILE.json'),dict(exitCode=built.returncode))
        if built.returncode:raise RuntimeError('native sink compile failed '+variant)
        output=(built.stdout+built.stderr).decode('utf8',errors='replace')
        includes=[pathlib.Path(m[1].strip()) for line in output.splitlines() if (m:=re.match(r'^Note: including file:\s*(.*)$',line))]
        libs=[pathlib.Path(m[1]) for line in output.splitlines() if (m:=re.match(r'^\s*Searching (.+\.lib):?\s*$',line,re.I))]
        unique=lambda values:list({str(p.resolve()).lower():p for p in values}.values())
        graph=dict(source=pin(cpp),includes=[pin(p) for p in unique(includes)],libraries=[pin(p) for p in unique(libs)],executable=pin(exe));save(run/(variant+'.GRAPH.json'),graph)
        if not includes or not libs:raise ValueError('native sink dependency graph missing')
        phase=args.snapshot_phase or (args.finite_terminal_phase if args.native_sink_case=='finite-terminals' else None)
        ran=subprocess.run([str(exe),str(run/(variant+'-files'))]+(['--'+phase] if phase else []),cwd=run,env=env,capture_output=True,timeout=45 if args.sensor_retirement_phase=='source-gate' else 25)
        put(run/(variant+'.stdout.raw'),ran.stdout);put(run/(variant+'.stderr.raw'),ran.stderr);save(run/(variant+'.RUN.json'),dict(exitCode=ran.returncode))
        result=json.loads(ran.stdout);save(run/(variant+'.RESULT.json'),result);failed=[q['name'] for q in result['checks'] if not q['pass']]
        if variant in ('current','current-mirror','current-flush','current-recovery','current-preparation','current-sensor-retirement','current-sensor-source-preparation','current-sensor-error-detail','current-sensor-source-gate','current-msi-feedback','current-snapshots','current-diagnostic-memos','current-ipc-reoffer','current-ipc-reoffer-event-gates','current-record-preparation','current-classifier-text','current-path-preparation','current-preselection-stages','current-boundary-failures','current-finite-terminals','current-shortcut-outcomes','current-msi-return-debt','current-startup-finite','current-foreground-wait','current-ui-output-recovery','current-common-frame-recovery','current-quarantine-source','current-retained-session','current-touch-haptic-lanes','current-touch-haptic-preparation','current-touch-haptic-queue-clear','current-power-leaf-failures'):
            if ran.returncode!=0 or failed:raise ValueError('actual native sink failure checks failed')
        elif variant=='old-msi-feedback':
            if ran.returncode!=2 or failed!=['managed first MSI failure is resident with detail OFF']:raise ValueError('old MSI missing resident failure was not rejected')
        elif variant=='old-sensor-source-gate':
            if ran.returncode!=2 or failed!=['50000 actual original four-API retirement calls skip repeated JSON without consuming a C++ allocation fault']:raise ValueError('old source JSON construction was not rejected')
        elif variant=='old-sensor-error-detail':
            if ran.returncode!=2 or failed!=['four original catches retain actual WinRT exception HRESULT bits and failed subscription flags']:raise ValueError('old sensor exception detail was not rejected')
        elif variant=='missing-sensor-error-key':
            if ran.returncode!=2 or failed!=['changed HRESULT retains one new witness for its own operation and sensor']:raise ValueError('missing error key was not rejected')
        elif variant=='missing-sensor-source-preparation':
            if ran.returncode!=2 or failed!=['actual failed receipt construction arms named preparation evidence before Native append']:raise ValueError('missing source preparation evidence was not rejected')
        elif variant=='old-sensor-source':
            if ran.returncode!=2 or failed!=['first four original sensor API failures remain resident with detail OFF']:raise ValueError('old sensor source was not rejected')
        elif variant=='missing-sensor-success':
            if ran.returncode!=2 or failed!=['same-power errors after corresponding actual success retain four fresh witnesses']:raise ValueError('missing sensor success was not rejected')
        elif variant=='old-screen-preparation-source':
            if ran.returncode!=2 or failed!=['actual source allocation failure is recorded separately from file failures']:raise ValueError('old preparation source not rejected')
        elif variant=='old-screen-preparation-arm':
            if ran.returncode!=2 or failed!=['actual Native preparation allocation failure rearms current screen evidence without pretending file failure']:raise ValueError('old preparation arm not rejected')
        elif variant in ('old-screen-source-memo','old-screen-classifier-memo'):
            if ran.returncode!=2 or failed!=['same current screen state is retained after original file exit recovers']:raise ValueError('old screen memo loss was not rejected')
        elif variant=='missing-explicit-flush-evidence':
            if ran.returncode!=2 or failed!=['original explicit event flush failure is retained']:raise ValueError('missing flush evidence not rejected')
        elif variant=='missing-close-evidence':
            if ran.returncode!=2 or failed!=['controlled close refusal is retained before original clear']:raise ValueError('missing close evidence not rejected')
        elif variant=='missing-mirror-scope':
            if ran.returncode!=2 or failed!=['postwrite mirror exception is not misclassified as Native file sink exception']:raise ValueError('missing mirror scope was not rejected')
        elif ran.returncode!=2 or failed!=['actual open failure is counted in event lane']:raise ValueError('missing open evidence was not rejected by original assertion')
        if args.snapshot_phase and (result.get('selectedCase')!='native-sink-snapshots' or
                result.get('selectedPhase')!=args.snapshot_phase or len(result['checks'])!=8 or
                result['checks'][-1]['name']!='read attempts survive both resident paths without manufacturing a cached connection edge'):
            raise ValueError('native snapshot selection mismatch')
        if result['handlesBefore']!=result['handlesAfter']:raise ValueError('native sink private handles not returned')
        results.append(dict(variant=variant,nativeExitCode=ran.returncode,result=pin(run/(variant+'.RESULT.json')),graph=pin(run/(variant+'.GRAPH.json'))))
    for item in pins+tools:
        if pin(pathlib.Path(item['path']))!=item:raise ValueError('native sink input changed')
    report=dict(selectedCase='native-sink-failure',pass_=True,runs=results,sourcePins=pins,tools=tools,out=str(run),
        defaultSuiteExecuted=False,productSdkDeviceSleepExecuted=False,originalFunctions=10 if args.native_sink_case=='sensor-retirement' else 6,originalAdaptationGuardPrefixes=2 if args.native_sink_case=='sensor-retirement' else 0,exportBlockExecuted=not bool(args.snapshot_phase),
        limits='controlled streambuf faults;real ofstream open and successful writes;rotation/domain/deferred queues are ports;no complete runtime delivery proof')
    if args.snapshot_phase:report['selectedPhase']=args.snapshot_phase
    save(run/'RESULT.json',report);print(json.dumps(report,ensure_ascii=False));return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-dir", type=pathlib.Path,
                        default=ROOT.parents[1] / "Build/Validation/LogFrequency")
    parser.add_argument("--gpu-windows-result", type=pathlib.Path, help="Production Windows offline transport responses for capability-log checks")
    parser.add_argument("--oem-parser-only", action="store_true", help="Compile the extracted ROG and OneX parsers with inert log and publication ports")
    parser.add_argument("--sdk-first-response",type=pathlib.Path,help="Actual-source fake-SDK reply for Native journal bridge replay")
    parser.add_argument("--review-existing-run",type=pathlib.Path,help="Read an immutable completed producer after a postcheck repair;never rebuild or rerun it")
    parser.add_argument("--case", choices=["aya-keyboard-source", "exit-event-owner", "adaptation-facts", "decky-mode-health", "fan-lifecycle-envelope", "primary-log-retry", "native-sink-failure", "http-failure-reason", "input-capture-writer-identity"], help="Directed logging consumer; default suite remains separate")
    parser.add_argument("--deferred-post-phase",choices=["submission-kinds"],help="Only the original deferred diagnostic submission exception boundaries")
    parser.add_argument("--decky-log-phase",choices=["memo-exception","memo-last-commit","jsonl-boundary","failure-counters","loader-lifecycle","lossless-action-trace"],help="Only the selected Decky log writer boundary")
    parser.add_argument("--startup-finite-phase",choices=["feedback-stop","lifecycle-outcomes","calibration-restore"],help="Only selected finite lifecycle receipts;default startup selection retained")
    parser.add_argument("--finite-terminal-phase",choices=["startup-outcomes","rog-recovery-outcomes","intent-delivery"],help="Only selected original finite startup, ROG recovery or bounded intent delivery outcomes")
    parser.add_argument("--native-sink-case",choices=["mirror","flush","recovery","preparation","sensor-retirement","msi-feedback","snapshots","diagnostic-memos","ipc-reoffer","record-preparation","classifier-text","path-preparation","preselection-stages","boundary-failures","deferred-post-witness","finite-terminals","intent-preflight","shortcut-outcomes","msi-return-debt","startup-finite","foreground-wait","ui-output-recovery","common-frame-recovery","quarantine-source","retained-session","touch-haptic-lanes","touch-haptic-preparation","power-leaf-failures"],help="Only selected mirror,flush/close,screen or sensor-retirement boundary;original Native append checks remain separate")
    parser.add_argument("--classifier-phase",choices=["command-result"],help="Only original command-result boolean classification and logger;no Host requests")
    parser.add_argument("--msi-feedback-phase",choices=["classification"],help="Only original MSI feedback classifier and Native lanes;no output lease or device calls")
    parser.add_argument("--ui-output-recovery-phase",choices=["connection-truth"],help="Only original connection truth producer and Native file-recovery boundary")
    parser.add_argument("--snapshot-phase",choices=["controller-fallback-edges"],help="Only original controller fallback logs and their edge references")
    parser.add_argument("--haptic-preparation-phase",choices=["queue-clear"],help="Only original accepted-summary queue-clear and pending-latch observations")
    parser.add_argument("--foreground-wait-replay",type=pathlib.Path,help="Explicit bounded extracted field replay for foreground-wait only")
    parser.add_argument("--aya-keyboard-case",choices=["legacy-air"],help="Only the selected legacy AIR function-key witness; existing AYA cases stay separate")
    parser.add_argument("--adaptation-export-boundary",choices=["index","model","facts-rejected","facts-rejected-resume","signals-rejected"],help="Only selected original export/index or rejected-facts boundary")
    parser.add_argument("--adaptation-record-boundary",choices=["open-visibility"],help="Only original Start open-result diagnostic initializer;no Start or device work")
    parser.add_argument("--adaptation-selector-boundary",choices=["guide"],help="Only final AI guide boundary;selector15 stays separate")
    parser.add_argument("--adaptation-selector-only",action="store_true",help="Only original selector plus bounded rejected-context evidence;other adaptation groups stay separate")
    parser.add_argument("--adaptation-journal-only",action="store_true",help="Only original Journal failure/defer branch evidence")
    parser.add_argument("--store-status-before",type=pathlib.Path,help="Explicit old header for full normal status parity in stores-only phase")
    parser.add_argument("--journal-failure-phase",choices=["budget","budget-tail","io","read","meta","meta-fields","stores","stores-control","prefix","prefix-control","prefix-faults","prefix-utf8"],help="Only selected Journal IO,read or metadata failure/publication boundary")
    parser.add_argument("--journal-failure-control",action="store_true",help="Only necessary missing-stage evidence assertion against an explicit old source")
    parser.add_argument("--adaptation-export-only",action="store_true",help="Only current-process first-witness export boundaries of adaptation-facts;existing selector/system groups stay separate")
    parser.add_argument("--source",type=pathlib.Path,help="Fixed main source for a directed consumer run")
    parser.add_argument("--native-sink-before",type=pathlib.Path,help="Optional exact pre-fix source for sensor-retirement control")
    parser.add_argument("--sensor-retirement-phase",choices=["source-preparation","error-detail","source-gate"],help="Only original sensor receipt preparation,caught-exception detail or source repeat preflight")
    parser.add_argument("--ipc-reoffer-phase",choices=["event-gates"],help="Only original IPC overflow and unclassified event gate file-recovery paths")
    parser.add_argument("--fan-lifecycle-case", choices=["text", "boundary", "failures", "detail-failures", "coordinator-rewrite"], help="Only selected Fan text,boundary or failure evidence;original envelope checks remain separate")
    parser.add_argument("--exit-event-case",choices=["wait-failure","session-marker"],help="Only original exit failure registration or session marker scope")
    parser.add_argument("--exit-event-phase",choices=["recovery"],help="Only original failed exit log recovery suffix")
    args = parser.parse_args()
    if args.classifier_phase and (args.case!="native-sink-failure" or args.native_sink_case!="classifier-text" or any(value for key,value in vars(args).items() if key not in ("case","native_sink_case","classifier_phase","source","output_dir"))):parser.error("--classifier-phase requires exclusive native-sink-failure/classifier-text")
    if args.msi_feedback_phase and (args.case!="native-sink-failure" or args.native_sink_case!="msi-feedback" or any(value for key,value in vars(args).items() if key not in ("case","native_sink_case","msi_feedback_phase","source","output_dir"))):parser.error("--msi-feedback-phase requires exclusive native-sink-failure/msi-feedback")
    if args.ui_output_recovery_phase and (args.case!="native-sink-failure" or args.native_sink_case!="ui-output-recovery" or any(value for key,value in vars(args).items() if key not in ("case","native_sink_case","ui_output_recovery_phase","source","output_dir"))):parser.error("--ui-output-recovery-phase requires exclusive native-sink-failure/ui-output-recovery")
    if args.snapshot_phase and (args.case!="native-sink-failure" or args.native_sink_case!="snapshots" or any(value for key,value in vars(args).items() if key not in ("case","native_sink_case","snapshot_phase","source","output_dir"))):parser.error("--snapshot-phase requires exclusive native-sink-failure/snapshots")
    if args.adaptation_record_boundary and (args.case!="adaptation-facts" or any(value for key,value in vars(args).items() if key not in ("case","adaptation_record_boundary","output_dir"))):parser.error("--adaptation-record-boundary requires exclusive adaptation-facts")
    if args.decky_log_phase and (args.case!="decky-mode-health" or any((args.native_sink_case,args.finite_terminal_phase,args.deferred_post_phase,args.source,args.native_sink_before,args.review_existing_run))):parser.error("--decky-log-phase requires exclusive decky-mode-health")
    if args.haptic_preparation_phase and (args.case!="native-sink-failure" or args.native_sink_case!="touch-haptic-preparation"):parser.error("--haptic-preparation-phase requires native-sink-failure/touch-haptic-preparation")
    if args.ipc_reoffer_phase and (args.case!="native-sink-failure" or args.native_sink_case!="ipc-reoffer"):parser.error("--ipc-reoffer-phase requires native-sink-failure/ipc-reoffer")
    if args.exit_event_phase and (args.case != "exit-event-owner" or args.exit_event_case != "wait-failure"):parser.error("--exit-event-phase requires wait-failure")
    if args.exit_event_case and args.case != "exit-event-owner":parser.error("--exit-event-case requires exit-event-owner")
    if args.fan_lifecycle_case in ("failures","detail-failures","coordinator-rewrite") and any(value for key,value in vars(args).items() if key not in ("case","fan_lifecycle_case","source","output_dir")):parser.error("Fan failure selection requires exclusive fan-lifecycle-envelope")
    if args.fan_lifecycle_case and args.case != "fan-lifecycle-envelope":parser.error("--fan-lifecycle-case requires --case fan-lifecycle-envelope")
    if args.store_status_before and args.journal_failure_phase not in ("stores","stores-control","prefix","prefix-control","prefix-faults","prefix-utf8"):parser.error("old store status header requires stores phase")
    if args.journal_failure_phase and (not args.adaptation_journal_only or args.journal_failure_control):parser.error("journal phase requires exclusive journal-only without core control")
    if args.journal_failure_control and not args.adaptation_journal_only:parser.error("journal failure control requires journal-only")
    if args.adaptation_journal_only and (args.case!="adaptation-facts" or args.adaptation_export_only or args.adaptation_selector_only or args.native_sink_case or args.aya_keyboard_case or args.fan_lifecycle_case or args.exit_event_case or args.source or args.review_existing_run):parser.error("journal-only requires exclusive adaptation-facts")
    if args.adaptation_selector_boundary and not args.adaptation_selector_only:parser.error("--adaptation-selector-boundary requires selector-only")
    if args.adaptation_selector_only and (args.case != "adaptation-facts" or args.adaptation_export_only):parser.error("--adaptation-selector-only requires adaptation-facts and cannot combine with export-only")
    if args.adaptation_export_boundary and not args.adaptation_export_only:parser.error("--adaptation-export-boundary requires --adaptation-export-only")
    if args.adaptation_export_only and args.case != "adaptation-facts":parser.error("--adaptation-export-only requires --case adaptation-facts")
    if args.aya_keyboard_case and args.case != "aya-keyboard-source":parser.error("--aya-keyboard-case requires --case aya-keyboard-source")
    if args.sensor_retirement_phase and (args.case != "native-sink-failure" or args.native_sink_case != "sensor-retirement"):parser.error("--sensor-retirement-phase requires sensor-retirement")
    if args.native_sink_before and (args.case != "native-sink-failure" or args.native_sink_case != "sensor-retirement"):parser.error("--native-sink-before requires sensor-retirement")
    if args.startup_finite_phase and (args.case!="native-sink-failure" or args.native_sink_case!="startup-finite" or any(value for key,value in vars(args).items() if key not in ("case","native_sink_case","startup_finite_phase","source","output_dir"))):parser.error("--startup-finite-phase requires exclusive native-sink-failure/startup-finite")
    if args.finite_terminal_phase and (args.case!="native-sink-failure" or args.native_sink_case!="finite-terminals"):parser.error("--finite-terminal-phase requires native-sink-failure/finite-terminals")
    if args.deferred_post_phase and (args.case!="native-sink-failure" or args.native_sink_case!="deferred-post-witness"):parser.error("--deferred-post-phase requires native-sink-failure/deferred-post-witness")
    if args.foreground_wait_replay and (args.case!="native-sink-failure" or args.native_sink_case!="foreground-wait"):parser.error("--foreground-wait-replay requires foreground-wait")
    if args.native_sink_case=="foreground-wait" and not args.foreground_wait_replay:parser.error("foreground-wait requires explicit --foreground-wait-replay")
    if args.native_sink_case and args.case != "native-sink-failure":parser.error("--native-sink-case requires native-sink-failure")
    if args.case == "input-capture-writer-identity":
        if any(value for key, value in vars(args).items() if key not in ('case', 'source', 'output_dir')):
            parser.error("input-capture-writer-identity requires an exclusive directed selection")
        return run_input_capture_writer_identity_case(args)
    if args.case == "http-failure-reason":
        return run_http_failure_reason_case(args)
    if args.case == "native-sink-failure":
        return run_native_sink_failure_case(args)
    if args.case == "primary-log-retry":
        return run_primary_log_retry_case(args)
    if args.case == "fan-lifecycle-envelope":
        return run_fan_lifecycle_envelope_case(args)
    if args.case == "decky-mode-health":
        return run_decky_mode_health_case(args)
    if args.case == "exit-event-owner":
        return run_exit_event_owner_case(args)
    if args.case == "adaptation-facts":
        if args.adaptation_journal_only:return run_journal_failure_case(args)
        return run_adaptation_facts_case(args)
    review_run=args.review_existing_run.resolve() if args.review_existing_run else None

    output = args.output_dir.resolve()
    output.mkdir(parents=True, exist_ok=True)
    run = output / ("run-" + datetime.datetime.now().strftime("%Y%m%d-%H%M%S") + "-" + str(os.getpid()))
    run.mkdir(exist_ok=False)
    sdk_response_path=args.sdk_first_response.resolve() if args.sdk_first_response else None
    sdk_response_bytes=sdk_response_path.read_bytes() if sdk_response_path else None
    if sdk_response_bytes is not None:(run/"sdk-first-response.json").write_bytes(sdk_response_bytes)
    gpu_result_path = args.gpu_windows_result.resolve() if args.gpu_windows_result else None
    if gpu_result_path:
        gpu_result_bytes = gpu_result_path.read_bytes()
        gpu_result = json.loads(gpu_result_bytes)
        if not (gpu_result.get("ok") and gpu_result.get("productionReader") and gpu_result.get("productionApply")):
            raise ValueError("GPU Windows result is not a passing production transport fixture")
    else:
        gpu_result_bytes = None
    extra_headers = {name:(ROOT/"native"/name).read_bytes() for name in ("input_capture_log_evidence.h", "log_snapshot_state.h", "virtual_start_protection.h", "rog_fse_experiment_policy.h", "sleep_fact_log_record.h", "log_jsonl_boundary.h", "sleep_steam_recovery.h", "sleep_recovery_auto.h", "decky_sidebar_diagnostics.h", "model_adaptation_log.h", "model_adaptation_summary.h", "onex_x2_protocol.h", "virtual_adaptation_evidence.h", "virtual_adaptation_log_native.inc", "model_adaptation_log_native.inc", "../capabilities/HcOneXVendorInputContract.h", "../capabilities/HcOemInputCapabilityBinding.h", "../capabilities/hc-device-catalog.generated.h")}
    source_path = args.source.resolve() if args.source else ROOT / "native/main.cpp"
    source_bytes = source_path.read_bytes()
    source = source_bytes.decode("utf-8-sig").replace("\r\n", "\n")
    # Bind one known definition, not a forward declaration or the call site.
    observer_signatures = (
        "static void hidHideObserveRawInputDevice(HANDLE rawDevice) {",
        "static void hidHideObserveRawInputDevice(HANDLE rawDevice, const RAWINPUT* packet, UINT receivedBytes, DWORD deckMessageTime) {",
    )
    def extract_observer(text):
        if sum(text.count(sig) for sig in observer_signatures)!=1:
            raise ValueError("Missing or ambiguous raw input identity observer")
        return extract(text,next(sig for sig in observer_signatures if sig in text))
    identity_observer = extract_observer(source)
    header = ROOT / "native/log_frequency_policy.h"
    header_bytes = header.read_bytes()
    (run / "bound-main.cpp").write_bytes(source_bytes)
    (run / "bound-log-frequency-policy.h").write_bytes(header_bytes)
    functions = [extract(source, x) for x in (
        "static bool domainLogEnabled(const char* domain) {",
        "static bool sensorDetailLoggingGate() {",
        "static void rotateOneLogFile(const std::wstring& path, unsigned long long maxBytes)",
        "static void mirrorLifecycleToDomains(const char* event, const json& detail) {",
        "static bool nativeLifecycleEventIsBase(const char* event) {",
        "static void flushNativeLifecycleLogs(bool closeDetail) {",
        "static bool nativeLifecycleRecordIsStreaming(const char* event, const json& detail) {",
        "static void appendNativeLifecycleLog(const char* event, const json& observed) {",
        "static void domainLogGateRecord(const char* source, bool enabled) {",
        "static const char* syncDiagnosticHostFlag(const std::wstring& flag, bool enabled) noexcept {",
        "static std::atomic<const char*>& inputHostFlagSyncOutcome() noexcept {",
        "static void inputHostCostFlagSync() {",
        "template<class Record>\nstatic auto inputCaptureAppendRecord(Record&& rec, const ymcc::logging::CaptureDrainEvidence::Batch* batch=nullptr) {",
        "static void inputCaptureAppend(const json& rec) {",
        "static auto inputCaptureAppendOwned(json&& rec, const ymcc::logging::CaptureDrainEvidence::Batch* batch=nullptr) {",
        "static void inputCaptureQueueLocked(json rec, const ymcc::logging::NeptuneCapture* deck) {",
        "static void inputCaptureQueueSample(json rec) {",
        "static void inputCaptureQueueNeptune(const ymcc::logging::NeptuneCapture& offer) {",
        "static void inputCaptureDrainQueuedSamples() {",
        "static void sgRecordFact(const char* event, const json& details) {",
        "static void record_gpu_dedicated_memory_capability(const json& result) {",
        "static void hidHideLogPhysicalIdentityObservation(",
    )]
    # rotateOneLogFile has a forward declaration with a default argument. Select
    # its definition explicitly to avoid extracting the next unrelated function.
    functions[2] = extract(source, "static void rotateOneLogFile(const std::wstring& path, unsigned long long maxBytes) {")
    prepared_writer = "static void appendNativeLifecyclePrepared(" in source
    if prepared_writer:
        functions[7] = extract(source,"static void appendNativeLifecyclePrepared(const char* event,const json& detail,bool baseEvent,const std::string* encoded) {") + "\n" + functions[7]
    classifier_helpers = [extract(source, selector) for selector in (
        "static bool nativeCalibrationWaitIsStreaming(", "static bool nativeLateHideOffIsStreaming(") if selector in source]
    device_change_selector = "static void sgRecordDeviceChange(unsigned long long code, bool userStandby,"
    device_change_writer = extract(source, device_change_selector) if device_change_selector in source else None
    writer_headers = ("gamepad_driver_setup.h", "hidhide_snapshot_target_log.h",
        "input_host_diagnostic_dispatch.h", "oem_key_catalog_log.h", "oem_shortcut_trace.h",
        "screen_touchpad_log_scope.h", "steam_game_link_log_policy.h")
    extra_headers.update({name: (ROOT/"native"/name).read_bytes() for name in writer_headers})
    functions.append(extract(source,"static json inputHostRecoveryEpisodeLogRecord(const json& requestId,unsigned long long hostEpoch,"))
    fan = extract(source, 'ipc_on("fanLog.setEnabled", [](const json& a) -> json {')
    fan_body = fan[fan.index("{"):]
    family = extract(source, "        if (controllerMotion) {")
    family_log = extract(family, "if (g_sensorDetailLogging.load(std::memory_order_acquire)) {")
    inspection_source = (ROOT / "native/sleep_steam_recovery.h").read_text(encoding="utf-8-sig").replace("\r\n", "\n")
    inspection_log = extract(inspection_source, "static void recordInspection(unsigned long long generation, const char* purpose, const json& observed) noexcept {")
    decky_log = extract(source, 'static std::wstring deckySidebarLogPath() {') + "\n" + extract(source, 'static void deckySidebarDiagnostic(const char* event,const json& detail,bool force,const ymcc::steamfailure::FailureContext* failure) {')
    screen_log = extract(source, 'static void logScreenTouchpadObservation(const char* site, const std::string& persona, const json& state) noexcept {')
    steam_log_projection = extract(source, "static json nativeSteamGameLinkLogDetail(const json& detail) {")
    prelude = r"""
#define NOMINMAX
#include <windows.h>
#include <algorithm>
#include <array>
#include <atomic>
#include <cctype>
#include <charconv>
#include <cstring>
#include <deque>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <mutex>
#include <map>
#include "decky_sidebar_diagnostics.h"
#include <sstream>
#include <string>
#include <utility>
#include <vector>
#include "json.hpp"
#include "log_frequency_policy.h"
#include "log_snapshot_state.h"
#include "rog_fse_experiment_policy.h"
#include "sleep_fact_log_record.h"
#include "log_jsonl_boundary.h"
#include "input_capture_log_evidence.h"
#include "virtual_adaptation_evidence.h"
#include "virtual_start_protection.h"
#include <Xinput.h>
using json = nlohmann::json;
// Sleep activity sampling is outside this isolated journal/writer fixture.
static void sgSleepActivityOnFact(const char*,const json&) {}
static void flushTdpObservationLogs(bool = false) {}
// Detailed monitor sink is tested by monitor_detail_bounds_selftest; this fixture owns only legacy writer lanes.
static void monitorDetailGateChanged(bool) {}
namespace fspath = std::filesystem;
static std::wstring g_testRoot, SG_FACT_LOG;
struct MachineIdentityFixture {
    std::string deviceClass="HandheldCompanion.Devices.ClawCG3EM",manufacturer="MSI",
        systemProduct="G3E fixture",processor="Intel fixture",product="fixture",systemVersion="fixture";
    int family=0;
    bool resolved=true,attempted=true;
};
struct VirtualEvidenceSourceFixture {
    std::string inputSource="xinput";XINPUT_GAMEPAD pad{};
    uint64_t readAttemptSequence=17,readStartedTick=100,readCompletedTick=101,readPowerGeneration=23,readTopologyGeneration=11,readContinuityGeneration=7;
    unsigned primarySlot=0;bool live=true,readContextStable=true;
    unsigned connectedMask=0;uint64_t neptuneRevision=0,neptuneRawGeneration=0,neptuneTick=0;
    struct {bool observed=false;unsigned sequence=0;} neptuneMotion;
};
static const VirtualEvidenceSourceFixture* t_commonFrameSource=nullptr;
static MachineIdentityFixture g_machineIdentity;
static const char* ymccFamilyName(int) { return "fixture-family"; }
static const unsigned SG_FACT_HISTORY_LIMIT = 512;
static std::mutex g_sgFactMx;
static std::deque<std::string> g_sgFacts;
static std::string sgFactTimestamp() { return "2000-01-01T00:00:00.000"; }
static std::wstring app_data_dir() { return g_testRoot; }
static std::wstring yemancc_data_dir() { return g_testRoot; }
static std::string W2U(const std::wstring& s) { return std::string(s.begin(), s.end()); }
static unsigned long long kLogMaxBytes = 256; // fixture threshold only; production stays 5 MiB
static std::atomic<bool> g_domainLogEnabled[2] = {false, false};
static std::atomic<bool> g_sensorDetailLogging{false};
static std::atomic<bool> g_fanLogEnabled{false};
static std::wstring g_fanLogFile;
static std::atomic<int> g_powerLifecycle{0};
static std::atomic<unsigned long long> g_powerGeneration{0};
static HWND g_hwnd = nullptr;
static const char* powerLifecycleName(int) { return "offline-fixture"; }
static std::string nativeLifecycleTimestamp() { return "2000-01-01T00:00:00.000"; }
struct HidHidePhysicalIdentity {
    bool resolved=true;
    std::string sourcePath,deviceInstanceId,baseContainerDeviceInstanceId;
    unsigned short vendorId=0x17ef,productId=0x61ed,usagePage=1,usage=5;
};
static std::mutex g_nativeLifecycleLogMx;
static std::ofstream g_nativeLifecycleLog;
static uint32_t g_nativeLifecycleFrameWrites = 0;
static std::ofstream g_nativeDetailLog;
static uint32_t g_nativeDetailWrites = 0;
static ULONGLONG g_nativeDetailLastFlushTick = 0;
static std::mutex g_domainLogGateTimelineMx;
static std::vector<std::pair<std::string, ULONGLONG>> g_domainLogGateTimeline;
static ULONGLONG g_domainLogGateTrimmed = 0;
static bool g_domainLogGateKnown = false;
static bool g_domainLogGateLast = false;
static unsigned configWrites = 0;
static unsigned domainRows = 0;
static std::mutex g_inputCaptureMx;
static std::wstring g_inputCapturePath;
static std::ofstream g_inputCaptureLog;
static ymcc::logging::CaptureLogFailureEvidence g_inputCaptureLogFailureEvidence;
static uint64_t g_inputCaptureBytes = 0;
static uint32_t g_inputCaptureSampleWrites = 0;
static std::mutex g_inputCaptureSampleQueueMx;
static std::deque<json> g_inputCaptureSampleQueue;
static std::atomic<bool> g_inputCaptureSampleQueuePending{false};
static ymcc::logging::CaptureDrainEvidence g_inputCaptureDrainEvidence;
static uint64_t g_inputCaptureSampleQueueDrops = 0;
static constexpr size_t kInputCaptureSampleQueueLimit = 256;
static std::wstring fan_host_state_dir() { return g_testRoot; }
static const std::wstring POWER_CONTROL_DIR=L"isolated-fixture-root";
static unsigned long long recoveryStateOwnProcessStartKey(){FILETIME born{},end{},kernel{},user{};if(!GetProcessTimes(GetCurrentProcess(),&born,&end,&kernel,&user))return 0;return (static_cast<unsigned long long>(born.dwHighDateTime)<<32)|born.dwLowDateTime;}
static void deckySidebarDiagnostic(const char*,const json&,bool,const ymcc::steamfailure::FailureContext* = nullptr);
static std::mutex g_domainLogGateWriteMx;
static bool domainLogsSaveConfig() { ++configWrites; return true; }
static void fanDiagnosticsApplyEnabled(bool on) { g_fanLogEnabled.store(on); }
static void appendDomainLog(const char*, const char*, const json&) { ++domainRows; }
static void flushDomainLogs(bool) {} // Real domain buffering has a separate R20 offline gate.
static void flushNativeLifecycleLogs(bool closeDetail = false);
static void rotateOneLogFile(const std::wstring&, unsigned long long maxBytes = kLogMaxBytes);
"""
    prelude += '\n' + ''.join(f'#include "{name}"\n' for name in writer_headers)
    prelude += 'using HidHideQuarantineResultLog = ymcc::logging::HidHideQuarantineResultLogState;\n'
    prelude += 'static ymcc::oemShortcutTrace::Buffer g_oemShortcutTrace;\n'
    if prepared_writer:
        prelude += 'static void inputHostDeferNativeDiagnostic(const char*,json,bool,bool=false) noexcept { std::terminate(); }\n'
    prelude += "\n" + extract(source,"static unsigned long long currentPowerGeneration() {")
    oem_constants = "\n".join(line for line in source.splitlines() if line.startswith("static constexpr uint64_t kOemBit"))
    catalog_fixture = '\n#include "../capabilities/HcOemInputCapabilityBinding.h"\n'
    for signature in ("enum class OemKeyForm : int {", "struct OemKeyDef {", "struct OemCatalogRef {", "static const OemKeyDef kOneXApexKeys[] = {"):
        catalog_fixture += extract(source,signature) + ";\n"
    catalog_fixture += r"""
static const ymcc::capabilities::oem::InputBinding<OemCatalogRef>& oemUnifiedInputBindingFor(int family,const std::string& cls){
    static ymcc::capabilities::oem::InputBindingCache<int,OemCatalogRef> cache;
    return cache.bind(family,cls,[](int,const std::string&){return 4;},[](int,const std::string& canonical){
        return canonical=="HandheldCompanion.Devices.OneXPlayerApex"?OemCatalogRef{kOneXApexKeys,static_cast<int>(std::size(kOneXApexKeys))}:OemCatalogRef{nullptr,0};});
}
"""
    prelude += "\n" + oem_constants + catalog_fixture + r"""
#include "onex_x2_protocol.h"
#include "model_adaptation_summary.h"
#include "model_adaptation_log_native.inc"
// Offline permission port, not the system power controller.
static std::atomic<bool> g_exitRequested{false};
struct PowerWriteAdmissionRejected {};
struct PowerPolicyWriteScope {
    explicit PowerPolicyWriteScope(const json& args) {
        if(args.at("powerScope")!=json::array({7,2,11}) || args.at("powerPublicationRevision")!=13)
            throw PowerWriteAdmissionRejected{};
    }
    bool publicationCurrent() const { return !g_exitRequested.load(); }
};
static json fixtureFanPermit(bool enabled) {
    return {{"enabled",enabled},{"powerScope",json::array({7,2,11})},{"powerPublicationRevision",13}};
}
"""
    rog_signature=("static void rogOemKeyParse(const BYTE* data, size_t len, uint64_t actionGeneration,\n"
                   "                           const ymcc::sleeppower::SharedPowerV1& observationPower) {")
    onex_signature=("static void onexBackParse(const BYTE* data, size_t len, uint64_t actionGeneration,\n"
                    "                          const ymcc::sleeppower::SharedPowerV1* observationPower = nullptr) {")
    rog_parser=extract(source,rog_signature)
    rog_constants="\n".join(line for line in source.splitlines() if line.startswith("static constexpr BYTE kRogKeyEvent") or line.startswith("static constexpr ULONGLONG kRogKeyPulseMs"))
    onex_constants="\n".join(line for line in source.splitlines() if line.startswith("static constexpr BYTE kOnexBack"))
    onex_real_parser=extract(source,onex_signature)
    rog_fixture=r"""
enum class OemProducerId { RogClick, OneX };
#include "sleep_power_state.h"
static const ymcc::sleeppower::SharedPowerV1 fixtureOemPower=[] {
    ymcc::sleeppower::SharedPowerV1 power;
    power.generation=71;
    power.flags=ymcc::sleeppower::kKnown|ymcc::sleeppower::kHardwareAllowed;
    return power;
}();
static bool sharedPowerLifecycleCurrent(const ymcc::sleeppower::SharedPowerV1& power){
    return ymcc::sleeppower::samePowerRevocation(power,fixtureOemPower);
}
static bool oemProducerCurrent(OemProducerId,unsigned long long generation){return generation==71;}
static struct {uint64_t pulseMask=0;ULONGLONG pulseUntil=0;ymcc::sleeppower::SharedPowerV1 pulsePower;} g_rogOemKey;
static std::atomic<uint64_t> g_oemKeyMaskRog{0};
static unsigned rogPublications=0;
static bool oemProducerPublishRogClick(unsigned long long, BYTE, uint64_t,const ymcc::sleeppower::SharedPowerV1& power){if(!sharedPowerLifecycleCurrent(power))return false;++rogPublications;return true;}
""" + rog_constants + "\n" + rog_parser + r"""
static struct {ymcc::capabilities::oem::onex::Descriptor desc{true,true,ymcc::capabilities::oem::onex::InitProfile::Apex,true};
    bool feLatched=false,reinitRequested=false;int state=0;uint64_t auxKeys=0,actionGeneration=71;
    ymcc::sleeppower::SharedPowerV1 reinitStatusPower;} g_onexBack;
static std::atomic<uint64_t> g_oemKeyMaskHid{0};static std::atomic<int> g_oemBackState{0};
static unsigned onexReinit=0,onexPublications=0;static uint64_t onexObserved=0;
static void onexBackRequestReinit(){++onexReinit;}
static bool oemProducerPublish(OemProducerId,uint64_t,uint64_t,uint64_t observed,const ymcc::sleeppower::SharedPowerV1*){++onexPublications;onexObserved=observed;return true;}
""" + onex_constants + "\n" + onex_real_parser + "\n"
    if args.oem_parser_only:
        template = ROOT / 'tools/fixtures/log_frequency_oem_parser_rebind.cpp.in'
        cpp = run / 'oem-parser.cpp'
        exe = run / 'oem-parser.exe'
        cpp.write_text(template.read_text(encoding='utf-8').replace('/* PRODUCTION_CONSTANTS */', oem_constants)
                       .replace('/* EXACT_PARSER_FIXTURE */', rog_fixture), encoding='utf-8')
        vcvars = pathlib.Path(r'C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat')
        cmd = (f'call "{vcvars}" >nul && cl /nologo /std:c++20 /EHsc /utf-8 /MT '
               f'/I"{ROOT / "native"}" /I"{ROOT / "deps/json"}" oem-parser.cpp /Feoem-parser.exe')
        with (run / 'oem-parser-compile.log').open('wb') as log:
            compiled = subprocess.run(f'"{os.environ["COMSPEC"]}" /d /c {cmd}', cwd=run,
                                      stdout=log, stderr=subprocess.STDOUT, timeout=60)
        if compiled.returncode:
            print((run / 'oem-parser-compile.log').read_text(encoding='utf-8', errors='replace'))
            return compiled.returncode
        result = subprocess.run([exe], cwd=run, timeout=10, capture_output=True)
        (run / 'oem-parser-result.log').write_bytes(result.stdout + result.stderr)
        print(result.stdout.decode('utf-8', errors='replace').strip())
        print(run)
        return result.returncode
    tests = r"""
static json checks = json::array();
static void check(const char* name, bool pass) { checks.push_back({{"name", name}, {"pass", pass}}); }
static bool virtualFrameHasNoDeliveryProof(const json& row) {
    const auto& sample = row.at("firstSample");
    const auto marker = row.find("virtualFrameSampleSchema");
    if (marker == row.end())
        return sample.contains("hostSdkDeliveryProven") && sample.at("hostSdkDeliveryProven") == false &&
               sample.contains("steamConsumptionProven") && sample.at("steamConsumptionProven") == false;
    return marker->is_number_integer() && *marker == 1 && row.at("schema") == "ymcc.model-adaptation/1" &&
           row.at("event") == "virtual-adaptation-witness" &&
           (row.at("category") == "virtual-submit-first-witness" || row.at("category") == "virtual-sdk-first-witness") &&
           row.at("uniqueKey").at("category") == row.at("category") &&
           !sample.contains("hostSdkDeliveryProven") && !sample.contains("steamConsumptionProven");
}
static json readVirtualStepProducer(const json& row) {
    namespace scope=ymcc::adaptlog::journalScope;
    auto producer=row.at("firstSample").at("producer");
    const auto marker=row.find(scope::producerCopiesMarker);
    if(marker==row.end())return producer;
    const auto mask=marker->get<unsigned>();
    unsigned bit=1;
    for(const auto* field:scope::producerCopyFields){
        if(mask&bit){
            if(producer.contains(field))throw std::logic_error("Conflicting virtual producer field");
            producer[field]=row.at("uniqueKey").at("identity").at(field);
        }
        bit<<=1;
    }
    if(!mask||mask>=bit)throw std::logic_error("Invalid virtual producer copy mask");
    return producer;
}
static std::vector<json> readRows(const wchar_t* name) {
    flushNativeLifecycleLogs();
    std::ifstream f(fspath::path(g_testRoot) / name);
    std::vector<json> rows;
    for (std::string line; std::getline(f, line);) if (!line.empty()) rows.push_back(json::parse(line));
    return rows;
}
static void reset(const fspath::path& root, const wchar_t* name) {
    g_nativeLifecycleLog.close(); g_nativeLifecycleLog.clear();
    g_nativeDetailLog.close(); g_nativeDetailLog.clear();
    g_inputCaptureLog.close(); g_inputCaptureLog.clear();
    g_inputCaptureBytes = 0; g_inputCaptureSampleWrites = 0;
    g_inputCaptureSampleQueue.clear(); g_inputCaptureSampleQueueDrops = 0;
    g_inputCaptureSampleQueuePending.store(false, std::memory_order_release);
    kLogMaxBytes = 256;
    g_nativeLifecycleFrameWrites = 0; g_nativeDetailWrites = 0;
    g_nativeDetailLastFlushTick = GetTickCount64();
    g_domainLogEnabled[0] = false; g_domainLogEnabled[1] = false;
    g_domainLogGateKnown = false; g_domainLogGateTimeline.clear(); g_domainLogGateTrimmed=0;
    g_sensorDetailLogging = false; g_fanLogEnabled = false; configWrites = 0; domainRows = 0;
    g_testRoot = (root / name).wstring(); fspath::create_directories(g_testRoot);
    SG_FACT_LOG = (fspath::path(g_testRoot) / L"sleep-facts.log").wstring(); g_sgFacts.clear();
    g_inputCapturePath = (fspath::path(g_testRoot) / L"input-capture.jsonl").wstring();
}
int wmain(int argc, wchar_t** argv) {
    if (argc != 2 && argc != 3) return 2;
    const fspath::path root(argv[1]);
    {
    reset(root,L"virtual-adaptation");kLogMaxBytes=1024*1024;g_powerGeneration=23;
    appendNativeLifecycleLog("input-host-switch-recovery",{{"powerGeneration",22},{"phase","stale"},{"requestId",37},{"hostEpoch",91},{"runId","old-run"},{"stopInvoked",false}});
    auto rows=readRows(L"native-lifecycle.log");
    check("virtual-old-captured-power-survives-current-writer-wrapper",rows.size()==1&&rows[0]["powerGeneration"]==23&&rows[0]["producerPowerGeneration"]==22&&rows[0]["observedPowerGeneration"]==23&&rows[0]["stopInvoked"]==false);
    VirtualEvidenceSourceFixture source;source.pad.wButtons=4096;source.pad.bLeftTrigger=128;t_commonFrameSource=&source;
    ymcc::virtualAdaptation::FrameStamp stamp{91,23,7,11,300,20,1234,false,true,true,true};stamp.captureBinding("old-run","Host-before-call");
    const std::string wire=R"({"command":"SUBMIT_FRAME","buttons":4096,"raw":{"bLeftTrigger":128},"runId":"old-run","epoch":91,"sequence":300,"startupNonce":"must-not-retain-this"})";
    for(unsigned i=0;i<50000;++i){stamp.commandSequence=300+i;stamp.wireSample=20+i;
        virtualAdaptationFrameReceipt(stamp,json::object(),wire,"first-request",{{"ok",true},{"startupNonce","must-not-retain-this"},{"frameReplyBinding","must-not-retain-this"}});}
    stamp.neutral=true;virtualAdaptationFrameReceipt(stamp,json::object(),wire,"neutral",json::object());
    stamp.accepted=false;virtualAdaptationFrameReceipt(stamp,json::object(),wire,"rejected",json::object());
    rows=readRows(L"virtual-adaptation.log");
    check("virtual-50000-frames-three-first-outcome-samples",rows.size()==4&&virtualAdaptationSelector().selected()==3);
    const auto& sample=rows[1]["firstSample"];
    check("virtual-frame-sample-preserves-exact-source-and-request",sample["source"]["pad"]["buttons"]==4096&&sample["source"]["pad"]["ltByte"]==128&&sample["replayRequest"]["buttons"]==4096&&sample["commandSequence"]==300&&rows[1]["uniqueKey"]["identity"]["hostInstanceId"]=="Host-before-call");
    check("virtual-transport-auth-not-logged-and-external-proof-false",sample.dump().find("must-not-retain-this")==std::string::npos&&!sample["replayRequest"].contains("startupNonce")&&!sample["nativeReceiptJson"].contains("frameReplyBinding")&&virtualFrameHasNoDeliveryProof(rows[1]));
    check("virtual-stage-original-power-retained",readVirtualStepProducer(rows[0]).at("powerGeneration")==22);
    check("virtual-independent-budget-and-no-per-write-rescan",virtualAdaptationStatus()["maxBytes"]==8ull*1024*1024&&virtualAdaptationJournal().status()["journalReadScans"]<=1);
    ymcc::virtualAdaptation::FrameSelector bounded;unsigned selected=0;
    for(unsigned context=1;context<=64;++context)for(unsigned flags=0;flags<8;++flags){auto value=stamp;value.epoch=context;value.neutral=flags&1;value.accepted=flags&2;value.sourceAdmitted=flags&4;selected+=bounded.select(value);}
    stamp.epoch=65;bool overflow=!bounded.select(stamp);stamp.epoch=0;bool unknown=!bounded.select(stamp);
    check("virtual-context-and-outcome-cap-no-eviction",selected==512&&overflow&&unknown&&bounded.capacityDrops()==1&&bounded.unknownDrops()==1);
    if(fspath::exists(root.parent_path()/L"sdk-first-response.json")){
        std::ifstream actualReply(root.parent_path()/L"sdk-first-response.json");json reply;actualReply>>reply;
        auto sdkStamp=stamp;sdkStamp.neutral=false;sdkStamp.accepted=true;
        virtualAdaptationFrameReceipt(sdkStamp,json::object(),wire,"bridge-request",reply);
        auto bridged=readRows(L"virtual-adaptation.log");
        check("virtual-actual-Host-SDK-first-witness-survives-native-sampler",bridged.size()==5&&bridged.back()["category"]=="virtual-sdk-first-witness"&&bridged.back()["firstSample"]["nativeReceiptJson"]["sdkFirstWitnesses"]==reply["sdkFirstWitnesses"]&&virtualFrameHasNoDeliveryProof(bridged.back()));
        reply["sdkFirstWitnesses"]=json::array();reply["sdkFirstWitnessCoverage"]={{"dropped",1},{"emissionFailures",0}};
        virtualAdaptationFrameReceipt(sdkStamp,json::object(),wire,"gap-1",reply);
        reply["sdkFirstWitnessCoverage"]["dropped"]=2;
        virtualAdaptationFrameReceipt(sdkStamp,json::object(),wire,"gap-2",reply);
        auto gapRows=readRows(L"virtual-adaptation.log");
        check("virtual-SDK-gap-only-updates-retain-changing-loss-counts",gapRows.size()==7&&gapRows.back()["firstSample"]["nativeReceiptJson"]["sdkFirstWitnessCoverage"]["dropped"]==2);

    }
    t_commonFrameSource=nullptr;
    appendNativeLifecycleLog("input-host-wake-execution",{{"stage","duplicate"},{"wakeSerial",1},{"originalPlayerDeadline",4000}});
    appendNativeLifecycleLog("input-host-wake-execution",{{"stage","retired"},{"wakeSerial",1},{"powerGeneration","unknown"},{"reason","original-wake-budget-expired"}});
    rows=readRows(L"native-lifecycle.log");
    check("virtual-missing-generation-stays-missing-and-unknown-stays-unknown",!rows[1].contains("producerPowerGeneration")&&rows[2]["producerPowerGeneration"]=="unknown"&&rows[2]["powerGeneration"]==23);
    auto evidence=readRows(L"virtual-adaptation.log");
    check("virtual-wake-duplicate-retains-original-budget",readVirtualStepProducer(evidence[evidence.size()-2]).at("originalPlayerDeadline")==4000&&readVirtualStepProducer(evidence.back()).at("reason")=="original-wake-budget-expired");
    bool protectionUnchanged=true,unknownRequest=true,badViewExpires=true;
    for(unsigned verifying=0;verifying<2;++verifying){
        ymcc::VirtualStartProtection currentProtection,badProtection;
        const auto currentAdmission=currentProtection.admit("steamdeck",1000);
        const auto badAdmission=badProtection.admit("steamdeck",1000);
        if(verifying){
            currentProtection.beginVerification(currentAdmission.requestId,"success",1002);
            badProtection.beginVerification(badAdmission.requestId,"success",1002);
            currentProtection.reserveFallback(currentAdmission.requestId,11002);
            badProtection.reserveFallback(badAdmission.requestId,11002);
        }
        const auto authorizedNow=verifying?12002ULL:1001ULL;
        const auto before=currentProtection.view(authorizedNow);json recorded;
        episodeLogProbe(currentProtection,500000,false,recorded);
        const auto after=currentProtection.view(authorizedNow);
        protectionUnchanged&=(before==after)&&after.fallbackAttempts==(verifying?1u:0u)&&after.phase==(verifying?"verifying":"pending");
        unknownRequest&=recorded["requestId"].is_null()&&recorded["requestIdScope"]=="unobserved;logger-does-not-read-start-protection";
        episodeLogProbe(badProtection,500000,true,recorded);
        badViewExpires&=badProtection.view(authorizedNow).phase=="expired";
    }
    check("episode-actual-log-block-preserves-real-class-pending-verifying-candidate-and-budget",protectionUnchanged);
    check("episode-actual-log-block-retains-unknown-request-without-state-read",unknownRequest);
    check("episode-negative-view-with-boot-clock-reproduces-premature-expiry",badViewExpires);
    const auto priorEpisodeRows=readRows(L"virtual-adaptation.log").size();
    const auto episodeA=inputHostRecoveryEpisodeLogRecord(7,91,"run-a","host-a",23,4,8,100);
    const auto episodeB=inputHostRecoveryEpisodeLogRecord(8,92,"run-b","host-b",23,6,9,110);
    const auto episodeA2=inputHostRecoveryEpisodeLogRecord(7,91,"run-a","host-a",23,4,8,100);
    const auto episodeA3=inputHostRecoveryEpisodeLogRecord(7,91,"run-a","host-a",23,4,8,100);
    for(unsigned i=0;i<50000;++i)virtualAdaptationObserveRecord("input-host-recovery-episode-new",episodeA);
    for(const auto& row:{episodeB,episodeA2,episodeA3})virtualAdaptationObserveRecord("input-host-recovery-episode-new",row);
    virtualAdaptationFlush();auto episodeRows=readRows(L"virtual-adaptation.log");
    check("virtual-episode-four-real-resets-not-collapsed-even-reused-context",episodeRows.size()==priorEpisodeRows+4&&episodeA["episodeId"]!=episodeA2["episodeId"]&&episodeA2["episodeId"]!=episodeA3["episodeId"]);
    check("virtual-episode-50000-replays-of-same-observation-retain-one",virtualAdaptationJournal().status()["budgetOmissions"]==0&&episodeRows.size()==priorEpisodeRows+4);
    const auto& episodeKey=episodeRows[priorEpisodeRows]["uniqueKey"]["identity"];
    check("virtual-episode-existing-context-and-writer-scope-retained",episodeKey["requestId"]==7&&episodeKey["hostEpoch"]==91&&episodeKey["runId"]=="run-a"&&episodeKey["hostInstanceId"]=="host-a"&&episodeKey["powerGeneration"]==23&&episodeKey["intentRevision"]==4&&episodeKey["presentationGeneration"]==8&&episodeKey["writerInstanceId"]==episodeA["writerInstanceId"]);
    const auto& metadata=episodeRows.back();const auto& cachedWriter=ymcc::sleepfactlog::writerIdentity();
    check("adaptation-journal-writer-birth-and-instance-come-from-existing-cache",metadata["writerPid"]==cachedWriter.pid&&metadata["writerProcessCreation100ns"]==std::to_string(cachedWriter.creation100ns)&&
        metadata.value("journalWriterCopiesV1",0)==1&&!metadata.contains("writerInstanceId")&&!metadata.contains("writerIdentityStatus")&&
        episodeA["writerInstanceId"]=="native:"+std::to_string(cachedWriter.pid)+":"+std::to_string(cachedWriter.creation100ns));
    bool sequenceIncreasing=true;for(size_t i=1;i<episodeRows.size();++i)sequenceIncreasing&=episodeRows[i]["writerSequence"].get<unsigned long long>()>episodeRows[i-1]["writerSequence"].get<unsigned long long>();
    check("adaptation-journal-sequence-is-process-scoped-and-outside-hardware-key",sequenceIncreasing&&metadata["journalScopeSchema"]==1&&!metadata.contains("writerSequenceScope")&&!metadata["uniqueKey"].contains("writerSequence")&&!metadata["uniqueKey"].contains("writerProcessCreation100ns"));

    const auto beforeStartup=readRows(L"virtual-adaptation.log").size();
    json slot={{"slot",0},{"stage","target-mismatch"},{"stateResult",0},{"confirmResult",1167},{"mappedSlot",255},
        {"path","cached-a"},{"stateAttempted",true},{"pathAttempted",true},{"targetInterfaceAttempted",true},
        {"targetInterfaceMatched",false},{"indexAttempted",false},{"confirmAttempted",false}};
    json startup={{"phase","xinput-missing"},{"attempt",1},{"retry",false},{"elapsedMs",500},{"polls",10},
        {"targetHid","target-a"},{"targetRoot","root-a"},{"nodePresent",true},{"statusRead",true},{"nodeStatus",10},{"nodeProblem",0},
        {"slotReadback",json::array({slot})}};
    g_domainLogEnabled[1]=false;
    appendNativeLifecycleLog("input-host-xbox-startup",startup);
    auto nativeStartup=readRows(L"native-lifecycle.log").back();
    check("virtual-startup-six-observation-flags-preserved-in-detail-off-native",nativeStartup["slotReadback"]==startup["slotReadback"]&&nativeStartup["phase"]=="xinput-missing"&&!g_domainLogEnabled[1]);
    json indexed=startup;indexed["slotReadback"][0]["targetInterfaceMatched"]=true;
    indexed["slotReadback"][0]["indexAttempted"]=true;indexed["slotReadback"][0]["stage"]="index-mismatch";
    json confirmed=indexed;confirmed["slotReadback"][0]["mappedSlot"]=0;
    confirmed["slotReadback"][0]["confirmAttempted"]=true;confirmed["slotReadback"][0]["stage"]="readback-changed";
    const json shapes[]={startup,indexed,confirmed};
    for(unsigned i=0;i<50000;++i){auto observed=shapes[i%3];observed["elapsedMs"]=500+i;observed["polls"]=10+i;
        observed["slotReadback"][0]["path"]="cached-"+std::to_string(i);
        virtualAdaptationObserveRecord("input-host-xbox-startup",observed);}
    virtualAdaptationFlush();auto startupRows=readRows(L"virtual-adaptation.log");
    check("virtual-startup-50000-observations-three-check-shapes-only",startupRows.size()==beforeStartup+3);
    const auto& firstStartup=startupRows[beforeStartup];const auto& startupIdentity=firstStartup["uniqueKey"]["identity"];
    check("virtual-startup-unknown-operation-and-original-fields-retained",readVirtualStepProducer(firstStartup)==startup&&firstStartup["firstSample"]["operationContextKnown"]==false);
    const auto& startupSlot=startupIdentity["startupReadbackShape"]["slotReadback"][0];
    check("virtual-startup-unattempted-default-and-attempted-failure-distinct",startupSlot["confirmAttempted"]==false&&startupSlot["confirmResult"]==1167&&startupRows[beforeStartup+2]["uniqueKey"]["identity"]["startupReadbackShape"]["slotReadback"][0]["confirmAttempted"]==true&&startupRows[beforeStartup+2]["uniqueKey"]["identity"]["startupReadbackShape"]["slotReadback"][0]["confirmResult"]==1167);
    check("virtual-startup-key-excludes-clock-poll-and-path",!startupIdentity.contains("elapsedMs")&&!startupIdentity.contains("polls")&&!startupSlot.contains("path"));
    json legacy=startup;for(const auto* flag:{"stateAttempted","pathAttempted","targetInterfaceAttempted","targetInterfaceMatched","indexAttempted","confirmAttempted"})legacy["slotReadback"][0].erase(flag);
    virtualAdaptationObserveRecord("input-host-xbox-startup",legacy);virtualAdaptationFlush();startupRows=readRows(L"virtual-adaptation.log");
    check("virtual-startup-missing-attempt-flags-remain-unknown",startupRows.size()==beforeStartup+4&&startupRows.back()["uniqueKey"]["identity"]["startupReadbackShape"]["slotReadback"][0]["confirmAttempted"].is_null()&&!startupRows.back()["firstSample"]["producer"]["slotReadback"][0].contains("confirmAttempted"));
    for(unsigned request:{32,33}){auto observed=startup;observed["requestId"]=request;virtualAdaptationObserveRecord("input-host-xbox-startup",observed);}
    virtualAdaptationFlush();startupRows=readRows(L"virtual-adaptation.log");
    check("virtual-startup-explicit-request-context-preserved-when-provided",startupRows.size()==beforeStartup+6&&startupRows.back()["uniqueKey"]["identity"]["requestId"]==33&&startupRows.back()["firstSample"]["operationContextKnown"]==true);
    auto nodeChanged=startup;nodeChanged["nodeProblem"]=28;
    virtualAdaptationObserveRecord("input-host-xbox-startup",nodeChanged);virtualAdaptationFlush();startupRows=readRows(L"virtual-adaptation.log");
    check("virtual-startup-node-problem-changes-not-collapsed",startupRows.size()==beforeStartup+7&&startupRows.back()["uniqueKey"]["identity"]["startupReadbackShape"]["nodeProblem"]==28);


    }
    using ymcc::logging::NativeLane;
    using ymcc::logging::nativeLane;
    check("lane-policy-base-stays-event-on-and-off",
        nativeLane(true, false, false) == NativeLane::event && nativeLane(true, false, true) == NativeLane::event);
    check("lane-policy-details-off-suppressed-on-detailed",
        nativeLane(false, false, false) == NativeLane::suppressed && nativeLane(false, false, true) == NativeLane::detail);
    check("lane-policy-successful-frame-never-base",
        nativeLane(true, true, false) == NativeLane::suppressed && nativeLane(true, true, true) == NativeLane::detail);
    check("normal-build-compiles-ROG-FSE-adaptation-diagnostics-out",YMCC_ROG_FSE_DIAGNOSTICS==0);
    check("ROG-raw-input-window-cannot-be-resident",!nativeLifecycleEventIsBase("rog-raw-input-window"));
    for(bool detailed : {false,true}) {
        reset(root,detailed?L"r114-evidence-detail-on":L"r114-evidence-detail-off");
        g_domainLogEnabled[1]=detailed;
        check("R114 bounded diagnostics classified as base",nativeLifecycleEventIsBase("input-host.native-helper-diagnostic")&&nativeLifecycleEventIsBase("hidhide.owned-game-reconnect-plan"));
        appendNativeLifecycleLog("input-host.native-helper-diagnostic",{{"helperExitCode",8},{"helperDiagnostic",{{"state","record-accepted"}}}});
        appendNativeLifecycleLog("hidhide.owned-game-reconnect-plan",{{"discoveryAttempts",1},{"driverWrite",false}});
        flushNativeLifecycleLogs(true);
        const auto rows=readRows(L"native-lifecycle.log");
        check("R114 helper and owned-plan facts reach ordinary lifecycle file",rows.size()==2&&rows[0].value("event",std::string())=="input-host.native-helper-diagnostic"&&rows[1].value("event",std::string())=="hidhide.owned-game-reconnect-plan");
        check("R114 bounded events do not become a detailed stream",readRows(L"native-detail.log").empty());
    }
    for(bool detailed : {false,true}) {
        reset(root,detailed?L"onex-start-detail-on":L"onex-start-detail-off");
        g_domainLogEnabled[1]=detailed;
        check("OneX Start exact stage event is ordinary while forged names stay unknown",
            nativeLifecycleEventIsBase("input-host-onex-start-refresh") &&
            !nativeLifecycleEventIsBase("input-host-onex-start-refresh-forged"));
        const json proof={{"stage","completed"},{"requestId",17},{"persona","steamdeck"},{"runId","fixture-onex"},
            {"freshSameRootSource",true},{"driverOperationMayHaveIssued",true},
            {"externalSuppressionVerified",false},{"filterAttachmentProven",false},
            {"newTargetCreatedHere",false},{"sourceInterfacePathKnown",true},{"reverseBindingApiResolved",true},
            {"repairRevision","VC-ONEX-093203-R1"},{"locationPathCount",1},
            {"usbTopology",{{"desiredAccess",0},{"portKind",-1},{"reason","hop-unproven"},
                {"hops",json::array({{{"port",4},{"openError",5},{"reason","hub-open-failed"}}})}}}};
        appendNativeLifecycleLog("input-host-onex-start-refresh",proof);flushNativeLifecycleLogs(true);
        const auto rows=readRows(L"native-lifecycle.log");
        check("OneX Start actual writer retains the bound identity and limited evidence fields",
            rows.size()==1 && rows[0].value("event",std::string{})=="input-host-onex-start-refresh" &&
            rows[0].value("requestId",0)==17 && rows[0].value("runId",std::string{})=="fixture-onex" &&
            rows[0].value("persona",std::string{})=="steamdeck" && rows[0].value("freshSameRootSource",false) &&
            rows[0].value("driverOperationMayHaveIssued",false) &&
            !rows[0].value("externalSuppressionVerified",true) && !rows[0].value("filterAttachmentProven",true) &&
            !rows[0].value("newTargetCreatedHere",true) && rows[0].value("sourceInterfacePathKnown",false) &&
            rows[0].value("reverseBindingApiResolved",false));
        check("OneX093203 actual ordinary writer retains nested query failure evidence without asserting internal hardware",
            rows.size()==1 && rows[0].value("repairRevision",std::string{})=="VC-ONEX-093203-R1" &&
            rows[0].value("locationPathCount",0)==1 && rows[0]["usbTopology"].value("desiredAccess",999)==0 &&
            rows[0]["usbTopology"].value("portKind",0)==-1 && rows[0]["usbTopology"]["hops"][0].value("openError",0)==5 &&
            rows[0]["usbTopology"]["hops"][0].value("reason",std::string{})=="hub-open-failed");
        check("OneX bounded Start stages do not create a detailed stream",readRows(L"native-detail.log").empty());
    }
    for(bool detailed : {false,true}) {
        reset(root,detailed?L"r117-slot-detail-on":L"r117-slot-detail-off");
        g_domainLogEnabled[1]=detailed;++g_powerGeneration;
        const json assignment={{"path","fixture-original-source"},{"targetSlot",0},{"result",0},{"actualSlot",0},{"accepted",true}};
        const json guarded={{"primarySlot",0},{"probeSlot",1},{"assigned",true},{"accepted",true},{"intentRevisionAtQuery",4}};
        for(int n=0;n<8;++n){appendNativeLifecycleLog("gamepad-openxinput-assign-slot",assignment);appendNativeLifecycleLog("gamepad-openxinput-slot-guard",guarded);}
        flushNativeLifecycleLogs(true);
        check("R117 actual assignment and guard changes reach ordinary log",readRows(L"native-lifecycle.log").size()==2);
        check("R117 repeated results stay detail-only",readRows(L"native-detail.log").size()==(detailed?14u:0u));
        auto failure=assignment;failure["accepted"]=false;failure["result"]=1167;appendNativeLifecycleLog("gamepad-openxinput-assign-slot",failure);
        auto newIntent=guarded;newIntent["intentRevisionAtQuery"]=6;appendNativeLifecycleLog("gamepad-openxinput-slot-guard",newIntent);
        flushNativeLifecycleLogs(true);check("R117 outcome and intent transitions retained",readRows(L"native-lifecycle.log").size()==4);
    }
    reset(root, L"snapshot-routing"); kLogMaxBytes = 5 * 1024 * 1024;
    g_domainLogEnabled[1] = true;
    for (int i=0;i<296;++i) appendNativeLifecycleLog("rog.hid-bound", {{"matched", false}, {"bindingPathHash", 1}});
    check("repeated-rog-binding-first-event-rest-detailed", readRows(L"native-lifecycle.log").size()==1 && readRows(L"native-detail.log").size()==295);
    for (int i=0;i<64;++i) appendNativeLifecycleLog("rog.hid-discovery", {{"path", i}, {"report5A", true}});
    check("per-interface-rog-discovery-never-enters-low-frequency", readRows(L"native-lifecycle.log").size()==1 && readRows(L"native-detail.log").size()==359);
    appendNativeLifecycleLog("rog.hid-discovery-summary", {{"matches", 3}, {"enumerationComplete", true}});
    check("rog-discovery-summary-first-observation-is-low-frequency", readRows(L"native-lifecycle.log").size()==2);
    appendNativeLifecycleLog("rog.hid-bound", {{"matched", true}, {"bindingPathHash", 1}});
    appendNativeLifecycleLog("rog.hid-bound", {{"matched", true}, {"bindingPathHash", 2}});
    ++g_powerGeneration;
    appendNativeLifecycleLog("rog.hid-bound", {{"matched", true}, {"bindingPathHash", 2}});
    check("binding-result-path-and-power-generation-edges-stay-event", readRows(L"native-lifecycle.log").size()==5);
    g_domainLogEnabled[1] = false;
    appendNativeLifecycleLog("rog.hid-bound", {{"matched", true}, {"bindingPathHash", 2}});
    appendNativeLifecycleLog("rog.hid-bound", {{"matched", false}, {"bindingPathHash", 0}});
    check("snapshot-detail-off-does-not-hide-transitions", readRows(L"native-lifecycle.log").size()==6 && readRows(L"native-detail.log").size()==359);
    appendNativeLifecycleLog("gamepad.feedbackCaps", {{"ledAvailable", true}});
    appendNativeLifecycleLog("gamepad.feedbackCaps", {{"ledAvailable", true}});
    appendNativeLifecycleLog("gamepad.feedbackCaps", {{"ledAvailable", false}});
    check("feedback-capability-first-change-not-duplicate-stays-event", readRows(L"native-lifecycle.log").size()==8);
    appendNativeLifecycleLog("http-request-failed", {{"deadlineExpired", true}});
    appendNativeLifecycleLog("screen-standalone-special", {{"status", "completed"}});
    appendNativeLifecycleLog("desktop-hud-event", {{"hudEvent", "desktopHud.closed"}});
    appendNativeLifecycleLog("desktop-hud-event", {{"hudEvent", "desktopHud.painted"}});
    check("new-errors-actions-and-hud-boundaries-survive-default-off", readRows(L"native-lifecycle.log").size()==11);
    g_domainLogEnabled[1] = true;
    appendNativeLifecycleLog("desktop-hud-event", {{"hudEvent", "desktopHud.painted"}, {"seq", 42}});
    check("hud-paint-is-detailed-with-original-sequence", readRows(L"native-detail.log").size()==360 && readRows(L"native-detail.log").back()["seq"]==42);
    appendNativeLifecycleLog("desktop-hud-event", {{"hudEvent", "desktopHud.unavailable"}, {"hud", {{"reason", "content-too-large"}, {"seq", 1}}}});
    appendNativeLifecycleLog("desktop-hud-event", {{"hudEvent", "desktopHud.unavailable"}, {"hud", {{"reason", "content-too-large"}, {"seq", 2}}}});
    appendNativeLifecycleLog("desktop-hud-event", {{"hudEvent", "desktopHud.unavailable"}, {"hud", {{"reason", "target-exited"}, {"seq", 3}}}});
    check("hud-repeated-unavailable-sequence-is-detailed-reason-edge-resident",readRows(L"native-lifecycle.log").size()==13 && readRows(L"native-detail.log").size()==361 && readRows(L"native-detail.log").back()["hud"]["seq"]==2);
    reset(root, L"sleep-device-routing"); kLogMaxBytes = 5 * 1024 * 1024;
    g_domainLogEnabled[1] = true;
    for (int i=0;i<373;++i) sgRecordFact("device-change", {{"code",7},{"userStandby",false},{"standbyAgeEligible",false},{"standbyAgeMs",i}});
    sgRecordFact("device-change", {{"code",32768},{"userStandby",false}});
    sgRecordFact("device-change", {{"code",32772},{"userStandby",false}});
    sgRecordFact("device-change", {{"code",7},{"userStandby",true}});
    sgRecordFact("device-change", {{"code",7},{"standbyAgeEligible",true}});
    sgRecordFact("power-broadcast", {{"code",7}});
    const auto treeRows=readRows(L"native-detail.log");
    check("generic-tree-notifications-detailed-no-row-or-field-loss",treeRows.size()==373 && treeRows.back()["details"]["standbyAgeMs"]==372 && treeRows.front()["factEvent"]=="device-change");
    check("arrival-removal-standby-and-power-boundaries-stay-sleep-facts",g_sgFacts.size()==5 && readRows(L"sleep-facts.log").size()==5);
    const auto sleepIdentityRows=readRows(L"sleep-facts.log");
    const auto& firstSleep=sleepIdentityRows.front();const auto& lastSleep=sleepIdentityRows.back();
    check("sleep-facts-explicit-writer-process-creation-not-subject-pid",firstSleep["writerPid"]==GetCurrentProcessId()&&firstSleep["writerInstanceId"].is_string()&&firstSleep["writerProcessCreation100ns"].is_string()&&firstSleep["writerIdentityStatus"]=="pid-and-process-creation-known");
    check("sleep-facts-local-legacy-clock-preserved-new-UTC-labeled",firstSleep["time"]==sgFactTimestamp()&&firstSleep["timestampUtc"].get<std::string>().back()=='Z'&&firstSleep["timestampLocal"].is_string()&&firstSleep["utcEpochMs"].is_number_unsigned()&&firstSleep["observedTickMs"].is_number_unsigned());
    check("sleep-fact-sequence-follows-actual-journal-order",lastSleep["writerSequence"].get<unsigned long long>()==firstSleep["writerSequence"].get<unsigned long long>()+4);
    check("sleep-fact-generation-observer-scope-is-explicit",firstSleep["writerPowerGeneration"]==currentPowerGeneration()&&firstSleep["factSchemaVersion"]==2&&firstSleep["observationScope"]=="journal-record-creation;not-kernel-event-time-or-action-completion");
    auto originalFacts=json{{"generation",999},{"writerPid",987654},{"time","original-kernel-time"},{"result",false}};
    sgRecordFact("sleep-action-failed",originalFacts);
    const auto failedFact=readRows(L"sleep-facts.log").back();
    check("sleep-fact-details-preserved-and-subject-identity-not-promoted",failedFact["details"]==originalFacts&&failedFact["writerPid"]==GetCurrentProcessId()&&failedFact["writerPowerGeneration"]==currentPowerGeneration());
    // Restore only this fixture's extra row; original production assertions remain unchanged.
    g_sgFacts.pop_back();{std::ofstream f(fspath::path(SG_FACT_LOG),std::ios::binary|std::ios::trunc);for(const auto& row:sleepIdentityRows)f<<row.dump()<<'\n';}

    g_domainLogEnabled[1]=false;
    sgRecordFact("device-change", {{"code",7},{"userStandby",true}});
    check("standby-relevant-device-event-survives-detail-off",g_sgFacts.size()==6);
    // REQUIRED default-log contract for sleep repair; no frequent log opt-in.
    reset(root, L"sleep-required-evidence-off");
    unsigned requiredSleepFacts=0;
    const json restoreStages={{"observeRead",1},{"prewriteRead",0},{"write",0},{"readback",0},
        {"readbackMismatch",0},{"softwareSkippedAfterSnapshotFailure",2},{"stop","none"}};
    for(const char* event:{"user-initiated-sleep","abnormal-sleep-live-source-start","abnormal-sleep-live-source-gap",
        "abnormal-sleep-armed","abnormal-sleep-evidence-state","abnormal-sleep-deadline","abnormal-sleep-request",
        "abnormal-sleep-request-result","abnormal-sleep-owned-retry-result","abnormal-sleep-finished",
        "s0-low-power-residency","static-wake-delay-armed","static-wake-delay-canceled","static-wake-scan-start",
        "static-wake-scan-result","static-wake-restore-result"}) {
        json details={{"mandatoryEvidence",true},{"detailLogsRequired",false}};
        if (std::string_view(event)=="static-wake-restore-result") {
            details["status"]={{"failed",2},{"restorePending",1585}};
            details["restoreFailureStages"]=restoreStages;
        }
        sgRecordFact(event,details);++requiredSleepFacts;
    }
    const auto mandatorySleepRows=readRows(L"sleep-facts.log");
    check("required-sleep-source-decision-action-cancel-facts-survive-default-detail-off",mandatorySleepRows.size()==requiredSleepFacts&&g_sgFacts.size()==requiredSleepFacts);
    check("required-sleep-evidence-preserves-event-and-fields",mandatorySleepRows.front()["event"]=="user-initiated-sleep"&&mandatorySleepRows.back()["event"]=="static-wake-restore-result"&&mandatorySleepRows.back()["details"]["detailLogsRequired"]==false);
    check("required-sleep-evidence-does-not-enable-high-frequency-stream",!fspath::exists(fspath::path(g_testRoot)/L"native-detail.log")&&!g_domainLogEnabled[1]);
    check("static-summary-retained-errors-are-not-labeled-fresh-failures",mandatorySleepRows.back()["payloadSemantics"]["currentItemReadbackVerified"].is_null()&&mandatorySleepRows.back()["payloadSemantics"]["actualWritesThisOperation"].is_null()&&mandatorySleepRows.back()["details"]["mandatoryEvidence"]==true);
    check("static-restore-stages-remain-separate-from-retained-status-with-detail-off",
          mandatorySleepRows.back()["details"]["restoreFailureStages"]==restoreStages&&
          mandatorySleepRows.back()["details"]["status"]["restorePending"]==1585&&
          !mandatorySleepRows[mandatorySleepRows.size()-2]["details"].contains("restoreFailureStages"));

    reset(root, L"sleep-restore-prerequisite-ordinal-off");
    const std::uint64_t prerequisiteOrdinal=17;
    sgRecordFact("static-wake-auto-restore-start", {{"trigger","scan-prerequisite"},
        {"generation",7},{"restorePending",1430},{"restorePrerequisiteOrdinal",prerequisiteOrdinal}});
    sgRecordFact("static-wake-restore-result", {{"trigger","automatic-scan-prerequisite"},
        {"ok",false},{"status",{{"restorePending",1271}}},{"restorePrerequisiteOrdinal",prerequisiteOrdinal}});
    sgRecordFact("static-wake-auto-skipped", {{"reason","restore-prerequisite-failed"},
        {"generation",7},{"retry",false},{"restorePrerequisiteOrdinal",prerequisiteOrdinal}});
    const auto prerequisiteRows=readRows(L"sleep-facts.log");
    check("static-prerequisite-ordinal-persists-in-all-three-ordinary-receipts-with-detail-off",
          prerequisiteRows.size()==3&&prerequisiteRows[0]["event"]=="static-wake-auto-restore-start"&&
          prerequisiteRows[1]["event"]=="static-wake-restore-result"&&prerequisiteRows[2]["event"]=="static-wake-auto-skipped"&&
          std::all_of(prerequisiteRows.begin(),prerequisiteRows.end(),[&](const json& row){
              return row["details"]["restorePrerequisiteOrdinal"]==prerequisiteOrdinal;
          })&&!fspath::exists(fspath::path(g_testRoot)/L"native-detail.log")&&!g_domainLogEnabled[1]);


    reset(root, L"off");
    appendNativeLifecycleLog("app-exit-ipc", {{"fixture", true}});
    for (int i=0; i<1000; ++i) appendNativeLifecycleLog("real-stick-frame", {{"index", i}});
    check("off-base-immediately-readable", readRows(L"native-lifecycle.log").size() == 1);
    check("off-details-no-file-no-domain-mirror", !fspath::exists(fspath::path(g_testRoot)/L"native-detail.log") && domainRows == 0);
    reset(root, L"on"); g_domainLogEnabled[0] = true; g_domainLogEnabled[1] = true;
    appendNativeLifecycleLog("gyro-calibration-request", {{"fixture", true}});
    for (int i=0; i<40; ++i) appendNativeLifecycleLog("real-stick-frame", {{"index", i}});
    check("on-low-file-only-base-events", readRows(L"native-lifecycle.log").size() == 1);
    const auto detailed = readRows(L"native-detail.log");
    check("on-detail-preserves-all-rows-and-order", detailed.size() == 40 && detailed.front()["index"] == 0 && detailed.back()["index"] == 39);
    check("on-domain-mirror-preserved", domainRows == 41);
    reset(root, L"frames-off");
    for(int i=0;i<1000;++i) appendNativeLifecycleLog("input-host-command-result", {{"command", "SUBMIT_FRAME"}, {"ok", true}, {"sequence", i}});
    check("successful-frame-off-neither-lane-created", !fspath::exists(fspath::path(g_testRoot)/L"native-lifecycle.log") && !fspath::exists(fspath::path(g_testRoot)/L"native-detail.log"));
    appendNativeLifecycleLog("input-host-command-result", {{"command", "SUBMIT_FRAME"}, {"ok", false}, {"phase", "transport"}});
    check("frame-error-remains-visible-with-detail-off", readRows(L"native-lifecycle.log").size() == 1);
    reset(root, L"frames-on"); g_domainLogEnabled[1] = true;
    appendNativeLifecycleLog("input-host-command-result", {{"command", "SUBMIT_FRAME"}, {"ok", true}});
    check("successful-frame-on-detailed-not-base", readRows(L"native-detail.log").size() == 1 && !fspath::exists(fspath::path(g_testRoot)/L"native-lifecycle.log"));
    reset(root, L"rate");
    ymcc::logging::BusRateLogState rate;
    unsigned edges = 0;
    for(int i=0;i<500;++i) edges += rate.observe(0);
    const bool normalSilent = edges == 0;
    for(int i=0;i<500;++i) {
        if(rate.observe(1)) { ++edges; appendNativeLifecycleLog("input-capture-bus-rate", {{"rateFlags", 1}}); }
    }
    check("rate-normal-silent-persistent-anomaly-one-event", normalSilent && edges == 1 && readRows(L"native-lifecycle.log").size() == 1);
    edges += rate.observe(3); edges += rate.observe(2); edges += rate.observe(0);
    for(int i=0;i<500;++i) edges += rate.observe(0);
    check("rate-category-change-and-recovery-once", edges == 4);
    reset(root, L"catalog-off");
    appendNativeLifecycleLog("oem-key-catalog-query", {{"count", 0}});
    check("read-only-catalog-off-not-base", !fspath::exists(fspath::path(g_testRoot)/L"native-lifecycle.log") && !fspath::exists(fspath::path(g_testRoot)/L"native-detail.log"));
    reset(root, L"rotation");
    {std::ofstream f(fspath::path(g_testRoot)/L"native-lifecycle.log"); f << std::string(300, 'x') << '\n';}
    g_nativeLifecycleFrameWrites = 255;
    appendNativeLifecycleLog("app-exit-ipc", {{"rotation", true}});
    check("base-rotation-retains-backup-and-current-row", fspath::exists(fspath::path(g_testRoot)/L"native-lifecycle.log.1") && readRows(L"native-lifecycle.log").size() == 1);
    reset(root, L"blocked-backup");
    {std::ofstream f(fspath::path(g_testRoot)/L"native-lifecycle.log"); f << "retained-before\n" << std::string(300, 'x') << '\n';}
    const auto backup = fspath::path(g_testRoot)/L"native-lifecycle.log.1";
    HANDLE held = CreateFileW(backup.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
    g_nativeLifecycleFrameWrites = 255;
    appendNativeLifecycleLog("app-exit-ipc", {{"rotation", true}});
    std::ifstream active(fspath::path(g_testRoot)/L"native-lifecycle.log"); std::stringstream contents; contents << active.rdbuf();
    check("blocked-backup-preserves-active-and-new-event", held != INVALID_HANDLE_VALUE && contents.str().find("retained-before") == 0 && contents.str().find("app-exit-ipc") != std::string::npos);
    active.close(); if(held != INVALID_HANDLE_VALUE) CloseHandle(held);
    reset(root, L"fan-toggle");
    const auto beforeRejected=configWrites;
    const auto missingPermit=fanToggle({{"enabled",true}});
    auto stale=fixtureFanPermit(true); stale["powerPublicationRevision"]=12;
    const auto rejected=fanToggle(stale);
    g_exitRequested=true;
    const auto exiting=fanToggle(fixtureFanPermit(true));
    g_exitRequested=false;
    check("fan-entry-rejects-exit",exiting.at("reason")=="power-transition");
    check("fan-entry-rejects-missing-or-stale-permit",
        missingPermit.at("reason")=="power-transition" && rejected.at("reason")=="power-transition" &&
        configWrites==beforeRejected && !g_domainLogEnabled[1] && !g_sensorDetailLogging &&
        !fspath::exists(fspath::path(g_testRoot)/L"input-host-cost-enabled.flag"));
    const json enabled = fanToggle(fixtureFanPermit(true));
    const auto costFlag = fspath::path(g_testRoot)/L"input-host-cost-enabled.flag";
    check("fan-entry-on-syncs-authoritative-and-derived-gates", enabled["enabled"] == true && g_domainLogEnabled[0] && g_domainLogEnabled[1] && g_sensorDetailLogging && fspath::exists(costFlag));
    appendNativeLifecycleLog("real-stick-frame", {{"partialBatch", true}});
    fanToggle(fixtureFanPermit(false));
    const auto rowsAfterOff = readRows(L"native-detail.log");
    check("fan-entry-off-flushes-and-closes-detail-stream", rowsAfterOff.size() == 1 && !g_nativeDetailLog.is_open());
    check("fan-entry-off-clears-sensor-detail-and-cost-flag", !g_domainLogEnabled[0] && !g_domainLogEnabled[1] && !g_sensorDetailLogging && !fspath::exists(costFlag));
    appendNativeLifecycleLog("real-stick-frame", {{"afterOff", true}});
    check("off-does-not-reopen-detail-stream", !g_nativeDetailLog.is_open() && readRows(L"native-detail.log").size() == 1);
    const unsigned writesBeforeRead = configWrites; fanToggle(json::object());
    check("fan-entry-read-only-does-not-save-or-enable", configWrites == writesBeforeRead && !g_sensorDetailLogging && !fspath::exists(costFlag));
    reset(root, L"family-imu"); kLogMaxBytes = 5 * 1024 * 1024;
    for(int i=0;i<1000;++i) familyImuLog(1,2,3,4,5,6);
    check("family-imu-off-no-json-queue-or-file", g_inputCaptureSampleQueue.empty() && !fspath::exists(g_inputCapturePath));
    g_sensorDetailLogging = true;
    for(int i=0;i<16;++i) familyImuLog(i,2,3,4,5,6);
    check("family-imu-on-queues-without-bus-disk-io", g_inputCaptureSampleQueue.size() == 16 && !fspath::exists(g_inputCapturePath));
    inputCaptureDrainQueuedSamples();
    const auto imuRows = readRows(L"input-capture.jsonl");
    check("family-imu-writer-preserves-values-and-sample-batching", imuRows.size() == 16 && g_inputCaptureSampleWrites == 16 && imuRows.front()["dps"]["x"] == 0 && imuRows.back()["dps"]["x"] == 15);
    const auto& captureWriterBirth = ymcc::sleepfactlog::writerCreation100nsJson();
    check("sample-writer-identity-preserves-sample-values", captureWriterBirth.is_string() &&
        imuRows.front()["writerPid"] == GetCurrentProcessId() && imuRows.front().value("writerProcessCreation100ns", json()) == captureWriterBirth);
    inputCaptureAppend({{"kind","identity-fixture"},{"pid",12345},{"writerPid",0},{"writerProcessCreation100ns","1"},{"t",98765}});
    const auto identitySample = readRows(L"input-capture.jsonl").back();
    check("sample-writer-identity-does-not-relabel-business-pid-or-producer-time",
        identitySample["writerPid"] == GetCurrentProcessId() && identitySample.value("writerProcessCreation100ns", json()) == captureWriterBirth &&
        identitySample["pid"] == 12345 && identitySample["t"] == 98765);
    check("sample-kind-policy-does-not-batch-lifecycle-events", ymcc::logging::inputSampleKind("sample") && ymcc::logging::inputSampleKind("controller-family-imu") && !ymcc::logging::inputSampleKind("stop") && !ymcc::logging::inputSampleKind("worker-exception"));
    reset(root,L"capture-interrupted-tail");kLogMaxBytes=1024*1024;
    const std::string captureBroken="{\"kind\":\"old-fragment\",\"value\":";
    {std::ofstream seed(g_inputCapturePath,std::ios::binary);seed<<captureBroken;}
    inputCaptureAppend({{"kind","boundary-next"},{"value",37}});
    {std::ifstream input(g_inputCapturePath,std::ios::binary);std::string retained,next;std::getline(input,retained);std::getline(input,next);
    check("capture-open-preserves-old-fragment-and-next-json-row",retained==captureBroken&&json::parse(next)["value"]==37);}
    g_inputCaptureLog.close();g_inputCaptureLog.clear();inputCaptureAppendOwned(json{{"kind","boundary-next"},{"value",38}});
    {std::ifstream input(g_inputCapturePath,std::ios::binary);unsigned lines=0;for(std::string line;std::getline(input,line);)++lines;
    check("capture-clean-reopen-does-not-add-empty-boundary",lines==3);}
    reset(root,L"capture-valid-missing-lf");kLogMaxBytes=1024*1024;
    {std::ofstream seed(g_inputCapturePath,std::ios::binary);seed<<"{\"kind\":\"previous-valid\",\"value\":1}";}
    inputCaptureAppend({{"kind","next-valid"},{"value",2}});
    const auto captureTwo=readRows(L"input-capture.jsonl");
    check("capture-valid-old-row-missing-lf-and-new-row-both-retained",captureTwo.size()==2&&captureTwo[0]["value"]==1&&captureTwo[1]["value"]==2);
    reset(root, L"queue-bound"); g_sensorDetailLogging = true;
    for(int i=0;i<300;++i) familyImuLog(i,2,3,4,5,6);
    check("family-imu-queue-bound-and-drop-counter-retained", g_inputCaptureSampleQueue.size() == 256 && g_inputCaptureSampleQueueDrops == 44 && g_inputCaptureSampleQueue.front()["dps"]["x"] == 44 && !fspath::exists(g_inputCapturePath));
    reset(root, L"discovery-summary-routing"); g_domainLogEnabled[1] = true;
    ++g_powerGeneration;
    const json absent = {{"schema",2},{"matches",0},{"enumerationComplete",true},{"enumerationError",0},
        {"interfaceInspectionCoverage","not-measured"},{"physicalAbsenceProven",false}};
    // Replay the supplied archive's repeated-absence groups (43/22/42/21).
    for (int count : {43,22,42,21}) {
        ++g_powerGeneration;
        for (int i=0;i<count;++i) appendNativeLifecycleLog("rog.hid-discovery-summary", absent);
    }
    flushNativeLifecycleLogs(false);
    check("archive-128-summary-observations-keep-four-edges-and-124-detail-rows",
        readRows(L"native-lifecycle.log").size()==4 && readRows(L"native-detail.log").size()==124);
    g_domainLogEnabled[1] = false;
    for(int i=0;i<64;++i) {
        appendNativeLifecycleLog("rog.hid-discovery-summary", absent);
        appendNativeLifecycleLog("rog.hid-discovery", {{"path","fake-hid-path"}});
    }
    check("gate-off-no-repeated-summary-or-interface-detail-written",
        readRows(L"native-lifecycle.log").size()==4 && readRows(L"native-detail.log").size()==124);
    json enumerationFailure = absent; enumerationFailure["enumerationComplete"]=false; enumerationFailure["enumerationError"]=5;
    appendNativeLifecycleLog("rog.hid-discovery-summary", enumerationFailure);
    appendNativeLifecycleLog("rog.hid-discovery-summary", enumerationFailure);
    enumerationFailure["enumerationError"]=6; appendNativeLifecycleLog("rog.hid-discovery-summary", enumerationFailure);
    appendNativeLifecycleLog("rog.hid-discovery-summary", absent);
    ++g_powerGeneration; appendNativeLifecycleLog("rog.hid-discovery-summary", absent);
    check("gate-off-keeps-failure-change-recovery-and-new-power-generation",
        readRows(L"native-lifecycle.log").size()==8 && readRows(L"native-detail.log").size()==124);
    reset(root, L"rear-observation-routing"); g_domainLogEnabled[1] = false;
    appendNativeLifecycleLog("msi-rear-source-observation", {{"snapshotReason","context-change"},{"rearDemand",true}});
    for(int i=0;i<48;++i) appendNativeLifecycleLog("msi-rear-source-observation", {{"snapshotReason","raw-input-change"},{"dinputSamples",i}});
    check("rear-context-stays-low-but-activity-counters-off-stay-out",
        readRows(L"native-lifecycle.log").size()==1 && readRows(L"native-detail.log").empty());
    g_domainLogEnabled[1] = true;
    for(int i=0;i<48;++i) appendNativeLifecycleLog("msi-rear-source-observation", {{"snapshotReason","raw-input-change"},{"dinputSamples",i}});
    appendNativeLifecycleLog("msi-rear-source-observation", {{"snapshotReason","context-change"},{"rearDemand",false}});
    flushNativeLifecycleLogs(false);
    const auto activityRows = readRows(L"native-detail.log");
    check("rear-activity-on-retains-all-48-counter-receipts-in-detail",
        readRows(L"native-lifecycle.log").size()==2 && activityRows.size()==48 &&
        activityRows.front()["dinputSamples"]==0 && activityRows.back()["dinputSamples"]==47);
    reset(root, L"dedicated-memory-capability");
    json memoryFailed{{"schema",1},{"ok",false},{"available",false},{"reason","[adapter.binding] fixture unread"}};
    for(int i=0;i<500;++i)record_gpu_dedicated_memory_capability(memoryFailed);
    auto capabilityRows=readRows(L"native-lifecycle.log");
    check("gpu-capability-default-logging-retains-one-first-failed-read",
        !g_domainLogEnabled[1] && capabilityRows.size()==1 && readRows(L"native-detail.log").empty() &&
        capabilityRows[0]["event"]=="machine-capability" && capabilityRows[0]["capability"]=="gpu.dedicatedMemory");
    check("gpu-capability-failed-read-is-unconfirmed-with-model-and-reason-not-invented-zero",
        capabilityRows[0]["status"]=="unconfirmed" && capabilityRows[0]["available"]==false &&
        capabilityRows[0]["deviceClass"]=="HandheldCompanion.Devices.ClawCG3EM" &&
        capabilityRows[0]["reason"]==memoryFailed["reason"] && !capabilityRows[0].contains("dedicatedBytes"));
    json memoryRead{{"schema",1},{"ok",true},{"available",true},{"reason",""},{"provider","intel-gmm"},
        {"capacityRead",true},{"dedicatedBytes",4096ull*1024*1024},{"adapterName","Intel fixture"},
        {"driverVersion","fixture"},{"bindingSource","kernel-pnp"},{"selected","auto"},
        {"options",json::array({json{{"id","auto"}}})}};
    for(int i=0;i<500;++i)record_gpu_dedicated_memory_capability(memoryRead);
    capabilityRows=readRows(L"native-lifecycle.log");
    check("gpu-capability-recovery-retains-real-capacity-binding-and-options-once",
        capabilityRows.size()==2 && capabilityRows[1]["available"]==true &&
        capabilityRows[1]["dedicatedBytes"]==memoryRead["dedicatedBytes"] &&
        capabilityRows[1]["capacityRead"]==true && capabilityRows[1]["bindingSource"]=="kernel-pnp" &&
        capabilityRows[1]["options"]==memoryRead["options"]);
    memoryRead["dedicatedBytes"]=0;record_gpu_dedicated_memory_capability(memoryRead);
    capabilityRows=readRows(L"native-lifecycle.log");
    check("gpu-capability-confirmed-zero-remains-an-actual-zero",
        capabilityRows.size()==3 && capabilityRows[2]["available"]==true && capabilityRows[2]["dedicatedBytes"]==0);
    g_domainLogEnabled[1]=true;record_gpu_dedicated_memory_capability(memoryRead);g_domainLogEnabled[1]=false;
    check("gpu-capability-detail-toggle-does-not-duplicate-unchanged-capability",readRows(L"native-lifecycle.log").size()==3);
    record_gpu_dedicated_memory_capability(memoryFailed);capabilityRows=readRows(L"native-lifecycle.log");
    check("gpu-capability-new-read-failure-does-not-retain-stale-capacity",
        capabilityRows.size()==4 && capabilityRows[3]["available"]==false && !capabilityRows[3].contains("dedicatedBytes"));
    if(argc==3){
        reset(root,L"dedicated-memory-production-responses");kLogMaxBytes=5*1024*1024;
        std::ifstream input(fspath::path(argv[2]),std::ios::binary);const auto windows=json::parse(input);
        bool preserved=true,deduplicated=true;
        for(const auto& response:windows["responses"]){
            record_gpu_dedicated_memory_capability(response);const auto rows=readRows(L"native-lifecycle.log");
            if(rows.empty()){preserved=false;continue;}
            const auto& row=rows.back();const bool available=response.value("ok",false)&&response.value("available",false);
            preserved=preserved&&row["event"]=="machine-capability"&&row["available"]==available&&
                row["status"]==(available?"available":"unconfirmed")&&row["reason"]==response["reason"]&&
                row["deviceClass"]=="HandheldCompanion.Devices.ClawCG3EM";
            for(const auto* key:{"readerRevision","dedicatedBytes","capacityRead","bindingSource","classificationSource","selected","verification","bootId","savedBootId","bootComparison","pendingOption","options","readDiagnostics","writeDiagnostics"})
                preserved=preserved&&(row.contains(key)==response.contains(key))&&(!response.contains(key)||row[key]==response[key]);
            record_gpu_dedicated_memory_capability(response);
            deduplicated=deduplicated&&readRows(L"native-lifecycle.log").size()==rows.size();
        }
        check("gpu-capability-production-Windows-results-preserve-actual-readback-and-failure-with-detail-off",preserved&&readRows(L"native-detail.log").empty());
        check("gpu-capability-production-Windows-results-repeat-does-not-duplicate",deduplicated);
    }
    reset(root, L"oem-wake-pass-routing"); g_domainLogEnabled[1] = true;
    ++g_powerGeneration;
    appendNativeLifecycleLog("oem-vendor-stack", {{"state","wake-guard-started"},{"generation",77}});
    for(int i=0;i<10;++i) appendNativeLifecycleLog("oem-vendor-stack", {{"state","wake-guard-pass"},
        {"ok",true},{"requestedEpoch",i+3},{"durationMs",i*2},{"intervalMs",2000}});
    appendNativeLifecycleLog("oem-vendor-stack", {{"state","wake-guard-ended"},{"generation",77}});
    flushNativeLifecycleLogs(false);
    auto wakeDetail = readRows(L"native-detail.log");
    check("wake-guard-ten-successes-keep-start-first-end-and-nine-detail",
        readRows(L"native-lifecycle.log").size()==3 && wakeDetail.size()==9 &&
        wakeDetail.front()["requestedEpoch"]==4 && wakeDetail.back()["durationMs"]==18);
    g_domainLogEnabled[1] = false;
    appendNativeLifecycleLog("oem-vendor-stack", {{"state","wake-guard-pass"},{"ok",true},{"requestedEpoch",90},{"durationMs",70},{"intervalMs",2000}});
    check("wake-guard-unchanged-success-off-no-extra-row",
        readRows(L"native-lifecycle.log").size()==3 && readRows(L"native-detail.log").size()==9);
    for(int i=0;i<2;++i) appendNativeLifecycleLog("oem-vendor-stack", {{"state","wake-guard-pass"},{"ok",false},{"requestedEpoch",91+i},{"intervalMs",2000}});
    appendNativeLifecycleLog("oem-vendor-stack", {{"state","wake-guard-pass"},{"ok",true},{"intervalMs",2000}});
    check("wake-guard-failures-and-recovery-resident-with-detail-off",readRows(L"native-lifecycle.log").size()==6);
    appendNativeLifecycleLog("oem-vendor-stack", {{"state","wake-guard-pass"},{"intervalMs",2000}});
    appendNativeLifecycleLog("oem-vendor-stack", {{"state","wake-guard-pass"},{"ok","unknown"},{"intervalMs",2000}});
    appendNativeLifecycleLog("oem-vendor-stack", {{"state","wake-guard-pass"},{"ok",true},{"intervalMs",2000}});
    ++g_powerGeneration;
    appendNativeLifecycleLog("oem-vendor-stack", {{"state","wake-guard-pass"},{"ok",true},{"intervalMs",2000}});
    check("wake-guard-unknown-and-new-generation-cannot-disappear",readRows(L"native-lifecycle.log").size()==10);
    for(const auto* state:{"task-disabled","process-stopped","process-stop-failed","retry-exhausted","applied"})
        for(int i=0;i<2;++i) appendNativeLifecycleLog("oem-vendor-stack",{{"state",state},{"requestedEpoch",i}});
    for(int i=0;i<4;++i) appendNativeLifecycleLog("late-hide-complete",{{"queueToken",i},{"outcome","skipped"},{"decision","refused-window"}});
    check("guard-action-and-late-hide-transaction-receipts-remain-resident",readRows(L"native-lifecycle.log").size()==24);
    appendNativeLifecycleLog("oem-vendor-stack", {{"state","wake-guard-started"},{"generation",77}});
    appendNativeLifecycleLog("oem-vendor-stack", {{"state","wake-guard-pass"},{"ok",true},{"intervalMs",2000}});
    check("new-guard-start-retains-first-pass-even-in-same-power-generation",readRows(L"native-lifecycle.log").size()==26);

    reset(root, L"frame-observation-lanes"); g_domainLogEnabled[1] = true;
    appendNativeLifecycleLog("input-host-frame-evidence", {{"snapshotReason","state-change"},{"sequence",1}});
    appendNativeLifecycleLog("input-host-frame-evidence", {{"snapshotReason","periodic"},{"sequence",2}});
    appendNativeLifecycleLog("input-host-frame-evidence", {{"snapshotReason","unknown"},{"sequence",3}});
    flushNativeLifecycleLogs();
    check("frame-periodic-detail-state-change-and-unknown-retained", readRows(L"native-lifecycle.log").size()==2 &&
        readRows(L"native-detail.log").size()==1 && readRows(L"native-detail.log")[0]["sequence"]==2);
    g_domainLogEnabled[1] = false;
    appendNativeLifecycleLog("input-host-frame-evidence", {{"snapshotReason","periodic"},{"sequence",4}});
    flushNativeLifecycleLogs();
    check("frame-periodic-off-adds-no-row", readRows(L"native-lifecycle.log").size()==2 && readRows(L"native-detail.log").size()==1);

    reset(root, L"interrupted-tail");
    const auto tailPath=fspath::path(g_testRoot)/L"native-lifecycle.log";
    const std::string broken="{\"oldPid\":7,\"unfinished\":";
    {std::ofstream seed(tailPath,std::ios::binary);seed<<broken;}
    appendNativeLifecycleLog("app-exit-ipc", {{"nextPid",8}});
    std::ifstream tailInput(tailPath,std::ios::binary);std::string retained,valid;
    std::getline(tailInput,retained);std::getline(tailInput,valid);
    check("restart-retains-tail-bytes-and-keeps-next-row-parseable",retained==broken && json::parse(valid)["nextPid"]==8);
    tailInput.close();g_nativeLifecycleLog.close();g_nativeLifecycleLog.clear();
    appendNativeLifecycleLog("app-exit-ipc", {{"nextPid",9}});
    std::ifstream again(tailPath);unsigned tailLines=0;for(std::string line;std::getline(again,line);)++tailLines;
    check("clean-reopen-does-not-add-extra-boundary",tailLines==3);
    again.close();
    reset(root, L"valid-row-without-newline");
    {std::ofstream seed(fspath::path(g_testRoot)/L"native-lifecycle.log",std::ios::binary);seed<<"{\"oldPid\":7}";}
    appendNativeLifecycleLog("app-exit-ipc", {{"nextPid",8}});
    check("valid-old-row-without-newline-and-new-row-both-retained",readRows(L"native-lifecycle.log").size()==2);

    reset(root, L"invalid-destination"); g_testRoot += L"\\missing\\nested";
    bool survived = true;
    try { appendNativeLifecycleLog("app-exit-ipc", {{"fixture", true}}); } catch(...) { survived = false; }
    check("writer-failure-never-changes-caller-control-flow", survived && !g_nativeLifecycleLog.is_open());
    if (ymcc::logging::nativeLogFailureEvidence().eventFailurePending.load(std::memory_order_acquire)) {
        reset(root,L"screen-writer-recovery-precondition");
        const auto epoch=ymcc::logging::nativeLogFailureEvidence().recoveryEpoch();
        appendNativeLifecycleLog("app-exit-ipc", {{"fixtureRecovery", true}});
        check("resident-append-recovers-previous-case-before-screen-steady-test",readRows(L"native-lifecycle.log").size()==1&&
              ymcc::logging::nativeLogFailureEvidence().recoveryEpoch()>epoch);
    }
    reset(root,L"screen-off-fast-producer");kLogMaxBytes=5*1024*1024;++g_powerGeneration;
    json borrowed={{"available",true},{"cursorFallbackQueries",1}};
    logScreenTouchpadObservation("screenTouchpads.get","steamdeck",borrowed);
    for(int i=0;i<100;++i){borrowed["cursorFallbackQueries"]=i;logScreenTouchpadObservation("screenTouchpads.get","steamdeck",borrowed);}
    check("screen-off-fast-producer-emits-only-first",readRows(L"native-lifecycle.log").size()==1);
    logScreenTouchpadObservation("screenTouchpads.set","steamdeck",borrowed);logScreenTouchpadObservation("screenTouchpads.set","steamdeck",borrowed);
    check("screen-fast-path-preserves-both-settings-actions",readRows(L"native-lifecycle.log").size()==3);

    reset(root,L"screen-persona-memos");kLogMaxBytes=5*1024*1024;
    for(bool detailed:{false,true}){
        reset(root,detailed?L"screen-personas-on":L"screen-personas-off");kLogMaxBytes=5*1024*1024;
        g_domainLogEnabled[1]=detailed;++g_powerGeneration;
        const std::array<std::string,4> personas={"disabled","steamdeck","dualsense-edge","elite"};
        for(const auto& persona:personas)logScreenTouchpadObservation("screenTouchpads.get",persona,borrowed);
        for(int i=0;i<100;++i){borrowed["cursorFallbackQueries"]=i;logScreenTouchpadObservation("screenTouchpads.get",personas[i%4],borrowed);}
        check(detailed?"screen-alternating-on-keeps-four-resident":"screen-alternating-off-keeps-four-resident",readRows(L"native-lifecycle.log").size()==4);
        check(detailed?"screen-alternating-on-repeats-in-detail":"screen-alternating-off-no-detail",readRows(L"native-detail.log").size()==(detailed?100:0));
        logScreenTouchpadObservation("screenTouchpads.saveProfiles","batch",borrowed);logScreenTouchpadObservation("screenTouchpads.saveProfiles","batch",borrowed);
        check(detailed?"screen-identical-batch-actions-retained-on":"screen-identical-batch-actions-retained-off",readRows(L"native-lifecycle.log").size()==6);
    }

    for(bool detailed:{false,true}){
        reset(root,detailed?L"raw-identity-on":L"raw-identity-off");kLogMaxBytes=5*1024*1024;
        g_domainLogEnabled[1]=detailed;++g_powerGeneration;
        HidHidePhysicalIdentity first,second;
        first.sourcePath="collection-one";first.deviceInstanceId="instance-one";first.baseContainerDeviceInstanceId="shared-container";
        second=first;second.sourcePath="collection-two";second.deviceInstanceId="instance-two";
        for(int i=0;i<100;++i){hidHideLogPhysicalIdentityObservation(first,1);hidHideLogPhysicalIdentityObservation(second,1);}
        check("alternating-collections-are-two-identity-observations-not-200-resident-edges",readRows(L"native-lifecycle.log").size()==2);
        check("alternating-collection-trajectory-follows-detail-gate",readRows(L"native-detail.log").size()==(detailed?198u:0u));
        auto count=readRows(L"native-lifecycle.log").size();
        first.baseContainerDeviceInstanceId="new-container";hidHideLogPhysicalIdentityObservation(first,1);
        hidHideLogPhysicalIdentityObservation(first,2);++g_powerGeneration;hidHideLogPhysicalIdentityObservation(first,2);
        first.resolved=false;hidHideLogPhysicalIdentityObservation(first,2);hidHideLogPhysicalIdentityObservation(first,2);
        first.resolved=true;hidHideLogPhysicalIdentityObservation(first,2);
        appendNativeLifecycleLog("physical-controller-identity",{{"resolved",true},{"sourcePath","legacy-without-label"}});
        check("identity-fields-topology-power-failures-and-legacy-records-stay-resident",readRows(L"native-lifecycle.log").size()==count+7);
        const auto beforeStable=readRows(L"native-lifecycle.log").size(),beforeDetail=readRows(L"native-detail.log").size();
        for(int i=0;i<64;++i)hidHideLogPhysicalIdentityObservation(first,2,false);
        check("unchanged-selected-source-does-not-add-packet-level-diagnostics",readRows(L"native-lifecycle.log").size()==beforeStable&&readRows(L"native-detail.log").size()==beforeDetail);
        hidHideLogPhysicalIdentityObservation(first,3,false);
        check("new-topology-is-logged-even-without-selected-source-change",readRows(L"native-lifecycle.log").size()==beforeStable+1);

    }

        // Field traces interleave consuming/dequeue/countdown/coalesced receipts.
        // A dequeue is an observation of the same queued request, not a new one.
        for(bool detailed : {false,true}) {
            reset(root,detailed?L"queued-wait-detail-on":L"queued-wait-detail-off");kLogMaxBytes=5*1024*1024;
            g_domainLogEnabled[1]=detailed;++g_powerGeneration;
            json consuming={{"action","consuming"},{"requestId",3},{"originalDeadline",10000},{"persona","steamdeck"}};
            json dequeue={{"beat","dequeue"},{"reason","initial-target-admission"},{"requestedAtDequeue","steamdeck"},{"waitedMs",4000},{"deferCount",1}};
            json settle={{"reason","initial-target-admission"},{"policy","queue-not-reject-coalesce-on-next-round"},{"deferMs",1000},{"settleMs",1000}};
            json merged={{"outcome","coalesced"},{"coalesced",true},{"queueToken",4},{"runId","field-run"},{"hostGen",2},{"sourceGen",390},{"recordGen",7}};
            for(int i=0;i<32;++i){
                dequeue["waitedMs"]=4000+i*8;dequeue["deferCount"]=i+1;settle["deferMs"]=1000-i*8;
                appendNativeLifecycleLog("input-host-player-start-work",consuming);
                appendNativeLifecycleLog("input-host-switch-audit",dequeue);
                appendNativeLifecycleLog("input-host-switch-settle",settle);
                appendNativeLifecycleLog("late-hide-enqueue",merged);
            }
            flushNativeLifecycleLogs(true);
            check("interleaved-queue-wait-only-four-first-observations-resident",readRows(L"native-lifecycle.log").size()==4);
            check("interleaved-queue-wait-full-repeats-follow-detail-gate",readRows(L"native-detail.log").size()==(detailed?124u:0u));
            auto count=readRows(L"native-lifecycle.log").size();
            consuming["requestId"]=4;appendNativeLifecycleLog("input-host-player-start-work",consuming);
            merged["queueToken"]=5;appendNativeLifecycleLog("late-hide-enqueue",merged);
            dequeue["requestedAtDequeue"]="elite";appendNativeLifecycleLog("input-host-switch-audit",dequeue);
            settle["deferMs"]=999;appendNativeLifecycleLog("input-host-switch-settle",settle);
            check("request-token-target-and-new-countdown-window-remain-resident",readRows(L"native-lifecycle.log").size()==count+4);
            appendNativeLifecycleLog("input-host-switch-audit",{{"beat","request"},{"requestId",5}});
            count=readRows(L"native-lifecycle.log").size();
            appendNativeLifecycleLog("input-host-player-start-work",consuming);
            appendNativeLifecycleLog("input-host-switch-audit",dequeue);
            appendNativeLifecycleLog("input-host-switch-settle",settle);
            check("real-request-resets-wait-evidence",readRows(L"native-lifecycle.log").size()==count+3);
            ++g_powerGeneration;count=readRows(L"native-lifecycle.log").size();
            appendNativeLifecycleLog("input-host-player-start-work",consuming);
            appendNativeLifecycleLog("input-host-switch-audit",dequeue);
            appendNativeLifecycleLog("input-host-switch-settle",settle);
            appendNativeLifecycleLog("late-hide-enqueue",merged);
            check("power-generation-resets-all-wait-evidence",readRows(L"native-lifecycle.log").size()==count+4);
            count=readRows(L"native-lifecycle.log").size();
            auto rejected=consuming;rejected["action"]="rejected";
            auto accepted=merged;accepted["outcome"]="accepted";accepted["coalesced"]=false;
            auto refused=merged;refused["outcome"]="refused";refused["coalesced"]=false;
            for(int i=0;i<2;++i){
                appendNativeLifecycleLog("input-host-player-start-work",rejected);
                appendNativeLifecycleLog("late-hide-enqueue",accepted);
                appendNativeLifecycleLog("late-hide-enqueue",refused);
                appendNativeLifecycleLog("input-host-switch-audit",{{"beat","settled"},{"result","ok"}});
                appendNativeLifecycleLog("late-hide-complete",{{"queueToken",5},{"outcome","completed"}});
            }
            check("rejection-acceptance-refusal-and-terminal-actions-always-resident",readRows(L"native-lifecycle.log").size()==count+10);
            settle["deferMs"]="unavailable";count=readRows(L"native-lifecycle.log").size();
            appendNativeLifecycleLog("input-host-switch-settle",settle);
            appendNativeLifecycleLog("input-host-switch-settle",settle);
            check("invalid-countdown-never-suppressed-as-telemetry",readRows(L"native-lifecycle.log").size()==count+2);
            dequeue["waitedMs"]=-1;count=readRows(L"native-lifecycle.log").size();
            appendNativeLifecycleLog("input-host-switch-audit",dequeue);
            appendNativeLifecycleLog("input-host-switch-audit",dequeue);
            check("invalid-dequeue-counter-never-suppressed-as-telemetry",readRows(L"native-lifecycle.log").size()==count+2);
            settle["deferMs"]=500;appendNativeLifecycleLog("input-host-switch-settle",settle);
            settle["futureUnknownField"]=true;count=readRows(L"native-lifecycle.log").size();
            appendNativeLifecycleLog("input-host-switch-settle",settle);
            check("unknown-wait-fields-remain-semantic",readRows(L"native-lifecycle.log").size()==count+1);
        }

    for (bool detailed : {false,true}) {
        reset(root,detailed?L"new-observation-on":L"new-observation-off");
        kLogMaxBytes=5*1024*1024; ++g_powerGeneration;
        g_domainLogEnabled[1]=detailed;
        const json usage={{"supported",true},{"runtime",{{"keyboardActive",true}}}};
        for(int i=0;i<64;++i) appendNativeLifecycleLog("oem-key-usage-query",usage);
        auto base=readRows(L"native-lifecycle.log"), detail=readRows(L"native-detail.log");
        check(detailed?"oem-repeats-retained-only-in-detail":"oem-off-only-first-resident",base.size()==1&&detail.size()==(detailed?63:0));
        check("writer-borrows-business-state-without-mutation",!usage.contains("time")&&!usage.contains("pid"));
        auto changed=usage;changed["runtime"]["keyboardActive"]=false;
        appendNativeLifecycleLog("oem-key-usage-query",changed);
        ++g_powerGeneration;appendNativeLifecycleLog("oem-key-usage-query",changed);
        check("oem-source-change-and-power-edge-survive-off",readRows(L"native-lifecycle.log").size()==3);
        json screen={{"callSite","screenTouchpads.get"},{"state",{{"available",true},{"cursorFallbackQueries",1},
            {"cursorDeckReportPulseTick",1},{"cursorTransitionTrace",{{"entries",json::array({{{"samples",1},{"lastTick",1}}})},{"placements",{{"unchanged",1}}}}}}}};
        appendNativeLifecycleLog("screen-touchpads-state",screen);
        screen["state"]["cursorFallbackQueries"]=2;screen["state"]["cursorDeckReportPulseTick"]=2;
        screen["state"]["cursorTransitionTrace"]["entries"][0]["samples"]=2;
        appendNativeLifecycleLog("screen-touchpads-state",screen);
        auto rowsBefore=readRows(L"native-lifecycle.log").size();
        check("screen-counter-and-trajectory-samples-not-resident",rowsBefore==4);
        screen["state"]["available"]=false;appendNativeLifecycleLog("screen-touchpads-state",screen);
        screen["state"]["futureUnknownState"]=1;appendNativeLifecycleLog("screen-touchpads-state",screen);
        check("screen-availability-and-unknown-fields-preserved",readRows(L"native-lifecycle.log").size()==rowsBefore+2);
        screen["callSite"]="screenTouchpads.set";
        appendNativeLifecycleLog("screen-touchpads-state",screen);appendNativeLifecycleLog("screen-touchpads-state",screen);
        check("identical-settings-actions-both-remain-resident",readRows(L"native-lifecycle.log").size()==rowsBefore+4);
        screen["callSite"]="screenTouchpads.get";
        screen["state"]["cursorFallbackQueries"]="unavailable";
        const auto beforeSchema=readRows(L"native-lifecycle.log").size();
        appendNativeLifecycleLog("screen-touchpads-state",screen);
        screen["state"].erase("cursorFallbackQueries");appendNativeLifecycleLog("screen-touchpads-state",screen);
        check("wrong-type-and-missing-counter-are-not-hidden",readRows(L"native-lifecycle.log").size()==beforeSchema+2);
        const json work={{"requestId",7},{"originalDeadline",1000},{"action","consuming"},{"persona","elite"}};
        const auto beforeWork=readRows(L"native-lifecycle.log").size();
        for(int i=0;i<59;++i)appendNativeLifecycleLog("input-host-player-start-work",work);
        check("player-consuming-burst-only-first-resident",readRows(L"native-lifecycle.log").size()==beforeWork+1);
        auto failure=work;failure["action"]="rejected";
        appendNativeLifecycleLog("input-host-player-start-work",failure);
        check("player-failure-is-not-consumption-noise",readRows(L"native-lifecycle.log").size()==beforeWork+2);
        json throttle={{"beat","throttled"},{"reason","initial-target-admission"},{"policy","one-admission-attempt-per-2s"},{"waitMs",1}};
        const auto beforeThrottle=readRows(L"native-lifecycle.log").size();
        for(int i=0;i<10;++i){throttle["waitMs"]=i;appendNativeLifecycleLog("input-host-switch-audit",throttle);}
        check("wait-ms-alone-does-not-create-resident-edge",readRows(L"native-lifecycle.log").size()==beforeThrottle+1);
        appendNativeLifecycleLog("input-host-switch-audit",{{"beat","request"},{"requestId",8}});
        appendNativeLifecycleLog("input-host-switch-audit",throttle);
        check("new-request-restores-first-throttle-evidence",readRows(L"native-lifecycle.log").size()==beforeThrottle+3);

        json facts={{"generation",static_cast<unsigned long long>(g_powerGeneration.load())},{"pid",27},{"status","current"},
            {"foregroundRole","original-game"},{"nativePrimary",{{"status","matched"},{"log",{{"available",true},
                {"truncated",false},{"copiedBytes",1u},{"originalBytes",1u},{"limitBytes",32u},{"sourceRevision",1u}}}}}};
        recordInspection(g_powerGeneration.load(),"observation",facts);
        facts["nativePrimary"]["log"]["copiedBytes"]=2u;facts["nativePrimary"]["log"]["originalBytes"]=2u;
        for(unsigned i=2;i<=23;++i){facts["nativePrimary"]["log"]["sourceRevision"]=i;recordInspection(g_powerGeneration.load(),"observation",facts);}
        check("sleep-log-growth-not-a-resident-state-change",readRows(L"sleep-facts.log").size()==1);
        recordInspection(g_powerGeneration.load(),"input-preflight",facts);
        recordInspection(g_powerGeneration.load(),"input-postflight",facts);
        check("sleep-identical-action-before-after-always-retained",readRows(L"sleep-facts.log").size()==3);
        facts["nativePrimary"]["log"]["truncated"]=true;
        recordInspection(g_powerGeneration.load(),"observation",facts);
        check("sleep-read-coverage-loss-is-real-evidence",readRows(L"sleep-facts.log").size()==4);
        facts["foregroundRole"]="steam-ui";recordInspection(g_powerGeneration.load(),"observation",facts);
        check("sleep-focus-change-is-real-evidence",readRows(L"sleep-facts.log").size()==5);
        const auto beforeDecky=readRows(L"native-lifecycle.log").size();
        for(int i=0;i<20;++i)deckySidebarDiagnostic("mirror-snapshot-queued",{{"generation",static_cast<unsigned long long>(g_powerGeneration.load())},{"ready",true},{"revision",i}},false);
        check("decky-snapshot-revisions-are-detailed-not-state-edges",readRows(L"decky-sidebar.log").size()==1&&readRows(L"native-lifecycle.log").size()==beforeDecky);
        deckySidebarDiagnostic("mirror-snapshot-queued",{{"generation",static_cast<unsigned long long>(g_powerGeneration.load())},{"ready",false},{"revision",20}},false);
        deckySidebarDiagnostic("runtime",{{"phase","failed"},{"reason",detailed?"fixture-error-on":"fixture-error-off"}},false);
        check("decky-ready-transition-and-runtime-error-survive",readRows(L"decky-sidebar.log").size()==3);
        ++g_powerGeneration;
        deckySidebarDiagnostic("mirror-snapshot-queued",{{"generation",static_cast<unsigned long long>(g_powerGeneration.load())-1},{"ready",false},{"revision",20}},false);
        check("decky-new-native-power-edge-survives-identical-payload",readRows(L"decky-sidebar.log").size()==4);
        bool survived=true;try{recordInspection(g_powerGeneration.load(),"observation",json(5));}catch(...){survived=false;}
        check("bad-diagnostic-projection-does-not-escape",survived);
    }
    reset(root,L"decky-sink-recovery");g_testRoot+=L"\\missing";++g_powerGeneration;
    deckySidebarDiagnostic("mirror-snapshot-queued",{{"generation",999},{"ready",true},{"revision",1}},false);
    fspath::create_directories(g_testRoot);
    deckySidebarDiagnostic("mirror-snapshot-queued",{{"generation",999},{"ready",true},{"revision",1}},false);
    check("decky-failed-write-does-not-consume-first-evidence",readRows(L"decky-sidebar.log").size()==1);

    {
    reset(root,L"model-adaptation");kLogMaxBytes=1024*1024;
    g_machineIdentity.deviceClass="HandheldCompanion.Devices.OneXPlayerApex";
    g_machineIdentity.manufacturer="ONE-NETBOOK";
    g_machineIdentity.systemProduct="ONEXPLAYER APEX";
    const auto beforeSignals=modelAdaptationSignals().status()["knownTypes"].get<unsigned>();
    std::array<BYTE,64> raw{};raw[0]=0xB2;raw[1]=raw[62]=0x3F;
    LARGE_INTEGER perfFreq{},perfBegin{},perfEnd{};QueryPerformanceFrequency(&perfFreq);QueryPerformanceCounter(&perfBegin);
    for(unsigned i=0;i<50000;++i){raw[6]=static_cast<BYTE>(0x21+i%3);raw[12]=1;raw[17]=static_cast<BYTE>(i);
        modelAdaptationOnexReport(raw.data(),raw.size(),true);raw[12]=0;
        modelAdaptationOnexReport(raw.data(),raw.size(),true);}
    QueryPerformanceCounter(&perfEnd);
    const auto producerUs=(perfEnd.QuadPart-perfBegin.QuadPart)*1000000/perfFreq.QuadPart;
    check("adaptation-50000-press-release-three-types-no-count-key",modelAdaptationSignals().status()["knownTypes"]==beforeSignals+3);
    check("adaptation-producer-does-not-write-files",!fspath::exists(fspath::path(g_testRoot)/L"model-adaptation.log"));
    modelAdaptationFlush();auto adaptation=readRows(L"model-adaptation.log");
    check("adaptation-detail-off-exactly-three-persistent-types",adaptation.size()==3);
    check("adaptation-sample-and-save-clocks-have-explicit-scope",adaptation[0].contains("timestampUtc")&&adaptation[0]["timestampUtc"].get<std::string>().back()=='Z'&&adaptation[0]["firstSample"].contains("capturedTickMs")&&!adaptation[0].contains("firstObservedAt"));
    bool rawReplay=true;for(const auto& row:adaptation){const auto& sample=row["firstSample"];
        const std::string hex=sample["firstRawReportHex"];
        std::array<BYTE,64> recovered{};for(unsigned i=0;i<64;++i)recovered[i]=static_cast<BYTE>(std::stoul(hex.substr(i*2,2),nullptr,16));
        const auto* frame=ymcc::capabilities::oem::onex::inputFrame(recovered.data(),recovered.size());
        rawReplay=rawReplay&&frame&&frame[6]==row["uniqueKey"]["identity"]["code"]&&sample["consumerActionProven"]==false;
        onexObserved=0;onexBackParse(recovered.data(),recovered.size(),71);
        rawReplay=rawReplay&&onexObserved==row["uniqueKey"]["identity"]["canonicalMask"].get<uint64_t>();
    }
    check("adaptation-first-raw-sample-replays-through-pinned-decoder",rawReplay);
    raw[0]=0xB8;raw[6]=0x99;modelAdaptationOnexReport(raw.data(),raw.size(),true);
    raw[0]=0xB2;raw[62]=0;modelAdaptationOnexReport(raw.data(),raw.size(),true);modelAdaptationFlush();
    check("adaptation-status-and-malformed-not-button-types",readRows(L"model-adaptation.log").size()==3);
    raw[62]=0x3F;modelAdaptationOnexReport(raw.data(),raw.size(),true);modelAdaptationFlush();
    adaptation=readRows(L"model-adaptation.log");
    check("adaptation-unknown-code-retained-before-mapping",adaptation.size()==4&&adaptation.back()["firstSample"]["mappingFound"]==false&&adaptation.back()["uniqueKey"]["identity"]["code"]==0x99);
    {std::array<BYTE,256> wide{};wide[0]=7;wide[1]=0xB2;wide[2]=wide[254]=0x3F;wide[7]=0x77;
    modelAdaptationOnexReport(wide.data(),wide.size(),true);modelAdaptationFlush();auto wideRows=readRows(L"model-adaptation.log");
    check("adaptation-complete-non64-report-retains-report-id",wideRows.size()==5&&wideRows.back()["firstSample"]["rawBytes"]==256&&wideRows.back()["firstSample"]["firstRawReportHex"].get<std::string>().size()==512&&wideRows.back()["uniqueKey"]["identity"]["reportId"]==7);}
    ++g_powerGeneration;raw[6]=0x22;modelAdaptationOnexReport(raw.data(),raw.size(),true);modelAdaptationFlush();
    check("adaptation-power-generation-not-new-type",readRows(L"model-adaptation.log").size()==5);
    const auto path=fspath::path(g_testRoot)/L"model-adaptation.log";
    ymcc::adaptlog::Journal reopened;
    const auto& first=adaptation.front();
    check("adaptation-reopen-dedup-ignores-first-sample-and-time",reopened.record(path,first["uniqueKey"]["model"],"oem-signal-type",first["uniqueKey"]["identity"],{{"pressedAtFirstWitness",false}},"different-time")&&readRows(L"model-adaptation.log").size()==5);
    auto changedModel=first["uniqueKey"]["model"];changedModel["deviceClass"]="different-model";
    auto changedRule=first["uniqueKey"]["identity"];changedRule["canonicalMask"]=1;
    check("adaptation-new-model-and-rule-not-deduped",reopened.record(path,changedModel,"oem-signal-type",first["uniqueKey"]["identity"],json::object(),"time")&&reopened.record(path,first["uniqueKey"]["model"],"oem-signal-type",changedRule,json::object(),"time")&&readRows(L"model-adaptation.log").size()==7);
    json catalog={{"schemaVersion",1},{"familyId","onex"},{"deviceClass","APEX"},{"captureClass","actual-consumer"},{"bindingSource","current-total-catalog"},{"keys",json::array({{{"keyId","l4"},{"physicalKeyIds",json::array({"l4"})}}})},{"runtime",{{"keyboardActive",true}}}};
    const auto originalCatalog=catalog;
    for(unsigned i=0;i<5000;++i){catalog["generation"]=i;modelAdaptationObserveRecord("oem-key-usage-query",catalog);}
    modelAdaptationFlush();adaptation=readRows(L"model-adaptation.log");
    check("adaptation-catalog-5000-queries-one-stable-fact",adaptation.size()==8&&adaptation.back()["uniqueKey"]["identity"]["captureClass"]=="actual-consumer");
    catalog.erase("generation");check("adaptation-observer-does-not-mutate-business-payload",catalog==originalCatalog);
    auto binding=json{{"ok",true},{"initProfile",3},{"path","fixture-hid"},{"inputReportBytes",65},{"outputReportBytes",64}};
    modelAdaptationObserveRecord("onex-back-bind",binding);
    modelAdaptationObserveRecord("msi-wmi-source-capability",{{"availability","known-absent"},{"eventClass","ROOT\\WMI:MSI_Event"},{"beginHresult",-1},{"authorityGranted",false}});
    modelAdaptationFlush();adaptation=readRows(L"model-adaptation.log");
    check("adaptation-actual-bind-and-wmi-field-projections",adaptation.size()==10&&adaptation[8]["uniqueKey"]["identity"]["inputReportBytes"]==65&&adaptation[9]["uniqueKey"]["identity"]["availability"]=="known-absent");
    for(const bool detail:{false,true}){
        g_domainLogEnabled[1]=detail;
        appendNativeLifecycleLog("onex-back-buttons",{{"id",0x22},{"down",true}});
        appendNativeLifecycleLog("onex-oem-input-edge",{{"mask",kOemBitR4}});
        appendNativeLifecycleLog("rog-oem-key",{{"code",1}});
        appendNativeLifecycleLog("oem-producer-edge",{{"status","queued"},{"reason","state-transition"}});
        appendNativeLifecycleLog("msi-wmi-key",{{"reason","queued"},{"accepted",true},{"posted",true}});
        appendNativeLifecycleLog("oem-producer-edge",{{"status","refused"},{"reason","fixture-no-binding"}});
        appendNativeLifecycleLog("msi-wmi-key",{{"reason","post-failed"},{"accepted",true},{"posted",false}});
    }
    auto resident=readRows(L"native-lifecycle.log"),detailed=readRows(L"native-detail.log");
    check("adaptation-key-trajectories-never-resident",resident.size()==4&&detailed.size()==5);
    check("adaptation-rejection-and-post-failure-resident-on-and-off",resident[0]["status"]=="refused"&&resident[1]["posted"]==false);
    ymcc::adaptlog::Signals bounded;
    for(unsigned i=0;i<ymcc::adaptlog::signalCapacity+1;++i){ymcc::adaptlog::Signal value;value.type.code=i;bounded.offer(value);}
    check("adaptation-queue-cap-no-eviction-explicit-omission",bounded.status()["knownTypes"]==ymcc::adaptlog::signalCapacity&&bounded.status()["capacityDrops"]==1&&bounded.status()["eviction"]==false);
    ymcc::adaptlog::Journal ledger;
    const auto boundedPath=fspath::path(g_testRoot)/L"bounded.log";
    bool committed=true;for(unsigned i=0;i<ymcc::adaptlog::journalCapacity;++i)committed&=ledger.record(boundedPath,json::object(),"test",{{"code",i}},json::object(),"time");
    const auto boundedBytes=fspath::file_size(boundedPath);
    check("adaptation-ledger-cap-preserves-original-types",committed&&!ledger.record(boundedPath,json::object(),"test",{{"code",999}},json::object(),"time")&&ledger.status()["budgetFull"]==true&&fspath::file_size(boundedPath)==boundedBytes);
    ymcc::adaptlog::Journal limited(10000,4,1024);const auto poison=fspath::path(g_testRoot)/L"poison.log";
    check("adaptation-permanent-oversize-does-not-block-later-types",limited.recordResult(poison,json::object(),"test",{{"code",1}},{{"tooLarge",std::string(2048,'x')}},"time")==ymcc::adaptlog::RecordResult::omitted&&limited.record(poison,json::object(),"test",{{"code",2}},json::object(),"time")&&limited.status()["budgetOmissions"]==1);
    const auto broken=fspath::path(g_testRoot)/L"missing"/L"repaired.log";
    ymcc::adaptlog::Journal failedWriter;
    bool failedWrite=!failedWriter.record(broken,json::object(),"test",{{"code",1}},json::object(),"time");
    failedWriter.record(broken,json::object(),"test",{{"code",1}},json::object(),"time");
    check("adaptation-failed-sink-backoff-bounds-retry",failedWrite&&failedWriter.status()["writeFailures"]==1);
    fspath::create_directories(broken.parent_path());ymcc::adaptlog::Journal repaired;
    check("adaptation-write-failure-does-not-consume-type",repaired.record(broken,json::object(),"test",{{"code",1}},json::object(),"time"));
    check("adaptation-no-pending-idle-path-is-explicit",!modelAdaptationSignals().pending()&&!modelAdaptationFacts().pending());
    {ymcc::adaptlog::Facts facts;for(unsigned i=0;i<2000;++i)facts.offer({json::object(),{{"a",i%2}},json::object(),"two-types"});
    check("adaptation-alternating-facts-do-not-grow",facts.status()["knownFacts"]==2);}
    std::ofstream cost(fspath::path(g_testRoot)/L"producer-cost.json");cost<<json({{"calls",100000},{"uniqueTypes",3},{"wallMicroseconds",producerUs},{"scope","isolated-real-callback-POD-path;not-product-CPU-or-device-latency"}}).dump(2);cost.close();
    }
    {
    reset(root,L"rog-adaptation");kLogMaxBytes=1024*1024;
    g_machineIdentity.manufacturer="ASUSTeK";g_machineIdentity.deviceClass="HandheldCompanion.Devices.ROGAlly";
    const BYTE unknown[]={0x5A,0x77};const auto previousTypes=modelAdaptationSignals().status()["knownTypes"];
    rogOemKeyParse(unknown,sizeof(unknown),70,fixtureOemPower);modelAdaptationFlush();
    check("adaptation-ROG-stale-source-not-promoted",modelAdaptationSignals().status()["knownTypes"]==previousTypes&&!fspath::exists(fspath::path(g_testRoot)/L"model-adaptation.log"));
    auto stalePower=fixtureOemPower;++stalePower.suspendSerial;
    rogOemKeyParse(unknown,sizeof(unknown),71,stalePower);modelAdaptationFlush();
    check("adaptation-ROG-stale-power-not-promoted",modelAdaptationSignals().status()["knownTypes"]==previousTypes&&!fspath::exists(fspath::path(g_testRoot)/L"model-adaptation.log"));
    for(unsigned i=0;i<5000;++i)rogOemKeyParse(unknown,sizeof(unknown),71,fixtureOemPower);
    modelAdaptationFlush();auto rows=readRows(L"model-adaptation.log");
    check("adaptation-ROG-unknown-one-raw-type-no-business-publication",rows.size()==1&&rows[0]["firstSample"]["mappingFound"]==false&&rogPublications==0&&rows[0]["firstSample"]["firstRawReportHex"]=="5a77");
    check("adaptation-ROG-unknown-no-resident-input-flood",readRows(L"native-lifecycle.log").empty());
    const BYTE known[]={0x5A,kRogKeyEventAc};rogOemKeyParse(known,sizeof(known),71,fixtureOemPower);modelAdaptationFlush();
    rows=readRows(L"model-adaptation.log");
    check("adaptation-ROG-mapped-parser-retains-publication",rows.size()==2&&rogPublications==1&&g_oemKeyMaskRog.load()==kOemBitAc&&rows[1]["firstSample"]["mappingFound"]==true);
    }
    {
    reset(root,L"model-catalog-baseline");
    g_machineIdentity.deviceClass="HandheldCompanion.Devices.OneXPlayerApex";g_machineIdentity.manufacturer="ONE-NETBOOK";
    modelAdaptationCatalog();modelAdaptationCatalog();modelAdaptationFlush();auto rows=readRows(L"model-adaptation.log");
    check("adaptation-baseline-without-diagnostics-query",rows.size()==1&&rows[0]["category"]=="model-catalog-baseline"&&rows[0]["uniqueKey"]["identity"]["deviceId"]=="hc.device.OneXPlayerApex"&&rows[0]["uniqueKey"]["identity"]["keys"].size()==std::size(kOneXApexKeys)&&rows[0]["firstSample"]["consumerActionProven"]==false);
    g_machineIdentity.deviceClass="unknown-machine";g_machineIdentity.resolved=false;modelAdaptationCatalog();modelAdaptationFlush();rows=readRows(L"model-adaptation.log");
    check("adaptation-unknown-model-is-evidence-not-silenced",rows.size()==2&&rows[1]["uniqueKey"]["identity"]["catalogBound"]==false&&rows[1]["uniqueKey"]["model"]["resolved"]==false);
    }
    flushNativeLifecycleLogs(true);
    unsigned failed = 0; for(const auto& row:checks) if(!row["pass"].get<bool>()) ++failed;
    std::cout << json({{"checks", checks}, {"failures", failed}, {"scope", "EXTRACTED_REAL_WRITER_AND_GATE_HANDLER_ISOLATED_FILES_NO_PRODUCT_OR_HARDWARE"}}).dump(2) << std::endl;
    return failed ? 3 : 0;
}
"""
    maintenance=extract(source,"static void inputHostRecoveryMaintenanceTick() {")
    block_call=maintenance.index('appendNativeLifecycleLog("input-host-recovery-episode-new"')
    block_start=maintenance.rfind("            try {",0,block_call)
    block_end=maintenance.index("            } catch",block_call)
    block_end=maintenance.index(chr(10),block_end)
    episode_log_block=maintenance[block_start:block_end]
    assert block_start>=0 and "g_virtualStartProtection" not in episode_log_block and "GetTickCount64" not in episode_log_block
    unsafe_episode_block=episode_log_block.replace("json(nullptr),g_inputHostEpoch","g_virtualStartProtection.view(now).requestId,g_inputHostEpoch",1)
    assert unsafe_episode_block!=episode_log_block
    episode_log_probe=r"""
static void episodeLogProbe(ymcc::VirtualStartProtection& protection,unsigned long long observationTick,bool unsafe,json& recorded){
    auto& g_virtualStartProtection=protection;
    const auto now=observationTick;const unsigned long long g_inputHostEpoch=91;
    const std::string g_inputHostRunId="probe-run",g_inputHostHostInstanceId="probe-host";
    const std::atomic<unsigned long long> g_inputHostVirtualIntentRevision{4},g_inputHostPresentationWorkGeneration{8};
    auto appendNativeLifecycleLog=[&](const char*,const json& row){recorded=row;};
    if(unsafe){
"""+unsafe_episode_block+r"""
    }else{
"""+episode_log_block+r"""
    }
}
"""
    if device_change_writer:
        marker = '    // REQUIRED default-log contract for sleep repair; no frequent log opt-in.'
        assert tests.count(marker) == 1
        tests = tests.replace(marker, r'''    reset(root, L"sleep-device-typed-routing");
    sgRecordDeviceChange(7, false, 0, false, true, false, true);
    sgRecordDeviceChange(32768, false, 0, false, true, false, false);
    sgRecordDeviceChange(32772, false, 0, false, true, false, false);
    sgRecordDeviceChange(7, false, 35, true, true, false, true);
    const auto typedFacts = readRows(L"sleep-facts.log");
    check("typed-device-facts-remain-resident-with-detail-off", readRows(L"native-detail.log").empty() && typedFacts.size()==3 &&
          typedFacts.at(0).at("details").at("code")==32768 && typedFacts.at(1).at("details").at("code")==32772 &&
          typedFacts.at(2).at("details").at("standbyAgeEligible")==true);
    g_domainLogEnabled[1]=true;
    sgRecordDeviceChange(7, false, 0, false, true, false, true);
    sgRecordDeviceChange(7, false, 35, false, true, false, true);
    const auto typedDetail = readRows(L"native-detail.log");
    check("typed-device-compact-and-inline-samples-stay-in-detailed-file", typedDetail.size()==2 &&
          typedDetail.at(0).at("event")=="sleep-device-tree-sample" && typedDetail.at(0).value("idleDetailsV2",0)==1 &&
          !typedDetail.at(0).contains("details") && typedDetail.at(1).at("details").at("standbyAgeMs")==35 &&
          readRows(L"native-lifecycle.log").empty() && readRows(L"sleep-facts.log")==typedFacts);
''' + marker)
    bound_writers = classifier_helpers + functions + ([device_change_writer] if device_change_writer else [])
    code = prelude + steam_log_projection + "\n\n" + "\n\n".join(bound_writers) + "\nstatic json fanToggle(const json& a) " + fan_body + "\nstatic void familyImuLog(double gx, double gy, double gz, double ax, double ay, double az) {\n" + "struct Context { unsigned long long power=1, rawGeneration=1; }; struct Sample { Context context; unsigned long long capturedAt=0,neptuneRevision=1; unsigned sequence=0; } value; const bool deckMotionRoute=false; const auto* controllerMotion=&value; const auto now=GetTickCount64();\n" + family_log + "\n}\n" + inspection_log + "\n" + decky_log + "\n" + screen_log + "\n" + rog_fixture + "\n" + tests
    code = code.replace("static json fanToggle",episode_log_probe+"static json fanToggle",1)

    if args.case == "aya-keyboard-source":
        chord = "\n" + extract(source, "enum OemVkBit : uint32_t {") + ";\n"
        for signature in ("struct OemChordRule {", "struct OemChordProfile {"):
            chord += extract(source, signature) + ";\n"
        for match in re.finditer(r"^static const OemChordRule (\w+)\[\] = \{", source, re.M):
            chord += extract(source, match.group(0)) + ";\n"
        chord += extract(source, "enum class OemChordProfileId : int {") + ";\n"
        chord += extract(source, "static const OemChordProfile kOemProfiles[] = {") + ";\n"
        chord += extract(source, "static const OemChordProfile& oemChordProfileFor(int id) {") + "\n"
        chord += extract(source, "static uint32_t oemBackHookVkBit(DWORD vk) {") + "\n"
        chord += "static std::atomic<uint64_t> g_ayaOemKeyboardEvidenceBinding{0};\n"
        chord += extract(source, "static uint64_t ayaOemKeyboardEvidenceBindingFor(bool aya,int profileId) noexcept {") + "\n"
        chord += extract(source, "static void ayaOemKeyboardSourceObserve(DWORD vk,bool injected,bool rawInput,bool down) noexcept {") + "\n"
        selected = r"""
int wmain(int argc,wchar_t** argv){
 if(argc!=2)return 2;const fspath::path root(argv[1]);reset(root,L"aya-keyboard-source");kLogMaxBytes=1024*1024;
 g_machineIdentity.deviceClass="HandheldCompanion.Devices.AYANEOAIR1S";g_machineIdentity.resolved=true;
 const auto before=modelAdaptationSignals().status()["knownTypes"].get<unsigned>();
 ayaOemKeyboardSourceObserve(VK_F17,false,false,true);
 check("aya-unconfigured-evidence-is-off",modelAdaptationSignals().status()["knownTypes"]==before);
 const int cec=static_cast<int>(OemChordProfileId::AyaneoCec),next=static_cast<int>(OemChordProfileId::AyaneoNext2);
 check("aya-family-false-binding-is-zero",ayaOemKeyboardEvidenceBindingFor(false,cec)==0);
 check("aya-empty-or-invalid-profile-is-zero",ayaOemKeyboardEvidenceBindingFor(true,-1)==0&&ayaOemKeyboardEvidenceBindingFor(true,999)==0);
 const auto cecBinding=ayaOemKeyboardEvidenceBindingFor(true,cec);
 check("aya-descriptor-preserves-profile-and-real-source-mask",(cecBinding>>32)==uint64_t(cec+1)&&(uint32_t(cecBinding)&kVkF17));
 g_ayaOemKeyboardEvidenceBinding=cecBinding;
 for(DWORD vk:{DWORD('D'),DWORD('K'),DWORD(VK_LWIN),DWORD(VK_RCONTROL),DWORD(VK_F18)})ayaOemKeyboardSourceObserve(vk,false,false,true);
 check("aya-no-printable-modifier-or-outside-profile-witness",modelAdaptationSignals().status()["knownTypes"]==before);
 for(unsigned cycle=0;cycle<50000;++cycle)for(DWORD vk:{DWORD(VK_F15),DWORD(VK_F16),DWORD(VK_F17)})for(unsigned path=0;path<3;++path){
  ayaOemKeyboardSourceObserve(vk,path==1,path==2,true);ayaOemKeyboardSourceObserve(vk,path==1,path==2,false);
 }
 check("aya-50000-press-release-cycles-keep-nine-types",modelAdaptationSignals().status()["knownTypes"]==before+9);
 check("aya-callback-producers-never-write-files",!fspath::exists(fspath::path(g_testRoot)/L"model-adaptation.log"));
 modelAdaptationFlush();modelAdaptationFlush();auto rows=readRows(L"model-adaptation.log");
 check("aya-real-existing-journal-saves-nine-source-witnesses",rows.size()==9);
 unsigned ordinary=0,injected=0,raw=0;bool truthful=true,profile=true,noRaw=true;
 for(const auto& row:rows){const auto& sample=row["firstSample"];const auto& identity=row["uniqueKey"]["identity"];
  const auto path=sample.value("keyboardSourcePath","");ordinary+=path=="low-level-non-injected";injected+=path=="low-level-injected";raw+=path=="raw-input";
  truthful=truthful&&sample["consumerActionProven"]==false&&sample["deviceOriginVerified"]==false&&sample["completeChordProven"]==false&&sample["inputAdmissionChanged"]==false&&sample["injectedWriterIdentified"]==false&&sample["emptyIsAbsenceProof"]==false&&sample["mappingFound"]==false;
  profile=profile&&identity["sourceId"]==4&&identity["profileId"]==cec;noRaw=noRaw&&!sample.contains("firstRawReportHex");
  if(path=="raw-input")truthful=truthful&&sample["injectedFlagSeen"].is_null();
  else truthful=truthful&&sample["injectedFlagSeen"]==(path=="low-level-injected");
 }
 check("aya-raw-and-injected-paths-stay-distinct",ordinary==3&&injected==3&&raw==3);
 check("aya-key-atoms-never-claim-mapping-origin-or-action",truthful);
 check("aya-journal-identity-keeps-real-profile",profile);
 check("aya-no-raw-keyboard-reports-or-printable-content",noRaw);
 const auto acceptedBefore=modelAdaptationSignals().status()["knownTypes"].get<unsigned>();
 g_ayaOemKeyboardEvidenceBinding=ayaOemKeyboardEvidenceBindingFor(false,cec);
 ayaOemKeyboardSourceObserve(VK_F17,true,false,true);
 check("aya-other-family-gate-does-not-add-evidence",modelAdaptationSignals().status()["knownTypes"]==acceptedBefore);
 g_ayaOemKeyboardEvidenceBinding=ayaOemKeyboardEvidenceBindingFor(true,next);
 for(DWORD vk:{DWORD(VK_F19),DWORD(VK_F17),DWORD(VK_F20),DWORD(VK_F18)})for(unsigned path=0;path<3;++path)ayaOemKeyboardSourceObserve(vk,path==1,path==2,true);
 modelAdaptationFlush();modelAdaptationFlush();rows=readRows(L"model-adaptation.log");
 check("aya-next2-real-four-rear-function-keys-retain-twelve-paths",rows.size()==21);
 ++g_powerGeneration;
 for(DWORD vk:{DWORD(VK_F19),DWORD(VK_F17),DWORD(VK_F20),DWORD(VK_F18)})for(unsigned path=0;path<3;++path)ayaOemKeyboardSourceObserve(vk,path==1,path==2,false);
 modelAdaptationFlush();check("aya-power-time-counts-and-release-never-create-type-keys",readRows(L"model-adaptation.log").size()==21);
 g_ayaOemKeyboardEvidenceBinding=0;ayaOemKeyboardSourceObserve(VK_F17,false,false,true);modelAdaptationFlush();
 check("aya-clear-descriptor-stops-observation",readRows(L"model-adaptation.log").size()==21);
 flushNativeLifecycleLogs(true);unsigned failed=0;for(const auto& row:checks)failed+=!row["pass"].get<bool>();
 std::cout<<json{{"selectedCase","aya-keyboard-source"},{"checks",checks},{"failures",failed},{"scope","EXTRACTED_REAL_AYA_PROFILE_FILTER_PRODUCER_AND_EXISTING_JOURNAL;NO_INPUT_DEVICE_OR_OEM_ACTION"}}.dump(2)<<std::endl;return failed?3:0;
}
"""
        if args.aya_keyboard_case == "legacy-air":
            selected = r"""
int wmain(int argc,wchar_t**argv){
 if(argc!=2)return 2;const fspath::path root(argv[1]);reset(root,L"aya-legacy-air-source");kLogMaxBytes=1024*1024;
 g_machineIdentity.deviceClass="HandheldCompanion.Devices.AYANEOAIRPro";g_machineIdentity.resolved=true;
 const auto count=[](){return modelAdaptationSignals().status()["knownTypes"].get<unsigned>();};
 const auto before=count();const int air=int(OemChordProfileId::AyaneoAir);
 check("aya-air-profile-scope-uses-existing-mask",(uint32_t(ayaOemKeyboardEvidenceBindingFor(true,air))&(kVkF10|kVkF11|kVkF12))==(kVkF10|kVkF11|kVkF12));
 for(DWORD vk:{DWORD(VK_F10),DWORD(VK_F11),DWORD(VK_F12)})ayaOemKeyboardSourceObserve(vk,false,false,true);
 check("aya-air-no-binding-no-observation",count()==before);
 g_ayaOemKeyboardEvidenceBinding=ayaOemKeyboardEvidenceBindingFor(true,air);
 for(DWORD vk:{DWORD('D'),DWORD('K'),DWORD(VK_LWIN),DWORD(VK_RCONTROL),DWORD(VK_F3),DWORD(VK_F13),DWORD(VK_F24)})ayaOemKeyboardSourceObserve(vk,false,false,true);
 check("aya-air-printable-modifier-outside-profile-stay-unobserved",count()==before);
 for(unsigned repeat=0;repeat<2;++repeat)for(DWORD vk:{DWORD(VK_F10),DWORD(VK_F11),DWORD(VK_F12)})for(unsigned path=0;path<3;++path){
  ayaOemKeyboardSourceObserve(vk,path==1,path==2,true);ayaOemKeyboardSourceObserve(vk,path==1,path==2,false);
 }
 check("aya-air-three-function-keys-retain-nine-source-types",count()==before+9);
 check("aya-air-hook-producer-does-not-write-file",!fspath::exists(fspath::path(g_testRoot)/L"model-adaptation.log"));
 modelAdaptationFlush();modelAdaptationFlush();const auto rows=readRows(L"model-adaptation.log");
 check("aya-air-existing-journal-saves-nine-witnesses",rows.size()==9);
 unsigned ordinary=0,injected=0,raw=0;bool truthful=true;
 for(const auto& row:rows){const auto& sample=row["firstSample"];const auto& identity=row["uniqueKey"]["identity"];
  const auto path=sample.value("keyboardSourcePath","");ordinary+=path=="low-level-non-injected";injected+=path=="low-level-injected";raw+=path=="raw-input";
  const auto vk=identity["code"].get<unsigned>();
  truthful=truthful&&identity["sourceId"]==4&&identity["profileId"]==air&&vk>=VK_F10&&vk<=VK_F12&&
    sample["sourceScope"]=="AYA-current-profile-F10-F24;not-physical-OEM-device-proof"&&sample["consumerActionProven"]==false&&
    sample["deviceOriginVerified"]==false&&sample["completeChordProven"]==false&&sample["inputAdmissionChanged"]==false&&
    sample["injectedWriterIdentified"]==false&&sample["emptyIsAbsenceProof"]==false&&sample["mappingFound"]==false&& !sample.contains("firstRawReportHex");
  truthful=truthful&&(path=="raw-input"?sample["injectedFlagSeen"].is_null():sample["injectedFlagSeen"]==(path=="low-level-injected"));
 }
 check("aya-air-non-injected-injected-raw-remain-distinct",ordinary==3&&injected==3&&raw==3);
 check("aya-air-witness-is-not-chord-action-or-device-origin-proof",truthful);
 ++g_powerGeneration;
 for(DWORD vk:{DWORD(VK_F10),DWORD(VK_F11),DWORD(VK_F12)})for(unsigned path=0;path<3;++path)ayaOemKeyboardSourceObserve(vk,path==1,path==2,false);
 modelAdaptationFlush();check("aya-air-release-power-and-repeat-do-not-add-types",readRows(L"model-adaptation.log").size()==9);
 g_ayaOemKeyboardEvidenceBinding=ayaOemKeyboardEvidenceBindingFor(false,air);
 ayaOemKeyboardSourceObserve(VK_F10,false,false,true);modelAdaptationFlush();
 check("aya-air-other-family-stops-observation",count()==before+9&&readRows(L"model-adaptation.log").size()==9);
 flushNativeLifecycleLogs(true);unsigned failed=0;for(const auto& row:checks)failed+=!row["pass"].get<bool>();
 std::cout<<json{{"selectedCase","aya-keyboard-source"},{"directedCase","legacy-air"},{"checks",checks},{"failures",failed},
  {"scope","EXTRACTED_EXISTING_AYA_PROFILE_FILTER_AND_JOURNAL;NO_INPUT_ADMISSION_CHANGE_OR_DEVICE"}}.dump(2)<<std::endl;return failed?3:0;
}
"""
        start = code.index("int wmain(")
        code = code[:start] + chord + selected

    cpp = run / "log-frequency-harness.cpp"
    if review_run is not None:
        if (review_run/"log-frequency-harness.cpp").read_text(encoding="utf-8-sig") != code:
            raise ValueError("Referenced generated producer differs;refusing implicit rebuild/re-execution")
        if (review_run/"bound-log-frequency-policy.h").read_bytes()!=header_bytes:
            raise ValueError("Referenced producer policy differs")
        if sdk_response_bytes is not None and (review_run/"sdk-first-response.json").read_bytes()!=sdk_response_bytes:
            raise ValueError("Referenced SDK bridge response differs")
    cpp.write_text(code, encoding="utf-8")
    exe = run / "log-frequency-harness.exe"
    vcvars = pathlib.Path(r"C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat")
    if not vcvars.is_file(): raise RuntimeError("Existing MSVC toolchain unavailable; no installation attempted")
    directed_dependencies = ' /sourceDependencies "' + str(run / 'dependencies.json') + '"' if args.aya_keyboard_case else ''
    command = 'call "' + str(vcvars) + '" >nul && cl /nologo /std:c++20 /utf-8 /EHsc /MT /O2' + directed_dependencies + ' "' + str(cpp) + '" /I"' + str(ROOT / "deps/json") + '" /I"' + str(ROOT / "native") + '" /Fo"' + str(run / "harness.obj") + '" /Fe"' + str(exe) + '"'
    # A saved batch avoids Python's list-to-command-line quoting of /c payloads.
    # It only initializes the existing compiler environment and compiles this fixture.
    # Registry discovery can omit an SDK whose headers/libraries are installed.
    # This only supplies existing paths to the fixture compiler, never host setup.
    sdk_root = pathlib.Path(r"C:\Program Files (x86)\Windows Kits\10")
    installed = sorted((sdk_root / "Include").glob("10.*"), reverse=True)
    sdk = next((p for p in installed if (p/"um/Windows.h").is_file() and (p/"ucrt/stdio.h").is_file()), None)
    if sdk is not None:
        command += "".join(' /I"' + str(sdk / name) + '"' for name in ("um", "shared", "ucrt", "winrt"))
        command += ' /link' + "".join(' /LIBPATH:"' + str(sdk_root/"Lib"/sdk.name/name/"x64") + '"' for name in ("um", "ucrt"))
    build_cmd = run / "build-harness.cmd"
    build_cmd.write_text("@echo off\n" + command + "\n", encoding="utf-8")
    if review_run is None:
        build = subprocess.run(["cmd.exe", "/d", "/c", str(build_cmd)], cwd=run, capture_output=True, text=True, errors="replace")
        (run / "compile.log").write_text(build.stdout + build.stderr, encoding="utf-8")
        if build.returncode: print(build.stdout + build.stderr); return build.returncode
        run_args = [str(exe), str(run / "fixtures")]
        if gpu_result_path: run_args.append(str(gpu_result_path))
        result = subprocess.run(run_args, cwd=run, capture_output=True, text=True, errors="replace")
        (run / "result.json").write_text(result.stdout, encoding="utf-8")
        if result.stderr: (run / "stderr.log").write_text(result.stderr, encoding="utf-8")
        try:
            report = json.loads(result.stdout)
        except json.JSONDecodeError as exc:
            raise RuntimeError(f"Native log fixture exit {result.returncode}; invalid report in {run / 'result.json'}; "
                               f"stderr: {result.stderr.strip()}") from exc
        producer_exit_code=result.returncode
        report["executedThisRun"]=True
    else:
        raw_result=(review_run/"result.json").read_bytes()
        report=json.loads(raw_result)
        if not isinstance(report.get("checks"),list):raise ValueError("Referenced raw checks missing")
        failures=sum(not item.get("pass",False) for item in report["checks"])
        if report.get("failures")!=failures:raise ValueError("Referenced failure summary disagrees with actual checks")
        producer_exit_code=3 if failures else 0
        references=[]
        for name in ("result.json","log-frequency-harness.cpp","log-frequency-harness.exe","bound-main.cpp","bound-log-frequency-policy.h","compile.log"):
            file=review_run/name;data=file.read_bytes()
            references.append({"path":str(file),"bytes":len(data),"sha256":hashlib.sha256(data).hexdigest()})
        (run/"REFERENCED-PRODUCER.json").write_text(json.dumps({"executedThisRun":False,"generatedHarnessIdentical":True,"references":references},indent=2)+"\n",encoding="utf-8")
        report["executedThisRun"]=False
        report["producerScope"]="CACHED_REFERENCE;original actual producer;only postchecks executed in this review"
        report["referencedProducer"]=references
    wake = extract(source, "static void inputHostEmitWakeTruthSnapshot() {")
    mirror = functions[3]
    current_bytes = source_path.read_bytes()
    current_source = current_bytes.decode("utf-8-sig").replace("\r\n", "\n")
    bound_functions = functions
    if prepared_writer:
        bound_functions = functions[:7] + [extract(source,"static void appendNativeLifecyclePrepared(const char* event,const json& detail,bool baseEvent,const std::string* encoded) {"),
            extract(source,"static void appendNativeLifecycleLog(const char* event, const json& observed) {")] + functions[8:]
    stable_functions = all(extract(current_source, f[:f.index("{")].strip() + " {") == f for f in classifier_helpers + bound_functions)
    if device_change_writer:
        stable_functions = stable_functions and extract(current_source, device_change_selector) == device_change_writer
    stable_fan = extract(current_source, 'ipc_on("fanLog.setEnabled", [](const json& a) -> json {') == fan
    current_family = extract(current_source, "        if (controllerMotion) {")
    stable_family = extract(current_family, "if (g_sensorDetailLogging.load(std::memory_order_acquire)) {") == family_log
    add_rotated = extract(source, 'auto addRotated = [&](const std::wstring& base) {')
    detail_export = ('addRotated(appDir + L"\\\\native-detail.log");' in source or
                     'const auto nativeDetailLogPath = appDir + L"\\\\native-detail.log";\n        addRotated(nativeDetailLogPath);' in source)
    static_checks = {
        "identity-observation-helper-called-after-selected-update": identity_observer.index("g_hidHidePhysicalIdentity = resolved;") < identity_observer.index("hidHideLogPhysicalIdentityObservation(resolved, resolvedGeneration, changed, generationNotification);"),
        "identity-observer-stable-during-selftest": extract_observer(current_source) == identity_observer,
        "identity-detail-off-gates-before-json": extract(source,"static void hidHideLogPhysicalIdentityObservation(").index('if (!changed && (!selectedChanged || !domainLogEnabled("virtual"))) return;') < extract(source,"static void hidHideLogPhysicalIdentityObservation(").index('appendNativeLifecycleLog('),
        "wake-truth-gated-before-json-construction": wake.index('if (!domainLogEnabled("virtual")) return;') < wake.index('appendDomainLog('),
        "mirror-gated-before-string-allocation": mirror.index('if (!domainLogEnabled("gyro") && !domainLogEnabled("virtual")) return;') < mirror.index('std::string name'),
        "detail-export-includes-active-and-rotated": detail_export and all(
            call in add_rotated for call in ('addFile(base);', 'addFile(base + L".1");',
                                             'addFile(base + L".prev");', 'addFile(base + L".previous");')),
        "export-flushes-pending-detail-batch": 'flushNativeLifecycleLogs(); // export includes the latest partial detail batch' in source,
        "bus-transition-helper-used-in-production": 'busRateLogState.closeWindow(static_cast<unsigned long long>(busWindowMs),readyPower,evidenceRateFlags)' in source and 'else if (window.transition) {' in source,
        "periodic-bus-samples-have-separate-name": 'appendNativeLifecycleLog("input-capture-bus-rate-sample", rateEvidence(true));' in source,
        "family-imu-source-gates-before-building-json": family_log.index("g_sensorDetailLogging.load") < family_log.index("inputCaptureQueueSample"),
        "family-imu-source-has-no-synchronous-write": "inputCaptureAppend(" not in family,
        "detail-writer-rechecks-gate-under-lock": 'if (!baseEvent && !g_domainLogEnabled[1].load(std::memory_order_acquire)) return;' in functions[7],
        "bound-logging-functions-stable-during-selftest": stable_functions and stable_fan and stable_family,
        "policy-header-stable-during-selftest": header.read_bytes() == header_bytes,
        "screen-off-fast-path-before-wrapper": screen_log.index('ymcc::logging::observationEqual(') < screen_log.index('appendNativeLifecycleLog('),
        "suppressed-writer-skips-deep-copy": functions[7].index("NativeLane::suppressed") < functions[7].index("json detail = *evidence"),
        "sleep-post-action-read-labels-preserved": postflight_labels_preserved(extra_headers["sleep_recovery_auto.h"].decode("utf-8-sig")),
        "sleep-pre-action-labels-preserved": all(x in inspection_source for x in ('"input-preflight"','"reconcile-preflight"','"native-return-preflight"','"suspend-baseline"')),
    }
    onex_parser=extract(source,onex_signature)
    static_checks.update({
        "virtual-sample-bound-before-actual-request-and-observed-after": source.index("virtualEvidenceStamp.captureBinding") < source.index('accepted = frameTextReady') < source.index("virtualAdaptationFrameReceipt(virtualEvidenceStamp"),
        "virtual-no-extra-submit-in-observer": "inputHostRequest" not in (ROOT/"native/virtual_adaptation_log_native.inc").read_text(encoding="utf-8"),
        "adaptation-baseline-called-by-existing-machine-resolver": "modelAdaptationCatalog();" in extract(source,"static void ymccResolveMachineIdentityOnce() {"),
        "episode-log-block-no-protection-view-or-new-clock": "g_virtualStartProtection" not in episode_log_block and "GetTickCount64" not in episode_log_block and "inputHostStartProtectionNow" not in episode_log_block,
        "episode-log-builder-has-no-new-os-query": "GetProcessTimes" not in extract(source,"static json inputHostRecoveryEpisodeLogRecord(") and "writerIdentity()" in extract(source,"static json inputHostRecoveryEpisodeLogRecord("),
        "episode-log-builder-only-called-for-accepted-reset": source.count("inputHostRecoveryEpisodeLogRecord(")==2 and extract(source,"static void inputHostRecoveryMaintenanceTick() {").index("g_inputHostRecoveryIntentReset.exchange") < extract(source,"static void inputHostRecoveryMaintenanceTick() {").index("inputHostRecoveryEpisodeLogRecord("),
        "adaptation-OneX-parser-bound-to-source": extract(current_source,onex_signature)==onex_real_parser,
        "adaptation-ROG-parser-bound-to-source": extract(current_source,rog_signature)==rog_parser,
        "adaptation-tap-after-current-source-guard": onex_parser.index("!oemProducerCurrent") < onex_parser.index("modelAdaptationOnexReport") < onex_parser.index("inputFrame"),
        "adaptation-export-file-and-status": 'addFile(dataDir + L"\\\\model-adaptation.log");' in source and 'availability["modelAdaptation"]=modelAdaptationStatus();' in source,
        "adaptation-observer-no-disk": "Journal().record" not in extract((ROOT/"native/model_adaptation_log_native.inc").read_text(encoding="utf-8"),"static void modelAdaptationObserveRecord(const char* event,const json& detail) noexcept {"),
    })
    static_checks.update({
        "R117-export-index-locates-physical-slot-results": 'physicalSlotGuardEvidenceFile=native-lifecycle.log(changes),native-detail.log(repeats)' in source,
        "R114-export-includes-rotated-native-lifecycle": (
            'const auto nativeLifecycleLogPath = appDir + L"\\\\native-lifecycle.log";\n        addRotated(nativeLifecycleLogPath);' in source
            and all(call in add_rotated for call in ('addFile(base);', 'addFile(base + L".1");',
                                                     'addFile(base + L".prev");', 'addFile(base + L".previous");'))),
        "R114-export-index-locates-helper-facts": 'inputHelperAuthorityEvidenceFile=native-lifecycle.log event=input-host.native-helper-diagnostic detailLoggingRequired=0' in source,
        "R114-export-index-locates-owned-game-plan": 'ownedGameReconnectEvidenceFile=native-lifecycle.log event=hidhide.owned-game-reconnect-plan detailLoggingRequired=0' in source,
    })
    if gpu_result_path:
        static_checks["gpu-Windows-result-stable-during-selftest"] = gpu_result_path.read_bytes() == gpu_result_bytes
        report["gpuWindowsResultPath"] = str(gpu_result_path)
        report["gpuWindowsResultSha256"] = hashlib.sha256(gpu_result_bytes).hexdigest().upper()
        report["gpuProductionResponseCount"] = len(gpu_result["responses"])
    static_checks["snapshot-and-boundary-headers-stable"] = all((ROOT/"native"/n).read_bytes()==b for n,b in extra_headers.items())
    report["extraHeaderSha256"] = {n:hashlib.sha256(b).hexdigest().upper() for n,b in extra_headers.items()}
    if args.case == "aya-keyboard-source":
        hook=extract(source,"static LRESULT CALLBACK oemBackHookProc(int nCode, WPARAM wParam, LPARAM lParam) {")
        raw_observer=extract(source,"static void keyboardModifierObserveRaw(const RAWINPUT& raw) noexcept {")
        gate=extract(source,"static void oemBackMappingRefreshGate(bool targetEnabled, const std::string& configuredPersona,\n                                      bool backMappingRequested) {")
        static_checks.update({
            "aya-low-level-witness-before-injected-rejection":hook.index("ayaOemKeyboardSourceObserve")<hook.index("if (kb != nullptr && kb->vkCode < 256"),
            "aya-raw-witness-before-detailed-log-gate":raw_observer.index("ayaOemKeyboardSourceObserve")<raw_observer.index("g_keyboardModifierEventGate"),
            "aya-evidence-only-exact-family-using-existing-bound-profile":"g_machineIdentity.family==YmccFamily::Ayanero,profileId" in gate and "oemBoundChordProfileIdFor" in gate,
        })
        report["selectedCase"]=args.case
    report["sourceChecks"] = static_checks
    report["wholeSourceStableDuringSelftest"] = current_bytes == source_bytes
    report["currentWholeSourceSha256"] = hashlib.sha256(current_bytes).hexdigest().upper()
    report["sourceDriftPolicy"] = "Unrelated shared-file edits are disclosed; any bound logging-function or policy-header drift fails the test."
    report["sourceSha256"] = hashlib.sha256(source_bytes).hexdigest().upper()
    report["policyHeaderSha256"] = hashlib.sha256(header.read_bytes()).hexdigest().upper()
    report["runDirectory"] = str(run)
    report["fixtureRotationThresholdBytes"] = 256
    report["productionOrHardwareExecuted"] = False
    report["sdkFirstBridgeExecuted"]=sdk_response_path is not None
    if sdk_response_path:report["sdkFirstResponse"]={"path":str(sdk_response_path),"sha256":hashlib.sha256(sdk_response_bytes).hexdigest(),"stable":sdk_response_path.read_bytes()==sdk_response_bytes}
    report["frequencyPolicyHeaderChanged"] = header.read_bytes() != header_bytes
    report["boundedR114EvidenceBaseEvents"] = ["input-host.native-helper-diagnostic", "hidhide.owned-game-reconnect-plan"]
    report["failures"] += sum(not v for v in static_checks.values())
    (output / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 3 if report["failures"] else producer_exit_code

if __name__ == "__main__":
    raise SystemExit(main())
