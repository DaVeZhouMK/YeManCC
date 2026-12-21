import fs from 'node:fs';
import assert from 'node:assert/strict';
import {gunzipSync} from 'node:zlib';
import {bootFixtureOutputFile} from './harness.mjs';

export function readStartupWires(directory,rows,limit=16*1024*1024){
  assert(Number.isSafeInteger(limit)&&limit>0&&limit<=16*1024*1024);
  assert(Array.isArray(rows)&&rows.length===28,'Incomplete startup matrix');
  const packed=Object.hasOwn(rows[0],'archive');
  const names=new Set();
  let remaining=limit;
  const read=(name,claimed)=>{
    const file=bootFixtureOutputFile(directory,name);
    assert(claimed===file||claimed===name,'Startup source path mismatch');
    const size=fs.statSync(file).size;
    assert(size>0&&size<=remaining,'Startup file size');
    remaining-=size;
    const bytes=fs.readFileSync(file);
    assert.equal(bytes.length,size);
    return bytes;
  };
  let lines;
  const legacyName='startup-controller.legacy.json.gz';
  let legacy;
  if(!packed&&fs.existsSync(bootFixtureOutputFile(directory,legacyName))){
    const raw=read(legacyName,legacyName);
    legacy=JSON.parse(gunzipSync(raw,{maxOutputLength:limit}).toString('utf8'));
    assert.equal(Object.keys(legacy).length,rows.length);
  }
  if(packed){
    const raw=read('startup-controller.jsonl.gz',rows[0].archive);
    lines=gunzipSync(raw,{maxOutputLength:limit}).toString('utf8').split('\n');
    assert.equal(lines.pop(),'');
    assert.equal(lines.length,rows.length);
  }
  return rows.map(({mode,persona,own,file,line,archive},i)=>{
    assert(['global','xbox','steam','xbox-steam'].includes(mode));
    assert(['disabled','steamdeck','dualsense-edge','elite'].includes(persona));
    assert(own==='follow'||(mode!=='global'&&own==='off'));
    const name='startup-controller-'+mode+'-'+persona+'-'+own+'.json';
    assert(!names.has(name),'Duplicate startup case');
    names.add(name);
    if(packed){
      assert(file===undefined&&line===i+1&&archive===rows[0].archive,'Startup archive index mismatch');
      return lines[i];
    }
    assert(line===undefined&&archive===undefined);
    if(legacy){
      const local=bootFixtureOutputFile(directory,name);
      assert(file===local||file===name,'Startup source path mismatch');
      assert(Object.hasOwn(legacy,name)&&typeof legacy[name]==='string','Missing legacy startup wire');
      if(fs.existsSync(local))assert.equal(read(name,file).toString('utf8'),legacy[name],'Conflicting archived wire');
      return legacy[name];
    }
    return read(name,file).toString('utf8');
  });
}
