import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {withCostOutput} from './fixtures/inputhost_cost_output.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args=process.argv.slice(2);
const modes=['--thread-identity','--record-budget'];
const selected=modes.includes(args.at(-1))?args.pop():undefined;
if(args.length>1||args[0]?.startsWith('--'))throw Error('Invalid cost fixture arguments');
await withCostOutput(repo,args[0],async(out,retained,run)=>{
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
const sources = [
  ['InputHost/MsiCostWindowDiagnostics.cs', 'MsiCostWindowDiagnostics.cs'],
  ['InputHost/MsiCostWindowDispatcher.cs', 'MsiCostWindowDispatcher.cs'],
  ['InputHost/HostCpuCostWindow.cs', 'HostCpuCostWindow.cs'],
  ['InputHost/HostCostLog.cs', 'HostCostLog.cs'],
  ['InputHost/HostCostArchive.cs', 'HostCostArchive.cs'],
  ['tools/inputhost_msi_cost_continuity_selftest.cs', 'Fixture.cs'],
];
const manifest = sources.map(([relative, name]) => {
  const source = path.join(repo, relative), bytes = fs.readFileSync(source);
  fs.writeFileSync(path.join(out, name), bytes);
  return { source, name, sha256: sha(bytes) };
});
fs.writeFileSync(path.join(out, 'NuGet.Config'), '<configuration><packageSources><clear /></packageSources></configuration>\n');
fs.writeFileSync(path.join(out, 'Fixture.csproj'), `<Project Sdk="Microsoft.NET.Sdk">
<PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net10.0-windows</TargetFramework><ImplicitUsings>enable</ImplicitUsings><Nullable>enable</Nullable><TreatWarningsAsErrors>true</TreatWarningsAsErrors><NuGetAudit>false</NuGetAudit><UseSharedCompilation>false</UseSharedCompilation>${selected === '--record-budget' ? '<DefineConstants>YMCC_COST_THREAD_IDENTITY;YMCC_COST_THREAD_IDENTITY_BUDGET</DefineConstants>' : ''}</PropertyGroup>
</Project>\n`);
const results = [];
for (const profile of ['Release', 'Debug']) {
  run(['build', 'Fixture.csproj', '-c', profile, '--nologo', ...(selected === '--thread-identity' ? ['-p:DefineConstants=YMCC_COST_THREAD_IDENTITY'] : [])], profile + '-build.log');
  const resultPath = path.join(out, profile + '-result.json');
  run([path.join(out, 'bin', profile, 'net10.0-windows/Fixture.dll'), ...(selected ? [selected] : []), resultPath], profile + '-run.log');
  const result = JSON.parse(fs.readFileSync(resultPath, 'utf8'));
  if (!result.pass || result.failures) throw Error('Failed profile: ' + profile);
  results.push({ profile, ...result });
  console.log(`${profile}: ${result.groups} groups, ${result.checks} checks, ${result.failures} failures`);
}
for (const item of manifest) if (sha(fs.readFileSync(item.source)) !== item.sha256) throw Error('Source changed: ' + item.source);
fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify({ pass: true, results,
  sources: manifest, sourceStableDuringRun: true, runtimeSamplerCalls: results.reduce((n, r) => n + (r.productionRuntimeSamplerCalls ?? 0), 0), deviceCalls: 0,
  selected: selected ?? 'default', actualNativeOwnedThreadQuery: selected === '--thread-identity',
  scope: selected === '--record-budget' ? 'Original cost-record budget case with fake SDK scalars; no native thread queries or SDK/device execution.' : selected ? 'Original selected fixture: bounded metadata projection and one owned native thread; no product Host, SDK or devices.' : 'Actual diagnostic and dispatcher with injected clock/counters, flag, SDK observation and log sink; no product Host or device execution.' }, null, 2) + '\n');
if(retained)console.log(out);
});
