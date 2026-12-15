"""Synthetic ordinary ZIP coverage: no hardware, settings, product or commands."""
from pathlib import Path
import hashlib,io,json,os,sys,unittest,zipfile
from contextlib import redirect_stderr, redirect_stdout
from unittest.mock import patch

sys.dont_write_bytecode = True
if __name__ == '__main__':  # The bundled isolated Python does not add the script directory.
 sys.path.insert(0,str(Path(__file__).absolute().parent))
from fixtures.sleep_residency.output_scope import fixture_temporary_directory,project_workspace
from log_simulation_feedback import audit_archive,bounded_archive_digest,main,MAX_LINE,MAX_JSON_DEPTH
class FeedbackTests(unittest.TestCase):
 def setUp(self):
  temp=self.enterContext(fixture_temporary_directory(Path(__file__).absolute().parents[1],prefix='ymcc-log-feedback-'))
  self.root=Path(temp)
 def test_stdout_report_matches_explicit_new_file_and_creates_nothing(self):
  archive=self.pack({'YeManCC-export-manifest.txt':self.manifest()});before=set(self.root.iterdir())
  reports=[]
  for flags in ([],['--stdout-only']):
   with redirect_stdout(io.StringIO()) as stdout:main(['--zip',str(archive),*flags])
   self.assertEqual(set(self.root.iterdir()),before)
   reports.append(json.loads(stdout.getvalue()))
  result=reports[0];self.assertEqual(result,reports[1]);output=self.root/'feedback.json'
  with redirect_stdout(io.StringIO()) as stdout:main(['--zip',str(archive),'--output',str(output)])
  retained=output.read_bytes();self.assertEqual(json.loads(retained),result)
  self.assertLess(len(retained),len(json.dumps(result,ensure_ascii=False,indent=2).encode('utf-8')))
  self.assertEqual(len(retained.splitlines()),1)
  self.assertEqual(json.loads(stdout.getvalue())['status'],result['status'])
 def test_refuse_existing_or_outside_path_before_reading_archive(self):
  sentinel=self.root/'old.json';sentinel.write_bytes(b'original')
  outside=project_workspace(Path(__file__).absolute().parents[1]).parent/'not-a-feedback-output.json'
  for output in (str(sentinel),str(outside),str(self.root/'..'/'not-a-feedback-output.json'),str(self.root/'missing'/'feedback.json')):
   with patch('log_simulation_feedback.audit_archive',side_effect=AssertionError('archive should not be read')), redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as stopped:
    main(['--zip','never-opened.zip','--output',output])
   self.assertEqual(stopped.exception.code,2)
  self.assertEqual(sentinel.read_bytes(),b'original')
  self.assertFalse((self.root/'missing').exists())
 def test_concurrent_create_does_not_overwrite_report(self):
  archive=self.pack({'YeManCC-export-manifest.txt':self.manifest()});output=self.root/'feedback.json'
  operation='rename' if os.name=='nt' else 'link'
  real_publish=getattr(os,operation)
  def competing_publish(stage,path):
   self.assertEqual(path,output)
   with path.open('xb') as stream:stream.write(b'other writer')
   return real_publish(stage,path)
  with patch.object(os,operation,competing_publish), redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as stopped:
   main(['--zip',str(archive),'--output',str(output)])
  self.assertEqual(stopped.exception.code,1)
  self.assertEqual(output.read_bytes(),b'other writer')
  self.assertEqual(set(self.root.iterdir()),{archive,output})
 def test_failed_report_sync_leaves_no_partial_file(self):
  archive=self.pack({'YeManCC-export-manifest.txt':self.manifest()});output=self.root/'feedback.json'
  def fail_sync(fd):
   self.assertGreater(os.fstat(fd).st_size,0)
   raise OSError('injected report sync failure')
  with patch.object(os,'fsync',fail_sync), redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as stopped:
   main(['--zip',str(archive),'--output',str(output)])
  self.assertEqual(stopped.exception.code,1)
  self.assertEqual(set(self.root.iterdir()),{archive})
 def test_all_zero_archive_requests_reexport_without_leaving_a_report(self):
  archive=self.root/'sample.zip';output=self.root/'feedback.json'
  data=bytearray(389120);archive.write_bytes(data)
  with redirect_stderr(io.StringIO()) as stderr, self.assertRaises(SystemExit) as stopped:
   main(['--zip',str(archive),'--output',str(output)])
  self.assertEqual(stopped.exception.code,2)
  self.assertIn('ARCHIVE_ALL_ZERO: re-export and resend',stderr.getvalue())
  self.assertEqual(set(self.root.iterdir()),{archive})
  data[68]=1;archive.write_bytes(data)
  with self.assertRaises(zipfile.BadZipFile):audit_archive(archive)
 def test_archive_zeroed_during_inspection_does_not_request_reexport(self):
  archive=self.root/'sample.zip';archive.write_bytes(b'x'+bytes(389119));before=archive.stat()
  output=self.root/'feedback.json'
  def zero_during_inspection(*args):
   with archive.open('r+b') as stream:stream.write(b'\0')
   os.utime(archive,ns=(before.st_atime_ns,before.st_mtime_ns))
   raise zipfile.BadZipFile('injected invalid ZIP')
  with patch('log_simulation_feedback.inspect_archive',side_effect=zero_during_inspection), redirect_stderr(io.StringIO()) as stderr, self.assertRaises(SystemExit) as stopped:
   main(['--zip',str(archive),'--output',str(output)])
  self.assertEqual(stopped.exception.code,2)
  self.assertIn('ARCHIVE_CHANGED_DURING_INSPECTION',stderr.getvalue())
  self.assertNotIn('ARCHIVE_ALL_ZERO',stderr.getvalue())
  self.assertEqual(set(self.root.iterdir()),{archive})
 def pack(self,members):
  p=self.root/'sample.zip'
  with zipfile.ZipFile(p,'w',compression=zipfile.ZIP_STORED) as z:
   for k,v in members.items():z.writestr(k,v)
  return p
 def manifest(self,backend=True):return 'timeZoneBiasMinutes=-480\nappVersion=0.0.35\nnativeSha256='+('a'*64)+'\nhostDllSha256='+('b'*64)+'\nruntimeManifestSha256='+('d'*64)+'\n'+('fanBackendDllSha256='+('c'*64)+'\n' if backend else '')
 def lines(self,*rows):return ''.join(json.dumps(r)+'\n' for r in rows)
 def test_all_five_nodes_remain_evidence_not_acceptance(self):
  p=self.pack({'YeManCC-export-manifest.txt':self.manifest(),'native-lifecycle.log':self.lines({'event':'machine-identity','manufacturer':'GPD','product':'G1618-05','deviceClass':'HandheldCompanion.Devices.GPDWin5','time':'2026-10-19T11:00:00'},{'event':'wake-input-chain-first-frame','powerGeneration':2,'time':'2026-10-19T11:01:00'},{'event':'gamepad-setLed','physicalEffectVerified':False,'time':'2026-10-19T11:01:01'})})
  r=audit_archive(p);self.assertEqual(len(r['nodes']),5);self.assertFalse(r['physicalAcceptance']);self.assertEqual(r['commandsExecuted'],0);self.assertEqual(r['timeZoneOffset'],'+08:00');self.assertTrue(r['archiveStable']);self.assertNotIn('CONFIRMED_PRODUCT_DEFECT',[n['classification'] for n in r['nodes']])
 def test_unavailable_host_startup_is_not_a_control_attempt(self):
  details=dict(hostMode='real-hc-unavailable',hardwareCapable=False,hardwareWritesEnabled=False,hardwareWritesObserved=False)
  handshake=dict(schemaVersion=2,eventName='startup.handshake',details=details)
  http={'event':'api.response','details':{'path':'/api/handshake','status':200}}
  report=audit_archive(self.pack({'YeManCC-export-manifest.txt':self.manifest(),
     'yeman-fan-host-runtime.log':self.lines(handshake,dict(handshake,details=dict(details,hardwareWritesObserved=0)),
                                           dict(handshake,schemaVersion=True)),
     'fan-api.log':self.lines(handshake,http)}))
  control=report['nodes'][1]
  self.assertEqual(control['fanStartupEvidenceV1']['reportedUnavailableRows'],1)
  self.assertEqual(control['fanStartupEvidenceV1']['explicitUnsupportedRows'],0)
  self.assertEqual(control['fanStartupEvidenceV1']['reportedSessionAclRefusalRows'],0)
  self.assertEqual(control['classification'],'NOT_OBSERVED')
  self.assertEqual(control['recordCount'],0)
  self.assertFalse(report['physicalAcceptance'])
 def test_acl_refusal_counts_only_exact_reason_on_explicit_host_refusal(self):
  reason='InvalidOperationException: Fan Host 会话令牌 ACL 不允许私有能力使用'
  details=dict(hostMode='real-hc-unavailable',hardwareCapable=False,hardwareWritesEnabled=False,hardwareWritesObserved=False,ok=True,supported=False,reason=reason)
  def row(**changes):return dict(schemaVersion=2,eventName='startup.handshake',details=dict(details,**changes))
  report=audit_archive(self.pack({'YeManCC-export-manifest.txt':self.manifest(),
    'yeman-fan-host-runtime.log':self.lines(row(),row(reason='System.'+reason),row(reason=reason+' PRIVATE_SENTINEL'),
      row(reason={}),row(supported=0),row(ok=1),row(supported=True)),
    'fan-api.log':self.lines(row())}))
  control=report['nodes'][1];summary=control['fanStartupEvidenceV1']
  self.assertEqual((summary['reportedUnavailableRows'],summary['explicitUnsupportedRows'],summary['reportedSessionAclRefusalRows']),(7,4,2))
  self.assertEqual(control['recordCount'],0)
  self.assertFalse(report['physicalAcceptance'])
  self.assertNotIn('PRIVATE_SENTINEL',json.dumps(report))
  self.assertNotIn(reason,json.dumps(report,ensure_ascii=False))
 def test_nonscalar_route_isolated_from_later_fan_evidence(self):
  for route in ([],{},42):
   with self.subTest(route=route):
    rows=self.lines({'event':'api.response','details':{'path':route,'status':200}},
                    {'event':'api.response','details':{'path':'/api/enable','status':200}})
    r=audit_archive(self.pack({'YeManCC-export-manifest.txt':self.manifest(),'fan-api.log':rows}))
    self.assertEqual(r['diagnostics'],[{'code':'UNQUALIFIED_API_ROUTE','member':'fan-api.log','line':1}])
    self.assertEqual([x['line'] for x in r['nodes'][1]['observedSequence']],[2])
 def test_deep_json_row_isolated_from_later_lighting_evidence(self):
  depth=sys.getrecursionlimit()+5
  rows='{"details":'+('['*depth)+'0'+(']'*depth)+'}\n'+self.lines({'event':'gamepad-setLed'})
  self.assertLess(len(rows),MAX_LINE)
  r=audit_archive(self.pack({'YeManCC-export-manifest.txt':self.manifest(),'native-lifecycle.log':rows}))
  self.assertEqual(r['diagnostics'],[{'code':'PARTIAL_OR_INVALID_RECORD','member':'native-lifecycle.log','line':1}])
  self.assertEqual([x['line'] for x in r['nodes'][3]['observedSequence']],[2])
 def test_json_depth_bound_ignores_quoted_delimiters_and_flat_siblings(self):
  quoted=self.lines({'event':'gamepad-setLed','ignored':('text"{['+chr(92))*80})
  flat=self.lines({'event':'gamepad-setLed','ignored':[[] for _ in range(80)]})
  depth=MAX_JSON_DEPTH-1
  at_limit='{"event":"gamepad-setLed","ignored":'+('['*depth)+'0'+(']'*depth)+'}\n'
  r=audit_archive(self.pack({'YeManCC-export-manifest.txt':self.manifest(),'native-lifecycle.log':quoted+flat+at_limit}))
  self.assertEqual(r['diagnostics'],[])
  self.assertEqual([x['line'] for x in r['nodes'][3]['observedSequence']],[1,2,3])
 def test_nonrepresentable_cpu_value_cannot_be_known(self):
  rows='{"windowMs":1000,"procCpuMsPerSec":1e1000}\n{"windowMs":1e1000,"procCpuMsPerSec":10}\n'
  r=audit_archive(self.pack({'YeManCC-export-manifest.txt':self.manifest(),'input-host-cost.log':rows}))
  self.assertEqual([x['processCpuRateKnown'] for x in r['nodes'][4]['observedSequence']],[False,False])
 def test_dot_member_cannot_alias_a_root_evidence_file(self):
  p=self.pack({'YeManCC-export-manifest.txt':self.manifest(),'./native-lifecycle.log':self.lines({'event':'gamepad-setLed'})})
  with self.assertRaisesRegex(ValueError,'UNSAFE_MEMBER'):audit_archive(p)
 def test_absent_backend_is_field_gap_never_filled_from_host(self):
  p=self.pack({'YeManCC-export-manifest.txt':self.manifest(False),'native-lifecycle.log':self.lines({'event':'machine-identity','manufacturer':'GPD'})});r=audit_archive(p);self.assertEqual(r['versionTuple']['backendSha256OrUnknown'],'unknown');self.assertIn('backendSha256OrUnknown',r['nodes'][0]['difference']['missingOrUnproven']);self.assertEqual(r['nodes'][0]['classification'],'LOG_FIELD_GAP')
 def test_empty_archive_does_not_pass_any_unobserved_domain(self):
  r=audit_archive(self.pack({'YeManCC-export-manifest.txt':self.manifest()}));self.assertTrue(all(n['classification']=='NOT_OBSERVED' for n in r['nodes']))
 def test_200_supported_false_literal_and_envelope_remain_separate(self):
  p=self.pack({'YeManCC-export-manifest.txt':self.manifest(),'fan-api.log':self.lines({'event':'api.response','details':{'path':'/api/handshake','status':200,'receiptValid':True,'receipt':{'ok':True,'supported':False},'response':{'supported':False,'hardwareCapable':False}}})});r=audit_archive(p);e=r['nodes'][0]['observedSequence'][0];self.assertFalse(e['fields']['details.receipt']['supported']);self.assertFalse(e['fields']['details.response']['hardwareCapable'])
 def test_free_text_keys_and_payload_commands_are_omitted(self):
  secret='SECRET_NEVER_COPY';p=self.pack({'YeManCC-export-manifest.txt':self.manifest(),'settings.json':secret,'steam/logs/controller.txt':secret,'input-capture.jsonl':secret,'fan-api.log':self.lines({'event':'api.response','details':{'path':'/api/handshake','status':200,'request':{'leaseId':secret},'sessionToken':secret,'error':secret,'command':secret,'response':{'supported':False}}})});r=audit_archive(p);self.assertNotIn(secret,json.dumps(r));self.assertEqual(r['sourceBytesRead'],len(self.manifest().encode())+len(self.lines({'event':'api.response','details':{'path':'/api/handshake','status':200,'request':{'leaseId':secret},'sessionToken':secret,'error':secret,'command':secret,'response':{'supported':False}}}).encode()))
 def test_false_string_does_not_become_boolean(self):
  p=self.pack({'YeManCC-export-manifest.txt':self.manifest(),'fan-api.log':self.lines({'event':'api.response','details':{'path':'/api/handshake','response':{'supported':'false'}}})});r=audit_archive(p);self.assertFalse(any('supported' in v for n in r['nodes'] for e in n['observedSequence'] for v in e['fields'].values()))
 def test_owner_is_hashed_and_never_transferred_to_another_row(self):
  owner='private-owner-key';p=self.pack({'YeManCC-export-manifest.txt':self.manifest(),'yeman-fan-host-runtime.log':self.lines({'eventName':'hc.fan-dispatch.begin','hostInstanceId':owner},{'eventName':'hc.fan-dispatch.callback-returned'})});r=audit_archive(p);seq=r['nodes'][1]['observedSequence'];self.assertIn('ownerCorrelationSha256',seq[0]);self.assertNotIn('ownerCorrelationSha256',seq[1]);self.assertNotIn(owner,json.dumps(r))
 def test_shared_owner_requires_the_same_field_on_both_event_domains(self):
  token='fixture-private-token'
  def run(fan,lighting):
   archive=self.pack({'YeManCC-export-manifest.txt':self.manifest(),
     'fan-lifecycle.log':self.lines({'event':'hc.fan-dispatch.begin',**fan}),
     'native-lifecycle.log':self.lines({'event':'gamepad-setLed',**lighting})})
   report=audit_archive(archive);self.assertFalse(report['physicalAcceptance']);self.assertNotIn(token,json.dumps(report))
   return report['nodes'][3]
  for fan,light in (({'hostInstanceId':token},{}),({'hostInstanceId':token},{'hostInstanceId':'other'}),
                    ({'hostInstanceId':token},{'scopeId':token}),({'hostInstanceId':'  '},{'hostInstanceId':'  '})):
   with self.subTest(fan=fan,light=light):
    node=run(fan,light)
    self.assertIn('shared-device-owner-correlation',node['difference']['missingOrUnproven'])
    self.assertEqual(node['ownerFieldPairV1']['state'],'no-matching-field-observed')
  node=run({'hostInstanceId':token,'scopeId':'extra'},{'details':{'hostInstanceId':token}})
  self.assertNotIn('shared-device-owner-correlation',node['difference']['missingOrUnproven'])
  self.assertEqual(node['ownerFieldPairV1']['state'],'matching-field-value-observed')
  self.assertEqual(node['classification'],'PHYSICAL_OBSERVATION_REQUIRED')
 def test_share_join_budget_never_turns_a_missed_pair_into_absence(self):
  rows=[{'event':'gamepad-setLed','hostInstanceId':f'fixture-{i}'} for i in range(260)]
  archive=self.pack({'YeManCC-export-manifest.txt':self.manifest(),'native-lifecycle.log':self.lines(*rows),
      'fan-lifecycle.log':self.lines({'event':'hc.fan-dispatch.begin','hostInstanceId':'fixture-259'})})
  report=audit_archive(archive);node=report['nodes'][3];pair=node['ownerFieldPairV1']
  self.assertEqual(pair['state'],'not-observed-within-token-budget')
  self.assertTrue(pair['truncated'])
  self.assertEqual(pair['tokenLimitPerDomain'],256)
  self.assertIn('shared-device-owner-correlation',node['difference']['missingOrUnproven'])
  self.assertFalse(report['physicalAcceptance'])
 def test_backend_version_mismatch_is_not_product_defect(self):
  p=self.pack({'YeManCC-export-manifest.txt':self.manifest()});r=audit_archive(p,{'backendSha256OrUnknown':'e'*64});self.assertTrue(all(n['classification']=='VERSION_MISMATCH' for n in r['nodes']))
 def test_unsafe_zip_path_rejected_before_read(self):
  p=self.pack({'../fan-api.log':'{}'})
  with self.assertRaisesRegex(ValueError,'UNSAFE_MEMBER'):audit_archive(p)
 def test_last_member_row_limit_distinguishes_exact_eof_from_omitted_tail(self):
  manifest=self.manifest()
  line=self.lines({'event':'gamepad-setLed'})
  for overflow in (True,False):
   with self.subTest(overflow=overflow),patch('log_simulation_feedback.MAX_ROWS',2):
    log=line*(3 if overflow else 2)
    archive=self.pack({'YeManCC-export-manifest.txt':manifest,'native-lifecycle.log':log})
    report=audit_archive(archive);diagnostics=report['diagnostics']
    self.assertEqual(report['nodes'][3]['recordCount'],2)
    self.assertEqual(report['status'],'INCOMPLETE_EVIDENCE_COVERAGE' if overflow else 'EVIDENCE_COVERAGE_ONLY')
    self.assertEqual(diagnostics,[{'code':'TOTAL_ROW_LIMIT','member':'native-lifecycle.log','line':3}] if overflow else [])
    self.assertEqual(report['sourceBytesRead'],len(manifest.encode())+2*len(line.encode())+int(overflow))
    self.assertEqual(report['sourceBytesAdmitted'],len(manifest.encode())+len(log.encode()))
 def test_oversize_manifest_line_uses_bounded_reads_and_preserves_following_fields(self):
  manifest=('ignored='+'x'*(2*MAX_LINE)+'nativeSha256='+'b'*64+'\n'+self.manifest()).encode()
  archive=self.pack({'YeManCC-export-manifest.txt':manifest})
  read_line=zipfile.ZipExtFile.readline
  def bounded(stream,size=-1):
   self.assertTrue(0<size<=MAX_LINE+1,'manifest must not materialize an unbounded line')
   return read_line(stream,size)
  with patch.object(zipfile.ZipExtFile,'readline',bounded):report=audit_archive(archive)
  self.assertEqual(report['versionTuple']['appVersionOrHash'],'a'*64)
  self.assertEqual(report['diagnostics'],[{'code':'MANIFEST_LINE_LIMIT','member':'YeManCC-export-manifest.txt'}])
  self.assertEqual(report['sourceBytesRead'],len(manifest))
 def test_oversize_row_is_reported_not_silently_complete(self):
  p=self.pack({'fan-api.log':'x'*(MAX_LINE+1)});r=audit_archive(p);self.assertIn('LINE_SIZE_LIMIT',[d['code'] for d in r['diagnostics']]);self.assertEqual(r['status'],'INCOMPLETE_EVIDENCE_COVERAGE')
 def test_first_frame_after_first32_rows_does_not_become_missing(self):
  rows=[{'event':'fan-host-resume-observe','generation':2} for _ in range(40)]+[{'event':'wake-input-chain-first-frame','powerGeneration':2}];p=self.pack({'YeManCC-export-manifest.txt':self.manifest(),'native-lifecycle.log':self.lines(*rows)});r=audit_archive(p);n=r['nodes'][2];self.assertEqual(n['recordCount'],41);self.assertEqual(len(n['observedSequence']),32);self.assertNotIn('retained-first-effective-input-after-wake',n['difference']['missingOrUnproven'])
 def test_host_payload_is_not_runtime_manifest(self):
  manifest=self.manifest().replace('runtimeManifestSha256=','hostPayloadManifestSha256=');r=audit_archive(self.pack({'YeManCC-export-manifest.txt':manifest}));self.assertEqual(r['versionTuple']['runtimeManifestSha256OrUnknown'],'unknown');self.assertEqual(r['exportHostPayloadManifestSha256'],'d'*64)
 def test_machine_identities_from_different_writers_are_not_merged(self):
  p=self.pack({'YeManCC-export-manifest.txt':self.manifest()+'processId=7\n','native-lifecycle.log':self.lines({'event':'machine-identity','pid':6,'manufacturer':'GPD','product':'old'},{'event':'machine-identity','pid':7,'manufacturer':'ASUS','product':'new'})});r=audit_archive(p);self.assertEqual(len(r['modelEvidence']),2);self.assertFalse(r['modelEvidence'][0]['matchesExportNativePid']);self.assertTrue(r['modelEvidence'][1]['matchesExportNativePid']);self.assertEqual(r['modelEvidence'][0]['values']['product'],'old');self.assertFalse(r['modelEvidence'][1]['processBirthBindingProven'])
 def test_action_logs_are_prioritized_before_dense_samples(self):
  p=self.pack({'YeManCC-export-manifest.txt':self.manifest(),'gyro-motion.log':'{}\n'*50001,'yeman-fan-host-runtime.log':self.lines({'eventName':'hc.fan-dispatch.begin','processId':77,'hostInstanceId':'opaque-owner','details':{'provider':'HC'}})});r=audit_archive(p);n=r['nodes'][1];self.assertEqual(n['recordCount'],1);self.assertEqual(n['observedSequence'][0]['writerProcessId'],77);self.assertEqual(n['observedSequence'][0]['fields']['details']['provider'],'HC');self.assertIn('TOTAL_ROW_LIMIT',[d['code'] for d in r['diagnostics']])
 def test_host_cpu_row_keeps_single_process_scope_and_unknown_writer(self):
  p=self.pack({'YeManCC-export-manifest.txt':self.manifest(),'input-host-cost.log':self.lines({'t':1792116398464,'windowMs':1000,'procCpuMsPerSec':125,'usbipTransport':None})});r=audit_archive(p);e=r['nodes'][4]['observedSequence'][0];self.assertEqual(e['fields']['record']['procCpuMsPerSec'],125);self.assertEqual(e['cpuScope'],'one-InputHost-process-only;not-logger-or-whole-product');self.assertNotIn('writerProcessId',e);self.assertIn('schema-derived',e['eventProvenance']);self.assertEqual(r['nodes'][4]['classification'],'LOG_FIELD_GAP')
 def test_cost_counter_null_does_not_become_zero(self):
  p=self.pack({'YeManCC-export-manifest.txt':self.manifest(),'input-host-cost.log':self.lines({'t':1792116398464,'windowMs':1000,'procCpuMsPerSec':None,'writerPid':77})});e=audit_archive(p)['nodes'][4]['observedSequence'][0];self.assertFalse(e['processCpuRateKnown']);self.assertNotIn('procCpuMsPerSec',e['fields']['record']);self.assertEqual(e['writerProcessId'],77)
 def test_placeholder_owner_does_not_create_proven_correlation(self):
  p=self.pack({'YeManCC-export-manifest.txt':self.manifest(),'yeman-fan-host-runtime.log':self.lines({'eventName':'hc.fan-dispatch.begin','hostInstanceId':'not-observed','details':{'ScopeId':'unknown'}})});n=audit_archive(p)['nodes'][1];self.assertNotIn('ownerCorrelationSha256',n['observedSequence'][0]);self.assertIn('control-owner-correlation',n['difference']['missingOrUnproven'])
 def test_handshake_and_polling_are_not_control_lifecycle(self):
  p=self.pack({'YeManCC-export-manifest.txt':self.manifest(),'fan-api.log':self.lines({'event':'api.response','details':{'path':'/api/handshake','response':{'supported':False}}},{'event':'api.response','details':{'path':'/api/state','response':{'state':'Ready'}}})});r=audit_archive(p);self.assertEqual(r['nodes'][0]['recordCount'],1);self.assertEqual(r['nodes'][1]['classification'],'NOT_OBSERVED')
 def test_members_are_read_from_the_same_handle_as_the_hash(self):
  genuine=self.pack({'YeManCC-export-manifest.txt':self.manifest(),'native-lifecycle.log':self.lines({'event':'gamepad-setLed'})})
  other=self.root/'replacement.zip'
  with zipfile.ZipFile(other,'w') as z:
   z.writestr('YeManCC-export-manifest.txt',self.manifest())
   z.writestr('native-lifecycle.log',self.lines({'event':'gamepad-controller-wake'}))
  constructor=zipfile.ZipFile
  def swapped(file,*args,**kwargs):
   return constructor(other if isinstance(file,Path) else file,*args,**kwargs)
  with patch.object(zipfile,'ZipFile',side_effect=swapped):r=audit_archive(genuine)
  self.assertTrue(r['archiveStable'])
  self.assertEqual(r['logArchiveSha256'],hashlib.sha256(genuine.read_bytes()).hexdigest())
  self.assertEqual(r['nodes'][3]['recordCount'],1)
  self.assertEqual(r['nodes'][4]['recordCount'],0)
 def test_archive_digest_caps_growth_to_one_lookahead_byte(self):
  digest=io.BytesIO(b'x'*9);growing=io.BytesIO(b'x'*4096)
  with patch('log_simulation_feedback.MAX_ARCHIVE',9):
   self.assertEqual(bounded_archive_digest(digest),(hashlib.sha256(b'x'*9).hexdigest(),9))
   with self.assertRaisesRegex(ValueError,'ARCHIVE_SIZE_LIMIT'):bounded_archive_digest(growing)
  self.assertEqual(growing.tell(),10)
 def test_unchanged_mtime_in_place_mutation_never_publishes_a_report(self):
  p=self.pack({'YeManCC-export-manifest.txt':self.manifest(),'native-lifecycle.log':self.lines({'event':'gamepad-setLed'})})
  before=p.stat();output=self.root/'feedback.json'
  class ChangedAfterRead(zipfile.ZipFile):
   def __exit__(self,*args):
    super().__exit__(*args)
    with p.open('r+b') as stream:
     stream.seek(-1,os.SEEK_END);original=stream.read(1)
     stream.seek(-1,os.SEEK_END);stream.write(bytes([original[0]^1]))
    os.utime(p,ns=(before.st_atime_ns,before.st_mtime_ns))
  with patch.object(zipfile,'ZipFile',ChangedAfterRead), redirect_stdout(io.StringIO()) as out, redirect_stderr(io.StringIO()) as err:
   with self.assertRaises(SystemExit) as stopped:main(['--zip',str(p),'--output',str(output)])
  self.assertEqual(stopped.exception.code,2)
  self.assertIn('ARCHIVE_CHANGED_DURING_INSPECTION',err.getvalue())
  self.assertEqual(out.getvalue(),'');self.assertFalse(output.exists())
  self.assertEqual((p.stat().st_size,p.stat().st_mtime_ns),(before.st_size,before.st_mtime_ns))
 def test_existing_bytes_and_unqualified_time_preserved(self):
  p=self.pack({'YeManCC-export-manifest.txt':self.manifest(),'native-lifecycle.log':self.lines({'event':'gamepad-controller-wake','time':'2026-10-19T11:02:03.004'})});before=p.read_bytes();r=audit_archive(p);self.assertEqual(p.read_bytes(),before);self.assertEqual(r['logArchiveSha256'],hashlib.sha256(before).hexdigest());self.assertEqual(r['nodes'][4]['timeRangeWithTimezone']['perMember']['native-lifecycle.log']['first'],'2026-10-19T11:02:03.004')
if __name__=='__main__':unittest.main()
