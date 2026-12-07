// Project only the reviewed game-rule changes onto the fixed 0.0.45 export.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { extract } from '../fixtures/legion_motion_consumer/extract_main.mjs';

const [frozen, mainline, privateNative] = process.argv.slice(2);
const sha = bytes => createHash('sha256').update(bytes).digest('hex').toUpperCase();
const inputs = {
  'main.cpp': 'BA3A900F5D318712D2C81704F458672D98429CB23F3FB020F6A1122D36D57CAD',
  'sleep_steam_recovery.h': '6B8E5A1739405BA56B37E5B9454E86F2BD674177FF542205219E8F80BFF962B4',
  'steam_game_link_runtime.h': 'F4E9F637D39AA9AB83CA3B675D05525FAA07CE469921718C7272466DFA917D9E',
};
const functions = {
  nativeGameRulesDiskStamp: 'b3df95daf1dbb61e8768b542feaec3a6dfe5181eabee2a10511c1fcb02fe46ce',
  nativeGameRulesDiskStampEquals: '7a9317e16cf03f6dc10d20e368a64fd8599c45863237e67974d73ce91f2913bf',
  sgReadRecognitionGameRulesImpl: '3c9fe4e213e984dc107c4aff9c09def5f3620dd51b5f0e1c80a44250b898297e',
  sgReadRecognitionGameRules: '06b4e2557114551d5e58faa2555352e826e2d873c74254acc237b0897f20d6db',
  nativeReadGameRulesSnapshotLocked: '63993e436c323b2156ab40e8386660710dec40f8e9c6f29868f69c9fd709a954',
  nativeReconcileGameRulesLocked: 'df02ed0f399a067c78ff72061c556eaa5a2414495dc19bed1ba929123f55c0b4',
  nativeValveTargetStillValid: 'c181e3a3da798c6e9402691cebb16fe8193e34c7c49848f8ace23e7dc072907b',
  captureGameRules: '0c6cca5e3727bd50e3fd59d23ba524a67551d4169eb4b66658788b4fb7ddbf8a',
  validate: '63d147646eaef6d561fc188df1b970b7b534323253ede4fd5492a6c9dde70a54',
};
const normalize = text => text.replaceAll('\r\n', '\n');
function pinned(source, name) {
  const text = normalize(extract(source, name).code);
  if (sha(text) !== functions[name].toUpperCase()) throw Error(`Reviewed function drift: ${name}`);
  return text;
}
const projected = {};
for (const [name, expected] of Object.entries(inputs)) {
  const bytes = fs.readFileSync(path.join(frozen, name));
  if (sha(bytes) !== expected) throw Error(`Frozen file drift: ${name}`);
  let text = bytes.toString('utf8');
  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  const source = fs.readFileSync(path.join(mainline, name), 'utf8');
  function replace(old, replacement) {
    if (text.split(old).length !== 2) throw Error(`Non-unique projection anchor in ${name}: ${old.slice(0, 80)}`);
    text = text.replace(old, () => replacement.replaceAll('\n', newline));
  }
  function port(symbol, prefix = '') { replace(extract(text, symbol).code, prefix + pinned(source, symbol)); }
  if (name === 'main.cpp') {
    const type = 'using NativeGameRulesDiskStamp = std::array<NativeGameRulesFileStamp, 4>;\nstatic NativeGameRulesDiskStamp g_gameRulesDiskStamp;';
    if (!normalize(source).includes(type)) throw Error('Reviewed stamp declaration changed');
    replace('static std::vector<NativeGameRulesFileStamp> g_gameRulesDiskStamp;', type);
    for (const symbol of ['nativeGameRulesDiskStamp', 'nativeGameRulesDiskStampEquals', 'nativeReadGameRulesSnapshotLocked',
      'nativeReconcileGameRulesLocked', 'nativeValveTargetStillValid']) port(symbol);
    port('sgReadRecognitionGameRules', pinned(source, 'sgReadRecognitionGameRulesImpl') + '\n\n');
  } else if (name === 'sleep_steam_recovery.h') {
    const member = '    std::shared_ptr<const NativeGameRulesSnapshot> snapshot;';
    if (extract(source, 'CaptureGameRules', 'struct').code.indexOf(member) < 0) throw Error('Reviewed shared snapshot member changed');
    const struct = extract(text, 'CaptureGameRules', 'struct').code;
    const oldMember = '    std::vector<std::wstring> excludes,whitelist,configured;';
    if (!struct.includes(oldMember)) throw Error('Frozen snapshot member missing');
    replace(struct, normalize(struct).replace(oldMember, member));
    port('captureGameRules');
    const uses = /\brules\.(excludes|whitelist|configured)\b/g;
    if ([...text.matchAll(uses)].length !== 9) throw Error('Frozen snapshot consumer count changed');
    text = text.replace(uses, 'rules.snapshot->$1');
  } else port('validate');
  projected[name] = Buffer.from(text);
}
if (privateNative) {
  const resolved = fs.realpathSync(privateNative);
  const run = path.dirname(resolved);
  const scratch = fs.realpathSync(path.resolve(mainline, '../../../../Scratch'));
  if (path.resolve(privateNative) !== resolved || path.basename(resolved) !== 'native' ||
      path.dirname(run) !== scratch || !/^CK3-SealedPair-[0-9a-f]{32}$/.test(path.basename(run))) {
    throw Error('Expected the private native directory of an owned sealed-pair build');
  }
  for (const [name, expected] of Object.entries(inputs)) {
    if (sha(fs.readFileSync(path.join(privateNative, name))) !== expected) throw Error(`Private baseline drift: ${name}`);
  }
  for (const [name, bytes] of Object.entries(projected)) fs.writeFileSync(path.join(privateNative, name), bytes);
}
console.log(JSON.stringify({ A: inputs, B: Object.fromEntries(Object.entries(projected).map(([name, bytes]) => [name, sha(bytes)])) }));
