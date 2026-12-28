"""Exercise the SD reader with in-memory exports only."""
import io
import hashlib
import json
import runpy
from pathlib import Path
from zipfile import ZipFile


reader = runpy.run_path(str(Path(__file__).with_name('steamdeck_field_fixture.py')))
inspect = reader['inspect']


def check_timer_delta():
    from copy import deepcopy
    def snapshot(t,n):
        g=dict(timerId=16,eventHandle=22,inFlightKnown=True,inFlight=1,entered=n+1,exited=n,
               busCalled=n//2,coalesced=n-n//2,busySkip=0,stopReturn=0,exceptionOrUnknown=0,
               matchedLeaves=n,unmatchedLeaves=0)
        counts=dict(g,clockRollbacks=0,ownerBegins=1,createResults=1,killResults=0,groupCapacityDrop=0)
        drops=dict(createResult=0,enter=0,killResult=0,leave=0,ownerBegin=0,snapshot=0,summary=0)
        return dict(powerGeneration=7,capturedTick=t,windowMs=1000,busTicks=3000,
                    snapshot=dict(schema=1,known=True,accountingComplete=True,groups=[g],counts=counts,drops=drops))
    base=dict(version=1,anomalySnapshotKnown=True,anomalyCaptureCount=2,anomalyCaptureDrops=0,
              retainedAnomalies=dict(first=snapshot(10,8000),latest=snapshot(20,16000)))
    def compare(rows,split=False):
        check=reader['TimerWindowCheck'](dict(powerGeneration=7,firstWindow=[3000,1000],
            lastWindow=[5000,1000],captureCount=3,counters=dict(busCalled=17000)))
        for i,row in enumerate(rows):
            check.add('previous' if split and not i else 'current',row)
        return check.result()
    first=dict(powerGeneration=7,tickCount=3000,windowMs=1000,rateFlags=4)
    middle=dict(first,tickCount=12000,windowMs=2077)
    last=dict(first,tickCount=5000)
    sample=[first,middle,last]
    proof=compare(sample+[dict(first,tickCount=6000)])
    assert proof['status']=='countsAgree' and proof['windowMsSum']==3077 and proof['outsideNumericStormPredicate']==1
    assert compare([first,dict(middle,tickCount=11000),last])['status']=='countsDiffer'
    assert compare(sample,True)['status']=='notComparable'
    for bad in [sample+[first],sample+[last],sample[::-1],[first,last],
                [first,dict(middle,powerGeneration=8),last],[first,dict(middle,busRateTickV1=1),last],
                [first,dict(middle,rateFlags=True),last]]:
        assert compare(bad)['status']=='notComparable'
    delta=reader['timer_anomaly_delta']
    r=delta(base,13)
    assert r['serialBusTailsV1'] is None
    traced=deepcopy(base)
    for role,n,t in [('first',8000,10),('latest',16000,20)]:
        snap=traced['retainedAnomalies'][role]['snapshot']
        snap['counts']['ordinal']=n*2+1
        seq=[]
        for j in range(2):
            entry=dict(threadId=42,timerId=16,eventHandle=22,powerGeneration=7,nowMs=t,entryMs=t,
                       ordinal=n*2-3+j*2,entryOrdinal=n*2-3+j*2,type='entry',outcome=0,busOrdinal=0,
                       clockRollback=False,stopObserved=False)
            seq.extend([entry,dict(entry,type='exit',ordinal=entry['ordinal']+1,outcome=1,
                        busOrdinal=n//2-1+j,matchedEntry=True,durationKnown=True,durationMs=0)])
        seq.append(dict(entry,ordinal=n*2+1,entryOrdinal=n*2+1))
        snap['trace']=dict(recent=seq)
    serial=delta(traced,13)['serialBusTailsV1']
    assert serial['first']['completePairs']==2 and serial['sameThreadId'] and serial['ordinalDeltaMatchesCalls']
    assert not serial['continuousTraceProven']
    for change in (dict(outcome=True),dict(threadId=43),dict(timerId=17),dict(eventHandle=23),
                   dict(clockRollback=True),dict(entryOrdinal=9),dict(busOrdinal=91),dict(durationMs=1),
                   dict(powerGeneration=8),dict(matchedEntry=False),dict(nowMs=21)):
        broken=deepcopy(traced)
        broken['retainedAnomalies']['latest']['snapshot']['trace']['recent'][3].update(change)
        result=delta(broken,13)
        assert result['serialBusTailsV1'] is None and result['counters']==r['counters'],change
    assert r['firstDeltaMs']==-3 and r['lastDeltaMs']==7 and r['counters']['busCalled']==4000
    assert r['counters']['coalesced']==4000 and not r['ownerBindingProven']
    for key,value in [('powerGeneration',8),('capturedTick',10),('snapshot.groups.0.timerId',17),
                      ('snapshot.groups.0.eventHandle',23),('snapshot.counts.killResults',1),
                      ('snapshot.counts.clockRollbacks',1),('snapshot.drops.enter',1),
                      ('snapshot.groups.0.coalesced',True),('snapshot.accountingComplete',False)]:
        bad=deepcopy(base)
        obj=bad['retainedAnomalies']['latest']
        *path,leaf=key.split('.')
        for part in path:obj=obj[0 if part=='0' else part]
        obj[leaf]=value
        assert delta(bad,13)=={'status':'notComparable'},key
    with ZipFile(io.BytesIO(),'w') as z:
        z.writestr('YeManCC-export-manifest.txt',('inputTimerEvidence='+json.dumps(base)+'\n')*2)
        assert reader['timer_manifest_slice'](z,13)=={'status':'notComparable'}


def check_bus_export_slice():
    def sample(t,**kw):
        return json.dumps(dict(event='input-capture-bus-rate-sample',pid=8,writerProcessCreation100ns='123',
                               busRateTickV1=t,windowMs=1004,tickCount=22038,**kw))
    def scan(rows,pos,previous=None):
        with ZipFile(io.BytesIO(),'w') as z:
            z.writestr('native-detail.log','\n'.join(rows)+'\n')
            return reader['bus_export_slice'](z,(8,'123'),pos,previous)
    def window(t,g=7,**kw):
        return sample(t,powerGeneration=g,powerLifecycle='ready',**kw)
    def legacy(ms,ticks):
        r=json.loads(window(1))
        del r['busRateTickV1']
        return json.dumps(dict(r,windowMs=ms,tickCount=ticks))
    old_rows=[legacy(999,3000),legacy(1000,1999),legacy(1000,2000),legacy(2000,4000),legacy(2001,9000),legacy(True,5000)]
    legacy_view,old_prefix=scan(old_rows,(10,1))
    assert legacy_view['remainingByTick']==dict(untimed=5,invalidOrMissing=1)
    storm=legacy_view['numericStormWindowsV1']
    assert storm['byPeriod']=={'untimed':2} and storm['largestUntimed']['tickCount']==4000
    later,_=scan(old_rows+[window(19),window(20),window(21),window(None)],(20,2),old_prefix)
    assert later['numericStormWindowsV1']['byPeriod']==dict(before=1,boundary=1,after=1)
    assert later['numericStormWindowsV1']['largestUntimed'] is None
    burst=window(5,windowInterruption='power-context-changed')
    view,_=scan([window(4),burst,window(6)],(10,1))
    peak=view['largestInterruptedBefore']
    assert peak['previousSample']['deltaMs']==-6 and peak['nextSample']['deltaMs']==-4
    for other in (window(5),window(6,8),window(10),window(11),sample(True),sample(6)):
        assert scan([burst,other,window(7)],(10,1))[0]['largestInterruptedBefore']['nextSample'] is None
    _,old=scan([window(4)],(3,1))
    assert scan([window(4),burst],(10,2),old)[0]['largestInterruptedBefore']['previousSample'] is None
    prefix=[sample(1,windowInterruption='power-context-changed'),sample(11)]
    a,prior=scan(prefix,(10,1))
    assert a['largestInterruptedBefore']['tickCount']==22038 and a['remainingByTick']=={'before':1,'after':1}
    rows=prefix+[sample(15),sample(20),sample(21),sample(True),sample(16).replace('"123"','"456"')]
    b,_=scan(rows,(20,2),prior)
    assert b['matchedPrefixRows']==2 and b['remainingByTick']==dict(before=1,boundary=1,after=1,invalidOrMissing=1)
    assert b['largestInterruptedBefore'] is None and not b['interruptedByTick']
    for data,pos in [(rows[1:],(20,2)),(rows,(10,1)),(rows,(20,1)),(rows,(9,2))]:
        assert not scan(data,pos,prior)[0]['matchedPrefixRows']


def check_slot_allocations():
    # Independently enumerate two drains (2+1 slots) and one pending slot.
    # Missing fields leave all physical allocations possible, not just zero.
    from itertools import product
    from ai_log_reader import CaptureNoticeWindow

    def observations(size):
        return product([None,*range(size+1)], [None,0,1,15,16,30] if size==2 else [None,0,1,15])

    def allocations(size, observed):
        deck, folds=observed
        return [(d,f) for d in range(size+1) for f in range(15*d+1)
                if deck in (None,d) and folds in (None,f)]

    for left,right in product(observations(2),observations(1)):
        if left[0] is None and right[0] is None:
            continue
        snapshot=dict(status='writer-bound',snapshotTickMs=100,drainCounterSaturated=False,
            evictionsTakenByDrains=3,evictionBatchesV1=dict(affected=2,peakSlots=2),
            evictionsSinceLastDrainOrReset=1,queueClearV1=dict(queuedEvictionsRemoved=0),
            queueStartupResetV1=dict(queuedEvictionsRemoved=0))
        window=CaptureNoticeWindow(snapshot,1)
        for i,(deck,extra) in enumerate((left,right),1):
            row=dict(evictionBatchV1=i,t=10,dropped=3-i,reason='diagnostic-writer-backlog')
            if deck is not None:
                row['neptuneSlotsDroppedV1']=deck
            if extra is not None:
                row['neptuneExtraCopiesDroppedV1']=extra
            window.add(row,'input-capture.jsonl',i,0,json.dumps(row).encode())
        for pending in (0,1):
            possible={(a+b+p,x+y) for (a,x),(b,y),(p,_) in product(
                allocations(2,left),allocations(1,right),allocations(1,(None,pending)))}
            for lifetime,drained in product(range(5),range(46)):
                if lifetime<(drained+14)//15+pending:
                    continue  # already rejected at snapshot admission
                snapshot.update(neptuneSlotsEvictedV1=lifetime,neptuneExtraCopiesDroppedV1=pending,
                                neptuneEvictedFoldsV1=dict(drained=drained,cleared=0,startupReset=0))
                result=window._neptune_slot_summary()
                accepted=result['state'] in ('partial','covered')
                assert accepted==((lifetime,drained) in possible), (left,right,lifetime,pending,drained,result)


def check_gyro_status_admissions():
    from unittest.mock import patch
    def line(n,t,**kw):
        row = dict(event='gyro-status-second',writerPid=7,writerProcessCreation100ns='123',
                   writerEnvelopeSchema=1,sampleTickMs=t,gyroStatusAdmissionV1=n)
        row.update(kw)
        if n is None:
            del row['gyroStatusAdmissionV1']
        return json.dumps(row).encode()+b'\n'
    def read(previous,current):
        with ZipFile(io.BytesIO(),'w') as z:
            z.writestr('gyro-motion-samples.log.1',previous)
            z.writestr('gyro-motion-samples.log',current)
            v=reader['neptune_receipt_join'](z,(7,'123'),9000,reader['NeptuneImuFootprint']())
            return v.get('gyroStatusAdmissionsV1')
    a,b,c=line(5,1000),line(6,2000),line(9,5000)
    v=read(a+b,b+c+line(10,10000)+line(7,3000,writerProcessCreation100ns='999'))
    assert v['state']=='observed' and v['uniqueThroughStart']==3 and v['uniqueAfterStart']==1
    assert v['interiorMissing']==2 and v['rows']['identicalCopies']==1 and v['gapCount']==1
    gap,=v['examples']
    assert gap['before']['ordinal']==6 and gap['before']['byteOffset']==0
    assert gap['before']['member']=='gyro-motion-samples.log'
    assert gap['after']['ordinal']==9 and gap['after']['rawLineSha256']==hashlib.sha256(c).hexdigest()
    legacy_alias=line(None,2000,event=None,kind='gyro-status-second')
    assert read(b'',legacy_alias) is None
    assert read(a+c,legacy_alias)==dict(state='incomplete-carriers',coverage=dict(aliasStatusRows=1))
    for ignored in (line(6,2000,event='unrelated',kind='gyro-status-second'),
                    line(6,2000,event=None,eventName='unrelated',kind='gyro-status-second'),
                    line(6,2000,event=None,type='gyro-status-second',writerPid=8)):
        assert read(a+c,ignored)==read(a+c,b'')
    assert read(a,b)['interiorMissing']==0 and read(a,line(5,2000))['state']=='conflicting-copies'
    assert read(c,line(10,4000))['state']=='tick-order-conflict'
    assert read(a,line(2**53-1,3000))['rows']['saturated']==1
    assert read(b'',line(None,1000)) is None
    for bad in (line(0,3000),line(True,3000),line(2**53,3000),line(7,3000,writerEnvelopeSchema=True),
                line(None,3000)):
        r=read(a+c,bad)
        assert r['state']=='partial-markers' and 'interiorMissing' not in r
    for bad in (b'bad\n',b'42\n',b'{"a":1,"a":2}\n',b'{}',line(7,3000).rstrip()):
        assert read(bad,a+c)==dict(state='incomplete-carriers',coverage=dict(damagedMembers=1))
    assert read(a+b'bad\nbad\n',c+b'[]\n')==dict(state='incomplete-carriers',coverage=dict(damagedMembers=2))
    assert read(a+c,line(7,3000,writerPid=None))==dict(state='incomplete-carriers',coverage=dict(unqualifiedWriterRows=1))
    assert read(b'bad\n',line(None,1000)) is None
    assert read(b'\xef\xbb\xbf{}\r\n \n',a+c)['interiorMissing']==3
    assert read(a,line(8,2000))['state']=='cadence-conflict'
    from ai_log_reader import GyroAdmissionWindow
    copies=[('a',a),('b',a),('c',line(5,1100)),('d',line(5,1200)),
            ('e',line(6,1200)),('f',line(6,1300))]
    def conflict(records):
        window=GyroAdmissionWindow()
        for member,raw in records:
            window.observe(json.loads(raw),raw,member,1,0)
        result=window.summary(9000)
        assert result['state']=='conflicting-copies'
        assert result['rows']==dict(marked=6,identicalCopies=1,conflictingCopies=3),result['rows']
        return window.conflict_evidence(result['state'])
    witness=conflict(copies)
    from itertools import permutations
    for order in permutations(copies):
        assert conflict(order)==witness
    assert {r['ordinal'] for r in witness['rows']}=={5}
    assert len({r['rawLineSha256'] for r in witness['rows']})==2
    assert all(r['member']!='b' for r in witness['rows'])
    def boundary(rows,**changes):
        window=GyroAdmissionWindow()
        for i,raw in enumerate(rows,1):
            window.observe(json.loads(raw),raw,'gyro-motion-samples.log',i,0)
        q=dict(status='writer-bound',gyroStatusDueV1=1,snapshotTickMs=3000)
        q.update(changes)
        return window.queue_boundary(window.summary(900),q,900)
    assert boundary([a,b])['byRelation']['higher-before']['ordinals']==2
    assert boundary([a,line(6,2000)],gyroStatusDueV1=0)['state']=='compared'
    assert boundary([a],snapshotTickMs=899)['state']=='unqualified-snapshot'
    assert boundary([a],gyroStatusDueV1=True)['state']=='unqualified-snapshot'
    assert boundary([a],gyroStatusDueV1=2**53-1)['state']=='saturated'
    assert boundary([a,line(2**53-1,3000)])['state']=='saturated'
    assert boundary([a,line(None,2000)])['state']=='unqualified-admissions'
    assert boundary([a,line(5,1100)])['state']=='unqualified-admissions'
    assert boundary([a],status='unbound') is None
    for label in ('gate-off','window-closed','build'):
        v=boundary([a,b],gyroStatusDueV1=6,gyroDetailDecisionV1=[5,label])['detailDecisionV1']
        assert v['state']=='retained' and v['decision']==label and v['ordinal']==5 and v['row']['ordinal']==5
        assert v['row']['rawLineSha256']==hashlib.sha256(a).hexdigest()
    assert 'detailDecisionV1' not in boundary([a],gyroStatusDueV1=5,snapshotTickMs=999,gyroDetailDecisionV1=[5,'build'])
    assert 'detailDecisionV1' not in boundary([a],gyroStatusDueV1=5)
    for stage in ('accepted','stream-write','stream-flush','no-path','stream-open-or-tail','stream-not-ready',
                  'append-threw','not-attempted'):
        linked=boundary([a,b],gyroStatusDueV1=6,gyroDetailDecisionV1=[6,'gate-off'],
                        gyroLastDetailQueuedV1=5,gyroDetailAppendV1=[5,stage])
        app=linked['detailAppendV1']
        assert app['result']==stage and app['row']['ordinal']==5 and app['row']['rawLineSha256']==hashlib.sha256(a).hexdigest()
    assert boundary([a],gyroStatusDueV1=5,gyroDetailDecisionV1=[5,'gate-off'],
        gyroDetailAppendV1=[5,'accepted'])['state']=='unqualified-snapshot'
    for decision in ([5,'build'],[6,'window-closed'],[6,'gate-off'],[6,'build']):
        linked=boundary([a,b],gyroStatusDueV1=6,gyroDetailDecisionV1=decision,gyroLastDetailQueuedV1=5)
        queued=linked['lastDetailQueuedV1']
        assert queued['ordinal']==5 and queued['row']['rawLineSha256']==hashlib.sha256(a).hexdigest()
        assert queued['sameDecision']==(decision[0]==5)
    assert boundary([a],gyroStatusDueV1=6,gyroDetailDecisionV1=[6,'gate-off'],
        gyroLastDetailQueuedV1=6)['state']=='unqualified-snapshot'
    assert boundary([a],gyroStatusDueV1=6,gyroLastDetailQueuedV1=5)['state']=='unqualified-snapshot'
    assert boundary([a],gyroStatusDueV1=5,gyroDetailDecisionV1=[6,'build'])['state']=='unqualified-snapshot'
    assert boundary([line(None,1000)]) is None
    with patch.object(GyroAdmissionWindow,'limit',1):
        assert read(a,b)['state']=='index-limit'
        assert read(a+a,a)['rows']['identicalCopies']==2
        for left,right in [(a+a,line(5,1200)),(line(5,1200),a+a),(a,line(5,1200)+a)]:
            limited=read(left,right)
            assert limited['state']=='index-limit' and limited['rows']=={'marked':3,'overBudget':2}
            assert 'interiorMissing' not in limited


def check_writer_health():
    from measure_log_zip_delta import writer_health_snapshot
    from log_lane_audit import buffered_native_sink_evidence
    seen={}
    name='virtual-gamepad.log'
    def observe(n,failures,*,pending=0,stage='rotation-size-still-at-limit',at=100,attempts=1,commit=True,birth='93'):
        witness=dict(stage=stage,tickKnown=True,tick=at,bufferedRowsAtObservation=0,
                     errorCodeObserved=False,errorCode=None) if failures else None
        slot=dict(file=name,failureObservations=failures,counterSaturated=False,pendingRows=pending,
                  streamOpen=True,streamGood=True,first=witness,last=witness,
                  rotationObservationsV1=dict(attempts=attempts,reopenedBelowLimit=0,reopenedAtOrAboveLimit=attempts),
                  appendActivityV1=dict(calls=10+n,streamAcceptedLines=10+n,
                      scope='writer-instance-cumulative;before-flush;not-durability-or-retained-rows'))
        if attempts:
            slot['rotationCallsV1']=dict(replaced=0,belowLimit=0,sizeErrors=0,replaceErrors=attempts,
                                         lastError=dict(stage='replace',code=32,attemptTickMs=100))
        doc=dict(bufferedNativeLogEvidence=dict(schemaVersion=1,writerPid=37,counterLimit=2**53-1,
            evidenceScope='current-Native-owned-buffer-slots;not-file-write-or-whole-history-proof',
            snapshotAtomicAcrossSinks=False,fileWriteProof=False,sinks=[slot]))
        source=buffered_native_sink_evidence(doc,dict(status='selected',selectedOccurrence=0),'37')
        health=writer_health_snapshot(next(s for s in source['sinks'] if s['file']==name),200+n)
        if health is None:
            return None
        snapshot=dict(state='reported',snapshotTickMs=str(200+n),slots={},health={name:health})
        result,updates=reader['domain_activity_progress'](snapshot,dict(ordinal=n,startedTickMs=100+n),(37,birth),seen)
        if commit:
            seen.update(updates)
        return result['healthByMemberV1'][name]
    assert observe(1,0,attempts=0)['state']=='initial'
    first=observe(2,1)
    assert first['lastNewFailureStage']=='rotation-size-still-at-limit'
    assert first['rotationIntervalV1']['callbackDeltaV1']['replaceErrors']==1
    assert observe(3,1,at=99)['state']=='failure-history-conflict'
    assert observe(3,1,at=999) is None
    assert observe(3,1,stage='unknown') is None
    assert observe(3,0)['state']=='failure-history-conflict'
    assert observe(3,1,commit=False)['baselineOrdinal']==2
    same=observe(4,1,pending=2)
    assert same['unchangedFailureHistory'] and same['additionalFailureObservations']==0
    assert same['pendingAfter']==2 and same['baselineOrdinal']==2 and 'lastNewFailureStage' not in same
    assert 'lastError' not in same['rotationIntervalV1']['callbackDeltaV1']
    assert observe(4,1)['state']=='repeat-or-older'
    assert observe(5,1,attempts=0)['rotationIntervalV1']['state']=='inconsistent-snapshots'
    assert 'rotationIntervalV1' not in observe(6,1)
    assert observe(7,1,birth='94')['state']=='initial'


def check_domain_activity():
    seen = {}
    name = 'gyro-motion-samples.log'
    def observe(n, accepted, *, tick=None, count=0, at=0, birth='93', commit=True, alias=False, wrong=False,
                opening=None):
        writer = (37, birth)
        op = dict(schema=1, id=f'37-{100+n}-{n}', writerPid=37, writerProcessCreation100ns=birth,
                  ordinal=str(n), startedTickMs=str(100+n),
                  scope='admitted-ordinary-log-export;diagnostic-correlation-only')
        activity = dict(calls=accepted, streamAcceptedLines=accepted,
            scope='writer-instance-cumulative;before-flush;not-durability-or-retained-rows',
            activeFileDeletesV1=dict(count=count, acceptedAtLast=at,
                scope='local-deleteCurrent-or-domainClear;active-file-only'))
        slot = dict(file=name, failureObservations=0, counterSaturated=False, pendingRows=0,
                    streamOpen=False, streamGood=True, first=None, last=None, appendActivityV1=activity)
        doc = dict(schemaVersion=1, evidenceScope='discovery-before-snapshot-not-packed-byte-proof',
            exportOperation=dict(op,writerPid=38) if wrong else op, files=[],
            bufferedNativeLogEvidence=dict(schemaVersion=1, writerPid=37, counterLimit=2**53-1,
                evidenceScope='current-Native-owned-buffer-slots;not-file-write-or-whole-history-proof',
                snapshotAtomicAcrossSinks=False, fileWriteProof=False, domainSnapshotTickMs=str(tick or 200+n),
                sinks=[slot]+([dict(slot,file=name.upper())] if alias else [])))
        with ZipFile(io.BytesIO(),'w') as z:
            if opening:
                from unittest.mock import patch
                slot['rotationObservationsV1']=dict(attempts=1,reopenedBelowLimit=1,reopenedAtOrAboveLimit=0)
                snapshot=dict(schemaVersion=1,evidenceScope='actual-staged-files',archiveAttemptContext=dict(
                    schema=1,attempt=1,maxAttempts=2,exportOperation=op,scope='ordinary-export-staging-attempt;diagnostic-only'),
                    files=[dict(entry=name,listIndex=0,bytes=3,copyObservation=dict(schema=1,
                        scope='original-shared-copy-calls-only',stage='copied',sourceSizeKnown=True,
                        sourceBytesAtOpen=3,successfulReadBytes=3,successfulWriteBytes=3,readCalls=1,writeCalls=1,
                        destinationCreated=True,copyComplete=True,sourceStabilityProven=False,
                        durableWriteProven=False,resourceReturnProven=False,
                        gyroMotionSamplesWriterBoundary='captured-under-writer-lock'))],
                    gyroSampleOpenV1=dict(schema=1,listIndex=0,tickMs='300',calls=accepted+1,
                        streamAcceptedLines=accepted+1,flushReturned=True,
                        scope=name+';writer-cumulative-after-source-open;not-durability',
                        activeFileDeletesV1=activity['activeFileDeletesV1'],
                        rotationAtOpenV1=dict(attempts=2,reopenedBelowLimit=2,reopenedAtOrAboveLimit=0)))
                z.writestr(name,b'{}\n' if opening!='short' else b'{}')
                z.writestr('log-export-snapshot.json',json.dumps(snapshot))
                if opening=='collision':
                    z.writestr('LOG-EXPORT-SNAPSHOT.JSON','{}')
            z.writestr('log-export-availability.json',json.dumps(doc))
            backlog = {}
            if opening:
                receipts=reader['_export_receipts'](z)
                with patch.object(z,'read',wraps=z.read) as reads:
                    reader['capture_queue_snapshot'](z,writer,op,backlog=backlog,receipts=receipts)
                    stage=reader['monitor_copy_evidence'](z,op,{},receipts=receipts)
                    receipts('log-export-availability.json')
                    names=[call.args[0].filename for call in reads.call_args_list]
                    assert names.count('log-export-availability.json')==1 and name not in names
                    assert names.count('log-export-snapshot.json')==int(opening!='collision' and not wrong)
                if opening=='collision':
                    assert stage['status']=='unreadable'
                return backlog.get('domainSourceOpenV1',{}).get('byMember',{}).get(name)
            reader['capture_queue_snapshot'](z,writer,op,backlog=backlog)
        report, changes = reader['domain_activity_progress'](backlog['domainActivitySnapshotV1'],op,writer,seen)
        if commit:
            seen.update(changes)
        return report.get('slots',{}).get(name,report)
    opened=observe(1,10,opening='valid')
    assert opened['acceptedAtSourceOpen']==11 and opened['additionalStreamAcceptedLines']==1
    assert opened['rotationIntervalV1']['additionalAttempts']==1
    assert opened['deleteIntervalV1']['additionalActiveDeletes']==0
    assert observe(1,10,opening='short')==dict(state='copy-unqualified')
    assert observe(1,10,opening='collision') is None
    assert observe(1,10)['state']=='initial'
    assert observe(2,14,wrong=True)['state']=='operation-unverified'
    assert observe(2,14,alias=True)['state']=='slot-unverified'
    assert observe(2,14,tick=201)['state']=='snapshot-clock-unqualified'
    assert observe(2,9)['state']=='inconsistent-snapshots'
    assert observe(2,14,count=1,at=9)['state']=='inconsistent-snapshots'
    assert observe(2,14,count=1,at=12,commit=False)['acceptedAfterLastDelete']==2
    row=observe(3,15,count=1,at=13)
    assert row['baselineOrdinal']==1 and row['additionalAcceptedLines']==5 and row['acceptedThroughLastDelete']==3
    assert observe(3,15)['state']=='repeat-or-older'
    assert observe(4,16,birth='94')['state']=='initial'
    assert observe(4,2**53-1)['state']=='counter-saturated'


def check_sleep_input_receipts():
    common=dict(factSchemaVersion=2,writerPid=7,writerProcessCreation100ns='123',
                writerInstanceId='native:7:123',writerIdentityStatus='pid-and-process-creation-known',
                writerPowerGeneration=9)
    a=dict(common,event='power-broadcast',writerSequence=1,observedTickMs=102,
           details=dict(code=7,generation=9,receiptTickMs=100))
    b=dict(common,event='handheld-input-resume',writerSequence=2,observedTickMs=140,
           details=dict(reason='resume_suspend'))
    def read(*rows,previous=None):
        records={}
        with ZipFile(io.BytesIO(),'w') as z:
            if previous is not None:
                z.writestr('sleep-facts.log.previous',previous)
            z.writestr('sleep-facts.log','\n'.join(map(json.dumps,rows)))
            result=reader['sleep_input_receipts'](z,(7,'123'),records)
        return result,records
    def generation(index,old=False):
        ids=dict(writerPowerGeneration=index)
        if old:
            ids.update(writerPid=8,writerProcessCreation100ns='122',writerInstanceId='native:8:122')
        return (dict(a,**ids,details=dict(a['details'],generation=index)),dict(b,**ids))
    history=[row for i in range(1,301) for row in generation(i,True)]
    for rows in ((*history,a,b),(a,b,*history)):
        limited,saved=read(*rows)
        assert limited['status']=='partial-limit' and limited['truncatedRoles']==['otherWriter']
        assert len(limited['pairs'])==256 and None in saved
        assert [p['powerGeneration'] for p in limited['pairs'] if p['writer']=='exporter']==[9]
        assert min(p['powerGeneration'] for p in limited['pairs'] if p['writer']=='otherWriter')==46
    newest=[row for i in range(1,258) for row in generation(i)]
    limited,saved=read(*newest,*generation(1))
    assert limited['truncatedRoles']==['exporter'] and len(saved)==257
    assert [p['powerGeneration'] for p in limited['pairs']]==list(range(2,258))
    assert read(*newest[:-2])[0]['status']=='scanned'
    result,records=read(a,b)
    assert result['pairs']==[dict(writer='exporter',powerGeneration=9,receiptToJournalMs=40)]
    assert not result['inputReadyProven'] and len(records)==1
    auto=dict(a,details=dict(a['details'],code=18,lifecycle='suspended'))
    pending=dict(b,details=dict(reason='resume-awaiting-classification'))
    tail=dict(a,writerSequence=3,observedTickMs=140,details=dict(a['details'],lifecycle='resuming'))
    classic=dict(common,event='sleep-classic-completion-evidence',writerSequence=1,observedTickMs=90,
                 details=dict(eventId=107,sleepMode='S3',callbackGeneration=9,admissionSource='live',
                    mandatoryEvidence=True,userWakeProven=False,powerActionAuthorized=False,
                    originalFileTime100ns='134427286938783152'))
    broadcast=dict(a,writerSequence=2,details=dict(a['details'],receiptFileTime100ns=134428520106323694))
    def adjacent(item):
        return read(broadcast,dict(b,writerSequence=3),previous=json.dumps(item))[0]['pairs'][0].get('adjacentClassicCompletion')
    suspend=dict(a,observedTickMs=50,details=dict(code=4,generation=8,receiptSequence=1,
                 receiptTickMs=49,receiptFileTime100ns=134427286889328914))
    def span(item,**patch):
        wake=dict(broadcast,writerSequence=3,details=dict(broadcast['details'],receiptSequence=5))
        wake['details'].update(patch)
        prefix='\n'.join(map(json.dumps,[item,dict(classic,writerSequence=2)]))
        pair=read(wake,dict(b,writerSequence=4),previous=prefix)[0]['pairs'][0]
        return pair['adjacentClassicCompletion'].get('priorSuspendBroadcast')
    assert span(suspend)['originalMinusSuspend100ns']==49454238
    assert span(suspend)['receiptGapTickMs']==51
    assert span(suspend)['wallMinusTickGap100ns']==1233216994780-510000
    assert not span(dict(suspend,writerPowerGeneration=8))
    assert not span(dict(suspend,writerSequence=2))
    assert not span(suspend,receiptSequence=1)
    assert not span(suspend,receiptSequence=True)
    assert not span(dict(suspend,writerInstanceId='native:7:124'))
    observed=adjacent(classic)
    assert observed['broadcastReceiptMinusOriginal100ns']==1233167540542 and observed['broadcastJournalMinusCallbackJournalMs']==12
    assert 'preAdmissionMinusOriginal100ns' not in observed
    for patch in (dict(writerSequence=2),dict(writerPid=8),dict(observedTickMs=103),dict(writerPowerGeneration=10)):
        assert not adjacent(dict(classic,**patch))
    for patch in (dict(callbackGeneration=True),dict(userWakeProven=True),dict(powerActionAuthorized=True),
                  dict(originalFileTime100ns='0123'),dict(eventId=107.0)):
        assert not adjacent(dict(classic,details=dict(classic['details'],**patch)))
    first=dict(auto,details=dict(auto['details'],receiptSequence=5))
    second=dict(tail,details=dict(tail['details'],receiptSequence=6))
    gate=dict(common,event='shared-ready-gate-committed',writerSequence=4,observedTickMs=180,
              details=dict(notificationSequence=6,readyTicket=1,mandatoryEvidence=True,fanOnly=False,
                           readyReceiptOrigin='interactive-resume',generation=9))
    def joined(*gates):
        return read(second,*gates,previous='\n'.join(map(json.dumps,[first,pending])))[0]['pairs'][0]
    assert joined(gate)['sharedReady']==dict(origin='interactive-resume',journalOffsetMs=40)
    def changed(**fields):
        return dict(gate,details=dict(gate['details'],**fields))
    assert joined(changed(readyCommitTickV1=170))['sharedReady']['commitOffsetMs']==30
    for item in (changed(generation=8),changed(notificationSequence=5),changed(fanOnly=True),
                 changed(readyCommitTickV1=181),changed(readyCommitTickV1=139),changed(readyTicket=True),
                 dict(gate,writerSequence=3),dict(gate,details=None)):
        assert joined(item)['sharedReadyUnverified']
    assert joined(gate,gate)['sharedReadyUnverified']
    assert 'sharedReady' not in joined(dict(gate,writerInstanceId='native:7:124'))
    commit=changed(suspendSerial=1)
    arm=dict(common,event='static-wake-delay-armed',writerSequence=5,observedTickMs=200,
             details=dict(generation=9,delayMs=60000,mandatoryEvidence=True,periodic=False,suspendSerial=1,
                          trigger='confirmed-wake-or-enable'))
    start=dict(common,event='static-wake-scan-start',writerSequence=6,observedTickMs=60200,
               details=dict(generation=9,mandatoryEvidence=True,delayMs=60000,trigger='delayed-boot-or-confirmed-wake'))
    end=dict(common,event='static-wake-scan-result',writerSequence=7,observedTickMs=60300,
             details=dict(generation=9,ok=True,wakeListMatched=0,status=dict(enabled=True,devices=0,failed=False,
               diagnosticSourceReady=False,lastError='private'),operationEvidence=dict(action='scan',
               mandatoryEvidence=True,diagnosticOnly=True)))
    def scan(*rows):
        return joined(commit,*rows)['staticWakeScan']
    assert scan(arm)['state']=='armed'
    assert scan(arm,start)['state']=='started'
    assert scan(arm,start,end)==dict(state='result',armAfterReadyJournalMs=20,delayMs=60000,
        startAfterArmMs=60000,resultAfterStartMs=100,reportedOk=True,wakeListMatched=0,enabled=True,
        devices=0,diagnosticSourceReady=False)
    pace=dict(minimumGapMs=16,admittedReads=5,requestedWaitMs=54,
        scope='discovery-collection-and-between-observations-only;snapshot-loads-unpaced;not-CPU-time;strict-readback-and-restore-unpaced',
        phases=dict(discovery=dict(admittedReads=2,requestedWaitMs=20),
                    betweenObservations=dict(admittedReads=3,requestedWaitMs=34)))
    def paced(p):
        e=dict(end['details']['operationEvidence'],elapsedMs=96,
               elapsedScope='operation-uptime;may-include-suspension;not-CPU-time',collectionReadPacing=p)
        return scan(arm,start,dict(end,details=dict(end['details'],operationEvidence=e)))
    projected=paced(dict(pace,private='not-exported'))
    assert projected['operationUptimeMs']==96 and projected['resultAfterStartMs']==100
    assert projected['collectionPacing']=={k:v for k,v in pace.items() if k!='scope'}
    for patch in (dict(scope='other'),dict(minimumGapMs=False),dict(admittedReads=4),
                  dict(requestedWaitMs=55),dict(phases={}),dict(phases=dict(pace['phases'],extra={})),
                  dict(phases=dict(pace['phases'],discovery=dict(admittedReads=True,requestedWaitMs=20)))):
        assert paced(dict(pace,**patch))['collectionPacing']=='unverified'
    for broken in ((arm,arm),(arm,end),(arm,start,end,end),(arm,dict(start,writerSequence=5)),
                   (arm,dict(start,event='static-wake-delay-canceled'),start,end),
                   (dict(arm,details=dict(arm['details'],suspendSerial=True)),start,end),
                   (arm,dict(start,details=dict(start['details'],trigger='manual')),end),
                   (arm,start,dict(end,observedTickMs=100))):
        assert scan(*broken)=={'state':'unverified'}
    automatic,keys=read(auto,pending,tail)
    assert automatic['pairs'][0]['awaitingClassificationAtInput'] and len(keys)==1
    assert read(auto,pending)[1]==keys
    older='\n'.join(map(json.dumps,[auto,pending]))
    split,rotated=read(tail,previous=older)
    assert split['journalMembers']==2 and rotated==keys
    assert read(pending,tail,previous=json.dumps(auto))[1]==keys
    assert not read(auto,pending,tail,previous=older)[1]
    assert not read(pending,tail,previous=json.dumps(auto)[:-1])[1]
    assert not read(dict(pending,writerPowerGeneration=10),tail,previous=json.dumps(auto))[1]
    assert read(a,b,dict(tail,details=dict(tail['details'],code=18)))[1]==records
    for rows in ((auto,b),(a,pending),(auto,pending,tail,tail),(auto,pending,dict(tail,writerSequence=2)),
                 (auto,pending,dict(tail,details=dict(tail['details'],generation=10)))):
        assert not read(*rows)[1]
    pair=dict(sameGenerationHwinfo='notObserved')
    joins={(7,'123',9):pair}
    row=dict(event='hwinfo-management-complete',owner='ymcc-native',requestOrigin='automatic-recovery',
             pid=7,writerProcessCreation100ns='123',powerGeneration=9,recoveryPowerGeneration=9,
             recoveryAttemptId=1,recoveryDemandGeneration=2,ok=True,configurationConfirmed=True,
             dataReady=True,code=0)
    pair['inputJournalTickMs']=140
    observe=reader['join_sleep_producer']
    sample=dict(writerPid=7,writerProcessCreation100ns='123',producer=dict(readable=True,healthy=True),
                cpuPolicyWindow=dict(generation=9,recordTick=180))
    for change in (dict(writerPid=8),dict(writerProcessCreation100ns='124'),
                   dict(cpuPolicyWindow=dict(generation=9,recordTick=139)),
                   dict(cpuPolicyWindow=dict(generation=10,recordTick=180)),
                   dict(producer=dict(readable=False,healthy=True)),dict(producer=dict(readable=True,healthy=1))):
        observe(dict(sample,**change),joins)
    assert 'producerJournalOffsetsMs' not in pair
    for tick in (180,150,180):
        observe(dict(sample,cpuPolicyWindow=dict(generation=9,recordTick=tick)),joins)
    assert pair['producerJournalOffsetsMs']=={'healthy':dict(first=10,last=40)}
    assert pair['sameGenerationHwinfo']=='notObserved'
    def poll_span(rows):
        polls={}
        pair.pop('observedHealthyPollAdvance',None)
        for tick,period,poll in rows:
            observe(dict(sample,cpuPolicyWindow=dict(generation=9,recordTick=tick),
                         producer=dict(readable=True,healthy=True,periodKnown=True,periodMs=period,
                                       pollTimeSeconds=poll)),joins,polls)
        reader['finish_sleep_polls'](joins,polls)
        assert len(next(iter(polls.values())))<=16
        return pair.get('observedHealthyPollAdvance')
    a1,b1=(150,3000,10),(3270,3000,13)
    assert poll_span([b1,a1,a1,b1])==dict(periodMs=3000,firstOffsetMs=10,nextOffsetMs=3130,
                                          pollDeltaSeconds=3,recordGapMs=3120)
    for middle in ((160,3000,9),(160,2000,11),(160,3000,False),(3270,3000,10)):
        assert poll_span([a1,middle,b1]) is None
    assert poll_span([b1]+[(i,3000,10) for i in range(150,170)]) is None
    # A rotated first healthy row is not a measured recovery duration.
    coverage={(7,'123',i):dict(inputJournalTickMs=t) for i,t in enumerate((100,140,150,180,200))}
    coverage[(7,'124',1)]=dict(inputJournalTickMs=150)
    bounds={k[:2]:None for k in coverage}
    for tick in (180,140,180):
        observe(dict(sample,cpuPolicyWindow=dict(generation=99,recordTick=tick)),coverage,None,bounds)
    observe(dict(sample,writerPid=8,cpuPolicyWindow=dict(generation=99,recordTick=50)),coverage,None,bounds)
    reader['finish_sleep_coverage'](coverage,bounds)
    assert coverage[(7,'123',0)]['monitorUnobservedPrefixMs']==40
    assert [x['monitorJournalCoverage'] for x in coverage.values()]==[
        'resumeBeforeFirstRetainedTick',*(['withinWriterExtremaOnly']*3),
        'resumeAfterLastRetainedTick','noWriterTicks']
    assert len(bounds)==2
    def health_window(rows):
        polls={}
        pair.pop('firstHealthyWindow',None)
        for tick,accepted,readable,healthy in rows:
            observe(dict(sample,cpuPolicyWindow=dict(generation=9,recordTick=tick),
                         producer=dict(readable=readable,healthy=healthy),
                         diagnosticCounters=dict(accepted=accepted)),joins,polls)
        reader['finish_sleep_polls'](joins,polls)
        return pair.get('firstHealthyWindow')
    bad=(150,1,False,False)
    stale=(170,2,True,False)
    good=(200,3,True,True)
    assert health_window([good,bad,stale,bad])==dict(firstRecordOffsetMs=10,firstHealthyOffsetMs=60,
        unreadableRows=1,unhealthyRows=1,largestRecordGapMs=30,acceptedCounterSequential=True)
    assert health_window([bad,good])['acceptedCounterSequential'] is False
    assert health_window([bad,(200,True,True,True)])['acceptedCounterSequential'] is None
    assert health_window([bad,good,(150,1,True,True)]) is None
    assert health_window([bad,stale]) is None
    request=dict(row,event='game-overlay-surface',phase='renderer-requested',session=9,
                 requestedTick=150,hresult=0,screenVisibleVerified=False)
    reply=dict(request,phase='renderer-replied',currentSession=True,parse='parsed')
    def callbacks(*rows):
        sessions={}
        for item in rows:
            reader['observe_resume_renderer'](item,joins,sessions)
        return list(sessions.values())
    dom=dict(app=True,body=True,readyState='complete',visibility='visible',
             appBounds=dict(height=672,width=910),appStyle=dict(display='block',visibility='visible',opacity='1'))
    def detail(*items):
        sessions,details={},{}
        for item in (request,*items):
            reader['observe_resume_renderer'](item,joins,sessions,details)
        return list(details.values())
    valid=dict(reply,renderer=dom,replyTick=150)
    layer=dict(attributesRead=True,alpha=255,flags=2)
    display=dict(pid=7,hwnd=99,valid=True,visibleFlag=True,iconic=False,boundsRead=True,
                 exStyle=0x80000,layered=layer,bounds=[-500,0,0,672],
                 positiveArea=True,intersectsMonitor=True,cloakHresult=0,cloaked=0)
    panel={'pid':7,'class':'YMCC_OverlayMonitorPanelInput','hwnd':100,'overlap':[-500,0,0,672]}
    order=dict(displayFound=True,captureFailed=False,truncated=False,visited=9,above=[panel])
    presentation=dict(overlay=dict(session=9,power=9,target=45),display=display,overlayActive=True,zOrder=order)
    shown=dict(request,phase='presented',hwnd=98,target=45,presentation=presentation,
               displayReceiverSeparated=True,controllerReady=True,panelReady=True,panelRetired=False)
    def surface(*items):
        sessions,surfaces={},{}
        for item in items:
            reader['observe_resume_renderer'](item,joins,sessions,surfaces=surfaces)
        return surfaces.get((7,'123',9,9,150))
    for phase in ('hidden','surface-return','begin-rejected','preparing','presented'):
        assert not surface(shown,dict(row,event='game-overlay-surface',phase=phase),request)
    assert surface(shown,request,valid)==('windowFlagsConsistent','inputPanelOnlyRecorded','fullConstantAlpha','unknown','incomplete')
    returned=dict(shown,phase='surface-return',originalParentRestored=True,hresult=0)
    hidden=dict(shown,phase='hidden',independentSurface=True,carrierVisible=False)
    def closing(*rows):
        sessions,surfaces={},{}
        for item in (shown,request,valid,*rows):
            reader['observe_resume_renderer'](item,joins,sessions,surfaces=surfaces)
        return surfaces[(7,'123',9,9)]
    assert closing(returned,hidden,dict(shown,phase='hide-request'))=='parentRestored+carrierHidden'
    assert closing(hidden,returned)==closing(returned,returned)=='conflicting'
    assert closing(dict(returned,hresult=False))==closing(dict(returned,hresult=-1))=='conflicting'
    assert closing(dict(returned,hresult=-1,originalParentRestored=False),hidden)=='parentRestoreFailed+carrierHidden'
    assert closing(dict(shown,phase='display-child-restore-incomplete'),returned,hidden)=='treeIncomplete+parentRestored+carrierHidden'
    assert closing(dict(shown,phase='surface-return-exception'),hidden)=='returnException+carrierHidden'
    assert closing(dict(hidden,carrierVisible=True))=='notObserved+carrierVisible'
    assert closing(dict(returned,writerProcessCreation100ns='124'),dict(hidden,powerGeneration=10),
                   dict(hidden,presentation=dict(overlay=dict(power=9,session=10))))=='notObserved'
    assert closing(dict(request,requestedTick=151))=='notObserved'
    compact=dict(presentation,display=dict(display,frameHresult=0),main={},foreground={},
                 frameBoundsCopiesV1=2,observationLimitsV1=63)
    def frame_hint(**changes):
        return surface(dict(shown,presentation=dict(compact,**changes)),request,valid)[3:]
    assert frame_hint()==('sameCompact','explicitlyUnverified')
    assert frame_hint(frameBoundsCopiesV1=3)==('markerConflict','explicitlyUnverified')
    assert frame_hint(observationLimitsV1=True)==('sameCompact','markerConflict')
    assert frame_hint(screenVisibleVerified=False)==('sameCompact','markerConflict')
    assert frame_hint(observationLimitsV1=61,screenVisibleVerified=True)==('sameCompact','unexpectedClaim')
    assert frame_hint(observationLimitsV1=31)==('sameCompact','incomplete')
    assert frame_hint(display=dict(display,frameHresult=0,frameBounds=display['bounds']))[0]=='markerConflict'
    for hr,rect,expected in [(0,display['bounds'],'sameExplicit'),(0,[-480,0,0,672],'different'),
                             (-1,None,'readFailed'),(0,[1,0,1,20],'nonpositive'),(0,[True,0,1,20],'unknown')]:
        explicit=dict(presentation,display=dict(display,frameHresult=hr,frameBounds=rect))
        assert surface(dict(shown,presentation=explicit),request)[3]==expected
    assert 'frameBounds' not in compact['display'] and 'screenVisibleVerified' not in compact
    for patch,expected in [(dict(alpha=0),'zeroConstantAlpha'),(dict(alpha=128),'partialConstantAlpha'),
                           (dict(flags=1,alpha=0),'colorKeyOnly'),(dict(flags=3),'fullAlphaWithColorKey'),
                           (dict(flags=True),'unknown'),(dict(flags=4),'unknown'),(dict(alpha=256),'unknown'),
                           (dict(alpha=False),'unknown'),(dict(attributesRead=False),'unknown')]:
        p=dict(presentation,display=dict(display,layered=dict(layer,**patch)))
        assert surface(dict(shown,presentation=p),request)[2]==expected
    assert not surface(request,shown,valid) and not surface(shown,request,request)
    for patch in (dict(session=10),dict(power=8),dict(power=True)):
        assert not surface(dict(shown,presentation=dict(presentation,overlay=dict(presentation['overlay'],**patch))),request)
    for field,change,expected in [('display',dict(cloaked=1),'cloaked'),
             ('display',dict(bounds=[0,0,0,672]),'boundsConflict'),
             ('display',dict(bounds=[False,0,100,672]),'boundsUnknown'),
             ('display',dict(intersectsMonitor=False),'windowOrPanelFlagMismatch'),
             ('display',dict(cloakHresult=False),'cloakUnknown'),('display',dict(pid=8),'unknown'),
             ('zOrder',dict(above=[panel,dict(panel,pid=8,hwnd=101)]),'externalCandidate'),
             ('zOrder',dict(visited=1),'unknown'),('zOrder',dict(visited=129),'unknown'),
             ('zOrder',dict(above=[panel,panel]),'unknown'),
             ('zOrder',dict(above=[dict(panel,hwnd=99)]),'unknown'),
             ('zOrder',dict(above=[dict(panel,hwnd=True)]),'unknown'),
             ('zOrder',dict(above=[dict(panel,overlap=[-500,0,1,672])]),'unknown'),
             ('zOrder',dict(above=[dict(panel,overlap=[-500,0,-500,672])]),'unknown'),
             ('zOrder',dict(above=[dict(panel,overlap=[-500,0,False,672])]),'unknown'),
             ('zOrder',dict(above=[dict(panel,overlap=[-100,1,-50,40])]),'inputPanelOnlyRecorded'),
             ('zOrder',dict(above=[dict(panel,hwnd=100+i) for i in range(8)]),'candidateLimitReached'),
             ('zOrder',dict(above=[dict(panel,hwnd=100+i,pid=8) for i in range(8)]),'externalCandidate'),
             ('zOrder',dict(above=[]),'noneRecorded'),('zOrder',dict(captureFailed=True),'unknown')]:
        p=dict(presentation,**{field:dict(presentation[field],**change)})
        assert surface(dict(shown,presentation=p),request)[int(field=='zOrder')]==expected
    unknown_view=('unknown',)*3
    assert detail(valid)==[(0,'visibleStylePositiveBounds',unknown_view)]
    view=dict(dom,width=500,height=672,children=1,hasFocus=False)
    def viewport(rect,**changes):
        return detail(dict(valid,renderer=dict(view,appBounds=rect,**changes)))[0][2]
    box=dict(x=0,y=0,width=500,height=672)
    assert viewport(box)==('inside','nonempty','notFocused')
    assert viewport(box,hasFocus=True,children=0)==('inside','empty','focused')
    assert viewport(box,hasFocus=0,children=True,width=False)==unknown_view
    for patch,expected in [({'x':500},'outside'),({'y':-672},'outside'),({'x':-499.5},'partial'),
                            ({'y':0.25},'partial'),({'height':0},'zeroArea'),({'width':-1},'unknown'),
                            ({'x':True},'unknown'),({'x':float('nan')},'unknown')]:
        assert viewport(dict(box,**patch))[0]==expected
    assert viewport(box,height=0)[0]=='zeroArea'
    assert not detail(valid,valid) and not detail(dict(valid,replyTick=149))
    for override in (dict(visibility='hidden'),dict(appBounds=dict(height=True,width=910)),
                     dict(appStyle=dict(dom['appStyle'],opacity='0'))):
        assert detail(dict(valid,renderer=dict(dom,**override)))==[(0,'other',unknown_view)]
    def outcome(stage,**changes):
        stages={}
        for index,name in enumerate(('entry-pass','exec-run','nav-start','nav-done')):
            msg=dict(epoch=4,admissionEpoch=4,qSeq=20+index,t=100+index//3,
                     to='/sleep',route='/sleep',initialFocusApplied=True)
            msg['from']='/power'
            if stage==name:
                msg.update(changes)
            stages[name]=reader['page_stage_evidence'](msg)
        return reader['page_outcome'](stages)
    assert outcome(None)=='routeAndFocusReported'
    assert outcome('exec-run',admissionEpoch=5)=='epochMismatch'
    assert outcome('nav-start',qSeq=21)=='orderMismatch'
    assert outcome('nav-done',t=99)=='orderMismatch'
    assert outcome('nav-done',route='/power')=='routeMismatchOrUnchanged'
    assert outcome('nav-done',initialFocusApplied=1)=='routeReportedFocusUnconfirmed'
    assert outcome('entry-pass',epoch=True)=='missingOrdering'
    assert outcome('nav-start',to='/'*513)=='missingRoute'
    for bad in ('/\ud800','/\udfff','/sleep\x00','/sleep\n','/\x7f'):
        assert outcome('nav-done',route=bad)=='missingRoute'
    assert reader['page_stage_evidence']({'route':'/监控🎮'})[6] is not None
    assert outcome('nav-done',initialFocusApplied=False)=='routeReportedFocusNotApplied'
    def following(seq=103,session='7:1234',epoch=37,q=184,t=5052494,origin='rtss'):
        first=dict(outcome='routeReportedFocusNotApplied')
        first['nav-done']=(37,183,5052353,None,None,None,'rtss',False)
        after={'outcome':'routeAndFocusReported','entry-pass':(epoch,q,t),
               'nav-start':(None,None,None,None,origin),'nav-done':(None,)*7+(True,)}
        groups={9:{}}
        reader['adjacent_page_focus']({(9,'7:1234',102):first,(9,session,seq):after},groups)
        return groups[9]
    assert following()['nextPageEntryGapMs']==dict(minimum=141,maximum=141)
    for delta in (dict(seq=104),dict(session='7:1235'),dict(epoch=38),dict(q=185),dict(t=5052352),dict(origin='other')):
        assert following(**delta)['focusNotAppliedFollowup']=={'noVerifiedAdjacentAction':1}
    timings={}
    def trace_window(start,done,focused):
        stages={'entry-pass':(38,159,653684,38),'exec-run':(38,160,653684,38),
                'nav-start':(38,161,start,None,'a','b'),
                'nav-done':(38,162,done,None,'a','b','b',focused)}
        stages['outcome']=reader['page_outcome'](stages)
        reader['page_trace_timing'](stages,timings)
    trace_window(653685,653786,False)
    trace_window(653685,653684,False)
    trace_window(653685,653877,True)
    trace_window(653686,653694,True)
    spans=timings['pageTraceTimingMs']
    missing=spans['routeReportedFocusNotApplied']
    assert missing['count']==1 and missing['entryToExecution']==dict(minimum=0,maximum=0)
    assert missing['executionToNavigation']==dict(minimum=1,maximum=1)
    assert missing['navigationToDone']==dict(minimum=101,maximum=101)
    assert missing['entryToDone']==dict(minimum=102,maximum=102)
    assert spans['routeAndFocusReported']['entryToDone']==dict(minimum=10,maximum=193)
    assert len(spans)==2
    assert timings['pageTransitionOutcomes']=={'other>other':{'routeAndFocusReported':2,'routeReportedFocusNotApplied':1}}
    def transition(origin,target,focused):
        digest=reader['evidence_text_digest']
        source,goal=digest(origin),digest(target)
        stages={'entry-pass':(38,159,653684,38),'exec-run':(38,160,653684,38),
                'nav-start':(38,161,653685,None,source,goal),
                'nav-done':(38,162,653786,None,source,goal,goal,focused)}
        stages['outcome']=reader['page_outcome'](stages)
        reader['page_trace_timing'](stages,timings)
    transition('/schedule','/fan',False)
    transition('/schedule','/fan',True)
    transition('/fan','/schedule',None)
    transition('/fan','/rtss?private=123',False)
    transition('/fan','/fan',False)
    edges=timings['pageTransitionOutcomes']
    assert edges['schedule>fan']=={'routeAndFocusReported':1,'routeReportedFocusNotApplied':1}
    assert edges['fan>schedule']=={'routeReportedFocusUnconfirmed':1}
    assert edges['fan>other']=={'routeReportedFocusNotApplied':1}
    assert 'fan>fan' not in edges and 'private' not in repr(timings)
    assert timings['pageFocusNotAppliedReasons']=={'unknown':3}
    for reason in ('arrival-invalid','focus-changed','focus-not-established',None,{},'raw/untrusted'):
        msg=dict(initialFocusApplied=False,initialFocusReason=reason)
        assert reader['page_stage_evidence'](msg)[8]==(reason if reason and reason!='raw/untrusted' else 'unknown')
        assert reader['page_stage_evidence'](dict(msg,initialFocusApplied=True))[8] is None
    def crowded_navigation(reverse):
        pair,old,records={},{},{}
        def emission(gen,seq):
            return json.dumps(dict(pid=7,writerProcessCreation100ns='123',powerGeneration=gen,
                event='gamepad-ui-input-emitted',target='yemancc',action='page-next',uiActionLinkV3=['1234',seq]))
        def callback(seq):
            msg=dict(testMode=False,stage='nav-rejected',action='page-next',
                     uiActionLink=dict(schema=1,session='7:1234',sequence=seq))
            return json.dumps(dict(writerPid=7,writerProcessCreation100ns='123',powerGeneration=10,
                event='frontend-trace',where='gamepad-admission',messageTruncated=False,message=json.dumps(msg)))
        native=[emission(9,i) for i in range(1,601)]+[emission(10,1)]
        if reverse:
            native.reverse()
        with ZipFile(io.BytesIO(),'w') as archive:
            # Archive order is deliberately opposite the required read order.
            archive.writestr('frontend-trace.log','\n'.join(callback(i) for i in range(1,701)))
            archive.writestr('native-detail.log','\n'.join(native))
            reader['resume_navigation'](archive,(7,'123'),{(7,'123',9):old,(7,'123',10):pair},records)
        assert old['navigationEvidenceIncomplete'] and old['sameGenerationPageActions']=={'partial':511}
        assert pair['sameGenerationPageActions']=={'routerRejected':1} and 'navigationEvidenceIncomplete' not in pair
        assert None in records and len(records)==513
        assert min(key[-1] for key in records if key and key[2]==9)==90
        return records
    assert crowded_navigation(False)==crowded_navigation(True)
    def damaged_navigation(reverse,foreign=False):
        pairs={g:{} for g in (9,10)}
        records={}
        native=[]
        rows=[]
        for g in pairs:
            native.append(json.dumps(dict(pid=7,writerProcessCreation100ns='123',powerGeneration=g,
                event='gamepad-ui-input-emitted',target='yemancc',action='page-next',uiActionLinkV3=['1234',g])))
            msg=dict(testMode=False,stage='nav-rejected',action='page-next',
                     uiActionLink=dict(schema=1,session='7:1234',sequence=g))
            row=dict(writerPid=7,writerProcessCreation100ns='123',powerGeneration=g,
                     event='frontend-trace',where='gamepad-admission',messageTruncated=False,message=json.dumps(msg))
            rows.append(json.dumps(row))
            if g==9:
                for broken in ('{"uiActionLink":', '{"uiActionLink":1,"uiActionLink":2}'):
                    rows.append(json.dumps(dict(row,message=broken,writerPid=8 if foreign else 7)))
        with ZipFile(io.BytesIO(),'w') as archive:
            archive.writestr('native-detail.log','\n'.join(native))
            archive.writestr('frontend-trace.log','\n'.join(reversed(rows) if reverse else rows))
            reader['resume_navigation'](archive,(7,'123'),{(7,'123',g):p for g,p in pairs.items()},records)
        assert pairs[10]['sameGenerationPageActions']=={'routerRejected':1}
        assert 'navigationEvidenceIncomplete' not in pairs[10]
        if foreign:
            assert pairs[9]==pairs[10] and None not in records
        else:
            assert pairs[9]=={'navigationEvidenceIncomplete':True,'invalidNavigationMessages':2}
            assert set(records)=={None,(7,'123',10,'7:1234',10)}
        return records
    assert damaged_navigation(False)==damaged_navigation(True)
    def physical_navigation(*,escaped=False,duplicate=False,fused=False,note=False,unrelated=False,witnesses=None):
        state,records={},{}
        emitted=dict(pid=7,writerProcessCreation100ns='123',powerGeneration=9,event='gamepad-ui-input-emitted',
                     target='yemancc',action='page-prev',uiActionLinkV3=['1234',2])
        def encode(row,alias=False):
            text=json.dumps(row,ensure_ascii=False)
            return text.replace('uiActionLink',r'ui\u0041ctionLink') if alias else text
        if note:
            emitted['note']='private\u2028row\x85value'
        rows=[]
        if unrelated:
            rows.append(encode(dict(writerPid=7,writerProcessCreation100ns='123',powerGeneration=9,
                event='frontend-trace',where='gamepad-admission',messageTruncated=False,message=r'other \u0021')))
        for stage in ['entry-pass','exec-run','nav-start','nav-done']+(['nav-rejected'] if duplicate else []):
            msg=dict(stage=stage,action='page-prev',testMode=False,
                     uiActionLink=dict(schema=1,session='7:1234',sequence=2))
            if note:
                msg['note']='private\u2029row'
            data=dict(writerPid=7,writerProcessCreation100ns='123',powerGeneration=9,event='frontend-trace',
                      where='gamepad-admission',messageTruncated=False,
                      message=encode(msg,escaped or stage=='nav-rejected'))
            rows.append(encode(data))
        with ZipFile(io.BytesIO(),'w') as archive:
            archive.writestr('native-detail.log','\ufeff'+encode(emitted,escaped)+'\r\n')
            archive.writestr('frontend-trace.log',('\u2028' if fused else '\r\n').join(rows)+'\r\n')
            reader['resume_navigation'](archive,(7,'123'),{(7,'123',9):state},records,witnesses=witnesses)
            if witnesses:
                assert 'private' not in json.dumps(witnesses)
                for sample in witnesses['examples']:
                    for refs in sample['stages'].values():
                        for loc in refs:
                            data=archive.read(loc['member'])
                            raw=data[loc['byteOffset']:loc['byteOffset']+loc['byteLength']]
                            assert raw==data.split(b'\n')[loc['line']-1]+b'\n'
                            assert hashlib.sha256(raw).hexdigest()==loc['rawLineSha256']
        assert 'private' not in str(records)+str(state)
        return state,records
    for options in ({'unrelated':True},{'note':True},{'escaped':True},{'note':True,'escaped':True}):
        found,proof=physical_navigation(**options)
        assert found.get('sameGenerationPageActions')=={'allStagesObserved':1},found
        assert proof==physical_navigation()[1]
    assert physical_navigation(duplicate=True)[0]['sameGenerationPageActions']=={'conflicting':1}
    witnesses={}
    assert physical_navigation(witnesses=witnesses,note=True,escaped=True)==physical_navigation()
    witness,=witnesses['examples']
    assert witness['action']=='page-prev' and witness['outcome']=='missingOrdering'
    assert set(witness['stages'])=={'emitted','entry-pass','exec-run','nav-start','nav-done'}
    witnesses={}
    physical_navigation(witnesses=witnesses,duplicate=True)
    conflict,=witnesses['examples']
    assert conflict['outcome']=='conflicting' and 'nav-rejected' in conflict['stages']
    assert 'nav-done' in conflict['stages']
    def witness_budget():
        native,frontend=[],[r'{"note":"\u0020"']
        for action in ('page-prev','page-next'):
            for stage,gate in [('entry-drop','engine-not-ready'),('entry-drop','power-scope-changed'),
                    ('exec-drop','engine-gone-at-exec'),('exec-drop','power-scope-changed'),
                    ('exec-drop','input-owner-changed'),('exec-dedup',None),('nav-fail',None),
                    ('nav-rejected',None),('nav-not-started',None),('entry-pass',None)]:
                seq=len(native)+1
                native.append(json.dumps(dict(pid=7,writerProcessCreation100ns='123',powerGeneration=9,
                    event='gamepad-ui-input-emitted',target='yemancc',action=action,uiActionLinkV3=['1234',seq])))
                msg=dict(stage=stage,entryGate=gate,action=action,testMode=False,
                         uiActionLink=dict(schema=1,session='7:1234',sequence=seq))
                frontend.append(json.dumps(dict(writerPid=7,writerProcessCreation100ns='123',powerGeneration=9,
                    event='frontend-trace',where='gamepad-admission',messageTruncated=False,message=json.dumps(msg))))
        def replay_rows(rows):
            state,examples={},{}
            with ZipFile(io.BytesIO(),'w') as z:
                z.writestr('native-detail.log','\n'.join(native))
                z.writestr('frontend-trace.log','\n'.join(rows))
                reader['resume_navigation'](z,(7,'123'),{(7,'123',9):state},witnesses=examples)
            return state,examples
        state,examples=replay_rows(frontend)
        assert sum(state['sameGenerationPageActions'].values())==20
        assert len(examples['examples'])==16 and examples['exampleLimitReached']
        _,examples=replay_rows([frontend[1]]*30)
        assert len(examples['examples'][0]['stages']['entry-drop'])==2
        state,examples=replay_rows([r'{"ui\u0041ctionLink":'])
        assert state['navigationEvidenceIncomplete'] and not examples
    witness_budget()
    broken,partial=physical_navigation(fused=True)
    assert broken['navigationEvidenceIncomplete'] and partial=={None:None}

    damaged_navigation(False,True)
    def navigation(extra=None,terminal='nav-done',renderer=True,page_records=None,terminal_detail=None,foreign_copy=False,**changes):
        emitted=dict(pid=7,writerProcessCreation100ns='123',powerGeneration=9,event='gamepad-ui-input-emitted',
                     target='yemancc',action='page-next',uiActionLinkV3=['1234',2])
        frontend=dict(writerPid=7,writerProcessCreation100ns='123',powerGeneration=9,event='frontend-trace',where='gamepad-admission',
                      messageTruncated=False)
        rows=[]
        stages=[] if terminal=='entry-drop' else ['entry-pass','exec-run']
        if terminal in ('exec-drop','exec-dedup'):
            stages=['entry-pass']
        if terminal.startswith('nav-') and terminal!='nav-not-started':
            stages.append('nav-start')
        for stage in stages+[terminal]+([extra] if extra else []):
            msg=dict(stage=stage,action='page-next',testMode=False,
                     uiActionLink=dict(schema=1,session='7:1234',sequence=2))
            if stage==terminal and terminal_detail:
                msg.update(terminal_detail)
            item=dict(frontend,message=json.dumps(msg))
            if stage=='nav-done':
                if foreign_copy:
                    rows.append(json.dumps(dict(item,where='controller-preview')))
                item.update(changes)
                if item.get('where') is None:
                    item.pop('where',None)
            rows.append(json.dumps(item))
        state={'rendererReceipts':{'requestOnly':1}} if renderer else {}
        with ZipFile(io.BytesIO(),'w') as archive:
            archive.writestr('native-detail.log',json.dumps(emitted))
            archive.writestr('frontend-trace.log','\n'.join(rows))
            reader['resume_navigation'](archive,(7,'123'),{(7,'123',9):state},page_records)
        assert state.get('pageActionsWithoutRendererReceipt',False) is (not renderer)
        return state['sameGenerationPageActions']
    assert navigation()==navigation(renderer=False)=={'allStagesObserved':1}
    for terminal,reason in [('entry-drop','entryDropUnknown'),('exec-drop','executionDropUnknown'),
                            ('exec-dedup','executionDeduplicated')]:
        assert navigation(terminal=terminal,renderer=False)=={reason:1}
        assert navigation(terminal)=={'conflicting':1}
    for gate,reason in [('input-owner-changed','executionOwnerChanged'),
                        ('power-scope-changed','executionPowerChanged'),
                        ('engine-gone-at-exec','executionEngineUnavailable'),
                        ('input-owner-change','executionDropUnknown')]:
        gate_detail=dict(entryGate=gate,epochMatch=True,childOwned=False,loopAllowed=True)
        assert navigation(terminal='exec-drop',terminal_detail=gate_detail)=={reason:1}
    owner=dict(entryGate='input-owner-changed')
    assert navigation(terminal='entry-drop',terminal_detail=owner)=={'entryDropUnknown':1}
    assert navigation(terminal='exec-drop',terminal_detail=dict(owner,execGuard=None))=={'executionGuardInvalid':1}
    assert navigation(terminal='exec-drop',terminal_detail=owner,extra='exec-run')=={'conflicting':1}
    assert navigation(terminal='exec-drop',terminal_detail=owner,renderer=False)=={'executionOwnerChanged':1}
    def drop(*values):
        guard=dict(zip(('overlaySessionMatch','epochMatch','loopAllowed','childOwned'),values),
                   schema=1,scope='original-short-circuit-at-execution;null=not-evaluated')
        return reader['page_drop_reason'](dict(stage='exec-drop',execGuard=guard,epochMatch=True,childOwned=False))
    assert drop(False,None,None,None)=='executionOverlayChanged'
    assert drop(True,False,None,None)=='executionEpochChanged'
    assert drop(True,True,False,None)=='executionLoopDenied'
    assert drop(True,True,True,True)=='executionChildOwned'
    for values in [(True,True,True,False),(False,False,None,None),(1,False,None,None),(True,False,None)]:
        assert drop(*values)=='executionGuardInvalid'
    assert navigation(terminal='nav-not-started',renderer=False)=={'notStarted':1}
    assert navigation(terminal='nav-rejected')=={'routerRejected':1}
    assert navigation(terminal='nav-fail',renderer=False)=={'navigationException':1}
    for event in ('nav-rejected','nav-fail'):
        assert navigation(event)==navigation(event,terminal=event)=={'conflicting':1}
    assert navigation('nav-rejected',terminal='nav-fail')=={'conflicting':1}
    assert navigation('nav-not-started')==navigation('nav-start')=={'conflicting':1}
    for change in (dict(writerPid=8),dict(writerProcessCreation100ns='124'),dict(powerGeneration=10),
                   dict(messageTruncated=True),dict(where='controller-preview'),dict(where=None),
                   dict(where='gamepad-admission '),dict(where=['gamepad-admission'])):
        assert navigation(**change)=={'partial':1}
    assert navigation(foreign_copy=True)=={'allStagesObserved':1}
    for bad in ('/\ud800','/\udfff'):
        assert navigation(terminal_detail={'route':bad})=={'allStagesObserved':1}
    overlap=reader['renderer_overlap']
    pages,registry={},{}
    navigation(page_records=pages,messageTruncated=True)
    assert overlap(pages,registry)['firstObserved']=={'partial':1}
    assert overlap(pages,registry)['sameAsFirst']=={'partial':1}
    navigation(page_records=pages)
    assert overlap(pages,registry)['changedSinceFirst']=={'missingOrdering':1}
    assert len(registry)==1 and list(pages)==[(7,'123',9,'7:1234',2)]
    # A duplicate stage has no authoritative last row. Never pin it as the
    # baseline or let it replace an earlier clean receipt on re-export.
    ambiguous,clean,known={},{},{}
    navigation('nav-done',page_records=ambiguous)
    navigation(page_records=clean)
    project=reader['page_overlap']
    rejected=project(ambiguous,known)
    assert rejected['untracked']=={'conflicting':1} and rejected['exportIncomplete'] and not known
    assert project(clean,known)['firstObserved']=={'missingOrdering':1}
    baseline=known.copy()
    assert project(ambiguous,known)==rejected and known==baseline
    assert project(clean,known)['sameAsFirst']=={'missingOrdering':1}
    both={**ambiguous,(7,'123',9,'7:1234',3):next(iter(clean.values()))}
    mixed=project(both,known)
    assert mixed['untracked']=={'conflicting':1} and mixed['firstObserved']=={'missingOrdering':1}
    assert len(known)==2 and mixed['exportIncomplete']
    keys=[(7,'123',9,'7:1234',i) for i in range(20)]
    samples={k:dict(action='page-prev',outcome='partial',stages={'emitted':[i]}) for i,k in enumerate(keys)}
    receipts={k:('partial',b'a') for k in keys}
    history={}
    project(dict(list(receipts.items())[:18]),history)
    receipts[keys[17]]=('partial',b'b')
    receipts[keys[19]]=('conflicting',None)
    samples[keys[19]]['outcome']='conflicting'
    output={}
    counts=project(receipts,history,candidates=samples,witnesses=output)
    assert len(history)==19 and counts['exportIncomplete']
    assert {x['replayClass']:x['stages']['emitted'][0] for x in output['examples']}=={
        'sameAsFirst':0,'changedSinceFirst':17,'firstObserved':18,'untracked':19}
    assert len(output['examples'])==4 and '7:1234' not in str(output)
    for i,k in enumerate(keys):
        samples[k]['outcome']=str(i)
        receipts[k]=(str(i),None)
    output={}
    history={}
    project(dict(list(receipts.items())[:18]),history)
    project(receipts,history,candidates=samples,witnesses=output)
    assert output['exampleLimitReached'] and len(output['examples'])==16
    assert [x['outcome'] for x in output['examples'][:2]]==['18','19']
    seen={}
    token=(7,'123',9,1,150)
    first=('requestOnly',None)
    complete=('currentParsedVisibilityUnverified',(46,'visibleStylePositiveBounds'))
    assert overlap({token:first},seen)['firstObserved']=={'requestOnly':1}
    second=overlap({token:complete,(7,'123',9,2,170):complete},seen)
    assert second['changedSinceFirst']==second['firstObserved']=={complete[0]:1}
    assert overlap({token:first},seen)['sameAsFirst']=={'requestOnly':1}
    assert overlap({(7,'124',9,1,150):first},seen)['firstObserved']=={'requestOnly':1}
    full=overlap({(8,'123',9,i,150):first for i in range(1024)},seen)
    assert len(seen)==1024 and full['untracked']=={'requestOnly':3}
    assert overlap({None:None},seen)['exportIncomplete']
    first_receipts,matched={},{}
    def followup(close,writer=(7,'123'),key=token,delay=46,position=(300,3),incomplete=False):
        item=('currentParsedVisibilityUnverified',delay,('windowFlagsConsistent',),close)
        rows={key:item}
        if incomplete:
            rows[None]=None
        return overlap(rows,first_receipts,return_seen=matched,exporter=writer,position=position).get('surfaceReturnFollowup')
    closed='parentRestored+carrierHidden'
    assert not followup('notObserved',position=(150,1))
    assert not followup(closed,key=(7,'124',9,1,150))
    assert not followup(closed,key=(7,'123',10,1,150))
    assert not followup(closed,key=(7,'123',9,1,151))
    assert followup(closed,delay=47)=={'exporter':{'otherEvidenceChanged':1}}
    assert followup('conflicting')=={'exporter':{'otherReturnEvidence':1}}
    for pos in [(150,1),(140,2),(180,1)]:
        assert followup(closed,position=pos)=={'exporter':{'orderUnproven':1}}
    assert followup(closed,incomplete=True)=={'exporter':{'incompleteEvidence':1}}
    assert followup(closed,(8,'124'))=={'otherWriter':{'firstCarriedReturn':1}}
    assert followup(closed)=={'exporter':{'repeatedReturn':1}}
    assert not followup('notObserved') and len(matched)==1
    for seq,label in [(2,'firstMatchingReturn'),(3,'firstMatchingReturnAfterGap')]:
        first_receipts.clear()
        matched.clear()
        assert not followup('notObserved',position=(150,1))
        assert followup(closed,position=(300,seq))=={'exporter':{label:1}}
        assert followup(closed,position=(300,seq))=={'exporter':{'repeatedReturn':1}}
    first_receipts.clear()
    matched.clear()
    assert not followup('notObserved',position=(150,1),incomplete=True)
    assert followup(closed)=={'exporter':{'incompleteEvidence':1}}
    parsed='currentParsedVisibilityUnverified'
    assert callbacks(request,reply)==[parsed]
    invalid=dict(request,phase='renderer-reply-invalid',replyTick=151)
    assert callbacks(request,invalid)==['invalidReply']
    assert callbacks(request,invalid,valid)==callbacks(request,valid,invalid)==['unresolved']
    assert not detail(valid,invalid)
    assert callbacks(invalid)==['unresolved']
    assert callbacks(dict(request,hresult=-2147467259))==['dispatchFailed']
    assert callbacks(dict(request,hresult=-2147467259),valid)==['unresolved']
    for change,status in [(dict(hresult=-1,parse='unavailable'),'callbackFailed'),
                          (dict(currentSession=False),'sessionNoLongerCurrent'),
                          (dict(parse='oversize'),'replyOversize'),
                          (dict(parse='unavailable'),'replyUnavailable'),
                          (dict(replyTick=149),'unresolved'),(dict(replyTick=True),'unresolved'),
                          (dict(hresult=-2**31-1),'unresolved'),(dict(screenVisibleVerified=True),'unresolved')]:
        item=dict(valid,**change)
        assert callbacks(request,item)==[status] and not detail(item)
    assert callbacks(dict(request,screenVisibleVerified=True),valid)==['unresolved']
    fractional=dict(dom,appBounds=dict(height=671.5,width=910.25))
    assert detail(dict(valid,renderer=fractional))==[(0,'visibleStylePositiveBounds',unknown_view)]
    for change in (dict(session=8),dict(requestedTick=149),dict(powerGeneration=8),dict(currentSession=False),
                   dict(writerProcessCreation100ns='124'),dict(parse='error'),dict(hresult=False)):
        assert parsed not in callbacks(request,dict(reply,**change))
    assert callbacks(reply,request)==callbacks(request,reply,reply)==['unresolved']
    assert not callbacks(dict(request,requestedTick=139))
    assert len(callbacks(*(dict(request,session=i+1) for i in range(257))))==256
    assert pair.pop('rendererEvidenceTruncated')
    for reverse in (False,True):
        sessions,details,ranks={},{},[]
        old=(8,'122',9)
        history=dict(inputJournalTickMs=100,writer='otherWriter')
        current=dict(inputJournalTickMs=100,writer='exporter')
        bindings={old:history,(7,'123',9):current}
        def retain(item):
            reader['observe_resume_renderer'](item,bindings,sessions,details,ranks)
        if reverse:
            retain(request)
            retain(valid)
        for i in range(300):
            identity=dict(pid=8,writerProcessCreation100ns='122',session=i+1,requestedTick=200+i)
            retain(dict(request,**identity))
            retain(dict(valid,**identity,replyTick=201+i))
        if not reverse:
            retain(request)
            retain(valid)
        retain(dict(valid,pid=8,writerProcessCreation100ns='122',session=1,requestedTick=200,replyTick=999))
        assert len(sessions)==len(details)==len(ranks)==256
        assert set(sessions)==set(details) and sessions[(7,'123',9,9,150)]==parsed
        assert min(t[4] for t in sessions if t[:3]==old)==245
        assert history['rendererEvidenceTruncated'] and 'rendererEvidenceTruncated' not in current
    def snapshot(*changes):
        state={}
        for change in changes:
            sample=dict(row,event='wake-input-chain-snapshot',generation=9,path='modern-standby-keep-writer',
                        connectedMask=0,admittedMask=0,physicalSourceMask=0,primarySlot=0,
                        physicalSourceLocked=False,neutralGate=False,hostAlive=False,hostActive=False,exitFence=False)
            reader['join_wake_snapshot'](dict(sample,**change),{(7,'123',9):state})
        return state.get('wakeInputSnapshot',{}).get('status')
    assert snapshot({})=='observed'
    assert snapshot(dict(primarySlot=3,admittedMask=8,physicalSourceLocked=True,connectedMask=8))=='observed'
    assert snapshot(dict(admittedMask=1))=='inconsistentAdmission'
    assert snapshot(dict(writerProcessCreation100ns='124')) is None
    assert snapshot({},{})=='multiple'
    for change in (dict(connectedMask=True),dict(generation=10),dict(primarySlot=4),dict(hostActive=1)):
        assert snapshot(change)=='invalid'
    # Old writers arrive first and would otherwise crowd the exporter out.
    stamp=reader['datetime'].fromisoformat('2026-12-28T02:00:00')
    samples=[('snapshot',0,0,stamp)]+[('disconnect' if i%2 else 'wake',i,i,stamp,set(),None)
                                     for i in range(1,257)]
    groups={(8,'124',i):dict(writer='otherWriter',inputJournalTickMs=100+i) for i in range(1,6)}
    groups[(7,'123',1)]=dict(writer='exporter',inputJournalTickMs=1)
    retained={}
    reader['finish_wake_edges'](groups,dict.fromkeys(groups,samples),retained,(7,'123'))
    assert len(retained)==512 and {k[:3] for k in retained}=={(7,'123',1),(8,'124',5),(8,'124',4),(8,'124',3)}
    result=reader['wake_gap_overlap'](retained,{},(7,'123'),groups.values())
    assert result['exporter']['firstObserved']=={'unresolved':128}
    assert not result['exporter']['exportIncomplete'] and result['otherWriter']['exportIncomplete']
    def edge_summary(context=(),before=(),after=(),gap_records=None,extra=0,**change):
        state,edges={(7,'123',9):{}},{}
        base=dict(row,powerLifecycle='ready',time='2026-12-28T02:13:32.690')
        snap=dict(base,event='wake-input-chain-snapshot',generation=9,path='modern-standby-keep-writer',
                  connectedMask=0,admittedMask=0,physicalSourceMask=0,primarySlot=0,
                  physicalSourceLocked=False,neutralGate=False,hostAlive=False,hostActive=False,exitFence=False)
        off=dict(base,event='gamepad-controller-sleep',reason='xinput-disconnect',connectionEdgeSequence=90,
                 controllerReadAttemptV1=65815,time='2026-12-28T02:13:48.484')
        on=dict(base,event='gamepad-controller-wake',connectedMask=1,connectionEdgeSequence=91,
                controllerReadAttemptV1=65856,time='2026-12-28T02:13:48.774')
        pending={}
        for item in (off,snap,*(dict(base,**c) for c in before),off,*(dict(base,**c) for c in context),dict(on,**change),*(dict(base,**c) for c in after)):
            reader['wake_connection_edge'](item,state,edges,pending)
        for i in range(extra):
            item=dict(on if i%2 else off,connectionEdgeSequence=92+i,controllerReadAttemptV1=65857+i,time=on['time'])
            reader['wake_connection_edge'](item,state,edges,pending)
            assert len(edges[(7,'123',9)])<=257
        reader['finish_wake_edges'](state,edges,gap_records)
        return state[(7,'123',9)]['postSnapshotEdges']
    assert edge_summary()['pairedDisconnectWallMs']==dict(count=1,minimum=290,maximum=290)
    assert edge_summary(extra=254)['status']=='observed'
    tail_records={}
    tail=edge_summary(extra=600,gap_records=tail_records)
    assert tail['status']=='partial-tail' and tail['omittedEdgeRows']==346 and tail['replayTruncated']
    assert 'firstWakeWallMs' not in tail and tail['firstRetainedWakeWallMs']==16084
    assert len(tail_records)==128 and min(k[-2] for k in tail_records)==436 and max(k[-1] for k in tail_records)==691
    assert edge_summary(extra=255)['pairedDisconnectWallMs']['count']==127
    for bad in (dict(connectedMask=False),dict(connectionEdgeSequence=93),dict(controllerReadAttemptV1=65815)):
        invalid={}
        assert edge_summary(extra=600,gap_records=invalid,**bad)['status']=='incomplete'
        assert not invalid
    held=dict(event='hidhide.unplugged-unhide-held',connectionEdgeSequence=90)
    refresh=dict(event='native-foreground-isolation',currentPowerGeneration=9,phase='refresh-completed')
    writer=dict(attemptId='7-123-500-1',childPid=99,parentPid=7,reserved=True,settled=False,phase='created-in-exact-job')
    started=dict(refresh,edge=2,refreshTargetIndex=1,refreshTargetCount=2,phase='hide-wait',
                 helperOperation='xusb-game-interface-refresh',helperPending=True,nativeRefreshWriter=writer)
    ended=dict(started,phase='refresh-completed',reason='same-helper-terminal-receipt',helperPending=False,
               helperExitCode=0,nativeRefreshWriter=dict(writer,settled=True,phase='durably-settled'))
    def paired(before,inside):
        return edge_summary(inside,before)['gapJournalCooccurrence']['sameXusbHelperPendingBeforeDisconnect']
    assert paired([started],[ended])==1
    late='sameXusbHelperCompletionAfterWakeWallMs'
    receipt=dict(ended,time='2026-12-28T02:13:48.814')
    still=dict(started,phase='restore-wait',time='2026-12-28T02:13:48.800')
    assert edge_summary([], [started], [still,receipt])[late]==dict(count=1,minimum=40,maximum=40)
    for sequence in ([receipt],[still,ended],[still,dict(receipt,edge=3)],
                     [dict(still,refreshTargetIndex=2),still,receipt]):
        assert late not in edge_summary([], [started],sequence)
    assert late not in edge_summary([ended],[started],[still,receipt])
    gaps,known={},{}
    edge_summary([], [started],gap_records=gaps)
    assert overlap(gaps,known)['firstObserved']=={'unresolved':1}
    edge_summary([], [started],[still,receipt],gap_records=gaps)
    assert overlap(gaps,known)['changedSinceFirst']=={'sameHelperAfterWake':1}
    assert len(known)==1
    fresh={}
    assert overlap(gaps,fresh)['firstObserved']==overlap(gaps,fresh)['sameAsFirst']=={'sameHelperAfterWake':1}
    invalid={}
    edge_summary(gap_records=invalid,connectionEdgeSequence=94)
    assert not invalid
    first=dict(ended,helperOperation='game-interface-refresh',refreshAttemptEdge=2,
               cycleForRestore=False,refreshSeriesActive=True,sourceRoot='fixture-root')
    last=dict(first,helperOperation='xusb-game-interface-refresh',refreshTargetIndex=2,
              nativeRefreshWriter=dict(first['nativeRefreshWriter'],attemptId='7-123-510-2',childPid=100))
    series='twoTargetTerminalsAcrossDisconnect'
    assert edge_summary([last],[first])['gapJournalCooccurrence'][series]==1
    assert not paired([first],[last])
    for root in ('bad\ud800','bad\udfff','bad\x00','bad\n','bad\x7f'):
        result=edge_summary([dict(last,sourceRoot=root)],[dict(first,sourceRoot=root)])
        assert not result['gapJournalCooccurrence'][series]
    assert edge_summary([dict(last,sourceRoot='设备🎮')],[dict(first,sourceRoot='设备🎮')])['gapJournalCooccurrence'][series]==1
    for change in (dict(sourceRoot='other'),dict(refreshAttemptEdge=3),dict(refreshTargetIndex=1),
                   dict(cycleForRestore=True),dict(refreshSeriesActive=False),dict(nativeRefreshWriter=first['nativeRefreshWriter'])):
        assert not edge_summary([dict(last,**change)],[first])['gapJournalCooccurrence'][series]
    assert not edge_summary([last,last],[first])['gapJournalCooccurrence'][series]
    assert not paired([],[started,ended]) and not paired([started],[ended,ended])
    for change in (dict(edge=3),dict(refreshTargetIndex=2),dict(helperExitCode=False),
                   dict(nativeRefreshWriter=dict(ended['nativeRefreshWriter'],childPid=100)),
                   dict(nativeRefreshWriter=dict(ended['nativeRefreshWriter'],attemptId='7-123-500-2'))):
        assert not paired([started],[dict(ended,**change)])
    assert edge_summary([held,held,refresh,refresh])['gapJournalCooccurrence']=={'holdSameEdge':1,'isolation':1,'refreshCompleted':1,'multipleRefreshCompletions':1}
    assert not edge_summary([dict(held,connectionEdgeSequence=89),dict(refresh,currentPowerGeneration=10),
                             dict(held,pid=8),dict(refresh,writerProcessCreation100ns='124')])['gapJournalCooccurrence']
    assert 'gapJournalCooccurrence' not in edge_summary([held],connectionEdgeSequence=92)
    assert edge_summary(writerProcessCreation100ns='124')['wakeRows']==0
    assert edge_summary(connectedMask=False)['status']=='incomplete'
    for change in (dict(connectionEdgeSequence=92),dict(controllerReadAttemptV1=65815),
                   dict(time='2026-12-28T02:13:48.400')):
        assert edge_summary(**change)['status']=='discontinuous'
    wake=reader['join_sleep_wake']
    armed=dict(row,event='input-host-wake-execution',stage='armed',reason='explicit-power-wake',
               producerPowerGeneration=9,observedPowerGeneration=9,role='normal-power-execution',
               wakeSerial=2,requestId=3,armedAt=100,candidateIsFinal=False,startAttempts=0,recreateAttempts=0)
    retired=dict(armed,stage='retired',reason='player-intent-off')
    zero=dict(requestId=0,protectedPlayer=False,hostEpoch=0)
    for override in ({},{'requestId':False},{'requestId':-1},{'hostEpoch':1},{'protectedPlayer':True},
                     {'wakeSerial':0},{'armedAt':0},{'hostEpoch':False}):
        fields=dict(zero,**override)
        target={}
        pending={}
        for item in (armed,retired):
            wake(dict(item,**fields),{(7,'123',9):target},pending)
        assert (target['virtualWake']=='retiredIntentOffZeroRequestNoAttempts') == (not override)
    for change in ({},{'wakeSerial':1},{'armedAt':101},{'requestId':4},{'candidateIsFinal':True},
                   {'startAttempts':1},{'observedPowerGeneration':8},{'writerProcessCreation100ns':'124'}):
        state={}
        pair.pop('virtualWake',None)
        wake(armed,joins,state)
        wake(dict(retired,**change),joins,state)
        assert (pair['virtualWake']=='retiredIntentOffNoAttempts') == (not change)
        wake(retired,joins,state)
        if not change:
            assert pair['virtualWake']=='unresolved'
    wait=dict(row,event='hwinfo-recovery-launch-deferred',reason='post-resume-wait',
              policy='wait-then-decide',waitMs=3000,ageMs=3000)
    wake(wait,joins,{})
    assert 'hwinfoPostResumeWaitObserved' not in pair
    wake(dict(wait,ageMs=312),joins,{})
    assert pair['hwinfoPostResumeWaitObserved'] and pair['sameGenerationHwinfo']=='notObserved'
    start=dict(row,event='hwinfo-recovery-launch',result='queued',reason='shared-memory-unavailable',
               time='2026-12-27T21:33:36.031')
    end=dict(row,detail='continuing-producer-confirmed',time='2026-12-27T21:33:48.581')
    def interval(*rows):
        attempts={}
        target={'sameGenerationHwinfo':'reportedReady'}
        bindings={(7,'123',9):target}
        for item in rows:
            reader['collect_sleep_attempt'](item,bindings,attempts)
        reader['finish_sleep_attempts'](bindings,attempts)
        return target.get('hwinfoAttempt')
    assert interval(start,end)['queueToCompletionWallMs']==12550
    for rows in ((start,end,end),(end,start),(start,dict(end,recoveryAttemptId=2)),
                 (start,dict(end,writerProcessCreation100ns='124')),(start,dict(end,recoveryPowerGeneration=10)),
                 (start,dict(end,time='2026-12-27T21:33:01.000')),(start,dict(end,recoveryAttemptId=True))):
        assert interval(*rows) is None
    join=reader['join_sleep_hwinfo']
    for field,value in [('pid',8),('writerProcessCreation100ns','124'),('powerGeneration',10),
                        ('requestOrigin','manual'),('owner','other')]:
        join(dict(row,**{field:value}),joins)
        assert pair['sameGenerationHwinfo']=='notObserved'
    for change,expected in [({},'reportedReady'),({'dataReady':False},'notConfirmed'),
                            ({'code':False},'incompleteEvidence'),({'recoveryPowerGeneration':8},'incompleteEvidence')]:
        pair['sameGenerationHwinfo']='notObserved'
        join(dict(row,**change),joins)
        assert pair['sameGenerationHwinfo']==expected
    join(row,joins)
    assert pair['sameGenerationHwinfo']=='mixedEvidence'
    for rows in ((a,b,b),(b,a),(a,dict(b,writerSequence=1)),(a,dict(b,observedTickMs=101)),
                 (a,dict(b,writerPowerGeneration=10)),(a,dict(b,writerInstanceId='other')),
                 (a,dict(b,writerProcessCreation100ns='124',writerInstanceId='native:7:124')),
                 (dict(a,details=dict(code=7,generation=9,receiptTickMs=True)),b)):
        assert not read(*rows)[1]


def check_power_snapshot():
    import io
    from zipfile import ZipFile
    name='windows-systempowerreport-{12345678-1234-1234-1234-123456789ABC}.json'
    op=dict(startedTickMs=100)
    receipt=dict(schema='ymcc.sleep-export-diagnostics.v1',diagnostic='WindowsSystemPowerReport',
        status='UNKNOWN',reason='query-not-completed-successfully',reportAvailable=False,queryAttempts=1,
        timeoutMs=10000,query=dict(ran=True,completion='deadline',exitCode=1460,elapsedMs=10422,win32Error=0))
    def read(data,copy=None,identity=op,duplicate=False,xml=()):
        with ZipFile(io.BytesIO(),'w') as z:
            z.writestr(name,json.dumps(data))
            for entry in xml:
                z.writestr(entry,b'<r/>')
            if duplicate:
                z.writestr(name.lower(),json.dumps(data))
            z.writestr('log-export-availability.json',json.dumps(dict(exportOperation=identity,
                windowsSleepDiagnostics=data if copy is None else copy)))
            return reader['windows_power_snapshot'](z,op)
    available=dict(receipt,status='AVAILABLE',reason='diagnostic-report-available',reportAvailable=True,
                   query=dict(ran=True,completion='child-exit',exitCode=0,win32Error=0,elapsedMs=109))
    assert read(available)['archiveReport']['state']=='invalidClaim'
    xml=name[:-5]+'.xml'
    claim=dict(available,reportFile=xml,reportBytes=4,maxReportBytes=8388608,
               reportValidation='encoding-and-xml-prefix-only')
    assert read(claim)['archiveReport']['state']=='missing'
    linked=read(claim,xml=(xml,))
    assert linked['archiveReport']==dict(state='sizeMatched',bytes=4,crcChecked=True,
                                         nativePrefix='matched',contentsVerified=False,
                                         historyHeader=dict(state='unrecognized',sessionCoverageProven=False))
    header=reader['power_history_header']
    raw=(b'<?xml version="1.0" encoding="utf-8"?><?xml-stylesheet href="ignored"?>'
         b'<SleepStudy xmlns="http://schemas.microsoft.com/sleepstudy/2012"><ReportInformation>'
         b'<ReportStartTime>2026-12-20T18:05:30Z</ReportStartTime><ScanTime>2026-12-21T18:05:30Z</ScanTime>'
         b'<ReportDuration>1</ReportDuration></ReportInformation>')
    assert header(raw,1)==dict(state='matchesRequestedDays',reportedDays=1,sessionCoverageProven=False,spanMinusDeclaredSeconds=0)
    assert header(raw,2)['state']=='requestedDaysConflict'
    assert header(raw,True)['state']=='requestedDaysUnknown'
    assert header(raw.replace(b'18:05:30Z',b'18:05:31Z',1),1)['spanMinusDeclaredSeconds']==-1
    assert header(raw.replace(b'18:05:30Z',b'18:05:28Z',1),1)['spanMinusDeclaredSeconds']==2
    assert header(raw.replace(b'12-20',b'12-22'),1)['state']=='timestampOrderConflict'
    for bad in (raw[:-1],raw+b' '*4096,raw.replace(b'12-21',b'02-31'),
                raw.replace(b'<ScanTime>',b'<ScanTime>x</ScanTime><ScanTime>'),b'<!--'+raw+b'-->',
                raw.replace(b'<SleepStudy',b'<!DOCTYPE SleepStudy><SleepStudy')):
        assert header(bad,1)['state']=='unrecognized'
    prefix=reader['power_report_prefix']
    for codec in ('utf-8-sig','utf-16-le','utf-16-be'):
        bom={'utf-16-le':b'\xff\xfe','utf-16-be':b'\xfe\xff'}.get(codec,b'')
        for text,expected in [(' \r\n<?xml version','matched'),('<r/>','matched'),
                              ('<?xml-stylesheet','invalid'),('<1','invalid'),('Ω<r/>','invalid')]:
            data=bom+text.encode(codec)
            assert prefix(data,len(data))==expected
    assert prefix(b'\xff\xfe<\0r\0x',7)=='invalid'
    assert prefix(b' '*4094+b'<?',5000)=='prefixBudgetReached'
    # Identical archive lengths do not guarantee intact payloads.
    buf=io.BytesIO()
    with ZipFile(buf,'w') as z:
        z.writestr(xml,b'<r/>')
    for payload,expected in ((buf.getvalue(),'sizeMatched'),(buf.getvalue().replace(b'<r/>',b'<x/>'),'streamInvalid')):
        with ZipFile(io.BytesIO(payload)) as z:
            assert reader['power_report_member'](z,name,claim,True)['state']==expected
    assert not linked['wakeCauseProven'] and linked['elapsedMs']==109
    assert read(claim,xml=(xml,xml.upper()))['archiveReport']['state']=='ambiguous'
    assert read(dict(claim,reportBytes=5),xml=(xml,))['archiveReport']['state']=='sizeMismatch'
    for patch in (dict(reportFile='../'+xml),dict(reportBytes=True),dict(reportBytes=8388609),
                  dict(maxReportBytes=4.0),dict(reportValidation='other')):
        assert read(dict(claim,**patch),xml=(xml,))['archiveReport']['state']=='invalidClaim'
    assert read(receipt,xml=(xml,))['archiveReport']['state']=='unexpectedMember'
    timing=dict(preparation=15,captureCall=94,setupThroughResume=16,captureLoop=78,reportFileRead=0)
    observed=dict(available,historyDays=1,queryPhaseElapsedMs=timing,queryLaunchMode='no-window')
    assert read(observed)['queryBasis']==dict(historyDays=1,phaseMs=timing,launchMode='no-window')
    assert 'launchMode' not in read(dict(observed,queryLaunchMode='private'))['queryBasis']
    assert 'phaseMs' not in read(dict(observed,queryPhaseElapsedMs=dict(timing,captureLoop=True))).get('queryBasis',{})
    assert read(dict(available,query=receipt['query']))['state']!='reportAvailabilityClaimed'
    def skipped(data):
        with ZipFile(io.BytesIO(),'w') as z:
            z.writestr('log-export-availability.json',json.dumps(dict(exportOperation=op,windowsSleepDiagnostics=data)))
            return reader['windows_power_snapshot'](z,op)
    previous=dict(query=receipt['query'],scope='previous-query-only;not-a-current-query-or-report',
                  ageMs=21844,retryAfterMs=38156,cooldownMs=60000,deadlineStreak=1,streakWindowMs=300000)
    cooldown=dict(receipt,reason='recent-query-deadline',querySuppressed=True,queryAttempts=0,
                  recentDeadline=previous,diagnosticOnly=True,powerActionAuthorized=False,
                  sleepSuccessWitness=False,selectedSessionInReportVerified=False)
    del cooldown['query']
    assert skipped(cooldown)==dict(state='cooldownSkipped',wakeCauseProven=False,queryAttempts=0,
                                    cooldownMs=60000,retryAfterMs=38156)
    assert read(cooldown)['state']=='invalidFields'
    for patch in (dict(queryAttempts=False),dict(query=receipt['query']),dict(sleepSuccessWitness=True),
                  dict(recentDeadline=dict(previous,retryAfterMs=1)),dict(recentDeadline=dict(previous,scope='other'))):
        assert skipped(dict(cooldown,**patch))['state']=='invalidFields'
    basic=read(receipt)
    assert basic.pop('context')['allResourcesReturnedProven'] is False
    assert basic==dict(state='queryDeadline',wakeCauseProven=False,timeoutMs=10000,elapsedMs=10422)
    job=dict(schema=1,scope='owned-command-job-before-deadline-termination',available=True,elapsedMs=0,
             win32Error=None,totalProcesses=2,activeProcesses=2,userTime100ns=312500,kernelTime100ns=156250)
    post=dict(schema=1,scope='owned-command-job-after-root-wait-before-handle-close',available=True,
              win32Error=None,totalProcesses=2,activeProcesses=0)
    path=dict(schema=1,scope='owned-report-path-after-current-capture-deadline;metadata-only',
              state='path-not-found',bytes=None,win32Error=2,elapsedMs=0)
    final=dict(schema=1,scope='original-post-capture-job-termination-and-root-wait;not-all-resources-or-subtree-retirement-proof',
               entered=True,rootWaitAllowanceMs=1000,jobTerminationAccepted=True,jobTerminationError=0,
               rootWaitResult=0,rootWaitError=0,jobTerminationElapsedMs=0,rootWaitElapsedMs=0)
    assert read(dict(receipt,deadlinePostWaitJobAccounting=post))['state']=='invalidFields'
    timed=dict(receipt,commandCaptureFinalization=final,deadlineJobAccounting=job,deadlinePostWaitJobAccounting=post,deadlineReportPath=path)
    context=read(timed)['context']
    assert context['deadlineJobAccounting']==dict(activeProcesses=2,totalProcesses=2)
    assert context['deadlinePostWaitJobAccounting']==dict(activeProcesses=0,totalProcesses=2)
    assert context['deadlineReportPath']==dict(state='path-not-found')
    assert context['allResourcesReturnedProven'] is False
    for field in (dict(activeProcesses=True),dict(activeProcesses=3),dict(scope='other')):
        bad=read(dict(timed,deadlineJobAccounting=dict(job,**field)))
        assert 'deadlineJobAccounting' not in bad.get('context',{})
    assert read(receipt,identity={})['state']=='unbound'
    assert read(receipt,duplicate=True)['state']=='ambiguous'
    assert read(receipt,dict(receipt,queryAttempts=True))['state']=='unverifiedCopies'
    assert read(dict(receipt,extra='x'*131072))['state']=='overBudget'
    for patch in (dict(ran=False),dict(elapsedMs=9999),dict(exitCode=0),dict(completion='normal')):
        assert read(dict(receipt,query=dict(receipt['query'],**patch)))['state']!='queryDeadline'


def check_rtss_snapshot():
    check_power_snapshot()
    def clock(rows,gap=10,status='scanned',copy='sizesMatch'):
        snapshot=dict(exportStartMinusReplyMs=gap,saveClaim='saved',stageCopy=copy)
        report=dict(rtssExportSnapshot=snapshot,sleepInputReceipts=dict(status=status,pairs=rows))
        reader['rtss_input_clock'](report,dict(startedTickMs='100'))
        return snapshot.get('inputClockComparison')
    pair=dict(writer='exporter',powerGeneration=9,inputJournalTickMs=80,
              producerJournalOffsetsMs=dict(healthy=dict(first=15)))
    other=dict(pair,writer='otherWriter',inputJournalTickMs=90)
    for rows in ([pair,other],[other,pair,dict(pair,inputJournalTickMs=101)]):
        c=clock(rows)
        assert c['replyMinusJournalMs']==10 and c['replyMinusFirstRetainedHealthyMs']==-5
    assert clock([pair],25)['replyMinusJournalMs']==-5
    assert not clock([other]) and not clock([pair,pair]) and not clock([pair],-1)
    assert not clock([pair],copy='missing') and not clock([pair],status='partial-limit')
    assert 'replyMinusFirstRetainedHealthyMs' not in clock([dict(pair,inputJournalTickMs=98)])
    import io
    from zipfile import ZipFile
    def project(*items):
        with ZipFile(io.BytesIO(),'w') as z:
            for name,data in items:
                z.writestr(name,data)
            return reader['rtss_field_snapshot'](z,dict(startedTickMs=100))
    name='rtss-config-export.json'
    assert project()['state']=='missing'
    assert project((name,'{}'),(name.upper(),'{}'))['state']=='invalid'
    for raw in ('[]','{"status":0,"status":1}',b'\xff','{'):
        assert project((name,raw))['state']=='invalid'
    assert project((name,'{"private":"do-not-export"}'))==dict(state='unverified-envelope',effectiveLimit='not-verified',saveClaim='missing',stageCopy='missing')
    op=dict(startedTickMs=100)
    def claim(saved,operation=op):
        return ('log-export-availability.json',json.dumps(dict(exportOperation=operation,
            rtssConfigurationEvidence=dict(file=name,saved=saved))))
    raw=(name,'{}')
    assert project(claim(True))['state']=='receiptConflict'
    assert project(claim(False))['state']=='missing'
    for item in (claim(False),claim(1),claim(True,dict(startedTickMs=101))):
        assert project(raw,item)['state']=='receiptConflict'
    stage=dict(entry=name,bytes=2,status='inspected',format='opaque-file',originalBytesRetained=True,
               evidenceScope='actual-staged-bytes-not-live-source',copyObservation=dict(copyComplete=True,
               sourceSizeKnown=True,stage='copied',destinationCreated=True,sourceBytesAtOpen=2,
               successfulReadBytes=2,successfulWriteBytes=2))
    def staged(*files):
        return project(raw,claim(True),('log-export-snapshot.json',json.dumps(dict(
            archiveAttemptContext=dict(exportOperation=op),files=files))))
    assert staged(stage)['stageCopy']=='sizesMatch'
    assert staged(stage,stage)['state']=='receiptConflict'
    assert staged(dict(stage,bytes=3))['stageCopy']=='stageSizeMismatch'
    assert staged(dict(stage,copyObservation=dict(stage['copyObservation'],successfulWriteBytes=1)))['state']=='receiptConflict'


def check():
    check_rtss_snapshot()
    check_sleep_input_receipts()
    check_domain_activity()
    check_writer_health()
    check_gyro_status_admissions()
    check_slot_allocations()
    with ZipFile(io.BytesIO(), 'w') as archive:
        for i, data in enumerate(('', '\n', '\r\n\r', '\ufeffa\r\nb\rc\n\n', 'x'*8191+'\r\nx\u2028y\x85z', 'a\ufeffb')):
            archive.writestr(str(i), data)
            assert list(reader['member_lines'](archive, str(i))) == reader['member'](archive, str(i)).splitlines()
        for n, ending in enumerate(('\r\n','\r','\n','\u2028','\x85')):
            raw = 'x'*65535 + ending + 'y' + ending + 'z\r'
            archive.writestr('sep'+str(n),raw)
            assert list(reader['member_lines'](archive,'sep'+str(n),separators=True)) == [
                ('x'*65535,ending),('y',ending),('z','\r')]
        limit = reader['MAX_LOG_ROW_BYTES']
        for index, data in enumerate(('x'*65535+'\r\n'+'y'*65536+'\u2029\nend',
                                      '\ufeff'+'\u4e2d'*(limit//3)+'x\r\n\n',
                                      'a'*limit+'\x1c'+'b'*limit, '\U0001f3ae'*(limit//4)+'\nend')):
            key = 'boundary'+str(index)
            archive.writestr(key,data)
            assert list(reader['member_lines'](archive,key))==reader['member'](archive,key).splitlines()
        for index, data in enumerate(('a'*(limit+1),'\u4e2d'*(limit//3+1)+'\nnext',
                                      '\U0001f3ae'*(limit//4)+'x\n')):
            key = 'overflow'+str(index)
            archive.writestr(key,'ok\n'+data)
            stream = reader['member_lines'](archive,key)
            assert next(stream)=='ok'
            try:
                next(stream)
            except ValueError as exc:
                assert str(exc)=='oversize log row'
            else:
                raise AssertionError('oversized row was split or accepted')
        for suffix, expected in ((b'\xe4\n{}\n',1),(b'\xe4\xb8',2),(b'\xff\n',0),(b'\xe4x',0)):
            with ZipFile(io.BytesIO(),'w') as interrupted:
                interrupted.writestr('monitor-detail.log',b'x'*4095+suffix)
                try:
                    list(reader['member_lines'](interrupted,'monitor-detail.log',separators=True))
                except UnicodeDecodeError as exc:
                    refusal=reader['rejection'](interrupted,exc)
                    assert refusal['rejected'] and refusal['error']=='UnicodeDecodeError'
                    assert refusal.get('monitorUtf8Boundary',{}).get('prefixBytes',0)==expected
                else:
                    raise AssertionError('damaged UTF-8 accepted')
        archive.writestr('bad', b'good\n\xff')
        try:
            list(reader['member_lines'](archive, 'bad'))
        except UnicodeDecodeError:
            pass
        else:
            raise AssertionError('invalid UTF-8 accepted')

    from zipfile import ZIP_DEFLATED
    from unittest.mock import patch as member_patch
    with ZipFile(io.BytesIO(),'w') as archive:
        archive.writestr('tiny', 'ok')
        archive.writestr('input-host-cost.log', '{}', compress_type=ZIP_DEFLATED)
        archive.writestr('repeated', 'a'*65536, compress_type=ZIP_DEFLATED)
        assert reader['member'](archive,'repeated')=='a'*65536
        for name,attr,value,reason in [
                ('tiny','compress_size',3,'invalid compressed log size'),
                ('tiny','flag_bits',1,'ambiguous or encrypted log member'),
                ('tiny','orig_filename','tiny\x00other','ambiguous or encrypted log member'),
                ('tiny','compress_type',14,'unsupported log compression'),
                ('repeated','compress_size',8*1024**2+65537,'invalid compressed log size'),
                ('input-host-cost.log','compress_size',1,'invalid compressed log size'),
                ('input-host-cost.log','compress_size',20*1024**2+65537,'invalid compressed log size'),
                ('input-host-cost.log','compress_type',12,'unsupported log compression')]:
            with member_patch.object(archive.getinfo(name),attr,value), member_patch.object(
                    archive,'open',side_effect=AssertionError('opened before checking size/format')):
                try:
                    if name=='input-host-cost.log':
                        reader['pad_cost_snapshots'](archive,{})
                    else:
                        reader['member'](archive,name)
                except ValueError as error:
                    assert str(error)==reason
                else:
                    raise AssertionError('invalid member accepted')
        assert reader['member'](archive,'tiny')=='ok'

    class Export(str):
        st_size = 3

        def stat(self):
            return self

        def open(self, mode):
            assert mode == 'rb'
            return io.BytesIO(self[:3].encode())

    paths = list(map(Export, ['111', '222', '333-copy', '333-original']))
    select = reader['latest_exports']
    assert select(paths, 2) == ['222', '333-original']
    assert select(paths) == ['111', '222', '333-original']
    assert select(paths, 1) == ['333-original']
    class Growing(Export):
        def open(self,mode):
            return io.BytesIO(b'333more')
    assert select([Growing('444'),Growing('555')])==['444','555']
    class Huge(Export):
        st_size=2**40
        def open(self,mode):
            raise AssertionError('oversized candidate must not be hashed for deduplication')
    assert select([Huge('666'),Huge('777')])==['666','777']
    class Changing(Export):
        st_dev=1
        st_ino=10
        st_mtime_ns=100
        def open(self,mode):
            if self=='222':
                first.st_ino+=1  # replacement after first digest, same size and mtime
            return io.BytesIO(b'abc')
    first=Changing('333')
    assert select([first,Changing('222'),Changing('111')])==['222','333']
    class LostWinner(Changing):
        gone=False
        def stat(self):
            if self.gone:
                raise FileNotFoundError('winner removed')
            return self
        def open(self,mode):
            if self=='222':
                lost.gone=True
            return io.BytesIO(b'abc')
    lost=LostWinner('333')
    assert select([lost,LostWinner('222'),LostWinner('111')])==['222','333']
    class MidReadChange(Changing):
        def open(self,mode):
            owner=self
            class ChangingStream(io.BytesIO):
                def read(self,n):
                    owner.st_mtime_ns+=1
                    return super().read(n)
            return ChangingStream(b'abc')
    assert select([MidReadChange('444'),MidReadChange('555')])==['444','555']
    class Large(Export):
        st_size=2*1024**2
        bytes_read=0
        def open(self,mode):
            owner=self
            class Counted(io.BytesIO):
                def read(self,n):
                    data=super().read(n)
                    owner.bytes_read+=len(data)
                    return data
            return Counted(self[:1].encode()+bytes(self.st_size-3)+self[1:3].encode())
    different=[Large('1a0'),Large('2b0'),Large('1c3')]
    assert select(different)==sorted(different)
    assert all(p.bytes_read<=128*1024 for p in different)
    # Equal head and tail do not prove equality: change only a middle byte.
    class Interior(Large):
        def open(self,mode):
            stream=super().open(mode)
            stream.seek(self.st_size//2)
            stream.write(self[-1:].encode())
            stream.seek(0)
            return stream
    same_edges=[Interior('aaa1'),Interior('aaa2'),Interior('aaa3-copy2')]
    assert select(same_edges)==[same_edges[0],same_edges[2]]
    assert all(p.bytes_read>=p.st_size for p in same_edges)
    class Unreadable(Export):
        def open(self, mode):
            raise PermissionError('unreadable export')
    broken = Unreadable('444')
    assert select(paths+[broken], 3) == ['222', '333-original', broken]
    class Named(Export):
        def open(self, mode):
            return io.BytesIO(self[-7:-4].encode())
    stem = 'YeManCC-logs-20261222-020530-6120-'
    tied = [Named(stem+suffix+'.zip') for suffix in ('999-9','1000-10','1000-9')]
    assert select(tied, 1) == [tied[1]]
    assert select(tied) == [tied[0], tied[2], tied[1]]
    axes = 'ButtonBits LeftX LeftY RightX RightY LeftPressure RightPressure LeftStickX LeftStickY RightStickX RightStickY LeftTrigger RightTrigger AccelX AccelY AccelZ GyroPitch GyroYaw GyroRoll QuatW QuatX QuatY QuatZ'.split()
    report = dict.fromkeys(axes, 0)
    report.update(PacketCounter=3, Status='decoded-cached-steamdeck-report')
    identity = dict(runId='r', hostInstanceId='h', epoch=1, powerGeneration=2)
    cache = dict(report)
    transport = dict(identity, hostPid=42, persona='steamdeck', controllerGenerationCurrentBefore=True,
                     controllerGenerationCurrentAfter=True, snapshot=dict(LastInputReportLength=64,
                     InputReportCacheObservation='observed-primary-report-cache', LastSteamDeckPadReport=cache))
    row = dict(identity, writerPid=42, writerBirthFileTime='123', usbipTransport=transport, t=100,
               steamDeckPadSubmissions=dict(Version=1, TargetGeneration=1, Reports=12, LastSuccessfulReport=report))
    compare = reader['compare_pad_cache']
    assert compare(row) == 'matched'
    for touch in range(4):
        for click in range(4):
            bits=(1<<63)|(touch<<19)|(click<<17)
            report.update(ButtonBits=bits,TouchMask=touch,ClickMask=click)
            cache.update(ButtonBits=bits,LeftTouch=bool(touch&1),RightTouch=bool(touch&2),
                         LeftClick=bool(click&1),RightClick=bool(click&2))
            assert compare(row)=='matched'
            report['TouchMask']=touch^1
            assert compare(row)=='invalid-submitted-TouchMask'
            report['TouchMask']=touch
            cache['RightClick']=not bool(click&2)
            assert compare(row)=='invalid-cached-RightClick'
            cache['RightClick']=int(bool(click&2))
            assert compare(row)=='invalid-cached-RightClick'
    for key in ('TouchMask','ClickMask'): del report[key]
    for key in ('LeftTouch','RightTouch','LeftClick','RightClick'): del cache[key]
    report['ButtonBits']=cache['ButtonBits']=0
    for name, lo, hi in [('ButtonBits', 0, 2**64-1), ('RightPressure', 0, 65535),
                         ('LeftTrigger', 0, 65535), ('AccelZ', -32768, 32767), ('LeftStickY', -32768, 32767)]:
        for value in (lo, hi, lo-1, hi+1, False, 0.0):
            report[name] = cache[name] = value
            assert compare(row) == ('matched' if type(value) is int and lo <= value <= hi else 'invalid-'+name)
        report[name] = cache[name] = 0
    for bad in (-1, True, 2**32):
        report['PacketCounter'] = cache['PacketCounter'] = bad
        assert compare(row) == 'unavailable'
    report['PacketCounter'] = cache['PacketCounter'] = 3
    for field in ('ButtonBits', 'LeftStickX', 'RightTrigger'):
        cache[field] = 1
        assert compare(row) == 'mismatch-' + field
        cache[field] = 0
    for key in ('epoch', 'powerGeneration', 'hostPid'):
        assert compare(dict(row, usbipTransport=dict(transport, **{key:float(transport[key])}))) == 'unbound'
    bad_length = dict(transport['snapshot'], LastInputReportLength=64.0)
    assert compare(dict(row, usbipTransport=dict(transport, snapshot=bad_length))) == 'unavailable'
    cache['PacketCounter'] = 4
    assert compare(row) == 'differentPacket'
    assert compare(dict(row, writerPid=43)) == 'unbound'
    with ZipFile(io.BytesIO(), 'w') as z:
        older = dict(row, t=99, steamDeckPadSubmissions=dict(row['steamDeckPadSubmissions'], Reports=8))
        z.writestr('input-host-cost.log', '\n'.join(map(json.dumps, [row, older, dict(row, epoch=2)]))+'\n')
        status = reader['pad_cost_snapshots'](z, {'h': {('r', 'h', 1, 'steamdeck', 'id', 2)}})
        assert status['matchedRows'] == 2 and status['latestByTarget'][0]['Reports'] == 12
        assert status['coverage']['firstMatchedAt'] == 99 and status['coverage']['lastMatchedAt'] == 100
        assert status['coverage']['declaredHistoryComplete'] is None
        seen_cost = {}
        bindings = {'h': {('r', 'h', 1, 'steamdeck', 'id', 2)}}
        reader['pad_cost_snapshots'](z, bindings, {}, seen_cost)
        # The snapshot can end between the JSON and the writer's LF.
        scan=reader['pad_cost_snapshots']
        tracker=reader['UnmatchedHostRows']
        complete=(json.dumps(row)+'\r\n').encode()
        for tail,syntax in [(json.dumps(dict(row,t=200)).encode(),'object'),
                            (json.dumps(row).encode()+b'\r','object'),
                            (b'{"private":','invalid-json'),(b'[]','non-object')]:
            with ZipFile(io.BytesIO(),'w') as partial_cost:
                partial_cost.writestr('input-host-cost.log',complete+tail)
                added={}
                result=scan(partial_cost,bindings,{},added)
                assert result['matchedRows']==1 and len(added)==1 and result['duplicateRows']==0
                assert result['coverage']['lastMatchedAt']==100
                assert not result['malformedLines'] and reader['pad_cost_incomplete'](result)
                assert not reader['pad_cost_incomplete'](status)
                assert not reader['pad_cost_incomplete'](None)
                witness=result['coverage']['unterminatedTailV1']
                assert witness==dict(line=2,byteOffset=len(complete),byteLength=len(tail),
                    rawLineSha256=hashlib.sha256(tail).hexdigest(),syntax=syntax)
                assert 'private' not in json.dumps(witness)
                first=tracker()
                parsed=scan(partial_cost,{},tracker=first)
                assert parsed['coverage']['unterminatedTailV1']==witness
                parsed['coverage']['unterminatedTailV1'].clear()
                second=tracker(first)
                assert scan(partial_cost,{},tracker=second)['coverage']['unterminatedTailV1']==witness
                assert second.unbound_cost is first.unbound_cost
        with ZipFile(io.BytesIO(),'w') as windows:
            context=dict(version=4,queue={},runId='r',recordMaxBytes=16384,
                         logBudgetPolicy='VC-MSI-COST-LOG-BUDGET-20261024-R1')
            base=dict(row,windowMs=1000,frames=1,msiCostWindowDeferred=context,
                      steamDeckPadSubmissions=None,usbipTransport=None)
            partial=dict(schemaVersion=2,policy='VC-MSI-COST-LOG-BUDGET-20261024-R1',recordMaxBytes=16384,originalRecordBytes=17000,
                         state='bulk-evidence-omitted',completePayloadRetained=False,
                         omittedFields=['steamDeckPadSubmissions','usbipTransport'])
            absent=dict(base)
            del absent['steamDeckPadSubmissions']
            skipped=dict(state='omitted',reason='controller-generation-ended-or-reference-unavailable')
            rows=[dict(base,usbipTransport=skipped),absent,dict(base,padSelectionV1='gate-off'),
                  dict(base,padSelectionV1='other-persona'),dict(base,padSelectionV1='private'),
                  dict(base,padSelectionV1='captured'),dict(base,padSelectionV1='captured',
                       diagnosticBudget=partial,steamDeckPadSubmissionSummary=dict(Reports=2,SubmittedPadWitness=None)),
                  dict(base,diagnosticBudget=partial),dict(base,diagnosticBudget=dict(partial,schemaVersion=True)),
                  dict(base,epoch=2,padSelectionV1='other-persona'),dict(base,epoch=True),
                  dict(base,padSelectionV1='gate-off',msiCostWindowDeferred=dict(context,runId='different')),
                  dict(row,windowMs=1000,frames=1,msiCostWindowDeferred=context,padSelectionV1='captured')]
            windows.writestr('input-host-cost.log','\n'.join(map(json.dumps,rows))+'\n')
            scan=reader['pad_cost_snapshots']
            parsed=scan(windows,bindings)
            assert parsed['matchedRows']==1 and len(parsed['latestByTarget'])==1
            assert parsed['coverage']['padSdkOmissionV1']['rowsByState']=={'skipped-before-read':1}
            payload=parsed['coverage']['padPayloadV1']
            assert payload['boundDeckWindows']==dict.fromkeys(('null-unknown','absent','gate-off','binding-conflict',
                'invalid-selection','selection-conflict','budget-summary','budget-null-unknown','unverified-budget','object'),1)
            assert payload['otherOrUnverifiedWindows']=={'other-persona':1,'null-unknown':1,'invalid-window':1}
            assert 'private' not in json.dumps(payload)
            classify=reader['_pad_cost_payload']
            for bad in (dict(originalRecordBytes=1),dict(recordMaxBytes=True),dict(completePayloadRetained=True)):
                assert classify(dict(base,diagnosticBudget=dict(partial,**bad)))=='unverified-budget'
            with ZipFile(io.BytesIO(),'w') as conflict:
                conflict.writestr('input-host-cost.log',json.dumps(dict(row,windowMs=1000,frames=1,msiCostWindowDeferred=context,padSelectionV1='gate-off'))+'\n')
                rejected=scan(conflict,bindings)
                assert rejected['matchedRows']==0 and rejected['malformedLines']==1
            tracker=reader['UnmatchedHostRows']
            prev=tracker()
            first=scan(windows,{},tracker=prev)
            second=scan(windows,{},tracker=tracker(prev))
            assert first==second and not first['coverage']['padPayloadV1']['boundDeckWindows']
            assert first['coverage']['padWitnessesV1']['firstLines']=={'submitted:unavailable':7}
            first['coverage']['padWitnessesV1']['firstLines'].clear()
            first['coverage']['padPayloadV1']['otherOrUnverifiedWindows'].clear()
            assert scan(windows,{},tracker=tracker(prev))==second
            assert scan(windows,bindings,tracker=tracker(prev))==parsed
            with ZipFile(io.BytesIO(),'w') as compact:
                sdk=dict(version=3,completePayloadRetained=False,controllerGenerationCurrentBefore=True,
                         controllerGenerationCurrentAfter=True,snapshot=dict(CachedPadWitness=dict(
                             PacketCounter=0,TouchMask=1,ClickMask=0,ButtonBitsHex=None)))
                sample=dict(base,padSelectionV1='gate-off',diagnosticBudget=partial,usbipTransportSummary=sdk)
                compact.writestr('input-host-cost.log',json.dumps(sample)+'\n')
                history=tracker()
                initial=scan(compact,{},tracker=history)
                context_view=initial['coverage']['padWitnessesV1']['rowContextsV1']
                assert context_view['firstLines']=={'cached-with-gate-off':1}
                context_view['firstLines'].clear()
                initial['coverage']['padWitnessesV1']['maskChecksV1']['rowsByState'].clear()
                repeated=scan(compact,{},tracker=tracker(history))
                assert repeated['coverage']['padWitnessesV1']['rowContextsV1']['firstLines']=={'cached-with-gate-off':1}
                assert repeated['coverage']['padWitnessesV1']['maskChecksV1']['rowsByState']=={'cached:missing-bits':1}
                assert not repeated['matchedRows']
            with ZipFile(io.BytesIO(),'w') as tail_only:
                tail_only.writestr('input-host-cost.log',json.dumps(sample))
                unconfirmed=tracker()
                partial_view=scan(tail_only,{},tracker=unconfirmed)['coverage']
                assert partial_view['unterminatedTailV1']['byteOffset']==0
                assert 'padWitnessesV1' not in partial_view
                assert not partial_view['padPayloadV1']['otherOrUnverifiedWindows']
                assert not unconfirmed.null_cost_keys
            with ZipFile(io.BytesIO(),'w') as appended:
                body=json.dumps(sample).encode()
                marker=b'{"event":"cost-tail-separated","bodySha256":"'+hashlib.sha256(body).hexdigest().encode()+b'"}\n'
                appended.writestr('input-host-cost.log',body+b'\n'+marker+body+b'\n')
                history=tracker()
                result=scan(appended,{},tracker=history)
                assert reader['pad_cost_incomplete'](result)
                assert result['coverage']['padWitnessesV1']['firstLines']=={'cached:reported':3}
                assert result['coverage']['appendTailV1']==dict(rows=1,firstLine=1,lastLine=1)
                result['coverage']['appendTailV1'].clear()
                assert scan(appended,{},tracker=tracker(history))['coverage']['appendTailV1']['rows']==1
                assert scan(appended,bindings)['coverage']['padPayloadV1']['boundDeckWindows']=={'gate-off':1}
            with ZipFile(io.BytesIO(),'w') as compacted:
                import base64
                receipt=b'{"costTailV1":"'+base64.b64encode(hashlib.sha256(body).digest())+b'"}\n'
                compacted.writestr('input-host-cost.log',body+b'\n'+receipt+body+b'\n')
                short=scan(compacted,{},tracker=tracker())['coverage']
                assert short['appendTailV1']==dict(rows=1,firstLine=1,lastLine=1)
                assert short['padWitnessesV1']['firstLines']=={'cached:reported':3}
            # Compaction added a separator, not a producer commit. A later
            # independent complete row must still be counted.
            with ZipFile(io.BytesIO(),'w') as retained:
                body=json.dumps(sample).encode()
                begin=dict(event='log-retention-begin',compactionId='a'*32,writerPid=37,
                    policy='newest-lines-single-active-20MB',sourceBytes=100+len(body),droppedPrefixBytes=100,
                    retainedSourceBytes=len(body),historyComplete=False,sourceEndedWithNewline=False,
                    sourceOrder='retained-file-order;not-process-session-proof')
                end=dict(event='log-retention-end',compactionId='a'*32,retainedSourceBytes=len(body),
                         historyComplete=False,partialTailRetained=True,newRowsFollow=True)
                retained.writestr('input-host-cost.log',b'\n'.join([json.dumps(begin).encode(),body,
                    json.dumps(end).encode(),body,b'']))
                prior_partial=tracker()
                partial=scan(retained,{},tracker=prior_partial)
                assert reader['pad_cost_incomplete'](partial)
                assert partial['coverage']['compactionTailLinesV1']==[2]
                assert partial['coverage']['padWitnessesV1']['firstLines']=={'cached:reported':4}
                partial['coverage']['compactionTailLinesV1'].clear()
                assert scan(retained,{},tracker=tracker(prior_partial))['coverage']['compactionTailLinesV1']==[2]
                assert scan(retained,bindings)['coverage']['padPayloadV1']['boundDeckWindows']=={'gate-off':1}
            ambiguous={'h':bindings['h'] | {('r','h',1,'elite','id',2)}}
            assert scan(windows,ambiguous)['matchedRows']==0
            assert not scan(windows,ambiguous)['coverage']['padPayloadV1']['boundDeckWindows']
            def context_scan(personas, previous=None, **patch):
                current=tracker(previous)
                with ZipFile(io.BytesIO(),'w') as archive:
                    archive.writestr('input-host-cost.log',json.dumps(base)+'\n')
                    request=dict(runId='r',hostInstanceId='h',epoch=1,powerGeneration=2,
                        bindingTextTruncated=False,bindingGeneration=1,targetId='t',configRevision=1,
                        configHash='hash',profileIdentity='profile')
                    request.update(patch)
                    signals=[dict(kind='host-virtual-signal',request=dict(request,persona=p),
                                  parameterWindow=dict(version=1,bindingGeneration=1)) for p in personas]
                    archive.writestr('input-host-signal.log','\n'.join(map(json.dumps,signals)))
                    assert scan(archive,{},tracker=current)['matchedRows']==0
                    reader['host_windows'](archive,{},{},unmatched=current)
                return current,current.null_cost_context()['windowsBySignalPersona']
            old,counts=context_scan(['elite','elite'])
            assert counts=={'elite':1}
            assert context_scan(['elite','elite'],old)[1]==counts
            assert context_scan(['steamdeck'],old)[1]=={'steamdeck':1}
            assert context_scan(['elite','steamdeck'],old)[1]=={'mixed':1}
            assert context_scan(['secret'],old)[1]=={'other-or-unknown':1}
            for patch in [dict(bindingTextTruncated=True),dict(epoch=True),dict(powerGeneration=3),
                          dict(bindingGeneration=True),dict(bindingGeneration=2),dict(runId='x')]:
                assert context_scan(['elite'],old,**patch)[1]=={'no-qualified-signal':1}
            assert old.null_cost_context()['windowsBySignalPersona']==counts
            history=reader['NullCostHistory']()
            assert history.compare(old)['firstSeenRows']==1
            cached_again,_=context_scan(['steamdeck'],old)
            assert history.compare(cached_again)['repeatedRows']==1
            assert cached_again.null_cost_lines==old.null_cost_lines and cached_again.null_cost_lines is not old.null_cost_lines
            def overlap(*lines):
                current=tracker()
                for raw in lines:
                    current.observe_null_cost(None,raw)
                summary=history.compare(current)
                return summary['firstSeenRows'],summary['repeatedRows']
            history=reader['NullCostHistory']()
            history.limit=3
            a,b,c=b'a\n',b'b\n',b'a\r\n'
            assert overlap(a,a,b)==(3,0)
            assert overlap(c,b)==(1,1)
            assert overlap(a)==(0,1)
            assert overlap(a,a,a,c)==(1,3)
            assert overlap(b'd')==(None,None)
            assert overlap(a)==(None,None)
            history=reader['NullCostHistory']()
            incomplete=tracker()
            incomplete.null_cost_lines=None
            assert history.compare(incomplete)['state']=='history-unavailable'
            assert overlap(a)==(None,None)
        for corrupt in [[], False, 'broken']:
            assert compare(dict(row, usbipTransport=corrupt)) == 'invalid-envelope'
            assert compare(dict(row, usbipTransport=dict(transport, snapshot=corrupt))) == 'invalid-envelope'
            assert compare(dict(row, steamDeckPadSubmissions=dict(row['steamDeckPadSubmissions'],
                           LastSuccessfulReport=corrupt))) == 'invalid-envelope'
        with ZipFile(io.BytesIO(), 'w') as damaged:
            broken = [None, dict(row, hostInstanceId=[]), dict(row, steamDeckPadSubmissions=False)]
            damaged.writestr('input-host-cost.log', '{\n'+'\n'.join(map(json.dumps,broken+[row]))+'\n')
            parsed_cost = reader['pad_cost_snapshots'](damaged, bindings, seen_cost)
            assert parsed_cost['malformedLines'] == 4 and parsed_cost['duplicateRows'] == 1
            assert [issue['line'] for issue in parsed_cost['malformedExamples']] == [1,2,3,4]
            assert parsed_cost['matchedRows'] == 1 and parsed_cost['latestByTarget'][0]['Reports'] == 12
            scan=reader['pad_cost_snapshots']
            tracker=reader['UnmatchedHostRows']
            prior_cost=tracker()
            initial=scan(damaged,{},tracker=prior_cost)
            assert prior_cost.unbound_cost and not initial['matchedRows']
            assert initial['malformedLines']==3
            clone=tracker(prior_cost)
            repeated=scan(damaged,{},tracker=clone)
            assert repeated==initial and clone.unbound_cost is prior_cost.unbound_cost
            repeated['malformedExamples'].clear()
            assert scan(damaged,{},tracker=tracker(clone))==initial
            rebound=tracker(clone)
            assert scan(damaged,bindings,seen_cost,tracker=rebound)==parsed_cost
            assert rebound.unbound_cost is None
            with ZipFile(io.BytesIO(),'w') as updated:
                updated.writestr('input-host-cost.log',damaged.read('input-host-cost.log'))
                updated.writestr('input-host-cost-retention.json',json.dumps(dict(historyComplete=False,retention=dict(totalMaxBytes=1))))
                changed=scan(updated,{},tracker=tracker(clone))
                assert changed['coverage']['overDeclaredLimit'] and changed['coverage']['declaredHistoryComplete'] is False
                assert changed['malformedExamples']==initial['malformedExamples']
            # Matching metadata alone is insufficient, even if size and CRC agree.
            forged=tracker()
            # Keep the live tuple shape; otherwise the length guard alone
            # would pass this test without exercising byte verification.
            forged.unbound_cost=(clone.unbound_cost[0],bytes(32),*clone.unbound_cost[2:])
            refreshed=tracker(forged)
            assert scan(damaged,{},tracker=refreshed)==initial
            assert refreshed.unbound_cost is not forged.unbound_cost
            assert refreshed.unbound_cost==clone.unbound_cost
            # Reject malformed retention even when the log itself is reusable.
            with ZipFile(io.BytesIO(),'w') as invalid_receipt:
                invalid_receipt.writestr('input-host-cost.log',damaged.read('input-host-cost.log'))
                invalid_receipt.writestr('input-host-cost-retention.json','{"historyComplete":1}')
                refused=tracker(clone)
                try:
                    scan(invalid_receipt,{},tracker=refused)
                except ValueError as error:
                    assert str(error)=='invalid Host cost retention receipt'
                    assert refused.unbound_cost is None
                else:
                    raise AssertionError('Invalid receipt reused')
            with ZipFile(io.BytesIO(),'w') as missing:
                empty=tracker(clone)
                assert scan(missing,{},tracker=empty) is None and empty.unbound_cost is None
        for key, value in [('epoch', True), ('powerGeneration', 2.0), ('writerPid', 42.0),
                           ('writerBirthFileTime', 123), ('TargetGeneration', True), ('Version', 1.0)]:
            bad = dict(row)
            if key in ('Version', 'TargetGeneration'):
                bad['steamDeckPadSubmissions'] = dict(row['steamDeckPadSubmissions'], **{key:value})
            else:
                bad[key] = value
            additions = {}
            with ZipFile(io.BytesIO(), 'w') as invalid:
                invalid.writestr('input-host-cost.log', '\n'.join(map(json.dumps, [dict(row, t=101), bad]))+'\n')
                try:
                    reader['pad_cost_snapshots'](invalid, bindings, seen_cost, additions)
                except ValueError as error:
                    assert str(error) == 'invalid Host cost identity'
                else:
                    raise AssertionError('invalid Host cost row accepted')
                assert not additions
        repeat = reader['pad_cost_snapshots'](z, bindings, seen_cost)
        assert repeat['duplicateRows'] == 2 and not repeat['newCacheComparisons']
        assert not repeat['newPacketCounterDirections'] and not repeat['newPacketCounterExamples']
        assert status['newPacketCounterDirections']=={'positive':2}
        changes = []
        for i,(sent,received) in enumerate([(2**32-1,0),(0,2**32-1),(0,2**31)]+[(1,2)]*7):
            rec = dict(row['steamDeckPadSubmissions'],LastSuccessfulReport=dict(report,PacketCounter=sent),
                       CounterDiscontinuities=i)
            snap = dict(transport['snapshot'],LastSteamDeckPadReport=dict(cache,PacketCounter=received))
            changes.append(dict(row,t=200+i,usbipTransport=dict(transport,snapshot=snap),steamDeckPadSubmissions=rec))
        with ZipFile(io.BytesIO(), 'w') as shifts:
            shifts.writestr('input-host-cost.log','\n'.join(map(json.dumps,changes+[changes[0]]))+'\n')
            stats = reader['pad_cost_snapshots'](shifts,bindings)
            assert stats['newPacketCounterDirections']==dict(positive=8,negative=1,halfRange=1)
            assert stats['duplicateRows']==1 and len(stats['newPacketCounterExamples'])==8
            assert [v['moduloDifference'] for v in stats['newPacketCounterExamples'][:3]]==[1,2**32-1,2**31]
            assert stats['newPacketCounterExamples'][1]['counterDiscontinuities']==1
        with ZipFile(io.BytesIO(), 'w') as generations:
            next_target = dict(row, steamDeckPadSubmissions=dict(row['steamDeckPadSubmissions'], TargetGeneration=2))
            next_process = dict(row, writerBirthFileTime='124')
            generations.writestr('input-host-cost.log', '\n'.join(map(json.dumps,[row,next_target,next_process]))+'\n')
            split = reader['pad_cost_snapshots'](generations, bindings, seen_cost)
            assert split['duplicateRows'] == 1 and sum(split['newCacheComparisons'].values()) == 2
            assert {(x['writerBirthFileTime'], x['targetGeneration']) for x in split['latestByTarget']} == {
                ('123',1), ('123',2), ('124',1)}
        with ZipFile(io.BytesIO(), 'w') as conflicting:
            changed = dict(row, steamDeckPadSubmissions=dict(row['steamDeckPadSubmissions'], Reports=999))
            conflicting.writestr('input-host-cost.log', json.dumps(changed)+'\n')
            try:
                reader['pad_cost_snapshots'](conflicting, bindings, seen_cost)
            except ValueError as error:
                assert 'conflicting Host cost evidence' in str(error)
            else:
                raise AssertionError('conflicting repeated cost accepted')
        z.writestr('input-host-cost-retention.json', json.dumps(dict(historyComplete=False,
                   retention=dict(totalMaxBytes=20000000))))
        missing = reader['pad_cost_snapshots'](z, {})['coverage']
        assert missing['firstMatchedAt'] is None and missing['lastMatchedAt'] is None
        assert missing['overDeclaredLimit'] is False and missing['declaredHistoryComplete'] is False
        for receipt in ([], {'retention': []}, {'historyComplete': 'false'}, {'historyComplete': 0},
                        *({'retention': {'totalMaxBytes': v}} for v in (False, None, 0, -1, 1.5, 2**63))):
            with ZipFile(io.BytesIO(), 'w') as invalid:
                invalid.writestr('input-host-cost.log', json.dumps(row)+'\n')
                invalid.writestr('input-host-cost-retention.json', json.dumps(receipt))
                try:
                    reader['pad_cost_snapshots'](invalid, bindings)
                except ValueError as error:
                    assert str(error) == 'invalid Host cost retention receipt'
                else:
                    raise AssertionError('malformed retention receipt accepted')
    def exported(ordinal, count, previous=None, **changes):
        with ZipFile(io.BytesIO(), 'w') as z:
            flow = dict(version=2, scope='process-lifetime;native-screen-pads-only;not-downstream-receipt',
                        admittedDowns=1, frameSnapshotsWithContacts=count, blockedAtCoreDowns=0,
                        blockedFeedbackDowns=0, predatesReadyDowns=0, foregroundFeedbackDowns=0,
                        lastContactSnapshotEpoch=0)
            flow.update(changes)
            z.writestr('screen-touchpads-export-state.json', json.dumps(dict(state=dict(nativePadFlow=flow))))
            return reader['pad_flow'](z, dict(ordinal=str(ordinal)), previous)
    first = exported(1, 21)
    assert first['withdrawal']=={'status':'not-reported'}
    def withdrawn(value, prior=first, ordinal=2):
        return exported(ordinal, 22, prior, lastTransportWithdrawal=value)
    assert withdrawn(None)['withdrawal']=={'status':'empty'}
    held=dict(tick=1100,fromEpoch=1,toEpoch=2,fromReady=True,toReady=True,
              heldMask=1,tapMask=0,reason='snapshot-admission')
    second=withdrawn(held)
    result=second['withdrawal']
    assert result['heldPads']==1 and result['tapPads']==0 and result['sameAsPrevious'] is None
    assert not result['downstreamReceiptProven']
    assert withdrawn(held,second,3)['withdrawal']['sameAsPrevious'] is True
    assert withdrawn(held,second,2)['withdrawal']['sameAsPrevious'] is None
    tap=dict(held,tick=1240,fromEpoch=2,toReady=False,heldMask=0,tapMask=1,reason='frame-not-accepted')
    result=withdrawn(tap,second,3)['withdrawal']
    assert result['heldPads']==0 and result['tapPads']==1 and result['sameAsPrevious'] is False
    assert withdrawn(dict(tap,heldMask=3,tapMask=3))['withdrawal']['heldPads']==2
    # Win5 2026-12-05 09:03:25: interrupted tap on initial observation.
    initial_tap=dict(tap,fromEpoch=0,toEpoch=0,fromReady=False,reason='unspecified',tick=28725218)
    initial=withdrawn(initial_tap,None)['withdrawal']
    assert initial['tapPads']==1 and not initial['heldPads'] and not initial['stateChanged']
    assert result['stateChanged'] and not initial['downstreamReceiptProven']
    for bad in (False,{},[],dict(held,tick=True),dict(held,fromReady=1),dict(held,toEpoch=0),
                dict(held,toEpoch=1),dict(held,heldMask=0),dict(held,tapMask=4),dict(held,tapMask=True),
                dict(held,tick=2**64),dict(held,reason='x'*65),dict(held,reason='multi\nline')):
        try:
            withdrawn(bad)
        except ValueError as error:
            assert str(error)=='invalid native pad withdrawal'
        else:
            raise AssertionError('invalid withdrawal accepted')
    for change in (dict(version=2.0), dict(scope='other'), dict(lastContactSnapshotEpoch=True),
                   dict(admittedDowns=-1), dict(foregroundFeedbackDowns=2**64), dict(frameSnapshotsWithContacts=1.0)):
        try:
            exported(2, 22, first, **change)
        except ValueError as error:
            assert str(error) == 'invalid native pad flow'
        else:
            raise AssertionError('invalid native pad flow accepted')
    maximum = exported(2, 22, first, foregroundFeedbackDowns=2**64-1)
    assert maximum['delta']['foregroundFeedbackDowns'] == 2**64-1
    assert exported(3, 23, maximum)['comparison'] == 'counter-regression'
    counters_for_pads = reader['pad_counter_evidence']
    window_counts = dict(newSd64PadWindows=1, touchMarkedSubmissions=4, clickMarkedSubmissions=2,
                         retainedInteriorGaps=0, exportInteriorGaps=0)
    assert counters_for_pads(first, window_counts) is None
    assert counters_for_pads(exported(2, 19, first), window_counts) is None
    sample = counters_for_pads(exported(2, 25, first), window_counts)
    assert sample['nativeContactFrameDelta'] == sample['newHostTouchSubmissions'] == 4
    assert not sample['frameCorrelationProven']
    assert first['delta'] is None
    assert exported(2, 21, first)['delta']['frameSnapshotsWithContacts'] == 0
    assert exported(3, 25, first)['delta']['frameSnapshotsWithContacts'] == 4
    assert exported(1, 22, first)['comparison'] == 'repeat-or-older'
    assert exported(2, 20, first)['comparison'] == 'counter-regression'
    with ZipFile(io.BytesIO(), 'w') as archive:
        assert reader['touchpad_export'](archive) is None
        archive.writestr('steam-touchpad-consumer.json', json.dumps(dict(
            available=False, status='unsupported', reason='unsupported-module-size', readBytes=0)))
        snapshot = reader['touchpad_export'](archive)
        assert snapshot['selectedControllerProven'] is None and snapshot['available'] is False
        assert snapshot['reason'] == 'unsupported-module-size' and snapshot['readBytes'] == 0
    observed = dict(status='observed', available=True, selectedControllerProven=False,
                    identityBracketComplete=True, diskProfileVerified=True, exportOnly=True)
    for change in ({}, dict(status='partial'), dict(available=1), dict(selectedControllerProven=True),
                   dict(exportOnly=False), dict(atomic=True), dict(flickerCauseProven=True),
                   dict(identityBracketComplete=False), dict(diskProfileVerified=False),
                   dict(readBytes=-1), dict(memoryApiCalls=True), dict(profile=[])):
        with ZipFile(io.BytesIO(), 'w') as archive:
            archive.writestr('steam-touchpad-consumer.json', json.dumps(dict(observed, **change)))
            try:
                consumer = reader['touchpad_export'](archive)
            except ValueError as error:
                assert change and str(error) == 'invalid touchpad consumer evidence'
            else:
                assert not change and consumer['available'] and consumer['selectedControllerProven'] is False
    capture = {(10, 1): (True, 'xinput', 0, 0),
               (11, 2): (True, 'xinput', 0, 1),
               (12, 3): (True, 'xinput', 1, 0),
               (13, 4): (True, 'xinput', 0, 0),
               (14, 5): (True, 'xinput', 0, 3),
               (15, 6): (False, 'none', 0, 0),
               (16, 7): (True, 'xinput', 0, 0),
               (17, 8): (True, 'xinput-hid', 0, 4),
               (18, 9): (True, 'xinput-hid', 0, 0)}
    window = reader['input_sources'](capture, 10, 18)
    primary, other, hid = window['sources']
    assert primary['segments'] == 3 and primary['firstNonzeroDelayMs'] == 1
    assert primary['pressedEdges'] == 2 and primary['releasedEdges'] == 0
    assert other['comparisons'] == 0 and window['disconnectedSamples'] == 1
    assert hid['pressedEdges'] == 0 and hid['releasedEdges'] == 1
    assert not reader['input_sources'](capture, 18, 20)['observed']
    gaps = {(1, 1): (True, 'xinput', 0, 0), (101, 2): (True, 'xinput', 0, 1),
            (202, 3): (True, 'xinput', 0, 0), (202, 4): (True, 'xinput', 0, 1),
            (203, 5): (True, 'xinput', 0, -1)}
    result = reader['input_sources'](gaps, 0, 203)
    group, = result['sources']
    assert group['longGaps'] == 1 and group['maxGapMs'] == 101
    assert group['maxChangedPairMs'] == 100 and group['comparisons'] == 1
    assert group['pressedEdges'] == 1 and not group['releasedEdges'] and result['unknownSamples'] == 1
    payload = bytes((1, 0, 9, 64)) + bytes(60)
    arg = dict(kind='SubmitRawReport-argument', scope='actual-before-SDK-byte-array-argument',
               bytes=64, hexBytes=64, hex=payload.hex(), sha256=hashlib.sha256(payload).hexdigest())
    decode = reader['sd64_argument']
    assert decode(dict(sdkArguments=arg), dict(persona='steamdeck')) == payload
    assert decode(dict(sdkArguments=arg), dict(persona='elite')) is None
    for buttons, screen, bits in ((8, 0, 512), (1024, 0, 8192), (0, 1, 8192), (5, 0, 1280)):
        encoded = payload[:8] + bits.to_bytes(8, 'little') + payload[16:]
        sample = dict(canonical=dict(buttons=buttons, screenButtons=screen),
                      sdkArguments=dict(arg, hex=encoded.hex(), sha256=hashlib.sha256(encoded).hexdigest()))
        assert decode(sample, dict(persona='steamdeck')) == encoded
        sample['sdkArguments'] = arg
        try:
            decode(sample, dict(persona='steamdeck'))
        except ValueError as exc:
            assert 'Guide mismatch' in str(exc)
        else:
            raise AssertionError('Wrong button bits accepted')
    for bad in (dict(arg, hex=payload.hex()[:-2]), dict(arg, sha256='0'*64),
                dict(arg, scope='observation'), dict(arg, hexBytes=32),
                dict(arg, truncated=True), dict(arg, bytes=64.0), dict(arg, hexBytes=64.0),
                dict(arg, hex=bytes(64).hex(), sha256=hashlib.sha256(bytes(64)).hexdigest())):
        try:
            decode(dict(sdkArguments=bad), dict(persona='steamdeck'))
        except ValueError:
            continue
        raise AssertionError('Invalid report accepted')
    check_arg = reader['check_controller_argument']
    controls = dict(lx=-1, ly=1, rx=1, ry=-1, buttons=9, backButtons=0, screenButtons=0, lt=0, rt=1)
    raw_input = dict(ltRaw=0.1, rtRaw=1)
    axes = dict(X=0, Y=0, Rx=1, Ry=1, Z=0.1, Rz=1)
    elite = dict(canonical=controls, sdkArguments=dict(kind='SubmitState-argument',
        scope='actual-HMGamepadState;encoded-report-unavailable', state=dict(Axes=axes, Hat=2, Buttons=0)))
    encoded = bytes([0,0,255,255,26,255,1,1,12])+bytes(54)
    edge = dict(canonical=controls, sdkArguments=dict(arg, bytes=63, hexBytes=63, truncated=False,
        hex=encoded.hex(), sha256=hashlib.sha256(encoded).hexdigest()))
    for persona, sample in [('elite',elite),('dualsense-edge',edge)]:
        assert check_arg(sample,persona,raw_input).endswith('-raw-triggers')
        assert check_arg(sample,persona,{}).endswith('-raw-incomplete')
        for bad_controls, bad_raw in [(dict(controls, ly=-1),raw_input),
                                      (dict(controls, buttons=2),raw_input),
                                      (controls,dict(raw_input, ltRaw=0))]:
            try:
                check_arg(dict(sample,canonical=bad_controls),persona,bad_raw)
            except ValueError:
                continue
            raise AssertionError('wrong SDK controls admitted')
    def button_cases():
        def verify_edge(c, index, values, expect=True, corrupt=None):
            blob = bytearray(encoded)
            blob[6] = index & 255
            blob[7:10] = bytes(values)
            blob[27:31] = (((index & 0xffffff)*24024) & 0xffffffff).to_bytes(4,'little')
            if corrupt is not None:
                blob[corrupt] ^= 1
            arg = dict(edge['sdkArguments'],hex=blob.hex(),sha256=hashlib.sha256(blob).hexdigest())
            try:
                check_arg(dict(edge,canonical=c,encoderIndex=index,sdkArguments=arg),'dualsense-edge',raw_input)
            except ValueError:
                if expect:raise
            else:
                assert expect
        all_keys = dict(controls, buttons=0xf7f9, screenButtons=63, backButtons=15)
        for index in (0,255,256,0xffffff,0x1000000):
            verify_edge(all_keys,index,[241,255,245])
            for offset in (6,7,8,9,27,30):
                verify_edge(all_keys,index,[241,255,245],False,offset)
        for field,mapping in [('backButtons',[64,128,16,32]),('screenButtons',[1,4,16,64,32,128])]:
            for index,value in enumerate(mapping):
                c = dict(controls,**{field:1<<index})
                verify_edge(c,1,[1,12,value])
                verify_edge(c,1,[1,12,0],False)
        for c,mask in [(all_keys,2047),(dict(controls,backButtons=15),0),(dict(controls,screenButtons=1),1024)]:
            for actual in (mask,mask^1,False):
                arg = dict(elite['sdkArguments'],state=dict(Axes=axes,Hat=2,Buttons=actual))
                try:
                    check_arg(dict(elite,canonical=c,sdkArguments=arg),'elite',raw_input)
                except ValueError:
                    assert type(actual) is not int or actual!=mask
                else:
                    assert type(actual) is int and actual==mask
    button_cases()
    def check_elite_packets():
        state = dict(Axes=dict(X=0,Y=1,Rx=0,Ry=1,Z=0,Rz=1),Hat=8,Buttons=2047)
        packet = reader['elite_state_packet'](state)
        assert reader['elite_frame'](packet)==bytes.fromhex('0000ffff0000ffff0000ff03ff03080100')
        for delta in [dict(Hat=True),dict(Hat=9),dict(Buttons=2048),dict(Buttons=1.0),
                      dict(Axes=dict(state['Axes'],Z=-1)),dict(Axes=dict(state['Axes'],Rz=True)),
                      dict(Axes=dict(state['Axes'],X=float('nan'))),dict(GyroPitch=1)]:
            try:
                reader['elite_state_packet'](dict(state,**delta))
            except ValueError:
                continue
            raise AssertionError('invalid Elite state accepted')
        for invalid in [packet[:-1],packet+b'x',b'\x00\x08'+packet[2:],packet[:2]+b'\x09'+packet[3:]]:
            try:
                reader['elite_frame'](invalid)
            except ValueError:
                continue
            raise AssertionError('invalid Elite packet accepted')
    check_elite_packets()
    edge_frame = reader['edge_frame']
    pattern = bytes(range(63))
    framed = edge_frame(pattern)
    assert len(framed)==64 and framed[0]==1
    assert framed[1:49]==pattern[:48] and framed[49:53]==bytes([128,0,0,0])
    assert framed[53:]==pattern[52:]
    for size in (0,62,64,65):
        try:
            edge_frame(bytes(size))
        except ValueError:
            continue
        raise AssertionError('Invalid data-only report length admitted')
    for invalid in [[],[bytes(62)],[bytes(65)],[pattern]*513]:
        try:
            reader['replay_recorded_arguments'](invalid)
        except ValueError:
            continue
        raise AssertionError('invalid SDK replay batch')
    # A malformed last layout must fail before even locating the first worker.
    from unittest.mock import patch as mock_patch
    sdk_replay = reader['replay_recorded_arguments']
    valid_sd = bytes((1, 0, 9, 64)) + bytes(60)
    invalid_elite = bytes((0, 0, 9)) + bytes(24)
    with mock_patch.object(sdk_replay.__globals__['shutil'], 'which',
                           side_effect=AssertionError('worker reached before batch validation')):
        for invalid in ([valid_sd, pattern, invalid_elite], [pattern, bytes(64)],
                        [valid_sd, 'x'*63], [valid_sd, None], [valid_sd, [0]*27]):
            try:
                sdk_replay(invalid)
            except ValueError:
                continue
            raise AssertionError('invalid mixed SDK batch admitted')
    mutable_sd = bytearray(valid_sd)
    _, _, hashes, payload = reader['prepare_layout']([mutable_sd]*512, 64)
    mutable_sd[4] = 1
    assert len(hashes) == 512 and len(payload) < 72*1024
    assert json.loads(payload) == [valid_sd.hex()]*512
    assert hashes == [reader['hashlib'].sha256(valid_sd).hexdigest().upper()]*512
    readback = reader['sdk_readback']
    field = 'recordedSd64ReadbackHashes'
    expected = ['A'*64, 'B'*64]
    summary = dict(ok=True, checks=23, fixtureRuntime='11.0.0', sdkSha256=reader['SDK_SHA256'],
                   sdkBytes=63076352, contract='HIDMaestro-2.0.0-shared-input-v4',
                   serialFrames=20000, concurrentWrites=4096, concurrentReads=32,
                   realSteamConsumerObserved=False, recordedSd64ReadbackHashes=expected)
    zero = ('serialBadFrames', 'concurrentBadFrames', 'actualDriverOrDeviceCalls',
            'actualSocketsCreated', 'actualInputEvents', 'sdkContextConstructorCalls',
            'sdkControllerConstructorCalls', 'sdkBackendConstructorCalls', 'pollingWorkersCreated')
    summary.update(dict.fromkeys(zero, 0))
    assert readback(json.dumps(summary), field, expected)['reports'] == 2
    def reject_readback(text):
        try:
            readback(text, field, expected)
        except ValueError:
            return
        raise AssertionError('invalid SDK worker receipt accepted')
    for key in summary:
        reject_readback(json.dumps({k:v for k,v in summary.items() if k != key}))
    for key, value in [(k,v) for k in zero for v in (1, False)] + [
            ('realSteamConsumerObserved', 0), ('sdkSha256', '0'*64), ('checks', True), ('checks', 1),
            ('fixtureRuntime', ''), ('concurrentReads', 0), (field, expected[::-1]),
            ('recordedEliteReadbackHashes', expected)]:
        reject_readback(json.dumps(dict(summary, **{key:value})))
    reject_readback('{"ok":false,' + json.dumps(summary)[1:])
    raw = bytearray(64)
    raw[:4] = bytes((1, 0, 9, 64))
    probe = dict(attempts=1, controls=dict(attempted=dict(calls=1, analogKnownCalls=1,
                 buttonsOrHex='0', buttonsAndHex='0', ltMax=0, rtMax=0)),
                 rawBytes=dict(orHex=raw.hex(), andHex=raw.hex()))
    validate = reader['sd64_summary_check']
    grouped = reader['pad_window_groups']
    quiet, down, held, up = (1, 5, 0, False), (6, 8, 2, True), (9, 10, 2, False), (11, 12, 0, False)
    assert grouped({1:[up, held, quiet, down]}) == dict(markedGroups=1, bounded=1, rightOnly=1, withClick=1)
    assert grouped({1:[quiet, down, up]})['openBoundary'] == 1
    assert grouped({1:[quiet, down], 2:[held, up]})['openBoundary'] == 2
    assert grouped({1:[quiet, down, (9, 10, None, False), up]})['openBoundary'] == 1
    assert grouped({1:[quiet, down, (9, 10, 1, False), up]})['bothSides'] == 1
    assert validate(probe, 'zero') == 'matched'
    for field in ('buttonsOrHex', 'buttonsAndHex', 'ltMax', 'rtMax'):
        original = probe['controls']['attempted'][field]
        probe['controls']['attempted'][field] = '1' if field.endswith('Hex') else 1
        assert validate(probe, 'zero') == field
        probe['controls']['attempted'][field] = original
    assert validate(dict(probe, attempts=2), 'zero') == 'partial'
    pad_bytes = raw.copy()
    pad_bytes[10] = 0x14
    both = pad_bytes.hex()
    controls = dict(probe['controls']['attempted'], buttonsOrHex='140000', buttonsAndHex='140000',
                    touchCalls=1, clickCalls=1, touchMaskOr=2, touchMaskAnd=2, clickMaskOr=2, clickMaskAnd=2)
    pad_probe = dict(probe, controls=dict(attempted=controls), rawBytes=dict(orHex=both, andHex=both))
    assert validate(pad_probe, 'zero') == 'matched'
    controls['touchMaskOr'] = 1
    assert validate(pad_probe, 'zero') == 'touchMaskOr'
    controls['clickCalls'] = 0
    assert 'clickCalls' in validate(pad_probe, 'zero')
    summary = dict(minLength=64, maxLength=64, coveredPrefixBytes=64, andHex=raw.hex())
    sd_window = dict(controls=dict(domain='SD64-button-bits;trigger-u16'), rawBytes=summary)
    for offset, label in ((47, 'zero'), (48, 'left'), (51, 'left'), (52, 'right'), (55, 'right'), (56, 'zero')):
        bits = raw.copy()
        bits[offset] = 1
        summary['orHex'] = bits.hex()
        assert reader['sd64_sticks'](sd_window) == label
    bits[48] = bits[52] = 1
    summary['orHex'] = bits.hex()
    assert reader['sd64_sticks'](sd_window) == 'bothInWindow'
    summary['coveredPrefixBytes'] = 32
    assert reader['sd64_sticks'](sd_window) == 'unknown'
    packet = reader['fps_packet'](dict(fpsSource='hwinfo-presented', fps=60,
                                       fpsObservedAt=100, fpsValidUntil=200, pid=7, processCreated='111'))
    valid = (('usable-row', 'no-game'), True, True, False, True, 120, packet)
    foreign = (('foreign-target', 'foreign-target'), True, True, False, True, 199, packet)
    rows = {(1, 2, 3, 1): valid, (1, 2, 3, 2): foreign,
            (1, 2, 3, 3): foreign[:5] + (200, packet),
            (1, 2, 4, 4): foreign, (1, 2, 3, 5): foreign[:-1] + (None,),
            (1, 2, 3, 6): foreign[:-1] + (reader['fps_packet']('{}'),)}
    rows[(1, 2, 3, 7)] = foreign[:-1] + (packet[:-1] + ('222',),)
    rows[(1, 2, 3, 8)] = foreign[:-1] + (packet[:-2] + (9, '111'),)
    assert reader['foreign_fps'](rows) == dict(matchesEarlierUsable=1, expired=1,
                                              unmatched=3, absent=1, unknown=1)
    low_proof = ('hwinfo-presented-1percent-low', 100, 0, 200, 4, '111')
    low_rows = {(1,2,3,1): valid+(low_proof,), (1,2,3,2): foreign+(low_proof,),
                (1,2,3,3): foreign+(low_proof[:3]+(300,4,'111'),),
                (1,2,3,4): foreign+(low_proof[:4]+(5,'222'),),
                (1,2,3,5): foreign[:5]+(200,packet,low_proof)}
    assert reader['foreign_fps'](low_rows, low=True) == dict(matchesEarlierUsable=1, unmatched=2, expired=1)
    offline = (('no-game', 'no-game'), True, False, True, False, 100)
    online = (('no-game', 'no-game'), True, True, False, True, 210)
    transitions = reader['monitor_transitions']
    assert transitions({(1, 2, 3, 2): online, (1, 2, 3, 1): offline})[0]['observedSpanMs'] == 110
    series = {(1, 2, 3, 1): offline, (1, 2, 3, 3): offline[:-1] + (190,), (1, 2, 3, 5): online}
    edge, = transitions(series)
    assert (edge['unreadableSamples'], edge['unreadableNoGameSamples'], edge['missingSequences'],
            edge['lastUnreadableToHealthyMs']) == (2, 2, 2, 20)
    assert not transitions({**series, (1, 2, 3, 5): online[:-1] + (180,)})
    restart, = transitions({**series, (1, 2, 3, 3): offline[:-1] + (80,)})
    assert restart['firstUnreadableSeq'] == 3 and restart['unreadableSamples'] == 1
    for changed in ((2, 2, 3, 2), (1, 3, 3, 2), (1, 2, 4, 2)):
        assert not transitions({(1, 2, 3, 1): offline, changed: online})
    assert not transitions({(1, 2, 3, 1): offline, (1, 2, 3, 2): online[:-1] + (90,)})
    counters = reader['writer_counters']
    before = counters(dict(logWriter=dict(rejected=1, failed=0, sharedQueue=dict(DroppedFull=3)),
                           parameterWindow=dict(loss=dict(queueRejectedAttempts=3, queueRejectedWindows=1))))
    after = counters(dict(logWriter=dict(rejected=2, failed=0, sharedQueue=dict(DroppedFull=5)),
                          parameterWindow=dict(loss=dict(queueRejectedAttempts=5, queueRejectedWindows=2))))
    details = reader['export_gap_details']({'host': {7: (8, after, 4), 1: (4, before, 2)}, 'other': {3: (9, before, 1)}})
    gap, = details
    assert (gap['firstMissing'], gap['lastMissing']) == (5, 6)
    delta = gap['nonAtomicWriterDelta']
    assert delta['rejected'] == 1 and delta['DroppedFull'] == 2 and delta['failed'] == 0
    assert delta['DroppedBusy'] is None
    assert delta['queueRejectedWindows'] == 1 and delta['queueRejectedAttempts'] == 2
    reset, = reader['export_gap_details']({'host': {1: (4, after, 1), 7: (8, before, 3)}})
    assert reset['nonAtomicWriterDelta']['rejected'] is None
    assert reset['diagnosticRejectsVsGap']=='unknown' and reset['bothDiagnosticCountsMatch'] is None
    assert gap['skippedWindowIds']==1 and gap['bothDiagnosticCountsMatch'] is True
    for right_id, expected in ((1,None),(2,None),(3,False),(5,False)):
        check_gap,=reader['export_gap_details']({'host':{1:(4,before,2),7:(8,after,right_id)}})
        assert check_gap['diagnosticRejectsVsGap']=='equal'
        assert check_gap['bothDiagnosticCountsMatch'] is expected
    assert gap['diagnosticRejectsVsGap']=='equal' and gap['missingAttempts']==2
    assert gap['bindingIndex']==0 and not gap['gameInputLossProven']
    for attempts, windows, expected in [(3,1,'below'),(4,2,'below'),(6,2,'above'),
                                        (5,1,'inconsistent'),(5,4,'inconsistent'),
                                        (True,2,'unknown'),(5,None,'unknown')]:
        end=dict(after,queueRejectedAttempts=attempts,queueRejectedWindows=windows)
        item,=reader['export_gap_details']({'other':{1:(4,before,1)},'host':{1:(4,before,1),7:(8,end,3)}})
        assert item['bindingIndex']==1 and item['diagnosticRejectsVsGap']==expected
        assert not item['gameInputLossProven']
    writer = dict(writerPid=7, writerProcessCreation100ns='123')
    with ZipFile(io.BytesIO(), 'w') as log:
        activity = dict(writer, event='input-idle-window', virtualTargetEnabled=True,
                        windowStartTick=20, windowEndTick=30, hostAcceptedContent=dict(meaningfulFrames=3))
        for name in ('virtual-gamepad-samples.log', 'virtual-gamepad-samples.log.1'):
            log.writestr(name, '\n'.join(map(json.dumps, [
                activity, dict(activity, writerProcessCreation100ns='999', windowEndTick=99),
                dict(activity, virtualTargetEnabled=False, windowStartTick=10)])))
        result = reader['observed_activity'](log, (7, '123'), {1: (19, 21), 2: (30, 35)})
        evidence=result.pop('windowEvidenceV1')
        assert evidence['rows']=={'inline':2} and evidence['distinctWindows']==1
        assert result == dict(meaningfulFrames=3, activeWindows=1, sd64StickWindowsOverlapping=1)
    def check_activity():
        compact=dict(activity,scopeSchema=1,emptyChannelMaskV1=7,hostAcceptedContent=dict(samples=0),
                     physicalBeforePublication=dict(samples=0),actualSubmitAttempts=dict(samples=0))
        name='virtual-gamepad-samples.log'
        with ZipFile(io.BytesIO(),'w') as z:
            line=b'\xef\xbb\xbf'+json.dumps(dict(compact,note='a\u2028b'),ensure_ascii=False).encode()+b'\r\n'
            z.writestr(name+'.prev',line)
            z.writestr(name+'.previous',json.dumps(dict(compact,windowEndTick=31,hostAcceptedContent={})))
            z.writestr(name,json.dumps(dict(activity,windowEndTick=32)))
            z.writestr(name+'.1',json.dumps(dict(activity,hostAcceptedContent={})))
            result=reader['observed_activity'](z,(7,'123'),{1:(20,29)},export_tick=30)
            evidence=result['windowEvidenceV1']
            assert result['meaningfulFrames']==result['activeWindows']==result['sd64StickWindowsOverlapping']==0
            assert evidence['rows']==dict(restoredEmpty=1,endsAfterStart=2,unknownFrames=1)
            ref=evidence['firstByState']['restoredEmpty']
            assert ref['member']==name+'.prev' and ref['rawLineSha256']==hashlib.sha256(line).hexdigest()
        for patch in (dict(windowStartTick=True),dict(windowEndTick=2**64),dict(emptyChannelMaskV1=True),
                      dict(hostAcceptedContent=dict(samples=0,meaningfulFrames=1))):
            with ZipFile(io.BytesIO(),'w') as z:
                z.writestr(name,json.dumps(dict(compact,**patch)))
                try:
                    reader['observed_activity'](z,(7,'123'),{},export_tick=30)
                except ValueError:
                    pass
                else:
                    raise AssertionError('bad activity clock or compact mask accepted')
        for other in (name+'.previous',name.upper()):
            with ZipFile(io.BytesIO(),'w') as z:
                z.writestr(name,json.dumps(activity))
                z.writestr(other,json.dumps(compact))
                try:
                    reader['observed_activity'](z,(7,'123'),{},export_tick=30)
                except ValueError:
                    pass
                else:
                    raise AssertionError('ambiguous activity accepted')
        def window(t,a,b,j,frames):
            return dict(activity,windowStartTick=t,windowEndTick=t+1,
                        actualSubmitAttempts=dict(samples=a,meaningfulFrames=frames),
                        hostAcceptedContent=dict(samples=b,meaningfulFrames=frames),hostRejectedAttempts=j)
        with ZipFile(io.BytesIO(),'w') as z:
            records=[dict(compact,hostRejectedAttempts=0),window(1,5,0,5,0),window(2,4,3,1,0),
                     window(3,3,3,0,2),dict(activity,windowStartTick=5,windowEndTick=6)]
            z.writestr(name,'\n'.join(map(json.dumps,records)))
            z.writestr(name+'.prev',json.dumps(records[2]))
            result=reader['observed_activity'](z,(7,'123'),{},export_tick=30)
            evidence=result['windowEvidenceV1']['submissionV1']
            assert evidence['windows']==dict(noAttempts=1,allRejected=1,acceptedBelowThreshold=1,
                                              acceptedMeaningful=1,unreported=1)
            assert evidence['totals']==dict(attempts=12,accepted=6,rejected=6)
            assert evidence['firstByState']['allRejected']['line']==2
        def deck(t,**fields):
            return dict(dict(window(t,2,2,0,1),source='neptune-hid',contextKnown=True,
                             mixedSourceOrTargetWindow=False,contextTransitions=0,
                             physicalBeforePublication=dict(samples=1)),**fields)
        with ZipFile(io.BytesIO(),'w') as z:
            rows=[deck(1),deck(2,contextTransitions=1,mixedSourceOrTargetWindow=True),
                  deck(3,physicalBeforePublication=dict(samples=0)),deck(4,source='private'),
                  deck(5,contextTransitions=True),deck(6,mixedSourceOrTargetWindow=True),
                  deck(7,contextKnown=False),deck(8,physicalBeforePublication=dict(samples=True)),
                  dict(compact,source='neptune-hid',contextKnown=True,mixedSourceOrTargetWindow=False,
                       contextTransitions=0,hostRejectedAttempts=0)]
            z.writestr(name,'\n'.join(map(json.dumps,rows)))
            z.writestr(name+'.previous',json.dumps(rows[0]))
            result=reader['observed_activity'](z,(7,'123'),{},export_tick=30)
            ctx=result['windowEvidenceV1']['contextV1']['byState']
            assert {k:v['windows'] for k,v in ctx.items()}==dict(deckObserved=1,mixed=1,
                noPhysicalSamples=2,otherObserved=1,unknown=4)
            assert ctx['deckObserved']['totals']['accepted']==2 and ctx['mixed']['meaningfulFrames']==1
            assert ctx['noPhysicalSamples']['accountedWindows']==2
            assert sum(v['meaningfulFrames'] for v in ctx.values())==result['meaningfulFrames']==8
            assert 'private' not in json.dumps(result)
        # Coverage is retained even when no enabled Host window qualifies.
        physical=dict(samples=2,rawActiveFrames=2,meaningfulFrames=1,smallAnalogOnlyFrames=1)
        off=deck(2,virtualTargetEnabled=False,physicalBeforePublication=physical)
        with ZipFile(io.BytesIO(),'w') as z:
            cases=[off,dict(off,windowEndTick=31),dict(off,windowStartTick=True),dict(off,windowMs=10),
                   dict(off,writerPid=8),dict(off,virtualTargetEnabled=0),dict(off,emptyChannelMaskV1=True),
                   dict(off,contextTransitions=1,mixedSourceOrTargetWindow=True),
                   dict(off,physicalBeforePublication=dict(samples=0,haveLast=True)),
                   dict(off,physicalBeforePublication=dict(physical,meaningfulFrames=3)),
                   dict(off,physicalBeforePublication=dict(samples=1,rawActiveFrames=1,smallAnalogOnlyFrames=0)),
                   dict(off,physicalBeforePublication=dict(samples=1,meaningfulFrames=0))]
            raw=[json.dumps(r).encode()+b'\r\n' for r in cases]
            z.writestr(name,b''.join(raw)+raw[0].rstrip())
            z.writestr(name+'.1',raw[0])
            coverage={}
            assert reader['observed_activity'](z,(7,'123'),{},export_tick=30,coverage=coverage) is None
            states=coverage['members'][name]
            assert set(states)=={'other-or-unbound-writer','unknown-target','unterminated',
                *('target-disabled:'+k for k in ('deck-meaningful','after-start','invalid-clock',
                    'invalid-duration','invalid-mask','mixed','noPhysicalSamples','invalid-physical',
                    'deck-unknown-content','deck-below-threshold'))}
            assert all(group['rows']==1 for group in states.values())
            assert states['target-disabled:deck-meaningful']['first']['rawLineSha256']==hashlib.sha256(raw[0]).hexdigest()
            assert coverage['members'][name+'.1']['target-disabled:deck-meaningful']['rows']==1
        with ZipFile(io.BytesIO(),'w') as z:
            coverage={}
            assert reader['observed_activity'](z,(7,'123'),{},coverage=coverage) is None
            assert coverage['state']=='missing-carrier'
            assert coverage['disabledWindowsV1']==dict(state='missing-carrier')
        candidate=dict(off,windowMs=1,samplePowerGeneration=9,sourceAbsentObservations=0)
        def copies(a,b,tick=30):
            with ZipFile(io.BytesIO(),'w') as z:
                z.writestr(name,json.dumps(a)+'\n')
                z.writestr(name+'.1',json.dumps(b)+'\r\n')
                view={}
                reader['observed_activity'](z,(7,'123'),{},export_tick=tick,coverage=view)
                return view['disabledWindowsV1']
        unique=copies(candidate,dict(candidate,time='private'))['byState']['deck-meaningful']
        assert unique['windows']==1 and unique['rows']==2 and 'private' not in json.dumps(unique)
        assert copies(candidate,candidate,None)==dict(state='no-export-clock')
        assert copies(candidate,candidate,2)['byState']=={}
        assert copies(candidate,dict(candidate,writerPid=8))['byState']['deck-meaningful']['rows']==1
        assert 'incomplete-metadata' in copies(off,off)['byState']
        for changed in (dict(virtualTargetEnabled=True),dict(virtualTargetEnabled=None),
                        dict(samplePowerGeneration=10),dict(sourceAbsentObservations=True),
                        dict(source='private'),dict(windowMs=3),
                        dict(physicalBeforePublication=dict(physical,samples=3))):
            peer=dict(candidate,**changed)
            for a,b in ((candidate,peer),(peer,candidate)):
                states=copies(a,b)['byState']
                assert set(states)=={'conflict'} and 'private' not in json.dumps(states)
                issue=states['conflict']
                assert {issue[k]['member'] for k in ('first','contradiction')}=={name,name+'.1'}
        index=reader['_DisabledWindows']()
        index.limit=1
        for t in (1,2):
            index.add(dict(candidate,windowStartTick=t,windowEndTick=t+1),'target-disabled:deck-meaningful',{},30)
        assert index.report({name:{}},30)==dict(state='limit-exceeded')
        # A rejected key must not contribute to any aggregate or SDK overlap.
        on=dict(candidate,virtualTargetEnabled=True)
        survivor=deck(6)
        def review_enabled(rows):
            with ZipFile(io.BytesIO(),'w') as z:
                z.writestr(name,json.dumps(rows[0])+'\n')
                z.writestr(name+'.1',''.join(json.dumps(r)+'\n' for r in rows[1:]))
                view={}
                result=reader['observed_activity'](z,(7,'123'),{1:(2,2)},export_tick=30,coverage=view)
                return result,view['enabledIntegrityV1']
        for reason,peer in [('target-conflict',candidate),('target-conflict',dict(on,virtualTargetEnabled=0)),
                ('unknown-frames-copy',dict(on,hostAcceptedContent={})),
                ('invalid-duration',dict(on,windowMs=True)),('invalid-duration',dict(on,windowMs=2)),
                ('context-conflict',dict(on,samplePowerGeneration=10)),
                ('context-conflict',dict(on,connectedMask=3)),
                ('context-conflict',dict(on,physicalBeforePublication=dict(physical,samples=3)))]:
            for pair in ((on,peer),(peer,on)):
                result,review=review_enabled([*pair,survivor])
                assert review['retainedWindows']==1 and review['excluded'][reason]['windows']==1
                assert result['meaningfulFrames']==result['activeWindows']==1
                assert result['sd64StickWindowsOverlapping']==0
                evidence=result['windowEvidenceV1']
                assert evidence['submissionV1']['totals']==dict(attempts=2,accepted=2,rejected=0)
                assert evidence['contextV1']['byState']['deckObserved']['windows']==1
                assert evidence['submissionV1']['firstByState']['acceptedMeaningful']['line']==2
        for row,reason in [(dict(on,windowEndTick=2,windowMs=0),'invalid-duration'),
                           (dict(on,sourceAbsentObservations=False),'invalid-metadata')]:
            result,review=review_enabled([row])
            assert result is None and reason in review['excluded']
        cls=reader['_DisabledWindows']
        limit=cls.limit
        try:
            cls.limit=1
            result,review=review_enabled([on,survivor])
            assert result is None and review==dict(state='limit-exceeded')
        finally:
            cls.limit=limit
        def channels(accepted,attempted):
            return dict(window(1,4,3,1,1),hostAcceptedContent=accepted,actualSubmitAttempts=attempted)
        accepted=dict(samples=3,rawActiveFrames=2,meaningfulFrames=1,smallAnalogOnlyFrames=1,contentChanges=3)
        attempted=dict(samples=4,rawActiveFrames=3,meaningfulFrames=2,smallAnalogOnlyFrames=1,contentChanges=2)
        good=channels(accepted,attempted)
        def check_counts(records,valid):
            with ZipFile(io.BytesIO(),'w') as z:
                for member,r in zip([name,name+'.1',name+'.prev'],records,strict=False):
                    z.writestr(member,json.dumps(r)+'\n')
                try:
                    result=reader['observed_activity'](z,(7,'123'),{},export_tick=30)
                except ValueError:
                    if valid:raise
                else:
                    assert valid,'contradictory activity evidence accepted'
                    assert result['meaningfulFrames']==1 and result['activeWindows']==1
        check_counts([good,good],True)
        check_counts([good,dict(good,windowEndTick=31,hostAcceptedContent=dict(accepted,rawActiveFrames=0))],True)
        for bad in [channels(dict(accepted,rawActiveFrames=0),attempted),
                    channels(dict(accepted,smallAnalogOnlyFrames=False),attempted),
                    channels(dict(accepted,contentChanges=4),attempted),
                    channels(dict(accepted,rawActiveFrames=3,smallAnalogOnlyFrames=2),attempted),
                    channels(accepted,dict(attempted,rawActiveFrames=4,smallAnalogOnlyFrames=2)),
                    channels(dict(samples=3,meaningfulFrames=1,smallAnalogOnlyFrames=3),attempted),
                    channels(dict(meaningfulFrames=5),dict(samples=4))]:
            check_counts([bad],False)
        # Both are internally consistent; the retained copies disagree.
        alternate=channels(dict(accepted,rawActiveFrames=1,smallAnalogOnlyFrames=0),
                           dict(attempted,rawActiveFrames=2,smallAnalogOnlyFrames=0))
        check_counts([alternate],True)
        check_counts([good,alternate],False)
        check_counts([alternate,good],False)
        sparse=window(1,4,3,1,1)
        sparse['actualSubmitAttempts']['meaningfulFrames']=2
        check_counts([sparse,good],True)
        check_counts([good,sparse,alternate],False)
        check_counts([sparse,alternate,good],False)
        check_counts([dict(good,writerPid=8),alternate],True)
        check_counts([channels(dict(accepted,rawActiveFrames=1,smallAnalogOnlyFrames=0),
                               dict(attempted,rawActiveFrames=2,smallAnalogOnlyFrames=0))],True)
        for bad in (window(1,3,2,0,0),window(1,3,2,1,3),window(1,True,1,0,0),
                    dict(window(1,3,2,1,0),actualSubmitAttempts=dict(samples=3,meaningfulFrames=2))):
            with ZipFile(io.BytesIO(),'w') as z:
                z.writestr(name,json.dumps(bad))
                try:
                    reader['observed_activity'](z,(7,'123'),{},export_tick=30)
                except ValueError:
                    pass
                else:
                    raise AssertionError('inconsistent submission counts accepted')
    check_activity()
    op = dict(writer, id='7-30-1', startedTickMs='30')
    def check_operation(candidate):
        with ZipFile(io.BytesIO(), 'w') as archive:
            archive.writestr('YeManCC-export-manifest.txt',
                'processId=7\nappVersion=test\nexportOperation=' + json.dumps(candidate))
            return reader['export_identity'](archive)[1]
    assert check_operation(op)==op
    complete = dict(op, ordinal='1', schema=1,scope='admitted-ordinary-log-export;diagnostic-correlation-only')
    assert check_operation(complete) == complete
    for candidate in (None,[],{},dict(complete,scope='other'),dict(complete,ordinal=1),
                      dict(complete,startedTickMs=30),dict(complete,extra='a'*4096),
                      *({k:v for k,v in complete.items() if k!=omit} for omit in ('scope','schema','ordinal'))):
        try:
            check_operation(candidate)
        except ValueError:
            continue
        raise AssertionError('invalid versioned operation accepted')
    maximum = dict(complete, ordinal=str(2**64-1), id=f'7-30-{2**64-1}')
    assert check_operation(maximum) == maximum
    for change in [dict(id='8-30-1'), dict(id='7-31-1'), dict(id='7-30-2'),
                   dict(id='7-30-01'), dict(id='7-30-1-copy'), dict(id=7),
                   dict(ordinal=True), dict(ordinal='0', id='7-30-0'), dict(schema=True),
                   dict(ordinal=str(2**64), id=f'7-30-{2**64}'), dict(startedTickMs='030')]:
        try:
            check_operation(dict(complete, **change))
        except ValueError as exc:
            assert str(exc) == 'invalid export operation'
        else:
            raise AssertionError(change)
    for value in (0, 30, 2**64-1):
        assert reader['export_number'](value) == reader['export_number'](str(value)) == value
    for value in (False,True,1.0,1.5,-1,'+1',' 30','30.0','',2**64,str(2**64),None):
        try:
            reader['export_number'](value)
        except ValueError:
            pass
        else:
            raise AssertionError('ambiguous export boundary')

    for field, bad in [('writerPid', v) for v in (True, 7.0, '7', 0, -1, 2**32)] + [
            ('writerProcessCreation100ns', v) for v in ('0', '0123', ' 123', '1.23', 123, True, str(2**64))]:
        malformed = dict(op, **{field: bad})
        with ZipFile(io.BytesIO(), 'w') as z:
            z.writestr('YeManCC-export-manifest.txt',
                       f"processId={malformed['writerPid']}\nappVersion=test\nexportOperation=" + json.dumps(malformed))
            try:
                reader['export_identity'](z)
            except ValueError as error:
                assert str(error) == 'manifest writer identity'
            else:
                raise AssertionError('ambiguous process identity')
    for pid in (True, 1.0, '1'):
        assert not reader['matches_writer'](dict(writer, writerPid=pid), (1, '123'))
    assert not reader['matches_writer'](writer, (7, '124'))
    rows = [dict(writer, exportOperation=op, snapshotAvailable=True, busyDropsAtSnapshot=0)]
    binding = dict(runId='run', hostInstanceId='host', epoch=1, persona='elite', targetId='target',
                   requestId='frame-1', powerGeneration=1, configHash='hash', configRevision=1,
                   profileIdentity='profile')
    request = dict(requestId='frame-1', command='SUBMIT_FRAME', sequence=3, sampleSequence=1, monotonicTick=8)
    controls = dict(buttons=4096, backButtons=0, screenButtons=0, lx=0, ly=0, rx=0, ry=0, lt=0, rt=0)
    bound = dict(binding, commandSequence=3, sampleSequence=1, monotonicTick=8)
    witness = dict(outcome='returned', sample=dict(canonical=controls, request=bound, ordinal=1))
    receipt = dict(binding, command='SUBMIT_FRAME', sequence=3, status='frame-accepted', ok=True,
                   sdkFirstWitnesses=[witness])
    frame = dict(nativeReceiptJson=receipt, replayRequest=request, requestId='frame-1',
                 commandSequence=3, wireSampleSequence=1, wireMonotonicTick=8)
    for target, keys in (
        (frame, ('commandSequence', 'wireSampleSequence', 'wireMonotonicTick')),
        (request, ('sequence', 'sampleSequence', 'monotonicTick')),
        (receipt, ('sequence', 'epoch', 'powerGeneration', 'configRevision')),
        (bound, ('commandSequence', 'sampleSequence', 'monotonicTick', 'epoch', 'powerGeneration', 'configRevision')),
    ):
        for key in keys:
            value = target[key]
            for invalid in ([True, 1.0] if value == 1 else [float(value)]):
                target[key] = invalid
                try:
                    list(reader['sdk_receipts'](frame))
                except ValueError as error:
                    assert str(error) in ('invalid SDK sequence', 'invalid host binding counters')
                else:
                    raise AssertionError('ambiguous SDK counter admitted: ' + key)
                finally:
                    target[key] = value
    # Matching copies are not enough: all four sources can carry the same
    # out-of-contract identifier and would otherwise deduplicate together.
    def aligned(keys, good, bad):
        saved = [obj[key] for obj, key in keys]
        try:
            for value in (*good, *bad):
                for obj, key in keys:
                    obj[key] = value
                try:
                    assert len(list(reader['sdk_receipts'](frame))) == 1
                except ValueError:
                    assert value in bad
                else:
                    assert value in good, (keys[0][1], value)
        finally:
            for (obj, key), value in zip(keys, saved):
                obj[key] = value
    for group in (
        [(frame,'commandSequence'),(request,'sequence'),(receipt,'sequence'),(bound,'commandSequence')],
        [(frame,'wireSampleSequence'),(request,'sampleSequence'),(bound,'sampleSequence')],
        [(frame,'wireMonotonicTick'),(request,'monotonicTick'),(bound,'monotonicTick')],
        *([(receipt,key),(bound,key)] for key in ('epoch','powerGeneration','configRevision')),
    ):
        aligned(group, (1, 2**64-1), (0, -1, 2**64))
    aligned([(obj,'requestId') for obj in (frame,request,receipt,bound)],
            ('x'*160, '\U0001f3ae'*80), (1, True, '', 'a\x85b', 'x'*161, '\U0001f3ae'*81))
    for key, cap in (('runId',160), ('targetId',160), ('profileIdentity',96), ('persona',64)):
        aligned([(receipt,key),(bound,key)], ('x'*cap,), ('x'*(cap+1), 'abc\x00'))
    original = list(reader['sdk_receipts'](frame))
    def check_sdk_binding_scope():
        from copy import deepcopy
        candidate=deepcopy(frame)
        candidate.update(bindingCapturedBeforeRequest=True,bindingTruncated=False,requestJsonDecoded=True)
        candidate['replayRequest'].update(epoch=1,configRevision=1,persona='elite')
        sample=candidate['nativeReceiptJson']['sdkFirstWitnesses'][0]['sample']['request']
        sample['commandSequenceSource']='actual-command-envelope'
        assert list(reader['sdk_receipts'](candidate))==original
        for target,key,bad in [(candidate,'bindingTruncated',True),(candidate,'bindingTruncated',0),
                (candidate,'bindingCapturedBeforeRequest',False),(candidate,'requestJsonDecoded',1),
                (candidate,'gameConsumptionProven',True),(sample,'commandSequenceSource','last-context-only'),
                (sample,'commandSequenceSource',None),(candidate['replayRequest'],'epoch',True),
                (candidate['replayRequest'],'configRevision',1.0),(candidate['replayRequest'],'persona','other')]:
            prior=target.copy()
            target[key]=bad
            packets={}
            try:
                list(reader['sdk_receipts'](candidate,packets))
            except ValueError as exc:
                assert str(exc) in ('invalid SDK frame scope','SDK request binding mismatch') and not packets
            else:
                raise AssertionError('contradictory SDK binding admitted')
            finally:
                target.clear()
                target.update(prior)
    check_sdk_binding_scope()
    for ordinal in ('1', '01'):
        witness['sample']['ordinal'] = ordinal
        assert list(reader['sdk_receipts'](frame)) == original
    for ordinal in (True, 1.0, -1, 0, '0', '00', '1.0', ' 1', '1e0', '', None, 2**64, str(2**64)):
        witness['sample']['ordinal'] = ordinal
        try:
            list(reader['sdk_receipts'](frame))
        except ValueError as error:
            assert str(error) == 'invalid SDK ordinal'
        else:
            raise AssertionError('invalid SDK ordinal admitted')
    witness['sample']['ordinal'] = 1
    rows.append(dict(category='virtual-sdk-first-witness', capturedTickMs=10, firstSample=frame))
    elite = json.loads(json.dumps(frame))
    elite_sample = elite['nativeReceiptJson']['sdkFirstWitnesses'][0]['sample']
    elite_sample.pop('sdkArguments', None)
    elite_sample['canonical']['screenButtons'] = 1
    assert next(reader['sdk_receipts'](elite))[1]['nonzeroControls']
    elite_sample['canonical']['screenButtons'] = 2
    try:
        list(reader['sdk_receipts'](elite))
    except ValueError as error:
        assert str(error) == 'SDK controls unavailable'
    else:
        raise AssertionError('unsupported Elite screen button admitted')
    sd_frame = json.loads(json.dumps(frame))
    sd_receipt = sd_frame['nativeReceiptJson']
    sd_sample = sd_receipt['sdkFirstWitnesses'][0]['sample']
    sd_sample['request']['persona'] = sd_receipt['persona'] = 'steamdeck'
    sd_sample['sdkArguments'] = dict(arg, truncated=False)
    assert next(reader['sdk_receipts'](sd_frame))[1]['argumentCheck'] == 'sd64-integrity'
    sd_receipt['lockedCoreSha256'] = '8fe7bdb21ec497591f527b7b87c4bc7b41b45c35a06cc211a7a0dce48838ed2c'
    def check_sdk_coverage():
        from copy import deepcopy
        coverage = dict(emittedSamples=1, remainingSamples=0, processSampleLimit=256,
                        replyBudgetDeferralLimit=4, dropped=0, emissionFailures=0,
                        attemptAndReturnedSeparate=True, scope='response-emission-only;not-durable-native-receipt')
        def make():
            candidate = deepcopy(sd_frame)
            ack = candidate['nativeReceiptJson']
            ack['sdkFirstWitnessCoverage'] = dict(coverage)
            ack['sdkFirstWitnesses'][0].update(firstAttempt=True, firstReturned=True)
            return candidate, ack
        def reject(candidate):
            packets = {}
            try:
                list(reader['sdk_receipts'](candidate, packets))
            except ValueError as error:
                assert str(error) == 'invalid SDK witness coverage' and not packets
            else:
                raise AssertionError('invalid witness coverage admitted')
        for first,suffix,label in [(True,'attempt','attempt'),(False,'return-candidate','returnCandidate')]:
            candidate,ack=make()
            item=ack['sdkFirstWitnesses'][0]
            item['firstAttempt']=first
            prefix='first-controls-nonzero-' if any(item['sample']['canonical'].values()) else 'first-controls-zero-'
            item['sample'].update(selection=prefix+suffix,reason='live-frame')
            evidence=next(reader['sdk_receipts'](candidate))[1]['selectionV1']
            assert evidence['selection']==label and evidence['reasonClass']=='liveFrame'
            assert evidence['firstAttempt'] is first and evidence['firstReturned'] is True
            opposite='first-controls-zero-' if prefix=='first-controls-nonzero-' else 'first-controls-nonzero-'
            for bad in (opposite+suffix,prefix+('attempt' if not first else 'return-candidate'),None,True):
                item['sample']['selection']=bad
                packets={}
                try:
                    list(reader['sdk_receipts'](candidate,packets))
                except ValueError as exc:
                    assert str(exc)=='invalid SDK selection' and not packets
                else:
                    raise AssertionError('contradictory SDK selection admitted')
        candidate, ack = make()
        earlier=ack['sdkFirstWitnesses'][0]['sample']['request']
        earlier.update(commandSequenceSource='actual-command-envelope',commandSequence=2,
                       monotonicTick=7,requestId='prior-command')
        packets={}
        try:
            list(reader['sdk_receipts'](candidate,packets))
        except reader['_EarlierSdkCommand']:
            assert not packets
        else:
            raise AssertionError('earlier SDK packet queued against current command')
        candidate, ack = make()
        ack['sdkFirstWitnesses'] *= 2
        reject(candidate)
        candidate, ack = make()
        ack['sdkFirstWitnesses'] = []
        reject(candidate)
        ack['sdkFirstWitnessCoverage']['emittedSamples'] = 0
        assert not list(reader['sdk_receipts'](candidate, {}))
        ack['sdkFirstWitnessCoverage']['remainingSamples']=1
        reject(candidate)
        for field, value in [('processSampleLimit',True),('replyBudgetDeferralLimit',0),('emittedSamples', True), ('remainingSamples', -1),
                             ('remainingSamples', 16), ('dropped', 0.0), ('emissionFailures', False),
                             ('scope', 'driver'), ('attemptAndReturnedSeparate', 1)]:
            candidate, ack = make()
            ack['sdkFirstWitnessCoverage'][field] = value
            reject(candidate)
        for first, returned, outcome, valid in [(False, True, 'returned', True), (True, False, 'threw', True),
                (0, True, 'returned', False), (False, False, 'returned', False), (True, True, 'threw', False)]:
            candidate, ack = make()
            ack['sdkFirstWitnesses'][0].update(firstAttempt=first, firstReturned=returned, outcome=outcome)
            if valid:
                packets = {}
                assert len(list(reader['sdk_receipts'](candidate, packets))) == len(packets) == 1
            else:
                reject(candidate)
        for bad_status in (None, '', True, 1, [], {}, 'frame\naccepted', 'frame-rejected'):
            candidate, ack = make()
            if bad_status is None:
                del ack['status']
            else:
                ack['status'] = bad_status
            packets = {('prior',): b'keep'}
            try:
                list(reader['sdk_receipts'](candidate, packets))
            except ValueError as error:
                assert str(error) == 'invalid SDK host status'
                assert packets == {('prior',): b'keep'}, 'invalid status changed SDK queue'
            else:
                raise AssertionError('invalid SDK status admitted')
        candidate, ack = make()
        ack['ok'] = False
        try:
            list(reader['sdk_receipts'](candidate, packets))
        except ValueError as error:
            assert str(error) == 'invalid SDK host status' and packets == {('prior',): b'keep'}
        else:
            raise AssertionError('accepted frame with failed host status')
        ack['status'] = 'frame-rejected'
        rejected = next(reader['sdk_receipts'](candidate))[1]
        assert rejected['hostOk'] is False and rejected['sdkOutcome'] == 'returned'
        candidate, ack = make()
        args = ack['sdkFirstWitnesses'][0]['sample']['sdkArguments']
        args['diagnostic'] = float('nan')
        packets = {}
        try:
            list(reader['sdk_receipts'](candidate, packets))
        except ValueError:
            assert not packets, 'invalid evidence changed SDK queue'
        else:
            raise AssertionError('unserializable SDK evidence admitted')
        del args['diagnostic']
        original = list(reader['sdk_receipts'](candidate, packets))
        assert len(packets) == 1 and list(reader['sdk_receipts'](candidate, packets)) == original
        identity = original[0][0]
        packets[identity] = b'prior argument'
        try:
            list(reader['sdk_receipts'](candidate, packets))
        except ValueError as exc:
            assert str(exc) == 'Conflicting SDK argument' and packets == {identity: b'prior argument'}
        else:
            raise AssertionError('conflicting SDK packet overwritten')
    check_sdk_coverage()
    sdk_witness = sd_receipt['sdkFirstWitnesses'][0]
    sdk_witness['scope'] = 'SDK-call-only;not-driver/game/physical-feel-proof'
    for key in ('driverDeliveryProven', 'steamConsumptionProven', 'gameConsumptionProven'):
        sd_sample[key] = False
    checked = next(reader['sdk_receipts'](sd_frame))[1]
    assert all(checked[k] is False for k in ('driver', 'steam', 'game'))
    for target, field, invalid in [
            (sd_receipt, 'ok', 1), (sdk_witness, 'outcome', 'delivered'),
            (sdk_witness, 'scope', 'driver-proof'), (sdk_witness, 'outcome', None),
            *[(sd_sample, key, value) for key in ('driverDeliveryProven', 'steamConsumptionProven',
                                                    'gameConsumptionProven') for value in (True, 0, 'false')]]:
        saved, target[field] = target[field], invalid
        packets = {}
        try:
            list(reader['sdk_receipts'](sd_frame, packets))
        except ValueError as error:
            assert str(error) == 'invalid SDK witness scope' and not packets
        else:
            raise AssertionError('unsupported SDK proof admitted: '+field)
        finally:
            target[field] = saved
    sdk_witness['outcome'] = 'threw'
    assert next(reader['sdk_receipts'](sd_frame))[1]['sdkOutcome'] == 'threw'
    sdk_witness['outcome'] = 'returned'
    for key, invalid in (('buttons', 65536), ('buttons', 1.0), ('backButtons', 16),
                         ('screenButtons', 64), ('lx', 10**400), ('ly', -1.01),
                         ('rx', True), ('ry', float('nan')), ('lt', -.01), ('rt', 1.01)):
        canonical = sd_sample['canonical']
        saved, canonical[key] = canonical[key], invalid
        packets = []
        try:
            list(reader['sdk_receipts'](sd_frame, packets))
        except ValueError as error:
            assert str(error) == 'SDK controls unavailable' and not packets
        else:
            raise AssertionError('invalid SD64 control admitted: '+key)
        finally:
            canonical[key] = saved
    assert next(reader['sdk_receipts'](sd_frame))[1]['argumentCheck'] == 'sd64-integrity'
    sd_sample['sdkArguments']['truncated'] = True
    try:
        list(reader['sdk_receipts'](sd_frame))
    except ValueError as error:
        assert 'Incomplete SD64' in str(error)
    else:
        raise AssertionError('Partial SD64 accepted during read-only inspection')
    def check_creation():
        from copy import deepcopy
        local='b'*32
        token='target-creation:v1:'+local+':'
        life=dict(schema=1,version=1,source='caller-confirmed-sdk-target-object-lifecycle',
                  scope='host-local-SDK-object-creation-lifetime-diagnostic-only',state='live',
                  reason='sdk-object-created',closed=False,disabled=False,osIncarnationProven=False,
                  sdkOwnershipProven=False,steamConsumptionProven=False,gameInputUnverified=True,
                  protocolTupleIncluded=False,namespace='target-creation-local:v1:'+local,
                  attemptOrdinal='3',creationOrdinal='2',lifetimeToken=token+'2',
                  closedCreationOrdinal='1',closedLifetimeToken=token+'1')
        candidate=deepcopy(frame)
        sample=candidate['nativeReceiptJson']['sdkFirstWitnesses'][0]['sample']
        sample.update(lifetimeKnown=True,lifetimeSnapshotScope='captured-at-create;closed-is-not-current-dispose-result',
                      targetCreationLifetimeEvidence=life)
        key,ev=next(reader['sdk_receipts'](candidate))
        assert ev['creationV1']['state']=='atCreation' and local not in json.dumps(ev)
        sample['targetCreationLifetimeEvidence']=dict(life,creationOrdinal='3',lifetimeToken=token+'3')
        other_key,other=next(reader['sdk_receipts'](candidate))
        assert key==other_key and ev!=other  # same command cannot silently acquire a different creation
        for patch in (dict(closed=True),dict(schema=True),dict(creationOrdinal='02'),dict(attemptOrdinal='1'),
                      dict(lifetimeToken=token+'1'),dict(closedLifetimeToken=token+'2'),
                      dict(osIncarnationProven=True),dict(sdkOwnershipProven=0),dict(gameInputUnverified=False)):
            sample['targetCreationLifetimeEvidence']=dict(life,**patch)
            packets={}
            try:
                list(reader['sdk_receipts'](candidate,packets))
            except ValueError as exc:
                assert str(exc)=='invalid SDK creation snapshot' and not packets
            else:
                raise AssertionError('contradictory SDK creation admitted')
        sample.update(lifetimeKnown=False,targetCreationLifetimeEvidence=None)
        assert next(reader['sdk_receipts'](candidate))[1]['creationV1']=={'state':'unknown'}
        assert next(reader['sdk_receipts'](frame))[1]['creationV1']=={'state':'unreported'}
    def check_creation_history():
        seen={}
        def observe(expected,tokens,*,birth='123',binding='a',commit=True):
            entries={('run','host',binding):{token:dict(line=i) for i,token in enumerate(tokens,1)}}
            view,changes=reader['_creation_history'](entries,(7,birth),'export-'+tokens,seen)
            assert view['bindingTokenPairs']==expected,view
            if commit:
                seen.update(changes)
            return view['firstByState']
        observe({'firstObservedBinding':2},'ab')
        observe({'differentFromPrior':1},'c',commit=False)
        refs=observe({'differentFromPrior':1,'seenEarlier':1},'cb')
        assert refs['seenEarlier']['prior']==dict(line=2,export='export-ab')
        assert refs['differentFromPrior']['prior']==dict(line=1,export='export-ab')
        refs['seenEarlier']['prior']['line']=77
        assert observe({'seenEarlier':2},'bc')['seenEarlier']['prior']['line']==2
        observe({'firstObservedBinding':1},'a',birth='124')
        observe({'firstObservedBinding':1},'a',binding='other')
    check_creation_history()
    check_creation()
    first_key, first_value = next(reader['sdk_receipts'](frame))
    for field, changed in [('targetId','target-b'),('configHash','hash-b'),('configRevision',2),
                           ('powerGeneration',2),('profileIdentity','alternate'),('persona','steamdeck')]:
        second = json.loads(json.dumps(frame))
        second['nativeReceiptJson'][field] = changed
        second['nativeReceiptJson']['sdkFirstWitnesses'][0]['sample']['request'][field] = changed
        assert next(reader['sdk_receipts'](second))[0] != first_key
    changed = json.loads(json.dumps(frame))
    changed['nativeReceiptJson']['sdkFirstWitnesses'][0]['sample']['canonical']['buttons'] = 8192
    key2, value2 = next(reader['sdk_receipts'](changed))
    assert key2 == first_key and value2['witnessSha256'] != first_value['witnessSha256']
    for key in ('hostInstanceId', 'requestId', 'sampleSequence', 'commandSequence', 'monotonicTick'):
        original = bound[key]
        bound[key] = 'mismatch'
        try:
            list(reader['sdk_receipts'](frame))
        except ValueError:
            pass
        else:
            raise AssertionError(key)
        bound[key] = original
    for tick, rid, stage in [(10, 1, 'final'), (15, 2, 'inspection'), (20, 2, 'final')]:
        producer = dict(requestId=rid, stage=stage, persona='disabled', outcome='success',
                        resultScope='local-switch-verification')
        rows.append(dict(category='virtual-step-witness', capturedTickMs=tick,
                         firstSample=dict(observedFrom='input-host-switch-verification', producer=producer)))
    base = dict(writer, kind='sample', inputSource='neptune-hid', connected=True,
                busTick=1, lx=0, ly=0, rx=0, ry=0, lt=0, rt=0)
    samples = [dict(base, t=t, busTick=t, slot=0, buttons=int(t == 12), lx=int(t == 30))
               for t in (10, 11, 12, 13, 15, 20, 21, 30, 31)]
    samples.append(dict(base, t=12, buttons=0, writerProcessCreation100ns='124'))
    for field, bad in [('t', True), ('busTick', 10.0), ('connected', 1), ('slot', False),
                       ('buttons', 65536), ('lt', -1), ('rt', 256), ('lx', -32769),
                       ('ly', 32768), ('rx', False), ('ry', 0.0)]:
        with ZipFile(io.BytesIO(), 'w') as archive:
            archive.writestr('input-capture.jsonl', json.dumps(dict(samples[0], **{field: bad})))
            capture, powers = {}, {}
            try:
                reader['read_input'](archive, (7, '123'), 30, capture=capture, powers=powers)
            except ValueError as exc:
                assert 'invalid input' in str(exc)
            else:
                raise AssertionError(field)
            assert not capture and not powers
    with ZipFile(io.BytesIO(),'w') as z:
        notice=dict(writer,kind='sample-queue-drop',reason='diagnostic-writer-backlog',t=30,dropped=152)
        backlog={}
        assert reader['read_input'](z,(7,'123'),30,backlog=backlog) is None
        assert backlog['members']==0 and backlog['reportedAcrossRows'] is None
        z.writestr('input-capture.jsonl.prev',json.dumps(dict(notice,t=29,dropped=77)))
        rows_drop=[notice,dict(notice,dropped=324),dict(notice,t=31),dict(notice,writerPid=8),
                   dict(notice,writerProcessCreation100ns='124')]
        z.writestr('input-capture.jsonl','\n'.join(map(json.dumps,rows_drop)))
        assert reader['read_input'](z,(7,'123'),30,backlog=backlog) is None
        assert backlog['members']==2 and backlog['reportedAcrossRows']==553 and backlog['noticeRows']==3
        boundary=backlog['noticeLineBoundaryV1']
        assert boundary['completeRows']==2 and boundary['completeReportedSlots']==476
        assert boundary['unterminatedRows']==1 and boundary['unterminatedReportedSlots']==77
        assert set(boundary['tails'])=={'input-capture.jsonl.prev'}
        assert boundary['tails']['input-capture.jsonl.prev']['lfTerminated'] is False
        assert backlog['afterExportRows']==1 and not backlog['repeatedRows'] and not backlog['invalidRows']
        assert not backlog['deviceLossProven'] and not backlog['completeHistoryProven']
        assert backlog['noticeWindowV1']['retainedVsDrained']=='unverifiedSnapshot'
    with ZipFile(io.BytesIO(),'w') as z:
        for suffix,row in [('',notice),('.prev',dict(notice,t=31)),('.1',dict(notice,dropped=True))]:
            z.writestr('input-capture.jsonl'+suffix,json.dumps(row))
        local={}
        reader['read_input'](z,(7,'123'),30,backlog=local)
        boundary=local['noticeLineBoundaryV1']
        assert boundary['completeRows']==0 and boundary['completeReportedSlots'] is None
        assert boundary['unterminatedRows']==1 and boundary['unterminatedReportedSlots']==152
        assert boundary['tails']['input-capture.jsonl.prev']['state']=='after-start'
        assert boundary['tails']['input-capture.jsonl.1']['state']=='invalid'
        assert local['noticeWindowV1']['completeLinesOnlyV1']==dict(state='no-complete-notice')
    for reverse in (False,True):
        with ZipFile(io.BytesIO(),'w') as z:
            notice_records=[json.dumps(dict(notice,dropped=3,evictionBatchV1=1)).encode()+b'\r\n',
                  json.dumps(dict(notice,dropped=2,evictionBatchV1=2)).encode()]
            if reverse:
                notice_records.reverse()
            z.writestr('input-capture.jsonl.prev',notice_records[0])
            z.writestr('input-capture.jsonl',notice_records[1])
            local=dict(queueSnapshot=dict(status='writer-bound',snapshotTickMs=32,drainCounterSaturated=False,
                evictionsTakenByDrains=5,evictionBatchesV1=dict(affected=2,peakSlots=3)))
            reader['read_input'](z,(7,'123'),30,backlog=local)
            all_rows=local['noticeWindowV1']
            assert all_rows['retainedVsDrained']=='equal'
            assert all_rows['evictionBatchV1']['state']=='allOrdinalsObserved'
            lf_window=all_rows['completeLinesOnlyV1']
            assert lf_window['retainedVsDrained']=='below' and lf_window['throughSnapshotSlots']==3
            assert lf_window['evictionBatchV1']['state']=='partial'
            assert lf_window['evictionBatchV1']['distinctThroughSnapshot']==1
            assert 'completeLinesOnlyV1' not in lf_window
    with ZipFile(io.BytesIO(),'w') as z:
        name='input-capture.jsonl.previous'
        raw=b'\xef\xbb\xbf'+b''.join(json.dumps(dict(notice,t=t,dropped=t)).encode()+b'\r\n'
                                     for t in (29,30,31,32,33))
        z.writestr(name,raw)
        def compare(tick,total,saturated=False):
            view=dict(queueSnapshot=dict(status='writer-bound',snapshotTickMs=tick,
                      evictionsTakenByDrains=total,drainCounterSaturated=saturated))
            reader['read_input'](z,(7,'123'),30,backlog=view)
            assert view['reportedAcrossRows']==59 and view['afterExportRows']==(4 if 'input-capture.jsonl' in z.namelist() else 3)
            return view['noticeWindowV1']
        v=compare(32,122)
        assert v['retainedVsDrained']=='equal' and v['throughSnapshotSlots']==122
        assert v['slotsAcrossRows']==dict(beforeStart=29,atStart=30,beforeSnapshot=31,atSnapshot=32,afterSnapshot=33)
        for ref in v['firstByPeriod'].values():
            start=ref['byteOffset']
            assert hashlib.sha256(raw[start:start+ref['byteLength']]).hexdigest()==ref['rawLineSha256']
        assert compare(30,60)['rows']['atStartAndSnapshot']==1
        assert compare(30,60)['retainedVsDrained']=='below'
        assert compare(30,58)['retainedVsDrained']=='above'
        assert compare(30,59,True)['retainedVsDrained']=='saturated'
        z.writestr('input-capture.jsonl',json.dumps(dict(notice,t=33,dropped=True)))
        assert compare(32,122)['retainedVsDrained']=='invalidNotice'
    with ZipFile(io.BytesIO(),'w') as z:
        def batch_notice(ordinal,tick=30,dropped=3):
            return dict(notice,t=tick,dropped=dropped,evictionBatchV1=ordinal)
        def batch_view(rows,previous=(),total=7,affected=3,peak=3,saturated=False,**fields):
            view=dict(queueSnapshot=dict(status='writer-bound',snapshotTickMs=32,drainCounterSaturated=saturated,
                evictionsTakenByDrains=total,evictionBatchesV1=dict(affected=affected,peakSlots=peak),**fields))
            with ZipFile(io.BytesIO(),'w') as log:
                if previous:
                    log.writestr('input-capture.jsonl.prev',b'\xef\xbb\xbf'+b''.join(
                        json.dumps(item).encode()+b'\r\n' for item in previous))
                log.writestr('input-capture.jsonl','\n'.join(map(json.dumps,rows)))
                reader['read_input'](log,(7,'123'),30,backlog=view)
            return view['noticeWindowV1']['evictionBatchV1']
        first_notice=batch_notice(1)
        def retention(rows,skip=0,active=0,**errors):
            failed=dict.fromkeys(('no-path','stream-open-or-tail','stream-not-ready','stream-write',
                                  'stream-flush','append-threw'),0)
            failed.update(errors)
            return batch_view(rows,activeDrainBatches=active,evictionNoticeFailuresV1=failed,
                              queueClearV1=dict(takenDropNoticesSkipped=skip))['noticeCoverageV1']
        pair=[first_notice,batch_notice(2)]
        for failure in ('stream-write','stream-flush','append-threw'):
            coverage=retention(pair,**{failure:1})
            assert coverage['observedWithoutError']==dict(minimum=1,maximum=2)
            assert coverage['unobservedWithoutError']==dict(minimum=0,maximum=1)
        for failure in ('no-path','stream-open-or-tail','stream-not-ready'):
            coverage=retention(pair,**{failure:1})
            assert coverage['observedWithoutError']==dict(minimum=2,maximum=2)
            assert retention(pair,skip=1,**{failure:1})['state']=='more-notices-than-possible-writes'
        assert retention([],skip=1)['unobservedWithoutError']==dict(minimum=2,maximum=2)
        assert retention([batch_notice(1,33)])['state']=='settled-clock-conflict'
        late=batch_notice(1,33)
        assert batch_view([late],activeDrainBatches=0)['state']=='inconsistent'
        assert batch_view([late,late],activeDrainBatches=1)['state']=='partial'
        excess=batch_view([late,batch_notice(2,34),dict(notice,t=33,dropped=1)],activeDrainBatches=1)
        assert excess['state']=='inconsistent'
        assert excess['noticeCoverageV1']==dict(state='late-notices-exceed-active',distinctLate=2,activeDrainBatches=1)
        assert batch_view([batch_notice(1,32)],activeDrainBatches=0)['state']=='partial'
        assert retention([batch_notice(1,33)],active=1)==dict(state='active-batches-unsettled')
        assert retention([first_notice,first_notice,batch_notice(4,33)])['observedWithoutError']==dict(minimum=1,maximum=1)
        batch=batch_view([first_notice,batch_notice(2),batch_notice(3,34,1),batch_notice(4,32)], [first_notice])
        assert batch['state']=='allOrdinalsObserved' and batch['distinctThroughSnapshot']==3
        assert batch['slotsThroughSnapshot']==7 and batch['rows']==dict(
            throughSnapshot=2,noticeLater=1,detachedAfterSnapshot=1,repeated=1)
        assert batch['firstByState']['noticeLater']['line']==3
        assert not batch['ordinalGapsV1']['unobservedOrdinals']
        assert batch['drainedSubsetsV1']['extraCopies']['state']=='unreportedSnapshot'
        def subsets(rows,folds=20,context=2,**kw):
            return batch_view(rows,previous=[packed_first],neptuneEvictedFoldsV1=dict(drained=folds),
                contextEvictionsV1=dict(drainedSlots=context),**kw)['drainedSubsetsV1']
        packed_first=dict(first_notice,neptuneExtraCopiesDroppedV1=17,contextSlotsDroppedV1=1)
        second=dict(batch_notice(2),neptuneExtraCopiesDroppedV1=3,contextSlotsDroppedV1=1)
        last=dict(batch_notice(3,33,1),neptuneExtraCopiesDroppedV1=0,contextSlotsDroppedV1=0)
        post=dict(batch_notice(4,32),neptuneExtraCopiesDroppedV1=30,contextSlotsDroppedV1=1)
        def sources(value,lifetime=4):
            a=dict(packed_first,neptuneSlotsDroppedV1=value)
            return batch_view([a,dict(second,neptuneSlotsDroppedV1=1),dict(last,neptuneSlotsDroppedV1=0),
                dict(post,neptuneSlotsDroppedV1=3)],previous=[a],neptuneSlotsEvictedV1=lifetime,
                evictionsSinceLastDrainOrReset=1,queueClearV1=dict(queuedEvictionsRemoved=0),
                queueStartupResetV1=dict(queuedEvictionsRemoved=0))['neptuneSlotNoticesV1']
        assert sources(2)==dict(state='covered',reportedBatches=3,neptuneSlots=3,otherSlots=4,foldConflicts=0)
        assert sources(1)['foldConflicts']==1
        def check_paired_loss():
            a=dict(packed_first,neptuneSlotsDroppedV1=2)
            b=dict(second,neptuneSlotsDroppedV1=1)
            c=dict(last,neptuneSlotsDroppedV1=0)
            def loss(rows,previous=(),**kw):
                return batch_view(rows,previous,**kw).get('neptunePairedLossV1')
            for rows in ([a,b,c,dict(post,neptuneSlotsDroppedV1=2)],[c,b,a]):
                observed=loss(rows,[a])
                assert observed['state']=='covered' and observed['batches']==3
                assert (observed['slots'],observed['extraCopies'],observed['offers'])==(3,20,23)
                peak=observed['peak']
                assert (peak['ordinal'],peak['slots'],peak['offers'])==(1,2,19)
                assert peak['notice']['rawLineSha256']==hashlib.sha256((json.dumps(a)+
                    ('\n' if rows[0]==a else '')).encode()).hexdigest()
            split=loss([a,second,c])
            assert split['state']=='partial' and split['offers']==19 and split['batches']==2
            assert loss([a,dict(b,neptuneExtraCopiesDroppedV1=16),c])==dict(state='inconsistent')
            assert loss([dict(a,contextSlotsDroppedV1=2),b,c])==dict(state='inconsistent')
            assert loss([a,b,c],saturated=True)==dict(state='saturated')
            assert loss([a,b,c,dict(a,t=31)]) is None
            assert loss([first_notice,second,last]) is None
            assert loss([dict(a,neptuneSlotsDroppedV1=True),b,c])==dict(state='invalidNotice')
            assert loss([dict(a,neptuneExtraCopiesDroppedV1=True),b,c])==dict(state='invalidNotice')
            assert loss([dict(a,neptuneExtraCopiesDroppedV1=0,neptuneSlotsDroppedV1=0)])['offers']==0
        check_paired_loss()
        assert sources(True)['state']==sources(4)['state']=='invalidNotice'
        assert sources(2,2)['state']==sources(2,5)['state']=='inconsistent'
        def joint(rows,lifetime,drained=20,pending=0):
            return batch_view(rows,neptuneSlotsEvictedV1=lifetime,evictionsSinceLastDrainOrReset=1,
                queueClearV1=dict(queuedEvictionsRemoved=0),queueStartupResetV1=dict(queuedEvictionsRemoved=0),
                neptuneExtraCopiesDroppedV1=pending,neptuneEvictedFoldsV1=dict(
                    drained=drained,cleared=0,startupReset=0))['neptuneSlotNoticesV1']
        paired=dict(packed_first,neptuneSlotsDroppedV1=3)
        one=dict(batch_notice(2),neptuneSlotsDroppedV1=1)
        zero=dict(batch_notice(2),neptuneSlotsDroppedV1=0)
        assert joint([paired,second,last],3)['conflictV1']=='insufficient-neptune-slots'
        assert joint([paired,one,last],4)['minimumDrainedNeptuneSlotsV1']==4
        assert joint([paired,one,last],4,pending=1)['conflictV1']=='insufficient-neptune-slots'
        assert joint([paired,one,last],5,pending=1)['state']=='partial'
        assert joint([paired,zero,last],3)['conflictV1']=='unplaceable-drained-folds'
        assert joint([paired,zero],4)['minimumDrainedNeptuneSlotsV1']==4
        assert joint([paired,zero],4,drained=33)['state']=='inconsistent'
        assert joint([paired,one],4,drained=32)['state']=='partial'
        assert joint([paired,one],4,drained=33)['state']=='inconsistent'
        full=subsets([post,last,packed_first,second])
        for field,amount in [('extraCopies',20),('contextSlots',2)]:
            assert full[field]['state']=='matched' and full[field]['reportedValue']==amount
            assert full[field]['reportedBatches']==3 and full[field]['coveredSlots']==7
        assert full['extraCopies']['minimumDrainedNeptuneSlotsV1']==3
        # 20 folds fit two slots in aggregate, but 17 and 3 in separate
        # detached batches require three, even with a repeated volume.
        def slots_view(rows,slots,cleared=0,reset=0,pending=0):
            return batch_view(rows,previous=[packed_first],neptuneSlotsEvictedV1=slots,
                neptuneExtraCopiesDroppedV1=pending,neptuneEvictedFoldsV1=dict(
                    drained=20,cleared=cleared,startupReset=reset))['drainedSubsetsV1']['extraCopies']
        assert slots_view([packed_first,second,last],3)['state']=='matched'
        for retained in ([],[second],[second,last]):
            fault=slots_view(retained,2)
            assert fault['state']=='inconsistent' and fault['conflictV1']=='insufficient-neptune-slots'
            assert slots_view(retained,5,1,1,1)['state']=='inconsistent'
            assert slots_view(retained,6,1,1,1)['minimumDrainedNeptuneSlotsV1']==3
        assert subsets([second])['extraCopies']['state']=='partial'
        assert subsets([second],folds=35)['extraCopies']['uncoveredSlots']==1
        assert subsets([second],folds=36)['extraCopies']['state']=='inconsistent'
        assert subsets([second,last],folds=19)['extraCopies']['state']=='inconsistent'
        assert subsets([second,last],context=3)['contextSlots']['state']=='inconsistent'
        assert subsets([second,last],saturated=True)['extraCopies']['state']=='saturated'
        broken=subsets([second,dict(last,neptuneExtraCopiesDroppedV1=True)])
        assert broken['extraCopies']['state']=='invalidNotice' and broken['contextSlots']['state']=='matched'
        missing=subsets([second,batch_notice(3,33,1)])
        assert missing['contextSlots']['state']==missing['extraCopies']['state']=='partial'
        sparse=batch_view([batch_notice(6),batch_notice(2),batch_notice(9,34),batch_notice(11,34)],
                          [batch_notice(4),batch_notice(2)],total=23,affected=10)
        gaps=sparse['ordinalGapsV1']
        assert gaps['byPosition']==dict(prefix=1,interior=4,suffix=1) and gaps['ranges']==5
        assert gaps['unobservedOrdinals']==6 and sparse['distinctThroughSnapshot']==4
        between=gaps['firstRangeByPosition']['interior']
        assert between['firstOrdinal']==between['lastOrdinal']==3
        assert between['left']['line']==2 and between['right']['line']==1
        assert between['left']['member']==between['right']['member']=='input-capture.jsonl.prev'
        assert gaps['firstRangeByPosition']['suffix']['left']['line']==3
        assert batch_view([],total=0,affected=0,peak=0)['ordinalGapsV1']['ranges']==0
        assert batch_view([batch_notice(4,33)])['ordinalGapsV1']['byPosition']==dict(noneObserved=3)
        huge=2**53-2
        assert batch_view([batch_notice(huge,dropped=1)],total=huge,affected=huge,peak=1)[
            'ordinalGapsV1']['unobservedOrdinals']==huge-1
        for uncertain in (batch_view([notice]),batch_view([batch_notice(2**53-1)]),
                          batch_view([first_notice],saturated=True),
                          batch_view([first_notice,batch_notice(1,31)])):
            assert 'ordinalGapsV1' not in uncertain
        assert batch_view([first_notice])['state']=='partial'
        assert batch_view([first_notice,batch_notice(1,31)])['state']=='inconsistent'
        assert batch_view([batch_notice(4,31)])['rows']=={'clockConflict':1}
        assert batch_view([batch_notice(2,31,4)])['rows']=={'peakConflict':1}
        assert batch_view([batch_notice(True)])['state']=='inconsistent'
        assert batch_view([batch_notice(2**53-1)])['state']=='partial'
        assert batch_view([first_notice,batch_notice(2)],total=6)['state']=='inconsistent'
        assert batch_view([batch_notice(n,33) for n in range(1,1026)])['state']=='indexLimit'
        malformed=[dict(notice,dropped=n) for n in (0,-1,True,2**64,1.0)]
        malformed.extend((dict(notice,t=False),dict(notice,reason='other')))
        z.writestr('input-capture.jsonl','\n'.join(map(json.dumps,[notice,notice,*malformed,*[dict(notice,t=i) for i in range(10)]])))
        reader['read_input'](z,(7,'123'),30,backlog=backlog)
        assert backlog['invalidRows']==7 and backlog['repeatedRows']==1 and len(backlog['examples'])==8
        z.writestr('input-capture.jsonl.prev','\n'.join(json.dumps(dict(notice,t=i)) for i in range(1025)))
        reader['read_input'](z,(7,'123'),1024,backlog=backlog)
        assert backlog['fingerprintLimitReached'] and backlog['repeatedRows'] is None
        assert backlog['noticeRows']==1037 and backlog['reportedAcrossRows']==1037*152
    stages=dict.fromkeys(('stream-open-or-tail','stream-not-ready','stream-write','stream-flush',
                          'export-flush','export-flush-exception'),0)
    rotation=dict(replaced=287,closeFailures=0,replaceFailures=0,lastAttemptFailed=False)
    receipt=dict(schema='ymcc.input-capture-log-failures/1',writerPid=7,writerLifetimeKnown=False,
        completeHistoryProven=False,serializationExceptionsCounted=False,streamOpen=False,streamGood=True,
        counterLimit=2**53-1,counterSaturated=False,countsByStage=stages,failureObservations=0,rotationV1=rotation,
        scope='current-Native-input-capture-IO-failure-observations;not-lost-row-or-complete-delivery-proof')
    flush=dict(schemaVersion=1,ok=True,scope='current-open-stream-only;not-sample-queue-drain-snapshot-or-durable-proof')
    def io_result(change,flush_row=flush,operation=op):
        return reader['capture_io_evidence'](dict(exportOperation=operation,inputCaptureStreamFlush=flush_row,
            inputCaptureLogFailureEvidence=dict(receipt,**change)),(7,'123'),op)
    maintenance=dict(resets=1,resetFailures=0,lastReset=dict(ok=True,tickMs=33187),lastResetFailure=None)
    def clear_result(row):
        return io_result(dict(maintenanceV1=dict(maintenance,lastClear=row)))
    assert 'lastCaptureClear' not in clear_result(None)
    clear=dict(tickMs=33210,active='deleted',previous='missing',closeFailed=False,queueBoundaryApplied=False)
    for applied in (False,True):
        row=clear_result(dict(clear,queueBoundaryApplied=applied))
        assert row['lastCaptureClear']==dict(clear,filesCleared=True,queueBoundaryApplied=applied)
        assert not row['durableDeliveryProven'] and not row['writerLifetimeKnown']
    close_error=dict(clear,active='not-attempted',previous='not-attempted',closeFailed=True)
    for row in (close_error,dict(clear,previous='skipped'),dict(clear,active='error')):
        assert clear_result(row)['lastCaptureClear']==dict(row,filesCleared=False)
    for bad in (dict(clear,tickMs=False),dict(clear,closeFailed=0),dict(clear,queueBoundaryApplied=1),
                dict(clear,previous='unknown'),dict(clear,active='not-attempted'),dict(clear,closeFailed=True),
                dict(close_error,queueBoundaryApplied=True),dict(clear,active='error',queueBoundaryApplied=True),
                dict(clear,previous='skipped',queueBoundaryApplied=True)):
        try:
            clear_result(bad)
        except ValueError:
            continue
        raise AssertionError(bad)
    restart=dict(state='stop-reset',tickMs=33187,priorBytes=1288801)
    snapshot=io_result(dict(maintenanceV1=maintenance,restartV1=restart))
    assert snapshot['restart']==restart and snapshot['resetSummary']==dict(attempts=1,failures=0,lastOk=True)
    assert not snapshot['writerLifetimeKnown'] and 'restart' not in io_result({})
    failed_reset=dict(maintenance,resetFailures=1,lastReset=dict(ok=False,tickMs=33187),
                      lastResetFailure=dict(tickMs=33187,observedBytes=None))
    failed_restart=dict(restart,state='open-failed',priorBytes=None)
    assert io_result(dict(maintenanceV1=failed_reset,restartV1=failed_restart))['resetSummary']['failures']==1
    assert io_result(dict(maintenanceV1=maintenance,restartV1=dict(restart,state='empty',priorBytes=0)))['restart']['priorBytes']==0
    for bad in (failed_restart,dict(restart,state='empty'),dict(restart,priorBytes=0),
                dict(restart,tickMs=1),dict(restart,priorBytes=True),dict(restart,priorBytes=-1)):
        try:
            io_result(dict(maintenanceV1=maintenance,restartV1=bad))
        except ValueError:
            continue
        raise AssertionError(bad)
    bound_io=dict(schema='ymcc.input-capture-log-failures/2',writerLifetimeKnown=True,
                  writerProcessCreation100ns='123',snapshotTickMs=30,first=None,last=None)
    assert io_result(bound_io)['status']=='writer-bound'
    assert io_result(dict(bound_io,writerLifetimeKnown=False,writerProcessCreation100ns=None))['status']=='export-operation-only'
    for patch in (dict(snapshotTickMs=29),dict(snapshotTickMs=True),dict(writerProcessCreation100ns='124'),
                  dict(writerLifetimeKnown=False),dict(writerProcessCreation100ns=None)):
        try:
            io_result(dict(bound_io,**patch))
        except ValueError:
            continue
        raise AssertionError('IO identity contradiction accepted')
    assert io_result({})['failureWitnessesV1']['state']=='unreported'
    assert io_result(dict(first=None,last=None))['failureWitnessesV1']['state']=='no-recorded-failures'
    start=dict(stage='stream-write',tickMs=0)
    end=dict(stage='stream-flush',tickMs=2**64-1)
    history=dict(first=dict(start,extra='private'),last=end,failureObservations=2,
                 countsByStage={**stages,'stream-write':1,'stream-flush':1})
    assert io_result(history)['failureWitnessesV1']==dict(state='reported',first=start,last=end)
    same=dict(history,last=start,countsByStage={**stages,'stream-write':2})
    assert io_result(same)['failureWitnessesV1']['last']==start
    for bad in (dict(first=None),dict(first=start,last=start),dict(history,last=start),
                dict(history,first=end,last=start),dict(history,last=dict(end,tickMs=True)),
                dict(history,first=dict(start,stage=[])),dict(history,last=dict(end,tickMs=2**64)),
                dict(history,last=dict(end,stage='export-flush')),dict(countsByStage=dict(stages,unknown=0)),
                dict(same,failureObservations=1,countsByStage={**stages,'stream-write':1},last=dict(start,tickMs=1))):
        try:
            io_result(bad)
        except ValueError:
            continue
        raise AssertionError('inconsistent IO witnesses accepted')
    closed=io_result({})
    assert closed['exportFlushOk'] and not closed['streamOpenAtSnapshot'] and not closed['durableDeliveryProven']
    assert closed['rotation']==dict(rotation,state='replacement-observed',saturatedFields=[]) and not closed['writerLifetimeKnown']
    witness=dict(stage='replace',tickMs=0,win32Error=32)
    retried=dict(rotation,replaceFailures=8,lastFailure=witness)
    latest=io_result(dict(rotationV1=retried))['rotation']
    assert latest['lastFailure']==dict(witness,sharingViolation=True,handleOwnerProven=False)
    assert latest['replaceFailures']==8 and not latest['lastAttemptFailed']
    assert latest['state']=='replacement-after-failure'
    assert io_result(dict(rotationV1=dict(retried,lastAttemptFailed=True)))['rotation']['state']=='last-attempt-failed'
    assert io_result(dict(rotationV1=dict(retried,replaced=2**53-1)))['rotation']['saturatedFields']==['replaced']
    assert 'rotationRetryV1' not in io_result(dict(rotationV1=retried))
    episode=dict(firstFailureTickMs=0,failedAttempts=3,sharingFailures=2,successStartTickMs=3100)
    history=dict(retried,lastFailure=dict(witness,tickMs=2100))
    def retry_view(r=history,**patch):
        return io_result(dict(rotationV1=r,rotationRetryV1=dict(episode,**patch)))['rotationRetryV1']
    assert retry_view()['lastFailureToSuccessStartMs']==1000
    assert retry_view(dict(history,lastAttemptFailed=True),successStartTickMs=None)['state']=='awaiting-success'
    for change in (dict(firstFailureTickMs=True),dict(firstFailureTickMs=101),dict(failedAttempts=1),
                   dict(failedAttempts=9),dict(sharingFailures=0),dict(sharingFailures=4),
                   dict(successStartTickMs=3099),dict(successStartTickMs=None),dict(unexpected='private')):
        assert retry_view(**change)==dict(state='unqualified')
    assert retry_view(dict(history,lastAttemptFailed=True,replaced=0),successStartTickMs=None)==dict(state='unqualified')
    assert retry_view(dict(history,lastFailure=dict(witness,tickMs=2100,win32Error=5)),
                      sharingFailures=3)==dict(state='unqualified')
    def retry_starts(ticks):
        operation=dict(op,schema=1,ordinal='1',scope='admitted-ordinary-log-export;diagnostic-correlation-only')
        value=dict(receipt,**bound_io)
        value.update(snapshotTickMs=4000,rotationV1=history,rotationRetryV1=episode,rotationStartsV1=ticks)
        return reader['capture_io_evidence'](dict(exportOperation=operation,inputCaptureStreamFlush=flush,
            inputCaptureLogFailureEvidence=value),(7,'123'),operation)
    for ticks in ([3100],[0,3100],[3100,3100],[3200,3300]):
        assert retry_starts(ticks)['rotationStartsV1']['ticks']==ticks
    for ticks in ([3099],[1,3100],[0,3101]):
        incoherent=retry_starts(ticks)
        assert incoherent['rotationStartsV1']==incoherent['rotationRetryV1']==dict(state='inconsistent')
        assert 'successStartFromStartMs' not in incoherent['rotationTimingV1']
    from ai_log_reader import capture_io_progress
    rotation_seen={}
    def transition(ordinal,tick,failures,replaced,failed,last_tick,**changes):
        rot=dict(replaced=replaced,closeFailures=0,replaceFailures=failures,lastAttemptFailed=failed,
                 lastFailure=dict(witness,tickMs=last_tick) if failures else None)
        rot.update(changes)
        snap=io_result(dict(bound_io,snapshotTickMs=tick,rotationV1=rot))
        view,updates=capture_io_progress(snap,ordinal,(7,'123'),rotation_seen)
        rotation_seen.update(updates)
        assert view.get('additionalObservations',0)==0
        return view['rotationProgressV1']
    assert transition(1,100,0,0,False,None)['comparison']=='initial'
    assert transition(2,200,1,0,True,150)['transition']=='new-failure-pending'
    assert transition(3,300,1,0,True,150)['transition']=='prior-failure-still-pending'
    assert transition(4,1200,1,1,False,150)['transition']=='prior-failure-then-success'
    assert transition(5,1300,1,1,False,150)['transition']=='historical-failure-only'
    assert transition(6,1400,1,1,False,151)['comparison']=='witness-conflict'
    assert transition(7,1500,0,1,False,None)['comparison']=='counter-regression'
    assert transition(8,1600,2,1,False,1550)['comparison']=='witness-conflict'
    recovered=transition(9,4500,3,2,False,3300)
    assert recovered['transition']=='new-failure-then-success' and recovered['previousOrdinal']==5
    assert recovered['additionalFailures']==2 and recovered['delta']['replaced']==1
    assert transition(10,4600,3,2**53-1,False,3300)['comparison']=='saturated'
    no_code=dict(rotation,closeFailures=1,lastFailure=dict(stage='close',tickMs=0,win32Error=None))
    assert io_result(dict(rotationV1=no_code))['rotation']['lastFailure']['sharingViolation'] is None
    for bad in [dict(rotation,lastFailure=witness),dict(retried,lastFailure=None),dict(retried,replaced=0),
                dict(no_code,lastFailure=dict(witness,stage='close')),
                *(dict(retried,lastFailure=dict(witness,**change)) for change in
                  (dict(stage='close'),dict(tickMs=True),dict(tickMs=-1),dict(win32Error=2**32),
                   dict(win32Error=False),dict(win32Error=0)))]:
        try:
            io_result(dict(rotationV1=bad))
        except ValueError as error:
            assert str(error)=='invalid input capture IO receipt'
        else:
            raise AssertionError('invalid rotation witness accepted')
    failed_io=io_result(dict(failureObservations=1,countsByStage={**stages,'stream-write':1},
                             rotationV1=dict(rotation,closeFailures=1,lastAttemptFailed=True)),dict(flush,ok=False))
    assert failed_io['rotation']['state']=='failure-witness-unreported'
    assert failed_io['failureObservations']==1 and not failed_io['exportFlushOk']
    assert io_result(dict(failureObservations=2**53-1,counterSaturated=True,
                     countsByStage={**stages,'stream-write':2**53-1,'stream-flush':1}))['counterSaturated']
    for change,check_flush,operation in [
            *[(x,flush,op) for x in (dict(writerPid=7.0),dict(writerLifetimeKnown=True),dict(failureObservations=1),
               dict(countsByStage={**stages,'export-flush':False}),dict(counterSaturated=True),
               dict(rotationV1=dict(rotation,lastAttemptFailed=True)),dict(rotationV1=dict(rotation,replaced=-1)))],
            ({},dict(flush,ok=1),op),({},flush,dict(op,writerPid=7.0))]:
        try:
            io_result(change,check_flush,operation)
        except ValueError as error:
            assert str(error)=='invalid input capture IO receipt'
        else:
            raise AssertionError('Invalid capture IO receipt accepted')
    def queue_snapshot(change,operation=op,*,raw_queue=False,**flags):
        q=dict(writer,schema='ymcc.input-capture-queue-export/2',writerLifetimeKnown=True,
               scope='current-Native-queue-and-drain-batches;not-row-completion-or-file-delivery',
               snapshotTickKnown=True,snapshotTickMs=32,capacityRows=256,queuedRows=0,pendingSignal=False,
               activeDrainBatches=0,drainBatchesStarted=20,rowsTakenByDrains=600,evictionsTakenByDrains=553,
               evictionsSinceLastDrainOrReset=0,drainCounterLimit=2**53-1,drainCounterSaturated=False,
               queueDrainedByExport=False,atomicWithStreamFlushOrFileCopy=False,completeDeliveryProven=False,
               evictionCounterIsLifetimeHistory=False,detachedRowsKnown=False,counterSaturationProtected=False)
        q.update(change)
        if raw_queue:
            return q
        with ZipFile(io.BytesIO(),'w') as z:
            z.writestr('log-export-availability.json',json.dumps(dict(exportOperation=operation,inputCaptureQueueEvidence=q,**flags)))
            return reader['capture_queue_snapshot'](z,(7,'123'),op)
    queue=queue_snapshot({})
    assert 'neptuneExtraCopiesDroppedV1' not in queue
    assert 'neptunePackingV1' not in queue
    assert 'evictionBatchesV1' not in queue
    for affected,peak in [(3,324),(1,553),(2,552),(20,28)]:
        shape=dict(affected=affected,peakSlots=peak)
        assert queue_snapshot(dict(evictionBatchesV1=shape))['evictionBatchesV1']==shape
    for affected,peak in [(0,0),(True,553),(3,1.0),(2,276),(2,553),(21,50),(1,0),(0,553)]:
        try:
            queue_snapshot(dict(evictionBatchesV1=dict(affected=affected,peakSlots=peak)))
        except ValueError as exc:
            assert str(exc)=='invalid input queue receipt'
        else:
            raise AssertionError('impossible eviction batch distribution admitted')
    assert 'gyroStatusDueV1' not in queue
    assert queue_snapshot(dict(gyroStatusDueV1=2))['gyroStatusDueV1']==2
    assert queue_snapshot(dict(gyroStatusDueV1=2,gyroDetailDecisionV1=[1,'build']))['gyroDetailDecisionV1']==[1,'build']
    queued=dict(gyroStatusDueV1=3,gyroDetailDecisionV1=[2,'build'],gyroLastDetailQueuedV1=2)
    raced=dict(queued,gyroLastDetailQueuedV1=1,gyroDetailAppendV1=[2,'accepted'])
    assert queue_snapshot(raced)['gyroDetailAppendV1']==[2,'accepted']
    zero_fail=dict.fromkeys(('append-threw','no-path','not-attempted','stream-flush',
                             'stream-not-ready','stream-open-or-tail','stream-write'),0)
    clear_one=dict(clears=1,queuedRowsRemoved=0,queuedEvictionsRemoved=0,
                   takenDropNoticesSkipped=0,takenRowsSkipped=0)
    for outcome in zero_fail:
        v=dict(queued,gyroDetailAppendV1=[2,outcome],drainFailuresV1=dict(zero_fail,**{outcome:1}))
        assert queue_snapshot(v)['gyroDetailAppendV1']==[2,outcome]
        for active in (0,1):
            conflict=dict(v,drainFailuresV1=zero_fail,activeDrainBatches=active)
            if outcome=='not-attempted' and active:
                assert queue_snapshot(dict(conflict,queueClearV1=clear_one))['activeDrainBatches']==1
                continue
            try:queue_snapshot(conflict)
            except ValueError:continue
            raise AssertionError(('uncorroborated failure',outcome,active))
    for bad in [dict(raced,drainFailuresV1=dict(zero_fail,**{'stream-write':600})),
                dict(queued,gyroDetailAppendV1=[2,'not-attempted'],queueClearV1=clear_one,
                     drainFailuresV1=dict(zero_fail,**{'not-attempted':1}))]:
        try:queue_snapshot(bad)
        except ValueError:continue
        raise AssertionError('impossible append counters accepted')
    for bad in (None,[2,'private'],[True,'accepted'],[3,'accepted'],[0,'accepted'],[2,[]]):
        try: queue_snapshot(dict(queued,gyroDetailAppendV1=bad))
        except ValueError: continue
        raise AssertionError('bad detail append accepted')
    assert queue_snapshot(queued)['gyroLastDetailQueuedV1']==2
    for patch in [dict(gyroLastDetailQueuedV1=v) for v in (None,True,0,3,2.0,[],'private')]+[
            dict(gyroDetailDecisionV1=[2,'window-closed']),dict(gyroDetailDecisionV1=[2,'gate-off'])]:
        try: queue_snapshot(dict(queued,**patch))
        except ValueError: continue
        raise AssertionError('bad queue publication accepted')
    for bad in (None,{},[True,'build'],[0,'build'],[3,'build'],[1,'private'],[1,True],[1,'build',2]):
        try: queue_snapshot(dict(gyroStatusDueV1=2,gyroDetailDecisionV1=bad))
        except ValueError: continue
        raise AssertionError('invalid periodic detail decision accepted')
    assert 'sensorDetailEnabledV1' not in queue
    assert 'contextEvictionsV1' not in queue
    subset=dict(pendingSlots=1,drainedSlots=553)
    assert queue_snapshot(dict(evictionsSinceLastDrainOrReset=1,contextEvictionsV1=subset))['contextEvictionsV1']==subset
    for bad in (dict(contextEvictionsV1=subset),dict(contextEvictionsV1=dict(pendingSlots=0,drainedSlots=554)),
                dict(contextEvictionsV1=dict(pendingSlots=False,drainedSlots=0)),
                dict(contextEvictionsV1=None),dict(snapshotTickMs=29),dict(queuedRows=1,pendingSignal=False),
                dict(rowsTakenByDrains=2**53-1,drainCounterSaturated=True),
                dict(drainBatchesStarted=1,rowsTakenByDrains=257),dict(drainBatchesStarted=0,rowsTakenByDrains=0),
                dict(drainBatchesStarted=0,rowsTakenByDrains=1,evictionsTakenByDrains=0)):
        try:
            queue_snapshot(bad)
        except ValueError as exc:
            assert str(exc)=='invalid input queue receipt'
        else:
            raise AssertionError('impossible queue snapshot accepted: '+str(bad))
    assert queue_snapshot(dict(snapshotTickMs=30))['snapshotTickMs']==30
    assert queue['detailGatesV1']['comparison']=='incomplete' and queue['detailGatesV1']['sensor']=='unreported'
    assert 'queueDomainClockV1' not in queue['detailGatesV1']
    assert 'ioQueueClockV1' not in queue['detailGatesV1']
    for patch,state,gap in [({},'later-queue-tick',2),(dict(snapshotTickMs=32),'same-tick',0),
            (dict(snapshotTickMs=33),'queue-before-io',None),(dict(snapshotTickMs=29),'unverified',None),
            (dict(writerProcessCreation100ns='124'),'unverified',None),
            (dict(writerProcessCreation100ns=None,writerLifetimeKnown=False),'unverified',None),
            (dict(rotationV1=dict(lastFailure=dict(tickMs=31))),'unverified',None),
            (dict(rotationRetryV1=dict(successStartTickMs=31)),'unverified',None),
            (dict(maintenanceV1=dict(lastClear=dict(tickMs=31))),'unverified',None)]:
        result=queue_snapshot({},inputCaptureLogFailureEvidence={**receipt,**bound_io,**patch})
        clock=result['detailGatesV1']['ioQueueClockV1']
        assert clock['state']==state and clock.get('gapMs')==gap and clock['atomic'] is False
    wrapper=dict(schemaVersion=1,writerPid=7,counterLimit=2**53-1,domainSnapshotTickMs='32',
                 evidenceScope='current-Native-owned-buffer-slots;not-file-write-or-whole-history-proof',
                 snapshotAtomicAcrossSinks=False,fileWriteProof=False,sinks=[])
    for patch,expected,gap in [({},'same-tick',0),(dict(domainSnapshotTickMs='47'),'later-domain-tick',15),
            (dict(domainSnapshotTickMs='31'),'domain-before-queue',None),
            (dict(domainSnapshotTickMs='29'),'before-export-start',None),
            (dict(domainSnapshotTickMs='032'),'invalid',None),(dict(domainSnapshotTickMs=True),'invalid',None),
            (dict(domainSnapshotTickMs=str(2**64)),'invalid',None),
            (dict(writerPid=8),'wrapper-unverified',None),(dict(schemaVersion=True),'wrapper-unverified',None)]:
        observed=queue_snapshot(dict(gyroStatusDueV1=2),bufferedNativeLogEvidence=dict(wrapper,**patch))
        clock=observed['detailGatesV1']['queueDomainClockV1']
        assert clock['state']==expected and clock.get('gapMs')==gap and clock['atomic'] is False
        assert observed['gyroStatusDueV1']==2
    for virtual,gyro,expected in ((True,True,'agree'),(True,False,'differ'),(1,True,'incomplete')):
        gated=queue_snapshot(dict(sensorDetailEnabledV1=True),detailEnabled=virtual,gyroDetailEnabled=gyro)
        assert gated['detailGatesV1']['comparison']==expected
        if type(virtual) is not bool:
            assert gated['detailGatesV1']['virtual']=='invalid'
    for enabled in (True,False):
        assert queue_snapshot(dict(sensorDetailEnabledV1=enabled))['sensorDetailEnabledV1'] is enabled
    packing=dict(queuedSlots=2,foldedOffers=17)
    assert queue_snapshot(dict(neptunePackingV1=packing))['neptunePackingV1']==packing
    packed_queue=queue_snapshot(dict(evictionsSinceLastDrainOrReset=2,neptuneExtraCopiesDroppedV1=17))
    assert packed_queue['neptuneExtraCopiesDroppedV1']==17
    assert 'neptuneEvictedFoldsV1' not in packed_queue
    counts=dict(drained=17,cleared=2,startupReset=1)
    folded=dict(neptuneEvictedFoldsV1=counts,neptunePackingV1=dict(queuedSlots=6,foldedOffers=24),
                evictionsSinceLastDrainOrReset=1,neptuneExtraCopiesDroppedV1=2,
                queuedRows=1,pendingSignal=True,neptuneTailCopiesV1=3,
                queueClearV1=dict(clears=1,queuedEvictionsRemoved=1,queuedRowsRemoved=1,
                                  takenDropNoticesSkipped=0,takenRowsSkipped=0))
    assert queue_snapshot(folded)['neptuneEvictedFoldsV1']==counts
    assert 'queueStartupResetV1' not in queue
    startup=dict(resets=1,queuedRowsRemoved=256,queuedEvictionsRemoved=2,contextSlotsRemoved=1)
    assert queue_snapshot(dict(folded,queueStartupResetV1=startup))['queueStartupResetV1']==startup
    for patch in (dict(resets=0),dict(queuedRowsRemoved=257),dict(queuedRowsRemoved=True),
                  dict(queuedEvictionsRemoved=0,contextSlotsRemoved=0),dict(contextSlotsRemoved=3),
                  dict(resets=1.0),dict(extra=0)):
        try:
            queue_snapshot(dict(folded,queueStartupResetV1=dict(startup,**patch)))
        except ValueError as exc:
            assert str(exc)=='invalid input queue receipt'
        else:
            raise AssertionError('inconsistent startup reset admitted')
    for changes in (dict(neptuneEvictedFoldsV1=dict(counts,cleared=False)),
                    dict(neptuneEvictedFoldsV1=dict(counts,drained=-1)),
                    dict(neptuneEvictedFoldsV1=dict(counts,startupReset=2)),
                    dict(neptunePackingV1=dict(queuedSlots=5,foldedOffers=24)),
                    dict(queueClearV1=None),dict(evictionsTakenByDrains=1),
                    dict(queueClearV1=dict(folded['queueClearV1'],queuedEvictionsRemoved=0))):
        try:
            queue_snapshot(dict(folded,**changes))
        except ValueError as exc:
            assert str(exc)=='invalid input queue receipt'
        else:
            raise AssertionError('inconsistent evicted folds admitted')
    assert queue['evictionsTakenByDrains']==553 and not queue['queuedRows'] and not queue['deviceLossProven']
    def progress(ordinal, snapshot, birth='123', commit=True):
        item,update=reader['queue_progress'](snapshot,dict(op,id='7-30-'+str(ordinal)),(7,birth),queue_history)
        if commit:
            queue_history.update(update)
        return item
    queue_history={}
    assert progress(1,queue,commit=False)['comparison']=='initial' and not queue_history
    def detail_progress(n,decision,queued,append,birth='554'):
        fields=dict(snapshotTickMs=100+n,gyroStatusDueV1=12,gyroDetailDecisionV1=decision,
                    gyroLastDetailQueuedV1=queued,gyroDetailAppendV1=append)
        return progress(n,queue_snapshot(fields),birth=birth).get('detailProgressV1')
    assert detail_progress(1,[5,'build'],5,[3,'accepted'])['decision']['comparison']=='initial'
    moved=detail_progress(2,[5,'build'],5,[5,'stream-write'])
    assert moved['decision']['comparison']=='unchanged' and moved['append']['comparison']=='advanced'
    assert detail_progress(3,[5,'build'],5,[5,'accepted'])['append']['comparison']=='changed-outcome'
    assert detail_progress(4,[5,'build'],5,[4,'stream-write'])['append']['comparison']=='ordinal-regression'
    good=detail_progress(5,[6,'window-closed'],5,[5,'stream-write'])
    assert good['append']['previousOrdinal']==2 and good['append']['comparison']=='unchanged'
    assert detail_progress(6,[6,'gate-off'],5,[5,'stream-write'])['decision']['comparison']=='changed-outcome'
    assert detail_progress(7,[7,'build'],4,[5,'stream-write'])['queued']['comparison']=='ordinal-regression'
    assert detail_progress(8,[7,'build'],7,[7,'accepted'],birth='555')['append']['comparison']=='initial'
    assert detail_progress(1,[5,'build'],5,[3,'accepted']) is None
    def fold_loss(n,*,pending=12,drained=0,cleared=0,reset=0,starts=20,taken=10,
                  clears=0,removed=0,queued=10,birth='932',tick=None,legacy=False):
        fields=dict(snapshotTickMs=tick if tick is not None else 50+n,
                    drainBatchesStarted=starts,evictionsTakenByDrains=taken,
                    queueClearV1=dict(clears=clears,queuedEvictionsRemoved=removed,queuedRowsRemoved=0,
                                      takenDropNoticesSkipped=0,takenRowsSkipped=0),
                    queuedRows=queued,pendingSignal=bool(queued),neptuneTailCopiesV1=0,
                    evictionsSinceLastDrainOrReset=int(bool(pending)),neptuneExtraCopiesDroppedV1=pending,
                    neptunePackingV1=dict(queuedSlots=10,foldedOffers=70))
        if not legacy:
            fields['neptuneEvictedFoldsV1']=dict(drained=drained,cleared=cleared,startupReset=reset)
        return progress(n,queue_snapshot(fields),birth=birth).get('neptuneEvictedFoldsV1')
    assert fold_loss(1)['comparison']=='initial'
    assert fold_loss(2,legacy=True) is None
    assert fold_loss(3,tick=52) is None
    assert fold_loss(3,pending=4)['comparison']=='inconsistent-fold-transfer'
    assert fold_loss(4,pending=0,drained=6,reset=6,starts=21,taken=11)['comparison']=='inconsistent-fold-transfer'
    carried=fold_loss(5,pending=0,drained=12,starts=21,taken=11)
    assert carried['previousOrdinal']==1 and carried['newlyEvictedFolds']==0
    assert carried['delta']==dict(drained=12,cleared=0,startupReset=0)
    assert carried['pendingBefore']==12 and carried['pendingAfter']==0
    assert fold_loss(6,pending=3,drained=12,starts=21,taken=11)['newlyEvictedFolds']==3
    assert fold_loss(7,pending=3,drained=11,starts=21,taken=11)['comparison']=='counter-regression'
    cleared=fold_loss(8,pending=0,drained=12,cleared=5,starts=21,taken=11,clears=1,removed=1)
    assert cleared['previousOrdinal']==6 and cleared['newlyEvictedFolds']==2
    assert fold_loss(1,birth='933')['comparison']=='initial'
    reset=fold_loss(2,birth='933',pending=0,reset=12)
    assert reset['delta']['startupReset']==12 and reset['newlyEvictedFolds']==0
    assert fold_loss(1,birth='934',queued=0,pending=0)['comparison']=='initial'
    assert fold_loss(2,birth='934',pending=1)['comparison']=='inconsistent-fold-transfer'
    def reset_progress(n,resets,removed,context,rows=0,*,birth='935',pending=0,moved=0):
        fields=dict(snapshotTickMs=50+n,evictionsSinceLastDrainOrReset=int(pending>0),
                    queuedRows=8,pendingSignal=True,neptuneExtraCopiesDroppedV1=pending,
                    neptunePackingV1=dict(queuedSlots=10,foldedOffers=70),neptuneTailCopiesV1=0,
                    queueClearV1=dict(clears=0,queuedRowsRemoved=0,queuedEvictionsRemoved=0,
                                      takenRowsSkipped=0,takenDropNoticesSkipped=0),
                    neptuneEvictedFoldsV1=dict(drained=0,cleared=0,startupReset=moved))
        if resets is not None:
            fields['queueStartupResetV1']=dict(resets=resets,queuedRowsRemoved=rows,
                queuedEvictionsRemoved=removed,contextSlotsRemoved=context)
        return progress(n,queue_snapshot(fields),birth=birth)
    boundary='queueStartupResetV1'
    extra='neptuneEvictedFoldsV1'
    assert reset_progress(1,1,3,1)[boundary]['comparison']=='initial'
    assert boundary not in reset_progress(2,None,0,0)
    assert reset_progress(3,1,4,1)[boundary]['comparison']=='inconsistent-startup-bound'
    assert reset_progress(4,2,4,3)[boundary]['comparison']=='inconsistent-startup-bound'
    assert reset_progress(5,2,4,2,257)[boundary]['comparison']=='inconsistent-startup-bound'
    valid=reset_progress(6,2,4,2,256)[boundary]
    assert valid['previousOrdinal']==1 and valid['delta']==dict(resets=1,queuedRowsRemoved=256,
            queuedEvictionsRemoved=1,contextSlotsRemoved=1)
    assert reset_progress(7,1,3,1)[boundary]['comparison']=='counter-regression'
    assert reset_progress(8,2**53-1,4,2,256)[boundary]['comparison']=='saturated'
    assert reset_progress(9,3,4,2,256)[boundary]['comparison']=='saturated'
    assert reset_progress(1,1,2,0,birth='936',pending=15)[extra]['comparison']=='initial'
    assert reset_progress(2,2,2,0,birth='936',moved=15)[extra]['comparison']=='inconsistent-fold-transfer'
    real=reset_progress(3,3,3,0,birth='936',moved=15)[extra]
    assert real['previousOrdinal']==1 and real['newlyEvictedFolds']==0
    assert reset_progress(4,4,4,0,birth='936',moved=31)[extra]['comparison']=='inconsistent-fold-transfer'
    def balance(n,queued=256,pending=2,drain=0,evicted=0,deck=2,folds=17,
                clear=0,reset=0,birth='940',legacy=False,group='slotBalanceV1'):
        fields=dict(snapshotTickMs=70+n,evictionsSinceLastDrainOrReset=pending,
                    queuedRows=queued,pendingSignal=bool(queued),rowsTakenByDrains=drain,
                    drainBatchesStarted=(drain+255)//256,evictionsTakenByDrains=evicted,
                    neptunePackingV1=dict(queuedSlots=deck,foldedOffers=folds),
                    queueClearV1=dict(clears=int(bool(clear)),queuedRowsRemoved=clear,queuedEvictionsRemoved=0,
                                      takenRowsSkipped=0,takenDropNoticesSkipped=0))
        if not legacy:
            fields['queueStartupResetV1']=dict(resets=int(bool(reset)),queuedRowsRemoved=reset,
                queuedEvictionsRemoved=0,contextSlotsRemoved=0)
        return progress(n,queue_snapshot(fields),birth=birth).get(group)
    def packing_balance(n,deck,queued):
        return balance(n,queued=queued,pending=0,deck=deck,birth='9471',group='neptunePackingV1')
    assert packing_balance(1,2,3)['comparison']=='initial'
    assert packing_balance(2,3,3)==dict(comparison='inconsistent-slot-balance',delta=None)
    recovered=packing_balance(3,3,4)
    assert recovered['previousOrdinal']==1 and recovered['delta']['queuedSlots']==1
    initial=balance(1)
    assert initial['totals']==dict(physicalPushes=258,evictedSlots=2,neptuneSlots=2,otherSlots=256,foldedOffers=17)
    initial['totals']['physicalPushes']=0
    assert balance(2,legacy=True) is None
    assert balance(3,pending=0)['comparison']=='inconsistent-slot-balance'
    transfer=balance(4,queued=0,pending=0,drain=256,evicted=2)
    assert transfer['previousOrdinal']==1 and not any(transfer['delta'].values())
    later=balance(5,queued=3,pending=0,drain=256,evicted=2,deck=3,folds=19)
    assert later['delta']==dict(physicalPushes=3,evictedSlots=0,neptuneSlots=1,otherSlots=2,foldedOffers=2)
    assert balance(6,queued=0,pending=0,drain=256,evicted=2,deck=3,folds=19,clear=3)['delta']['physicalPushes']==0
    assert balance(1,queued=2,pending=0,birth='941')['comparison']=='initial'
    assert balance(2,queued=0,pending=0,birth='941',reset=2)['delta']['physicalPushes']==0
    assert balance(1,queued=1,pending=0,birth='942')['comparison']=='inconsistent-slot-balance'
    assert balance(1,pending=2**53-1,birth='943')['comparison']=='saturated'
    def source_balance(n,slots,extras=17,evicted=3):
        # A missing optional counter isn't another drain. Model one
        # notice-only start per newly transferred eviction here.
        fields=dict(snapshotTickMs=90+n,evictionsTakenByDrains=evicted,drainBatchesStarted=20+evicted,
                    neptuneEvictedFoldsV1=dict(drained=extras,cleared=0,startupReset=0),
                    neptunePackingV1=dict(queuedSlots=8,foldedOffers=70),neptuneTailCopiesV1=0,
                    neptuneExtraCopiesDroppedV1=0,queueStartupResetV1=startup,
                    queueClearV1=folded['queueClearV1'])
        if slots is not None:
            fields['neptuneSlotsEvictedV1']=slots
        return progress(n,queue_snapshot(fields),birth='944')['slotBalanceV1'].get('evictionSourcesV1')
    for bad in (1,True,2.0,7,9):
        try:
            source_balance(1,bad)
        except ValueError as exc:
            assert str(exc)=='invalid input queue receipt'
        else:
            raise AssertionError('impossible Neptune eviction attribution admitted')
    assert source_balance(1,2)['totals']==dict(neptuneSlots=2,otherSlots=4,neptuneExtraOffers=17)
    assert source_balance(2,None) is None
    assert source_balance(3,2,18,4)['comparison']=='inconsistent-eviction-sources'
    try:
        source_balance(4,5,18,5)
    except ValueError as exc:
        assert str(exc)=='invalid input queue receipt'
    else:
        raise AssertionError('52 folds cannot occupy the remaining three slots')
    assert source_balance(4,5,25,5)['comparison']=='inconsistent-eviction-sources'
    repaired=source_balance(5,3,32,6)
    assert repaired['previousOrdinal']==1
    assert repaired['delta']==dict(neptuneSlots=1,otherSlots=2,neptuneExtraOffers=15)
    def due_progress(n,due,tick,birth='924',**extra):
        fields=dict(snapshotTickMs=tick,**extra)
        if due is not None:
            fields['gyroStatusDueV1']=due
        return progress(n,queue_snapshot(fields),birth=birth).get('gyroStatusDueV1')
    assert due_progress(1,0,51)['comparison']=='initial'
    assert due_progress(2,1,51) is None
    assert due_progress(2,None,52) is None
    assert due_progress(2,1,53) is None
    due=due_progress(3,2,2053)
    assert due['previousOrdinal']==1 and due['elapsedMs']==2002 and due['delta']==dict(admissions=2)
    assert due_progress(4,1,3053)['comparison']=='counter-regression'
    assert due_progress(5,2,4053)['previousOrdinal']==3
    assert due_progress(6,2,5053)['delta']==dict(admissions=0)
    assert due_progress(7,2**53-1,6053)['comparison']=='saturated'
    assert due_progress(8,3,7053)['comparison']=='saturated'
    assert due_progress(1,0,51,birth='925')['comparison']=='initial'
    assert due_progress(2,1,1051,birth='925',evictionsTakenByDrains=2**53-1,
                        drainCounterSaturated=True)['delta']==dict(admissions=1)
    def gate_observation(n,due,off,birth='1934',tick=None):
        fields=dict(snapshotTickMs=tick or 100+n,gyroStatusDueV1=due)
        if off is not None:
            fields['gyroLastGateOffOrdinalV1']=off
        return progress(n,queue_snapshot(fields),birth=birth).get('gyroGateObservationV1')
    assert gate_observation(1,4,0)['comparison']=='initial'
    assert gate_observation(2,4,4)['comparison']=='previously-counted'
    assert gate_observation(3,6,4)['comparison']=='unchanged'
    assert gate_observation(4,7,None) is None
    assert gate_observation(5,8,2)['comparison']=='ordinal-regression'
    newer=gate_observation(6,9,8)
    assert newer['comparison']=='higher-than-previous-due' and newer['previousOrdinal']==3
    assert newer['previousDue']==6 and newer['lastGateOffOrdinal']==8 and 'delta' not in newer
    assert gate_observation(7,10,9,tick=106) is None
    assert gate_observation(7,8,7) is None
    assert gate_observation(8,11,9)['previousOrdinal']==6
    assert gate_observation(9,2**53-1,10)['comparison']=='saturated'
    assert gate_observation(10,11,10)['comparison']=='saturated'
    assert gate_observation(1,1,1,birth='1935')['comparison']=='initial'
    def eviction_progress(n,affected,total,peak,starts,birth='926',tick=None):
        # An unaffected drain still transfers at least one row.
        fields=dict(snapshotTickMs=50+n if tick is None else tick,drainBatchesStarted=starts,rowsTakenByDrains=starts,
                    evictionsTakenByDrains=total,drainCounterSaturated=total==2**53-1)
        if affected is not None:
            fields['evictionBatchesV1']=dict(affected=affected,peakSlots=peak)
        return progress(n,queue_snapshot(fields),birth=birth).get('evictionBatchesV1')
    assert eviction_progress(1,1,8,8,20)['comparison']=='initial'
    assert eviction_progress(2,None,9,None,21) is None
    assert eviction_progress(2,2,9,8,21) is None
    assert eviction_progress(3,3,15,8,22,tick=52) is None
    batch=eviction_progress(3,3,15,8,22)
    assert batch['previousOrdinal']==1 and batch['elapsedMs']==2
    assert batch['delta']==dict(drainBatchesStarted=2,affected=2,evictionsTakenByDrains=7)
    assert batch['intervalPeakSlots']==dict(minimum=4,maximum=6) and not batch['newLifetimePeak']
    assert eviction_progress(4,3,15,7,23)['comparison']=='counter-regression'
    assert eviction_progress(5,3,16,8,24)['comparison']=='inconsistent-batch-bound'
    assert eviction_progress(6,4,17,9,25)['comparison']=='inconsistent-batch-bound'
    batch=eviction_progress(7,5,27,10,26)
    assert batch['previousOrdinal']==3 and batch['newLifetimePeak']
    assert batch['intervalPeakSlots']==dict(minimum=10,maximum=10)
    assert eviction_progress(8,5,27,10,27)['intervalPeakSlots'] is None
    assert eviction_progress(9,7,29,10,28)['comparison']=='inconsistent-batch-bound'
    assert eviction_progress(10,8,2**53-1,2**53-1,30)['comparison']=='saturated'
    assert eviction_progress(11,8,31,10,31)['comparison']=='saturated'
    assert eviction_progress(1,0,0,0,20,birth='927')['comparison']=='initial'
    def check_peak_bounds():
        from ai_log_reader import _eviction_batch_interval
        from itertools import product
        # Enumerate all small batch schedules, including unaffected drains.
        for old_peak in range(5):
            before=(1,int(bool(old_peak)),old_peak,old_peak)
            for length in range(4):
                outcomes={}
                for sequence in product(range(5),repeat=length):
                    peak=max(sequence,default=0)
                    current=(1+length,before[1]+sum(v>0 for v in sequence),
                             old_peak+sum(sequence),max(old_peak,peak))
                    outcomes.setdefault(current,set()).add(peak)
                for current,peaks in outcomes.items():
                    view=_eviction_batch_interval(before,current)
                    assert view['comparison']=='later'
                    assert view['intervalPeakSlots']==(dict(minimum=min(peaks),maximum=max(peaks))
                                                        if max(peaks) else None)
    check_peak_bounds()
    def context_progress(n,slots,total,starts,pending=0,birth='920',tick=None):
        fields=dict(snapshotTickMs=tick if tick is not None else 50+n,evictionsTakenByDrains=total,
                    evictionsSinceLastDrainOrReset=pending,drainBatchesStarted=starts,
                    drainCounterSaturated=total==2**53-1)
        if slots is not None:
            fields['contextEvictionsV1']=dict(pendingSlots=pending,drainedSlots=slots)
        result=progress(n,queue_snapshot(fields),birth=birth)
        if result['comparison']=='inconsistent-drain-bound':
            assert 'contextEvictionsV1' not in result and result['delta'] is None
            return result
        return result.get('contextEvictionsV1')
    assert context_progress(1,1,4,20,3)['comparison']=='initial'
    assert context_progress(2,1,4,20)['delta']==dict(drainedSlots=0,evictionsTakenByDrains=0)
    assert context_progress(2,2,5,21) is None
    assert context_progress(3,3,6,21,tick=52) is None
    assert context_progress(3,None,6,21) is None
    assert context_progress(4,0,7,22)['comparison']=='counter-regression'
    assert context_progress(5,6,8,23)['comparison']=='inconsistent-drain-bound'
    repaired=context_progress(6,3,9,24)
    assert repaired['previousOrdinal']==2 and repaired['delta']==dict(drainedSlots=2,evictionsTakenByDrains=5)
    assert context_progress(7,4,10,24)['comparison']=='inconsistent-drain-bound'
    assert context_progress(8,4,10,25)['previousOrdinal']==6
    assert context_progress(9,4,2**53-1,26)['comparison']=='saturated'
    assert context_progress(10,4,11,27)['comparison']=='saturated'
    assert context_progress(1,0,0,20,birth='921')['comparison']=='initial'
    def drain_tails(n,ones,birth='97401',tick=None):
        fields=dict(snapshotTickMs=tick or 80+n,neptunePackingV1=dict(queuedSlots=50+n,foldedOffers=0),
                    neptuneTailCopiesV1=0,drainBatchesStarted=20+n,rowsTakenByDrains=600+n)
        if ones is not None:
            fields['neptuneDrainTailsV1']=[ones]+[0]*15
        snapshot=queue_snapshot(fields)
        if type(ones) is int:
            assert snapshot['neptuneDrainTailsV1']==fields['neptuneDrainTailsV1']
        else:
            assert 'neptuneDrainTailsV1' not in snapshot
        return progress(n,snapshot,birth=birth).get('neptuneDrainIntervalV1')
    assert drain_tails(1,1) is None
    assert drain_tails(2,1,tick=81) is None
    assert drain_tails(2,2)['byCopies']=={'1':1}
    assert drain_tails(3,None) is None
    assert drain_tails(4,3) is None
    assert drain_tails(5,4)['previousOrdinal']==4
    assert drain_tails(6,True) is None
    assert drain_tails(7,5) is None
    assert drain_tails(8,4)['comparison']=='counter-regression'
    assert drain_tails(9,6,birth='97402') is None
    def packed_progress(n,slots,folds,birth='901',**kw):
        snap = queue_snapshot(dict(snapshotTickMs=50+n,neptunePackingV1=dict(
            queuedSlots=slots,foldedOffers=folds),**kw))
        return progress(n,snap,birth=birth)
    assert packed_progress(1,2,0,queuedRows=1,pendingSignal=True)['neptunePackingV1']['comparison']=='initial'
    assert packed_progress(2,2,15)['neptunePackingV1']['delta']==dict(queuedSlots=0,foldedOffers=15)
    assert 'neptunePackingV1' not in packed_progress(2,2,16)
    assert packed_progress(3,2,14)['neptunePackingV1']['comparison']=='counter-regression'
    assert 'neptunePackingV1' not in progress(4,dict(queue,snapshotTickMs=54),birth='901')
    later=packed_progress(5,3,19)['neptunePackingV1']
    assert later['previousOrdinal']==2 and later['delta']==dict(queuedSlots=1,foldedOffers=4)
    assert packed_progress(6,3,40)['neptunePackingV1']['comparison']=='inconsistent-tail-bound'
    assert packed_progress(7,4,20)['neptunePackingV1']['previousOrdinal']==5
    assert packed_progress(8,2**53-1,20)['neptunePackingV1']['comparison']=='saturated'
    saturated=packed_progress(9,4,20)['neptunePackingV1']
    assert saturated['delta'] is None and 'newSlotBoundsV1' not in saturated
    assert later['newSlotBoundsV1']==dict(packedSlots=dict(minimum=1,maximum=1),
                                          fullSlots=dict(minimum=0,maximum=0))
    assert packed_progress(1,4,20,birth='903')['neptunePackingV1']['comparison']=='initial'
    assert packed_progress(2,4,21,birth='903')['neptunePackingV1']['comparison']=='inconsistent-tail-bound'
    assert packed_progress(1,4,20,birth='902',queuedRows=1,pendingSignal=True)['neptunePackingV1']['comparison']=='initial'
    # A saturated transfer count needs at least ceil((2**53-1)/256) batches.
    saturated_starts=2**45
    assert packed_progress(2,4,21,birth='902',drainBatchesStarted=saturated_starts,rowsTakenByDrains=2**53-1,drainCounterSaturated=True)['neptunePackingV1']['delta']['foldedOffers']==1
    for tail,room in ((0,0),(7,9),(16,0)):
        birth = str(930+tail)
        packed_progress(1,4,20,birth=birth,queuedRows=1,pendingSignal=True,neptuneTailCopiesV1=tail)
        bad = packed_progress(2,4,21+room,birth=birth)['neptunePackingV1']
        assert bad['comparison']=='inconsistent-tail-bound' and bad['delta'] is None
        good = packed_progress(3,4,20+room,birth=birth)['neptunePackingV1']
        assert good['previousOrdinal']==1 and good['delta']['foldedOffers']==room
    # A positive tail with zero new Neptune slots must still be the same
    # pending slot: a whole-queue drain or a different queue depth rules it out.
    empty_clear=dict(clears=0,queuedRowsRemoved=0,queuedEvictionsRemoved=0,
                     takenDropNoticesSkipped=0,takenRowsSkipped=0)
    for idx,change in enumerate((dict(drainBatchesStarted=21,rowsTakenByDrains=601),
                                 dict(queuedRows=2),dict(evictionsSinceLastDrainOrReset=1),
                                 dict(queueClearV1=dict(empty_clear,clears=1,queuedRowsRemoved=1)))):
        birth=str(970+idx)
        def continuity(n,slots=4,**opts):
            base=dict(queuedRows=256 if idx==2 else 1,pendingSignal=True,
                      neptuneTailCopiesV1=7,queueClearV1=empty_clear)
            base.update(opts)
            return packed_progress(n,slots,20 if slots==4 else 26,birth=birth,**base)['neptunePackingV1']
        assert continuity(1)['comparison']=='initial'
        rejected=continuity(2,**change)
        assert rejected['comparison']=='inconsistent-tail-bound' and rejected['delta'] is None
        assert continuity(3,5,**change)['previousOrdinal']==1
    def tail_window(n,slots,folds,tail):
        return packed_progress(n,slots,folds,birth='950',queuedRows=1,pendingSignal=True,
                               neptuneTailCopiesV1=tail)['neptunePackingV1']
    assert tail_window(1,4,20,7)['comparison']=='initial'
    assert tail_window(2,4,22,8)['comparison']=='inconsistent-tail-bound'
    assert tail_window(3,4,22,9)['previousOrdinal']==1
    assert tail_window(4,5,30,1)['comparison']=='inconsistent-tail-bound'
    # The new one-copy tail took no folds: all seven went to the old tail.
    exact=tail_window(5,5,29,1)
    assert exact['previousOrdinal']==3
    assert exact['foldOriginsV1']==dict(priorTailMin=7,priorTailMax=7,newSlotsMin=0,newSlotsMax=0)
    # Two new slots, the last has three copies. The other can take up to 15.
    mixed=tail_window(6,7,49,3)
    assert mixed['foldOriginsV1']==dict(priorTailMin=3,priorTailMax=15,newSlotsMin=5,newSlotsMax=17)
    assert mixed['newSlotBoundsV1']==dict(packedSlots=dict(minimum=2,maximum=2),
                                          fullSlots=dict(minimum=0,maximum=1))
    rejected=tail_window(7,7,50,3)
    assert 'foldOriginsV1' not in rejected and 'newSlotBoundsV1' not in rejected
    same=tail_window(8,7,50,4)
    assert same['previousOrdinal']==6
    assert same['foldOriginsV1']==dict(priorTailMin=1,priorTailMax=1,newSlotsMin=0,newSlotsMax=0)
    zero=dict(minimum=0,maximum=0)
    one=dict(minimum=1,maximum=1)
    assert exact['newSlotBoundsV1']==dict(packedSlots=zero,fullSlots=zero)
    assert tail_window(9,7,62,16)['newSlotBoundsV1']==dict(packedSlots=zero,fullSlots=zero)
    assert tail_window(10,9,77,16)['newSlotBoundsV1']==dict(packedSlots=one,fullSlots=one)
    assert progress(1,queue)['delta'] is None
    later_queue=dict(queue,snapshotTickMs=50,drainBatchesStarted=21,rowsTakenByDrains=603,evictionsTakenByDrains=555)
    for ordinal,change,expected in [(1,{},'repeat-or-older'),(2,dict(snapshotTickMs=32),'clock-not-advancing'),
            (2,dict(rowsTakenByDrains=599),'counter-regression'),(1,dict(drainCounterSaturated=True),'repeat-or-older')]:
        item=progress(ordinal,dict(later_queue,**change))
        assert item['comparison']==expected and item['delta'] is None
    assert progress(2,later_queue,birth='124')['comparison']=='initial'
    delta=progress(2,later_queue)
    assert delta['previousOrdinal']==1 and delta['elapsedMs']==18
    assert delta['delta']==dict(drainBatchesStarted=1,rowsTakenByDrains=3,evictionsTakenByDrains=2)
    assert queue_snapshot(dict(writerLifetimeKnown=False))==dict(status='unverified-writer')
    assert queue_snapshot(dict(schema='other'))==dict(status='unsupported-schema')
    assert queue_snapshot(dict(drainBatchesStarted=saturated_starts,rowsTakenByDrains=2**53-1,drainCounterSaturated=True))['drainCounterSaturated']
    clear_counts=dict(clears=1,queuedRowsRemoved=256,queuedEvictionsRemoved=1000,
                      takenRowsSkipped=600,takenDropNoticesSkipped=20)
    during=queue_snapshot(dict(queueClearV1=clear_counts,activeDrainBatches=1))
    assert during['queueClearV1']==clear_counts and during['evictionsTakenByDrains']==553
    assert 'contextEvictionsClearedV1' not in during
    context_clear=dict(queueClearV1=clear_counts,contextEvictionsClearedV1=1000,
                       contextEvictionsV1=dict(pendingSlots=0,drainedSlots=0))
    assert queue_snapshot(context_clear)['contextEvictionsClearedV1']==1000
    for invalid_clear in (True,-1,1001,None):
        try:
            queue_snapshot(dict(context_clear,contextEvictionsClearedV1=invalid_clear))
        except ValueError as exc:
            assert str(exc)=='invalid input queue receipt'
        else:
            raise AssertionError('invalid cleared subset accepted')
    assert not during['deviceLossProven'] and not during['completeDeliveryProven']
    zero={k:0 for k in clear_counts}
    failures=dict.fromkeys(('append-threw','no-path','not-attempted','stream-flush',
                           'stream-not-ready','stream-open-or-tail','stream-write'),0)
    assert queue['drainCounterLimit']==2**53-1 and queue['pendingSignal'] is False
    assert queue_snapshot(dict(drainFailuresV1=failures,queueClearV1=clear_counts,activeDrainBatches=1))
    for bad in (dict(drainFailuresV1=failures,queueClearV1=clear_counts),
                dict(drainFailuresV1=dict(failures,**{'append-threw':21})),
                dict(drainFailuresV1=dict(failures,**{'stream-write':600,'no-path':1})),
                dict(drainFailuresV1=dict(failures,other=1)),
                dict(queueClearV1=dict(clear_counts,other=1)),
                dict(queueClearV1=clear_counts,evictionBatchesV1=dict(affected=3,peakSlots=324))):
        try:
            queue_snapshot(bad)
        except ValueError as exc:
            assert str(exc)=='invalid input queue receipt'
        else:
            raise AssertionError('invalid drain outcomes admitted')
    def notice_outcome(n,affected,*,miss=0,flush=0,clears=1,skipped=0,active=0,birth='957',legacy=False):
        fields=dict(snapshotTickMs=200+n,activeDrainBatches=active,drainBatchesStarted=20+n,rowsTakenByDrains=600+n,
            evictionsTakenByDrains=affected,evictionBatchesV1=dict(affected=affected,peakSlots=1),
            queueClearV1=dict(zero,clears=clears,takenDropNoticesSkipped=skipped),drainFailuresV1=failures)
        if not legacy:
            stages={k:0 for k in failures if k!='not-attempted'}
            fields['evictionNoticeFailuresV1']=dict(stages,**{'no-path':miss,'stream-flush':flush})
        return progress(n,queue_snapshot(fields),birth=birth).get('noticeOutcomeV1')
    assert notice_outcome(1,2,miss=1)['intervalV1']['comparison']=='initial'
    assert notice_outcome(2,3,miss=1,active=1)['state']=='active-batches-unsettled'
    assert notice_outcome(3,3,legacy=True) is None
    retired=notice_outcome(4,4,miss=1,flush=1)['intervalV1']
    assert retired['previousOrdinal']==1 and retired['elapsedMs']==3
    assert retired['delta']==dict(affected=2,failed=1,skippedByClear=0,returnedWithoutError=1)
    assert retired['failuresByStage']['stream-flush']==1 and retired['failuresByStage']['no-path']==0
    assert notice_outcome(4,4,miss=1,flush=1) is None
    assert notice_outcome(5,5,miss=2)['intervalV1']['comparison']=='counter-regression'
    assert notice_outcome(6,5,miss=2,flush=2)['intervalV1']['comparison']=='inconsistent-notice-outcomes'
    assert notice_outcome(7,5,miss=1,flush=1,skipped=1)['intervalV1']['comparison']=='inconsistent-notice-outcomes'
    next_window=notice_outcome(8,6,miss=1,flush=1,skipped=1,clears=2)['intervalV1']
    assert next_window['previousOrdinal']==4 and next_window['delta']['skippedByClear']==1
    assert notice_outcome(1,1,birth='958')['intervalV1']['comparison']=='initial'
    def settled(n,starts,rows,failed=0,skipped=0,active=0,birth='955'):
        receipt=queue_snapshot(dict(snapshotTickMs=100+n,drainBatchesStarted=starts,
            rowsTakenByDrains=rows,activeDrainBatches=active,
            drainFailuresV1=dict(failures,**{'stream-write':failed,'not-attempted':skipped})))
        result=progress(n,receipt,birth=birth)
        if result['comparison']=='inconsistent-drain-bound':
            assert 'drainOutcomeV1' not in result and result['delta'] is None
            return result
        return result.get('drainOutcomeV1')
    assert settled(1,20,600,1,2)['totals']['appendReturnedWithoutError']==597
    pending_outcome=settled(2,21,610,2,2,active=1)
    assert pending_outcome['comparison']=='active-batches-unsettled' and 'totals' not in pending_outcome
    retired_outcome=settled(3,21,610,3,5)
    assert retired_outcome['previousOrdinal']==1 and retired_outcome['elapsedMs']==2
    assert retired_outcome['delta']==dict(rowsTakenByDrains=10,appendFailures=2,notAttempted=3,
                                           appendReturnedWithoutError=5)
    assert settled(3,21,610,3,5) is None
    assert settled(4,21,610,4,5)['comparison']=='inconsistent-drain-outcomes'
    assert settled(5,22,611,3,5)['previousOrdinal']==3
    assert settled(6,22,612,4,5)['comparison']=='inconsistent-drain-bound'
    assert settled(1,20,600,active=1,birth='956')['comparison']=='active-batches-unsettled'
    assert settled(2,20,600,birth='956')['comparison']=='initial'
    def clear_progress(n,slots,total,clears,birth='922',tick=None):
        fields=dict(snapshotTickMs=tick if tick is not None else 50+n,
                    queueClearV1=dict(zero,clears=clears,queuedEvictionsRemoved=total))
        if slots is not None:
            fields.update(contextEvictionsV1=dict(pendingSlots=0,drainedSlots=0),
                          contextEvictionsClearedV1=slots)
        return progress(n,queue_snapshot(fields),birth=birth)
    cleared='contextEvictionsClearedV1'
    assert clear_progress(1,2,6,1)[cleared]['comparison']=='initial'
    assert cleared not in clear_progress(2,3,7,2,tick=51)
    assert cleared not in clear_progress(2,None,7,2)
    assert clear_progress(3,3,8,2)['queueClearV1']['comparison']=='inconsistent-clear-bound'
    assert clear_progress(4,1,8,3)[cleared]['comparison']=='counter-regression'
    assert clear_progress(5,6,9,4)[cleared]['comparison']=='inconsistent-clear-bound'
    recovered_clear=clear_progress(6,5,10,5)[cleared]
    assert recovered_clear['previousOrdinal']==1 and recovered_clear['elapsedMs']==5
    assert recovered_clear['delta']==dict(clearedSlots=3,queuedEvictionsRemoved=4)
    assert clear_progress(7,5,10,5)[cleared]['delta']==dict(clearedSlots=0,queuedEvictionsRemoved=0)
    assert clear_progress(8,6,2**53-1,6)[cleared]['comparison']=='saturated'
    assert clear_progress(9,6,11,7)[cleared]['comparison']=='saturated'
    assert clear_progress(1,0,0,0,birth='923')[cleared]['comparison']=='initial'
    initial=queue_snapshot(dict(queueClearV1=zero,drainFailuresV1=failures))
    assert progress(1,initial,birth='200')['queueClearV1']['comparison']=='initial'
    advanced=dict(later_queue,queueClearV1=clear_counts,drainFailuresV1=dict(failures,**{'stream-write':2}))
    sample=progress(2,advanced,birth='200',commit=False)
    assert sample['queueClearV1']['delta']==clear_counts and sample['drainFailuresV1']['delta']['stream-write']==2
    assert sample['delta']==delta['delta']
    assert progress(2,advanced,birth='200')==sample
    assert 'queueClearV1' not in progress(2,advanced,birth='200')
    assert progress(1,advanced,birth='201')['drainFailuresV1']['delta'] is None
    regressed=dict(initial,snapshotTickMs=51,drainFailuresV1=dict(failures,**{'no-path':2**53-1}))
    regressed.update({k:advanced[k] for k in delta['delta']})
    blocked=progress(3,regressed,birth='200')
    assert blocked['queueClearV1']['comparison']=='counter-regression'
    assert blocked['drainFailuresV1']['comparison']=='saturated'
    assert blocked['queueClearV1']['delta'] is None and blocked['drainFailuresV1']['delta'] is None
    recovered=progress(4,dict(advanced,snapshotTickMs=52),birth='200')
    assert recovered['queueClearV1']['previousOrdinal']==2
    assert recovered['drainFailuresV1']==dict(comparison='saturated',delta=None)
    saturated=queue_snapshot(dict(snapshotTickMs=50,drainBatchesStarted=saturated_starts,rowsTakenByDrains=2**53-1,
                                  drainCounterSaturated=True,queueClearV1=clear_counts))
    assert progress(1,initial,birth='202')['comparison']=='initial'
    capped=progress(2,saturated,birth='202')
    assert capped['comparison']=='saturated' and capped['delta'] is None
    assert capped['queueClearV1']['delta']==clear_counts
    assert progress(2,saturated,birth='202')['comparison']=='repeat-or-older'
    after=progress(3,dict(advanced,snapshotTickMs=51),birth='202')
    assert after['comparison']=='saturated' and after['delta'] is None
    assert after['queueClearV1']['previousOrdinal']==2
    assert progress(1,saturated,birth='203')['comparison']=='saturated'
    assert progress(1,initial,birth='204')['comparison']=='initial'
    assert queue_snapshot(dict(queueClearV1=zero))['queueClearV1']==zero
    assert queue_snapshot(dict(queueClearV1=dict(clear_counts,clears=2,queuedRowsRemoved=512)))
    for change in (dict(activeDrainBatches=21),dict(drainBatchesStarted=1154),dict(queueClearV1=dict(zero,takenRowsSkipped=1)),
                   dict(queueClearV1=dict(clear_counts,queuedRowsRemoved=257)),
                   dict(queueClearV1=dict(clear_counts,takenRowsSkipped=601)),
                   dict(queueClearV1=dict(clear_counts,takenDropNoticesSkipped=21)),
                   dict(queueClearV1=clear_counts,evictionsTakenByDrains=19),
                   dict(gyroStatusDueV1=True),dict(gyroStatusDueV1=-1),dict(gyroStatusDueV1=2**53),
                   dict(sensorDetailEnabledV1=1),dict(sensorDetailEnabledV1=None),
                   dict(neptuneTailCopiesV1=True),dict(neptuneTailCopiesV1=1,neptunePackingV1=packing),
                   dict(neptuneTailCopiesV1=17,queuedRows=1,pendingSignal=True,neptunePackingV1=packing),
                   dict(neptuneTailCopiesV1=1,queuedRows=1,pendingSignal=True,neptunePackingV1=packing),
                   dict(neptuneTailCopiesV1=7,queuedRows=1,pendingSignal=True,neptunePackingV1=packing,
                        evictionsSinceLastDrainOrReset=1,neptuneExtraCopiesDroppedV1=12),
                   dict(neptunePackingV1=dict(queuedSlots=True,foldedOffers=1)),
                   dict(neptunePackingV1=dict(queuedSlots=1,foldedOffers=16)),
                   dict(neptuneExtraCopiesDroppedV1=True),dict(neptuneExtraCopiesDroppedV1=1),
                   dict(evictionsSinceLastDrainOrReset=1,neptuneExtraCopiesDroppedV1=16),
                   dict(evictionsSinceLastDrainOrReset=2,neptuneExtraCopiesDroppedV1=18,neptunePackingV1=packing),
                   dict(queuedRows=257),dict(writerPid=8),dict(writerProcessCreation100ns='124'),
                   dict(drainFailuresV1={}),dict(queueClearV1=False),dict(evictionsTakenByDrains=True),dict(completeDeliveryProven=True),dict(snapshotTickMs=-1),
                   dict(drainCounterSaturated=True),dict(rowsTakenByDrains=2**53),dict(pendingSignal=0),{}):
        try:
            queue_snapshot(change,op if change else dict(op,writerPid=7.0))
        except ValueError as exc:
            assert str(exc)=='invalid input queue receipt'
        else:
            raise AssertionError('invalid queue receipt accepted')
    imu=dict(writer,kind='controller-family-imu',family='neptune-hid',t=10,capturedAt=9,
             powerGeneration=1,rawGeneration=3,sampleAgeMs=1,neptuneRevSeqV1=[17,0])
    with ZipFile(io.BytesIO(),'w',compression=ZIP_DEFLATED) as rotation:
        unit = b'{}'+b' '*(1024**2-4)+b'\r\n'
        cross_row = json.dumps(imu).encode()+b'\r\n'
        rotation_data = unit*5+cross_row+b'{}\n'
        rotation.writestr('input-capture.jsonl.prev',b'\xef\xbb\xbf'+rotation_data[:-3])
        rotation.writestr('input-capture.jsonl',rotation_data)
        reader['read_input'](rotation,(7,'123'),30,backlog=backlog)
        prev,active=backlog['memberFootprints'].values()
        assert prev['crossing']==dict(row=5,rowBytes=len(unit),bytesFollowing=len(cross_row),
                                      writerTickMsFromExportStart=None)
        assert active['crossing']==dict(
            row=6,rowBytes=len(cross_row),bytesFollowing=3,writerTickMsFromExportStart=-20)
        assert active['excessBytes']==len(cross_row)+3 and not active['rotationFailureProven']
    with ZipFile(io.BytesIO(),'w') as z:
        lines=[b'\xef\xbb\xbf'+cross_row,cross_row[:-2]+b'\n',cross_row]
        for changes in (dict(t=30),dict(t=31),dict(writerProcessCreation100ns='124'),
                        dict(writerPid=11),dict(t=True),dict(kind=['private'])):
            lines.append(json.dumps(dict(dict(writer,kind='device-wake',t=2),**changes)).encode()+b'\n')
        data=b''.join(lines)+b'{}'
        z.writestr('input-capture.jsonl',data)
        captured={}
        reader['read_input'](z,(7,'123'),30,backlog=captured)
        view=captured['memberFootprints']['input-capture.jsonl']['physicalVolumeV1']
        groups={(g['kind'],g['reportedWriter'],g['tickVsExportStart']):g for g in view['groups']}
        assert view['unterminatedTailBytes']==2 and sum(g['bytes'] for g in groups.values())==len(data)-2
        assert sum(g['rows'] for g in groups.values())==len(lines) and 'private' not in json.dumps(view)
        entry=groups['controller-family-imu','export-writer','before']
        assert (entry['rows'],entry['bytes'])==(3,sum(map(len,lines[:3])))
        assert entry['first']['rawLineSha256']==hashlib.sha256(lines[0]).hexdigest()
        for bucket in ('other-writer','same-pid-other-birth'):
            assert groups['device-wake',bucket,'unbound']['rows']==1
        for timing in ('tied','after','invalid-or-missing'):
            assert groups['device-wake','export-writer',timing]['rows']==1
    for left,right,expected in [(953,1000,True),(953,999,False),(1000,1001,False),
                                 (1001,1000,None),(True,1000,None),(953,None,None)]:
        edge_state={'ioSnapshot':{'rotation':latest},'rotationBoundary':{'spansRetryThreshold':'stale'}}
        with ZipFile(io.BytesIO(),'w') as z:
            first_row=json.dumps(imu)
            z.writestr('input-capture.jsonl.prev',first_row+'\n'+json.dumps(dict(imu,t=left)))
            z.writestr('input-capture.jsonl',json.dumps(dict(imu,t=right))+'\n'+first_row)
            reader['read_input'](z,(7,'123'),30,backlog=edge_state)
        assert edge_state.get('rotationBoundary',{}).get('spansRetryThreshold') is expected
    timing=io_result(dict(rotationV1=history,rotationRetryV1=episode))['rotationTimingV1']
    assert timing['firstFailureFromStartMs']==-30 and timing['lastFailureFromStartMs']==2070
    assert timing['successStartFromStartMs']==3070
    edge_state={'ioSnapshot':io_result(dict(rotationV1=history,rotationRetryV1=dict(episode,successStartTickMs=3120)))}
    with ZipFile(io.BytesIO(),'w') as z:
        old=json.dumps(dict(imu,t=3119)).encode()
        new=json.dumps(dict(imu,t=3120)).encode()
        z.writestr('input-capture.jsonl.prev',b'\xef\xbb\xbf'+old+b'\r\n'+old)
        z.writestr('input-capture.jsonl',new+b'\r\n')
        reader['read_input'](z,(7,'123'),30,backlog=edge_state)
        boundary=edge_state['rotationBoundary']
        assert boundary['spansSuccessStart'] and not boundary['spansRetryThreshold']
        assert boundary['previousLastMsFromSuccessStart']==-1 and boundary['activeFirstMsFromSuccessStart']==0
        for key,number in [('previousLastRef',2),('activeFirstRef',1)]:
            ref=boundary[key]
            raw=z.read(ref['member']).splitlines(keepends=True)[number-1]
            assert ref['line']==number and hashlib.sha256(raw).hexdigest()==ref['rawLineSha256']
    measure = reader['capture_sample_field_bytes']
    totals, previous = {}, {}
    token = '{"nested":[1.00, "a,b}", "\\u2603", "\u2603"]}'
    line = ' { "other":{"event":2}, "ev\\u0065nt" : '+token+' , "testLane":false } '
    size = len(line.encode('utf-8'))+2
    for _ in range(2):
        measure(line,size,totals,previous)
    n = len(token.encode('utf-8'))
    assert totals['event'] == dict(rows=2,valueBytes=2*n,repeatedValueBytes=n)
    assert totals['testLane']['repeatedValueBytes'] == 5
    assert totals['physicalBytes'] == totals['otherBytes']+2*n+10 == 2*size
    measure('{}',3,totals,previous)
    measure(line,size,totals,previous)
    assert totals['event']['repeatedValueBytes']==n
    observe_tail=reader['observe_capture_tail']
    window_ticks=dict(beginTick=40,endTick=50)
    for when in (None,39,40,50,51):
        item={}
        observe_tail(item,when,1,window_ticks,30,True)
        assert 'captureTiming' not in item
    item={}
    observe_tail(item,42,1,window_ticks,30,True)
    for when,n in [(None,9),(41,3),(50,5),(51,7)]:
        observe_tail(item,when,n,window_ticks,30,False)
    assert item['captureTiming']==dict(msIntoCall=2,msBeforeReturn=8,followingBytesStrictlyInside=3,
        followingBytesAtBoundary=5,followingBytesOutside=7,followingBytesUnknown=9,childHandleProven=False)
    bounded = dict(window_ticks, loopInterior=dict(latestStartTick=44, earliestEndTick=48, unallocatedMs=2))
    item = {}
    observe_tail(item,44,99,bounded,30,True)
    for when,n in [(None,1),(42,2),(43,4),(44,8),(45,16),(48,32),(49,64),(50,128)]:
        observe_tail(item,when,n,bounded,30,False)
    assert item['captureTiming']['loopBounds']==dict(crossingStrictlyInside=False,
        followingBytesDefinitelyInside=16, followingBytesPossiblyInsideOnly=108,
        followingBytesNotStrictlyInside=130, followingBytesUnknown=1, writeTimeProven=False)
    grouped = {}
    observe_tail(grouped,45,100,bounded,30,True,'sample')
    for tick, size, kind in [(45,7,'controller-family-imu'),(45,7,'controller-family-imu'),
                             (48,8,'sample'),(None,3,'unterminated')]:
        observe_tail(grouped,tick,size,bounded,30,False,kind)
    assert grouped['captureTiming']['loopBounds']['physicalTailByKind']=={
        'controller-family-imu':dict(rows=2,bytes=14,definitelyInsideBytes=14),
        'sample':dict(rows=1,bytes=8,definitelyInsideBytes=0),
        'unterminated':dict(rows=1,bytes=3,definitelyInsideBytes=0)}
    receipt_key=dict(powerGeneration=1,rawGeneration=3,capturedTickMs=9,revision=17,sequence=0,ageMs=1)
    gyro=dict(writer,event='gyro-status-second',neptuneSampleCurrent=True,sampleTickMs=10,
              neptuneReceiptV1=receipt_key,gyroSeq=99)
    with ZipFile(io.BytesIO(),'w') as z:
        z.writestr('input-capture.jsonl',json.dumps(imu))
        gyro_rows=[gyro,dict(gyro,writerPid=8),dict(gyro,writerProcessCreation100ns='999'),
              dict(gyro,sampleTickMs=31),dict(gyro,neptuneSampleCurrent=False,neptuneReceiptV1=None),
              dict(gyro,neptuneSelectionV1='rejected')]
        gyro_rows.extend(dict(gyro,neptuneReceiptV1=dict(receipt_key,**change)) for change in
            [dict(powerGeneration=2),dict(rawGeneration=4),dict(revision=18),dict(sequence=1),
             dict(capturedTickMs=8,ageMs=2),dict(ageMs=0),dict(sequence=False)])
        z.writestr('gyro-motion-samples.log','\n'.join(map(json.dumps,gyro_rows)))
        reader['read_input'](z,(7,'123'),30,backlog=backlog)
        from ai_log_reader import NEPTUNE_SEQUENCE_SCOPE
        assert backlog['neptuneReceiptJoin']==dict(sequenceContextV1=dict(
            rows=dict(exactOnly=1,otherOnly=1,noSamePrefix=4),indexUnavailable=False,scope=NEPTUNE_SEQUENCE_SCOPE),
            adjacentOtherRouteToReady=0,routeExamples=[],enabledHostTriggerStates={},members=1,nonCurrentByReason={'not-recorded':{'unknown':1}},matchedRows=1,conflictingAxisRows=0,matchedWithAxes=0,noExactKeyRows=5,unmatchedStatusBeforeFirstImuTick=0,
            indexUnavailableRows=0,invalidRows=3,afterExportRows=1,deviceLossProven=False,gameConsumptionProven=False)
        capped=reader['NeptuneImuFootprint']()
        capped.capped=True
        assert reader['neptune_receipt_join'](z,(7,'123'),30,capped)['indexUnavailableRows']==6
    with ZipFile(io.BytesIO(),'w') as z:
        inactive=dict(gyro,neptuneSampleCurrent=False,neptuneSelectionV1='motion-unobserved',
                      neptuneReceiptV1=None,motionEnabled=False,hostAlive=False)
        statuses=[inactive,dict(inactive,neptuneSelectionV1='other-route',motionEnabled=True,hostAlive=True),
                  dict(inactive,neptuneSelectionV1='current'),dict(inactive,neptuneReceiptV1=receipt_key),
                  dict(gyro,sourceFamily='other'),dict(gyro,sequenceScopeV1='windows-counters-only'),
                  dict(gyro,neptuneSampleCurrent=1),dict(inactive,sampleTickMs=31)]
        z.writestr('gyro-motion-samples.log','\n'.join(map(json.dumps,statuses)))
        summary_join=reader['neptune_receipt_join'](z,(7,'123'),30,capped)
        assert summary_join['invalidRows']==5 and summary_join['afterExportRows']==1
        assert summary_join['nonCurrentByReason']=={'motion-unobserved':{'disabledHostDown':1},
                                                    'other-route':{'enabledHostAlive':1}}
    def check_selection_order():
        # A not-compared processor input used to replace the selection
        # vocabulary even for later rotations. Vary both row and carrier order.
        blocked=dict(gyro,writerEnvelopeSchema=1,sourceFamily='neptune-hid',processorReady=False,
                     neptuneSelectionV1='current',neptunePairGateV1='no-processor-result',
                     neptuneProcessorPathV1='empty-result',neptuneReceiptV1=dict(receipt_key,notReadyAxesV1=[1,2,3,4,5,6]))
        denied=dict(blocked,neptuneSampleCurrent=False,neptuneReceiptV1=None,sampleTickMs=11,
                    motionEnabled=True,hostAlive=True,neptunePairGateV1='no-snapshot',neptuneProcessorPathV1='no-snapshot',
                    neptuneSelectionV1='submission-check-rejected',neptuneSubmissionGuardV1='report-expired')
        group=[denied,dict(denied,neptuneSubmissionGuardV1=['private']),
               dict(denied,neptuneSelectionV1='motion-unobserved'),
               dict(denied,neptuneSelectionV1='no-capture-carrier'),
               dict(denied,writerPid=8),dict(denied,sampleTickMs=31),
               dict(denied,sourceFamily='other')]
        # A matching selected receipt with a refusal guard must not supply
        # another processor input, irrespective of rotation order.
        exclusive=dict(neptuneSubmissionGuardV1='power',neptuneMissingBusV1=[10,1],
                       neptuneBusPowerV1=1,neptuneDetailWindowV1=False,neptuneDetailElapsedMsV1=None,
                       neptuneZeroTailV1=[2,4,0,8],neptuneZeroBatchV1='single',neptuneZeroClockV1=1)
        group.extend(dict(blocked,**{field:value}) for field,value in exclusive.items())
        for parts in [([blocked,*group],[]),([*group,blocked],[]),(group,[blocked]),([blocked],group)]:
            with ZipFile(io.BytesIO(),'w') as z:
                for suffix,rows in zip(('', '.1'),parts):
                    if rows:
                        z.writestr('gyro-motion-samples.log'+suffix,b''.join(json.dumps(r).encode()+b'\r\n' for r in rows))
                check=reader['neptune_receipt_join'](z,(7,'123'),30,reader['NeptuneImuFootprint']())
                assert check['nonCurrentByReason']=={'submission-check-rejected':{'enabledHostAlive':2},
                        'motion-unobserved':{'enabledHostAlive':1},'other':{'enabledHostAlive':1}}
                assert check['invalidRows']==1+len(exclusive) and check['afterExportRows']==1
                assert check['processorInputsV1']['notComparedByReasonV1']['no-capture-carrier']['rows']==1
                guards=check['neptuneSubmissionGuardV1']
                assert {k:v['rows'] for k,v in guards.items()}=={'report-expired':1,'invalid':1,'conflict':2}
                assert 'private' not in json.dumps(check)
                for slot in guards.values():
                    loc=slot['first']
                    data=z.read(loc['member'])
                    line=data[loc['byteOffset']:][:loc['byteLength']]
                    assert line==data.splitlines(keepends=True)[loc['line']-1]
                    assert hashlib.sha256(line).hexdigest()==loc['rawLineSha256']
    check_selection_order()
    def check_periodic_power():
        base=dict(gyro,writerEnvelopeSchema=1,sourceFamily='neptune-hid',processorReady=False,
                  neptuneSelectionV1='motion-unobserved',neptuneSampleCurrent=False,neptuneReceiptV1=None,
                  neptunePairGateV1='no-snapshot',neptuneProcessorPathV1='no-snapshot',
                  neptuneMissingBusV1=[9,1],neptuneBusPowerV1=1,
                  neptuneDetailWindowV1=False,neptuneDetailElapsedMsV1=49)
        read=dict(base,neptuneNoSampleReadV1=[1,3,1])
        name='gyro-motion-samples.log'
        with ZipFile(io.BytesIO(),'w') as z:
            z.writestr(name+'.1',json.dumps(read)+'\n')
            rows=[base,read,dict(read,neptuneBusPowerV1=2**64-1),dict(read,neptuneBusPowerV1=0),
                  dict(read,neptuneBusPowerV1='private'),dict(read,neptuneMissingBusV1=[11,1]),
                  dict(read,writerPid=8),dict(read,sampleTickMs=31)]
            z.writestr(name,''.join(json.dumps(r)+'\r\n' for r in rows))
            join=reader['neptune_receipt_join'](z,(7,'123'),30,reader['NeptuneImuFootprint']())
            view=join['neptuneBusPowerV1']
            elapsed=join['neptuneDetailElapsedMsV1']
            assert {k:v['rows'] for k,v in elapsed.items()}=={'below-threshold':6,'conflict':1}
            assert elapsed['conflict']['first']['line']==6
            assert {k:v['rows'] for k,v in view.items()}=={
                'same':2,'different':1,'no-read':1,'invalid':1,'conflict':1,'unknown':1}
            assert 'private' not in json.dumps(view)
            for slot in view.values():
                ref=slot['first']
                raw=z.read(ref['member'])[ref['byteOffset']:][:ref['byteLength']]
                assert hashlib.sha256(raw).hexdigest()==ref['rawLineSha256']
    check_periodic_power()
    def check_zero_tail():
        base=dict(gyro,writerEnvelopeSchema=1,sourceFamily='neptune-hid',processorReady=False,
                  neptuneSelectionV1='motion-unobserved',neptuneSampleCurrent=False,neptuneReceiptV1=None,
                  neptunePairGateV1='no-snapshot',neptuneProcessorPathV1='no-snapshot',
                  neptuneMissingBusV1=[9,1],neptuneNoSampleReadV1=[1,3,1],neptuneZeroTailV1=[2,4,0,8])
        name='gyro-motion-samples.log'
        with ZipFile(io.BytesIO(),'w') as z:
            z.writestr(name+'.1',json.dumps(base)+'\n')
            group=[base,dict(base,neptuneNoSampleReadV1=[1,3,2]),dict(base,neptuneZeroTailV1=[2,4,2**32-1,8]),
                   dict(base,neptuneZeroTailV1=['private']),dict(base,neptuneZeroTailV1=[0,4,0,8]),
                   dict(base,neptuneZeroTailV1=[2,4,0,11]),dict(base,neptuneSubmissionGuardV1='raw'),
                   dict(base,writerPid=8),dict(base,sampleTickMs=31)]
            z.writestr(name,''.join(json.dumps(r)+'\n' for r in group))
            join=reader['neptune_receipt_join'](z,(7,'123'),30,reader['NeptuneImuFootprint']())
            assert 'neptuneBusPowerV1' not in join
            view=join['neptuneZeroTailV1']
            assert view['distinctKeys']==2 and not view['keyLimitReached'] and join['matchedRows']==0
            assert {k:v['rows'] for k,v in view['byState'].items()}=={
                'reported':4,'invalid':1,'zero-generation':1,'clock-conflict':1,'conflict':1}
            assert 'private' not in json.dumps(view)
            for slot in view['byState'].values():
                ref=slot['first']
                raw=z.read(ref['member'])[ref['byteOffset']:][:ref['byteLength']]
                assert hashlib.sha256(raw).hexdigest()==ref['rawLineSha256']
        with ZipFile(io.BytesIO(),'w') as z:
            states=('single','earlier-zero','earlier-motion','earlier-invalid','earlier-motion-invalid')
            samples=[dict(base,neptuneZeroBatchV1=s,neptuneZeroTailV1=[2,4,i,8]) for i,s in enumerate(states)]
            samples+=[dict(base,neptuneZeroBatchV1=['private']),dict(base,neptuneZeroBatchV1='single',neptuneZeroTailV1=None)]
            samples+=[dict(base,writerPid=8,neptuneZeroBatchV1='single',neptuneZeroClockV1=1),base]
            for item,clock in zip(samples,[1,True,[7,7],[8,8]]):
                item['neptuneZeroClockV1']=clock
            samples[-1]=dict(base,neptuneZeroClockV1='private')
            del samples[-1]['neptuneZeroTailV1']
            z.writestr(name,''.join(json.dumps(r)+'\n' for r in samples))
            join=reader['neptune_receipt_join'](z,(7,'123'),30,reader['NeptuneImuFootprint']())
            clocks=join['neptuneZeroClockV1']
            assert {s:v['rows'] for s,v in clocks.items()}=={
                'equal-tail':1,'invalid':1,'capture-after-window':1,'noncanonical':1,'unreported':2,'unbound':1}
            assert 'private' not in json.dumps(clocks)
            view=join['neptuneZeroBatchV1']
            assert {s:slot['rows'] for s,slot in view.items()}==dict.fromkeys((*states,'invalid','conflict'),1)
            assert 'private' not in json.dumps(view) and join['matchedRows']==0
    check_zero_tail()
    vector=dict(x=0.0,y=1,z=-1)
    complete=dict(imu,dps=vector,g=vector)
    for x,conflicts in [(0,0),(-0.0,1),(0.25,1)]:
        with ZipFile(io.BytesIO(),'w') as z:
            other_axis=dict(complete,g=dict(vector,x=x))
            z.writestr('input-capture.jsonl.prev',json.dumps(complete))
            z.writestr('input-capture.jsonl','\n'.join(map(json.dumps,[other_axis,other_axis,complete])))
            z.writestr('gyro-motion-samples.log',json.dumps(gyro))
            reader['read_input'](z,(7,'123'),30,backlog=backlog)
            joined=backlog['neptuneReceiptJoin']
            assert joined['conflictingAxisRows']==backlog['neptuneImu']['conflictingAxisKeysObserved']==conflicts
            assert joined['matchedWithAxes']==joined['matchedRows']==1-conflicts
    classify_trigger=reader['motion_trigger_observation']
    hold=dict(mode='off',trigger='lt',triggerResolved=True,triggerPressed=False,motionTriggered=False)
    for update,expected in [({},'lt-not-held'),(dict(trigger='rt'),'other-not-held'),
            (dict(mode='toggle'),'not-triggered'),(dict(triggerResolved=False),'unresolved'),
            (dict(triggerPressed=0),'unknown'),(dict(motionTriggered=True),'hold-unpressed-conflict'),
            (dict(triggerPressed=True,motionTriggered=True),'triggered'),
            (dict(mode='on',triggerPressed=True,motionTriggered=True),'inverse-pressed-conflict'),
            (dict(mode='on',triggerPressed=True),'inverse-pressed'),
            (dict(mode='on',motionTriggered=True),'triggered'),
            (dict(mode='on'),'not-triggered'),
            (dict(mode='toggle',motionTriggered=True),'triggered'),
            (dict(triggerResolved=False,motionTriggered=True),'unresolved-active-conflict'),
            (dict(trigger=' L2 '),'lt-not-held')]:
        assert classify_trigger(dict(hold,**update))==expected
    live=dict(gyro,**hold,epoch=2,persona='elite',processorReady=True,hostAlive=True,motionEnabled=True,
              neptuneSelectionV1='current')
    waiting=dict(live,sampleTickMs=8,neptuneSampleCurrent=False,neptuneReceiptV1=None,
                 processorReady=False,neptuneSelectionV1='other-route')
    for events,expected_count in [([waiting,live],1),([waiting,{},live],0),
            ([waiting,dict(live,epoch=3)],0),([waiting,dict(live,epoch=2.0)],0),
            ([waiting,dict(live,persona='other')],0),([dict(waiting,sampleTickMs=9),live],0),
            ([waiting,dict(live,writerPid=8)],0),([waiting,dict(live,processorReady=False)],0)]:
        with ZipFile(io.BytesIO(),'w') as z:
            z.writestr('input-capture.jsonl',json.dumps(complete))
            z.writestr('gyro-motion-samples.log','\n'.join(map(json.dumps,events)))
            reader['read_input'](z,(7,'123'),30,backlog=backlog)
            joined=backlog['neptuneReceiptJoin']
            assert joined['adjacentOtherRouteToReady']==len(joined['routeExamples'])==expected_count
    # Actual non-Deck status can have an empty family. Missing legacy
    # fields are not the same as an explicit contradiction or malformed tag.
    windows='windows-counters-only'
    deck_scope=windows+';neptuneReceiptV1-for-selected-sample'
    for changes,valid in [({},True),(dict(sourceFamily='',sequenceScopeV1=windows),True),
            (dict(sourceFamily='neptune-hid'),False),(dict(sourceFamily=None),False),
            (dict(sequenceScopeV1=deck_scope),False),(dict(sequenceScopeV1=None),False),
            (dict(sequenceScopeV1='bad'),False),(dict(sequenceScopeV1=[]),False)]:
        with ZipFile(io.BytesIO(),'w') as z:
            z.writestr('input-capture.jsonl',json.dumps(complete))
            z.writestr('gyro-motion-samples.log','\n'.join(map(json.dumps,[dict(waiting,**changes),live])))
            reader['read_input'](z,(7,'123'),30,backlog=backlog)
            joined=backlog['neptuneReceiptJoin']
            assert joined['invalidRows']==int(not valid),changes
            assert joined['adjacentOtherRouteToReady']==int(valid),changes
            assert joined['matchedWithAxes']==1
    with ZipFile(io.BytesIO(),'w') as z:
        statuses=[dict(inactive,sourceFamily='neptune-hid',sequenceScopeV1=deck_scope),
                  dict(inactive,sequenceScopeV1=None),dict(inactive,sourceFamily='windows'),
                  dict(inactive,sourceFamily='neptune-hid',sequenceScopeV1=windows)]
        z.writestr('gyro-motion-samples.log','\n'.join(map(json.dumps,statuses)))
        checked=reader['neptune_receipt_join'](z,(7,'123'),30,capped)
        assert checked['invalidRows']==3 and checked['nonCurrentByReason']=={'motion-unobserved':{'disabledHostDown':1}}
    for start_plan,end_plan,expected in [('deck-ui','none','none'),('cleanup','other-neutral','other-neutral'),
            ('deck-ui+cleanup',True,'unsupported'),('none',[],'unsupported')]:
        with ZipFile(io.BytesIO(),'w') as z:
            z.writestr('input-capture.jsonl',json.dumps(complete))
            z.writestr('gyro-motion-samples.log','\n'.join(map(json.dumps,[
                dict(waiting,outputNeutralPlanV1=start_plan),dict(live,outputNeutralPlanV1=end_plan)])))
            reader['read_input'](z,(7,'123'),30,backlog=backlog)
            trace,=backlog['neptuneReceiptJoin']['routeExamples']
            assert trace['neutralPlanAtStart']==start_plan and trace['neutralPlanAtEnd']==expected
    # Same-tick distinct sequences count separately. A later observation,
    # different raw generation, revision, power or ambiguous axis key cannot
    # establish earlier motion in this interval.
    prior_imu=dict(complete,t=7,capturedAt=6,neptuneRevSeqV1=[17,9])
    decoy=dict(prior_imu,t=5,capturedAt=4)
    for selected_tick in (10,11):
        with ZipFile(io.BytesIO(),'w') as z:
            inputs=[dict(complete,t=selected_tick),prior_imu,dict(prior_imu,neptuneRevSeqV1=[17,10]),
                    dict(decoy,t=12,neptuneRevSeqV1=[17,12]),dict(decoy,rawGeneration=8),
                    dict(decoy,neptuneRevSeqV1=[18,9]),dict(decoy,powerGeneration=2),
                    decoy,dict(decoy,g=dict(vector,x=2))]
            z.writestr('input-capture.jsonl','\n'.join(map(json.dumps,inputs)))
            z.writestr('gyro-motion-samples.log','\n'.join(map(json.dumps,[dict(waiting,sampleTickMs=3),live])))
            reader['read_input'](z,(7,'123'),30,backlog=backlog)
            traces=backlog['neptuneReceiptJoin']['routeExamples']
            if selected_tick>10:
                assert not traces
            else:
                assert traces[0]['triggerAtStart']==traces[0]['triggerAtEnd']=='lt-not-held'
                assert traces[0]['neutralPlanAtStart']==traces[0]['neutralPlanAtEnd']=='unreported'
                assert backlog['neptuneReceiptJoin']['enabledHostTriggerStates']=={'lt-not-held':2}
                assert traces[0]['firstRetainedCaptureMsAfterStatus']==3
                assert traces[0]['selectedCaptureMsAfterStatus']==6
                assert traces[0]['retainedKeysThroughSelectedTick']==3
                witness=traces[0]['imuWitnessV1']
                assert witness['earliestKeys']==2 and witness['earliestUnique'] is None
                assert witness['selected']['line']==1 and witness['selected']['observedTick']==10
                assert backlog['neptuneReceiptJoin']['sequenceContextV1']['rows']=={'exactOnly':1}
    def check_axis_witness():
        prev='input-capture.jsonl.prev'
        active='input-capture.jsonl'
        statuses='\n'.join(map(json.dumps,[dict(waiting,sampleTickMs=3),live]))
        for earlier in (True,False):
            with ZipFile(io.BytesIO(),'w') as z:
                head=b'\xef\xbb\xbf'+json.dumps(prior_imu).encode()+b'\r\n'
                old=json.dumps(complete).encode()+b'\n'
                z.writestr(prev,head+old)
                decoys=[dict(complete,t=9,sampleAgeMs=0,writerPid=9),
                        dict(complete,t=9,sampleAgeMs=0,neptuneRevSeqV1=[17,5]),imu]
                prefix=b''.join(json.dumps(r).encode()+b'\n' for r in decoys)
                chosen=dict(complete,t=9,sampleAgeMs=0) if earlier else complete
                body=json.dumps(chosen).encode()
                z.writestr(active,prefix+body+b'\r\n'+body)
                z.writestr('gyro-motion-samples.log',statuses)
                local={}
                reader['read_input'](z,(7,'123'),30,backlog=local)
                trace,=local['neptuneReceiptJoin']['routeExamples']
                evidence=trace['imuWitnessV1']
                def ref(member,line,start,raw,tick):
                    return dict(member=member,line=line,byteOffset=start,byteLength=len(raw),
                                rawLineSha256=hashlib.sha256(raw).hexdigest(),observedTick=tick)
                assert evidence['earliestKeys']==1 and evidence['earliestUnique']==ref(prev,1,0,head,7)
                expected=ref(active,4,len(prefix),body+b'\r\n',9) if earlier else ref(prev,2,len(head),old,10)
                assert evidence['selected']==expected
        for bad in (dict(complete,g=dict(vector,x=2)),dict(complete,dps=None)):
            with ZipFile(io.BytesIO(),'w') as z:
                z.writestr(prev,json.dumps(complete))
                z.writestr(active,json.dumps(bad))
                z.writestr('gyro-motion-samples.log',statuses)
                local={}
                reader['read_input'](z,(7,'123'),30,backlog=local)
                assert not local['neptuneReceiptJoin']['routeExamples']
        # A later member can contain the earlier clock. Keep two distinct
        # conflict sides, never the new earliest reference twice.
        index=reader['NeptuneImuFootprint']()
        def feed(row,member,bom=False):
            line=json.dumps(row)
            raw=(b'\xef\xbb\xbf' if bom else b'')+line.encode()+b'\r\n'
            index.add(row,line,30,source=(member,1,0,raw))
            return hashlib.sha256(raw).hexdigest()
        left=feed(complete,prev,True)
        right=feed(dict(complete,t=9,sampleAgeMs=0,g=dict(vector,x=2)),active)
        key,=index.reports
        pair=index.blocker_witness(key,'conflicting-axes')
        assert [pair[k]['rawLineSha256'] for k in ('capture','conflict')]==[left,right]
        assert index.reports[key] is False
        index=reader['NeptuneImuFootprint']()
        sparse={k:v for k,v in complete.items() if k not in ('dps','g')}
        first=feed(sparse,prev,True)
        assert index.blocker_witness(key,'key-without-axes')['capture']['rawLineSha256']==first
        bad=feed(dict(complete,g=None),active)
        feed(sparse,prev)
        assert index.blocker_witness(key,'invalid-axes')['capture']['rawLineSha256']==bad
        for reason in ('partial','index-limit','invalid-status-axes','unqualified-status'):
            assert not index.blocker_witness(key,reason)
    check_axis_witness()
    with ZipFile(io.BytesIO(),'w') as z:
        source_row=dict(powerGeneration=1,readContextStable=True,snapshotKnown=True,readAttemptSequence=1,
                        topologyGeneration=3,inputSource='none',live=False)
        frame_row=dict(writer,event='input-host-frame-evidence',diagnosticOnly=True,observedTick=9,
                       source=source_row,powerGeneration=1,hostActive=True,hostSubmission='frame-accepted')
        notices=[dict(frame_row,writerPid=8),dict(frame_row,powerGeneration=True),dict(frame_row,observedTick=11),
                 dict(frame_row,source=dict(source_row,powerGeneration=2)),
                 dict(frame_row,source=dict(source_row,readContextStable=False)),frame_row,
                 dict(frame_row,source=dict(source_row,inputSource='neptune-hid',live=True,readAttemptSequence=2))]
        z.writestr('virtual-gamepad.log','\n'.join(map(json.dumps,notices)))
        example=dict(fromTick=8,toTick=10,selectedPowerGeneration=1)
        reader['motion_frame_context'](z,(7,'123'),[example])
        context_frames=example['frameContext']
        assert context_frames['rows']==2 and not context_frames['sameEpochProven']
        assert [e['attempt'] for e in context_frames['observations']]==[1,2]
        assert context_frames['snapshotCountsV1']=={'unreported':2}
    with ZipFile(io.BytesIO(),'w') as z:
        change=dict(frame_row,formatVersion=2,snapshotReason='state-change',diagnosticRecoveryReoffer=False)
        periodic=dict(change,snapshotReason='periodic',frameScopeSchema=1)
        notices=[periodic]*9+[change,dict(change,frameTopologyOnlyV1=True),
                dict(change,diagnosticRecoveryReoffer=True),dict(change,frameScopeSchema=1),
                dict(periodic,frameScopeSchema=True),dict(periodic,frameTopologyOnlyV1=True),
                dict(change,frameTopologyOnlyV1=1),dict(periodic,diagnosticRecoveryReoffer=True)]
        z.writestr('virtual-gamepad.log','\n'.join(map(json.dumps,notices)))
        reader['motion_frame_context'](z,(7,'123'),[example])
        frames=example['frameContext']
        assert frames['snapshotCountsV1']=={'periodic':9,'state-change':1,'topology-only':1,
                                            'recovery-reoffer':1,'unverified':5}
        assert frames['rows']==17 and frames['omittedObservations']==9
        assert [r['snapshotKindV1'] for r in frames['observations']]==['periodic']*8
    with ZipFile(io.BytesIO(),'w') as z:
        z.writestr('virtual-gamepad.log.1',json.dumps(change))
        z.writestr('virtual-gamepad-frames.log','\n'.join(map(json.dumps,[periodic,change,dict(periodic,success=False)])))
        z.writestr('virtual-gamepad-frames.log.1',json.dumps(periodic))
        reader['motion_frame_context'](z,(7,'123'),[example])
        frames=example['frameContext']
        assert frames['snapshotCountsV1']=={'periodic':2,'state-change':1} and frames['members']==3
        assert frames['dedicatedRows']==2
        for suffix in ('.prev','.previous'):
            z.writestr('virtual-gamepad.log'+suffix,json.dumps(change))
            z.writestr('virtual-gamepad-frames.log'+suffix,json.dumps(periodic))
        reader['motion_frame_context'](z,(7,'123'),[example])
        frames=example['frameContext']
        assert frames['members']==7 and frames['dedicatedRows']==4
        assert frames['snapshotCountsV1']=={'periodic':4,'state-change':3}
        z.writestr('VIRTUAL-GAMEPAD-FRAMES.LOG',json.dumps(periodic))
        try:
            reader['motion_frame_context'](z,(7,'123'),[example])
        except ValueError as exc:
            assert str(exc)=='ambiguous frame log'
        else:
            raise AssertionError('case-aliased periodic frame file accepted')
    for names in [('VIRTUAL-GAMEPAD-FRAMES.LOG',),('virtual-gamepad.log.1','VIRTUAL-GAMEPAD.LOG.1')]:
        with ZipFile(io.BytesIO(),'w') as z:
            for name in names:
                z.writestr(name,json.dumps(periodic))
            try:
                reader['motion_frame_context'](z,(7,'123'),[example])
            except ValueError as exc:
                assert str(exc)=='ambiguous frame log'
            else:
                raise AssertionError('case-aliased frame input accepted')
    frame_row=dict(frame_row,pid=7,writerEnvelopeSchema=1,formatVersion=2)
    ack_check=reader['motion_frame_ack']
    ack=dict(hostAckAccepted=True,tupleCapturedBeforeRequest=True,runId='r',hostInstanceId='h',
             epoch=2,persona='elite',commandSequence=17,receiptCompletedTick=9,profileIdentity='profile')
    bind=('r','h',2,'elite','target',1,'hash',1,'profile')
    ack_example=dict(epoch=2,_persona='elite',selectedPowerGeneration=1)
    def check_ack(bindings,**changes):
        item=dict(frame_row,frameProof=dict(hostReceipt=dict(ack,**changes),sampleSequence=1,
                                           motionPairProofId='pair-unproven-safe-zero'))
        return ack_check(item,ack_example,bindings)
    assert check_ack({'h':[bind]}) is None
    assert check_ack({'h':[bind]},sampleSequence=1)['motionProof']=='pair-unproven-safe-zero'
    for invalid in (True,1.0,2,None):
        assert check_ack({'h':[bind]},sampleSequence=invalid) is None
    compact_ack=dict(frame_row,formatVersion=2,snapshotReason='periodic',frameCopiesV1=2,
                     frameProof=dict(hostReceipt=ack,sampleSequence=1))
    assert ack_check(compact_ack,ack_example,{'h':[bind]})['sample']==1
    assert 'sampleSequence' not in ack
    for marker in (True,1,3,4):
        assert ack_check(dict(compact_ack,frameCopiesV1=marker),ack_example,{'h':[bind]}) is None
    conflict=dict(compact_ack,frameProof=dict(hostReceipt=dict(ack,sampleSequence=1),sampleSequence=1))
    assert ack_check(conflict,ack_example,{'h':[bind]}) is None
    ack['sampleSequence']=1
    assert check_ack({'h':[bind,(*bind[:4],'other',*bind[5:])]}) is None
    for change in (dict(epoch=2.0),dict(epoch=3),dict(persona='other'),dict(hostAckAccepted=1),
                   dict(receiptCompletedTick=10),dict(commandSequence=True),dict(runId='different')):
        assert check_ack({'h':[bind]},**change) is None
    # Nine periodic observations precede an accepted frame in another
    # member. Display budget and ZIP order must not determine ACK coverage.
    accepted=dict(frame_row,formatVersion=2,writerEnvelopeSchema=1,pid=7,
                  snapshotReason='state-change',diagnosticRecoveryReoffer=False,
                  frameProof=dict(hostReceipt=ack,sampleSequence=1))
    suppressed=dict(accepted,hostSubmission='publication-suppressed',hostActive=False,
                    snapshotReason='periodic',frameScopeSchema=1,frameProof={})
    with ZipFile(io.BytesIO(),'w') as z:
        z.writestr('virtual-gamepad.log.1','\n'.join(map(json.dumps,[suppressed]*9)))
        z.writestr('virtual-gamepad.log','\ufeff\r\n{}\u2028'+'\r\n'.join(map(json.dumps,[
            accepted,dict(accepted,pid=8),dict(accepted,writerEnvelopeSchema=True),
            dict(accepted,ok=False),dict(accepted,success=False,snapshotReason='periodic',frameScopeSchema=1),
            dict(suppressed,success=False),
            dict(accepted,formatVersion=1),dict(accepted,frameProof=dict(hostReceipt=ack,sampleSequence=2)),
            dict(accepted,frameTopologyOnlyV1=True),dict(accepted,hostSubmission='publication-suppressed')])))
        z.writestr('virtual-gamepad-frames.log',json.dumps(dict(suppressed,hostActive=True,
                    hostSubmission='frame-accepted',frameProof=accepted['frameProof'])))
        ex=dict(ack_example,fromTick=8,toTick=10)
        reader['motion_frame_context'](z,(7,'123'),[ex],{'h':[bind]})
        ctx=ex['frameContext']
        assert ctx['rows']==20 and len(ctx['observations'])==8 and ctx['omittedObservations']==12
        assert ctx['snapshotCountsV1']['explicit-failure']==3
        witnesses=ctx['firstByAckAndSnapshotV1']
        late=witnesses['matched']['state-change']
        assert late['member']=='virtual-gamepad.log' and late['record']==3
        assert late['textSha256']==hashlib.sha256(json.dumps(accepted).encode()).hexdigest()
        physical=('{}\u2028'+json.dumps(accepted)+'\r\n').encode()
        assert (late['line'],late['recordInLine'],late['byteOffset'],late['byteLength'])==(2,2,5,len(physical))
        assert late['rawLineSha256']==hashlib.sha256(physical).hexdigest()
        assert witnesses['matched']['periodic']['member']=='virtual-gamepad-frames.log'
        assert witnesses['unverified']['explicit-failure']['record']==6
        assert witnesses['publication-suppressed']['periodic']['record']==1
        assert ctx['ackRowsV1']=={'publication-suppressed':9,'matched':3,'unverified':8}
        assert ctx['matchedAckBySnapshotV1']=={'state-change':1,'topology-only':1,'periodic':1}
        assert all(x['epochMatchedAck'] is None for x in ctx['observations'])
        assert not ctx['gameDeliveryProven']
        assert ctx['matchedAckMotionV1']=={'unknown':{'unreported':3}}
    def check_sdk_frame_join():
        source=dict(source_row,inputSource='neptune-hid',live=True,admittedMask=0,readStartedTick=7,readCompletedTick=8)
        sdk=dict(source=dict(source,readPowerGeneration=1,readTopologyGeneration=3),
                 nativeReceiptJson=dict(ack,ok=True,powerGeneration=1,targetId='target',configRevision=1,configHash='hash'),
                 commandSequence=17,wireSampleSequence=1,wireMonotonicTick=8)
        match=dict(accepted,source=source,observedTick=10)
        def check(rows,state,*,sample=sdk,repeated=False,extra=None,captured=10,gap=None):
            join=reader['_SdkFrameJoin']()
            join.add(sample,dict(line=1),captured)
            if repeated:
                join.add(sample,dict(line=2),captured)
            with ZipFile(io.BytesIO(),'w') as z:
                z.writestr('virtual-gamepad.log','\n'.join(map(json.dumps,rows)))
                if extra:
                    z.writestr('virtual-gamepad-frames.log.previous',json.dumps(extra))
                reader['motion_frame_context'](z,(7,'123'),[],{'h':[bind]},export_tick=30,sdk_join=join)
            summary=join.summary()
            assert summary['rows']=={state:2 if repeated else 1},summary
            assert 'target' not in json.dumps(summary['firstByState'])
            if gap:
                assert summary['unmatchedReadV1']['rows']=={gap:1},summary
            return summary['frameMotionRelationV1']
        key=[3,7,17,0]
        marked=dict(sdk,source=dict(sdk['source'],sdkNeptuneReadV1=key))
        def domain(value):
            return dict(match,source=dict(source,neptuneReadV1=value))
        missing=dict(match,source=dict(source,neptuneReadOmissionV1='motion-unobserved'))
        both=dict(match,source=dict(source,neptuneReadOmissionV1='motion-unobserved',neptuneReadV1=key))
        for sample,row,state in [(sdk,missing,'frameOmissionOnly'),(marked,missing,'omissionConflict'),
                (marked,both,'invalid'),(sdk,match,'unreported'),(marked,match,'sdkOnly'),(sdk,domain(key),'frameOnly'),
                (marked,domain(key),'same'),(marked,domain([3,7,17,1]),'conflict'),
                (marked,domain([3,7,18,0]),'conflict'),(marked,domain([3,7,17,False]),'invalid'),
                (marked,domain([3,9,17,0]),'afterWire')]:
            view=check([row],'matchedLocalAck',sample=sample)
            assert view['rows']=={state:1},view
            ref=view['firstByState'][state]
            assert ref['session']['line']==ref['frame']['line']==1
        for reason in ('connected-mask','no-revision','motion-unobserved','no-tick','after-wire',None,[],'unknown'):
            for base in (sdk,marked):
                carrier=dict(base,source=dict(base['source'],sdkNeptuneOmissionV1=reason))
                valid=base is sdk and reason not in (None,[],'unknown')
                relation=check([domain(key)],'matchedLocalAck',sample=carrier)
                assert relation['rows']=={('omissionConflict' if valid else 'invalid'):1}
                join=reader['_SdkFrameJoin']()
                join.add(carrier,dict(line=2),10)
                join.match_motion(reader['NeptuneImuFootprint']())
                expected='omitted:'+reason if valid else 'invalid'
                assert join.summary()['motionCandidateV1']['rows']=={expected:1}
        def omitted(reason):
            return dict(sdk,source=dict(sdk['source'],sdkNeptuneOmissionV1=reason))
        early=dict(match,observedTick=8,source=dict(source,neptuneReadOmissionV1='after-observation'))
        later_wire=dict(marked,wireMonotonicTick=9,source=dict(marked['source'],sdkNeptuneReadV1=[3,9,17,0]))
        # The frame predates its host receipt: no ACK credit even if the later SDK key is valid.
        assert check([early],'ackUnverified',sample=later_wire)['rows']=={'omissionUnverified':1}
        masked=dict(match,source=dict(source,admittedMask=1))
        for reason,row,state in [
                ('motion-unobserved',missing,'sameOmission'),('no-tick',missing,'omissionConflict'),
                ('connected-mask',masked,'omissionMaskConfirmed'),
                ('connected-mask',match,'omissionConflict'),
                ('motion-unobserved',masked,'omissionConflict'),
                ('motion-unobserved',match,'omissionUnverified'),
                ('no-tick',dict(match,source=dict(source,admittedMask=False)),'invalid'),
                ('no-revision',dict(match,source={k:v for k,v in source.items() if k!='admittedMask'}),'omissionUnverified'),
                ('after-wire',domain([3,9,17,0]),'omissionAfterWireConfirmed'),
                ('after-wire',domain([3,8,17,0]),'omissionConflict'),
                ('no-revision',domain([3,9,17,0]),'omissionConflict')]:
            relation=check([row],'matchedLocalAck',sample=omitted(reason))
            assert relation['rows']=={state:1},relation
        assert not check([masked,masked],'multipleFrames',sample=omitted('connected-mask'))['rows']
        assert not check([domain(key)]*2,'multipleFrames',sample=marked)['rows']
        assert not check([domain(key)],'repeatedSdkRead',sample=marked,repeated=True)['rows']
        assert not check([],'misplacedFrame',sample=marked,extra=domain(key))['rows']
        assert not check([],'noObservedFrame',sample=marked)['rows']
        assert check([domain(key)],'identityConflict',sample=dict(marked,commandSequence=18))['rows']=={'same':1}
        for marker,tick,expected in [([3,7,17,0],8,'matchedWithAxes'),([3,7,17,0],9,'axesOnlyLater'),
                ([3,7,17,0],31,'captureOnlyAfterStart'),([3,7,17,1],8,'noRetainedKey'),
                ([4,7,17,0],8,'noRetainedKey'),([3,7,17,False],8,'invalid'),
                ([3,9,17,0],8,'invalid'),(None,8,'invalid')]:
            join=reader['_SdkFrameJoin']()
            join.add(dict(sdk,source=dict(sdk['source'],sdkNeptuneReadV1=marker)),dict(line=2),10)
            with ZipFile(io.BytesIO(),'w') as z:
                raw=json.dumps(dict(complete,capturedAt=7,t=tick,sampleAgeMs=tick-7)).encode()+b'\r\n'
                z.writestr('input-capture.jsonl.previous',raw)
                reader['read_input'](z,(7,'123'),30,backlog={},sdk_join=join)
            evidence=join.summary()
            assert evidence['rows']=={'noObservedFrame':1}
            view=evidence['motionCandidateV1']
            assert view['rows']=={expected:1},view
            if expected in ('matchedWithAxes','axesOnlyLater'):
                ref=view['firstByState'][expected]['capture']
                assert ref['rawLineSha256']==hashlib.sha256(raw).hexdigest()
        for tick,frames,carrier,outcome in [
                (7,[domain(key)],marked,'sameKey:axesBeforeWire'),
                (8,[domain(key)],marked,'sameKey:axesAtWire'),
                (9,[domain(key)],marked,'sameKey:axesOnlyLater'),
                (31,[domain(key)],marked,'sameKey:captureOnlyAfterStart'),
                (8,[domain([3,7,17,1])],marked,'conflict'),
                (8,[match],sdk,'unreported'),
                (8,[masked],omitted('connected-mask'),'omissionMaskConfirmed'),
                (8,[domain(key)],omitted('motion-unobserved'),'omissionConflict'),
                (8,[domain([3,9,17,0])],omitted('after-wire'),'omissionAfterWireConfirmed'),
                (8,[domain(key)]*2,marked,None),
                (8,[domain(key)],dict(marked,commandSequence=18),None)]:
            join=reader['_SdkFrameJoin']()
            join.add(carrier,dict(line=2),10)
            with ZipFile(io.BytesIO(),'w') as z:
                raw=json.dumps(dict(complete,capturedAt=7,t=tick,sampleAgeMs=tick-7)).encode()+b'\r\n'
                z.writestr('input-capture.jsonl.previous',raw)
                z.writestr('virtual-gamepad.log','\n'.join(map(json.dumps,frames)))
                reader['read_input'](z,(7,'123'),30,backlog={},bindings={'h':[bind]},sdk_join=join)
            summary=join.summary()
            joined=summary['localAckMotionV1']
            assert joined['rows']==({outcome:1} if outcome else {}),summary
            assert sum(joined['rows'].values())==summary['rows']['matchedLocalAck']
            if outcome:
                ref=joined['firstByState'][outcome]
                assert ref['session']['line']==2 and ref['frame']['line']==1
                if outcome.startswith('sameKey:axes'):
                    assert ref['capture']['rawLineSha256']==hashlib.sha256(raw).hexdigest()
                else:
                    assert 'capture' not in ref
        check([match],'ackAfterCapture',captured=8)
        check([match],'matchedLocalAck',captured=9)
        check([],'noObservedFrame',gap='noWriterFrame')
        check([dict(match,source=dict(source,topologyGeneration=4))],'noObservedFrame',gap='noComparableContext')
        def attempt(n):
            return dict(match,source=dict(source,readAttemptSequence=n))
        middle=dict(sdk,source=dict(sdk['source'],readAttemptSequence=3))
        for values,reason in [([1,2],'afterReadRange'),([5,4],'beforeReadRange'),([4,1],'insideReadRange')]:
            check(list(map(attempt,values)),'noObservedFrame',sample=middle,gap=reason)
        check([match,dict(match,writerPid=8),dict(match,observedTick=31)],'matchedLocalAck')
        check([match,match],'multipleFrames')
        check([match],'repeatedSdkRead',repeated=True)
        check([match],'ackUnverified',sample=dict(sdk,nativeAccepted=False))
        check([match],'identityConflict',sample=dict(sdk,commandSequence=18))
        check([match],'ackBeforeWire',sample=dict(sdk,wireMonotonicTick=10))
        check([dict(match,source=dict(source,readStartedTick=6))],'readClockUnverified')
        check([dict(match,source=dict(source,readAttemptSequence=True))],'noObservedFrame')
        check([],'misplacedFrame',extra=match)
        check([match],'invalidRead',sample=dict(sdk,source=dict(sdk['source'],readPowerGeneration=True)))
    check_sdk_frame_join()
    def check_frame_separators():
        with ZipFile(io.BytesIO(),'w') as z:
            note='quote"\u2028 slash\\\u2029 next\x85end'
            first=json.dumps(dict(accepted,note=note),ensure_ascii=False)
            second=json.dumps(dict(accepted,ok=False,note=note),ensure_ascii=False)
            raw=('\ufeff'+first+'\x85'+second).encode()
            z.writestr('virtual-gamepad.log',raw)
            reader['motion_frame_context'](z,(7,'123'),[ex],{'h':[bind]})
            ctx=ex['frameContext']
            assert ctx['ackRowsV1']=={'matched':1,'unverified':1}
            witnesses=ctx['firstByAckAndSnapshotV1']
            for i,(ref,body) in enumerate([(witnesses['matched']['state-change'],first),
                                            (witnesses['unverified']['explicit-failure'],second)],1):
                assert ref['line']==1 and ref['recordInLine']==ref['record']==i
                assert ref['byteOffset']==0 and ref['byteLength']==len(raw)
                assert ref['rawLineSha256']==hashlib.sha256(raw).hexdigest()
                assert ref['textSha256']==hashlib.sha256(body.encode()).hexdigest()
    check_frame_separators()
    with ZipFile(io.BytesIO(),'w') as z:
        safe='pair-unproven-safe-zero'
        deck='hc-controller-neptune-hid-v1'
        def status(neutral,proof):
            return dict(accepted,semanticNeutral=neutral,frameProof=dict(accepted['frameProof'],motionPairProofId=proof))
        frames=[status(True,safe)]*9+[status(False,safe),status(False,deck),status(True,deck),
                status(1,deck),status(False,None),status(True,'new-label'),dict(status(True,deck),pid=8)]
        z.writestr('virtual-gamepad.log','\n'.join(map(json.dumps,frames)))
        reader['motion_frame_context'](z,(7,'123'),[ex],{'h':[bind]})
        ctx=ex['frameContext']
        assert ctx['matchedAckMotionV1']=={'neutral':{safe:9,deck:1,'other':1},
            'not-neutral':{safe:1,deck:1,'invalid':1},'unknown':{deck:1}}
        assert ctx['ackRowsV1']=={'matched':15,'unverified':1} and ctx['omittedObservations']==8
        assert all(o['epochMatchedAck']['semanticNeutral'] is True for o in ctx['observations'])
        assert not ctx['gameDeliveryProven']
    assert ctx['receiptTimingV1']=={'selection-unknown':15}
    with ZipFile(io.BytesIO(),'w') as z:
        def delayed(completed):
            return dict(accepted,observedTick=10,frameProof=dict(sampleSequence=1,
                        hostReceipt=dict(ack,receiptCompletedTick=completed)))
        # All observations have the same in-window tick; receipts need not.
        z.writestr('virtual-gamepad.log','\n'.join(json.dumps(delayed(t)) for t in [7,8,9,10,11]+[8]*9))
        timed=dict(ack_example,fromTick=8,toTick=10,selectedCaptureMsAfterStatus=1)
        reader['motion_frame_context'](z,(7,'123'),[timed],{'h':[bind]})
        ctx=timed['frameContext']
        assert ctx['receiptTimingV1']=={'before-window':1,'before-selected':10,'same-tick':1,'after-selected':1}
        assert ctx['ackRowsV1']=={'matched':13,'unverified':1}
        assert ctx['observations'][0]['epochMatchedAck']['receiptMsFromStatus']==-1
        assert [o['epochMatchedAck']['receiptMsFromSelected'] for o in ctx['observations'][1:4]]==[-1,0,1]
        assert ctx['observations'][4]['epochMatchedAck'] is None and not ctx['gameDeliveryProven']
    # The status is logged before submission. A same-read frame may be
    # observed later and must not inflate the earlier transition window.
    def check_selected_read():
        key=dict(attempt=1,topology=3)
        selected_source=dict(source_row,inputSource='neptune-hid',live=True)
        later=dict(accepted,observedTick=12,source=selected_source,
                   frameProof=dict(sampleSequence=1,hostReceipt=dict(ack,receiptCompletedTick=11)))
        def marked(seq):
            return dict(later,source=dict(selected_source,admittedMask=0,neptuneReadV1=[3,9,17,seq]))
        timed=dict(later,source=dict(selected_source,readStartedTick=9,readCompletedTick=10))
        def stamped(tick):
            return dict(marked(0),frameCopiesV1=1,source=dict(marked(0)['source'],
                        readStartedTick=tick,readCompletionAgeMs=12-tick))
        for read_key,rows,expected,unique,*bus in [
                (key,[stamped(8)],1,False,[8,8]),(key,[stamped(9)],1,True,[9,9]),
                (key,[stamped(10)],1,False,[10,10]),
                (key,[timed],1,True,[9,10]),(key,[timed],1,False,[8,10]),
                (key,[timed],1,False,[9,9]),(key,[timed],1,False,[9,False]),
                (key,[dict(later,source=dict(selected_source,admittedMask=0,neptuneReadOmissionV1='no-tick'))],1,False),
                (key,[marked(False)],1,False),
                (key,[dict(later,source=dict(selected_source,readStartedTick=9,readCompletedTick=10))],1,True),
                (key,[dict(later,source=dict(selected_source,readStartedTick=9,readCompletedTick=11))],1,False),
                (key,[dict(later,frameCopiesV1=1,source=dict(selected_source,readStartedTick=11,readCompletionAgeMs=1))],1,False),
                (key,[dict(later,frameCopiesV1=1,source=dict(selected_source,readStartedTick=9,readCompletionAgeMs=3))],1,True),
                (key,[dict(later,frameCopiesV1=1,source=dict(selected_source,readStartedTick=9,readCompletionAgeMs=2))],1,False),
                (key,[dict(later,source=dict(selected_source,readStartedTick=11,readCompletedTick=9))],1,False),
                (key,[marked(0),marked(1),marked(False)],3,False),
                (key,[later],1,True),(key,[later,later],2,False),
                (key,[dict(later,source=dict(selected_source,admittedMask=0,neptuneReadV1=[3,9,17,0]))],1,True),
                (key,[dict(later,source=dict(selected_source,admittedMask=0,neptuneReadV1=[3,9,17,1]))],1,False),
                (dict(key,attempt=True),[later],0,False),(dict(key,topology=3.0),[later],0,False),
                (key,[dict(later,success=False)],1,False),
                (key,[dict(later,frameProof=accepted['frameProof'])],1,False),
                (key,[dict(later,observedTick=31),dict(later,pid=8),dict(later,powerGeneration=2),
                      dict(later,source=dict(selected_source,readAttemptSequence=True)),
                      dict(later,source=dict(selected_source,topologyGeneration=4)),
                      dict(later,source=dict(selected_source,inputSource='none'))],0,False)]:
            with ZipFile(io.BytesIO(),'w') as z:
                z.writestr('input-capture.jsonl',json.dumps(complete))
                status=dict(live,neptuneReceiptV1=dict(live['neptuneReceiptV1'],frameReadV1=read_key))
                if bus: status['neptuneReceiptV1']['busTicksV1']=bus[0]
                z.writestr('gyro-motion-samples.log','\n'.join(map(json.dumps,[waiting,status])))
                z.writestr('virtual-gamepad.log.previous','\n'.join(map(json.dumps,rows)))
                reader['read_input'](z,(7,'123'),30,backlog=backlog,bindings={'h':[bind]})
                trace,=backlog['neptuneReceiptJoin']['routeExamples']
                result=trace['frameContext']['selectedReadRowsV1']
                assert result['rows']==expected and ('uniqueLocalAck' in result)==unique,result
                if expected==1 and 'neptuneReadOmissionV1' in rows[0]['source']:
                    assert result['imuKeyRowsV1']=={'omitted:no-tick':1}
                if bus and not unique:
                    reason=('captureClockConflict' if 'neptuneReadV1' in rows[0]['source'] else
                            'invalidStatusClock' if bus[0][1] is False else 'readClockConflict')
                    assert result['readClockRowsV1']=={reason:1},result
                if expected==1 and (rows[0]['source'].get('readCompletedTick')==11 or
                                    rows[0]['source'].get('readCompletionAgeMs')==1):
                    assert result['readClockRowsV1']=={'completedAfterStatus':1}
                if expected==3:
                    assert result['imuKeyRowsV1']=={'same':1,'different':1,'invalid':1}
                    assert result['first']['imuKeyStateV1']=='same'
                    assert result['second']['imuKeyStateV1']=='different' and result['second']['line']==2
                    assert 'sameImuKeyV1' not in result
                elif expected==1 and 'neptuneReadV1' in rows[0]['source']:
                    seq=rows[0]['source']['neptuneReadV1'][-1]
                    if type(seq) is bool:
                        assert result['imuKeyRowsV1']=={'invalid':1} and 'sameImuKeyV1' not in result
                    else:
                        assert result['sameImuKeyV1'] is (seq==0)
                assert trace['frameContext']['rows']==0
                if unique:
                    assert result['first']['msAfterStatus']==2 and result['uniqueLocalAck']['command']==17
                    assert not result['uniqueLocalAck']['gameDeliveryProven']
        status=dict(live,neptuneReceiptV1=dict(live['neptuneReceiptV1'],frameReadV1=key))
        # A matching but misplaced observation prevents a unique local ACK.
        # It must not be admitted to the dedicated periodic totals.
        for suffix in ('','.1','.prev','.previous'):
            for same_read in (True,False):
                with ZipFile(io.BytesIO(),'w') as z:
                    z.writestr('input-capture.jsonl',json.dumps(complete))
                    z.writestr('gyro-motion-samples.log','\n'.join(map(json.dumps,[waiting,status])))
                    z.writestr('virtual-gamepad.log',json.dumps(marked(0)))
                    unrelated=[dict(later,writerProcessCreation100ns='456'),dict(later,observedTick=31),
                        dict(later,source=dict(selected_source,topologyGeneration=4)),
                        dict(later,source=dict(selected_source,readAttemptSequence=True))]
                    bad=[marked(0),dict(marked(0),success=False)] if same_read else []
                    name='virtual-gamepad-frames.log'+suffix
                    data=b'\r\n'.join(json.dumps(r).encode() for r in unrelated+bad)
                    z.writestr(name,data)
                    local={}
                    reader['read_input'](z,(7,'123'),30,backlog=local,bindings={'h':[bind]})
                    joined=local['neptuneReceiptJoin']
                    trace,=joined['routeExamples']
                    selected=trace['frameContext']['selectedReadRowsV1']
                    assert selected['rows']==1 and trace['frameContext']['rows']==0
                    assert sum(joined['frameMotionSourceV1']['rows'].values())==1
                    assert ('uniqueLocalAck' in selected)==(not same_read)
                    assert ('sameImuKeyV1' in selected)==(not same_read)
                    if same_read:
                        assert selected['misplacedFramesV1']=={'state-change':1,'explicit-failure':1}
                        ref=selected['firstMisplacedV1']
                        assert ref['member']==name and ref['line']==5
                        part=data[ref['byteOffset']:ref['byteOffset']+ref['byteLength']]
                        assert part==data.splitlines(keepends=True)[4]
                        assert ref['rawLineSha256']==hashlib.sha256(part).hexdigest()
                    else:
                        assert 'misplacedFramesV1' not in selected
        # A second escaped event or key is still the same status/BUS read.
        # Reconstruct witnesses from original bytes, not reserialized JSON.
        before=b'\xef\xbb\xbf'+json.dumps(dict(waiting,note='a\u2028b\x85c'),ensure_ascii=False).encode()+b'\r\n'
        after=json.dumps(status).replace('neptuneSampleCurrent',r'\u006eeptuneSampleCurrent').encode()
        frame=json.dumps(later)
        escaped=frame.replace('input-host-frame-evidence',r'input-host-frame-\u0065vidence')
        assert escaped!=frame and json.loads(escaped)==later and json.loads(after)==status
        for duplicate_status,frames,expected in [(False,[escaped],1),(False,[frame,escaped],2),(True,[frame],0)]:
            with ZipFile(io.BytesIO(),'w') as z:
                z.writestr('input-capture.jsonl',json.dumps(complete))
                z.writestr('gyro-motion-samples.log',before+after)
                if duplicate_status:
                    z.writestr('gyro-motion.log.prev',after)
                z.writestr('virtual-gamepad.log','\n'.join(frames))
                reader['read_input'](z,(7,'123'),30,backlog=backlog,bindings={'h':[bind]})
                trace,=backlog['neptuneReceiptJoin']['routeExamples']
                ref=trace['statusWitnessV1']
                assert ref['member']=='gyro-motion-samples.log'
                for i,(key_name,raw,offset) in enumerate([('before',before,0),('after',after,len(before))],1):
                    assert ref[key_name]==dict(line=i,byteOffset=offset,byteLength=len(raw),
                                               rawLineSha256=hashlib.sha256(raw).hexdigest())
                result=trace['frameContext']['selectedReadRowsV1']
                assert result['rows']==expected and ('uniqueLocalAck' in result)==(expected==1)
                if expected:
                    line=(frames[0]+('\n' if expected>1 else '')).encode()
                    witness=result['first']
                    assert witness['rawLineSha256']==hashlib.sha256(line).hexdigest()
                    assert witness['byteLength']==len(line) and witness['byteOffset']==0
                if duplicate_status:
                    assert trace['selectedFrameReadV1']['statusRows']==2
        for marker in (False,[1,3,2],None):
            with ZipFile(io.BytesIO(),'w') as z:
                z.writestr('input-capture.jsonl',json.dumps(complete))
                z.writestr('gyro-motion-samples.log','\n'.join(map(json.dumps,
                    [waiting,dict(status,neptuneNoSampleReadV1=marker)])))
                z.writestr('virtual-gamepad.log',json.dumps(later))
                reader['read_input'](z,(7,'123'),30,backlog=backlog,bindings={'h':[bind]})
                trace,=backlog['neptuneReceiptJoin']['routeExamples']
                result=trace['frameContext']['selectedReadRowsV1']
                assert ('uniqueLocalAck' in result)==(marker is None)
                if marker is not None:
                    assert result['keyState']=='selection-conflict'
        unselected=dict(status,neptuneSampleCurrent=False,neptuneReceiptV1=None,
                        neptuneSelectionV1='motion-unobserved',sourceFamily='neptune-hid',
                        neptuneNoSampleReadV1=[1,3,1],processorReady=False)
        for member,other,unique in [
                ('gyro-motion.log.previous',unselected,False),
                ('gyro-motion.log.previous',dict(unselected,windowsView={}),False),
                ('gyro-motion.log.previous',dict(unselected,windowsView={},sampleTickMs=31),True),
                ('gyro-motion.log.previous',dict(unselected,neptuneNoSampleReadV1=[1,3,True]),True),
                ('gyro-motion.log.previous',dict(unselected,neptuneNoSampleReadV1=[1,4,1]),True),
                ('gyro-motion.log.previous',dict(unselected,sampleTickMs=31),True),
                ('gyro-motion.log.previous',dict(unselected,writerPid=8),True),
                ('gyro-motion.log.previous',status,False),
                ('gyro-motion-samples.log.prev',dict(status,neptuneReceiptV1=dict(
                    status['neptuneReceiptV1'],sequence=888)),False),
                ('gyro-motion-samples.log.1',dict(status,writerPid=8),True),
                ('gyro-motion.log',dict(status,sampleTickMs=31,neptuneReceiptV1=dict(
                    status['neptuneReceiptV1'],ageMs=22)),True)]:
            with ZipFile(io.BytesIO(),'w') as z:
                z.writestr('input-capture.jsonl',json.dumps(complete))
                z.writestr(member,json.dumps(other))
                z.writestr('gyro-motion-samples.log.previous','\n'.join(map(json.dumps,[waiting,status])))
                z.writestr('virtual-gamepad.log',json.dumps(later))
                reader['read_input'](z,(7,'123'),30,backlog=backlog,bindings={'h':[bind]})
                trace,=backlog['neptuneReceiptJoin']['routeExamples']
                result=trace['frameContext']['selectedReadRowsV1']
                assert ('uniqueLocalAck' in result)==unique
                if other is unselected or ('windowsView' in other and not unique and other.get('neptuneSampleCurrent') is False):
                    assert result['keyState']=='selection-conflict'
                    assert trace['selectedFrameReadV1']['conflictV1']['member']==member
                elif not unique:
                    assert result['keyState']=='repeated-status-read'
                    assert trace['selectedFrameReadV1']['statusRows']==2
        with ZipFile(io.BytesIO(),'w') as z:
            z.writestr('gyro-motion.log.prev',json.dumps(status))
            z.writestr('GYRO-MOTION.LOG.PREV',json.dumps(status))
            try:
                reader['read_input'](z,(7,'123'),30,backlog=backlog)
            except ValueError as exc:
                assert str(exc)=='ambiguous gyro status log'
            else:
                raise AssertionError('ambiguous gyro status accepted')
    check_selected_read()
    def check_frame_motion():
        # No gyro-status-second rows: the frame can still identify a retained IMU.
        def frame_read(values,tick=12,**patch):
            source=dict(source_row,inputSource='neptune-hid',live=True,admittedMask=0,neptuneReadV1=values)
            return dict(accepted,observedTick=tick,source=source,**patch)
        key=[3,9,17,0]
        for inputs,outcome in [([complete],'matchedWithAxes'),([dict(complete,t=13)],'axesOnlyLater'),
                ([imu],'missingAxes'),([complete,dict(complete,g=dict(vector,x=2))],'conflictingAxes')]:
            with ZipFile(io.BytesIO(),'w') as z:
                z.writestr('input-capture.jsonl','\n'.join(map(json.dumps,inputs)))
                z.writestr('virtual-gamepad.log','\n'.join(map(json.dumps,[
                    frame_read(key),frame_read(key,31),frame_read(key,writerPid=8),frame_read(key,pid=8),
                    frame_read([3,9,17,False]),frame_read([3,13,17,0]),frame_read([4,9,17,0]),
                    frame_read([3,9,18,0]),frame_read([3,9,17,1])])))
                z.writestr('virtual-gamepad-frames.log.1',json.dumps(dict(frame_read(key),
                    snapshotReason='periodic',frameScopeSchema=1)))
                z.writestr('native-detail.log',json.dumps(frame_read(key)))
                reader['read_input'](z,(7,'123'),30,backlog=backlog)
                counts=backlog['neptuneReceiptJoin']['frameMotionSourceV1']['rows']
                assert counts=={outcome:2,'afterExportStart':1,'invalid':3,'noRetainedKey':3},counts
                seq=backlog['neptuneReceiptJoin']['frameMotionSourceV1']['sequenceContextV1']
                assert seq['rows']==dict(exactOnly=2,noSamePrefix=2,otherOnly=1),seq
        with ZipFile(io.BytesIO(),'w') as z:
            z.writestr('input-capture.jsonl',json.dumps(complete))
            z.writestr('input-capture.jsonl.prev',json.dumps(dict(complete,neptuneRevSeqV1=[17,1])))
            z.writestr('gyro-motion-samples.log',json.dumps(live))
            z.writestr('virtual-gamepad.log',json.dumps(frame_read(key)))
            reader['read_input'](z,(7,'123'),30,backlog=backlog)
            join=backlog['neptuneReceiptJoin']
            assert join['sequenceContextV1']['rows']=={'exactAndOther':1}
            assert join['frameMotionSourceV1']['sequenceContextV1']['rows']=={'exactAndOther':1}
    check_frame_motion()
    def check_capture_names():
        from ai_log_reader import NEPTUNE_CAPTURE_FILES
        assert reader['CAPTURE_MEMBERS']==NEPTUNE_CAPTURE_FILES
        for name in NEPTUNE_CAPTURE_FILES+('old!input-capture.jsonl','input-capture.jsonl.2'):
            with ZipFile(io.BytesIO(),'w') as z:
                z.writestr(name,json.dumps(complete))
                z.writestr('gyro-motion-samples.log',json.dumps(live))
                local={}
                reader['read_input'](z,(7,'123'),30,backlog=local)
                assert local['neptuneReceiptJoin']['matchedRows']==int(name in NEPTUNE_CAPTURE_FILES)
        with ZipFile(io.BytesIO(),'w') as z:
            z.writestr('input-capture.jsonl.1',json.dumps(complete))
            z.writestr('INPUT-CAPTURE.JSONL.1',json.dumps(complete))
            local={}
            try:
                reader['read_input'](z,(7,'123'),30,backlog=local)
            except ValueError as exc:
                assert str(exc)=='ambiguous capture log' and not local
            else:
                raise AssertionError('ambiguous capture log admitted')
    check_capture_names()
    motion_key=reader['controller_motion_key']
    from collections import Counter as EvidenceCounts
    m=dict(calibrationOwner='neptune-session',sampleObserved=True,physicalIdentity='neptune-hid',
           powerGeneration=1,rawGeneration=3,capturedAt=9,captureEpoch=17,
           processed=True,sourcePairProven=True,orientationFinite=True)
    with ZipFile(io.BytesIO(),'w') as z:
        compact_sample=dict(base,t=10,slot=0,buttons=0,imu=dict(imuActive=False),
                            matrixIdentity='hc-neptune-report-body-axes',controllerMotion=m)
        absent=dict(calibrationOwner='neptune-session',sampleObserved=False,processed=False,
                    sourcePairProven=False,orientationFinite=True,selectedSide=0)
        variants=[{},dict(controllerMotion=absent),dict(controllerMotion=None),
                  dict(imu=dict(imuActive=0)),dict(imu=dict(imuActive=False,other=True)),dict(t=31),
                  dict(writerPid=9),dict(matrixIdentity='different')]
        z.writestr('input-capture.jsonl','\n'.join(json.dumps(dict(compact_sample,busTick=i,**change))
                                            for i,change in enumerate(variants)))
        reader['read_input'](z,(7,'123'),30,backlog=backlog)
        assert backlog['controllerMotionCandidates']['compactWindowsImu']==dict(
            rows=4,processedNeptune=2,processedWithBodyAxes=1,neptuneUnobserved=1,
            unqualifiedOrUnknown=1,neptuneInactivityProven=False)
    def check_sample_context():
        with ZipFile(io.BytesIO(),'w') as z:
            config=dict(enabled=False,motionRuntimeEnabled=True,virtualTargetEnabled=True,targetGyroEnabled=False,
                        motionActionEnabled=True,motionEnabled=True,virtualTargetPersona='fixture',motionMode='off',
                        motionTrigger='lt',targetStick='right',gyroProvider='g',accelProvider='a')
            axis=dict(sourceSha256='',sourceScope='scope',validationScope='test',provider='winrt',legacyFieldOverride=False)
            recipe=dict(gyro=dict(axis,id='g'),accel=dict(axis,id='a'),admissionIndependent=True)
            refresh=dict(compact_sample,deckContextRefreshV1=True,testLaneConfig=config,
                         hcSelectorCandidate=dict(resolved=False,providerBindingProven=False,effectiveRecipeReceipt=recipe),
                         hcMatrixCandidate=dict(resolved=False,providerBindingProven=False,recipeReceipt=recipe))
            z.writestr('input-capture.jsonl.prev',json.dumps(refresh))
            variants=[compact_sample,dict(refresh,writerPid=8),dict(refresh,hcSelectorCandidate={}),
                      refresh,dict(refresh,deckContextRefreshV1=1),dict(refresh,t=31)]
            z.writestr('input-capture.jsonl','\n'.join(json.dumps(dict(r,busTick=i+100)) for i,r in enumerate(variants)))
            local={}
            reader['read_input'](z,(7,'123'),30,backlog=local)
            view=local['sampleContextV1']['members']
            assert local['sampleContextV1']['configRowsV1']['input-capture.jsonl']==dict(
                absent=1,missingValidPrefix=1,withoutSelectorMatch=1,withSelectorMatch=2)
            assert local['sampleContextV1']['recipeRowsV1']['input-capture.jsonl']==dict(
                matrixAbsent=1,invalidSelector=1,selectorMatch=2)
            assert view['input-capture.jsonl.prev']['refreshRows']==1
            assert view['input-capture.jsonl.prev']['deckObservationIncomplete']==1
            assert view['input-capture.jsonl']==dict(samples=4,deckObservationIncomplete=4,testLaneConfig=3,hcSelectorCandidate=2,
                testLaneConfigMissingPrefix=1,hcSelectorCandidateMissingPrefix=2,refreshRows=1,invalidRefreshRows=2,
                invalidMarker=1,invalidSelector=1)
        with ZipFile(io.BytesIO(),'w') as z:
            cap=dict(schema=1,deviceClass='HandheldCompanion.Devices.SteamDeck',sourceRoute='controller-specific',
                     controllerProvider='neptune-hid',deckTextV1=True,controllerSampleObserved=True)
            variants=[cap,dict(cap,controllerSampleObserved=False),dict(cap,controllerSampleObserved=1),
                      dict(cap,reason='conflict'),dict(cap,deckTextV1=1)]
            rows=[dict(compact_sample,busTick=i,hcMatrixCandidate=dict(motionCapability=c)) for i,c in enumerate(variants)]
            rows.extend([dict(rows[1],writerPid=8),dict(rows[1],t=31)])
            z.writestr('input-capture.jsonl','\n'.join(map(json.dumps,rows))+'\n')
            local={}
            reader['read_input'](z,(7,'123'),30,backlog=local)
            observed=local['sampleContextV1']['members']['input-capture.jsonl']
            assert observed['deckTextRows']==3 and observed['invalidDeckTextRows']==2
            assert observed['deckObservationBothTrue']==3 and observed['deckObservationInvalid']==1
            assert observed['deckObservationConflict']==1 and observed['samples']==5
        with ZipFile(io.BytesIO(),'w') as z:
            drop=dict(writer,kind='sample-queue-drop',t=31,dropped=1,reason='diagnostic-writer-backlog',
                      contextSlotsDroppedV1=1)
            rows=[dict(refresh,busTick=1),drop,dict(refresh,busTick=2,t=11,testLaneConfig=dict(config,enabled=True))]
            rows[0]['note']='a\u2028b\u2029c\x85d'
            records=[json.dumps(r,ensure_ascii=False).encode() for r in rows]
            records[0]=b'\xef\xbb\xbf'+records[0]+b'\r\n'
            records[1]+=b'\n'
            z.writestr('input-capture.jsonl',b''.join(records))
            def location(i):
                return dict(line=i+1,byteOffset=sum(map(len,records[:i])),byteLength=len(records[i]),
                            rawLineSha256=hashlib.sha256(records[i]).hexdigest())
            local={}
            reader['read_input'](z,(7,'123'),30,backlog=local)
            changes=local['sampleContextV1']['configComparisonsV1']['input-capture.jsonl']
            assert changes['changedPairs']==0 and changes['breaks']=={'contextDropReported':1}
            assert changes['firstBreakV1']['contextDropReported']==location(1)
            coverage=changes['afterDropV1']
            assert coverage['withLaterConfig']==1 and coverage['withoutConfigRows']==0
            assert coverage['examples'][0]['config']['line']==3 and coverage['examples'][0]['end']=='valid-config'
            assert coverage['withLaterRefresh']==1 and coverage['withoutRefreshRows']==0
            assert coverage['examples'][0]['refresh']==location(2)
            assert coverage['refreshReasonsV1']=={'unreported':1}
        for invalid in (b'{}\r{}',b'{}\xe2\x80\xa8{}',b'{}\xff',b'{}'+b' '*(reader['MAX_LOG_ROW_BYTES']-1)+b'\n'):
            with ZipFile(io.BytesIO(),'w') as z:
                z.writestr('input-capture.jsonl',invalid)
                try:
                    reader['read_input'](z,(7,'123'),30,backlog={})
                except ValueError:
                    pass
                else:
                    raise AssertionError('accepted malformed physical capture row')
    check_sample_context()
    k=motion_key(dict(t=10,controllerMotion=m))
    assert k==(1,3,9,17)
    def check_legacy_clock():
        from ai_log_reader import NeptuneClockCandidates
        # Same captured millisecond; logging ticks are intentionally later.
        records=[dict(complete,t=20,sampleAgeMs=1),dict(complete,t=20,sampleAgeMs=1),
                 dict(complete,t=20,sampleAgeMs=2,neptuneRevSeqV1=[17,1]),
                 dict(complete,t=31,sampleAgeMs=1,neptuneRevSeqV1=[17,2])]
        for extra,expected in [([], 'oneOfSeveralAtClock'),
                ([dict(complete,t=21,sampleAgeMs=1,neptuneRevSeqV1=[17,1])],'severalAtClock')]:
            with ZipFile(io.BytesIO(),'w') as z:
                z.writestr('input-capture.jsonl.prev',json.dumps(compact_sample))
                z.writestr('input-capture.jsonl','\n'.join(map(json.dumps,records+extra)))
                local={}
                reader['read_input'](z,(7,'123'),30,backlog=local)
                view=local['controllerMotionCandidates']
                assert view['legacyClockV1']['rows']=={expected:1},view
                assert not view['legacyClockV1']['exactSequenceProven']
                assert view['rowsByEvidence']=={'multiple':1} and 'reportedSequenceV1' not in view
        limited=NeptuneClockCandidates(1)
        limited.observe((*k,0),1)
        limited.observe((*k,1),2)
        assert limited.summary({(k,10):1})['state']=='index-limit'
    check_legacy_clock()
    def check_controller_sequence():
        for seq in (False,True,None,1.0,-1,2**32):
            assert motion_key(dict(t=10,controllerMotion=dict(m,seqV1=seq)))=='invalidSequence'
        for seq in (0,1,2**32-1):
            assert motion_key(dict(t=10,controllerMotion=dict(m,seqV1=seq)))==(*k,seq)
        selected=dict(compact_sample,controllerMotion=dict(m,seqV1=0))
        different=dict(complete,neptuneRevSeqV1=[17,1],g=dict(vector,x=2))
        for records,expected in [([complete,different],'matchedWithAxes'),([different],'noRetainedKey'),
                ([dict(complete,t=11)],'axesOnlyLater'),([imu],'missingAxes'),
                ([complete,dict(complete,g=dict(vector,x=2))],'conflictingAxes'),
                ([complete,dict(complete,g=dict(vector,x=True))],'invalidAxes'),
                ([dict(complete,g=dict(vector,x=True)),complete],'invalidAxes'),
                ([dict(complete,t=31)],'captureOnlyAfterStart'),
                ([dict(complete,t=31,neptuneRevSeqV1=[17,False])],'noRetainedKey'),
                ([dict(complete,t=31,neptuneCopiesV1=True)],'noRetainedKey'),
                ([complete,dict(complete,t=31,g=dict(vector,x=True))],'matchedWithAxes')]:
            with ZipFile(io.BytesIO(),'w') as z:
                z.writestr('input-capture.jsonl.prev',json.dumps(selected))
                z.writestr('input-capture.jsonl','\n'.join(map(json.dumps,[selected,*records])))
                local={}
                reader['read_input'](z,(7,'123'),30,backlog=local)
                result=local['controllerMotionCandidates']
                assert result['reportedSequenceV1']['rowsByEvidence']=={expected:1},result
                assert result['duplicateSamples']==1 and not result['rowsByEvidence']
        for extra,expected in [([], 'otherReadTickOnly'),([dict(complete,t=12,sampleAgeMs=1)],'sameReadLogLater'),
                ([dict(complete,t=10,sampleAgeMs=1)],'sameReadAndLogTick')]:
            with ZipFile(io.BytesIO(),'w') as z:
                z.writestr('input-capture.jsonl.prev',json.dumps(selected))
                z.writestr('input-capture.jsonl','\n'.join(map(json.dumps,[
                    dict(complete,t=9,sampleAgeMs=0),dict(different,t=10,sampleAgeMs=1),
                    dict(complete,t=31,sampleAgeMs=1),*extra])))
                local={}
                reader['read_input'](z,(7,'123'),30,backlog=local)
                assert local['controllerMotionCandidates']['reportedSequenceV1']['readClockV1']['rows']=={expected:1}
                bucket=local['controllerMotionCandidates']['processorEvidenceV1']['byPath']['unreported']
                if extra:
                    timing=bucket['sameReadTimingV1']
                    assert timing['rows']==1 and timing['reportAgeMs']=={'1':1}
                    assert timing['imuLogOffsetMs']=={str(extra[0]['t']-10):1}
                else:
                    assert 'sameReadTimingV1' not in bucket
        def processor_row(bus,path,**patch):
            motion=dict(m,seqV1=0,processorV1=path)
            motion.update(patch)
            return dict(selected,busTick=bus,controllerMotion=motion)
        fresh=processor_row(11,'processed')
        reused=processor_row(12,'reused')
        refused=processor_row(13,'empty-result',processed=False,sourcePairProven=False)
        contradictory=processor_row(14,'empty-result')
        invalid=processor_row(15,'private-value')
        legacy=dict(compact_sample,busTick=16)
        records=[fresh,reused,refused,contradictory,invalid,legacy,dict(fresh,t=31),dict(reused,writerPid=8)]
        for conflict in (False,True):
            with ZipFile(io.BytesIO(),'w') as z:
                raw=json.dumps(reused).encode()+b'\r\n'
                z.writestr('input-capture.jsonl.prev',raw+json.dumps(complete).encode()+b'\n')
                tail=[dict(complete,g=dict(vector,x=3))] if conflict else []
                z.writestr('input-capture.jsonl','\n'.join(map(json.dumps,records+tail)))
                local={}
                reader['read_input'](z,(7,'123'),30,backlog=local)
                candidate=local['controllerMotionCandidates']
                paths=candidate['processorEvidenceV1']['byPath']
                assert candidate['duplicateSamples']==1 and sum(v['rows'] for v in paths.values())==6
                assert 'private-value' not in json.dumps(paths)
                assert paths['unreported']['qualification']=={'legacyKey':1}
                assert paths['empty-result']['qualification']=={'notQualified':1}
                assert paths['conflict']['qualification']=={'conflictingFlags':1}
                assert paths['invalid']['qualification']=={'invalid':1}
                expected='conflictingAxes' if conflict else 'matchedWithAxes'
                for path in ('processed','reused'):
                    assert paths[path]['exactAxisStates']=={expected:1}
                    assert ('exactReadClocks' in paths[path])!=conflict
                assert candidate['reportedSequenceV1']['rowsByEvidence']=={expected:2}
                first=paths['reused']['first']
                assert first['member'] in ('input-capture.jsonl','input-capture.jsonl.prev')
                data=z.read(first['member'])[first['byteOffset']:][:first['byteLength']]
                assert hashlib.sha256(data).hexdigest()==first['rawLineSha256'] and json.loads(data)==reused
        with ZipFile(io.BytesIO(),'w') as z:
            z.writestr('input-capture.jsonl',json.dumps(fresh))
            z.writestr('input-capture.jsonl.prev',json.dumps(dict(reused,busTick=11)))
            try:
                reader['read_input'](z,(7,'123'),30,backlog={})
            except ValueError as exc:
                assert str(exc)=='conflicting controller motion sample'
            else:
                raise AssertionError('same BUS sample with two processor paths accepted')
        from ai_log_reader import NeptuneAxisClocks
        clocks=NeptuneAxisClocks(1)
        clocks.observe((*k,0),1,10)
        clocks.observe((*k,0),2,11)
        assert clocks.classify((*k,0),10)=='indexUnavailable'
        bucket={}
        clocks.record_timing(bucket,(*k,0),10)
        assert not bucket
        clocks=NeptuneAxisClocks(2)
        for age,offset,n in ((32,33,2),(33,32,3)):
            tick=k[-2]+age
            clocks.observe((*k,0),age,tick+offset)
            clocks.record_timing(bucket,(*k,0),tick,n)
        timing=bucket['sameReadTimingV1']
        assert timing['rows']==5 and timing['reportAgeMs']=={'32':2,'33+':3}
        assert timing['imuLogOffsetMs']=={'33+':2,'32':3}
    check_controller_sequence()
    with ZipFile(io.BytesIO(),'w') as z:
        z.writestr('input-capture.jsonl.prev','\n'.join(map(json.dumps,[
            dict(complete,t=31,neptuneCopiesV1=16),dict(complete,t=32),
            dict(complete,t=32,capturedAt=31),dict(complete,t=33,neptuneRevSeqV1=[17,1])])))
        z.writestr('input-capture.jsonl',json.dumps(dict(complete,t=30,neptuneRevSeqV1=[17,1])))
        z.writestr('gyro-motion-samples.log',json.dumps(live))
        reader['read_input'](z,(7,'123'),30,backlog=backlog)
        assert backlog['neptuneImu']['crossingKeysV1']==dict(state='counted',keys=2,rows=3,onlyAfterStartKeys=1)
        assert backlog['neptuneImu']['representedOffers']==1
        boundary=backlog['neptuneImu']['lineBoundaryV1']
        assert boundary['completeRows']==boundary['completeRepresentedOffers']==0
        assert boundary['unterminatedRows']==boundary['unterminatedRepresentedOffers']==1
        assert boundary['tails']['input-capture.jsonl.prev']['state']=='after-start'
    with ZipFile(io.BytesIO(),'w') as z:
        packed=json.dumps(dict(complete,t=30,neptuneCopiesV1=16)).encode()
        z.writestr('input-capture.jsonl',packed+b'\r\n'+packed)
        z.writestr('input-capture.jsonl.prev',json.dumps(dict(complete,t=30,neptuneCopiesV1=99)))
        local={}
        reader['read_input'](z,(7,'123'),30,backlog=local)
        boundary=local['neptuneImu']['lineBoundaryV1']
        assert boundary['completeRows']==boundary['unterminatedRows']==1
        assert boundary['completeRepresentedOffers']==boundary['unterminatedRepresentedOffers']==16
        assert boundary['tails']['input-capture.jsonl.prev']['state']=='invalid'
        assert boundary['tails']['input-capture.jsonl']['byteOffset']==len(packed)+2
        assert local['neptuneImu']['representedOffers']==32
        join=backlog['neptuneReceiptJoin']
        assert join['captureOnlyAfterStart']==1 and not join['matchedRows'] and not join['noExactKeyRows']
    for updates,expected in [(dict(captureEpoch=True),'invalid'),(dict(capturedAt=11),'invalid'),
            (dict(processed=False),'conflictingFlags'),(dict(sampleObserved=False),'conflictingFlags'),
            (dict(processed=False,sourcePairProven=False),'notQualified')]:
        assert motion_key(dict(t=10,controllerMotion=dict(m,**updates)))==expected
    assert motion_key(dict(t=10,controllerMotion=absent))=='unobserved'
    assert motion_key(dict(t=10,controllerMotion=dict(absent,missingSelectionV1='motion-unobserved')))=='unobserved'
    assert motion_key(dict(t=10,controllerMotion=dict(m,missingSelectionV1='frame-unavailable')))=='conflictingFlags'
    assert motion_key(dict(t=10,controllerMotion=dict(absent,missingSelectionV1=True)))=='invalid'
    for field in ('seqV1','capturedAt','captureEpoch','physicalIdentity','powerGeneration','rawGeneration'):
        assert motion_key(dict(t=10,controllerMotion=dict(absent,**{field:0})))=='conflictingFlags'
    # Repeated samples across a rotation must not multiply the candidate
    # count, and a changed motion identity is not the same sample.
    for variant in [{},dict(controllerMotion=dict(m,captureEpoch=18)),
                    dict(controllerMotion=dict(m,processed=False)),dict(controllerMotion=None),
                    dict(matrixIdentity='other'),dict(imu=dict(imuActive=0)),dict(lt=25)]:
        with ZipFile(io.BytesIO(),'w') as z:
            z.writestr('input-capture.jsonl.prev',json.dumps(compact_sample))
            z.writestr('input-capture.jsonl',json.dumps(dict(compact_sample,**variant)))
            try:
                reader['read_input'](z,(7,'123'),30,backlog=backlog)
            except ValueError as error:
                assert variant and str(error) in ('conflicting controller motion sample','conflicting local input')
            else:
                assert not variant
                evidence=backlog['controllerMotionCandidates']
                assert evidence['rowsByEvidence']=={'indexUnavailable':1}
                assert evidence['duplicateSamples']==1 and evidence['compactWindowsImu']['rows']==1
    projection_index=reader['NeptuneImuFootprint']()
    def classify_projection():
        return reader['motion_candidates'](projection_index,{k:2},EvidenceCounts())['rowsByEvidence']
    assert classify_projection()=={'indexUnavailable':2}
    for n,(changes,expected) in enumerate([(dict(rawGeneration=5),'none'),({},'single'),
            (dict(neptuneRevSeqV1=[17,1]),'multiple'),(dict(g=dict(vector,x=1)),'conflict')]):
        motion_record=dict(complete,**changes)
        projection_index.add(motion_record,json.dumps(motion_record),30)
        assert classify_projection()=={expected:2}
    for alternate,expected in [(vector,'identical'),(dict(vector,x=-0.0),'different'),
                               (dict(vector,z=0.25),'different'),(None,'incompleteAxes')]:
        index_imu=reader['NeptuneImuFootprint']()
        another=dict(complete if alternate is not None else imu,neptuneRevSeqV1=[17,1])
        if alternate is not None:
            another['g']=alternate
        for record_imu in (complete,another,another):
            index_imu.add(record_imu,json.dumps(record_imu),30)
        classification=reader['motion_candidates'](index_imu,{k:2},EvidenceCounts())
        if alternate is None:
            assert classification['rowsByEvidence']=={'incompleteAxes':2} and not classification['multiSequenceAxes']
        else:
            assert classification['multiSequenceAxes']=={expected:2} and not classification['exactSequenceProven']
    for bad_axis in (None,{},dict(vector,x=True),dict(vector,x=10**500)):
        probe=reader['NeptuneImuFootprint']()
        probe.add(dict(complete,g=bad_axis),'{}',30)
        assert probe.invalid==1 and not probe.reports
        for axis_records in ((dict(complete,g=bad_axis),),(complete,dict(complete,g=bad_axis)),
                     (dict(complete,g=bad_axis),complete),
                     (complete,dict(complete,g=bad_axis,neptuneRevSeqV1=[17,1])),
                     (complete,dict(complete,g=bad_axis,rawGeneration=5))):
            probe=reader['NeptuneImuFootprint']()
            for record in axis_records:
                probe.add(record,json.dumps(record),30)
            result=reader['motion_candidates'](probe,{k:2},EvidenceCounts())
            expected='single' if axis_records[-1].get('rawGeneration')==5 else 'invalidAxes'
            assert result['rowsByEvidence']=={expected:2} and not result['multiSequenceAxes'],result
    legacy=dict(imu)
    del legacy['neptuneRevSeqV1']
    with ZipFile(io.BytesIO(),'w') as z:
        z.writestr('input-capture.jsonl.prev',json.dumps(imu))
        imu_rows=[imu,dict(imu,t=11),dict(imu,neptuneRevSeqV1=[17,1]),dict(imu,rawGeneration=4),
              legacy,dict(imu,t=31),dict(imu,writerPid=99),dict(imu,writerProcessCreation100ns='789'),
              dict(imu,family='other'),dict(imu,neptuneRevSeqV1=[True,0]),dict(imu,sampleAgeMs=2)]
        z.writestr('input-capture.jsonl','\n'.join(map(json.dumps,imu_rows)))
        reader['read_input'](z,(7,'123'),30,backlog=backlog)
        result=backlog['neptuneImu']
        assert result['rows']==6 and result['distinctLines']==5 and result['distinctReportKeys']==3
        assert result['repeatedLineBytes']==len(json.dumps(imu).encode()) and result['missingRevSeq']==1
        assert result['invalidRows']==2 and result['afterExportRows']==1 and not result['hardwarePacketCountProven']
        assert result['latestAfterExportStartMs']==1
        assert result['afterExportUtf8BytesExcludingSeparators']==len(json.dumps(imu_rows[5]).encode())
        assert result['invalidRowUtf8BytesExcludingSeparators']==sum(len(json.dumps(r).encode()) for r in imu_rows[-2:])
        assert result['writerUtf8BytesExcludingSeparators']==sum(len(json.dumps(r).encode())
            for r in [imu,*imu_rows[:6],*imu_rows[-2:]])
    assert result['adjacentParsesReused']==0  # equal text across rotation only
    with ZipFile(io.BytesIO(),'w') as z:
        late=dict(complete,t=35,capturedAt=34,sampleAgeMs=1)
        def emit(row):
            return json.dumps(row).encode()+b'\n'
        z.writestr('input-capture.jsonl.prev',emit(late))
        z.writestr('input-capture.jsonl',b''.join(map(emit,[late,dict(late,neptuneCopiesV1=16),late,
            dict(late,neptuneCopiesV1=True),late,{},late,dict(late,t=36)]))+emit(late).rstrip())
        stats={}
        reader['read_input'](z,(7,'123'),30,backlog=stats)
        model=stats['neptuneImu']['afterExportTailModelV1']
        assert model['eligibleRows']==7 and model['declaredCopies']==22
        assert model['runs']==5 and model['equalAdjacentPairs']==2
        assert model['afterFullSlot']==model['afterNonFullSlot']==1
        assert model['idealSlotsAt16']==6 and model['longestRunCopies']==18
        import ai_log_reader as axis_reader
        from unittest.mock import patch
        probe=reader['NeptuneImuFootprint']()
        oversized=dict(late,padding='x'*4096)
        bad=dict(late,dps={})
        with patch.object(axis_reader,'neptune_axis_bytes',wraps=axis_reader.neptune_axis_bytes) as decode:
            for i,item in enumerate((late,late,bad,bad,late,oversized,oversized)):
                probe.add(item,json.dumps(item),30,source=('imu',i+1,0,emit(item)))
            assert decode.call_count==6 and probe.after_runs['eligibleRows']==5
            assert probe.after_runs['runs']==2 and probe.after_runs['declaredCopies']==5
        assert model['queueContinuityProven'] is False and stats['neptuneImu']['representedOffers']==0
        for changed in (dict(powerGeneration=late['powerGeneration']+1),dict(rawGeneration=late['rawGeneration']+1),
                        dict(capturedAt=33),dict(sampleAgeMs=0),dict(neptuneRevSeqV1=[18,0]),
                        dict(neptuneRevSeqV1=[17,1]),dict(dps=dict(late['dps'],x=-0.0))):
            probe=reader['NeptuneImuFootprint']()
            base=dict(late,dps=dict(late['dps'],x=0.0),neptuneRevSeqV1=[17,0])
            for i,item in enumerate((base,dict(base,**changed))):
                probe.add(item,json.dumps(item),30,source=('imu',i+1,0,emit(item)))
            assert probe.after_runs['runs']==2 and not probe.after_runs['equalAdjacentPairs'],changed
    with ZipFile(io.BytesIO(),'w') as z:
        line=json.dumps(dict(imu,t=35,capturedAt=34,sampleAgeMs=1),separators=(',',':')).encode()
        lf=line+b'\n'
        crlf=line+b'\r\n'
        z.writestr('input-capture.jsonl.prev',lf)
        z.writestr('input-capture.jsonl',lf*3+crlf*2+json.dumps(imu).encode()+b'\n'+lf+line)
        state={}
        reader['read_input'](z,(7,'123'),30,backlog=state)
        late=state['neptuneImu']
        assert late['afterExportRows']==8 and late['rows']==1
        assert late['afterExportAdjacentParsesReused']==3
        assert late['afterExportAdjacentRepeatBytes']==2*len(lf)+len(crlf)
        assert late['afterExportUtf8BytesExcludingSeparators']==8*len(line)
        assert late['afterExportByCaptureTimeV1']['afterStart']['rows']==8
        unknown=late['afterExportCallPhasesV1']['byReportTick']['windowUnknown']
        assert unknown['singleRows']==7 and unknown['unterminatedRows']==1
    with ZipFile(io.BytesIO(),'w') as z:
        late=[dict(imu,t=t,capturedAt=t-1,sampleAgeMs=1) for t in (31,32,33,34,35,36)]
        late[2]['neptuneCopiesV1']=True
        late[4]['neptuneCopiesV1']=16
        wire=[json.dumps(r).encode()+b'\n' for r in late]
        z.writestr('input-capture.jsonl',b''.join(wire))
        stats={'diagnosticCaptureCall':dict(beginTick=32,endTick=34)}
        reader['read_input'](z,(7,'123'),30,backlog=stats)
        phases=stats['neptuneImu']['afterExportCallPhasesV1']['byReportTick']
        assert phases['beforeCall']['rows']==1 and phases['boundary']['rows']==2
        assert phases['insideCall']['invalidCopyCounts']==1
        assert phases['afterCall']['packedRows']==1 and phases['afterCall']['declaredPackedCopies']==16
        assert phases['afterCall']['singleRows']==1
        assert sum(v['physicalBytes'] for v in phases.values())==sum(map(len,wire))
        assert stats['neptuneImu']['representedOffers']==0
        assert 'afterExportQueueClockV1' not in stats['neptuneImu']
    with ZipFile(io.BytesIO(),'w') as z:
        late=[dict(imu,t=t,capturedAt=c,sampleAgeMs=0) for t,c in
              ((32,31),(33,30),(36,32),(35,33),(40,38),(37,34))]
        raw=[json.dumps(row).encode()+b'\n' for row in late]
        z.writestr('input-capture.jsonl',b''.join(raw))
        for status,cut in [('unverified-writer',33),('writer-bound',True),('writer-bound',33)]:
            stats={'queueSnapshot':dict(status=status,snapshotTickMs=cut)}
            reader['read_input'](z,(7,'123'),30,backlog=stats)
            view=stats['neptuneImu'].get('afterExportQueueClockV1')
            if type(cut) is not int or status!='writer-bound':
                assert view is None
                continue
            periods=view['periods']
            assert [periods[k]['rows'] for k in ('beforeSnapshot','atSnapshot','capturedEarlierReportedLater',
                    'capturedAtSnapshotReportedLater','bothLater')]==[1,1,1,1,2]
            assert periods['bothLater']['firstReportOffsetMs']==4 and periods['bothLater']['lastReportOffsetMs']==7
            assert sum(v['physicalBytes'] for v in periods.values())==sum(map(len,raw))
        assert stats['neptuneImu']['representedOffers']==0
        assert stats['neptuneImu']['afterExportRows']==6
    assert result['afterExportByCaptureTimeV1']=={'throughStart':dict(rows=1,
        utf8BytesExcludingSeparators=len(json.dumps(imu_rows[5]).encode()),firstReportOffsetMs=1,lastReportOffsetMs=1)}
    with ZipFile(io.BytesIO(),'w') as z:
        late=[dict(imu,t=t,capturedAt=c,sampleAgeMs=0,note='测') for t,c in
              ((50,31),(31,30),(38,36),(32,29),(31,32))]
        raw=[json.dumps(row,ensure_ascii=False) for row in late]
        z.writestr('input-capture.jsonl',chr(10).join(raw))
        stats={}
        reader['read_input'](z,(7,'123'),30,backlog=stats)
        summary=stats['neptuneImu']
        assert summary['afterExportRows']==4 and summary['invalidRows']==1
        assert summary['rows']==summary['representedOffers']==0
        split=summary['afterExportByCaptureTimeV1']
        for label,indices,lo,hi in [('throughStart',(1,3),1,2),('afterStart',(0,2),8,20)]:
            assert split[label]==dict(rows=2,firstReportOffsetMs=lo,lastReportOffsetMs=hi,
                utf8BytesExcludingSeparators=sum(len(raw[i].encode()) for i in indices))
        assert sum(v['utf8BytesExcludingSeparators'] for v in split.values())==summary['afterExportUtf8BytesExcludingSeparators']
    with ZipFile(io.BytesIO(),'w') as z:
        raw=json.dumps(dict(imu,note='\u6d4b'),ensure_ascii=False)
        large=json.dumps(dict(imu,padding='a'*4096))
        bad=json.dumps(dict(imu,neptuneRevSeqV1=[17,False]))
        late=json.dumps(dict(imu,t=31))
        other=json.dumps(dict(imu,writerPid=8))
        old=json.dumps(legacy)
        changed=json.dumps(dict(imu,t=11))
        lines=[raw,raw,raw,changed,raw,'{}',raw,large,large,bad,bad,late,late,other,other,old,old]
        z.writestr('input-capture.jsonl','\n'.join(lines))
        parse=reader['field_json']
        from unittest.mock import Mock
        counted=Mock(wraps=parse)
        with member_patch.dict(reader['read_input'].__globals__,field_json=counted):
            reader['read_input'](z,(7,'123'),30,backlog=backlog)
        assert counted.call_count==len(lines)-3  # two through-start hits and one post-cut hit
        summary=backlog['neptuneImu']
        assert summary['afterExportAdjacentParsesReused']==1
        assert summary['afterExportAdjacentRepeatBytes']==len(late.encode())+1
        assert summary['adjacentParsesReused']==2 and summary['rows']==10
        assert summary['invalidRows']==summary['afterExportRows']==summary['missingRevSeq']==2
        assert summary['repeatedLineBytes']==4*len(raw.encode())+len(large)+len(old)
        assert summary['distinctReportKeys']==1 and summary['distinctLines']==4
    with ZipFile(io.BytesIO(),'w') as z:
        packed=dict(imu,neptuneCopiesV1=16)
        records=[packed,packed,dict(imu,neptuneCopiesV1=2),imu,legacy,
                 dict(packed,t=31),dict(packed,writerPid=8),dict(legacy,neptuneCopiesV1=3)]
        records.extend(dict(imu,neptuneCopiesV1=v) for v in (None,True,0,1,17,2.0,'2'))
        records.extend([notice,dict(notice,dropped=2,neptuneExtraCopiesDroppedV1=17),
                        dict(notice,dropped=2,neptuneExtraCopiesDroppedV1=0),
                        dict(notice,dropped=2,neptuneExtraCopiesDroppedV1=31)])
        z.writestr('input-capture.jsonl','\n'.join(map(json.dumps,records)))
        reader['read_input'](z,(7,'123'),30,backlog=backlog)
        counts=backlog['neptuneImu']
        assert counts['rows']==5 and counts['representedOffers']==36 and counts['packedRows']==3
        assert counts['adjacentParsesReused']==1 and counts['distinctReportKeys']==1
        assert counts['invalidRows']==8 and counts['afterExportRows']==1
        assert backlog['noticeRows']==4 and backlog['reportedAcrossRows']==158
        assert backlog['packedEvictionsV1']==dict(reportedRows=2,extraCopies=17,invalidRows=1,limitReached=False)
    assert backlog['contextEvictionsV1']['slots'] is None
    with ZipFile(io.BytesIO(),'w') as z:
        notices=[dict(notice,dropped=2,contextSlotsDroppedV1=v) for v in (2,0,3,True,-1)]
        z.writestr('input-capture.jsonl','\n'.join(map(json.dumps,[*notices,dict(notices[0],t=31)])))
        local={}
        reader['read_input'](z,(7,'123'),30,backlog=local)
        ctx=local['contextEvictionsV1']
        assert ctx['slots']==2 and ctx['invalidRows']==3 and ctx['reportedRows']==2
        assert local['reportedAcrossRows']==10 and not ctx['limitReached']
        assert 'sampleContextV1' not in local
        windows=local['afterDropByMemberV1']['input-capture.jsonl']
        assert windows['windowStatesV1']=={'noEligibleSample':5}
        assert windows['notices']==5 and windows['examples'][-1]['notice']['line']==6
    limited=reader['NeptuneImuFootprint']()
    limited.limit=1
    for item in (imu,imu,legacy,imu):
        limited.add(item,json.dumps(item),30)
    result=limited.summary()
    assert result['rows']==4 and result['fingerprintLimitReached'] and not limited.text and not limited.reports
    assert result['distinctLines'] is result['repeatedLineBytes'] is result['distinctReportKeys'] is None
    boundary = [(1, 2**64-1), (2, 0), (2, 2**64-1), (3, 0)]
    assert list(reader['capture_keys'](boundary, 1, 2)) == boundary[1:3]
    assert not list(reader['capture_keys'](boundary, 2, 2))
    assert reader['switch_cutoffs']({3:30, 2:50, 1:10, 4:80}, {1, 2, 4}, 100) == {1:29, 2:29, 4:100}
    power_scope = reader['sample_power_scope']
    generations = {(1,1):5, (2,2):6, (3,3):None}
    assert power_scope(generations, 1, 2, 6)['samePower'] is True
    assert power_scope(generations, 0, 2, 6)['samePower'] is False
    for start, stop in ((1,3),(3,4)):
        assert power_scope(generations, start, stop, 6)['samePower'] is None
    sd = {(1, 1): (0, 0), (3, 3): (1, 1), (104, 4): (0, 0)}
    history = {k: (True, 'neptune-hid', 0, state[0]) for k, state in sd.items()}
    history[2, 2] = (False, 'none', 0, 0)
    assert reader['input_window'](sd, 0, 104, history)['axisChanges'] is None
    interrupted=reader['input_window'](sd,0,104,history)
    assert interrupted['comparisonBreaks']=={'after-disconnected':1,'sample-gap':1}
    assert interrupted['longestExcludedSampleGapMs']==101
    assert interrupted['longestExcludedSampleGapBounds']==dict(fromTick=3,toTick=104,fromBusTick=3,
        toBusTick=4,sameEndpointValues=False,packetLossProven=False)
    equal=reader['input_window']({(1,1):(0,0),(102,2):(0,0),(203,3):(0,0)},0,203)
    assert equal['longestExcludedSampleGapBounds']['sameEndpointValues']
    assert equal['longestExcludedSampleGapBounds']['fromTick']==1 and equal['comparisons']==0
    def classified(right,slot=0,power=1,interposed=False):
        states={(1,1):(0,0),right:(1,1)}
        timeline={(1,1):(True,'neptune-hid',0,0),right:(True,'neptune-hid',slot,1)}
        if interposed:
            timeline[2,2]=(True,'xinput',0,0)
        item=reader['input_window'](states,0,200,timeline,{(1,1):1,right:power},index=sorted(timeline))
        assert item['comparisons']+sum(item['comparisonBreaks'].values())==item['connectedSamples']-1
        return item['comparisonBreaks']
    assert classified((101,2))=={}
    assert classified((102,2))=={'sample-gap':1}
    assert classified((1,2))=={'same-sample-tick':1}
    assert classified((2,1))=={'bus-not-advancing':1}
    assert classified((3,3),interposed=True)=={'after-other-or-unknown-source':1}
    assert classified((3,3),slot=None)=={'unknown-slot':1}
    assert classified((3,3),slot=1)=={'slot-change':1}
    assert classified((3,3),power=2)=={'power-scope-change':1}
    del history[2, 2]
    assert reader['input_window'](sd, 0, 104, history)['axisChanges'] == 1
    for previous, current, pairs in [(1,1,1),(1,2,0),(None,2,0),(None,None,1)]:
        power_map = {(1,1):previous, (3,3):current}
        window = reader['input_window'](sd, 0, 3, history, power_map)
        source, = reader['input_sources'](history, 0, 3, power_map)['sources']
        assert source['comparisons'] == window['comparisons'] == pairs
        assert source['pressedEdges'] == pairs
        verified=int(previous==current==1)
        assert source['sameKnownGeneration']==dict(comparisons=verified,pressedEdges=verified,releasedEdges=0)
        assert window['sameKnownGeneration']==dict(comparisons=verified,axisChanges=verified or None,
                                                  buttonMaskChanges=verified or None)
        assert source['unknownGenerationComparisons']==window['unknownGenerationComparisons']==pairs-verified
    for invalid in (True,1.0,0,-1,2**64):
        mixed={(1,1):1,(3,3):invalid}
        assert reader['input_window'](sd,0,3,history,mixed)['comparisons']==0
        assert reader['input_sources'](history,0,3,mixed)['sources'][0]['comparisons']==0
        assert power_scope(mixed,0,3,1)['samePower'] is None
    varied={(i,i):(True,'neptune-hid',0,v) for i,v in enumerate([0,3,0,1,0],1)}
    varied_power={(i,i):g for i,g in enumerate([None,None,8,8,8],1)}
    aggregate=reader['input_sources'](varied,0,5,varied_power)['sources'][0]
    assert aggregate['unknownGenerationComparisons']==1 and aggregate['pressedEdges']==3
    assert aggregate['sameKnownGeneration']==dict(comparisons=2,pressedEdges=1,releasedEdges=1)
    good = io.BytesIO()
    controls_seen = dict(calls=1, analogKnownCalls=1, buttonsOrHex='1000', ltMax=0, rtMax=0)
    window = dict(version=2, bindingGeneration=1, windowId=1, attempts=1, sdkReturned=1,
                  sdkThrew=0, pendingCompletions=0, liveFrame=dict(Calls=1), neutral=dict(Calls=0),
                  first=dict(ordinal=1), last=dict(ordinal=1), controls=dict(attempted=controls_seen))
    signal = dict(kind='host-virtual-signal', request=dict(binding, bindingGeneration=1,bindingTextTruncated=False), parameterWindow=window)
    def check_clipped_binding():
        request=signal['request']
        legacy={k:v for k,v in request.items() if k!='bindingTextTruncated'}
        for kind in ('host-virtual-signal','host-virtual-signal-tail'):
            with ZipFile(io.BytesIO(),'w') as z:
                cases=[legacy]+[dict(request,bindingTextTruncated=v) for v in (True,0,None,'false')]
                cases.append(request)
                z.writestr('input-host-signal.log','\n'.join(json.dumps(dict(signal,kind=kind,request=q)) for q in cases))
                counts={}
                tracker=reader['UnmatchedHostRows']()
                stats,added=reader['host_windows'](z,{'host':{reader['host_binding'](binding)}},{},
                                                  row_counts=counts,unmatched=tracker)
                assert stats['newWindows']==len(added)==1 and tracker.total==5
                assert counts==dict(bindingTruncationUnreported=1,bindingTextTruncated=1,
                                    invalidBindingTruncation=3,new=1)
    check_clipped_binding()
    def check_stick_timing():
        bits=bytearray(64)
        bits[:4]=bytes((1,0,9,64))
        bits[48]=1
        payload=dict(minLength=64,maxLength=64,coveredPrefixBytes=64,orHex=bits.hex(),andHex=bits.hex())
        controls=dict(domain='SD64-button-bits;trigger-u16',
                      attempted=dict(controls_seen,buttonsOrHex='0',buttonsAndHex='0'))
        deck_request=dict(signal['request'],persona='steamdeck',profileIdentity='steam-deck-composite')
        host={'host':{reader['host_binding'](deck_request)}}
        sticks={}
        def record(i,first,last):
            w=dict(window,windowId=i,controls=controls,rawBytes=payload,first=dict(ordinal=i),last=dict(ordinal=i))
            if first is not None:
                w['first']['tick']=first
            if last is not None:
                w['last']['tick']=last
            return dict(signal,request=deck_request,parameterWindow=w)
        spans=[(None,21),(20,None),(19,20),(29,29),(30,30),(19,19),(29,31),(31,33)]
        with ZipFile(io.BytesIO(),'w') as z:
            rows=[record(i,*span) for i,span in enumerate(spans,1)]
            z.writestr('input-host-signal.log.previous','\n'.join(map(json.dumps,rows)))
            z.writestr('input-host-signal.log',json.dumps(rows[2]))
            z.writestr('virtual-gamepad-samples.log',json.dumps(activity))
            stats,_=reader['host_windows'](z,host,{},sticks=sticks)
            assert stats['newWindows']==len(sticks)==8
            sd=stats['sd64StickRangesV1']
            assert sd['exportWindows']==sd['newWindows']=={'left':8}
            assert sd['byAttemptSpanV1']['missingTick']['windows']=={'left':2}
            for period in sd['byAttemptSpanV1'].values():
                ref=period['firstByState']['left']
                data=z.read(ref['member'])
                raw=data[ref['byteOffset']:ref['byteOffset']+ref['byteLength']]
                assert raw==data.splitlines(keepends=True)[ref['line']-1]
                assert hashlib.sha256(raw).hexdigest()==ref['rawLineSha256']
            view=reader['observed_activity'](z,(7,'123'),sticks,export_tick=30)
            assert view['sd64StickWindowsOverlapping']==2
            assert view['windowEvidenceV1']['stickTimingV1']['windows']==dict(
                missingTick=2,overlap=2,noOverlap=2,crossesExportStart=1,afterExportStart=1)
            z.writestr('INPUT-HOST-SIGNAL.LOG.PREVIOUS',json.dumps(rows[0]))
            try:
                reader['host_windows'](z,host,{})
            except ValueError as exc:
                assert str(exc)=='ambiguous host signal log'
            else:
                raise AssertionError('ambiguous host signal rotation accepted')
        assert stats['controlDomainsV1']['stickEligibility']=={'nonzeroSd64':8}
        base=record(1,20,22)
        changed=bits.copy()
        changed[48]=2
        other=changed.hex()
        def observe(request=deck_request,history=None,**patch):
            with ZipFile(io.BytesIO(),'w') as z:
                z.writestr('input-host-signal.log',json.dumps(dict(base,request=request,
                    parameterWindow=dict(base['parameterWindow'],**patch))))
                result={}
                stats,added=reader['host_windows'](z,{'host':{reader['host_binding'](request)}},
                                                  history or {},sticks=result)
                return stats,added,result
        for patch in [dict(request=dict(deck_request,persona='elite')),
                      dict(request=dict(deck_request,profileIdentity='other')),
                      dict(rawArguments=True),dict(mixedSemanticDomainCallsOmitted=1),
                      dict(rawBytes=dict(payload,minLength=64.0)),
                      dict(rawBytes=dict(payload,andHex=other)),
                      dict(rawBytes=dict(payload,andHex=(bits[:4]+bytes(60)).hex())),
                      dict(controls=dict(controls,attempted=dict(controls['attempted'],buttonsAndHex='1')))]:
            checked,_,eligible=observe(**patch)
            assert not eligible and checked['sd64StickRangesV1']['exportWindows']=={'unknown':1}
        _,history,_=observe()
        try:
            observe(history=history,rawBytes=dict(payload,orHex=other,andHex=other))
        except ValueError as exc:
            assert str(exc)=='conflicting host window'
        else:
            raise AssertionError('different masks for same stick side merged')
        host={'host':{reader['host_binding'](binding)}}
        with ZipFile(io.BytesIO(),'w') as z:
            domains=['Sony-data-only63-digital-mask;trigger-u8',
                     'HM-typed-buttons-and-Z/Rz-only;no-encoded-report-or-touch-semantics',
                     'SD64-button-bits;trigger-u16','private']
            values=[dict(signal,parameterWindow=dict(window,windowId=i,first=dict(ordinal=i),
                        last=dict(ordinal=i),controls=dict(window['controls'],domain=domain)))
                    for i,domain in enumerate(domains,1)]
            z.writestr('input-host-signal.log.previous','\n'.join(map(json.dumps,values)))
            z.writestr('input-host-signal.log',json.dumps(values[0]))
            first,history=reader['host_windows'](z,host,{})
            again,_=reader['host_windows'](z,host,history)
            view=first['controlDomainsV1']
            assert view['exportWindows']==view['newWindows']==dict(sd64=1,sony63=1,hmTyped=1,unknown=1)
            assert view['stickEligibility']==dict(otherFormat=2,insufficientSd64=1,unknownFormat=1)
            assert not again['controlDomainsV1']['newWindows']
            assert again['controlDomainsV1']['exportWindows']==view['exportWindows']
            assert 'private' not in json.dumps(view)
        with ZipFile(io.BytesIO(),'w') as z:
            z.writestr('input-host-signal.log',json.dumps(dict(signal,parameterWindow=dict(
                window,controls=dict(window['controls'],domain=domains[1])))))
            try:
                reader['host_windows'](z,host,history)
            except ValueError as exc:
                assert str(exc)=='conflicting host window'
            else:
                raise AssertionError('changed SDK argument format merged')
    check_stick_timing()
    def check_elite_range():
        request=dict(signal['request'],profileIdentity='xbox-elite-v2')
        host={'host':{reader['host_binding'](request)}}
        elite_signal=dict(signal,request=request)
        axes=[dict(axis=k,finiteCalls=2,missingCalls=0,nonfiniteCalls=0,min=.5,max=.5)
              for k in ('X','Y','Rx','Ry','Z','Rz')]
        w=dict(window,typedArguments=2,rawArguments=0,missingArguments=0,observationFailures=0,
               mixedSemanticDomainCallsOmitted=0,attempts=2,sdkReturned=2,last=dict(ordinal=2),
               controls=dict(domain='HM-typed-buttons-and-Z/Rz-only;no-encoded-report-or-touch-semantics',
                             attempted=dict(controls_seen,calls=2,analogKnownCalls=2)))
        def sample(**patch):
            return dict(w,typed=dict(axes=[dict(axes[0],**patch),*axes[1:]]))
        for patch,expected in [({},'centered'),(dict(min=0,max=0),'constantOffCenter'),
                (dict(min=.25),'varied'),(dict(min=True),'invalid'),(dict(max=2),'invalid'),
                (dict(axis='Y'),'invalid'),(dict(finiteCalls=1),'invalid'),
                (dict(finiteCalls=1,missingCalls=1),'incomplete')]:
            assert reader['_elite_stick_range'](sample(**patch))[0]==expected
        with ZipFile(io.BytesIO(),'w') as z:
            z.writestr('input-host-signal.log',json.dumps(dict(signal,parameterWindow=sample(min=.25))))
            wrong,_=reader['host_windows'](z,{'host':{reader['host_binding'](binding)}},{})
            assert 'eliteStickRangesV1' not in wrong and wrong['controlDomainsV1']['exportWindows']=={'hmTyped':1}
        with ZipFile(io.BytesIO(),'w') as z:
            text=json.dumps(dict(elite_signal,parameterWindow=sample(min=.25)))
            z.writestr('input-host-signal.log.previous',text+'\r\n'+text)
            stats,history=reader['host_windows'](z,host,{})
            view=stats['eliteStickRangesV1']
            assert view['exportWindows']=={'varied':1}
            assert view['byAttemptSpanV1']['missingTick']['windows']=={'varied':1}
            assert view['firstByState']['varied']['textSha256']==hashlib.sha256(text.encode()).hexdigest()
        with ZipFile(io.BytesIO(),'w') as z:
            z.writestr('input-host-signal.log',json.dumps(dict(elite_signal,parameterWindow=sample(min=.1))))
            try:
                reader['host_windows'](z,host,history)
            except ValueError as exc:
                assert str(exc)=='conflicting host window'
            else:
                raise AssertionError('changed Elite axis range merged')
        with ZipFile(io.BytesIO(),'w') as z:
            name='input-host-signal.log.previous'
            first=json.dumps(dict(elite_signal,parameterWindow=sample(),note='中文\u2028x\x85y'),ensure_ascii=False).encode()
            prefix=b'\xef\xbb\xbf'+first+b'\r\n'
            last=json.dumps(dict(elite_signal,parameterWindow=dict(sample(min=.25),windowId=2,
                first=dict(ordinal=3),last=dict(ordinal=4)))).encode()
            z.writestr(name,prefix+last)
            stats,_=reader['host_windows'](z,host,{})
            refs=stats['eliteStickRangesV1']['firstByState']
            for state,n,offset,raw,body in [('centered',1,0,prefix,first),('varied',2,len(prefix),last,last)]:
                ref=refs[state]
                assert (ref['line'],ref['record'],ref['byteOffset'],ref['byteLength'])==(n,n,offset,len(raw))
                assert ref['rawLineSha256']==hashlib.sha256(raw).hexdigest()
                assert ref['textSha256']==hashlib.sha256(body).hexdigest()
            tracker=reader['UnmatchedHostRows']()
            reader['host_windows'](z,{}, {},unmatched=tracker)
            assert tracker.unbound_members[name]==hashlib.sha256(prefix+last).digest()
        with ZipFile(io.BytesIO(),'w') as z:
            timed=dict(sample(min=.25),first=dict(ordinal=1,tick=20),last=dict(ordinal=2,tick=30))
            text=json.dumps(dict(elite_signal,parameterWindow=timed))
            z.writestr('input-host-signal.log.previous',text)
            z.writestr('input-host-signal.log',text)
            history={}
            for tick,state in [(19,'afterExportStart'),(20,'crossesExportStart'),(30,'throughStart')]:
                stats,added=reader['host_windows'](z,host,history,export_tick=tick)
                history.update(added)
                view=stats['eliteStickRangesV1']
                assert view['newWindows']==({'varied':1} if tick==19 else {})
                assert list(view['byAttemptSpanV1'])==[state]
                period=view['byAttemptSpanV1'][state]
                assert period['windows']=={'varied':1}
                ref=period['firstByState']['varied']
                assert (ref['firstTick'],ref['lastTick'])==(20,30)
    check_elite_range()
    def check_sony_range():
        request=dict(signal['request'],persona='dualsense-edge',profileIdentity='dualsense-edge')
        host={'host':{reader['host_binding'](request)}}
        c=dict(domain='Sony-data-only63-digital-mask;trigger-u8',attempted=dict(controls_seen,calls=2,analogKnownCalls=2))
        w=dict(window,controls=c,rawArguments=2,typedArguments=0,missingArguments=0,rawOnlyCalls=0,
               mixedSemanticDomainCallsOmitted=0,observationFailures=0,attempts=2,sdkReturned=2,last=dict(ordinal=2))
        def sample(a,b):
            return dict(w,rawBytes=dict(minLength=63,maxLength=63,coveredPrefixBytes=63,
                orHex=(a+bytes(59)).hex(),andHex=(b+bytes(59)).hex()))
        center=bytes([128]*4)
        for i in range(4):
            other=bytearray(center)
            other[i]=129
            assert reader['_sony_stick_range'](sample(other,center))[0]=='varied'
            assert reader['_sony_stick_range'](sample(other,other))[0]=='constantOffCenter'
            assert reader['_sony_stick_range'](sample(center,other))[0]=='invalid'
        stable=sample(center,center)
        stable['rawBytes']['orHex']=center.hex()+'0000ff'+'00'*56
        assert reader['_sony_stick_range'](stable)[0]=='centered'
        assert reader['_sony_stick_range'](dict(stable,rawArguments=True))[0]=='invalid'
        assert reader['_sony_stick_range'](dict(stable,rawOnlyCalls=1))[0]=='incomplete'
        with ZipFile(io.BytesIO(),'w') as z:
            text=json.dumps(dict(signal,request=request,parameterWindow=stable))
            z.writestr('input-host-signal.log.1',text+'\n'+text)
            stats,history=reader['host_windows'](z,host,{})
            view=stats['sonyStickRangesV1']
            assert view['newWindows']==view['exportWindows']=={'centered':1}
            assert view['byAttemptSpanV1']['missingTick']['windows']=={'centered':1}
            assert view['firstByState']['centered']['textSha256']==hashlib.sha256(text.encode()).hexdigest()
            again,_=reader['host_windows'](z,host,history)
            assert not again['sonyStickRangesV1']['newWindows']
            assert again['sonyStickRangesV1']['exportWindows']=={'centered':1}
            assert reader['host_windows'](z,{},{} )==(None,{})
    check_sony_range()
    tail = dict(signal, kind='host-virtual-signal-tail', parameterWindow=dict(
        window, version=1, windowId=2, first=dict(ordinal=2), last=dict(ordinal=2),
        liveFrame=dict(Calls=0), neutral=dict(Calls=1), controls=dict(attempted=dict(controls_seen, buttonsOrHex='0'))))
    with ZipFile(good, 'w') as z:
        failure = dict(event='hwinfo-management-failed', pid=7, writerProcessCreation100ns='123',
                       code=7, producerTimeout=dict(attempts=31, missingMappingAttempts=30))
        deferred = dict(event='hwinfo-recovery-launch-deferred', pid=7, writerProcessCreation100ns='123',
                        time='t1', policy='cancel-recovery-data-present', reason='shared-memory-data-present')
        lifecycle = [failure, dict(failure, writerProcessCreation100ns='999', code=15),
                     deferred, dict(deferred, time='t2', reason='other'),
                     dict(deferred, time='t3', writerProcessCreation100ns='999'),
                     dict(deferred, time='t4', event='hwinfo-recovery-retry-scheduled', retryAtTick=45)]
        complete = dict(event='hwinfo-management-complete', pid=7, writerProcessCreation100ns='123',
                        time='t5', code=0, ok=True, dataReady=True, recoveryAttemptId=1,
                        powerGeneration=4, recoveryPowerGeneration=4, recoveryDemandGeneration=3)
        wake = dict(deferred, policy='wait-then-decide', reason='post-resume-wait',
                    ageMs=46, waitMs=3000, powerLifecycle='ready', powerGeneration=47230111)
        edge = dict(wake, event='power-resume-notification', time='2026-12-19T02:11:22.077')
        wake['time'] = '2026-12-19T02:11:22.126'
        lifecycle.extend([dict(edge, time='2026-12-19T02:11:22.130'), edge,
                          dict(edge, writerProcessCreation100ns='999', time='2026-12-19T02:11:22.110'),
                          dict(edge, powerGeneration=47230112), dict(edge, time='invalid')])
        lifecycle.extend([wake, dict(wake, powerGeneration=47230113),
                          dict(wake, ageMs=3000, powerLifecycle='suspended'),
                          dict(wake, ageMs=True), dict(wake, waitMs=None)])
        lifecycle.extend([complete, dict(complete, writerProcessCreation100ns='999', time='t6'),
                          dict(complete, recoveryAttemptId=0), dict(complete, recoveryAttemptId=True),
                          dict(complete, recoveryAttemptId=2, dataReady=False)])
        for name in ('native-lifecycle.log', 'native-lifecycle.log.1'):
            z.writestr(name, '\n'.join(map(json.dumps, lifecycle)))
        z.writestr('input-host-signal.log.prev', json.dumps(signal))
        z.writestr('input-host-signal.log', '\n'.join(map(json.dumps, [tail, tail])))
        z.writestr('YeManCC-export-manifest.txt',
                   'processId=7\nappVersion=test\nexportOperation=' + json.dumps(op))
        machine = dict(resolved=True, deviceClass='HandheldCompanion.Devices.SteamDeck', board='test')
        snapshot = dict(session=1, relayEpoch=1, generation=1, seq=8, fpsActive=True, hwDown=True)
        z.writestr('monitor-export-state.json', json.dumps(dict(machine=machine, snapshot=snapshot)))
        detail = dict(writer, event='monitor-data-snapshot', snapshot=snapshot, producer=dict(healthy=False),
                      hwinfoFpsEvidence=dict(presented='no-game', displayed='no-game'))
        z.writestr('monitor-detail.log', json.dumps(detail))
        z.writestr('virtual-adaptation-session.jsonl', '\n'.join(map(json.dumps, rows)))
        for name in ('input-capture.jsonl', 'input-capture.jsonl.prev'):
            z.writestr(name, '\n'.join(map(json.dumps, samples)))
        seen = {}
        result = inspect(z, seen, {})
        windows = result['afterDisabledUntilNextObservedRequest']
        assert windows[1]['connectedSamples'] == 3 and windows[1]['buttonMaskChanges'] == 2
        assert windows[2]['connectedSamples'] == 2 and windows[2]['axisChanges'] == 1
        assert result['neptuneAfterLastObservedDisabledFinal'] == windows[2]
        assert result['newLocalFinals'][1]['physicalReturn'] is None
        assert not inspect(z, seen, {})['newLocalFinals']
    def check_capture_marker():
        from log_lane_audit import RUNNING_NATIVE_SCOPE,NATIVE_BUILD_MARKER
        def marked(n,letter=None,bad=False,marker_pid=7):
            operation=dict(op,schema=1,ordinal=str(n),id=f'7-30-{n}',
                           scope='admitted-ordinary-log-export;diagnostic-correlation-only')
            doc=dict(exportOperation=operation,inputCaptureQueueEvidence=queue_snapshot(
                dict(snapshotTickMs=32+n),raw_queue=True))
            doc.update(inputCaptureLogFailureEvidence=dict(receipt,**dict(bound_io,snapshotTickMs=32+n)),
                       inputCaptureStreamFlush=flush)
            if letter:
                doc['runningNativeBuild']=dict(schemaVersion=1,evidenceScope=RUNNING_NATIVE_SCOPE,
                    writerPid=marker_pid,writerProcessCreation100ns='123',markerKnown=True,
                    compiledMarker=NATIVE_BUILD_MARKER+letter*64)
            stream=io.BytesIO()
            with ZipFile(good) as src, ZipFile(stream,'w') as dst:
                for name in src.namelist():
                    data=src.read(name)
                    if name=='YeManCC-export-manifest.txt':
                        data=data.split(b'exportOperation=')[0]+b'exportOperation='+json.dumps(operation).encode()
                    if name=='virtual-adaptation-session.jsonl':
                        head,rest=data.split(b'\n',1)
                        data=json.dumps(dict(json.loads(head),exportOperation=operation)).encode()+b'\n'+rest
                    if name=='input-capture.jsonl' and bad:
                        data+=b'\n{'
                    dst.writestr(name,data)
                dst.writestr('log-export-availability.json',json.dumps(doc))
            return stream
        results=list(reader['replay']([marked(1,'a'),marked(2,'b',True),marked(3,'a'),
                                       marked(4),marked(5,'b'),marked(6),marked(7,'a')]))
        assert results[1]['rejected']
        views=[r['inputCaptureBacklog'] for i,r in enumerate(results) if i!=1]
        assert [v['queueProgress']['comparison'] for v in views]==['initial','later','later']+['running-marker-conflict']*3
        assert [v['ioProgressV1']['comparison'] for v in views]==['initial','later','later']+['running-marker-conflict']*3
        assert views[1]['queueProgress']['previousOrdinal']==1
        for v in views[3:]:
            assert v['queueProgress']['delta'] is None and v['queueSnapshot']['status']=='writer-bound'
            assert v['ioProgressV1']['delta'] is None and v['ioSnapshot']['status']=='writer-bound'
            assert v['captureMarkerConflictV1']['ordinals']==[1,5]
        _,foreign=reader['replay']([marked(1,'a'),marked(2,'b',marker_pid=8)])
        assert foreign['inputCaptureBacklog']['queueProgress']['comparison']=='later'
    check_capture_marker()
    def switch_boundary(end, tick=31, duplicate=False, reverse=False, *, flags=None,sdk_tick=10):
        output = io.BytesIO()
        operation = dict(op, startedTickMs=str(end), id=f'7-{end}-1')
        with ZipFile(good) as src, ZipFile(output,'w') as dst:
            for name in src.namelist():
                data = src.read(name)
                if name == 'virtual-adaptation-session.jsonl':
                    records = list(map(json.loads,data.splitlines()))
                    records[0]['exportOperation'] = operation
                    sdk_row=next(r for r in records if r.get('category')=='virtual-sdk-first-witness')
                    if sdk_tick=='missing':
                        del sdk_row['capturedTickMs']
                    else:
                        sdk_row['capturedTickMs']=sdk_tick
                    producer = dict(records[-1]['firstSample']['producer'],requestId=3,**(flags or {}))
                    if duplicate:
                        records.append(dict(category='virtual-step-witness',capturedTickMs=31,
                            firstSample=dict(observedFrom='input-host-switch-verification',producer=producer)))
                    records.append(dict(category='virtual-step-witness',capturedTickMs=tick,
                        firstSample=dict(observedFrom='input-host-switch-verification',producer=producer)))
                    if reverse: records[-2:] = reversed(records[-2:])
                    for tick in (30,31):
                        records.append(dict(category='virtual-step-witness',capturedTickMs=tick,
                            firstSample=dict(observedFrom='input-host-release-visibility',producer={})))
                    data = '\n'.join(map(json.dumps,records))
                elif name == 'YeManCC-export-manifest.txt':
                    data = data.decode().replace(json.dumps(op),json.dumps(operation))
                dst.writestr(name,data)
        return output
    for stamp,state in [(31,'afterStart'),('missing','unreportedTick'),(True,'invalidTick'),
                        (None,'invalidTick'),(-1,'invalidTick'),(2**64,'invalidTick')]:
        early,later=reader['replay']([switch_boundary(30,sdk_tick=stamp),switch_boundary(31,sdk_tick=31)])
        assert early['sdkCaptureWindowV1']['rows']=={state:1}
        assert not early['newSdkWitnesses'] and early['hostWindows'] is None
        assert later['sdkCaptureWindowV1']['rows']=={'atStart':1}
        assert len(later['newSdkWitnesses'])==1 and later['hostWindows']['newWindows']==2
    inverted,same=reader['replay']([switch_boundary(30,sdk_tick=7),switch_boundary(30,sdk_tick=8)])
    clock=inverted['sdkCaptureWindowV1']['nativeClockV1']
    assert clock['rows']=={'wireAfterCapture':1} and clock['firstByState']['wireAfterCapture']['line']==2
    assert not inverted['newSdkWitnesses'] and inverted['hostWindows'] is None
    assert not inverted['sdkCaptureWindowV1']['emissionV1']['rows']
    assert same['sdkCaptureWindowV1']['nativeClockV1']['rows']=={'sameTick':1}
    assert len(same['newSdkWitnesses'])==1 and same['hostWindows']['newWindows']==2
    for invalid in (True,7,8.0):
        row=dict(firstSample=dict(frame,replayRequest=dict(request,monotonicTick=invalid)),capturedTickMs=7)
        try:
            reader['_sdk_native_clock'](row)
        except ValueError as exc:
            assert str(exc)=='invalid SDK sequence'
        else:
            raise AssertionError('invalid wire copies treated as clock inversion')
    def earlier_command_case(**patch):
        output=io.BytesIO()
        with ZipFile(switch_boundary(30)) as src, ZipFile(output,'w') as dst:
            for name in src.namelist():
                data=src.read(name)
                if name=='virtual-adaptation-session.jsonl':
                    entries=list(map(json.loads,data.splitlines()))
                    sdk_row=next(r for r in entries if r.get('category')=='virtual-sdk-first-witness')
                    first=sdk_row['firstSample']
                    req=first['nativeReceiptJson']['sdkFirstWitnesses'][0]['sample']['request']
                    req.update(commandSequenceSource='actual-command-envelope',commandSequence=2,
                               requestId='earlier',monotonicTick=7)
                    req.update(patch)
                    data=b'\n'.join(json.dumps(r).encode() for r in entries)
                dst.writestr(name,data)
        return output
    older,original=reader['replay']([earlier_command_case(),switch_boundary(30)])
    assert not older['newSdkWitnesses'] and older['hostWindows'] is None
    assert older['newLocalFinals'] and len(original['newSdkWitnesses'])==1
    assert original['hostWindows']['newWindows']==2
    emission=older['sdkCaptureWindowV1']['emissionV1']
    assert emission['rows']=={'earlierCommand':1}
    assert emission['firstByState']['earlierCommand']['line']==2
    for changes in (dict(commandSequence=4),dict(commandSequence=3),dict(commandSequence=True),
                    dict(epoch=2),dict(epoch=True),dict(requestId='frame-1'),dict(monotonicTick=9),
                    dict(commandSequenceSource='last-context-only')):
        rejected=next(reader['replay']([earlier_command_case(**changes)]))
        assert rejected.get('rejected'),changes
    unsupported = io.BytesIO()
    with ZipFile(switch_boundary(30)) as src, ZipFile(unsupported, 'w') as dst:
        for name in src.namelist():
            data = src.read(name)
            if name == 'virtual-adaptation-session.jsonl':
                records = list(map(json.loads, data.splitlines()))
                row = next(r for r in records if r.get('category') == 'virtual-sdk-first-witness')
                row['firstSample']['nativeReceiptJson']['sdkFirstWitnesses'][0]['sample']['gameConsumptionProven'] = True
                data = '\n'.join(map(json.dumps, records))
            dst.writestr(name, data)
    bad, clean = reader['replay']([unsupported, switch_boundary(30)])
    assert bad['rejected'] and bad['reason'] == 'invalid SDK witness scope'
    assert clean['newSdkWitnesses'][0]['game'] is None

    # A duplicate can hide a conflicting value before the otherwise valid
    # final field. Test decoded key equivalence and nested SDK records too.
    for member_name, key, shadow in (
        ('YeManCC-export-manifest.txt', b'"writerPid":', br'"writer\u0050id":999,'),
        ('monitor-export-state.json', b'"machine":', b'"machine":null,'),
        ('virtual-adaptation-session.jsonl', b'"writerPid":', b'"writerPid":999,'),
        ('virtual-adaptation-session.jsonl', b'"ordinal":', b'"ordinal":999,'),
    ):
        ambiguous = io.BytesIO()
        with ZipFile(switch_boundary(30)) as src, ZipFile(ambiguous,'w') as dst:
            for name in src.namelist():
                data = src.read(name)
                if name == member_name:
                    assert key in data, key
                    data = data.replace(key, shadow + key, 1)
                dst.writestr(name,data)
        bad, clean = reader['replay']([ambiguous, switch_boundary(30)])
        assert bad.get('rejected'), (member_name, key)
        assert bad['reason'] == 'duplicate JSON field'
        assert not clean.get('rejected') and clean['switchAndVisibilityAfterCutoff'] == 2

    def check_carrier_stamp():
        name='virtual-adaptation-session.jsonl'
        def stamped(**changes):
            output=io.BytesIO()
            with ZipFile(switch_boundary(30)) as src, ZipFile(output,'w') as dst:
                for n in src.namelist():
                    data=src.read(n)
                    if n==name:
                        rows=list(map(json.loads,data.splitlines()))
                        item=next(x for x in rows if x.get('category')=='virtual-sdk-first-witness')
                        frame=item['firstSample']
                        receipt=frame['nativeReceiptJson']
                        frame.update(nativeAccepted=True,source=dict(snapshotKnown=True,live=True,
                            inputSource='neptune-hid',readContextStable=True,readTopologyGeneration=1,
                            readContinuityGeneration=5,readPowerGeneration=receipt['powerGeneration'],
                            readStartedTick=1,readCompletedTick=1,readAttemptSequence=7))
                        identity=dict(runId=receipt['runId'],hostInstanceId=receipt['hostInstanceId'],
                            epoch=receipt['epoch'],power=receipt['powerGeneration'],nativeAccepted=True,
                            topology=1,sourceGeneration=5)
                        witness=receipt['sdkFirstWitnesses'][0]
                        projected=dict(outcome=witness['outcome'])
                        for field in ('ordinal','selection','reason','request','targetCreationLifetimeEvidence'):
                            if field in witness['sample']:
                                projected[field]=witness['sample'][field]
                        projected.update(changes.pop('projection',{}))
                        identity['sdkWitnesses']=[projected]
                        identity.update(changes)
                        item['uniqueKey']=dict(schema=1,category=item['category'],identity=identity)
                        data='\n'.join(map(json.dumps,rows))
                    dst.writestr(n,data)
            return output
        gap=dict(dropped=1,emissionFailures=0,processSampleLimit=16,replyBudgetDeferralLimit=4)
        coverage=dict(gap,scope='response-emission-only;not-durable-native-receipt',
                      attemptAndReturnedSeparate=True,emittedSamples=0,remainingSamples=0)
        empty=dict(sdkFirstWitnesses=[],sdkFirstWitnessCoverage=coverage)
        def gap_state(identity):
            return reader['_sdk_witness_key_state'](dict(firstSample=dict(nativeReceiptJson=empty),
                uniqueKey=dict(schema=1,category='virtual-sdk-first-witness',identity=identity)))
        assert gap_state(dict(sdkWitnesses=[],sdkCoverageGap=gap))=='coverage'
        assert gap_state(dict(sdkWitnesses=[],sdkCoverageGap=dict(gap,dropped=True)))=='conflict'
        assert gap_state(dict(sdkWitnesses=[]))=='conflict'
        del empty['sdkFirstWitnessCoverage']
        assert gap_state(dict(sdkWitnesses=[]))=='empty'
        for change in (dict(projection=dict(ordinal=True)),dict(projection=dict(outcome='unexpected')),
                       dict(projection=dict(request={})),dict(sdkWitnesses=[]),dict(sdkCoverageGap={})):
            bad,good=reader['replay']([stamped(**change),stamped()])
            assert bad['reason']=='invalid SDK witness key' and bad['rejectedRecordV1']['member']==name
            assert good['sdkCaptureWindowV1']['witnessKeyV1']['rows']=={'sample':1}
            assert good['newSdkWitnesses']
        for change in (dict(topology=True),dict(sourceGeneration=6)):
            report,=reader['replay']([stamped(**change)])
            view=report['sdkCaptureWindowV1']
            assert view['carrierStampV1']['rows']=={'sourceConflict':1}
            assert view['frameJoinV1']['rows']=={'sourceConflict':1}
            assert view['frameJoinV1']['motionCandidateV1']['rows']=={'sourceConflict':1}
            assert report['newSdkWitnesses'] and report['hostWindows']
        for change in (dict(epoch=True),dict(power=0),dict(hostInstanceId='foreign'),dict(nativeAccepted=1)):
            rejected,clean=reader['replay']([stamped(**change),stamped()])
            assert rejected['reason']=='invalid SDK carrier stamp' and rejected['rejectedRecordV1']['member']==name
            assert clean['newSdkWitnesses'] and clean['sdkCaptureWindowV1']['carrierStampV1']['rows']=={'consistent':1}
    check_carrier_stamp()

    def rejected_record_locations():
        name='virtual-adaptation-session.jsonl'
        with ZipFile(switch_boundary(30)) as src:
            original={k:src.read(k) for k in src.namelist()}
        prefix=b'\xef\xbb\xbf'+original[name].decode('utf-8-sig').split('\n')[0].rstrip('\r').encode()+b'\r\n'
        for raw,kind in [(b'{"private":','JSONDecodeError'),(b'{"private":1,"private":2}\r\n','DuplicateField'),
                         (b'{"private":"\xff"}\n','UnicodeDecodeError'),(b'x'*(limit+10),'ValueError')]:
            stream=io.BytesIO()
            with ZipFile(stream,'w') as dst:
                for k,v in original.items():
                    dst.writestr(k,prefix+raw if k==name else v)
            for batch in ([stream],iter([stream])):
                bad,=reader['replay'](batch)
                assert bad['error']==kind and 'private' not in json.dumps(bad),bad
                ref=bad['rejectedRecordV1']
                assert (ref['member'],ref['line'],ref['byteOffset'])==(name,2,len(prefix))
                if len(raw)>limit:
                    assert limit<ref['observedBytesAtLeast']<=len(raw) and 'rawLineSha256' not in ref
                else:
                    assert ref['byteLength']==len(raw) and ref['lfTerminated']==raw.endswith(b'\n')
                    assert ref['rawLineSha256']==hashlib.sha256(raw).hexdigest()
                    if kind=='UnicodeDecodeError':
                        assert ref['invalidByteOffset']==len(prefix)+raw.index(b'\xff')
    rejected_record_locations()

    overflow = io.BytesIO()
    with ZipFile(overflow, 'w') as archive:
        archive.writestr('YeManCC-export-manifest.txt', b'x'*(limit+1))
    rejected, following = reader['replay']([overflow, switch_boundary(30)])
    assert rejected['rejected'] and rejected['reason']=='oversize log row'
    assert not following.get('rejected')

    early, later, repeated = reader['replay']([switch_boundary(t) for t in (30,31,31)])
    assert early['switchAndVisibilityAfterCutoff']==2
    assert early['neptuneAfterLastObservedDisabledFinal']['requestId']==2
    assert [row['tick'] for row in early['releaseVisibilityFirstSamples']]==[30]
    assert later['switchAndVisibilityAfterCutoff']==0
    assert set(later['newLocalFinals'])=={3} and not repeated['newLocalFinals']
    assert later['neptuneAfterLastObservedDisabledFinal']['requestId']==3
    assert not later['latestFinalAmbiguous']
    for reverse in (True,False):
        tied = next(reader['replay']([switch_boundary(30,20,reverse=reverse)]))
        assert tied['latestFinalAmbiguous'] and tied['neptuneAfterLastObservedDisabledFinal'] is None
        assert set(tied['newLocalFinals']) == {1,2,3}
        assert tied['afterDisabledUntilNextObservedRequest'][3]['connectedSamples']==2
    assert later['newLocalFinals'][3]['capturedTickMs']==31
    ok, clash, same = reader['replay']([switch_boundary(32),switch_boundary(32,32),switch_boundary(32)])
    assert ok['newLocalFinals'][3]['capturedTickMs']==31 and clash['rejected']
    assert not same['newLocalFinals']
    assert next(reader['replay']([switch_boundary(32,32,True)]))['rejected']
    flags = dict(physicalReturnVerified=False, gameInputVerified=True,
                 offSignalCheckRequired=None, offSignalReturnDutyPending=False)
    for field, invalid in zip(flags, (1, 'false', 0, [])):
        rejected, clean = reader['replay']([switch_boundary(32, flags={field: invalid}),
                                            switch_boundary(32, flags=flags)])
        assert rejected.get('rejected'), field
        final = clean['newLocalFinals'][3]
        assert final['physicalReturn'] is False and final['gameInput'] is True
        assert final['signalRequired'] is None and final['returnPending'] is False
    assert next(reader['replay']([switch_boundary(32,31,True)]))['newLocalFinals'][3]['capturedTickMs']==31
    assert [row['tick'] for row in later['releaseVisibilityFirstSamples']]==[30,31]
    for field, value in [('requestId',True),('requestId',2.0),('requestId',0),('replay',0),
                         ('powerGeneration',1.0),('capturedTickMs',True),('capturedTickMs',20.5),
                         ('startedTickMs',30.5),('snapshotAvailable',1),('missingBinding',None)]:
        corrupted = io.BytesIO()
        with ZipFile(good) as src, ZipFile(corrupted,'w') as dst:
            for name in src.namelist():
                data = src.read(name)
                if name == 'virtual-adaptation-session.jsonl':
                    records = list(map(json.loads,data.splitlines()))
                    if field == 'startedTickMs':
                        records[0]['exportOperation'][field] = value
                    elif field == 'missingBinding':
                        del records[0]['exportOperation']
                    elif field == 'snapshotAvailable':
                        records[0][field] = value
                    elif field == 'capturedTickMs':
                        records[-1][field] = value
                    else:
                        records[-1]['firstSample']['producer'][field] = value
                    data = '\n'.join(map(json.dumps,records))
                elif field == 'startedTickMs' and name == 'YeManCC-export-manifest.txt':
                    data = data.decode().replace(json.dumps(op),json.dumps(dict(op,startedTickMs=value)))
                dst.writestr(name,data)
        first_ok, bad, next_ok = reader['replay']([good, corrupted, good])
        assert bad.get('rejected') and bad['error']=='ValueError',field
        if field == 'missingBinding':
            assert bad['reason']=='missing session export identity'
            assert 'unboundPadDiagnostic' not in bad
            def orphan_case(withdrawal=initial_tap, **changes):
                sample=io.BytesIO()
                with ZipFile(corrupted) as src, ZipFile(sample,'w') as dst:
                    for name in src.namelist():
                        data=src.read(name)
                        if name=='virtual-adaptation-session.jsonl':
                            parts=data.splitlines()
                            first_row=dict(json.loads(parts[0]),record='process_begin',schema='ymcc.adaptation-process-export/1')
                            first_row.update(changes)
                            data=b'\n'.join([json.dumps(first_row).encode(),*parts[1:]])
                        dst.writestr(name,data)
                    flow=dict(version=2, scope='process-lifetime;native-screen-pads-only;not-downstream-receipt',
                              **first['totals'], lastContactSnapshotEpoch=0,lastTransportWithdrawal=withdrawal)
                    dst.writestr('screen-touchpads-export-state.json',json.dumps(dict(state=dict(nativePadFlow=flow))))
                return sample
            rejected=next(reader['replay']([orphan_case()]))
            assert rejected['rejected'] and 'nativePadFlow' not in rejected
            diag=rejected['unboundPadDiagnostic']
            assert diag['withdrawal']==initial_tap and diag['manifestOperation']==op['id']
            assert not any(diag[k] for k in ('sessionOperationBound','padWriterProven','downstreamReceiptProven'))
            damaged=next(reader['replay']([orphan_case(withdrawal=dict(initial_tap,tapMask=7))]))
            assert damaged['rejected'] and damaged['reason']==rejected['reason']
            assert damaged['unboundPadDiagnostic']==dict(status='unreadable',error='ValueError')
            for mismatch in (dict(writerPid=8),dict(writerProcessCreation100ns='789'),dict(snapshotAvailable=1),dict(record='other')):
                refused=next(reader['replay']([orphan_case(**mismatch)]))
                assert refused['rejected'] and 'unboundPadDiagnostic' not in refused
        assert first_ok['newLocalFinals'] and not next_ok['newLocalFinals']
        assert first_ok['afterDisabledUntilNextObservedRequest']==next_ok['afterDisabledUntilNextObservedRequest']
    monitor = io.BytesIO()
    with ZipFile(good) as src, ZipFile(monitor, 'w') as dst:
        for name in ('YeManCC-export-manifest.txt', 'monitor-export-state.json', 'monitor-detail.log'):
            dst.writestr(name, src.read(name))
    mismatched = io.BytesIO()
    with ZipFile(monitor) as src, ZipFile(mismatched, 'w') as dst:
        for name in src.namelist():
            data = src.read(name)
            if name == 'YeManCC-export-manifest.txt':
                data = data.replace(b'7-30-1', b'7-31-1')
            dst.writestr(name, data)
    bad, clean = reader['replay']([mismatched, monitor], 'SD')
    assert bad['rejected'] and bad['reason'] == 'invalid export operation'
    assert sum(clean['fpsHistory']['newStates'].values()) == 1
    isolated, = reader['replay']([monitor], 'SD')
    assert isolated['fpsHistory']['samples'] == 1 and 'newLocalFinals' not in isolated
    over = io.BytesIO()
    with ZipFile(good) as original, ZipFile(over,'w',compression=ZIP_DEFLATED) as dest:
        for entry in original.namelist():
            if entry not in reader['CAPTURE_MEMBERS']:
                dest.writestr(entry,original.read(entry))
        dest.writestr('input-capture.jsonl.prev', b'{}\n')
        with dest.open('input-capture.jsonl','w') as stream:
            for _ in range(128):
                stream.write(bytes(65536))
            stream.write(b'x')
    original_open = ZipFile.open
    def bounded_open(self, name, *args, **kwargs):
        assert getattr(name,'filename',name) not in reader['CAPTURE_MEMBERS']
        return original_open(self,name,*args,**kwargs)
    with member_patch.object(ZipFile,'open',bounded_open):
        limited,=reader['replay']([over],'SD')
        denied,=reader['replay']([over])
        with ZipFile(over) as pair:
            state = {}
            try:
                reader['read_input'](pair,(7,'123'),30,backlog=state)
            except ValueError as exc:
                assert exc.capture_size_warning['member']=='input-capture.jsonl'
            else:
                raise AssertionError('oversized pair admitted')
            assert not state
    assert not limited.get('rejected') and denied['rejected']
    warning,=limited['unreadCaptureSizeWarnings']
    assert denied['unreadCaptureSizeWarnings']==[warning] and warning['overBy']==1
    assert not warning['contentVerified'] and not warning['rotationFailureProven']
    assert next(reader['replay']([monitor], 'Win5'))['rejected']
    # Even an admissible first member must stay unopened if its sibling
    # fails directory validation. No large payload is needed for this probe.
    groups_to_check = [
        ('native-lifecycle.log.1','native-lifecycle.log',lambda z: reader['recovery_history'](z,(7,'123'))),
        ('monitor-detail.log.1','monitor-detail.log',lambda z: reader['fps_history'](z,(7,'123'),{},{})),
        ('virtual-gamepad-samples.log.1','virtual-gamepad-samples.log',lambda z: reader['observed_activity'](z,(7,'123'),{})),
        ('input-host-signal.log.prev','input-host-signal.log',lambda z: reader['host_windows'](z,{},{})),
        ('input-capture.jsonl.prev','input-capture.jsonl',lambda z: reader['read_input'](z,(7,'123'),30))]
    for previous_name, active_name, consume in groups_to_check:
        for cause in ('oversize','encrypted','unsupported'):
            with ZipFile(io.BytesIO(),'w') as pair:
                pair.writestr(previous_name,b'{}')
                pair.writestr(active_name,b'{}')
                entry=pair.getinfo(active_name)
                if cause=='oversize':
                    entry.file_size=reader['LOG_MEMBER_LIMIT']+1
                elif cause=='encrypted':
                    entry.flag_bits |= 1
                else:
                    entry.compress_type=99
                with member_patch.object(pair,'open',side_effect=AssertionError('premature sibling read')):
                    try:
                        consume(pair)
                    except ValueError as exc:
                        assert str(exc) in (active_name,'ambiguous or encrypted log member','unsupported log compression')
                    else:
                        raise AssertionError('invalid rotation admitted')
    # Exercise the disk manifest planner with in-memory ZIPs and interleaved births.
    from unittest.mock import patch
    # Synthetic stat records only: no links or test archives on disk.
    import stat
    from types import SimpleNamespace
    log_root = reader['LOG_ROOT']
    folder = log_root / 'SD'
    archive_path = folder / 'example.zip'
    checked_path = reader['checked_log_path']
    def check_log_paths():
        redirected = None
        visited = []
        def fake_stat(path):
            visited.append(path)
            return SimpleNamespace(st_mode=stat.S_IFREG if path == archive_path else stat.S_IFDIR,
                                   st_file_attributes=stat.FILE_ATTRIBUTE_REPARSE_POINT if path == redirected else 0)
        with patch.object(Path, 'lstat', fake_stat):
            assert checked_path(folder, folder=True) == folder
            assert checked_path(archive_path) == archive_path
            for invalid in (log_root.parent / 'other' / 'example.zip', log_root / '..' / 'example.zip',
                            folder / 'example.zip:other.zip', folder / 'extra' / 'example.zip', folder / 'wrong.txt'):
                visited.clear()
                try:
                    checked_path(invalid)
                except ValueError:
                    assert not visited
                else:
                    raise AssertionError('invalid log path accepted')
            for redirected in (log_root.parent, log_root, folder, archive_path):
                visited.clear()
                try:
                    checked_path(archive_path)
                except ValueError:
                    assert visited[-1] == redirected
                else:
                    raise AssertionError('redirected log path accepted')
    check_log_paths()
    later_birth = io.BytesIO()
    with ZipFile(monitor) as src, ZipFile(later_birth, 'w') as dst:
        for name in src.namelist():
            data = src.read(name)
            if name in ('YeManCC-export-manifest.txt','monitor-detail.log'):
                data = data.replace(b'"123"', b'"124"')
            dst.writestr(name, data)
    files = {Path('a'):monitor.getvalue(), Path('b'):later_birth.getvalue(), Path('bad'):b'bad'}
    def open_input(path):
        return ZipFile(io.BytesIO(files[path]))
    replay = reader['replay']
    # Same writer and valid payload, but no longer the file reserved during preflight.
    for field in range(4):
        calls=[]
        def swapped(path):
            archive=open_input(path)
            calls.append(path)
            stamp=[1,22,333,4444]
            if len(calls)==3:
                stamp[field]+=1
            archive.source_stamp=tuple(stamp)
            return archive
        with patch.dict(replay.__globals__,open_export=swapped):
            rows=list(replay([Path('a'),Path('b')],'SD'))
            assert len(rows)==1 and rows[0]['batchStopped'] and rows[0]['rejected']
            assert rows[0]['reason']=='EXPORT_CHANGED_DURING_REPLAY' and len(calls)==3
    with patch.dict(replay.__globals__, open_export=open_input):
        for names in ('aba','abba','a bad b a'.split()):
            paths = list(map(Path, names))
            batch = list(replay(paths, 'SD'))
            assert batch == list(replay(iter(paths), 'SD'))
            assert not batch[-1]['fpsHistory']['newStates']
            assert sum(bool(row.get('fpsHistory',{}).get('newStates')) for row in batch) == 2
        stream = replay([Path('a'), Path('bad'), Path('b')], 'SD')
        assert next(stream)['fpsHistory']['newStates']
        assert not stream.gi_frame.f_locals['histories']
        assert next(stream)['error'] == 'BadZipFile'
        assert next(stream)['fpsHistory']['newStates']
        stream.close()
        stream = replay([Path('a'), Path('bad')], 'SD')
        next(stream)
        files[Path('bad')] = files[Path('a')]
        with patch.dict(replay.__globals__, open_export=lambda path: (_ for _ in ()).throw(AssertionError('reopened rejected input'))):
            original = next(stream)
            assert original['rejected'] and original['error'] == 'BadZipFile'
        stream.close()
        files[Path('bad')] = b'bad'
        stream = replay([Path('a'),Path('b')], 'SD')
        next(stream)
        files[Path('b')] = files[Path('a')]
        assert next(stream)['rejected']
    assert next(reader['replay']([monitor], 'ROG-Xbox-2025'))['rejected']
    nested = reader['nested_monitor']
    for board, resolved, accepted in [('LNVNB161216', False, True), ('wrong', False, False),
                                      ('LNVNB161216', 0, False), ('LNVNB161216', True, False)]:
        inner, outer = io.BytesIO(), io.BytesIO()
        with ZipFile(monitor) as src, ZipFile(inner, 'w') as dst:
            for name in src.namelist():
                data = src.read(name)
                if name == 'monitor-export-state.json':
                    record = json.loads(data)
                    record['machine'].update(resolved=resolved, deviceClass='', board=board, manufacturer='LENOVO')
                    data = json.dumps(record)
                dst.writestr(name, data)
        with ZipFile(outer, 'w') as wrapper:
            wrapper.writestr('YeManCC-logs-1.zip', inner.getvalue())
            wrapper.writestr('image.png', b'ignored')
        report, = reader['replay']([nested(outer)], 'Lenovo-unresolved')
        if accepted:
            assert report['device'] is None and report['machineResolved'] is False
            assert report['fpsHistory']['samples'] == 1 and 'newLocalFinals' not in report
        else:
            assert report['rejected']
        for mode in ('SD','Win5'):
            assert next(reader['replay']([nested(outer)], mode))['rejected']
    for names in [[], ['YeManCC-logs-1.zip','YeManCC-logs-2.zip'], ['YeManCC-logs-1/inner.zip']]:
        outer = io.BytesIO()
        with ZipFile(outer,'w') as wrapper:
            for name in names:
                wrapper.writestr(name,b'')
        try:
            nested(outer)
        except ValueError:
            pass
        else:
            raise AssertionError('ambiguous monitor log')
    rog = io.BytesIO()
    with ZipFile(monitor) as src, ZipFile(rog, 'w') as dst:
        for name in src.namelist():
            data = src.read(name)
            if name == 'monitor-export-state.json':
                record = json.loads(data)
                record['machine'].update(deviceClass='HandheldCompanion.Devices.XboxROGAllyX', board='RC73XA')
                data = json.dumps(record)
            dst.writestr(name, data)
    for mode, device, expected in (('MSI-A8','ClawBZ2EM','MS-1T8K'), ('MSI-C8','ClawA2VM','MS-1T52')):
        for board in ('MS-1T8K', 'MS-1T52', 'RC73XA'):
            exported = io.BytesIO()
            with ZipFile(monitor) as src, ZipFile(exported, 'w') as dst:
                for name in src.namelist():
                    data = src.read(name)
                    if name == 'monitor-export-state.json':
                        record = json.loads(data)
                        record['machine'].update(deviceClass='HandheldCompanion.Devices.'+device, board=board)
                        data = json.dumps(record)
                    dst.writestr(name, data)
            for selected in ('MSI-A8','MSI-C8'):
                report, = reader['replay']([exported], selected)
                if selected == mode and board == expected:
                    assert report['device'] == device and report['fpsHistory']['samples'] == 1
                else:
                    assert report['rejected']
        assert next(reader['replay']([rog], mode))['rejected']
    ally, = reader['replay']([rog], 'ROG-Xbox-2025')
    assert ally['board'] == 'RC73XA' and ally['fpsHistory']['samples'] == 1
    assert next(reader['replay']([rog], 'SD'))['rejected']
    assert next(reader['replay']([rog], 'ROG-Xbox-2025', sdk_replay=True))['rejected']
    assert next(reader['replay']([monitor]))['rejected']
    duplicate = io.BytesIO()
    with ZipFile(monitor) as src, ZipFile(duplicate, 'w') as dst:
        for name in src.namelist():
            prefix = b'processId=999\n' if name == 'YeManCC-export-manifest.txt' else b''
            dst.writestr(name, prefix + src.read(name))
    rejected, recovered = reader['replay']([duplicate, monitor], 'SD')
    assert rejected['rejected'] and rejected['error'] == 'ValueError'
    assert recovered == isolated
    # Raw positions include BOM and CRLF; an incomplete scalar may straddle
    # the decoder's chunk boundary. Rejection must not consume later history.
    for offset, prefix, suffix in [(4096,b'\xe4',b'\n{}\n'),(65537,b'\xf0\x9f\x8e',b'\r\n'),(8192,b'\xe4\xb8',b'')]:
        torn = io.BytesIO(good.getvalue())
        lead=b'\xef\xbb\xbf{}\r\n'
        with ZipFile(torn,'a') as z:
            z.writestr('monitor-detail.log.1',lead+b'x'*(offset-len(lead)-len(prefix))+prefix+suffix)
        refused, after = reader['replay']([torn, good])
        assert refused['rejected'] and refused['error']=='UnicodeDecodeError'
        boundary=refused['monitorUtf8Boundary']
        assert boundary['member']=='monitor-detail.log.1' and boundary['prefixBytes']==len(prefix)
        assert boundary['prefixEndOffsetExclusive']==offset and boundary['aligned4KiB']==(offset%4096==0)
        assert after==next(reader['replay']([good]))
    conflict = io.BytesIO(good.getvalue())
    with ZipFile(conflict, 'a') as z:
        z.writestr('monitor-detail.log.1', json.dumps(dict(detail, hwinfoFpsEvidence={})))
    partial = io.BytesIO(good.getvalue())
    with ZipFile(partial, 'a') as z:
        z.writestr('monitor-detail.log.1', '{')
    reports = list(reader['replay']([io.BytesIO(b'bad zip'), conflict, good, partial]))
    assert [r['error'] for r in reports[:2]] == ['BadZipFile', 'ValueError']
    assert len(reports[2]['newLocalFinals']) == 2
    timeout, = reports[2]['exportHwinfoFailures']
    cancelled, other, planned, first, second, expired, invalid, missing, done, later = reports[2]['newRecoveryDecisions']
    assert done['dataReady'] and done['recoveryAttemptId'] == 1 and done['recoveryPowerGeneration'] == 4
    assert not later['dataReady'] and later['recoveryAttemptId'] == 2
    intervals = reader['recovery_intervals']
    start = dict(event='hwinfo-recovery-launch', result='queued', time='2026-12-18T06:52:48.818',
                 recoveryAttemptId=1, powerGeneration=4)
    finish = dict(done, time='2026-12-18T06:52:55.039')
    assert intervals([start, finish])[0]['wallMs'] == 6221
    for change in [dict(recoveryAttemptId=2), dict(powerGeneration=5), dict(recoveryPowerGeneration=5),
                   dict(time='invalid'), dict(time='2026-12-18T06:52:45.039')]:
        assert intervals([start, dict(finish, **change)]) == []
    assert intervals([start, finish, dict(finish, dataReady=False)]) == []
    failed = dict(finish, code=7, reason='shared-memory-timeout')
    retry = dict(start, event='hwinfo-recovery-retry-scheduled', code=7, time='2026-12-18T06:52:55.164')
    # A missing result or Python's True == 1 must never identify a recovery action.
    for left, right in [(None, None), (True, 1), (0, False), ('7', '7')]:
        unmatched, = intervals([start, dict(retry, code=left)], [dict(failed, code=right)])
        assert 'actionDelayMs' not in unmatched
    assert not intervals([dict(start, powerGeneration=1),
                          dict(finish, powerGeneration=1, recoveryPowerGeneration=True)])
    deferred = dict(event='hwinfo-recovery-launch-deferred', reason='post-resume-wait')
    assert not intervals([dict(deferred, powerGeneration=g) for g in (47230111, 47230113)])
    paired, = intervals([start, retry], [failed])
    assert paired['terminal'] == 'hwinfo-management-failed' and paired['actionDelayMs'] == 125
    discard = dict(retry, event='hwinfo-recovery-result-discarded', completedGeneration=4,
                   currentGeneration=4, completedDemandGeneration=1, demandGeneration=3)
    failed['recoveryDemandGeneration'] = 1
    queued = dict(start, recoveryAttemptId=2, time='2026-12-18T06:53:25.266')
    completed = dict(finish, recoveryAttemptId=2, recoveryDemandGeneration=1, time='2026-12-18T06:53:26.000')
    def scheduled(*extra):
        return intervals([start, retry, queued, *extra], [failed])[0]
    assert scheduled(completed)['scheduleToNextQueueWallMs'] == 30102
    def check_index():
        import random
        rng=random.Random(224)
        for _ in range(200):
            timed=[]
            states={}
            for i in range(12):
                key=(1,1,rng.choice([1,1,1,2]),rng.randrange(1000000))
                assert key not in states
                timed.append((i if i==0 or rng.randrange(5) else timed[-1][0],key))
                yes=bool(rng.randrange(2))
                states[key]=(None,True,yes,not yes,yes,rng.choice([None,None,1,2,5]))
            unreadable,healthy,stops=reader['recovery_sample_index'](timed,states)
            for lo in range(len(timed)):
                stream=timed[lo][1][:3]
                seq=tick=-1
                for hi in range(lo+1,len(timed)+1):
                    expected=(len(timed),None)
                    for i in range(lo,len(timed)):
                        wall,key=timed[i]
                        t=states[key][5]
                        if i+1<len(timed) and timed[i+1][0]==wall:reason='ambiguous-wall-time'
                        elif key[:3]!=stream:reason='stream-change'
                        elif key[3]<=seq:reason='sequence-regression'
                        elif t is not None and t<tick:reason='observation-clock-regression'
                        elif i>=hi and states[key][2]:reason=None
                        else:
                            seq=key[3]
                            if t is not None:tick=t
                            continue
                        expected=(i,reason)
                        break
                    seq=tick=-1
                    assert unreadable[lo]-unreadable[hi]==sum(not states[k][4] for _,k in timed[lo:hi])
                    actual=stops[lo] if stops[lo][0]<=healthy[hi] else (healthy[hi],None)
                    assert actual==expected,(lo,hi,actual,expected)
    check_index()
    def retry_observation(time, extra=(), tick=None):
        base=dict(detail,time=start['time'],producer=dict(healthy=False,readable=False))
        healthy=dict(detail,time=time,observedAtMs=tick,producer=dict(healthy=True,readable=True),
                     snapshot=dict(snapshot,seq=11,hwDown=False))
        pair=scheduled(completed)
        with ZipFile(io.BytesIO(),'w') as archive:
            archive.writestr('monitor-detail.log','\n'.join(map(json.dumps,[base,*extra,healthy])))
            reader['fps_history'](archive,(detail['writerPid'],detail['writerProcessCreation100ns']),snapshot,{},[pair])
        return pair
    during='2026-12-18T06:53:25.500'
    for time,expected in [(retry['time'],'before'),(queued['time'],'boundary'),(during,'during'),
                          (completed['time'],'boundary'),('2026-12-18T06:53:26.001','after')]:
        observation=retry_observation(time)
        assert observation['nextHealthyVsRetryWall']==expected
        assert observation['nextHealthyAttributionProven'] is False
    earlier=dict(detail,time=retry['time'],observedAtMs=500,snapshot=dict(snapshot,seq=9))
    unclocked=dict(detail,time=queued['time'],snapshot=dict(snapshot,seq=10))
    rollback=retry_observation(during,[earlier,unclocked],499)
    assert rollback['healthySearchStopped']=='observation-clock-regression' and 'nextHealthySeq' not in rollback
    assert retry_observation(during,[earlier,unclocked],501)['nextHealthySeq']==11
    def publication_window(*changes):
        keys=[(1,1,1,i) for i in range(len(changes))]
        from datetime import datetime,timedelta
        timed=[(datetime(2026,1,1)+timedelta(milliseconds=i),key) for i,key in enumerate(keys)]
        packet=('hwinfo-presented',100,60,200,7,'111')
        samples={key:(pair,True,True,False,True,tick,packet) for key,(pair,tick) in zip(keys,changes)}
        covered=set()
        window=reader['healthy_publication_window'](timed,samples,0,covered)
        assert window['samples']==len(covered) and not window['overlapWithPriorWindowsInExport']
        if window['samples']>1:
            repeated=reader['healthy_publication_window'](timed,samples,1,covered)
            assert repeated['overlapWithPriorWindowsInExport']==window['samples']-1
        return window
    idle=(('no-game','no-game'),100)
    foreign=(('foreign-target','foreign-target'),101)
    wrong=(('below-display-minimum','usable-row'),110)
    valid=(('usable-row','below-display-minimum'),115)
    published=publication_window(idle,foreign,wrong,valid)
    assert published['publishedSeq']==3 and not published['displayProven']
    assert published['states']=={'no-game':1,'foreign-target':1,'usable-row-without-matching-publication':1,'published':1}
    assert publication_window((valid[0],200))['stop']=='retained-end'
    assert publication_window(idle,(valid[0],99))['stop']=='observation-clock-regression'
    assert publication_window(*([idle]*64+[valid]))['stop']=='limit'
    for time,seq,generation,reason in [(during,10,1,'ambiguous-wall-time'),
            (retry['time'],12,1,'sequence-regression'),(retry['time'],10,2,'stream-change')]:
        extra=dict(detail,time=time,snapshot=dict(snapshot,seq=seq,generation=generation))
        stopped=retry_observation(during,[extra])
        assert stopped['healthySearchStopped']==reason and 'nextHealthySeq' not in stopped
    scoped_retry=dict(retry,producerPowerGeneration=4,observedPowerGeneration=4,attempts=1)
    saved_links={}
    def retry_chain(action,*later):
        pending={}
        interval=intervals([start,action,*later],[failed],writer=(7,'123'),seen=saved_links,additions=pending)[0]
        saved_links.update(pending)
        return interval
    initial=retry_chain(scoped_retry)
    assert initial['retryBudgetAttempts']==1 and 'firstSeenRetryLink' not in initial
    linked=retry_chain(scoped_retry,queued,completed)
    assert linked['firstSeenRetryLink'] and not linked['firstSeenAction'] and not linked['firstSeenInterval']
    assert not retry_chain(scoped_retry,queued,completed)['firstSeenRetryLink']
    for key in ('producerPowerGeneration','observedPowerGeneration'):
        for bad_generation in (None,True,4.0,5):
            row=retry_chain(dict(scoped_retry,**{key:bad_generation}),queued,completed)
            assert row['retryScopeUnverified'] and 'action' not in row and 'firstSeenRetryLink' not in row
    assert 'retryBudgetAttempts' not in retry_chain(dict(scoped_retry,attempts=True))
    assert intervals([start,dict(discard,powerReady=False)],[failed])[0]['powerReadyAtDiscard'] is False
    assert 'powerReadyAtDiscard' not in intervals([start,dict(discard,powerReady=1)],[failed])[0]
    for invalid_end in (dict(completed, recoveryDemandGeneration=2), dict(completed, powerGeneration=5),
                  dict(completed, recoveryAttemptId=3), dict(completed, time='invalid')):
        assert 'nextQueuedAttempt' not in scheduled(invalid_end)
    assert 'nextQueuedAttempt' not in scheduled(completed, completed)
    wrong_demand, = intervals([start, dict(discard, completedDemandGeneration=2)], [failed])
    assert 'action' not in wrong_demand
    discarded, = intervals([start, discard], [failed])
    ready = dict(discard, powerReady=True)
    successor = dict(start, recoveryAttemptId=2, time=ready['time'])
    result = dict(finish, recoveryAttemptId=2, recoveryDemandGeneration=3, time=ready['time'])
    linked = intervals([start, ready, successor, result], [failed])[0]
    assert linked['nextDemandObservation'] == dict(attempt=2, demand=3, discardToQueueWallMs=0,
                                                  terminal='hwinfo-management-complete')
    for rows in ([ready, successor, result, result], [ready, successor, dict(result, recoveryDemandGeneration=2)],
                 [dict(ready, powerReady=False), successor, result], [ready, dict(successor, time=start['time']), result]):
        assert 'nextDemandObservation' not in intervals([start, *rows], [failed])[0]
    assert discarded['demandChanged'] and not discarded['powerChanged']
    pair_history = {}
    def replay_pair(*actions, birth='123', commit=True):
        pending = {}
        item, = intervals([start, *actions], [failed], writer=(7,birth), seen=pair_history, additions=pending)
        if commit:
            pair_history.update(pending)
        return item
    assert replay_pair(discard,commit=False)['firstSeenAction'] and not pair_history
    initial_pair=replay_pair()
    assert initial_pair['firstSeenInterval'] and 'firstSeenAction' not in initial_pair
    delayed=replay_pair(discard)
    assert not delayed['firstSeenInterval'] and delayed['firstSeenAction']
    repeated=replay_pair(dict(reversed(list(discard.items()))))
    assert not repeated['firstSeenInterval'] and not repeated['firstSeenAction']
    assert replay_pair(discard,birth='124')['firstSeenInterval']
    assert 'firstSeenAction' not in replay_pair(discard,discard)
    assert replay_pair(dict(discard,demandGeneration=4))['firstSeenAction']
    assert len(pair_history)==5
    changed_power = dict(discard, powerGeneration=5, currentGeneration=5, demandGeneration=1)
    previous, = intervals([start, dict(start, powerGeneration=5), changed_power], [failed])
    assert previous['powerGeneration'] == 4 and previous['powerChanged'] and not previous['demandChanged']
    assert not intervals([dict(start, powerGeneration=5), changed_power], [failed])
    assert 'demandChanged' not in intervals([start, dict(discard, demandGeneration=None)], [failed])[0]
    assert intervals([start, finish], [failed]) == []
    for wrong in [dict(code=2), dict(recoveryAttemptId=2), dict(powerGeneration=5), dict(time=start['time'])]:
        assert 'action' not in intervals([start, dict(retry, **wrong)], [failed])[0]
    with ZipFile(io.BytesIO(), 'w') as log:
        timed = [dict(detail, time=start['time']), dict(detail, time=start['time']),
                 dict(detail, time=finish['time'], snapshot=dict(snapshot, seq=9)),
                 dict(detail, time='bad', snapshot=dict(snapshot, seq=10)),
                 dict(detail, time=finish['time'], writerPid=99, snapshot=dict(snapshot, seq=11))]
        log.writestr('monitor-detail.log', '\n'.join(map(json.dumps, timed)))
        spans = intervals([start, finish])
        report = reader['fps_history'](log, (detail['writerPid'], detail['writerProcessCreation100ns']), snapshot, {}, spans)
        assert report['exportWallTime']['usable'] == 2 and report['exportWallTime']['unknown'] == 1
        assert spans[0]['monitorSamplesByWallTime'] == 2
        assert 'firstHealthyWithinInterval' not in spans[0]
        def inside_observation(when, duplicate=False):
            down=dict(detail,time=start['time'],producer=dict(healthy=False,readable=False))
            up=dict(detail,time=when,producer=dict(healthy=True,readable=True),
                    snapshot=dict(snapshot,seq=9,generation=2,hwDown=False))
            rows=[down,up]
            if duplicate:
                rows.append(dict(up,snapshot=dict(up['snapshot'],seq=10)))
            with ZipFile(io.BytesIO(),'w') as inner:
                inner.writestr('monitor-detail.log','\n'.join(map(json.dumps,rows)))
                current=intervals([start,finish])
                reader['fps_history'](inner,(detail['writerPid'],detail['writerProcessCreation100ns']),snapshot,{},current)
                return current[0]
        boundary_sample=inside_observation(finish['time'])
        assert boundary_sample['healthySearchStopped']=='stream-change' and 'nextHealthySeq' not in boundary_sample
        recorded=boundary_sample['firstHealthyWithinInterval']
        assert recorded['seq']==9 and recorded['beforeTerminalWallMs']==0 and recorded['noGame']
        assert not recorded['sameStreamAsFirstSample'] and not recorded['attributionProven'] and not recorded['displayProven']
        ambiguous=inside_observation(finish['time'],True)['firstHealthyWithinInterval']
        assert ambiguous['identity']=='ambiguous-wall-time' and 'seq' not in ambiguous
        assert 'firstHealthyWithinInterval' not in inside_observation('2026-12-18T06:53:26.000')
        assert spans[0]['monitorWallPosition']=='within-retained-range'
        from datetime import datetime as wall_clock, timedelta as wall_delta
        begin,stop=map(wall_clock.fromisoformat,(start['time'],finish['time']))
        step=wall_delta(milliseconds=1)
        probes=[(begin-2*step,begin-step,'before-retained-range'),(stop+step,stop+2*step,'after-retained-range'),
                (begin+step,stop-step,'between-samples'),(begin-step,begin,'extends-before'),
                (stop,stop+step,'extends-after'),(begin-step,stop+step,'extends-both-ends'),
                (begin,begin,'within-retained-range'),(stop,begin,'inverted-interval')]
        checks=[dict(queuedAt=a.isoformat(),completedAt=b.isoformat()) for a,b,_ in probes]
        checks.append(dict(queuedAt=begin.isoformat()+'+00:00',completedAt=stop.isoformat()+'+00:00'))
        reader['fps_history'](log,(detail['writerPid'],detail['writerProcessCreation100ns']),snapshot,{},checks)
        assert [v['monitorWallPosition'] for v in checks]==[p[2] for p in probes]+['incompatible-clock']
        assert checks[0]['untilFirstRetainedWallMs']==checks[1]['sinceLastRetainedWallMs']==1
        assert [v.get('monitorSamplesByWallTime') for v in checks]==[0,0,0,1,1,2,1,None,None]
        assert all('unreadableSamples' not in v and 'nextHealthyWallMs' not in v for v in checks[:3])
        unknown=intervals([start,finish])
        reader['fps_history'](log,(123456,'999'),snapshot,{},unknown)
        assert unknown[0]['monitorWallPosition']=='no-usable-timestamps'
        assert 'nextHealthySeq' not in spans[0]
    for generation in (1, 2):
        with ZipFile(io.BytesIO(), 'w') as log:
            down = dict(detail, time=start['time'], producer=dict(healthy=False, readable=False))
            up = dict(detail, time='2026-12-18T06:52:56.207', producer=dict(healthy=True, readable=True),
                      snapshot=dict(snapshot, seq=10, generation=generation, hwDown=False, fps=None))
            log.writestr('monitor-detail.log', '\n'.join(map(json.dumps, [down, up])))
            spans = intervals([start, retry], [failed])
            reader['fps_history'](log, (detail['writerPid'], detail['writerProcessCreation100ns']), snapshot, {}, spans)
            assert spans[0]['unreadableSamples'] == 1
            assert spans[0].get('nextHealthyWallMs') == (1168 if generation == 1 else None)
            if generation == 1:
                assert spans[0]['nextHealthyNoGame'] is True
                assert spans[0]['nextHealthyPublication'] == 'absent'
    writer_key = detail['writerPid'], detail['writerProcessCreation100ns']
    for field in ('session', 'relayEpoch', 'generation', 'seq'):
        for bad in (True, float(snapshot[field]), -1, 2**64, [], {}):
            wrong = dict(snapshot, **{field: bad})
            with ZipFile(io.BytesIO(), 'w') as log:
                rows = [detail, dict(detail, snapshot=wrong, producer=dict(healthy=True))]
                log.writestr('monitor-detail.log', '\n'.join(map(json.dumps, rows)))
                prior = {}
                result = reader['fps_history'](log, writer_key, wrong, prior)
                assert result['exact'] is None and result['exactPublication'] is None
                assert result['samples'] == len(prior) == 1
                assert result['malformedLines'] == 1
                assert result['malformedExamples'][0]['reason'] == 'invalid-identity'
    with ZipFile(io.BytesIO(), 'w') as archive:
        clean_line = json.dumps(detail)
        shadow = clean_line.replace('"writerPid":', '"writerPid":999,"writerPid":', 1)
        archive.writestr('monitor-detail.log', shadow+'\n'+clean_line+'\n'+shadow)
        prior = {}
        result = reader['fps_history'](archive, writer_key, snapshot, prior)
        assert result['samples'] == len(prior) == 1
        assert result['malformedWriterScope'] == dict(unknown=2)
        assert result['invalidJsonAtMemberEnd'] == 0
        assert [r['reason'] for r in result['malformedExamples']] == ['duplicate-field-writer-unknown']*2
    with ZipFile(io.BytesIO(), 'w') as archive:
        # Outer row and writer are intact even if the serialized FPS is not.
        bad_packets = ['{"fps":1,"f\\u0070s":2}', '{"fps":', '{"fps":NaN}',
                       '{"fps":1e9999}', '[]', '"{}"', '['*1100 + ']'*1099]
        damaged = [dict(detail, snapshot=dict(snapshot, fps=packet)) for packet in bad_packets]
        archive.writestr('monitor-detail.log', '\n'.join(map(json.dumps, damaged + [detail])))
        prior = {}
        result = reader['fps_history'](archive, writer_key, snapshot, prior)
        assert result['samples'] == len(prior) == 1
        assert result['malformedWriterScope'] == dict(exportWriter=len(damaged))
        assert result['invalidJsonAtMemberEnd'] == 0
        assert [r['reason'] for r in result['malformedExamples']] == [
            'duplicate-fps-field', 'invalid-fps-json', 'invalid-fps-json', 'invalid-fps-json',
            'invalid-fps-object', 'invalid-fps-object', 'invalid-fps-json']
    with ZipFile(io.BytesIO(), 'w') as archive:
        maximum = (2**63-1)//1000
        bad = [dict(detail, observedAtMs=v) for v in (True, -1, 2**64, [])]
        bad += [dict(detail, producer=dict(pollTimeSeconds=v)) for v in (False, -1, maximum+1, 1.0)]
        valid = dict(detail, observedAtMs=2**64-1, producer=dict(pollTimeSeconds=maximum))
        archive.writestr('monitor-detail.log', '\n'.join(map(json.dumps, bad+[valid])))
        prior = {}
        result = reader['fps_history'](archive, writer_key, snapshot, prior)
        assert result['samples'] == len(prior) == 1 and result['malformedLines'] == 8
        assert [item['reason'] for item in result['malformedExamples']] == ['invalid-monitor-clock']*8
    def check_malformed_context():
        with ZipFile(io.BytesIO(), 'w') as archive:
            corrupt = [dict(detail, producer=[]), dict(detail, producer='bad'),
                       dict(detail, hwinfoFpsEvidence=dict(presented=['usable-row'])),
                       dict(detail, producer=dict(healthy=1)), dict(detail, producer=dict(readable=0))]
            archive.writestr('monitor-detail.log', '\n'.join([*map(json.dumps, corrupt),
                             '['*2000+']'*1999, '1'*5000+'!', json.dumps(detail)]))
            good_only = {}
            check_rows = reader['fps_history'](archive, writer_key, snapshot, good_only)
            assert check_rows['samples'] == len(good_only) == 1
            assert check_rows['malformedLines'] == 7
            assert [issue['reason'] for issue in check_rows['malformedExamples']] == [
                'invalid-producer','invalid-producer','invalid-fps-row-state','invalid-health-flags',
                'invalid-health-flags','invalid-json-writer-unknown','invalid-json-writer-unknown']
            assert check_rows['invalidJsonAtMemberEnd'] == 0
            assert check_rows['malformedWriterScope']==dict(exportWriter=5,unknown=2)
            assert check_rows['malformedContext'][-1]['before'] is None
            assert check_rows['malformedContext'][-1]['after']['pid']==writer_key[0]
        with ZipFile(io.BytesIO(), 'w') as archive:
            broken = '{"x":"\\u1234","payload":"incomplete'
            archive.writestr('monitor-detail.log.1','\n'.join([broken,'{',json.dumps(detail)]))
            parsed = reader['fps_history'](archive,writer_key,snapshot,{})
            one,two = parsed['malformedContext']
            assert one['unterminatedString'] and one['jsonErrorChar']==broken.index('"incomplete')
            assert not two['unterminatedString'] and two['jsonErrorChar']==1
            assert parsed['invalidJsonAtMemberEnd']==0 and parsed['malformedWriterScope']==dict(unknown=2)
            assert parsed['samples']==1 and 'incomplete' not in json.dumps(one)
        previous = {}
        for name, end, suffix, matches in [
                ('monitor-detail.log', '\n', '', []),
                ('monitor-detail.log.1', '\n', '', ['monitor-detail.log']),
                ('monitor-detail.log.1', '\r\n', '', []),
                ('monitor-detail.log.1', '\r\n', 'x', [])]:
            with ZipFile(io.BytesIO(), 'w') as archive:
                data = ('\ufeff' + (broken + end)*9 + broken + suffix).encode()
                archive.writestr(name, data)
                history = reader['fps_history'](archive,writer_key,snapshot,{})
                previous = reader['member_overlap'](history,previous)
                assert len(history['malformedContext'])==8 and history['malformedLines']==10
                assert history['invalidJsonNeighbourCounts']==dict(incomplete=10)
                assert history['malformedMembers']=={name:dict(sha256=hashlib.sha256(data).hexdigest(),
                    malformedLines=10,sameBytesAsPrevious=matches)}
        assert reader['member_overlap']({},previous)=={}
        with ZipFile(io.BytesIO(), 'w') as archive:
            left = dict(detail,writerPid=17,writerProcessCreation100ns='172')
            right = dict(detail,writerPid=17,writerProcessCreation100ns='173')
            archive.writestr('monitor-detail.log.1',json.dumps(left)+'\n{')
            archive.writestr('monitor-detail.log','\n'.join([json.dumps(left),'{',json.dumps(right),json.dumps(detail)]))
            partial = reader['fps_history'](archive,writer_key,snapshot,{})
            first_bad, middle_bad = partial['malformedContext']
            assert first_bad['after'] is None and first_bad['before']['birth']=='172'
            with ZipFile(io.BytesIO(),'w') as aligned:
                prefix=json.dumps(dict(left, label=chr(0x4e2d)),ensure_ascii=False)
                tail='{'+' '*((-(len(prefix.encode())+2))%4096)
                aligned.writestr('monitor-detail.log.1',prefix)
                aligned.writestr('monitor-detail.log','\n'.join([tail,json.dumps(right),prefix,tail,tail]))
                issues=reader['fps_history'](aligned,writer_key,snapshot,{})['malformedContext']
                assert all(issues[i]['utf8Lf4KiBModel']==dict(rowsChecked=0,matches=[],causeProven=False)
                           for i in (0,2))
                with ZipFile(io.BytesIO(),'w') as mixed_endings:
                    mixed_endings.writestr('monitor-detail.log',prefix+'\r\n'+tail)
                    bad,=reader['fps_history'](mixed_endings,writer_key,snapshot,{})['malformedContext']
                    assert bad['utf8Lf4KiBModel']==dict(rowsChecked=0,matches=[],causeProven=False)
                with ZipFile(io.BytesIO(),'w') as single:
                    single.writestr('monitor-detail.log',b'{' + b' '*4095 + b'\n\n')
                    fragment,empty=reader['fps_history'](single,writer_key,snapshot,{})['malformedContext']
                    assert fragment['utf8Lf4KiBModel']['matches']==[dict(precedingRows=0,bytes=4096)]
                    assert empty['utf8Lf4KiBModel']['matches']==[]
                assert issues[1]['utf8Lf4KiBModel']==dict(rowsChecked=1,causeProven=False,
                    matches=[dict(precedingRows=1,bytes=len(prefix.encode())+1+len(tail))])
            assert middle_bad['before']['birth']=='172' and middle_bad['after']['birth']=='173'
            assert first_bad['utf8LineSha256']==middle_bad['utf8LineSha256']
            assert partial['malformedWriterScope']==dict(unknown=2) and partial['samples']==1
            assert partial['invalidJsonAtMemberEnd']==1
            assert partial['invalidJsonNeighbourCounts']==dict(incomplete=1,samePidDifferentBirth=1)
            with ZipFile(io.BytesIO(),'w') as mixed:
                lines=[json.dumps(left)]
                for item in [left]*9+[dict(left,writerPid=88888)]:
                    lines.extend(['{',json.dumps(item)])
                mixed.writestr('monitor-detail.log','\n'.join(lines))
                counts=reader['fps_history'](mixed,writer_key,snapshot,{})
                assert counts['invalidJsonNeighbourCounts']==dict(sameWriter=9,differentPid=1)
                assert counts['malformedWriterScope']==dict(unknown=10)

            overlap = reader['malformed_overlap']
            prior = overlap(partial, {})
            rotated = dict(middle_bad, member='monitor-detail.log.1')
            other = dict(rotated, after=first_bad['before'])
            history = dict(malformedContext=[rotated, rotated, other], malformedLines=3)
            overlap(history, prior)
            assert history['malformedExamplesMatchingPreviousContext'] == 1
            assert history['malformedLines'] == 3 and not overlap({}, prior)
            recent={}
            overlap(partial,{},recent)
            overlap({},prior,recent)
            overlap(history,{},recent)
            assert history['malformedContextOverlap']==dict(
                distinctExamples=2,matchedEarlier=1,activeToRotated=1,windowLimit=256)
            assert history['malformedLines']==3
            for n in range(257):
                overlap(dict(malformedContext=[dict(middle_bad,utf8LineSha256=str(n))]),{},recent)
            assert len(recent)==256
            expired=dict(malformedContext=[rotated])
            overlap(expired,{},recent)
            assert expired['malformedContextOverlap']['matchedEarlier']==0

            different = dict(malformedContext=[other, dict(rotated, utf8LineSha256='different')])
            overlap(different, prior)
            assert different['malformedExamplesMatchingPreviousContext'] == 0
            for side in ('before', 'after'):
                with ZipFile(io.BytesIO(), 'w') as shifted:
                    rows = [dict(left), '{', dict(right)]
                    rows[0 if side == 'before' else 2]['otherSample'] = True
                    shifted.writestr('monitor-detail.log', json.dumps(rows[0])+'\n{\n'+json.dumps(rows[2]))
                    changed = reader['fps_history'](shifted,writer_key,snapshot,{})
                    overlap(changed, prior)
                    assert changed['malformedLines'] == 1
                    assert changed['malformedExamplesMatchingPreviousContext'] == 0
    check_malformed_context()
    def check_monitor_file():
        op=dict(id='export',writerPid=7)
        event=dict(stage='active-rename',tick=10,tickKnown=True,errorCode=32,errorCodeObserved=True)
        def view(last,operation=op):
            evidence=dict(schemaVersion=1,sourcePathsIncluded=False,observed=True,clock='native-monotonic-ms',
                          first=event,last=last)
            return reader['monitor_file_evidence'](dict(exportOperation=operation,
                monitorDetail=dict(fileFailures=9,written=611,rotations=2,droppedIo=10,accepted=621,fileFailureEvidence=evidence)),op)
        valid=view(dict(event,tick=20))
        assert valid['first']['renameSharingViolation'] and valid['fileFailures']==9 and not valid['atomicSnapshot']
        assert valid['droppedIo']==10 and valid['accepted']==621
        prior={}
        def advance(ordinal,start,birth='123',**changes):
            h=dict(fileFailureEvidence=dict(valid,**changes))
            operation=dict(id=f'7-{start}-{ordinal}',startedTickMs=str(start),ordinal=str(ordinal))
            reader['monitor_file_progress'](h,operation,(7,birth),prior)
            return h['fileProgress']
        assert advance(1,5,fileFailures=0,droppedIo=0,observed=False,first={},last={})['delta'] is None
        assert advance(1,6)['comparison']=='repeat-or-older'
        assert advance(2,4)['comparison']=='clock-or-counter-regression'
        later=advance(2,25)
        assert later['delta']['fileFailures']==9 and later['delta']['droppedIo']==10
        assert later['renameAttemptMsFromPreviousStart']==dict(first=5,last=15)
        assert later['renameAttemptMsFromExportStart']==dict(first=-15,last=-5)
        assert not later['exportOverlapProven']
        pair = later['queueFileComparison']
        assert pair['relation']=='more-drops' and not pair['causeProven']
        assert pair['sharingRenameEndpoints']['elapsedMs']==10
        assert not pair['sharingRenameEndpoints']['continuousHandleProven']
        saved_prior = prior.copy()
        assert 'queueFileComparison' not in advance(2,25)
        assert 'queueFileComparison' not in advance(3,26)
        more = advance(5,30,fileFailures=11,droppedIo=11)['queueFileComparison']
        assert more['relation']=='more-file-failures' and not more['adjacentExports']
        assert 'sharingRenameEndpoints' not in more
        equal = advance(6,40,fileFailures=12,droppedIo=12)['queueFileComparison']
        assert equal['relation']=='equal-positive' and equal['adjacentExports']
        prior.clear()
        prior.update(saved_prior)
        scope='admitted-ordinary-log-export;diagnostic-correlation-only'
        old=dict(writerPid=7,writerProcessCreation100ns='123',ordinal='1',startedTickMs='5',id='7-5-1',scope=scope,schema=1)
        new=dict(old,ordinal='2',startedTickMs='25',id='7-25-2')
        phases=dict(flush=0,steamDiscovery=0,cachedStateAndFileDiscovery=2,windowsReportAndRemainingState=14,
                    manifestWrite=1,availabilityAndDestination=0,snapshotIndexAndArchive=2)
        end=dict(bodyReturned=True,terminalStage='archive-return',phaseTimingBuildFailures=0,
                 phaseElapsedMs=phases,exportElapsedMs=19)
        def context(prior=old,terminal=end,events=valid):
            return reader['rename_phase_context'](dict(schema=1,exportOperation=prior,terminal=terminal),new,events)
        assert context()['attemptEntry']['first']==dict(phase='windowsReportAndRemainingState',msIntoPhase=3,msBeforePhaseEnd=11)
        assert context()['attemptEntry']['last']['msBeforePhaseEnd']==1
        schedule=dict(mode='overlapped-task',schema=1,scope='export-wall-intervals;may-overlap',
                      reportAdapterMs=14,remainingStateMs=2,overlapMs=2,joinMs=12)
        timing=dict(scope='completed-pre-snapshot-phases;current-export-archive-and-terminal-not-yet-observed',
                    completedTickMs='22',evidenceBuildFailures=0,elapsedMs={k:v for k,v in phases.items()
                    if k not in ('availabilityAndDestination','snapshotIndexAndArchive')})
        def join(s=schedule,t=timing):
            return reader['monitor_join_window'](dict(windowsSleepScheduling=s,exportPhaseTiming=t),old)
        assert join()==dict(beginTick=9,endTick=21,phaseBeginTick=7,phaseMs=14)
        for bad in (dict(schedule,joinMs=True),dict(schedule,overlapMs=3),
                    dict(schedule,joinMs=13),dict(schedule,mode='inline-launch-fallback')):
            assert join(bad) is None
        assert join(t=dict(timing,completedTickMs='21')) is None
        for birth,window,source,expected in [
                ('501',join(),context(),{'first','last'}),
                ('502',join(dict(schedule,remainingStateMs=3,joinMs=11)),context(),{'last'}),
                ('503',join(),dict(context(),startTick=6),set()),
                ('504',join(),dict(context(),ordinal=3),set()),
                ('505',dict(join(),phaseBeginTick=8),context(),set())]:
            advance(1,5,birth=birth,reportJoinWindow=window)
            measured=advance(2,25,birth=birth,priorExportPhase=source)
            assert set(measured.get('priorReportJoin',{}))==expected
            assert not measured['exportOverlapProven']

        admission = dict(schema=1, queryDispatchTickMs='7')
        capture_phases = dict(preparation=2, captureCall=11)
        diag = dict(queryAdmissionTiming=admission, queryPhaseElapsedMs=capture_phases,
                    query=dict(ran=True, elapsedMs=13))
        def capture(**changes):
            return reader['monitor_capture_window'](dict(windowsSleepDiagnostics=dict(diag, **changes)), join(), old)
        assert capture() == dict(beginTick=9, endTick=20)
        def with_loop(setup, duration):
            return capture(queryPhaseElapsedMs=dict(capture_phases, setupThroughResume=setup, captureLoop=duration))
        assert with_loop(1,8)['loopInterior'] == dict(latestStartTick=12, earliestEndTick=18, unallocatedMs=2)
        for setup, duration in [(True,8),(1,False),(-1,9),(0,0),(2,10),(1,5)]:
            assert 'loopInterior' not in with_loop(setup,duration)
        for birth, setup, duration, expected in [('511',0,11,True),('512',1,10,False),('513',1,8,False)]:
            advance(1,5,birth=birth,reportJoinWindow=dict(join(),captureCall=with_loop(setup,duration)))
            check = advance(2,25,birth=birth,priorExportPhase=context())
            assert ('priorCaptureLoopInterior' in check) == expected
            if expected:
                assert check['priorCaptureLoopInterior']['attempts']==['first']
                assert not check['priorCaptureLoopInterior']['handleOwnerProven']
        for mode in ('detached-process', 'no-window'):
            assert capture(queryLaunchMode=mode)['reportedLaunchMode'] == mode
        for mode in (None, True, {}, 'detached', 'NO-WINDOW'):
            assert capture(queryLaunchMode=mode) == capture()
        advance(1,5,birth='509',reportJoinWindow=dict(join(),captureCall=capture(queryLaunchMode='no-window')))
        newer = dict(join(),captureCall=capture(queryLaunchMode='detached-process'))
        comparison = advance(2,25,birth='509',priorExportPhase=context(),reportJoinWindow=newer)
        assert comparison['priorCaptureReportedLaunchMode'] == 'no-window'
        assert 'priorCaptureReportedLaunchMode' not in advance(2,25,birth='509',priorExportPhase=context())
        assert 'priorCaptureReportedLaunchMode' not in advance(2,25,birth='510',priorExportPhase=context())
        assert capture(queryAdmissionTiming=dict(admission, queryDispatchTickMs='6'))['beginTick'] == 8
        assert capture(queryAdmissionTiming=dict(admission, queryDispatchTickMs='4')) is None
        for bad in [dict(querySuppressed=True), dict(queryAdmissionTiming=dict(admission, schema=True)),
                    dict(queryPhaseElapsedMs=dict(capture_phases, preparation=False)),
                    dict(query=dict(ran=True, elapsedMs=12)),
                    dict(queryAdmissionTiming=dict(admission, queryDispatchTickMs='9'))]:
            assert capture(**bad) is None
        advance(1,5,birth='506',reportJoinWindow=dict(join(),captureCall=capture()))
        checked = advance(2,25,birth='506',priorExportPhase=context())
        assert checked['priorCaptureCall'] == {'first':dict(msIntoCall=1, msBeforeReturn=10, childHandleProven=False)}
        assert not context()['blockingHandleProven'] and not context()['renameTimeProven']
        assert context(events=dict(first=dict(event,tick=7),last=dict(event,tick=21))) is None
        for bad in (dict(old,writerProcessCreation100ns='124'),dict(old,id='7-6-1'),new,dict(old,writerPid=7.0)):
            assert context(prior=bad) is None
        for bad in (dict(end,exportElapsedMs=18),dict(end,exportElapsedMs=21),dict(end,bodyReturned=False),
                    dict(end,phaseTimingBuildFailures=1),dict(end,phaseElapsedMs=dict(phases,flush=False))):
            assert context(terminal=bad) is None

        assert advance(3,30,fileFailures=8)['comparison']=='clock-or-counter-regression'
        assert advance(4,40)['delta']['fileFailures']==0
        assert advance(5,50,birth='124')['comparison']=='initial'

        assert not view(dict(event,stage='stream-flush'))['last']['renameSharingViolation']
        assert view(dict(event,tick=None,tickKnown=False,errorCode=None,errorCodeObserved=False))['status']=='reported'
        assert view(event,dict(op,writerPid=7.0))['status']=='unbound'
        for bad in (None,dict(event,tick=True),dict(event,errorCode=0),dict(event,tickKnown=False),
                    dict(event,errorCodeObserved=1),dict(event,errorCode=2**31)):
            assert view(bad)['status']=='invalid-fields'
    check_monitor_file()
    def check_monitor_buffer():
        op=dict(id='monitor',writerPid=7)
        read=reader['monitor_buffer_evidence']
        def view(**changes):
            row=dict(requestedBytes=65536,counterLimit=2**53-1,hintAccepted=1,hintDeclined=0,
                     boundaryFlushOk=2,boundaryFlushFailed=0)
            row.update(changes)
            return read(dict(exportOperation=op,monitorDetail=dict(bufferEvidenceV1=row)),op)
        assert read({},op) is None
        assert read(dict(exportOperation=dict(op,writerPid=7.0),monitorDetail=dict(bufferEvidenceV1={})),op)==dict(status='unbound')
        assert view(hintAccepted=0)['status']=='capacity-flush-without-accepted-hint'
        assert view(hintAccepted=0,hintDeclined=1,boundaryFlushOk=0)['status']=='reported'
        for bad in (dict(hintDeclined=False),dict(boundaryFlushFailed=-1),dict(hintAccepted=2**53),
                    dict(requestedBytes=4096),dict(counterLimit=2**53)):
            assert view(**bad)==dict(status='invalid-fields')
        assert view(boundaryFlushOk=2**53-1)['saturated']
        result=view(boundaryFlushFailed=1)
        assert not result['durableDeliveryProven'] and not result['effectiveCapacityKnown']
        assert result['counters']['boundaryFlushFailed']==1
    check_monitor_buffer()
    def check_tail_separator():
        op=dict(id='tail-test')
        log='monitor-detail.log.1'
        broken=b'{"partial":"'+b'x'*270
        prefix=b'\xef\xbb\xbf{}\r\n'+broken
        witness=dict(length=256,sha256=hashlib.sha256(prefix[-256:]).hexdigest())
        def inspect(content=prefix+b'\n{}',operation=op,mirror=False,**changes):
            last=dict(offsetBytes=len(prefix),tick=20,precedingBytes=witness)
            last.update(changes)
            receipt=dict(schemaVersion=1,accepted=1,last=last)
            with ZipFile(io.BytesIO(),'w') as z:
                z.writestr(log,content)
                if mirror:
                    z.writestr('monitor-detail.log',content)
                z.writestr('log-export-availability.json',json.dumps(dict(exportOperation=operation,
                    monitorDetail=dict(tailSeparatorEvidence=receipt))))
                return reader['monitor_tail_evidence'](z,op,[dict(member=log,
                    utf8LineSha256=hashlib.sha256(broken).hexdigest())])
        result=inspect()
        assert result['lfCandidates'][log]==dict(precedingBytesMatch=True,sameTextAsMalformedExample=True,
                                                  precedingRowState='unterminated-string')
        assert result['matchState']=='single-suffix-match'
        assert inspect(mirror=True)['matchState']=='multiple-suffix-matches'
        assert inspect(precedingBytes=dict(witness,sha256='0'*64))['matchState']=='suffix-mismatch'
        for row,expected in [(b'{}','valid-object'),(b'[]','valid-non-object'),(b'{','invalid-json'),
                             (b'{"a":1,"a":2}','duplicate-field'),(b'\xff','invalid-utf8')]:
            data=b'{}\r\n'*12+row
            candidate=inspect(data+b'\n',offsetBytes=len(data),
                precedingBytes=dict(length=len(data),sha256=hashlib.sha256(data).hexdigest()))
            assert candidate['lfCandidates'][log]['precedingRowState']==expected
            assert not candidate['lfCandidates'][log]['sameTextAsMalformedExample']
        assert not result['causationProven'] and not result['fileIdentityProven']
        assert inspect(prefix)['lfCandidates']=={}
        assert inspect(prefix+b'x')['lfCandidates']=={}
        assert inspect(operation=dict(id='other'))['status']=='unbound'
        assert inspect(offsetBytes=True)['status']=='invalid-fields'
        assert inspect(precedingBytes=dict(witness,length=255))['status']=='invalid-fields'
        assert inspect(precedingBytes=dict(witness,sha256='0'*64))['lfCandidates'][log]['precedingBytesMatch'] is False
    check_tail_separator()
    def check_stage_receipts():
        operation = dict(id='test-case',writerPid=1,writerProcessCreation100ns='123')
        name = 'monitor-detail.log'
        content = '{}\n{\n'
        counters = dict(validJsonRows=1,invalidJsonRows=1)
        copy = dict(copyComplete=True,sourceSizeKnown=True,sourceBytesAtOpen=5,successfulReadBytes=5,
                    successfulWriteBytes=5,monitorWriterBoundary='captured-under-writer-lock')
        template = dict(entry=name,bytes=5,**counters,copyObservation=copy,originalBytesRetained=True,
                        status='inspected',evidenceScope='actual-staged-bytes-not-live-source',
                        oversizeTrailingRecordNotParsed=False,earlierBytesNotInspected=0,oversizeRowsNotParsed=0)
        def stage(files,op=operation):
            with ZipFile(io.BytesIO(),'w') as z:
                z.writestr(name,content)
                if files is not None:
                    z.writestr('log-export-snapshot.json',json.dumps(dict(archiveAttemptContext=dict(exportOperation=op),files=files)))
                return reader['monitor_copy_evidence'](z,operation,{name:counters})
        assert stage(None)['status']=='missing'
        assert stage([template],dict(operation,writerPid=True))['status']=='unbound'
        assert stage([template,template])['members'][name]['status']=='ambiguous'
        assert stage([])['members'][name]['status']=='missing-receipt'
        assert stage([dict(template,validJsonRows=True)])['members'][name]['status']=='incomplete'
        assert stage([dict(template,bytes=9)])['members'][name]['status']=='counts-or-size-differ'
        ok = stage([template])['members'][name]
        assert ok['status']=='counts-and-size-match' and ok['copySizesMatch'] and ok['writerBoundary']
        short = stage([dict(template,copyObservation=dict(copy,successfulWriteBytes=3))])['members'][name]
        assert not short['copySizesMatch']
        partial = dict(template,status='snapshot-partial-tail-retained',partialOrInvalidTrailingRecord=True,
                       recordBoundary='partial-or-invalid-tail-retained')
        retained = stage([partial])['members'][name]
        assert retained['reportedPartialTail'] and retained['status']=='counts-and-size-match'
        inconsistent = dict(partial,partialOrInvalidTrailingRecord=False)
        assert stage([inconsistent])['members'][name]['status']=='incomplete'
    check_stage_receipts()
    packet = dict(fpsSource='hwinfo-presented', fpsObservedAt=1, fps=1, fpsValidUntil=10,
                  pid=1, processCreated='42')
    def read_packets(packets, prior):
        with ZipFile(io.BytesIO(), 'w') as log:
            rows = [dict(detail, observedAtMs=2, snapshot=dict(snapshot, fps=v)) for v in packets]
            log.writestr('monitor-detail.log', '\n'.join(map(json.dumps, rows)))
            return reader['fps_history'](log, writer_key, snapshot, prior)
    for invalid in (dict(packet, pid=True), dict(packet, fpsObservedAt=1.0), dict(packet, fps=True)):
        for split in (False, True):
            prior = {}
            if split:
                assert read_packets([packet], prior)['exactPublication'] == 'hwinfo-presented'
            before = prior.copy()
            try:
                read_packets([invalid] if split else [packet, invalid], prior)
            except ValueError as exc:
                assert 'conflicting FPS evidence' in str(exc)
            else:
                raise AssertionError('merged conflicting FPS types')
            assert prior == before
    assert read_packets([packet, dict(packet)], {})['samples'] == 1
    foreign_prior = {}
    for attempt in range(2):
        with ZipFile(io.BytesIO(), 'w') as log:
            rows = []
            for seq, (a, b) in enumerate([(True, True), (True, False), (False, True), (False, False),
                                          (1, True), (None, False), (False, 'true')], 1):
                selected = dict(presented=dict(atLeastOneFps=a), displayed=dict(atLeastOneFps=b))
                evidence = dict(presented='foreign-target', displayed='foreign-target', selectedRowsV1=selected)
                rows.append(dict(detail, producer=dict(healthy=seq != 2),
                                 snapshot=dict(snapshot, seq=seq, hwDown=seq == 3, fps=None), hwinfoFpsEvidence=evidence))
            log.writestr('monitor-detail.log', '\n'.join(map(json.dumps, rows+rows)))
            result = reader['fps_history'](log, writer_key, snapshot, foreign_prior)
            assert result['samples'] == 7 and result['exportBothRowsForeign'] == {'absent': 7}
            assert result['newHealthCounts'].get('healthyActiveForeignWithoutFps', 0) == (0 if attempt else 5)
            assert result['newActiveBothForeignFps'] == ({} if attempt else {'absent': 7})
            assert result['newForeignRowsAtLeastOneFps'] == ({} if attempt else
                dict(both=1, neither=1, presentedOnly=1, displayedOnly=1, unknown=3))
    assert [d['powerGeneration'] for d in (first, second)] == [47230111, 47230113]
    assert all(d['resumeTimerRemainingMs'] == 2954 for d in (first, second))
    wake_window, other_window = reports[2]['exportResumeWindows']
    assert [e['wallOffsetMs'] for e in wake_window['notifications']] == [-49, 4]
    assert not other_window['notifications'] and other_window['powerGeneration'] == 47230113
    assert reports[3]['exportResumeWindows'] == reports[2]['exportResumeWindows']
    assert expired['resumeTimerRemainingMs'] == 0 and expired['powerLifecycle'] == 'suspended'
    assert all('resumeTimerRemainingMs' not in d for d in (invalid, missing, cancelled))
    assert cancelled['dataPresentCancellation'] and not other['dataPresentCancellation']
    assert planned['retryAtTick'] == 45 and 'dataPresentCancellation' not in planned
    assert not reports[3]['newRecoveryDecisions']
    assert timeout['reason'] == 'unknown'
    with ZipFile(io.BytesIO(), 'w') as log:
        events = [dict(failure, code=2, detail='HWiNFO64.exe was not found'),
                  dict(failure, code=15, detail='Recovery scope invalidated'),
                  dict(failure, code=7, detail='Fresh HWiNFO shared memory was not confirmed within 30 seconds')]
        log.writestr('native-lifecycle.log', '\n'.join(map(json.dumps, events)))
        assert [e['reason'] for e in reader['recovery_failures'](log, (7, '123'))] == [
            'executable-not-found', 'scope-invalidated', 'shared-memory-timeout']
    with ZipFile(io.BytesIO(), 'w') as log:
        interrupted = dict(failure, code=15, detail='Recovery observation interrupted after producer launch; observation did not stop the producer')
        confirmed = dict(complete, detail='continuing-producer-confirmed')
        running = dict(failure, code=4, detail='HWiNFO64.exe is running; configuration/launch refused')
        events = [interrupted, running, dict(running, code=4.0, time='other'),
                  dict(running, detail='different', time='different'),
                  dict(running, detail=[], producerTimeout=True, time='invalid'), confirmed, dict(confirmed, code=False), dict(confirmed, dataReady=False)]
        log.writestr('native-lifecycle.log', '\n'.join(map(json.dumps, events)))
        failures, decisions = reader['recovery_history'](log, (7, '123'))
        assert [f['reason'] for f in failures] == [
            'observation-interrupted-after-launch', 'already-running-refusal', 'unknown', 'unknown', 'unknown']
        assert [v.get('reason') for v in decisions.values()] == ['continuing-producer-confirmed', None, None]
    common=dict(event='oem-hid-read-lifecycle',source='neptune-cloaked',pid=7,
                writerProcessCreation100ns='123',powerGeneration=3,time='2026-12-25T22:05:45.729',hidReadFlagsV1=1)
    cancel=dict(common,status='cancel-requested',sent=False,error=1168,readGeneration=111)
    drain=dict(common,status='drain-complete',success=True,error=0,lateBytesDiscarded=65,readGeneration=111)
    closed=dict(common,status='closed')
    def sequences(rows,owner=(7,'123'),older=(),*,raw=False,joins=None,aborts=None):
        found={}
        with ZipFile(io.BytesIO(),'w') as archive:
            for label,values in [('native-lifecycle.log.1',older),('native-lifecycle.log',rows)]:
                archive.writestr(label,'\n'.join(map(json.dumps,values)))
            reader['recovery_history'](archive,owner,deck_drains=found,sleep_joins=joins,deck_aborts=aborts)
        return found if raw else list(found.values())
    triplet=[cancel,drain,closed]
    assert sequences(triplet,older=triplet)==['exporter']
    sent=dict(cancel,sent=True,error=0)
    aborted=dict(drain,success=False,error=995,lateBytesDiscarded=0)
    joined={(7,'123',3):{},(7,'124',3):{}}
    assert not sequences([sent,aborted,closed],joins=joined)
    assert joined[(7,'123',3)]['neptuneAdjacentDrainObserved']=={'aborted995':True}
    assert not joined[(7,'124',3)]
    assert sequences(triplet,joins=joined)==['exporter']
    assert joined[(7,'123',3)]['neptuneAdjacentDrainObserved']=={'aborted995':True,'late65':True}
    for bad in ([sent,drain,closed],[cancel,aborted,closed],[sent,dict(aborted,success=0),closed],
                [sent,dict(aborted,lateBytesDiscarded=False),closed],[sent,aborted,dict(closed,powerGeneration=4)]):
        rejected={(7,'123',3):{}}
        assert not sequences(bad,joins=rejected) and not rejected[(7,'123',3)]
    marked=dict(closed,closedCancelGenerationV1=111)
    def close_view(values):
        coverage={}
        with ZipFile(io.BytesIO(),'w') as archive:
            archive.writestr('native-lifecycle.log','\n'.join(v if isinstance(v,str) else json.dumps(v) for v in values))
            reader['recovery_history'](archive,(7,'123'),deck_drains={},deck_aborts={},close_evidence=coverage)
        return coverage
    escaped=json.dumps(marked).replace('neptune-cloaked','neptune-\\u0063loaked')
    coverage=close_view([closed,cancel,drain,escaped,sent,aborted,closed,cancel,drain,
        dict(marked,closedCancelGenerationV1=112),dict(marked,closedCancelGenerationV1='private'),
        dict(closed,pid=8),dict(closed,pid=True),cancel,drain,dict(marked,powerGeneration=4),
        cancel,drain,marked,dict(closed,readGeneration=111)])
    assert coverage['exporter']['counts']=={'standalone':2,'late65-matched':2,'aborted995-unmarked':1,
        'late65-mismatch':1,'invalid':2},coverage
    assert coverage['otherWriter']['counts']=={'standalone':1}
    assert coverage['unresolved']['counts']=={'invalid':1}
    witness=coverage['exporter']['first']['late65-matched']
    assert witness['line']==4 and witness['member']=='native-lifecycle.log'
    def check_close_bytes():
        # U+2028 and NEL are valid JSON string content, not record boundaries.
        rows=[dict(note='unrelated\u2028row'),dict(cancel,note='hidden\x85text'),drain,marked]
        encoded=[json.dumps(r,ensure_ascii=False).encode() for r in rows]
        for ending in (b'\n',b''):
            raw=b'\xef\xbb\xbf'+b'\r\n'.join(encoded)+ending
            out={}
            with ZipFile(io.BytesIO(),'w') as z:
                z.writestr('native-lifecycle.log',raw)
                reader['recovery_history'](z,(7,'123'),close_evidence=out)
            assert out['exporter']['counts']=={'late65-matched':1},out
            loc=out['exporter']['first']['late65-matched']
            assert loc['lfTerminated']==bool(ending)
            for number,pos in enumerate([loc['cancel'],loc['drain'],loc],2):
                assert pos['line']==number
                piece=raw[pos['byteOffset']:pos['byteOffset']+pos['byteLength']]
                assert piece==encoded[number-1]+(ending if number==4 else b'\r\n')
                assert hashlib.sha256(piece).hexdigest()==pos['rawLineSha256']
            assert 'hidden' not in json.dumps(out)
        fused='\u2028'.join(map(json.dumps,[cancel,drain,marked]))
        assert not close_view([fused])
    check_close_bytes()
    def check_interrupted():
        for start,end,kind in [(sent,aborted,'aborted995'),(cancel,drain,'late65')]:
            for n in (1,2):
                rows=[start,end][:n]
                prefix=('sent-cancel-' if start is sent else 'notFound1168-cancel-') if n==1 else kind+'-drain-'
                for after,reason in [([], 'memberEnd'),([dict(note='private')],'interrupted'),
                        ([dict(end,readGeneration=112) if n==1 else dict(marked,closedCancelGenerationV1=112)],'incompatible')]:
                    view=close_view(rows+after)
                    evidence=view['exporter']['incompletePrefixesV1']
                    key=prefix+reason
                    assert evidence['counts']=={key:1},evidence
                    first=evidence['first'][key]
                    assert first['cancel']['line']==1 and ('drain' in first)==(n==2)
                    if n==2:
                        assert first['drain']['line']==2
                    assert ('next' in first)==bool(after)
                    if after:
                        assert first['next']['line']==n+1
                    assert 'private' not in json.dumps(evidence)
            assert 'incompletePrefixesV1' not in close_view([start,end,marked])['exporter']
        view=close_view([cancel,cancel,cancel,drain,closed,dict(sent,pid=8)])
        assert view['exporter']['incompletePrefixesV1']['counts']=={'notFound1168-cancel-incompatible':2}
        assert view['exporter']['counts']=={'late65-unmarked':1}
        assert view['otherWriter']['incompletePrefixesV1']['counts']=={'sent-cancel-memberEnd':1}
        out,seq={},{}
        with ZipFile(io.BytesIO(),'w') as z:
            z.writestr('native-lifecycle.log.1','\n'.join(map(json.dumps,[cancel,drain])))
            z.writestr('native-lifecycle.log',json.dumps(marked))
            reader['recovery_history'](z,(7,'123'),deck_drains=seq,close_evidence=out)
        assert not seq and out['exporter']['counts']=={'standalone':1}
        sample=out['exporter']['incompletePrefixesV1']['first']['late65-drain-memberEnd']
        assert sample['drain']['member']=='native-lifecycle.log.1' and not sample['drain']['lfTerminated']
    check_interrupted()
    notice=dict(common,status='retained',reason='cancel-drain-notice',readGeneration=111)
    for start,label in [(sent,'sent'),(cancel,'notFound1168')]:
        for end,terminal in [(aborted,'aborted995'),(drain,'late65')]:
            for reason in ('cancel-drain-notice','completion-observation-failed'):
                rows=[start,dict(notice,reason=reason),end,marked]
                name=label+'-'+reason+'-'+terminal
                result=close_view(rows*2)['exporter']
                evidence=result['retainedTerminalV1']
                assert evidence['counts']=={name:2} and result['counts']=={'standalone':2}
                refs=evidence['first'][name]
                for i,stage in enumerate(('cancel','retained','drain','closed')):
                    assert refs[stage]['line']==i+1
                    assert refs[stage]['rawLineSha256']==hashlib.sha256((json.dumps(rows[i])+'\n').encode()).hexdigest()
                joins={(7,'123',3):{}}
                aborts={}
                assert not sequences(rows,joins=joins,aborts=aborts) and not aborts and not joins[(7,'123',3)]
    for pos,mut in [(1,dict(readGeneration=112)),(2,dict(pid=8)),(2,dict(powerGeneration=4)),
                    (2,dict(readGeneration=112)),(3,dict(writerProcessCreation100ns='124')),
                    (3,dict(closedCancelGenerationV1=112)),(3,dict(closedCancelGenerationV1=True))]:
        rows=[sent,notice,drain,marked]
        rows[pos]=dict(rows[pos],**mut)
        assert 'retainedTerminalV1' not in close_view(rows)['exporter']
    for rows in ([sent,notice,drain,closed],[sent,notice,notice,drain,marked],
                 [sent,notice,{},drain,marked],[sent,notice,drain,{},marked]):
        assert 'retainedTerminalV1' not in close_view(rows)['exporter']
    history=[dict(r,pid=8) for r in (sent,notice,drain,marked)]
    assert close_view(history)['otherWriter']['retainedTerminalV1']['counts']=={'sent-cancel-drain-notice-late65':1}
    for start,end,outcome in [(sent,aborted,'sent'),(cancel,drain,'notFound1168')]:
        for reason in ('cancel-drain-notice','completion-observation-failed'):
            record=dict(notice,reason=reason)
            view=close_view([start,record,end,marked])['exporter']
            key=outcome+'-cancel-'+reason
            assert view['counts']=={'standalone':1}
            assert view['incompletePrefixesV1']['counts']=={key:1},view
            assert view['incompletePrefixesV1']['first'][key]['next']['line']==2
            assert not sequences([start,record,end,marked])
        for mutation in [dict(readGeneration=112),dict(powerGeneration=4),dict(pid=8),dict(readGeneration=True),
                      dict(reason='private'),dict(hidReadFlagsV1=True),dict(error=0),dict(sent=False),
                      dict(success=True),dict(closedCancelGenerationV1=111),dict(lateBytesDiscarded=0)]:
            out=close_view([start,dict(notice,**mutation)])['exporter']['incompletePrefixesV1']
            assert out['counts']=={outcome+'-cancel-interrupted':1} and 'private' not in json.dumps(out)
        legacy={k:v for k,v in notice.items() if k!='readGeneration'}
        assert close_view([start,legacy])['exporter']['incompletePrefixesV1']['counts']=={outcome+'-cancel-interrupted':1}
    def check_retained_replay():
        def packed(rows,base=good):
            result=io.BytesIO()
            with ZipFile(base) as src, ZipFile(result,'w') as dst:
                for member in src.namelist():
                    data=src.read(member)
                    if member=='native-lifecycle.log':
                        data=b'\n'.join(json.dumps(r).encode() for r in rows)
                    dst.writestr(member,data)
            return result
        seq=[sent,notice,drain,marked]
        label='sent-cancel-drain-notice-late65'
        refused,one,two,three=reader['replay']([packed(seq,conflict),packed(seq*2),
            packed([{}]+seq+[sent,notice,aborted,marked]),packed([sent,dict(notice,time='later'),drain,marked])])
        field='deckRetainedTerminalReplayV1'
        assert refused.get('rejected') and field not in refused
        assert one[field]['firstObserved']=={'exporter':1} and not one[field]['previouslyObserved']
        assert one['exportDeckCloseEvidenceV1']['byWriter']['exporter']['retainedTerminalV1']['counts']=={label:2}
        assert two[field]['bySequence'][label]=={'previouslyObserved':{'exporter':1}}
        assert two[field]['firstObserved']=={'exporter':1}
        assert three[field]['firstObserved']=={'exporter':1} and not three[field]['previouslyObserved']
        assert field not in reports[2]
        assert not one['deckCancel1168Drain65Replay']['firstObserved']
        assert not two['deckCancelSentDrain995Replay']['firstObserved']
        many=[dict(r,pid=8,time=str(i)) for i in range(260) for r in seq]
        full,=reader['replay']([packed(seq+many)])
        assert full[field]['exportTruncated'] and full[field]['firstObserved']=={'exporter':1,'otherWriter':255}
        history=set()
        for owner,expected in [((7,'123'),'firstObserved'),((8,'123'),'previouslyObserved')]:
            evidence={}
            with ZipFile(packed(seq)) as archive:
                reader['recovery_history'](archive,owner,deck_retained=evidence)
            result=reader['deck_drain_overlap'](evidence,history)
            assert result[expected]=={'exporter' if owner[0]==7 else 'otherWriter':1}
    check_retained_replay()
    assert 'private' not in json.dumps(coverage)
    assert close_view([sent,aborted,marked])['exporter']['counts']=={'aborted995-matched':1}
    assert not close_view([dict(closed,source='other')])
    for extra in [dict(success=True),dict(lateBytesDiscarded=65),dict(sent=True),dict(error=0)]:
        assert close_view([cancel,drain,dict(marked,**extra)])['exporter']['counts']=={'invalid':1}
    for wrong in [dict(drain,sent=True),dict(cancel,success=False),dict(cancel,lateBytesDiscarded=0)]:
        pair=[cancel,wrong] if wrong['status']=='drain-complete' else [wrong,drain]
        assert close_view(pair+[marked])['exporter']['counts']=={'standalone':1}
    full=dict(drain,readPending=True,resourceTerminal=True)
    del full['hidReadFlagsV1']
    assert not sequences([cancel,full,marked])

    matched={(7,'123',3):{}}
    assert sequences([cancel,drain,marked],joins=matched)==['exporter']
    assert matched[(7,'123',3)]['neptuneDrainCloseGenerationV1']=={'late65':True}
    marked_aborts={}
    assert not sequences([sent,aborted,marked],aborts=marked_aborts,joins=matched)
    assert list(marked_aborts.values())==['exporter']
    assert matched[(7,'123',3)]['neptuneDrainCloseGenerationV1']['aborted995']
    assert 'neptuneDrainCloseGenerationV1' not in joined[(7,'123',3)]
    for invalid_gen in (112,0,True,111.0,None,2**64,'private'):
        bad_close=dict(closed,closedCancelGenerationV1=invalid_gen)
        bad_join={(7,'123',3):{}}
        bad_abort={}
        assert not sequences([cancel,drain,bad_close,sent,aborted,bad_close],joins=bad_join,aborts=bad_abort)
        assert not bad_abort and not bad_join[(7,'123',3)]
    assert not sequences([dict(cancel,closedCancelGenerationV1=111),drain,closed])
    aborts={}
    aborted_triplet=[sent,aborted,closed]
    assert sequences(triplet+aborted_triplet,older=aborted_triplet,aborts=aborts)==['exporter']
    assert list(aborts.values())==['exporter']
    tracked=set()
    assert reader['deck_drain_overlap'](aborts,tracked)['firstObserved']=={'exporter':1}
    other={}
    assert not sequences(aborted_triplet,(7,'124'),aborts=other)
    assert reader['deck_drain_overlap'](other,tracked)['previouslyObserved']=={'otherWriter':1}
    for bad in ([sent,{},aborted,closed],[sent,dict(aborted,readGeneration=112),closed],
                [cancel,aborted,closed],[sent,aborted,dict(closed,powerGeneration=4)]):
        invalid={}
        assert not sequences(bad,aborts=invalid) and not invalid
    split={}
    assert not sequences([closed],older=[sent,aborted],aborts=split) and not split
    flood=[r for i in range(1,259) for r in (dict(sent,readGeneration=i),dict(aborted,readGeneration=i),closed)]
    bounded={}
    assert sequences(flood+triplet,aborts=bounded)==['exporter']
    assert reader['Counter'](bounded.values())=={'exporter':256,'overflow':1}
    assert [key[3] for key in bounded if key is not None]==list(range(258,2,-1))
    drain_overlap=reader['deck_drain_overlap']
    known_drains=set()
    sequence_id=(7,'123',3,111,'a','b','c')
    assert drain_overlap({sequence_id:'exporter'},known_drains)['firstObserved']=={'exporter':1}
    repeated=drain_overlap({sequence_id:'otherWriter'},known_drains)
    assert not repeated['firstObserved'] and repeated['previouslyObserved']=={'otherWriter':1}
    for pos in range(len(sequence_id)):
        changed_id=(*sequence_id[:pos],999,*sequence_id[pos+1:])
        assert drain_overlap({changed_id:'otherWriter'},known_drains)['firstObserved']=={'otherWriter':1}
    filled=drain_overlap({(i,):'otherWriter' for i in range(1025)},known_drains)
    assert len(known_drains)==1024 and filled['untracked']=={'otherWriter':9}
    assert all(type(d) is bytes and len(d)==32 for d in known_drains)
    overflow=drain_overlap({None:'overflow',sequence_id:'exporter',(1025,):'otherWriter'},known_drains)
    assert overflow['exportTruncated'] and overflow['previouslyObserved']=={'exporter':1}
    assert overflow['untracked']=={'otherWriter':1} and not overflow['firstObserved']
    assert sequences(triplet,(7,'124'))==['otherWriter']
    legacy=[dict(cancel,readPending=True,resourceTerminal=False),dict(drain,resourceTerminal=True),
            dict(closed,readPending=False,resourceTerminal=True)]
    for item in legacy:del item['hidReadFlagsV1']
    assert sequences(legacy)==['exporter']
    many=[r for i in range(1,259) for r in (dict(cancel,readGeneration=i),dict(drain,readGeneration=i),closed)]
    assert reader['Counter'](sequences(many))=={'exporter':256,'overflow':1}
    old_rows=[dict(r,pid=8,writerProcessCreation100ns='122') for r in many]
    for rows,older in ((triplet,old_rows),(old_rows,triplet)):
        retained=sequences(rows,older=older,raw=True)
        keys=[key for key in retained if key is not None]
        assert len(keys)==256 and retained[None]=='overflow'
        assert keys[0][:4]==(7,'123',3,111)
        assert [key[3] for key in keys[1:]]==list(range(258,3,-1))
        budget={i.to_bytes(32,'big') for i in range(1023)}
        replayed=drain_overlap(retained,budget)
        assert replayed['firstObserved']=={'exporter':1} and replayed['untracked']=={'otherWriter':255}
    # Newer records can have smaller reader generations. Never sort by counter.
    reverse=[r for i in range(258,0,-1) for r in (dict(cancel,readGeneration=i),dict(drain,readGeneration=i),closed)]
    assert [k[3] for k in sequences(reverse,raw=True) if k is not None]==list(range(1,257))
    assert not sequences([closed],older=[cancel,drain])
    assert not sequences([cancel,{},drain,closed])
    for diff in (dict(readGeneration=112),dict(powerGeneration=4),dict(writerProcessCreation100ns='124'),
                 dict(success=1),dict(error=False),dict(lateBytesDiscarded=64),dict(resourceTerminal=False)):
        assert not sequences([cancel,dict(drain,**diff),closed])
    assert timeout['code'] == 7 and timeout['timeout']['missingMappingAttempts'] == 30
    sdk, = reports[2]['newSdkWitnesses']
    assert sdk['nonzeroControls'] and sdk['game'] is None and sdk['driver'] is None
    assert not reports[3]['newSdkWitnesses']
    inventory=reports[2]['hostSignalInventoryV1']
    assert inventory['state']=='windowsListed'
    assert sum(m['windows'] for m in inventory['members'].values())==3
    host = reports[2]['hostWindows']
    assert host['newWindows'] == host['attempts'] == 2
    assert host['exportRanges'] == [dict(persona='elite', firstOrdinal=1, lastOrdinal=2)]
    assert host['neutralCalls'] == host['nonzeroButtonOrTriggerWindows'] == 1
    assert reports[3]['hostWindows']['attempts'] == 0
    assert reports[2]['hostWindowRows'] == dict(new=2, duplicateInExport=1)
    assert reports[3]['hostWindowRows'] == dict(seenEarlier=2, duplicateInExport=1)
    for raw, reason in ((b'', 'empty archive'), (bytes(389120), 'all-zero archive'),
                        (bytes(389119)+b'x', None), (good.getvalue()[:-22], None)):
        invalid = io.BytesIO(raw)
        failed, recovered = replay([invalid, good])
        assert failed['error'] == 'BadZipFile' and failed.get('reason') == reason
        assert not invalid.closed and not good.closed and not recovered.get('rejected')
    # A rejected required member must not end the batch or affect later history.
    bad_method=bytearray(good.getvalue())
    with ZipFile(io.BytesIO(bad_method)) as archive:
        offset=archive.start_dir
        for entry in archive.infolist():
            if entry.filename=='YeManCC-export-manifest.txt':
                bad_method[offset+10:offset+12]=(14).to_bytes(2,'little')
                break
            offset+=46+len(entry.filename.encode())+len(entry.extra)+len(entry.comment)
    denied,following=replay([io.BytesIO(bad_method),good])
    assert denied['reason']=='unsupported log compression' and not following.get('rejected')
    # Metadata limits apply before a member is read, not to the log payload.
    opener=reader['open_export']
    for count, width, reason in [(4096,0,None),(4097,0,'export member count limit'),
                                 (10,55000,'export directory read limit')]:
        source=io.BytesIO()
        with ZipFile(source,'w') as archive:
            for n in range(count):
                archive.writestr(str(n)+'x'*width,b'')
            archive.comment=b'c'*65535
        try:
            with opener(source) as archive:
                assert reason is None and len(archive.infolist())==count
        except reader['BadZipFile'] as error:
            assert reason and error.container_reason==reason
        assert not source.closed
    payload=io.BytesIO()
    with ZipFile(payload,'w') as archive:
        archive.writestr('large.log',bytes(1024**2))
    with opener(payload) as archive:
        assert len(reader['member'](archive,'large.log'))==1024**2
    probe=reader['ExportDirectoryReader'](payload)
    probe.seek(0)
    for size in (-1,512*1024+1):
        try:
            probe.read(size)
        except reader['BadZipFile'] as error:
            assert error.container_reason=='export directory read limit' and probe.tell()==0
        else:
            raise AssertionError('unbounded directory read')
    assert len(probe.read(512*1024))==len(probe.read(512*1024))==512*1024
    assert probe.remaining==0
    try:
        probe.read(1)
    except reader['BadZipFile'] as error:
        assert error.container_reason=='export directory read limit'
    else:
        raise AssertionError('aggregate directory read budget exceeded')
    denied,following=replay([source,good])
    assert denied['rejected'] and denied['reason']=='export directory read limit'
    assert not following.get('rejected') and not source.closed and not good.closed
    # Disk batches can retire entire Host histories. Streams retain full evidence.
    files = {Path('good'): good.getvalue(), Path('partial'): partial.getvalue(),
             Path('incomplete'): monitor.getvalue()}
    with patch.dict(replay.__globals__, open_export=open_input):
        pair = [Path('good'), Path('partial')]
        reference = list(replay(iter(pair)))
        # Even a missing payload after the cutoff cannot erase eligible
        # Host identities during disk preflight. Compare against stream replay.
        late=io.BytesIO()
        with ZipFile(good) as src, ZipFile(late,'w') as dst:
            for name in src.namelist():
                data=src.read(name)
                if name=='virtual-adaptation-session.jsonl':
                    prefix=b'\xef\xbb\xbf'+data.replace(b'\n',b'\r\n')+b'\r\n'
                    extra=json.dumps(dict(category='virtual-sdk-first-witness',capturedTickMs=31,
                        note='a\u2028b\x85c'),ensure_ascii=False).encode()+b'\r\n'
                    data=prefix+extra+b'{"category":"virtual-sdk-first-witness"}'
                dst.writestr(name,data)
        files[Path('late')]=late.getvalue()
        cases=[Path('late'),pair[0]]
        batch_rows=list(replay(cases))
        assert batch_rows==list(replay(iter(cases)))
        assert not batch_rows[0].get('rejected') and batch_rows[0]['hostWindows']['newWindows']==2
        assert batch_rows[1]['hostWindowRows']['seenEarlier']==2
        cut=batch_rows[0]['sdkCaptureWindowV1']
        assert cut['rows']=={'beforeStart':1,'afterStart':1,'unreportedTick':1}
        ref=cut['firstByPeriodV1']['afterStart']
        assert ref['byteOffset']==len(prefix) and ref['byteLength']==len(extra)
        assert ref['rawLineSha256']==hashlib.sha256(extra).hexdigest()
        # A coverage-only response does not need a Host ID for preflight.
        # Repeated cumulative counters describe rows, never additive losses.
        coverage_zip=io.BytesIO()
        with ZipFile(good) as src, ZipFile(coverage_zip,'w') as dst:
            for name in src.namelist():
                data=src.read(name)
                if name=='virtual-adaptation-session.jsonl':
                    entries=list(map(json.loads,data.splitlines()))
                    original=next(r for r in entries if r.get('category')=='virtual-sdk-first-witness')
                    empty=json.loads(json.dumps(original))
                    ack=empty['firstSample']['nativeReceiptJson']
                    del ack['hostInstanceId']
                    ack['sdkFirstWitnesses']=[]
                    ack['sdkFirstWitnessCoverage']=dict(emittedSamples=0,remainingSamples=0,dropped=5,
                        emissionFailures=2,attemptAndReturnedSeparate=True,
                        scope='response-emission-only;not-durable-native-receipt')
                    entries.extend([empty,empty,dict(empty,capturedTickMs=31)])
                    data=b'\r\n'.join(json.dumps(r).encode() for r in entries)
                    expected_line=len(entries)-2
                    expected_raw=data.splitlines(keepends=True)[expected_line-1]
                dst.writestr(name,data)
        files[Path('coverage')]=coverage_zip.getvalue()
        cases=[Path('coverage'),pair[0]]
        combined=list(replay(cases))
        assert combined==list(replay(iter(cases)))
        assert combined[0]['hostWindows']['newWindows']==2 and len(combined[0]['newSdkWitnesses'])==1
        summary=combined[0]['sdkCaptureWindowV1']['emissionV1']
        assert summary['rows']=={'coverageOnly':2,'legacySample':1}
        assert summary['positiveRows']=={'dropped':2,'emissionFailures':2}
        ref=summary['firstPositive']['dropped']
        assert ref['reported']==5 and ref['line']==expected_line
        assert ref['rawLineSha256']==hashlib.sha256(expected_raw).hexdigest()
        # Supply one synthetic argument to exercise scheduling without launching the SDK.
        original_receipts = replay.__globals__['sdk_receipts']
        calls = []
        def packet_receipts(frame, packets):
            for identity, evidence in original_receipts(frame):
                packets[identity] = bytes(27)
                yield identity, evidence
        def reject_monitor(*args, **kwargs):
            raise ValueError('injected monitor rejection')
        # Resource refusals are batch-wide, unlike a damaged export.
        import errno
        for failure,reason in [(RuntimeError('FIXTURE_STORAGE_FREE_SPACE'),'FIXTURE_STORAGE_FREE_SPACE'),
                               (RuntimeError('FIXTURE_STORAGE_PENDING_SCRATCH: private'),'FIXTURE_STORAGE_PENDING_SCRATCH'),
                               (OSError(errno.ENOSPC,'no space'),'FIXTURE_STORAGE_FREE_SPACE')]:
            attempts=[]
            def deny_sdk(packets):
                attempts.append(len(packets))
                raise failure
            with patch.dict(replay.__globals__,sdk_receipts=packet_receipts,replay_recorded_arguments=deny_sdk):
                refused=list(replay([pair[0]]*3,sdk_replay=True))
            assert len(refused)==len(attempts)==1 and refused[0]['rejected']
            assert refused[0]['batchStopped'] and refused[0]['reason']==reason
        def probe_sdk(packets):
            calls.append(len(packets))
            if len(calls)==1:
                raise ValueError('injected SDK failure')
            return dict(reports=len(packets))
        with patch.dict(replay.__globals__, sdk_receipts=packet_receipts, replay_recorded_arguments=probe_sdk):
            trial = replay([pair[0]]*4, sdk_replay=True)
            with patch.dict(replay.__globals__, monitor_copy_evidence=reject_monitor):
                assert next(trial)['rejected'] and not calls
            assert next(trial)['rejected'] and calls==[1]
            accepted, repeated_sdk = trial
            assert calls==[1,1] and accepted['sdkPrivateReplay']['reports']==1
            assert accepted['fpsHistory']['newStates']==reference[0]['fpsHistory']['newStates']
            assert accepted['hostWindowRows']==reference[0]['hostWindowRows']
            assert not repeated_sdk['fpsHistory']['newStates'] and 'sdkPrivateReplay' not in repeated_sdk
        assert not reference[0].get('rejected') and reference[1]['hostWindowRows']['seenEarlier'] == 2
        batch = replay(pair)
        assert next(batch) == reference[0]
        assert len(batch.gi_frame.f_locals['host_history']) == 2
        assert next(batch) == reference[1]
        assert not batch.gi_frame.f_locals['host_history']
        batch.close()
        damaged = io.BytesIO()
        with ZipFile(good) as src, ZipFile(damaged, 'w') as dst:
            for name in src.namelist():
                data = src.read(name)
                if name == 'virtual-adaptation-session.jsonl':
                    data += b'\n{'
                dst.writestr(name, data)
        files[Path('damaged')] = damaged.getvalue()
        batch = replay([pair[0], Path('damaged'), pair[1]])
        assert next(batch) == reference[0]
        assert next(batch)['error'] == 'JSONDecodeError'
        assert len(batch.gi_frame.f_locals['host_history']) == 2
        assert next(batch) == reference[1]
        assert not batch.gi_frame.f_locals['host_history']
        batch.close()
        fallback = [pair[0], Path('incomplete'), pair[1]]
        assert list(replay(fallback)) == list(replay(iter(fallback)))
        with patch.dict(replay.__globals__, session_hosts=lambda archive,end:set()):
            assert all(row.get('rejected') for row in replay(pair))
    history = {('host-window', ('run','host'), 1, 1): 1,
               ('pad-cost','run','host',1): 1, ('pad-cost','run','other',1): 2}
    reader['retire_host_history'](history, {'host'})
    assert history == {('pad-cost','run','other',1): 2}
    mouse = reader['mouse_context_summary']
    absent = dict(desktopIsolationTrialSupported=True, backend='ymcc', desktopInputPending=True,
                  desktopIsolationRequestInput=None, desktopMouseNoRequestStageV1='request-context-changed')
    classify = reader['no_request_stage']
    assert classify(absent) == 'request-context-changed'
    assert classify(dict(absent, desktopIsolationRequestInput=0)) is None
    assert classify(dict(absent, desktopIsolationRefreshTick=3)) == 'UNQUALIFIED'
    assert classify(dict(absent, desktopMouseNoRequestStageV1='invalid')) == 'UNQUALIFIED'
    del absent['desktopMouseNoRequestStageV1']
    assert classify(absent) == 'NOT_RECORDED'
    low = dict(fps1Source='hwinfo-displayed-1percent-low', fps1ObservedAt=100,
               fps1=0, fps1ValidUntil=150, pid=4, processCreated='123')
    parsed = reader['fps_packet'](json.dumps(low), 'fps1')
    for tick, expected in [(99,'future'), (100,low['fps1Source']), (149,low['fps1Source']), (150,'expired'), (151,'expired')]:
        assert reader['fps_publication'](parsed, tick, low=True) == expected
    assert reader['fps_publication'](reader['fps_packet'](dict(low, fps1=-1), 'fps1'), 115, True) == 'invalid'
    assert reader['fps_publication'](None, 100) == 'absent'
    for is_low, source in ((False, 'hwinfo-presented'), (True, 'hwinfo-displayed-1percent-low')):
        for value, deadline, expected in ((1_000_000, 150, source), (1_000_000.1, 150, 'invalid'),
                                          (60, 100, 'invalid'), (60, 110, 'expired')):
            assert reader['fps_publication']((source, 100, value, deadline, 4, '123'), 110, is_low) == expected
    for lane, label in enumerate(('presented', 'displayed')):
        source = 'hwinfo-lossless-' + label
        packet = (source, 100, 111.4, 150, 4, '123')
        assert reader['fps_publication'](packet, 115) == source
        assert reader['fps_publication'](packet, 150) == 'expired'
        assert reader['fps_lane'](source) == lane
        assert reader['fps_lane'](source + '-1percent-low', True) is None
        assert reader['fps_lane']('hwinfo-' + label + '-1percent-low', True) == lane
        pair = ['foreign-target', 'foreign-target']
        pair[lane] = 'usable-row'
        row = (tuple(pair), True, True, False, True, 110, packet)
        foreign = (('foreign-target', 'foreign-target'), True, True, False, True, 120, packet)
        lane_samples = {(1, 1): row, (1, 2): foreign}
        assert reader['foreign_fps'](lane_samples) == dict(matchesEarlierUsable=1)
        for index, invalid in ((1, 0), (3, 99), (3, 2**64), (4, 2**32), (5, '0123'), (5, str(2**64))):
            bad = packet[:index] + (invalid,) + packet[index+1:]
            assert reader['fps_publication'](bad, 120) == 'invalid'
            repeated = {key: state[:-1]+(bad,) for key, state in lane_samples.items()}
            assert reader['foreign_fps'](repeated) == dict(unknown=1)
        lane_samples[1, 1] = (tuple(reversed(pair)),) + row[1:]
        assert reader['foreign_fps'](lane_samples) == dict(unmatched=1)
    poll_changes = reader['poll_publication_transitions']
    history = {(1, 1, 12, i): (('usable-row', 'usable-row'), True, True, False, True, i*1000, None, None, 6)
               for i in (7, 8, 9)}
    published = (('usable-row', 'usable-row'), True, True, False, True, 10000,
                 ('hwinfo-presented', 10000, 60, 16000, 4, '123'), None, 10)
    history[1, 1, 12, 10] = published
    stale = (published[0], True, False, True, True, 9000, None, None, 3)
    recovered = reader['readable_recovery']
    pair = {(1,1,12,9): stale, (1,1,12,10): published}
    assert recovered(pair)[0]['publication'] == 'hwinfo-presented'
    for key in [(1,1,13,10), (1,1,12,11), (1,2,12,10)]:
        assert not recovered({(1,1,12,9): stale, key: published})
    assert not recovered({(1,1,12,9): stale[:-1]+(10,), (1,1,12,10): published})
    edges = reader['generation_health_edges']
    assert not edges(pair)
    before = (1,1,14,96)
    after = (1,1,17,97)
    foreign = (('foreign-target','foreign-target'), True, True, False, True, 10258, None, None, 105)
    def check_generation_gaps():
        gaps = reader['generation_fps_gaps']
        blank = published[:5] + (11000, None, None, 11)
        back = published[:5] + (13000, ('hwinfo-presented', 13000, 60, 16000, 4, '123'), None, 13)
        window = {before:published, after:blank, (1,1,17,98):blank[:5]+(12000,)+blank[6:]}
        # An ambiguous sequence slot must not bridge generations, even if
        # both candidates have an otherwise valid clock and healthy readings.
        ambiguous = {**window, (1,1,18,97):blank}
        shared = reader['generation_index'](ambiguous)
        assert shared[0][1,1,97] is None
        assert not gaps(ambiguous, index=shared) and not edges(ambiguous, index=shared)
        resumed, = gaps({**window, (1,1,17,99):back})
        assert resumed['observedToPublicationMs']==2000 and resumed['missingSamples']==2
        assert resumed['nextObservation']=='hwinfo-presented'
        merge = reader['writer_generation_gaps']
        writer = (123, '134422233414939327')
        def counters(report):
            return tuple(report['writerGenerationFps'+name] for name in
                         ('GapCount','GapDelta','MissingSampleDelta','RecoveredDelta'))
        previous, prior, counted = {}, {}, set()
        def export(portion, expected):
            prior.update({writer+k: v for k,v in portion.items()})
            report = dict(samples=len(portion), exportGenerationFpsGaps=gaps(portion))
            merged = merge(report, writer, prior, previous)
            reader['count_generation_gaps'](report, counted, merged)
            assert report['newGenerationFpsGapStarts']==expected
            return report
        export({before:published},0)
        start = export({after:blank},1)
        assert not start['exportGenerationFpsGaps']
        assert counters(start)==(1,1,1,0)
        assert start['writerGenerationFpsGapUpdates'][0]['missingSamples']==1
        end = {(1,1,17,99):back}
        assert not export(end,0)['writerGenerationFpsGapUpdates']
        prior[(123,'134422233414939328',1,1,17,98)] = back
        assert not export(end,0)['writerGenerationFpsGapUpdates']
        filled = export({(1,1,17,98):window[1,1,17,98]},0)
        assert filled['writerGenerationFpsGapUpdates']==[resumed]
        assert counters(filled)==(1,0,1,1)
        repeat = dict(newStates={})
        assert not merge(repeat, writer, prior, previous)
        assert counters(repeat)==(1,0,0,0)
        assert not repeat['writerGenerationFpsGapUpdates'] and not repeat['writerGenerationFpsGapWithdrawals']
        assert list(previous.values())==[resumed]
        assert not export(window,0)['writerGenerationFpsGapUpdates']
        ambiguous = export({(1,1,16,97):blank},0)
        assert ambiguous['writerGenerationFpsGapWithdrawals']==[resumed]
        assert counters(ambiguous)==(0,-1,-2,-1)
        assert not export(window,0)['writerGenerationFpsGapWithdrawals']
        assert counters(export(end,0))==(0,0,0,0)
        # A duplicate end sequence invalidates the recovery, not the start.
        previous.clear()
        prior.clear()
        counted.clear()
        assert counters(export({**window,**end},1))==(1,1,2,1)
        assert counters(export({(1,1,18,99):back},0))==(1,0,0,-1)
        starts = set()
        for observations, expected in [(window,1),({**window,(1,1,17,99):back},0),(window,0)]:
            history = dict(exportGenerationFpsGaps=gaps(observations))
            reader['count_generation_gaps'](history, starts)
            assert history['newGenerationFpsGapStarts']==expected
        reader['count_generation_gaps'](history, set())
        assert history['newGenerationFpsGapStarts']==1
        for wrong in [(2,1,17,99),(1,2,17,99),(1,1,18,99),(1,1,17,100)]:
            assert gaps({**window,wrong:back})[0]['observedToPublicationMs'] is None
        for duplicate in [(1,1,15,96),(1,1,16,97)]:
            assert not gaps({**window,duplicate:blank})
        for index, value, reason in [(5,12000,'invalid-clock'),(5,True,'invalid-clock'),
                                     (2,False,'health-or-demand-change'),(1,False,'health-or-demand-change')]:
            end = back[:index]+(value,)+back[index+1:]
            truncated, = gaps({**window,(1,1,17,99):end})
            assert truncated['nextObservation']==reason and truncated['observedToPublicationMs'] is None
    check_generation_gaps()
    cross = {after:foreign, before:stale}
    edge, = edges(cross)
    assert edge['observedGapMs']==1258 and edge['pollAdvanceSeconds']==102
    assert edge['bothRowsForeign'] and edge['publication']=='absent' and not recovered(cross)
    for wrong in [(2,1,17,97),(1,2,17,97),(1,1,13,97),(1,1,17,98)]:
        assert not edges({before:stale,wrong:foreign})
    for duplicate in [(1,1,15,96),(1,1,16,97)]:
        assert not edges({**cross,duplicate:foreign})
    for index, value in [(5,9000),(8,3),(8,True),(4,False)]:
        damaged = foreign[:index]+(value,)+foreign[index+1:]
        assert not edges({before:stale,after:damaged})
    def check_resume_samples():
        from datetime import datetime, timedelta
        start = datetime(2026,12,20,14,58,2)
        wake = dict(firstWaitAt=start.isoformat(), remainingAtFirstWaitMs=3000)
        observe = reader['resume_monitor_samples']
        for delta, expected in [(2999,True),(3000,False),(3001,False)]:
            window = wake.copy()
            observe([window], [(start,before),(start+timedelta(milliseconds=delta),after)], cross)
            evidence = window['monitorByWallTime']
            assert evidence['firstDownMs']==0 and ('firstHealthy' in evidence)==expected
            assert 'firstFpsMs' not in evidence
        window = wake.copy()
        observe([window], [(start,before),(start,after)], cross)
        assert window['monitorByWallTime']==dict(samples=2,ambiguousTimes=2)
        window = wake.copy()
        second = dict(wake,firstWaitAt=(start+timedelta(seconds=1)).isoformat())
        observe([second,window],[(start,before),(start+timedelta(seconds=1),after)],{before:stale,after:published})
        assert 'firstFpsMs' not in window['monitorByWallTime']
        assert second['monitorByWallTime']['firstFpsMs']==0
        duplicates = [wake.copy(),wake.copy()]
        observe(duplicates,[(start,after)],cross)
        assert all('monitorByWallTime' not in w for w in duplicates)
    check_resume_samples()
    transition, = poll_changes(history)
    assert transition['emptySamples'] == 3 and transition['observedElapsedMs'] == 3000
    assert transition['pollAdvanceSeconds'] == 4
    for stamp in (0, 5999, 2**64):
        end_key = (1, 1, 12, 9)
        last_empty = history[end_key]
        assert not poll_changes({**history, end_key: last_empty[:5]+(stamp,)+last_empty[6:]})
    del history[1, 1, 12, 9]
    assert not poll_changes(history)
    history[1, 1, 13, 9] = history[1, 1, 12, 8]
    assert not poll_changes(history)
    timeline = reader['isolation_timeline']
    entered = dict(time='2026-12-18T10:51:33.852', powerGeneration=12, currentPowerGeneration=12,
                   edge=24, desktopMouse=True, desktopMouseBackend='ymcc', reason='native-foreground-entered')
    loss = dict(entered, time='2026-12-18T10:51:33.979', reason='desktop-topology-unverified')
    returned = dict(entered, time='2026-12-18T10:51:34.913', reason='foreground-or-config-transition',
                    configurationReturned=True)
    terminal = dict(returned, time='2026-12-18T10:51:35.814', cycleForRestore=True,
                    cycleAccepted=True, refreshSeriesActive=False, refreshFailed=False)
    result, = timeline([entered, loss, loss, returned, terminal])
    assert result['afterEntryMs'] == 127 and result['configurationReturnedMs'] == 934
    assert result['refreshTerminalMs'] == 1835
    for changed in [dict(currentPowerGeneration=13), dict(edge=25), dict(cycleAccepted=False),
                    dict(refreshSeriesActive=True), dict(refreshFailed=True), dict(desktopMouse=False)]:
        assert 'refreshTerminalMs' not in timeline([entered, loss, returned, dict(terminal, **changed)])[0]
    waiting = dict(event='mouse-mode-context',pid=7,writerProcessCreation100ns='123',backend='ymcc',
                   provider='ymcc',ok=True,stateKnown=False,desktopInputPending=True,
                   sequence=10, powerGeneration=4, mode='auto', requestedOn=True, on=False,
                   reason='desktop_exclusive_input_pending', policyReason='desktop_foreground',
                   desktopMousePendingRequestV1=dict(requestPowerGeneration=4, requestSequence=1,stage='waiting'))
    started = dict(waiting, sequence=11, on=True, reason='backend_started')
    changed_context = dict(waiting, **absent, desktopMouseNoRequestStageV1='request-context-changed')
    changed_context.pop('desktopMousePendingRequestV1')
    def outcomes(*rows):
        return mouse(rows, (7, '123'), {})[0]['exportChangedContextWaitOutcomes']
    repeated = dict(changed_context, sequence=11)
    assert outcomes(changed_context, repeated, dict(started, sequence=12)) == {'backendStarted': 1}
    assert outcomes(changed_context, repeated) == {'endOfExport': 1}
    assert outcomes(changed_context, dict(started, sequence=12)) == {'gapOrPowerChange': 1}
    assert outcomes(changed_context, dict(started, powerGeneration=5)) == {'gapOrPowerChange': 1}
    assert outcomes(changed_context, dict(started, on=False, policyReason='game_library_foreground',
                                          reason='backend_stopped')) == {'game_library_foreground': 1}
    summary, seen_mouse = mouse([waiting, started, waiting], (7, '123'), {})
    assert summary['newRows'] == 2 and summary['nextAfterAutoWaiting'] == dict(on=1)
    assert summary['exportAutoWaitingRequests'] == 1
    assert summary['autoPendingIdentityV1']=={'waiting':1}
    reordered=dict(reversed(list(waiting.items())))
    assert mouse([reordered],(7,'123'),seen_mouse)[0]['newRows']==0
    for changed in (dict(waiting,desktopIsolationRefreshTick=123),dict(waiting,on=0),
                    dict(waiting,foregroundTitle='private')):
        for batch,history in (([waiting,changed],{}),([changed],seen_mouse)):
            try:
                mouse(batch,(7,'123'),history)
            except ValueError as error:
                assert str(error)=='conflicting mouse context'
            else:
                raise AssertionError('different publication accepted')
    assert all(type(v) is bytes and len(v)==32 for v in seen_mouse.values())
    for flag in (False,1,None):
        view=mouse([dict(waiting,desktopInputPending=flag)],(7,'123'),{})[0]
        assert view['exportAuto']['pendingReasonUnconfirmed']==1 and not view['exportAuto']['waiting']
        assert not view['nextAfterAutoWaiting'] and not view['autoPendingIdentityV1']
    stamp=waiting['desktopMousePendingRequestV1']
    for malformed in (['private'],True,dict(stamp,requestSequence=True),dict(stamp,requestSequence=2**64),
                      dict(stamp,stage='private'),dict(stamp,requestPowerGeneration=4.0)):
        bad=mouse([dict(waiting,desktopMousePendingRequestV1=malformed)],(7,'123'),{})[0]
        assert bad['exportAutoWaitingRequests']==0 and bad['autoPendingIdentityV1']=={'invalid-request-identity':1}
        assert 'private' not in json.dumps(bad)
    for label in (['private'], 'private', {'private':1}):
        assert mouse([waiting,dict(started,on=False,policyReason=label)],(7,'123'),{})[0]['nextAfterAutoWaiting']=={'unknown':1}
    for change in (dict(desktopIsolationSequenceV1=7),dict(desktopIsolationExternalLoan=False),
                   dict(desktopMousePendingRequestV1=stamp)):
        assert mouse([dict(changed_context,**change)],(7,'123'),{})[0]['autoPendingWithoutRequest']=={'UNQUALIFIED':1}
    active = dict(started, time='2026-12-18T10:51:33.867')
    lost = dict(active, sequence=12, time='2026-12-18T10:51:33.981', requestedOn=False,
                on=False, policyReason='desktop_exclusive_input_lost', reason='backend_stopped')
    auto = mouse([lost, active, lost], (7, '123'), {})[0]
    assert auto['adjacentAutoLossCount'] == 1 and auto['adjacentAutoLosses'][0]['wallMs'] == 114
    earlier = dict(active, sequence=10, time='2026-12-19T02:40:09.723')
    latest = dict(active, time='2026-12-19T02:40:09.925')
    stopped = dict(lost, time='2026-12-19T02:40:09.973')
    repeated = [latest, earlier, stopped, latest]
    summary, observed = mouse(repeated, (7, '123'), {})
    pair, = summary['newAdjacentAutoLosses']
    assert pair['wallMs'] == 48 and pair['observedSpanMs'] == 250 and pair['observedOnRows'] == 2
    assert mouse(repeated, (7, '123'), observed)[0]['newAdjacentAutoLossCount'] == 0
    for change in [dict(sequence=8), dict(on=False), dict(mode='on'), dict(powerGeneration=77)]:
        single = mouse([dict(earlier, **change), latest, stopped], (7, '123'), {})[0]
        assert single['adjacentAutoLosses'][0]['observedOnRows'] == 1
    for stamp in ('invalid', '2026-12-19T02:40:10.000'):
        reversed_time = mouse([dict(earlier, time=stamp), latest, stopped], (7, '123'), {})[0]
        assert reversed_time['adjacentAutoLosses'][0]['observedSpanMs'] is None
    for change in [dict(mode='on'), dict(sequence=13), dict(powerGeneration=5), dict(on=True)]:
        assert not mouse([active, dict(lost, **change)], (7, '123'), {})[0]['adjacentAutoLosses']
    assert mouse([waiting], (7, '123'), seen_mouse)[0]['newRows'] == 0
    assert mouse([waiting], (7, '999'), seen_mouse)[0]['exportRows'] == 0
    assert mouse([dict(waiting,writerProcessCreation100ns='999')], (7, '999'), seen_mouse)[0]['newRows'] == 1
    assert mouse([dict(waiting,pid=8),dict(waiting,event='other')], (7,'123'), {})[0]['exportRows']==0
    observed_wait=dict(waiting,desktopIsolationTrialSupported=True,desktopIsolationRequestInput=0,
                       desktopIsolationRequestPower=4,desktopIsolationSequenceV1=1)
    for change,expected in [({},'same-key'),(dict(desktopIsolationSequenceV1=2),'different-sequence'),
                            (dict(desktopIsolationRequestPower=5),'different-power'),
                            (dict(desktopIsolationSequenceV1=True),'invalid')]:
        result=mouse([dict(observed_wait,**change)],(7,'123'),{})[0]
        assert result['autoPendingObserverV1']=={expected:1}
    prior=mouse([dict(observed_wait,desktopIsolationSequenceV1=2)],(7,'123'),{})[1]
    for change in (dict(desktopIsolationSequenceV1=3),dict(desktopIsolationSequenceV1=2,desktopIsolationRequestInput=-1)):
        try:
            mouse([dict(observed_wait,**change)],(7,'123'),prior)
        except ValueError as error:
            assert 'conflicting mouse context' in str(error)
        else:
            raise AssertionError('different observer hidden by repeated policy key')
    for changed in [dict(started, sequence=12), dict(started, powerGeneration=5)]:
        assert mouse([waiting, changed], (7, '123'), {})[0]['nextAfterAutoWaiting'] == dict(noAdjacentSamePower=1)
    assert mouse([dict(waiting, powerGeneration=5)], (7, '123'), {})[0]['exportAuto']['noRequestIdentity'] == 1
    try:
        mouse([dict(waiting, on=True)], (7, '123'), seen_mouse)
    except ValueError as error:
        assert 'conflicting mouse context' in str(error)
    else:
        raise AssertionError('conflicting mouse context accepted')
    with ZipFile(io.BytesIO(), 'w') as mixed:
        rows = [signal, signal, dict(signal, request=dict(signal['request'], hostInstanceId='different')),
                dict(signal, request=dict(signal['request'], configHash='different'))]
        mixed.writestr('input-host-signal.log', '\n'.join(map(json.dumps, rows)))
        counts = {}
        unmatched = reader['UnmatchedHostRows']()
        stats, new = reader['host_windows'](mixed, {'host': {reader['host_binding'](binding)}}, {}, row_counts=counts, unmatched=unmatched)
        assert unmatched.compare(None)['overlap'] is None and unmatched.total==2
        # Unbound text can repeat across process exports; never reuse a
        # classification after a binding arrives, even for identical bytes.
        def unbound_scan(archive,previous=None,bindings=None):
            tracker=reader['UnmatchedHostRows'](previous)
            counts={}
            result=reader['host_windows'](archive,bindings or {},{},row_counts=counts,unmatched=tracker)
            assert tracker.previous is None
            return tracker,counts,result
        prior,original_counts,original_result=unbound_scan(mixed)
        assert prior.unbound_members and original_counts=={'unwitnessedHost':prior.total}
        env=reader['host_windows'].__globals__
        original_json=env['field_json']
        try:
            env['field_json']=lambda _: (_ for _ in ()).throw(AssertionError('reparsed identical signal'))
            clone,clone_counts,clone_result=unbound_scan(mixed,prior)
        finally:
            env['field_json']=original_json
        assert clone_counts==original_counts and clone_result==original_result
        assert clone.signal_members==prior.signal_members
        for name,info in clone.signal_members.items():
            assert info is not prior.signal_members[name]
        assert sum(m['windows'] for m in clone.signal_members.values())==prior.total
        for payload,state in [(None,'missing'),(b'','empty'),(b'{}','noSignalRows'),
                (b'{"kind":"host-virtual-signal"}','legacyOnly')]:
            with ZipFile(io.BytesIO(),'w') as log:
                if payload is not None:
                    log.writestr('input-host-signal.log.previous',payload)
                inv={}
                reader['host_windows'](log,{}, {},inventory=inv)
                assert inv['state']==state,inv
        assert clone.rows==prior.rows and clone.rows is not prior.rows and clone.neutral==prior.neutral
        rebound,bound_counts,bound_result=unbound_scan(mixed,clone,{'host':{reader['host_binding'](binding)}})
        assert rebound.unbound_members is None and bound_counts==counts and bound_result==(stats,new)
        with ZipFile(io.BytesIO(),'w') as changed:
            for name in prior.unbound_members:
                changed.writestr(name,'{}')
            different,empty,_=unbound_scan(changed,clone)
            assert different.unbound_members!=clone.unbound_members and not empty and not different.total
        with ZipFile(io.BytesIO(),'w') as broken:
            for name in prior.unbound_members:
                broken.writestr(name,'{!')
            try:
                unbound_scan(broken,different)
            except json.JSONDecodeError:
                pass
            else:
                raise AssertionError('same-size corrupt Host log reused')
        assert unbound_scan(mixed,rebound)[1]==original_counts
        later = reader['UnmatchedHostRows']()
        later.add(json.dumps(rows[2]))
        later.add(json.dumps(rows[2]))
        assert later.compare(unmatched)==dict(status='compared',rows=2,overlap=1,unmatchedInPrevious=1,
                                             previouslyMatched=0,absentFromPrevious=1,absentNeutralReasons={})
        moved = reader['UnmatchedHostRows']()
        for item in [signal,signal,signal,rows[2]]:
            moved.add(json.dumps(item))
        assert moved.compare(unmatched)==dict(status='compared',rows=4,overlap=1,unmatchedInPrevious=3,
                                             previouslyMatched=2,absentFromPrevious=1,absentNeutralReasons={})
        assert moved.compare(None)['absentFromPrevious'] is None
        neutral = dict(version=2, attempts=1, sdkReturned=1, sdkThrew=0, pendingCompletions=0,
                       **{k:dict(Calls=int(k=='neutral')) for k in ('liveFrame','internalTouch','neutral','internalIdle','other')})
        command = dict(signal, reason='submit-neutral-command', outcome='returned', joinEligible=False, parameterWindow=neutral)
        release = dict(command, reason='release-neutral')
        prior_rows, current_rows = reader['UnmatchedHostRows'](), reader['UnmatchedHostRows']()
        prior_rows.add(json.dumps(command), matched=True)
        for item in (command,release,release):
            current_rows.add(json.dumps(item),row=item)
        assert current_rows.compare(prior_rows)['absentNeutralReasons']=={'release-neutral':2}
        assert current_rows.compare(current_rows)['absentNeutralReasons']=={}
        for bad in (dict(command,joinEligible=0),dict(command,outcome='threw'),dict(command,kind='host-virtual-signal-tail'),
                    *(dict(command,parameterWindow=dict(neutral,**patch)) for patch in
                      [dict(version=True),dict(attempts=True),dict(liveFrame=dict(Calls=1)),
                       dict(neutral=dict(Calls=True)),dict(sdkReturned=1.0),dict(other=None)])):
            assert reader['unmatched_neutral_reason'](bad) is None
        capped = reader['UnmatchedHostRows']()
        capped.limit = 1
        capped.add('old',matched=True)
        capped.add('other')
        assert not capped.matched and not capped.rows and moved.compare(capped)['previouslyMatched'] is None
        for member in (None, 'input-host-signal.log', 'input-host-signal.log.prev', 'input-host-signal.log.1'):
            with ZipFile(io.BytesIO(), 'w') as previous_export:
                if member:
                    previous_export.writestr(member, '')
                previous = reader['UnmatchedHostRows']()
                reader['host_windows'](previous_export, {}, {}, unmatched=previous)
                comparison = later.compare(previous)
                if member:
                    assert comparison['status'] == 'compared' and comparison['absentFromPrevious'] == 2
                else:
                    assert comparison['status'] == 'previous-signal-log-missing'
                    assert all(value is None for key, value in comparison.items() if key not in ('rows', 'status'))
        later.limit = 1
        later.add(json.dumps(rows[3]))
        assert not later.rows and later.total==3
        assert later.compare(unmatched)['status']=='fingerprint-limit'
        assert unmatched.compare(later)['overlap'] is None
        assert counts == dict(new=1, duplicateInExport=1, unwitnessedHost=1, unwitnessedBinding=1)
        assert len(new) == stats['newWindows'] == 1 and not stats['retainedPadWindowGroups']
    bindings = {'host': {reader['host_binding'](binding)}}
    with ZipFile(io.BytesIO(), 'w') as archive:
        archive.writestr('input-host-signal.log', json.dumps(signal))
        _, prior_windows = reader['host_windows'](archive, bindings, {})
    assert len(prior_windows) == 1
    def check_window_fields():
        for part in ('configHash','profileIdentity','hostInstanceId','runId','persona','targetId'):
            for invalid in (True,1,'',None):
                try:
                    reader['host_binding'](dict(binding,**{part:invalid}))
                except ValueError:
                    continue
                raise AssertionError('invalid binding text')
        for changes in [dict(loss=[]), dict(loss=False), dict(loss=dict(queueRejectedWindows=2**63)), dict(loss=dict(queueRejectedAttempts=True)),dict(loss=dict(queueRejectedWindows=-1)),
                        dict(neutral=dict(Calls=False)),dict(neutral=dict(Calls=1)),
                        dict(first=dict(ordinal=1,tick=1.0)),dict(last=dict(ordinal=1,tick=False)),
                        dict(first=dict(ordinal=1,tick=2),last=dict(ordinal=1,tick=1)),
                        *[dict(controls=dict(attempted=dict(controls_seen,**{k:v}))) for k,v in
                          [('ltMax',False),('rtMax',65536),('buttonsOrHex','-1'),('buttonsOrHex','f'*17)]]]:
            altered = dict(signal,parameterWindow=dict(window,**changes))
            with ZipFile(io.BytesIO(),'w') as archive:
                archive.writestr('input-host-signal.log',json.dumps(altered))
                try:
                    reader['host_windows'](archive,bindings,{})
                except ValueError as err:
                    assert 'invalid host' in str(err)
                else:
                    raise AssertionError('malformed Host fields admitted')
    check_window_fields()
    for payload in (None, [], {}, False, {'version': True}, {'version': 2.0}, {'version': 3}):
        with ZipFile(io.BytesIO(), 'w') as archive:
            archive.writestr('input-host-signal.log', json.dumps(dict(signal, kind='host-virtual-signal-tail',
                                                                       parameterWindow=payload)))
            unbound = reader['UnmatchedHostRows']()
            try:
                reader['host_windows'](archive, {}, {}, unmatched=unbound)
            except ValueError as error:
                assert str(error) == ('unsupported host window version' if payload == {'version': 3}
                                      else 'invalid host window identity')
            else:
                raise AssertionError('invalid disk tail accepted')
            assert unbound.total == 0
    legacy = dict(signal)
    del legacy['parameterWindow']
    for item, expected in ((legacy, 1), (dict(signal, kind='host-virtual-signal-pending-snapshot', parameterWindow=None), 0),
                           (dict(legacy, kind='host-virtual-signal-tail'), -1), (dict(signal, parameterWindow=None), -1)):
        with ZipFile(io.BytesIO(), 'w') as archive:
            archive.writestr('input-host-signal.log', json.dumps(item))
            tracker, counts = reader['UnmatchedHostRows'](), {}
            try:
                reader['host_windows'](archive, {}, {}, unmatched=tracker, row_counts=counts)
            except ValueError as error:
                assert expected == -1 and str(error) == 'invalid host window identity'
            else:
                assert counts.get('withoutParameterWindow', 0) == expected
                other = reader['UnmatchedHostRows']()
                for result in (tracker.compare(other), other.compare(tracker)):
                    assert result['status'] == ('incomplete-parameter-windows' if expected else 'compared')
    for field in ('version', 'windowId', 'bindingGeneration', 'requestGeneration'):
        for invalid in ((True, 1.0) if field == 'version' else (True, 1.0, 2**63)):
            if field == 'requestGeneration':
                changed = dict(signal, request=dict(signal['request'], bindingGeneration=invalid))
            else:
                changed = dict(signal, parameterWindow=dict(window, **{field:invalid}))
            for same_export in (True, False):
                batch = [signal, changed] if same_export else [changed]
                history = {} if same_export else prior_windows.copy()
                with ZipFile(io.BytesIO(), 'w') as archive:
                    archive.writestr('input-host-signal.log', '\n'.join(map(json.dumps, batch)))
                    try:
                        reader['host_windows'](archive, bindings, history)
                    except ValueError as error:
                        assert str(error) == 'invalid host window identity'
                    else:
                        raise AssertionError('non-integral host identity admitted')
                assert history == ({} if same_export else prior_windows)
    for endpoint in ('first','last'):
        for invalid in (True, 1.0, '1', None, 2**63):
            altered = dict(window, **{endpoint:dict(ordinal=invalid)})
            with ZipFile(io.BytesIO(), 'w') as archive:
                archive.writestr('input-host-signal.log', json.dumps(dict(signal, parameterWindow=altered)))
                try:
                    reader['host_windows'](archive, {'host': {reader['host_binding'](binding)}}, {})
                except ValueError as error:
                    assert str(error) == 'invalid host ordinal'
                else:
                    raise AssertionError('invalid host ordinal admitted')
    for bad in [False, [], dict(rejected=True), dict(failed=-1), dict(invalid=2**63),
                dict(sharedQueue=[]), dict(sharedQueue=dict(DroppedFull='1'))]:
        try:
            counters(dict(logWriter=bad))
        except ValueError as err:
            assert str(err)=='invalid host writer counters'
        else:
            raise AssertionError('untyped diagnostic counter admitted')
    assert counters(dict(logWriter=None)) == counters({})
    for endpoint in ('first','last','queueRejectedAttempts','queueRejectedWindows','rejected','DroppedFull'):
        timed = dict(window, first=dict(ordinal=1,tick=10), last=dict(ordinal=1,tick=10))
        if endpoint.startswith('queue'):
            timed['loss'] = {endpoint: 1}
            conflict = dict(timed, loss={endpoint: 2})
        else:
            conflict = dict(timed, **{endpoint:dict(ordinal=1,tick=11)})
        for within in (True, False):
            original = dict(signal, parameterWindow=timed)
            duplicate = dict(signal, parameterWindow=conflict)
            if endpoint in ('rejected','DroppedFull'):
                def writer_snapshot(n):
                    return dict(rejected=n) if endpoint=='rejected' else dict(sharedQueue=dict(DroppedFull=n))
                original['logWriter']=writer_snapshot(1)
                duplicate=dict(original,logWriter=writer_snapshot(2))
            with ZipFile(io.BytesIO(), 'w') as archive:
                archive.writestr('input-host-signal.log', json.dumps(original))
                bindings = {'host': {reader['host_binding'](binding)}}
                _, recorded = reader['host_windows'](archive, bindings, {})
            with ZipFile(io.BytesIO(), 'w') as archive:
                rows = [original,duplicate] if within else [duplicate]
                archive.writestr('input-host-signal.log', '\n'.join(map(json.dumps,rows)))
                try:
                    reader['host_windows'](archive, bindings, {} if within else recorded)
                except ValueError as error:
                    assert str(error) == 'conflicting host window'
                else:
                    raise AssertionError('changed Host timestamps or loss counters merged')
    for ordinal in (1, 4):
        altered = dict(window, windowId=3, first=dict(ordinal=ordinal), last=dict(ordinal=ordinal),
                       loss=dict(queueRejectedAttempts=2))
        with ZipFile(io.BytesIO(), 'w') as z:
            z.writestr('input-host-signal.log', '\n'.join(map(json.dumps, [signal, dict(signal, parameterWindow=altered)])))
            try:
                stats, _ = reader['host_windows'](z, {'host': {reader['host_binding'](binding)}}, {})
            except ValueError as err:
                assert ordinal == 1 and str(err) == 'overlapping host windows'
            else:
                assert ordinal == 4 and stats['retainedInteriorGaps'] == stats['exportQueueRejectedAttempts'] == 2
                assert stats['exportInteriorGaps'] == 2
    def ordinal_window(ordinal, host='host'):
        sample = dict(window, windowId=ordinal, first=dict(ordinal=ordinal), last=dict(ordinal=ordinal))
        return dict(signal, parameterWindow=sample, request=dict(signal['request'], hostInstanceId=host))
    history = {}
    def read_windows(*signals):
        with ZipFile(io.BytesIO(), 'w') as log:
            log.writestr('input-host-signal.log', '\n'.join(map(json.dumps,signals)))
            hosts = {h:{reader['host_binding'](dict(binding,hostInstanceId=h))} for h in ('host','another')}
            summary, fresh = reader['host_windows'](log, hosts, history)
            history.update(fresh)
            return summary
    def loss_window(host, generation, count):
        row = ordinal_window(1, host)
        row['request']['bindingGeneration'] = generation
        row['parameterWindow'].update(bindingGeneration=generation, loss=dict(queueRejectedAttempts=count))
        return row
    reset = [loss_window('host', 1, 3), loss_window('host', 2, 5)]
    assert read_windows(*reset)['exportQueueRejectedAttempts'] == 5
    combined = read_windows(*reset, loss_window('another', 1, 2))
    assert combined['exportQueueRejectedAttempts'] == 7
    history.clear()
    unknown = read_windows(*reset, ordinal_window(1, 'another'))
    assert unknown['exportQueueRejectedAttempts'] is None and unknown['exportQueueRejectedHostsUnknown'] == 1
    history.clear()
    twins = [ordinal_window(1), ordinal_window(1,'another')]
    first = read_windows(*twins, twins[0])
    repeat = read_windows(*twins)
    assert first['attempts'] == 2 and repeat['attempts'] == 0
    assert first['exportBindingCounts'] == repeat['exportBindingCounts']
    assert [c['attempts'] for c in first['exportBindingCounts']] == [1, 1]
    history.clear()
    assert read_windows(ordinal_window(1), ordinal_window(4,'another'))['retainedInteriorGaps'] == 0
    split = read_windows(ordinal_window(4))
    assert split['exportInteriorGaps'] == 0 and split['retainedInteriorGaps'] == 2
    assert read_windows(ordinal_window(2), ordinal_window(3))['retainedInteriorGaps'] == 0
    assert reports[2]['fpsHistory']['exact'] == ('no-game', 'no-game')
    assert reports[2]['fpsHistory']['exactProducerHealthy'] is False
    assert reports[2]['fpsHistory']['newHealthCounts']['activeNoGameUnhealthy'] == 1
    assert not reports[3]['fpsHistory']['newHealthCounts']
    assert sum(reports[2]['fpsHistory']['newStates'].values()) == 1
    assert not reports[3]['fpsHistory']['newStates']
    assert reports[3]['fpsHistory']['malformedLines'] == 1
    for tail, middle, expected in [('{', '{}', 1), ('{}', '{', 0), ('{', '{', 1)]:
        with ZipFile(io.BytesIO(), 'w') as log:
            for member in ('monitor-detail.log.1', 'monitor-detail.log'):
                log.writestr(member, middle+'\n'+tail+'\n')
            result = reader['fps_history'](log, (7, '123'), snapshot, {})
            assert result['invalidJsonAtMemberEnd'] == 2*expected
            assert result['malformedLines'] == 2*((middle == '{') + (tail == '{'))

    with ZipFile(io.BytesIO(), 'w') as log:
        pm_row = dict(detail, snapshot=dict(snapshot, fpsActive=True, fps=None),
                      hwinfoFpsEvidence=dict(state='disabled-by-design'),
                      presentMon=dict(state='no-target-events', gameEvents=3, failedOrLost=3, windowMismatch=3, tooOld=2))
        log.writestr('monitor-detail.log', json.dumps(pm_row))
        result = reader['fps_history'](log, (7, '123'), snapshot, {})
        assert result['exportQueueObservations']['snapshotRows'] == {'missing': 1}
        assert result['newHealthCounts']['hwinfoDisabledByDesign'] == 1
        assert not result['newHealthCounts'].get('activeMissing')
        assert result['newActivePresentMon'] == {'no-target-events': 1}
        assert result['newActiveNoTargetFailureObservations'] == dict(unknown=1, unionSamples=1, gameEvents=3, failedOrLost=3)
        assert result['newActiveNoTargetTraceByEventSample'] == {'allFailedOrLost': {'unknown': 1}}
        # Win5 20261226: five then two zero-event observations across a long
        # gap. Neither missing sequences nor adjacent display rows are losses.
        with ZipFile(io.BytesIO(),'w') as mixed:
            rows=[]
            for seq,ms in [(785,1),(786,1000),(788,2256),(789,3258),(790,4262),
                           (791,5285),(792,6595498),(794,6597943),(795,6598943)]:
                state={785:'game-display-late',795:'game-display'}.get(seq,'no-target-events')
                rows.append(dict(pm_row,observedAtMs=ms,
                    snapshot=dict(pm_row['snapshot'],seq=seq),
                    presentMon=dict(state=state,gameChain='0',gameEvents=0,failedOrLost=0,
                                    windowMismatch=0,tooOld=0) if state=='no-target-events' else dict(state=state)))
            mixed.writestr('monitor-detail.log.1','\n'.join(map(json.dumps,rows[:7])))
            mixed.writestr('monitor-detail.log','\n'.join(map(json.dumps,rows[6:])))
            seen={}
            history=reader['fps_history'](mixed,(7,'123'),snapshot,seen)
            assert history['newActivePresentMon']=={'game-display-late':1,'no-target-events':7,'game-display':1}
            assert history['newActiveNoTargetEventSamples']=={'zeroEvents':7}
            assert not history['newHealthCounts'].get('activeMissing')
            assert not reader['fps_history'](mixed,(7,'123'),snapshot,seen)['newActiveNoTargetEventSamples']
        assert history['newActiveNoTargetBindings']['unqualified']=={'missing':7}
        # SD 20261225: one target, two binding starts in one generation,
        # one binding retained across the generation boundary.
        binding=dict(gamePid=46676,birth='134426834006308247',bindingQpc='100',
                     sampleQpc='500',qpcHz=10000000)
        variants=[(10,{}),(10,{}),(10,dict(bindingQpc='200')),(11,dict(bindingQpc='200')),
                  (11,dict(bindingQpc='200',birth='134426834006308248')),
                  (11,dict(bindingQpc='200',qpcHz=1000)),(11,dict(gamePid=True)),
                  (11,dict(birth='0')),(11,dict(bindingQpc='501')),(11,dict(qpcHz=False))]
        rows=[dict(pm_row,snapshot=dict(pm_row['snapshot'],generation=gen,seq=i),
                   presentMon={**pm_row['presentMon'],**binding,**fields})
              for i,(gen,fields) in enumerate(variants,1)]
        with ZipFile(io.BytesIO(),'w') as archive:
            for member in ('monitor-detail.log','monitor-detail.log.1'):
                archive.writestr(member,'\n'.join(map(json.dumps,rows)))
            seen={}
            view=reader['fps_history'](archive,(7,'123'),snapshot,seen)
            grouped=view['newActiveNoTargetBindings']
            assert grouped['qualifiedSamples']==6 and grouped['groups']==5
            assert grouped['unqualified']=={'invalid':4} and grouped['omittedGroups']==0
            assert grouped['largest'][0]==dict(generation=10,samples=2,eventSamples={'allFailedOrLost':2})
            assert '46676' not in json.dumps(grouped) and binding['birth'] not in json.dumps(grouped)
            assert view['newActiveNoTargetBySampleQpc']==dict(distinctSamples=4,repeatedRows=2,
                conflictingSamples=0,incompleteSamples=0,countedSamples=4,gameEvents=12,failedOrLost=12)
            repeat=reader['fps_history'](archive,(7,'123'),snapshot,seen)
            assert repeat['newActiveNoTargetBindings']['groups']==0
            assert repeat['newActiveNoTargetBySampleQpc']['distinctSamples']==0
        # Conflicting copies must stay excluded even if a third agrees with the first.
        with ZipFile(io.BytesIO(),'w') as archive:
            records=[]
            for n,(clock,failed) in enumerate([(500,3),(500,2),(500,3),(501,1),(502,None)],1):
                records.append(dict(pm_row,snapshot=dict(pm_row['snapshot'],seq=n),
                    presentMon={**pm_row['presentMon'],**binding,'sampleQpc':str(clock),'failedOrLost':failed}))
            archive.writestr('monitor-detail.log','\n'.join(map(json.dumps,records)))
            view=reader['fps_history'](archive,(7,'123'),snapshot,{})
            assert view['newActiveNoTargetBySampleQpc']==dict(distinctSamples=3,repeatedRows=2,
                conflictingSamples=1,incompleteSamples=1,countedSamples=1,gameEvents=3,failedOrLost=1)
            assert view['newActiveNoTargetFailureObservations']['unionSamples']==4
            ages=view['newActiveNoTargetByBindingAge']
            assert ages=={'under1s':dict(samples=3,conflictingSamples=1,incompleteSamples=1,
                notAllFailedOrLost=1,gameEvents=3,failedOrLost=1,outsideFailureUnion=2)}
        # Exact half-open QPC windows, including counters beyond the precise
        # integer range of a floating point clock. No rounding into the next band.
        base=2**60
        clocked={(1,2,base,10000000,base+t):(2,(7,6,0,0))
                 for t in (0,9999999,10000000,19999999,20000000,29999999,30000000)}
        windows=reader['pm_binding_age_summary'](clocked)
        assert {k:v['samples'] for k,v in windows.items()}=={'under1s':2,'1to2s':2,'2to3s':2,'atLeast3s':1}
        assert sum(v['outsideFailureUnion'] for v in windows.values())==7
        assert sum(v['gameEvents'] for v in windows.values())==49
        many={(1,2,i,3,4,5,6):{'zeroEvents':i} for i in range(1,12)}
        limited=reader['pm_binding_summary'](many,{})
        assert [v['samples'] for v in limited['largest']]==list(range(11,3,-1))
        assert limited['omittedGroups']==3 and limited['qualifiedSamples']==66
        # SD 20261225: two resets with a zero cumulative trace counter.
        # Split rotations, duplicate one row, and do not bridge missing sequences.
        with ZipFile(io.BytesIO(),'w') as archive:
            observations=[]
            for seq,qpc,lost in [(886,1691885166089,0),(887,1691916566873,0),(888,1691952335501,0),
                                 (889,1692002335501,0),(890,1692002335500,0),(891,1692002335502,1),
                                 (892,1692002335503,True),(894,1692002335504,0),(895,1692002335505,0)]:
                pm=dict(binding,state='event-loss' if seq!=886 else 'no-target-events',
                        sampleQpc=str(qpc),bindingQpc=str(qpc),lost=lost)
                if seq==895:pm['birth']='999'
                observations.append(dict(pm_row,snapshot=dict(pm_row['snapshot'],seq=seq),presentMon=pm))
            archive.writestr('monitor-detail.log.1','\n'.join(map(json.dumps,observations[:3])))
            archive.writestr('monitor-detail.log','\n'.join(map(json.dumps,observations[2:])))
            seen={}
            view=reader['fps_history'](archive,(7,'123'),snapshot,seen)
            assert view['newActiveEventLossEndpoints']==dict(samples=8,boundAtSample=8,
                unchangedCounterUnderFiveSeconds=2,atLeastFiveSeconds=1,clockRegressed=1,
                changedCounter=1,unknownCounter=1,noAdjacentActiveBinding=1,differentTargetOrClock=1)
            examples=view['eventLossIntervalExamples']
            assert len(examples)==6
            assert sum(e['bindingTransition']=='nonIncreasingSample' for e in examples)==1
            assert sum(e['bindingTransition']=='atCurrentSample' for e in examples)==5
            assert sum(view['newActiveNoTargetEventSamples'].values())==1
            assert not reader['fps_history'](archive,(7,'123'),snapshot,seen)['newActiveEventLossEndpoints']
        with ZipFile(io.BytesIO(),'w') as archive:
            observed=[]
            for seq,(clock,bound,total,failed,old) in enumerate([
                (100,100,174,161,82),(100,100,174,161,82),(200,200,193,171,102),
                (300,299,2,0,0),(400,400,9,5,0),(400,400,9,4,0),(500,500,5,None,0)],1):
                pm=dict(binding,state='event-loss',sampleQpc=str(clock),bindingQpc=str(bound),
                        gameEvents=total,failedOrLost=failed,tooOld=old,windowMismatch=0,lost=0)
                observed.append(dict(pm_row,snapshot=dict(pm_row['snapshot'],seq=seq),presentMon=pm))
            archive.writestr('monitor-detail.log','\n'.join(map(json.dumps,observed)))
            seen={}
            result_loss=reader['fps_history'](archive,(7,'123'),snapshot,seen)
            assert not result_loss['newActiveNoTargetEventSamples']
            assert result_loss['newActiveEventLossClosedWindow']==dict(distinctSamples=4,repeatedRows=2,
                conflictingSamples=1,incompleteSamples=1,countedSamples=2,gameEvents=367,failedOrLost=332)
            assert not reader['fps_history'](archive,(7,'123'),snapshot,seen)['newActiveEventLossClosedWindow']['distinctSamples']
        # A reset at the tail of an older export can anchor a new row.
        # A repeated rotation, missing sequence or changed binding cannot.
        def follow(seq,clock,kind='no-target-events',**updates):
            pm={**binding,'state':kind,'bindingQpc':'100','sampleQpc':str(clock),
                'gameEvents':60,'failedOrLost':53,'tooOld':0,'windowMismatch':0,**updates}
            return dict(pm_row,snapshot=dict(pm_row['snapshot'],seq=seq),presentMon=pm)
        with ZipFile(io.BytesIO(),'w') as check_log:
            cases=[dict(gameChain='7'),dict(gameChain=True),dict(gameChain='0',zeroChain=0,failedOrLost=0),
                   dict(gameChain='0'),{}]
            records=[follow(11+i,20000100+i,newestSubmitAgeMs=90,**fields)
                     for i,fields in enumerate(cases)]
            check_log.writestr('monitor-detail.log','\n'.join(map(json.dumps,records)))
            evidence=reader['fps_history'](check_log,(7,'123'),snapshot,{})['noTargetExclusionIfCurrentTrackRules']
            assert evidence==dict(selectedDespiteNoTarget=1,invalidGameChain=1,recentNonzeroDespiteNoTarget=1,
                samples=2,confirmedNoSelection=1,missingGameChain=1,minZeroAddressOrAge1To2s=14,
                minNonzeroAddressAge1To2s=0,missingZeroChain=2),evidence
        def observe(records,seen):
            with ZipFile(io.BytesIO(),'w') as archive:
                archive.writestr('monitor-detail.log','\n'.join(map(json.dumps,records)))
                return reader['fps_history'](archive,(7,'123'),snapshot,seen)['newActiveAfterLossBySequence']
        check_low=reader['pm_low_pair']
        low_packet=dict(fpsSource='pm-displayed',fps=60,fpsObservedAt=100,fpsValidUntil=2600,
                        fps1Source='pm-display-low',fps1=30,fps1ObservedAt=100,fps1ValidUntil=2600)
        assert check_low(low_packet)=='paired'
        for n,tail in ((100,1),(101,2),(200,2),(201,3)):
            window=dict(low_packet,lowSamples=n,lowTail=tail,lowClock='submit',hudRateClock='display')
            assert check_low(window)=='paired'
            assert check_low(dict(window,lowTail=tail+1))=='lowTailMismatch'
        assert check_low(dict(window,lowSamples=True))=='invalidLowWindow'
        assert check_low(dict(low_packet,lowTail=1))=='partialLowWindow'
        ls_window=dict(window,fpsSource='pm-lossless-presented',fps1Source='pm-lossless-low')
        assert check_low(ls_window)=='lowClockMismatch'
        ls_display=dict(ls_window,fpsSource='pm-lossless-displayed')
        assert check_low(ls_display)=='lowClockMismatch'
        assert check_low(dict(ls_display,lowClock='display'))=='paired'
        assert check_low(dict(window,frameTimeSource='pm-display-change'))=='lowClockMismatch'
        strip=dict(window,frameTimeSource='pm-present-start')
        assert check_low(strip)=='paired'
        assert check_low(dict(strip,lowClock='display'))=='paired'
        assert check_low(dict(ls_window,lowClock='ls-dxgi'))=='paired'
        short=dict(fpsSource='pm-displayed',fps1=-1,lowSamples=99,lowTail=0,lowClock='display')
        assert check_low(short)=='unavailableSentinel'
        assert check_low(dict(short,lowClock='submit'))=='lowClockMismatch'
        assert check_low(dict(short,fps1=30))=='lowAvailabilityMismatch'
        assert check_low(dict(short,lowSamples=100,lowTail=1))=='lowAvailabilityMismatch'
        for changes,label in ((dict(fps1=-1),'metadataWithoutLow'),(dict(fps1=True),'invalidLow'),
                              (dict(fps1Source='pm-lossless-low'),'sourceMismatch'),
                              (dict(fps1ObservedAt=101),'clockMismatch'),(dict(fps1ValidUntil=2601),'clockMismatch'),
                              (dict(fpsPollPeriodMs=1000,fps1PollPeriodMs=True),'clockMismatch'),
                              (dict(fpsSource='pm-kernel-submit'),'unexpectedKernelLow')):
            assert check_low(dict(low_packet,**changes))==label
        assert check_low(dict(fpsSource='pm-kernel-submit',fps1=-1))=='unavailableSentinel'
        assert check_low(dict(fpsSource='pm-displayed'))=='notReported'
        for source_label in ('pm-lossless-displayed','pm-lossless-presented'):
            assert check_low(dict(low_packet,fpsSource=source_label,fps1Source='pm-lossless-low'))=='paired'
        pm_publish=reader['pm_packet_status']
        pm_key=(7,123,50,1000,100)
        for pm_label in ('pm-displayed','pm-lossless-displayed','pm-lossless-presented','pm-kernel-submit'):
            pkt=(pm_label,100,60,200,7,'123')
            assert pm_publish(pkt,100,pm_key)==pm_label
            assert pm_publish(pkt,199,pm_key)==pm_label
            assert pm_publish(pkt,99,pm_key)=='future'
            assert pm_publish(pkt,200,pm_key)=='expired'
            assert pm_publish(pkt,100,(7,124,50,1000,100))=='differentTarget'
            assert pm_publish(pkt,100,'missing')=='unqualifiedTarget'
            assert pm_publish((*pkt[:2],True,*pkt[3:]),100,pm_key)=='invalid'
            assert reader['fps_publication'](pkt,100)=='other-source'
        with ZipFile(io.BytesIO(),'w') as missing_log:
            no_packet=dict(pm_row['snapshot'])
            no_packet.pop('fps',None)
            missing_log.writestr('monitor-detail.log',json.dumps(dict(pm_row,snapshot=no_packet)))
            missing_view=reader['fps_history'](missing_log,(7,'123'),snapshot,{})
            assert missing_view['newActiveFps']==missing_view['newActiveLow']=={'missing-fps-field':1}
            assert missing_view['newActivePresentMonPackets']['no-target-events']=={'missing-fps-field':1}
        assert reader['fps_omission']({'fps':None}) is None
        for size_only in ({'fpsBytes':1},{'topBytes':12},{'fps':None,'fpsBytes':0}):
            try:
                reader['fps_omission'](size_only)
            except ValueError:
                pass
            else:
                raise AssertionError('Unmarked raw size evidence accepted')
        def omitted_report(**changes):
            payload=dict(pm_row['snapshot'],rawPayloadOmitted=True,omissionReason='raw-snapshot-byte-limit',
                         topBytes=12288,fpsBytes=1)
            payload.pop('fps',None)
            payload.pop('top',None)
            payload.update(changes)
            with ZipFile(io.BytesIO(),'w') as archive:
                archive.writestr('monitor-detail.log',json.dumps(dict(pm_row,snapshot=payload)))
                return reader['fps_history'](archive,(7,'123'),snapshot,{})
        for summary_omitted in (omitted_report(),omitted_report(topBytes=0,fpsBytes=12289)):
            assert summary_omitted['newActivePresentMonPackets']['no-target-events']=={'payload-omitted':1}
            assert summary_omitted['newActiveFps']==summary_omitted['newActiveLow']=={'payload-omitted':1}
        for bad_meta in (dict(fpsBytes=0),dict(fpsBytes=True),dict(topBytes=-1),dict(fps=None),
                         dict(rawPayloadOmitted=1),dict(omissionReason='unknown')):
            assert omitted_report(**bad_meta)['malformedLines']==1
        shape=reader['pm_detail_shape']
        assert shape({'version':'2.6.1'})==('absent','absent')
        assert shape(dict(kernelSubmitFps=None,zeroChain=0))==('partial','partial')
        full=dict.fromkeys(reader['PM_KERNEL_FIELDS']+reader['PM_PRESENT_FIELDS'])
        assert shape(full)==('complete','complete')
        del full['kernelConflict']
        assert shape(full)==('partial','complete')
        triggers=reader['pm_endpoint_triggers']
        assert triggers(100,150,10,1,2)==dict(counterChanged=True,qpcRegressed=False,
                                                gapAtLeast5s=True,anyTrigger=True)
        assert triggers(100,149,10,None,0)['anyTrigger'] is None
        assert triggers(100,150,10,None,0)['anyTrigger'] is True
        assert triggers(100,99,10,0,None)['anyTrigger'] is True
        assert triggers(100,100,10,0,0)['anyTrigger'] is False
        assert triggers(100,149,10,0,0)['anyTrigger'] is False
        assert triggers(100,149,10,1,0)['anyTrigger'] is True
        assert triggers(0,150,10,0,0)['anyTrigger'] is False
        excludes=reader['pm_excludes_monotone_gap']
        for start,end,hz,old,new in ((100,150,10,0,0),(100,99,10,0,0),
                                    (100,101,10,None,None),(100,101,10,1,0),
                                    (100,101,10,0,1),(0,1,10,0,0)):
            assert not excludes(start,end,hz,old,new)
        for end in range(100,150):
            assert excludes(100,end,10,7,7)
            for mid in range(100,end+1):
                assert not triggers(100,mid,10,7,7)['anyTrigger']
                assert not triggers(mid,end,10,7,7)['anyTrigger']
        # A nonmonotone counter is a counterexample outside the contract.
        assert triggers(100,101,10,0,1)['anyTrigger'] and triggers(101,102,10,1,0)['anyTrigger']
        interval_pair=reader['pm_loss_intervals']
        assert interval_pair(1,50000000,10000000,1,5001)==dict(status='paired',epochDeltaMs=5000,
            qpcDeltaUs=4999999,epochAtLeast5s=True,qpcAtLeast5s=False)
        assert interval_pair(1,50000001,10000000,1,5000)['qpcAtLeast5s']
        assert interval_pair(1,2,10,None,2)=={'status':'missingEpoch'}
        for times in ((2,1,1,2),(1,1,1,2),(1,2,2,1),(1,2,1,1)):
            assert interval_pair(*times[:2],10,*times[2:])=={'status':'nonIncreasingClock'}
        for stamp,label in [(99,'regressedStamp'),(100,'sameStamp'),(110,'atOrBeforePreviousSample'),
                            (111,'betweenSamples'),(120,'atCurrentSample')]:
            with ZipFile(io.BytesIO(),'w') as archive:
                rows=[follow(10,110),follow(11,120,'event-loss',bindingQpc=str(stamp))]
                archive.writestr('monitor-detail.log','\n'.join(map(json.dumps,rows)))
                example,=reader['fps_history'](archive,(7,'123'),snapshot,{})['eventLossIntervalExamples']
                assert example['bindingTransition']==label and example['previousNoTarget'] is True
                assert not example['previousEventLoss']
                assert example['endpointTriggers']['qpcRegressed'] is False
        def split_loss(qpc,prior_order):
            seen_loss={}
            ctx=dict(order='noPreviousExport',prior={})
            def replay_loss(record,context):
                with ZipFile(io.BytesIO(),'w') as archive:
                    archive.writestr('monitor-detail.log',json.dumps(record))
                    return reader['fps_history'](archive,(7,'123'),snapshot,seen_loss,
                        pm_context=context)['newActiveEventLossEndpoints']
            replay_loss(follow(10,100,lost=0),ctx)
            order,rows=reader['pm_history_scope'](((7,'123'),(100,1),ctx['current']),(7,'123'),prior_order)
            return replay_loss(follow(11,qpc,'event-loss',bindingQpc=str(qpc),lost=0),dict(order=order,prior=rows))
        for qpc,label in [(100,'repeatedSampleClock'),(101,'unchangedCounterUnderFiveSeconds'),
                          (50000100,'atLeastFiveSeconds')]:
            endpoints=split_loss(qpc,(101,2))
            assert endpoints[label]==endpoints['priorExportPredecessor']==1
        assert split_loss(101,(101,3))['noAdjacentActiveBinding']==1
        reset=follow(10,100,'event-loss')
        known_reset=follow(10,100,'event-loss',lost=0)
        assert not observe([known_reset,follow(11,101,lost=1)],{})
        assert set(observe([known_reset,follow(11,101),follow(12,102,lost=1)],{}))=={'1'}
        seen={}
        assert not observe([reset],seen)
        fresh_rows=[follow(11,101),follow(12,102,'game-display')]
        view=observe(fresh_rows,seen)
        assert view['1']==dict(samples=1,minSinceResetMs=0,maxSinceResetMs=0,absentPublication=1,noTarget=1,notAllFailedOrLost=1,
                               gameEvents=60,failedOrLost=53,flagSamples=1,minUnflagged=7,maxUnflagged=7,
                               missingZeroChain=1,boundedSamples=1,minRecentCandidates=0,maxRecentCandidates=7)
        for zero,expected in ((60,0),(61,None)):
            row=observe([reset,follow(11,101,zeroChain=zero)],{})['1']
            assert row.get('maxRecentCandidates')==expected
            assert row.get('candidatesInvalid',0)==int(expected is None)
        assert view['2']==dict(samples=1,minSinceResetMs=0,maxSinceResetMs=0,absentPublication=1,gameDisplay=1)
        assert not observe([reset,*fresh_rows],seen)
        timed=observe([reset,follow(11,10000100),follow(12,25010099),
                       follow(13,30000100,'event-loss',bindingQpc='30000100'),
                       follow(14,35000100,bindingQpc='30000100')],{})
        assert (timed['1']['minSinceResetMs'],timed['1']['maxSinceResetMs'])==(500,1000)
        assert timed['2']['minSinceResetMs']==timed['2']['maxSinceResetMs']==2500
        for other in (follow(12,102),follow(11,100),follow(11,101,bindingQpc='101'),
                      follow(11,101,birth='999'),follow(11,101,qpcHz=1000),
                      dict(follow(11,101),snapshot=dict(reset['snapshot'],seq=11,generation=12345))):
            assert not observe([reset,other],{})
        assert set(observe([reset]+[follow(10+n,100+n) for n in range(1,10)],{}))==set('12345678')
        batch=reader['pm_kernel_batch']
        base=dict(kernelEvents=1,kernelMatched=0,kernelForeign=0,kernelNoWindow=0,
                  kernelOverflow=False,kernelConflict=False,kernelSubmitFps=None)
        assert batch({})=='missing' and batch({'kernelEvents':0})=='partial'
        for expected,changes in (
            ('empty',dict(kernelEvents=0)),('filteredBeforeWindow',{}),
            ('noWindowMatch',dict(kernelForeign=1)),('noWindowMatch',dict(kernelNoWindow=1)),
            ('threadConflict',dict(kernelConflict=True)),('matchedNotReady',dict(kernelMatched=1)),
            ('rateReported',dict(kernelMatched=1,kernelSubmitFps=1000)),
            ('overflow',dict(kernelOverflow=True,kernelEvents=2048)),
            ('invalid',dict(kernelOverflow=True)),('invalid',dict(kernelEvents=2049)),
            ('invalid',dict(kernelEvents=True)),('invalid',dict(kernelConflict=1)),
            ('invalid',dict(kernelForeign=1,kernelNoWindow=1)),('invalid',dict(kernelSubmitFps=60)),
            ('invalid',dict(kernelMatched=1,kernelSubmitFps=1001)),
            ('invalid',dict(kernelMatched=1,kernelSubmitFps=60,kernelConflict=True))):
            assert batch({**base,**changes})==expected,changes
        assert batch(dict(base,kernelMatched=1,kernelSubmitFps=6))=='rateReported'
        assert batch(dict(base,kernelMatched=1,kernelSubmitFps=5.999))=='invalid'
        def archive_label(rows,names,operation=1):
            with ZipFile(io.BytesIO(),'w') as archive:
                for name in names:
                    archive.writestr(name,b'opaque')
                doc=dict(exportOperation={'id':operation},files=rows)
                report=reader['return_archive_summary'](archive,lambda _:('read',doc),{'id':1})
                if report['status']!='compared':
                    return report['status']
                assert report['currentInputProof'] is False
                return report['records']['native-refresh-writer.json']
        filename='native-refresh-writer.json'
        listed=dict(name=filename,present=True)
        absent=dict(name=filename,present=False,missingReason='not-created-or-not-retained')
        assert archive_label([listed],[filename])=='archived'
        assert archive_label([listed],[])=='selectedNotArchived'
        assert archive_label([absent],[])=='notRetained'
        assert archive_label([absent],[filename])=='archivedButNotSelected'
        assert archive_label([],[])=='notListed'
        assert archive_label([],[filename])=='unlistedMember'
        assert archive_label([listed,listed],[filename])=='invalidAvailability'
        assert archive_label([listed],[filename,filename.upper()])=='ambiguousOrEncrypted'
        assert archive_label([listed],[filename],True)=='unbound'
        with ZipFile(io.BytesIO(),'w') as archive:
            archive.writestr(filename,b'x')
            info=dict(copyComplete=True,sourceSizeKnown=True,destinationCreated=True,stage='copied',
                      sourceBytesAtOpen=1,successfulReadBytes=1,successfulWriteBytes=1)
            stage=dict(entry=filename,status='inspected',format='opaque-file',bytes=1,
                       evidenceScope='actual-staged-bytes-not-live-source',originalBytesRetained=True,
                       copyObservation=info)
            def sizes(*rows,identity=1):
                snapshot=dict(archiveAttemptContext=dict(exportOperation={'id':identity}),files=list(rows))
                report=reader['return_copy_sizes'](archive,lambda _:('read',snapshot),{'id':1},{filename:'archived'})
                return report.get('members',{}).get(filename,report['status'])
            assert sizes(stage)=='sizesMatch'
            assert sizes(stage,identity=True)=='unbound'
            assert sizes(stage,stage)=='ambiguousReceipt'
            assert sizes()=='missingReceipt'
            assert sizes(dict(stage,bytes=True))=='incompleteStage'
            assert sizes(dict(stage,bytes=2))=='stageSizeMismatch'
            assert sizes(dict(stage,copyObservation=None))=='stageMatchesCopyUnconfirmed'
            for field in ('sourceBytesAtOpen','successfulReadBytes','successfulWriteBytes'):
                for value,label in ((True,'invalidCopySizes'),(2,'copySizeMismatch')):
                    assert sizes(dict(stage,copyObservation={**info,field:value}))==label
        def envelopes(target,writer):
            with ZipFile(io.BytesIO(),'w') as archive:
                archive.writestr('target-return.json',target)
                archive.writestr('hidhide-cli-writer.json',json.dumps(writer))
                envelope_result=reader['return_envelopes'](archive,{n:'archived' for n in archive.namelist()},dict(writerPid=7,writerProcessCreation100ns='123'))
                assert 'private-binding' not in json.dumps(envelope_result)
                return envelope_result
        envelope=dict(schemaVersion=1,machineBinding='private-binding',revision=1)
        target_doc=json.dumps(dict(envelope,obligations=[]))
        idle=dict(envelope,active=None)
        assert envelopes(target_doc,idle)['bindingComparison']=='same'
        def parent_row(pid,birth):
            return dict(parent=dict(pid=pid,creationTime=birth))
        origins=[parent_row(7,'123'),parent_row(7,'124'),parent_row(8,'123'),
                 parent_row(True,'123'),parent_row(7,'0123'),parent_row(7,123),None]
        mixed_target=json.dumps(dict(envelope,obligations=[dict(origin=o) for o in origins]))
        parent_links=envelopes(mixed_target,dict(idle,active=origins[0]))['parentLinks']
        assert parent_links['target-return.json']==dict(sameExporter=1,samePidDifferentBirth=1,
                                                       differentPid=1,invalidParent=4)
        assert parent_links['hidhide-cli-writer.json']=={'sameExporter':1}
        assert reader['return_parent_links']([origins[0]],{})=={'unknownExporter':1}
        assert envelopes(target_doc,dict(idle,machineBinding='other'))['bindingComparison']=='different'
        for envelope_raw,label in ((target_doc.replace('{','{"revision":1,',1),'unreadableOrInvalid'),
                          (json.dumps(dict(envelope,obligations=[],revision=True)),'unreadableOrInvalid'),
                          (json.dumps(dict(envelope,obligations=[],schemaVersion=3)),'unknownSchema'),
                          (' '*65537,'overReadBudget')):
            envelope_result=envelopes(envelope_raw,idle)
            assert envelope_result['shapes']['target-return.json']==label and envelope_result['bindingComparison']=='insufficient'
        classify_restore=reader['quarantine_restore_bucket']
        restore_row=dict(reason='quarantine-endpoint-absent',hostAlive=False,hostTransportFault=True,
                         virtualEndpointAbsent=False,unhideAttempted=True,unhideSent=True,
                         ownedConfigurationReturned=False,targetsChecked=2,remaining=0,unknown=0,missingIdentity=0)
        assert classify_restore(restore_row)=='twoCheckedUnhideSentNoRemainingEndpointUnproven'
        assert classify_restore(dict(restore_row,reason='manual')) is None
        assert classify_restore(dict(restore_row,unknown=1))=='unresolvedPaths'
        assert classify_restore(dict(restore_row,remaining=False))=='incomplete'
        assert classify_restore(dict(restore_row,virtualEndpointAbsent=True))=='otherNotReturned'
        assert classify_restore(dict(restore_row,ownedConfigurationReturned=True))=='reportedReturned'
        track_restore=reader['quarantine_readback_run']
        clear=dict(restore_row,transactionId='t',powerGeneration=1,powerLifecycle='ready',
                   scope='transaction-targets',configReadback='not-hidden',visibilityVia='cli-fallback',
                   commandResult='cli-fallback-accepted',status='release-unproven',externalAccess='unverified',
                   physicalReturnObserved='UNKNOWN',durablePhysicalSettlementAttempted=False,
                   durablePhysicalSettlementComplete=False)
        stats_restore=reader['Counter']()
        last_restore=None
        for event in (clear,clear,dict(clear,powerGeneration=2),dict(clear,powerGeneration=2,transactionId='s')):
            last_restore=track_restore(event,last_restore,stats_restore)
        assert stats_restore==dict(rows=4,runs=3,longestRun=2)
        for change in (dict(scope='primary-device-only'),dict(configReadback='UNKNOWN'),
                       dict(commandResult='cli-fallback-failed'),dict(remaining=1),dict(powerGeneration=True),
                       dict(durablePhysicalSettlementAttempted=True),dict(transactionId='')):
            assert track_restore(dict(clear,**change),last_restore,stats_restore) is None
        pending_probe=dict(event='input-host-quarantine-endpoint-probe',writerPid=7,pid=7,
                           writerProcessCreation100ns='123',powerGeneration=1,producerPowerGeneration=1,
                           hostTupleKnown=True,powerLifecycle='ready',runId='r',hostInstanceId='h',epoch=1,
                           virtualEndpointAbsentScope='PS-return-proof-pending',virtualEndpointAbsent=False)
        positive_probe=dict(pending_probe,virtualEndpointAbsentScope='PS-retired-target-PnP',virtualEndpointAbsent=True)
        restore_event=dict(clear,event='hidhide.p-hid-restore',pid=7,writerPid=7,
                           writerProcessCreation100ns='123',virtualEndpointAbsentScope='xinput-plane')
        def probe_count(*events,metric='afterPendingThenPnpWithXinputUnproven'):
            stats=reader['Counter']()
            with ZipFile(io.BytesIO(),'w') as archive:
                archive.writestr('virtual-gamepad.log','\n'.join(map(json.dumps,events)))
                assert reader['cli_settlements'](archive,(7,'123'),readback_runs=stats)[0]=='observed'
            return stats[metric]
        assert probe_count(pending_probe,positive_probe,restore_event,restore_event)==1
        assert probe_count(positive_probe,pending_probe,restore_event)==0
        assert probe_count(pending_probe,positive_probe,dict(restore_event,powerGeneration=2))==0
        for change in (dict(hostInstanceId='other'),dict(epoch=True),dict(runId='new'),
                       dict(producerPowerGeneration=2),dict(virtualEndpointAbsent=False)):
            assert not probe_count(pending_probe,dict(positive_probe,**change),restore_event)
        def settlements(*events):
            with ZipFile(io.BytesIO(),'w') as archive:
                archive.writestr('virtual-gamepad.log','\n'.join(map(json.dumps,events)))
                return reader['cli_settlements'](archive,(7,'123'))
        settled=dict(event='hidhide-cli-writer',writerPid=7,writerProcessCreation100ns='123',
                     pid=7,phase='settled',reason='exact-owned-CLI-root-and-subtree-exited',
                     attemptId='a',childPid=8,childBirth='124',writerReadSettlementV1='dev-list')
        receipts8=[]
        for index8,kind8 in enumerate(('dev-list','cloak-state','dev-unhide','dev-unhide',
                                       'dev-list','app-list','cloak-state','inv-state')):
            event8=dict(settled,attemptId='a'+str(index8),childPid=80+index8,
                        writerReadSettlementV1=kind8,powerGeneration=1,powerLifecycle='ready')
            if kind8=='dev-unhide':
                del event8['writerReadSettlementV1']
                event8.update(writerResidentSettlementV1='normal-other-command',writerNormalCommandV1=kind8)
            receipts8.append(event8)
        full8=[pending_probe,*receipts8[:2],positive_probe,*receipts8[2:],restore_event]
        def count8(events):
            return probe_count(*events,metric='orderedEightDistinctCliReceipts')
        assert count8(full8)==count8(full8+full8)==1
        for i8 in range(len(full8)):
            assert count8(full8[:i8]+full8[i8+1:])==0
        for wrong8 in (dict(full8[5],powerGeneration=2),dict(full8[5],childPid=82),full8[4]):
            assert count8(full8[:5]+[wrong8]+full8[6:])==0
        assert count8(full8[:3]+[full8[4],full8[3]]+full8[5:])==0
        with ZipFile(io.BytesIO(),'w') as archive:
            archive.writestr('virtual-gamepad.log','\n'.join(map(json.dumps,full8+full8)))
            windows8=[]
            observed8=reader['cli_settlements'](archive,(7,'123'),readback_runs=reader['Counter'](),windows=windows8)
            assert len(windows8)==1
            for mask8 in range(256):
                previous8={t:observed8[1][t] for j,t in enumerate(windows8[0]) if mask8>>j&1}
                overlap8=reader['cli_overlap'](previous8,observed8,windows8)['orderedEightOverlap']
                pattern8=''.join('S' if mask8>>j&1 else 'N' for j in range(8))
                assert overlap8['sharedOrNewByPosition']=={pattern8:1}
                assert sum(overlap8['newReceipts'].values())==8-mask8.bit_count()
                assert not overlap8['newOutsideCompleteWindows']
            changed8=dict(previous8)
            changed8[windows8[0][0]]=((8,'999'),'dev-list')
            assert 'orderedEightOverlap' not in reader['cli_overlap'](changed8,observed8,windows8)
        def read_boundary(events8,member8='virtual-gamepad.log'):
            with ZipFile(io.BytesIO(),'w') as archive:
                archive.writestr(member8,'\n'.join(map(json.dumps,events8)))
                edge8={}
                blocks8=[]
                result8=reader['cli_settlements'](archive,(7,'123'),readback_runs=reader['Counter'](),
                                                  windows=blocks8,boundary=edge8)
                return result8,blocks8,edge8
        all8,blocks8,edge8=read_boundary(full8)
        for step8 in range(1,9):
            partial8=full8[:step8+1+(step8>2)]
            observed_partial,_,partial_edge=read_boundary(partial8)
            assert len(partial_edge['tail'][1])==step8
            assert not read_boundary(partial8,'virtual-gamepad.log.1')[2]
            def joined8(tail8):
                return reader['cli_overlap'](observed_partial[1],all8,blocks8,
                       prior_tail=tail8,boundary=edge8)['exportBoundary']['previousTailNowCompleteSteps']
            assert joined8(partial_edge['tail'])==step8
            assert joined8((None,partial_edge['tail'][1]))==0
            partial_stats=reader['cli_overlap']({},observed_partial,[],boundary=partial_edge)['exportBoundary']
            assert sum(partial_stats['newInTail'].values())==step8
            assert not partial_stats['newOutsideWindowsAndTail']
        position8=reader['cli_export_position'](dict(id='7-99-9',startedTickMs='99'))
        assert position8==(99,9)
        def ordered8(now,seq):
            return reader['cli_ordered_overlap']((position8,observed_partial[1],partial_edge['tail']),
                                                  all8,blocks8,edge8,(now,seq))
        assert ordered8(100,10)['exportBoundary']['previousTailNowCompleteSteps']==8
        for tick8,seq8,reason8 in ((99,9,'repeatedExport'),(99,10,'nonIncreasingExport'),
                                   (98,10,'nonIncreasingExport'),(100,8,'nonIncreasingExport'),
                                   (100,9,'nonIncreasingExport'),(100,11,'sameWriterOrdinalGap')):
            delta8=ordered8(tick8,seq8)
            assert delta8['comparison']==reason8 and 'exportBoundary' not in delta8
            assert ('onlyInCurrent' in delta8)==(seq8==11)
        cleanup_only=dict(settled,writerResidentSettlementV1='cleanup')
        for field in ('writerReadSettlementV1','childPid','childBirth'):
            del cleanup_only[field]
        assert settlements(cleanup_only)==('observed',{})
        one=settlements(settled,settled,dict(settled,writerProcessCreation100ns='122'))
        assert one[0]=='observed' and len(one[1])==1
        assert settlements(settled,dict(settled,childBirth='125'))[0]=='conflictingAttempt'
        assert settlements(dict(settled,writerNormalCommandV1='dev-unhide'))[0]=='invalidReceipt'
        two=settlements(settled,dict(settled,attemptId='b',childBirth='125'))
        delta_cli=reader['cli_overlap'](one[1],two)
        assert delta_cli['overlap']==1 and delta_cli['onlyInCurrent']=={'dev-list':1}
        attempt=reader['return_writer_attempt']
        reserved=dict(origins[0],attemptId='a',jobName='Local'+chr(92)+'YMCC.HidHide.Cli.a',
                      stage='reserved',child=None)
        allowed=dict(reserved,stage='may-run',child=origins[1]['parent'])
        assert attempt(reserved,False)=='reserved' and attempt(allowed,False)=='may-run'
        for bad in (dict(allowed,child=None),dict(allowed,stage='reserved'),dict(allowed,jobName='x'),
                    dict(allowed,child=dict(pid=7,creationTime='0123')),dict(reserved,extra=True)):
            assert attempt(bad,False)=='invalidAttempt'
        device_id=chr(92).join(('HID','ABC','123'))
        refresh=dict(origins[0],attemptId='a',jobName='Local'+chr(92)+'YMCC.Native.Refresh.a',
                     physicalRoot=device_id,deviceInstanceId=device_id,locationPaths=['USB'],child=None)
        assert attempt(refresh,True)=='noChildRecorded'
        assert attempt(dict(refresh,child=allowed['child']),True)=='childRecorded'
        text_ok=reader['host_text']
        assert text_ok('🎮'*4,8) and not text_ok('🎮'*4,7)
        assert not text_ok('A'+chr(128),8)
        for invalid in ('\ud800','\udfff','A\ud800B'):
            assert not text_ok(invalid,128)
            assert attempt(dict(refresh,locationPaths=['USB',invalid]),True)=='invalidAttempt'
            invalid_binding=envelopes(target_doc,dict(idle,machineBinding=invalid))
            assert invalid_binding['bindingComparison']=='insufficient'
            assert invalid_binding['shapes']['hidhide-cli-writer.json']=='unreadableOrInvalid'
        for n,expected in [(1024,'different'),(1025,'insufficient')]:
            assert envelopes(target_doc,dict(idle,machineBinding='🎮'*n))['bindingComparison']==expected
        assert attempt(dict(refresh,locationPaths=['🎮'*256]),True)=='noChildRecorded'
        for locations in ([],['x']*17,['x'*1025],[chr(128)],['🎮'*256+'a']):
            assert attempt(dict(refresh,locationPaths=locations),True)=='invalidAttempt'
        summarize=reader['return_path_summary']
        root_id=chr(92).join(('HID','ABC','123'))
        origin=dict(parent=origins[0]['parent'],host=origins[1]['parent'],physicalRoot=root_id,
                    transactionId='t',hostInstanceId='h',runId='r',targetId='g',epoch=1,persona='steamdeck')
        path_row=dict(instanceId=root_id,stage='may-have-issued')
        group=dict(origin=origin,paths=[path_row])
        assert summarize([group],'local')['pathStages']=={'may-have-issued':1}
        other_target=dict(origin=dict(origin,transactionId='other'),paths=[],targetMayExist=True)
        assert summarize([group,other_target],'local')['obligationRoles']==dict(
            pathsWithoutTarget=1,targetWithoutPaths=1)
        assert summarize([dict(group,targetMayExist=True)],'local')['obligationRoles']==dict(pathsAndTarget=1)
        hide=dict(group,paths=[dict(path_row,stage='hide-may-have-issued')])
        assert summarize([dict(hide,origin=dict(origin,cliWriterProtocol=1))],
                         'windows-machine-guid:test')['pathStages']=={'hide-may-have-issued':1}
        ps_ids=[chr(92).join(('hid','ABC',str(i))) for i in range(129)]
        ps_pin=dict(sdkRootInstanceId=root_id,hidInstanceIds=ps_ids[:1],bindingGeneration=1)
        ps_group=dict(origin=dict(origin,persona='dualsense-edge',physicalRoot=''),paths=[],acceptedPsPin=ps_pin)
        assert summarize([ps_group],'local')['obligationRoles']=={'pinOnly':1}
        assert reader['return_ledger_pin'](dict(ps_pin,hidInstanceIds=ps_ids[:128],bindingGeneration=2**64-1))
        for change in (dict(installWitness=None),dict(extra=1),dict(sdkRootInstanceId='bad'),
                       *(dict(bindingGeneration=v) for v in (True,0,-1,2**64,'1')),
                       *(dict(hidInstanceIds=v) for v in ([],ps_ids,ps_ids[0],[None],
                         [ps_ids[0],ps_ids[0].upper()],[ps_ids[0].replace('hid','USB')]))):
            assert summarize([dict(ps_group,acceptedPsPin=dict(ps_pin,**change))],'local')['status']=='invalidOriginOrPath'
        for bad in (dict(group,eliteCreateProof={}),dict(group,extra=True),
                    dict(group,origin=dict(origin,extra=True)),
                    dict(group,origin=dict(origin,persona='dualsense-edge'),acceptedPsPin=dict(installWitness={})),
                    hide,dict(group,paths=[]),dict(group,origin=dict(origin,epoch=True)),
                    dict(group,paths=[path_row,dict(path_row,instanceId=root_id.lower())]),
                    dict(group,paths=[dict(path_row,stage='unknown')]),dict(group,targetMayExist=1)):
            assert summarize([bad],'local')=={'status':'invalidOriginOrPath'}
        assert summarize([group,group],'local')=={'status':'invalidOriginOrPath'}
        ledger=dict(schemaVersion=1,revision=1,machineBinding='local',obligations=[group])
        for extra,bom in (({},True),({'psReclaimBoot':'x'},False),({'eliteReclaim':'may-have-issued'},False),
                          ({'unknown':1},False),({},False)):
            with ZipFile(io.BytesIO(),'w') as saved:
                payload=json.dumps(dict(ledger,**extra)).encode()
                saved.writestr('target-return.json',(bytes([239,187,191]) if bom else b'')+payload)
                seen_ledger={}
                reader['return_envelopes'](saved,{'target-return.json':'archived'},{},observation=seen_ledger)
                assert ('target' in seen_ledger)==(not bom and not extra)
        compare_revision=reader['adjacent_return_revision']
        listed=('a',7,2,b'x')
        assert compare_revision(listed,listed)=='sameRecord'
        assert compare_revision(listed,('a',7,2,b'y'))=='sameRevisionDifferentBytes'
        assert compare_revision(listed,('a',8,0,b'z'))=='higherRevisionNowEmpty'
        assert compare_revision(listed,('b',8,0,b'z'))=='differentBinding'
        assert compare_revision(listed,('a',6,0,b'z'))=='lowerRevision'
        assert compare_revision(None,listed)==compare_revision(listed,None)=='noComparablePair'
        overlap=reader['return_transaction_overlap']
        old_set=((7,'123'),(999,9),('a',7,2,b'x',dict.fromkeys([b'a',b'b'],b'origin')))
        for ids,shared in (((b'a',b'b'),2),((b'b',b'c'),1),((b'c',b'd'),0)):
            current_set=('a',8,2,b'y',dict.fromkeys(ids,b'origin'))
            assert overlap(old_set,current_set,'higherRevisionStillListed')==dict(
                shared=shared,previousOnly=2-shared,currentOnly=2-shared,sameOrigin=shared,sameTokenDifferentOrigin=0)
            assert overlap(old_set,current_set,'noComparablePair') is None
            assert overlap(old_set,('b',*current_set[1:]),'higherRevisionStillListed') is None
        keys=reader['return_obligation_keys']
        def origin_keys(o):
            return keys([dict(group,origin=o)])[0]
        baseline=origin_keys(origin)
        assert baseline==origin_keys(dict(reversed(list(dict(origin,cliWriterProtocol=0).items()))))
        for change in (dict(cliWriterProtocol=1),dict(physicalRoot=root_id.lower()),dict(epoch=2),
                       dict(host=dict(origin['host'],creationTime='987654321')),
                       dict(parent=dict(origin['parent'],creationTime='987654321')),
                       dict(hostInstanceId='other'),dict(targetId='other'),dict(runId='other'),dict(persona='elite')):
            prior=((7,'123'),(999,9),('a',7,1,b'x',baseline))
            now=('a',8,1,b'y',origin_keys(dict(origin,**change)))
            assert overlap(prior,now,'higherRevisionStillListed')==dict(shared=1,previousOnly=0,
                currentOnly=0,sameOrigin=0,sameTokenDifferentOrigin=1)
        def path_keys(token,stage,*names):
            return keys([dict(origin=dict(transactionId=token,persona='elite' if token=='old' else 'steamdeck',
                physicalRoot=chr(92).join(('HID','VID_1234','abc' if token=='old' else 'ghi'))),paths=[
                dict(instanceId=chr(92).join(('HID','VID_1234',name)),stage=stage) for name in names])])[1]
        first_paths=path_keys('old','reservation','Abc','DEF')
        next_paths=path_keys('new','may-have-issued','ABC','ghi')
        carry=reader['return_carry_constraints']
        def ledger_view(*items):
            return ('local',1,len(items),b'x',*keys(items))
        inherited=ledger_view(group)
        changed=dict(group,origin=dict(origin,transactionId='next',persona='elite'),
                     paths=[dict(path_row,instanceId=root_id.lower())])
        conflict=carry(inherited,ledger_view(changed))
        no_witness_changes=dict(pinRewrites=0,sameOriginPinAdditions=0,sameOriginTargetAdditions=0)
        assert conflict==dict(originRewrites=0,crossOriginPaths=1,sameOriginStageUpgrades=0,**no_witness_changes)
        rewritten=ledger_view(dict(group,origin=dict(origin,epoch=2)))
        assert carry(inherited,rewritten)==dict(originRewrites=1,crossOriginPaths=0,sameOriginStageUpgrades=0,**no_witness_changes)
        pinned=dict(group,origin=dict(origin,persona='dualsense-edge'),
                    acceptedPsPin=dict(ps_pin,hidInstanceIds=ps_ids[:2]),targetMayExist=True)
        full_view=ledger_view(pinned)
        bare_view=ledger_view(dict(pinned,acceptedPsPin=None,targetMayExist=False))
        max_view=(*bare_view[:1],2**64-1,*bare_view[2:])
        diff=carry(full_view,max_view)
        assert diff['sameOriginPinAdditions']==diff['sameOriginTargetAdditions']==1
        assert diff['revisionOverflow'] and diff['revisionBumpRequired']
        assert not carry(bare_view,full_view)['revisionBumpRequired']
        assert not carry(bare_view,max_view)['revisionOverflow']
        for pin_change in (dict(bindingGeneration=2),dict(sdkRootInstanceId=root_id.lower()),
                           dict(hidInstanceIds=ps_ids[:2][::-1])):
            altered=ledger_view(dict(pinned,acceptedPsPin=dict(pinned['acceptedPsPin'],**pin_change)))
            diff=carry(full_view,altered)
            assert diff['pinRewrites']==1 and 'revisionBumpRequired' not in diff
        for field,value in [('acceptedPsPin',None),('targetMayExist',False)]:
            assert carry(full_view,ledger_view(dict(pinned,**{field:value})))['revisionBumpRequired']
        reserved=ledger_view(dict(group,paths=[dict(path_row,stage='pre-dispatch-reservation')]))
        assert carry(inherited,reserved)['sameOriginStageUpgrades']==1
        assert carry(reserved,inherited)['sameOriginStageUpgrades']==0
        def carry_batch(start,n):
            return dict(group,paths=[dict(path_row,instanceId=root_id+str(i)) for i in range(start,start+n)])
        assert not carry(ledger_view(carry_batch(0,16)),ledger_view(carry_batch(16,16)))['originPathLimitExceeded']
        assert carry(ledger_view(carry_batch(0,17)),ledger_view(carry_batch(17,16)))['originPathLimitExceeded']
        def carry_groups(start,n,width):
            return ledger_view(*(dict(carry_batch(32*i,width),origin=dict(origin,transactionId=str(i)))
                                 for i in range(start,start+n)))
        assert carry(carry_groups(0,8,1),carry_groups(8,9,1))['originLimitExceeded']
        assert not carry(carry_groups(0,2,32),carry_groups(2,2,32))['pathLimitExceeded']
        assert carry(carry_groups(0,1,1),carry_groups(1,4,32))['pathLimitExceeded']
        path_diff=reader['return_path_overlap']
        assert path_diff(first_paths,next_paths)==dict(shared=1,previousOnly=1,currentOnly=1,
            differentTransaction=1,differentStage=1,differentPersona=1,rootInBoth=0,changedRootRole=1)
        assert path_diff(first_paths,first_paths)==dict(shared=2,previousOnly=0,currentOnly=0,
            differentTransaction=0,differentStage=0,differentPersona=0,rootInBoth=1,changedRootRole=0)
        assert path_diff(first_paths,{})['previousOnly']==2
        assert path_diff({},next_paths)['currentOnly']==2
        compare_exports=reader['compare_return_exports']
        history7=((7,'123'),(999,9),listed)
        cleared7=('a',8,0,b'z')
        def compare7(position7,value7=cleared7,writer7=(7,'123')):
            return compare_exports(history7,writer7,position7,value7)
        assert compare7((999,9),listed)==('repeatedExport','noComparablePair',history7)
        assert compare7((999,9))==('conflictingRepeatedExport','noComparablePair',None)
        assert compare7((998,10))==('nonIncreasingExport','noComparablePair',None)
        assert compare7((1000,10))[:2]==('adjacentSameWriter','higherRevisionNowEmpty')
        assert compare7((1000,12))[0]=='sameWriterOrdinalGap'
        assert compare7((1,1),writer7=(7,'456'))[0]=='differentWriterInputOrderOnly'
        assert compare7((1000,10),None)==('unqualified','noComparablePair',None)
        def empty_history(records,seen,**options):
            with ZipFile(io.BytesIO(),'w') as archive:
                archive.writestr('monitor-detail.log','\n'.join(map(json.dumps,records)))
                return reader['fps_history'](archive,(7,'123'),snapshot,seen,**options)['newEmptyKernelPredecessor']
        empty=dict(base,kernelEvents=0)
        assert empty_history([follow(10,101,lost=0,**empty),follow(11,102,lost=1,**empty)],{})['changedLossCounter']==1
        batch_seen={}
        first=follow(10,101,**empty)
        for next_position,next_writer,expected_pair in (
                ((101,2),(7,'123'),True),((101,3),(7,'123'),False),((99,2),(7,'123'),False),
                ((100,1),(7,'123'),False),((101,2),(7,'124'),False)):
            dedup={}
            ctx=dict(order='noPreviousExport',prior={})
            empty_history([first],dedup,pm_context=ctx)
            label8,rows8=reader['pm_history_scope'](((7,'123'),(100,1),ctx['current']),next_writer,next_position)
            verdict=empty_history([follow(11,102,**empty)],dedup,pm_context=dict(order=label8,prior=rows8))
            assert verdict=={('adjacentEmpty' if expected_pair else 'noActivePredecessor'):1}
            assert not empty_history([first],dedup,pm_context=dict(order=label8,prior={}))
        assert empty_history([first],batch_seen)=={'noActivePredecessor':1}
        assert empty_history([follow(11,102,**empty)],batch_seen)=={'adjacentEmpty':1}
        assert not empty_history([first,follow(11,102,**empty)],batch_seen)
        for seq,clock,bound,label in ((11,101,100,'repeatedClock'),(11,100,100,'backwardsClock'),
                                      (11,103,102,'differentBinding'),(12,103,100,'noActivePredecessor')):
            boundary_seen={}
            empty_history([first],boundary_seen)
            assert empty_history([follow(seq,clock,bindingQpc=str(bound),**empty)],boundary_seen)=={label:1}
        gates=reader['pm_submit_gates']
        counts=(60,53,0,0)
        assert gates({},counts)=='failedUnknown/rateMissing'
        assert gates({},(0,None,None,None))=='failedClearInferred/rateMissing'
        assert gates(dict(isLost=1,presentFailed=0),(None,2,None,None))=='invalid'
        assert gates(dict(lost=0),counts)=='failedUnknown/rateMissing'
        for lost_bits in range(16):
            for failed_bits in range(16):
                union=(lost_bits|failed_bits).bit_count()
                inferred=gates(dict(isLost=lost_bits.bit_count()),(4,union,0,0))
                expected=('failedClearInferred' if not union else
                          'failedVetoInferred' if failed_bits & ~lost_bits else 'failedUnknown')
                assert inferred==expected+'/rateMissing'
        for bad in (dict(kernelMatched=0),dict(kernelConflict=True),dict(kernelOverflow=True),
                    dict(kernelEvents=1,kernelForeign=1),dict(kernelNoWindow=2048),
                    dict(kernelMatched=None),dict(kernelEvents=False),dict(kernelConflict=0)):
            packet=dict(bad,kernelSubmitFps=60)
            assert batch(packet)=='invalid' and gates(packet,counts)=='invalid'
        assert gates(dict(kernelEvents=1,kernelMatched=0,kernelForeign=0,kernelNoWindow=0,
                          kernelConflict=False,kernelOverflow=False,kernelSubmitFps=60),counts)=='invalid'
        assert batch(dict(kernelEvents=2,kernelForeign=1,kernelSubmitFps=60))=='partial'
        assert batch(dict(kernelOverflow=True))=='partial'
        assert gates(dict(presentFailed=0,isLost=53,kernelSubmitFps=None),counts)=='failedClear/rateNotReady'
        assert gates(dict(presentFailed=1,isLost=53,kernelSubmitFps=60),counts)=='failedVeto/rateReported'
        assert gates(dict(presentFailed=0,isLost=52),counts)=='invalid'
        for rate in (True,0,-1,5.999,float('nan'),float('inf'),'60'):
            assert gates(dict(kernelSubmitFps=rate),counts)=='invalid'
        candidates=reader['pm_recent_candidates']
        # Exhaust all overlap patterns for three events, including stale-but-not-too-old.
        from itertools import product
        for failed,wrong,zero,old,recent in product(range(8),repeat=5):
            if old & recent:
                continue
            counts=tuple(x.bit_count() for x in (7,failed,wrong,old))
            actual=(recent & ~(failed|wrong|zero)).bit_count()
            label='recentAfterBinding' if recent else 'olderThanOneSecond'
            low,high=candidates(counts,zero.bit_count(),label)
            assert low<=actual<=high
        assert candidates((3,0,0,2),0,'recentAfterBinding')==(1,1)
        assert candidates((3,0,0,3),0,'recentAfterBinding')=='invalid'
        assert candidates((3,0,0,0),None,'recentAfterBinding')==(0,3)
        assert candidates((3,0,0,0),0,'roundedBoundary')==(0,3)
        assert candidates((3,0,0,0),0,'beforeBinding')==(0,0)
        window=reader['pm_newest_window']
        timing=dict(sampleQpc='30000001',bindingQpc='10000001',qpcHz=10000000)
        for age,label in [(None,'unknown'),(False,'invalid'),(-1,'invalid'),(float('nan'),'invalid'),
                          (999.999,'recentAfterBinding'),(1000,'roundedBoundary'),
                          (1000.001,'olderThanOneSecond'),(2000.001,'beforeBinding')]:
            assert window(dict(timing,newestSubmitAgeMs=age),(12,11,0,0))==label
        for binding,label in [('29000000','roundedBoundary'),('29000010','beforeBinding'),
                              ('28999990','recentAfterBinding'),('30000002','invalid')]:
            assert window(dict(timing,bindingQpc=binding,newestSubmitAgeMs=100),(1,0,0,0))==label
        assert window({},(0,0,0,0))=='noEvents'
        assert window(dict(timing,qpcHz=0,newestSubmitAgeMs=1),(1,1,0,0))=='invalid'
        assert result['newActiveNoTargetNewestSubmitWindow']=={'allFailedOrLost':{'unknown':1}}
        trace = reader['pm_trace_status']
        assert trace(dict(flushCode=997, lost=0)) == 'flush997TraceLossZero'
        assert trace(dict(flushCode=5, lost=2**64-1)) == 'flushOtherTraceLossNonzero'
        assert trace(dict(flushCode=0, isLost=0)) == 'unknown'
        for invalid in (dict(flushCode=True), dict(flushCode=2**32), dict(lost=-1), dict(lost=2**64)):
            assert trace(invalid) == 'invalid'
        split = reader['pm_failure_split']
        assert split(dict(lost=0, presentFailed=2), (3, 2, 0, 0)) == 'unknown'
        for bad in (True, -1, 3, 2**64):
            assert split(dict(isLost=bad, presentFailed=2), (3, 2, 0, 0)) == 'invalid'
        assert split(dict(isLost=1, presentFailed=1), (3, 3, 0, 0)) == 'invalid'
        for a in range(16):
            for b in range(16):
                pm = dict(isLost=a.bit_count(), presentFailed=b.bit_count())
                assert split(pm, (4, (a | b).bit_count(), 0, 0)) == (
                    (a & ~b).bit_count(), (b & ~a).bit_count(), (a & b).bit_count(), 4 - (a | b).bit_count())
        assert result['newActiveNoTargetEventSamples'] == {'allFailedOrLost': 1}
        with ZipFile(io.BytesIO(),'w') as gate_log:
            rows=[dict(pm_row,snapshot=dict(pm_row['snapshot'],seq=10+i),
                       presentMon=dict(state='no-target-events',gameEvents=n,failedOrLost=u,
                                       windowMismatch=0,tooOld=0)) for i,(n,u) in
                  enumerate([(0,0),(3,0),(3,3),(3,2)])]
            gate_log.writestr('monitor-detail.log','\n'.join(map(json.dumps,rows+rows)))
            gate_seen={}
            tab='newActiveNoTargetSubmitByEventSample'
            assert reader['fps_history'](gate_log,(7,'123'),snapshot,gate_seen)[tab]=={
                'zeroEvents':{'failedClearInferred/rateMissing':1},
                'notAllFailedOrLost':{'failedClearInferred/rateMissing':1,'failedUnknown/rateMissing':1},
                'allFailedOrLost':{'failedUnknown/rateMissing':1}}
            assert not reader['fps_history'](gate_log,(7,'123'),snapshot,gate_seen)[tab]
        assert result['newActiveNoTargetUnflaggedBounds'] == dict(boundedSamples=1,
            minObservations=0, maxObservations=0, samplesWithGuaranteedUnflagged=0)
        assert result['newActiveNoTargetNonzeroChainWithPoints'] == {'unknown': 1}
        address = reader['pm_address_bounds']
        assert result['newActiveNoTargetUnflaggedNonzeroAddress'] == dict(
            missingZeroChain=1, minObservations=0, maxObservations=0, excluded=1)
        assert address((60, 53, 0, 0), None) == (0, 7)
        assert address((60, 53, 0, 0), 0) == (7, 7)
        assert address((60, 53, 0, 0), 60) == (0, 0)
        assert address((None, 0, 0, 0), 0) == 'unknown'
        assert address('invalid', 0) == 'invalid'
        for bad in (True, -1, 4, 'invalid'):
            assert address((3, 0, 0, 0), bad) == 'invalid'
        # Enumerate all four masks on three events, hiding each marginal in turn.
        observed_address = {}
        for mask in range(1 << 12):
            flags = tuple((mask >> shift) & 7 for shift in (0, 3, 6, 9))
            size = 3 - (flags[0] | flags[1] | flags[2] | flags[3]).bit_count()
            for hidden in (None, 0, 1, 2, 3):
                key = tuple(None if i == hidden else flag.bit_count() for i, flag in enumerate(flags))
                observed_address.setdefault(key, set()).add(size)
        for key, sizes in observed_address.items():
            assert address((3, *key[:3]), key[3]) == (min(sizes), max(sizes))
        chain = reader['pm_chain_bounds']
        assert chain((5, 1, 0, 0), (1, 4)) == (2, 4)
        assert chain((5, 0, 0, 0), (5, 5)) == (0, 0)
        assert chain((5, 0, 0, 0), (0, 0)) == (0, 0)
        assert chain((5, 0, 0, 0), (False, 3)) == 'invalid'
        assert chain((5, 0, 0, 0), (None, 6)) == 'invalid'
        assert chain((5, 0, 0, 0), reader['pm_chain_evidence']({'gameChain':'0'})) == 'unknown'
        exclusion=reader['pm_chain_exclusion']
        stamp=(1,2,10,100,110)
        recent='recentAfterBinding'
        assert exclusion((51,29,0,21),None,recent,stamp)==(1,0)
        assert exclusion((55,40,0,0),3,recent,stamp)==(15,12)
        assert exclusion((55,40,0,0),0,recent,stamp)==(15,15)
        assert exclusion((55,40,0,0),0,recent,(*stamp[:-1],109)) is None
        assert exclusion((55,40,0,0),0,'unknown',stamp) is None
        assert exclusion((55,40,0,0),56,recent,stamp) is None
        assert exclusion((55,40,0,15),0,recent,stamp) is None
        bounds = reader['pm_unflagged_bounds']
        assert bounds('invalid') is None and bounds((3, 1, None, 0)) is None
        # Exhaust every possible overlap of three flags across four events.
        observed = {}
        for a in range(16):
            for b in range(16):
                for c in range(16):
                    key = (4, a.bit_count(), b.bit_count(), c.bit_count())
                    observed.setdefault(key, set()).add(4 - (a | b | c).bit_count())
        for key, sizes in observed.items():
            assert bounds(key) == (min(sizes), max(sizes))
        for args, expected in [({}, 'unknown'), (dict(gameEvents=0), 'zeroEvents'),
                               (dict(gameEvents=1), 'eventsFailureUnknown'),
                               (dict(gameEvents=2, failedOrLost=1), 'notAllFailedOrLost'),
                               (dict(gameEvents=True), 'invalid'), (dict(gameEvents=1, failedOrLost=2), 'invalid')]:
            assert reader['pm_target_bucket'](reader['pm_target_counts'](args)) == expected
        assert result['newAbsentByPresentMon'] == {'no-target-events': 1}
    with ZipFile(io.BytesIO(), 'w') as log:
        split_row = dict(pm_row, presentMon=dict(pm_row['presentMon'], isLost=2, presentFailed=2, lost=0, flushCode=0))
        for member in ('monitor-detail.log', 'monitor-detail.log.1'):
            log.writestr(member, json.dumps(split_row))
        history = reader['fps_history'](log, (7, '123'), snapshot, {})
        assert history['newActiveNoTargetTraceByEventSample'] == {'allFailedOrLost': {'flushZeroTraceLossZero': 1}}
        assert history['newActiveNoTargetFailureObservations'] == dict(
            unionSamples=1, gameEvents=3, failedOrLost=3, samples=1, lostOnly=1, failedOnly=1, both=1, neither=0)
    with ZipFile(io.BytesIO(), 'w') as log:
        fps=dict(fpsSource='hwinfo-presented',fpsObservedAt=100,fpsValidUntil=200,
                 fps=60,pid=42,processCreated='123')
        rows=[]
        for seq,(clock,packet,zero) in enumerate(((199,fps,0),(200,fps,0),(99,fps,3),
                                                  (150,None,None),(150,{},0)),1):
            rows.append(dict(pm_row,observedAtMs=clock,snapshot=dict(snapshot,seq=seq,fps=packet),
                             presentMon=dict(state='no-target-events',gameEvents=3,failedOrLost=1,
                                             tooOld=0,windowMismatch=0,zeroChain=zero)))
        for name in ('monitor-detail.log','monitor-detail.log.1'):
            log.writestr(name,'\n'.join(map(json.dumps,rows)))
        prior={}
        key='newActiveNoTargetPublicationByEventAndAddress'
        history=reader['fps_history'](log,(7,'123'),snapshot,prior)
        assert history[key]=={'notAllFailedOrLost':{
            'guaranteed':{'hwinfo-presented':1,'expired':1,'incomplete':1},
            'excluded':{'future':1},'possibleOnly':{'absent':1}}},history[key]
        assert not reader['fps_history'](log,(7,'123'),snapshot,prior)[key]
    with ZipFile(io.BytesIO(), 'w') as log:
        # One sample key can recur with updated queue diagnostics. Exclude other writers.
        rows = [dict(pm_row, diagnosticCounters=dict(droppedIo=n)) for n in (2, 3, 3, True, -1, 2**64)]
        rows.append(dict(pm_row, writerPid=8, diagnosticCounters=dict(droppedIo=88)))
        log.writestr('monitor-detail.log', '\n'.join(map(json.dumps, rows)))
        log.writestr('monitor-detail.log.1', json.dumps(rows[1]))
        history = reader['fps_history'](log, (7, '123'), snapshot, {})
        assert history['samples'] == 1
        assert history['exportQueueObservations'] == dict(snapshotRows=dict(partial=4, invalid=3),
            cumulativeRanges=dict(droppedIo=dict(minSeen=2, maxSeen=3)))
    def check_rotation_proof():
        project=reader['rotation_failure_context']
        edges=[((1,1,1,n),values) for n,values in enumerate(((0,0,0),(1,1,0),(1,1,1)))]
        event=dict(stage='active-rename',tick=123,errorCode=32)
        ev=dict(status='reported',observed=True,fileFailures=1,first=event,last=event)
        assert project(edges,ev)['kind']=='sharingViolation'
        denied=dict(event,errorCode=5)
        assert project(edges,dict(ev,first=denied,last=denied))['kind']=='accessDenied'
        for bad in (dict(ev,last=denied),dict(ev,status='unbound'),dict(ev,fileFailures=2),
                    dict(ev,last=dict(event,tick=124)),dict(ev,observed=False)):
            assert project(edges,bad) is None
        edges[0]=(edges[0][0],(1,0,0))
        assert project(edges,ev) is None
    check_rotation_proof()
    def rotation_report(offset=2,foreign=False,drift=False):
        def marked(seq,fail,drop,rot):
            return dict(pm_row,snapshot=dict(pm_row['snapshot'],seq=seq),
                        diagnosticCounters=dict(fileFailures=fail,droppedIo=drop,rotations=rot,
                                                droppedQueueFull=0,droppedBusy=0,droppedGate=0))
        with ZipFile(io.BytesIO(),'w') as archive:
            backup=[marked(10,0,0,0)]
            if foreign:
                backup.append(dict(backup[0],writerPid=8))
            active=[marked(10+offset,1,1,0),marked(11+offset,1,2 if drift else 1,1)]
            archive.writestr('monitor-detail.log.1','\n'.join(map(json.dumps,backup)))
            archive.writestr('monitor-detail.log','\n'.join(map(json.dumps,active)))
            return reader['fps_history'](archive,(7,'123'),snapshot,{})
    assert rotation_report()['exportRotationBoundary']['interveningSequenceNumbers']==1
    assert 'exportRotationBoundary' not in rotation_report(foreign=True)
    assert 'exportRotationBoundary' not in rotation_report(drift=True)
    assert 'exportRotationBoundary' not in rotation_report(offset=0)
    queue_windows = {}
    for birth, lo, hi, added, span in [('123', 2, 3, 1, 1), ('123', 2, 3, 0, 1),
            ('123', 3, 5, 2, 3), ('123', 0, 2, 2, 5), ('123', 1, 4, 0, 5),
            ('124', 7, 7, 0, 0), ('124', 7, 8, 1, 1)]:
        h = dict(exportQueueObservations=dict(cumulativeRanges=dict(droppedIo=dict(minSeen=lo, maxSeen=hi))))
        reader['monitor_queue_progress'](h, (7, birth), queue_windows)
        delta = h['writerQueueProgress']['droppedIo']
        assert (delta['addedSpan'], delta['span']) == (added, span)
    assert reports[3]['fpsHistory']['malformedExamples'] == [dict(member='monitor-detail.log.1',
        line=1, utf8Bytes=1, reason='invalid-json-writer-unknown')]
    assert reports[2]['newHwinfoFailures'] == reports[2]['exportHwinfoFailures']
    assert not reports[3]['newHwinfoFailures']
    with ZipFile(io.BytesIO(), 'w') as log:
        log.writestr('monitor-detail.log', ('null\n'*10)+json.dumps(detail))
        issues = reader['fps_history'](log, (7, '123'), snapshot, {})
        assert issues['malformedLines'] == 10 and len(issues['malformedExamples']) == 8
    with ZipFile(io.BytesIO(), 'w') as empty:
        missing = reader['read_input'](empty, (7, '123'), 30)
        assert reader['input_window'](missing, 0, 30)['connectedSamples'] is None
        empty.writestr('input-capture.jsonl', json.dumps(samples[0]))
        single = reader['read_input'](empty, (7, '123'), 30)
        assert reader['input_window'](single, 0, 30)['axisChanges'] is None
        assert reader['input_window'](single, 10, 30)['connectedSamples'] == 0


def check_private_reports():
    project = Path(__file__).absolute().parent.parent
    boundary = runpy.run_path(str(project/'tools/fixtures/sleep_residency/output_scope.py'))
    def slot():
        return boundary['fixture_temporary_directory'](project, prefix='sd-memory-', single_slot=True)
    with slot() as directory:
        owned = Path(directory)
        assert owned.name=='sd-memory-slot'
        marker = owned/'owner.txt'
        marker.write_bytes(b'owned')
        # A stale ordinary file must stop the batch too. Probe inside our
        # own directory, never replace an actual standalone reservation.
        obstacle=owned/'probe-slot'
        obstacle.write_bytes(b'foreign')
        class Boundary:
            @staticmethod
            def error(message):
                raise ValueError(message)
        try:
            with boundary['_FixtureTemporaryDirectory'](Boundary,boundary['project_workspace'](project),
                    owned,'probe-',single_slot=True):
                raise AssertionError('occupied slot admitted')
        except RuntimeError as error:
            assert reader['rejection'](None,error)['reason']=='FIXTURE_STORAGE_PENDING_SCRATCH'
        assert obstacle.read_bytes()==b'foreign'
        try:
            with slot():
                raise AssertionError('second SDK scratch admitted')
        except RuntimeError as error:
            assert reader['rejection'](None,error)['reason']=='FIXTURE_STORAGE_PENDING_SCRATCH'
        assert marker.read_bytes()==b'owned'
    assert not owned.exists()
    with slot() as second:
        assert second==directory and not any(Path(second).iterdir())
    assert not owned.exists()
    # HMAxis projection and bit order are independent of the C# SDK report builder.
    import random
    import struct
    rng = random.Random(31)
    states = [struct.pack('<HB6f',b,h,*([v]*6)) for b,h,v in
              [(0,0,0.5),(1,1,0.0),(1024,8,1.0),(2047,2,0.25),(0,0,0.9)]]
    states += [struct.pack('<HB6f',1<<i,i%9,0,1,0.25,0.75,0.125,1) for i in range(11)]
    states += [struct.pack('<HB6f',rng.randrange(2048),rng.randrange(9),*[rng.random() for _ in range(6)])
               for _ in range(256)]
    sd = bytes([1,0,9,64])+bytes(60)
    edge = bytes(range(63))
    result = reader['replay_recorded_arguments']([sd,edge,sd,bytes(63),bytes([255])*63,edge,*states])
    assert result['reports']==278 and result['scope']=='private-memory-only'
    assert {k:v['reports'] for k,v in result['layouts'].items()}=={'sd64':2,'dualsense-edge':4,'elite-state':272}
    print(json.dumps(result))


def sample_field_trial(z, writer):
    """Compare physical and raw DEFLATE sizes. No output files, one sample of history."""
    import struct, zlib
    result = {}
    for name, info in reader['checked_log_group'](z, reader['CAPTURE_MEMBERS']).items():
        original, trial = zlib.compressobj(9,8,-15), zlib.compressobj(9,8,-15)
        raw_n = packed_n = compressed = trial_compressed = refs = samples = 0
        prior, decoded = {}, {}
        for line,raw in reader['_physical_log_records'](z,info):
            row = reader['field_json'](line)
            sample = (row.get('kind')=='sample' and reader['matches_writer'](row,writer)
                      and raw.endswith(b'\n'))
            encoded = bytearray([0])
            if sample:
                samples += 1
                spans = reader['capture_sample_field_bytes'](line,len(raw),{}, {})
                tokens = {}
                prefix = 3 if raw.startswith(b'\xef\xbb\xbf') else 0
                cursor = 0
                for key,start,end in spans:
                    if key not in ('event','testLane'):
                        continue
                    left = prefix + len(line[:start].encode())
                    right = left + len(line[start:end].encode())
                    token = raw[left:right]
                    tokens[key] = token
                    if samples%32!=1 and prior.get(key)==token and len(token)>5:
                        encoded[0]+=1
                        encoded.extend(struct.pack('<BI',int(key=='testLane'),left))
                        encoded.extend(raw[cursor:left])
                        cursor = right
                        refs += 1
                prior = tokens
                encoded.extend(raw[cursor:])
            else:
                encoded.extend(raw)
                if row.get('kind')=='sample':
                    prior.clear()
            # Frame length keeps arbitrary embedded punctuation and line endings intact.
            frame = struct.pack('<I',len(encoded))+encoded
            assert struct.unpack_from('<I',frame)[0]==len(frame)-4
            restored = bytearray()
            pos = 5
            for _ in range(frame[4]):
                kind,offset = struct.unpack_from('<BI',frame,pos)
                pos+=5
                count = offset-len(restored)
                assert count>=0
                restored.extend(frame[pos:pos+count])
                pos+=count
                restored.extend(decoded[('event','testLane')[kind]])
            restored.extend(frame[pos:])
            assert restored==raw
            text=bytes(restored).decode('utf-8-sig')
            parsed=reader['field_json'](text)
            if parsed.get('kind')=='sample':
                decoded={}
                if restored.endswith(b'\n') and reader['matches_writer'](parsed,writer):
                    decoded={key:text[a:b].encode() for key,a,b in
                             reader['capture_sample_field_bytes'](text,len(restored),{}, {})
                             if key in ('event','testLane')}
            raw_n+=len(raw)
            packed_n+=len(frame)
            compressed+=len(original.compress(raw))
            trial_compressed+=len(trial.compress(frame))
        assert raw_n==info.file_size
        result[name]=dict(samples=samples,references=refs,rawBytes=raw_n,trialBytes=packed_n,
                          deflateBytes=compressed+len(original.flush()),
                          trialDeflateBytes=trial_compressed+len(trial.flush()))
    return result


def imu_run_trial(z, writer, end, *, include_late=False):
    """Offline model only. Never emit an alternate product log or alter the ZIP."""
    import struct
    import zlib
    from itertools import repeat
    from hashlib import sha256
    result = {}
    header = struct.Struct('<BHI')
    admitted = reader['checked_log_group'](z, reader['CAPTURE_MEMBERS'])
    for name, info in admitted.items():
        original, restored = sha256(), sha256()
        before, after = zlib.compressobj(9,8,-15), zlib.compressobj(9,8,-15)
        plain_reader, trial_reader = zlib.decompressobj(-15), zlib.decompressobj(-15)
        plain_hash = sha256()
        total = packed = rows = blocks = longest = compressed = candidate = 0
        previous = None
        count = 0
        # Exercise the serialized stream without relying on frame boundaries.
        buffer = bytearray()
        def decode(chunk, final=False):
            buffer.extend(chunk)
            while buffer:
                if buffer[0]==0:
                    if len(buffer)<header.size:
                        break
                    _,n,size=header.unpack_from(buffer)
                    assert 2<=n<=65535 and 0<size<=4096
                    stop=header.size+size
                    if len(buffer)<stop:
                        break
                    body=buffer[header.size:stop]
                else:
                    stop=buffer.find(b'\n')+1
                    if not stop and not final:
                        break
                    n,stop=1,stop or len(buffer)
                    body=buffer[:stop]
                for line in repeat(body,n):
                    restored.update(line)
                del buffer[:stop]
            if final:
                assert not buffer

        def feed(encoded, inflater, consume):
            # Bound each decoded chunk. The trial only consumes the two
            # compressors above, never a serialized stream supplied by a log.
            while encoded:
                consume(inflater.decompress(encoded, 16384))
                encoded = inflater.unconsumed_tail

        def emit(data, copies):
            nonlocal packed, blocks, longest, candidate
            # A zero byte cannot start a valid UTF-8 JSON line. Frame only
            # profitable repeats; preserve all other rows byte for byte.
            if data.startswith(b'\x00'):
                raise ValueError('unexpected binary row')
            frame = header.pack(0,copies,len(data))+data if copies>1 else data
            packed += len(frame)
            encoded = after.compress(frame)
            candidate += len(encoded)
            feed(encoded, trial_reader, decode)
            blocks += 1
            longest = max(longest,copies)

        validator = reader['NeptuneImuFootprint']()
        # A separate physical-only trial can include complete lines copied
        # after export started. Never feed this validator into the field join.
        late_validator = reader['NeptuneImuFootprint']() if include_late else None
        with z.open(info) as stream:
            limit = reader['MAX_LOG_ROW_BYTES']
            while raw := stream.readline(limit+3):
                delimiter = 2 if raw.endswith(b'\r\n') else int(raw.endswith(b'\n'))
                if len(raw)-delimiter > limit:
                    raise ValueError('oversize log row')
                total += len(raw)
                rows += 1
                original.update(raw)
                encoded = before.compress(raw)
                compressed += len(encoded)
                feed(encoded, plain_reader, plain_hash.update)
                if raw == previous and count<65535:
                    count += 1
                    continue
                if previous is not None:
                    emit(previous,count)
                    previous = None
                row = reader['field_json'](raw)
                if (len(raw)<=4096 and isinstance(row,dict) and row.get('kind')=='controller-family-imu'
                        and row.get('family')=='neptune-hid' and reader['matches_writer'](row,writer)
                        and (validator.add(row,raw.decode('utf-8'),end) is not None or
                             (late_validator is not None and delimiter and type(row.get('t')) is int and
                              row['t']>end and late_validator.add(row,raw.decode('utf-8'),2**64-1) is not None))):
                    previous,count = raw,1
                else:
                    emit(raw,1)
        if previous is not None:
            emit(previous,count)
        plain_tail, trial_tail = before.flush(), after.flush()
        compressed += len(plain_tail)
        candidate += len(trial_tail)
        feed(plain_tail, plain_reader, plain_hash.update)
        feed(trial_tail, trial_reader, decode)
        for inflater in (plain_reader,trial_reader):
            assert inflater.eof and not inflater.unused_data and not inflater.unconsumed_tail
        decode(b'',final=True)
        assert packed<=total==info.file_size and original.digest()==restored.digest()==plain_hash.digest()
        # Compare like-for-like raw DEFLATE payloads only (not product ZIPs).
        # Leave ties and regressions on the original text path.
        selected = min(candidate, compressed)
        result[name]=dict(rows=rows,blocks=blocks,maxRun=longest,rawBytes=total,trialBytes=packed,
                          deflateBytes=compressed,trialDeflateBytes=candidate,roundTrip=True,
                          selectedPayload='runs' if candidate<compressed else 'original',
                          selectedDeflateBytes=selected,savedDeflateBytes=compressed-selected)
    return result


def imu_jsonl_trial(z,writer,*,trial_zip=None):
    """Model only identical singleton runs. Keep packed rows, tails and other writers intact."""
    import zlib
    result={}
    for name,info in reader['checked_log_group'](z,reader['CAPTURE_MEMBERS']).items():
        check=reader['NeptuneImuFootprint']()
        check.capped=True  # Validate rows without building the field report index.
        before,after=hashlib.sha256(),hashlib.sha256()
        baseline,trial=zlib.compressobj(9,8,-15),zlib.compressobj(9,8,-15)
        raw_bytes=encoded_bytes=rows=written=old_zip=new_zip=0
        payload=io.BytesIO() if trial_zip is not None else None
        pending=None
        count=0
        def emit(raw,n):
            nonlocal encoded_bytes,written,new_zip
            encoded=raw
            if n>1:
                assert 2<=n<=16
                marker=b'"neptuneCopiesV1":'+str(n).encode()+b','
                encoded=b'{'+marker+raw[1:]
                decoded=reader['field_json'](encoded)
                copies=decoded.pop('neptuneCopiesV1')
                assert copies==n and decoded==reader['field_json'](raw)
                # Check byte identity after expanding only the inserted marker.
                restored=b'{'+encoded[1+len(marker):]
                assert restored==raw
                for _ in range(copies):
                    after.update(restored)
            else:
                after.update(raw)
            encoded_bytes+=len(encoded)
            if payload is not None:
                if encoded_bytes>info.file_size:
                    raise ValueError('expanded trial member')
                payload.write(encoded)
            written+=1
            new_zip+=len(trial.compress(encoded))
        for line,raw in reader['_physical_log_records'](z,info):
            rows+=1
            raw_bytes+=len(raw)
            before.update(raw)
            old_zip+=len(baseline.compress(raw))
            if pending==raw and count<16:
                count+=1
                continue
            if pending is not None:
                emit(pending,count)
                pending=None
            if len(raw)<=4096 and raw.startswith(b'{') and raw.endswith(b'\n'):
                row=reader['field_json'](line)
                if (isinstance(row,dict) and reader['matches_writer'](row,writer)
                        and row.get('kind')=='controller-family-imu' and row.get('family')=='neptune-hid'
                        and 'neptuneCopiesV1' not in row and 'neptuneRevSeqV1' in row
                        and 'dps' in row and 'g' in row):
                    accepted=check.rows
                    check.add(row,line,2**64-1)
                    if check.rows==accepted+1:
                        pending,count=raw,1
                        continue
            emit(raw,1)
        if pending is not None:
            emit(pending,count)
        old_zip+=len(baseline.flush())
        new_zip+=len(trial.flush())
        assert before.digest()==after.digest() and raw_bytes==info.file_size and encoded_bytes<=raw_bytes
        if payload is not None:
            trial_zip.writestr(name,payload.getbuffer())
            payload.close()
        result[name]=dict(rows=rows,trialRows=written,rawBytes=raw_bytes,trialBytes=encoded_bytes,
            deflateBytes=old_zip,trialDeflateBytes=new_zip,expandedSingletonBytesMatch=True)
    return result


def imu_jsonl_replay(z,writer,end):
    """Run the actual field reader on both capture-only views, without disk output."""
    from zipfile import ZIP_DEFLATED
    def inspect_capture(archive):
        backlog={}
        reader['read_input'](archive,writer,end,backlog=backlog)
        state=backlog['neptuneImu']
        # Physical rows, offsets, packing counters and member sizes intentionally
        # change. They cannot serve as delivery or drop evidence in a trial.
        fields=('representedOffers','invalidRows','firstTick','lastTick','missingRevSeq',
                'distinctReportKeys','conflictingAxisKeysObserved','fingerprintLimitReached')
        logical={key:state[key] for key in fields}
        tail=state.get('afterExportTailModelV1',{})
        logical['lateDeclaredCopies']=tail.get('declaredCopies',0)
        logical['noticeRows']=backlog['noticeRows']
        return logical
    with io.BytesIO() as original,io.BytesIO() as candidate:
        with ZipFile(original,'w',compression=ZIP_DEFLATED) as before:
            for name,info in reader['checked_log_group'](z,reader['CAPTURE_MEMBERS']).items():
                with z.open(info) as src,before.open(name,'w') as dst:
                    while block:=src.read(65536):
                        dst.write(block)
        with ZipFile(candidate,'w',compression=ZIP_DEFLATED) as after:
            results=imu_jsonl_trial(z,writer,trial_zip=after)
        with ZipFile(original) as before,ZipFile(candidate) as after:
            expected=inspect_capture(before)
            actual=inspect_capture(after)
            assert expected==actual,(expected,actual)
            for name,values in results.items():
                assert after.getinfo(name).file_size==values['trialBytes']
                assert before.getinfo(name).file_size==values['rawBytes']
    return results,actual


def check_imu_runs():
    writer=(7,'123')
    row=dict(writerPid=7,writerProcessCreation100ns='123',kind='controller-family-imu',family='neptune-hid',
             t=10,capturedAt=9,powerGeneration=1,rawGeneration=3,sampleAgeMs=1,neptuneRevSeqV1=[17,0])
    def record(**change):
        return json.dumps(dict(row,**change)).encode()+b'\n'
    line=record()
    vector=dict(x=0.0,y=1,z=2)
    single=record(dps=vector,g=vector)
    packed=record(dps=vector,g=vector,neptuneCopiesV1=2)
    foreign=record(dps=vector,g=vector,writerPid=8)
    with ZipFile(io.BytesIO(),'w') as z:
        z.writestr('input-capture.jsonl.prev',single)
        z.writestr('input-capture.jsonl',single*17+packed*2+foreign*2+single+single.rstrip())
        old,active=imu_jsonl_trial(z,writer).values()
        assert old['trialRows']==1 and active['rows']==23 and active['trialRows']==8
        assert active['trialBytes']==active['rawBytes']-15*len(single)+len(b'"neptuneCopiesV1":16,')
        assert active['expandedSingletonBytesMatch']
        _,logical=imu_jsonl_replay(z,writer,30)
        assert logical['representedOffers']==24 and logical['lateDeclaredCopies']==0
        _,postcut=imu_jsonl_replay(z,writer,9)
        assert postcut['representedOffers']==0 and postcut['lateDeclaredCopies']==23
        # The unterminated tail above is a logical reader row but not a complete
        # physical line in the post-cut model. Check both sides in one rotation.
    with ZipFile(io.BytesIO(),'w') as z:
        later=record(t=31,capturedAt=30,dps=vector,g=vector)
        z.writestr('input-capture.jsonl.prev',single*16+later*17)
        z.writestr('input-capture.jsonl',later*4+packed)
        stats,split=imu_jsonl_replay(z,writer,30)
        assert split['representedOffers']==18 and split['lateDeclaredCopies']==21
        assert [v['trialRows'] for v in stats.values()]==[3,2]
    with ZipFile(io.BytesIO(),'w') as z:
        negative=record(dps=dict(vector,x=-0.0),g=vector)
        invalid=record(dps=dict(vector,x=False),g=vector)
        z.writestr('input-capture.jsonl',single+negative+invalid*2+single.replace(b'\n',b'\r\n')+single)
        untouched,=imu_jsonl_trial(z,writer).values()
        assert untouched['rows']==untouched['trialRows']==6
        assert untouched['rawBytes']==untouched['trialBytes']
    from unittest.mock import patch
    with ZipFile(io.BytesIO(),'w') as z:
        z.writestr('input-capture.jsonl.prev',line)
        z.writestr('input-capture.jsonl',line)
        z.getinfo('input-capture.jsonl').file_size = reader['LOG_MEMBER_LIMIT']+1
        with patch.object(z,'open',side_effect=AssertionError('trial opened rejected pair')):
            try:
                imu_run_trial(z,writer,30)
            except ValueError as error:
                assert error.capture_size_warning['overBy']==1
            else:
                raise AssertionError('trial admitted oversized rotation')
    # Preserve delimiter bytes without charging CRLF against the line limit.
    with patch.dict(reader,MAX_LOG_ROW_BYTES=len(line)-1):
        for suffix in (b'',b'\n',b'\r\n'):
            with ZipFile(io.BytesIO(),'w') as z:
                z.writestr('input-capture.jsonl',line[:-1]+suffix)
                trial,=imu_run_trial(z,writer,30).values()
                assert trial['roundTrip'] and trial['rawBytes']==len(line)-1+len(suffix)
            with ZipFile(io.BytesIO(),'w') as z:
                z.writestr('input-capture.jsonl',line[:-1]+b' '+suffix)
                try:
                    imu_run_trial(z,writer,30)
                except ValueError as error:
                    assert str(error)=='oversize log row'
                else:
                    raise AssertionError('oversized trial row accepted')
    with ZipFile(io.BytesIO(),'w') as z:
        z.writestr('input-capture.jsonl.prev',line*2)
        rows=[line,line,record(rawGeneration=4),line,line.replace(b'\n',b'\r\n'),
              record(kind='sample')]
        for other in [record(t=31),record(writerPid=8),record(writerProcessCreation100ns='999'),
                      record(neptuneRevSeqV1=None),record(kind='sample-queue-drop'),record(padding='x'*4096)]:
            rows.extend((other,other))
        z.writestr('input-capture.jsonl',b''.join(rows)+line.rstrip())
        a,b=imu_run_trial(z,writer,30).values()
        assert a['maxRun']==2 and a['blocks']==1
        assert b['maxRun']==2 and b['blocks']==len(rows)
        assert b['trialBytes']==b['rawBytes']-len(line)+7
        early,physical=imu_run_trial(z,writer,30,include_late=True).values()
        assert early==a and physical['blocks']==b['blocks']-1
        assert physical['trialBytes']==b['trialBytes']-len(record(t=31))+7
        assert physical['roundTrip'] and physical['selectedDeflateBytes']<=physical['deflateBytes']
    with ZipFile(io.BytesIO(),'w') as z:
        z.writestr('input-capture.jsonl',line+record(rawGeneration=4)+line)
        unchanged,=imu_run_trial(z,writer,30).values()
        assert unchanged['rawBytes']==unchanged['trialBytes']
        assert unchanged['deflateBytes']==unchanged['trialDeflateBytes']
        assert unchanged['selectedPayload']=='original' and unchanged['savedDeflateBytes']==0
    with ZipFile(io.BytesIO(),'w') as z:
        # Split a run header across the 16 KiB decode boundary.
        prefix=b'"'+b'a'*16378+b'"\n'
        assert len(prefix)==16381
        z.writestr('input-capture.jsonl',prefix+line*500+record(kind='sample').rstrip())
        z.writestr('input-capture.jsonl.prev',b'')
        empty,dense=imu_run_trial(z,writer,30).values()
        assert empty['selectedPayload']=='original' and empty['blocks']==0
        assert dense['selectedPayload']=='runs' and dense['maxRun']==500
        assert dense['selectedDeflateBytes']+dense['savedDeflateBytes']==dense['deflateBytes']


def check_decky_only():
    snapshot=reader['decky_sd_snapshot']
    name='decky-sidebar.log.previous'
    def build(entries, device='SteamDeck'):
        stream=io.BytesIO()
        with ZipFile(stream,'w') as z:
            op=dict(id='37-70000-1',writerPid=37,writerProcessCreation100ns='92',startedTickMs='70000')
            z.writestr('YeManCC-export-manifest.txt','processId=37\nappVersion=fixture\nexportOperation='+json.dumps(op))
            z.writestr('monitor-export-state.json',json.dumps(dict(machine=dict(
                resolved=True,deviceClass='HandheldCompanion.Devices.'+device))))
            z.writestr('input-capture.jsonl',b'not a controller fixture')
            for member,data in entries:
                z.writestr(member,data)
        return stream
    assert snapshot(build([]))['deckyModeReadReplayV1']['state']=='not-reported'
    rare='decky-loader-lifecycle.log'
    assert snapshot(build([]))['deckyLoaderV1']['state']=='not-reported'
    def notice(stage='loader-stop-started',**changes):
        entry=dict(diagnosticSchema=2,event='bootstrap-watch',scope='loader-stop',bootstrapStage=stage,
                   processPid=37,writerProcessCreation100ns='92',pid=41,loaderBirth100ns='77',secret='private')
        return json.dumps(dict(entry,**changes)).encode()+b'\r\n'
    def copy_pair(**patch):
        base=dict(time='fixture-time',nativePowerGeneration=9,loaderStopCause='runtime-stop')
        dedicated=notice(**base)
        sidebar=notice(**dict(base,loaderRetentionV1='flushed',powerControlDirectory='private',**patch))
        return dedicated,sidebar
    dedicated,sidebar=copy_pair()
    def compare(left,right):
        return snapshot(build([(rare,left),(name,right)]))['deckyLoaderV1']['stopCopiesV1']
    paired=compare(dedicated,sidebar)
    assert paired['byProjection']=={'both':1} and paired['state']=='reviewed'
    assert 'fixture-time' not in json.dumps(paired) and 'private' not in json.dumps(paired)
    assert paired['examples'][0]['sidebar']['rawLineSha256']==hashlib.sha256(sidebar).hexdigest()
    assert paired['examples'][0]['lifecycle']['rawLineSha256']==hashlib.sha256(dedicated).hexdigest()
    for change in (dict(time='other'),dict(nativePowerGeneration=10),dict(processPid=38),
                   dict(writerProcessCreation100ns='93'),dict(pid=99),dict(loaderBirth100ns='78'),
                   dict(loaderStopCause='connection-recycle')):
        assert compare(*copy_pair(**change))['byProjection']=={'sidebar-only':1,'lifecycle-only':1}
    assert compare(dedicated,sidebar+sidebar)['byProjection']=={'multiple':1}
    assert compare(dedicated,notice())['skippedRows']=={'unbound':1}
    assert compare(dedicated,sidebar+b'tail')['state']=='partial'
    many=b''.join(notice(time=str(i),nativePowerGeneration=9) for i in range(513))
    limited=compare(many,b'')
    assert limited['skippedRows']=={'overBudget':1} and limited['omitted']==500 and limited['state']=='partial'
    first=notice()
    finish=notice('loader-stop-finished',loaderStopExitKnown=False,loaderStopExitCode=0,loaderStopRootExited=True)
    other=notice(writerProcessCreation100ns='93')+notice(loaderBirth100ns='78')
    view=snapshot(build([(rare+'.1',first),(rare,finish+other+notice('loader-exited',scope='loader-exit'))]))['deckyLoaderV1']
    assert view['state']=='reviewed' and view['exitRowsByWriter']=={'export-writer':1}
    assert 'private' not in json.dumps(view)
    assert view['exitQueriesV1']['export-writer']['legacy-unverified']['rows']==1
    def exited(**fields):
        return notice('loader-exited',scope='loader-exit',**fields)
    data=(exited(error=0)+exited(loaderExitKnownV1=True,error=0)+exited(loaderExitKnownV1=True,error=42)+
          exited(loaderExitKnownV1=False,loaderExitQueryError=5)+exited(loaderExitKnownV1=False,error=0)+
          exited(loaderExitKnownV1=True,error=True)+exited(loaderExitKnownV1=1,error=0))
    query=snapshot(build([(rare,data)]))['deckyLoaderV1']
    assert query['state']=='partial'
    bins=query['exitQueriesV1']['export-writer']
    assert bins['reported-zero']['rows']==1 and bins['reported-nonzero']['first']['exitCode']==42
    assert bins['query-failed']['first']['queryError']==5 and bins['inconsistent']['rows']==3
    assert all('exitCode' not in bins[k]['first'] for k in ('query-failed','legacy-unverified','inconsistent'))
    def stopped(wait,**fields):
        base=dict(loaderStopWait=wait,loaderStopRootExited=wait==0,loaderStopExitKnown=False)
        return notice('loader-stop-finished',**dict(base,**fields))
    job=dict(loaderStopHadJobV1=True,loaderStopJobEmptyConfirmed=False,loaderStopJobObservationV1='query-failed',
             loaderStopJobQueryError=5)
    for label in ('deadline','closed-before-query','query-failed'):
        fields=dict(job,loaderStopJobObservationV1=label)
        if label!='query-failed':
            del fields['loaderStopJobQueryError']
        evidence=snapshot(build([(rare,stopped(258,**fields))]))['deckyLoaderV1']
        ref=evidence['stopIdentities'][0]['firstFinish']
        assert ref['state']=='wait-timeout' and ref['loaderStopJobObservationV1']==label
        assert ref.get('loaderStopJobQueryError')==fields.get('loaderStopJobQueryError')
    for changes in (dict(loaderStopHadJobV1=False),dict(loaderStopJobEmptyConfirmed=True),
                    dict(loaderStopJobQueryError=True),dict(loaderStopJobObservationV1='private'),
                    dict(loaderStopJobObservationV1='deadline')):
        invalid=snapshot(build([(rare,stopped(0,**dict(job,**changes)))]))['deckyLoaderV1']
        assert invalid['state']=='partial' and 'private' not in json.dumps(invalid)
    stops=[stopped(0,loaderStopExitQueryErrorV1=5,loaderStopHadJobV1=False),
           stopped(258),stopped(0xffffffff,loaderStopWaitError=6),stopped(0),
           stopped(0,loaderStopExitKnown=True,loaderStopExitCode=0),
           stopped(258,loaderStopExitQueryErrorV1=5),stopped(0,loaderStopExitQueryErrorV1=True),
           stopped(0,loaderStopHadJobV1=False,loaderStopJobEmptyConfirmed=True),
           stopped(0,loaderStopExitCode=0),stopped(0,loaderStopRootExited=False)]
    mixed=snapshot(build([(rare,b''.join(stops))]))['deckyLoaderV1']
    assert mixed['state']=='partial'
    stop,=mixed['stopIdentities']
    assert stop['finishStatesV1']=={'exit-query-failed':1,'wait-timeout':1,'wait-failed':1,
        'signaled-code-unverified':1,'exit-code-reported':1,'inconsistent':5}
    assert stop['firstFinish']['loaderStopExitQueryErrorV1']==5 and stop['firstFinish']['loaderStopHadJobV1'] is False
    pair,reused,second=view['stopIdentities']
    assert pair['coverage']=='both-retained' and pair['firstStart']['rawLineSha256']==hashlib.sha256(first).hexdigest()
    assert pair['causeComparisonV1']=='unreported'
    reason='launch-power-retired'
    begin=notice(loaderStopCause=reason)
    for value,expected in ((reason,'agrees'),('runtime-stop','conflict'),(['private'],'unrecognized')):
        end=notice('loader-stop-finished',loaderStopCause=value,elapsedMs=188)
        observed=snapshot(build([(rare+'.1',begin),(rare,end)]))['deckyLoaderV1']
        identity,=observed['stopIdentities']
        assert identity['causeComparisonV1']==expected and identity['firstFinish']['elapsedMs']==188
        assert identity['firstStart']['loaderStopCause']==reason and 'private' not in json.dumps(observed)
        assert (observed['state']=='partial')==(expected=='conflict')
    many=snapshot(build([(rare,begin+begin+end)]))['deckyLoaderV1']['stopIdentities'][0]
    assert many['coverage']=='multiple' and 'causeComparisonV1' not in many
    assert pair['firstFinish']['loaderStopRootExited'] and 'loaderStopExitCode' not in pair['firstFinish']
    assert reused['reportedWriter']=='same-pid-other-birth' and reused['coverage']==second['coverage']=='start-only'
    bad=first+first+notice(loaderBirth100ns='0')+b'\xff\n{"x":1,"x":2}\ntail'
    view=snapshot(build([(rare,bad)]))['deckyLoaderV1']
    assert view['state']=='partial' and view['issues']=={'unboundStopRows':1}
    assert view['stopIdentities'][0]['coverage']=='multiple'
    assert view['members'][rare]['invalidRows']==2 and view['members'][rare]['unterminatedTailBytes']==4
    for entries in ([(rare,first),(rare.upper(),finish)],[(rare,b'x'*(256*1024+1))]):
        view=snapshot(build(entries))['deckyLoaderV1']
        assert view['state']=='partial' and not view['stopIdentities']
    row=dict(event='steam-mode-read',diagnosticSchema=2,processPid=37,
             writerProcessCreation100ns='92',modeReadPath='live-path',modeTransportWaitResult='busy',
             modeTransportWaitMs=60000,modeTransportWindowV1=[1000,62000],reason='private')
    raw=json.dumps(row).encode()+b'\n'
    data=raw+json.dumps(dict(row,processPid=38)).encode()+b'\n{"x":1,"x":2}\ntail'
    stream=build([(name,data)])
    report=snapshot(stream)
    assert report['archiveSha256']==hashlib.sha256(stream.getvalue()).hexdigest()
    assert 'private' not in json.dumps(report)
    view=report['deckyModeReadReplayV1']
    item=view['members'][name]
    assert view['state']=='partial' and item['invalidOrNonObjectLines']==1 and item['unterminatedTailBytes']==4
    groups={g['reportedWriter']:g for g in item['groups']}
    assert set(groups)=={'export-writer','other-writer'} and groups['export-writer']['rows']==1
    longest=groups['export-writer']['transportWaitV1']['byResult']['busy']['longestQualifiedWindowV1']
    assert longest['durationMs']==61000 and longest['rawLineSha256']==hashlib.sha256(raw).hexdigest()
    assert longest['relativeToExportStart']=='before'
    alias=snapshot(build([(name,raw),(name.upper(),raw)]))['deckyModeReadReplayV1']
    assert alias['state']=='partial' and alias['members'][name]['state']=='ambiguous-or-noncanonical'
    try:
        snapshot(build([(name,raw)],'GPDWin5'))
    except ValueError as error:
        assert str(error)=='unexpected device'
    else:
        raise AssertionError('foreign machine accepted')


def check_browser_navigation():
    # Consume actual renderer messages, with synthetic native emissions and writer
    # metadata only. No test archive or source copy is materialized on disk.
    import sys
    raw=sys.stdin.buffer.read(65537)
    assert len(raw)<=65536
    report=reader['field_json'](raw)
    assert report['scope']=='toggle-only'
    wire=report['navigationWire']
    assert len(wire)==16
    native=[]
    frontend=[]
    for message in wire:
        detail=reader['field_json'](message)
        link=detail['uiActionLink']
        assert link['session']=='17260:134428682984208467'
        if detail['stage']=='entry-pass':
            native.append(json.dumps(dict(pid=17260,writerProcessCreation100ns='123',powerGeneration=9,
                event='gamepad-ui-input-emitted',target='yemancc',action='page-next',
                uiActionLinkV3=['134428682984208467',link['sequence']])))
        frontend.append(json.dumps(dict(writerPid=17260,writerProcessCreation100ns='123',powerGeneration=9,
            event='frontend-trace',where='gamepad-admission',messageTruncated=False,message=message)))
    def project(rows):
        pair,records={},{}
        with ZipFile(io.BytesIO(),'w') as archive:
            archive.writestr('native-detail.log',chr(10).join(native))
            archive.writestr('frontend-trace.log',chr(10).join(rows))
            reader['resume_navigation'](archive,(17260,'123'),{(17260,'123',9):pair},records)
        return pair,records
    pair,records=project(frontend)
    assert len(records)==4 and pair['sameGenerationPageActions']=={'allStagesObserved':4}
    assert pair['pageTransitionOutcomes']=={'schedule>fan':{'routeAndFocusReported':1,'routeReportedFocusNotApplied':3}}
    assert pair['pageFocusNotAppliedReasons']=={'arrival-invalid':1,'focus-changed':1,'focus-not-established':1}
    assert project(frontend[::-1])==(pair,records)
    from ai_log_reader import frontend_trace_message_projection
    packed=[]
    for line in frontend:
        row=json.loads(line)
        detail=json.loads(row['message'])
        row['traceParseStatus']='parsed'
        row['lane']='event'
        if detail['stage'].startswith('nav-'):
            row['frontendLinkedNavigationFromMessageV1']=True
            assert frontend_trace_message_projection(row)['restoredFields']['trace']==detail
        else:
            row['trace']=detail
        packed.append(json.dumps(row))
    assert project(packed)==(pair,records)
    for index,change in ((3,{'trace':{}}),(3,{'lane':'detail'}),(3,{'frontendLinkedNavigationFromMessageV1':1}),
                         (3,{'frontendMessageFromTraceV1':True}),(0,{'trace':dict(json.loads(wire[0]),testMode=0)})):
        broken=packed.copy()
        broken[index]=json.dumps(dict(json.loads(packed[index]),**change))
        bad,seen=project(broken)
        assert bad.get('navigationEvidenceIncomplete') and None in seen
        assert 'pageTransitionOutcomes' not in bad
    assert 'pageFocusNotAppliedReasons' not in project(frontend+frontend)[0]
    alternate=json.loads(frontend[3])
    detail=json.loads(alternate['message'])
    assert detail['stage']=='nav-done' and detail['initialFocusApplied'] is True
    alternate['message']=json.dumps(dict(detail,initialFocusApplied=False,initialFocusReason='focus-changed'))
    for rows in (frontend+[json.dumps(alternate)],[json.dumps(alternate)]+frontend):
        grouped,ambiguous=project(rows)
        assert grouped['sameGenerationPageActions']=={'allStagesObserved':3,'conflicting':1}
        known={}
        replay=reader['page_overlap'](ambiguous,known)
        assert replay['untracked']=={'conflicting':1} and len(known)==3
        clean=reader['page_overlap'](records,known)
        assert clean['firstObserved']=={'routeAndFocusReported':1}
        assert clean['sameAsFirst']=={'routeReportedFocusNotApplied':3}
        assert not clean['changedSinceFirst'] and not clean['exportIncomplete']
    print('Browser to field reader: 16 renderer traces, 4 joins, reverse order and duplicate controls PASS')


if __name__ == '__main__':
    check_bus_export_slice()
    check_timer_delta()
    import argparse
    parser=argparse.ArgumentParser()
    parser.add_argument('--sdk-memory',action='store_true',help='Also check isolated SDK report encoding')
    parser.add_argument('--imu-run-trial',action='store_true',help='Read SD capture logs for a reversible in-memory size comparison')
    parser.add_argument('--sample-field-trial',action='store_true',help='Offline SD sample reference size comparison')
    parser.add_argument('--navigation-stdin',action='store_true',help='Read bounded shortcut browser navigation wire from stdin')
    parser.add_argument('--imu-physical-trial',action='store_true',help='Include post-cut complete lines in the isolated IMU compression trial')
    args=parser.parse_args()
    if args.navigation_stdin:
        check_browser_navigation()
    check_decky_only()
    check()
    check_imu_runs()
    with ZipFile(io.BytesIO(),'w') as z:
        sample=dict(kind='sample',writerPid=7,writerProcessCreation100ns='123',event='a,b}',testLane='lengthy')
        raw=json.dumps(sample).encode()+b'\r\n'
        foreign=json.dumps(dict(sample,writerPid=8)).encode()+b'\n'
        z.writestr('input-capture.jsonl',b'\xef\xbb\xbf'+raw*33+foreign+raw+raw.rstrip())
        trial=sample_field_trial(z,(7,'123'))['input-capture.jsonl']
        assert trial['references']==62 and trial['samples']==34
    if args.sample_field_trial:
        root=reader['checked_log_path'](reader['LOG_ROOT']/'SD',folder=True)
        for export in reader['latest_exports'](root.glob('YeManCC-logs-*.zip'),2):
            with reader['open_export'](export) as archive:
                _,op,writer=reader['export_identity'](archive)
                print(json.dumps(dict(export=op['id'],members=sample_field_trial(archive,writer))))
    if args.imu_run_trial or args.imu_physical_trial:
        root=reader['checked_log_path'](reader['LOG_ROOT']/'SD',folder=True)
        exports=reader['latest_exports'](root.glob('YeManCC-logs-*.zip'),7)
        assert exports,'No SD exports'
        for export in exports:
            with reader['open_export'](export) as archive:
                _,op,writer=reader['export_identity'](archive)
                stats=imu_run_trial(archive,writer,reader['export_number'](op['startedTickMs']),include_late=args.imu_physical_trial)
                assert stats,'Missing input capture logs'
                if args.imu_physical_trial:
                    jsonl,logical=imu_jsonl_replay(archive,writer,reader['export_number'](op['startedTickMs']))
                    for name,values in jsonl.items():
                        stats[name]['singletonJsonlTrial']=values
                report=dict(export=op['id'],includeAfterStart=args.imu_physical_trial,members=stats)
                if args.imu_physical_trial:
                    report['captureOnlyReaderParity']=logical
                print(json.dumps(report))
    if args.sdk_memory:
        check_private_reports()
    print('Steam Deck field fixture windows PASS')
