import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { transformSync } from 'esbuild';
import { compileScript, parse } from 'vue/compiler-sfc';

const read = file => fs.readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
const editor = read('views/ControllerShortcutEditorView.vue');
const { descriptor, errors } = parse(editor);
assert.deepEqual(errors, []);
compileScript(descriptor, { id: 'recording-power', inlineTemplate: true });
const start = editor.indexOf('async function startRecording(');
const end = editor.indexOf('async function refreshRecordingSuppression(', start);
assert.ok(start >= 0 && end > start);
const code = transformSync(editor.slice(start, end), { loader: 'ts' }).code;
const ref = value => ({ value });
function fixture() {
  let live = true, resumes, arm, stops = 0, timers = 0;
  const submitted = [];
  const permit = { current: () => live };
  const c = {
    activeRule: ref({}), inputMethod: ref('record'), busy: ref(false), recording: ref(false), recordingBusy: ref(false),
    pendingCombination: ref(null), recordingStatus: ref('unchanged'), editorDisposed: false, recordingGeneration: 0,
    recordingPermit: null, recordingSession: '', widthOwner: 'fixture-editor', recordingSuppressionTimer: null, isNativeRuntime: true,
    captureSharedPowerPublicationPermit: () => permit, recordingAdmitted: () => c.recordingPermit?.current() === true,
    captureKeyFeedbackPopupActivation: () => null, clearDesktopRecording() {},
    nativeRecordingStop: new Promise(resolve => { resumes = resolve; }),
    setShortcutRecording: (active, session, proof) => { submitted.push({ active, session, proof }); return new Promise((resolve, reject) => { arm = { resolve, reject, session }; }); },
    stopNativeRecording: async () => { ++stops; }, window: { setTimeout: () => ++timers },
  };
  vm.runInNewContext(code, c);
  return { c, permit, submitted, resume: () => resumes(), retire: () => { live = false; },
    accept: () => arm.resolve({ active: true, session: arm.session }), fail: () => arm.reject(Error('timeout')),
    get stops() { return stops; }, get timers() { return timers; } };
}
const cycle = () => new Promise(resolve => setImmediate(resolve));
const queued = fixture(), old = queued.c.startRecording({});
queued.retire(); queued.resume(); await old;
assert.equal(queued.submitted.length, 0);
assert.equal(queued.c.recording.value, false);
const pending = fixture(), late = pending.c.startRecording({});
pending.resume(); await cycle();
assert.equal(pending.submitted[0].proof, pending.permit);
pending.retire(); pending.accept(); await late;
assert.equal(pending.stops, 1); assert.equal(pending.timers, 0); assert.equal(pending.c.recording.value, false);
const current = fixture(), valid = current.c.startRecording({});
current.resume(); await cycle(); current.accept(); await valid;
assert.equal(current.c.recording.value, true); assert.equal(current.timers, 1);
const lost = fixture(), failed = lost.c.startRecording({});
lost.resume(); await cycle(); lost.fail(); await failed;
assert.equal(lost.stops, 1); assert.equal(lost.c.recording.value, false);
const eventStart = editor.indexOf('function onNativeGamepadRecording(');
const eventEnd = editor.indexOf('/** B, Esc', eventStart);
assert.ok(eventStart >= 0 && eventEnd > eventStart);
const eventCode = transformSync(editor.slice(eventStart, eventEnd), { loader: 'ts' }).code;
const receipts = { recording: ref(true), recordingSession: 'fresh', recordingAdmitted: () => true,
  dialogEl: ref({ getClientRects: () => [1] }), controllerCodes: new Set(['a']), nativeRecorded: new Map(),
  desktopRecorded: new Map(), recordingInputs: ref([]), inputIdentity: input => input.code,
  uniqueInputs: input => input, nativeHeld: false, cancellations: [], armDesktopRelease() {}, keepCapturedOemInput: () => false };
receipts.cancelRecording = reason => receipts.cancellations.push(reason);
vm.runInNewContext(eventCode, receipts);
receipts.onNativeGamepadRecording({ session: 'old', inputs: [{ source: 'controller', code: 'a' }], released: false });
receipts.onNativeRecordingStopped({ session: 'old', reason: 'power-transition' });
assert.equal(receipts.nativeRecorded.size, 0); assert.equal(receipts.cancellations.length, 0);
receipts.onNativeGamepadRecording({ session: 'fresh', inputs: [{ source: 'controller', code: 'a' }], released: false });
assert.equal(receipts.nativeHeld, true);
receipts.onNativeGamepadRecording({ session: 'old', inputs: [], released: true });
receipts.onNativeGamepadRecording({ inputs: [], released: true });
receipts.onNativeRecordingStopped({ reason: 'power-transition' });
assert.equal(receipts.nativeHeld, true); assert.equal(receipts.cancellations.length, 0);
receipts.onNativeRecordingStopped({ session: 'fresh', reason: 'owner-changed' });
assert.equal(receipts.nativeRecorded.size, 1); assert.equal(receipts.cancellations.length, 1);
console.log('PASS: four recording-start interleavings, old/new event identity, and Vue SFC compile');

// Run the editor's actual pointer handlers and final recorder decision in memory.
const fragment=(from,to)=>{
  const a=editor.indexOf('function '+from+'('),b=editor.indexOf('function '+to+'(',a+1);
  assert.ok(a>=0&&b>a);return editor.slice(a,b);
};
const guard=read('bridge/controllerShortcutRules.ts');
const safety=guard.slice(guard.indexOf('export const standaloneLeftHint'),guard.indexOf('export function protectMouseShortcuts')).replaceAll('export ','');
const pointers=transformSync([safety,fragment('finishRecording','cancelRecording'),
  fragment('desktopInputFromMouse','armDesktopRelease'),fragment('onCapturePointerdown','onCaptureContextMenu')].join('\n'),{loader:'ts'}).code;
const rec=vm.createContext({
  recording:{value:true},recordingAdmitted:()=>true,dialogEl:{value:{}},Element:class {},
  desktopHeld:new Set(),desktopRecorded:new Map(),nativeRecorded:new Map(),recordingInputs:{value:[]},
  inputIdentity:x=>x.code,uniqueInputs:x=>x,formatInputs:x=>x.map(i=>i.code).join('+'),hasUnavailableOemInput:()=>false,
  CONTROLLER_SHORTCUT_MAX_INPUTS:4,CONTROLLER_SHORTCUT_MIN_INPUTS:1,recordingStatus:{},
  activeRule:{value:null},props:{inputFlowVariant:'confirm'},recordingPermit:{},recordedRogSource:'',
  stageCombination:x=>{rec.accepted=x},cancelRecording:reason=>{rec.reason=reason},
  clearDesktopRecording:()=>{},stopNativeRecording:()=>{},armDesktopRelease:()=>{rec.releases++},releases:0,
});
vm.runInContext(pointers,rec);
const pointer=(pointerType,button=0)=>({pointerType,button,composedPath:()=>[rec.dialogEl.value],
  preventDefault(){this.prevented=true},stopImmediatePropagation(){}});
for(const kind of ['touch','pen','',undefined]){
  const p=pointer(kind);rec.onCapturePointerdown(p);rec.onCapturePointerup(p);
  assert.equal(p.prevented,undefined);assert.equal(rec.desktopRecorded.size,0);assert.equal(rec.releases,0);
}
rec.onCapturePointerdown(pointer('mouse'));rec.onCapturePointerup(pointer('touch'));
assert.equal(rec.desktopHeld.size,1);rec.onCapturePointerup(pointer('mouse'));assert.equal(rec.releases,1);
rec.finishRecording(rec.recordingInputs.value);assert.match(rec.reason,/鼠标左键/);assert.equal(rec.accepted,undefined);
rec.onCapturePointerdown(pointer('mouse',4));rec.finishRecording(rec.recordingInputs.value);
assert.equal(rec.accepted.map(x=>x.code).join('+'),'MouseLeft+MouseForward');
console.log('PASS: mouse-only pointer recording, lone-left rejection, valid combination');
