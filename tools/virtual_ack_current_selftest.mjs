import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {withMotionOutput,calibrationFixtureChildEnvironment,calibrationToolchainPreamble} from './fixtures/hc_reviewed_calibration/toolchain.mjs';

const repo=path.resolve(import.meta.dirname,'..'), workspace=path.resolve(repo,'../../..');
const vcvars=process.env.YMCC_VCVARS64 || 'C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat';
assert.equal(process.argv.length,2);
await withMotionOutput(workspace,undefined,async out=>{
  const opts={cwd:out,env:calibrationFixtureChildEnvironment(out),encoding:'utf8',windowsHide:true,timeout:180000};
  const source=path.join(repo,'native/main.cpp'),before=fs.readFileSync(source);
  // Reuse the production DOM oracle and current scanner in both slots. No historical comparison or cost.
  const extract=`import sys
sys.path.insert(0,sys.argv[1])
from virtual_ack_parser_contract_selftest import header,REPO
src=(REPO/'native/main.cpp').read_bytes().decode('utf-8-sig')
sys.stdout.buffer.write(header(src,src).encode('utf-8'))`;
  const h=execFileSync(path.join(workspace,'Environment/Toolchains/python-embed/3.13.17/python.exe'),
    ['-I','-B','-c',extract,import.meta.dirname],opts);
  const headers=['game_feedback_receipt.h','input_host_compact_frame_reply.h','touch_haptic_dispatch.h'];
  for(const name of headers)fs.copyFileSync(path.join(repo,'native',name),path.join(out,name));
  fs.writeFileSync(path.join(out,'extracted.hpp'),'#include "game_feedback_receipt.h"\n#include "input_host_compact_frame_reply.h"\n'+h);
  fs.copyFileSync(path.join(repo,'deps/json/json.hpp'),path.join(out,'json.hpp'));
  fs.copyFileSync(path.join(import.meta.dirname,'virtual_ack_parser_contract_selftest.cpp'),path.join(out,'fixture.cpp'));
  for(const flags of ['/O2 /DNDEBUG /MT','/Od /RTC1 /D_DEBUG /D_ITERATOR_DEBUG_LEVEL=2 /MTd']){
    fs.writeFileSync(path.join(out,'build.cmd'),calibrationToolchainPreamble(vcvars)+
      'cl /nologo /std:c++20 /utf-8 /EHsc /fp:precise /DYMCC_CURRENT_ACK_ONLY '+flags+' fixture.cpp /Fe:ack.exe\r\nexit /b %errorlevel%\r\n');
    execFileSync('cmd.exe',['/d','/c','build.cmd'],opts);
    const r=JSON.parse(execFileSync(path.join(out,'ack.exe'),['verify'],opts));
    assert(r.pass && r.cases>=65536 && r.candidateFalseAccepts===0 && r.originalFalseAccepts===0);
    assert(fs.readFileSync(source).equals(before),'main.cpp drift');
    console.log(JSON.stringify({flags,cases:r.cases,checks:r.checks,currentVsDom:true}));
  }
});
