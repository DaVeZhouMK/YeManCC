// Byte-level config parity with the previously deployed production script.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolveHwinfoInput, withHwinfoFixtureOutput } from './fixtures/hwinfo_fixture_output.mjs';
import { calibrationToolchainPreamble } from './fixtures/hc_reviewed_calibration/toolchain.mjs';

const args = process.argv.slice(2);
const transactionOnly = args[0] === '--transaction-only';
const explicitBaseline = args[0] === '--baseline-script';
const expectFastRetention = args[2] === '--expect-native-500ms-retention';
assert(
  args.length === 0 || (transactionOnly && args.length === 1) ||
    (explicitBaseline && args[1] && !args[1].startsWith('--') &&
      (args.length === 2 || (args.length === 3 && expectFastRetention))),
  'Use --transaction-only or --baseline-script <path> [--expect-native-500ms-retention]',
);
const evidence = process.env.YMCC_HWINFO_NATIVE_OUT;
const root = process.cwd();
const legacyBaselineRoot = evidence || '../../../Build/Tasks/YMCC-Steam-HUD-Probe/hwinfo-native-owner-20261016';
const baseline = transactionOnly ? null : resolveHwinfoInput(
  explicitBaseline ? args[1] : path.join(legacyBaselineRoot, 'before/PowerControl/YeManHWiNFO.ps1'),
);

function configCases() {
  const hex=(text,encoding='utf8',bom=false)=>{let b=Buffer.from(text,encoding==='utf16be'?'utf16le':encoding);if(encoding==='utf16be')b=b.swap16();return Buffer.concat([bom?Buffer.from(encoding==='utf8'?[239,187,191]:encoding==='utf16be'?[254,255]:[255,254]):Buffer.alloc(0),b]).toString('hex');};
  const cases=[{name:'no-existing-config',period:0},{name:'snapshot-on',snapshotPolling:true},{name:'snapshot-off',snapshotPolling:false}];
  for(const encoding of ['utf8','utf16le','utf16be'])for(const newline of ['\r\n','\n','\r'])for(const period of [0,1000,1500,2000,3000])for(const old of [500,1000,1500,1777,3000,60000]){
   const text=['; player preference','[Settings]','SensorInterval='+old,'SensorsSM=0','PresentMon=0','SnapshotPolling=1','SomeUserKey=Unchanged','[Custom]','Glyph=Visible value',''].join(newline);cases.push({name:[encoding,JSON.stringify(newline),period,old].join('-'),destinationHex:hex(text,encoding,encoding!=='utf8'||old%2===0),period});}
  for(const text of ['[Settings]\n[settings]\nSensorsSM=0','[Settings]\nSensorsSM=0\nsensorssm=1','SensorsSM=0\n[Settings]\n','[Custom]\nKey=1\n[Custom]\nKey=2','[Settings]\nSensorsSM=0\0','[Settings]\nSensorInterval=+1500\n','[Settings]\nSensorInterval= 1500 \n','[Settings]\nSensorInterval=bad\n','[Settings] ; comment\n; x=y\n# x=y\nSensorsSM=0\n[User] # note\n x = a=b \n',''])cases.push({name:'shape-'+cases.length,destinationHex:hex(text),period:0});
  for(const [encoding,bom]of [['utf8',true],['utf16le',true],['utf16be',true]])cases.push({name:'unicode-'+encoding,destinationHex:hex('[Settings]\nSensorInterval=1500\n[用户]\n名称=测试\n',encoding,bom),period:0});
  for(const text of ['[Ä]\nKey=1\n[ä]\nKey=2\n','[Settings]\nÄ=1\nä=2\n'])cases.push({name:'unicode-duplicate-'+cases.length,destinationHex:hex(text,'utf16le',true),period:0});
  for(const bytes of ['fffe00','fffe00d8','fffe00dc','efbbbfff','efbbbf00'])cases.push({name:'malformed-encoding-'+bytes,destinationHex:bytes});
  for(const p of [999,3001,60000])cases.push({name:'unsupported-period-'+p,period:p});
  for(const text of ['[Settings]\nOther=1\n','[Settings]\nSensorInterval=5000\n','[Settings]\nSensorsSM=1\n'])for(const p of [0,1500])cases.push({name:'explicit-template-'+cases.length,sourceHex:hex(text),destinationHex:hex('[Settings]\nSensorInterval=1500\nCustomKeep=1\n'),period:p});
  for(const text of ['x'.repeat(262145),'\n'.repeat(8193)])cases.push({name:'config-budget-'+cases.length,destinationHex:hex(text)});
  const original='C:/Program Files/HWiNFO64/YeMan/HWiNFO64.INI';if(fs.existsSync(original))cases.push({name:'user-stable-real-template',sourceHex:fs.readFileSync(original).toString('hex'),period:0});const installed='C:/Program Files/HWiNFO64/HWiNFO64.INI';if(fs.existsSync(installed))cases.push({name:'installed-real-current-ini',destinationHex:fs.readFileSync(installed).toString('hex'),period:0});
  return cases;
}

function isExpectedRetention(test, scriptPlan, nativePlan) {
  if (scriptPlan.code !== 0 || nativePlan.code !== 0 || test.period !== 0) return false;
  const encoding = /^(utf8|utf16le|utf16be)-"(?:\\r\\n|\\n|\\r)"-0-500$/.exec(test.name)?.[1];
  if (!encoding) return false;
  const encode = text => {
    const bytes = Buffer.from(text, encoding === 'utf8' ? 'utf8' : 'utf16le');
    return encoding === 'utf16be' ? bytes.swap16() : bytes;
  };
  const script = Buffer.from(scriptPlan.hex, 'hex');
  const previous = encode('SensorInterval=3000');
  const index = script.indexOf(previous);
  if (index < 0 || script.indexOf(previous, index + previous.length) !== -1) return false;
  const expected = Buffer.concat([script.subarray(0,index), encode('SensorInterval=500'), script.subarray(index + previous.length)]);
  return nativePlan.hex === expected.toString('hex');
}

const outputs = ['CONFIG-CASES.json', 'NATIVE-CONFIG-PLANS.json', 'NATIVE-TRANSACTION-RESULT.json',
  'SCRIPT-CONFIG-PLANS.json', 'CONFIG-PARITY-RESULT.json'];
const logs = ['COMPILE.log', 'NATIVE.log', 'SCRIPT.log'];

function run(directory, env, evidenceDirectory) {
  const tests = path.join(directory, 'tests');
  fs.mkdirSync(tests);
  const files = name => path.join(directory, name);
  const log = name => path.join(tests, name);
  const write = (name, value) => fs.writeFileSync(files(name), JSON.stringify(value), {flag: 'wx'});
  const read = name => JSON.parse(fs.readFileSync(files(name), 'utf8'));
  function execute(label, program, argv, options = {}) {
    const child = spawnSync(program, argv, {
      cwd: directory, env, windowsHide: true, encoding: 'utf8', timeout: 60000, maxBuffer: 3e6, ...options,
    });
    const diagnostics = (child.stdout ?? '') + (child.stderr ?? '');
    fs.writeFileSync(log(label + '.log'), diagnostics, {flag: 'wx'});
    assert.ifError(child.error);
    assert.equal(child.status, 0, diagnostics);
  }
  for (const key of Object.keys(env)) {
    if (/^(CL|_CL_|LINK|_LINK_|LIBPATH|VSCMD_DEBUG)$/i.test(key)) delete env[key];
  }
  const source = path.join(root, 'tools/monitor_hwinfo_native_owner_selftest.cpp');
  const executable = log('owner.exe');
  const batch = log('compile.cmd');
  const vcvars = 'C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat';
  const command = calibrationToolchainPreamble(vcvars)
    + `cl /nologo /std:c++20 /utf-8 /EHsc /MT /O2 /DUNICODE /D_UNICODE "${source}" /Fo"${log('owner.obj')}" /Fe"${executable}" /link advapi32.lib shell32.lib ole32.lib\r\nexit /b %ERRORLEVEL%\r\n`;
  try {
    const cases = transactionOnly ? [] : configCases();
    write('CONFIG-CASES.json', cases);
    fs.writeFileSync(batch, command, {flag: 'wx'});
    execute('COMPILE', 'cmd.exe', ['/d', '/s', '/c', `""${batch}""`], {windowsVerbatimArguments: true});
    execute('NATIVE', executable, outputs.slice(0, 3).map(files));
    const nativePlans = read('NATIVE-CONFIG-PLANS.json');
    const transaction = read('NATIVE-TRANSACTION-RESULT.json');
    assert(transaction.checks.length > 0, 'Native transaction returned no checks');
    if (transactionOnly) {
      assert.deepEqual(nativePlans, []);
      assert.equal(transaction.ok, true);
      console.log(JSON.stringify(transaction));
      return;
    }
    execute('SCRIPT', 'powershell.exe', [
      '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'tools/monitor_hwinfo_config_parity.ps1'),
      '-Script', baseline, '-Cases', files(outputs[0]), '-Output', files(outputs[3]), '-Scratch', log('config-scratch'),
    ]);
    const scriptPlans = read('SCRIPT-CONFIG-PLANS.json');
    assert.equal(nativePlans.length, scriptPlans.length);
    const differences = [];
    const expectedRetention = [];
    let encodingCodeDifferences = 0;
    let byteIdenticalPlans = 0;
    let matchingRejections = 0;
    for (const [index, nativePlan] of nativePlans.entries()) {
      const scriptPlan = scriptPlans[index];
      assert.equal(nativePlan.name, scriptPlan.name);
      const encodingCodeOnly = ['fffe00', 'fffe00d8', 'fffe00dc', 'efbbbf00'].some(
        value => nativePlan.name === 'malformed-encoding-' + value,
      ) && scriptPlan.code === 1 && nativePlan.code === 8;
      if (encodingCodeOnly) {
        ++encodingCodeDifferences;
        continue;
      }
      if (expectFastRetention && isExpectedRetention(cases[index], scriptPlan, nativePlan)) {
        expectedRetention.push(nativePlan.name);
        continue;
      }
      if (nativePlan.code !== scriptPlan.code || (nativePlan.code === 0 && nativePlan.hex !== scriptPlan.hex)) {
        differences.push({name: nativePlan.name, script: scriptPlan, native: nativePlan});
      } else if (nativePlan.code === 0) {
        ++byteIdenticalPlans;
      } else {
        ++matchingRejections;
      }
    }
    const result = {
      ok: differences.length === 0 && transaction.ok && (!expectFastRetention || expectedRetention.length === 9),
      configCases: cases.length,
      byteIdenticalPlans, matchingRejections,
      transactionChecks: transaction.checks.length,
      explicitConfigurationErrorsForMalformedEncoding: encodingCodeDifferences,
      expectedNative500msRetention: expectedRetention,
      baseline, differences,
      scope: 'Native config merger and baseline PowerShell planner on identical byte inputs. Native transaction uses inert operations.',
    };
    write('CONFIG-PARITY-RESULT.json', result);
    console.log(JSON.stringify({...result, differences: differences.map(({name, script, native}) => ({
      name, scriptCode: script.code, nativeCode: native.code, scriptError: script.error, nativeError: native.error,
    }))}));
    assert(result.ok, 'HWiNFO configuration parity or Native transaction failed');
  } finally {
    if (evidenceDirectory) {
      for (const name of outputs) {
        if (fs.existsSync(files(name))) fs.copyFileSync(files(name), path.join(evidenceDirectory, name), fs.constants.COPYFILE_EXCL);
      }
      for (const name of logs) {
        if (fs.existsSync(log(name))) fs.copyFileSync(log(name), path.join(evidenceDirectory, 'tests', name), fs.constants.COPYFILE_EXCL);
      }
    }
  }
}

const runInScratch = evidenceDirectory => withHwinfoFixtureOutput(undefined, 'native-owner',
  (directory, env) => run(directory, env, evidenceDirectory));
if (!evidence || transactionOnly) {
  runInScratch();
} else {
  withHwinfoFixtureOutput(evidence, 'native-owner-receipt', directory => {
    for (const name of outputs) {
      assert(!fs.lstatSync(path.join(directory, name), {throwIfNoEntry: false}), 'Existing HWiNFO receipt: ' + name);
    }
    fs.mkdirSync(path.join(directory, 'tests'));
    runInScratch(directory);
  });
}
