#!/usr/bin/env node
// Current-source diagnostic fixture: all external boundaries are value/throw fakes.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
import {withCostOutput} from './fixtures/inputhost_cost_output.mjs';
import {resolveHwinfoInput,resolveHwinfoOutput} from './fixtures/hwinfo_fixture_output.mjs';
const argv = process.argv.slice(2);
if (argv[0] === '--cost-retention') {
    await runCostRetention();
} else if (argv[0] === '--flag-reader-storm') {
    await runFlagReaderStorm();
} else {
if (argv.length !== 0 && (argv.length !== 2 || argv[0] !== '--out')) throw Error('Usage: --out evidence-root');
if(argv.length&&(!argv[1]||argv[1].startsWith('--')))throw Error('Expected a fresh Sim directory');
await withCostOutput(repo,argv[1],async(out,retained,run)=>{
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const programPath = path.join(repo, 'InputHost/Program.cs');
const programBytes = fs.readFileSync(programPath);
const source = programBytes.toString('utf8');
function extract(start, end) {
    const a=source.indexOf(start), b=source.indexOf(end,a);
    if (a < 0 || b <= a || source.indexOf(start,a+start.length) >= 0) throw Error('Non-unique source anchors '+start);
    return source.slice(a,b).trimEnd();
}
const methods = [
    extract('        private void MaybeEmitCostWindow()', '        // Only bounded in-memory copies happen here.'),
    extract('        private void ResetCostWindow()', '        private bool TrySubmitNeutral('),
    extract('        private string RoleOfCostThread(int osTid)', '        private long _costWindowStartTicks')
];
const transformations = [
    ['System.Diagnostics.ProcessThread','FakeThread'],
    ['System.Diagnostics.Process.GetCurrentProcess()','FakeProcessFactory.GetCurrentProcess()'],
    ['Environment.TickCount64','FakeClock.Tick']
];
const joined = methods.join('\n');
let transformed = joined;
const seams = transformations.map(([before,after]) => {
    const count=transformed.split(before).length-1;
    if (!count) throw Error('Missing seam '+before);
    transformed=transformed.split(before).join(after);
    return { before, after, count };
});
const fixturePath=path.join(repo,'tools/inputhost_cpu_cost_window_selftest.cs');
const fixtureBytes=fs.readFileSync(fixturePath);
const fixture=fixtureBytes.toString('utf8');
const marker='    // ACTUAL_METHODS_INSERTED_BY_RUNNER';
if (fixture.split(marker).length !== 2) throw Error('Fixture insertion marker');
const expanded=fixture.replace(marker, transformed);
const helperPath=path.join(repo,'InputHost/HostCpuCostWindow.cs');
const helper=fs.readFileSync(helperPath);
fs.writeFileSync(path.join(out,'Fixture.cs'),expanded);
fs.writeFileSync(path.join(out,'HostCpuCostWindow.cs'),helper);
fs.writeFileSync(path.join(out,'actual-diagnostic-methods.txt'),joined);
fs.writeFileSync(path.join(out,'CpuCostWindowSelftest.csproj'),`<Project Sdk="Microsoft.NET.Sdk">
<PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net10.0</TargetFramework><ImplicitUsings>enable</ImplicitUsings><Nullable>enable</Nullable><EnableDefaultCompileItems>false</EnableDefaultCompileItems><NuGetAudit>false</NuGetAudit><RuntimeFrameworkVersion>10.0.11</RuntimeFrameworkVersion><RollForward>Disable</RollForward><NoWarn>CS0414;CS0649</NoWarn></PropertyGroup>
<ItemGroup><Compile Include="Fixture.cs"/><Compile Include="HostCpuCostWindow.cs"/></ItemGroup>
</Project>\n`);
const empty=path.join(out,'empty-nuget-source');fs.mkdirSync(empty);
run(['restore','CpuCostWindowSelftest.csproj','--source',empty,'-p:NuGetAudit=false'],'restore.log');
const profiles=[];
for(const profile of ['Release','Debug']){
    run(['build','CpuCostWindowSelftest.csproj','--no-restore','-c',profile,'--nologo'],'build-'+profile+'.log');
    const resultFile=path.join(out,profile.toLowerCase()+'-result.json');
    run([path.join(out,'bin',profile,'net10.0','CpuCostWindowSelftest.dll'),resultFile],'run-'+profile+'.log');
    const result=JSON.parse(fs.readFileSync(resultFile,'utf8'));
    if(result.pass!==true||result.groups!==9||result.names?.length!==9||new Set(result.names).size!==9||
       !Number.isSafeInteger(result.checks)||result.checks<=0||result.actualMethodSource!==true||result.controllerWrites!==false)
        throw Error('Incomplete cost-window result: '+profile);
    profiles.push({profile,...result});
    console.log(profile+': '+result.groups+' groups, '+result.checks+' assertion executions');
}
const manifest={sourceProgramSha256:sha(programBytes),actualMethodsSha256:sha(joined),helperSha256:sha(helper),fixtureTemplateSha256:sha(fixtureBytes),expandedFixtureSha256:sha(expanded),runnerSha256:sha(fs.readFileSync(fileURLToPath(import.meta.url))),seams,externalBoundaries:'Fake process/thread cumulative values, monotonic clock, flag, output sink, retention snapshot, motor observation and signal reset; no live program, OS counter reads, SDK or device calls',helperProductionBytesCopiedExactly:true,sourceStableDuringRun:sha(fs.readFileSync(programPath))===sha(programBytes)&&sha(fs.readFileSync(helperPath))===sha(helper)&&sha(fs.readFileSync(fixturePath))===sha(fixtureBytes)};
if(!manifest.sourceStableDuringRun)throw Error('Source drift');
fs.writeFileSync(path.join(out,'source-manifest.json'),JSON.stringify(manifest,null,2)+'\n');
const result={pass:true,runDirectory:out,manifest,profiles};
if(retained){
    fs.writeFileSync(path.join(out,'final-result.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});
    console.log(out);
}
});
}

// Explicit selection of the existing file reader; default cost-window tests above are unchanged.
import {bootFixtureOutputFile} from './boot_modes_fixture/harness.mjs';
function runFlagReaderStorm() {
    const args=argv.slice(1);
    const msi=args[0]==='--msi-reader';
    if(msi)args.shift();
    const reader=msi?'InputHost/MsiCostWindowDiagnostics.cs:ReadFlag':'InputHost/Program.cs:CostLoggingRequestedByFlag';
    const root=args[0]==='--out'&&args[1]&&path.isAbsolute(args[1])?resolveHwinfoOutput(args.splice(0,2)[1]):null;
    if(args.length&&(args.length!==2||args[0]!=='--case'||!/^[a-z0-9-]+$/.test(args[1])))
        throw Error('Usage: --flag-reader-storm [--msi-reader] [--out absolute-owned-Sim-root] [--case name]');
    const chosen=args[1]??null;
    const marker={consumer:'tools/inputhost_cpu_cost_window_selftest.mjs',member:'input-host-cost-enabled.flag'};
    const readRecord=(file,cap)=>{
        if(fs.statSync(file).size>cap)throw Error('Oversize flag reader metadata');
        return JSON.parse(fs.readFileSync(file,'utf8'));
    };
    const owner=root?readRecord(bootFixtureOutputFile(root,'OWNED.json'),16384):marker;
    if(owner.consumer!==marker.consumer||owner.member!==marker.member)throw Error('Owned marker mismatch');
    const budgetFile=root&&bootFixtureOutputFile(root,'BUDGET.json');
    const budget=budgetFile&&fs.existsSync(budgetFile)?readRecord(budgetFile,1024*1024):{limitMs:60000,spentMs:0,records:[]};
    if(!Number.isFinite(budget.limitMs)||budget.limitMs>60000||!Number.isFinite(budget.spentMs)||
       budget.spentMs<0||budget.spentMs>=budget.limitMs||!Array.isArray(budget.records))
        throw Error('Invalid or exhausted flag reader budget');
    if(root&&fs.existsSync(bootFixtureOutputFile(root,'final-result.json')))throw Error('Prior flag reader evidence exists');
    return withCostOutput(repo,root?path.join(root,'flag-reader'):undefined,async(out,retained,_run,{dotnet,env})=>{
    const budgetPath=budgetFile||path.join(out,'BUDGET.json');
    fs.writeFileSync(path.join(out,'OWNED.json'),JSON.stringify(owner)+'\n',{flag:'wx'});
    const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
    const pin = file => { const bytes = fs.readFileSync(file); return { path: file, bytes: bytes.length, sha256: sha(bytes) }; };
    const programPath = path.join(repo,reader.split(':')[0]);
    const fixturePath = path.join(repo, 'tools/inputhost_cpu_cost_window_selftest.cs');
    const runnerPath = fileURLToPath(import.meta.url);
    const programBytes = fs.readFileSync(programPath), fixtureBytes = fs.readFileSync(fixturePath);
    const sharedPath = path.join(repo, 'InputHost/MsiCostWindowDiagnostics.cs');
    const sharedBytes = msi ? programBytes : fs.readFileSync(sharedPath);
    const sharedSignature = '    internal static bool ReadFlag(string stateDir)';
    const begin = Buffer.from(msi?sharedSignature:'        private static bool CostLoggingRequestedByFlag()');
    const finish = Buffer.from(msi?'    [DllImport(': '        internal bool CostEnabledForRead');
    const a = programBytes.indexOf(begin), b = programBytes.indexOf(finish, a);
    if (a < 0 || b <= a || programBytes.indexOf(begin, a + 1) >= 0) throw Error('Non-unique actual reader span');
    const actual = programBytes.subarray(a, b);
    const sectionBegin = Buffer.from('// FLAG_READER_FIXTURE_BEGIN');
    const sectionEnd = Buffer.from('// FLAG_READER_FIXTURE_END');
    const sa = fixtureBytes.indexOf(sectionBegin), sb = fixtureBytes.indexOf(sectionEnd, sa);
    if (sa < 0 || sb <= sa || fixtureBytes.indexOf(sectionBegin, sa + 1) >= 0) throw Error('Fixture section anchors');
    let selectedFixture = fixtureBytes.subarray(sa + sectionBegin.length, sb);
    if(msi){
        const wrapper=selectedFixture.toString('utf8');
        if(wrapper.split('=> CostLoggingRequestedByFlag();').length!==2)throw Error('Missing flag wrapper');
        selectedFixture=Buffer.from(wrapper.replace('=> CostLoggingRequestedByFlag();','=> ReadFlag(CostStateDir);')
            .replace('InputHost/Program.cs:CostLoggingRequestedByFlag',reader));
    }
    const marker = Buffer.from('    // ACTUAL_FLAG_READER_INSERTED_BY_RUNNER');
    const mi = selectedFixture.indexOf(marker);
    if (mi < 0 || selectedFixture.indexOf(marker, mi + 1) >= 0) throw Error('Fixture reader insertion marker');
    const startShared = sharedBytes.indexOf(sharedSignature);
    const endShared = sharedBytes.indexOf('    [DllImport(', startShared);
    if(startShared<0 || endShared<=startShared || sharedBytes.lastIndexOf(sharedSignature)!==startShared)
        throw Error('Non-unique shared flag reader');
    const shared=sharedBytes.subarray(startShared,endShared);
    const expanded = Buffer.concat([selectedFixture.subarray(0, mi), actual, selectedFixture.subarray(mi + marker.length),
        ...(msi?[]:[Buffer.from('\ninternal static class MsiCostWindowDiagnostics\n{\n'),shared,Buffer.from('\n}\n')])]);
    if(!expanded.includes(shared))throw Error('Shared flag reader missing');
    if (!expanded.includes(actual)) throw Error('Verbatim extraction failed');
    const sourceFile = path.join(out, 'FlagReaderFixture.cs');
    fs.writeFileSync(sourceFile, expanded);
    fs.writeFileSync(path.join(out, 'actual-reader.txt'), actual);
    const project = path.join(out, 'FlagReaderSelection.csproj');
    fs.writeFileSync(project, `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net10.0</TargetFramework><ImplicitUsings>disable</ImplicitUsings><Nullable>enable</Nullable><EnableDefaultCompileItems>false</EnableDefaultCompileItems><NuGetAudit>false</NuGetAudit><RuntimeFrameworkVersion>10.0.11</RuntimeFrameworkVersion><RollForward>Disable</RollForward><UseSharedCompilation>false</UseSharedCompilation><StartupObject>InputHostFlagReaderStorm</StartupObject></PropertyGroup><ItemGroup><Compile Include="FlagReaderFixture.cs" /></ItemGroup></Project>\n`);
    const sources = [programPath,fixturePath,runnerPath,...(msi?[]:[sharedPath])];
    const originalInputs = sources.map(pin);
    if((msi?originalInputs[0]:originalInputs[3]).sha256!==sha(sharedBytes))throw Error('Flag input changed');
    if(originalInputs[0].sha256!==sha(programBytes)||originalInputs[1].sha256!==sha(fixtureBytes))throw Error('Reader source changed during extraction');
    const empty = path.join(out, 'empty-nuget-source'); fs.mkdirSync(empty);
    const records = [];
    function run(label, args) {
        const remaining = budget.limitMs - budget.spentMs;
        if (remaining <= 0) throw Error('Selected cumulative budget exhausted');
        const start = new Date().toISOString(), stamp = performance.now();
        const result = spawnSync(dotnet, args, { cwd: out, encoding: 'utf8', timeout: Math.max(1, Math.floor(remaining)), maxBuffer: 5 * 1024 * 1024,
            env });
        const elapsedMs = Math.round((performance.now() - stamp) * 1000) / 1000;
        const stdout = path.join(out, label + '.stdout.txt'), stderr = path.join(out, label + '.stderr.txt');
        fs.writeFileSync(stdout, result.stdout || ''); fs.writeFileSync(stderr, result.stderr || '');
        const record = { label, pid: result.pid, command: [dotnet, ...args], cwd: out, startedUtc: start, endedUtc: new Date().toISOString(), elapsedMs,
            exitCode: result.status, signal: result.signal, error: result.error ? String(result.error) : null,
            naturalTerminal: !result.error && result.signal === null, stdout: pin(stdout), stderr: pin(stderr) };
        budget.spentMs += elapsedMs; budget.records.push(record); records.push(record);
        fs.writeFileSync(bootFixtureOutputFile(root||out,'BUDGET.json'), JSON.stringify(budget, null, 2) + '\n');
        fs.writeFileSync(path.join(out, label + '-PROCESS.json'), JSON.stringify(record, null, 2) + '\n');
        return result;
    }
    const restore = run('RESTORE', ['restore', project, '--source', empty, '-p:NuGetAudit=false', '--disable-build-servers']);
    let build = null, execute = null;
    if (restore.status === 0 && !restore.error) {
        build = run('BUILD', ['build', project, '--no-restore', '-c', 'Release', '--nologo', '--disable-build-servers', ...(retained?['-v:normal','-bl:'+path.join(out,'build.binlog')]:['-v:quiet'])]);
        if (build.status === 0 && !build.error) execute = run('RUN', [path.join(out, 'bin/Release/net10.0/FlagReaderSelection.dll'), out, ...(chosen ? [chosen] : [])]);
    }
    const resultFile = path.join(out, 'RESULT.json');
    const result = fs.existsSync(resultFile) ? JSON.parse(fs.readFileSync(resultFile, 'utf8')) : null;
    const currentInputs = sources.map(pin);
    const sourceDrift = originalInputs.filter((entry, index) => entry.sha256 !== currentInputs[index].sha256);
    const generated = [sourceFile, project, path.join(out, 'obj/project.assets.json')];
    if (fs.existsSync(path.join(out, 'obj/Release/net10.0'))) {
        for (const name of fs.readdirSync(path.join(out, 'obj/Release/net10.0')))
            if (name.endsWith('.cs')) generated.push(path.join(out, 'obj/Release/net10.0', name));
    }
    const manifest = { status: result ? 'EXECUTED_CURRENT_READER' : 'PREPARATION_FAILED', program: originalInputs[0], runner: originalInputs[2], fixture: originalInputs[1],
        actualReader: { startByte: a, endByte: b, bytes: actual.length, sha256: sha(actual), verbatim: expanded.includes(actual) },
        sharedReader: { source: msi?originalInputs[0]:originalInputs[3], startByte:startShared, endByte:endShared,
            sha256:sha(shared), verbatim:expanded.includes(shared) },
        actualReaderFile: pin(path.join(out, 'actual-reader.txt')), expandedFixture: pin(sourceFile), generatedInputs: generated.filter(fs.existsSync).map(pin),
        productCompiledAsWhole: false, hostProfileOrSdkConstructed: false, sourceDrift, tools: [pin(dotnet)], compiledProfile: 'Release only',
        selected: chosen || 'flag-reader-only', defaultCostLifecycleOrWriterGroupsRun: false,
        budget: { limitMs: budget.limitMs, spentMs: budget.spentMs, mutableLedger: budgetPath } };
    fs.writeFileSync(path.join(out, 'SOURCE-MANIFEST.json'), JSON.stringify(manifest, null, 2) + '\n');
    fs.writeFileSync(path.join(out, 'BUDGET-SNAPSHOT.json'), fs.readFileSync(budgetPath));
    const summary = { reader, status: result?.status || 'PREPARATION_FAILED', out, result: result ? pin(resultFile) : null,
        manifest: pin(path.join(out, 'SOURCE-MANIFEST.json')), records, sourceDrift,
        counts: result ? { cases: result.cases, passed: result.passed, failed: result.failed, assertions: result.assertions, fixtureErrors: result.fixtureErrors } : null };
    fs.writeFileSync(path.join(out, 'PROCESS.json'), JSON.stringify(summary, null, 2) + '\n');
    if(retained)fs.writeFileSync(bootFixtureOutputFile(root,'final-result.json'),JSON.stringify(summary,null,2)+'\n',{flag:'wx'});
    const failed=result?.details?.filter(row=>!row.pass).map(row=>row.name);
    console.log(JSON.stringify({reader,status:summary.status,out:retained?out:null,...summary.counts,failedCases:failed,failures:result?.details?.filter(row=>!row.pass).map(({name,errors,probes})=>({name,errors,probes})),budgetSpentMs:budget.spentMs,sourceDrift}));
    if(sourceDrift.length||!execute||execute.error||execute.status!==0||result?.fixtureErrors!==0||
       result?.source!==reader||result?.status!=='PASS_LIMITED_ACTUAL_FLAG_READER'||!result?.cases||result.passed!==result.cases||
       result.failed!==0||failed?.length!==0||result.details.length!==result.cases||new Set(result.details.map(row=>row.name)).size!==result.cases||
       (chosen&&(result.cases!==1||result.details[0].name!==chosen)))process.exitCode=1;
    });
}


// Bounded file mode of the existing inputhost.cpu-cost diagnostics fixture.
function runCostRetention() {
    const args=new Map();
    for(let i=1;i<argv.length;i+=2){
        const key=argv[i],value=argv[i+1];
        if(!['--out','--baseline-root'].includes(key)||args.has(key)||!value||value.startsWith('--'))
            throw Error('Usage: --cost-retention [--out fresh-Sim-child] [--baseline-root old-InputHost-directory]');
        args.set(key,path.resolve(value));
    }
    const requested=args.has('--out')?resolveHwinfoOutput(args.get('--out')):undefined;
    const baselineRoot=args.get('--baseline-root');
    const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
    const pins={
        'HostCostLog.cs':'d88b740ec29a520ef1b9d759df3e8a20bb6644f1251e715ffeb6caf185cacdae',
        'HostCostArchive.cs':'eeadb991135ee7c82da43963aecd80a4114c68af1604a541854ce3463bfc696f'
    };
    const commit='55c4c44080869d06b889345d99b7c4d04b130ad0';
    const bundlePath=path.join(repo,'tools/fixtures/inputhost_cost_baseline_0036.json');
    function readBounded(file){
        resolveHwinfoInput(file);
        if(fs.statSync(file).size>1024*1024)throw Error('Oversize cost baseline');
        return fs.readFileSync(file);
    }
    const archive=baselineRoot?null:readBounded(bundlePath);
    const bundle=archive&&JSON.parse(archive);
    if(!baselineRoot&&bundle?.commit!==commit)throw Error('Unexpected retention baseline commit');
    const originals=Object.entries(pins).map(([name,expected])=>{
        const file=baselineRoot?path.join(baselineRoot,name):bundlePath;
        const bytes=baselineRoot?readBounded(file):Buffer.from(bundle.files[name],'utf8');
        if(!baselineRoot&&sha(bytes)!==expected)throw Error('Retention baseline changed: '+name);
        if(!bytes.includes('namespace YeManInputHost.Diagnostics;'))throw Error('baseline namespace anchor missing');
        return {name,file,bytes};
    });
    return withCostOutput(repo,requested,async(out,retained,run)=>{
    const paths=['InputHost/HostCostLog.cs','InputHost/HostCostArchive.cs','tools/inputhost_cpu_cost_retention_selftest.cs'];
    const bindings=paths.map(relative=>{const bytes=fs.readFileSync(path.join(repo,relative));fs.writeFileSync(path.join(out,path.basename(relative)),bytes);return {relative,sha256:sha(bytes)};});
    for(const {name,file,bytes} of originals){
        const text=bytes.toString('utf8').replace('namespace YeManInputHost.Diagnostics;','namespace YeManInputHost.Diagnostics.Baseline;');
        if(text===bytes.toString('utf8'))throw Error('baseline namespace anchor missing');
        fs.writeFileSync(path.join(out,'Baseline'+name),text);
        bindings.push({baseline:file,name,commit:baselineRoot?null:commit,sha256:sha(bytes),seam:'namespace-only;actual-original-writer-body'});
    }
    fs.writeFileSync(path.join(out,'CostRetention.csproj'),`<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net10.0</TargetFramework><ImplicitUsings>enable</ImplicitUsings><Nullable>enable</Nullable><NuGetAudit>false</NuGetAudit></PropertyGroup></Project>\n`);
    const empty=path.join(out,'empty-nuget-source');fs.mkdirSync(empty);
    run(['restore','CostRetention.csproj','--source',empty,'-p:NuGetAudit=false'],'restore.log');
    run(['build','CostRetention.csproj','--no-restore','-c','Release','--nologo'],'build.log');
    const files=path.join(out,'files');run([path.join(out,'bin/Release/net10.0/CostRetention.dll'),files],'run.log');
    const result=JSON.parse(fs.readFileSync(path.join(files,'RESULT.json'),'utf8'));
    const stable=(archive?readBounded(bundlePath).equals(archive):originals.every(row=>readBounded(row.file).equals(row.bytes)))&&bindings.filter(x=>x.relative).every(x=>sha(fs.readFileSync(path.join(repo,x.relative)))===x.sha256);
    const fixture=fs.readFileSync(path.join(out,'inputhost_cpu_cost_retention_selftest.cs'));
    const expected=[...fixture.toString('utf8').matchAll(/\bCheck\("([^"]+)"/g)].map(m=>m[1]);
    const complete=sha(fixture)===bindings.find(row=>row.relative===paths[2]).sha256&&
        expected.length===31&&new Set(expected).size===expected.length&&
        Array.isArray(result.checks)&&result.checks.length===expected.length&&
        result.checks.every((row,i)=>row.name===expected[i]&&row.pass===true);
    const report={...result,pass:result.pass===true&&stable&&complete,checksComplete:complete,bindings,sourceStable:stable,hostStarted:false,hardwareAccess:false,runDirectory:out};
    fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2)+'\n');
    if(!report.pass||result.originalPendingBugReproduced!==true||result.activeMaxBytes!==20000000)throw Error('cost-retention source/result rejected');
    console.log(JSON.stringify({pass:result.pass,checks:result.checks.length,production20MBCompactionMs:result.production20MBCompactionMs,originalPendingBugReproduced:result.originalPendingBugReproduced,activeMaxBytes:result.activeMaxBytes,report:retained?path.join(out,'report.json'):null}));
    });
}
