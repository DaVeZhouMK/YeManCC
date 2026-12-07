// Compile the actual read-only Native projection with inert Windows API ports.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { extract } from './fixtures/legion_motion_consumer/extract_main.mjs';
import { calibrationToolchainPreamble } from './fixtures/hc_reviewed_calibration/toolchain.mjs';
import { preparePerformanceEvidence } from './fixtures/performance_entry_evidence.mjs';

assert(process.argv.length === 3 && !process.argv[2].startsWith('--'), 'Supply a fresh evidence directory');
const requested = path.resolve(process.argv[2]);
const writeBinding = preparePerformanceEvidence(requested,'source.json');
const binding = extract(fs.readFileSync('native/main.cpp','utf8'), 'sgHibernateState');
writeBinding(binding);
const out = fs.realpathSync(requested);
fs.writeFileSync(path.join(out,'test.cpp'),String.raw`
#include <windows.h>
#include <powrprof.h>
#include <cassert>
#include <cstdio>
#include "json.hpp"
using json = nlohmann::json;
static SYSTEM_POWER_CAPABILITIES fixtureCaps{};
static bool fixtureCapsKnown=true;
static BOOLEAN mockCaps(PSYSTEM_POWER_CAPABILITIES value) {*value=fixtureCaps;return fixtureCapsKnown?TRUE:FALSE;}
static LSTATUS mockOpen(HKEY,LPCWSTR,DWORD,REGSAM,PHKEY){return ERROR_SUCCESS;}
static LSTATUS mockQuery(HKEY,LPCWSTR,LPDWORD,LPDWORD type,LPBYTE data,LPDWORD){*type=REG_DWORD;*reinterpret_cast<DWORD*>(data)=1;return ERROR_SUCCESS;}
static LSTATUS mockClose(HKEY){return ERROR_SUCCESS;}
#define GetPwrCapabilities mockCaps
#define RegOpenKeyExW mockOpen
#define RegQueryValueExW mockQuery
#define RegCloseKey mockClose
`+binding.code+String.raw`
int main(){
    const auto check=[](bool s4,bool present,BYTE type,const json& expected){
        fixtureCaps.SystemS4=s4;fixtureCaps.HiberFilePresent=present;fixtureCaps.HiberFileType=type;
        const auto result=sgHibernateState();
        assert(result.at("fullS4Available")==expected);
        assert(result.at("enabled")==true&&result.at("enabledKnown")==true);
    };
    check(true,true,HIBERFILE_TYPE_FULL,true);
    check(true,true,HIBERFILE_TYPE_REDUCED,false);
    check(true,false,HIBERFILE_TYPE_NONE,false);
    check(false,true,HIBERFILE_TYPE_FULL,false);
    check(true,true,255,nullptr);
    fixtureCapsKnown=false;check(true,true,HIBERFILE_TYPE_FULL,nullptr);
    for (const bool known : {false,true}) {
        fixtureCapsKnown=known;
        for (const bool modern : {false,true}) for (const bool classic : {false,true}) {
            fixtureCaps.AoAc=modern;fixtureCaps.SystemS3=classic;
            const auto result=sgHibernateState();
            assert(result.at("modernStandbySupported")== (known ? json(modern) : json(nullptr)));
            assert(result.at("traditionalS3Supported")== (known ? json(classic) : json(nullptr)));
            assert(result.at("fullS4Available")== (known ? json(true) : json(nullptr)));
        }
    }
    std::puts("PASS: 14 capability projections; Registry and Windows power APIs mocked");
}`);
const vc = String.raw`C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat`;
const compile = path.join(out,'compile.cmd');
fs.writeFileSync(compile,calibrationToolchainPreamble(vc)+
  `cl /nologo /std:c++20 /utf-8 /EHsc /W4 /WX /MT /I"${path.resolve('deps/json')}" test.cpp /Fe:test.exe\r\n`);
const env = {...process.env, TMP:out, TEMP:out, TMPDIR:out};
for(const [stage,exe,args] of [['compile','cmd.exe',['/d','/c','compile.cmd']],['run',path.join(out,'test.exe'),[]]]){
  const result=spawnSync(exe,args,{cwd:out,encoding:'utf8',env});
  fs.writeFileSync(path.join(out,stage+'.log'),(result.stdout??'')+(result.stderr??''));
  assert.equal(result.status,0,result.stdout||result.stderr||String(result.error));
  if(stage==='run') process.stdout.write(result.stdout);
}
for (const name of ['test.exe','test.obj']) fs.unlinkSync(path.join(out,name));
