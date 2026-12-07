import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {test} from 'node:test';
import {replaceUniqueSourceText} from '../../virtual_controller_runtime_source.mjs';
import {projectFirstOnRadialInput} from './gpd_settled_first_on_inputs.mjs';

const legacy='CachedRadialOwnerScope(){radialInputIsolationOwnership(true);}';
const current='CachedRadialOwnerScope(){ymcc::sleeppower::SharedPowerV1 power;if(captureSharedPowerLifecycle(power))radialInputIsolationOwnership(true,power);}';
const radial='static void radialInputIsolationOwnership(bool active,const ymcc::sleeppower::SharedPowerV1& power) {\n}';
const project=fixture=>projectFirstOnRadialInput({fixture,radial,replace:replaceUniqueSourceText,
 sha:text=>createHash('sha256').update(text).digest('hex')});

test('legacy and current radial input fixtures project to the same fail-closed body',()=>{
 const old=project(legacy),now=project(current);
 assert.equal(now.fixture,old.fixture);
 assert.match(now.fixture,/if\(!captureSharedPowerLifecycle\(power\)\)throw [^;]+; radialInputIsolationOwnership\(true,power\);/);
 assert.notEqual(now.receipt.fixtureBeforeSha256,old.receipt.fixtureBeforeSha256);
 assert.equal(now.receipt.fixtureAfterSha256,old.receipt.fixtureAfterSha256);
});

test('radial input projection rejects mixed, duplicate, and unknown bodies',()=>{
 assert.throws(()=>project(`${legacy}\n${current}`),/GPD_SETTLED_AMBIGUOUS_RADIAL_SCOPE/);
 assert.throws(()=>project(`${current}\n${current}`),/NONUNIQUE_SOURCE_ANCHOR:.*:2/);
 assert.throws(()=>project('CachedRadialOwnerScope(){}'),/NONUNIQUE_SOURCE_ANCHOR:.*:0/);
});
