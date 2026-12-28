import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {testSlot} from './test-slot.mjs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {loadUiBuildTools} from './build-tools.mjs';
import {REPO,toolchain,hash,write,verifyTools} from './contract.mjs';
import {nodeBuildConfiguration} from './snapshot-node-binding.mjs';
function root(t){return testSlot(t,'loader');}
// Test-only relocation: use the existing workspace copy only if the entire
// two-package tree matches the original inventory. Never load the old cache.
function workspaceTools(tool){
 const browserModuleRoot=path.join(REPO,'tools','release-check-host','node_modules');
 const queue=['playwright','playwright-core'].map(name=>path.join(browserModuleRoot,name));
 const actual=new Set();
 let entries=0;
 while(queue.length){
  const file=queue.pop(),stat=fs.lstatSync(file);
  assert(++entries<=512&&!stat.isSymbolicLink()&&path.relative(file,fs.realpathSync.native(file))==='');
  if(stat.isDirectory()){
   for(const name of fs.readdirSync(file))queue.push(path.join(file,name));
  }else{
   assert(stat.isFile()&&stat.nlink===1);
   actual.add(file);
  }
 }
 assert.equal(actual.size,173);
 const files=tool.files.map(row=>{
  const rel=path.relative(tool.browserModuleRoot,row.path);
  if(path.isAbsolute(rel)||rel.split(path.sep)[0]==='..')return row;
  const file=path.join(browserModuleRoot,rel);
  assert(actual.delete(file),'Missing or duplicate browser pin: '+rel);
  assert.equal(hash(file),row.sha256,'Browser pin mismatch: '+rel);
  return {...row,path:file};
 });
 assert.equal(actual.size,0,'Unexpected browser files');
 return {...tool,files,browserModuleRoot};
}
test('workspace browser relocation rejects absent and altered original pins',()=>{
 const tool=toolchain();
 const row=tool.files.find(x=>x.path===path.join(tool.browserModuleRoot,'playwright','index.js'));
 assert(row);
 assert.throws(()=>workspaceTools({...tool,files:tool.files.filter(x=>x!==row)}),/Unexpected browser files/);
 assert.throws(()=>workspaceTools({...tool,files:tool.files.map(x=>x===row?{...x,sha256:'0'.repeat(64)}:x)}),/Browser pin mismatch/);
});
test('primary uses original pinned package/tool closure and unchanged package configuration',t=>{const r=root(t),tool=workspaceTools(toolchain()),artifactSnapshot=path.join(r,'tools.json');write(artifactSnapshot,{files:tool.files});const cfg={...nodeBuildConfiguration(tool,REPO),artifactSnapshot,artifactSnapshotSha256:hash(artifactSnapshot),browserModuleRoot:tool.browserModuleRoot};assert.equal(tool.externalCount,2362);assert.equal(tool.nodeToolBinding,undefined);const loaded=loadUiBuildTools(cfg);assert.equal(typeof loaded.build,'function');assert.equal(typeof loaded.parse,'function');assert.equal(typeof loaded.compileScript,'function');assert.equal(typeof loaded.compileStyle,'function');assert.ok(loaded.chromium);assert.deepEqual(loaded.nodePaths,[path.join(REPO,'node_modules')]);assert.equal(loaded.entries.length,4);});
test('Node entry must be declared by hash even when the file exists',t=>{const r=root(t),tool=workspaceTools(toolchain()),artifactSnapshot=path.join(r,'tools.json'),req=createRequire(path.join(REPO,'package.json')),entry=fs.realpathSync(req.resolve('esbuild'));write(artifactSnapshot,{files:tool.files.filter(x=>path.resolve(x.path).toLowerCase()!==path.resolve(entry).toLowerCase())});assert.ok(fs.existsSync(entry));assert.throws(()=>loadUiBuildTools({...nodeBuildConfiguration(tool,REPO),artifactSnapshot,artifactSnapshotSha256:hash(artifactSnapshot),browserModuleRoot:tool.browserModuleRoot}),/NODE_ENTRY_UNDECLARED/);});
test('artifact-list bytes cannot be substituted after the compiler config is pinned',t=>{const r=root(t),artifactSnapshot=path.join(r,'tools.json');write(artifactSnapshot,{files:[]});const before=hash(artifactSnapshot);fs.appendFileSync(artifactSnapshot,' ');assert.throws(()=>loadUiBuildTools({artifactSnapshot,artifactSnapshotSha256:before}),/ARTIFACT_SNAPSHOT_CHANGED/);});
