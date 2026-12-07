import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {extract} from './fixtures/legion_motion_consumer/extract_main.mjs';
import {calibrationToolchainPreamble} from './fixtures/hc_reviewed_calibration/toolchain.mjs';

const out=process.argv[2];
if(process.argv.length!==3||!path.isAbsolute(out)||fs.existsSync(out))throw Error('Pass a new absolute evidence directory');
const root=process.cwd();
fs.mkdirSync(out,{recursive:true});
const source=fs.readFileSync(path.join(root,'native','main.cpp'),'utf8');
const {code,...identity}=extract(source,'rogEnsureXboxFaceEnabled');
fs.writeFileSync(path.join(out,'win5-hide-rog-consumer.inc'),code);
fs.writeFileSync(path.join(out,'inputs.json'),JSON.stringify(identity,null,2));
const fixture=fileURLToPath(new URL('./fixtures/win5_hide_rog_retry.cpp',import.meta.url));
const vcvars='C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat';
fs.writeFileSync(path.join(out,'compile.cmd'),calibrationToolchainPreamble(vcvars)+
    `cl /nologo /std:c++20 /EHsc /utf-8 /I"${out}" /I"${path.join(root,'deps','json')}" "${fixture}" /Fe:fixture.exe\r\nexit /b %errorlevel%\r\n`);
const run=(bin,args,log)=>{
    const p=spawnSync(bin,args,{cwd:out,encoding:'utf8',timeout:90000,windowsHide:true});
    const text=(p.stdout||'')+(p.stderr||'');
    fs.writeFileSync(path.join(out,log),text);
    if(p.status!==0)throw Error(`${bin}: ${p.error?.message||p.status}\n${text}`);
    return text;
};
run(process.env.ComSpec||'cmd.exe',['/d','/c','compile.cmd'],'compile.log');
console.log(run(path.join(out,'fixture.exe'),[],'run.log').trim());
