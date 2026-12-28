from hashlib import sha256
import json
import os
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import patch
import warnings
from zipfile import ZipFile

if __name__ == '__main__':
    import sys
    sys.path.insert(0, str(Path(__file__).resolve().parent))

from ai_log_reader import FAN_RUNTIME_ENVELOPE_DEFAULTS
import measure_log_zip_delta as measurement
from fixtures.sleep_residency import output_scope
from measure_log_zip_delta import FAN_IDENTITY_SCOPE, fan_instance_identity_evidence, measure, measure_snapshot
from verify_log_line_locator import verify_line


class LogZipDeltaTests(unittest.TestCase):
    def setUp(self):
        temp = output_scope.fixture_temporary_directory(Path(__file__).absolute().parents[1],
                                                        prefix='ymcc-log-delta-', single_slot=True)
        self.addCleanup(temp.cleanup)
        self.a, self.b = (Path(temp.name) / f'{name}.zip' for name in ('a', 'b'))

    def test_fixture_scratch_rejects_non_leaf_prefix_before_allocating(self):
        project = Path(__file__).absolute().parents[1]
        workspace = output_scope.project_workspace(project)

        class Boundary:
            @staticmethod
            def error(message):
                raise ValueError(message)

        for prefix in ('../outside-', r'..\outside-', r'C:\outside-', 'C:outside-', ''):
            with self.subTest(prefix=prefix), patch.object(output_scope.tempfile, 'TemporaryDirectory') as directory, \
                    patch.object(output_scope.tempfile, 'mkdtemp') as mkdtemp:
                mkdtemp.side_effect = AssertionError('attempted allocation before validating prefix')
                with self.assertRaisesRegex(ValueError, 'scratch prefix'):
                    output_scope.fixture_temporary_directory(project, prefix=prefix)
                with self.assertRaisesRegex(ValueError, 'scratch prefix'):
                    output_scope.run_ephemeral(Boundary, workspace, SimpleNamespace(), Path(__file__), prefix)
                directory.assert_not_called()
                mkdtemp.assert_not_called()

    def test_local_scratch_free_space_floor_before_allocation(self):
        project = Path(__file__).absolute().parents[1]
        workspace = output_scope.project_workspace(project)
        if os.name != 'nt' or workspace != Path('G:/YeManCC-Work'):
            self.skipTest('Local simulator free-space policy')
        floor = 20 * 1024**3
        with patch.object(output_scope.shutil, 'disk_usage') as usage, patch.object(output_scope.tempfile, 'mkdtemp') as allocate:
            for remaining in (0, floor - 1, floor):
                usage.return_value = SimpleNamespace(free=remaining)
                with self.assertRaisesRegex(RuntimeError, 'FIXTURE_STORAGE_FREE_SPACE'):
                    output_scope.fixture_temporary_directory(project, prefix='ymcc-log-floor-')
                with self.assertRaisesRegex(RuntimeError, 'FIXTURE_STORAGE_FREE_SPACE'):
                    output_scope.run_ephemeral(self, workspace, SimpleNamespace(), Path(__file__), 'ymcc-log-floor-')
            usage.side_effect = OSError('volume unavailable')
            with self.assertRaises(OSError):
                output_scope.fixture_temporary_directory(project, prefix='ymcc-log-floor-')
            allocate.assert_not_called()
            usage.side_effect = None
            usage.return_value = SimpleNamespace(free=floor + 1)
            output_scope.require_scratch_space(workspace)

    def test_fixture_scratch_is_retired_on_failure(self):
        project = Path(__file__).absolute().parents[1]
        workspace = output_scope.project_workspace(project)
        with self.assertRaisesRegex(RuntimeError, 'fixture failed'):
            with output_scope.fixture_temporary_directory(project, prefix='ymcc-log-delta-retire-', single_slot=True) as temp:
                allocated = Path(temp)
                self.assertTrue(allocated.is_relative_to(workspace))
                self.archive(allocated / 'fixture.zip', 12, 1, [('native-detail.log', b'{}\n')])
                raise RuntimeError('fixture failed')
        self.assertFalse(allocated.exists())

    def test_ephemeral_runner_preserves_unconfirmed_child_and_original_error(self):
        workspace = output_scope.project_workspace(Path(__file__).absolute().parents[1])
        for error in (KeyboardInterrupt(), OSError('wait interrupted'), None):
            with self.subTest(error=error):
                def child(command, *, env):
                    Path(command[-1]).mkdir()
                    (Path(command[-1]) / 'pending.obj').write_bytes(b'still owned')
                    if error is not None:
                        raise error
                    return None

                with patch.object(output_scope, 'scratch_parent', return_value=self.a.parent), \
                     patch.object(output_scope.subprocess, 'call', side_effect=child), \
                     self.assertRaises(type(error) if error is not None else RuntimeError) as caught:
                    output_scope.run_ephemeral(self, workspace, SimpleNamespace(), Path(__file__), 'ymcc-log-wait-')
                if error is not None:
                    self.assertIs(caught.exception, error)
                pending = list(self.a.parent.glob('ymcc-log-wait-*/run/pending.obj'))
                self.assertEqual(len(pending), 1)
                self.assertEqual(pending[0].read_bytes(), b'still owned')
                self.assertEqual(pending[0].parent.parent.name, 'ymcc-log-wait-slot')
                with patch.object(output_scope, 'scratch_parent', return_value=self.a.parent), \
                     patch.object(output_scope.subprocess, 'call') as launch, \
                     self.assertRaisesRegex(RuntimeError, 'FIXTURE_STORAGE_PENDING_SCRATCH'):
                    output_scope.run_ephemeral(self, workspace, SimpleNamespace(), Path(__file__), 'ymcc-log-wait-')
                launch.assert_not_called()
                self.assertEqual(pending[0].read_bytes(), b'still owned')
                pending[0].unlink()
                pending[0].parent.rmdir()
                pending[0].parent.parent.rmdir()

    def test_ephemeral_real_child_reuses_one_clean_slot(self):
        workspace = output_scope.project_workspace(Path(__file__).absolute().parents[1])
        script = self.a.parent / 'child.py'
        script.write_text("""import os, sys
from pathlib import Path
run = Path(sys.argv[2])
assert sys.argv[1] == '--output-dir'
assert run.parent.name == 'ymcc-log-reuse-slot'
assert all(Path(os.environ[k]) == run.parent for k in ('TEMP', 'TMP', 'TMPDIR'))
run.mkdir()
(run / 'probe.obj').write_bytes(b'private')
raise SystemExit(int(sys.argv[4]))
""", encoding='utf-8')
        with patch.object(output_scope, 'scratch_parent', return_value=self.a.parent):
            for code in (7, 0):
                actual = output_scope.run_ephemeral(self, workspace, SimpleNamespace(code=str(code)),
                                                    script, 'ymcc-log-reuse-')
                self.assertEqual(actual, code)
                self.assertEqual(list(self.a.parent.iterdir()), [script])

    def test_ephemeral_runner_retires_owned_child_output_on_nonzero_exit(self):
        project = Path(__file__).absolute().parents[1]
        workspace = output_scope.project_workspace(project)
        allocated = None

        def child(command, *, env):
            nonlocal allocated
            allocated = Path(command[-1]).parent
            self.assertEqual(allocated.name, 'ymcc-log-child-slot')
            self.assertTrue(allocated.is_relative_to(workspace))
            for key in ('TEMP', 'TMP', 'TMPDIR', 'ESBUILD_TEMP_DIR'):
                self.assertEqual(Path(env[key]), allocated)
            self.assertEqual(env['PYTHONDONTWRITEBYTECODE'], '1')
            self.assertNotIn('PYTHONPYCACHEPREFIX', env)
            Path(command[-1]).mkdir()
            (Path(command[-1]) / 'fixture.txt').write_bytes(b'owned child output')
            return 7

        with patch.object(output_scope.subprocess, 'call', side_effect=child):
            result = output_scope.run_ephemeral(self, workspace, SimpleNamespace(), Path(__file__), 'ymcc-log-child-')
        self.assertEqual(result, 7)
        self.assertIsNotNone(allocated)
        self.assertFalse(allocated.exists())

    def archive(self, path, tick, ordinal, members, birth='92'):
        operation = dict(id=f'37-{tick}-{ordinal}', schema=1, writerPid=37,
                         writerProcessCreation100ns=birth, ordinal=str(ordinal), startedTickMs=str(tick),
                         scope='admitted-ordinary-log-export;diagnostic-correlation-only')
        with ZipFile(path, 'w') as archive:
            archive.writestr('YeManCC-export-manifest.txt', f'processId=37\nexportOperation={json.dumps(operation)}\n')
            for name, value in members:
                archive.writestr(name, value)

    def test_cost_binding_context_requires_matching_export_and_stable_stamps(self):
        name='input-host-cost.log'
        op=dict(id='37-12-1',schema=1,writerPid=37,writerProcessCreation100ns='92',ordinal='1',
                startedTickMs='12',scope='admitted-ordinary-log-export;diagnostic-correlation-only')
        dispatch=dict(targetStampStable=True,epochAtQuery=0,powerAtQuery=8,bindingAtQuery=0)
        snapshot=dict(schemaVersion=1,captureKnown=True,observedTick=15,epoch=0,powerGeneration=8,
            bindingGeneration=0,runId='',hostInstanceId='',sameBindingAcrossSnapshots=True,
            scope='native-memory-snapshot;no-host-request-or-device-io',profileIdentity='disabled',
            motorReceipt=dict(bound=False),motorDispatch=dispatch)
        def read(value,operation=op):
            doc=dict(schemaVersion=1,files=[],exportOperation=operation,virtualGameFeedback=value,
                     evidenceScope='discovery-before-snapshot-not-packed-byte-proof')
            self.archive(self.a,12,1,[(name,b''),('log-export-availability.json',json.dumps(doc))])
            view=measure_snapshot(self.a,[name],include_field_inventory=True)['members'][0]['inputHostCaptureBirthV1']
            self.assertNotIn('private',json.dumps(view))
            return view.get('bindingAtExportV1')
        context=read(snapshot)
        self.assertEqual((context['state'],context['observedTick']),('disabled-unbound',15))
        self.assertEqual(read(dict(schemaVersion=1,captureKnown=False,reason='host-transaction-busy'))['state'],'busy')
        for edit in [dict(schemaVersion=True),dict(observedTick=11),dict(epoch=False),dict(motorDispatch=None),
                     dict(motorDispatch=dict(dispatch,powerAtQuery=9)),dict(motorDispatch=dict(dispatch,bindingAtQuery=False)),
                     dict(sameBindingAcrossSnapshots=False),dict(motorReceipt=dict(bound=True)),dict(runId='private'),
                     dict(profileIdentity='private'),dict(scope='private'),dict(captureKnown=1)]:
            self.assertNotEqual(read(dict(snapshot,**edit))['state'],'disabled-unbound',edit)
        self.assertIsNone(read(snapshot,dict(op,writerProcessCreation100ns='93')))

        run='12345678-1234-1234-1234-123456789ABC'
        instance='a'*32
        target=dict(snapshot,profileIdentity='xbox-elite-v2',hostInstanceId=instance,runId=run,
            epoch=1,bindingGeneration=3,motorDispatch=dict(dispatch,epochAtQuery=1,bindingAtQuery=3),
            motorReceipt=dict(bound=True,epoch=1,bindingGeneration=3,powerGeneration=8))
        self.assertEqual(read(target)['state'],'bound-stamp')
        for edit in (dict(motorReceipt=dict(target['motorReceipt'],epoch=2)),dict(hostInstanceId='private'),
                     dict(runId='private'),dict(motorReceipt=dict(target['motorReceipt'],epoch=True))):
            self.assertNotEqual(read(dict(target,**edit))['state'],'bound-stamp')
        def sample(**changes):
            row=dict(hostInstanceId=instance,runId=run,epoch=1,powerGeneration=8,writerPid=55,
                     writerBirthFileTime='123',frames=3,t=123,windowMs=1000)
            row.update(changes)
            row['msiCostWindowDeferred']=dict(version=4,logBudgetPolicy='VC-MSI-COST-LOG-BUDGET-20261024-R1',
                recordMaxBytes=16384,runId=row['runId'],requestedTick=999999)
            return json.dumps(row).encode()+b'\n'
        data=sample()+sample(epoch=2)+sample(powerGeneration=9)+sample(hostInstanceId='b'*32)
        data+=sample(runId=run.lower())+sample(runId='private')+sample(writerBirthFileTime='bad')
        doc=dict(schemaVersion=1,files=[],exportOperation=op,virtualGameFeedback=target,
                 evidenceScope='discovery-before-snapshot-not-packed-byte-proof')
        self.archive(self.a,12,1,[(name,data),('log-export-availability.json',json.dumps(doc))])
        view=measure_snapshot(self.a,[name],include_field_inventory=True)['members'][0]['inputHostCaptureBirthV1']
        groups=view['bindingTupleV1']['groups']
        self.assertEqual({k:v['rows'] for k,v in groups.items()},{'same-fields':1,'different-fields':4,'unqualified':2})
        self.assertNotIn(run,json.dumps(view))
        self.assertNotIn(instance,json.dumps(view))
        self.assertNotIn('private',json.dumps(view))

        def cpu(rate=0,state='measured',window=1000,**changes):
            row=json.loads(sample())
            row.update(procCpuMsPerSec=rate,cpuObservation=dict(version=1,state=state,observationTick=1001000,
                runtimeWindowMs=window,continuityState='continuous',previousObservationGapMs=1000,
                maximumContinuousGapMs=3000))
            row['msiCostWindowDeferred'].update(runtimeObservationTick=1001000,runtimeWindowMs=1000,
                controllerGeneration=1,runtimeControllerGenerationBefore=1,runtimeControllerGenerationAfter=1,
                runtimeDeltaKnown=True,runtimeControllerGenerationCurrent=True)
            row['msiCostWindowDeferred'].update(changes)
            return json.dumps(row).encode()+b'\n'
        payload=(sample()+cpu()+cpu(25)+cpu(None,'baseline',None)+cpu(None,'read-unavailable',None)+
                 cpu(None,'counter-regressed')+cpu(None)+cpu(True)+cpu(runtimeDeltaKnown=1)+
                 cpu(runtimeObservationTick=1001001)+cpu(runtimeControllerGenerationAfter=2)+cpu(window=3001))
        self.archive(self.a,12,1,[(name,payload),('log-export-availability.json',json.dumps(doc))])
        current=measure_snapshot(self.a,[name],include_field_inventory=True)['members'][0]['inputHostCaptureBirthV1']
        rates=current['bindingTupleV1']['groups']['same-fields']['cpuObservationV1']
        self.assertEqual({k:g['rows'] for k,g in rates.items()},
            {'unreported':1,'measured-zero':1,'measured-positive':1,'baseline':1,
             'read-unavailable':1,'counter-regressed':1,'unqualified':6})
        self.assertEqual(rates['measured-zero']['example']['line'],2)
        self.assertEqual(rates['measured-positive']['example']['line'],3)
        for reason,gap,current in [('observation-gap',3001,True),('baseline',0,True),
                                  ('controller-generation-ended',1000,False),('scope-changed',500,True)]:
            reset=json.loads(cpu(None,'baseline',None))
            reset['cpuObservation'].update(continuityState=reason,previousObservationGapMs=gap)
            reset['msiCostWindowDeferred'].update(runtimeWindowMs=gap,runtimeDeltaKnown=False,
                runtimeControllerGenerationCurrent=current,runtimeControllerGenerationAfter=1 if current else 2)
            self.assertEqual(measurement._cost_process_observation(reset),'baseline')
            reset['procCpuMsPerSec']=0
            self.assertEqual(measurement._cost_process_observation(reset),'unqualified')

        def frame(ms,**kw):
            data=json.loads(cpu(**kw))
            data['windowMs']=ms
            return json.dumps(data).encode()+b'\n'
        payload=(frame(1000)+frame(1050)+frame(700)+frame(900)+
                 cpu(None,'read-unavailable',None)+cpu(window=500)+sample())
        self.archive(self.a,12,1,[(name,payload)])
        birth=measure_snapshot(self.a,[name])['members'][0]['inputHostCaptureBirthV1']
        self.assertNotIn('bindingTupleV1',birth)
        spans=birth['workerSpanV1']
        self.assertEqual({k:v['rows'] for k,v in spans['groups'].items()},
            {'equal-duration':1,'worker-shorter':1,'worker-longer':2,'read-unavailable':1,'unqualified':1,'unreported':1})
        self.assertEqual(sum(x['bytes'] for x in spans['groups'].values()),len(payload))
        peak=spans['largestAbsoluteDifferenceV1']
        self.assertEqual((peak['workerMs'],peak['frameMs'],peak['example']['line']),(1000,700,3))
        self.archive(self.a,12,1,[(name,frame(1050)+frame(950))])
        spans=measure_snapshot(self.a,[name])['members'][0]['inputHostCaptureBirthV1']['workerSpanV1']
        self.assertEqual(spans['largestAbsoluteDifferenceV1']['example']['line'],1)
        self.archive(self.a,12,1,[(name,cpu(None,'baseline',None))])
        spans=measure_snapshot(self.a,[name])['members'][0]['inputHostCaptureBirthV1']['workerSpanV1']
        self.assertNotIn('largestAbsoluteDifferenceV1',spans)

        def long_windows(rows):
            self.archive(self.a,12,1,[(name,rows)])
            return measure_snapshot(self.a,[name])['members'][0]['inputHostCaptureBirthV1']['longFrameWindowV1']
        def extended(ms,reason,gap,**changes):
            row=json.loads(frame(ms,rate=None,state='baseline',window=None))
            row.update(changes)
            row['cpuObservation'].update(continuityState=reason,previousObservationGapMs=gap)
            row['msiCostWindowDeferred'].update(runtimeWindowMs=gap,runtimeDeltaKnown=False)
            return json.dumps(row).encode()+b'\n'
        first=extended(9188,'baseline',0,frames=1)
        discontinuity=extended(9200,'observation-gap',9216,frames=37)
        rows=(frame(3000)+frame(3001)+first+discontinuity+extended(9300,'observation-gap',500)+
              sample(windowMs=9999)+extended(12000,'baseline',0,writerBirthFileTime='bad')+
              extended(13000,'baseline',0).rstrip())
        view=long_windows(rows)
        self.assertEqual(view['rows'],5)
        self.assertEqual({k:v['rows'] for k,v in view['groups'].items()},
            {'continuous':1,'baseline':1,'observation-gap':1,'unqualified':1,'unreported':1})
        gap=view['groups']['observation-gap']['longest']
        self.assertEqual((gap['windowMs'],gap['frames'],gap['workerGapMs'],gap['example']['line']),(9200,37,9216,4))
        self.assertEqual(gap['example']['rawLineSha256'],sha256(discontinuity).hexdigest())
        self.assertNotIn('workerGapMs',view['groups']['unqualified']['longest'])
        self.assertEqual(long_windows(frame(3000))['rows'],0)
        self.assertEqual(long_windows(first+discontinuity+first)['groups']['baseline']['longest']['example']['line'],1)

        def timing(tick,request,ms=1000,other=None,**edits):
            row=json.loads(frame(ms,requestedTick=request,workerStartedTick=request,
                queueDelayMs=0,runtimeObservationTick=tick))
            row['cpuObservation']['observationTick']=tick
            row['msiCostWindowDeferred'].update(edits)
            row.update(other or {})
            return json.dumps(row).encode()+b'\n'
        def spacing(data):
            self.archive(self.a,12,1,[(name,data)])
            v=measure_snapshot(self.a,[name])['members'][0]['inputHostCaptureBirthV1']
            return v['workerSpanV1']['requestSpacingV1']
        a=timing(2000,1990)
        b=timing(3000,2990,900)
        c=timing(4000,4000,1010)
        view=spacing(a+b+c+timing(5000,5000)+timing(6000,5990,980))
        self.assertEqual(view['groups'],{'request-only':1,'offset-only':1,'neither':1,'both':1})
        peak=view['largestAbsoluteDifferenceV1']
        self.assertEqual((peak['requestGapMs'],peak['offsetChangeMs'],peak['workerMinusFrameMs']),(1000,0,100))
        self.assertEqual((peak['previous']['line'],peak['current']['line']),(1,2))
        self.assertEqual(spacing(b+c)['largestAbsoluteDifferenceV1']['offsetChangeMs'],-10)
        for bad in (a+b'not json\n'+b,a+b.rstrip(),a+timing(3000,1990),a+timing(3010,2990),
                    a+timing(3000,2990,queueDelayMs=False),a+timing(3000,2990,workerStartedTick=2991),
                    a+timing(3000,2990,workerStartedTick=3001,queueDelayMs=11),
                    a+timing(3000,2990,other=dict(writerPid=56)),a+timing(3000,2990,other=dict(epoch=2)),
                    a+timing(3000,2990,controllerGeneration=2,runtimeControllerGenerationBefore=2,
                             runtimeControllerGenerationAfter=2),a+timing(3000,2990,other=dict(procCpuMsPerSec=None))):
            self.assertEqual(spacing(bad)['compared'],0)
        self.assertEqual(spacing(a+timing(3000,2990,workerStartedTick=2991,queueDelayMs=1))['compared'],1)

        def components(first,second):
            return spacing(first+second)['offsetStagesV1']
        start=timing(2000,1990,flagReadMs=2,runtimeReadMs=9)
        def later(request=2990,delay=0,flag=2,runtime=9):
            return timing(3000,request,workerStartedTick=request+delay,queueDelayMs=delay,
                          flagReadMs=flag,runtimeReadMs=runtime)
        for end,label,delta in [(later(),'unchanged',[0,0,0]),
                (later(2988,2),'request-to-start',[2,0,0]),
                (later(2988,0,4),'flag',[0,2,0]),
                (later(2988,0,2,10),'runtime-prefix',[0,0,2]),
                (later(2990,2,1),'mixed',[2,-1,-1])]:
            parts=components(start,end)
            self.assertEqual(parts['groups'],{label:1})
            if label!='unchanged':
                example=parts['examples'][label]
                self.assertEqual(example['deltaMs'],delta)
                self.assertEqual((example['previous']['line'],example['current']['line']),(1,2))
        last=timing(4000,3990,flagReadMs=2,runtimeReadMs=9)
        for bad in (b,later(flag=True),later(runtime=-1),later(runtime=7),later(flag=11),later(flag=1.0)):
            self.assertEqual(components(bad,last)['excluded'],1)
            self.assertEqual(components(start,bad)['excluded'],1)
        self.assertEqual(spacing(start+timing(3000,1995))['compared'],0)

        def rejection(pair,total=3):
            item=json.loads(cpu())
            item['msiCostWindowDeferred'].update(costRejectV1=pair,queue=dict(Dropped=total))
            return json.dumps(item).encode()+b'\n'
        payload=(cpu()+rejection([0,0])+rejection([1,0])+rejection([0,1])+rejection([1,1])+
                 rejection([2,2])+rejection([True,1])+rejection([1,1],'private'))
        self.archive(self.a,12,1,[(name,payload)])
        birth=measure_snapshot(self.a,[name])['members'][0]['inputHostCaptureBirthV1']
        rejection_view=birth['costRejectionV1']
        self.assertEqual({k:v['rows'] for k,v in rejection_view['groups'].items()},
            {'unreported':1,'none-observed':1,'precheck':1,'post':1,'both':1,'inconsistent':1,'invalid':2})
        self.assertNotIn('private',json.dumps(rejection_view))
        self.assertEqual(rejection_view['groups']['both']['example']['line'],5)

        def point(tick,split,total=9,**edits):
            row=json.loads(rejection(split,total))
            row.update(edits)
            row['cpuObservation']['observationTick']=tick
            row['msiCostWindowDeferred']['runtimeObservationTick']=tick
            return json.dumps(row).encode()+b'\n'
        def compare(data):
            self.archive(self.a,12,1,[(name,data)])
            v=measure_snapshot(self.a,[name])['members'][0]['inputHostCaptureBirthV1']
            return v['costRejectionV1']['intervalsV1']
        first=point(2000,[2,1])
        second=point(3000,[2,1],10)
        # Shared counters are not an atomic sample. A cost update may lag its shared increment.
        third=point(4000,[3,1],10,windowMs=800)
        fourth=point(5000,[3,3],12)
        result=compare(first+second+third+fourth)
        self.assertEqual(result['compared'],3)
        self.assertEqual(result['groups']['unchanged']['pairs'],1)
        self.assertEqual(result['groups']['precheck']['first']['span'],'worker-longer')
        self.assertEqual(result['groups']['post']['first']['delta'],[0,2])
        for group in result['groups'].values():
            for role in ('previous','current'):
                e=group['first'][role]
                self.assertEqual(verify_line(self.a,e['archiveSha256'],name,0,e['line'],e['byteOffset'],
                                             e['byteLength'],e['rawLineSha256'])['state'],'verified-line-bytes')
        for tail in (point(3000,[1,1]),point(3000,[3,1],8),point(4000,[4,2]),point(3000,[3,1],writerPid=56),
                     point(3000,[3,1],epoch=2),point(3000,[3,1],writerBirthFileTime='124'),
                     b'bad\n'+second,cpu()+second,point(3000,[True,1]),point(3000,[1,1],runId='private')):
            self.assertEqual(compare(first+tail)['compared'],0)
        self.assertEqual(compare(first+point(3000,[3,2]))['groups']['both']['first']['delta'],[1,1])

    def test_cost_capture_birth_is_not_emission_or_last_physical_line(self):
        name='input-host-cost.log'
        tick=1798207545306
        birth=(tick+11644473600000)*10000
        deferred=dict(version=4,logBudgetPolicy='VC-MSI-COST-LOG-BUDGET-20261024-R1',
                      recordMaxBytes=16384,runId='fixture',emittedAtUtc='2026-12-27T01:00:00Z')
        def line(t,**fields):
            row=dict(writerPid=55,writerBirthFileTime='123',windowMs=1000,frames=30,
                     hostInstanceId='fixture',epoch=2,powerGeneration=3,runId='fixture',
                     msiCostWindowDeferred=deferred,t=t)
            row.update(fields)
            return json.dumps(row).encode()+b'\n'
        data=(line(tick+1)+line(tick)+line(tick-1)+line(tick+2,writerBirthFileTime='bad')+
              line(tick+3,kind='cost-window-summary')+line(tick+4,msiCostWindowDeferred=None)+
              line(tick+5,eventName='host-cost-window')+line(tick+6).rstrip())
        for offset in (0,1,9999):
            self.archive(self.a,12,1,[(name,data)],birth=str(birth+offset))
            view=measure_snapshot(self.a,[name])['members'][0]['inputHostCaptureBirthV1']
            self.assertEqual(view['groups']['before-birth']['rows'],1)
            self.assertEqual(view['groups']['at-or-after-birth']['rows'],1 if offset else 2)
            self.assertEqual(view['groups'].get('overlaps-birth',{}).get('rows',0),int(bool(offset)))
            self.assertEqual(view['groups']['unqualified']['rows'],2)
            latest=view['latestQualified']
            self.assertEqual((latest['captureMs'],latest['example']['line']),(tick+1,1))
            for group in [latest,*view['groups'].values()]:
                e=group['example']
                self.assertEqual(verify_line(self.a,e['archiveSha256'],name,0,e['line'],e['byteOffset'],
                                             e['byteLength'],e['rawLineSha256'])['state'],'verified-line-bytes')
        self.archive(self.a,12,1,[(name,line(True))])
        self.assertNotIn('latestQualified',measure_snapshot(self.a,[name])['members'][0]['inputHostCaptureBirthV1'])

    def test_pair_runtime_marker_conflict_precedes_lane_reads(self):
        from log_lane_audit import RUNNING_NATIVE_SCOPE, NATIVE_BUILD_MARKER
        name='gyro-motion-samples.log'
        def make(path,n,marker,birth='92',stale=False):
            op=dict(schema=1,id=f'37-{n*10}-{n}',writerPid=37,writerProcessCreation100ns='92',
                    ordinal=str(n),startedTickMs=str(n*10),
                    scope='admitted-ordinary-log-export;diagnostic-correlation-only')
            if stale:
                op.update(id='37-10-1',ordinal='1',startedTickMs='10')
            members=[(name,b'{}\n'*n)]
            if marker:
                build=dict(schemaVersion=1,evidenceScope=RUNNING_NATIVE_SCOPE,markerKnown=True,
                    writerPid=37,writerProcessCreation100ns=birth,compiledMarker=NATIVE_BUILD_MARKER+marker*64)
                members.append(('log-export-availability.json',json.dumps(dict(
                    exportOperation=op,runningNativeBuild=build,notes='private-text'))))
            self.archive(path,n*10,n,members)
        make(self.a,1,'a')
        make(self.b,2,'b')
        for source in (True,False):
            with self.assertRaisesRegex(ValueError,'running-marker-conflict'):
                measure(self.a,self.b,[name],compare_source_open=source)
            with patch.object(measurement,'_member',side_effect=AssertionError):
                with self.assertRaisesRegex(ValueError,'running-marker-conflict'):
                    measure(self.a,self.b,[name],compare_source_open=source)
        for marker,birth,stale,expected in [('a','92',False,'same-reported-marker'),
                (None,'92',False,'unverified'),('b','93',False,'unverified'),('b','92',True,'unverified')]:
            make(self.b,2,marker,birth,stale)
            reads=[]
            original=ZipFile.read
            def count_read(archive,member,*args,**kwargs):
                if getattr(member,'filename',member)=='log-export-availability.json':
                    reads.append(archive)
                return original(archive,member,*args,**kwargs)
            with patch.object(ZipFile,'read',count_read):
                result=measure(self.a,self.b,[name],compare_source_open=True)
            self.assertEqual(len(reads),2 if marker else 1)
            self.assertEqual(len(set(reads)),len(reads))
            self.assertEqual(result['runningMarkerComparisonV1']['state'],expected)
            self.assertNotIn('private-text',json.dumps(result))
        make(self.b,2,'b')
        with self.assertRaisesRegex(ValueError,'running-marker-conflict'):
            measure(self.a,self.b,[name],recover_first_rotation=True)

    def test_rejects_same_size_restored_mtime_drift(self):
        name = 'native-detail.log'
        for mode in ('snapshot', 'delta'):
            with self.subTest(mode=mode):
                self.archive(self.a, 12, 1, [(name, b'{}\n')])
                self.archive(self.b, 21, 2, [(name, b'{}\n{}\n')])
                before = self.b.stat()
                changed = False

                def mutate_after_read(archive, *args, **kwargs):
                    nonlocal changed
                    view = original_read(archive, *args, **kwargs)
                    entry = args[0] if args else kwargs.get('name')
                    if not changed and getattr(entry, 'filename', entry) == name and archive.fp.name == str(self.b):
                        with self.b.open('r+b') as stream:
                            stream.seek(-1, os.SEEK_END)
                            last = stream.read(1)
                            stream.seek(-1, os.SEEK_END)
                            stream.write(bytes([last[0] ^ 1]))
                        os.utime(self.b, ns=(before.st_atime_ns, before.st_mtime_ns))
                        changed = True
                    return view

                original_read = ZipFile.read
                with patch.object(ZipFile, 'read', mutate_after_read):
                    try:
                        with self.assertRaisesRegex(measurement.VerifiedZipChanged, 'ZIP changed during inspection'):
                            if mode == 'snapshot':
                                measure_snapshot(self.b, [name])
                            else:
                                measure(self.a, self.b, [name])
                    finally:
                        self.assertTrue(changed)
                        after = self.b.stat()
                        self.assertEqual((after.st_size, after.st_mtime_ns), (before.st_size, before.st_mtime_ns))

    def test_rejects_path_rebound_after_open(self):
        name = 'native-detail.log'
        self.archive(self.a, 12, 1, [(name, b'{}\n')])
        self.archive(self.b, 21, 2, [(name, b'{}\n{}\n')])
        other = self.b.with_name('other.zip')
        other.write_bytes(self.b.read_bytes())
        before = self.b.stat()
        os.utime(other, ns=(before.st_atime_ns, before.st_mtime_ns))
        original_stat = Path.stat
        original_segment = measurement._segment

        for mode in ('snapshot', 'delta'):
            with self.subTest(mode=mode):
                rebound = False

                def stat(path, *args, **kwargs):
                    # Windows may forbid renaming an open file; simulate its path lookup only.
                    return original_stat(other if rebound and path == self.b else path, *args, **kwargs)

                def segment(*args, **kwargs):
                    nonlocal rebound
                    result = original_segment(*args, **kwargs)
                    rebound = True
                    return result

                with patch.object(Path, 'stat', stat), patch.object(measurement, '_segment', segment):
                    try:
                        with self.assertRaisesRegex(measurement.VerifiedZipChanged, 'ZIP changed during inspection'):
                            if mode == 'snapshot':
                                measure_snapshot(self.b, [name])
                            else:
                                measure(self.a, self.b, [name])
                    finally:
                        self.assertTrue(rebound)

    def test_locator_rejects_archive_changed_after_row_read(self):
        name, row = 'native-detail.log', b'{}\n'
        self.archive(self.a, 12, 1, [(name, row)])
        path = self.a
        initial = path.stat()
        args = (path, sha256(path.read_bytes()).hexdigest(), name, 0, 1, 0, len(row), sha256(row).hexdigest())
        self.assertEqual(verify_line(*args)['state'], 'verified-line-bytes')

        class ChangeAfterRowRead(ZipFile):
            def __exit__(self, *exc):
                super().__exit__(*exc)
                with path.open('r+b') as stream:
                    stream.seek(-1, os.SEEK_END)
                    last = stream.read(1)
                    stream.seek(-1, os.SEEK_END)
                    stream.write(bytes([last[0] ^ 1]))
                os.utime(path, ns=(initial.st_atime_ns, initial.st_mtime_ns))

        with patch('verify_log_line_locator.zipfile.ZipFile', ChangeAfterRowRead):
            try:
                with self.assertRaisesRegex(ValueError, 'ZIP changed during inspection'):
                    verify_line(*args)
            finally:
                after = path.stat()
                self.assertEqual((after.st_size, after.st_mtime_ns), (initial.st_size, initial.st_mtime_ns))
                self.assertNotEqual(sha256(path.read_bytes()).hexdigest(), args[1])

    def test_exact_bytes_history_attribution_and_witness(self):
        n = 'native-detail.log'
        first = b'{"event":"prior"}\r\n'
        current = b'{"event":"sample","pid":37,"writerProcessCreation100ns":"92"}\r\n'
        history = current.replace(b'"92"', b'"93"')
        invalid = b'not-json\n'
        self.archive(self.a, 12, 1, [(n, first)])
        self.archive(self.b, 21, 2, [(n, first + current + history + invalid)])
        view = measure(self.a, self.b, [n])
        result, = view['members']
        self.assertEqual(view['reportedExportStartDeltaMs'], 9)
        self.assertEqual(result['state'], 'exact-lf-prefix-delta')
        self.assertEqual(result['deltaBytes'], len(current + history + invalid))
        self.assertEqual(result['rowsByReportedWriter'], {'export-writer': 1, 'same-pid-other-birth': 1, 'writer-unresolved': 1})
        sample = result['events'][0]
        self.assertEqual((sample['event'], sample['rows'], sample['bytes']), ('sample', 2, len(current + history)))
        e = sample['example']
        self.assertEqual((e['line'], e['byteOffset']), (2, len(first)))
        self.assertEqual(verify_line(self.b, e['archiveSha256'], n, e['archiveEntryOccurrence'], e['line'],
                                     e['byteOffset'], e['byteLength'], e['rawLineSha256'])['state'], 'verified-line-bytes')

    def test_inventory_keeps_discovery_staged_claim_and_packed_bytes_separate(self):
        cost, runtime, fault = 'input-host-cost.log', 'yeman-fan-host-runtime.log', 'fan-host-fault.log'
        operation = dict(id='37-12-1', schema=1, writerPid=37, writerProcessCreation100ns='92', ordinal='1',
                         startedTickMs='12', scope='admitted-ordinary-log-export;diagnostic-correlation-only')
        claimed = dict(schemaVersion=1, evidenceScope='discovery-before-snapshot-not-packed-byte-proof',
                       exportOperation=operation, files=[dict(name=cost, present=False,
                       missingReason='not-created-or-not-retained'), dict(name=runtime, present=True),
                       dict(name=fault, present=True), dict(name=fault, present=False)])
        staged = dict(schemaVersion=1, evidenceScope='actual-staged-files', files=[
            dict(entry=runtime, originalBytesRetained=True, bytes=30),
            dict(entry=fault, originalBytesRetained=True, bytes=3)])
        def prepare(discovery):
            self.archive(self.a, 12, 1, [('log-export-availability.json', json.dumps(discovery)),
                         ('log-export-snapshot.json', json.dumps(staged)), (fault, b'{}\n{}\n')])
            return measure_snapshot(self.a, [cost, runtime, fault], include_field_inventory=True)

        view = prepare(claimed)
        a, b, c = view['members']
        self.assertEqual(a['state'], 'missing-member')
        self.assertEqual(a['exportMemberPresenceV1']['missingReason'], 'not-created-or-not-retained')
        self.assertEqual(b['exportMemberPresenceV1']['stagedZipSizeComparison'], 'zip-member-absent')
        self.assertEqual(c['exportMemberPresenceV1']['discovery'], 'ambiguous')
        self.assertEqual(c['exportMemberPresenceV1']['stagedZipSizeComparison'], 'different-size')
        mismatched = prepare(dict(claimed, exportOperation=dict(operation, ordinal='2', id='37-12-2')))
        self.assertEqual(mismatched['exportMemberInventorySourcesV1']['discovery']['state'],
                         'operation-unqualified-or-differs')
        self.assertEqual(mismatched['members'][0]['exportMemberPresenceV1']['discovery'], 'not-reported')
        self.assertNotIn('missingReason', mismatched['members'][0]['exportMemberPresenceV1'])

    def test_virtual_snapshot_writer_boundary_stays_with_the_exact_copy(self):
        event = 'virtual-gamepad.log'
        sample = 'virtual-gamepad-samples.log'
        rotation = sample + '.1'
        copy = dict(schema=1, scope='original-shared-copy-calls-only', stage='copied',
                    sourceSizeKnown=True, sourceBytesAtOpen=3, successfulReadBytes=3,
                    successfulWriteBytes=3, readCalls=1, writeCalls=1, destinationCreated=True,
                    copyComplete=True, sourceStabilityProven=False, durableWriteProven=False,
                    resourceReturnProven=False)
        rows = [dict(entry=name, bytes=3, originalBytesRetained=True, copyObservation=dict(copy, **fields))
                for name, fields in ((event, {'virtualGamepadWriterBoundary': 'captured-under-writer-lock'}),
                                     (sample, {'virtualGamepadSamplesWriterBoundary': 'flush-failed'}),
                                     (rotation, {'virtualGamepadSamplesWriterBoundary': 'captured-under-writer-lock'}))]
        staged = dict(schemaVersion=1, evidenceScope='actual-staged-files', files=[{}, *rows])
        self.archive(self.a, 12, 1, [('log-export-snapshot.json', json.dumps(staged)),
                                    *((name, b'{}\n') for name in (event, sample, rotation))])
        members = measure_snapshot(self.a, [event, sample, rotation], include_field_inventory=True)['members']
        for i, (m, key, state) in enumerate(zip(members, ('virtualGamepadWriterBoundary',
                'virtualGamepadSamplesWriterBoundary', 'virtualGamepadSamplesWriterBoundary'),
                ('captured-under-writer-lock', 'flush-failed', 'inconsistent')), 1):
            witness = m['exportMemberPresenceV1']['copyObservationV1']
            self.assertEqual((witness['fileRowIndex'], witness['state'], witness['packedSizeComparison']),
                             (i, 'reported-complete', 'same-size'))
            self.assertEqual(witness['writerBoundaries'][key]['state'], state)

    def test_snapshot_separates_writers_stages_and_unterminated_tail(self):
        name = 'native-lifecycle.log.1'
        current = b'{"event":"input-host-cold-return","stage":"execution-deferred","pid":37,"writerProcessCreation100ns":"92"}\r\n'
        old = current.replace(b'"92"', b'"93"').replace(b'execution-deferred', b'execution-complete')
        unknown = current.replace(b'"execution-deferred"', b'{}').replace(b'"92"', b'null')
        invalid = b'bad-json\n'
        tail = current.rstrip(b'\r\n')
        rows = [current, old, unknown, invalid]
        self.archive(self.a, 12, 1, [(name, b''.join(rows) + tail)])
        report = measure_snapshot(self.a, [name, 'native-lifecycle.log'])
        member, missing = report['members']
        self.assertEqual(missing['state'], 'missing-member')
        self.assertEqual(member['completeLines'], 4)
        self.assertEqual(member['rowsByParseState'], {'object': 3, 'parse-rejected': 1})
        self.assertEqual(member['completeLineBytes'], sum(map(len, rows)))
        self.assertEqual(member['unterminatedTailBytes'], len(tail))
        self.assertEqual(member['memberBytes'], member['completeLineBytes'] + len(tail))
        groups = {(g['reportedWriter'], g['stage']): g for g in member['eventWriterVolumeV1']}
        self.assertEqual(set(groups), {('export-writer', 'execution-deferred'), ('same-pid-other-birth', 'execution-complete'),
                                      ('writer-unresolved', 'unrecognized-stage'), ('writer-unresolved', None)})
        for key, raw in zip((('export-writer', 'execution-deferred'), ('same-pid-other-birth', 'execution-complete'),
                             ('writer-unresolved', 'unrecognized-stage'), ('writer-unresolved', None)), rows):
            group = groups[key]
            self.assertEqual((group['rows'], group['bytes']), (1, len(raw)))
            e = group['example']
            self.assertEqual(verify_line(self.a, e['archiveSha256'], name, e['archiveEntryOccurrence'], e['line'],
                                         e['byteOffset'], e['byteLength'], e['rawLineSha256'])['state'], 'verified-line-bytes')

    def test_snapshot_missing_export_identity_does_not_guess_and_duplicates_are_ambiguous(self):
        name = 'native-lifecycle.log'
        row = b'{"event":"sample","pid":37,"writerProcessCreation100ns":"92"}\n'
        with warnings.catch_warnings():
            warnings.simplefilter('ignore', UserWarning)
            with ZipFile(self.a, 'w') as archive:
                archive.writestr(name, row)
                archive.writestr(name + '.1', row)
                archive.writestr(name + '.1', row)
        report = measure_snapshot(self.a, [name, name + '.1'])
        self.assertIsNone(report['reportedExport'])
        member, duplicate = report['members']
        self.assertEqual(member['rowsByReportedWriter'], {'export-writer-unresolved': 1})
        self.assertEqual(duplicate['state'], 'ambiguous-member')

    def test_shortcut_edge_receipts_separate_writer_hook_and_action(self):
        name='native-lifecycle.log'
        base=dict(event='oem-shortcut-edge-delivery',pid=37,writerProcessCreation100ns='92',
                  source='recorded-keyboard-chord',current=True,consumed=True,keyUp=False,
                  hookDecisionKnown=True,hookDecision='suppressed',actionExecutionProven=False,keys='private')
        def line(**kw):
            return json.dumps(dict(base,**kw)).encode()+b'\r\n'
        prefix=line(writerProcessCreation100ns='93')
        rows=[line(),line(keyUp=True,hookDecision='prefix-buffered'),line(source='recorded-mouse-edge'),
              line(source='private',hookDecision='private'),line(current=1,keyUp=None,hookDecisionKnown=1),
              line(pid=40),line(pid=True),line(schema=2,scope='keyboard-action-admission',accepted=True)]
        self.archive(self.a,10,1,[(name,prefix)])
        self.archive(self.b,20,2,[(name,prefix+b''.join(rows))])
        both=measure_snapshot(self.b,[name])['members'][0]['shortcutEdgeVolumeV1']
        delta=measure(self.a,self.b,[name])['members'][0]['shortcutEdgeVolumeV1']
        self.assertEqual(sum(g['rows'] for g in both['groups']),9)
        self.assertEqual(sum(g['bytes'] for g in delta['groups']),sum(map(len,rows)))
        self.assertNotIn('private',json.dumps(both))
        self.assertNotIn('same-pid-other-birth',json.dumps(delta))
        own={g['source']:g for g in delta['groups'] if g['reportedWriter']=='export-writer'}
        self.assertEqual(len(own),4)
        g=own['recorded-keyboard-chord']
        self.assertEqual(g['direction'],{'down':1,'up':1,'unknown':1})
        self.assertEqual(g['hookDecision'],{'suppressed':1,'prefix-buffered':1,'unknown':1})
        self.assertEqual(g['current'],{'true':2,'unknown':1})
        self.assertEqual(g['consumed'],{'true':3})
        self.assertEqual((g['first']['line'],g['last']['line']),(2,6))
        self.assertEqual(g['last']['rawLineSha256'],sha256(rows[4]).hexdigest())
        self.assertNotIn('hookDecision',own['keyboard-action-admission'])
        self.assertFalse(delta['actionExecutionProven'])

    def test_shortcut_failures_are_not_hook_edges_or_action_counts(self):
        name='native-lifecycle.log.1'
        def line(**fields):
            return json.dumps(dict(event='oem-shortcut-edge-delivery',pid=37,
                writerProcessCreation100ns='92',**fields)).encode()+b'\n'
        def admission(stage,value):
            return line(schema=2,scope='keyboard-action-admission',stage=stage,accepted=value)
        source='explicit-keyboard-function'
        reason='post-or-fifo-full-original-input-retained'
        rows=[line(source=source,keyUp=True,consumed=False,current=True),
              line(source=source,reason=reason,count=17),line(source=source,reason=reason,count=True),
              line(reason='post-failed-live-sampling-retained',count=2**32),
              line(reason='message-receipt-capacity-refused-live-sampling-retained',count=3),
              admission('serial-queue-submit',True),admission('keyboard-worker-submit',False),
              admission('keyboard-worker-context',False),admission('private-stage',1),
              line(reason='queued-power-scope-retired',ok=False),
              line(source=source,reason='private-reason',count=100)]
        self.archive(self.a,10,1,[(name,b''.join(rows))])
        view=measure_snapshot(self.a,[name])['members'][0]['shortcutEdgeVolumeV1']
        groups={g['source']:g for g in view['groups']}
        self.assertEqual(sum(g['rows'] for g in groups.values()),len(rows))
        self.assertEqual(groups[source]['direction'],{'up':1})
        failures=groups['delivery-summary']
        self.assertNotIn('direction',failures)
        self.assertEqual(failures['rows'],4)
        self.assertEqual(failures['invalidCountRows'],2)
        self.assertEqual(failures['reportedCounts'],{reason:17,'message-receipt-capacity-refused-live-sampling-retained':3})
        self.assertEqual(groups['delivery-refusal']['reasons'],{'queued-power-scope-retired':1})
        self.assertEqual(groups['keyboard-action-admission']['byStage'],{
            'serial-queue-submit':{'true':1},'keyboard-worker-submit':{'false':1},
            'keyboard-worker-context':{'false':1},'unknown':{'unknown':1}})
        self.assertNotIn('private',json.dumps(view))

    def test_deck_source_edges_require_qualified_consecutive_frames(self):
        name='native-lifecycle.log'
        def edge(live,seq,tick=10,src=None,**edits):
            source=dict(inactiveWithoutSource=not live,live=live,snapshotKnown=True,readContextStable=True,
                inputSource='neptune-hid' if live else 'none',admittedMask=0,topologyGeneration=7,
                powerGeneration=8,readAttemptSequence=seq,readStartedTick=tick,readCompletionAgeMs=0)
            if live:
                source['neptuneReadOmissionV1']='motion-unobserved'
            source.update(src or {})
            row=dict(event='input-host-frame-evidence',pid=37,writerProcessCreation100ns='92',
                diagnosticOnly=True,diagnosticRecoveryReoffer=False,formatVersion=2,frameCopiesV1=1,
                snapshotReason='state-change',powerLifecycle='ready',powerGeneration=8,
                identityObservedTopology=7,hostSubmission='publication-suppressed',hostActive=False,
                publicationReason='virtual-target-disabled',frameProof={},source=source,observedTick=tick)
            return json.dumps(dict(row,**edits)).encode()+b'\n'
        left,right=edge(False,1),edge(True,2)
        def read(body,cut=0):
            self.archive(self.a,12,1,[(name,body)])
            view=measure_snapshot(self.a,[name],neptune_prefix_bytes={name:cut})['members'][0]
            return view['nativeFrameVolumeV1'].get('deckSourceEdgesV1')
        report=read(left+right+edge(False,5,20))
        by={v['direction']:v for v in report['groups']}
        self.assertEqual(by['to-deck']['tiedTicks'],1)
        self.assertEqual(by['to-none']['longest']['tickDeltaMs'],10)
        self.assertEqual(by['to-none']['longest']['attemptDelta'],3)
        self.assertEqual(by['to-none']['longest']['left']['rawLineSha256'],sha256(right).hexdigest())
        self.assertIsNone(read(left+right,len(left)))
        restored=read(left+edge(True,2,src=dict(neptuneUnobservedTailV1=[1,2,3,10])))
        self.assertEqual(restored['groups'][0]['pairs'],1)
        for bad in (b'{\n',edge(True,2,pid=38),edge(True,2,writerProcessCreation100ns='93'),
                edge(True,2,diagnosticRecoveryReoffer=True),edge(True,2,hostActive=True),
                edge(True,2,powerGeneration=9),edge(True,2,identityObservedTopology=True),
                edge(True,2,src=dict(readContextStable=False)),edge(True,2,src=dict(readCompletionAgeMs=1)),
                edge(True,2,src=dict(neptuneUnobservedTailV1=[1,2,3,9])),
                edge(True,2,src=dict(neptuneReadOmissionV1='private'))):
            self.assertIsNone(read(left+bad+right))
        for bad in (edge(True,1),edge(True,2,9),edge(True,2,src=dict(topologyGeneration=8),identityObservedTopology=8)):
            self.assertIsNone(read(left+bad))

    def test_native_frame_volume_preserves_writer_and_selection(self):
        name='native-detail.log'
        frame=dict(event='input-host-frame-evidence',formatVersion=2,diagnosticOnly=True,
            diagnosticRecoveryReoffer=False,snapshotReason='periodic',frameScopeSchema=1,
            hostActive=False,hostSubmission='publication-suppressed',publicationReason='virtual-target-disabled',
            pid=37,writerProcessCreation100ns='92',frameProof={},frameCopiesV1=1)
        source=dict(inactiveWithoutSource=True,live=False,readContextStable=True,snapshotKnown=True,
                    powerGeneration=4,topologyGeneration=8,readStartedTick=10,inputSource='none',admittedMask=0)
        def line(src=None,**patch):
            return json.dumps(dict(frame,source=dict(source,**(src or {})),**patch)).encode()+b'\n'
        prefix=line()
        tail=[line(),line(dict(inactiveTopologySample=True)),line(writerProcessCreation100ns='93'),
              line(dict(live=True)),line(dict(admittedMask=False)),line(dict(hidReport='private')),
              line(dict(readCompletedTick=10)),line(hostActive=True),line(ok=False),
              line(dict(inactiveWithoutSource=False))]
        self.archive(self.a,12,1,[(name,prefix)])
        self.archive(self.b,21,2,[(name,prefix+b''.join(tail))])
        for report,n in [(measure_snapshot(self.b,[name]),2),(measure(self.a,self.b,[name]),1)]:
            member,=report['members']
            view=member['nativeFrameVolumeV1']
            self.assertEqual(view['lane'],'detail')
            self.assertNotIn('private',json.dumps(view))
            groups={(g['reportedWriter'],g['selection'],g['activity']):g for g in view['groups']}
            get=lambda a:groups['export-writer','periodic',a]
            self.assertEqual(get('inactive-without-source')['rows'],n)
            self.assertEqual(get('inactive-topology')['first']['line'],3)
            self.assertEqual(get('unqualified-marker')['rows'],5)
            self.assertEqual(get('not-marked-inactive')['rows'],1)
            self.assertEqual(groups['same-pid-other-birth','periodic','inactive-without-source']['rows'],1)
            self.assertEqual(groups['export-writer','explicit-failure','unqualified-marker']['rows'],1)
            self.assertEqual(sum(g['bytes'] for g in groups.values()),len(b''.join(tail))+(n-1)*len(prefix))
        transition=dict(frame,source=source,snapshotReason='state-change')
        del transition['frameScopeSchema']
        low='native-lifecycle.log'
        self.archive(self.a,12,1,[(low,json.dumps(transition).encode()+b'\n')])
        member,=measure_snapshot(self.a,[low])['members']
        self.assertEqual(member['nativeFrameVolumeV1']['lane'],'resident')
        self.assertEqual(member['nativeFrameVolumeV1']['groups'][0]['selection'],'state-change')

    def test_native_gate_volume_keeps_same_writer_on_off_and_conflicts_separate(self):
        name = 'native-lifecycle.log'
        common = dict(event='domain-log-gate', pid=37, writerProcessCreation100ns='92')
        payload = b''.join(json.dumps(dict(common, **fields)).encode() + b'\n' for fields in (
            dict(enabled=True, virtual=True), dict(enabled=False, virtual=False),
            dict(enabled=True, virtual=False), dict(enabled=1, virtual=True),
            dict(enabled=True, virtual=True, gyro=False), dict(enabled=False, virtual=False, gyro=True),
            dict(enabled=True, virtual=True, gyro=1), dict(enabled=False, virtual=False, gyro='off'),
            dict(enabled=True, virtual=True, gyro=True), dict(enabled=False, virtual=False, gyro=False),
            dict(enabled=False, virtual=False, gyro=None), dict(enabled=True, virtual=True, gyro=True, eventName='other'),
        ))
        self.archive(self.a, 12, 1, [(name, payload)])
        member, = measure_snapshot(self.a, [name])['members']
        groups = sorted(member['eventWriterVolumeV1'], key=lambda group: group['example']['line'])
        self.assertEqual([(g['stage'], g['reportedWriter'], g['rows']) for g in groups], [
            ('gate-on-gyro-unreported', 'export-writer', 1), ('gate-off-gyro-unreported', 'export-writer', 1),
            ('gate-fields-disagree', 'export-writer', 3), ('gate-fields-unqualified', 'export-writer', 5),
            ('gate-on', 'export-writer', 1), ('gate-off', 'export-writer', 1),
        ])

    def test_cold_return_requests_keep_power_and_process_epochs_separate(self):
        name = 'native-lifecycle.log'

        def line(**overrides):
            row = dict(event='input-host-cold-return', pid=37, writerProcessCreation100ns='92',
                       requestId=1, powerGeneration=7, stage='execution-deferred', gameInputVerified=False)
            row.update(overrides)
            return json.dumps(row).encode() + b'\n'

        rows = [line(), line(stage='execution-complete'), line(requestId=2),
                line(powerGeneration=8), line(writerProcessCreation100ns='93'),
                line(requestId=True), line(gameInputVerified=1)]
        self.archive(self.a, 12, 1, [(name, b''.join(rows))])
        member, = measure_snapshot(self.a, [name])['members']
        view = member['coldReturnRequestVolumeV1']
        self.assertEqual((view['rowsWithoutQualifiedRequest'], view['rowsBeyondGroupLimit']), (1, 0))
        groups = sorted(view['groups'], key=lambda x: x['example']['line'])
        self.assertEqual([(g['creation100ns'], g['requestId'], g['powerGeneration'], g['stage'], g['gameInputField'])
                          for g in groups], [
            ('92', 1, 7, 'execution-deferred', 'reported-false'),
            ('92', 1, 7, 'execution-complete', 'reported-false'),
            ('92', 2, 7, 'execution-deferred', 'reported-false'),
            ('92', 1, 8, 'execution-deferred', 'reported-false'),
            ('93', 1, 7, 'execution-deferred', 'reported-false'),
            ('92', 1, 7, 'execution-deferred', 'unqualified'),
        ])
        for group in groups:
            e = group['example']
            self.assertEqual(verify_line(self.a, e['archiveSha256'], name, 0, e['line'], e['byteOffset'],
                                         e['byteLength'], e['rawLineSha256'])['state'], 'verified-line-bytes')

    def test_snapshot_distinguishes_host_cost_windows_and_lifecycle(self):
        name = 'input-host-cost.log'
        window = b'{"writerPid":99,"writerBirthFileTime":"91","windowMs":1000,"frames":0}\n'
        lifecycle = b'{"kind":"usbip-transport-lifecycle","windowMs":1000,"frames":5,"writerPid":99}\n'
        created = b'{"kind":"usbip-transport-lifecycle","usbipTransport":{"hostPid":37,"phase":"target-created"}}\n'
        failed = b'{"kind":"usbip-transport-lifecycle","usbipTransport":{"phase":"target-created","state":"observation-error"}}\n'
        summary = b'{"kind":"cost-window-summary","writerPid":99}\n'
        worker_failure = b'{"kind":"cost-window-failed","writerPid":99}\n'
        unknown = window.replace(b'1000', b'true')
        self.archive(self.a, 12, 1, [(name, window + lifecycle + created + failed + summary + worker_failure + unknown)])
        member, = measure_snapshot(self.a, [name])['members']
        groups = {(g['event'], g['reportedWriter'], g['stage']): g['bytes'] for g in member['eventWriterVolumeV1']}
        self.assertEqual(groups, {('host-cost-window', 'other-writer', None): len(window),
                                  ('usbip-transport-lifecycle', 'writer-unresolved', 'observation-unavailable'): len(lifecycle),
                                  ('usbip-transport-lifecycle', 'writer-unresolved', 'target-created'): len(created),
                                  ('usbip-transport-lifecycle', 'writer-unresolved', 'observation-error'): len(failed),
                                  ('cost-window-summary', 'writer-unresolved', None): len(summary),
                                  ('cost-window-failed', 'writer-unresolved', None): len(worker_failure),
                                  ('(unclassified)', 'other-writer', None): len(unknown)})

    def test_host_cost_snapshot_exposes_budget_receipts_with_original_locations(self):
        name = 'input-host-cost.log'
        policy = 'VC-MSI-COST-LOG-BUDGET-20261024-R1'
        window = dict(writerPid=37, frames=30, windowMs=1000, msiCostWindowDeferred=dict(
            version=2, logBudgetPolicy=policy, recordMaxBytes=16384))
        budget = dict(schemaVersion=2, policy=policy, recordMaxBytes=16384, completePayloadRetained=False,
                      state='bulk-evidence-omitted', originalRecordBytes=32000,
                      omittedFields=['steamDeckPadSubmissions', 'usbipTransport'])
        bulk = dict(window, steamDeckPadSubmissions=None, usbipTransport=None, diagnosticBudget=budget)
        summary = dict(writerPid=37, capturedFrames=40, kind='cost-window-summary', diagnosticBudget=dict(
            schemaVersion=1, policy=policy, recordMaxBytes=16384, completePayloadRetained=False,
            state='cost-window-summary', originalRecordBytes=47000, identityTextMayBeTruncated=True,
            reason='non-bulk-metadata-over-budget'))
        plain, omission, fallback = ((json.dumps(row) + '\r\n').encode() for row in (window, bulk, summary))
        tail = fallback.rstrip(b'\r\n')
        data = b'\xef\xbb\xbf' + plain + b'broken\n' + omission + fallback + tail
        self.archive(self.a, 12, 1, [(name, data)])
        member, = measure_snapshot(self.a, [name])['members']
        report = member['msiCostBudgetEvidence']
        self.assertEqual(report['rowsByState'], {'window-without-budget-receipt': 1, 'bulk-evidence-omitted': 1,
                                                 'cost-window-summary': 1})
        self.assertEqual(report['retainedLineFootprintV1']['bytesOutsideClassifiedRows'], len(b'broken\n') + len(tail))
        self.assertEqual(report['retainedLineFootprintV1']['memberBytes'], len(data))
        self.assertEqual(set(report['receiptLocations']), {3, 4})
        for e in report['receiptLocations'].values():
            self.assertEqual(verify_line(self.a, e['archiveSha256'], name, e['archiveEntryOccurrence'], e['line'],
                                         e['byteOffset'], e['byteLength'], e['rawLineSha256'])['state'],
                             'verified-line-bytes')

    def test_compact_pad_witness_last_location_survives_duplicate_rows(self):
        name = 'input-host-cost.log'
        policy = 'VC-MSI-COST-LOG-BUDGET-20261024-R1'
        row = dict(writerPid=37, frames=4, windowMs=1000, t=100, epoch=1, powerGeneration=2,
                   runId='r', hostInstanceId='h', padSelectionV1='captured', steamDeckPadSubmissions=None,
                   usbipTransport=None, steamDeckPadSubmissionSummary=dict(SubmittedPadWitness=None),
                   diagnosticBudget=dict(schemaVersion=2,policy=policy,recordMaxBytes=16384,
                       originalRecordBytes=24000,completePayloadRetained=False,state='bulk-evidence-omitted',
                       omittedFields=['steamDeckPadSubmissions','usbipTransport']),
                   msiCostWindowDeferred=dict(version=4,runId='r',queue={},recordMaxBytes=16384,
                       logBudgetPolicy=policy))
        raw = (json.dumps(row)+'\n').encode()
        self.archive(self.a, 12, 1, [(name, raw*3 + raw[:-1])])
        member, = measure_snapshot(self.a, [name])['members']
        report = member['msiCostBudgetEvidence']
        self.assertEqual(report['padWitnessesV1']['rowsByState'], {'submitted:unavailable':3})
        self.assertEqual(report['padWitnessesV1']['lastLines'], {'submitted:unavailable':3})
        self.assertEqual(set(report['receiptLocations']), {1,3})
        ref = report['receiptLocations'][3]
        self.assertEqual(ref['byteOffset'], 2*len(raw))
        self.assertEqual(verify_line(self.a,ref['archiveSha256'],name,ref['archiveEntryOccurrence'],3,
                         ref['byteOffset'],ref['byteLength'],ref['rawLineSha256'])['state'],'verified-line-bytes')
        cache=dict(version=3,completePayloadRetained=False,controllerGenerationCurrentBefore=True,
                   controllerGenerationCurrentAfter=True,snapshot=dict(CachedPadWitness=dict(
                       PacketCounter=42,TouchMask=1,ClickMask=2,ButtonBitsHex=None)))
        both=dict(row,usbipTransportSummary=cache,steamDeckPadSubmissionSummary=dict(
            SubmittedPadWitness=dict(PacketCounter=42,TouchMask=2,ClickMask=1,SourceTick=1,
                                     SampleSequence=2,NeutralCommand=False)))
        off=dict(both,padSelectionV1='gate-off')
        del off['steamDeckPadSubmissionSummary']
        late=dict(both,usbipTransportSummary=dict(cache,snapshot=None,controllerGenerationCurrentAfter=False,
            omission='controller-generation-ended-during-observation'))
        early=dict(both,usbipTransportSummary=dict(version=3,completePayloadRetained=False,snapshot=None,
            controllerGenerationCurrentBefore=False,omission='controller-generation-ended-or-reference-unavailable'))
        conflict=dict(both,padSelectionV1='gate-off')
        data=b''.join((json.dumps(r)+'\n').encode() for r in [both,off,both,late,early,conflict,both,off])
        self.archive(self.a,12,1,[(name,data[:-1])])
        report=measure_snapshot(self.a,[name])['members'][0]['msiCostBudgetEvidence']
        contexts=report['padWitnessesV1']['rowContextsV1']
        self.assertEqual(contexts['rowsByState'],{'both-reported':3,'cached-with-gate-off':1,
            'submitted-with-retired-during-read':1,'submitted-with-stale-before-read':1})
        self.assertEqual(contexts['lastLines']['both-reported'],7)
        self.assertEqual(contexts['firstLines']['cached-with-gate-off'],2)
        for number in (1,2,4,5,7):
            e=report['receiptLocations'][number]
            self.assertEqual(e['rawLineSha256'],sha256(data.splitlines(True)[number-1]).hexdigest())
        def witness(sub,hex_bits):
            payload=both['steamDeckPadSubmissionSummary']['SubmittedPadWitness']
            observed=dict(cache['snapshot']['CachedPadWitness'],ButtonBitsHex=hex_bits)
            return dict(both,steamDeckPadSubmissionSummary=dict(SubmittedPadWitness=dict(payload,**sub)),
                        usbipTransportSummary=dict(cache,snapshot=dict(CachedPadWitness=observed)))
        good=witness(dict(PadBitsV1=9),'80000000000C0200')
        mismatch=witness(dict(PadBitsV1=8),'0000000000000000')
        invalid=witness(dict(PadBitsV1=True),'private')
        zero=witness(dict(PadBitsV1=0,TouchMask=0,ClickMask=0),None)
        data=b''.join((json.dumps(r)+'\n').encode() for r in [both,good,zero,good,both,mismatch,invalid,good])
        self.archive(self.a,12,1,[(name,data[:-1])])
        report=measure_snapshot(self.a,[name])['members'][0]['msiCostBudgetEvidence']
        masks=report['padWitnessesV1']['maskChecksV1']
        self.assertEqual(masks['rowsByState'],{'submitted:missing-bits':2,'cached:missing-bits':3,
            'submitted:consistent':3,'cached:consistent':2,'submitted:mask-conflict':1,
            'cached:mask-conflict':1,'submitted:invalid-bits':1,'cached:invalid-bits':1})
        self.assertEqual(masks['firstLines']['submitted:consistent'],2)
        self.assertEqual(masks['lastLines']['cached:consistent'],4)
        self.assertNotIn('private',json.dumps(masks))
        for number in (2,4):
            e=report['receiptLocations'][number]
            self.assertEqual(e['rawLineSha256'],sha256(data.splitlines(True)[number-1]).hexdigest())

    def test_pad_selection_locations_do_not_promote_unterminated_or_repeat_windows(self):
        name = 'input-host-cost.log'
        window = dict(writerPid=37, frames=4, windowMs=1000, t=100, epoch=1, powerGeneration=2,
                      runId='r', hostInstanceId='h', padSelectionV1='gate-off', steamDeckPadSubmissions=None,
                      msiCostWindowDeferred=dict(version=4,runId='r',queue={},recordMaxBytes=16384,
                          logBudgetPolicy='VC-MSI-COST-LOG-BUDGET-20261024-R1'))
        first = (json.dumps(window)+'\r\n').encode()
        tail = json.dumps(dict(window,padSelectionV1='other-persona')).encode()
        self.archive(self.a, 12, 1, [(name, b'bad\n'+first+first+tail)])
        member, = measure_snapshot(self.a, [name])['members']
        report = member['msiCostBudgetEvidence']
        self.assertEqual(report['padPayloadV1']['rowsByState'], {'gate-off':2})
        self.assertEqual(report['padPayloadV1']['firstLines'], {'gate-off':2})
        self.assertEqual(set(report['receiptLocations']), {2})
        e = report['receiptLocations'][2]
        self.assertEqual(verify_line(self.a, e['archiveSha256'], name, e['archiveEntryOccurrence'], 2,
            e['byteOffset'], e['byteLength'], e['rawLineSha256'])['state'], 'verified-line-bytes')

    def test_host_cost_compaction_requires_exact_prior_suffix_and_complete_markers(self):
        name = 'input-host-cost.log'
        dropped = b'{"writerPid":37,"windowMs":1000,"frames":1}\n'
        kept = dropped.replace(b'"frames":1', b'"frames":2')
        omitted = b'{"kind":"cost-record-omitted","originalBytes":65537,"completePayloadRetained":false}\n'
        cid = '1' * 32

        def line(**fields):
            return json.dumps(fields).encode() + b'\n'

        begin = line(event='log-retention-begin', compactionId=cid, writerPid=73,
                     policy='newest-lines-single-active-20MB', sourceBytes=len(dropped + kept),
                     droppedPrefixBytes=len(dropped), retainedSourceBytes=len(kept), historyComplete=False,
                     sourceEndedWithNewline=True, sourceOrder='retained-file-order;not-process-session-proof')
        end = line(event='log-retention-end', compactionId=cid, retainedSourceBytes=len(kept),
                   historyComplete=False, partialTailRetained=False, newRowsFollow=True)
        self.archive(self.a, 12, 1, [(name, dropped + kept)])
        self.archive(self.b, 21, 2, [(name, begin + kept + end + omitted)])
        member, = measure(self.a, self.b, [name], recover_first_rotation=True)['members']
        self.assertEqual(member['state'], 'not-an-established-prefix')
        self.assertNotIn('deltaBytes', member)
        witness = member['costCompactionWitnessV1']
        self.assertEqual((witness['compactionId'], witness['matchedSourceBytes']), (cid, len(kept)))
        post = witness['postMarkerRetained']
        self.assertEqual((post['retainedLines'], post['retainedBytes']), (1, len(omitted)))
        group, = post['eventWriterVolumeV1']
        self.assertEqual(group['event'], 'cost-record-omitted')
        e = group['example']
        self.assertEqual((e['line'], e['byteOffset']), (4, len(begin + kept + end)))
        self.assertEqual(verify_line(self.b, e['archiveSha256'], name, e['archiveEntryOccurrence'],
                                     e['line'], e['byteOffset'], e['byteLength'], e['rawLineSha256'])['state'],
                         'verified-line-bytes')
        escaped_end = end.replace(b'log-retention-end', b'log-\\u0072etention-end')
        for bad in (begin + dropped + end + omitted, begin + kept + end + escaped_end + omitted,
                    begin + kept + omitted, begin + kept + end + omitted[:-1]):
            self.archive(self.b, 21, 2, [(name, bad)])
            rejected, = measure(self.a, self.b, [name])['members']
            self.assertEqual(rejected['state'], 'not-an-established-prefix')
            self.assertNotIn('costCompactionWitnessV1', rejected)
            self.assertNotIn('deltaLines', rejected)

    def test_host_cost_delta_preserves_failure_and_rotated_locator(self):
        name = 'input-host-cost.log'
        old = b'{"writerPid":37,"writerBirthFileTime":"92","windowMs":1000,"frames":0}\n'
        failure = b'{"kind":"cost-window-failed","writerPid":37,"writerBirthFileTime":"92"}\n'
        bad = b'not-json\n'
        active = old.replace(b'"92"', b'"93"')
        self.archive(self.a, 12, 1, [(name, old)])
        for entries, state in [([(name, old)], 'identical'), ([], 'missing-member'),
                               ([(name, bad + old)], 'not-an-established-prefix'),
                               ([(name, old + b'{')], 'not-lf-bounded')]:
            with self.subTest(state=state):
                self.archive(self.b, 21, 2, entries)
                row, = measure(self.a, self.b, [name])['members']
                self.assertEqual(row['state'], state)
                self.assertEqual(row.get('deltaLines'), 0 if state == 'identical' else None)
        self.archive(self.b, 21, 2, [(name, active), (name + '.1', old + failure + bad)])
        row, = measure(self.a, self.b, [name], recover_first_rotation=True)['members']
        self.assertEqual(row['state'], 'exact-prefix-in-first-rotation')
        self.assertNotIn('deltaLines', row)
        self.assertEqual(row['laterActive']['retainedLines'], 1)
        suffix = row['rotatedSuffix']
        self.assertEqual(suffix['rowsByParseState'], {'object': 1, 'parse-rejected': 1})
        group = next(g for g in suffix['eventWriterVolumeV1'] if g['event'] == 'cost-window-failed')
        self.assertEqual((group['bytes'], group['reportedWriter']), (len(failure), 'export-writer'))
        e = group['example']
        self.assertEqual((e['line'], e['byteOffset']), (2, len(old)))
        self.assertEqual(verify_line(self.b, e['archiveSha256'], name + '.1', e['archiveEntryOccurrence'],
                                     e['line'], e['byteOffset'], e['byteLength'], e['rawLineSha256'])['state'],
                         'verified-line-bytes')

    def test_host_exit_receipts_reuse_settlement_validation_and_preserve_locations(self):
        name = 'input-host-fatal.log'
        detail = dict(ExitCode=0, SourceExitCode=0, ManagedReleaseComplete=True, Retried=False,
                      ReleaseAttempts=1, DirectReleaseAttempts=1, ResourceDisposition='managed-release-complete',
                      Reason='shutdown-ordered', FirstDetail='', FinalDetail='')
        row = dict(kind='resource-settlement', reason='terminal-cleanup-complete', pid=37,
                   writerProcessCreation100ns='92', t=123456, uptimeMs=100, detail=json.dumps(detail))
        good = b'\xef\xbb\xbf' + json.dumps(row).encode() + b'\n'
        bad = json.dumps(dict(row, detail=json.dumps(dict(detail, ManagedReleaseComplete=False)))).encode() + b'\n'
        self.archive(self.a, 12, 1, [(name, good + bad + b'{')])
        member, = measure_snapshot(self.a, [name])['members']
        self.assertEqual(member['unterminatedTailBytes'], 1)
        groups = sorted(member['eventWriterVolumeV1'], key=lambda g: g['example']['line'])
        self.assertEqual([(g['event'], g['stage'], g['reportedWriter'], g['bytes']) for g in groups],
                         [('reported-resource-settlement', 'managed-release-complete', 'writer-unresolved', len(good)),
                          ('reported-resource-settlement', 'contradictory', 'writer-unresolved', len(bad))])
        for group in groups:
            e = group['example']
            self.assertEqual(verify_line(self.a, e['archiveSha256'], name, 0, e['line'], e['byteOffset'],
                                         e['byteLength'], e['rawLineSha256'])['state'], 'verified-line-bytes')

    def test_recovery_target_identity_never_uses_service_pid_as_target(self):
        name = 'recovery-service.log'
        rows = [b'{"event":"target-exited","pid":37}\n',
                b'{"event":"target-exited","pid":99,"targetPid":37,"targetProcessCreation100ns":"92"}\n',
                b'{"event":"target-exited","pid":37,"targetPid":37,"targetProcessCreation100ns":"91"}\n',
                b'{"event":"service-started","pid":37,"targetPid":99,"targetProcessCreation100ns":"92"}\n',
                b'{"event":"service-started","pid":37,"targetPid":37,"targetProcessCreation100ns":null}\n',
                b'{"event":"service-started","pid":37,"targetPid":37,"targetProcessCreation100ns":92}\n',
                b'{"event":"power-notify-registered","pid":37,"targetPid":37,"targetProcessCreation100ns":"92"}\n']
        prefix = b'{"event":"service-exited","pid":37}\n'
        self.archive(self.a, 12, 1, [(name, prefix)])
        self.archive(self.b, 21, 2, [(name, prefix + b''.join(rows))])
        expected = ('target-not-reported', 'target-is-export-writer', 'target-same-pid-other-birth',
                    'target-other-pid', 'target-birth-unavailable', 'target-identity-invalid')
        for report in (measure_snapshot(self.b, [name]), measure(self.a, self.b, [name])):
            member, = report['members']
            self.assertEqual(set(member['rowsByReportedWriter']), {'writer-unresolved'})
            groups = sorted(member['recoveryTargetVolumeV1'], key=lambda g: g['example']['line'])
            self.assertEqual([g['targetIdentity'] for g in groups], list(expected))
            for line, (group, raw) in enumerate(zip(groups, rows), 2):
                e = group['example']
                self.assertEqual((e['line'], group['rows'], group['bytes']), (line, 1, len(raw)))
                self.assertEqual(verify_line(self.b, e['archiveSha256'], name, e['archiveEntryOccurrence'], line,
                                             e['byteOffset'], e['byteLength'], e['rawLineSha256'])['state'], 'verified-line-bytes')
        with ZipFile(self.a, 'w') as archive:
            archive.writestr(name, rows[1])
        member, = measure_snapshot(self.a, [name])['members']
        group, = member['recoveryTargetVolumeV1']
        self.assertEqual(group['targetIdentity'], 'export-writer-unresolved')

    def test_recovery_decision_phases_show_without_inheriting_service_identity(self):
        import hashlib
        name = 'recovery-service.log'
        rows = [dict(event='unresponsive-confirmed', pid=37),
                dict(event='recovery-observation', pid=37, targetPid=37, processStartKey=0),
                dict(event='restart-skipped-intentional-exit', pid=37),
                dict(event='restart-result', pid=37, targetPid=37, targetProcessCreation100ns='92'),
                dict(event='recovery-probe-sample', pid=37, targetPid=37, targetProcessCreation100ns='92')]
        raw_lines = [(json.dumps(r)+'\n').encode() for r in rows]
        self.archive(self.b, 21, 2, [(name, b''.join(raw_lines))])
        member, = measure_snapshot(self.b, [name])['members']
        groups = {x['event']: x for x in member['recoveryTargetVolumeV1']}
        self.assertEqual({k:v['targetIdentity'] for k,v in groups.items()}, {
            'unresponsive-confirmed':'target-not-reported', 'recovery-observation':'target-identity-invalid',
            'restart-skipped-intentional-exit':'target-not-reported', 'restart-result':'target-is-export-writer'})
        for i, r in enumerate(rows[:4], 1):
            self.assertEqual(groups[r['event']]['example']['rawLineSha256'], hashlib.sha256(raw_lines[i-1]).hexdigest())

    def test_recovery_window_retains_late_target_boundary_and_distinct_intent_probes(self):
        from datetime import datetime
        import hashlib
        name = 'recovery-service.log'
        t = '2026-12-06T16:08:'
        def row(event, sec, **extra):
            return (json.dumps(dict(event=event, time=t+sec, pid=37, **extra))+'\n').encode()
        noise = row('confirmation-start','55.999') * 20
        intent = row('exit-intent-probe','56.000',open=True,signalled=True)
        data = (noise + intent + row('exit-intent-probe','56.001',open=True,signalled=False) +
                row('restart-skipped-intentional-exit','56.001',targetPid=37,targetProcessCreation100ns=None) +
                row('service-exited','56.002') + row('restart-result','57.000',targetPid=37,targetProcessCreation100ns='92') +
                row('restart-result','bad-raw-label') + row('recovery-probe-sample','56.002'))
        self.archive(self.b, 21, 2, [(name,data)])
        member, = measure_snapshot(self.b,[name], recovery_local_window=tuple(
            datetime.fromisoformat(t+s) for s in ('56.000','57.000')))['members']
        groups = member['recoveryLocalWindowV1']['groups']
        rows = {(g['event'],g['windowRelation'],g.get('exitIntentProbeState')):g for g in groups}
        hit = rows['exit-intent-probe','in-window','signalled']
        self.assertEqual(hit['targetIdentity'],'target-not-reported')
        self.assertEqual(hit['examples'][0]['byteOffset'],len(noise))
        self.assertEqual(hit['examples'][0]['rawLineSha256'],hashlib.sha256(intent).hexdigest())
        self.assertIn(('exit-intent-probe','in-window','not-signalled'),rows)
        self.assertEqual(rows['restart-skipped-intentional-exit','in-window',None]['targetIdentity'], 'target-birth-unavailable')
        self.assertEqual(rows['restart-result','at-or-after-window',None]['targetIdentity'],'target-is-export-writer')
        self.assertIn(('restart-result','local-time-unqualified',None),rows)
        self.assertNotIn('recovery-probe-sample',{g['event'] for g in groups})

    def test_snapshot_large_event_catalog_cannot_hide_cold_return_stage(self):
        name = 'native-lifecycle.log'
        prefix = b''.join(f'{{"event":"legacy-{i}"}}\n'.encode() for i in range(140))
        cold = b'{"event":"input-host-cold-return","stage":"execution-deferred","pid":37,"writerProcessCreation100ns":"92"}\n'
        self.archive(self.a, 12, 1, [(name, prefix + cold)])
        member, = measure_snapshot(self.a, [name])['members']
        cold_groups = [g for g in member['eventWriterVolumeV1'] if g['event'] == 'input-host-cold-return']
        self.assertEqual([(g['stage'], g['example']['line']) for g in cold_groups], [('execution-deferred', 141)])
        self.assertEqual(sum(g['bytes'] for g in member['eventWriterVolumeV1']), len(prefix + cold))

    def test_virtual_frame_export_rotation_aliases(self):
        names=['virtual-gamepad.log.previous','virtual-gamepad-frames.log.prev','virtual-gamepad-frames.log.previous']
        self.archive(self.a,12,1,[(spelling,b'{}\n') for name in names for spelling in (name,name.upper())])
        rows=measure_snapshot(self.a,names)['members']
        self.assertEqual([r['state'] for r in rows],['ambiguous-member']*3)

    def test_virtual_sample_classification_keeps_explicit_failures_and_wrong_lane_witnesses(self):
        name = 'virtual-gamepad-samples.log'
        data = [b'{"event":"input-idle-window","ok":true}\n',
                b'{"event":"input-idle-window","ok":false}\n',
                b'{"event":"system-xinput-heartbeat","success":false}\n',
                b'{"event":"input-signal-activity"}\n',
                b'{"event":"input-idle-window","ok":0}\n',
                b'{"eventName":"input-idle-window"}\n']
        self.archive(self.a, 12, 1, [(name, data[0])])
        self.archive(self.b, 21, 2, [(name, b''.join(data)), (name + '.1', b''.join(data))])
        snapshot, = measure_snapshot(self.b, [name + '.1'])['members']
        delta, = measure(self.a, self.b, [name])['members']
        for view, samples in ((snapshot, [data[0], data[4]]), (delta, [data[4]])):
            groups = {g['kind']: g['bytes'] for g in view['virtualGamepadFrequencyV1']}
            self.assertEqual(groups, {'periodic-sample': sum(map(len, samples)),
                                      'explicit-failure': len(data[1] + data[2]),
                                      'event-or-transition-evidence': len(data[3]), 'unclassified': len(data[5])})
            for hit in view['virtualSampleWrongLaneV1']:
                e = hit['example']
                self.assertEqual(verify_line(self.b, e['archiveSha256'], view['member'], e['archiveEntryOccurrence'],
                                             e['line'], e['byteOffset'], e['byteLength'], e['rawLineSha256'])['state'],
                                 'verified-line-bytes')
            self.assertEqual({hit['example']['line'] for hit in view['virtualSampleWrongLaneV1']}, {2, 3, 4})

    def test_native_readback_selections_preserve_writer_lane_and_raw_locations(self):
        def row(reason, **fields):
            value = dict(event='system-xinput-readback', reason=reason, source='system32-xinput1_4',
                         pid=37, writerPid=99, writerProcessCreation100ns='92')
            value.update(fields)
            return json.dumps(value).encode() + b'\r\n'

        scope = 'same-YMCC-process; HidHide exemption may apply; not external Steam proof'
        detail, resident = 'native-detail.1.log', 'native-lifecycle.log.previous'
        expected = {
            detail: [
                ('button-trajectory', 'export-writer', row('buttons-change', connectedMask=1, observerScopeSchema=1)),
                ('button-trajectory', 'same-pid-other-birth', row('buttons-change', connectedMask=1, observerScope=scope,
                                                                 writerProcessCreation100ns='91')),
                ('button-trajectory', 'other-writer', row('buttons-change', connectedMask=1, observerScope=scope,
                                                          pid=99, writerPid=37)),
                ('button-reason-only', 'writer-unresolved', row('buttons-change', connectedMask=1,
                                                               observerScopeSchema=True, pid=None, writerPid=37)),
            ],
            resident: [
                ('resident-first', 'export-writer', row('first', connectedMask=0, observerScope=scope)),
                ('resident-mask-change', 'export-writer', row('mask-change', connectedMask=1, observerScope=scope)),
                ('resident-module-or-entrypoint-unavailable', 'export-writer',
                 row('module-or-entrypoint-unavailable', available=False, observerScope=scope)),
                ('unverified-receipt', 'export-writer', row('unknown', connectedMask=1, observerScope=scope)),
            ],
        }
        prefix = b'{"event":"prior"}\n'
        self.archive(self.a, 12, 1, [(name, prefix) for name in expected])
        self.archive(self.b, 21, 2, [(name, prefix + b''.join(raw for _, _, raw in cases))
                                     for name, cases in expected.items()])
        results = measure(self.a, self.b, list(expected))['members']
        for result in results:
            name = result['member']
            groups = {(g['selection'], g['reportedWriter']): g for g in result['systemXinputReadbackSelectionsV1']}
            self.assertEqual(len(groups), len(expected[name]))
            self.assertEqual(sum(g['bytes'] for g in groups.values()), result['deltaBytes'])
            offset = len(prefix)
            for line, (selection, writer, raw) in enumerate(expected[name], 2):
                group = groups[selection, writer]
                self.assertEqual((group['rows'], group['bytes']), (1, len(raw)))
                e = group['example']
                self.assertEqual((e['member'], e['line'], e['byteOffset']), (name, line, offset))
                self.assertEqual(verify_line(self.b, e['archiveSha256'], name, e['archiveEntryOccurrence'], line,
                                             offset, e['byteLength'], e['rawLineSha256'])['state'], 'verified-line-bytes')
                offset += len(raw)

    def test_common_hid_delta_does_not_infer_kind_and_preserves_locations(self):
        name = 'native-detail.previous.log'
        base = dict(event='gamepad-common-hid-observation', reason='session-inactive', pid=37,
                    writerPid=99, writerProcessCreation100ns='92')
        marked = dict(base, schemaVersion=1, commonHidScopeV1=1, pipeline={}, isolationSharedReader={}, eligibility={})
        cases = [
            ('legacy-kind-unreported', 'session-inactive', 'export-writer', base),
            ('unmarked-kind', 'session-inactive', 'export-writer', dict(base, observationKind='steady-sample')),
            ('steady-sample', 'session-inactive', 'export-writer', dict(marked, observationKind='steady-sample')),
            ('first-or-changed', 'physical-context-unavailable', 'same-pid-other-birth',
             dict(marked, observationKind='first-or-changed', reason='physical-context-unavailable', writerProcessCreation100ns='91')),
            ('unsupported-encoding', 'reason-unreported-or-unrecognized', 'writer-unresolved',
             dict(marked, observationKind='first-or-changed', reason=['private'], commonHidScopeV1=True, pid=None)),
        ]
        prefix = b'{"event":"prior"}\n'
        raw = [(json.dumps(row) + '\r\n').encode() for *_, row in cases]
        self.archive(self.a, 12, 1, [(name, prefix)])
        self.archive(self.b, 21, 2, [(name, prefix + b''.join(raw))])
        result, = measure(self.a, self.b, [name])['members']
        groups = {(g['selection'], g['reason'], g['reportedWriter']): g for g in result['commonHidObservationSelectionsV1']}
        self.assertEqual(len(groups), len(cases))
        offset = len(prefix)
        for line, (case, span) in enumerate(zip(cases, raw), 2):
            group = groups[case[:3]]
            self.assertEqual((group['rows'], group['bytes']), (1, len(span)))
            e = group['example']
            self.assertEqual((e['member'], e['line'], e['byteOffset']), (name, line, offset))
            self.assertEqual(verify_line(self.b, e['archiveSha256'], name, e['archiveEntryOccurrence'], line,
                                         offset, e['byteLength'], e['rawLineSha256'])['state'], 'verified-line-bytes')
            offset += len(span)

    def test_unmeasured_states_do_not_report_growth(self):
        names = ['same.log', 'rotation.log', 'partial.log', 'duplicate.log', 'missing.log']
        self.archive(self.a, 12, 1, [(name, b'initial\n') for name in names])
        with warnings.catch_warnings():
            warnings.simplefilter('ignore', UserWarning)
            self.archive(self.b, 21, 2, [('same.log', b'initial\n'), ('rotation.log', b'rewritten\n'),
                                         ('partial.log', b'initial\nunclosed'), ('duplicate.log', b'initial\n'),
                                         ('duplicate.log', b'initial\nplus\n')])
        result = measure(self.a, self.b, names)['members']
        self.assertEqual([r['state'] for r in result], ['identical', 'not-an-established-prefix', 'not-lf-bounded',
                                                      'ambiguous-member', 'missing-member'])
        self.assertEqual(result[0]['deltaBytes'], 0)
        self.assertTrue(all('deltaBytes' not in r and 'events' not in r for r in result[1:]))

    def test_fan_page_retained_anchors(self):
        import hashlib
        from measure_log_zip_delta import _segment
        def row(n=1,base=None,birth='92',temp=1,**patch):
            state=dict(state='Ready',controlAccepting=True,hardwareWritesEnabled=True,unknownState=False,
                       hcCloseCleanupPending=False,oemRestoreConfirmed=False,lastTemperatureC=temp)
            snap=dict(kind='full')
            if base is None:state['deviceIdentity']='private-label'
            else:snap=dict(kind='unchanged',baselineRequestId='%032x'%base)
            detail=dict(method='GET',path='/api/state',diagnosticSource='page-telemetry',generation=7,
                        observationSchemaVersion=2,status=200,ok=True,bodyComplete=True,receiptValid=True,
                        bodyCompleteObserved=True,requestId='%032x'%n,receipt=dict(ok=True),response=state,stateSnapshot=snap)
            return json.dumps(dict(event='api.response',writerEnvelopeSchema=1,writerPid=37,
                writerProcessCreation100ns=birth,details=dict(detail,**patch))).encode()+b'\n'
        def scan(data,start=0):
            return _segment(data,start,int(bool(start)),'f'*64,'fan-api.log','fan-api.log',('37','92'))['fanPageAnchorsV1']
        full,short=row(),row(2,1)
        for body,expected in [(full+short,'consistent'),(short+full,'not-earlier'),
                (row(birth='93')+short,'not-in-segment'),(row(generation=8)+short,'not-in-segment'),
                (full+short+full,'duplicate-baseline'),(full+row(2,1,temp=True),'projection-conflict'),
                (full+row(2,1,receipt=dict(ok=False)),'invalid-reference'),
                (full+row(2,1,generation=True),'invalid-reference'),
                (full+row(1,1),'invalid-reference'),(full+row(2,1,bodyComplete=False),'invalid-reference')]:
            view=scan(body)
            self.assertEqual(view['counts'],{expected:1})
            self.assertNotIn('private-label',json.dumps(view))
            self.assertNotIn('%032x'%1,json.dumps(view))
        reused=row(birth='93')+row(2,1,birth='93')
        other=(full+short).replace(b'"writerPid": 37',b'"writerPid": 38')
        unknown=short.replace(b'"writerEnvelopeSchema": 1',b'"writerEnvelopeSchema": true')
        body=reused+other+unknown+full+short
        view=scan(body)
        groups=view['byWriterV1']
        self.assertEqual(view['counts'],{'consistent':3,'invalid-reference':1})
        for bucket,data in [('same-pid-other-birth',reused),('other-writer',other),
                            ('writer-unresolved',unknown),('export-writer',full+short)]:
            group=groups[bucket]
            state='invalid-reference' if bucket=='writer-unresolved' else 'consistent'
            self.assertEqual(group['counts'],{state:1})
            self.assertEqual(group['fullRows'],int(data!=unknown))
            self.assertEqual(group['fullBytes']+group['referenceBytes'],len(data))
            loc=group['first'][state]['reference']
            self.assertEqual(loc['rawLineSha256'],hashlib.sha256(data.splitlines(True)[-1]).hexdigest())
        self.assertEqual(groups['export-writer']['first']['consistent']['baseline']['line'],6)
        self.assertNotIn('export-writer',_segment(full+short,0,0,'f'*64,'fan-api.log','fan-api.log',None)
                         ['fanPageAnchorsV1']['byWriterV1'])
        self.assertEqual(scan(full)['byWriterV1']['export-writer']['fullRows'],1)
        self.assertNotIn('byWriterV1',scan(full+short+b'{'))
        pair=scan(full+short)['first']['consistent']
        for k,data in [('reference',short),('baseline',full)]:
            self.assertEqual(pair[k]['rawLineSha256'],hashlib.sha256(data).hexdigest())
        self.assertEqual(scan(full+short,len(full))['counts'],{'not-in-segment':1})
        def boundary(prefix,suffix):
            return _segment(prefix+suffix,len(prefix),prefix.count(b'\n'),'f'*64,
                            'fan-api.log','fan-api.log',('37','92'))['fanPageAnchorsV1']
        for prefix,suffix,state in [(full,short,'prefix-consistent'),(full+full,short,'duplicate-baseline'),
                (full,full+short,'duplicate-baseline'),(row(birth='93'),short,'not-in-member'),
                (row(generation=8),short,'not-in-member'),(row(temp=False),short,'projection-conflict'),
                (row(ok=False),short,'invalid-baseline'),(short,full+short,'segment-consistent')]:
            view=boundary(prefix,suffix)
            context=view['prefixContextV1']
            self.assertEqual(context['counts'],{state:1})
            self.assertEqual(view['byWriterV1']['export-writer']['referenceBytes'],len(short))
            self.assertNotIn('private-label',json.dumps(view))
            if state=='prefix-consistent':
                self.assertEqual(view['byWriterV1']['export-writer']['fullRows'],0)
                refs=context['first'][state]
                self.assertEqual(refs['baseline']['line'],1)
                self.assertEqual(refs['reference']['line'],2)
                self.assertEqual(refs['baseline']['rawLineSha256'],hashlib.sha256(full).hexdigest())
        self.assertNotIn('prefixContextV1',boundary(full,full))
        self.assertEqual(boundary(b'{}\n'*65537,short)['prefixContextV1'],dict(state='prefix-over-budget'))
        self.assertEqual(boundary(full[:-1],short)['prefixContextV1'],dict(state='unbound-prefix'))
        self.assertEqual(boundary(b'{\n'+full,short)['prefixContextV1'],dict(state='partial'))
        self.assertNotIn('prefixContextV1',scan(full+short))

        self.assertEqual(scan(full+short+b'{')['state'],'partial')
        self.assertNotIn('counts',scan(full+short+b'{'))
        for name in ('fan-api.log.1','fan-api.log.prev'):
            data=full+short
            segment=_segment(data,0,0,'f'*64,name,name,('37','92'),snapshot_end=len(data))
            rotated=segment['fanPageAnchorsV1']
            self.assertEqual(rotated['counts'],{'consistent':1})
            self.assertEqual(rotated['first']['consistent']['baseline']['member'],name)
        from unittest.mock import patch
        with patch('measure_log_zip_delta._FanPageAnchors.limit',1):
            self.assertEqual(scan(full+short),dict(state='index-limit'))

    def test_fan_state_source_writer_and_failure_groups(self):
        n = 'fan-api.log'
        prefix = b'{"event":"prior"}\r\n'
        omitted = object()

        def row(source=omitted, event='api.response', writer_pid=37, birth='92', schema=1,
                method='GET', path='/api/state'):
            details = dict(method=method, path=path, pid=37)
            if source is not omitted:
                details['diagnosticSource'] = source
            value = dict(event=event, details=details, writerPid=writer_pid, writerProcessCreation100ns=birth,
                         writerEnvelopeSchema=schema, pid=37)
            return json.dumps(value).encode() + b'\r\n'

        expected = [
            ('api.response', 'page-telemetry', 'export-writer', 'page-poll', row('page-telemetry') * 2),
            ('api.response', 'page-telemetry', 'same-pid-other-birth', 'page-poll', row('page-telemetry', birth='91')),
            ('api.response', 'source-not-reported', 'export-writer', 'unattributed', row()),
            ('api.response', 'source-unrecognized', 'export-writer', 'unattributed',
             row('must-not-leak') + row(None) + row(['page-telemetry'])),
            ('api.response', 'on-demand', 'writer-unresolved', 'explicit-read',
             row('on-demand', schema=True) + row('on-demand', writer_pid=None)),
            ('api.request-failure', 'close-cleanup-poll', 'export-writer', 'boundary-poll',
             row('close-cleanup-poll', event='api.request-failure')),
            ('api.transport-failure', 'resume-readback', 'other-writer', 'explicit-read',
             row('resume-readback', event='api.transport-failure', writer_pid=38)),
        ]
        kept = b''.join(data for *_, data in expected)
        excluded = row('page-telemetry', path='/api/heartbeat') + row('page-telemetry', method='POST')
        self.archive(self.a, 12, 1, [(n, prefix), ('other.log', prefix)])
        self.archive(self.b, 21, 2, [(n, prefix + kept + excluded), ('other.log', prefix + kept)])
        fan, other = measure(self.a, self.b, [n, 'other.log'])['members']
        self.assertNotIn('fanStateReadSourcesV1', other)
        groups = fan['fanStateReadSourcesV1']
        self.assertNotIn('must-not-leak', json.dumps(fan))
        self.assertEqual(fan['deltaBytes'], len(kept + excluded))
        self.assertEqual(sum(g['bytes'] for g in groups), len(kept))
        by_key = {(g['event'], g['diagnosticSource'], g['reportedWriter'], g['callerClass']): g for g in groups}
        self.assertEqual(len(by_key), len(expected))
        offset = len(prefix)
        for *key, data in expected:
            with self.subTest(key=key):
                g = by_key[tuple(key)]
                self.assertEqual((g['rows'], g['bytes']), (data.count(b'\n'), len(data)))
                e = g['example']
                self.assertEqual(e['byteOffset'], offset)
                self.assertEqual(verify_line(self.b, e['archiveSha256'], n, e['archiveEntryOccurrence'], e['line'],
                                             offset, e['byteLength'], e['rawLineSha256'])['state'], 'verified-line-bytes')
                offset += len(data)

    def test_fan_fault_envelopes_keep_defaults_and_original_bom_locator(self):
        name = 'fan-host-fault.log'
        base = dict(eventName='oem.power-boundary', schemaVersion=2, diagnosticSchemaVersion=1, details={})
        legacy = dict(base, **dict.fromkeys(FAN_RUNTIME_ENVELOPE_DEFAULTS, 'not-observed'))
        compact = dict(base, runtimeEnvelopeDefaultsV1=1)
        inline = dict(legacy, error='reported-error')
        conflict = dict(compact, error='reported-error')
        rows = [json.dumps(obj).encode() + b'\r\n' for obj in (legacy, compact, inline, conflict)]
        rows[0] = b'\xef\xbb\xbf' + rows[0]
        rows.append(b'\xef\xbb\xbf' + rows[1])
        self.archive(self.a, 12, 1, [(name, b''.join(rows))])
        member, = measure_snapshot(self.a, [name])['members']
        self.assertEqual(member['rowsByParseState'], {'object': 4, 'parse-rejected': 1})
        items = sorted(member['fanFaultEnvelopeVolumeV1'], key=lambda g: g['example']['line'])
        self.assertEqual([g['envelopeState'] for g in items],
                         ['legacy-exact-defaults', 'restored', 'legacy-kept-inline', 'conflicting-inline-fields'])
        for i, (group, raw) in enumerate(zip(items, rows), 1):
            example = group['example']
            self.assertEqual((group['bytes'], example['line']), (len(raw), i))
            self.assertEqual(verify_line(self.a, example['archiveSha256'], name, 0, i, example['byteOffset'],
                                         example['byteLength'], example['rawLineSha256'])['state'], 'verified-line-bytes')

    def test_fan_mirror_multiplicity_is_not_a_fault_count(self):
        fault='fan-host-fault.log'
        active='yeman-fan-host-runtime.log'
        rotate='yeman-fan-host-runtime.2.log'
        line=b'{"eventName":"oem.power-boundary","processId":7}\r\n'
        other=line.replace(b'7',b'8')
        bom=bytes.fromhex('efbbbf')
        self.archive(self.a,12,1,[(fault,bom+line*2+other),(active,line*2),(rotate,line)])
        for names in ([fault,active],[active,fault]):
            v=measure_snapshot(self.a,names,include_fan_runtime_rotations=True)['fanMirrorV1']
            self.assertEqual((v['state'],v['matchedRows'],v['matchedBytes']),('reviewed',2,2*len(line)))
            self.assertEqual((v['ledgerRows'],v['runtimeRows']),(3,3))
            for role in ('ledger','runtime'):
                ref=v['example'][role]
                self.assertEqual(verify_line(self.a,ref['archiveSha256'],ref['member'],0,ref['line'],
                    ref['byteOffset'],ref['byteLength'],ref['rawLineSha256'])['state'],'verified-line-bytes')
        self.assertNotIn('fanMirrorV1',measure_snapshot(self.a,[active]))
        with patch.object(measurement._FanMirror,'limit',1):
            self.assertEqual(measure_snapshot(self.a,[active,fault])['fanMirrorV1']['matchedRows'],2)
            self.archive(self.a,12,1,[(fault,bom+line*2+other),(active,line+other)])
            self.assertEqual(measure_snapshot(self.a,[active,fault])['fanMirrorV1'],dict(state='index-limit'))
        for data in (line+b'{',b'bad\n',line+b'null\n'):
            self.archive(self.a,12,1,[(fault,line),(active,data)])
            self.assertEqual(measure_snapshot(self.a,[active,fault])['fanMirrorV1'],dict(state='partial'))
        self.archive(self.a,12,1,[(fault,line),(active,other)])
        self.assertEqual(measure_snapshot(self.a,[fault,active])['fanMirrorV1']['matchedRows'],0)

    def test_fan_mirror_alias_and_one_sided_budget(self):
        ledger='fan-host-fault.log'
        active='yeman-fan-host-runtime.log'
        rotation='yeman-fan-host-runtime.19.log'
        line=b'{"eventName":"oem.power-boundary"}\n'
        extra=b'{"eventName":"other"}\n'
        for alias in (ledger,active,rotation):
            self.archive(self.a,12,1,[(ledger,line),(active,line),(rotation,line),(alias.upper(),extra)])
            result=measure_snapshot(self.a,[active,ledger],include_fan_runtime_rotations=True)
            selected={m['member']:m['state'] for m in result['members']}
            self.assertEqual(selected[alias],'ambiguous-member')
            self.assertEqual(result['fanMirrorV1'],dict(state='partial'))
        for left,right in ((line,line+extra),(line+extra,line)):
            self.archive(self.a,12,1,[(ledger,left),(active,right),(rotation,b'')])
            for names in ([ledger,active],[active,ledger]):
                with patch.object(measurement._FanMirror,'limit',1):
                    result=measure_snapshot(self.a,names,include_fan_runtime_rotations=True)
                self.assertEqual([m['member'] for m in result['members']],[*names,rotation])
                view=result['fanMirrorV1']
                self.assertEqual((view['matchedRows'],view['matchedBytes']),(1,len(line)))
                self.assertEqual((view['ledgerRows'],view['runtimeRows']),(left.count(b'\n'),right.count(b'\n')))

    def test_fan_runtime_rotation_discovery_is_bounded_and_does_not_pick_duplicates(self):
        active = 'yeman-fan-host-runtime.log'
        rotated = lambda n: f'yeman-fan-host-runtime.{n}.log'
        sample = b'{"eventName":"oem.power-boundary-sample","details":{"state":"entered"}}\n'
        self.archive(self.a, 12, 1, [(active, b''), (rotated(8), sample), (rotated(9), sample),
                                   (rotated(10), sample), (rotated(11), sample), (rotated(11), sample),
                                   ('nested/' + rotated(12), sample), (rotated('0013'), sample)])
        report = measure_snapshot(self.a, [active], include_fan_runtime_rotations=True)
        self.assertEqual(report['fanRuntimeRotationSelectionV1'], dict(discoveredNames=4,
                         selectedNames=[rotated(n) for n in (11, 10, 9)], omittedNames=1))
        active_view, duplicate, newest, older = report['members']
        self.assertEqual(active_view['fanPowerBoundaryVolumeV1'], [])
        self.assertEqual(duplicate['state'], 'ambiguous-member')
        for view in (newest, older):
            group, = view['fanPowerBoundaryVolumeV1']
            self.assertEqual((group['route'], group['rows'], group['bytes']), ('gated-sample', 1, len(sample)))
            self.assertEqual(group['example']['member'], view['member'])

    def test_fan_power_boundary_routes_and_summary_scope(self):
        fault, runtime, rotated = ('fan-host-fault.log', 'yeman-fan-host-runtime.log',
                                   'yeman-fan-host-runtime.3.log')

        def row(suffix, **details):
            return json.dumps(dict(eventName='oem.power-' + suffix, details=details)).encode() + b'\n'

        entered = row('boundary', state='entered')
        ended = row('boundary', state='scope-ended')
        sample = row('boundary-sample', state='scope-ended')
        summary = row('boundary-summary', repeatCount=64,
                      evidenceScope='repeated-Host-boundaries-only-not-WMI-or-physical-success')
        bad_summary = row('boundary-summary', repeatCount=True)
        hook = row('hook-unavailable')
        self.archive(self.a, 12, 1, [(fault, entered + ended + summary + bad_summary + hook + sample),
                                   (runtime, b'\xef\xbb\xbf' + ended + sample), (rotated, sample)])
        volumes = measure_snapshot(self.a, [fault, runtime, rotated])['members']
        expected = [
            [('gate-free-ledger', 'entered', entered), ('gate-free-ledger', 'scope-ended', ended),
             ('gate-free-ledger', 'reported-32-boundary-summary', summary),
             ('gate-free-ledger', 'unqualified-summary', bad_summary), ('gate-free-ledger', 'hook-status', hook),
             ('sample-in-fault-ledger', 'scope-ended', sample)],
            [('runtime-copy-or-unpaired', 'scope-ended', b'\xef\xbb\xbf' + ended), ('gated-sample', 'scope-ended', sample)],
            [('gated-sample', 'scope-ended', sample)],
        ]
        for volume, rows in zip(volumes, expected):
            groups = sorted(volume['fanPowerBoundaryVolumeV1'], key=lambda g: g['example']['line'])
            self.assertEqual(len(groups), len(rows))
            for group, (route, phase, raw) in zip(groups, rows):
                e = group['example']
                self.assertEqual((group['route'], group['phase'], group['rows'], group['bytes']),
                                 (route, phase, 1, len(raw)))
                self.assertEqual(verify_line(self.a, e['archiveSha256'], e['member'], 0, e['line'],
                                             e['byteOffset'], e['byteLength'], e['rawLineSha256'])['state'],
                                 'verified-line-bytes')

    def test_fan_boundary_cadence_matches_joint_without_counting_summary_as_samples(self):
        from log_lane_audit import load_rows,fan_host_lane_evidence
        fault='fan-host-fault.log'
        runtime='yeman-fan-host-runtime.12.log'
        def line(count,event='oem.power-boundary',*,scope='fan:37:1',version=2):
            row=dict(eventName=event,schemaVersion=version,diagnosticSchemaVersion=1,
                processId=37,hostInstanceId='a'*32,details=dict(state='entered',repeatCount=count,
                metadata=dict(powerObservationScopeSchema=1,operationId=scope,fanScope=scope),
                evidenceScope='repeated-Host-boundaries-only-not-WMI-or-physical-success'))
            return json.dumps(row).encode()+b'\r\n'
        raw=b''.join([line(1),line(2),line(3,scope='fan:38:2'),line(True),
                      line(32,'oem.power-boundary-summary'),line(3,'oem.power-boundary-summary'),
                      line(4,'oem.power-boundary-sample'),line(5,'oem.power-boundary-sample',version=1)])
        self.archive(self.a,12,1,[(fault,raw),(runtime,raw)])
        self.archive(self.b,21,2,[(fault,raw+line(2))])
        parsed,_=load_rows(raw)
        for volume in measure_snapshot(self.a,[fault,runtime])['members']:
            groups=volume['fanPowerBoundaryVolumeV1']
            is_fault=volume['member']==fault
            reference,hits,_,_=fan_host_lane_evidence(raw,parsed,is_fault)
            self.assertEqual(sum(g['rows'] for g in groups),8)
            self.assertEqual(sum(g['bytes'] for g in groups),len(raw))
            self.assertEqual(sum(g['rows'] for g in groups if g['repeatInFaultLedger']),2 if is_fault else 0)
            observed={}
            for g in groups:
                label=g['cadenceV1']
                observed[label]=observed.get(label,0)+g['rows']
                e=g['example']
                self.assertEqual(verify_line(self.a,e['archiveSha256'],e['member'],0,e['line'],
                    e['byteOffset'],e['byteLength'],e['rawLineSha256'])['state'],'verified-line-bytes')
            self.assertEqual(observed,reference['counts'])
            self.assertEqual(observed['first-boundary'],1)
            self.assertEqual(observed['bounded-repeat-summary'],1)
            self.assertEqual(observed['repeat-marked-boundary'],1)
            self.assertEqual(observed['unverified-boundary'],3)
        suffix,=measure(self.a,self.b,[fault])['members']
        only,=suffix['fanPowerBoundaryVolumeV1']
        self.assertEqual((only['cadenceV1'],only['rows'],only['example']['byteOffset']),
                         ('repeat-marked-boundary',1,len(raw)))

    def test_fan_background_boundary_keeps_submitted_modes_separate(self):
        name = 'fan-host-fault.log'
        def row(mode, owner='FanHost.HC.ProfileCallback', call='ApplyPowerProfile/Background'):
            return (json.dumps(dict(eventName='oem.power-boundary', details=dict(state='entered',
                metadata=dict(owner=owner, callSite=call, fanMode=mode)))) + '\n').encode()

        software, hardware, unknown = row('Software'), row('Hardware'), row('private-value')
        unrelated = row('Hardware', call='CloseHcDevice') + row('Software', owner='other')
        self.archive(self.a, 12, 1, [(name, software + hardware + unknown + unrelated)])
        group, = measure_snapshot(self.a, [name])['members'][0]['fanPowerBoundaryVolumeV1']
        self.assertEqual(group['rows'], 5)
        self.assertEqual(group['backgroundSubmittedFanModes'], {
            'Software': dict(rows=1, bytes=len(software)),
            'Hardware': dict(rows=1, bytes=len(hardware)),
            'unreported-or-unrecognized': dict(rows=1, bytes=len(unknown))})

    def test_gyro_legacy_plane_and_repair_are_not_motion_evidence(self):
        name = 'gyro-motion.log'
        labels = ['input-host-xinput-plane','fxsound-auto-repair','fxsound-auto-repair-start-failed',
                  'network-acceleration-pair-maintenance','gyro-sleep','input-source-readback-pair','sensor-repair']
        payload = b''.join(json.dumps(dict(event=e,writerPid=37,writerEnvelopeSchema=1,
                         writerProcessCreation100ns='92')).encode()+b'\n' for e in labels)
        self.archive(self.a,12,1,[(name,payload)])
        groups = measure_snapshot(self.a,[name])['members'][0]['gyroFrequencyV1']['groups']
        self.assertEqual({g['nonGyroEventFamily']:g['rows'] for g in groups},
                         {'xinput-plane':1,'fxsound-repair':2,'network-maintenance':1,None:3})
        self.assertFalse(any(g['browserRtssRepair'] for g in groups))

    def test_browser_repair_is_not_gyro_failure_even_in_legacy_mirror(self):
        name = 'gyro-motion.log'
        rows = [dict(event=e,ok=False,writerPid=37,writerEnvelopeSchema=1,writerProcessCreation100ns='92')
                for e in ('browser-rtss-exclusion-repair','input-source-readback-pair','gyro-sleep')]
        self.archive(self.a,12,1,[(name,b''.join(json.dumps(r).encode()+b'\n' for r in rows))])
        member, = measure_snapshot(self.a,[name])['members']
        groups = member['gyroFrequencyV1']['groups']
        self.assertEqual({g['browserRtssRepair']:g['rows'] for g in groups},{True:1,False:2})
        self.assertTrue(all(g['kind']=='explicit-failure' and not g['statusEvent'] for g in groups))

    def test_gyro_event_and_sample_shape_uses_rows_not_file_role(self):
        def line(**fields):
            row = dict(writerPid=37, writerProcessCreation100ns='92', writerEnvelopeSchema=1)
            row.update(fields)
            return json.dumps(row).encode()+b'\n'
        sample = 'gyro-status-second'
        prefix = b'\xef\xbb\xbf'+line(eventName=sample)
        suffix = (line(event=sample, ok=False, success=0) + line(kind=sample,success='false') +
                  line(event='gyro-sleep') + line(event=sample,writerPid=38) +
                  line(event=sample,writerEnvelopeSchema=None,pid=37) + b'bad\n')
        for name in ('gyro-motion.log','gyro-motion-samples.log'):
            self.archive(self.a,12,1,[(name,prefix)])
            self.archive(self.b,21,2,[(name,prefix+suffix)])
            full, = measure_snapshot(self.b,[name])['members']
            view = full['gyroFrequencyV1']
            self.assertEqual(view['fileRole'],'periodic-status' if 'samples' in name else 'events-or-legacy-mixed')
            self.assertEqual(sum(g['bytes'] for g in view['groups']),len(prefix+suffix))
            self.assertEqual(sum(g['rows'] for g in view['groups']),7)
            self.assertEqual(full['rowsByReportedWriter'],{'export-writer':4,'other-writer':1,'writer-unresolved':2})
            expected = {('explicit-failure',True,'export-writer'),('unknown-result-fields',True,'export-writer'),
                        ('other-event',False,'export-writer'),('periodic-sample',True,'other-writer'),
                        ('periodic-sample',True,'writer-unresolved'),('unclassified',False,'writer-unresolved')}
            for rotated in (False,True):
                if rotated:
                    self.archive(self.b,21,2,[(name,line(event='new')), (name+'.1',prefix+suffix)])
                result, = measure(self.a,self.b,[name],recover_first_rotation=True)['members']
                delta = result['rotatedSuffix'] if rotated else result
                groups = delta['gyroFrequencyV1']['groups']
                self.assertEqual({(g['kind'],g['statusEvent'],g['reportedWriter']) for g in groups},expected)
                self.assertEqual(sum(g['bytes'] for g in groups),len(suffix))
                for group in groups:
                    e = group['example']
                    self.assertEqual(e['member'],name+'.1' if rotated else name)
                    self.assertEqual(verify_line(self.b,e['archiveSha256'],e['member'],0,e['line'],
                        e['byteOffset'],e['byteLength'],e['rawLineSha256'])['state'],'verified-line-bytes')
            self.archive(self.b,21,2,[(name,prefix+suffix+b'partial')])
            partial, = measure_snapshot(self.b,[name])['members']
            self.assertEqual(sum(g['rows'] for g in partial['gyroFrequencyV1']['groups']),7)
            self.assertEqual(partial['unterminatedTailBytes'],7)
            self.archive(self.b,21,2,[(name,prefix+suffix),(name.upper(),suffix)])
            self.assertEqual(measure(self.a,self.b,[name])['members'][0]['state'],'ambiguous-member')

    def test_neptune_no_snapshot_reasons_by_writer_prefix_and_clock(self):
        name='gyro-motion-samples.log'
        def row(reason='motion-unobserved',tick=99,pid=37):
            data=dict(event='gyro-status-second',writerEnvelopeSchema=1,writerPid=pid,
                      writerProcessCreation100ns='92',sourceFamily='neptune-hid',
                      neptuneSampleCurrent=False,processorReady=False,sampleTickMs=tick)
            if reason is not None:
                data['neptuneSelectionV1']=reason
            return json.dumps(data).encode()+b'\r\n'
        lines=[row(),row(),row(tick=100),row(tick=101),row(tick=True),row(None),
               row('provider-mismatch'),row('private-label'),row(pid=38)]
        self.archive(self.b,100,1,[(name,b''.join(lines))])
        member,=measure_snapshot(self.b,[name],neptune_prefix_bytes={name:len(lines[0])})['members']
        groups=member['gyroFrequencyV1']['neptuneStatusV1']['groups']
        self.assertNotIn('private-label',json.dumps(groups))
        index={(g['reportedWriter'],g['selectionState']):g for g in groups}
        self.assertNotIn('selectionReasonsV1',index['export-writer','invalid-selection'])
        reasons=index['export-writer','no-current-sample']['selectionReasonsV1']
        self.assertEqual(set(reasons),{'motion-unobserved','provider-mismatch','unreported'})
        motion=reasons['motion-unobserved']
        self.assertEqual(motion['matchedPrefix']['rows'],1)
        actual=motion['outsidePrefix']
        self.assertEqual(actual['tickVsExportStart'],dict(before=1,tied=1,after=1,unknown=1))
        self.assertEqual(actual['bytes'],sum(map(len,lines[1:5])))
        self.assertEqual(actual['first']['line'],2)
        self.assertEqual(actual['first']['byteOffset'],len(lines[0]))
        self.assertEqual(actual['first']['rawLineSha256'],measurement.hashlib.sha256(lines[1]).hexdigest())
        other=index['other-writer','no-current-sample']['selectionReasonsV1']
        self.assertEqual(other['motion-unobserved']['outsidePrefix']['tickVsExportStart'],{'unknown':1})

    def test_neptune_selection_reason_does_not_borrow_later_branch(self):
        name='gyro-motion-samples.log'
        base=dict(event='gyro-status-second',writerEnvelopeSchema=1,writerPid=37,
                  writerProcessCreation100ns='92',sourceFamily='neptune-hid',
                  neptuneSampleCurrent=False,processorReady=False,sampleTickMs=99,
                  neptuneSelectionV1='motion-unobserved',neptunePairGateV1='no-snapshot',
                  neptuneProcessorPathV1='no-snapshot')
        rows=[dict(base,neptunePairGateV1='admitted'),dict(base,neptuneProcessorPathV1=['private']),
              dict(base,sampleTickMs=True),dict(base),dict(base,neptuneProcessorPathV1='session-reset'),
              dict(base),dict(base),dict(base,processorReady=True)]
        del rows[5]['neptunePairGateV1']
        lines=[json.dumps(r).encode()+b'\n' for r in rows]
        self.archive(self.b,100,1,[(name,b''.join(lines))])
        member,=measure_snapshot(self.b,[name])['members']
        groups=member['gyroFrequencyV1']['neptuneStatusV1']['groups']
        buckets={g['processorReadiness']:g['selectionReasonsV1']['motion-unobserved']['outsidePrefix']
                 for g in groups}
        b=buckets['not-ready']
        self.assertEqual(b['first']['line'],1)
        self.assertEqual(b['branchStatesV1'],{'conflict':1,'invalid':1,'unqualified':1,
                                              'no-snapshot':2,'session-reset':1,'incomplete':1})
        for n,state in enumerate(('conflict','invalid','unqualified','no-snapshot','session-reset','incomplete')):
            ref=b['firstByBranchStateV1'][state]
            self.assertEqual(ref['line'],n+1)
            self.assertEqual(ref['rawLineSha256'],measurement.hashlib.sha256(lines[n]).hexdigest())
        self.assertEqual(buckets['ready']['branchStatesV1'],{'conflict':1})
        self.assertNotIn('private',json.dumps(buckets))

    def test_neptune_periodic_power_preserves_independent_read_clock(self):
        name='gyro-motion-samples.log'
        base=dict(event='gyro-status-second',writerEnvelopeSchema=1,writerPid=37,
                  writerProcessCreation100ns='92',sourceFamily='neptune-hid',sampleTickMs=99,
                  neptuneSampleCurrent=False,processorReady=False,neptuneSelectionV1='motion-unobserved',
                  neptunePairGateV1='no-snapshot',neptuneProcessorPathV1='no-snapshot',neptuneReceiptV1=None,
                  neptuneMissingBusV1=[96,2**53+1],neptuneBusPowerV1=2**53+1)
        read=dict(base,neptuneNoSampleReadV1=[2**53+1,3,4])
        rows=[base,read,dict(read,neptuneBusPowerV1=2**53),dict(read,neptuneBusPowerV1=0),
              dict(read,neptuneBusPowerV1='private'),dict(read,neptuneNoSampleReadV1=[False,3,4]),
              dict(read,neptuneMissingBusV1=[100,1]),dict(read,neptuneBusPowerV1=2**64)]
        for row,ms in zip(rows,[None,49,50,-1,True,0,51,100]):
            row.update(neptuneDetailWindowV1=ms in (None,50,51),neptuneDetailElapsedMsV1=ms)
        lines=[json.dumps(r).encode()+b'\r\n' for r in rows]
        self.archive(self.b,100,1,[(name,b''.join(lines))])
        member,=measure_snapshot(self.b,[name])['members']
        status=member['gyroFrequencyV1']['neptuneStatusV1']
        group,=status['groups']
        view=group['neptuneBusPowerV1']
        self.assertEqual(group['neptuneDetailElapsedMsV1'],{'no-prior':1,'below-threshold':2,'threshold':1,
            'clock-regression':1,'invalid':1,'conflict':2})
        # Both 51 ms with a future BUS key and 100 ms with a closed flag conflict.
        self.assertEqual(group['neptuneDetailWindowV1'],{'open':2,'not-open':3,'invalid':1,'conflict':2})
        fields=status['exportWriterFieldsV1']
        for k in ('neptuneDetailWindowV1','neptuneDetailElapsedMsV1'):
            self.assertEqual(fields[k]['firstByState']['conflict']['line'],7)
            self.assertEqual(fields[k]['counts'],{'reported':5,'conflict':2,'invalid':1})
        self.assertEqual({k:v['rows'] for k,v in view.items()},
            {'same':1,'different':1,'no-read':1,'invalid':3,'conflict':1,'unknown':1})
        self.assertEqual(status['exportWriterFieldsV1']['neptuneBusPowerV1']['counts'],
            {'reported':3,'invalid':3,'conflict':1,'unknown':1})
        self.assertNotIn('private',json.dumps(view))
        for slot in view.values():
            ref=slot['first']
            self.assertEqual(ref['rawLineSha256'],measurement.hashlib.sha256(lines[ref['line']-1]).hexdigest())

    def test_neptune_zero_tail_does_not_become_selected_motion(self):
        name='gyro-motion-samples.log'
        base=dict(event='gyro-status-second',writerEnvelopeSchema=1,writerPid=37,
                  writerProcessCreation100ns='92',sourceFamily='neptune-hid',
                  neptuneSampleCurrent=False,processorReady=False,sampleTickMs=99,
                  neptuneSelectionV1='motion-unobserved',neptunePairGateV1='no-snapshot',
                  neptuneProcessorPathV1='no-snapshot',neptuneReceiptV1=None,
                  neptuneNoSampleReadV1=[1,2,3],neptuneMissingBusV1=[96,2**53+1])
        rows=[base]+[dict(base,neptuneZeroTailV1=value) for value in (
            [3,4,0,90],[3,4,2**32-1,99],[0,4,0,92],[3,4,True,92],[3,4,2**32,92],
            [3,4,0,100],[3,4,0,0],[3,0,0,92],['private'])]
        rows.extend(dict(rows[1],**patch) for patch in (
            dict(neptuneMissingBusV1=[100,1]),dict(neptuneNoSampleReadV1=[True,2,3]),
            dict(neptuneSubmissionGuardV1='identity'),dict(neptuneSelectionV1='submission-check-rejected')))
        rows[0]['neptuneZeroBatchV1']='single'
        rows[1]['neptuneZeroBatchV1']='earlier-motion-invalid'
        rows[2]['neptuneZeroBatchV1']=['private']
        rows[3]['neptuneZeroBatchV1']='earlier-zero'
        lines=[json.dumps(r).encode()+b'\n' for r in rows]
        self.archive(self.b,100,1,[(name,b''.join(lines))])
        member,=measure_snapshot(self.b,[name])['members']
        groups=member['gyroFrequencyV1']['neptuneStatusV1']['groups']
        self.assertEqual(len(groups),2)
        rejected,group=groups
        self.assertEqual((rejected['selectionState'],rejected['rows']),('invalid-selection',1))
        self.assertEqual(rejected['neptuneZeroTailV1']['conflict']['rows'],1)
        self.assertEqual(rejected['neptuneZeroTailV1']['conflict']['first']['line'],13)
        self.assertEqual(group['selectionState'],'no-current-sample')
        batches=group['neptuneZeroBatchV1']
        self.assertEqual({k:v['rows'] for k,v in batches.items()},{'conflict':2,'invalid':1,'earlier-motion-invalid':1})
        self.assertNotIn('private',json.dumps(batches))
        self.assertEqual(batches['earlier-motion-invalid']['first']['rawLineSha256'],measurement.hashlib.sha256(lines[1]).hexdigest())
        view=group['neptuneZeroTailV1']
        self.assertEqual({k:v['rows'] for k,v in view.items()},
            {'reported':2,'zero-generation':1,'clock-conflict':2,'invalid':6,'conflict':1})
        self.assertNotIn('private',json.dumps(view))
        for cell in view.values():
            ref=cell['first']
            self.assertEqual(ref['rawLineSha256'],measurement.hashlib.sha256(lines[ref['line']-1]).hexdigest())

    def test_neptune_submission_guard_requires_matching_branch(self):
        name='gyro-motion-samples.log'
        base=dict(event='gyro-status-second',writerEnvelopeSchema=1,writerPid=37,
                  writerProcessCreation100ns='92',sourceFamily='neptune-hid',
                  neptuneSampleCurrent=False,processorReady=False,sampleTickMs=99,
                  neptuneSelectionV1='submission-check-rejected',neptunePairGateV1='no-snapshot',
                  neptuneProcessorPathV1='no-snapshot',neptuneSubmissionGuardV1='identity')
        rows=[base,dict(base,neptuneSubmissionGuardV1='report-revision'),
              dict(base,neptuneSubmissionGuardV1='report-expired'),dict(base,neptuneSubmissionGuardV1=['private']),
              dict(base,neptuneSelectionV1='motion-unobserved'),dict(base,neptunePairGateV1='admitted')]
        self.archive(self.b,100,1,[(name,b''.join(json.dumps(r).encode()+b'\n' for r in rows))])
        member,=measure_snapshot(self.b,[name])['members']
        rejected,group=member['gyroFrequencyV1']['neptuneStatusV1']['groups']
        self.assertEqual((rejected['selectionState'],rejected['rows']),('invalid-selection',1))
        self.assertEqual(rejected['neptuneSubmissionGuardV1'],{'conflict':1})
        self.assertEqual(group['selectionState'],'no-current-sample')
        self.assertEqual(group['neptuneSubmissionGuardV1'],{'identity':1,'invalid':1,'conflict':1,
            'report-revision':1,'report-expired':1})
        self.assertNotIn('private',json.dumps(group))

    def test_selected_neptune_bus_clock_never_borrows_status_age(self):
        from ai_log_reader import selected_bus_clock
        base=dict(powerGeneration=1,frameReadV1=dict(attempt=2,topology=3),capturedTickMs=80,ageMs=20)
        self.assertEqual(selected_bus_clock(base,100),dict(state='unreported'))
        for stamps,expected in [([80,80],'both-equal-capture'),([80,81],'capture-in-nonzero-window'),
                                ([79,80],'capture-in-nonzero-window'),([81,81],'capture-before-window'),
                                ([76,79],'capture-after-window')]:
            clock=selected_bus_clock(dict(base,busTicksV1=stamps),100)
            self.assertEqual(clock['captureRelationV1'],expected)
        for bad in (True,None,'80',80.0,0):
            self.assertEqual(selected_bus_clock(dict(base,busTicksV1=[80,80],capturedTickMs=bad),100)
                             ['captureRelationV1'],'unqualified')
        for ticks in ([90,90],[90,94],[99,100]):
            result=selected_bus_clock(dict(base,busTicksV1=ticks),100)
            self.assertEqual((result['readSpanMs'],result['completionToStatusMs']),(ticks[1]-ticks[0],100-ticks[1]))
        for ticks in (None,[],[1],[1,2,3],[True,2],[0,1],[1,2**64],['private',1]):
            self.assertEqual(selected_bus_clock(dict(base,busTicksV1=ticks),100),dict(state='invalid'))
        for ticks in ([91,90],[100,101]):
            self.assertEqual(selected_bus_clock(dict(base,busTicksV1=ticks),100),dict(state='out-of-order'))
        for change in (dict(powerGeneration=0),dict(frameReadV1=None),dict(frameReadV1=dict(attempt=True,topology=3))):
            self.assertEqual(selected_bus_clock(dict(base,busTicksV1=[90,90],**change),100),dict(state='unqualified'))

    def test_gyro_selected_age_is_not_windows_age_or_frame_latency(self):
        name='gyro-motion-samples.log'
        def line(t,age,read=None,bus=None,**extra):
            receipt=dict(sequence=3,revision=1,powerGeneration=4,rawGeneration=7,
                         capturedTickMs=t-age,ageMs=age)
            if bus is not None:
                receipt['busTicksV1']=bus
            if read is not None:
                receipt['frameReadV1']=read
            row=dict(event='gyro-status-second',writerEnvelopeSchema=1,writerPid=37,
                writerProcessCreation100ns='92',sourceFamily='neptune-hid',neptuneSampleCurrent=True,
                neptuneReceiptV1=receipt,sampleTickMs=t,processorReady=True,gyroReceiptAgeMs=9999)
            return json.dumps(dict(row,**extra)).encode()+b'\n'
        key=dict(topology=4,attempt=2**53+1)
        lines=[line(95,15),line(100,0),line(110,16,key,[101,104]),line(110,10,dict(key,attempt=True),[101,104]),
               line(115,1,'private'),line(120,60,key,writerPid=38),line(130,2,key,neptuneSampleCurrent=False)]
        self.archive(self.b,100,1,[(name,b''.join(lines))])
        member,=measure_snapshot(self.b,[name],neptune_prefix_bytes={name:len(lines[0])})['members']
        groups=member['gyroFrequencyV1']['neptuneStatusV1']['groups']
        own,=[g for g in groups if 'selectedReceiptTimingV1' in g]
        by_region=own['selectedReceiptTimingV1']
        self.assertEqual(by_region['matched-prefix']['before']['maxAgeMs'],15)
        self.assertEqual(by_region['outside-prefix']['tied']['minAgeMs'],0)
        late=by_region['outside-prefix']['after']
        self.assertEqual((late['rows'],late['minAgeMs'],late['maxAgeMs']),(3,1,16))
        self.assertEqual(late['captureVsExportStart'],dict(before=1,tied=1,after=1))
        self.assertEqual(late['frameReadStates'],dict(reported=1,invalid=2))
        self.assertEqual(late['busClockStatesV1'],dict(reported=1,unqualified=1,unreported=1))
        self.assertEqual(late['busCaptureRelationV1'],{'capture-before-window':1})
        self.assertEqual(late['busClockRangesV1'],dict(readSpanMs=dict(min=3,max=3),completionToStatusMs=dict(min=6,max=6)))
        self.assertEqual(late['maxAgeWitness']['busClockV1']['readCompletedTick'],104)
        self.assertEqual(late['maxAgeWitness']['frameReadV1'],dict(state='reported',**key))
        self.assertEqual(late['maxAgeWitness']['rawLineSha256'],measurement.hashlib.sha256(lines[2]).hexdigest())
        self.assertNotIn('private',json.dumps(by_region))

    def test_gyro_action_branch_is_scoped_to_writer_selection_and_tick(self):
        name='gyro-motion-samples.log'
        base=dict(event='gyro-status-second',writerEnvelopeSchema=1,writerPid=37,
                  writerProcessCreation100ns='92',sourceFamily='neptune-hid',
                  neptuneSampleCurrent=False,processorReady=False,sampleTickMs=99,
                  neptuneSelectionV1='motion-unobserved',neptunePairGateV1='no-snapshot',
                  neptuneProcessorPathV1='no-snapshot',motionEnabled=True,
                  motionTriggerGateV1='action-disabled',motionTriggered=False)
        rows=[base,dict(base,sampleTickMs=100),dict(base,sampleTickMs=101),
              dict(base,motionTriggered=True),dict(base,motionTriggerGateV1=['private']),
              dict(base,writerPid=38),dict(base,sampleTickMs=True),dict(base,writerEnvelopeSchema=True),
              dict(base,neptuneSelectionV1='frame-unavailable',motionTriggerGateV1='steam-controlled'),
              dict(base,motionEnabled=False),dict(base,motionTriggerGateV1='toggle',mode='toggle',
                  triggerResolved=True,triggerPressed=False,motionTriggered=True)]
        del rows[9]['motionTriggerGateV1']
        lines=[json.dumps(r).encode()+b'\n' for r in rows]
        self.archive(self.b,100,1,[(name,b''.join(lines))])
        member,=measure_snapshot(self.b,[name],neptune_prefix_bytes={name:len(lines[0])})['members']
        groups=member['gyroFrequencyV1']['neptuneStatusV1']['groups']
        own,= [g for g in groups if g['reportedWriter']=='export-writer']
        self.assertEqual(own['triggerDecisionsV1']['matched-prefix'],{'before':{'action-disabled':1}})
        buckets=own['selectionReasonsV1']['motion-unobserved']['outsidePrefix']['triggerDecisionsV1']
        self.assertEqual(buckets,{'tied':{'action-disabled':1},'after':{'action-disabled':1},
            'unknown':{'unqualified':1},'before':{'conflict':1,'invalid':1,'unreported':1,'toggle-on':1}})
        unresolved,=[g for g in groups if g['reportedWriter']=='writer-unresolved']
        self.assertEqual(unresolved['rows'],1)
        self.assertEqual(own['triggerDecisionsV1']['outside-prefix']['before']['steam-controlled'],1)
        self.assertNotIn('private',json.dumps(groups))
        self.assertTrue(all('triggerDecisionsV1' not in g for g in groups if g is not own))

    def test_gyro_alias_volume_is_not_native_status_evidence(self):
        name='gyro-motion-samples.log'
        row=dict(kind='gyro-status-second',writerEnvelopeSchema=1,writerPid=37,
                 writerProcessCreation100ns='92',sourceFamily='neptune-hid',sampleTickMs=88,
                 neptuneSampleCurrent=False,neptuneSelectionV1='motion-unobserved',processorReady=False)
        canonical=json.dumps(dict(row,event='gyro-status-second')).encode()+b'\n'
        alias=json.dumps(row).encode()+b'\r\n'
        self.archive(self.b,100,1,[(name,canonical+alias)])
        member,=measure_snapshot(self.b,[name])['members']
        view=member['gyroFrequencyV1']
        group,=view['groups']
        self.assertEqual((group['rows'],group['bytes']),(2,len(canonical+alias)))
        self.assertEqual(group['aliasStatusV1']['first']['byteOffset'],len(canonical))
        self.assertEqual(group['aliasStatusV1']['bytes'],len(alias))
        self.assertEqual(view['neptuneStatusV1']['groups'][0]['rows'],1)
        self.assertEqual(sum(group['hostBindingV1'].values()),1)

    def test_gyro_neptune_suffix_keeps_only_complete_target_rows(self):
        name='gyro-motion-samples.log'
        receipt=dict(sequence=0,revision=4,powerGeneration=1,rawGeneration=2,capturedTickMs=80,ageMs=20)
        base=dict(event='gyro-status-second',writerPid=37,writerProcessCreation100ns='92',writerEnvelopeSchema=1,
                  sampleTickMs=100,sourceFamily='neptune-hid',neptuneSelectionV1='current',neptuneSampleCurrent=True,
                  processorReady=True,neptuneReceiptV1=receipt,neptunePairGateV1='admitted',neptuneProcessorPathV1='reused')
        def line(**kw):
            return json.dumps(dict(base,**kw)).encode()+b'\r\n'
        prefix=line()
        suffix=[line(processorReady=False,neptunePairGateV1='no-processor-result',neptuneProcessorPathV1='session-reset'),
                line(neptuneSampleCurrent=False,neptuneSelectionV1='motion-unobserved',neptuneReceiptV1=None,
                     processorReady=False,neptunePairGateV1='no-snapshot',neptuneProcessorPathV1='no-snapshot'),
                line(neptuneReceiptV1=dict(receipt,sequence=True)),line(neptuneReceiptV1=dict(receipt,ageMs=19)),
                line(writerPid=38),line(neptuneProcessorPathV1=['private']),line(neptuneSelectionV1='other-route')]
        self.archive(self.a,120,1,[(name,prefix)])
        for rotated in (False,True):
            target=name+'.1' if rotated else name
            entries=[(target,prefix+b''.join(suffix))]
            if rotated:
                entries.append((name,line(sampleTickMs=101)))
            self.archive(self.b,220,2,entries)
            member,=measure(self.a,self.b,[name],recover_first_rotation=True)['members']
            delta=member['rotatedSuffix'] if rotated else member
            view=delta['gyroFrequencyV1']['neptuneStatusV1']
            self.assertNotIn('private',json.dumps(view))
            groups={(g['reportedWriter'],g['selectionState']):g for g in view['groups'] if g['processorReadiness']=='ready'}
            self.assertEqual(groups['export-writer','invalid-receipt']['processorPaths'],{'unqualified':2})
            self.assertEqual(groups['other-writer','current-with-receipt']['processorPaths'],{'reused':1})
            self.assertEqual(groups['export-writer','current-with-receipt']['processorPaths'],{'invalid':1})
            self.assertEqual(sum(g['bytes'] for g in view['groups']),sum(map(len,suffix)))
            for g in view['groups']:
                ref=g['first']
                self.assertEqual(ref['member'],target)
                self.assertGreater(ref['line'],1)
                self.assertEqual(ref['rawLineSha256'],measurement.hashlib.sha256(suffix[ref['line']-2]).hexdigest())
        self.archive(self.b,220,2,[(name,prefix+suffix[0]+line()[:-2])])
        view=measure_snapshot(self.b,[name])['members'][0]['gyroFrequencyV1']['neptuneStatusV1']
        self.assertEqual(sum(g['rows'] for g in view['groups']),2)

    def test_gyro_sample_delta_never_borrows_business_pid_or_legacy_birth(self):
        name = 'gyro-motion-samples.log'
        base = dict(event='gyro-status-second', pid=37, writerProcessCreation100ns='92')
        rows = [base, dict(base, writerPid=37), dict(base, writerEnvelopeSchema=1),
                dict(base, writerEnvelopeSchema=True, writerPid=37),
                dict(base, writerEnvelopeSchema=1, writerPid=37, writerProcessCreation100ns='93'),
                dict(base, writerEnvelopeSchema=1, writerPid=37, pid=98)]
        suffix = b''.join(json.dumps(row).encode()+b'\n' for row in rows)
        self.archive(self.a, 12, 1, [(name,b'{}\n')])
        self.archive(self.b, 21, 2, [(name,b'{}\n'+suffix), (name+'.1',suffix)])
        delta, = measure(self.a,self.b,[name],compare_source_open=True)['members']
        expected = {'writer-unresolved':4,'same-pid-other-birth':1,'export-writer':1}
        self.assertEqual(delta['rowsByReportedWriter'],expected)
        self.assertEqual(delta['sourceOpenComparisonV1'],dict(state='suffix-writer-unqualified'))
        old, = measure_snapshot(self.b,[name+'.1'])['members']
        self.assertEqual(old['rowsByReportedWriter'],expected)
        with self.assertRaisesRegex(ValueError,'active virtual'):
            measure(self.a,self.b,[name+'.1'],compare_source_open=True)

    def test_source_open_receipts_read_once_and_never_reparse_active_members(self):
        names = measurement.OPEN_COUNTER_MEMBERS
        for path,tick,ordinal in [(self.a,12,1),(self.b,21,2)]:
            self.archive(path,tick,ordinal,[(n,b'{}\n'*ordinal) for n in names] +
                [('log-export-availability.json',b'{}'),('log-export-snapshot.json',b'{}')])
        original = ZipFile.read
        reads = []
        def capture(z, entry, *args, **kwargs):
            reads.append((z.filename,getattr(entry,'filename',entry)))
            return original(z,entry,*args,**kwargs)
        with patch.object(ZipFile,'read',capture):
            result = measure(self.a,self.b,names,compare_source_open=True)
        for n in (*names,'log-export-availability.json','log-export-snapshot.json'):
            self.assertEqual(sum(key==n for _,key in reads),2)
        for member in result['members']:
            self.assertEqual(member['sourceOpenComparisonV1']['state'],'suffix-writer-unqualified')
        self.assertNotIn('sourceOpenComparisonV1',measure(self.a,self.b,names)['members'][0])

    def test_menu_generation_is_bounded_and_writer_specific(self):
        name='decky-sidebar.log'
        base=dict(event='connection-check',scope='steam-menu-completion',source='ymcc-quick-access',
                  diagnosticSchema=2,processPid=37,writerProcessCreation100ns='92',
                  attempted=True,connectionRequested=True,manualOpen=True)
        rows=[dict(base,nativePowerGeneration=v) for v in (8,10,9,True,0,2**64,'private')]
        rows.extend([base,dict(base,processPid=38,nativePowerGeneration=12)])
        data=[json.dumps(r).encode()+b'\n' for r in rows]
        self.archive(self.a,10,1,[(name,b''.join(data))])
        groups=measure_snapshot(self.a,[name])['members'][0]['deckyModeReadVolumeV1']['menuConnectionChecksV1']['groups']
        by={g['reportedWriter']:g for g in groups}
        self.assertNotIn('powerGenerationRangeV1',by['other-writer'])
        span=by['export-writer']['powerGenerationRangeV1']
        self.assertEqual(span['states'],{'reported':3,'invalid':4,'unreported':1})
        self.assertEqual((span['min'],span['max']),('8','10'))
        self.assertEqual(span['maximum']['rawLineSha256'],sha256(data[1]).hexdigest())
        self.assertNotIn('private',json.dumps(span))
        self.assertEqual(set(span['byGenerationV1']),{'8','9','10'})
        self.assertEqual(span['byGenerationV1']['9']['first']['rawLineSha256'],sha256(data[2]).hexdigest())
        rows=[dict(base,nativePowerGeneration=v) for v in range(1,11)]
        rows.extend(dict(base,nativePowerGeneration=2,manualOpen=v) for v in (False,1))
        self.archive(self.b,20,2,[(name,b''.join(json.dumps(r).encode()+b'\n' for r in rows))])
        group,=measure_snapshot(self.b,[name])['members'][0]['deckyModeReadVolumeV1']['menuConnectionChecksV1']['groups']
        span=group['powerGenerationRangeV1']
        self.assertEqual((len(span['byGenerationV1']),span['otherGenerationRows'],span['max']),(8,2,'10'))
        self.assertEqual(span['byGenerationV1']['2']['rows'],3)
        self.assertEqual(span['byGenerationV1']['2']['openingHints'],{'reported-true':1,'reported-false':1,'invalid':1})

    def test_decky_manual_open_hint_is_not_menu_success(self):
        name='decky-sidebar.log'
        base=dict(event='connection-check',scope='steam-menu-completion',source='ymcc-quick-access',
                  diagnosticSchema=2,processPid=37,writerProcessCreation100ns='92',
                  attempted=True,connectionRequested=False)
        rows=[base,dict(base,manualOpen=True),dict(base,manualOpen=False,connectionRequested=True),
              dict(base,manualOpen=1),dict(base,manualOpen=True,readReusedHealthy=True,
                  readSlotWaitMs=0,readInFlight=False,readCoalesced=False),
              dict(base,manualOpen=True,source='probe-result',scope='qam-open')]
        data=[json.dumps(r).encode()+b'\n' for r in rows]
        self.archive(self.a,10,1,[(name,b''.join(data))])
        groups=measure_snapshot(self.a,[name])['members'][0]['deckyModeReadVolumeV1']['menuConnectionChecksV1']['groups']
        by={g['source']:g for g in groups}
        own=by['ymcc-quick-access']
        self.assertEqual(own['manualOpenHintV1']['states'],
                         {'unreported':1,'reported-true':1,'reported-false':1,'invalid':1,'conflict':1})
        self.assertEqual(own['manualOpenHintV1']['firstByState']['reported-true']['rawLineSha256'],
                         sha256(data[1]).hexdigest())
        self.assertEqual(own['outcomes'],{'requested':1,'not-requested':3,'conflicting-reuse':1})
        self.assertEqual(by['probe-result']['manualOpenHintV1']['states'],{'invalid':1})

    def test_decky_menu_reuse_requires_observer_tuple(self):
        name='decky-sidebar.log'
        base=dict(event='connection-check',scope='steam-menu-completion',diagnosticSchema=2,
                  processPid=37,writerProcessCreation100ns='92',attempted=True,connectionRequested=False,
                  readSlotWaitMs=0,readInFlight=False,readCoalesced=False,readReusedHealthy=True)
        rows=[]
        for source in ('ymcc-steam-button','ymcc-quick-access'):
            row=dict(base,source=source)
            rows.extend([row,dict(row,readSlotWaitMs=1),dict(row,readSlotWaitMs=False),
                         dict(row,readInFlight=True),dict(row,readCoalesced=True),
                         {k:v for k,v in row.items() if k!='readReusedHealthy'}])
        self.archive(self.a,10,1,[(name,b''.join(json.dumps(r).encode()+b'\n' for r in rows))])
        view=measure_snapshot(self.a,[name])['members'][0]['deckyModeReadVolumeV1']
        groups=view['menuConnectionChecksV1']['groups']
        self.assertEqual(len(groups),2)
        for g in groups:
            self.assertEqual(g['outcomes'],{'reported-healthy-reuse':1,'conflicting-reuse':4,'not-requested':1})

    def test_decky_slot_eligibility_excludes_reuse_and_preserves_maximum_locator(self):
        name='decky-sidebar.log'
        base=dict(event='connection-check',scope='steam-menu-completion',source='ymcc-quick-access',
                  diagnosticSchema=2,processPid=37,writerProcessCreation100ns='92',
                  attempted=True,connectionRequested=False)
        slot=dict(base,readSlotWaitMs=0,readInFlight=False,readCoalesced=False)
        peak=dict(slot,readSlotWaitMs=3719,readCoalesced=True)
        rows=[base,slot,dict(slot,readReusedHealthy=True),peak,dict(peak,readSlotWaitMs=60000,readInFlight=True),
              dict(peak,readSlotWaitMs=True),dict(peak,readSlotWaitMs=60001),dict(base,readInFlight=False),
              dict(slot,readSlotWaitMs=600,readCoalesced=True),peak,dict(peak,readReusedHealthy=True)]
        lines=[json.dumps(r).encode()+b'\r\n' for r in rows]
        self.archive(self.a,10,1,[(name,b''.join(lines[:3]))])
        self.archive(self.b,20,2,[(name,b''.join(lines))])
        for i,item in enumerate((measure_snapshot(self.b,[name]),measure(self.a,self.b,[name]))):
            group,=item['members'][0]['deckyModeReadVolumeV1']['menuConnectionChecksV1']['groups']
            slot_view=group['slotEligibilityV1']
            self.assertEqual(sum(slot_view['states'].values()),group['rows'])
            self.assertEqual(slot_view['states']['invalid'],3)
            self.assertEqual(slot_view['states']['conflicting-reuse'],1)
            self.assertEqual(slot_view['states'].get('unreported',0),1-i)
            self.assertEqual(slot_view['states'].get('healthy-reuse',0),1-i)
            self.assertEqual(slot_view['states']['reported'],5-i)
            joined=slot_view['byFlags']['coalesced-idle']
            self.assertEqual((joined['rows'],joined['maxMs']),(3,3719))
            self.assertEqual(joined['maximum']['line'],4)
            self.assertEqual(joined['maximum']['rawLineSha256'],sha256(lines[3]).hexdigest())
            self.assertEqual(slot_view['byFlags']['coalesced-in-flight']['maxMs'],60000)

    def test_decky_read_outcomes_require_same_row_context_and_bounded_labels(self):
        name='decky-sidebar.log'
        busy=dict(reason='live-busy',modeReadBusyKind='native-transport-lock',
                  modeTransportWaitResult='busy',modeTransportWaitMs=750,
                  modeTransportHolderAtBusy='sleep',modeTransportObservedHeldMs=1422,
                  modeTransportHolderSampleTick=5000,modeTransportSleepOperationAtBusy='sleep.inspect')
        cancel=dict(reason='shared-mode-read-cancelled',modeReadCancelCheck='observer-fence',
                    modeReadStartPowerGeneration=31,modeReadStartSuspendSerial=0)
        cases=[dict(reason=''),busy,dict(busy,modeTransportWaitMs=True),cancel,
               dict(cancel,modeReadStartPowerGeneration=True),dict(reason='private'),
               dict(reason='live-ui-read-timeout',modeTransportTimeoutStage='after-dispatch'),
               dict(reason='live-ui-read-timeout',modeTransportTimeoutStage='before-dispatch'),
               dict(reason='live-busy',modeReadBusyKind='steam-renderer-busy'),
               dict(reason='live-busy',modeReadBusyKind=['private']),dict(reason=['private'])]
        base=dict(event='steam-mode-read',diagnosticSchema=2,processPid=37,writerProcessCreation100ns='92',
                  modeReadPath='live-path',elapsedMs=0)
        raw=[json.dumps(dict(base,**c)).encode()+b'\r\n' for c in cases]
        self.archive(self.a,12,1,[(name,b''.join(raw))])
        member,=measure_snapshot(self.a,[name])['members']
        group,=member['deckyModeReadVolumeV1']['groups']
        outcomes=group['outcomesV1']
        self.assertEqual(sum(v['rows'] for v in outcomes.values()),len(raw))
        self.assertEqual(sum(v['bytes'] for v in outcomes.values()),group['bytes'])
        self.assertEqual(outcomes['busy-native-transport-lock']['rows'],2)
        witness=outcomes['busy-native-transport-lock']['first']
        self.assertEqual((witness['waitMs'],witness['observedHeldMs'],witness['sleepOperation']),
                         (750,1422,'sleep.inspect'))
        self.assertEqual(witness['byteOffset'],len(raw[0]))
        self.assertEqual(witness['rawLineSha256'],sha256(raw[1]).hexdigest())
        self.assertEqual(outcomes['cancelled-observer-fence']['first']['startSuspendSerial'],0)
        for kind in ('empty-reason','timeout-before-dispatch','timeout-after-dispatch','busy-steam-renderer-busy',
                     'cancelled-check-unverified','busy-kind-unverified'):
            self.assertEqual(outcomes[kind]['rows'],1)
        self.assertNotIn('private',json.dumps(outcomes))
        project=measurement._decky_read_outcome
        for change in (dict(modeTransportWaitMs=True),dict(modeTransportWaitResult='acquired'),
                       dict(modeTransportWaitMs=60001)):
            self.assertEqual(project(dict(busy,**change),'live-path')[1],{})
        self.assertEqual(project(busy,'budget-cache')[1],{})
        self.assertNotIn('sleepOperation',project(dict(busy,modeTransportHolderAtBusy='menu'),'live-path')[1])
        self.assertNotIn('holderSampleTick',project(dict(busy,modeTransportHolderSampleTick=1),'live-path')[1])
        self.assertEqual(project(cases[6],'budget-cache')[0],'timeout-stage-unverified')

    def test_decky_wait_window_does_not_infer_ticks_from_elapsed(self):
        base=dict(event='steam-mode-read',diagnosticSchema=2,processPid=37,writerProcessCreation100ns='92',
                  modeReadPath='live-path',reason='live-busy',modeReadBusyKind='native-transport-lock',
                  modeTransportWaitResult='busy',modeTransportWaitMs=750,modeTransportHolderAtBusy='sleep',
                  modeTransportObservedHeldMs=1422,modeTransportHolderSampleTick=2000)
        def project(**changes):
            groups={}
            row=dict(base,**changes)
            measurement.observe_decky_mode(groups,row,('37','92'),'a'*64,'decky-sidebar.log',1,0,json.dumps(row).encode())
            return groups['export-writer','live-path']['transportWaitV1']['byResult']['busy']
        self.assertNotIn('windowCoverageV1',project())
        for bad in ([True,751],[2000,1250],[1250,2001],[0],None,'private',[2**53,2**53+750]):
            group=project(modeTransportWindowV1=bad)
            self.assertEqual(group['windowCoverageV1'],{'invalid':1})
            self.assertNotIn('waitStartTick',group['maxObserved'])
        self.assertEqual(project(modeTransportWindowV1=[1200,1950])['windowCoverageV1'],{'holder-clock-conflict':1})
        self.assertEqual(project(modeTransportWindowV1=[1250,2000])['maxObserved']['waitStartTick'],1250)
        self.assertEqual(project(modeTransportWindowV1=[100,61000],modeTransportWaitMs=60000)
                         ['maxObserved']['waitEndTick'],61000)

    def test_decky_separate_loader_sink_ack_is_not_a_read(self):
        from verify_log_decision_summary import replay_decky_modes
        name='decky-sidebar.log'
        row=dict(event='bootstrap-watch',scope='loader-stop',bootstrapStage='loader-stop-started',
                 diagnosticSchema=2,processPid=37,writerProcessCreation100ns='92',pid=42)
        rows=[row,dict(row,loaderRetentionV1='flushed'),dict(row,loaderRetentionV1='rotation-failed'),
              dict(row,loaderRetentionV1='append-failed',processPid=38),dict(row,loaderRetentionV1=['private']),
              dict(row,loaderRetentionV1='flushed',scope='private')]
        lines=[json.dumps(v).encode()+b'\r\n' for v in rows]
        self.archive(self.a,20,1,[(name,b''.join(lines))])
        snap=measure_snapshot(self.a,[name])
        view=snap['members'][0]['deckyModeReadVolumeV1']
        with ZipFile(self.a) as z:
            op=dict(writerPid=37,writerProcessCreation100ns='92',startedTickMs='20')
            replay=replay_decky_modes(z,op,snap['archiveSha256'])[name]
        self.assertEqual(view['loaderRetentionV1'],replay['loaderRetentionV1'])
        self.assertEqual(view['groups'],[])
        self.assertNotIn('private',json.dumps(view))
        by={v['status']:v for v in view['loaderRetentionV1']['groups']}
        self.assertEqual(by['invalid']['rows'],2)
        self.assertEqual(by['flushed']['rows'],1)
        self.assertEqual(by['append-failed']['reportedWriter'],'other-writer')
        self.assertEqual(by['rotation-failed']['first']['rawLineSha256'],measurement.hashlib.sha256(lines[2]).hexdigest())

    def test_decky_superseded_first_cause_is_not_the_whole_burst(self):
        bins={}
        base=dict(event='steam-mode-read-superseded',diagnosticSchema=2,processPid=37,
                  writerProcessCreation100ns='92',hintCount=1001,hintCause='window-refresh')
        rows=[base]+[dict(base,hintCountsV1=v) for v in (
            [0,1,1000],[500,1,500],[1001,0,0],[0,1,999],[0,True,1000],
            [0,1,1000,0],[-1,2,1000],'private',None)]
        for i,row in enumerate(rows,1):
            measurement.observe_decky_mode({},row,('37','92'),'a'*64,'decky-sidebar.log',i,0,
                json.dumps(row).encode(),superseded=bins)
        g,=bins.values()
        split=g['hintSplitV1']
        self.assertEqual((g['rows'],split['reportedRows'],split['invalidRows']),(10,2,7))
        self.assertEqual(split['retainedHints'],dict(mode=500,window=2,connection=1500))
        self.assertEqual(split['first']['line'],2)
        self.assertNotIn('private',json.dumps(g))

    def test_decky_supersession_is_not_a_read_or_an_executed_retry(self):
        from verify_log_decision_summary import replay_decky_modes
        name='decky-sidebar.log.1'
        base=dict(event='steam-mode-read-superseded',diagnosticSchema=2,processPid=37,
                  writerProcessCreation100ns='92',hintCount=2,hintOriginLine=154,readStartedTick=11)
        def line(**changes):
            return json.dumps(dict(base,**changes)).encode()+b'\n'
        rows=[line(nextReadMs=500),line(nextReadMs=5000),line(hintCause='mode-refresh',retryParked=True),
              line(nextReadMs=0,processPid=39,steamPid=37,hintCause='connection-refresh'),
              line(nextReadMs=0,retryParked=True,hintCount=True,hintCause=['private']),
              line(nextReadMs=True),line(nextReadMs=0xffffffff),line(diagnosticSchema=True,nextReadMs=500),
              line(),line(hintCause='window-refresh',nextReadMs=500,hintCount=1001),
              line(event='steam-mode-read',modeReadPath='live-path')]
        self.archive(self.a,20,1,[(name,b''.join(rows))])
        snap=measure_snapshot(self.a,[name])
        view=snap['members'][0]['deckyModeReadVolumeV1']
        with ZipFile(self.a) as z:
            op=dict(writerPid=37,writerProcessCreation100ns='92',startedTickMs='20')
            replay=replay_decky_modes(z,op,snap['archiveSha256'])[name]
            self.assertEqual(view['supersededV1'],replay['supersededV1'])
        self.assertEqual([g['rows'] for g in view['groups']],[1])
        self.assertNotIn('private',json.dumps(view))
        bins={(g['reportedWriter'],g['hintCause'],g['retryPlan']):g for g in view['supersededV1']['groups']}
        self.assertEqual(sum(g['rows'] for g in bins.values()),10)
        self.assertEqual(sum(g['bytes'] for g in bins.values()),sum(map(len,rows[:-1])))
        current='export-writer'
        self.assertEqual(bins[current,'window-refresh','delayed']['first']['hintCount'],1001)
        delayed=bins[current,'unreported','delayed']
        self.assertEqual((delayed['rows'],delayed['first']['nextReadMs']),(2,500))
        self.assertEqual(delayed['first']['rawLineSha256'],measurement.hashlib.sha256(rows[0]).hexdigest())
        self.assertEqual(delayed['shortestPlan']['line'],1)
        self.assertEqual(delayed['longestPlan']['nextReadMs'],5000)
        self.assertEqual(delayed['longestPlan']['rawLineSha256'],measurement.hashlib.sha256(rows[1]).hexdigest())
        self.assertEqual(bins[current,'mode-refresh','parked']['first']['hintCount'],2)
        self.assertEqual(bins['other-writer','connection-refresh','immediate']['first']['nextReadMs'],0)
        self.assertNotIn('hintCount',bins[current,'unrecognized','invalid']['first'])
        self.assertEqual(bins[current,'unreported','invalid']['rows'],2)
        self.assertNotIn('nextReadMs',bins['writer-unresolved','schema-unverified','schema-unverified']['first'])

    def test_decky_wait_relative_to_own_export_start_and_elapsed(self):
        from verify_log_decision_summary import replay_decky_modes
        name='decky-sidebar.log'
        def line(a,b,pid=37,**extras):
            row=dict(event='steam-mode-read',diagnosticSchema=2,processPid=pid,writerProcessCreation100ns='92',
                     modeReadPath='live-path',modeTransportWaitResult='acquired',modeTransportWaitMs=b-a,
                     modeTransportWindowV1=[a,b],**extras)
            return json.dumps(row).encode()+b'\n'
        rows=[line(1,9,elapsedMs=8),line(10,19),line(20,23),line(15,20),line(20,20),
              line(12,27,elapsedMs=16),line(21,23),line(1,99,elapsedMs=97),line(1,25,pid=38)]
        self.archive(self.a,20,1,[(name,b''.join(rows))])
        snap=measure_snapshot(self.a,[name])
        member,=snap['members']
        groups=member['deckyModeReadVolumeV1']['groups']
        with ZipFile(self.a) as z:
            op=dict(writerPid=37,writerProcessCreation100ns='92',startedTickMs='20')
            replay=replay_decky_modes(z,op,snap['archiveSha256'])
            self.assertEqual(groups,replay[name]['groups'])
        waits={g['reportedWriter']:g['transportWaitV1']['byResult']['acquired'] for g in groups}
        self.assertNotIn('exportStartV1',waits['other-writer'])
        view=waits['export-writer']
        self.assertEqual(view['windowCoverageV1'],{'reported':7,'elapsed-clock-conflict':1})
        self.assertEqual(view['firstRejectedWindowV1']['line'],8)
        self.assertEqual(view['maxObserved']['waitWindowState'],'elapsed-clock-conflict')
        self.assertEqual(view['longestQualifiedWindowV1']['relativeToExportStart'],'crosses')
        bins=view['exportStartV1']['byRelation']
        self.assertEqual({k:(v['rows'],v['first']['line']) for k,v in bins.items()},
                         dict(before=(2,1),tied=(3,3),crosses=(1,6),after=(1,7)))

    def test_decky_longest_window_uses_uncapped_duration_and_preserves_legacy_max(self):
        name='decky-sidebar.log'
        base=dict(event='steam-mode-read',diagnosticSchema=2,processPid=37,writerProcessCreation100ns='92',
                  modeReadPath='live-path',reason='live-busy',modeReadBusyKind='native-transport-lock',
                  modeTransportWaitResult='busy',modeTransportWaitMs=60000)
        rows=[base,dict(base,modeTransportWindowV1=[0,61000]),
              dict(base,modeTransportWindowV1=[1,99001],modeTransportHolderAtBusy='sleep',
                   modeTransportObservedHeldMs=100,modeTransportHolderSampleTick=99002),
              dict(base,modeTransportWindowV1=[2,72002],modeTransportSleepInspectExtraSlices=2),
              dict(base,modeTransportWindowV1=[3,72003]),base,dict(base,modeTransportWindowV1=None)]
        lines=[json.dumps(r).encode()+b'\n' for r in rows]
        self.archive(self.a,12,1,[(name,b''.join(lines))])
        member,=measure_snapshot(self.a,[name])['members']
        group,=member['deckyModeReadVolumeV1']['groups']
        busy=group['transportWaitV1']['byResult']['busy']
        self.assertEqual(busy['windowCoverageV1'],{'unreported':2,'reported':3,'holder-clock-conflict':1,'invalid':1})
        self.assertEqual(busy['maxObserved']['line'],1)
        self.assertEqual(busy['firstRejectedWindowV1']['line'],3)
        best=busy['longestQualifiedWindowV1']
        self.assertEqual((best['line'],best['durationMs'],best['waitMs'],best['sleepInspectExtraSlices']),
                         (4,72000,60000,2))
        self.assertEqual(best['rawLineSha256'],measurement.hashlib.sha256(lines[3]).hexdigest())

    def test_decky_wait_tracks_same_read_extensions_and_distinct_wait_results(self):
        name='decky-sidebar.log'
        def line(result,ms,**fields):
            row=dict(event='steam-mode-read',diagnosticSchema=2,processPid=37,
                     writerProcessCreation100ns='92',modeReadPath='live-path',reason='',
                     modeTransportWaitResult=result,modeTransportWaitMs=ms)
            return json.dumps(dict(row,**fields)).encode()+b'\n'
        busy=dict(reason='live-busy',modeReadBusyKind='native-transport-lock')
        parts=[line('busy',250,**busy,modeTransportHolderAtBusy='documents-worker'),
               line('busy',750,**busy,modeTransportHolderAtBusy='sleep',modeTransportObservedHeldMs=1422,
                    modeTransportSleepOperationAtBusy='sleep.inspect',modeTransportSleepInspectExtraSlices=2),
               line('busy',750,**busy,modeTransportHolderAtBusy='private',modeTransportSleepInspectExtraSlices=2),
               line('acquired',0),line('acquired',46,modeTransportSleepInspectExtraSlices=1),
               line('cancelled',60000,modeTransportSleepInspectExtraSlices=True),
               line('busy',-1),line('private',20),line('busy',True),line('busy',60001),
               line('busy',20,modeReadPath='budget-cache'),line('acquired',25,processPid=38)]
        self.archive(self.a,12,1,[(name,b''.join(parts))])
        member,=measure_snapshot(self.a,[name])['members']
        groups={(g['reportedWriter'],g['modeReadPath']):g for g in member['deckyModeReadVolumeV1']['groups']}
        current=groups['export-writer','live-path']
        self.assertEqual(current['rows'],10)
        view=current['transportWaitV1']
        self.assertNotIn('private',json.dumps(view))
        self.assertEqual(view['invalidRows'],4)
        self.assertEqual(groups['export-writer','budget-cache']['transportWaitV1']['invalidRows'],1)
        waits=view['byResult']
        self.assertEqual(sum(v['rows'] for v in waits.values()),6)
        self.assertEqual(waits['busy']['extraSlicesUnreported'],1)
        self.assertEqual(waits['busy']['byExtraSlices']['two']['rows'],2)
        self.assertEqual(waits['acquired']['zeroMsRows'],1)
        self.assertEqual(waits['acquired']['maxObserved']['waitMs'],46)
        self.assertEqual(waits['cancelled']['invalidExtraSlices'],1)
        self.assertEqual(waits['cancelled']['atCapRows'],1)
        self.assertNotIn('sleepInspectExtraSlices',waits['cancelled']['maxObserved'])
        witness=waits['busy']['maxObserved']
        self.assertEqual((witness['line'],witness['waitMs'],witness['observedHeldMs'],
                          witness['sleepOperation'],witness['sleepInspectExtraSlices']),
                          (2,750,1422,'sleep.inspect',2))
        self.assertEqual(witness['rawLineSha256'],sha256(parts[1]).hexdigest())
        self.assertEqual(current['outcomesV1']['busy-native-transport-lock']['first']['observedHolder'],'documents-worker')
        self.assertEqual(groups['other-writer','live-path']['transportWaitV1']['byResult']['acquired']['rows'],1)

    def test_decky_mode_volume_uses_writer_envelope_not_payload_and_never_guesses_cache(self):
        name='decky-sidebar.log'
        def line(**changes):
            row=dict(event='steam-mode-read',processPid=37,diagnosticSchema=2,writerProcessCreation100ns='92',
                     pid=38,writerPid=38,steamPid=38,elapsedMs=0)
            return json.dumps(dict(row,**changes)).encode()+b'\r\n'
        prefix=b'\xef\xbb\xbf'+line(modeReadPath='live-path')
        extra=b''.join([line(modeReadPath='budget-cache'),line(modeReadPath='pre-live',elapsedMs=True),
               line(modeReadPath='budget-paused',elapsedMs=11),line(),line(modeReadPath=['private-path']),
               line(processPid=45,pid=37,writerPid=37),line(processPid=None,pid=37,writerPid=37),
               line(writerProcessCreation100ns='91'),line(diagnosticSchema=True,modeReadPath='live-path')])
        self.archive(self.a,12,1,[(name,prefix)])
        self.archive(self.b,21,2,[(name,prefix+extra),(name+'.1',extra)])
        full,rot=measure_snapshot(self.b,[name,name+'.1'])['members']
        self.assertEqual(full['rowsByReportedWriter'],{'export-writer':6,'other-writer':1,
                         'same-pid-other-birth':1,'writer-unresolved':2})
        groups=full['deckyModeReadVolumeV1']['groups']
        by={(g['reportedWriter'],g['modeReadPath']):g for g in groups}
        self.assertEqual(sum(g['bytes'] for g in groups),len(prefix+extra))
        for branch in ('live-path','budget-cache','unreported','unrecognized'):
            self.assertEqual(by['export-writer',branch]['zeroElapsedRows'],1)
        self.assertEqual(by['export-writer','pre-live']['unknownElapsedRows'],1)
        self.assertEqual(by['export-writer','budget-paused']['positiveElapsedRows'],1)
        self.assertNotIn('private-path',json.dumps(groups))
        suffix,=measure(self.a,self.b,[name])['members']
        for segment in (rot,suffix):
            samples=segment['deckyModeReadVolumeV1']['groups']
            self.assertEqual(sum(g['rows'] for g in samples),9)
            for g in samples:
                e=g['example']
                self.assertEqual(verify_line(self.b,e['archiveSha256'],e['member'],0,e['line'],
                    e['byteOffset'],e['byteLength'],e['rawLineSha256'])['state'],'verified-line-bytes')
        self.archive(self.b,21,2,[(name,extra),(name.upper(),prefix)])
        self.assertEqual(measure_snapshot(self.b,[name])['members'][0]['state'],'ambiguous-member')

    def test_virtual_writer_requires_supported_same_row_envelope(self):
        name = 'virtual-gamepad-samples.log'
        base = dict(event='input-idle-window', pid=999, writerPid=37, writerProcessCreation100ns='92')
        rows = [base, dict(base, writerEnvelopeSchema=True), dict(base, writerEnvelopeSchema=2),
                dict(base, writerEnvelopeSchema=1), dict(base, writerEnvelopeSchema=1, writerProcessCreation100ns=None),
                dict(base, writerEnvelopeSchema=1, writerPid=None, pid=37)]
        payload = b''.join(json.dumps(row).encode() + b'\n' for row in rows) + b'broken\n'
        self.archive(self.a, 12, 1, [(name, payload)])
        member, = measure_snapshot(self.a, [name])['members']
        self.assertEqual(member['rowsByReportedWriter'], {'writer-unresolved': 6, 'export-writer': 1})
        self.assertEqual(member['virtualWriterEnvelopeRowsByStateV1'], {
            'legacy-pid-only': 1, 'unsupported-envelope': 2, 'reported-pid-and-birth': 1,
            'reported-pid-birth-unavailable': 1, 'invalid-fields': 1, 'row-uninterpreted': 1})
        self.assertEqual(sum(g['rows'] for g in member['virtualGamepadFrequencyV1']
                             if g['kind'] == 'periodic-sample'), 6)

    def test_gpd_mouse_return_keeps_blockers_and_member_identity_separate(self):
        active = 'native-lifecycle.log'
        rotated = 'native-lifecycle.log.1'
        scope = dict(event='native-foreground-isolation', family='gpd', desktopMouse=True,
                     desktopMouseBackend='ymcc', pid=37, writerProcessCreation100ns='92')

        def row(phase, **fields):
            return (json.dumps(dict(scope, phase=phase) | fields) + '\n').encode()

        blocked = 'restore-refresh-unverified'
        self.archive(self.a, 12, 1, [(active, row('config-cycle-accepted') +
            row(blocked, admissionBlocker='return-no-admitted-xusb') +
            row(blocked, admissionBlocker='return-inventory-incomplete', writerProcessCreation100ns='91') +
            row(blocked, admissionBlocker=['invalid']) + row(blocked) +
            row(blocked, desktopMouseBackend='joyxoff') + row(blocked, desktopMouse=1) +
            row(blocked, family='msi') + row(blocked, admissionBlocker='return-no-admitted-target').rstrip()),
            (rotated, row('config-returned', configurationReturned=True))])
        snapshot = measure_snapshot(self.a, [active, rotated])
        first, second = [m['gpdMouseReturnReceiptVolumeV1']['groups'] for m in snapshot['members']]
        self.assertEqual({(g['phase'], g['admissionBlocker'], g['reportedWriter']): g['rows'] for g in first}, {
            ('config-cycle-accepted', 'not-applicable', 'export-writer'): 1,
            (blocked, 'return-no-admitted-xusb', 'export-writer'): 1,
            (blocked, 'return-inventory-incomplete', 'same-pid-other-birth'): 1,
            (blocked, 'not-reported', 'export-writer'): 1,
            (blocked, 'unclassified', 'export-writer'): 1})
        self.assertEqual([(g['phase'], g['rows']) for g in second], [('config-returned', 1)])
        for group in first + second:
            e = group['example']
            self.assertEqual(verify_line(self.a, e['archiveSha256'], e['member'], e['archiveEntryOccurrence'],
                                         e['line'], e['byteOffset'], e['byteLength'], e['rawLineSha256'])['state'],
                             'verified-line-bytes')

    def test_fan_instance_receipts_only_join_exact_tuple_within_selected_archive(self):
        fault = 'fan-host-fault.log'
        runtime = 'yeman-fan-host-runtime.325.log'

        def row(instance, pid=41, event='power.fault-locked', mvid='e' * 32, **overrides):
            instance *= 32
            return (json.dumps(dict(dict(eventName=event, processId=pid, hostInstanceId=instance,
                runId=f'fan-host:{pid}:{instance}', details=dict(assemblyMvid=mvid, evidenceScope=FAN_IDENTITY_SCOPE)),
                **overrides)) + '\n').encode()

        self.archive(self.a, 12, 1, [(fault, row('a') + row('b') + row('a', 42) + row('c') +
            row('d', runId='wrong') + row('d', event='host.identity').rstrip()),
            (runtime, row('a', event='host.identity') + row('a', event='host.identity') +
             row('b', event='host.identity', mvid='unknown') + row('c', event='host.identity') +
             row('c', event='host.identity', mvid='f' * 32))])
        snapshot = measure_snapshot(self.a, [fault, runtime])
        report = fan_instance_identity_evidence(snapshot['members'])
        groups = {(g['processId'], g['hostInstanceId'][0]): g for g in report['groups']}
        self.assertEqual({k: g['identityState'] for k, g in groups.items()}, {
            (41, 'a'): 'same-instance-reported-mvid', (41, 'b'): 'startup-identity-unqualified',
            (41, 'c'): 'conflicting-startup-mvids', (42, 'a'): 'startup-identity-not-retained-in-selected-volumes'})
        self.assertEqual([(g['member'], g['rows']) for g in groups[41, 'a']['members']], [(fault, 1), (runtime, 2)])
        self.assertEqual(report['members'][0]['rowsWithoutQualifiedInstance'], 1)
        a, = groups[41, 'a']['members'][1]['identityExamples']
        e = a['example']
        self.assertEqual(verify_line(self.a, e['archiveSha256'], runtime, e['archiveEntryOccurrence'], e['line'],
                                     e['byteOffset'], e['byteLength'], e['rawLineSha256'])['state'], 'verified-line-bytes')
        fault_only = fan_instance_identity_evidence(snapshot['members'][:1])
        self.assertTrue(all(g['identityState'] == 'startup-identity-not-retained-in-selected-volumes'
                            for g in fault_only['groups']))

    def test_fan_always_on_startup_marker_coexists_with_legacy_identity(self):
        fault = 'fan-host-fault.log'
        runtime = 'yeman-fan-host-runtime.log'

        def row(n, event, details):
            return (json.dumps(dict(processId=5, hostInstanceId=n * 32, runId='fan-host:5:' + n * 32,
                                    eventName=event, details=details)) + '\n').encode()

        start = 'host.instance-started'
        marker = 'loadedHostMvidGuidBytesHexV1'
        a, b = 'a' * 32, 'b' * 32
        self.archive(self.a, 12, 1, [(fault, row('1', start, {marker: a}) + row('2', start, {}) +
            row('3', start, {marker: None}) + row('4', start, {marker: a})),
            (runtime, row('2', 'host.identity', dict(assemblyMvid=a, evidenceScope=FAN_IDENTITY_SCOPE)) +
             row('4', 'host.identity', dict(assemblyMvid=b, evidenceScope=FAN_IDENTITY_SCOPE)))])
        eligible = fan_instance_identity_evidence(measure_snapshot(self.a, [fault, runtime])['members'])['groups']
        self.assertEqual([g['identityState'] for g in eligible], ['same-instance-reported-mvid',
            'same-instance-reported-mvid', 'startup-identity-unqualified', 'conflicting-startup-mvids'])
        self.assertEqual(eligible[0]['members'][0]['identityExamples'][0]['event'], start)
        self.assertEqual(eligible[0]['reportedMvidGuidBytesHex'], a)

    def test_fan_heartbeat_keeps_marker_and_outcome_independent(self):
        name = 'yeman-fan-host-runtime.323.log'
        operation = 'heartbeat-session-verify'
        detail = dict(operation=operation, timedOut=False)
        base = dict(eventName='hc-operation.return', operation=operation, details=detail,
                    schemaVersion=2, diagnosticSchemaVersion=1)
        compact = dict(base, runtimeEnvelopeDefaultsV1=1)
        rows = [base, compact, dict(compact, details=dict(detail, error='failed')),
                dict(base, details=dict(detail, timedOut=True)),
                dict(base, eventName='hc-operation.begin', details=dict(operation=operation)),
                dict(base, operation='unrelated'), dict(base, details=dict(detail, timedOut=0))]
        payload = b''.join(json.dumps(row).encode() + b'\r\n' for row in rows)
        self.archive(self.a, 12, 1, [(name, payload)])
        member, = measure_snapshot(self.a, [name])['members']
        groups = member['fanHeartbeatVolumeV1']
        self.assertEqual({(g['outcome'], g['encoding']): g['rows'] for g in groups}, {
            ('no-timeout-no-error-reported', 'unmarked'): 1, ('no-timeout-no-error-reported', 'restored'): 1,
            ('reported-error', 'unqualified-marker'): 1, ('reported-timeout', 'unmarked'): 1,
            ('begin', 'unmarked'): 1, ('unqualified-operation', 'unmarked'): 1,
            ('unqualified-return', 'unmarked'): 1})
        self.assertEqual(sum(g['bytes'] for g in groups), len(payload))
        for group in groups:
            e = group['example']
            self.assertEqual(verify_line(self.a, e['archiveSha256'], name, e['archiveEntryOccurrence'],
                                         e['line'], e['byteOffset'], e['byteLength'], e['rawLineSha256'])['state'],
                             'verified-line-bytes')

    def test_fan_heartbeat_timeout_is_not_a_return_or_retirement(self):
        name = 'fan-host-fault.log'
        operation = 'heartbeat-session-verify'
        detail = dict(operation=operation, phase='fixture', timeoutSeconds=15)
        timeout = dict(eventName='hc-operation.timeout', operation=operation, details=detail)
        rows = [timeout, dict(timeout, details=dict(detail, timeoutSeconds=15.0)),
                dict(timeout, details=dict(detail, phase='')),
                dict(timeout, eventName='hc.timeout-returned-retired'),
                dict(timeout, eventName='hc-operation.return', details=dict(detail, timedOut=True)),
                dict(timeout, eventName='api.request-failure', details=dict(detail, code='HC_OPERATION_TIMEOUT')),
                dict(timeout, operation='other', details=dict(detail, operation='other')),
                dict(timeout, details=dict(operation=operation, timeoutSeconds=15))]
        payload = b''.join(json.dumps(row).encode() + b'\n' for row in rows)
        self.archive(self.a, 12, 1, [(name, payload)])
        member, = measure_snapshot(self.a, [name])['members']
        groups = {(g['event'], g['outcome']): g for g in member['fanHeartbeatVolumeV1']}
        self.assertEqual({key: g['rows'] for key, g in groups.items()}, {
            ('hc-operation.timeout', 'started-call-budget-exceeded'): 2,
            ('hc-operation.timeout', 'unqualified-timeout'): 2,
            ('hc-operation.return', 'reported-timeout'): 1})
        e = groups['hc-operation.timeout', 'started-call-budget-exceeded']['example']
        self.assertEqual(e['line'], 1)
        self.assertEqual(verify_line(self.a, e['archiveSha256'], name, e['archiveEntryOccurrence'],
                                     e['line'], e['byteOffset'], e['byteLength'], e['rawLineSha256'])['state'],
                         'verified-line-bytes')

    def test_fan_timeout_delta_bounds_operation_labels_and_keeps_retirement(self):
        name = 'fan-host-fault.log'
        prefix = b'{"eventName":"prior"}\n'
        def row(event, **details):
            return json.dumps(dict(eventName=event, details=details)).encode() + b'\n'
        suffix = b''.join(row('hc-operation.timeout', operation=f'op-{i}', timeoutSeconds=15) for i in range(65))
        suffix += row('hc-operation.timeout', operation='op-0', timeoutSeconds=15.0)
        suffix += b'{"eventName":"hc-operation.timeout","operation":"different","details":{"operation":"close","timeoutSeconds":15}}\n'
        suffix += row('hc.timeout-returned-retired')
        self.archive(self.a, 12, 1, [(name, prefix)])
        self.archive(self.b, 21, 2, [(name, prefix + suffix)])
        member, = measure(self.a, self.b, [name])['members']
        evidence = member['fanTimeoutEvidenceVolumeV1']
        self.assertEqual(evidence['memberRole'], 'fault-ledger')
        self.assertEqual(evidence['rowsBeyondGroupLimit'], 1)
        groups = {(g['outcome'], g['operation']): g for g in evidence['groups']}
        self.assertEqual(len(groups), 67)
        self.assertIn(('unqualified-timeout', 'op-0'), groups)
        self.assertIn(('unqualified-operation', None), groups)
        e = groups['reported-retired-return', None]['example']
        self.assertEqual(e['line'], 69)
        self.assertEqual(verify_line(self.b, e['archiveSha256'], name, e['archiveEntryOccurrence'],
                                     e['line'], e['byteOffset'], e['byteLength'], e['rawLineSha256'])['state'],
                         'verified-line-bytes')

    def test_fan_runtime_numbered_rotation_requires_unique_complete_byte_prefix(self):
        n = 'yeman-fan-host-runtime.log'
        volume = lambda i: f'yeman-fan-host-runtime.{i}.log'
        prefix = b'{"eventName":"prior"}\n'
        suffix = b'{"eventName":"hc-operation.begin"}\n'
        active = b'{"eventName":"later"}\n'
        self.archive(self.a, 12, 1, [(n, prefix), (volume(322), prefix)])
        self.archive(self.b, 21, 2, [(n, active), (volume(322), prefix), (volume(323), prefix + suffix),
                                     (volume(324), active)])
        row, = measure(self.a, self.b, [n], recover_first_rotation=True)['members']
        self.assertEqual(row['state'], 'exact-prefix-in-fan-runtime-numbered-volume')
        self.assertEqual(row['numberedCandidates'], [323, 324])
        self.assertNotIn('deltaBytes', row)
        self.assertEqual(row['laterActive']['state'], 'active-member-overlap')
        entry = row['rotatedSuffix']
        self.assertEqual((entry['member'], entry['deltaBytes'], entry['deltaLines']), (volume(323), len(suffix), 1))
        e = entry['events'][0]['example']
        self.assertEqual(verify_line(self.b, e['archiveSha256'], e['member'], e['archiveEntryOccurrence'],
                                     e['line'], e['byteOffset'], e['byteLength'], e['rawLineSha256'])['state'],
                         'verified-line-bytes')
        for candidates, status in [([], 'no-new-fan-runtime-numbered-volume'),
                ([(volume(323), prefix + suffix), (volume(324), prefix)], 'ambiguous-rotated-prefix'),
                ([(volume(323), prefix + suffix), (volume(323), active)], 'ambiguous-member'),
                ([(volume(323), prefix + suffix[:-1])], 'rotated-prefix-not-lf-bounded'),
                ([(volume(i), prefix) for i in range(323, 327)], 'fan-runtime-numbered-volume-budget-exceeded')]:
            with self.subTest(status=status), warnings.catch_warnings():
                warnings.simplefilter('ignore', UserWarning)
                self.archive(self.b, 21, 2, [(n, active), *candidates])
                row, = measure(self.a, self.b, [n], recover_first_rotation=True)['members']
                self.assertEqual(row['rotationRecovery'], status)
                self.assertNotIn('rotatedSuffix', row)

    def test_periodic_shared_prefix_requires_bounded_lines_and_writer_birth(self):
        def row(birth):
            return json.dumps(dict(writerPid=37,writerEnvelopeSchema=1,
                                   writerProcessCreation100ns=birth)).encode()+b'\r\n'
        prefix = row('92')+row('91')+b'bad\n{}\n'
        for name in ('gyro-motion-samples.log','virtual-gamepad-samples.log'):
            self.archive(self.a,12,1,[(name,prefix)])
            for active,rotated in ((prefix,None),(prefix+row('92'),None),(row('92'),prefix+row('92'))):
                members = [(name,active)]
                if rotated:
                    members.append((name+'.1',rotated))
                self.archive(self.b,21,2,members)
                result, = measure(self.a,self.b,[name],recover_first_rotation=True)['members']
                shared = result['samplePrefixOverlapV1']
                self.assertEqual(shared['laterMember'],name+'.1' if rotated else name)
                self.assertEqual([shared[k] for k in ('sharedRows','exportWriterRows','otherWriterRows','unresolvedRows')],
                                 [4,1,1,2])
            self.archive(self.b,21,2,[(name,row('92')),(name+'.1',row('91'))])
            result, = measure(self.a,self.b,[name],recover_first_rotation=True)['members']
            self.assertNotIn('samplePrefixOverlapV1',result)
        self.assertEqual(measurement._sample_prefix_overlap(b'\n'*65537,name,name,('37','92'))[
            'samplePrefixOverlapV1']['state'],'row-budget-exceeded')

    def test_capture_prev_rotation_and_snapshot_keep_physical_clocks(self):
        name='input-capture.jsonl'
        def line(kind,**kw):
            return json.dumps(dict(kind=kind,writerPid=37,writerProcessCreation100ns='92',**kw)).encode()+b'\r\n'
        prefix=b'\xef\xbb\xbf'+line('sample',t=9)
        imu=line('controller-family-imu',family='neptune-hid',t=21,capturedAt=20,sampleAgeMs=1,
                 rawGeneration=3,powerGeneration=1,neptuneRevSeqV1=[1,2],neptuneCopiesV1=7)
        notice=line('sample-queue-drop',t=19,dropped=5,reason='diagnostic-writer-backlog')
        self.archive(self.a,10,1,[(name,prefix)])
        for suffix in ('','.prev','.1'):
            files=[(name+suffix,prefix+imu)]
            if suffix:
                files.append((name,notice))
            self.archive(self.b,20,2,files)
            row,=measure(self.a,self.b,[name],recover_first_rotation=True)['members']
            if suffix:
                self.assertEqual(row['state'],'exact-prefix-in-first-rotation')
                active,=row['laterActive']['physicalVolumeV1']['groups']
                self.assertEqual((active['kind'],active['tickVsExportStart']),('sample-queue-drop','before'))
                row=row['rotatedSuffix']
            group,=row['physicalVolumeV1']['groups']
            self.assertEqual((group['rows'],group['bytes'],group['first']['member']),(1,len(imu),name+suffix))
            self.assertEqual((group['first']['line'],group['first']['byteOffset']),(2,len(prefix)))
            self.assertEqual(group['tickVsExportStart'],'after')
            self.assertEqual(group['capturedAtVsExportStartV1']['tied']['rows'],1)
            self.assertEqual(group['imuIdentityV1']['keyed-packed']['packingV1']['extraCopies'],6)
            tied=group['imuIdentityV1']['keyed-packed']['packedCaptureClockV1']['tied']
            self.assertEqual(tied,dict(rows=1,bytes=len(imu),first=group['first'],representedOffers=7,
                                       extraCopies=6,rowsByCopies={'7':1}))
            snapshot,=measure_snapshot(self.b,[name+suffix])['members']
            self.assertIn(group,snapshot['physicalVolumeV1']['groups'])
            self.assertEqual(snapshot['physicalVolumeV1']['unclassifiedCompleteBytes'],0)
        for extra in (name+'.1',name+'.PREV',name+'.previous'):
            self.archive(self.b,20,2,[(name+'.prev',prefix+imu),(extra,notice)])
            row,=measure(self.a,self.b,[name],recover_first_rotation=True)['members']
            self.assertEqual(row['rotationRecovery'],'ambiguous-member')
        self.archive(self.b,20,2,[(name,prefix+imu+b'{')])
        snapshot,=measure_snapshot(self.b,[name])['members']
        self.assertEqual(snapshot['physicalVolumeV1']['unterminatedTailBytes'],1)
        self.archive(self.b,20,2,[(name+'.prev',prefix+imu)])
        recovered,=measure(self.a,self.b,[name],recover_first_rotation=True)['members']
        self.assertEqual(recovered['laterActive']['state'],'active-member-missing')
        self.assertEqual(recovered['rotatedSuffix']['deltaBytes'],len(imu))
        self.archive(self.b,20,2,[(name,b'{"kind":"sample","pid":37,"writerProcessCreation100ns":"92"}\n')])
        snapshot,=measure_snapshot(self.b,[name])['members']
        self.assertEqual(snapshot['rowsByReportedWriter'],{'writer-unresolved':1})
        self.archive(self.b,20,2,[(name,prefix),(name.upper(),imu)])
        self.assertEqual(measure_snapshot(self.b,[name])['members'][0]['state'],'ambiguous-member')

    def test_capture_longer_prior_rotation_separates_already_retained_rows(self):
        name='input-capture.jsonl'
        def line(t):
            return json.dumps(dict(kind='sample',writerPid=37,writerProcessCreation100ns='92',t=t)).encode()+b'\n'
        a,b,c,d=map(line,(1,2,3,4))
        self.archive(self.a,10,1,[(name,a),(name+'.prev',a+b+c),(name+'.1',a+b)])
        for suffix in (d,b''):
            self.archive(self.b,20,2,[(name,a+b+c+suffix)])
            result,=measure(self.a,self.b,[name],recover_first_rotation=True)['members']
            self.assertEqual(result['deltaBytes'],len(b+c+suffix))
            overlap=result['captureFamilyOverlapV1']
            self.assertEqual(overlap['previousMembers'],[name+'.prev'])
            self.assertEqual(overlap['alreadyRetainedDeltaBytes'],len(b+c))
            self.assertEqual(overlap['remainingBytes'],len(suffix))
            self.assertEqual(overlap['remainingLines'],int(bool(suffix)))
            groups=overlap['remainingVolumeV1']['groups']
            if suffix:
                self.assertEqual(len(groups),1)
                self.assertEqual(groups[0]['first']['line'],4)
                self.assertEqual(groups[0]['first']['byteOffset'],len(a+b+c))
                self.assertEqual(groups[0]['first']['rawLineSha256'],sha256(d).hexdigest())
            else:
                self.assertEqual(groups,[])
        self.archive(self.b,20,2,[(name,a+b+c+d)])
        for previous in (a+b[:-1],a+c):
            self.archive(self.a,10,1,[(name,a),(name+'.prev',previous)])
            row,=measure(self.a,self.b,[name],recover_first_rotation=True)['members']
            self.assertNotIn('captureFamilyOverlapV1',row)
        self.archive(self.a,10,1,[(name,a),(name+'.prev',a+b),(name+'.1',a+b)])
        row,=measure(self.a,self.b,[name],recover_first_rotation=True)['members']
        self.assertEqual(row['captureFamilyOverlapV1']['previousMembers'],[name+'.1',name+'.prev'])
        self.archive(self.a,10,1,[(name,a),(name+'.prev',a+b),(name+'.PREV',a+b+c)])
        row,=measure(self.a,self.b,[name],recover_first_rotation=True)['members']
        self.assertEqual(row['captureFamilyOverlapV1']['state'],'partial')
        self.assertNotIn('remainingVolumeV1',row['captureFamilyOverlapV1'])
        self.archive(self.a,10,1,[(name,a),(name+'.prev',a+b)])
        self.archive(self.b,20,2,[(name,a+b+b'[]\n'+d)])
        with patch.object(measurement,'_log_json_object',wraps=measurement._log_json_object) as parse:
            row,=measure(self.a,self.b,[name],recover_first_rotation=True)['members']
        self.assertEqual(parse.call_count,3)
        remaining=row['captureFamilyOverlapV1']['remainingVolumeV1']
        self.assertEqual(remaining['unclassifiedCompleteBytes'],3)
        self.assertEqual(remaining['groups'][0]['first']['line'],4)
        direct,=measure(self.a,self.b,[name])['members']
        self.assertNotIn('captureFamilyOverlapV1',direct)
        self.assertEqual(direct['physicalVolumeV1'],row['physicalVolumeV1'])

    def test_first_rotation_separates_volumes_and_frequency(self):
        n = 'virtual-gamepad.log'
        def row(event, birth='92'):
            return json.dumps(dict(event=event, writerEnvelopeSchema=1, writerPid=37,
                                   writerProcessCreation100ns=birth)).encode() + b'\r\n'
        prefix, sample, terminal, other = (row('old'), row('input-idle-window'), row('input-signal-activity'), row('unknown', '91'))
        suffix = sample + terminal
        self.archive(self.a, 12, 1, [(n, prefix), (n+'.1', row('older'))])
        self.archive(self.b, 21, 2, [(n, other), (n+'.1', prefix + suffix)])
        self.assertEqual(measure(self.a, self.b, [n])['members'][0]['state'], 'not-an-established-prefix')
        r, = measure(self.a, self.b, [n], recover_first_rotation=True)['members']
        self.assertEqual(r['state'], 'exact-prefix-in-first-rotation')
        self.assertNotIn('deltaBytes', r)
        s, a = r['rotatedSuffix'], r['laterActive']
        self.assertEqual(s['deltaBytes'], len(suffix))
        self.assertEqual(a['retainedBytes'], len(other))
        self.assertNotIn('deltaBytes', a)
        groups = {g['kind']: g['bytes'] for g in s['virtualGamepadFrequencyV1']}
        self.assertEqual(groups, {'periodic-sample': len(sample), 'event-or-transition-evidence': len(terminal)})
        self.assertEqual(a['virtualGamepadFrequencyV1'], [dict(kind='unclassified', reportedWriter='same-pid-other-birth', rows=1, bytes=len(other))])
        for segment, member, expected_line in ((s, n+'.1', 2), (a, n, 1)):
            for event in segment['events']:
                w = event['example']
                self.assertEqual(w['member'], member)
                self.assertGreaterEqual(w['line'], expected_line)
                self.assertEqual(verify_line(self.b, w['archiveSha256'], member, w['archiveEntryOccurrence'], w['line'],
                    w['byteOffset'], w['byteLength'], w['rawLineSha256'])['state'], 'verified-line-bytes')

    def test_first_rotation_keeps_low_receipt_when_later_active_is_missing(self):
        name = 'virtual-gamepad.log'
        rotated = name + '.1'
        prefix = b'{"event":"older"}\n'
        sample = b'{"event":"input-idle-window"}\n'
        failure = b'{"event":"input-idle-window","ok":false}\n'
        self.archive(self.a, 12, 1, [(name, prefix)])
        self.archive(self.b, 21, 2, [(rotated, prefix + sample + failure)])
        row, = measure(self.a, self.b, [name])['members']
        self.assertEqual(row['state'], 'missing-member')
        row, = measure(self.a, self.b, [name], recover_first_rotation=True)['members']
        self.assertEqual(row['state'], 'exact-prefix-in-first-rotation')
        self.assertEqual(row['laterActive'], dict(state='active-member-missing'))
        self.assertNotIn('laterBytes', row)
        self.assertNotIn('deltaBytes', row)
        suffix = row['rotatedSuffix']
        self.assertEqual(suffix['deltaBytes'], len(sample + failure))
        groups = {group['kind']: group['bytes'] for group in suffix['virtualGamepadFrequencyV1']}
        self.assertEqual(groups, {'periodic-sample': len(sample), 'explicit-failure': len(failure)})
        for entries, expected in (([(rotated, b'unrelated\n')], 'no-exact-rotated-prefix'),
                                  ([], 'numbered-volume-missing')):
            self.archive(self.b, 21, 2, entries)
            row, = measure(self.a, self.b, [name], recover_first_rotation=True)['members']
            self.assertEqual((row['state'], row['rotationRecovery']), ('missing-member', expected))
            self.assertNotIn('rotatedSuffix', row)

    def test_first_rotation_rejects_ambiguous_or_incomplete_inputs(self):
        n = 'virtual-gamepad.log'
        for earlier_extra, later_extra, problem in (
            ([], [], 'numbered-volume-missing'),
            ([], [(n+'.1', b'junk\n')], 'no-exact-rotated-prefix'),
            ([], [(n+'.1', b'old\npartial')], 'rotated-prefix-not-lf-bounded'),
            ([], [(n+'.1', b'old\n'), (n+'.1', b'old\ndata\n')], 'ambiguous-member'),
            ([(n+'.1', b'old\n')], [(n+'.1', b'old\nnew\n')], 'earlier-numbered-overlap-ambiguous'),
        ):
            with self.subTest(problem=problem), warnings.catch_warnings():
                warnings.simplefilter('ignore', UserWarning)
                self.archive(self.a, 12, 1, [(n, b'old\n'), *earlier_extra])
                self.archive(self.b, 21, 2, [(n, b'active\n'), *later_extra])
                r, = measure(self.a, self.b, [n], recover_first_rotation=True)['members']
                self.assertEqual(r['rotationRecovery'], problem)
                self.assertNotIn('rotatedSuffix', r)

    def test_first_rotation_does_not_sum_active_reuse_or_partial_tail(self):
        n = 'virtual-gamepad.log'
        self.archive(self.a, 12, 1, [(n, b'old\n'), (n+'.1', b'older\n')])
        for active, problem in ((b'older\n', 'active-member-overlap'), (b'partial', 'active-member-not-lf-bounded')):
            self.archive(self.b, 21, 2, [(n, active), (n+'.1', b'old\nnew\n')])
            r, = measure(self.a, self.b, [n], recover_first_rotation=True)['members']
            self.assertEqual(r['rotatedSuffix']['deltaBytes'], 4)
            self.assertEqual(r['laterActive'], dict(state=problem))

    def test_writer_reuse_and_reversed_order_rejected(self):
        self.archive(self.a, 12, 1, [])
        self.archive(self.b, 21, 2, [], birth='93')
        with self.assertRaisesRegex(ValueError, 'writers differ'):
            measure(self.a, self.b, ['native-detail.log'])
        self.archive(self.b, 21, 2, [])
        with self.assertRaisesRegex(ValueError, 'operation order'):
            measure(self.b, self.a, ['native-detail.log'])


if __name__ == '__main__':
    unittest.main()
