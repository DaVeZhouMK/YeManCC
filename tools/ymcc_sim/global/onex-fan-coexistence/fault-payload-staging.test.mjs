import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {stageFaultPayload}from './fault-payload-staging.mjs';
import {createFixtureCaseScratch} from '../../../boot_modes_fixture/harness.mjs';
import {simulationCorePath} from '../release-host-environment.mjs';

function fixture(t){
 const {root,remove}=createFixtureCaseScratch(simulationCorePath('Workspace'));
 t.after(remove);
 const source=path.join(root,'source');fs.mkdirSync(source);
 fs.writeFileSync(path.join(source,'YeManFanHost.dll'),'original sealed host');
 fs.writeFileSync(path.join(source,'YeManFanBackend.dll'),'backend unchanged');
 fs.writeFileSync(path.join(source,'YeManFanHost.payload.json'),'original source manifest');
 return {root,source};
}
test('read-only original remains unchanged and a fresh fault output can be generated',t=>{const {root,source}=fixture(t),host=path.join(source,'YeManFanHost.dll');fs.chmodSync(host,0o444);const before=fs.readFileSync(host),mode=fs.statSync(host).mode,legacy=path.join(root,'legacy');fs.cpSync(source,legacy,{recursive:true});if(process.platform==='win32')assert.throws(()=>fs.writeFileSync(path.join(legacy,'YeManFanHost.dll'),'would overwrite'),e=>['EACCES','EPERM'].includes(e.code));const target=path.join(root,'fresh'),receipt=stageFaultPayload(source,target);assert.equal(receipt.copiedFiles,2);assert.equal(fs.existsSync(receipt.mutatorOutput),false);fs.writeFileSync(receipt.mutatorOutput,'new fault bytes',{flag:'wx'});assert.equal(fs.readFileSync(receipt.mutatorOutput,'utf8'),'new fault bytes');assert.deepEqual(fs.readFileSync(host),before);assert.equal(fs.statSync(host).mode,mode);for(const name of ['YeManFanBackend.dll','YeManFanHost.payload.json'])assert.deepEqual(fs.readFileSync(path.join(target,name)),fs.readFileSync(path.join(source,name)));});
test('existing or overlapping targets are refused before changing files',t=>{const{root,source}=fixture(t),target=path.join(root,'existing');fs.mkdirSync(target);fs.writeFileSync(path.join(target,'sentinel'),'kept');assert.throws(()=>stageFaultPayload(source,target),/FRESH_TARGET/);assert.throws(()=>stageFaultPayload(source,path.join(source,'nested')),/OVERLAPPING/);assert.throws(()=>stageFaultPayload(source,root),/OVERLAPPING/);assert.equal(fs.readFileSync(path.join(target,'sentinel'),'utf8'),'kept');});
test('missing required host is refused without creating a target',t=>{const{root}=fixture(t),source=path.join(root,'empty'),target=path.join(root,'absent');fs.mkdirSync(source);assert.throws(()=>stageFaultPayload(source,target),/HOST_REQUIRED/);assert.equal(fs.existsSync(target),false);});
