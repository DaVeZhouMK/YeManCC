import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

// Local rehearsals only. No remote, no tag and no writes to the source checkout.
const root = fs.realpathSync(fileURLToPath(new URL('../', import.meta.url)));
const [version, output, ...options] = process.argv.slice(2);
const strictVersion = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;
if (!strictVersion.test(version) || version.split('.').some(n => Number(n) > 65534) ||
    !output || !path.isAbsolute(output) || options.some(s => !s.startsWith('--exclude='))) {
  throw Error('Usage: node tools/new-local-release-candidate.mjs <version> <new absolute directory> [--exclude=exact-untracked-path ...]');
}
for (const key of ['GIT_DIR','GIT_INDEX_FILE','GIT_COMMON_DIR','GIT_WORK_TREE','GIT_OBJECT_DIRECTORY','GIT_ALTERNATE_OBJECT_DIRECTORIES']) {
  if (process.env[key]) throw Error('Clear ' + key + ' before freezing.');
}
const out = path.resolve(output);
const parent = fs.realpathSync(path.dirname(out));
const relative = path.relative(root, path.join(parent, path.basename(out)));
if (!relative || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep))) {
  throw Error('The rehearsal directory must be outside the source checkout.');
}
for (let p = path.dirname(out); ; p = path.dirname(p)) {
  if (fs.lstatSync(p).isSymbolicLink()) throw Error('Linked output directory: ' + p);
  if (path.dirname(p) === p) break;
}
fs.mkdirSync(out);
const candidate = path.join(out, 'candidate');
const log = fs.openSync(path.join(out, 'freeze.log'), 'wx');
const receipt = { status: 'FAIL', stage: 'source', root, candidate, version, github: 'NOT_RUN', build: 'NOT_RUN' };
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const save = (name, value) => fs.writeFileSync(path.join(out, name), JSON.stringify(value, null, 2) + '\n', {flag:'wx'});
const git = (cwd, ...args) => execFileSync('git', ['--no-optional-locks','-c','core.longpaths=true','-c','core.autocrlf=false',...args],
  { cwd, encoding:'utf8', windowsHide:true, maxBuffer:64*1024*1024, stdio:['ignore','pipe',log] });
const list = (cwd, ...args) => git(cwd, 'ls-files', '-z', ...args).split('\0').filter(Boolean).sort();
function check(cwd, name, ...args) {
  receipt.stage = name;
  fs.writeSync(log, '\n' + name + ' ' + cwd + '\n');
  execFileSync('pwsh', ['-NoProfile','-ExecutionPolicy','Bypass','-File',path.join(cwd,'tools',name),...args],
    {cwd,windowsHide:true,stdio:['ignore',log,log]});
}
function readVersion(dir, leaf) {
  const doc = JSON.parse(fs.readFileSync(path.join(dir,leaf),'utf8').replace(/^\uFEFF/,''));
  if (typeof doc.version !== 'string' || !strictVersion.test(doc.version)) throw Error('Invalid version in ' + leaf);
  return doc;
}
function verifyVersion() {
  const current = readVersion(root,'version.json').version;
  if (current !== readVersion(root,'package.json').version) throw Error('Source versions differ');
  const previous = current.split('.').map(Number);
  const delta = version.split('.').map((part,i) => Number(part) - previous[i]).find(v => v !== 0);
  if (!(delta > 0)) throw Error('Rehearsal version must be newer than ' + current);
  return current;
}
try {
  if (fs.realpathSync(git(root,'rev-parse','--show-toplevel').trim()) !== root) throw Error('Unexpected repository root');
  receipt.sourceVersion = verifyVersion();
  receipt.head = git(root,'rev-parse','HEAD').trim();
  receipt.stage = 'inventory';
  const index = git(root,'ls-files','--stage','-z');
  if (git(root,'ls-files','--unmerged','-z')) throw Error('Resolve unmerged files before freezing');
  const untracked = new Set(list(root,'--others','--exclude-standard'));
  const excluded = new Set(options.map(arg => arg.slice('--exclude='.length)));
  const inventory = () => list(root,'--cached','--others','--exclude-standard');
  const paths = inventory();
  // Report independent source failures together, before copying any files.
  const blockers = receipt.blockers = [];
  function block(stage, error) {
    blockers.push({stage,error});
    fs.writeSync(log, '\nBLOCKED ' + stage + ': ' + error + '\n');
  }
  for (const name of excluded) {
    if (!untracked.has(name) || list(root,'--cached','--',':(literal)'+name).length) {
      block('inventory','Only exact untracked files can be excluded: ' + name);
    }
  }
  for (const name of paths) {
    if (!excluded.has(name) && (name.startsWith('--') || path.isAbsolute(name) ||
        name.split('/').some(s => !s || s === '..' || s.toLowerCase() === '.git'))) {
      block('inventory','Review unexpected path: ' + name);
    }
  }
  for (const [tool,...args] of [
    ['verify-source-release-inputs.ps1'],
    ['ensure-fanhost-source-baseline.ps1','-DryRun'],
    ['test-release-generated-inputs.ps1','-EvidenceDir',path.join(out,'source-checks')]
  ]) {
    try { check(root,tool,...args); }
    catch (err) { block(tool,err.message); }
  }
  if (blockers.length) {
    receipt.stage = blockers[0].stage;
    throw Error(blockers.map(b => b.error).join('\n'));
  }
  const source = Object.create(null), deleted = [], drift = [];
  const inputs = {head:receipt.head,indexSha256:hash(index),excluded:[...excluded],deleted,source,drift};
  receipt.stage = 'copy';
  fs.mkdirSync(candidate);
  for (const name of paths) {
    if (excluded.has(name)) continue;
    const from = path.join(root,name);
    const info = fs.lstatSync(from,{throwIfNoEntry:false});
    if (!info) { deleted.push(name); continue; }
    if (!info.isFile() || path.relative(root,fs.realpathSync(from)) !== path.normalize(name)) throw Error('Not an ordinary source file: ' + name);
    const content = fs.readFileSync(from);
    source[name] = {bytes:content.length,sha256:hash(content)};
    const to = path.join(candidate,name);
    fs.mkdirSync(path.dirname(to),{recursive:true});
    fs.writeFileSync(to,content,{flag:'wx'});
  }
  receipt.stage = 'verify-copy';
  for (const [name, row] of Object.entries(source)) {
    const src = path.join(root,name);
    if (!fs.lstatSync(src,{throwIfNoEntry:false})?.isFile() || hash(fs.readFileSync(src)) !== row.sha256 ||
        hash(fs.readFileSync(path.join(candidate,name))) !== row.sha256) drift.push(name);
  }
  if (git(root,'rev-parse','HEAD').trim() !== receipt.head || git(root,'ls-files','--stage','-z') !== index ||
      JSON.stringify(paths) !== JSON.stringify(inventory()) || deleted.some(name => fs.existsSync(path.join(root,name)))) drift.push('git-inventory');
  save('inputs.json',inputs);
  if (drift.length) throw Error('Source changed during freeze: ' + drift.join(', '));
  if (verifyVersion() !== receipt.sourceVersion) throw Error('Source version changed during freeze');
  receipt.stage = 'rehearsal-version';
  for (const name of ['package.json','version.json']) {
    const doc = readVersion(candidate,name);
    if (doc.version !== receipt.sourceVersion) throw Error('Copied version differs: ' + name);
    doc.version = version;
    if (name === 'version.json') {
      doc.notes = 'Local release rehearsal only. Not for publication.';
      doc.sha256 = ''; doc.publishedAt = '';
      for (const key of ['packageBytes','buildId','nativeSha256','pluginSha256']) delete doc[key];
    }
    fs.writeFileSync(path.join(candidate,name),JSON.stringify(doc,null,2)+'\n');
  }
  const notes = 'docs/release-notes/v'+version+'.md';
  if (!Object.hasOwn(source,notes)) {
    fs.writeFileSync(path.join(candidate,notes),'# v'+version+' (local rehearsal only)\n\nNot for publication.\n',{flag:'wx'});
  }
  check(candidate,'verify-source-release-inputs.ps1');
  check(candidate,'verify-fanhost-source-baseline.ps1');
  receipt.stage = 'isolated-commit';
  git(candidate,'init','-q','-b','rehearsal');
  const names = [...new Set([...Object.keys(source),notes])].sort();
  const pathList = path.join(out,'paths.nul');
  fs.writeFileSync(pathList,names.join('\0')+'\0',{flag:'wx'});
  git(candidate,'--literal-pathspecs','add','-f','--pathspec-from-file='+pathList,'--pathspec-file-nul');
  if (JSON.stringify(list(candidate)) !== JSON.stringify(names)) throw Error('Staged paths differ from snapshot');
  git(candidate,'-c','user.name=Local Rehearsal','-c','user.email=local@invalid.local','commit','--no-gpg-sign','-qm','Local rehearsal v'+version+'; do not publish');
  receipt.commit = git(candidate,'rev-parse','HEAD').trim();
  receipt.tree = git(candidate,'rev-parse','HEAD^{tree}').trim();
  receipt.files = names.length;
  if (git(candidate,'remote').trim()) throw Error('Unexpected remote');
  check(candidate,'verify-fan-release-inputs.ps1','-ExpectedCommit',receipt.commit);
  receipt.stage='complete';
  receipt.status='LOCAL_CANDIDATE_FROZEN';
} catch (err) {
  receipt.error = err.message;
  process.exitCode = 1;
} finally {
  fs.closeSync(log);
  save('freeze.json',receipt);
  console.log(JSON.stringify(receipt));
}
