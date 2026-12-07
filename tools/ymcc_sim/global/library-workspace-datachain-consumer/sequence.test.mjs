import assert from 'node:assert/strict';
import test from 'node:test';
import {spec} from './contract.mjs';
import {runCaseSequence} from './run.mjs';

const cases=[null,...spec.faults.map(fault=>fault.id)];

test('ordered case sequence stops at rejection and preserves the failed receipt',()=>{
  assert.equal(cases.length,3);
  for(const rejectedAt of [null,0,1]){
    const calls=[], emitted=[];
    const receipts=runCaseSequence(cases,id=>{
      const receipt={faultId:id,accepted:calls.length!==rejectedAt};
      calls.push(id);
      emitted.push(receipt);
      return receipt;
    });
    assert.deepEqual(calls,cases.slice(0,rejectedAt===null?3:rejectedAt+1));
    assert.deepEqual(receipts,emitted);
    if(rejectedAt!==null)assert.equal(receipts.at(-1).accepted,false);
  }
});

test('exhausted budget leaves untouched cases unexecuted',()=>{
  for(const remaining of [0,1]){
    const calls=[];
    const receipts=runCaseSequence(cases,id=>{
      calls.push(id);
      return {faultId:id,accepted:true};
    },()=>calls.length<remaining);
    assert.deepEqual(calls,cases.slice(0,remaining));
    assert.deepEqual(receipts.map(r=>r.faultId),calls);
  }
});

test('truthy non-boolean acceptance cannot start another case',()=>{
  const calls=[];
  const receipt={faultId:cases[0],accepted:'true'};
  assert.deepEqual(runCaseSequence(cases,id=>{
    calls.push(id);
    return receipt;
  }),[receipt]);
  assert.deepEqual(calls,cases.slice(0,1));
});

test('executor exception propagates without dispatching later cases',()=>{
  const calls=[];
  const error=new Error('controlled execution failure');
  assert.throws(()=>runCaseSequence(cases,id=>{
    calls.push(id);
    if(calls.length===2)throw error;
    return {faultId:id,accepted:true};
  }),actual=>actual===error);
  assert.deepEqual(calls,cases.slice(0,2));
});
