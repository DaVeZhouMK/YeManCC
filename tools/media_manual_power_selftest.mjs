import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const [requestedOut,vcvars,...extra]=process.argv.slice(2);
assert(!extra.length&&requestedOut&&vcvars&&path.isAbsolute(requestedOut)&&path.isAbsolute(vcvars)&&fs.existsSync(vcvars),
  'Expected an absolute output directory and compiler setup path');
const sourceRoot=path.dirname(root),mainline=path.dirname(sourceRoot);
const workspace=path.basename(sourceRoot)==='YeManCC-source'&&path.basename(mainline)==='Mainline'?path.dirname(mainline):root;
const inside=(base,child)=>{const rel=path.relative(base,child);return !path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep);};
const destination=path.resolve(requestedOut),parent=path.dirname(destination);
assert(inside(workspace,parent),'Fixture output must stay inside the workspace');
const realParent=fs.realpathSync(parent);
assert(inside(fs.realpathSync(workspace),realParent),'Fixture output parent resolves outside the workspace');
const out=path.join(realParent,path.basename(destination));
const q=p=>{assert(!/[\r\n"%]/.test(p),'Unsafe build command path');return `"${p}"`;};
q(vcvars);q(out);q(root);
fs.mkdirSync(out);
const paths=['native/main.cpp','native/sleep_power_state.h','native/shared_game_media_download_supervisor.h',
  'native/shared_game_media_download_queue.h','tools/fixtures/media_manual_power.cpp',
  'tools/media_manual_power_selftest.mjs'];
const pin=relative=>createHash('sha256').update(fs.readFileSync(path.join(root,relative))).digest('hex');
const pins=Object.fromEntries(paths.map(p=>[p,pin(p)]));
const main=fs.readFileSync(path.join(root,paths[0]),'utf8');
const ingress=[...main.matchAll(/^        if\(cmd=="gameMedia\.background"&&args\.is_object\(\)\)\{[\s\S]*?^        \}/gm)];
const handler=[...main.matchAll(/^    ipc_on\("gameMedia\.background", (\[\]\(const json& a\) -> json \{[\s\S]*?^    \})\);/gm)];
assert.equal(ingress.length,1);assert.equal(handler.length,1);
fs.writeFileSync(path.join(out,'media_manual_power_entry.inc'),`static void stamp(json& args){const std::string cmd="gameMedia.background";\n${ingress[0][0]}\n}\nstatic const auto background=${handler[0][1]};\n`);
const compile=['cl.exe','/nologo','/std:c++20','/EHsc','/MT','/utf-8','/showIncludes',
  ...[out,path.join(root,'native'),path.join(root,'deps/json')].map(p=>`/I${q(p)}`),
  q(path.join(root,'tools/fixtures/media_manual_power.cpp')),'/Fomedia_manual_power.obj','/Fe:fixture.exe','/link',
  'winhttp.lib','bcrypt.lib','shell32.lib','shlwapi.lib','ole32.lib','advapi32.lib','user32.lib','version.lib','crypt32.lib'];
fs.writeFileSync(path.join(out,'build.cmd'),`@echo off\r\ncall ${q(vcvars)}\r\nif errorlevel 1 exit /b %errorlevel%\r\n${compile.join(' ')}\r\n`);
function run(name,cmd,args){
  const r=spawnSync(cmd,args,{cwd:out,env:{...process.env,TEMP:out,TMP:out,TMPDIR:out},
    encoding:'utf8',timeout:120000,maxBuffer:8*1024*1024,windowsHide:true});
  fs.writeFileSync(path.join(out,`${name}.log`),(r.stdout??'')+(r.stderr??'')+(r.error?.message??''));
  return r;
}
const compileExit=run('build','cmd.exe',['/d','/v:off','/c','build.cmd']).status;
const behavior=compileExit===0?run('run',path.join(out,'fixture.exe'),[path.join(out,'isolated-queue')]):null;
const runExit=behavior?.status??null;
const drift=paths.filter(p=>pin(p)!==pins[p]);
const terminal=(behavior?.stdout??'').trimEnd().split(/\r?\n/).slice(-2);
const completionVerified=runExit===0&&!behavior.error&&terminal[0]==='MEDIA_LAUNCH_POWER_PASS durable-start durable-worker-session paused-retry'&&
  terminal[1]==='MEDIA_MANUAL_POWER_PASS';
const removedBuildFiles=[],cleanupErrors=[];
if(compileExit===0&&completionVerified&&!drift.length){
  for(const name of ['fixture.exe','media_manual_power.obj']){
    const file=path.join(out,name);
    try{
      assert(fs.lstatSync(file).isFile()&&path.relative(file,fs.realpathSync(file))==='','Unexpected build artifact identity');
      const bytes=fs.readFileSync(file);
      const sha256=createHash('sha256').update(bytes).digest('hex');
      fs.unlinkSync(file);
      removedBuildFiles.push({name,bytes:bytes.length,sha256});
    }catch(error){cleanupErrors.push({name,error:String(error)});}
  }
}
const result={compileExit,runExit,completionVerified,drift,pins,removedBuildFiles,cleanupErrors,
  scope:'Real Native IPC receiver and handler, Controller and disk Queue; inert shared power and no worker executable.'};
fs.writeFileSync(path.join(out,'RESULT.json'),JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result));
if(compileExit!==0||!completionVerified||drift.length||cleanupErrors.length)process.exitCode=1;
