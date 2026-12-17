// Exact production bodies; no broad whole-main or unrelated caller hash gate.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import crypto from 'node:crypto';
import {extract,freeze as freezeBase,verify as verifyBase} from '../legion_motion_consumer/extract_main.mjs';
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
function region(text,symbol,code,kind='constant'){
 const i=text.indexOf(code);assert(i>=0&&i===text.lastIndexOf(code),'Missing/ambiguous '+symbol);
 return {symbol,kind,code,sha256:sha(code),startUtf8Byte:Buffer.byteLength(text.slice(0,i)),endUtf8ByteExclusive:Buffer.byteLength(text.slice(0,i+code.length)),startLine:text.slice(0,i).split('\n').length};
}
export function freeze(repo,out){
 const bytes=fs.readFileSync(path.join(repo,'native/main.cpp')),text=bytes.toString('utf8');
 const base=freezeBase(repo,out);
 assert.equal(base.binding.sourceSha256,sha(bytes),'Main changed during extraction');
 const {entries,generated}=base;
 const advance=entries.find(e=>e.symbol==='inputCaptureControllerCalibrationAdvance').code;
 const owner=entries.find(e=>e.symbol==='inputCaptureLegionMotion').code;
 const refresh=extract(text,'inputCaptureRefreshRealStickSettings').code;
 const publication=/const bool automaticCalibration = readBool\(motion, "autoCalibrate", true\);\s*g_realStickTest\.autoCalibrate = automaticCalibration;\s*g_controllerAutoCalibrationRequested\.store\(automaticCalibration,std::memory_order_release\);/.exec(refresh);
 assert(publication,'Existing setting key/default must feed local, Windows field and release publication in order');
 const steadyLoad='const bool automatic=g_controllerAutoCalibrationRequested.load(std::memory_order_acquire);';
 const ownerLoad='{"automaticRequested",g_controllerAutoCalibrationRequested.load(std::memory_order_acquire)},';
 assert(advance.includes(steadyLoad)&&owner.includes(ownerLoad),'Controller steady and owner evidence must acquire the published preference');
 assert(!advance.includes('g_realStickTest.autoCalibrate')&&!owner.includes('g_realStickTest.autoCalibrate'),'No ordinary bool preference read in these Controller BUS functions');
 const invalidation=/if \(g_controllerCalibrationActiveRequest \|\| request\)\s*g_legionMotionSession->invalidateCalibrationMode\(\);/.exec(advance);
 const snapshotAt=advance.indexOf('request=g_controllerCalibrationRequest;');
 assert(invalidation&&snapshotAt>=0&&snapshotAt<invalidation.index,'Manual cache invalidation must follow the locked request snapshot');
 const invalidateAt=advance.indexOf('g_legionMotionSession->invalidateCalibrationMode();');
 assert(invalidateAt>=invalidation.index&&invalidateAt<invalidation.index+invalidation[0].length,'No unconditional invalidation before the request snapshot');
 const anchors=[region(text,'product-default-auto-true','    bool autoCalibrate = true;','source-only'),
  region(text,'controller-published-atomic-default-true','static std::atomic<bool> g_controllerAutoCalibrationRequested{true};','source-only'),
  region(text,'existing-setting-local-windows-field-release-publication',publication[0],'source-only'),
  region(text,'controller-steady-acquire-published-preference',steadyLoad,'source-only'),
  region(text,'controller-owner-evidence-acquire-published-preference',ownerLoad,'source-only'),
  region(text,'manual-invalidation-only-after-actual-request-snapshot',invalidation[0],'source-only')];
 const binding={...base.binding,automaticCalibrationAnchors:anchors};
 fs.writeFileSync(path.join(out,'SOURCE-BINDINGS.json'),JSON.stringify(binding,null,2)+'\n');
 return {binding,entries,anchors,generated,base};
}
export function verify(repo,frozen){
 const b=fs.readFileSync(path.join(repo,'native/main.cpp')),t=b.toString('utf8');
 const checked=verifyBase(repo,frozen.base);
 return {methodsStable:checked.selectedMethodsStable&&frozen.entries.filter(e=>e.kind!=='constant').every(e=>extract(t,e.symbol,e.kind).sha256===e.sha256),constantsStable:frozen.entries.filter(e=>e.kind==='constant').every(e=>t.includes(e.code)),anchorsStable:checked.anchorsStable&&frozen.anchors.every(e=>t.includes(e.code)),wholeMainDrifted:sha(b)!==frozen.binding.sourceSha256,currentMainSha256:sha(b)};
}
