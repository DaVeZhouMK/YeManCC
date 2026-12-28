from pathlib import Path
import copy,hashlib,json,sys,unittest,zipfile
sys.path.insert(0,str(Path(__file__).resolve().parent))
import log_lane_audit as a
from fixtures.sleep_residency.output_scope import fixture_temporary_directory
class OverlayEntryTests(unittest.TestCase):
 def row(self):
  counts={k:0 for k in a.OVERLAY_ENTRY_COUNTERS}
  return {'rendererDiagnosticDeliveryEvidence':{'overlaySessionEntry':dict(schema=1,status='projected',known=True,scope='renderer-reported-session-entry-counts-only',counterLimit=(1<<53)-1,counts=counts,atLimit={k:False for k in counts},counterFieldsKnown=4)}}
 def value(self,row):return row['rendererDiagnosticDeliveryEvidence']['overlaySessionEntry']
 def test_missing_unknown(self):
  r=a.renderer_overlay_session_entry_evidence({});self.assertEqual(r['state'],'not-observed');self.assertTrue(all(v is None for v in r['counts'].values()))
 def test_measured_zero_not_action(self):
  r=a.renderer_overlay_session_entry_evidence(self.row());self.assertEqual(r['state'],'projected');self.assertEqual(r['counts']['activePass'],0);self.assertFalse(r['zeroIsNoInputProof']);self.assertFalse(r['actionOrDeliveryProven'])
 def test_partial(self):
  row=self.row();v=self.value(row);v.update(status='partial-counters',known=False,counterFieldsKnown=3);v['counts']['activePass']=None;v['atLimit']['activePass']=None;r=a.renderer_overlay_session_entry_evidence(row);self.assertEqual(r['state'],'partial-counters');self.assertIsNone(r['counts']['activePass'])
 def test_bad_types(self):
  for bad in (True,-1,1.0,'1',1<<53,[],{}):
   row=self.row();self.value(row)['counts']['activePass']=bad;r=a.renderer_overlay_session_entry_evidence(row);self.assertEqual(r['state'],'invalid-fields');self.assertIsNone(r['counts']['activePass'])
 def test_saturation(self):
  row=self.row();v=self.value(row);v['counts']['activePass']=(1<<53)-1;v['atLimit']['activePass']=True;r=a.renderer_overlay_session_entry_evidence(row);self.assertTrue(r['atLimit']['activePass']);self.assertFalse(r['nativeAdmissionProven'])
 def test_schema_scope_and_status(self):
  for field,bad,state in [('schema',True,'unsupported-schema'),('scope','actions','unsupported-scope'),('status','success','unsupported-status')]:
   row=self.row();self.value(row)[field]=bad;self.assertEqual(a.renderer_overlay_session_entry_evidence(row)['state'],state)
 def test_invalid_native_known_metadata(self):
  for field,bad in [('known',False),('counterFieldsKnown',3),('counterLimit',True)]:
   row=self.row();self.value(row)[field]=bad;self.assertEqual(a.renderer_overlay_session_entry_evidence(row)['state'],'invalid-fields')
 def test_null_and_native_rejection(self):
  row=self.row();row['rendererDiagnosticDeliveryEvidence']['overlaySessionEntry']=None;self.assertEqual(a.renderer_overlay_session_entry_evidence(row)['state'],'reported-null')
  row=self.row();self.value(row)['status']='unsupported-schema';self.assertEqual(a.renderer_overlay_session_entry_evidence(row)['state'],'unsupported-schema')
 def test_archive_integration(self):
  source=(Path(__file__).resolve().parents[1]/'native/main.cpp').read_text('utf-8-sig')
  with fixture_temporary_directory(Path(__file__).absolute().parents[1],prefix='ymcc-overlay-reader-', single_slot=True) as d:
   p=Path(d)/'evidence.zip'
   with zipfile.ZipFile(p,'w') as z:z.writestr('log-export-availability.json',json.dumps(self.row()))
   r=a.audit_zip(p,a.source_policy(source))
  self.assertEqual(r['commonEvidence']['rendererOverlaySessionEntry']['state'],'projected')

 def test_joint_snapshot_replayed_from_unique_root(self):
  from build_joint_log_handoff import renderer_delivery_handoff
  from verify_log_decision_summary import verify_renderer_delivery

  field='rendererDiagnosticDeliveryEvidence'
  member='log-export-availability.json'
  source=(Path(__file__).resolve().parents[1]/'native/main.cpp').read_text('utf-8-sig')
  policy=a.source_policy(source)
  zero=self.row()
  self.value(zero)['snapshotAtomicWithNative']=False
  invalid=copy.deepcopy(zero)
  self.value(invalid)['counts']['activePass']=False
  with fixture_temporary_directory(Path(__file__).absolute().parents[1],prefix='ymcc-overlay-joint-', single_slot=True) as d:
   p=Path(d)/'evidence.zip'

   def write(*rows):
    with zipfile.ZipFile(p,'w') as z:
     for row in rows:z.writestr(member,json.dumps(row))
    return hashlib.sha256(p.read_bytes()).hexdigest()

   def check(entry):
    return verify_renderer_delivery({'laneAuditDecisionSummary':{'inputs':[entry]}},[p],check_unlisted=True)

   def handoff(entry,verified):
    return renderer_delivery_handoff(dict(inputsOmitted=0,inputs=[entry]),dict(rendererDeliveryWitnesses=verified))

   for row,state in ((zero,'projected'),(invalid,'invalid-fields'),({field:{}},None)):
    sha=write(row)
    full=a.audit_zip(p,policy)
    entry=dict(inputIndex=0,archiveSha256=sha,**{field:a._renderer_delivery_decision_evidence(full['availabilityReceipt'])})
    verified=check(entry)
    self.assertEqual(verified['countsByState'],{'verified':1})
    snapshot,=handoff(entry,verified)['snapshots']
    self.assertEqual((snapshot['archiveSha256'],snapshot['member']),(sha,member))
    if state is None:
     self.assertNotIn('overlaySessionEntry',snapshot)
     continue
    overlay=snapshot['overlaySessionEntry']
    self.assertEqual(overlay['state'],state)
    self.assertIs(overlay['reportedSnapshotAtomicWithNative'],False)
    self.assertIs(overlay['rendererInstanceContinuityProven'],False)
    self.assertIs(overlay['actionOrDeliveryProven'],False)
    if state=='invalid-fields':
     self.assertIsNone(overlay['counts']['activePass'])
     continue
    self.assertIs(type(overlay['counts']['activePass']),int)
    self.assertEqual(overlay['counts']['activePass'],0)
    self.assertIs(overlay['zeroIsNoInputProof'],False)
    projected_zero=copy.deepcopy(entry)
    for tamper in ('change-count','omit-overlay'):
     edited=copy.deepcopy(projected_zero)
     if tamper=='change-count':edited[field]['overlaySessionEntry']['counts']['activePass']=False
     else:del edited[field]['overlaySessionEntry']
     mismatch=check(edited)
     self.assertEqual(mismatch['countsByState'],{'renderer-delivery-projection-mismatch':1})
     self.assertNotIn('snapshots',handoff(edited,mismatch))
   with self.assertWarns(UserWarning):
    duplicate=write(zero,zero)
   projected_zero['archiveSha256']=duplicate
   rejected=check(projected_zero)
   self.assertEqual(rejected['countsByState'],{'ambiguous-member':1})
   self.assertNotIn('snapshots',handoff(projected_zero,rejected))
if __name__=='__main__':unittest.main()
