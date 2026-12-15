// Historical allocation contract, not the current settings projection.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {resolveHwinfoInput} from './fixtures/hwinfo_fixture_output.mjs';
import {digest,manager,readSettingsResult,replaySettings} from './fixtures/monitor_settings_replay.mjs';

assert.equal(process.argv.length,2);
const template='tools/monitor_hwinfo_settings_buffer_selftest.cpp';
const prior=resolveHwinfoInput(process.env.YMCC_HWINFO_BUFFER_BEFORE??
  '../../../Build/Tasks/YMCC-Steam-HUD-Probe/hwinfo-settings-buffer-20261017/before/native/monitor_hwinfo_manager.h');
function acquisition(file){
  const resolved=resolveHwinfoInput(file);
  assert(fs.statSync(resolved).size<=1024*1024,'Oversized settings header');
  const text=fs.readFileSync(resolved,'utf8'),start='inline std::optional<bool> acquisition(';
  const a=text.indexOf(start),b=text.indexOf('inline std::wstring registryString(',a);
  assert(a>=0&&a===text.lastIndexOf(start)&&b>a,'Missing or ambiguous acquisition body');
  return text.slice(a,b);
}
// Reject lost archives or a different product contract before creating outputs.
const before=acquisition(prior),after=acquisition(manager);
assert(before.includes('auto text=*data;'),'Expected the original copying reader');
assert.equal(digest(before),'a9d3768e49ba49fd3c0ec3d43bd1618fe19033c4be44c38969c01453c469e2cb',
  'Unexpected historical acquisition body');
assert(after.includes('Json::parse(first,data->cend())'),
  'Current acquisition changed; use monitor_hwinfo_settings_projection_selftest.mjs for current behavior');
const {allocationResult,build,...summary}=replaySettings({
  name:'settings-buffer',explicit:process.env.YMCC_HWINFO_BUFFER_OUT,inputs:[prior,template],allocation:true,
  source(){
    assert.equal(acquisition(prior),before);
    assert.equal(acquisition(manager),after);
    let cpp=fs.readFileSync(template,'utf8');
    for(const [marker,body] of [['// YMCC_BEFORE_ACQUISITION',before],['// YMCC_AFTER_ACQUISITION',after]]){
      assert.equal(cpp.split(marker).length,2,'Ambiguous fixture marker: '+marker);
      cpp=cpp.replace(marker,()=>body);
    }
    return cpp;
  },
  execute(out,run){
    const file=path.join(out,'allocation.json');
    run([file],45000);
    const result=readSettingsResult(file);
    assert(result.ok===true&&result.cases.length===274&&result.cases.every(c=>c.ok===true&&c.reads===1));
    return {ok:true,cases:result.cases.length,savedAllocationCalls:result.savedAllocationCalls,
      savedAllocatedBytes:result.savedAllocatedBytes,beforeAcquisitionSha256:digest(before),
      afterAcquisitionSha256:digest(after),scope:result.scope,allocationResult:result};
  },
});
console.log(JSON.stringify(summary));
