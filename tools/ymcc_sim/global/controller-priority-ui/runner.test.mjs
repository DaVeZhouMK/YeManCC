import test from 'node:test';import assert from 'node:assert/strict';import {verifyUi} from './run.mjs';
test('UI requires exact original cases and observes focus separately',()=>{const row={suite:'External controller priority UI',fixtureSchemaVersion:2,legacyLayoutCompatibility:'INCOMPATIBLE_UI_STRUCTURE_RETAINED_FAILURE',passed:1,cases:['actual Vue event'],focusHookIntegrated:false};const text=JSON.stringify(row,null,2);assert.equal(verifyUi(text,'',0).status,'PASS');assert.throws(()=>verifyUi(text,'',2));assert.throws(()=>verifyUi(JSON.stringify({...row,passed:2},null,2),'',0));assert.throws(()=>verifyUi('PASS','',0));});
test('UI fault needs the original assertion, not browser/build startup failure',()=>{assert.equal(verifyUi('','AssertionError ERR_ASSERTION at current-ui-selftest.mjs:391',1,{negative:true}).status,'EXPECTED_REJECTION');assert.throws(()=>verifyUi('','net::ERR_UNSAFE_PORT',1,{negative:true}));assert.throws(()=>verifyUi('','compiler failed',1,{negative:true}));assert.throws(()=>verifyUi('','AssertionError at another-file.js',1,{negative:true}));});

test('current UI rejects partial or duplicated cases',()=>{
 const row={suite:'External controller priority and frontend isolation UI',subset:'all',
  fixtureSchemaVersion:2,legacyLayoutCompatibility:'INCOMPATIBLE_UI_STRUCTURE_RETAINED_FAILURE',
  focusHookIntegrated:true,passed:26,cases:Array.from({length:26},(_,i)=>'case-'+i)};
 const check=changes=>verifyUi(JSON.stringify({...row,...changes},null,2),'',0);
 assert.equal(check({}).status,'PASS');
 for(const change of [{subset:'priority-settings'},{passed:25,cases:row.cases.slice(0,25)},
   {cases:[...row.cases.slice(0,25),row.cases[0]]}]){
  assert.throws(()=>check(change),/UI_FULL_SUITE_REQUIRED/);
 }
});
