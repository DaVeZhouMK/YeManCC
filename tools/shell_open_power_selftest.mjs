import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {parse} from 'vue/compiler-sfc';

const read = file => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const syntax = (file, text = read(file)) => ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
const fn = (file, name) => {
  const input = file.endsWith('.vue') ? syntax(`${file}.ts`, parse(read(file)).descriptor.scriptSetup.content) : syntax(file);
  const found = input.statements.filter(node => ts.isFunctionDeclaration(node) && node.name?.text === name);
  assert.equal(found.length, 1, name);
  return found[0].getText(input);
};
const source = 'src/bridge/powerLifecycleState.ts';
const api = syntax('src/bridge/api.ts');
const shell = api.statements.flatMap(node => ts.isVariableStatement(node) ? [...node.declarationList.declarations] : [])
  .find(node => node.name.getText(api) === 'shell').initializer;
const open = shell.properties.find(node => node.name?.getText(api) === 'open').getText(api);
const functions = ['isSharedPowerLifecycleAdmitted','sharedPowerWriteScope','formatPowerOperationKey','sharedPowerOperationKey','captureSharedPowerPublicationPermit']
  .map(name => fn(source, name)).join('\n');
const deferred = () => Promise.withResolvers();
const ready = {phase:'ready',known:true,hardwareWritesAllowed:true,generation:3,suspendSerial:2,observedNotificationSequence:10,publicationRevision:12};
const url = 'https://example.invalid/';
function setup(handler, extra = {}) {
  let current = ready;
  const calls = [];
  const result = deferred();
  const code = ts.transpile(`${functions}\nconst shell={${open}};\n${handler}\nrun`, {target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.None});
  const globals = {exports:{},getSharedPowerLifecycle:()=>current,invoke:(...args)=>{calls.push(args); return result.promise;},...extra};
  const run = vm.runInNewContext(code, globals);
  return {run,calls,result,move:value=>{current=value;}};
}
const bump = {...ready, publicationRevision:13};
const asJson = value => JSON.parse(JSON.stringify(value));
for (const component of ['views/QuickAppView.vue','components/GameQuickActions.vue']) {
  for (const edge of ['lookup','dialog','normal']) {
    const lookup = deferred(), dialog = deferred(), seen = deferred();
    const messages = [];
    const s = setup(`${fn(`src/${component}`,'onOpenOptiConsole')}\nconst run=onOpenOptiConsole;`, {
      optiConsoleInstalled:()=>lookup.promise, showFsrConfirm:()=>{seen.resolve();return dialog.promise;},
      openDialog:()=>{seen.resolve();return dialog.promise;},
      errMsg:{value:''},statusMsg:{value:''},status:(...args)=>messages.push(args),focusFsrTrigger:()=>{},
      OPTISCALER_CLIENT_EXE:'fixture.exe',OPTISCALER_CLIENT_DIR:'G:/fixture',OPTISCALER_CLIENT_URL:url,
    });
    const work = s.run();
    if (edge === 'lookup') s.move(bump);
    lookup.resolve(false);
    if (edge !== 'lookup') {
      await Promise.race([seen.promise, work.then(()=>{throw Error('download dialog did not open');})]);
      if (edge === 'dialog') s.move(bump);
      dialog.resolve(true);
    }
    s.result.resolve(true);
    await work;
    assert.deepEqual(asJson(s.calls), edge === 'normal' ? [['shell.open',{url,powerScope:[3,2,10],powerPublicationRevision:12},null]] : []);
  }
}
const nav = fn('src/components/NavRail.vue','openHome');
for (const state of [null,{...ready,scopeReadbackPending:true},{...ready,notificationPending:true}]) {
  const s = setup(`${nav}\nconst run=openHome;`);
  s.move(state);
  await s.run();
  assert.equal(s.calls.length,0);
}
const hid = fn('src/components/HidHideInstallPrompt.vue','openDirectory');
for (const late of [true,false]) {
  let closes=0;
  let focus=0;
  const s = setup(`${hid}\nconst run=openDirectory;`,{
    prompt:{value:{directory:'G:/fixture'}},openingFolder:{value:false},error:{value:''},mounted:true,
    isUiVisible:()=>true,ownsTopModal:()=>true,captureKeyFeedbackAction:()=>null,close:()=>{++closes;},focusConfirm:()=>{++focus;},
  });
  const work=s.run({});
  assert.deepEqual(asJson(s.calls),[['shell.open',{url:'G:/fixture',powerScope:[3,2,10],powerPublicationRevision:12},{timeoutMs:10000}]]);
  if(late)s.move(bump);
  s.result.resolve(true);
  await work;
  assert.equal(closes,late?0:1);
  if(late)assert.equal(focus,0);
}
const settings = 'src/views/SettingsView.vue';
for (const edge of ['normal','rejected','late success','late error']) {
  let accepted=0;
  const feedbackLinkError={value:''};
  const s=setup(`${fn(settings,'capturePositionPower')}\n${fn(settings,'openFeedbackLink')}\nlet feedbackLinkRequest=0;\nconst run=openFeedbackLink;`,{
    updateActionFeedback:()=>()=>{++accepted;},feedbackLinkError,
  });
  const work=s.run({},url,'open failed');
  assert.deepEqual(asJson(s.calls),[['shell.open',{url,powerScope:[3,2,10],powerPublicationRevision:12},null]]);
  if(edge.startsWith('late'))s.move(bump);
  if(edge==='late error')s.result.reject(Error('old reply'));
  else s.result.resolve(edge!=='rejected');
  await work;
  assert.equal(accepted,edge==='normal'?1:0);
  assert.equal(feedbackLinkError.value,edge==='rejected'?'open failed':'');
}
console.log('15 shell.open renderer cases passed (production handlers, inert IPC)');
