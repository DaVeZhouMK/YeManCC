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
const source = fs.readFileSync('native/main.cpp','utf8');
const bindings = ['sgPlatformIsAlwaysOnAlwaysConnected', 'sgModernStandbyRepairCapability', 'sgHibernateState'].map(name => extract(source, name));
writeBinding({functions:bindings});
const out = fs.realpathSync(requested);
fs.writeFileSync(path.join(out,'test.cpp'),String.raw`
#include <windows.h>
#include <powrprof.h>
#include <cassert>
#include <atomic>
#include <optional>
#include <cstdio>
#include <cstring>
#include "json.hpp"
using json = nlohmann::json;
static SYSTEM_POWER_CAPABILITIES fixtureCaps{};
static bool fixtureCapsKnown=true;
static unsigned capsCalls=0;
static void (*afterCapsRead)()=nullptr;
static BOOLEAN mockCaps(PSYSTEM_POWER_CAPABILITIES value) {
    ++capsCalls;
    *value=fixtureCaps;
    const BOOLEAN known=fixtureCapsKnown?TRUE:FALSE;
    if(const auto hook=afterCapsRead) { afterCapsRead=nullptr; hook(); }
    return known;
}
static LSTATUS mockOpen(HKEY,LPCWSTR,DWORD,REGSAM,PHKEY){return ERROR_SUCCESS;}
static LSTATUS mockQuery(HKEY,LPCWSTR,LPDWORD,LPDWORD type,LPBYTE data,LPDWORD){*type=REG_DWORD;*reinterpret_cast<DWORD*>(data)=1;return ERROR_SUCCESS;}
static LSTATUS mockClose(HKEY){return ERROR_SUCCESS;}
#define GetPwrCapabilities mockCaps
#define RegOpenKeyExW mockOpen
#define RegQueryValueExW mockQuery
#define RegCloseKey mockClose
`+bindings.map(binding=>binding.code).join('\n')+String.raw`
int main(int argc, char** argv){
    if(argc==2 && std::strcmp(argv[1],"settings-first")==0){
        fixtureCaps.AoAc=TRUE;
        assert(sgHibernateState().at("modernStandbySupported")==true);
        assert(sgModernStandbyRepairCapability()==true&&capsCalls==1);
        std::puts("PASS: settings-first capability avoids bootstrap query");
        return 0;
    }
    if(argc==2 && std::strcmp(argv[1],"settings-during-bootstrap")==0){
        // Interleave the settings receipt after the old query captures classic.
        fixtureCaps.AoAc=FALSE;
        afterCapsRead=[] {
            fixtureCaps.AoAc=TRUE;
            assert(sgHibernateState().at("modernStandbySupported")==true);
        };
        assert(sgModernStandbyRepairCapability()==true&&capsCalls==2);
        assert(sgModernStandbyRepairCapability()==true&&capsCalls==2);
        std::puts("PASS: late bootstrap cannot overwrite settings capability");
        return 0;
    }
    assert(argc==1);
    // A transient bootstrap failure cannot disagree permanently with the
    // existing sleep page's later positively identified S0 capability.
    fixtureCapsKnown=false;
    assert(!sgModernStandbyRepairCapability().has_value());
    assert(!sgModernStandbyRepairCapability().has_value()&&capsCalls==1);
    fixtureCaps.AoAc=TRUE;
    assert(sgHibernateState().at("modernStandbySupported")==nullptr);
    assert(!sgModernStandbyRepairCapability().has_value()&&capsCalls==2);
    fixtureCapsKnown=true;
    assert(sgHibernateState().at("modernStandbySupported")==true);
    assert(sgModernStandbyRepairCapability()==true&&capsCalls==3);
    fixtureCapsKnown=false;
    assert(sgHibernateState().at("modernStandbySupported")==nullptr);
    assert(sgModernStandbyRepairCapability()==true&&capsCalls==4);
    fixtureCapsKnown=true;
    fixtureCaps.AoAc=FALSE;
    assert(sgHibernateState().at("modernStandbySupported")==false);
    assert(sgModernStandbyRepairCapability()==false&&capsCalls==5);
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
    std::puts("PASS: 14 capability projections and bootstrap failure recovery; Registry and Windows power APIs mocked");
}`);
const vc = String.raw`C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat`;
const compile = path.join(out,'compile.cmd');
fs.writeFileSync(compile,calibrationToolchainPreamble(vc)+
  `cl /nologo /std:c++20 /utf-8 /EHsc /W4 /WX /MT /I"${path.resolve('deps/json')}" test.cpp /Fe:test.exe\r\n`);
const env = {...process.env, TMP:out, TEMP:out, TMPDIR:out};
const testExe=path.join(out,'test.exe');
for(const [stage,exe,args] of [['compile','cmd.exe',['/d','/c','compile.cmd']],['run',testExe,[]],
    ['settings-first',testExe,['settings-first']],['settings-during-bootstrap',testExe,['settings-during-bootstrap']]]){
  const result=spawnSync(exe,args,{cwd:out,encoding:'utf8',env});
  fs.writeFileSync(path.join(out,stage+'.log'),(result.stdout??'')+(result.stderr??''));
  assert.equal(result.status,0,result.stdout||result.stderr||String(result.error));
  if(stage!=='compile') process.stdout.write(result.stdout);
}
for (const name of ['test.exe','test.obj']) fs.unlinkSync(path.join(out,name));
