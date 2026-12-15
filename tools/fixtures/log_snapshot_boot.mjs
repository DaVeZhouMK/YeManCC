// Replay the export boundary without assembling a Web release or opening a log.
import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const modes=['global','xbox','steam','xbox-steam'];
const states=[
  ['running','steam-startup','confirmed',27],
  ['power-retired','steam-startup','confirmed',27],
  ['already-claimed','claim','none',null],
  ['active-marked','active-boot','confirmed',null],
];
const scope='current-renderer-last-attempt;not-proof-of-hardware-application';

function validate(row,index){
  const mode=modes[Math.floor(index/states.length)];
  const [outcome,stage,claim,publication]=states[index%states.length];
  const {elapsedMs,stageMs}=row;
  assert(Number.isSafeInteger(elapsedMs)&&Number.isSafeInteger(stageMs)&&stageMs>=0&&stageMs<=elapsedMs);
  assert.deepEqual(row,{schema:1,attempt:1,publication,mode,sourceRevision:859,claim,outcome,stage,elapsedMs,stageMs});
}

export function verifyBootProjection(requests,raw){
  assert.equal(requests.length,modes.length*states.length);
  const cases=raw.trimEnd().split(/\r?\n/).map(line=>JSON.parse(line));
  assert.equal(cases.length,requests.length);
  for(const [index,{bootModeStartup}] of requests.entries()){
    validate(bootModeStartup,index);
    assert.deepEqual(cases[index],{bootModeStartup:{...bootModeStartup,scope}});
  }
  return {passed:cases.length,cases,scope:'Actual boot restore, settings export handler and Native projection. Inert app services and archive IPC.'};
}

export async function collectBootExports(){
  const {runtimeBundle}=await import('../boot_modes_fixture/harness.mjs');
  const {captureBootExport}=await import('../log_diagnostics_ui_selftest.mjs');
  const priorWindow=globalThis.window;
  const requests=[];
  const collect=async({boot,ports})=>{
    const count=ports.calls.length;
    const args=await captureBootExport(boot.getBootModeStartupEvidence);
    assert.equal(ports.calls.length,count,'Reading startup diagnostics invoked a boot service');
    validate(args.bootModeStartup,requests.length);
    assert(Buffer.byteLength(JSON.stringify(args))<=2048,'Oversized boot observation');
    requests.push(args);
  };
  try{
    for(const mode of modes){
      globalThis.window=new EventTarget();
      const instances=[];
      const fresh=async()=>{
        const runtime=await runtimeBundle(undefined,{inMemory:true});
        instances.push(runtime);
        runtime.ports.hooks.recoveryState={source:'main'};
        return runtime;
      };
      try{
        const a=await fresh();
        const doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
        Object.assign(doc,{boot:mode,bootEnabled:true,revision:859});
        a.ports.settings.extensions.bootModes=structuredClone(doc);
        const entered=Promise.withResolvers(),hold=Promise.withResolvers();
        let current=true;
        a.ports.hooks.steamStartupRead=async()=>{
          entered.resolve();
          await hold.promise;
          throw Error('Retired synthetic startup read');
        };
        const power={wire:{powerScope:[2,1,5],powerPublicationRevision:27},current:()=>current};
        const run=a.boot.restoreSelectedBootMode(power,new AbortController().signal);
        try{
          assert(await Promise.race([entered.promise.then(()=>true),run.then(()=>false)]),'Missing startup read');
          await collect(a);
        }finally{
          current=false;
          hold.resolve();
          await run;
        }
        await collect(a);
        const reopened=await fresh();
        Object.assign(reopened.ports.settings,structuredClone(a.ports.settings));
        await reopened.boot.restoreSelectedBootMode();
        await collect(reopened);
        assert(!reopened.ports.calls.some(row=>row.op==='startup.steam'),'Claim replayed at reopen');
        const active=await fresh();
        active.ports.settings.extensions.bootModes=structuredClone(doc);
        await active.boot.restoreSelectedBootMode();
        await collect(active);
      }finally{
        for(const {boot} of instances){
          boot.cancelBootModeLaunches();
          boot.cancelBootModeDeferredMouse();
        }
      }
    }
    return requests;
  }finally{
    if(priorWindow===undefined)delete globalThis.window;
    else globalThis.window=priorWindow;
  }
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  assert.deepEqual(process.argv.slice(2),['--collect']);
  console.log(JSON.stringify(await collectBootExports()));
}
