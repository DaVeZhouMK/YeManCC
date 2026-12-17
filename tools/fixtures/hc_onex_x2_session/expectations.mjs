// Independent expected values: task contract + hash-pinned HC protocol oracle.
// This module never reads candidate headers, snapshots, or executable output.
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { deriveOracle, cppOracle, sha } from '../hc_onex_x2_protocol/oracle.mjs';
import {spawnSync} from 'node:child_process';
// Inspect the pinned library as metadata only. No device object is constructed.
function checkFramingLibrary(workspace,library) {
 const reader=path.join(workspace,'Environment/Toolchains/microsoft.net.illink.tasks/10.0.11/tools/net/Mono.Cecil.dll');
 const toolHash=sha(fs.readFileSync(reader));
 if(toolHash!=='6346621d998fe428b4b97bb365e5090537be5074861d726cead5767d3b2a7cf2')throw Error('Unexpected metadata reader');
 const inspect=String.raw`
 $ErrorActionPreference='Stop'
 [void][Reflection.Assembly]::LoadFrom($env:YMCC_CECIL)
 $assembly=[Mono.Cecil.AssemblyDefinition]::ReadAssembly($env:YMCC_FRAMING_DLL)
 try{
   $type=$assembly.MainModule.GetType('HidLibrary.HidReport')
   $ctor=@($type.Methods|Where-Object FullName -eq 'System.Void HidLibrary.HidReport::.ctor(System.Int32,HidLibrary.HidDeviceData)')
   if($ctor.Count -ne 1){throw 'Missing HidReport constructor'}
   $ctor[0].Body.Instructions|ForEach-Object {$_.ToString()}
 }finally{$assembly.Dispose()}
 `;
 const result=spawnSync(path.join(workspace,'Environment/Toolchains/PowerShell/7.4.6/pwsh.exe'),['-NoProfile','-NonInteractive','-Command',inspect],{
  encoding:'utf8',timeout:15000,windowsHide:true,maxBuffer:65536,
  env:{...process.env,YMCC_CECIL:reader,YMCC_FRAMING_DLL:library,PSModuleAnalysisCachePath:'NUL',POWERSHELL_TELEMETRY_OPTOUT:'1'}
 });
 if(result.error||result.status!==0)throw Error('HidReport metadata verification failed: '+(result.error?.message??result.stderr.slice(0,240)));
 const instructions=result.stdout.trim().split(/\r?\n/).map(line=>line.replace(/^IL_[0-9a-f]+: /,'')).join('\n');
 for(const block of [
   'ldflda System.Byte[] HidLibrary.HidReport::_data\nldarg.1\nldc.i4.1\nsub\ncall System.Void System.Array::Resize<System.Byte>(!!0[]&,System.Int32)',
   'callvirt System.Byte[] HidLibrary.HidDeviceData::get_Data()\nldc.i4.0\nldelem.u1\nstfld System.Byte HidLibrary.HidReport::_reportId',
   'callvirt System.Byte[] HidLibrary.HidDeviceData::get_Data()\nldc.i4.1\nldarg.0\nldfld System.Byte[] HidLibrary.HidReport::_data\nldc.i4.0\nldloc.0\ncall System.Void System.Array::Copy(System.Array,System.Int32,System.Array,System.Int32,System.Int32)'
 ])if(!instructions.includes(block))throw Error('HidReport framing sequence changed');
 return {path:reader,sha256:toolHash};
}
export function expectations(workspace, protocolFixtures,{verifyArchive=false}={}) {
  const protocol = deriveOracle(workspace, protocolFixtures);
  const fixtures = path.dirname(fileURLToPath(import.meta.url));
  const pins = JSON.parse(fs.readFileSync(path.join(fixtures, 'framing-pins.json')));
  const audit = path.join(workspace, 'Build/Validation/HC-ModelCapabilities-20261017/OneXRuntime/FramingAudit');
  if (pins.commit !== protocol.commit) throw Error('Framing and protocol use different HC versions');
  const provenance = [];
  const library=path.resolve(fixtures,'../../../deps/hc-runtime-upstream/HC-CANDIDATE-0.32.4.0-06c0b954-20260902/HidLibrary.dll');
  for (const pin of [pins.dll, ...(verifyArchive?pins.text:[])]) {
    const file = pin===pins.dll&&!verifyArchive?library:path.join(audit, pin.path), bytes = fs.readFileSync(file);
    if (sha(bytes) !== pin.sha256) throw Error(`Framing source pin mismatch: ${pin.path}`);
    if (pin.gitBlob && (bytes.length !== pin.bytes ||
        sha(Buffer.concat([Buffer.from(`blob ${bytes.length}\0`), bytes]), 'sha1') !== pin.gitBlob))
      throw Error('Exact HC HidLibrary DLL blob mismatch');
    provenance.push({path: file, sha256: pin.sha256});
  }
  if(!verifyArchive)provenance.push(checkFramingLibrary(workspace,library));
  else {
  const code = fs.readFileSync(path.join(audit, pins.text[0].path), 'utf8');
  if (!/Array\.Resize\(ref _data, reportSize - 1\)/.test(code) ||
      !/_reportId = deviceData\.Data\[0\]/.test(code) ||
      !/Array\.Copy\(deviceData\.Data, 1, _data, 0, length\)/.test(code))
    throw Error('Pinned HidReport normalization contract missing');
  }
  return {
    framing: { source: 'a250 exact HidLibrary 3.2.49, static evidence only', verification:verifyArchive?'archived-text':'pinned-constructor-il', provenance,
      stripBytes: 1, reportIdRestrictedToZero: false, raw64Logical: 63, raw65Logical: 64 },
    schemaVersion: 1,
    authority: 'Session safety/timing requirements supplied by user; wire pages/roles from fixed HC source',
    policy: {
      insertionDelayMs: 4000, pageGapMs: 50, writeTimeoutMs: 250,
      retainedNoticeMs: 1000, bindRetryMs: 2000, statusDelayMs: 200,
      reinitIntervalMs: 2000, maxReinitializations: 4, eventCapacity: 128,
      maxInputBytes: 512,
    },
    applicationContract: {
      rearObserved: 'Redundant decoded rear UP emits RearObserved with vendor ID/current generation/context; redundant DOWN emits no event',
      discardPreparedWrite: 'Only matching Live/current prepared ticket; only writePending may change; no advance or read cancellation',
      transportBoundary: 'Session exposes no submitted marker; transport must never call discardPreparedWrite after kernel submission',
    },
    // Named tags are an API contract, not obtained by querying the candidate.
    roles: { None: 0, Turbo: 1, Keyboard: 2, Home: 3, L4: 4, R4: 5, GKey: 6 },
    protocol,
  };
}
export function generatedHeader(expected) {
  return cppOracle(expected.protocol) + '\nnamespace policy {\n' +
    Object.entries(expected.policy).map(([key, value]) =>
      `inline constexpr std::uint64_t ${key} = ${value};`).join('\n') + '\n}\n';
}