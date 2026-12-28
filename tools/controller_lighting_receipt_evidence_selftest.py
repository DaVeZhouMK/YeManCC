"""Guardrails for low-frequency LED backend evidence."""
import json
from pathlib import Path
import sys
import unittest
import warnings
from zipfile import ZipFile

sys.dont_write_bytecode = True
from fixtures.sleep_residency.output_scope import fixture_temporary_directory

from controller_lighting_receipt_evidence import classify, summarize
from log_lane_audit import audit_zip

WRITER=(37,'134411833181226772')
CAP='hc.device.LegionGoTablet'
OP=dict(schema=1,id='37-400-1',ordinal='1',startedTickMs='400',writerPid=37,
        writerProcessCreation100ns=WRITER[1],scope='admitted-ordinary-log-export;diagnostic-correlation-only')


def row(**kw):
    base=dict(event='gamepad-setLed',pid=37,writerProcessCreation100ns=WRITER[1],schema=2,
              proofScope='request-and-backend-receipt', physicalEffectVerified=False,ownershipReadbackAvailable=False,
              powerGeneration=10,enabled=True,ok=True,mode='rainbow',backend='hc-direct-light-setter',
              reason='ok',effectApplied=True,brightnessApplied=True,capabilityId=CAP,capabilityCatalogSha256='a'*64,
              helperReceipt=dict(capabilityId=CAP,capabilityOperation='lighting.color.rainbow',capabilityCatalogSha256='a'*64,
                  physicalEffectVerified=False,queuedWriteTasks=0,queuedWriteFailures=0,queuedWriteManaged=False,
                  queuedWritesCompleted=False))
    return dict(base,**kw)


class LightingReceiptTests(unittest.TestCase):
    def audit(self,members):
        with fixture_temporary_directory(Path(__file__).absolute().parents[1], prefix='controller-lighting-receipt-', single_slot=True) as directory, warnings.catch_warnings():
            warnings.simplefilter('ignore',UserWarning)
            p=Path(directory)/'test.zip'
            with ZipFile(p,'w') as z:
                z.writestr('YeManCC-export-manifest.txt',f'processId=37\nexportOperation={json.dumps(OP)}\n')
                for n,rows in members:
                    z.writestr(n,''.join(json.dumps(r)+'\n' for r in rows))
            return audit_zip(p,{'baseEvents':['gamepad-setLed']})['commonEvidence']['controllerLightingReceiptsV1']

    def test_realistic_unmanaged_queue_not_failed_just_because_no_completion_flag(self):
        kind, fields=classify(row())
        self.assertEqual(kind,'backend-ok')
        self.assertEqual(fields['queueEvidence'],'managed-queue-not-observed')
        self.assertEqual(fields['helperOperation'],'lighting.color.rainbow')
        self.assertNotIn('physicalEffectVerified',fields)
        self.assertEqual(classify(row(ok=False,reason='power-transition',helperReceipt={}))[0],'backend-not-ok')

    def test_legion_rainbow_off_same_rainbow_remains_backend_evidence(self):
        on = row(brightness=63)
        off = row(enabled=False, brightness=0, helperReceipt=dict(
            on['helperReceipt'], capabilityOperation='lighting.off'))
        result = summarize([('native-lifecycle.log', enumerate((on, off, on), 1), {})],
                           (str(WRITER[0]), WRITER[1]))
        self.assertEqual(result['exportWriterReceiptStates'], {'backend-ok': 3})
        receipts = [item['reported'] for item in reversed(result['examples'])]
        self.assertEqual([(r['enabled'], r['requestedBrightnessPercent'], r['helperOperation'])
                          for r in receipts], [(True, 63, 'lighting.color.rainbow'),
                          (False, 0, 'lighting.off'), (True, 63, 'lighting.color.rainbow')])
        self.assertTrue(all(r['queueEvidence'] == 'managed-queue-not-observed' for r in receipts))
        self.assertFalse(result['physicalEffectProven'] or result['oemOwnershipProven'])

    def test_proof_scope_and_identity_conflicts_are_not_success(self):
        for mutation in (dict(proofScope='physical'),dict(physicalEffectVerified=True),dict(ownershipReadbackAvailable=True),dict(ok=1)):
            self.assertEqual(classify(row(**mutation))[0],'receipt-proof-scope-unqualified')
        self.assertEqual(classify(row(schema=True))[0],'schema-unsupported')
        self.assertEqual(classify(row(helperReceipt={'capabilityId':'wrong'}))[0],'helper-capability-conflict')
        self.assertEqual(classify(row(helperReceipt={'capabilityCatalogSha256':'b'*64}))[0],'helper-catalog-conflict')
        self.assertEqual(classify(row(helperReceipt={'physicalEffectVerified':True}))[0],'helper-receipt-unqualified')

    def test_queue_failure_separate_from_hardware_and_queued_inventory(self):
        helper=dict(queuedWriteManaged=True,queuedWritesCompleted=True,queuedWriteTasks=2,queuedWriteFailures=1)
        self.assertEqual(classify(row(helperReceipt=helper,ok=False))[1]['queueEvidence'],'managed-queue-failure-reported')
        self.assertEqual(classify(row(helperReceipt=dict(helper,queuedWriteManaged=False)))[1]['queueEvidence'],
                         'unmanaged-write-inventory-reported')
        self.assertEqual(classify(row(helperReceipt=dict(helper,queuedWriteFailures=True)))[1]['queueEvidence'],
                         'not-reported-or-unqualified')

    def test_child_reported_component_file_digest_is_optional_and_not_proof(self):
        self.assertNotIn('helperReportedComponentFileDigestsV1',classify(row())[1])
        helper=dict(row()['helperReceipt'],reportedHcFileSha256='a'*64,reportedDeviceCoreFileSha256='Z'*64)
        outcome, fields=classify(row(helperReceipt=helper))
        self.assertEqual(outcome,'backend-ok')
        self.assertEqual(fields['helperReportedComponentFileDigestsV1'],{'reportedHcFileSha256':'a'*64})

    def test_original_export_writer_only_and_wrong_lane_not_counted_as_action(self):
        d=self.audit([('native-lifecycle.log',[row(),row(writerProcessCreation100ns='13'),row(pid=38)]),
                      ('native-lifecycle.log.1',[row(enabled=False)]),('native-detail.log',[row()])])
        self.assertEqual(d['exportWriterReceiptStates'],{'backend-ok':2})
        self.assertEqual({(x['file'],x['line']) for x in d['examples']},{('native-lifecycle.log.1',1),('native-lifecycle.log',1)})
        self.assertEqual(d['lowFrequencyReceiptMisrouteRows'],1)
        self.assertFalse(d['physicalEffectProven'] or d['oemOwnershipProven'])
        self.assertIn({'lane':'low','writerRelation':'same-pid-other-birth','rows':1},d['observationsByLaneAndWriter'])

    def test_latest_current_receipts_keep_raw_locators_when_old_members_arrive_first(self):
        active = [row(brightness=12)] * 35 + [row(enabled=False, brightness=0), row(brightness=63)]
        old = [row(brightness=99)] * 34
        result = self.audit([('native-lifecycle.log.2', old), ('native-lifecycle.log.1', old),
                             ('native-lifecycle.log', active)])
        self.assertEqual(result['exportWriterReceiptStates'], {'backend-ok': 105})
        self.assertEqual(result['examplesOmitted'], 73)
        examples = result['examples']
        self.assertEqual([x['file'] for x in examples], ['native-lifecycle.log'] * 32)
        self.assertEqual([x['line'] for x in examples], list(range(37, 5, -1)))
        self.assertEqual([x['reported']['requestedBrightnessPercent'] for x in examples[:2]], [63, 0])
        self.assertTrue(all(x['locator'] and x['locator']['spanIncludesLf'] for x in examples))

    def test_rotations_fill_remaining_slots_numerically_and_keep_bad_values_out(self):
        reports = self.audit([('native-lifecycle.log.10', [row(brightness=55)]),
                              ('native-lifecycle.log.2', [row(brightness=101), row(brightness=True)]),
                              ('native-lifecycle.log', [row(brightness=33)])])['examples']
        self.assertEqual([(x['file'], x['line']) for x in reports], [
            ('native-lifecycle.log', 1), ('native-lifecycle.log.2', 2),
            ('native-lifecycle.log.2', 1), ('native-lifecycle.log.10', 1)])
        self.assertEqual([x['reported']['requestedBrightnessPercent'] for x in reports], [33, None, None, 55])


    def test_fails_closed_duplicate_low_member_and_bounds_examples(self):
        d=self.audit([('native-lifecycle.log',[row()]),('native-lifecycle.log',[row()])])
        self.assertEqual(d['state'],'ambiguous-low-member'); self.assertEqual(d['examples'],[])
        limit=summarize([('native-lifecycle.log',list(enumerate([row()]*33,1)),{})],(str(WRITER[0]),WRITER[1]))
        self.assertEqual(limit['examplesOmitted'],1)
        self.assertEqual(limit['exportWriterReceiptStates'],{'backend-ok':33})
        unresolved=summarize([('native-lifecycle.log',[(1,row())],{})],None)
        self.assertEqual(unresolved['state'],'export-writer-unresolved'); self.assertEqual(unresolved['examples'],[])


if __name__=='__main__':
    unittest.main()

