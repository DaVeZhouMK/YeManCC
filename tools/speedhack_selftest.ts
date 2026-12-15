// OpenSpeedy safety-chain self-test. No process injection is performed.

type Msg = { id: number; cmd: string; args: any };

// Explicit opt-in: the default safety chain and its assertions stay unchanged.
const blocklistStorm = process.argv.includes('--blocklist-storm');
const uncertainOwnershipOnly=process.argv.includes('--uncertain-ownership');
let blocklistPort: (cmd: string, args: any) => any = () => { throw new Error('Blocklist port not ready'); };

const listeners: Array<(e: { data: any }) => void> = [];
const shellScripts: string[] = [];
const writtenLogs: string[] = [];
let shellStdout = '';
let valvePid = 111;
let valveGeneration = 0;
let valveIdentityGeneration = 1;
let observedValvePid = 111;
let targetsExited = false;

function dispatch(cmd: string, args: any): any {
  if (blocklistStorm && cmd !== 'game.detect') return blocklistPort(cmd, args);
  if (cmd === 'power.lifecycle') return { generation: 1, phase: 'ready', known: true, hardwareWritesAllowed: true, notificationPending: false, publicationRevision: 1, observedNotificationSequence: 1, suspendSerial: 0 };
  if (cmd === 'proc.identities' && targetsExited) return { known: true, processes: [] };
  if (cmd === 'process.identity' && targetsExited) return { pid: args.pid, exitOf: args.exitOf, exitConfirmed: true };
  if (cmd === 'game.detect') {
    valveGeneration++;
    if (observedValvePid !== valvePid) { observedValvePid = valvePid; valveIdentityGeneration = valveGeneration; }
    return {
      generation: valveGeneration, identityGeneration: valveIdentityGeneration,
      pid: valvePid,
      name: valvePid === 111 ? 'Dungeons-Win64-Shipping.exe' : 'safe-game.exe',
      title: valvePid === 111 ? 'Minecraft Dungeons' : 'Safe Game',
      path: valvePid === 111 ? 'C:\\Games\\Minecraft Dungeons\\Dungeons-Win64-Shipping.exe' : 'C:\\Games\\safe-game.exe',
      processCreated: String(valvePid * 1000 + 7),
      source: 'memory',
    };
  }
  if (cmd === 'fs.exists') return false;
  if (cmd === 'fs.writeTextFile') {
    writtenLogs.push(String(args?.content || ''));
    return true;
  }
  if (cmd === 'shell.run') {
    shellScripts.push(String(args?.args?.[2] || ''));
    return { exitCode: shellStdout.includes('SAFE_SKIP:bridge_conflict') ? 12 : shellStdout.includes('RESULT:failed') ? 2 : 0, stdout: shellStdout, stderr: '' };
  }
  throw new Error(`Unhandled mock command: ${cmd}`);
}

(globalThis as any).window = {
  setTimeout(callback: () => void) {
    return setTimeout(callback, 0);
  },
  clearTimeout,
  addEventListener() {},
  removeEventListener() {},
  dispatchEvent() { return true; },
  chrome: {
    webview: {
      postMessage(msg: Msg) {
        Promise.resolve().then(() => {
          try {
            const result = dispatch(msg.cmd, msg.args || {});
            listeners.forEach((listener) => listener({ data: { id: msg.id, result } }));
          } catch (error: any) {
            listeners.forEach((listener) => listener({ data: { id: msg.id, error: String(error?.message || error) } }));
          }
        });
      },
      addEventListener(_type: string, listener: (e: { data: any }) => void) {
        listeners.push(listener);
      },
    },
  },
};
(globalThis as any).document = {
  visibilityState: 'visible',
  createElement: (tag: string) => ({ tagName: tag.toUpperCase(), content: {} }),
  addEventListener() {},
  removeEventListener() {},
};

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function waitUntil(predicate: () => boolean, message: string): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt++) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  throw new Error(message);
}

async function main() {
  const speedhack = await import('@/bridge/speedhack');
  let passed = 0;

  const dungeons = {
    pid: 111,
    name: 'Dungeons-Win64-Shipping.exe',
    title: 'Minecraft Dungeons',
    path: 'C:\\Games\\Minecraft Dungeons\\Dungeons-Win64-Shipping.exe',
  };
  assert(speedhack.isMinecraftTarget(dungeons), 'Minecraft Dungeons should be blocked');
  assert(speedhack.isMinecraftTarget({ pid: 112, name: 'javaw.exe' }), 'javaw should be blocked');
  passed++;

  const blocked = await speedhack.applyGameSpeed(dungeons.pid, 4, dungeons);
  assert(blocked.ok && blocked.skipped && blocked.safeFallback, 'blocked target must stay at 1x');
  assert(shellScripts.length === 0, 'blocked target must not invoke PowerShell or bridge');
  passed++;

  valvePid = 222;
  shellStdout = 'ARCH:x64\nSAFE_SKIP:bridge_conflict\nSAFE_FALLBACK:1\n';
  const conflict = await speedhack.applyGameSpeed(222, 2, { pid: 222, name: 'safe-game.exe' });
  assert(conflict.ok && conflict.skipped && conflict.reason === 'bridge_conflict', 'foreign bridge must cause safe skip');
  assert(speedhack.getGameSpeedState() === null, 'confirmed bridge conflict must return the provisional cleanup lease');
  passed++;

  valvePid = 333;
  shellStdout = [
    'ARCH:x64',
    'RESP:OK',
    'RESP:OK',
    'RESP:OK',
    'RESP:OK',
    'RESP:OK 2.000000',
    'RESULT:ok',
  ].join('\n');
  const success = await speedhack.applyGameSpeed(333, 2, { pid: 333, name: 'safe-game.exe' });
  assert(success.ok && !success.skipped, 'successful transaction should be accepted');
  const script = shellScripts.at(-1) || '';
  const firstTransaction = script.slice(script.indexOf('# Target selection comes from the game recognition valve'));
  assert(!firstTransaction.includes("Send-BridgeCommand 'SETSPEED 1'"), 'first injection must not reset the shared factor before injection');
  assert(firstTransaction.includes("Send-BridgeCommand 'INJECT 333'"), 'first application must inject the target');
  assert(firstTransaction.includes("Send-BridgeCommand 'ENABLE 333'"), 'first application must enable the target');
  assert(firstTransaction.includes('Test-TargetEnabled 333'), 'first application must verify the target mapping');
  assert(script.includes('function Get-TargetMappingState'), 'target state must be verified by PID mapping');
  assert(!script.includes('Get-TargetDllState'), 'target matching must not inspect names or DLL paths');
  assert(firstTransaction.includes("Send-BridgeCommand 'GETSPEED'"), 'transaction must verify speed by readback');
  assert(script.includes('function Invoke-SafeRollback'), 'transaction must contain rollback');
  assert(script.includes('BRIDGE_EXPECTED:'), 'diagnostics must record the selected official bridge path');
  assert(script.includes('BRIDGE_CMD:'), 'diagnostics must record every bridge command response and duration');
  assert(writtenLogs.some((entry) => entry.includes('QUEUE diagVersion=4 appSession=')), 'diagnostics must record the request before it enters the operation queue');
  assert(writtenLogs.some((entry) => entry.includes('BEGIN diagVersion=4 appSession=')), 'diagnostics must record versioned transaction begin state');
  assert(writtenLogs.some((entry) => entry.includes('source=user-factor')), 'diagnostics must record the operation source');
  assert(writtenLogs.some((entry) => entry.includes('queueWaitMs=')), 'diagnostics must record queue wait time');
  assert(writtenLogs.some((entry) => entry.includes('sincePreviousMs=')), 'diagnostics must record time since the previous speed change');
  assert(writtenLogs.some((entry) => entry.includes('sinceFirstApplyMs=')), 'diagnostics must record time since the first factor application');
  assert(writtenLogs.some((entry) => entry.includes('END op=')), 'diagnostics must record transaction result state');
  assert(script.includes('TARGET_SNAPSHOT:'), 'diagnostics must record PID-only target process snapshots');
  assert(script.includes('COMPONENT:'), 'diagnostics must fingerprint the official bridge and speedpatch files');
  assert(script.includes('BRIDGE_PIPE_CONNECT:'), 'diagnostics must record named-pipe connection duration');
  assert(script.includes('BRIDGE_SELECTED_PID:'), 'diagnostics must record the actual bridge PID');
  passed++;

  valvePid = 333;
  shellStdout = 'ARCH:x64\nRESP:OK ALREADY_INJECTED\nRESP:OK 4.000000\nRESULT:ok\n';
  const second = await speedhack.applyGameSpeed(333, 4, { pid: 333, name: 'safe-game.exe' });
  assert(second.ok && !second.skipped, 'same target factor change should succeed');
  const secondScript = shellScripts.at(-1) || '';
  assert(secondScript.includes('Get-TargetMappingState 333'), 'same target factor change must use the PID mapping');
  assert(!secondScript.includes('Get-TargetDllState'), 'same target factor change must not inspect DLL paths');
  assert(secondScript.includes("Send-BridgeCommand 'SETSPEED 4'"), 'same target factor change must set only the new factor');
  assert(secondScript.includes('Test-TargetEnabled 333'), 'same target factor change must verify the target mapping');
  assert(secondScript.includes('Test-OptionalSpeedReadback'), 'speed change must tolerate bridge readback variants');
  passed++;

  valvePid = 333;
  shellStdout = 'ARCH:x64\nRESP:OK ALREADY_INJECTED\nRESP:OK\nRESULT:ok\n';
  const plainOkReadback = await speedhack.applyGameSpeed(333, 4, { pid: 333, name: 'safe-game.exe' });
  assert(plainOkReadback.ok && !plainOkReadback.skipped, 'plain OK GETSPEED readback should succeed');
  passed++;

  valvePid = 333;
  shellStdout = 'ARCH:x64\nRESP:OK\nRESP:OK\nSAFE_FALLBACK:1\nRESULT:ok\n';
  const reset = await speedhack.clearGameSpeed(333, 'user-reset');
  assert(reset.ok && !reset.skipped && speedhack.getGameSpeedState()?.factor === 1, 'X1 reset should confirm the current session at 1x');
  const resetScript = shellScripts.at(-1) || '';
  assert(resetScript.includes("Send-BridgeCommand 'SETSPEED 1'"), 'X1 must set speed to 1');
  assert(resetScript.includes("Send-BridgeCommand 'GETSPEED'"), 'X1 must verify the reset with GETSPEED');
  const resetTransaction = resetScript.slice(resetScript.lastIndexOf("$resp = Send-BridgeCommand 'SETSPEED 1'"));
  assert(!resetTransaction.includes('DISABLE 333') && !resetTransaction.includes('EJECT 333'), 'X1 must not unload the game hook');
  assert(writtenLogs.some((entry) => entry.includes('source=user-reset')), 'X1 diagnostics must distinguish a user reset');
  await waitUntil(
    () => shellScripts.some((entry) => entry.includes('POST_X1_SNAPSHOT:op=')),
    'X1 must schedule the delayed read-only diagnostic probe',
  );
  const postResetScript = shellScripts.find((entry) => entry.includes('POST_X1_SNAPSHOT:op=')) || '';
  assert(postResetScript.includes('Write-PostResetSnapshot 250'), 'X1 diagnostics must sample at 250ms');
  assert(postResetScript.includes('Write-PostResetSnapshot 1000'), 'X1 diagnostics must sample at 1s');
  assert(postResetScript.includes('Write-PostResetSnapshot 3000'), 'X1 diagnostics must sample at 3s');
  assert(postResetScript.includes('POST_X1_EVENTS:'), 'X1 diagnostics must capture nearby Windows error and hang events');
  assert(!/Send-BridgeCommand|\b(?:INJECT|ENABLE|DISABLE|EJECT|SETSPEED)\b/.test(postResetScript), 'post-X1 diagnostics must never send OpenSpeedy commands');
  assert(writtenLogs.some((entry) => entry.includes('POST_X1_SCHEDULE diagVersion=4')), 'X1 diagnostics must record its schedule without blocking the result');
  passed++;

  valvePid = 444;
  shellStdout = 'ARCH:x64\nRESP:OK\nRESP:OK\nRESP:OK\nRESP:OK 8.000000\nRESULT:ok\n';
  const switched = await speedhack.applyGameSpeed(444, 8, { pid: 444, name: 'other-game.exe' });
  assert(switched.ok, 'switching target should succeed');
  const switchedScript = shellScripts.at(-1) || '';
  assert(switchedScript.includes("Send-BridgeCommand 'DISABLE 333'"), 'switching target must disable the previous target');
  assert(switchedScript.includes("Send-BridgeCommand 'INJECT 444'"), 'switching target must inject the new target');
  passed++;

  const oldLease = { pid: valvePid, processCreated: String(valvePid * 1000 + 7), identityGeneration: valveIdentityGeneration };
  valveIdentityGeneration = ++valveGeneration;
  const scriptsBefore = shellScripts.length;
  const reselected = await speedhack.applyGameSpeed(valvePid, 2, oldLease);
  assert(reselected.skipped && reselected.reason === 'stale_target', 'same PID and birth from an old selection lease must be rejected');
  assert(shellScripts.length === scriptsBefore, 'old selection cannot create a PowerShell transaction');
  assert(script.includes('$script:ymccExpectedIdentityGeneration') && script.includes('$snapshot.identityGeneration'), 'external transaction must validate the same selection lease');
  passed++;

  valvePid = 555;
  shellStdout = 'ARCH:x64\nRESP:OK\nRESP:ERROR injection failed\nRESP:OK\nSAFE_FALLBACK:1\nRESULT:failed\n';
  const failed = await speedhack.applyGameSpeed(555, 8, { pid: 555, name: 'safe-game.exe' });
  assert(!failed.ok && failed.safeFallback && failed.reason === 'operation_failed', 'failed injection must report 1x fallback');
  assert(speedhack.getGameSpeedState()?.cleanupPending, 'failed injection may have acted and must retain cleanup ownership');
  passed++;

  targetsExited = true;
  const beforeExit = shellScripts.length;
  assert((await speedhack.cleanupOwnedSpeedTarget()).ok, 'known process exit must return all cleanup ownership');
  assert(speedhack.getGameSpeedState() === null && shellScripts.length === beforeExit, 'exit must return ownership without a shell command');
  console.log(`OpenSpeedy safety self-test: ${passed}/10 passed`);
}


async function mainBlocklistStorm() {
  const nodeFs = await import('node:fs');
  const path = await import('node:path');
  const crypto = await import('node:crypto');
  const rootArg = process.argv.find(arg => arg.startsWith('--artifact-root='))?.slice('--artifact-root='.length);
  assert(rootArg && path.isAbsolute(rootArg), '--artifact-root must be an absolute owned evidence directory');
  const root = nodeFs.realpathSync(rootArg);
  assert(!nodeFs.lstatSync(rootArg).isSymbolicLink(), 'artifact root must not be a link');
  const marker = JSON.parse(nodeFs.readFileSync(path.join(root, 'OWNED.json'), 'utf8'));
  assert(marker.consumer === 'tools/speedhack_selftest.ts' && marker.member === 'speedhack-blocklist.txt', 'owned marker mismatch');
  const selected = process.argv.find(arg => arg.startsWith('--case='))?.slice('--case='.length);
  const virtualPath = 'C:\\SOFT\\YeMan\\PowerControl\\speedhack-blocklist.txt';
  const logPath = 'C:\\SOFT\\YeMan\\PowerControl\\speedhack.log';
  const limit = 1 << 20; // Existing fs.readTextFile default, now checked by the selected bounded path.
  type Spec = {
    name: string; text?: string | Uint8Array; expected: 'block' | 'allow'; minecraft?: boolean;
    fault?: 'exists' | 'read' | 'lock' | 'partial' | 'receipt-type' | 'receipt-offset' | 'receipt-size' | 'receipt-large' | 'receipt-null';
    existsValue?: any; decoded?: string; changeAfterRead?: string; appearAfterMissing?: string; disappearAfterExists?: boolean;
    directory?: boolean; retry?: { text?: string; expected: 'block' | 'allow' };
  };
  const specs: Spec[] = [
    { name: 'missing-list', expected: 'allow' },
    { name: 'empty-list', text: '', expected: 'allow' },
    { name: 'comments-only', text: '# custom exclusions\r\n \t# retained\n', expected: 'allow' },
    { name: 'matching-name', text: 'safe-game.exe\n', expected: 'block' },
    { name: 'matching-title-case', text: '  SAFE GAME # user comment\r\n', expected: 'block' },
    { name: 'nonmatching-entry', text: 'another-game.exe\n', expected: 'allow' },
    { name: 'bom-crlf', text: '\ufeffSAFE-GAME.EXE\r\n', expected: 'block' },
    { name: 'final-line-without-newline', text: 'safe-game.exe', expected: 'block' },
    { name: 'unicode-unknown', text: '未安装游戏\nunknown-entry.exe\n', expected: 'allow' },
    { name: 'duplicates-and-unknown', text: 'unknown.exe\nsafe-game.exe\nSAFE-GAME.EXE\nunknown.exe\n', expected: 'block' },
    { name: 'unknown-is-literal', text: '.*\nallow=true\nschema=999\n!safe-game.exe\n', expected: 'allow' },
    { name: 'utf8-invalid-byte', text: Uint8Array.from([0xff]), expected: 'block', retry: { text: 'safe-game.exe\n', expected: 'block' } },
    { name: 'utf8-truncated-sequence', text: Uint8Array.from([0xe4, 0xb8]), expected: 'block' },
    { name: 'utf16-bytes', text: Uint8Array.from([0xff, 0xfe, 0x61, 0]), expected: 'block' },
    { name: 'nul-byte', text: 'unknown\0entry\n', expected: 'block' },
    { name: 'control-byte', text: 'unknown\u0007entry\n', expected: 'block' },
    { name: 'replacement-character', text: 'unknown\ufffdentry\n', expected: 'block' },
    { name: 'unpaired-surrogate-response', text: 'another-game.exe\n', decoded: '\ud800', expected: 'block' },
    { name: 'oversize', text: 'x'.repeat(limit + 1), expected: 'block', retry: { text: 'another-game.exe\n', expected: 'allow' } },
    { name: 'at-existing-limit', text: '#'.repeat(limit), expected: 'allow' },
    { name: 'exists-denied', text: 'another-game.exe\n', fault: 'exists', expected: 'block', retry: { text: 'safe-game.exe\n', expected: 'block' } },
    { name: 'exists-string-response', text: 'another-game.exe\n', existsValue: 'false', expected: 'block' },
    { name: 'exists-null-response', text: 'another-game.exe\n', existsValue: null, expected: 'block' },
    { name: 'read-denied', text: 'another-game.exe\n', fault: 'read', expected: 'block', retry: { text: 'another-game.exe\n', expected: 'allow' } },
    { name: 'share-lock-release', text: 'another-game.exe\n', fault: 'lock', expected: 'block', retry: { text: 'safe-game.exe\n', expected: 'block' } },
    { name: 'short-read', text: 'another-game.exe\nsafe-game.exe\n', fault: 'partial', expected: 'block', retry: { text: 'safe-game.exe\n', expected: 'block' } },
    { name: 'receipt-nonstring', text: 'another-game.exe\n', fault: 'receipt-type', expected: 'block' },
    { name: 'receipt-offset', text: 'another-game.exe\n', fault: 'receipt-offset', expected: 'block' },
    { name: 'receipt-size-type', text: 'another-game.exe\n', fault: 'receipt-size', expected: 'block' },
    { name: 'receipt-oversize', text: 'another-game.exe\n', fault: 'receipt-large', expected: 'block' },
    { name: 'receipt-null', text: 'another-game.exe\n', fault: 'receipt-null', expected: 'block' },
    { name: 'changed-between-reads', text: 'another-game.exe\n', changeAfterRead: 'safe-game.exe\n', expected: 'block', retry: { text: 'another-game.exe\n', expected: 'allow' } },
    { name: 'missing-then-published', appearAfterMissing: 'another-game.exe\n', expected: 'block', retry: { text: 'another-game.exe\n', expected: 'allow' } },
    { name: 'disappeared-before-read', text: 'another-game.exe\n', disappearAfterExists: true, expected: 'block', retry: { text: 'safe-game.exe\n', expected: 'block' } },
    { name: 'directory-instead-of-list', directory: true, expected: 'block' },
    { name: 'builtin-precedes-unavailable-list', text: 'another-game.exe\n', fault: 'read', minecraft: true, expected: 'block' },
  ];
  const chosen = specs.filter(spec => !selected || spec.name === selected);
  assert(chosen.length > 0, 'unknown --case selection');
  const speedhack = await import('@/bridge/speedhack');
  const cases: any[] = [];
  let assertions = 0;
  let fixtureErrors = 0;
  for (const spec of chosen) {
    const errors: string[] = [];
    const steps: any[] = [];
    const check = (condition: unknown, message: string) => { assertions++; if (!condition) errors.push(message); };
    const file = path.join(root, `${spec.name}.txt`);
    assert(!nodeFs.existsSync(file), 'case files must be fresh');
    if (spec.directory) nodeFs.mkdirSync(file);
    else if (spec.text !== undefined) nodeFs.writeFileSync(file, spec.text);
    let active = spec;
    let existsCalls = 0;
    let readCalls = 0;
    let shellCalls = 0;
    let logWrites = 0;
    const requests: any[] = [];
    const digest = () => !nodeFs.existsSync(file) ? 'missing' : nodeFs.statSync(file).isDirectory() ? 'directory' : crypto.createHash('sha256').update(nodeFs.readFileSync(file)).digest('hex');
    let externallyPublished: string | undefined;
    blocklistPort = (cmd, args) => {
      if (cmd === 'fs.exists' && args.path === logPath) return false;
      if (cmd === 'fs.writeTextFile' && args.path === logPath) { logWrites++; return true; }
      if (cmd === 'shell.run') {
        shellCalls++;
        // Inert endpoint: the generated script is never evaluated or started.
        return { exitCode: 0, stdout: 'SAFE_SKIP:bridge_conflict\nSAFE_FALLBACK:1\n', stderr: '' };
      }
      assert(args.path === virtualPath, `unexpected or unowned path at ${cmd}`);
      requests.push({ cmd, maxBytes: args.maxBytes, offset: args.offset });
      if (cmd === 'fs.exists') {
        existsCalls++;
        if (active.fault === 'exists') throw new Error('OWNED_EXISTS_ACCESS_DENIED');
        if (Object.hasOwn(active, 'existsValue')) return active.existsValue;
        const exists = nodeFs.existsSync(file);
        if (!exists && active.appearAfterMissing && existsCalls === 1) {
          nodeFs.writeFileSync(file, active.appearAfterMissing); externallyPublished = digest();
        }
        if (exists && active.disappearAfterExists && existsCalls === 1) {
          nodeFs.unlinkSync(file); externallyPublished = 'missing';
        }
        return exists;
      }
      if (cmd !== 'fs.readTextFile' && cmd !== 'fs.readTextRange') throw new Error(`FORBIDDEN_PORT:${cmd}`);
      readCalls++;
      if (active.fault === 'read' || active.fault === 'lock') throw new Error(active.fault === 'lock' ? 'OWNED_SHARING_VIOLATION' : 'OWNED_READ_IO_ERROR');
      const bytes = nodeFs.readFileSync(file);
      let content = active.decoded ?? bytes.subarray(0, cmd === 'fs.readTextRange' ? args.maxBytes : bytes.length).toString('utf8');
      if (active.fault === 'partial') content = 'another';
      if (active.changeAfterRead && readCalls === 1) {
        nodeFs.writeFileSync(file, active.changeAfterRead); externallyPublished = digest();
      }
      if (cmd === 'fs.readTextFile') return content; // Original native reader ignores maxBytes outside windows-config.
      if (active.fault === 'receipt-null') return null;
      return {
        content: active.fault === 'receipt-type' ? {} : content,
        offset: active.fault === 'receipt-offset' ? 1 : 0,
        size: active.fault === 'receipt-size' ? String(bytes.length) : active.fault === 'receipt-large' ? limit + 1 : active.decoded !== undefined ? Buffer.byteLength(active.decoded) : bytes.length,
      };
    };
    try {
      const consume = async (expected: 'block' | 'allow', label: string) => {
        existsCalls = 0; readCalls = 0; shellCalls = 0; logWrites = 0; externallyPublished = undefined; requests.length = 0;
        valvePid = spec.minecraft ? 111 : 222;
        const original = digest();
        const result = await speedhack.applyGameSpeed(valvePid, 2, { pid: valvePid, name: 'caller-cannot-authorize.exe' });
        if (expected === 'block') {
          check(result.ok && result.skipped && result.safeFallback && result.reason === 'blocked_target', `${label}: unknown/blocked list must return safe compatibility skip`);
          check(shellCalls === 0, `${label}: blocked list must not reach the shell port`);
        } else {
          check(result.ok && result.skipped && result.safeFallback && result.reason === 'bridge_conflict', `${label}: valid/missing list must reach only the inert compatibility endpoint`);
          check(shellCalls === 1, `${label}: valid nonmatch must be consumed by the existing apply chain`);
        }
        check(digest() === (externallyPublished ?? original), `${label}: consumer must preserve the original list`);
        if (spec.minecraft) check(readCalls === 0 && existsCalls === 0, 'builtin Minecraft/java gate must remain first');
        steps.push({ label, expected, result, existsCalls, readCalls, shellCalls, logWrites, requests: [...requests], originalSha256: original, afterSha256: digest(), externalPublication: externallyPublished ?? null });
      };
      await consume(spec.expected, 'initial');
      if (spec.retry) {
        active = { name: spec.name, text: spec.retry.text, expected: spec.retry.expected };
        assert(!spec.directory, 'retry directory unsupported');
        if (spec.retry.text === undefined) { if (nodeFs.existsSync(file)) nodeFs.unlinkSync(file); }
        else nodeFs.writeFileSync(file, spec.retry.text);
        await consume(spec.retry.expected, 'explicit-retry-after-repair');
      }
    } catch (error: any) { fixtureErrors++; errors.push(`FIXTURE_ERROR:${String(error?.stack || error)}`); }
    cases.push({ name: spec.name, file, pass: errors.length === 0, errors, steps });
  }
  const result = {
    status: cases.every(item => item.pass) ? 'PASS_LIMITED_BLOCKLIST_SOFTWARE' : 'FAIL',
    consumer: 'tools/speedhack_selftest.ts --blocklist-storm', selection: selected || 'all blocklist cases',
    pid: process.pid, cases: cases.length, passed: cases.filter(item => item.pass).length,
    failed: cases.filter(item => !item.pass).length, assertions, fixtureErrors, details: cases,
    realActions: { files: 'owned artifact directory only', shellExecution: 0, processControl: 0, injection: 0, network: 0 },
    limits: ['Win32 IPC and native decoder not executed; native read/size receipt modeled at the original IPC seam.', 'Sharing/read failures are injected rejection ports; physical disk/full and actual native file locks are not accepted.', 'No blocklist writer or format version exists here; unknown entries remain literal. A stable syntactically valid partial publication and changes after final comparison are not detectable as complete CAS.'],
  };
  nodeFs.writeFileSync(path.join(root, 'RESULT.json'), JSON.stringify(result, null, 2) + '\n');
  console.log(`OpenSpeedy blocklist selection: ${result.passed}/${result.cases} passed; ${assertions} assertions; fixtureErrors=${fixtureErrors}`);
  if (result.failed) process.exitCode = 1;
}


// Original speed safety consumer, optional changed-source ownership leaf only.
async function mainUncertainOwnership(){
 const nodeFs=await import('node:fs'),nodePath=await import('node:path'),nodeVm=await import('node:vm'),nodeModule=await import('node:module'),nodeAssert=(await import('node:assert/strict')).default;
 const req=nodeModule.createRequire(nodePath.join(process.cwd(),'package.json')),esbuild=req('esbuild');
 const resetOnly=process.argv.includes('--ownership-case=reset-after-uncertain');
 const sleepOnly=process.argv.includes('--ownership-case=sleep-pending-cleanup');
 if(resetOnly&&sleepOnly)throw Error('Ownership leaves are mutually exclusive');
 if(!sleepOnly&&process.argv.some(a=>a.startsWith('--sleep-mode=')))throw Error('Sleep mode requires its exact ownership leaf');
 if(process.argv.some(a=>a.startsWith('--ownership-case=')&&a!=='--ownership-case=reset-after-uncertain'&&a!=='--ownership-case=sleep-pending-cleanup'))throw Error('Unknown exact original ownership leaf');
 const results:any[]=[];
 function load(name:string,deps:any={}){const module={exports:{}};nodeVm.runInNewContext(esbuild.transformSync(nodeFs.readFileSync(nodePath.join(process.cwd(),name),'utf8'),{loader:'ts',format:'cjs'}).code,{module,exports:module.exports,structuredClone,AbortController,console,TextEncoder,TextDecoder,queueMicrotask,crypto:globalThis.crypto,require:(name:string)=>{nodeAssert(Object.hasOwn(deps,name),'Unexpected dependency '+name);return deps[name];}});return module.exports as any;}
 class FixtureIpcRemoteError extends Error {}
 const unknownExits=new WeakMap<object,boolean>();
 function create(loseSecondApplyReceipt=false,holdFirstCleanupBeforeDispatch=false,holdFirstApplyBeforeDispatch=false,retiredCleanupReceipt:boolean|'lost'|'late'=false,recoveredCompletion:boolean|'not_dispatched'|{done:boolean;reads:number;intake?:{reads:number;failures:number;firstEmpty?:boolean}}=false,inventoryRetirement:{next:boolean;exit?:boolean}={next:false}){
  const recoveredKey='00000000-0000-4000-8000-000000000001';
  let completedKey:string|undefined=recoveredCompletion===true?recoveredKey:undefined;
  let pendingCompletion:(()=>void)|undefined;
  let generation=1,selected:any={pid:222,name:'safe-game.exe',title:'Fixture',path:'C:/Fixture/safe-game.exe',processCreated:'222007',identityGeneration:1},owned=structuredClone(selected),inventoryKnown=true,inventoryPresent=true,invalidated=false,makeUncertain=true,cleanupFails=false,hooked=false,globalFactor=1,powerAllowed=true,powerKnown=true,inventoryReads=0,publication=1,sequence=1,suspendSerial=0;
  let nativeNotificationPending=false,powerReplyOverride:any;
  const powerValue=()=>({generation,phase:'ready',known:powerKnown,hardwareWritesAllowed:powerAllowed,notificationPending:!powerAllowed||nativeNotificationPending,publicationRevision:publication,observedNotificationSequence:sequence,suspendSerial});
  const gameObservers=new Set<any>(),wakeObservers=new Set<any>(),files=new Map<string,string>(),scripts:any[]=[];
  const readinessObservers=new Set<any>();let gameCurrent=true;
  const finishGameRead=(reselected=false)=>{if(reselected)selected=structuredClone(owned);gameCurrent=true;for(const fn of [...readinessObservers])fn(true);};
  let heldInventory:Promise<void>|undefined,heldDispatch:Promise<void>|undefined,heldDetection:Promise<void>|undefined;
  let heldRead:{command:string;reply:Promise<void>;onAbort?:()=>void;ignoresAbort?:boolean}|undefined,readAborts=0,readEntrances=0;
  const holdRead=(command:string,onAbort?:()=>void,ignoresAbort=false)=>{let release!:()=>void;heldRead={command,reply:new Promise<void>(resolve=>{release=resolve;}),onAbort,ignoresAbort};return release;};
  const holdInventory=()=>{let release!:(error?:Error)=>void;heldInventory=new Promise<void>((resolve,reject)=>{release=error=>error?reject(error):resolve();});return release;};
  const holdDispatch=()=>{let finish!:(error?:Error)=>void;heldDispatch=new Promise<void>((resolve,reject)=>{finish=error=>error?reject(error):resolve();});return finish;};
  const holdDetection=()=>{let release!:()=>void;heldDetection=new Promise<void>(resolve=>{release=resolve;});return release;};
  const detectGame=async()=>{const hold=heldDetection;heldDetection=undefined;if(hold)await hold;return selected?structuredClone(selected):null;};
  const sharedModule=load('src/bridge/powerLifecycleState.ts',{'./ipc':{invoke:()=>{throw Error('private native read forbidden');},on:()=>{throw Error('private native listener forbidden');}}});
  const api=load('src/bridge/api.ts',{
   './powerLifecycleState':sharedModule,
   '../bug-report/client':{captureBug:()=>{throw Error('unexpected diagnostic capture');}},
   '../bug-report/availability':{BUG_REPORTING_AVAILABLE:false},
   './steamInstallationFacts':load('src/bridge/steamInstallationFacts.ts'),'./bootModeGlobalPreferences':{captureBootPreferenceWrite:()=>{throw Error('unused boot preference write forbidden');}},'./ipc':{invoke:async(command:string,args:any,options?:{signal?:AbortSignal})=>{
   if(heldRead?.command===command){
    const {reply,onAbort,ignoresAbort}=heldRead;heldRead=undefined;++readEntrances;
    await new Promise<void>((resolve,reject)=>{
     const abort=()=>{++readAborts;onAbort?.();if(!ignoresAbort)reject(Error('fixture IPC read retired'));};
     options?.signal?.addEventListener('abort',abort,{once:true});
     void reply.then(()=>{options?.signal?.removeEventListener('abort',abort);resolve();});
    });
   }
   if(command==='fs.exists')return files.has(args.path)||args.path.toLowerCase().includes('\\openspeedy\\');
   if(command==='fs.readTextFile'){nodeAssert(files.has(args.path));return files.get(args.path);}
   if(command==='fs.writeTextFile'){nodeAssert(args.path.endsWith('speedhack.log'));files.set(args.path,args.content);return true;}
   if(command==='power.lifecycle')return powerReplyOverride??powerValue();
   if(command==='proc.identities'){inventoryReads++;const hold=heldInventory;heldInventory=undefined;if(hold)await hold;if(inventoryRetirement.next){inventoryRetirement.next=false;return {known:false,processes:[],powerRetired:true};}return {known:inventoryKnown,processes:inventoryKnown&&inventoryPresent?[structuredClone(owned)]:[]};}
   if(command==='shell.pendingCleanupCompletions'){
    const intake=typeof recoveredCompletion==='object'&&recoveredCompletion.intake;
    if(intake&&++intake.reads<=intake.failures)throw Error('fixture cleanup list read failed');
    if(intake&&intake.firstEmpty&&intake.reads===1)return [];
    return [{key:recoveredKey,pid:222,processCreated:'222007',path:'C:/Fixture/safe-game.exe',disposition:'unconfirmed'}];
   }
   if(command==='process.identity'){nodeAssert.equal(args.pid,222);nodeAssert.equal(args.exitOf,'222007');if(inventoryRetirement.exit){inventoryRetirement.exit=false;return {pid:222,exitOf:args.exitOf,exitConfirmed:false,powerRetired:true};}return {pid:222,exitOf:args.exitOf,exitConfirmed:!unknownExits.get(owner)&&(!inventoryPresent||owned.processCreated!==args.exitOf)};}
   if(command==='shell.readCleanupCompletion'){
    nodeAssert.match(args.key,/^[0-9a-f-]{36}$/);
    nodeAssert.deepEqual([args.pid,args.processCreated,args.path],[222,'222007','C:/Fixture/safe-game.exe']);
    if(typeof recoveredCompletion==='object')++recoveredCompletion.reads;
    const completed=args.key===completedKey||(args.key===recoveredKey&&typeof recoveredCompletion==='object'&&recoveredCompletion.done);pendingCompletion?.();pendingCompletion=undefined;
    return {completed,disposition:completed?'completed':args.key===recoveredKey&&recoveredCompletion==='not_dispatched'?'not_dispatched':'unknown'};
   }
   nodeAssert.equal(command,'shell.run');const script=args.args[2],cleanup=script.includes('# Owned cleanup'),apply=script.includes('action=apply:')||script.includes('TARGET_MAPPING_BEFORE:');
   if(apply&&holdFirstApplyBeforeDispatch){holdFirstApplyBeforeDispatch=false;const hold=heldDispatch;heldDispatch=undefined;nodeAssert(hold);await hold;throw Error('fixture must reject before dispatch');}
   if(cleanup){
    if(holdFirstCleanupBeforeDispatch){holdFirstCleanupBeforeDispatch=false;const hold=heldDispatch;heldDispatch=undefined;nodeAssert(hold);await hold;throw Error('fixture must reject before dispatch');}
    const tx=script.slice(script.indexOf('# Owned cleanup'),script.indexOf('$pipe.Close()'));nodeAssert(tx.includes("'DISABLE 222'"));nodeAssert(!tx.includes('SETSPEED')&&!tx.includes('INJECT'));scripts.push({kind:'cleanup',globalSet:false,powerSequence:args.expectedPowerNotificationSequence,suspendSerial:args.expectedPowerSuspendSerial});const hold=heldDispatch;heldDispatch=undefined;if(hold)await hold;if(cleanupFails)return {exitCode:2,stdout:'RESULT:failed',stderr:''};hooked=false;}
   else if(apply){scripts.push({kind:'apply',factor:2,powerSequence:args.expectedPowerNotificationSequence,suspendSerial:args.expectedPowerSuspendSerial,publication:args.expectedPowerPublicationRevision});hooked=true;globalFactor=2;if(makeUncertain&&!invalidated){generation++;invalidated=true;}}
   else{scripts.push({kind:'reset',powerSequence:args.expectedPowerNotificationSequence,suspendSerial:args.expectedPowerSuspendSerial,publication:args.expectedPowerPublicationRevision});globalFactor=1;}
   if(apply&&loseSecondApplyReceipt&&scripts.filter(s=>s.kind==='apply').length===2)throw Error('fixture: second apply reply lost');
   if(cleanup&&retiredCleanupReceipt){nodeAssert.equal(args.reportSettledCleanup,true);if(retiredCleanupReceipt==='lost'||retiredCleanupReceipt==='late'){const receipt=args.cleanupCompletion;nodeAssert(receipt);nodeAssert.deepEqual([receipt.pid,receipt.processCreated,receipt.path],[222,'222007','C:/Fixture/safe-game.exe']);const key=receipt.key;nodeAssert(key);if(retiredCleanupReceipt==='lost')completedKey=key;else pendingCompletion=()=>{completedKey=key;};throw Error('lost shell reply');}return {exitCode:0,stdout:'',stderr:'',retiredCleanupCompleted:true};}
   return {exitCode:0,stdout:'RESULT:ok',stderr:''};
  }}});
  const powerEvents=new Map<string,any>(),powerTimers=new Map<number,any>();let timerId=0;
  const shared=sharedModule.createSharedPowerLifecycleSource({read:()=>api.powerLifecycle.get(),listen:(name:string,fn:any)=>{powerEvents.set(name,fn);return()=>powerEvents.delete(name);},clock:{setTimeout:(fn:any,delay:number)=>{const id=++timerId;powerTimers.set(id,{fn,delay});return id;},clearTimeout:(id:number)=>powerTimers.delete(id)}});
  const sharedPorts={...shared,captureSharedPowerPublicationPermit:()=>sharedModule.captureSharedPowerPublicationPermit(shared.getSharedPowerLifecycle),isSharedPowerLifecycleAdmitted:sharedModule.isSharedPowerLifecycleAdmitted,onSharedPowerLifecycle:(fn:any,options?:any)=>{wakeObservers.add(fn);const stop=shared.onSharedPowerLifecycle(fn,options);return()=>{stop();wakeObservers.delete(fn);};}};
  const owner=load('src/bridge/speedhack.ts',{'./powerLifecycleState':sharedPorts,'./api':api,'./ipc':{IpcRemoteError:FixtureIpcRemoteError,on:(event:string,fn:any)=>{powerEvents.set(event,fn);return()=>powerEvents.delete(event);}},'./gamedetect':{detectGame,getCurrentGame:()=>selected,isGameStatusCurrent:()=>gameCurrent,subscribeGameStatus:(fn:any)=>{gameObservers.add(fn);fn(selected);return()=>gameObservers.delete(fn);},subscribeGameTargetReadiness:(fn:any)=>{readinessObservers.add(fn);fn(gameCurrent);return()=>readinessObservers.delete(fn);}}});
  const key=load('src/bridge/gamePolicyHysteresis.ts'),game=load('src/bridge/deckyGameActions.ts',{'./gamePolicyHysteresis':key,'./virtualTargetPolicyState':{},'./virtualTargetPolicy':{}}),adapter=load('src/bridge/deckySpeedActions.ts',{'./deckyGameActions':game,'./powerLifecycleState':sharedPorts});let releases=0;
  const actions=adapter.createSpeedMirrorActions({featureAllowed:()=>true,game:()=>selected,power:()=>api.powerLifecycle.get(),nativeState:async()=>({active:true,connected:true,connection:'73',runId:'c'.repeat(32),connectionRevision:73,powerGeneration:generation,hardwareWritesAllowed:true}),acquire:()=>()=>releases++,presets:owner.SPEED_PRESETS,blocked:owner.isMinecraftTarget,state:owner.getGameSpeedState,apply:(target:any,factor:number,admission:any)=>owner.applyGameSpeed(target.pid,factor,target,'user-factor',admission),clear:(target:any,admission:any)=>owner.clearGameSpeed(target.pid,'user-reset',admission)});
  const intent=async(factor:string)=>{
   const stop=shared.onSharedPowerLifecycle(()=>{});
   if(!shared.getSharedPowerLifecycle())shared.beginSharedPowerLifecycleReadback()(powerValue());
   try{return await actions.execute({field:'speedFactor',value:factor},{generation,revision:1,nativePeer:{connection:'73',runId:'c'.repeat(32),connectionRevision:73},gameIdentity:game.gameMirrorIdentity(selected),gameAdmission:{speed:JSON.stringify(owner.getGameSpeedState())},gameActionPermit:sharedPorts.captureSharedPowerPublicationPermit(),checkpoint:()=>{}});}
   finally{stop();}
  };
  const deliverPower=(value:any)=>powerEvents.get('power.lifecycleChanged')?.(value);
  const overridePowerReply=(value:any)=>{powerReplyOverride=value;};
  return {owner,intent,scripts,powerEvents,powerTimers,shared,overridePowerReply,holdInventory,holdDispatch,holdDetection,holdRead,get readAborts(){return readAborts;},get readEntrances(){return readEntrances;},finishGameRead,invalidateGameRead:()=>{gameCurrent=false;},readinessObservers,get inventoryReads(){return inventoryReads;},setNotificationPending:(pending:boolean)=>{nativeNotificationPending=pending;},emitPower:(ready:boolean,known=true,newGeneration=false,notify=true)=>{if(newGeneration)generation++;powerAllowed=ready;powerKnown=known;publication++;sequence++;const value=powerValue();if(notify)deliverPower(value);return value;},emitCoalescedReady:()=>{nodeAssert(powerAllowed);publication++;suspendSerial++;const value=powerValue();deliverPower(value);return value;},deliverPower,firePowerRetry:()=>{nodeAssert.equal(powerTimers.size,1);const [id,timer]=powerTimers.entries().next().value;powerTimers.delete(id);timer.fn();},get hooked(){return hooked;},get factor(){return globalFactor;},get releases(){return releases;},gameObservers,wakeObservers,setUncertain:(value:boolean)=>makeUncertain=value,setInventory:(known:boolean,present=true)=>{inventoryKnown=known;inventoryPresent=present;},setCleanupFails:(value:boolean)=>cleanupFails=value,replaceBirth:()=>{owned={...owned,processCreated:'replacement'};},switchTarget:()=>{selected={...selected,pid:333,processCreated:'333007',path:'C:/Fixture/other.exe',identityGeneration:2};for(const fn of [...gameObservers])fn(selected);},exitTarget:()=>{selected=null;for(const fn of [...gameObservers])fn(null);}};
 }
 const flush=async()=>{for(let i=0;i<500;i++)await Promise.resolve();};
 async function pending(f:any){const r=await f.intent('2');nodeAssert.equal(r.applied,false);nodeAssert.equal(r.pending,true);nodeAssert.equal(f.hooked,true);nodeAssert.equal(f.factor,2);nodeAssert.equal(f.owner.getGameSpeedState().cleanupPending,true);nodeAssert.equal(f.owner.getGameSpeedState().enabled,false);nodeAssert.equal(f.releases,1);}
 if(!sleepOnly){
  const f=create();await pending(f);const before=f.scripts.length;const blocked=await f.owner.applyGameSpeed(222,4,{pid:222,processCreated:'222007'});nodeAssert.equal(blocked.ok,false);nodeAssert.equal(f.scripts.length,before);const url=await import('node:url');const topFixture=await import(url.pathToFileURL(nodePath.join(process.cwd(),'tools/fixtures/decky_lossless_memory_owner.mjs')).href);
  const ui=topFixture.createLosslessTopActions(topFixture.createOriginalLosslessMemoryOwner(),{pid:222,name:'safe-game.exe',title:'Fixture',path:'C:/Fixture/safe-game.exe',processCreated:'222007',identityGeneration:1},f.owner);
  try{await ui.raw.refreshSpeedState(ui.raw.policyGame.value);nodeAssert.equal(ui.raw.speedFactor.value,'unknown','Pending is not a confirmed1x');await ui.raw.runSpeed(1);nodeAssert.equal(ui.raw.speedFactor.value,1);}finally{ui.stop();}
  nodeAssert.equal(f.scripts.filter((s:any)=>s.kind==='reset').length,1,'Actual Y handler reaches original reset exactly once');nodeAssert.equal(f.owner.getGameSpeedState().factor,1);nodeAssert.equal(f.owner.getGameSpeedState().cleanupPending,undefined);nodeAssert.equal(f.factor,1);nodeAssert.equal(f.gameObservers.size,1,'Confirmed1x retains hook ownership');
  f.switchTarget();await flush();nodeAssert.equal(f.scripts.filter((s:any)=>s.kind==='cleanup').length,1);nodeAssert.equal(f.factor,1);nodeAssert.equal(f.owner.getGameSpeedState(),null);nodeAssert.equal(f.gameObservers.size,0);nodeAssert.equal(f.wakeObservers.size,0);results.push('uncertain target retained; actual Y1x resets once, hook ownership survives until global switch DISABLE');
 }
 if(!resetOnly&&!sleepOnly){
  const f=create();await pending(f);f.switchTarget();await flush();nodeAssert.equal(f.hooked,false);nodeAssert.equal(f.scripts.filter((s:any)=>s.kind==='cleanup').length,1);nodeAssert.equal(f.factor,2,'Target cleanup never changes shared factor');nodeAssert.equal(f.owner.getGameSpeedState(),null);nodeAssert.equal(f.gameObservers.size,0);results.push('global game switch consumes exact uncertain target with DISABLE only');
 }
 if(!resetOnly&&!sleepOnly){
  const f=create();await pending(f);f.setInventory(true,false);f.exitTarget();await flush();nodeAssert.equal(f.scripts.length,1);nodeAssert.equal(f.owner.getGameSpeedState(),null);nodeAssert.equal(f.gameObservers.size,0);results.push('verified target exit returns ownership without sending a command');
 }
 if(!resetOnly&&!sleepOnly){
  const f=create();await pending(f);f.replaceBirth();f.switchTarget();await flush();nodeAssert.equal(f.scripts.length,1);nodeAssert.equal(f.owner.getGameSpeedState(),null);results.push('PID reuse cannot disable a different process instance');
 }
 if(!resetOnly&&!sleepOnly){
  const f=create();await pending(f);f.setInventory(false);f.switchTarget();await flush();nodeAssert.equal(f.scripts.length,1);nodeAssert.equal(f.owner.getGameSpeedState().cleanupPending,true);for(let i=0;i<100;i++)f.switchTarget();await flush();nodeAssert.equal(f.scripts.length,1);results.push('unreadable inventory retains ownership; repeated notifications do not retry');
 }
 if(!resetOnly&&!sleepOnly){
  const f=create();await pending(f);f.setCleanupFails(true);f.switchTarget();await flush();nodeAssert.equal(f.scripts.length,2);nodeAssert.equal(f.owner.getGameSpeedState().cleanupPending,true);for(let i=0;i<100;i++)f.switchTarget();await flush();nodeAssert.equal(f.scripts.length,2);f.setCleanupFails(false);nodeAssert.equal((await f.owner.cleanupOwnedSpeedTarget()).ok,true);nodeAssert.equal(f.owner.getGameSpeedState(),null);results.push('uncertain cleanup refusal retains owner and explicit retry never repeats old apply');
 }
 if(!resetOnly&&!sleepOnly){
  const f=create();f.setUncertain(false);const normal=await f.intent('2');nodeAssert.equal(normal.applied,true);nodeAssert.equal(f.owner.getGameSpeedState().factor,2);nodeAssert.equal(f.owner.getGameSpeedState().cleanupPending,undefined);nodeAssert.equal((await f.owner.cleanupOwnedSpeedTarget()).ok,true);nodeAssert.equal(f.hooked,false);nodeAssert.equal(f.owner.getGameSpeedState(),null);nodeAssert.equal(f.gameObservers.size,0);nodeAssert.equal(f.wakeObservers.size,0);results.push('normal successful session uses original targeted cleanup and releases observers');
 }
 if(!resetOnly&&!sleepOnly){
  const f=create();await pending(f);const before=f.scripts.length;nodeAssert.equal((await f.owner.clearGameSpeed(999,'user-reset')).skipped,true);nodeAssert.equal(f.scripts.length,before);nodeAssert.equal(f.owner.getGameSpeedState().cleanupPending,true);results.push('wrong target reset preserves uncertain ownership and never dispatches');
 }
 if(sleepOnly){
  const selected=process.argv.find(a=>a.startsWith('--sleep-mode='))?.slice('--sleep-mode='.length),all=['pending-ready','unknown-ready','late-old-ready','missed-ready','duplicate-ready','manual-power-boundary','mirror-power-boundary'];
  const confirmed=['confirmed-session-interrupted-inventory','confirmed-session-reselected','confirmed-session-same-generation','confirmed-session-missing-receipt','confirmed-session-inventory-transport-failed'];
  const continuation=['same-generation-after-zero-dispatch','same-generation-before-zero-dispatch','same-generation-missing-receipt','same-generation-inventory-unknown','same-generation-inventory-rejected','same-generation-inventory-absent','coalesced-ready-retained-lease','coalesced-ready-zero-dispatch','coalesced-ready-missing-receipt','coalesced-ready-inventory-unconfirmed','native-retired-inventory',...confirmed];
  const retiredReads=['held-inventory-releases-before-reply','held-power-releases-before-reply','held-inventory-ignores-abort','held-power-ignores-abort','same-scope-readmission','dispatched-cleanup-retains-receipt','target-change-retained-read','target-change-waits-ready','reentrant-ready-during-read-abort','retained-lease-reentrant-readmission'];
  const directReads=['direct-power-ready-successor','direct-power-fence-recovery'];
  const manualReads=['page-action-admission','manual-direct-fence','manual-delayed-ready','manual-same-scope-readmission','manual-incomplete-ready','native-cleanup-denied-before-dispatch','native-apply-denied-before-dispatch'];
  nodeAssert(!selected||selected==='startup-cleanup-readback'||selected==='settled-cleanup-crosses-suspend'||selected==='lost-cleanup-new-generation'||selected==='native-retired-exit'||all.includes(selected)||continuation.includes(selected)||retiredReads.includes(selected)||directReads.includes(selected)||manualReads.includes(selected),'Unknown exact sleep cleanup boundary');
  const modes=selected?[selected]:all,measurements:any[]=[];
  for(const mode of modes){
   if(mode==='startup-cleanup-readback'){
    const intake={reads:0,failures:0,firstEmpty:true};
    const newReceipt={done:true,reads:0,intake};
    const listRace=create(false,false,false,false,newReceipt);
    const returnOldList=listRace.holdRead('shell.pendingCleanupCompletions');
    const stopListRace=listRace.owner.startSpeedCleanupReadback();
    try{
     await flush();
     nodeAssert.equal(listRace.readEntrances,1);
     const notice=listRace.powerEvents.get('shell.cleanupReceiptChanged');
     nodeAssert.equal(typeof notice,'function');
     notice({});notice({});
     returnOldList();await flush();
     nodeAssert.equal(intake.reads,2,'a receipt notice arriving before an empty startup reply owns one new list read');
     nodeAssert.equal(newReceipt.reads,1);
     nodeAssert.equal(listRace.powerEvents.has('shell.cleanupReceiptChanged'),false);
     nodeAssert.equal(listRace.scripts.length,0);
    }finally{returnOldList();stopListRace();}
    for(const failures of [1,2]){
     const proof={done:true,reads:0,intake:{reads:0,failures}};
     const f=create(false,false,false,false,proof);
     const stop=f.owner.startSpeedCleanupReadback();
     try{
      await flush();
      nodeAssert.equal(proof.intake.reads,2,'one retry when the initial receipt list could not be read');
      nodeAssert.equal(proof.reads,Number(failures===1));
      if(failures===2){
       f.emitPower(true,true,true);await flush();
       nodeAssert.equal(proof.intake.reads,3);
       nodeAssert.equal(proof.reads,1);
      }
      nodeAssert.equal(f.shared.getSharedPowerLifecycleDiagnostics().subscriberCount,0);
      nodeAssert.equal(f.scripts.length,0);
     }finally{stop();}
    }
    const f=create();
    const late=f.holdRead('shell.readCleanupCompletion');
    const stop=f.owner.startSpeedCleanupReadback();
    try{
     await flush();
     nodeAssert.equal(f.owner.getGameSpeedState()?.cleanupPending,true);
     nodeAssert.equal(f.readEntrances,1);
     f.powerEvents.get('shell.cleanupReceiptChanged')?.({});
     f.emitPower(false,true,true);await flush();
     nodeAssert.equal(f.readAborts,1);
     f.replaceBirth();late();await flush();
     nodeAssert.equal(f.owner.getGameSpeedState()?.cleanupPending,true);
     f.emitPower(true);await flush();
     nodeAssert.equal(f.owner.getGameSpeedState(),null);
     nodeAssert.equal(f.shared.getSharedPowerLifecycleDiagnostics().subscriberCount,0);
     nodeAssert.equal(f.scripts.length,0);
    }finally{stop();}
    const proofState={done:false,reads:0};
    const sameReady=create(false,false,false,false,proofState);
    const oldExitRead=sameReady.holdRead('process.identity');
    const stopSameReady=sameReady.owner.startSpeedCleanupReadback();
    try{
     await flush();
     nodeAssert.equal(proofState.reads,1);
     nodeAssert.equal(sameReady.readEntrances,1);
     proofState.done=true;
     const notice=sameReady.powerEvents.get('shell.cleanupReceiptChanged');
     nodeAssert.equal(typeof notice,'function');
     notice({});notice({});await flush();
     nodeAssert.equal(proofState.reads,1,'notices coalesce behind the active read');
     oldExitRead();await flush();
     nodeAssert.equal(proofState.reads,2,'exactly one readback in the same Ready scope');
     nodeAssert.equal(sameReady.owner.getGameSpeedState(),null);
     nodeAssert.equal(sameReady.powerEvents.has('shell.cleanupReceiptChanged'),false);
     nodeAssert.equal(sameReady.scripts.length,0);
    }finally{stopSameReady();}
    const missedProof={done:false,reads:0};
    const missedNotice=create(false,false,false,false,missedProof);
    const finishOldRead=missedNotice.holdRead('process.identity');
    const stopMissedNotice=missedNotice.owner.startSpeedCleanupReadback();
    try{
     await flush();
     nodeAssert.equal(missedProof.reads,1);
     missedProof.done=true;
     missedNotice.shared.requestSharedPowerLifecycleReconcile('fixture-missed-cleanup-notice');
     await flush();
     nodeAssert.equal(missedProof.reads,1,'public recheck coalesces behind the in-flight lookup');
     finishOldRead();await flush();
     nodeAssert.equal(missedProof.reads,2,'same-scope public readback recovers a lost cleanup notice');
     nodeAssert.equal(missedNotice.owner.getGameSpeedState(),null);
     nodeAssert.equal(missedNotice.scripts.length,0);
    }finally{finishOldRead();stopMissedNotice();}
    const republishedProof={done:false,reads:0};
    const republished=create(false,false,false,false,republishedProof);
    const initial=republished.emitPower(true,true,false,false);
    const returnRetiredRead=republished.holdRead('shell.readCleanupCompletion',undefined,true);
    const stopRepublished=republished.owner.startSpeedCleanupReadback();
    try{
     await flush();
     nodeAssert.equal(republished.readEntrances,1);
     nodeAssert.equal(republished.owner.getGameSpeedState()?.cleanupPending,true);
     republishedProof.done=true;
     republished.deliverPower({...initial,publicationRevision:initial.publicationRevision+1});
     await flush();
     nodeAssert.equal(republishedProof.reads,1,'new publication must read completion before the old reply');
     nodeAssert.equal(republished.readAborts,1);
     nodeAssert.equal(republished.owner.getGameSpeedState(),null);
     returnRetiredRead();await flush();
     nodeAssert.equal(republishedProof.reads,2);
     nodeAssert.equal(republished.owner.getGameSpeedState(),null);
     nodeAssert.equal(republished.scripts.length,0);
     nodeAssert.equal(republished.shared.getSharedPowerLifecycleDiagnostics().subscriberCount,0);
    }finally{returnRetiredRead();stopRepublished();}
    const nestedProof={done:false,reads:0};
    const nested=create(false,false,false,false,nestedProof);
    let releaseCurrent:(()=>void)|undefined;
    const releaseOld=nested.holdRead('shell.readCleanupCompletion',()=>{
     releaseCurrent=nested.holdRead('shell.readCleanupCompletion');
     nested.emitCoalescedReady();
    });
    const stopNested=nested.owner.startSpeedCleanupReadback();
    try{
     await flush();
     nodeAssert.equal(nested.readEntrances,1);
     nestedProof.done=true;
     nested.emitCoalescedReady();await flush();
     nodeAssert.equal(nested.readAborts,1);
     nodeAssert.equal(nested.readEntrances,2);
     nodeAssert.equal(nestedProof.reads,0,'the interrupted Ready cannot start another read behind the newer Ready');
     nodeAssert.equal(nested.owner.getGameSpeedState()?.cleanupPending,true);
     nodeAssert(releaseCurrent);releaseCurrent();await flush();
     nodeAssert.equal(nestedProof.reads,1);
     nodeAssert.equal(nested.owner.getGameSpeedState(),null);
     nodeAssert.equal(nested.scripts.length,0);
    }finally{releaseOld();releaseCurrent?.();stopNested();}
    for(const proof of [true,'not_dispatched'] as const){
    const settled=create(false,false,false,false,proof);
    const stopSettled=settled.owner.startSpeedCleanupReadback();
    try{
     await flush();
     nodeAssert.equal(settled.owner.getGameSpeedState(),null);
     nodeAssert.equal(settled.shared.getSharedPowerLifecycleDiagnostics().subscriberCount,0);
     nodeAssert.equal(settled.scripts.length,0);
    }finally{stopSettled();}
    }
    results.push(mode);continue;
   }
   if(mode==='native-apply-denied-before-dispatch'){
    const f=create(false,false,true);f.setUncertain(false);
    const refuse=f.holdDispatch(),old=f.intent('2');await flush();
    nodeAssert.equal(f.owner.getGameSpeedState()?.cleanupPending,true);
    f.emitPower(false,true,true);f.emitPower(true);
    refuse(new FixtureIpcRemoteError('hardware writes were blocked before process dispatch'));await old;await flush();
    nodeAssert.equal(f.owner.getGameSpeedState(),null,'definitely unsubmitted apply must release its provisional owner');
    nodeAssert.equal(f.shared.getSharedPowerLifecycleDiagnostics().subscriberCount,0);
    nodeAssert.deepEqual(f.scripts,[],'new Ready cannot replay the rejected click');
    nodeAssert.equal((await f.intent('2')).applied,true,'a new click can apply in the admitted scope');
    nodeAssert.deepEqual(f.scripts.map(s=>s.kind),['apply']);
    const manual=create(false,false,true);manual.setUncertain(false);
    const apply=()=>manual.owner.applyGameSpeed(222,2,{pid:222,processCreated:'222007'},'user-factor');
    const rejectOriginal=manual.holdDispatch(),oldManual=apply();await flush();
    nodeAssert.equal(manual.owner.getGameSpeedState()?.cleanupPending,true);
    rejectOriginal(new FixtureIpcRemoteError('shell.run original power publication expired'));
    nodeAssert.equal((await oldManual).ok,false);
    nodeAssert.equal(manual.owner.getGameSpeedState(),null,'Native publication denial proves no dispatch');
    nodeAssert.equal(manual.scripts.length,0);
    nodeAssert.equal((await apply()).ok,true);
    nodeAssert.equal(manual.scripts[0].publication,1);
    results.push(mode);continue;
   }
   if(mode==='pending-ready'){
    const f=create();await pending(f);await flush();f.setInventory(true,false);
    unknownExits.set(f.owner,true);f.switchTarget();await flush();
    nodeAssert.equal(f.owner.getGameSpeedState()?.pid,222,'name-filtered absence cannot retire a PID whose exit is unconfirmed');
    nodeAssert.equal(f.scripts.length,1);
    unknownExits.delete(f.owner);f.emitPower(false,true,true);f.emitPower(true);await flush();
    nodeAssert.equal(f.owner.getGameSpeedState(),null);nodeAssert.equal(f.scripts.length,1);

    const g=create();await pending(g);await flush();g.setInventory(true,false);
    const release=g.holdRead('process.identity');g.switchTarget();await flush();
    nodeAssert.equal(g.readEntrances,1);
    g.emitPower(false,true,true);release();await flush();
    nodeAssert.equal(g.readAborts,1);nodeAssert.equal(g.owner.getGameSpeedState()?.pid,222);
    g.emitPower(true);await flush();
    nodeAssert.equal(g.owner.getGameSpeedState(),null);nodeAssert.equal(g.scripts.length,1);
   }
   if(mode==='lost-cleanup-new-generation'){
    for(const confirmed of [false,true]){
     const f=create();
     if(confirmed){f.setUncertain(false);nodeAssert.equal((await f.intent('2')).applied,true);}else await pending(f);
     await flush();const lost=f.holdDispatch();f.switchTarget();await flush();
     nodeAssert.deepEqual(f.scripts.map(s=>s.kind),['apply','cleanup']);
     f.emitPower(false,true,true);const ready=f.emitPower(true);
     lost(Error('lost cleanup result'));await flush();
     f.deliverPower(ready);await flush();
     nodeAssert.deepEqual(f.scripts.map(s=>s.kind),['apply','cleanup'],'a new power generation must not replay an uncertain DISABLE');
     nodeAssert.equal(f.owner.getGameSpeedState()?.pid,222);
     f.replaceBirth();f.emitPower(false,true,true);f.emitPower(true);await flush();
     nodeAssert.equal(f.owner.getGameSpeedState(),null,'a fresh identity read can retire the old owner on PID reuse');
     nodeAssert.deepEqual(f.scripts.map(s=>s.kind),['apply','cleanup']);
     nodeAssert.equal(f.shared.getSharedPowerLifecycleDiagnostics().subscriberCount,0);
    }
    results.push(mode);continue;
   }
   if(mode==='settled-cleanup-crosses-suspend'){
    for(const confirmed of [false,true])for(const retired of [false,true,'lost','late'] as const){
     const f=create(false,false,false,retired);
     if(confirmed){f.setUncertain(false);nodeAssert.equal((await f.intent('2')).applied,true);}else await pending(f);
     const reply=f.holdDispatch();f.switchTarget();await flush();
     nodeAssert.deepEqual(f.scripts.map(s=>s.kind),['apply','cleanup']);
     f.emitPower(false,true,true);reply();await flush();
     nodeAssert.equal(f.hooked,false);
     if(retired==='late'){
      nodeAssert.equal(f.owner.getGameSpeedState()?.pid,222,'missing receipt retains the original owner');
      f.setInventory(false);
     }
     else nodeAssert.equal(f.owner.getGameSpeedState(),null,'a completed targeted cleanup must settle its old lease during suspend');
     f.emitPower(true);await flush();
     nodeAssert.equal(f.owner.getGameSpeedState(),null,'the next Ready can read the late completion without dispatch');
     nodeAssert.deepEqual(f.scripts.map(s=>s.kind),['apply','cleanup']);
     nodeAssert.equal(f.shared.getSharedPowerLifecycleDiagnostics().subscriberCount,0);
    }
    results.push(mode);continue;
   }
   if(mode==='native-cleanup-denied-before-dispatch'){
    for(const readyBeforeRefusal of [true,false]){
     const f=create(false,true);await pending(f);await flush();
     const refuse=f.holdDispatch();
     f.emitPower(false,true,true);f.emitPower(true);await flush();
     nodeAssert.equal(f.inventoryReads,1);nodeAssert.equal(f.scripts.length,1);nodeAssert(f.hooked);
     f.emitPower(false);const earlyReady=readyBeforeRefusal?f.emitPower(true):null;
     refuse(new FixtureIpcRemoteError('shell.run user intent expired before dispatch'));await flush();
     if(!earlyReady){nodeAssert.equal(f.scripts.length,1);nodeAssert(f.owner.getGameSpeedState()?.cleanupPending);}
     const latest=earlyReady??f.emitPower(true);await flush();
     f.deliverPower(latest);await flush();
     nodeAssert.deepEqual(f.scripts.slice(1).map(s=>[s.kind,s.powerSequence]),[['cleanup',latest.observedNotificationSequence]],'known unsubmitted cleanup must continue exactly once on the next admitted scope');
     nodeAssert.equal(f.factor,2);nodeAssert.equal(f.hooked,false);nodeAssert.equal(f.owner.getGameSpeedState(),null);
     nodeAssert.equal(f.shared.getSharedPowerLifecycleDiagnostics().subscriberCount,0);
    }
    results.push(mode);continue;
   }
   if(mode==='retained-lease-reentrant-readmission'){
    const f=create();
    let restored:any;
    const observed:any[]=[];
    const early=f.shared.onSharedPowerLifecycle((state:any)=>{
     if(!state.notificationPending||!restored)return;
     f.overridePowerReply(restored);
     f.deliverPower(restored);
    });
    try{
     await pending(f);await flush();
     const late=f.shared.onSharedPowerLifecycle((state:any)=>observed.push(state));
     try{
      const before=f.shared.getSharedPowerLifecycle();
      const reads=f.inventoryReads;
      restored={...before,publicationRevision:before.publicationRevision+2};
      f.deliverPower({...before,publicationRevision:before.publicationRevision+1,notificationPending:true});await flush();
      nodeAssert(observed.every(state=>!state.notificationPending),'the older denial must not reach later subscribers');
      nodeAssert(f.shared.getSharedPowerLifecycle().admissionRevision>before.admissionRevision);
      nodeAssert.equal(f.inventoryReads,reads+1,'current Ready after a hidden denial must reconcile the retained lease');
      nodeAssert.deepEqual(f.scripts.map(s=>s.kind),['apply','cleanup']);
      nodeAssert.equal(f.hooked,false);
      f.deliverPower(restored);await flush();
      nodeAssert.equal(f.scripts.length,2,'duplicate Ready does not repeat cleanup');
      nodeAssert.equal(f.owner.getGameSpeedState(),null);
     }finally{late();}
    }finally{early();}
    nodeAssert.equal(f.shared.getSharedPowerLifecycleDiagnostics().subscriberCount,0);
    results.push(mode);continue;
   }
   if(mode==='manual-incomplete-ready'){
    const f=create();f.setUncertain(false);
    const ready=f.emitPower(true,true,false,false);
    const release=f.holdRead('power.lifecycle');
    const off=f.shared.onSharedPowerLifecycle(()=>{});
    try{
     await flush();nodeAssert.equal(f.readEntrances,1);
     f.overridePowerReply({...ready,publicationRevision:undefined});
     const apply=()=>f.owner.applyGameSpeed(222,2,undefined,'user-factor');
     nodeAssert.equal((await apply()).ok,false,'a direct response cannot admit a manual action before the public source');
     nodeAssert.equal(f.scripts.length,0);
     f.overridePowerReply(undefined);f.deliverPower(ready);release();await flush();
     nodeAssert.equal((await apply()).ok,true);
     nodeAssert.deepEqual(f.scripts.map((s:any)=>s.kind),['apply']);
     nodeAssert.equal((await f.owner.cleanupOwnedSpeedTarget()).ok,true);
    }finally{f.overridePowerReply(undefined);off();release();await flush();nodeAssert.equal(f.powerTimers.size,0);}
    results.push(mode);continue;
   }
   if(mode==='manual-same-scope-readmission'){
    const f=create();f.setUncertain(false);
    const apply=(factor:number)=>f.owner.applyGameSpeed(222,factor,{pid:222,processCreated:'222007'},'user-factor');
    nodeAssert.equal((await apply(2)).ok,true);await flush();
    for(const action of [()=>apply(4),()=>f.owner.clearGameSpeed(222,'user-reset')]){
     const old=f.shared.getSharedPowerLifecycle();nodeAssert(old);
     const release=f.holdDetection(),work=action();await flush();
     f.deliverPower({...old,notificationPending:true,publicationRevision:old.publicationRevision+1});await flush();
     nodeAssert.equal(f.shared.getSharedPowerLifecycle().notificationPending,true);
     f.deliverPower({...old,publicationRevision:old.publicationRevision+2});await flush();
     const current=f.shared.getSharedPowerLifecycle();
     nodeAssert.equal(current.notificationPending,false);
     nodeAssert.equal(current.observedNotificationSequence,old.observedNotificationSequence);
     nodeAssert(current.admissionRevision>old.admissionRevision);
     f.overridePowerReply(current);release();
     nodeAssert.equal((await work).ok,false,'a revoked manual action cannot dispatch after same-scope readmission');
     nodeAssert.equal(f.scripts.length,1);
    }
    nodeAssert.equal((await f.owner.clearGameSpeed(222,'user-reset')).ok,true);
    nodeAssert.deepEqual(f.scripts.map(s=>s.kind),['apply','reset']);
    nodeAssert.equal((await f.owner.cleanupOwnedSpeedTarget()).ok,true);
    nodeAssert.equal(f.shared.getSharedPowerLifecycleDiagnostics().subscriberCount,0);
    nodeAssert.equal(f.powerEvents.size,0);nodeAssert.equal(f.powerTimers.size,0);
    results.push(mode);continue;
   }
   if(manualReads.includes(mode)){
    const f=create();f.setUncertain(false);
    const apply=(factor:number)=>f.owner.applyGameSpeed(222,factor,undefined,'user-factor');
    nodeAssert.equal((await apply(2)).ok,true);await flush();
    const ready=f.emitPower(true);await flush();
    const release=f.holdDetection(),click=apply(4);await flush();
    const late=mode==='manual-delayed-ready',suspend=f.emitPower(false,true,true,late);
    if(late)f.overridePowerReply(ready);
    release();
    nodeAssert.equal((await click).ok,false,'a newer suspend must retire the old click before dispatch');
    f.overridePowerReply(undefined);await flush();
    nodeAssert.equal(f.scripts.length,1,'the old click never reaches the shell');
    const observed=f.shared.getSharedPowerLifecycle();
    nodeAssert.equal(observed?.observedNotificationSequence,suspend.observedNotificationSequence,'a manual preflight must share an unseen native suspend');
    nodeAssert.equal(observed?.hardwareWritesAllowed,false);
    const resumed=f.emitPower(true,true,false,false);f.firePowerRetry();await flush();
    nodeAssert.equal(f.shared.getSharedPowerLifecycle()?.observedNotificationSequence,resumed.observedNotificationSequence);
    nodeAssert.equal(f.scripts.filter(s=>s.kind==='apply').length,1,'Ready must not replay the old click');
    nodeAssert.equal((await apply(4)).ok,true,'a fresh click works in the confirmed scope');
    nodeAssert.equal(f.scripts.filter(s=>s.kind==='apply').at(-1)?.powerSequence,resumed.observedNotificationSequence);
    nodeAssert.equal((await f.owner.cleanupOwnedSpeedTarget()).ok,true);
    nodeAssert.equal(f.shared.getSharedPowerLifecycleDiagnostics().subscriberCount,0);
    nodeAssert.equal(f.powerEvents.size,0);nodeAssert.equal(f.powerTimers.size,0);
    results.push(mode);continue;
   }
   if(directReads.includes(mode)){
    const f=create();await pending(f);await flush();
    const release=f.holdRead('power.lifecycle');
    const prior=f.emitCoalescedReady();await flush();
    nodeAssert.equal(f.readEntrances,1);
    nodeAssert.equal(f.scripts.length,1,'no cleanup was submitted before the read');
    const closed=mode==='direct-power-fence-recovery';
    let next=f.emitPower(!closed,true,closed,false);
    release();await flush();
    if(closed){
     const observed=f.shared.getSharedPowerLifecycle();
     nodeAssert.equal(observed?.generation,next.generation,'the direct write check must publish the missed native fence');
     nodeAssert.equal(observed?.hardwareWritesAllowed,false);
     nodeAssert.equal(f.scripts.length,1,'a blocked receipt authorizes zero cleanup');
     nodeAssert.equal(f.owner.getGameSpeedState()?.cleanupPending,true);
     next=f.emitPower(true,true,false,false);
     f.firePowerRetry();await flush();
    }
    const calls=f.scripts.filter(s=>s.kind==='cleanup');
    nodeAssert.equal(calls.length,1,'the original cleanup must continue once after the newer direct read');
    nodeAssert.equal(calls[0].powerSequence,next.observedNotificationSequence);
    nodeAssert.equal(calls[0].suspendSerial,next.suspendSerial);
    f.deliverPower(prior);f.deliverPower(next);await flush();
    nodeAssert.equal(f.scripts.length,2);nodeAssert.equal(f.factor,2);
    nodeAssert.equal(f.owner.getGameSpeedState(),null);nodeAssert.equal(f.hooked,false);
    nodeAssert.equal(f.shared.getSharedPowerLifecycleDiagnostics().subscriberCount,0);
    nodeAssert.equal(f.powerEvents.size+f.powerTimers.size,0);
    results.push(mode);continue;
   }
   if(mode==='target-change-waits-ready'){
    const f=create();await pending(f);await flush();
    const reads=f.inventoryReads;
    f.emitPower(false);f.switchTarget();await flush();
    nodeAssert.equal(f.inventoryReads,reads,'a changed target cannot start cleanup during a public fence');
    nodeAssert.equal(f.scripts.filter(s=>s.kind==='cleanup').length,0);
    const ready=f.emitPower(true);await flush();
    const calls=f.scripts.filter(s=>s.kind==='cleanup');
    nodeAssert.equal(calls.length,1);nodeAssert.equal(calls[0].powerSequence,ready.observedNotificationSequence);
    nodeAssert.equal(f.owner.getGameSpeedState(),null);nodeAssert.equal(f.shared.getSharedPowerLifecycleDiagnostics().subscriberCount,0);
    results.push(mode);continue;
   }
   if(retiredReads.includes(mode)){
    const f=create();let offEarlier=()=>{};
    if(mode==='same-scope-readmission')offEarlier=f.shared.onSharedPowerLifecycle((state:any)=>{
     if(state.notificationPending)f.deliverPower({...state,notificationPending:false,publicationRevision:state.publicationRevision+1});
    });
    await pending(f);await flush();
    const dispatched=mode==='dispatched-cleanup-retains-receipt';
    const fail=dispatched?f.holdDispatch():undefined;
    let nestedReady:any;
    const release=dispatched?undefined:f.holdRead(mode.startsWith('held-power-')?'power.lifecycle':'proc.identities',
     mode==='reentrant-ready-during-read-abort'?()=>{nestedReady=f.emitCoalescedReady();}:undefined,mode.endsWith('ignores-abort'));
    try{
     const first=mode==='target-change-retained-read'?f.emitPower(true):f.emitCoalescedReady();
     if(mode==='target-change-retained-read')f.switchTarget();
     await flush();
     nodeAssert.equal(f.readEntrances,dispatched?0:1);
     nodeAssert.equal(f.scripts.filter(s=>s.kind==='cleanup').length,dispatched?1:0);
     // Presentation-only publication has no revocation authority.
     f.deliverPower({...first,publicationRevision:first.publicationRevision+1});await flush();
     nodeAssert.equal(f.readAborts,0);
     const next=mode==='same-scope-readmission'?first:f.emitCoalescedReady();
     if(mode==='same-scope-readmission'){
      f.deliverPower({...first,notificationPending:true,publicationRevision:first.publicationRevision+2});
      offEarlier();
     }
     await flush();
     const calls=f.scripts.filter(s=>s.kind==='cleanup');
     nodeAssert.equal(calls.length,1,'the current cleanup must reach its original owner before the old read replies');
     if(mode==='reentrant-ready-during-read-abort')nodeAssert(nestedReady&&nestedReady.suspendSerial>next.suspendSerial);
     nodeAssert.equal(calls[0].suspendSerial,dispatched?first.suspendSerial:(nestedReady??next).suspendSerial);
     nodeAssert.equal(f.readAborts,dispatched?0:1);
     if(dispatched){
      fail!(Error('inert lost cleanup receipt'));await flush();
      nodeAssert.equal(f.scripts.filter(s=>s.kind==='cleanup').length,1);
      nodeAssert.equal(f.owner.getGameSpeedState()?.cleanupPending,true);
      f.setInventory(true,false);nodeAssert((await f.owner.cleanupOwnedSpeedTarget()).ok);
     }else{release!();await flush();nodeAssert.equal(f.scripts.filter(s=>s.kind==='cleanup').length,1);}
     nodeAssert.equal(f.factor,2);nodeAssert.equal(f.owner.getGameSpeedState(),null);
     nodeAssert.equal(f.shared.getSharedPowerLifecycleDiagnostics().subscriberCount,0);
     nodeAssert.equal(f.powerEvents.size,0);nodeAssert.equal(f.powerTimers.size,0);
     results.push(mode);continue;
    }finally{offEarlier();release?.();fail?.(Error('inert fixture finished'));await flush();}
   }
   if(mode==='mirror-power-boundary'){
    const f=create();f.setUncertain(false);
    f.setNotificationPending(true);
    await nodeAssert.rejects(f.intent('2'),/SPEED_MIRROR_POWER_NOT_READY/);
    nodeAssert.equal(f.scripts.length,0);
    f.setNotificationPending(false);
    const stop=f.shared.onSharedPowerLifecycle(()=>{}), prior=f.emitPower(true);
    const firstRead=f.holdRead('power.lifecycle'),early=f.intent('2');await flush();
    nodeAssert.equal(f.readEntrances,1);
    const replacement={...prior,publicationRevision:prior.publicationRevision+1};
    f.overridePowerReply(replacement);f.deliverPower(replacement);firstRead();
    await nodeAssert.rejects(early,/SPEED_MIRROR_POWER_NOT_READY/);
    nodeAssert.equal(f.scripts.length,0);
    f.overridePowerReply(undefined);stop();
    const release=f.holdDetection(),applying=f.intent('2');await flush();
    const ready=f.emitCoalescedReady();release();
    await nodeAssert.rejects(applying,/SPEED_MIRROR_POWER_NOT_READY/);
    nodeAssert.equal(f.scripts.length,0);
    nodeAssert.equal((await f.intent('2')).applied,true);
    nodeAssert.deepEqual(f.scripts.map(x=>[x.kind,x.powerSequence,x.suspendSerial]),[['apply',ready.observedNotificationSequence,ready.suspendSerial]]);
    const metadata={...ready,publicationRevision:ready.publicationRevision+1};
    const releaseReset=f.holdDetection(),resetting=f.intent('1');await flush();
    f.overridePowerReply(metadata);f.deliverPower(metadata);releaseReset();
    await nodeAssert.rejects(resetting,/SPEED_MIRROR_POWER_NOT_READY/,'metadata-only publication must retire the old Decky reset');
    nodeAssert.equal(f.scripts.length,1);nodeAssert.equal(f.factor,2);
    nodeAssert.equal((await f.intent('1')).applied,true);
    nodeAssert.deepEqual(f.scripts.slice(1).map(x=>[x.kind,x.publication]),[['reset',metadata.publicationRevision]]);
    f.overridePowerReply(undefined);
    const next=f.emitCoalescedReady();
    nodeAssert.equal((await f.intent('2')).applied,true);
    nodeAssert.equal((await f.intent('1')).applied,true);
    nodeAssert.deepEqual(f.scripts.slice(2).map(x=>[x.kind,x.powerSequence,x.suspendSerial,x.publication]),[
      ['apply',next.observedNotificationSequence,next.suspendSerial,next.publicationRevision],
      ['reset',next.observedNotificationSequence,next.suspendSerial,next.publicationRevision],
    ]);
    nodeAssert.equal((await f.owner.cleanupOwnedSpeedTarget()).ok,true);
    nodeAssert.equal(f.wakeObservers.size,0);
    results.push(mode);continue;
   }
   if(mode==='page-action-admission'){
    const f=create(),stop=f.shared.onSharedPowerLifecycle(()=>{});let owns=true;
    try{
     const initial=f.emitPower(true);await flush();
     const old=f.owner.captureSpeedActionAdmission(()=>owns);nodeAssert(old?.current());
     const fresh={...initial,publicationRevision:initial.publicationRevision+1};
     f.overridePowerReply(fresh);f.deliverPower(fresh);
     const target={pid:222,processCreated:'222007'};
     const apply=(admission:any)=>f.owner.applyGameSpeed(222,2,target,'user-factor',admission);
     nodeAssert.equal((await apply(old)).ok,false);nodeAssert.equal(f.scripts.length,0);
     const admission=f.owner.captureSpeedActionAdmission(()=>owns);nodeAssert(admission?.current());
     nodeAssert.equal((await apply(admission)).ok,true);
     nodeAssert.deepEqual(f.scripts.map(x=>[x.kind,x.publication]),[['apply',fresh.publicationRevision]]);
     owns=false;
     const stale=await f.owner.clearGameSpeed(222,'user-reset',admission);
     nodeAssert.equal(stale.ok,false);nodeAssert.equal(f.scripts.length,1);nodeAssert.equal(f.factor,2);
     owns=true;
     nodeAssert.equal((await f.owner.clearGameSpeed(222,'user-reset',admission)).ok,true);
     nodeAssert.deepEqual(f.scripts.map(x=>[x.kind,x.publication]),[['apply',fresh.publicationRevision],['reset',fresh.publicationRevision]]);
    }finally{stop();}
    results.push(mode);continue;
   }
   if(mode==='manual-power-boundary'){
    const f=create();f.setUncertain(false);
    const apply=()=>f.owner.applyGameSpeed(222,2,{pid:222,processCreated:'222007'},'user-factor');
    const reset=()=>f.owner.clearGameSpeed(222,'user-reset');
    f.setNotificationPending(true);
    nodeAssert.equal((await apply()).ok,false,'pending notification must deny direct apply even with the retained Ready phase');
    nodeAssert.equal(f.scripts.length,0);
    f.setNotificationPending(false);
    const releaseApply=f.holdDetection(),applying=apply();await flush();
    const afterApply=f.emitCoalescedReady();releaseApply();
    nodeAssert.equal((await applying).ok,false,'old apply must not execute in a new same-generation suspend scope');
    nodeAssert.equal(f.scripts.length,0);
    nodeAssert.equal((await apply()).ok,true);
    nodeAssert.deepEqual(f.scripts.map(x=>[x.kind,x.powerSequence,x.suspendSerial]),[['apply',afterApply.observedNotificationSequence,afterApply.suspendSerial]]);
    const beforeMetadata=f.shared.getSharedPowerLifecycle();
    const refreshed={...beforeMetadata,publicationRevision:beforeMetadata.publicationRevision+1};
    const releaseMetadata=f.holdDetection(),metadataReset=reset();await flush();
    f.overridePowerReply(refreshed);f.deliverPower(refreshed);releaseMetadata();
    nodeAssert.equal((await metadataReset).ok,false,'metadata-only publication retires the old reset');
    nodeAssert.equal(f.scripts.length,1);nodeAssert.equal(f.factor,2);
    nodeAssert.equal((await reset()).ok,true);
    nodeAssert.deepEqual(f.scripts.slice(1).map(x=>[x.kind,x.publication]),[['reset',refreshed.publicationRevision]]);
    f.overridePowerReply(undefined);
    f.emitPower(true);await flush();
    nodeAssert.equal((await apply()).ok,true);
    const resetBaseline=f.scripts.length;
    const unknown=f.emitPower(true,false);await flush();
    nodeAssert.equal((await reset()).ok,false,'Unknown Ready must not release a manual reset');
    nodeAssert.equal(f.factor,2);
    f.emitPower(true);await flush();
    const releaseReset=f.holdDetection(),resetting=reset();await flush();
    const afterReset=f.emitCoalescedReady();releaseReset();
    nodeAssert.equal((await resetting).ok,false,'old reset must not execute in a new same-generation suspend scope');
    f.deliverPower(unknown);await flush();
    nodeAssert.equal(f.scripts.length,resetBaseline,'old clicks must not be replayed by Ready');
    nodeAssert.equal((await reset()).ok,true);
    nodeAssert.deepEqual(f.scripts.slice(resetBaseline).map(x=>[x.kind,x.powerSequence,x.suspendSerial,x.publication]),[['reset',afterReset.observedNotificationSequence,afterReset.suspendSerial,afterReset.publicationRevision]]);
    nodeAssert.equal(f.factor,1);
    nodeAssert.equal((await f.owner.cleanupOwnedSpeedTarget()).ok,true);
    nodeAssert.equal(f.wakeObservers.size,0);
    results.push(mode);continue;
   }
   if(mode==='coalesced-ready-retained-lease'){
    const f=create(true);await pending(f);await flush();
    const before=f.shared.getSharedPowerLifecycle();nodeAssert(before);
    const reads=f.inventoryReads;
    f.deliverPower({...before,publicationRevision:before.publicationRevision+1});await flush();
    nodeAssert.equal(f.inventoryReads,reads,'metadata-only publication is not a cleanup wake');
    const next=f.emitCoalescedReady();await flush();
    nodeAssert.equal(next.generation,before.generation);
    nodeAssert.equal(next.observedNotificationSequence,before.observedNotificationSequence);
    nodeAssert(next.suspendSerial>before.suspendSerial);
    nodeAssert.deepEqual(f.scripts.slice(1).map(s=>[s.kind,s.suspendSerial]),[['cleanup',next.suspendSerial]],'the first coalesced wake must reconcile the retained lease');
    f.deliverPower(next);await flush();
    nodeAssert.equal(f.inventoryReads,reads+1);nodeAssert.equal(f.scripts.length,2);
    nodeAssert.equal(f.factor,2);nodeAssert.equal(f.hooked,false);
    nodeAssert.equal(f.owner.getGameSpeedState(),null);nodeAssert.equal(f.gameObservers.size,0);
    nodeAssert.equal(f.shared.getSharedPowerLifecycleDiagnostics().subscriberCount,0);
    nodeAssert.equal((await f.owner.applyGameSpeed(222,2,{pid:222,processCreated:'222007'},'user-factor')).reason,'unconfirmed');
    nodeAssert.equal(f.owner.getGameSpeedState().cleanupPending,true);
    await flush();
    const second=f.emitCoalescedReady();await flush();
    nodeAssert.equal(second.generation,next.generation);
    nodeAssert(second.suspendSerial>next.suspendSerial);
    nodeAssert.deepEqual(f.scripts.map(s=>[s.kind,s.suspendSerial]),[
      ['apply',before.suspendSerial],['cleanup',next.suspendSerial],
      ['apply',next.suspendSerial],['cleanup',second.suspendSerial],
    ],'a new lease must not inherit cleanup deduplication from the previous lease');
    f.deliverPower(second);await flush();
    nodeAssert.equal(f.scripts.length,4);
    nodeAssert.equal(f.hooked,false);
    nodeAssert.equal(f.shared.getSharedPowerLifecycleDiagnostics().subscriberCount,0);
    results.push(mode);continue;
   }
   if(mode==='native-retired-exit'){
    const retirement={next:false,exit:false},f=create(false,false,false,false,false,retirement);
    await pending(f);await flush();const reads=f.inventoryReads;
    f.setInventory(true,false);retirement.exit=true;
    const old=f.emitCoalescedReady();await flush();
    nodeAssert.equal(f.inventoryReads,reads+1);
    nodeAssert.equal(f.owner.getGameSpeedState()?.cleanupPending,true,'retired exit evidence keeps the lease');
    f.deliverPower(old);await flush();
    nodeAssert.equal(f.inventoryReads,reads+1);
    const next=f.emitPower(true);await flush();
    nodeAssert.equal(next.generation,old.generation);
    nodeAssert.equal(next.suspendSerial,old.suspendSerial);
    nodeAssert.equal(f.inventoryReads,reads+2,'new Ready retries a retired exact exit read');
    nodeAssert.equal(f.owner.getGameSpeedState(),null);
    nodeAssert.equal(f.scripts.length,1,'confirmed exact exit settles without dispatching cleanup');
    results.push(mode);continue;
   }
   if(mode==='native-retired-inventory'){
    const retirement={next:false},f=create(false,false,false,false,false,retirement);
    await pending(f);await flush();const reads=f.inventoryReads;
    retirement.next=true;
    const old=f.emitCoalescedReady();await flush();
    nodeAssert.equal(f.inventoryReads,reads+1);
    nodeAssert.equal(f.scripts.length,1,'native-retired inventory must not submit cleanup');
    nodeAssert.equal(f.owner.getGameSpeedState()?.cleanupPending,true);
    f.deliverPower(old);await flush();
    nodeAssert.equal(f.inventoryReads,reads+1,'duplicate Ready does not retry retired inventory');
    const next=f.emitPower(true);await flush();
    nodeAssert.equal(next.generation,old.generation);
    nodeAssert.equal(next.suspendSerial,old.suspendSerial);
    nodeAssert.equal(f.inventoryReads,reads+2,'new sequence may retry a retired read without requiring another suspend');
    nodeAssert.equal(f.scripts.filter(s=>s.kind==='cleanup').length,1);
    nodeAssert.equal(f.owner.getGameSpeedState(),null);
    results.push(mode);continue;
   }
   if(mode==='coalesced-ready-inventory-unconfirmed'){
    const f=create();await pending(f);await flush();const reads=f.inventoryReads;
    f.setInventory(false);
    const old=f.emitCoalescedReady();await flush();
    nodeAssert.equal(f.inventoryReads,reads+1);
    nodeAssert.equal(f.scripts.length,1,'Unknown inventory must not submit cleanup');
    nodeAssert.equal(f.owner.getGameSpeedState()?.cleanupPending,true);
    f.setInventory(true);
    f.deliverPower(old);f.emitPower(true);await flush();
    nodeAssert.equal(f.inventoryReads,reads+1,'Duplicate Ready and sequence-only changes must not retry an unknown read');
    const next=f.emitCoalescedReady();await flush();
    nodeAssert.equal(next.generation,old.generation);
    nodeAssert.deepEqual(f.scripts.slice(1).map(s=>[s.kind,s.suspendSerial]),[['cleanup',next.suspendSerial]],'A new suspend can reconcile a previous zero-dispatch attempt');
    nodeAssert.equal(f.inventoryReads,reads+2);nodeAssert.equal(f.factor,2);nodeAssert.equal(f.hooked,false);
    nodeAssert.equal(f.owner.getGameSpeedState(),null);nodeAssert.equal(f.gameObservers.size,0);
    nodeAssert.equal(f.shared.getSharedPowerLifecycleDiagnostics().subscriberCount,0);
    results.push(mode);continue;
   }
   if(mode==='coalesced-ready-zero-dispatch'||mode==='coalesced-ready-missing-receipt'){
    const f=create();await pending(f);await flush();const reads=f.inventoryReads;
    const dispatched=mode==='coalesced-ready-missing-receipt';
    const oldRead=dispatched?undefined:f.holdInventory(),oldDispatch=dispatched?f.holdDispatch():undefined;
    f.emitPower(false,true,true);const old=f.emitPower(true);await flush();
    nodeAssert.equal(f.inventoryReads,reads+1);
    nodeAssert.equal(f.scripts.filter(s=>s.kind==='cleanup').length,dispatched?1:0);
    const next=f.emitCoalescedReady(),currentRead=dispatched?undefined:f.holdInventory();
    if(dispatched){oldDispatch!(Error('fixture: cleanup reply lost'));}else{f.setInventory(true,false);oldRead!();}
    await flush();
    nodeAssert.equal(f.owner.getGameSpeedState()?.cleanupPending,true,'retired cleanup must retain the exact owner');
    nodeAssert.equal(f.inventoryReads,reads+(dispatched?1:2),'only zero-dispatch work can reconcile on coalesced Ready');
    if(currentRead){nodeAssert.equal(f.scripts.filter(s=>s.kind==='cleanup').length,0);f.setInventory(true);currentRead();await flush();}
    f.deliverPower({...old,publicationRevision:next.publicationRevision+1});f.deliverPower(next);await flush();
    const calls=f.scripts.filter(s=>s.kind==='cleanup');
    nodeAssert.equal(calls.length,1,'exactly one cleanup dispatch for the retained lease');
    nodeAssert.equal(calls[0].suspendSerial,dispatched?old.suspendSerial:next.suspendSerial);
    nodeAssert.equal(f.factor,2);
    if(dispatched){nodeAssert.equal(f.hooked,true);f.setInventory(true,false);nodeAssert((await f.owner.cleanupOwnedSpeedTarget()).ok);}else{nodeAssert.equal(f.hooked,false);}
    nodeAssert.equal(f.owner.getGameSpeedState(),null);nodeAssert.equal(f.shared.getSharedPowerLifecycleDiagnostics().subscriberCount,0);
    results.push(mode);continue;
   }
   if(confirmed.includes(mode)){
    const f=create();f.setUncertain(false);
    nodeAssert.equal((await f.intent('2')).applied,true);await flush();
    nodeAssert.equal(f.owner.getGameSpeedState().cleanupPending,undefined);
    if(mode==='confirmed-session-missing-receipt'){
     const reject=f.holdDispatch();f.switchTarget();await flush();
     nodeAssert.equal(f.scripts.filter(s=>s.kind==='cleanup').length,1);
     f.invalidateGameRead();f.emitPower(false,true,true);await flush();reject(Error('lost cleanup receipt'));await flush();
     f.emitPower(true);await flush();f.finishGameRead();await flush();
     nodeAssert.equal(f.scripts.filter(s=>s.kind==='cleanup').length,1,'Submitted confirmed cleanup cannot be replayed on Ready');
     nodeAssert.equal(f.owner.getGameSpeedState().factor,2);
     f.setInventory(true,false);nodeAssert.equal((await f.owner.cleanupOwnedSpeedTarget()).ok,true);
     nodeAssert.equal(f.readinessObservers.size,0);nodeAssert.equal(f.wakeObservers.size,0);
     results.push(mode);continue;
    }
    const release=f.holdInventory();f.switchTarget();await flush();
    nodeAssert.equal(f.inventoryReads,1);
    if(mode==='confirmed-session-inventory-transport-failed'){
     release(Error('fixture: process identity IPC failed while Ready'));await flush();
     nodeAssert.equal(f.scripts.filter(s=>s.kind==='cleanup').length,0,'failed identity read cannot dispatch cleanup');
     nodeAssert.equal(f.owner.getGameSpeedState().factor,2);
     f.switchTarget();await flush();nodeAssert.equal(f.inventoryReads,1,'same power boundary must not loop on IPC failure');
     f.invalidateGameRead();f.emitPower(false,true,true);f.emitPower(true);await flush();
     nodeAssert.equal(f.inventoryReads,1,'new Ready must wait for the exact game observation');
     f.finishGameRead();await flush();
     nodeAssert.equal(f.scripts.filter(s=>s.kind==='cleanup').length,1,'later confirmed wake must recover failed pre-dispatch identity read');
     nodeAssert.equal(f.owner.getGameSpeedState(),null);nodeAssert.equal(f.hooked,false);
     nodeAssert.equal(f.shared.getSharedPowerLifecycleDiagnostics().subscriberCount,0);
     results.push(mode);continue;
    }
    f.invalidateGameRead();f.emitPower(false,true,mode!=='confirmed-session-same-generation');await flush();
    f.setInventory(true,false);release();await flush();f.setInventory(true,true);
    nodeAssert.equal(f.scripts.filter(s=>s.kind==='cleanup').length,0);
    nodeAssert.equal(f.hooked,true);
    f.emitPower(true);await flush();
    nodeAssert.equal(f.scripts.filter(s=>s.kind==='cleanup').length,0,'Ready alone does not prove the old target is no longer selected');
    const reselected=mode==='confirmed-session-reselected';
    f.finishGameRead(reselected);await flush();
    if(reselected){
     nodeAssert.equal(f.scripts.filter(s=>s.kind==='cleanup').length,0,'Fresh reselection must preserve the confirmed hook');
     nodeAssert.equal(f.owner.getGameSpeedState().factor,2);
     f.switchTarget();await flush();
    }
    nodeAssert.equal(f.scripts.filter(s=>s.kind==='cleanup').length,1,'Ready must finish the interrupted confirmed speed cleanup');
    nodeAssert.equal(f.owner.getGameSpeedState(),null);nodeAssert.equal(f.hooked,false);
    nodeAssert.equal(f.readinessObservers.size,0);nodeAssert.equal(f.wakeObservers.size,0);
    results.push(mode);continue;
   }
   if(continuation.includes(mode)){
    const f=create();await pending(f);await flush();const reads=f.inventoryReads;
    const uncertain=mode==='same-generation-missing-receipt';
    const unknownInventory=mode==='same-generation-inventory-unknown';
    const rejectedInventory=mode==='same-generation-inventory-rejected';
    const absentInventory=mode==='same-generation-inventory-absent';
    const released=uncertain?undefined:f.holdInventory(),reject=uncertain?f.holdDispatch():undefined;
    f.emitPower(false,true,true);f.emitPower(true);await flush();
    nodeAssert.equal(f.inventoryReads,reads+1);nodeAssert.equal(f.scripts.length,uncertain?2:1);
    f.emitPower(false);
    const during=mode==='same-generation-before-zero-dispatch'||uncertain||rejectedInventory;
    let next=during?f.emitPower(true):null;
    if(unknownInventory)f.setInventory(false);
    if(absentInventory)f.setInventory(true,false);
    if(released)released(rejectedInventory?Error('fixture: process identity read interrupted by sleep'):undefined);else reject!(Error('fixture: submitted cleanup receipt lost'));
    await flush();
    if(!during){nodeAssert.equal(f.scripts.length,1);nodeAssert.equal(f.owner.getGameSpeedState()?.cleanupPending,true,'a retired read cannot clear the matching process lease');if(unknownInventory||absentInventory)f.setInventory(true);next=f.emitPower(true);await flush();}
    const calls=f.scripts.filter((s:any)=>s.kind==='cleanup');
    nodeAssert.equal(calls.length,1,'same-generation successor must dispatch exactly one owned cleanup');
    if(uncertain){nodeAssert.equal(f.inventoryReads,reads+1);nodeAssert.equal(f.owner.getGameSpeedState().cleanupPending,true);nodeAssert.equal(f.hooked,true);}
    else{nodeAssert.equal(calls[0].powerSequence,next!.observedNotificationSequence);nodeAssert.equal(f.owner.getGameSpeedState(),null);nodeAssert.equal(f.hooked,false);nodeAssert.equal(f.shared.getSharedPowerLifecycleDiagnostics().subscriberCount,0);}
    nodeAssert.equal(f.factor,2);
    for(let i=0;i<25;i++)f.deliverPower(next);await flush();nodeAssert.equal(f.scripts.length,2);
    measurements.push({mode,cleanupCommands:1,inventoryReads:f.inventoryReads-reads,retainedForUnknownReceipt:uncertain});results.push(mode);
    continue;
   }
   const f=create();await pending(f);await flush();nodeAssert.equal(f.wakeObservers.size,1);const before=f.inventoryReads;
   const old=f.emitPower(false,mode!=='unknown-ready',true);await flush();
   nodeAssert.equal(f.inventoryReads,before,'unadmitted Ready must not consume the only automatic speed cleanup attempt');
   nodeAssert.equal(f.owner.getGameSpeedState().cleanupPending,true);nodeAssert.equal(f.scripts.length,1);nodeAssert.equal(f.factor,2);
   const ready=f.emitPower(true,true,false,mode!=='missed-ready');
   if(mode==='late-old-ready'){f.deliverPower(old);f.deliverPower({...ready,generation:ready.generation-1,publicationRevision:old.publicationRevision-1,observedNotificationSequence:old.observedNotificationSequence-1});}
   if(mode==='missed-ready')f.firePowerRetry();
   await flush();nodeAssert.equal(f.scripts.filter((s:any)=>s.kind==='cleanup').length,1,'admitted same-generation Ready must release original speed cleanup debt');
   if(mode==='duplicate-ready')for(let i=0;i<100;i++)f.deliverPower(ready);await flush();
   nodeAssert.equal(f.factor,2,'sleep cleanup never resets global factor');nodeAssert.equal(f.hooked,false);nodeAssert.equal(f.owner.getGameSpeedState(),null);nodeAssert.equal(f.gameObservers.size,0);nodeAssert.equal(f.wakeObservers.size,0);nodeAssert.equal(f.powerEvents.size,0);nodeAssert.equal(f.powerTimers.size,0);nodeAssert.equal(f.shared.getSharedPowerLifecycleDiagnostics().subscriberCount,0);nodeAssert.equal(f.scripts.length,2);
   measurements.push({mode,cleanupCommands:1,applyCommands:1,globalFactor:f.factor,sharedResources:0});results.push('shared power '+mode+' retains and releases original cleanup debt');
  }
  console.log(JSON.stringify({speedSharedPowerMeasurements:measurements}));
 }

 const report={status:'PASS_UNCERTAIN_OWNERSHIP_ORIGINAL_OWNER_LEAF',canonicalConsumer:'tools/speedhack_selftest.ts',selection:sleepOnly?'uncertain-ownership/sleep-pending-cleanup':resetOnly?'uncertain-ownership/reset-after-uncertain':'uncertain-ownership',skippedOwnershipCases:sleepOnly?8:resetOnly?7:0,cases:results.length,results,realWindowsShell:0,realInjection:0,newPollingTimers:0,limits:['Original production owner/adapter/API executed; file/process/native ports inert.','Global YMCC native exit cleanup has no implemented registration/consumer here; all exits remain unaccepted.','No full CPP/type/Full/build/package/install or old6/13 group rerun.']};
 const artifact=process.argv.find(a=>a.startsWith('--artifact-root='))?.slice('--artifact-root='.length);nodeAssert(artifact);nodeFs.writeFileSync(nodePath.join(artifact,'RESULT.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
}

(uncertainOwnershipOnly ? mainUncertainOwnership() : blocklistStorm ? mainBlocklistStorm() : main()).catch((error) => {
  console.error(error);
  process.exit(1);
});
