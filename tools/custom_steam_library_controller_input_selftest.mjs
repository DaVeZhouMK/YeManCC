import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Exercise the complete shipping HTML/JS in an isolated Edge profile. All
// native bridge replies are local fixtures; no real Steam/game data is used.
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const build = path.resolve(repo, '../../Build/CustomSteamLibrary');
const root = path.resolve(process.argv[2] || path.join(build, 'controller-input-' + Date.now()));
const coreEvidence=path.resolve(repo,'../../../Testing/YMCC/Evidence');
assert([build,coreEvidence].some(base=>root.startsWith(base+path.sep)) && !fs.lstatSync(root,{throwIfNoEntry:false}), 'Use a fresh isolated Build or Testing/YMCC/Evidence directory');
// Reject redirected parents before any profile or report files are created.
for(let parent=path.dirname(root);;parent=path.dirname(parent)){
  const entry=fs.lstatSync(parent,{throwIfNoEntry:false});
  assert(!entry||entry.isDirectory()&&path.relative(parent,fs.realpathSync.native(parent))==='',`Fixture output parent is redirected: ${parent}`);
  if(parent===path.dirname(parent))break;
}
fs.mkdirSync(root, { recursive: true });
fs.mkdirSync(path.join(root,'case-observations'),{recursive:false});
const childScratch=path.join(root,'scratch');
fs.mkdirSync(childScratch);
const childEnvironment={...process.env};
const privateVariables=new Set(['TEMP','TMP','TMPDIR','LOCALAPPDATA','APPDATA']);
for(const name of Object.keys(childEnvironment))if(privateVariables.has(name.toUpperCase()))delete childEnvironment[name];
for(const name of privateVariables)childEnvironment[name]=childScratch;
const selectedSidebarCases=process.env.YMCC_LIBRARY_CONTROLLER_CASES?JSON.parse(process.env.YMCC_LIBRARY_CONTROLLER_CASES):null;
const editorSaveCases=[720,800].map(height=>'editor-save-feedback-'+height);
const draftDropdownCases=[720,800].flatMap(height=>['primary','launch'].map(kind=>'editor-'+kind+'-draft-feedback-'+height));
const launchDefaultCases=[720,800].map(height=>'launch-default-draft-feedback-'+height);
const interactionCases=[720,800].map(height=>'vbs-and-management-feedback-'+height);
const scanRootCases=[720,800].map(height=>'scan-root-removal-feedback-'+height);
const steamCardFeedbackCases=[720,800].map(height=>'single-card-steam-feedback-'+height);
const batchSteamCommitCases=[720,800].map(height=>'batch-steam-commit-feedback-'+height);
const cardSelectionCases=[720,800].map(height=>'card-selection-feedback-'+height);
const densityCases=[720,800].map(height=>'cover-density-feedback-'+height);
const manualScanCases=[720,800].map(height=>'manual-library-scan-feedback-'+height);
const manualRefreshCases=[720,800].map(height=>'manual-library-refresh-feedback-'+height);
const steamStatusCases=[720,800].map(height=>'steam-runtime-status-feedback-'+height);
const identityCandidateCases=[720,800].map(height=>'identity-candidate-feedback-'+height);
const inlineIdentityCases=[720,800].map(height=>'inline-identity-feedback-'+height);
const libraryPickerCases=['sources','manual'].flatMap(page=>[720,800].map(height=>'library-picker-ownership-'+page+'-'+height));
const gameRemovalCases=[720,800].map(height=>'library-game-removal-feedback-'+height);
const steamRemovalCases=[720,800].map(height=>'library-steam-removal-feedback-'+height);
const steamArtworkCases=[720,800].map(height=>'library-steam-artwork-feedback-'+height);
const sidebarCaseNames=[[1280,720],[1280,800],[1920,1080]].map(([w,h])=>'single-card-action-row-and-controller-navigation-'+w+'x'+h).concat([...fs.readFileSync(fileURLToPath(import.meta.url),'utf8').matchAll(/await test\('([^']+)'\s*,/g)].map(match=>match[1]).filter(name=>!name.endsWith('-')));
sidebarCaseNames.push(...editorSaveCases,...interactionCases,...scanRootCases,...steamCardFeedbackCases,...batchSteamCommitCases,...cardSelectionCases,...densityCases,...manualScanCases,...manualRefreshCases,...steamStatusCases,...identityCandidateCases,...inlineIdentityCases,...libraryPickerCases,...gameRemovalCases,...steamRemovalCases,...steamArtworkCases);
sidebarCaseNames.push(...draftDropdownCases,...launchDefaultCases);
if(selectedSidebarCases)assert(Array.isArray(selectedSidebarCases)&&selectedSidebarCases.length>0&&new Set(selectedSidebarCases).size===selectedSidebarCases.length&&selectedSidebarCases.every(name=>sidebarCaseNames.includes(name)),'Unknown/empty/duplicate controller sidebar selection');
const ui = process.env.YEMAN_LIBRARY_UI_DIRECTORY ? path.resolve(process.env.YEMAN_LIBRARY_UI_DIRECTORY) : path.join(repo, 'CustomSteamLibrary/workspace-ui');
assert(ui === path.join(repo, 'CustomSteamLibrary/workspace-ui') || ui.startsWith(build + path.sep), 'UI override must be an isolated Build package');
const sha = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const inputFiles = ['index.html','app.js','styles.css','controller-keys.css'].map(name=>path.join(ui,name)).concat(fileURLToPath(import.meta.url));
const sourceHashes = Object.fromEntries(inputFiles.map(file=>[file,sha(file)]));
const edge = process.env.YEMAN_BROWSER_EXECUTABLE || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
assert(fs.existsSync(edge), 'Microsoft Edge is required');
const mock = `
  window.fixtureCalls = [];
  window.fixtureSteamRunning = false;
  window.fixtureFailures = {};
  window.fixtureGame = { gameDirectory:'G:/Fixture/Games/Portal', directoryName:'Portal',
    primaryExecutable:'G:/Fixture/Games/Portal/Game.exe', primaryProductName:'Portal', status:'ready',
    candidates:[], steam:{appId:620, suggestedName:'Portal', status:'waiting-steam-verification'} };
  window.fixtureGame.gameDirectory = window.fixtureGame.gameDirectory.replaceAll('/',String.fromCharCode(92));
  window.fixtureGame.primaryExecutable = window.fixtureGame.primaryExecutable.replaceAll('/',String.fromCharCode(92));
  window.fixtureSnapshot = {config:{roots:['G:/Fixture/Games'],automaticScrapingEnabled:false},
    library:{games:[window.fixtureGame]},manualOverrides:{items:{}},
    steamPlan:{items:[],summary:{}},steamAccounts:{accounts:[],steamStatus:'installed-no-account'}};
  window.fixtureSteamAccounts={accounts:[{accountId:'1000',steamRoot:'G:/FixtureSteam'}],steamStatus:'ready'};
  const listeners = [];
  const preflightTokens = new Set();
  window.fixtureEmit=message=>listeners.forEach(listener=>listener({data:message}));
  window.chrome.webview = {
    hostObjects:{sync:{steamPreflightDelivery:{consume:key=>preflightTokens.delete(key)}}},
    addEventListener(type, listener) { if(type==='message')listeners.push(listener); },
    postMessage(request) {
      window.fixtureCalls.push(structuredClone(request));
      if(request.id===0)return;
      let result = structuredClone(window.fixtureSnapshot);
      if(['pickDirectory','pickExecutable'].includes(request.command)&&window.fixturePickerReply){
        result=structuredClone(window.fixturePickerReply);
        if(request.arguments.keyFeedback&&result.cancelled===false&&!window.fixtureMutePicker)result.pickerFeedbackToken=String(request.id);
      }
      if(request.command==='addGame'){
        const {path}=request.arguments,dataRoot=window.fixtureSnapshot.dataRoot;
        result={dataRoot,path,manualGameChange:{schemaVersion:1,operation:'add',dataRoot,gameDirectory:path.slice(0,path.lastIndexOf('/')),executable:path,changed:true}};
        if(window.fixtureManualGameChange)Object.assign(result.manualGameChange,window.fixtureManualGameChange);
      }
      if(request.command==='scan'&&window.fixtureManualScanReply)Object.assign(result,structuredClone(window.fixtureManualScanReply));
      if(request.command==='prepare'&&window.fixtureManualRefreshReply)Object.assign(result,structuredClone(window.fixtureManualRefreshReply));
      if(request.command==='searchIdentity'&&window.fixtureSearchIdentityReply)result=structuredClone(window.fixtureSearchIdentityReply);
      if(['addRoot','removeRoot'].includes(request.command)&&!window.fixtureFailures[request.command]) {
        const {path}=request.arguments, config=window.fixtureSnapshot.config;
        const adding=request.command==='addRoot',changed=adding!==config.roots.includes(path);
        const roots=adding?(changed?[...config.roots,path]:config.roots):config.roots.filter(root=>root!==path);
        if(changed){config.roots=roots;config.scanRootsExplicitlyCleared=!roots.length;}
        result={dataRoot:window.fixtureSnapshot.dataRoot||'G:/Fixture/Data',
          scanRootChange:{operation:adding?'add':'remove',path,changed,roots,explicitlyCleared:config.scanRootsExplicitlyCleared===true}};
        if(window.fixtureScanRootReply)Object.assign(result,structuredClone(window.fixtureScanRootReply));
      }
      if(request.command==='rescanChangedRoots')result.dataRoot ||= 'G:/Fixture/Data';
      if(request.command==='steamAccounts')result=structuredClone(window.fixtureSteamAccounts);
      if(request.command==='searchArtwork')result={candidates:[]};
      if(window.fixtureLaunchReplies?.[request.command])result=structuredClone(window.fixtureLaunchReplies[request.command]);
      if(request.command==='steamState' || request.command==='steamCommitPreflight')result={steamRunning:window.fixtureSteamRunning,steamPath:''};
      if(request.command==='steamCommitPreflight' && window.fixtureArtworkPreflight)result=structuredClone(window.fixtureArtworkPreflight);
      if(request.command==='steamCommitPreflight'&&window.fixtureRemovalPreflight)result=structuredClone(window.fixtureRemovalPreflight);
      if(request.command==='closeSteam'){window.fixtureSteamRunning=false;result={steamRunning:false,steamPath:''};}
      if(request.command==='closeSteam'&&window.fixtureSteamStatusClose)result=structuredClone(window.fixtureSteamStatusClose);
      if(window.fixtureFailures[request.command]) {
        setTimeout(()=>listeners.forEach(listener=>listener({data:{kind:'response',id:request.id,ok:false,error:window.fixtureFailures[request.command]}})),0);
        return;
      }
      if(request.command==='steamCommitPreflight'){
        if(window.fixtureHoldSteamStatus){
          window.fixtureReleaseSteamStatus=(reply,valid=true,ok=true)=>{
            const token=String(request.id);
            if(valid&&ok)preflightTokens.add(token);
            fixtureEmit({kind:'response',id:request.id,ok,result:reply,steamPreflightDelivery:token,error:ok?undefined:'fixture state unknown'});
          };
          return;
        }
        const token=String(request.id);preflightTokens.add(token);
        setTimeout(()=>fixtureEmit({kind:'response',id:request.id,ok:true,result,steamPreflightDelivery:token}),0);
        return;
      }
      const complete=()=>{
        if(request.command==='removeGame'&&window.fixtureRemovalRefreshError){
          const error=window.fixtureRemovalRefreshError;
          fixtureEmit({kind:'response',id:request.id,ok:false,error:typeof error==='string'?error:'fixture refresh failed'});return;
        }
        if(request.command==='commit'&&window.fixtureSteamRunning){listeners.forEach(listener=>listener({data:{kind:'response',id:request.id,ok:false,error:'fixture Steam is running'}}));return;}
        listeners.forEach(listener=>listener({data:{kind:'response',id:request.id,ok:true,result}}));
      };
      if(request.command==='saveEditor'&&window.fixtureSaveReply){
        result=structuredClone(window.fixtureSaveReply);window.fixtureSaveReply=null;
        if(window.fixtureHoldSave){window.fixtureReleaseSave=complete;return;}
      }
      if(request.command==='updateLaunchFile'&&window.fixtureHoldLaunchUpdate){window.fixtureReleaseLaunchUpdate=complete;return;}
      if(request.command==='pickLaunchFile'&&window.fixtureLaunchPickerReleases){
        window.fixtureLaunchPickerReleases.push((reply,ok=true)=>fixtureEmit({kind:'response',id:request.id,ok,result:reply,error:'stale picker error'}));return;
      }
      if(['removeRoot','rescanChangedRoots'].includes(request.command)&&window.fixtureHoldScanRoot===request.command){window.fixtureReleaseScanRoot=complete;return;}
      if(request.command==='scan'&&window.fixtureHoldManualScan){window.fixtureReleaseManualScan=complete;return;}
      if(request.command==='prepare'&&window.fixtureHoldManualRefresh){window.fixtureReleaseManualRefresh=complete;return;}
      if(request.command==='closeSteam'&&window.fixtureHoldSteamStatusClose){window.fixtureReleaseSteamStatusClose=complete;return;}
      if(['pickDirectory','pickExecutable'].includes(request.command)&&window.fixtureHoldPicker){window.fixtureReleasePicker=complete;return;}
      if(['addRoot','addGame'].includes(request.command)&&window.fixtureHoldPickerWrite){window.fixtureReleasePickerWrite=complete;return;}
      if(['removeGame','deleteFromSteam'].includes(request.command)&&window.fixtureHoldRemoval){
        window.fixtureReleaseRemoval=reply=>{if(reply)result=structuredClone(reply);complete();};return;
      }
      if(request.command==='plan'&&window.fixtureHoldPlan){(window.fixturePlanReleases||=[]).push(complete);return;}
      if(request.command==='commit'&&window.fixtureHoldCommit){(window.fixtureCommitReleases||=[]).push(complete);return;}
      if(request.command==='refreshSteamArtwork'&&window.fixtureHoldArtworkRepair){
        window.fixtureReleaseArtworkRepair=reply=>{if(reply)result=structuredClone(reply);complete();};return;
      }
      setTimeout(complete,request.command==='commit'?80:0);
    }
  };
`;
const server = http.createServer((req, res) => {
  const name = new URL(req.url, 'http://localhost').pathname;
  const file = name === '/' ? 'index.html' : name.slice(1);
  if (!['index.html','app.js','styles.css','controller-keys.css'].includes(file)) { res.writeHead(404); res.end(); return; }
  let text = fs.readFileSync(path.join(ui, file), 'utf8');
  if (file === 'index.html') text = text.replace('<head>', '<head><script>' + mock + '</script>');
  res.writeHead(200, {'Content-Type': file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html'});
  res.end(text);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + server.address().port;
const log = fs.openSync(path.join(root, 'browser.log'), 'w');
const browser = spawn(edge, ['--headless=new','--disable-gpu','--no-first-run','--disable-extensions',
  '--disable-background-networking','--disable-component-update','--disable-domain-reliability','--disable-sync','--no-default-browser-check',
  '--proxy-server=http://127.0.0.1:9','--proxy-bypass-list=127.0.0.1;localhost','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost',
  '--remote-debugging-port=0','--remote-debugging-address=127.0.0.1',
  '--window-size=1280,900','--user-data-dir=' + path.join(root,'profile'),'about:blank'],
  {windowsHide:true,stdio:['ignore',log,log],env:childEnvironment});
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const waiting = new Map(), cases = [];
let socket, nextId = 1;
function command(method, params = {}) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {waiting.delete(id);reject(new Error('CDP timeout ' + method));},15000);
    waiting.set(id,{resolve,reject,timer}); socket.send(JSON.stringify({id,method,params}));
  });
}
async function evaluate(expression) {
  const result = await command('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
  if(result.exceptionDetails)throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  return result.result?.value;
}
async function test(name, body, after) {
  if(selectedSidebarCases&&!selectedSidebarCases.includes(name))return;
  try { await evaluate(`(async()=>{${body};return true;})()`);if(after)await after();cases.push({name,passed:true}); }
  catch(error){cases.push({name,passed:false,error:error.message});}
  fs.writeFileSync(path.join(root,'case-observations',String(cases.length)+'.json'),JSON.stringify(cases.at(-1),null,2),{flag:'wx'});
  if(!cases.at(-1).passed)throw Error('Original controller case failed: '+name+' '+cases.at(-1).error);
}

try {
  let port;
  for(let i=0;i<120;i++) {
    const activePort=path.join(root,'profile/DevToolsActivePort');
    if(fs.existsSync(activePort)){port=Number(fs.readFileSync(activePort,'utf8').split(/\r?\n/)[0]);break;}
    if(browser.exitCode!==null)throw new Error('Isolated browser exited during startup');
    await sleep(100);
  }
  assert(port,'DevTools did not start');
  const targets=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();
  const page=targets.find(target=>target.type==='page');assert(page);
  socket=new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true});});
  socket.addEventListener('message',event=>{
    const message=JSON.parse(event.data),pending=waiting.get(message.id);if(!pending)return;
    waiting.delete(message.id);clearTimeout(pending.timer);
    if(message.error)pending.reject(new Error(JSON.stringify(message.error)));else pending.resolve(message.result);
  });
  await command('Page.enable');await command('Runtime.enable');
  await command('Page.navigate',{url:origin});
  for(let i=0;i<120;i++) {
    if(await evaluate(`Boolean(document.querySelector('#library-view:not(.hidden)') && typeof openEdit==='function')`))break;
    await sleep(50);
  }
  await evaluate(`
    window.check=(value,text)=>{if(!value)throw new Error(text);};
    window.frames=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    window.waitFor=async(predicate)=>{for(let i=0;i<150;i++){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,10));}throw Error('Fixture wait timed out');};
    window.keyboardCalls=()=>fixtureCalls.filter(call=>call.command==='keyboard');
    window.editorOpen=()=>!document.querySelector('#edit-modal').classList.contains('hidden');
    window.resetEditor=async(native=false)=>{
      if(editorOpen())closeEdit();controllerBackLastAt=0;
      const game=structuredClone(fixtureGame);if(native)game.steamNative=true;
      openEdit(game);await frames();fixtureCalls.length=0;
    };
  `);
  if(!selectedSidebarCases||editorSaveCases.some(name=>selectedSidebarCases.includes(name))){
    await command('Emulation.setFocusEmulationEnabled',{enabled:true});
    for(const [index,height] of [720,800].entries()){
      const name=editorSaveCases[index];
      if(selectedSidebarCases&&!selectedSidebarCases.includes(name))continue;
      await command('Emulation.setDeviceMetricsOverride',{width:1280,height,deviceScaleFactor:1,mobile:false});
      await command('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
      let error;
      try{
        await evaluate(`(async()=>{
          window.saveTraces=()=>fixtureCalls.filter(call=>call.command==='libraryEditorSaveFeedback');
          window.saveRequests=()=>fixtureCalls.filter(call=>call.command==='saveEditor');
          window.saveAction=action=>{const e=new CustomEvent('workspace-action',{detail:action});e.ymccFeedback=0;window.dispatchEvent(e);return e.ymccFeedback;};
          window.stageSave=async(kind='name',reply='match',touchBucket=false)=>{
            if(editorOpen())closeEdit();
            editorSaveTasks.delete(normalizedUiPath(fixtureGame.gameDirectory));
            fixtureCalls.length=0;fixtureHoldSave=false;window.fixtureReleaseSave=null;
            const data=structuredClone(fixtureSnapshot),key=normalizedUiPath(fixtureGame.primaryExecutable);
            data.dataRoot='G:/Fixture/Data';data.manualOverrides={items:{[key]:{name:'Saved name',launchConfiguration:{mode:'direct',source:'',workingDirectory:'',command:''}}}};
            const bucketKey=normalizedUiPath(fixtureGame.gameDirectory);
            const alternate=fixtureGame.primaryExecutable.slice(0,-'Game.exe'.length)+'Alternate.exe';
            const targetKey=normalizedUiPath(alternate),targetAlias=alternate.replaceAll(String.fromCharCode(92),'/');
            const occupied=kind.startsWith('primary-name-');
            const mixedIdentity=kind.startsWith('primary-id-');
            const mixedBucket=kind.startsWith('primary-bucket'),full=kind==='primary-bucket-full';
            const reopenedBucket=kind.startsWith('bucket-reopen');
            const mixedArtwork=full||kind.startsWith('primary-artwork'),mixedLaunch=full||kind.startsWith('primary-launch')||kind==='primary-artwork-launch';
            const coverPath='G:/Fixture/Data/original.bmp';
            const priorLaunch={mode:'manual',source:'',workingDirectory:'',command:'Alternate.exe --safe'};
            if(occupied)data.manualOverrides.items[targetAlias]={name:'Independent name'};
            if(mixedBucket){
              const owner=fixtureGame.gameDirectory;
              delete data.manualOverrides.items[key].name;
              data.config.manualBuckets={[key]:{gameDirectory:owner,bucket:'non-game'},
                [targetAlias]:{gameDirectory:owner,bucket:'unclassified'},
                ['G:/Other/Unrelated.exe']:{gameDirectory:'G:/Other',bucket:'non-game'}};
            }
            if(reopenedBucket){
              const owner=fixtureGame.gameDirectory;
              data.library.games[0].primaryExecutable=alternate;
              data.config.manualBuckets={[bucketKey]:{gameDirectory:owner,bucket:kind==='bucket-reopen-same'?'auto':'unclassified'},
                [key]:{gameDirectory:owner,bucket:'non-game'},
                ['G:/Other/Unrelated.exe']:{gameDirectory:'G:/Other',bucket:'non-game'}};
            }
            if(mixedArtwork){
              data.manualOverrides.items[key]={cover:{file:'G:/Fixture/old.bmp',portableFile:coverPath,available:true},
                artworkProtection:{cover:'manual',long:'deleted',wallpaper:'deleted'}};
              data.manualOverrides.items[targetAlias]={long:{file:'G:/Fixture/independent.bmp'},artworkProtection:{long:'manual'}};
              if(kind==='primary-artwork-explicit')data.manualOverrides.items[targetAlias].cover={file:'G:/Fixture/target.bmp'};
              if(kind==='primary-artwork-preserved')data.manualOverrides.items[targetAlias].artworkProtection={cover:'deleted',long:'manual',wallpaper:'deleted'};
            }
            if(mixedLaunch){
              const old=data.manualOverrides.items[key]||{};delete old.name;
              old.launchConfiguration={mode:'auto',source:'G:/Fixture/OldTool.exe',workingDirectory:'G:/Fixture/OldDirectory',command:'OldTool.exe'};
              data.manualOverrides.items[key]=old;
              data.manualOverrides.items[targetAlias]??={};
              data.manualOverrides.items[targetAlias].launchConfiguration=priorLaunch;
              if(kind==='primary-launch-conflict')data.manualOverrides.items[alternate.toUpperCase()]={launchConfiguration:{...priorLaunch,command:'Other.exe'}};
            }
            if(mixedIdentity){
              data.manualOverrides.items[key]=kind==='primary-id-and-name'?{name:'Saved name',steamId:620}:{steamId:620};
              if(['primary-id-tombstone','primary-id-explicit-clear'].includes(kind))data.manualOverrides.items[key]={idCleared:true,igdbId:83};
              if(kind==='primary-id-preserved'||kind==='primary-id-explicit-clear')data.manualOverrides.items[targetAlias]={steamId:730};
              if(kind==='primary-id-preserved-igdb'||kind==='primary-id-explicit')data.manualOverrides.items[targetAlias]={igdbId:83};
              if(kind==='primary-id-preserved-clear')data.manualOverrides.items[targetAlias]={idCleared:true};
              if(kind==='primary-id-projected'){
                delete data.manualOverrides.items[key];
                data.steamPlan.items=[{...fixtureGame,appId:620,status:'already-in-steam'}];
              }
            }
            if(kind.startsWith('primary')){
              data.library.games[0].candidates=[{path:fixtureGame.primaryExecutable},{path:alternate}];
              if(kind==='primary')delete data.manualOverrides.items[key];
            }
            if(kind==='auto-bucket')data.config.manualBuckets={[bucketKey]:{gameDirectory:fixtureGame.gameDirectory,bucket:'non-game'}};
            if(['id','clear-id','name-and-id'].includes(kind))data.manualOverrides.items[key].steamId=620;
            if(kind==='native-cover'){
              delete data.library.games[0].primaryExecutable;
              Object.assign(data.library.games[0],{steamNative:true,nativeSteamAppId:620});
            }
            applyLibrarySnapshot(data);openEdit(mergedGames()[0]);await frames();
            check(document.hasFocus()&&activeWorkspaceModal()?.id==='edit-modal','Editor is not the current foreground layer');
            const next=structuredClone(data),config={mode:'manual',source:'',workingDirectory:'',command:'game.exe'};
            if(mixedLaunch&&kind!=='primary-launch-preserved')changeEditLaunch({mode:'direct'});
            if(kind.startsWith('primary')){
              const dropdown=workspaceDropdownForSelect($('#edit-primary-select'));
              focusWorkspaceElement(dropdown.trigger);check(saveAction('accept')===5,'Could not open primary dropdown');
              await frames();lastDirectionalActionAt=0;
              check(saveAction('navigate-down')===1&&dropdown.highlight===1,'Could not move to alternate primary');
              check(saveAction('accept')===5&&editDraft.game.primaryExecutable===alternate&&!saveRequests().length,'Primary draft selection performed a write');
              if(mixedBucket)check(editDraft.bucket==='unclassified','Category preview used the old EXE instead of the prospective class');
              Object.assign(next.library.games[0],{primaryExecutable:alternate,selectionSource:'manual',selectionLocked:reply!=='unlocked-inventory'});
              if(reply==='foreign-inventory')next.library.games[0].primaryExecutable=fixtureGame.primaryExecutable;
              if(reply!=='missing-primary-config')next.config.manualPrimary={[bucketKey]:{gameDirectory:fixtureGame.gameDirectory,
                exe:reply==='foreign-primary-config'?fixtureGame.primaryExecutable:alternate,source:'user',locked:reply!=='unlocked-primary-config',protectedFromAutomaticOverwrite:true}};
              if(kind==='primary-and-name')next.manualOverrides.items[targetKey]={name:reply==='foreign-name'?'Different name':'Saved name'};
              if(['primary-name-explicit','primary-name-clear','primary-name-same'].includes(kind)){
                const name=kind==='primary-name-clear'?'':kind==='primary-name-same'?'Independent name':'New target name';
                $('#identity-name').value=name;$('#identity-name').dispatchEvent(new Event('input',{bubbles:true}));
                next.manualOverrides.items[targetKey]=name?{name}:{};
              }
              if(reply==='concurrent-name'){
                const nearer=structuredClone(data);nearer.manualOverrides.items[targetKey]={name:'External edit'};
                applyLibrarySnapshot(nearer);
              }
              if(reply==='concurrent-id'){
                const nearer=structuredClone(data);nearer.manualOverrides.items[targetKey]={steamId:999};
                applyLibrarySnapshot(nearer);
              }
              if(kind==='primary-id-explicit'){
                $('#identity-steam-id').value='400';$('#identity-steam-id').dispatchEvent(new Event('input',{bubbles:true}));
              }
              if(kind==='primary-id-explicit-clear'){
                const clear=$('#identity-steam-id-clear');focusWorkspaceElement(clear);
                check(saveAction('accept')===5&&editDraft.steamIdEdits===1,'Current clear did not claim the new EXE identity');
              }
              if(['primary-id-carry','primary-id-explicit','primary-id-and-name'].includes(kind)){
                next.manualOverrides.items[targetKey]=kind==='primary-id-and-name'?{name:'Saved name'}:{};
                if(reply!=='projected-id')next.manualOverrides.items[targetKey].steamId=reply==='foreign-id'?999:kind==='primary-id-explicit'?400:620;
                if(reply==='projected-id')next.steamPlan.items=[{...fixtureGame,primaryExecutable:alternate,appId:620,status:'already-in-steam'}];
              }
              if(['primary-id-tombstone','primary-id-explicit-clear'].includes(kind))
                next.manualOverrides.items[targetKey]=reply==='no-tombstone'?{}:{idCleared:true};
              if(mixedArtwork&&kind!=='primary-artwork-preserved'){
                if(kind==='primary-artwork-explicit')clearArtwork('cover');
                const row=next.manualOverrides.items[targetKey]=structuredClone(data.manualOverrides.items[targetAlias]);
                row.artworkProtection.wallpaper='deleted';row.wallpaperSourceRevision='new-revision';
                row.artworkProtection.cover=kind==='primary-artwork-explicit'?'deleted':'manual';
                if(kind==='primary-artwork-explicit')delete row.cover;
                else row.cover={file:coverPath,portableFile:'G:/Fixture/Data/alternate.bmp',available:reply!=='unavailable-art'};
                next.artworkSave={key:reply==='foreign-art'?key:targetKey,nativeCover:false,nativeAppId:'',
                  slots:{cover:editorArtworkSlot(row,'cover'),wallpaper:editorArtworkSlot(row,'wallpaper')}};
                if(reply==='concurrent-art'){
                  const nearer=structuredClone(data);nearer.manualOverrides.items[targetKey]={cover:{file:'Other.bmp'}};applyLibrarySnapshot(nearer);
                }
              }
              if(mixedLaunch&&kind!=='primary-launch-preserved'){
                const row=next.manualOverrides.items[targetKey]??=(structuredClone(data.manualOverrides.items[targetAlias]));
                row.launchConfiguration={...priorLaunch,mode:'direct'};
                next.launchSave={saved:true,configuration:{...row.launchConfiguration},scriptSync:reply==='preserved-script'?'preserved':'current'};
                if(reply==='wrong-launch')row.launchConfiguration.command='Wrong.exe';
                if(reply==='concurrent-launch'){
                  const nearer=structuredClone(data);nearer.manualOverrides.items[targetKey]={launchConfiguration:{...priorLaunch,command:'Other.exe'}};
                  applyLibrarySnapshot(nearer);
                }
              }
            }
            if(['name','name-and-id','name-and-bucket','name-and-artwork'].includes(kind)){$('#identity-name').value='New name';$('#identity-name').dispatchEvent(new Event('input',{bubbles:true}));next.manualOverrides.items[key].name=reply==='foreign'?'Different name':'New name';}
            if(['artwork','name-and-artwork','native-cover'].includes(kind)){
              const native=kind==='native-cover',assetPath='G:/Fixture/artwork/long.png';
              const row=native?((next.manualOverrides.nativeCovers={'620':{}})['620']):next.manualOverrides.items[key];
              clearArtwork('cover');
              row.artworkProtection={cover:'deleted'};
              if(!native){
                artworkDraft.long={state:'set',asset:{path:assetPath,file:assetPath}};markArtworkDraftDirty('long');
                row.long={file:assetPath,portableFile:'G:/Fixture/Data/long.png',source:'manual',available:reply!=='unavailable-art'};
                row.artworkProtection.long='manual';
              }
              const slots={cover:editorArtworkSlot(row,'cover')};
              if(!native)slots.long=editorArtworkSlot(row,'long');
              if(reply!=='missing-art')next.artworkSave={key:reply==='foreign-art'?'elsewhere':native?'620':key,nativeCover:native,nativeAppId:native?'620':'',slots};
              if(reply==='unstored-art')delete row.artworkProtection.cover;
              if(reply==='changed-art')row.long.file='G:/Other/foreign.png';
            }
            if(kind==='id'||kind==='name-and-id'){
              $('#identity-steam-id').value='400';$('#identity-steam-id').dispatchEvent(new Event('input',{bubbles:true}));
              if(reply==='projected-id'){delete next.manualOverrides.items[key].steamId;next.steamPlan.items=[{...fixtureGame,appId:400}];}
              else next.manualOverrides.items[key].steamId=reply==='foreign-id'?401:400;
            }
            if(kind==='clear-id'){
              $('#identity-steam-id-clear').click();delete next.manualOverrides.items[key].steamId;
              if(reply!=='no-tombstone')next.manualOverrides.items[key].idCleared=true;
            }
            if(kind==='launch'){changeEditLaunch(config);next.manualOverrides.items[key].launchConfiguration=config;next.launchSave={saved:true,configuration:config};}
            if(['bucket','auto-bucket','name-and-bucket'].includes(kind)||reopenedBucket||mixedBucket&&kind!=='primary-bucket-preserve'){
              const wanted=kind==='auto-bucket'||kind==='primary-bucket-auto'||reopenedBucket?'auto':'non-game',select=$('#edit-bucket-select');
              const dropdown=workspaceDropdownForSelect(select);
              focusWorkspaceElement(dropdown.trigger);check(saveAction('accept')===5,'Could not open bucket');
              await frames();
              const index=[...select.options].findIndex(option=>option.value===wanted);
              while(dropdown.highlight!==index){
                lastDirectionalActionAt=0;check(saveAction(dropdown.highlight<index?'navigate-down':'navigate-up')===1,'Bucket direction did not move the highlight');
              }
              if(touchBucket)check(editDraft.bucket===wanted&&editDraft.bucketEdits===0,'Touch fixture must start on unsaved Auto');
              else{
                const cue=saveAction('accept');
                check(cue===5&&editDraft.bucket===wanted&&!saveRequests().length,'Bucket selection mismatch: '+kind+'/'+reply+', cue='+cue+', draft='+editDraft.bucket);
              }
              if(mixedBucket){
                const owner=fixtureGame.gameDirectory,rows=next.config.manualBuckets;
                for(const spelling of [bucketKey,key,targetAlias])rows[spelling]={gameDirectory:owner,bucket:wanted};
                if(reply==='missing-bucket-alias')delete rows[key];
                if(reply!=='no-bucket-receipt')next.editorBucketSave={gameDirectory:owner,previousExecutable:reply==='wrong-bucket-old'?alternate:fixtureGame.primaryExecutable,
                  primaryExecutable:alternate,bucket:wanted,rows:editorBucketRows(rows,bucketKey,new Set([key,targetKey]))};
                if(reply==='old-bucket-reappeared')rows[key].bucket='unclassified';
                if(reply==='concurrent-bucket'){
                  const newer=structuredClone(data);newer.config.manualBuckets[targetAlias].bucket='not-in-steam';applyLibrarySnapshot(newer);
                }
              }else{
                const owner=fixtureGame.gameDirectory,rows=next.config.manualBuckets??={};
                rows[bucketKey]={gameDirectory:reply==='foreign-bucket-owner'?'G:/Other':owner,bucket:reply==='foreign-bucket'?'unclassified':wanted};
                if(reopenedBucket&&reply!=='old-bucket-reappeared')rows[key].bucket=wanted;
                if(reply!=='no-bucket-receipt')next.editorBucketSave={gameDirectory:owner,previousExecutable:'',
                  primaryExecutable:reopenedBucket?alternate:fixtureGame.primaryExecutable,bucket:wanted,
                  rows:editorBucketRows(rows,bucketKey,new Set([reopenedBucket?targetKey:key]))};
                if(reply==='no-bucket')delete next.config.manualBuckets;
              }
            }
            const operations=full?4:['primary-id-and-name','primary-artwork-launch'].includes(kind)?3:kind.startsWith('name-and-')||
              mixedBucket&&kind!=='primary-bucket-preserve'||
              ['primary-and-name','primary-name-explicit','primary-name-clear','primary-name-same','primary-id-carry','primary-id-tombstone',
                'primary-id-explicit','primary-id-explicit-clear','primary-artwork','primary-artwork-explicit','primary-launch'].includes(kind)?2:1;
            if(kind!=='none'&&reply!=='missing')next.editorSaveFeedback={operations,changed:reply==='zero'?0:reply==='malformed'?'1':1};
            if(reply==='wrong-root')next.dataRoot='G:/Fixture/Other';
            window.fixtureSaveReply=next;
            if(touchBucket)return;
            focusWorkspaceElement($(kind==='native-cover'?'#edit-folder':'#edit-search-game'));
            lastDirectionalActionAt=0;
            const navigation=saveAction('navigate-right');
            check(navigation===1&&document.activeElement.id==='edit-save-content','Adjacent direction did not reach Save with BasicNav: '+kind+' / '+navigation+' / '+document.activeElement.id);
          };
          window.pressSave=()=>check(saveAction('accept')===0,'Save emitted a synchronous cue');
          window.checkSave=async(committed,started=true,expectedWrites=1)=>{
            await waitFor(()=>!editSaveInFlight);await frames();
            const cues=saveTraces().map(call=>call.arguments);
            check(saveRequests().length===expectedWrites,'Save request count mismatch');
            check(cues.length===Number(started)+Number(committed),'Save feedback count mismatch '+JSON.stringify(cues));
            if(started)check(cues[0].committed===false,'Did not begin feedback before save');
            if(committed)check(cues[1].committed===true&&cues[1].sequence===cues[0].sequence,'Wrong commit feedback sequence');
          };
          fixtureEmit({kind:'event',event:'library-editor-save-feedback'});
          fixtureEmit({kind:'event',event:'library-interaction-feedback'});
          await stageSave();pressSave();await checkSave(true);
          check(saveRequests()[0].arguments.operations[0].arguments.editorExpectedName==='Saved name','Name write did not carry its original baseline');
          await stageSave('launch');pressSave();await checkSave(true);
          check(saveRequests()[0].arguments.operations[0].arguments.editorExpectedLaunch.mode==='direct','Launch write did not carry its original baseline');
          for(const kind of ['id','clear-id','name-and-id']){
            await stageSave(kind);pressSave();await checkSave(true);
            const operations=saveRequests()[0].arguments.operations,identity=operations.at(-1).arguments;
            check(operations.length===(kind==='name-and-id'?2:1)&&identity.editorExpectedIdentity?.steamId==='620'&&
              identity.editorExpectedIdentity?.idCleared===false&&(kind==='clear-id'||identity.manualName===''),
              'Identity did not carry the old ID or still submitted a stale name');
          }
          for(const [kind,reply] of [['id','foreign-id'],['id','projected-id'],['clear-id','no-tombstone'],['name-and-id','foreign-id']]){
            await stageSave(kind,reply);pressSave();await checkSave(false);
          }
          await stageSave('id');fixtureHoldSave=true;pressSave();$('#identity-steam-id').value='401';
          $('#identity-steam-id').dispatchEvent(new Event('input',{bubbles:true}));fixtureReleaseSave();await checkSave(false);
          await stageSave('none');pressSave();await checkSave(false,false,0);
          for(const reply of ['foreign','zero','missing','malformed','wrong-root']){await stageSave('name',reply);pressSave();await checkSave(false);}
          for(const kind of ['bucket','auto-bucket','name-and-bucket']){
            await stageSave(kind);pressSave();await checkSave(true);
            const operation=saveRequests()[0].arguments.operations.at(-1);
            check(operation.command==='setBucket'&&operation.arguments.editorExpectedBucket===(kind==='auto-bucket'?'non-game':'auto')&&
              operation.arguments.expectedPrimary===fixtureGame.primaryExecutable,'Bucket did not carry the opening baseline and card owner');
          }
          for(const [kind,reply] of [['bucket','foreign-bucket'],['bucket','foreign-bucket-owner'],['auto-bucket','no-bucket'],['name-and-bucket','foreign-bucket']]){
            await stageSave(kind,reply);pressSave();await checkSave(false);
          }
          for(const reply of ['old-bucket-reappeared','no-bucket-receipt']){
            await stageSave('bucket-reopen',reply);pressSave();await checkSave(false);
          }
          await stageSave('bucket-reopen');pressSave();await checkSave(true);
          const reopened=saveRequests()[0].arguments.operations;
          check(reopened.length===1&&reopened[0].command==='setBucket'&&reopened[0].arguments.editorPreviousPrimary===undefined&&
            reopened[0].arguments.editorExpectedBucket==='unclassified'&&
            reopened[0].arguments.editorExpectedBucketRows?.[normalizedUiPath(fixtureGame.primaryExecutable)]?.bucket==='non-game',
            'Reopened card omitted the exclusion owned by its former EXE');
          await stageSave('bucket-reopen-same');pressSave();await checkSave(true);
          const repaired=workspaceDropdownForSelect($('#edit-bucket-select'));
          focusWorkspaceElement(repaired.trigger);check(saveAction('accept')===5,'Could not reopen repaired category');
          await frames();check(saveAction('accept')===0,'Re-selecting already repaired Auto staged another change');
          focusWorkspaceElement($('#edit-save-content'));pressSave();await checkSave(true);
          await stageSave('bucket');fixtureFailures.saveEditor='Category changed';pressSave();await checkSave(false);delete fixtureFailures.saveEditor;
          await stageSave('bucket');fixtureHoldSave=true;pressSave();
          const bucket=$('#edit-bucket-select');for(const value of ['unclassified','non-game']){bucket.value=value;bucket.dispatchEvent(new Event('change',{bubbles:true}));}
          fixtureReleaseSave();await checkSave(false);
          for(const [kind,verb,steamId,igdbId] of [
            ['primary-id-carry','identifyOne','',''],['primary-id-tombstone','clearManualSteamId','',''],
            ['primary-id-explicit','identifyOne','','83'],['primary-id-explicit-clear','clearManualSteamId','730',''],
            ['primary-id-and-name','identifyOne','','']]){
            await stageSave(kind);pressSave();await checkSave(true);
            const op=saveRequests()[0].arguments.operations.at(-1),args=op.arguments;
            check(op.command===verb&&args.editorExpectedIdentity.steamId===steamId&&args.editorExpectedIdentity.igdbId===igdbId&&
              args.editorExpectedIdentity.idCleared===false&&args.gameDirectory===fixtureGame.gameDirectory&&
              normalizedUiPath(args.executable).endsWith('alternate.exe')&&!args.manualName,'Identity transfer lost the edit-time target baseline: '+kind);
          }
          for(const kind of ['primary-id-preserved','primary-id-preserved-igdb','primary-id-preserved-clear','primary-id-projected']){
            await stageSave(kind);pressSave();await checkSave(true);
            check(saveRequests()[0].arguments.operations.length===1,'Primary choice tried to overwrite an independent identity or persist a projection: '+kind);
          }
          for(const [kind,reply] of [['primary-id-carry','foreign-id'],['primary-id-carry','projected-id'],['primary-id-explicit-clear','no-tombstone']]){
            await stageSave(kind,reply);pressSave();await checkSave(false);
          }
          await stageSave('primary-id-carry','concurrent-id');fixtureFailures.saveEditor='主程序已保存，但其余内容未全部保存。';
          pressSave();await checkSave(false);delete fixtureFailures.saveEditor;
          check(saveRequests()[0].arguments.operations.at(-1).arguments.editorExpectedIdentity.steamId==='','Concurrent identity was accepted as a new baseline');
          await stageSave('primary-id-carry');fixtureHoldSave=true;pressSave();
          const idInput=$('#identity-steam-id');for(const value of ['400','620']){idInput.value=value;idInput.dispatchEvent(new Event('input',{bubbles:true}));}
          fixtureReleaseSave();await checkSave(false);
          await stageSave();fixtureFailures.saveEditor='Configuration changed';pressSave();await checkSave(false);delete fixtureFailures.saveEditor;
          await stageSave();fixtureHoldSave=true;pressSave();pressSave();window.dispatchEvent(new Event('blur'));fixtureReleaseSave();await checkSave(false);
          await stageSave();fixtureHoldSave=true;pressSave();saveAction('back');fixtureReleaseSave();await checkSave(false);
          await stageSave();fixtureHoldSave=true;pressSave();$('#identity-name').value='Later draft';$('#identity-name').dispatchEvent(new Event('input',{bubbles:true}));fixtureReleaseSave();await checkSave(false);
          await stageSave();$('#edit-save-content').click();await checkSave(false,false);
          await stageSave('primary');pressSave();await checkSave(true);
          const primary=saveRequests()[0].arguments.operations;
          check(primary.length===1&&primary[0].command==='setPrimary'&&primary[0].arguments.previousExecutable===fixtureGame.primaryExecutable&&
            normalizedUiPath(selectedActionGame.primaryExecutable).endsWith('alternate.exe'),'Primary save lost the baseline or did not rebase');
          pressSave();await checkSave(true);
          for(const reply of ['missing','missing-primary-config','foreign-primary-config','unlocked-primary-config','foreign-inventory','unlocked-inventory','zero']){
            await stageSave('primary',reply);pressSave();await checkSave(false);
          }
          await stageSave('primary');fixtureHoldSave=true;pressSave();
          const alternate=editDraft.game.primaryExecutable;
          for(const value of [fixtureGame.primaryExecutable,alternate]){
            const select=$('#edit-primary-select');select.value=value;select.dispatchEvent(new Event('change',{bubbles:true}));
          }
          fixtureReleaseSave();await checkSave(false);
          await stageSave('primary-and-name');pressSave();await checkSave(true);
          const carried=saveRequests()[0].arguments.operations;
          check(carried.map(op=>op.command).join(',')==='setPrimary,saveManualName'&&carried[1].arguments.editorExpectedName===''&&
            carried[1].arguments.gameDirectory===fixtureGame.gameDirectory,'Name transfer lost its opening target or baseline');
          await stageSave('primary-name-preserved');pressSave();await checkSave(true);
          check(saveRequests()[0].arguments.operations.length===1&&selectedActionGame.override.name==='Independent name','Name transfer overwrote the existing alias');
          for(const kind of ['primary-name-explicit','primary-name-clear','primary-name-same']){
            await stageSave(kind);pressSave();await checkSave(true);
            const name=saveRequests()[0].arguments.operations.at(-1).arguments;
            check(name.editorExpectedName==='Independent name'&&name.clearName===(kind==='primary-name-clear'),'Explicit name edit did not use the target alias baseline');
          }
          await stageSave('primary-and-name','foreign-name');pressSave();await checkSave(false);
          await stageSave('primary-and-name','concurrent-name');fixtureFailures.saveEditor='主程序已保存，但其余内容未全部保存。';
          pressSave();await checkSave(false);delete fixtureFailures.saveEditor;
          check(saveRequests()[0].arguments.operations.at(-1).arguments.editorExpectedName===''&&
            editorSaveTasks.get(normalizedUiPath(fixtureGame.gameDirectory)).phase==='failed','Concurrent name edit silently replaced the opening baseline');
          await stageSave('primary-and-name');fixtureHoldSave=true;pressSave();
          const primarySelect=$('#edit-primary-select'),selected=editDraft.game.primaryExecutable;
          for(const value of [fixtureGame.primaryExecutable,selected]){primarySelect.value=value;primarySelect.dispatchEvent(new Event('change',{bubbles:true}));}
          fixtureReleaseSave();await checkSave(false);
          for(const kind of ['primary-artwork','primary-artwork-explicit','primary-artwork-launch']){
            await stageSave(kind);pressSave();await checkSave(true);
            const ops=saveRequests()[0].arguments.operations,args=ops[1].arguments;
            check(ops[1].command==='saveArtworkOverride'&&Object.keys(args.editorExpectedArtwork).join(',')==='cover,wallpaper'&&
              args.editorArtworkTargetAppId===''&&args.clearWallpaper&&!Object.hasOwn(args,'longPath')&&
              args.clearCover===(kind==='primary-artwork-explicit'),'Mixed artwork changed a protected slot or lost a requested slot');
            check(Object.keys(args.editorExpectedArtwork.cover.rows).length===(kind==='primary-artwork-explicit'?1:0),'Mixed artwork lost the prospective alias');
          }
          for(const kind of ['primary-artwork-preserved','primary-launch-preserved']){
            await stageSave(kind);pressSave();await checkSave(true);
            check(saveRequests()[0].arguments.operations.length===1,'Mixed save overwrote an independent configuration');
          }
          await stageSave('primary-launch');pressSave();await checkSave(true);
          const launch=saveRequests()[0].arguments.operations[1].arguments;
          check(launch.editorExpectedLaunch.mode==='manual'&&launch.configuration.mode==='direct'&&
            launch.configuration.source===''&&launch.configuration.command==='Alternate.exe --safe','Mixed launch used old EXE values or lacked the prospective alias');
          for(const [kind,reply] of [['primary-artwork','foreign-art'],['primary-artwork','unavailable-art'],
            ['primary-launch','preserved-script'],['primary-launch','wrong-launch']]){
            await stageSave(kind,reply);pressSave();await checkSave(false);
          }
          await stageSave('primary-launch-conflict');pressSave();await checkSave(false,false,0);
          await stageSave('primary-bucket-preserve');pressSave();await checkSave(true);
          check(saveRequests()[0].arguments.operations.length===1,'Unedited category issued a configuration write');
          for(const kind of ['primary-bucket','primary-bucket-auto','primary-bucket-full']){
            await stageSave(kind);pressSave();await checkSave(true);
            const op=saveRequests()[0].arguments.operations.find(op=>op.command==='setBucket'),args=op.arguments;
            const old=normalizedUiPath(fixtureGame.primaryExecutable);
            check(args.editorExpectedBucket==='unclassified'&&args.editorPreviousPrimary===fixtureGame.primaryExecutable&&
              args.editorExpectedBucketRows[old].bucket==='non-game'&&Object.keys(args.editorExpectedBucketRows).length===2&&
              args.bucket===(kind==='primary-bucket-auto'?'auto':'non-game'),'Mixed classification lost the target or source alias baseline');
          }
          for(const reply of ['no-bucket-receipt','wrong-bucket-old','old-bucket-reappeared','missing-bucket-alias']){
            await stageSave('primary-bucket',reply);pressSave();await checkSave(false);
          }
          await stageSave('primary-bucket','concurrent-bucket');fixtureFailures.saveEditor='主程序已保存，但其余内容未全部保存。';
          pressSave();await checkSave(false);delete fixtureFailures.saveEditor;
          check(saveRequests()[0].arguments.operations.at(-1).arguments.editorExpectedBucket==='unclassified','Concurrent category silently became the edit baseline');
          await stageSave('primary-bucket');fixtureHoldSave=true;pressSave();
          const categoryPicker=$('#edit-bucket-select');for(const value of ['unclassified','non-game']){
            categoryPicker.value=value;categoryPicker.dispatchEvent(new Event('change',{bubbles:true}));
          }
          fixtureReleaseSave();await checkSave(false);
          for(const [kind,reply] of [['primary-artwork','concurrent-art'],['primary-launch','concurrent-launch']]){
            await stageSave(kind,reply);fixtureFailures.saveEditor='主程序已保存，但其余内容未全部保存。';
            pressSave();await checkSave(false);delete fixtureFailures.saveEditor;
            const args=saveRequests()[0].arguments.operations[1].arguments;
            check(kind==='primary-artwork'?Object.keys(args.editorExpectedArtwork.cover.rows).length===0:
              args.editorExpectedLaunch.command==='Alternate.exe --safe','A late change became the new baseline');
          }
          for(const kind of ['artwork','name-and-artwork','native-cover']){
            await stageSave(kind);pressSave();await checkSave(true);
            const op=saveRequests()[0].arguments.operations.at(-1);
            check(op.command==='saveArtworkOverride'&&op.arguments.editorExpectedArtwork.cover&&op.arguments.editorArtworkTargetAppId===(kind==='native-cover'?'620':''),'Artwork save lost slot or owner baseline');
          }
          for(const reply of ['missing-art','foreign-art','unstored-art','unavailable-art','changed-art','zero']){
            await stageSave('artwork',reply);pressSave();await checkSave(false);
          }
          await stageSave('artwork');fixtureHoldSave=true;pressSave();clearArtwork('cover');fixtureReleaseSave();await checkSave(false);
          await stageSave('bucket-reopen-same','match',true);
        })()`);
        const autoPoint=await evaluate(`(()=>{const menu=workspaceDropdownForSelect($('#edit-bucket-select')).menu;
          const r=menu.querySelector('[role="option"][aria-selected="true"]').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
        await command('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[autoPoint]});
        await command('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
        await evaluate(`(async()=>{await waitFor(()=>editDraft.bucketEdits===1);
          check(!saveRequests().length&&fixtureCalls.filter(call=>call.command==='librarySelectionFeedback').length===1,
            'Trusted touch did not stage the Auto repair with one selection cue');})()`);
        const point=await evaluate(`(()=>{const r=$('#edit-save-content').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
        await command('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
        await command('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
        await evaluate(`(async()=>{await waitFor(()=>saveRequests().length===1);await checkSave(true);closeEdit();})()`);
        await evaluate(`stageSave('artwork')`);
        const artworkPoint=await evaluate(`(()=>{const r=$('#edit-save-content').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
        await command('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[artworkPoint]});
        await command('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
        await evaluate(`(async()=>{await waitFor(()=>saveRequests().length===1);await checkSave(true);closeEdit();})()`);
        await evaluate(`stageSave('primary-bucket-full')`);
        const primaryPoint=await evaluate(`(()=>{const r=$('#edit-save-content').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
        await command('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[primaryPoint]});
        await command('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
        await evaluate(`(async()=>{await waitFor(()=>saveRequests().length===1);await checkSave(true);closeEdit();})()`);
      }catch(cause){error=cause;}
      cases.push({name,passed:!error,...(error?{error:error.message}:{})});
      fs.writeFileSync(path.join(root,'case-observations',String(cases.length)+'.json'),JSON.stringify(cases.at(-1),null,2),{flag:'wx'});
      if(error)throw error;
    }
    await command('Emulation.setTouchEmulationEnabled',{enabled:false});
    await command('Emulation.setFocusEmulationEnabled',{enabled:false});
  }
  if(!selectedSidebarCases||interactionCases.some(name=>selectedSidebarCases.includes(name))){
    await command('Emulation.setFocusEmulationEnabled',{enabled:true});
    await command('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
    const run=expression=>evaluate('(async()=>{'+expression+'})()');
    const touch=async selector=>{
      const point=await evaluate(`(()=>{const el=$(${JSON.stringify(selector)});el.scrollIntoView({block:'nearest'});const r=el.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
      await command('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
      await command('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    };
    for(const [index,height] of [720,800].entries()){
      const name=interactionCases[index];
      if(selectedSidebarCases&&!selectedSidebarCases.includes(name))continue;
      await command('Emulation.setDeviceMetricsOverride',{width:1280,height,deviceScaleFactor:1,mobile:false});
      let error;
      try{
        await run(`
          window.interactionAction=action=>{lastDirectionalActionAt=0;const e=new CustomEvent('workspace-action',{detail:action});e.ymccFeedback=0;window.dispatchEvent(e);return e.ymccFeedback;};
          window.interactions=command=>fixtureCalls.filter(call=>call.command===command);
          window.launchCues=()=>interactions('libraryLaunchFileFeedback').map(call=>call.arguments);
          window.checkLaunch=async(command,changed,started=true)=>{
            await waitFor(()=>interactions(command).length===1&&!editLaunchMenu?.busy);await frames();
            const cues=launchCues();
            check(cues.length===Number(started)+Number(changed),'VBS feedback count mismatch '+JSON.stringify(cues));
            if(started)check(cues[0].committed===false,'Expected VBS feedback origin');
            if(changed)check(cues[1].sequence===cues[0].sequence&&cues[1].committed===true,'Expected same VBS feedback receipt');
          };
          window.vbsPath='G:/Fixture/Games/Portal/StartGame.vbs';
          window.vbsBase={mode:'auto',source:'G:/Fixture/Games/Portal/Launch.bat',workingDirectory:'',command:''};
          window.stageLaunch=async(reply,state='present')=>{
            if(editorOpen())closeEdit();
            const data=structuredClone(fixtureSnapshot);
            data.dataRoot='G:/Fixture/Data';data.manualOverrides={items:{[normalizedUiPath(fixtureGame.primaryExecutable)]:{launchConfiguration:vbsBase}}};
            applyLibrarySnapshot(data);openEdit(mergedGames()[0]);await frames();
            window.fixtureLaunchReplies={launchFileState:{fileState:state,script:vbsPath},updateLaunchFile:reply||{fileState:'present',script:vbsPath,updated:true,backup:vbsPath+'.bak'},createLaunchFile:{fileState:'present',script:vbsPath,created:true},deleteLaunchFile:{fileState:'missing',script:vbsPath,deleted:true}};
            window.fixtureHoldLaunchUpdate=false;window.fixtureReleaseLaunchUpdate=null;
            focusWorkspaceElement($('#edit-launch-open'));
            check(interactionAction('accept')===3,'VBS A did not open menu');
            await waitFor(()=>editLaunchMenu&&!editLaunchMenu.busy);await frames();fixtureCalls.length=0;
          };
          window.openVbsUpdate=()=>{
            check(document.activeElement.id==='edit-launch-main','Menu did not focus first action');
            check(interactionAction('navigate-right')===1&&document.activeElement.id==='edit-launch-update','Right did not reach update: '+document.activeElement.id);
            check(interactionAction('accept')===3&&activeWorkspaceModal()?.id==='confirm-modal','VBS update did not open confirmation');
          };
          window.acceptVbs=()=>{
            focusWorkspaceElement($('#confirm-cancel'));
            check(interactionAction('navigate-right')===1&&document.activeElement.id==='confirm-confirm','Direction did not reach confirm');
            check(interactionAction('accept')===0,'Successful VBS cue fired before write');
          };
          fixtureEmit({kind:'event',event:'library-interaction-feedback'});
          await stageLaunch();openVbsUpdate();check(interactionAction('back')===4,'B did not dismiss confirmation');await frames();
          check(interactions('updateLaunchFile').length===0&&launchCues().length===0,'Cancelled VBS update registered a save');
          await stageLaunch();openVbsUpdate();acceptVbs();await checkLaunch('updateLaunchFile',true);
          const args=interactions('updateLaunchFile')[0].arguments;
          check(args.expectedScript===vbsPath&&args.editorExpectedLaunch.source===vbsBase.source,'VBS did not carry current script and saved baseline');
          check(interactions('launchFileState').length===0,'VBS success used another state read');
          await stageLaunch({fileState:'present',script:vbsPath,unchanged:true});openVbsUpdate();acceptVbs();await checkLaunch('updateLaunchFile',false);
          await stageLaunch({fileState:'present',script:vbsPath+'.foreign',updated:true,backup:vbsPath+'.bak'});openVbsUpdate();acceptVbs();await checkLaunch('updateLaunchFile',false);
          await stageLaunch();openVbsUpdate();fixtureFailures.updateLaunchFile='Saved launch config was changed';acceptVbs();await checkLaunch('updateLaunchFile',false);delete fixtureFailures.updateLaunchFile;
          check(interactions('launchFileState').length===1,'Rejected VBS changed existing refresh behavior');
          await stageLaunch();openVbsUpdate();fixtureHoldLaunchUpdate=true;acceptVbs();await waitFor(()=>fixtureReleaseLaunchUpdate);
          interactionAction('back');fixtureReleaseLaunchUpdate();await checkLaunch('updateLaunchFile',false);
          await stageLaunch();openVbsUpdate();fixtureHoldLaunchUpdate=true;acceptVbs();await waitFor(()=>fixtureReleaseLaunchUpdate);
          window.dispatchEvent(new Event('blur'));fixtureReleaseLaunchUpdate();await checkLaunch('updateLaunchFile',false);
          await stageLaunch();openVbsUpdate();$('#confirm-confirm').click();await checkLaunch('updateLaunchFile',false,false);
          await stageLaunch(null,'missing');check(interactionAction('accept')===0,'Create fired confirmation before reply');await checkLaunch('createLaunchFile',true);
          await stageLaunch();focusWorkspaceElement($('#edit-launch-delete'));
          check(interactionAction('accept')===3,'Delete confirmation did not open');acceptVbs();await checkLaunch('deleteLaunchFile',true);
          await stageLaunch();openVbsUpdate();
        `);
        await touch('#confirm-confirm');
        await run(`
          await checkLaunch('updateLaunchFile',true);closeEdit();delete window.fixtureLaunchReplies;fixtureCalls.length=0;
          librarySidebarPage('library',false);
          focusWorkspaceElement($('#manual-game-settings-toggle'));
          check(interactionAction('navigate-up')===1&&document.activeElement.id==='directory-settings-toggle','Direction did not reach sources');
          check(interactionAction('accept')===2&&librarySidebarState().page==='sources','Sources A did not report InnerTabs');
          check(interactionAction('back')===2&&librarySidebarState().page==='library','B did not report actual return');
          check(interactions('libraryManagementFeedback').length===0,'Controller page change invoked touch output as well');
        `);
        await touch('#directory-settings-toggle');
        await run(`await waitFor(()=>interactions('libraryManagementFeedback').length===1);check(librarySidebarState().page==='sources','Touch failed to go to sources');`);
        await touch('#directory-settings-toggle');
        await run(`check(interactions('libraryManagementFeedback').length===1,'Touch reselect emitted feedback');`);
        await touch('#manual-game-settings-toggle');
        await run(`check(librarySidebarState().page==='manual'&&interactions('libraryManagementFeedback').length===2,'Touch did not switch to manual exactly once');`);
        await touch('#library-management-back');
        await run(`check(librarySidebarState().page==='library'&&interactions('libraryManagementFeedback').length===3,'Touch return did not report InnerTabs exactly once');`);
      }catch(cause){error=cause;}
      cases.push({name,passed:!error,...(error?{error:error.message}:{})});
      fs.writeFileSync(path.join(root,'case-observations',String(cases.length)+'.json'),JSON.stringify(cases.at(-1),null,2),{flag:'wx'});
      if(error)throw error;
    }
    await command('Emulation.setTouchEmulationEnabled',{enabled:false});
    await command('Emulation.setFocusEmulationEnabled',{enabled:false});
  }
  await test('native-covers-without-primary-are-pointer-and-controller-editable', `
    const previous=snapshot,previousFixtures=fixtureSnapshot,previousTab=activeTab;
    const previousFocus=Object.getOwnPropertyDescriptor(document,'hasFocus');
    const previousCalls=fixtureCalls.slice();
    const native=(name,id,primaryExecutable=null)=>({gameDirectory:'G:/FixtureSteam/steamapps/common/'+name,directoryName:name,primaryExecutable,steamNative:true,nativeSteamAppId:id,candidates:[]});
    const newer=[native('A1',4209920),native('Project Zomboid',108600)],old=native('Old native',620,'G:/FixtureSteam/steamapps/common/Old native/game.exe'),unknown=native('Unconfirmed',0);
    const games=[...newer,old,unknown];
    const calls=name=>fixtureCalls.filter(item=>item.command===name);
    const nav=action=>{lastDirectionalActionAt=0;controllerBackLastAt=0;routeWorkspaceAction(action);};
    const hidden=id=>$(id).classList.contains('hidden');
    const preview=type=>$('#artwork-'+type+'-preview');
    const image='G:/FixtureSteam/portrait.png';
    fixtureSnapshot={...previousFixtures,library:{games},steamPlan:{items:games.map(row=>({...row,status:'already-in-steam'}))}};
    window.fixtureLaunchReplies={pickArtwork:{path:image}};
    try{
      Object.defineProperty(document,'hasFocus',{configurable:true,value:()=>true});
      snapshot=normalizeWorkspaceSnapshot(structuredClone(fixtureSnapshot),snapshot);
      activeTab='native-steam';renderLibrary();
      for(const row of newer){
        const card=libraryCards().find(item=>item.dataset.directory===keyFor(row));
        check(card,'Native fixture card missing');focusWorkspaceElement(card);nav('edit');await frames();
        check(editorOpen()&&keyFor(selectedActionGame)===keyFor(row),'Controller did not open the intended editor');
        check(preview('cover').tabIndex===0&&preview('long').tabIndex===0&&getComputedStyle(preview('cover')).cursor==='pointer','Unconfirmed EXE disabled the cover');
        check($('#edit-save-content').disabled,'Unchanged native editor allowed saving');
        check(document.activeElement===preview('cover'),'Expected initial cover focus, got '+document.activeElement?.outerHTML.slice(0,150)+'; modal='+activeWorkspaceModal()?.id+'; active='+libraryRenderAllowed()+'; visible='+visibleFocusables($('#edit-modal')).includes(preview('cover')));
        nav('navigate-down');check(document.activeElement===preview('long'),'Horizontal cover unreachable');
        nav('accept');await frames();check(!hidden('#artwork-action-modal')&&artworkActionType==='long','A did not open horizontal cover actions');
        nav('accept');await waitFor(()=>calls('searchArtwork').some(item=>item.arguments.steamAppId===String(row.nativeSteamAppId)));
        check(!hidden('#artwork-search-modal'),'A did not open the cover candidate selector');nav('back');await frames();
        check(hidden('#artwork-search-modal')&&document.activeElement===preview('long'),'B did not return from candidates to the horizontal cover');
        preview('cover').click();await frames();check(!hidden('#artwork-action-modal')&&artworkActionType==='cover','Mouse did not open vertical cover actions');
        $('#artwork-action-replace').click();await waitFor(()=>artworkDraft.dirty.cover);check(!$('#edit-save-content').disabled,'Cover edit did not enable Save');
        preview('long').click();await frames();$('#artwork-action-delete').click();
        const id=String(row.nativeSteamAppId),before=calls('saveEditor').length;
        fixtureSnapshot.manualOverrides={items:{},nativeCovers:{[id]:{cover:{file:image},artworkProtection:{cover:'manual',long:'deleted'}}}};
        $('#edit-save-content').click();await waitFor(()=>calls('saveEditor').length===before+1&&!editSaveInFlight);
        const batch=calls('saveEditor').at(-1).arguments,ops=batch.operations;
        check(batch.refreshNativeArtwork&&ops.length===1&&ops[0].command==='saveArtworkOverride','Cover save changed unrelated settings');
        const args=ops[0].arguments;
        check(args.nativeSteamAppId===id&&keyFor(args)===keyFor(row)&&args.coverPath===image&&args.clearLong===true&&!('executable' in args)&&!('wallpaperPath' in args),'Cover save had incorrect identity or slots');
        check(artworkDraft.cover.asset?.file===image&&artworkDraft.long.state==='deleted','Saved native covers did not project back into the editor');
        nav('back');await frames();check(!editorOpen()&&libraryCards().some(item=>item===document.activeElement&&item.dataset.directory===keyFor(row)),'Back did not restore the native card');
      }
      openEdit(mergedGames().find(row=>keyFor(row)===keyFor(old)));await frames();
      preview('cover').click();await frames();check(!hidden('#artwork-action-modal'),'Old native cover lost mouse access');
      nav('back');await frames();check(document.activeElement===preview('cover'),'Old native cover lost B focus return');closeEdit();
      openEdit(mergedGames().find(row=>keyFor(row)===keyFor(unknown)));await frames();
      preview('cover').click();check(hidden('#artwork-action-modal')&&preview('cover').tabIndex<0,'No confirmed AppID granted cover access');
    } finally {
      if(editorOpen())closeEdit();fixtureSnapshot=previousFixtures;delete window.fixtureLaunchReplies;snapshot=previous;activeTab=previousTab;renderLibrary();
      if(previousFocus)Object.defineProperty(document,'hasFocus',previousFocus);else delete document.hasFocus;
      fixtureCalls.splice(0,fixtureCalls.length,...previousCalls);
    }
  `);
  await test('startup-detects-account-despite-cached-no-account', `
    if(steamAccountRequest)await steamAccountRequest;
    check(fixtureCalls.some(call=>call.command==='steamAccounts'),'Startup did not detect accounts');
    check($('#steam-target-status').textContent.includes('已发现 1 个'),'Cached no-account warning survived startup');
    check($('#confirm-modal').classList.contains('hidden'),'False login/install modal opened');
    check($('#busy').classList.contains('hidden'),'Account probe blocked the library');`);
  await test('older-game-snapshot-does-not-reintroduce-login-warning', `
    applyLibrarySnapshot(structuredClone(fixtureSnapshot));
    check($('#steam-target-status').textContent.includes('已发现 1 个'),'Older scan replaced fresh account state');`);
  await test('no-account-directory-does-not-claim-signed-out-or-offer-install', `
    fixtureSteamAccounts={accounts:[],steamStatus:'installed-no-account'};
    await refreshSteamAccountDiscovery(true);
    check($('#steam-target-status').textContent.includes('暂未检测到'),'Missing account was hidden');
    check(!/未登录|尚未登录/.test($('#steam-target-status').textContent),'Missing directory was called signed out');
    check($('#confirm-modal').classList.contains('hidden'),'Installed Steam was offered installation');`);
  await test('focus-return-recovers-accounts-without-another-click', `
    fixtureSteamAccounts={accounts:[{accountId:'1000',steamRoot:'G:/FixtureSteam'}],steamStatus:'ready'};
    steamAccountLastCheck=Date.now()-STEAM_ACCOUNT_RECHECK_MS-1;
    window.dispatchEvent(new Event('focus'));
    if(steamAccountRequest)await steamAccountRequest;
    check($('#steam-target-status').textContent.includes('已发现 1 个'),'Focus did not recheck after login');
    check($('#in-steam-limitation').classList.contains('hidden'),'Stale warning remained visible');`);
  await test('controller-X-opens-editor-with-locked-inputs-and-no-keyboard', `
    activeTab=category(mergedGames()[0]);renderLibrary();const card=libraryCards()[0];check(card,'Fixture card missing');
    focusLibraryCard(card);fixtureCalls.length=0;routeWorkspaceAction('edit');await frames();
    check(editorOpen(),'X did not open editor');check($('#identity-name').readOnly && $('#identity-steam-id').readOnly,'Opened editable inputs');
    check(keyboardCalls().length===0,'Opening X requested keyboard');`);
  await test('controller-focus-and-direction-do-not-request-keyboard', `
    await resetEditor();
    for(let i=0;i<8;i++){const input=$(i%2?'#identity-name':'#identity-steam-id');focusWorkspaceElement(input);routeWorkspaceAction(i%2?'navigate-down':'navigate-up');}
    check($('#identity-name').readOnly && $('#identity-steam-id').readOnly,'Navigation unlocked input');
    check(keyboardCalls().length===0,'Navigation requested keyboard');`);
  await evaluate("focusWorkspaceElement($('#identity-name'));window.lockedInputValue=$('#identity-name').value;");
  await command('Input.insertText',{text:'must-not-be-entered'});
  await test('navigation-selected-readonly-field-does-not-accept-text', `
    check($('#identity-name').value===lockedInputValue && !editDraft.identityDirty,'Locked field accepted typing');
    check(keyboardCalls().length===0,'Locked text attempt requested keyboard');`);
  await test('A-unlocks-only-selected-name-and-requests-keyboard-once', `
    await resetEditor();focusWorkspaceElement($('#identity-name'));routeWorkspaceAction('accept');
    check(!$('#identity-name').readOnly && $('#identity-name').dataset.controllerEditing==='true','A did not enter text mode');
    check($('#identity-steam-id').readOnly,'A unlocked unrelated input');check(keyboardCalls().length===1,'Keyboard was not explicitly requested once');`);
  await command('Input.insertText',{text:' — edited'});
  await test('real-browser-text-input-updates-draft', `
    check($('#identity-name').value.includes('edited'),'Text input was lost');
    check(editDraft.identityDirty && editDraft.game.override.name===$('#identity-name').value.trim(),'Text input did not update draft');`);
  await test('physical-caret-arrows-stay-in-text-mode', `
    const input=$('#identity-name'),event=new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true,cancelable:true});
    input.dispatchEvent(event);check(!event.defaultPrevented && !input.readOnly && document.activeElement===input,'Physical caret arrows were routed as navigation');`);
  await test('B-leaves-input-without-closing-editor-or-arming-double-B', `
    controllerBackLastAt=performance.now();const name=$('#identity-name');routeWorkspaceAction('back');
    check(editorOpen() && name.readOnly && !name.dataset.controllerEditing,'B closed editor instead of ending input');
    check(document.activeElement===name,'B did not keep selected field');
    check(controllerBackLastAt===0 && !fixtureCalls.some(call=>call.command==='closeWorkspace'),'Input B armed workspace exit');`);
  await test('next-B-closes-editor-and-returns-to-card', `
    routeWorkspaceAction('back');await frames();check(!editorOpen(),'Second B did not return to library');
    check(document.activeElement?.classList.contains('game-card'),'Editor did not return to original card');
    check(!fixtureCalls.some(call=>call.command==='closeWorkspace'),'Single navigation B exited workspace');`);
  await test('controller-direction-relocks-active-input-before-navigation', `
    await resetEditor();focusWorkspaceElement($('#identity-name'));routeWorkspaceAction('accept');
    lastDirectionalActionAt=0;routeWorkspaceAction('navigate-down');
    check($('#identity-name').readOnly && !$('#identity-name').dataset.controllerEditing,'Direction left text mode unlocked');
    check(document.activeElement===$('#identity-steam-id') && $('#identity-steam-id').readOnly,'Direction did not select locked AppID');
    check(keyboardCalls().length===1,'Navigation reopened keyboard');`);
  await test('workspace-feedback-reports-actual-navigation-and-editor-outcomes', `
    if(editorOpen())closeEdit();await frames();controllerBackLastAt=0;
    activeTab=category(mergedGames()[0]);renderLibrary();focusLibraryCard(libraryCards()[0]);
    const feedback=action=>{
      const event=new CustomEvent('workspace-action',{detail:action});
      event.ymccFeedback=0;window.dispatchEvent(event);return event.ymccFeedback;
    };
    check(feedback('edit')===3&&editorOpen(),'Committed editor open receipt missing');
    focusWorkspaceElement($('#identity-name'));lastDirectionalActionAt=0;
    check(feedback('navigate-down')===1&&document.activeElement===$('#identity-steam-id'),'Direction did not prove the actual focus movement');
    check(feedback('navigate-down')===0,'Suppressed repeated direction reported movement');
    check(feedback('accept')===5&&!$('#identity-steam-id').readOnly,'Actual text entry did not confirm');
    check(feedback('back')===5&&$('#identity-steam-id').readOnly&&editorOpen(),'Exit text owns only its own state change');
    check(feedback('back')===4&&!editorOpen(),'Editor close did not produce its own close result');
    await frames();controllerBackLastAt=0;
    check(feedback('back')===0,'No-op library B reported an action');
    check(feedback('other')===0,'Unknown action was awarded a receipt');
    activeTab=category(mergedGames()[0]);renderLibrary();focusLibraryCard(libraryCards()[0]);
    window.dispatchEvent(new CustomEvent('workspace-action',{detail:'edit'}));
    check(editorOpen(),'Legacy event no longer invokes its original action');
    closeEdit();await frames();`);
  await test('workspace-feedback-rejects-blocked-navigation-and-uncommitted-confirmation', `
    if(editorOpen())closeEdit();await frames();
    activeTab=category(mergedGames()[0]);renderLibrary();focusLibraryCard(libraryCards()[0]);
    const feedback=action=>{
      const event=new CustomEvent('workspace-action',{detail:action});
      event.ymccFeedback=0;window.dispatchEvent(event);return event.ymccFeedback;
    };
    const originalTab=activeTab;
    check(feedback('tab-next')===2&&activeTab!==originalTab,'Next tab did not produce a section result');
    check(feedback('tab-previous')===2&&activeTab===originalTab,'Previous tab did not produce a section result');
    focusLibraryCard(libraryCards()[0]);check(feedback('edit')===3&&editorOpen(),'Editor did not open');
    check(feedback('tab-next')===0&&activeTab===originalTab,'Blocked tab still changed or produced feedback');
    check(openArtworkActionMenu('cover'),'Artwork action menu could not open');await frames();
    lastDirectionalActionAt=0;
    const firstButton=document.activeElement;
    check(feedback('navigate-up')===0&&document.activeElement===firstButton,'Single-row menu produced movement for an inoperative direction');
    check(feedback('navigate-right')===1&&document.activeElement!==firstButton,'Horizontal move did not emit its own result');
    check(feedback('back')===4&&editorOpen()&&activeWorkspaceModal()===$('#edit-modal'),'Closing a nested menu was not distinguished from revealing the underlying editor');
    const confirmation=askConfirm('Fixture','No saved state yet');
    await frames();focusWorkspaceElement($('#confirm-confirm'));
    check(feedback('accept')===0&&$('#confirm-modal').classList.contains('hidden'),'Positive confirmation reported sound before its caller had a committed result');
    check(await confirmation===true,'Silencing premature feedback changed the accepted operation');await frames();
    const cancellation=askConfirm('Fixture','Dismiss');
    await frames();focusWorkspaceElement($('#confirm-cancel'));
    check(feedback('accept')===4&&$('#confirm-modal').classList.contains('hidden'),'Explicit cancel did not report dismissal');
    check(await cancellation===false,'Cancel did not preserve its original result');closeEdit();await frames();`);
  if(!selectedSidebarCases||draftDropdownCases.some(name=>selectedSidebarCases.includes(name))){
    await command('Emulation.setFocusEmulationEnabled',{enabled:true});
    await command('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
    for(const height of [720,800]){
      await command('Emulation.setDeviceMetricsOverride',{width:1280,height,deviceScaleFactor:1,mobile:false});
      for(const kind of ['primary','launch']) await test('editor-'+kind+'-draft-feedback-'+height,`
        if(editorOpen())closeEdit();
        const source=structuredClone(fixtureGame);
        source.candidates=[{path:source.primaryExecutable},{path:source.gameDirectory+String.fromCharCode(92)+'Alternative.exe'}];
        if(${kind==='launch'})source.override={launchConfiguration:{mode:'auto'}};
        openEdit(source);await frames();fixtureCalls.length=0;
        const primary=${kind==='primary'},select=$(primary?'#edit-primary-select':'#edit-launch-mode');
        const state=workspaceDropdownForSelect(select);
        window.draftDropdownFixture={select,state,act:action=>{
          lastDirectionalActionAt=0;
          const event=new CustomEvent('workspace-action',{detail:action});event.ymccFeedback=0;
          window.dispatchEvent(event);return event.ymccFeedback;
        },count:()=>primary?editDraft.primaryEdits:editDraft.launchEdits,
        cues:()=>fixtureCalls.filter(call=>call.command==='librarySelectionFeedback').length,
        writes:()=>fixtureCalls.filter(call=>['saveEditor','setBucket','saveLaunchConfiguration','setPrimaryExecutable'].includes(call.command)).length};
        const {act,count,cues,writes}=draftDropdownFixture;
        const neighbors=primary?[workspaceDropdownTriggerForSelect($('#edit-bucket-select'))]:editModalFocusItems().filter(item=>item!==state.trigger);
        const directions=primary?['navigate-up']:['navigate-up','navigate-down','navigate-left','navigate-right'];
        check(neighbors.some(item=>directions.some(direction=>{
          focusWorkspaceElement(item);
          return act(direction)===1&&document.activeElement===state.trigger;
        })),'Direction did not reach the actual '+select.id+' trigger');
        const old=select.value;
        check(act('accept')===5&&state.open,'A did not open the dropdown');await frames();
        check(act('accept')===0&&count()===0,'A reselect edited the same draft value');
        check(act('accept')===5&&act('back')===5&&!state.open&&count()===0,'B did not close only the dropdown');
        check(act('accept')===5,'A did not reopen the dropdown');await frames();
        const direction=select.selectedIndex+1<select.options.length?'navigate-down':'navigate-up';
        check(act(direction)===1&&state.menu.contains(document.activeElement),'Direction did not move once inside the dropdown');
        check(act('accept')===5&&select.value!==old&&count()===1&&cues()===0,'A lacked a draft confirmation or duplicated it through the touch bridge');
        const originalItem=()=>[...state.menu.children].find(item=>select.options[Number(item.dataset.optionIndex)].value===old);
        state.trigger.click();originalItem().click();
        check(select.value===old&&count()===2&&cues()===0,'Program click fabricated touch feedback or failed to stage');
        state.trigger.click();const covered=originalItem();const pending=askConfirm('Covered','Fixture');await frames();covered.click();
        check(count()===2&&cues()===0&&act('back')===4&&await pending===false,'Covered option consumed input');
        focusWorkspaceElement(state.trigger);check(act('accept')===5&&state.open,'Could not reopen after cover');await frames();
        check(writes()===0,'Dropdown actions performed a persistent write');
      `,async()=>{
        for(const [changed,edits] of [[false,2],[true,3],[false,3]]){
          const point=await evaluate(`(async()=>{
            const {select,state,act}=draftDropdownFixture;
            if(!state.open){check(act('accept')===5,'Could not open for touch');await frames();}
            const item=[...state.menu.children].find(item=>(Number(item.dataset.optionIndex)!==select.selectedIndex)===${changed});
            item.scrollIntoView({block:'nearest'});
            const r=item.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
            check(document.elementFromPoint(x,y)?.closest('[data-option-index]')===item,'Touch target was not visible');return{x,y};
          })()`);
          await command('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
          await command('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
          await evaluate(`(async()=>{
            const {state,count,cues,writes}=draftDropdownFixture;await frames();
            check(!state.open&&count()===${edits},'Touch applied the wrong number of draft changes');
            check(cues()===${edits-2}&&writes()===0,'Trusted touch did not report exactly one confirmation for the changed draft');
          })()`);
        }
        await evaluate(`(()=>{
          const {select,count,cues}=draftDropdownFixture;
          select.dispatchEvent(new Event('change',{bubbles:true}));
          check(count()===3&&cues()===1,'Unchanged program change marked the draft dirty');closeEdit();
        })()`);
      });
    }
    await command('Emulation.setTouchEmulationEnabled',{enabled:false});
    await command('Emulation.setFocusEmulationEnabled',{enabled:false});
  }
  if(!selectedSidebarCases||launchDefaultCases.some(name=>selectedSidebarCases.includes(name))){
    await command('Emulation.setFocusEmulationEnabled',{enabled:true});
    await command('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
    for(const [index,height] of [720,800].entries()){
      await command('Emulation.setDeviceMetricsOverride',{width:1280,height,deviceScaleFactor:1,mobile:false});
      await test(launchDefaultCases[index],`
        fixtureEmit({kind:'event',event:'library-interaction-feedback'});
        const reset=$('#edit-launch-reset'),pick=$('#edit-launch-pick');
        const stage=async()=>{
          if(editorOpen())closeEdit();
          const game=structuredClone(fixtureGame);
          game.override={launchConfiguration:{mode:'auto',source:'G:/Fixture/Tool.exe',workingDirectory:'G:/Fixture'}};
          openEdit(game);await frames();fixtureCalls.length=0;
        };
        const act=action=>{
          lastDirectionalActionAt=0;
          const event=new CustomEvent('workspace-action',{detail:action});event.ymccFeedback=0;
          window.dispatchEvent(event);return event.ymccFeedback;
        };
        const expect=cue=>{
          const config=editorLaunchConfiguration(editDraft.game);
          check(!config.source&&!config.workingDirectory&&editDraft.launchEdits===1&&reset.disabled&&document.activeElement===pick,'Default did not clear the live draft once and restore focus');
          check(fixtureCalls.filter(call=>call.command==='librarySelectionFeedback').length===cue&&
            !fixtureCalls.some(call=>['saveEditor','saveLaunchConfiguration','pickLaunchFile'].includes(call.command)),'Default duplicated feedback or started a native operation');
        };
        await stage();focusWorkspaceElement(pick);
        check(act('navigate-right')===1&&document.activeElement===reset,'Right did not reach Default');
        check(act('accept')===5,'A did not confirm the cleared launch draft');expect(0);
        reset.dispatchEvent(new MouseEvent('click',{bubbles:true}));expect(0);
        await stage();reset.click();expect(0);
        await stage();window.expectLaunchDefault=expect;
      `,async()=>{
        const point=await evaluate(`(()=>{
          const button=$('#edit-launch-reset');button.scrollIntoView({block:'center'});
          const r=button.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
          check(button.contains(document.elementFromPoint(x,y)),'Default was not a trusted touch target');return{x,y};
        })()`);
        await command('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
        await command('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
        await evaluate(`frames().then(()=>{expectLaunchDefault(1);closeEdit();delete window.expectLaunchDefault;})`);
      });
    }
    await command('Emulation.setTouchEmulationEnabled',{enabled:false});
    await command('Emulation.setFocusEmulationEnabled',{enabled:false});
  }
  const launchPickerOwnership = `
    if(editorOpen())closeEdit();
    const game=structuredClone(fixtureGame),exe=game.primaryExecutable,other=exe.replace(/[^/\\\\]+$/,'Alternative.exe');
    game.override={launchConfiguration:{mode:'auto',source:'',workingDirectory:'',command:''}};
    game.candidates=[{path:exe},{path:other}];
    const picked='G:/Fixture/Tool.exe',pick=$('#edit-launch-pick');
    const source=()=>editorLaunchConfiguration(editDraft.game).source;
    const choose=(id,value)=>{const select=$(id);select.value=value;select.dispatchEvent(new Event('change',{bubbles:true}));};
    const stage=async()=>{if(editorOpen())closeEdit();openEdit(game);await frames();fixtureCalls.length=0;};
    window.fixtureLaunchPickerReleases=[];
    const begin=()=>{pick.click();check(fixtureLaunchPickerReleases.length===1,'Picker did not start');};
    const complete=async(reply={path:picked},ok=true)=>{fixtureLaunchPickerReleases.shift()(reply,ok);await frames();};
    await stage();begin();choose('#edit-primary-select',other);choose('#edit-primary-select',exe);
    check(editDraft.primaryEdits===2,'EXE A-B-A control did not edit twice');await complete();
    check(!source()&&!editDraft.launchEdits,'Late picker overwrote the same EXE after A-B-A');
    await stage();begin();choose('#edit-launch-mode','direct');choose('#edit-launch-mode','auto');await complete();
    check(!source()&&editDraft.launchEdits===2,'Late picker overwrote the newer launch revision');
    await stage();begin();closeEdit();openEdit(game);await frames();await complete({},false);
    check(!source()&&!$('#edit-launch-feedback').textContent,'Old error escaped into the reopened editor');
    await stage();begin();const confirmation=askConfirm('Fixture cover','Old picker');await frames();await complete();
    check(!source()&&!editDraft.launchEdits,'Covered editor accepted a late result');closeConfirm(false);await confirmation;
    await stage();begin();const dataRoot=snapshot.dataRoot;snapshot={...snapshot,dataRoot:'G:/Fixture/NewRoot'};
    await complete();check(!source(),'New root accepted another root’s result');snapshot={...snapshot,dataRoot};
    await stage();begin();pick.click();check(fixtureLaunchPickerReleases.length===1,'Duplicate selection started another picker');
    await complete({path:picked});check(source()===picked&&editDraft.launchEdits===1,'Current picker did not change the draft exactly once');
    begin();await complete({path:picked});check(editDraft.launchEdits===1,'Same file marked the draft dirty again');
    begin();await complete({cancelled:true});check(source()===picked&&editDraft.launchEdits===1,'Cancellation changed the draft');
    check(!fixtureCalls.some(call=>call.id===0||['saveEditor','saveLaunchConfiguration'].includes(call.command)),'Picker fabricated feedback or performed a persistent write');
    fixtureEmit({kind:'event',event:'library-interaction-feedback'});
    const feedbackCalls=()=>fixtureCalls.filter(call=>call.command==='libraryLaunchPickerFeedback');
    const reply={path:picked,launchPickerFeedbackToken:'81'};
    const act=action=>{
      lastDirectionalActionAt=0;
      const event=new CustomEvent('workspace-action',{detail:action});event.ymccFeedback=0;
      window.dispatchEvent(event);return event.ymccFeedback;
    };
    const start=()=>{
      focusWorkspaceElement(pick);
      check(act('accept')===0&&fixtureLaunchPickerReleases.length===1&&fixtureCalls.at(-1).arguments.keyFeedback===true&&feedbackCalls().length===0,'Controller did not request one deferred grant without an opening cue');
    };
    await stage();start();await complete(reply);
    check(source()===picked&&feedbackCalls().length===1&&feedbackCalls()[0].arguments.launchPickerFeedbackToken==='81'&&feedbackCalls()[0].arguments.path===picked,'Controller draft change did not confirm the exact native reply');
    fixtureCalls.length=0;start();await complete(reply);check(feedbackCalls().length===0,'Same path consumed a grant');
    await stage();start();await complete({path:picked});check(source()===picked&&feedbackCalls().length===0,'Legacy reply did not stay silent');
    await stage();start();await complete({...reply,cancelled:true});check(!source()&&feedbackCalls().length===0,'Cancellation consumed a grant');
    await stage();start();choose('#edit-primary-select',other);choose('#edit-primary-select',exe);await complete(reply);
    check(!source()&&feedbackCalls().length===0,'Old draft consumed a grant');
    await stage();begin();await complete(reply);check(source()===picked&&feedbackCalls().length===0,'Program click borrowed a grant');
    await stage();window.finishLaunchPickerTouch=async()=>{
      check(fixtureLaunchPickerReleases.length===1&&fixtureCalls.at(-1).arguments.keyFeedback===true&&feedbackCalls().length===0,'Touch did not request one deferred grant');
      await complete(reply);check(source()===picked&&feedbackCalls().length===1,'Touch did not confirm once');
      delete window.fixtureLaunchPickerReleases;delete window.finishLaunchPickerTouch;closeEdit();await frames();
    };`;
  async function launchPickerTouch(){
    const point=await evaluate(`(()=>{const button=$('#edit-launch-pick');button.scrollIntoView({block:'center'});const r=button.getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2};})()`);
    await command('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
    await command('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await evaluate('finishLaunchPickerTouch()');
  }
  const dropdownOwnership = `
    await resetEditor();
    const select=$('#edit-bucket-select'), state=workspaceDropdownForSelect(select);
    const feedback=action=>{
      lastDirectionalActionAt=0;
      const event=new CustomEvent('workspace-action',{detail:action});
      event.ymccFeedback=0;window.dispatchEvent(event);return event.ymccFeedback;
    };
    const changes=[];select.addEventListener('change',record);
    function record(){changes.push(select.value);}
    const value=select.value,requests=fixtureCalls.length;
    const primary=workspaceDropdownTriggerForSelect($('#edit-primary-select'));
    focusWorkspaceElement(primary);
    check(feedback('navigate-down')===1&&document.activeElement===state.trigger,'Direction did not reach the actual category trigger with one result');
    check(feedback('accept')===5&&openWorkspaceDropdownState===state,'A did not open the active menu');
    await frames();
    check(feedback('accept')===0&&changes.length===0&&!state.open,'Reselecting the current option dispatched a draft change or feedback');
    check(feedback('accept')===5,'A did not reopen the menu');
    await frames();
    check(feedback('navigate-right')===0&&state.menu.contains(document.activeElement),'Horizontal direction escaped a vertical menu');
    const direction=select.selectedIndex+1<select.options.length?'navigate-down':'navigate-up';
    check(feedback(direction)===1&&state.menu.contains(document.activeElement),'Direction did not move inside the menu');
    const selected=select.options[state.highlight].value;
    const oldItem=state.menu.querySelector('[data-option-index="'+state.highlight+'"]');
    check(selected!==value&&feedback('accept')===5&&editDraft.bucket===selected&&changes.length===1,'A did not confirm the actual draft change exactly once');
    check(feedback('accept')===5,'A did not start a fresh opening');
    await frames();oldItem.click();
    check(state.open&&changes.length===1,'An old option could still close or select in the reopened menu');
    const coveredItem=[...state.menu.children].find(item=>Number(item.dataset.optionIndex)!==select.selectedIndex&&!item.disabled);
    check(coveredItem,'Fixture needs a second enabled option');
    state.highlight=Number(coveredItem.dataset.optionIndex);focusWorkspaceElement(coveredItem);
    const pending=askConfirm('Fixture cover','Menu is no longer topmost');
    await frames();
    if(state.open)coveredItem.focus();
    check(activeWorkspaceModal()===$('#confirm-modal')&&feedback('accept')===0&&changes.length===1,'Covered menu consumed A or changed a draft');
    coveredItem.click();
    check(changes.length===1&&editDraft.bucket===selected,'Covered option still accepted a pointer click');
    check(feedback('back')===4&&await pending===false&&editorOpen(),'B did not dismiss only the current top layer');
    await frames();focusWorkspaceElement(state.trigger);
    check(feedback('accept')===5,'A could not reopen the active menu');
    await frames();
    check(feedback('back')===5&&!state.open&&editorOpen()&&document.activeElement===state.trigger,'B did not dismiss only the dropdown');
    state.trigger.click();
    const pointerItem=state.menu.querySelector('[data-option-index="'+[...select.options].findIndex(option=>option.value===value)+'"]');
    pointerItem.click();
    check(changes.length===2&&editDraft.bucket===value&&!state.open,'Pointer did not share the one-change draft route');
    state.trigger.dataset.keyFeedbackSilent='';
    focusWorkspaceElement(state.trigger);
    check(feedback('accept')===0&&state.open,'Silencing feedback disabled normal menu input');
    await frames();
    check(feedback(direction)===0&&state.menu.contains(document.activeElement),'Silent option navigation leaked feedback or focus');
    check(feedback('accept')===0&&changes.length===3&&editDraft.bucket===selected,'Silent option could not apply the same draft change');
    delete state.trigger.dataset.keyFeedbackSilent;
    state.trigger.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
    await frames();
    const keyboardItem=[...state.menu.children].find(item=>select.options[Number(item.dataset.optionIndex)].value===value);
    keyboardItem.focus();keyboardItem.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
    check(changes.length===4&&editDraft.bucket===value&&!state.open,'Keyboard Enter did not select its focused option');
    check(!fixtureCalls.slice(requests).some(call=>['saveEditor','mediaEdit','setBucket'].includes(call.command)),'Dropdown feedback caused a configuration write');
    select.removeEventListener('change',record);closeEdit();await frames();`;
  const coveredEditorOwnership = `
    await resetEditor();
    const modal=$('#confirm-modal'), underlying=$('#edit-back-button');
    const feedback=action=>{
      lastDirectionalActionAt=0;
      const event=new CustomEvent('workspace-action',{detail:action});
      event.ymccFeedback=0;window.dispatchEvent(event);return event.ymccFeedback;
    };
    focusWorkspaceElement(underlying);
    const pending=askConfirm('Fixture cover','The editor must not receive A behind this dialog');
    await frames();
    focusWorkspaceElement(underlying);
    check(activeWorkspaceModal()===modal&&document.activeElement===underlying,'Fixture did not retain a covered editor focus');
    const rejected=feedback('accept');
    check(rejected===0&&activeWorkspaceModal()===modal&&editorOpen(),
      'Covered editor accepted A: result='+rejected+' editorOpen='+editorOpen()+' modal='+activeWorkspaceModal()?.id);
    window.dispatchEvent(new CustomEvent('workspace-action',{detail:'accept'}));
    check(activeWorkspaceModal()===modal&&editorOpen(),'A without a feedback request bypassed input ownership');
    check(feedback('navigate-up')===1&&document.activeElement===$('#confirm-confirm'),'Direction did not reach the visible confirm button with one navigation result');
    check(feedback('accept')===0&&await pending===true&&editorOpen(),'Visible confirmation did not preserve its operation and deferred-feedback contract');
    await frames();
    check(document.activeElement===underlying,'Closing the dialog did not restore the editor target');
    check(feedback('accept')===4&&!editorOpen(),'The now-current target did not own its dismissal feedback');
    await frames();`;
  await command('Emulation.setDeviceMetricsOverride',{width:1280,height:720,deviceScaleFactor:1,mobile:false});
  if(!selectedSidebarCases||selectedSidebarCases.includes('launch-picker-draft-ownership-720')){
    await command('Emulation.setFocusEmulationEnabled',{enabled:true});
    await command('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
    await test('launch-picker-draft-ownership-720',launchPickerOwnership,launchPickerTouch);
    await command('Emulation.setTouchEmulationEnabled',{enabled:false});
    await command('Emulation.setFocusEmulationEnabled',{enabled:false});
  }
  await test('workspace-dropdown-owns-input-and-draft-at-720p',dropdownOwnership);
  await test('workspace-covered-editor-rejects-accept-at-720p',coveredEditorOwnership);
  await command('Emulation.setDeviceMetricsOverride',{width:1280,height:800,deviceScaleFactor:1,mobile:false});
  if(!selectedSidebarCases||selectedSidebarCases.includes('launch-picker-draft-ownership-800')){
    await command('Emulation.setFocusEmulationEnabled',{enabled:true});
    await command('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
    await test('launch-picker-draft-ownership-800',launchPickerOwnership,launchPickerTouch);
    await command('Emulation.setTouchEmulationEnabled',{enabled:false});
    await command('Emulation.setFocusEmulationEnabled',{enabled:false});
  }
  await test('workspace-dropdown-owns-input-and-draft-at-800p',dropdownOwnership);
  await test('workspace-covered-editor-rejects-accept-at-800p',coveredEditorOwnership);
  await command('Emulation.clearDeviceMetricsOverride');
  await test('A-enters-AppID-input-and-blur-relocks', `
    await resetEditor();focusWorkspaceElement($('#identity-steam-id'));routeWorkspaceAction('accept');
    check(!$('#identity-steam-id').readOnly && keyboardCalls().length===1,'AppID A failed');
    focusWorkspaceElement($('#edit-save-content'));check($('#identity-steam-id').readOnly,'Blur did not relock AppID');`);
  await test('physical-Enter-enters-input-without-touch-keyboard-request', `
    await resetEditor();const name=$('#identity-name');focusWorkspaceElement(name);
    name.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
    check(!name.readOnly && keyboardCalls().length===0,'Physical Enter failed or requested touch keyboard');`);
  await test('physical-Escape-first-leaves-input-only', `
    $('#identity-name').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
    check(editorOpen() && $('#identity-name').readOnly,'Escape discarded editor while typing');`);
  await evaluate(`resetEditor().then(()=>{const input=$('#identity-name');input.scrollIntoView({block:'center'});})`);
  const point=await evaluate(`(()=>{const rect=$('#identity-name').getBoundingClientRect();return{x:rect.left+rect.width/2,y:rect.top+rect.height/2};})()`);
  await command('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...point});
  await command('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...point});
  await test('real-mouse-click-enters-text-input-without-A', `
    check(document.activeElement===$('#identity-name') && !$('#identity-name').readOnly,'Mouse click could not edit name');
    check(keyboardCalls().length===0,'Mouse click issued controller keyboard request');`);
  await test('close-and-reopen-clears-input-mode', `
    closeEdit();await resetEditor();check($('#identity-name').readOnly && $('#identity-steam-id').readOnly,'Text mode leaked across editors');
    check(keyboardCalls().length===0,'Reopening requested keyboard');`);
  await test('native-Steam-AppID-stays-immutable-for-A-and-pointer', `
    await resetEditor(true);const id=$('#identity-steam-id');focusWorkspaceElement(id);routeWorkspaceAction('accept');
    id.dispatchEvent(new PointerEvent('pointerdown',{button:0,bubbles:true}));
    check(id.readOnly && !id.dataset.controllerEditing && keyboardCalls().length===0,'Native AppID was unlocked');
    check($('#identity-steam-id-clear').disabled,'Native AppID clear enabled');
    focusWorkspaceElement($('#identity-name'));routeWorkspaceAction('accept');
    check(!$('#identity-name').readOnly && keyboardCalls().length===1,'Native game name could not be edited');`);
  await evaluate(`
    window.resetCommitFixture=async()=>{
      if(editorOpen())closeEdit();
      steamAddNotices.length=0;if(!$('#steam-add-notice-modal').classList.contains('hidden'))closeSteamAddNotice();
      if(!$('#steam-commit-modal').classList.contains('hidden'))closeSteamCommit();
      if(!$('#confirm-modal').classList.contains('hidden'))closeConfirm(false);
      for(const release of (window.fixtureCommitReleases||[]))release();window.fixtureCommitReleases=[];window.fixtureHoldCommit=false;
      await new Promise(resolve=>setTimeout(resolve,100));steamCommitTasks.clear();
      fixtureSteamRunning=false;fixtureFailures={};controllerBackLastAt=0;
      const games=['Portal','Other','Third'].map(name=>({...structuredClone(fixtureGame),directoryName:name,primaryProductName:name,gameDirectory:'G:/Fixture/Games/'+name,primaryExecutable:'G:/Fixture/Games/'+name+'/Game.exe'}));
      fixtureSnapshot.library.games=games;fixtureSnapshot.steamPlan={items:games.map(game=>({...game,status:'waiting-steam-verification'})),summary:{}};
      snapshot=normalizeWorkspaceSnapshot(structuredClone(fixtureSnapshot),snapshot);
      activeTab='not-in-steam';selectedGameDirectories=null;renderLibrary();
      openEdit(mergedGames()[0]);await frames();fixtureCalls.length=0;
    };

    window.sidebarLayoutObservations=[];
    window.prepareSidebarLayout=async(count=36)=>{
      if(editorOpen())closeEdit();
      const image='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="300"><rect width="200" height="300" fill="#1f8ac0"/><circle cx="105" cy="100" r="62" fill="#eebf4a"/><path d="M0 240L200 120V300H0Z" fill="#075768"/></svg>');
      const games=Array.from({length:count},(_,i)=>({...structuredClone(fixtureGame),directoryName:'Sidebar Game '+String(i).padStart(2,'0'),primaryProductName:'Sidebar Game '+i,gameDirectory:'G:/Fixture/Sidebar/'+i,primaryExecutable:'G:/Fixture/Sidebar/'+i+'/Game.exe'}));
      const overrides={};for(const game of games)overrides[normalizedUiPath(game.primaryExecutable)]={cover:{url:image}};
      snapshot={...snapshot,library:{games},manualOverrides:{items:overrides},gameMedia:{entries:{}},steamPlan:{items:games.map(game=>({...game,status:'already-in-steam'})),summary:{}}};
      activeTab='in-steam';selectedSteamDirectories=null;renderLibrary();focusLibraryCard(libraryCards()[1]);await frames();await Promise.all([...document.querySelectorAll('.game-card img')].flatMap(image=>image.getAnimations().filter(animation=>animation.transitionProperty==='filter').map(animation=>animation.finished.catch(()=>{}))));
    };
    window.checkSidebarLayout=async()=>{
      await prepareSidebarLayout();
      const cards=libraryCards(),current=activeLibraryCard(),hint=current.querySelector('.sidebar-card-edit'),key=hint.querySelector('[data-controller-key="X"]');
      const box=hint.getBoundingClientRect(),cover=current.querySelector('.cover-placeholder').getBoundingClientRect();
      check(getComputedStyle(hint).display!=='none'&&getComputedStyle(key).display!=='none'&&hint.textContent.includes('编辑'),'Focused-card X edit disappeared');
      check(box.width>=42&&box.left>=cover.left&&box.right<=cover.right+1&&box.top>=cover.top&&box.bottom<=cover.bottom+1,'Focused-card X edit was clipped');
      const focused=getComputedStyle(current.querySelector('.cover-placeholder')),other=getComputedStyle(cards[0].querySelector('.cover-placeholder'));
      check(focused.outlineColor!==other.outlineColor&&parseFloat(focused.outlineWidth)>=3,'Current card is not distinct from other checked cards');
      const activeImage=current.querySelector('img'),otherImage=cards[0].querySelector('img');
      if(activeImage&&otherImage)check(getComputedStyle(activeImage).filter==='none'&&getComputedStyle(otherImage).filter.includes('brightness'),'Other cards did not retain dimming');
      cards[9].dispatchEvent(new PointerEvent('pointerenter',{pointerId:1,isPrimary:true}));
      await Promise.all([...document.querySelectorAll('.game-card img')].flatMap(image=>image.getAnimations().filter(animation=>animation.transitionProperty==='filter').map(animation=>animation.finished.catch(()=>{}))));
      check(document.activeElement===current,'Pointer hover stole controller focus');
      for(const card of cards)if(card!==current&&card.querySelector('img'))check(getComputedStyle(card.querySelector('img')).filter.includes('brightness'),'Hovered/stale current card outshone controller focus');
      check(!activeImage||getComputedStyle(activeImage).filter==='none','Controller-focused image lost full brightness after hover');
      const tabs=[...document.querySelectorAll('#library-sidebar .page-tab')];focusWorkspaceElement(tabs[0]);await frames();
      let style=getComputedStyle(tabs[0]);check(parseFloat(style.outlineWidth)>=2&&style.outlineStyle!=='none','Controller sidebar focus has no visible ring');
      lastDirectionalActionAt=0;routeWorkspaceAction('navigate-down');await frames();check(document.activeElement===tabs[1],'Sidebar direction did not reach the adjacent item');
      style=getComputedStyle(tabs[1]);check(parseFloat(style.outlineWidth)>=2&&style.outlineStyle!=='none','Moved sidebar focus became invisible');
      const search=$('.library-sidebar-search').getBoundingClientRect(),refresh=$('#refresh-artwork-button').getBoundingClientRect();
      check(!$('#library-sidebar').contains($('#refresh-artwork-button'))&&refresh.left>=search.right-1&&Math.abs(refresh.top-search.top)<2,'Manual refresh is not immediately right of search');
      for(const button of document.querySelectorAll('#library-sidebar .steam-bar .button'))if(button.getBoundingClientRect().width){check(getComputedStyle(button).whiteSpace==='nowrap'&&button.scrollWidth<=button.clientWidth+1,'Steam sidebar action wrapped or overflowed');}
      document.querySelector('[data-library-density=compact]').click();focusLibraryCard(current);await frames();
      const compactHint=hint.getBoundingClientRect(),compactCover=current.querySelector('.cover-placeholder').getBoundingClientRect();
      check(getComputedStyle(hint).display!=='none'&&getComputedStyle(key).display!=='none'&&hint.textContent.includes('编辑'),'Compact cards hid the controller X edit hint');
      check(compactHint.width>=42&&compactHint.left>=compactCover.left&&compactHint.right<=compactCover.right+1&&compactHint.bottom<=compactCover.bottom+1,'Compact X edit was clipped or compressed');
      const compactWidth=compactCover.width;
      document.querySelector('[data-library-density=standard]').click();
      sidebarLayoutObservations.push({width:innerWidth,height:innerHeight,visibleCards:cards.length,hintWidth:box.width,imageDimmingChecked:Boolean(activeImage&&otherImage),refreshRightOfSearch:true,sidebarFocusVisible:true,compactHintVisible:true,compactWidth,hoverCannotOutshineController:true});
      await resetCommitFixture();
    };
    window.commitCalls=()=>fixtureCalls.filter(call=>call.command==='commit');
    window.openSingleCommit=async()=>{
      focusWorkspaceElement($('#edit-add-to-steam'));routeWorkspaceAction('accept');
      await waitFor(()=>commitCalls().length===1);
    };
  `);
  for(const [width,height] of [[1280,720],[1280,800],[1920,1080]]) {
    await command('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    await test('single-card-action-row-and-controller-navigation-'+width+'x'+height, `
      await resetCommitFixture();
      check($('#edit-launch-open').classList.contains('hidden'),'Ordinary mode exposed the advanced VBS action');
      const buttons=[...document.querySelectorAll('.edit-actions button')].filter(isVisuallyPresent);
      const order=buttons.map(button=>button.id).join(',');
      check(order==='edit-folder,edit-search-game,edit-save-content,edit-add-to-steam,edit-remove-game,edit-back-button','Incorrect action order: '+order);
      check(!$('#edit-add-to-steam').disabled,'Single-card action disabled');
      for(let i=0;i<buttons.length;i++){
        focusWorkspaceElement(buttons[i]);
        for(const [action,step] of [['navigate-left',-1],['navigate-right',1]]){
          lastDirectionalActionAt=0;routeWorkspaceAction(action);
          const expected=buttons[Math.max(0,Math.min(buttons.length-1,i+step))];
          check(document.activeElement===expected,'Horizontal direction left the visual action row: '+buttons[i].id+' '+action+' -> '+document.activeElement?.id+' expected '+expected.id);
          focusWorkspaceElement(buttons[i]);
        }
      }
      const rects=buttons.map(button=>button.getBoundingClientRect());
      check(rects.every(rect=>Math.abs(rect.top-rects[0].top)<1 && rect.left>=0 && rect.right<=innerWidth),'Action row clipped or wrapped');
      focusWorkspaceElement($('#edit-add-to-steam'));await frames();const rect=$('#edit-add-to-steam').getBoundingClientRect();
      check(rect.top>=0 && rect.bottom<=innerHeight,'Focused add button is not fully visible');
      lastDirectionalActionAt=0;routeWorkspaceAction('navigate-up');
      check(document.activeElement!==$('#edit-add-to-steam') && $('#edit-modal').contains(document.activeElement),'Cannot navigate up from single-card action');
      focusWorkspaceElement($('#edit-add-to-steam'));
      await checkSidebarLayout();
      fixtureSteamRunning=true;const key=keyFor(selectedActionGame);
      fixtureFailures.commit='请先关闭 Steam，再点击卡片中的加入 Steam 重试。'.repeat(6);
      await openSingleCommit();await waitFor(()=>steamCommitTasks.get(key)?.phase==='failed');await frames();
      check(activeWorkspaceModal()?.id==='steam-add-notice-modal','Steam failure did not own its result popup');
      check($('#edit-status').textContent==='加入失败'&&!$('#edit-status').textContent.includes('请先关闭'),'Detailed failure returned to editor header');
      const dialog=$('#steam-add-notice-modal .modal-card').getBoundingClientRect(),ok=$('#steam-add-notice-confirm').getBoundingClientRect();
      check(dialog.left>=0&&dialog.right<=innerWidth&&dialog.top>=0&&dialog.bottom<=innerHeight,'Steam result popup clipped');
      check(ok.height>=44&&ok.top>=0&&ok.bottom<=innerHeight&&$('#steam-add-notice-message').textContent===fixtureFailures.commit,'Popup text lost or dismiss action clipped');
      lastDirectionalActionAt=0;routeWorkspaceAction('navigate-up');check($('#steam-add-notice-modal').contains(document.activeElement),'Direction escaped result popup');
      focusWorkspaceElement($('#steam-add-notice-confirm'));routeWorkspaceAction('accept');await frames();
      check($('#steam-add-notice-modal').classList.contains('hidden')&&editorOpen()&&document.activeElement===$('#edit-add-to-steam'),'A did not return to the same editor action');
      check(commitCalls().length===1&&!fixtureCalls.some(call=>call.command==='closeSteam'),'Popup dismissed by changing Steam or retrying');
    `);
    const screenshot = await command('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
    fs.writeFileSync(path.join(root,'single-card-editor-'+height+'.png'),Buffer.from(screenshot.data,'base64'));
    const actionRow=await evaluate(`(()=>{const r=$('.edit-actions').getBoundingClientRect();return{x:r.left,y:r.top,width:r.width,height:r.height,scale:1};})()`);
    const rowScreenshot=await command('Page.captureScreenshot',{format:'png',clip:actionRow,captureBeyondViewport:false});
    fs.writeFileSync(path.join(root,'single-card-actions-'+height+'.png'),Buffer.from(rowScreenshot.data,'base64'));
    await test('A-queues-single-game-inline-and-B-keeps-the-write-'+height, `
      window.fixtureHoldCommit=true;const key=keyFor(selectedActionGame);await openSingleCommit();await frames();
      check($('#steam-commit-modal').classList.contains('hidden')&&$('#busy').classList.contains('hidden'),'Single-card operation opened a modal');
      check(steamCommitTasks.get(key)?.phase==='queued'&&$('#edit-add-to-steam').disabled,'Inline queued state missing');
      check(activeWorkspaceModal().id==='edit-modal','Queue took ownership from the editor');
      controllerBackLastAt=0;routeWorkspaceAction('back');await frames();check(!editorOpen(),'B could not return during a write');
      window.fixtureCommitReleases.shift()();await waitFor(()=>steamCommitTasks.get(key)?.phase==='completed');
      check(!editorOpen()&&commitCalls().length===1,'B cancelled or duplicated the accepted write');window.fixtureHoldCommit=false;
    `);
  }
  await test('single-card-write-progress-stays-inline-until-complete', `
    await resetCommitFixture();window.fixtureHoldCommit=true;const key=keyFor(selectedActionGame);
    const row=fixtureSnapshot.steamPlan.items.find(item=>keyFor(item)===key);
    fixtureSnapshot.steamAddCompletion={mode:'steam-library-add-commit',committed:true,items:[{...row,status:'added-to-steam'}]};
    try {
      await openSingleCommit();await frames();
      check($('#busy').classList.contains('hidden')&&$('#steam-commit-modal').classList.contains('hidden')&&activeWorkspaceModal().id==='edit-modal','Commit progress took modal ownership');
      check($('#edit-status').textContent.includes('排队')&&$('#edit-add-to-steam').disabled,'Current card omitted its pending status');
      window.fixtureCommitReleases.shift()();await waitFor(()=>steamCommitTasks.get(key)?.phase==='completed');await frames();
      check(editorOpen()&&!$('#edit-add-to-steam').disabled&&$('#edit-status').textContent.includes('已加入')&&activeWorkspaceModal()?.id==='steam-add-notice-modal','Completion did not restore controls with a result popup');
    } finally { delete fixtureSnapshot.steamAddCompletion;window.fixtureHoldCommit=false; }
  `);
  await test('single-card-target-survives-selection-page-and-background-changes', `
    await resetCommitFixture();window.fixtureHoldCommit=true;const key=keyFor(selectedActionGame);await openSingleCommit();
    selectedGameDirectories=new Set([keyFor(mergedGames()[1])]);closeEdit();activeTab='in-steam';renderLibrary();
    window.dispatchEvent(new Event('blur'));window.fixtureCommitReleases.shift()();await waitFor(()=>steamCommitTasks.get(key)?.phase==='completed');
    check(JSON.stringify(commitCalls()[0].arguments.selectedGameDirectories)===JSON.stringify([key]),'Mutable page selection replaced captured one-game scope');
    check(!editorOpen()&&$('#busy').classList.contains('hidden'),'Background completion reopened an editor or progress dialog');window.fixtureHoldCommit=false;
  `);
  await test('single-card-works-with-no-page-checkboxes-selected', `
    await resetCommitFixture();selectedGameDirectories=new Set();const key=keyFor(selectedActionGame);await openSingleCommit();
    await waitFor(()=>steamCommitTasks.get(key)?.phase==='completed');
    check(JSON.stringify(commitCalls()[0].arguments.selectedGameDirectories)===JSON.stringify([key]),'Empty page selection replaced editor target');
  `);
  await test('ordinary-mode-save-separates-library-from-steam-update', `
    await resetCommitFixture();const key=keyFor(selectedActionGame),exe=normalizedUiPath(selectedActionGame.primaryExecutable);closeEdit();
    const row=fixtureSnapshot.steamPlan.items.find(game=>keyFor(game)===key);row.status='already-in-steam';row.steamMembershipSource='game-launch-script';
    fixtureSnapshot.manualOverrides.items[exe]={launchConfiguration:{mode:'auto'}};
    applyLibrarySnapshot(structuredClone(fixtureSnapshot));openEdit(mergedGames().find(game=>keyFor(game)===key));await frames();
    check($('#edit-launch-mode').value==='auto','Existing VBS mode was not loaded');
    changeEditLaunch({mode:'direct'});
    await joinEditedGameToSteam();check(commitCalls().length===0,'Unsaved mode reached Steam');closeSteamAddNotice();
    fixtureSnapshot.manualOverrides.items[exe]={launchConfiguration:{mode:'direct'}};
    try {
      check(await persistEditDraft(),'Library save failed');await frames();
      const save=fixtureCalls.find(call=>call.command==='saveEditor');
      check(save?.arguments.operations.some(op=>op.command==='saveLaunchConfiguration'&&op.arguments.configuration.mode==='direct'),'Ordinary mode was not saved');
      check($('#edit-launch-mode').value==='direct'&&!editDraft.launchEdits&&commitCalls().length===0,'Save changed Steam or failed to rebase the mode');
      const ready=$('#edit-add-to-steam');
      check(ready.textContent.includes('更新 Steam 启动')&&!ready.disabled,'Explicit update action unavailable');
      const feedback=$('#edit-launch-feedback').textContent;
      fixtureSnapshot.steamAddCompletion={mode:'steam-library-add-commit',committed:true,items:[{...row,launchUpdated:true}]};
      await openSingleCommit();await waitFor(()=>steamCommitTasks.get(key)?.phase==='completed');await frames();
      check(commitCalls()[0].arguments.updateVbsLaunch===true,'Explicit update did not use the existing transaction');
      check($('#steam-add-notice-message').textContent.includes('已更新原 Steam 卡片'),'Verified launch update was not reported');
      check(feedback.includes('Steam 卡片未改写'),'Library save did not say that the Steam card was untouched');
      check(!$('#edit-launch-feedback').textContent.includes('未改写'),'Verified update left stale save feedback in the editor');
    } finally {
      delete fixtureSnapshot.manualOverrides.items[exe];delete fixtureSnapshot.steamAddCompletion;
    }
  `);
  await evaluate(`
    window.openJoinedArtworkFixture=async()=>{
      await resetCommitFixture();
      const key=keyFor(selectedActionGame);closeEdit();
      fixtureSnapshot.steamPlan.items.forEach(row=>{row.status='already-in-steam';});
      snapshot=normalizeWorkspaceSnapshot(structuredClone(fixtureSnapshot),snapshot);
      activeTab='in-steam';renderLibrary();
      openEdit(mergedGames().find(row=>keyFor(row)===key));await frames();fixtureCalls.length=0;
      return key;
    };
  `);
  await test('joined-editor-repairs-only-its-original-card', `
    const key=await openJoinedArtworkFixture(),initial=keyFor(selectedActionGame),dir=selectedActionGame.gameDirectory;
    const button=$('#edit-repair-steam-artwork');check(button&&!button.classList.contains('hidden'),'Joined editor lacks a single-card Steam artwork action');
    const checkAction=()=>fixtureCalls.filter(call=>call.command==='refreshSteamArtwork');
    const fixtureExec=normalizedUiPath(selectedActionGame.primaryExecutable),source='G:/Fixture/new.png';
    artworkDraft.cover={state:'set',asset:{path:source}};artworkDraft.dirty.cover=true;confirmArtworkDraft();
    check(button.disabled&&checkAction().length===0,'Unsaved artwork can enter Steam repair');
    fixtureSnapshot.manualOverrides.items[fixtureExec]={cover:{file:source},artworkProtection:{cover:'manual'}};
    try {
      check(await persistEditDraft(),'Library artwork save failed');await frames();
      check(!button.disabled&&checkAction().length===0&&!fixtureCalls.some(call=>call.command==='commit'),'Saving artwork secretly wrote Steam or did not re-enable repair');
      selectedSteamDirectories=new Set(mergedGames().filter(row=>keyFor(row)!==key).map(keyFor));
      focusWorkspaceElement($('#artwork-long-preview'));lastDirectionalActionAt=0;routeWorkspaceAction('navigate-down');
      check(document.activeElement===button,'Steam artwork repair is not reachable by the controller');
      const rect=button.getBoundingClientRect(),panel=button.closest('.edit-artwork-panel').getBoundingClientRect();
      check(rect.width>0&&rect.height>0&&rect.left>=panel.left&&rect.right<=panel.right&&rect.top>=0&&rect.bottom<=innerHeight,'Steam artwork repair is clipped');
      routeWorkspaceAction('accept');await waitFor(()=>checkAction().length===1&&$('#busy').classList.contains('hidden'));
      const request=checkAction()[0].arguments;
      check(request.selectionMode==='all-steam-accounts'&&request.selectedGameDirectories.length===1&&request.selectedGameDirectories[0]===dir&&!request.forceCloseSteam,'Repair used another card, bulk selection or forced closure');
      check(editorOpen()&&keyFor(selectedActionGame)===initial,'Single-card repair changed editor context');
    } finally {delete fixtureSnapshot.manualOverrides.items[fixtureExec];}
  `);
  await command('Emulation.setDeviceMetricsOverride',{width:1280,height:720,deviceScaleFactor:1,mobile:false});
  const joinedArtworkResult = `
    const key=await openJoinedArtworkFixture(),button=$('#edit-repair-steam-artwork');
    const modal=$('#steam-add-notice-modal'),ok=$('#steam-add-notice-confirm');
    const cases=[
      {count:4, title:'Steam 素材同步', text:'Steam 素材已写入并校验'},
      {count:2, partial:true, warning:'一个账户未完成。', title:'Steam 素材同步未完成', text:'一个账户未完成。'},
      {failure:'当前 Steam 卡片未能同步。', title:'Steam 素材同步未完成', text:'当前 Steam 卡片未能同步。'},
      {preflightFailure:'无法确认当前 Steam 状态。', title:'Steam 素材同步未完成', text:'无法确认当前 Steam 状态。'},
    ];
    try {
      for(const outcome of cases){
        Object.assign(fixtureSnapshot,{steamArtworkFilesRepaired:outcome.count??0,steamArtworkPartial:!!outcome.partial,steamAccountWriteWarning:outcome.warning??''});
        fixtureFailures.refreshSteamArtwork=outcome.failure;
        fixtureFailures.steamCommitPreflight=outcome.preflightFailure;
        window.fixtureHoldPlan=Boolean(outcome.failure);window.fixturePlanReleases=[];
        focusWorkspaceElement(button);routeWorkspaceAction('accept');
        await waitFor(()=>!steamArtworkRequestInFlight&&$('#busy').classList.contains('hidden'));
        check(activeWorkspaceModal()===modal&&document.activeElement===ok,'Sync result was hidden by the card editor');
        check($('#steam-add-notice-title').textContent===outcome.title&&$('#steam-add-notice-message').textContent.includes(outcome.text),'Wrong static-artwork result');
        const r=ok.getBoundingClientRect();check(r.height>=44&&r.top>=0&&r.bottom<=innerHeight,'Result confirmation is clipped');
        const preview=$('#artwork-long-preview');
        const expected=outcome.failure?preview:button;
        const input=outcome.partial?'back':'accept';
        check(routeWorkspaceAction(input,true)===4,'Result dismissal did not use exactly the close cue');
        await frames();
        check(editorOpen()&&keyFor(selectedActionGame)===key&&activeWorkspaceModal()===$('#edit-modal')&&document.activeElement===expected,
          'Wrong result return '+JSON.stringify({outcome,input,focus:document.activeElement.id,disabled:button.disabled}));
        if(outcome.failure){
          check(button.disabled&&snapshot.steamPlanReadPending,'An uncertain write was made immediately retryable');
          button.click();check(fixtureCalls.filter(call=>call.command==='refreshSteamArtwork').length===3,'Disabled repair replayed a write');
          await waitFor(()=>fixturePlanReleases.length===1);
          window.fixtureHoldPlan=false;fixturePlanReleases.shift()();
          await waitFor(()=>!snapshot.steamPlanReadPending&&!button.disabled);await frames();
          check(document.activeElement===preview,'Silent readback stole focus');
          lastDirectionalActionAt=0;
          check(routeWorkspaceAction('navigate-down',true)===1&&document.activeElement===button,'Repair is not directionally reachable after readback');
        }
      }
      check(fixtureCalls.filter(call=>call.command==='refreshSteamArtwork').length===3&&!fixtureCalls.some(call=>call.command==='closeSteam'||call.command==='commit'),'Acknowledging or a failed preflight performed an extra Steam operation');
    } finally {
      window.fixtureHoldPlan=false;window.fixturePlanReleases?.splice(0).forEach(release=>release());
      for(const field of ['steamArtworkFilesRepaired','steamArtworkPartial','steamAccountWriteWarning'])delete fixtureSnapshot[field];
      delete fixtureFailures.refreshSteamArtwork;delete fixtureFailures.steamCommitPreflight;
      if(!modal.classList.contains('hidden'))closeSteamAddNotice();
    }
  `;
  await test('joined-editor-artwork-sync-result-owns-visible-dialog', joinedArtworkResult);
  await command('Emulation.setDeviceMetricsOverride',{width:1280,height:800,deviceScaleFactor:1,mobile:false});
  await test('joined-editor-artwork-sync-result-owns-visible-dialog-800', joinedArtworkResult);
  await command('Emulation.setDeviceMetricsOverride',{width:1280,height:720,deviceScaleFactor:1,mobile:false});
  await test('joined-editor-artwork-repair-rejects-stale-close-confirmation', `
    const key=await openJoinedArtworkFixture();
    const button=$('#edit-repair-steam-artwork');check(button&&!button.disabled,'Joined editor lacks a usable Steam artwork action');
    focusWorkspaceElement($('#artwork-long-preview'));lastDirectionalActionAt=0;routeWorkspaceAction('navigate-down');await frames();
    const rect=button.getBoundingClientRect(),panel=button.closest('.edit-artwork-panel').getBoundingClientRect();
    check(document.activeElement===button&&rect.width>0&&rect.left>=panel.left&&rect.right<=panel.right&&rect.top>=0&&rect.bottom<=innerHeight,'Handheld repair action is clipped or unreachable');
    window.fixtureArtworkPreflight={steamRunning:true,steamClient:{pid:77,birth:'115',powerGeneration:'1',powerSequence:'0',powerSerial:'0'}};
    try {
      button.click();await waitFor(()=>!$('#confirm-modal').classList.contains('hidden'));closeConfirm(false);await frames();
      check(!fixtureCalls.some(call=>call.command==='refreshSteamArtwork'),'Cancelled confirmation wrote Steam');
      button.click();await waitFor(()=>!$('#confirm-modal').classList.contains('hidden'));
      openEdit(mergedGames().find(row=>keyFor(row)!==key));closeConfirm(true);await frames();
      check(!fixtureCalls.some(call=>call.command==='refreshSteamArtwork'||call.command==='closeSteam'),'Stale confirmation closed Steam or repaired a different card');
    } finally {delete window.fixtureArtworkPreflight;}
  `);
  await test('joined-editor-saved-portrait-and-landscape-can-sync-after-cancelled-steam-exit', `
    const key=await openJoinedArtworkFixture(),game=selectedActionGame,exe=normalizedUiPath(game.primaryExecutable);
    const cover='G:/Fixture/Whisper-portrait.jpg',long='G:/Fixture/Whisper-landscape.jpg';
    const client={pid:77,birth:'115',powerGeneration:'1',powerSequence:'0',powerSerial:'0'};
    const writes=()=>fixtureCalls.filter(call=>call.command==='refreshSteamArtwork');
    fixtureArtworkPreflight={steamRunning:true,steamClient:client};
    fixtureSnapshot.manualOverrides.items[exe]={cover:{file:cover},long:{file:long},artworkProtection:{cover:'manual',long:'manual'}};
    try {
      artworkDraft.cover={state:'set',asset:{file:cover}};artworkDraft.dirty.cover=true;
      artworkDraft.long={state:'set',asset:{file:long}};artworkDraft.dirty.long=true;
      $('#edit-save-content').click();
      await waitFor(()=>activeWorkspaceModal()?.id==='confirm-modal');
      const save=fixtureCalls.find(call=>call.command==='saveEditor')?.arguments.operations.find(op=>op.command==='saveArtworkOverride');
      check(save?.arguments.coverPath===cover&&save.arguments.longPath===long,'Save dropped one of the two selected images');
      check($('#confirm-title').textContent.includes('素材已保存')&&!writes().length,'Local save wrote Steam before explicit consent');
      $('#confirm-cancel').click();await waitFor(()=>!steamArtworkRequestInFlight);
      check(!writes().length&&editorOpen()&&keyFor(selectedActionGame)===key&&!editDraft.artworkDirty,'Cancel wrote Steam, lost the saved draft, or left the original editor');
      const sync=$('#edit-repair-steam-artwork');
      check(!sync.disabled,'Cancelled exit blocked a subsequent single-card sync');
      fixtureSnapshot.steamArtworkFilesRepaired=4;
      sync.click();await waitFor(()=>activeWorkspaceModal()?.id==='confirm-modal');
      $('#confirm-confirm').click();
      await waitFor(()=>activeWorkspaceModal()?.id==='steam-add-notice-modal');
      const args=writes()[0]?.arguments;
      check(writes().length===1&&args.forceCloseSteam===true&&JSON.stringify(args.steamClient)===JSON.stringify(client)&&
        JSON.stringify(args.selectedGameDirectories)===JSON.stringify([game.gameDirectory]),'Confirmed sync lost the original playable card or Steam instance');
      check(!fixtureCalls.some(call=>call.command==='commit'||call.command==='closeSteam'),'Retry used an independent write or close action');
      check($('#steam-add-notice-title').textContent==='Steam 素材同步','Verified writes were not shown over the editor');
      closeSteamAddNotice();
    } finally {
      delete window.fixtureArtworkPreflight;delete fixtureSnapshot.manualOverrides.items[exe];
      delete fixtureSnapshot.steamArtworkFilesRepaired;
    }
  `);
  await command('Emulation.setDeviceMetricsOverride',{width:1920,height:1080,deviceScaleFactor:1,mobile:false});
  await evaluate(`
    window.seedEditorRepairPreview=async()=>{
      const key=await openJoinedArtworkFixture();closeEdit();
      const row=fixtureSnapshot.steamPlan.items.find(row=>keyFor(row)===key);
      const image=color=>'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="90" height="120"><rect width="90" height="120" fill="'+color+'"/></svg>');
      Object.assign(row,{shortAppId:'3221225473',longAppId:'13835058059610685440',gridDirectory:'G:/FixtureSteam/userdata/1000/config/grid',artworkPreview:{tall:{url:image('blue')},long:{url:image('red')}}});
      snapshot=normalizeWorkspaceSnapshot(structuredClone(fixtureSnapshot),snapshot);
      openEdit(mergedGames().find(game=>keyFor(game)===key));await frames();
      const original=row.artworkPreview.tall.url;
      row.artworkPreview={tall:{url:image('green')},long:{url:image('gold')}};
      fixtureSnapshot.steamArtworkFilesRepaired=1;
      fixtureSnapshot.steamArtworkViewStale=false;
      return {key,row,original,expected:row.artworkPreview.tall.url,image};
    };
  `);
  await test('joined-editor-repair-refreshes-static-preview-without-replacing-draft', `
    const {key,expected,image}=await seedEditorRepairPreview();
    const draft=editDraft,button=$('#edit-repair-steam-artwork');
    $('#identity-name').value='Unsaved game title';syncIdentityDraft('name');
    window.fixtureHoldArtworkRepair=true;
    focusWorkspaceElement(button);button.click();await waitFor(()=>!!window.fixtureReleaseArtworkRepair);
    const chosen={state:'set',asset:{url:image('purple')}};
    artworkDraft.long=chosen;artworkDraft.dirty.long=true;
    try {
      window.fixtureReleaseArtworkRepair();await waitFor(()=>!steamArtworkRequestInFlight&&$('#busy').classList.contains('hidden'));
      check(artworkDraft.cover.asset?.url===expected&&$('#artwork-cover-preview img')?.getAttribute('src')===expected,'Verified repair left the original editor preview stale');
      check(editDraft===draft&&keyFor(selectedActionGame)===key&&draftName()==='Unsaved game title'&&artworkDraft.long===chosen&&artworkDraft.dirty.long,'Static repair replaced the draft or a newer per-slot selection');
      check(!fixtureCalls.some(call=>call.command==='saveEditor'),'Repair saved editor fields');
    } finally {delete window.fixtureHoldArtworkRepair;delete window.fixtureReleaseArtworkRepair;}
  `);
  await test('joined-editor-repair-refuses-unverified-or-cross-account-preview', `
    const {row,original}=await seedEditorRepairPreview();
    const button=$('#edit-repair-steam-artwork');
    const run=async expectedWrites=>{
      check(!activeWorkspaceModal()||activeWorkspaceModal()===$('#edit-modal'),'Another modal owns the next repair');
      focusWorkspaceElement(button);button.click();
      await waitFor(()=>!steamArtworkRequestInFlight&&activeWorkspaceModal()===$('#steam-add-notice-modal'));
      check(fixtureCalls.filter(call=>call.command==='refreshSteamArtwork').length===expectedWrites,'Skipped an original repair result');
      check(artworkDraft.cover.asset?.url===original,'Unverified result replaced the original editor preview');
      check(routeWorkspaceAction('accept',true)===4,'Each result must be dismissed before the next repair');
    };
    fixtureCalls.length=0;fixtureSnapshot.steamArtworkViewStale=true;await run(1);
    fixtureSnapshot.steamArtworkViewStale=false;row.gridDirectory='G:/FixtureSteam/userdata/1001/config/grid';await run(2);
  `);
  await test('single-card-new-account-import-distinguishes-untouched-old-card', `
    await resetCommitFixture();const key=keyFor(selectedActionGame),row=fixtureSnapshot.steamPlan.items.find(game=>keyFor(game)===key);
    const account=(accountId,committed,fields)=>({mode:'steam-library-add-commit',accountId,committed,
      ...(!committed?{reason:'nothing-ready-to-add'}:{}),items:[{...row,...fields}]});
    fixtureSnapshot.steamAddCompletion={mode:'steam-library-add-commit-all-accounts',accountResults:[
      account('1000',true,{status:'added-to-steam'}),account('1001',false,{status:'already-in-steam',steamMembershipSource:'game-launch-script'})]};
    try {
      await openSingleCommit();await waitFor(()=>steamCommitTasks.get(key)?.phase==='completed');await frames();
      check(!commitCalls()[0].arguments.updateVbsLaunch,'New import enabled conversion of a historical card');
      const feedback=$('#steam-add-notice-message').textContent;
      check(feedback.includes('已加入 Steam')&&feedback.includes('新加入 1 个账户')&&feedback.includes('保留原卡 1 个账户'),'Mixed accounts hid the untouched card');
    } finally {delete fixtureSnapshot.steamAddCompletion;}
  `);
  await test('vbs-file-actions-use-saved-launch-draft', `
    await resetCommitFixture();const exe=normalizedUiPath(selectedActionGame.primaryExecutable),key=keyFor(selectedActionGame);
    const path='G:/Fixture/Games/Other/StartGame.vbs',source='G:/Fixture/Games/Other/Start.bat';
    window.fixtureLaunchReplies={launchFileState:{fileState:'present',script:path},updateLaunchFile:{fileState:'present',script:path,updated:true,backup:path+'.bak'}};
    const updates=()=>fixtureCalls.filter(call=>call.command==='updateLaunchFile');
    try {
      changeEditLaunch({mode:'auto',source});
      await openEditLaunchMenu();
      if(editLaunchMenu){
        const update=performEditLaunchFile('updateLaunchFile');
        if(!$('#confirm-modal').classList.contains('hidden'))closeConfirm(true);
        await update;closeEditLaunchMenu();
      }
      check(updates().length===0&&$('#edit-launch-feedback').textContent.includes('请先保存启动配置'),'Unsaved launch draft rewrote the VBS referenced by Steam');
      fixtureSnapshot.manualOverrides.items[exe]={launchConfiguration:{mode:'auto',source}};
      check(await persistEditDraft(),'Configuration save failed');await frames();
      check(!editDraft.launchEdits&&keyFor(selectedActionGame)===key,'Saved configuration was not rebased');
      await openEditLaunchMenu();
      const declined=performEditLaunchFile('updateLaunchFile');closeConfirm(false);await declined;
      check(updates().length===0,'Cancelling the explicit update still wrote a script');
      const accepted=performEditLaunchFile('updateLaunchFile');closeConfirm(true);await accepted;
      check(updates().length===1&&updates()[0].arguments.configuration.source===source,'Saved explicit update did not use this card and saved entry');
      check($('#edit-launch-status').textContent.includes('已更新启动文件'),'Completion did not show script result');

      const reads=()=>fixtureCalls.filter(call=>call.command==='launchFileState');
      const actions=()=>fixtureCalls.filter(call=>['editLaunchFile','createLaunchFile','updateLaunchFile','deleteLaunchFile'].includes(call.command));
      const beforeRead=reads().length,beforeAction=actions().length;
      fixtureLaunchReplies.launchFileState={fileState:'missing',script:path};
      fixtureFailures.editLaunchFile='启动文件不存在或不可用';
      $('#edit-launch-main').focus();
      await performEditLaunchFile('editLaunchFile');
      check(reads().length===beforeRead+1&&reads().at(-1).arguments.executable===selectedActionGame.primaryExecutable,'Failed Edit did not recheck the same saved game exactly once');
      check(actions().length===beforeAction+1&&commitCalls().length===0,'Recovery retried a mutation or reached Steam');
      const main=$('#edit-launch-main');
      check(main.textContent==='新建'&&!main.disabled&&$('#edit-launch-update').disabled&&$('#edit-launch-delete').disabled,'Disappeared VBS still showed stale Edit/Update/Delete actions');
      check($('#edit-launch-status').textContent.includes('启动文件不存在或不可用')&&document.activeElement===main,'Recovery suppressed the failure or lost controller focus');

      fixtureFailures.createLaunchFile='测试：生成失败';
      fixtureFailures.launchFileState='测试：读取失败';
      await performEditLaunchFile('createLaunchFile');
      check(reads().length===beforeRead+2&&actions().length===beforeAction+2&&commitCalls().length===0,'Unconfirmed state caused retries or Steam writes');
      check(main.disabled&&$('#edit-launch-update').disabled&&$('#edit-launch-delete').disabled&&document.activeElement===$('#edit-launch-cancel'),'Unknown file state kept stale actions or stranded focus');
      check($('#edit-launch-status').textContent.includes('测试：生成失败'),'Failed state check hid the original error');
    }finally{
      closeEditLaunchMenu(false);delete window.fixtureLaunchReplies;delete fixtureSnapshot.manualOverrides.items[exe];
      for(const command of ['editLaunchFile','createLaunchFile','launchFileState'])delete fixtureFailures[command];
    }
  `);
  await test('vbs-file-confirmation-rejects-changed-library-root', `
    await resetCommitFixture();const key=keyFor(selectedActionGame),exe=normalizedUiPath(selectedActionGame.primaryExecutable);
    closeEdit();fixtureSnapshot.manualOverrides.items[exe]={launchConfiguration:{mode:'auto'}};
    applyLibrarySnapshot(structuredClone(fixtureSnapshot));openEdit(mergedGames().find(row=>keyFor(row)===key));
    window.fixtureLaunchReplies={launchFileState:{fileState:'present',script:'G:/Fixture/StartGame.vbs'},updateLaunchFile:{fileState:'present',updated:true}};
    const original=snapshot;
    try {
      await openEditLaunchMenu();const accepted=performEditLaunchFile('updateLaunchFile');
      check(!$('#confirm-modal').classList.contains('hidden'),'Saved file update skipped confirmation');
      snapshot={...snapshot,dataRoot:'G:/Fixture/ReplacedRoot'};
      closeConfirm(true);await accepted;
      check(!fixtureCalls.some(call=>call.command==='updateLaunchFile'),'Old confirmation reached a different library root');
    }finally{snapshot=original;closeEditLaunchMenu(false);delete window.fixtureLaunchReplies;delete fixtureSnapshot.manualOverrides.items[exe];}
  `);
  await test('steam-card-conflict-blocks-editor-commit-until-refreshed', `
    await resetCommitFixture();const key=keyFor(selectedActionGame),draft=editDraft;
    const original=structuredClone(snapshot),conflict=structuredClone(original);
    const item=conflict.steamPlan.items.find(row=>keyFor(row)===key);item.status='shortcut-id-conflict';
    applyLibrarySnapshot(conflict);await frames();
    check(editorOpen()&&editDraft===draft&&$('#edit-add-to-steam').disabled&&$('#edit-add-to-steam').textContent.includes('冲突'),'New Steam conflict did not disable the open editor action');
    await joinEditedGameToSteam();check(commitCalls().length===0,'Conflict reached the commit bridge');
    closeSteamAddNotice();
    applyLibrarySnapshot(original);await frames();
    check(editorOpen()&&editDraft===draft&&!$('#edit-add-to-steam').disabled,'Fresh clear result did not reenable the same draft');
    await openSingleCommit();await waitFor(()=>steamCommitTasks.get(key)?.phase==='completed');
    check(commitCalls().length===1&&commitCalls()[0].arguments.selectedGameDirectories[0]===key,'Recovery did not restore the original single-card action');
  `);
  await test('return-from-single-card-keeps-batch-selection-independent', `
    await resetCommitFixture();window.fixtureHoldCommit=true;const key=keyFor(selectedActionGame);await openSingleCommit();closeEdit();window.fixtureCommitReleases.shift()();await waitFor(()=>steamCommitTasks.get(key)?.phase==='completed');window.fixtureHoldCommit=false;fixtureCalls.length=0;
    if(!$('#steam-add-notice-modal').classList.contains('hidden'))closeSteamAddNotice();
    const expected=selectedCommitDirectories();check(expected.length===3,'Batch fixture missing');
    $('#commit-button').click();await waitFor(()=>!$('#steam-commit-modal').classList.contains('hidden'));
    check($('#commit-summary').textContent.includes('3 个'),'Batch kept single-card count');
    fixtureSnapshot.steamAddCompletion={mode:'steam-library-add-commit',committed:true,
      items:fixtureSnapshot.steamPlan.items.map(row=>({...row,status:'added-to-steam'}))};
    try {
      $('#steam-commit-confirm').click();await waitFor(()=>commitCalls().length===1&&activeWorkspaceModal()?.id==='steam-add-notice-modal');
      check(JSON.stringify(commitCalls()[0].arguments.selectedGameDirectories)===JSON.stringify(expected),'Single target leaked into batch');
      check($('#steam-add-notice-message').textContent.includes('新加入 3 项'),'Batch result did not report every selected card');
    } finally {delete fixtureSnapshot.steamAddCompletion;}
  `);
  await test('running-Steam-shows-popup-and-B-returns-to-editor', `
    await resetCommitFixture();fixtureSteamRunning=true;const key=keyFor(selectedActionGame);await openSingleCommit();await waitFor(()=>steamCommitTasks.get(key)?.phase==='failed');await frames();
    check(activeWorkspaceModal()?.id==='steam-add-notice-modal'&&$('#steam-add-notice-message').textContent.includes('fixture Steam')&&$('#edit-status').textContent==='加入失败','Running Steam did not produce a popup with a short header');
    check(editorOpen()&&!fixtureCalls.some(call=>call.command==='closeSteam'),'Single-card failure silently closed Steam or the editor');
    fixtureEmit({event:'steam-commit-progress',directories:[key],phase:'failed',error:'Late native details '.repeat(30)});await frames();
    check($('#edit-status').textContent==='加入失败'&&$('#steam-add-notice-message').textContent.includes('fixture Steam'),'Late native progress restored verbose header or duplicated feedback');
    controllerBackLastAt=0;routeWorkspaceAction('back');await frames();check(editorOpen()&&$('#steam-add-notice-modal').classList.contains('hidden')&&document.activeElement===$('#edit-add-to-steam')&&commitCalls().length===1,'B failed to return to the editor without retry '+JSON.stringify({editor:editorOpen(),popup:!$('#steam-add-notice-modal').classList.contains('hidden'),focus:document.activeElement?.id,commits:commitCalls().length,queued:steamAddNotices.length}));
    routeWorkspaceAction('back');await frames();check(!editorOpen(),'Next B did not return to the library');
  `);
  if(!selectedSidebarCases||steamCardFeedbackCases.some(name=>selectedSidebarCases.includes(name))){
    await command('Emulation.setFocusEmulationEnabled',{enabled:true});
    await command('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
    await evaluate(`
      window.steamCardCueAction=action=>{lastDirectionalActionAt=0;controllerBackLastAt=0;const e=new CustomEvent('workspace-action',{detail:action});e.ymccFeedback=0;window.dispatchEvent(e);return e.ymccFeedback;};
      window.steamCardCues=()=>fixtureCalls.filter(call=>call.command==='librarySteamCardCommitFeedback').map(call=>call.arguments);
      window.expectSteamCardCues=(starts,completions)=>{
        const cues=steamCardCues();
        check(cues.length===starts+completions&&cues.filter(cue=>cue.committed).length===completions,'Wrong Steam card feedback: '+JSON.stringify(cues));
        if(completions)check(cues[0].sequence===cues[1].sequence,'Confirmed a different Steam input');
      };
      window.stageSteamCardCue=async(updating=false)=>{
        fixtureSnapshot.dataRoot='G:/Fixture/SteamFeedback';
        delete fixtureSnapshot.steamAddCompletion;delete fixtureSnapshot.steamPlanSource;delete fixtureSnapshot.steamAccountWriteWarning;
        await resetCommitFixture();fixtureEmit({kind:'event',event:'library-interaction-feedback'});
        const item={gameDirectory:selectedActionGame.gameDirectory,primaryExecutable:selectedActionGame.primaryExecutable,selectedForAdd:true};
        const account=(id,changed)=>({schemaVersion:1,mode:'steam-library-add-commit',accountId:id,
          dataRoot:fixtureSnapshot.dataRoot,shortcutsVdf:'G:/Fixture/Steam/userdata/'+id+'/config/shortcuts.vdf',
          requestedSelections:[item.gameDirectory],committed:changed,shortcutsVdfModified:changed,...(!changed?{reason:'nothing-ready-to-add'}:{}),
          items:[{...item,status:changed?'added-to-steam':'already-in-steam'}]});
        fixtureSnapshot.steamAddCompletion={mode:'steam-library-add-commit-all-accounts',allSteamAccounts:true,
          accountResults:[account('1000',true),account('1001',false)]};
        if(updating){
          const key=keyFor(selectedActionGame);closeEdit();
          fixtureSnapshot.steamPlan.items.find(row=>keyFor(row)===key).status='already-in-steam';
          const [changed,current]=fixtureSnapshot.steamAddCompletion.accountResults;
          changed.items[0].status='already-in-steam';changed.items[0].launchUpdated=true;current.items[0].launchAlreadyCurrent=true;
          applyLibrarySnapshot(structuredClone(fixtureSnapshot));openEdit(mergedGames().find(row=>keyFor(row)===key));await frames();
          check($('#edit-add-to-steam').textContent.includes('更新 Steam 启动'),'Wrong action for existing card');
        }
        focusWorkspaceElement($('#edit-save-content'));
        check(steamCardCueAction('navigate-right')===1&&document.activeElement===$('#edit-add-to-steam'),'Direction did not reach the Steam action');
        return keyFor(selectedActionGame);
      };
      window.useSteamCardA=async()=>{
        check(steamCardCueAction('accept')===0,'A emitted generic confirmation or a premature result');
        await waitFor(()=>commitCalls().length===1);
      };
      window.awaitSteamCard=async key=>{await waitFor(()=>commitCalls().length===1&&!steamCommitTasks.get(key)?.awaitingReceipt);await frames();};
    `);
    for(const [index,height] of [720,800].entries()){
      const name=steamCardFeedbackCases[index];
      if(selectedSidebarCases&&!selectedSidebarCases.includes(name))continue;
      await command('Emulation.setDeviceMetricsOverride',{width:1280,height,deviceScaleFactor:1,mobile:false});
      await test(name,`
        let key=await stageSteamCardCue();window.fixtureHoldCommit=true;await useSteamCardA();expectSteamCardCues(1,0);
        fixtureEmit({kind:'event',event:'steam-commit-progress',directories:[key],phase:'completed'});await frames();expectSteamCardCues(1,0);
        const release=fixtureCommitReleases.shift();release();await awaitSteamCard(key);expectSteamCardCues(1,1);
        release();await frames();expectSteamCardCues(1,1);

        const noChange=account=>{account.committed=false;account.shortcutsVdfModified=false;account.reason='nothing-ready-to-add';account.items[0].status='already-in-steam';};
        key=await stageSteamCardCue(true);await useSteamCardA();await awaitSteamCard(key);expectSteamCardCues(1,1);
        check(commitCalls()[0].arguments.updateVbsLaunch===true,'Update did not use the original explicit launch transaction');
        key=await stageSteamCardCue(true);
        const alreadyCurrent=fixtureSnapshot.steamAddCompletion.accountResults[0];
        noChange(alreadyCurrent);delete alreadyCurrent.items[0].launchUpdated;alreadyCurrent.items[0].launchAlreadyCurrent=true;
        await useSteamCardA();await awaitSteamCard(key);expectSteamCardCues(1,0);
        for(const mutate of [
          result=>noChange(result.steamAddCompletion.accountResults[0]),
          result=>{result.steamAddCompletion.partialSteamAccounts=true;},
          result=>{result.steamAccountWriteWarning='unconfirmed account';},
          result=>{result.steamAddCompletion.accountResults[0].items[0].primaryExecutable='G:/Other/Else.exe';},
          result=>{result.steamAddCompletion.accountResults[0].requestedSelections=['G:/Other'];},
          result=>{result.steamAddCompletion.accountResults[0].dataRoot='G:/Other';},
          result=>{const [first,second]=result.steamAddCompletion.accountResults;second.accountId=first.accountId;},
          result=>{result.steamAddCompletion.accountResults[0].shortcutsVdfModified=false;},
          result=>{result.steamPlanSource='verified-steam-add-completion';result.steamPlan={...result.steamPlan,...result.steamAddCompletion};delete result.steamAddCompletion;},
          result=>{result.steamAddCompletion.accountResults[1].items[0].launchError='launch failure';}
        ]){
          key=await stageSteamCardCue();mutate(fixtureSnapshot);await useSteamCardA();await awaitSteamCard(key);expectSteamCardCues(1,0);
        }
        key=await stageSteamCardCue();$('#edit-add-to-steam').click();await awaitSteamCard(key);expectSteamCardCues(0,0);
        key=await stageSteamCardCue();fixtureSteamRunning=true;await useSteamCardA();await awaitSteamCard(key);expectSteamCardCues(1,0);
        check(!fixtureCalls.some(call=>call.command==='closeSteam'),'Feedback authorized an implicit Steam close');

        for(const revoke of [()=>{window.dispatchEvent(new Event('blur'));},()=>{steamCardCueAction('back');},()=>{void askConfirm('fixture overlay','covered');}]){
          key=await stageSteamCardCue();window.fixtureHoldCommit=true;await useSteamCardA();revoke();
          fixtureCommitReleases.shift()();await awaitSteamCard(key);expectSteamCardCues(1,0);
        }
      `,async()=>{
        const key=await evaluate('stageSteamCardCue()');
        const point=await evaluate(`(()=>{const r=$('#edit-add-to-steam').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2};})()`);
        await command('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
        await command('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
        await evaluate(`awaitSteamCard(${JSON.stringify(key)}).then(()=>expectSteamCardCues(1,1))`);
      });
      await evaluate(`
        delete fixtureSnapshot.steamAddCompletion;delete fixtureSnapshot.steamPlanSource;delete fixtureSnapshot.steamAccountWriteWarning;
        steamAddNotices.length=0;
        if(!$('#steam-add-notice-modal').classList.contains('hidden'))closeSteamAddNotice();
      `);
    }
    await command('Emulation.setTouchEmulationEnabled',{enabled:false});
    await command('Emulation.setFocusEmulationEnabled',{enabled:false});
  }
  if(!selectedSidebarCases||batchSteamCommitCases.some(name=>selectedSidebarCases.includes(name))){
    await command('Emulation.setFocusEmulationEnabled',{enabled:true});
    await command('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
    await evaluate(`
      window.batchAct=action=>{lastDirectionalActionAt=0;controllerBackLastAt=0;return routeWorkspaceAction(action,true);};
      window.batchCalls=command=>fixtureCalls.filter(call=>call.command===command);
      window.batchCues=(starts,ends)=>{
        const cues=batchCalls('librarySteamCardCommitFeedback').map(call=>call.arguments);
        check(cues.filter(cue=>!cue.committed).length===starts&&cues.filter(cue=>cue.committed).length===ends&&
          (!ends||cues[0].sequence===cues[1].sequence),'Wrong batch cues '+JSON.stringify(cues));
      };
      window.reachBatchControl=(origin,target)=>{
        const routes=[{node:origin,path:[]}],seen=new Set([origin]);
        for(const {node,path} of routes){
          if(node===target){
            focusWorkspaceElement(origin);
            for(const direction of path)check(batchAct(direction)===1,'Batch navigation did not emit exactly one move cue');
            check(path.length&&document.activeElement===target,'Batch route did not land on its target');return;
          }
          for(const direction of ['navigate-up','navigate-down','navigate-left','navigate-right']){
            focusWorkspaceElement(node);
            const cue=batchAct(direction),next=document.activeElement;
            if(next!==node&&cue===1&&!seen.has(next)){seen.add(next);routes.push({node:next,path:[...path,direction]});}
          }
        }
        throw Error('No audible direction path to '+target.id+' from '+origin.id);
      };
      window.stageBatchCommit=async(mutate=()=>{})=>{
        await resetCommitFixture();closeEdit();librarySidebarPage('library');
        fixtureSnapshot.dataRoot='G:/Fixture/SteamBatch';
        const games=fixtureSnapshot.library.games.slice(0,2);
        const dirs=games.map(keyFor);selectedGameDirectories=new Set(dirs);
        const account=(id,changed)=>({schemaVersion:1,mode:'steam-library-add-commit',accountId:id,
          dataRoot:fixtureSnapshot.dataRoot,shortcutsVdf:'G:/Fixture/Steam/userdata/'+id+'/config/shortcuts.vdf',
          requestedSelections:dirs,committed:changed,shortcutsVdfModified:changed,...(!changed?{reason:'nothing-ready-to-add'}:{}),
          items:games.map((game,index)=>({gameDirectory:game.gameDirectory,primaryExecutable:game.primaryExecutable,
            selectedForAdd:true,status:changed&&index===0?'added-to-steam':'already-in-steam'}))});
        delete fixtureSnapshot.steamAccountWriteWarning;delete fixtureSnapshot.steamPlanSource;
        fixtureSnapshot.steamAddCompletion={mode:'steam-library-add-commit-all-accounts',allSteamAccounts:true,
          accountResults:[account('1000',true),account('1001',false)]};
        mutate(fixtureSnapshot.steamAddCompletion);
        applyLibrarySnapshot(structuredClone(fixtureSnapshot));applySteamRuntimeState({steamRunning:false});
        await frames();reachBatchControl($('#library-sidebar .page-tab.active'),$('#commit-button'));
        fixtureEmit({kind:'event',event:'library-interaction-feedback'});fixtureCalls.length=0;
        check(batchAct('accept')===0,'Starting batch preflight played an immediate confirm');
        await waitFor(()=>activeWorkspaceModal()?.id==='steam-commit-modal');
        check(batchCalls('commit').length===0,'Opening batch consent wrote Steam');batchCues(0,0);
        return dirs;
      };
      window.focusBatchConsent=()=>reachBatchControl($('#steam-commit-close'),$('#steam-commit-confirm'));
      window.finishBatch=async()=>{
        await waitFor(()=>activeWorkspaceModal()?.id==='steam-add-notice-modal');
        check(batchAct('back')===4,'Batch result did not close with one close cue');
      };
    `);
    for(const [index,height] of [720,800].entries()){
      const name=batchSteamCommitCases[index];
      if(selectedSidebarCases&&!selectedSidebarCases.includes(name))continue;
      await command('Emulation.setDeviceMetricsOverride',{width:1280,height,deviceScaleFactor:1,mobile:false});
      await test(name,`
        const start=()=>{focusBatchConsent();check(batchAct('accept')===0,'Consent emitted an immediate confirmation');};
        const dirs=await stageBatchCommit();start();await finishBatch();
        const writes=batchCalls('commit');
        check(writes.length===1&&JSON.stringify([...writes[0].arguments.selectedGameDirectories].sort())===JSON.stringify([...dirs].sort()),
          'Batch wrote the wrong selection '+JSON.stringify({expected:dirs,writes:writes.map(call=>call.arguments.selectedGameDirectories)}));
        batchCues(1,1);
        await stageBatchCommit(receipt=>{
          receipt.accountResults.splice(1);
          receipt.partialSteamAccounts=true;
          receipt.skippedAccountCount=1;
          receipt.accountCommitWarning='睡眠状态变化取消了后续账户；已确认的账户回执仍有效，请刷新核对，勿重复加入。';
          fixtureSnapshot.steamAccountWriteWarning=receipt.accountCommitWarning;
        });
        start();await waitFor(()=>activeWorkspaceModal()?.id==='steam-add-notice-modal');
        check($('#steam-add-notice-message').textContent.includes('部分完成 2 项')&&
          $('#steam-add-notice-message').textContent.includes('勿重复加入'),'Power-stop receipt lost completed account results or warned incorrectly');
        batchCues(1,0);await finishBatch();await frames();
        check(batchCalls('commit').length===1&&!batchCalls('closeSteam').length,'Acknowledging partial account results replayed a write');
        for(const mutate of [
          receipt=>{const first=receipt.accountResults[0];first.committed=false;first.shortcutsVdfModified=false;first.reason='nothing-ready-to-add';first.items[0].status='already-in-steam';},
          receipt=>{receipt.partialSteamAccounts=true;},
          receipt=>{receipt.accountResults[0].items.pop();},
          receipt=>{receipt.accountResults[0].items[1].primaryExecutable='G:/Fixture/Wrong.exe';},
          receipt=>{receipt.accountResults[0].items[1].status='launch-file-error';},
          receipt=>{const first=receipt.accountResults[0];first.requestedSelections=[first.requestedSelections[0],first.requestedSelections[0]];}
        ]){await stageBatchCommit(mutate);start();await finishBatch();batchCues(1,0);}
        await stageBatchCommit();focusBatchConsent();check(batchAct('back')===4,'B did not cancel');
        check(batchCalls('commit').length===0,'B wrote Steam');batchCues(0,0);
        await stageBatchCommit();focusBatchConsent();
        selectedGameDirectories=new Set(fixtureSnapshot.library.games.slice(1).map(keyFor));renderLibrary();
        batchAct('accept');await finishBatch();check(batchCalls('commit').length===0,'Changed same-size selection still wrote Steam');batchCues(0,0);
        await stageBatchCommit();window.fixtureHoldCommit=true;
        start();await waitFor(()=>fixtureCommitReleases.length===1);batchCues(1,0);
        window.dispatchEvent(new Event('blur'));fixtureCommitReleases.shift()();window.fixtureHoldCommit=false;
        await finishBatch();check(batchCalls('commit').length===1,'Late feedback replayed or cancelled the accepted write');batchCues(1,0);
        await stageBatchCommit();
        $('#steam-commit-confirm').click();await finishBatch();batchCues(0,0);
      `,async()=>{
        const point=await evaluate(`stageBatchCommit().then(()=>{focusBatchConsent();const r=$('#steam-commit-confirm').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2};})`);
        await command('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
        await command('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
        await evaluate(`finishBatch().then(()=>{batchCues(1,1);check(batchCalls('commit').length===1,'Touch duplicated the batch write');})`);
      });
      await evaluate(`delete fixtureSnapshot.steamAddCompletion;`);
    }
    await command('Emulation.setTouchEmulationEnabled',{enabled:false});
    await command('Emulation.setFocusEmulationEnabled',{enabled:false});
  }
  if(!selectedSidebarCases||selectedSidebarCases.includes('running-Steam-shows-popup-and-B-returns-to-editor')) {
    await evaluate(`resetCommitFixture().then(()=>{fixtureFailures.commit='Pointer dismissal';return joinEditedGameToSteam();})`);
    const point=await evaluate(`(()=>{const r=$('#steam-add-notice-confirm').getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2};})()`);
    await command('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...point});
    await command('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...point});
    await evaluate(`check($('#steam-add-notice-modal').classList.contains('hidden')&&editorOpen(),'Pointer did not return one level');showSteamAddNotice('Escape dismissal');`);
    await command('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
    await command('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
    await evaluate(`check($('#steam-add-notice-modal').classList.contains('hidden')&&editorOpen(),'Physical Escape closed the editor');showSteamAddNotice('触摸返回检查');`);
    await command('Emulation.setTouchEmulationEnabled',{enabled:true});
    const touch=await evaluate(`(()=>{const r=$('#steam-add-notice-confirm').getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2};})()`);
    await command('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{...touch,id:1,radiusX:4,radiusY:4,force:1}]});
    await command('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await evaluate(`check($('#steam-add-notice-modal').classList.contains('hidden')&&editorOpen(),'Touch did not return one level');`);
    await command('Emulation.setTouchEmulationEnabled',{enabled:false});
  }
  await test('explicit-retry-after-Steam-stops-keeps-one-game', `
    await resetCommitFixture();fixtureSteamRunning=true;const key=keyFor(selectedActionGame);await openSingleCommit();await waitFor(()=>steamCommitTasks.get(key)?.phase==='failed');
    check(!fixtureCalls.some(call=>call.command==='closeSteam'),'Failure silently closed Steam');closeSteamAddNotice();fixtureSteamRunning=false;fixtureCalls.length=0;
    await openSingleCommit();await waitFor(()=>steamCommitTasks.get(key)?.phase==='completed');
    check(JSON.stringify(commitCalls()[0].arguments.selectedGameDirectories)===JSON.stringify([key]),'Explicit retry broadened target');
  `);
  await test('Steam-starts-after-queue-admission-and-is-never-silently-closed', `
    await resetCommitFixture();window.fixtureHoldCommit=true;const key=keyFor(selectedActionGame);await openSingleCommit();fixtureSteamRunning=true;window.fixtureCommitReleases.shift()();await waitFor(()=>steamCommitTasks.get(key)?.phase==='failed');
    check(commitCalls().length===1&&!fixtureCalls.some(call=>call.command==='closeSteam'),'Late Steam start retried or implicitly closed it');window.fixtureHoldCommit=false;
  `);
  await test('admission-and-batch-preflight-failures-never-expand-selection', `
    await resetCommitFixture();const key=keyFor(selectedActionGame);fixtureFailures.commit='fixture admission failure';await openSingleCommit();await waitFor(()=>steamCommitTasks.get(key)?.phase==='failed');
    check(JSON.stringify(commitCalls()[0].arguments.selectedGameDirectories)===JSON.stringify([key])&&editorOpen(),'Native admission failure expanded the single target or discarded editor');
    await resetCommitFixture();closeEdit();fixtureFailures.steamCommitPreflight='fixture preflight failure';$('#commit-button').click();await waitFor(()=>!steamCommitRequestInFlight&&fixtureCalls.some(call=>call.command==='steamCommitPreflight'));
    check(commitCalls().length===0&&$('#steam-commit-modal').classList.contains('hidden')&&activeWorkspaceModal()?.id==='steam-add-notice-modal'&&$('#steam-add-notice-message').textContent==='fixture preflight failure','Batch preflight failure committed stale scope or missed shared popup');
  `);
  await test('commit-failure-does-not-retry-or-expand-selection', `
    await resetCommitFixture();const key=keyFor(selectedActionGame);fixtureFailures.commit='fixture write failure';await openSingleCommit();await waitFor(()=>steamCommitTasks.get(key)?.phase==='failed');await frames();
    check(commitCalls().length===1&&JSON.stringify(commitCalls()[0].arguments.selectedGameDirectories)===JSON.stringify([key]),'Failed write retried or broadened target');
    check(editorOpen()&&!$('#edit-add-to-steam').disabled&&$('#edit-status').textContent==='加入失败'&&$('#steam-add-notice-message').textContent.includes('fixture write failure'),'Write failure discarded editor or did not show popup');fixtureFailures={};
  `);
  await test('native-and-media-only-editors-cannot-create-shortcuts', `
    await resetCommitFixture();closeEdit();openEdit({...structuredClone(fixtureGame),steamNative:true});
    check($('#edit-add-to-steam').disabled && !editModalFocusItems().includes($('#edit-add-to-steam')),'Native action enabled');
    closeEdit();openEdit({mediaOnly:true,mediaKey:'fixture',directoryName:'Wallpaper',steam:{},override:{}});
    check($('#edit-add-to-steam').disabled && !editModalFocusItems().includes($('#edit-add-to-steam')),'Media-only action enabled');
    closeEdit();await resetCommitFixture();closeEdit();
  `);
  await test('cancel-removing-last-scan-root-keeps-current-scope', `
    closeEdit();renderEntry();librarySidebarPage('sources');const button=document.querySelector('.root-row button');check(button && !button.disabled,'Last root disabled');
    const before=fixtureCalls.filter(call=>call.command==='removeRoot').length;
    button.click();$('#confirm-cancel').click();await frames();
    check(snapshot.config.roots.length===1 && fixtureCalls.filter(call=>call.command==='removeRoot').length===before,'Cancel removed root');`);
  await test('last-scan-root-remove-button-is-enabled-and-confirmation-submits', `
    closeEdit();renderEntry();librarySidebarPage('sources');const button=document.querySelector('#root-list .root-row button');
    check(button && !button.disabled,'Last scan root cannot be removed');button.click();
    check(!$('#confirm-modal').classList.contains('hidden'),'Root removal skipped confirmation');
    $('#confirm-confirm').click();await new Promise(resolve=>setTimeout(resolve,60));
    check(fixtureCalls.some(call=>call.command==='removeRoot' && call.arguments.path==='G:/Fixture/Games'),'Wrong root removal request');
    check(snapshot.config.roots.length===0 && document.querySelectorAll('.root-row').length===0,'Removed root stayed in UI');`);
  if(!selectedSidebarCases||cardSelectionCases.some(name=>selectedSidebarCases.includes(name))){
    await command('Emulation.setFocusEmulationEnabled',{enabled:true});
    await command('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
    for(const [index,height] of [720,800].entries()){
      const name=cardSelectionCases[index];
      if(selectedSidebarCases&&!selectedSidebarCases.includes(name))continue;
      await command('Emulation.setDeviceMetricsOverride',{width:1280,height,deviceScaleFactor:1,mobile:false});
      await test(name,`
        librarySidebarPage();await prepareSidebarLayout(2);
        fixtureEmit({kind:'event',event:'library-interaction-feedback'});fixtureCalls.length=0;
        const action=key=>{lastDirectionalActionAt=0;const e=new CustomEvent('workspace-action',{detail:key});e.ymccFeedback=0;window.dispatchEvent(e);return e.ymccFeedback;};
        const first=libraryCards()[0].dataset.directory;
        const selected=()=>pageSelectionKeys().has(first),dock=$('#library-dock-select');
        const selectMessages=()=>fixtureCalls.filter(call=>call.command==='librarySelectionFeedback');
        check(action('navigate-left')===1&&activeLibraryCard()?.dataset.directory===first,'Left did not reach the card with one navigation result');
        const cardResult=action('accept');
        check(!selected(),'A did not remove the card selection');
        check(action('navigate-down')===1&&document.activeElement===$('#library-dock-edit'),'Down did not reach the footer');
        check(action('navigate-left')===1&&document.activeElement===dock,'Left did not reach the footer selection button');
        const dockResult=action('accept');
        check(selected(),'Footer A did not restore card selection');
        check(cardResult===5&&dockResult===5&&selectMessages().length===0,'Changed card/footer without exactly one A result: '+cardResult+'/'+dockResult+' local='+selectMessages().length);
        dock.dataset.keyFeedbackSilent='';
        check(action('accept')===0&&!selected(),'Explicitly silent selection lost the action or made sound');delete dock.dataset.keyFeedbackSilent;
        const pending=askConfirm('Fixture cover','No selection under a modal');await frames();
        focusWorkspaceElement(dock);dock.click();
        check(action('accept')===0&&!selected()&&selectMessages().length===0,'Covered control selected a card or emitted feedback');
        closeConfirm(false);check(await pending===false,'Covered selection resolved its unrelated confirmation');await frames();
        dock.disabled=true;
        check(action('accept')===0&&!selected(),'Disabled footer selection acted or produced a result');dock.disabled=false;
        dock.click();check(selected()&&selectMessages().length===0,'Program click borrowed a user feedback result');
        const all=$('#page-select-all'),invert=$('#page-invert-selection');focusWorkspaceElement(all);
        check(action('accept')===0&&pageSelectionKeys().size===2,'Selecting all again produced a confirmation');
        check(action('navigate-right')===1&&document.activeElement===invert,'Right did not reach invert with one navigation result');
        check(action('accept')===5&&pageSelectionKeys().size===0,'Invert did not confirm an actual bulk change');
        check(action('navigate-left')===1&&document.activeElement===all,'Left did not return to select-all with one navigation result');
        check(action('accept')===5&&pageSelectionKeys().size===2&&selectMessages().length===0,'Select-all was silent or borrowed a second local result');
        check(!fixtureCalls.some(call=>call.id>0),'Card selection observed a business IPC request: '+fixtureCalls.filter(call=>call.id>0).map(call=>call.command).join(','));
        window.checkSelectionTouch=(expected,number)=>{
          check(selected()===expected&&selectMessages().length===number,'Trusted touch did not change selection with one local confirmation');
          check(!fixtureCalls.some(call=>call.id>0),'Touch selection observed a business IPC request: '+fixtureCalls.filter(call=>call.id>0).map(call=>call.command).join(','));
        };
        window.selectionTouchPoint=target=>{
          const item=target==='card'?libraryCards().find(card=>card.dataset.directory===first):target==='all'?all:target==='invert'?invert:dock;
          item.scrollIntoView({block:'nearest'});const r=item.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};
        };
      `,async()=>{
        for(const [target,expected,total] of [['card',false,1],['dock',true,2],['all',true,2],['invert',false,3],['all',true,4]]){
          const point=await evaluate(`selectionTouchPoint('${target}')`);
          await command('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
          await command('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
          await evaluate(`checkSelectionTouch(${expected},${total})`);
        }
        await evaluate('delete window.checkSelectionTouch;delete window.selectionTouchPoint');
      });
    }
    await command('Emulation.setTouchEmulationEnabled',{enabled:false});
    await command('Emulation.setFocusEmulationEnabled',{enabled:false});
  }
  if(!selectedSidebarCases||densityCases.some(name=>selectedSidebarCases.includes(name))){
    await command('Emulation.setFocusEmulationEnabled',{enabled:true});
    await command('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
    for(const [index,height] of [720,800].entries()){
      const name=densityCases[index];
      if(selectedSidebarCases&&!selectedSidebarCases.includes(name))continue;
      await command('Emulation.setDeviceMetricsOverride',{width:1280,height,deviceScaleFactor:1,mobile:false});
      await test(name,`
        librarySidebarPage();await prepareSidebarLayout(8);
        fixtureEmit({kind:'event',event:'library-interaction-feedback'});fixtureCalls.length=0;
        const action=key=>{lastDirectionalActionAt=0;const e=new CustomEvent('workspace-action',{detail:key});e.ymccFeedback=0;window.dispatchEvent(e);return e.ymccFeedback;};
        const standard=$('button[data-library-density=standard]'),compact=$('button[data-library-density=compact]');
        const cueCount=()=>fixtureCalls.filter(call=>call.command==='librarySelectionFeedback').length;
        const density=()=>librarySidebarState().density;
        const columns=()=>Number(library.style.getPropertyValue('--library-columns'));
        standard.click();focusWorkspaceElement(standard);const before=columns();
        check(document.activeElement===standard,'Fixture did not focus the standard button');
        const reselect=action('accept');
        check(reselect===0&&density()==='standard','Current density did not stay quiet: '+reselect+' density='+density()+' focus='+document.activeElement?.outerHTML.slice(0,220)+' modal='+activeWorkspaceModal()?.id);
        check(action('navigate-right')===1&&document.activeElement===compact,'Direction did not reach compact with one navigation result');
        const confirm=action('accept');
        check(density()==='compact'&&columns()>before&&compact.getAttribute('aria-pressed')==='true','A did not change visible density');
        check(confirm===5&&cueCount()===0,'Density changed without one A confirmation: '+confirm+' local='+cueCount());
        check(action('accept')===0&&cueCount()===0,'Repeated density confirmation was audible');
        check(action('navigate-left')===1&&document.activeElement===standard,'Direction did not reach standard with one navigation result');
        const cover=askConfirm('Fixture cover','No underlying density change');await frames();
        focusWorkspaceElement(standard);standard.click();
        check(action('accept')===0&&density()==='compact'&&cueCount()===0,'Covered density control was still active');
        closeConfirm(false);check(await cover===false,'Density action resolved its unrelated confirmation');await frames();
        librarySidebarPage('sources');standard.click();
        check(density()==='compact'&&cueCount()===0,'Hidden density control changed selection');
        librarySidebarPage();focusWorkspaceElement(standard);standard.dataset.keyFeedbackSilent='';
        check(action('accept')===0&&density()==='standard','Explicitly silent density blocked the layout change or produced sound');
        delete standard.dataset.keyFeedbackSilent;
        compact.click();check(density()==='compact'&&cueCount()===0,'Program click borrowed input feedback');
        window.densityTouchPoint=()=>{const r=standard.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};};
        window.checkDensityTouch=()=>{
          check(density()==='standard'&&columns()===before&&cueCount()===1,'Trusted touch or reselect did not preserve one confirmation');
          check(!fixtureCalls.some(call=>call.id>0),'Density observed a business IPC request: '+fixtureCalls.filter(call=>call.id>0).map(call=>call.command).join(','));
        };
      `,async()=>{
        for(let tap=0;tap<2;tap++){
          const point=await evaluate('densityTouchPoint()');
          await command('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
          await command('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
          await evaluate('checkDensityTouch()');
        }
        await evaluate('delete window.densityTouchPoint;delete window.checkDensityTouch');
      });
    }
    await command('Emulation.setTouchEmulationEnabled',{enabled:false});
    await command('Emulation.setFocusEmulationEnabled',{enabled:false});
  }
  if(!selectedSidebarCases||manualScanCases.some(name=>selectedSidebarCases.includes(name))){
    await command('Emulation.setFocusEmulationEnabled',{enabled:true});
    await command('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
    for(const [index,height] of [720,800].entries()){
      const name=manualScanCases[index];
      if(selectedSidebarCases&&!selectedSidebarCases.includes(name))continue;
      await command('Emulation.setDeviceMetricsOverride',{width:1280,height,deviceScaleFactor:1,mobile:false});
      await test(name,`
        if(editorOpen())closeEdit();
        steamAddNotices.length=0;if(activeWorkspaceModal()===$('#steam-add-notice-modal'))closeSteamAddNotice();
        const dataRoot='G:/Fixture/ScanFeedback';fixtureSnapshot.dataRoot=dataRoot;
        applyLibrarySnapshot(structuredClone(fixtureSnapshot));librarySidebarPage('sources');await frames();
        fixtureEmit({kind:'event',event:'library-interaction-feedback'});
        const scan=$('#scan-library-button'),pick=$('#pick-root-button');
        const action=key=>{lastDirectionalActionAt=0;const e=new CustomEvent('workspace-action',{detail:key});e.ymccFeedback=0;window.dispatchEvent(e);return e.ymccFeedback;};
        const messages=()=>fixtureCalls.filter(call=>call.command==='libraryManualScanFeedback').map(call=>call.arguments);
        const requests=()=>fixtureCalls.filter(call=>call.command==='scan');
        const valid={scanRequest:{mode:'manual-scan',started:true}};
        const stage=(reply=valid)=>{fixtureCalls.length=0;window.fixtureManualScanReply=reply;window.fixtureHoldManualScan=true;window.fixtureReleaseManualScan=null;fixtureFailures={};};
        const receipt=(begin,end)=>{
          const rows=messages();check(rows.length===begin+end&&rows.filter(row=>row.committed).length===end,'Wrong scan cue sequence: '+JSON.stringify(rows));
          if(end)check(rows[0].sequence===rows[1].sequence,'A different input owned the scan confirmation');
        };
        const rect=pick.getBoundingClientRect(),other=scan.getBoundingClientRect();
        const beside=Math.min(rect.bottom,other.bottom)>Math.max(rect.top,other.top);
        check(action(beside?'navigate-left':'navigate-up')===1&&document.activeElement===scan,'Direction did not reach scan with one navigation result');
        const release=async()=>{await waitFor(()=>window.fixtureReleaseManualScan);fixtureReleaseManualScan();await waitFor(()=>!scanLibraryRequestInFlight);};
        stage();check(action('accept')===0&&requests().length===1&&scan.disabled,'A did not submit exactly one scan without an early cue');
        const before=messages();check(!before.some(row=>row.committed),'Scan emitted completion before a reply');
        scan.click();check(requests().length===1,'Busy scan submitted again');await release();receipt(1,1);
        for(const reply of [{scanRequest:{mode:'manual-scan',started:false}},{},{...valid,readOnly:true},
            {...valid,dataRoot:undefined},{...valid,dataRoot:'G:/Fixture/WrongRoot'},{scanRequest:{mode:'startup',started:true}}]){
          stage(reply);focusWorkspaceElement(scan);check(action('accept')===0&&requests().length===1,'Scan control did not submit');await release();receipt(1,0);
          applyLibrarySnapshot(structuredClone(fixtureSnapshot));librarySidebarPage('sources');await frames();
        }
        for(const retire of [()=>{librarySidebarPage();librarySidebarPage('sources');},()=>{window.dispatchEvent(new Event('blur'));}]){
          stage();focusWorkspaceElement(scan);action('accept');retire();await release();receipt(1,0);
        }
        stage();focusWorkspaceElement(scan);const cover=askConfirm('Fixture cover','No scan through a dialog');await frames();
        focusWorkspaceElement(scan);scan.click();check(action('accept')===0&&requests().length===0,'Obscured scan escaped the dialog');
        closeConfirm(false);check(await cover===false,'Scan resolved its unrelated dialog');await frames();
        stage();focusWorkspaceElement(scan);action('accept');
        const interrupted=askConfirm('Fixture cover','Do not revive the pending scan confirmation');await frames();
        closeConfirm(false);check(await interrupted===false,'Cover was not dismissed');await release();receipt(1,0);
        stage();focusWorkspaceElement(scan);
        window.dispatchEvent(new CustomEvent('workspace-action',{detail:'accept'}));
        check(requests().length===1,'A without feedback authority lost the scan action');await release();receipt(0,0);
        stage();scan.click();await release();receipt(0,0);
        stage();window.manualScanTouchPoint=()=>{const r=scan.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};};
        window.finishManualScanTouch=async()=>{check(requests().length===1,'Touch did not submit exactly once');await release();receipt(1,1);};
      `,async()=>{
        const point=await evaluate('manualScanTouchPoint()');
        await command('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
        await command('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
        await evaluate('finishManualScanTouch()');
        await evaluate('delete window.manualScanTouchPoint;delete window.finishManualScanTouch;delete window.fixtureManualScanReply;delete window.fixtureHoldManualScan;delete window.fixtureReleaseManualScan');
      });
    }
    await command('Emulation.setTouchEmulationEnabled',{enabled:false});
    await command('Emulation.setFocusEmulationEnabled',{enabled:false});
  }
  if(!selectedSidebarCases||manualRefreshCases.some(name=>selectedSidebarCases.includes(name))){
    await command('Emulation.setFocusEmulationEnabled',{enabled:true});
    await command('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
    for(const [index,height] of [720,800].entries()){
      const name=manualRefreshCases[index];
      if(selectedSidebarCases&&!selectedSidebarCases.includes(name))continue;
      await command('Emulation.setDeviceMetricsOverride',{width:1280,height,deviceScaleFactor:1,mobile:false});
      await test(name,`
        if(editorOpen())closeEdit();
        steamAddNotices.length=0;if(activeWorkspaceModal()===$('#steam-add-notice-modal'))closeSteamAddNotice();
        const root='G:/Fixture/RefreshFeedback';fixtureSnapshot.dataRoot=root;
        applyLibrarySnapshot(structuredClone(fixtureSnapshot));librarySidebarPage('library');await frames();
        fixtureEmit({kind:'event',event:'library-interaction-feedback'});
        const refresh=$('#refresh-artwork-button'),requests=()=>fixtureCalls.filter(call=>call.command==='prepare');
        const act= key=>{lastDirectionalActionAt=0;return routeWorkspaceAction(key,true);};
        const valid={scrapeRequest:{started:true,queued:false}};
        const stage=(reply=valid)=>{
          manualRefreshProgress={phase:'idle',current:0,total:0};renderArtworkRefreshControl();
          window.fixtureManualRefreshReply=reply;window.fixtureHoldManualRefresh=true;window.fixtureReleaseManualRefresh=null;
          fixtureFailures={};fixtureCalls.length=0;focusWorkspaceElement(refresh);
        };
        const receipt=(begin,end)=>{
          const rows=fixtureCalls.filter(call=>call.command==='libraryManualScanFeedback').map(call=>call.arguments);
          check(rows.length===begin+end&&rows.filter(row=>row.committed).length===end,'Wrong refresh cues '+JSON.stringify(rows));
          if(end)check(rows[0].sequence===rows[1].sequence,'Wrong refresh owner');
        };
        const release=async()=>{await waitFor(()=>window.fixtureReleaseManualRefresh);fixtureReleaseManualRefresh();await waitFor(()=>busy.classList.contains('hidden'));};
        const start=()=>{check(act('accept')===0&&requests().length===1,'Expected one prepare request without a generic modal cue');receipt(1,0);};
        stage();focusWorkspaceElement($('#library-search'));
        check(act('navigate-right')===1&&document.activeElement===refresh,'Direction from search did not reach refresh');
        start();refresh.click();check(requests().length===1,'Duplicate request during refresh admission');
        fixtureEmit({kind:'event',event:'scrape-queue-started',scrape:{mode:'manual-refresh'},total:3});
        receipt(1,0);await release();receipt(1,1);
        check(manualRefreshProgress.phase==='running'&&manualRefreshProgress.total===3,'Prepare reply overwrote newer progress');
        stage();start();
        fixtureEmit({kind:'event',event:'scrape-paused',scrape:{mode:'automatic-first-pass'}});
        check(activeWorkspaceModal()===busy,'Unrelated terminal event dismissed the pending input');
        fixtureEmit({kind:'event',event:'scrape-complete',scrape:{mode:'manual-refresh'},current:3,total:3});
        receipt(1,0);await release();receipt(1,1);
        check(manualRefreshProgress.phase==='completed','Fast terminal result was overwritten');
        for(const reply of [{scrapeRequest:{started:false,queued:true}},{scrapeRequest:{started:true,queued:true}},
          {scrapeRequest:{started:'true',queued:false}},{},{...valid,readOnly:true},{...valid,dataRoot:undefined},{...valid,dataRoot:'G:/Fixture/WrongRoot'}]){
          stage(reply);start();await release();receipt(1,0);
        }
        stage();start();window.dispatchEvent(new Event('blur'));await release();receipt(1,0);
        stage();start();act('back');await release();receipt(1,0);
        stage();start();librarySidebarPage('sources');librarySidebarPage('library');await release();receipt(1,0);
        stage();const overlay=askConfirm('Fixture cover','Refresh is not available under another modal');await frames();
        document.activeElement.blur();refresh.focus();refresh.click();act('accept');
        check(requests().length===0,'Covered refresh started a request');closeConfirm(false);await overlay;
        stage();refresh.click();await release();receipt(0,0);
        stage();window.manualRefreshTouch=()=>{const r=refresh.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2};};
        window.finishManualRefreshTouch=async()=>{check(requests().length===1,'Touch did not submit exactly once');await release();receipt(1,1);};
      `,async()=>{
        const point=await evaluate('manualRefreshTouch()');
        await command('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
        await command('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
        await evaluate('finishManualRefreshTouch()');
        await evaluate(`delete window.manualRefreshTouch;delete window.finishManualRefreshTouch;delete window.fixtureManualRefreshReply;
          delete window.fixtureHoldManualRefresh;delete window.fixtureReleaseManualRefresh;
          manualRefreshProgress={phase:'idle',current:0,total:0};renderArtworkRefreshControl();`);
      });
    }
    await command('Emulation.setTouchEmulationEnabled',{enabled:false});
    await command('Emulation.setFocusEmulationEnabled',{enabled:false});
  }
  if(!selectedSidebarCases||steamStatusCases.some(name=>selectedSidebarCases.includes(name))){
    await command('Emulation.setFocusEmulationEnabled',{enabled:true});
    await command('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
    for(const [index,height] of [720,800].entries()){
      const name=steamStatusCases[index];
      if(selectedSidebarCases&&!selectedSidebarCases.includes(name))continue;
      await command('Emulation.setDeviceMetricsOverride',{width:1280,height,deviceScaleFactor:1,mobile:false});
      await test(name,`
        const button=$('#steam-runtime-state'),root='G:/Fixture/SteamStatus';
        const client={pid:4242,birth:'134409656485319927',powerGeneration:'1',powerSequence:'0',powerSerial:'0'};
        const status=running=>({steamRunning:running,steamPath:running?'G:/Fixture/Steam.exe':'',
          steamClient:running?client:null,requiresClose:running,restartBigPicture:false});
        const closed={closed:true,steamRunning:false,steamPath:'G:/Fixture/Steam.exe'};
        const requests=command=>fixtureCalls.filter(call=>call.command===command);
        const act=(key,feedback=true)=>{lastDirectionalActionAt=0;return routeWorkspaceAction(key,feedback);};
        const receipt=(begins,commits,label)=>{
          const rows=requests('librarySteamCardCommitFeedback').map(row=>row.arguments);
          check(rows.length===begins+commits&&rows.filter(row=>row.committed).length===commits,label+' '+JSON.stringify(rows));
          if(commits)check(rows[0].committed===false&&rows[0].sequence===rows[1].sequence,label+' owner mismatch');
        };
        if(editorOpen())closeEdit();
        steamAddNotices.length=0;if(activeWorkspaceModal()===$('#steam-add-notice-modal'))closeSteamAddNotice();
        steamRuntimeWatchClosed=true;cancelSteamRuntimeWatchTimer();
        if(steamRuntimeRequest)await steamRuntimeRequest;
        fixtureSnapshot.dataRoot=root;applyLibrarySnapshot(structuredClone(fixtureSnapshot));librarySidebarPage('library');
        await frames();fixtureEmit({kind:'event',event:'library-interaction-feedback'});
        const stage=(running=false,reply=closed)=>{
          window.fixtureHoldSteamStatus=true;window.fixtureReleaseSteamStatus=null;
          window.fixtureHoldSteamStatusClose=true;window.fixtureReleaseSteamStatusClose=null;
          fixtureFailures={};window.fixtureSteamStatusClose=reply;
          applySteamRuntimeState(status(running));fixtureCalls.length=0;focusWorkspaceElement(button);
        };
        const begin=(command,expected=1)=>{
          check(act('accept')===0&&requests(command).length===1,'A did not claim exactly one '+command+' without a generic cue');
          receipt(expected,0,'pending '+command);
        };
        const read=async(reply=status(false),valid=true,ok=true)=>{
          await waitFor(()=>fixtureReleaseSteamStatus);fixtureReleaseSteamStatus(reply,valid,ok);
          await waitFor(()=>!steamRuntimeRequest);await frames();
        };
        const close=async()=>{
          await waitFor(()=>fixtureReleaseSteamStatusClose);fixtureReleaseSteamStatusClose();
          await waitFor(()=>busy.classList.contains('hidden')&&requests('steamCommitPreflight').length===1);
        };
        stage();
        // The adjacent heading action is a real navigation origin, not a direct focus of the tested control.
        focusWorkspaceElement($('#back-entry-button'));
        check(act('navigate-left')===1&&document.activeElement===button,'Heading left did not reach the Steam status button');
        begin('steamCommitPreflight');button.click();act('accept');
        check(requests('steamCommitPreflight').length===1,'Repeated input started a second read');
        await read();receipt(1,1,'confirmed new read, same status');fixtureReleaseSteamStatus(status(true));await frames();receipt(1,1,'duplicate read');
        stage();begin('steamCommitPreflight');await read(status(true));receipt(1,1,'confirmed new running status');
        for(const [reply,valid,ok] of [[{...status(false),steamRunning:'false'},true,true],
          [{...status(false),requiresClose:true},true,true],[status(false),false,true],[status(false),true,false]]){
          stage();begin('steamCommitPreflight');await read(reply,valid,ok);receipt(1,0,'invalid or failed read');
        }
        stage();void refreshSteamRuntimeState(true);begin('steamCommitPreflight',0);await read();receipt(0,0,'piggyback on watcher');
        stage();begin('steamCommitPreflight');window.dispatchEvent(new Event('blur'));window.dispatchEvent(new Event('focus'));
        await read();receipt(1,0,'focus round trip');
        stage();begin('steamCommitPreflight');librarySidebarPage('sources');librarySidebarPage('library');
        await read();receipt(1,0,'page round trip');
        stage();begin('steamCommitPreflight');const original=structuredClone(snapshot);
        applyLibrarySnapshot({...original,dataRoot:'G:/Fixture/OtherStatusRoot'});applyLibrarySnapshot(original);
        await read();receipt(1,0,'root round trip');
        stage();begin('steamCommitPreflight');const covering=askConfirm('Fixture cover','Pending Steam read');await frames();
        closeConfirm(false);await covering;await read();receipt(1,0,'modal round trip');
        stage();button.click();await read();receipt(0,0,'mouse/program click');
        stage();button.setAttribute('data-key-feedback-silent','');begin('steamCommitPreflight',0);await read();
        button.removeAttribute('data-key-feedback-silent');receipt(0,0,'explicitly silent');

        stage(true);begin('closeSteam');
        check(activeWorkspaceModal()===busy&&JSON.stringify(requests('closeSteam')[0].arguments.steamClient)===JSON.stringify(client),'Close changed its target instance');
        check(!requests('steamCommitPreflight').length,'Progress must not send a reread before exit');
        await close();receipt(1,1,'confirmed exit before existing reread');
        await read();receipt(1,1,'following reread is silent');
        for(const invalid of [{closed:false,steamRunning:false},{closed:true,steamRunning:true},{closed:1,steamRunning:false},{steamRunning:false}]){
          stage(true,invalid);begin('closeSteam');await close();receipt(1,0,'not an exit receipt');
          await read();receipt(1,0,'later absence cannot confirm this close');
        }
        stage(true);fixtureFailures.closeSteam='fixture rejected changed Steam instance';begin('closeSteam');
        await waitFor(()=>busy.classList.contains('hidden')&&requests('steamCommitPreflight').length===1);
        await read();receipt(1,0,'native rejected changed Steam client');
        stage(true);begin('closeSteam');act('back');check(requests('cancelTask').length===1,'B did not cancel original close');
        await close();await read();receipt(1,0,'cancel then late close');
        stage(true);begin('closeSteam');window.dispatchEvent(new Event('blur'));window.dispatchEvent(new Event('focus'));
        await close();await read();receipt(1,0,'close focus round trip');
        stage(true);applySteamRuntimeState({...status(true),steamClient:null});button.click();
        check(!requests('closeSteam').length,'Invalid live identity closed Steam');receipt(0,0,'disabled close');
        window.stageSteamStatusTouch=running=>{stage(running);const r=button.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2};};
        window.finishSteamStatusTouch=async running=>{
          check(requests(running?'closeSteam':'steamCommitPreflight').length===1,'Touch did not issue exactly one action');
          receipt(1,0,'touch pending');if(running)await close();await read();receipt(1,1,'one touch confirmation');
        };
      `,async()=>{
        for(const running of [false,true]){
          const point=await evaluate('stageSteamStatusTouch('+running+')');
          await command('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
          await command('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
          await evaluate('finishSteamStatusTouch('+running+')');
        }
        await evaluate('delete window.stageSteamStatusTouch;delete window.finishSteamStatusTouch;delete window.fixtureHoldSteamStatus;delete window.fixtureReleaseSteamStatus;delete window.fixtureHoldSteamStatusClose;delete window.fixtureReleaseSteamStatusClose;delete window.fixtureSteamStatusClose;steamRuntimeWatchClosed=false;');
      });
    }
    await command('Emulation.setTouchEmulationEnabled',{enabled:false});
  }
  if(!selectedSidebarCases||identityCandidateCases.some(name=>selectedSidebarCases.includes(name))){
    await command('Emulation.setFocusEmulationEnabled',{enabled:true});
    await command('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
    for(const [index,height] of [720,800].entries()){
      const name=identityCandidateCases[index];
      if(selectedSidebarCases&&!selectedSidebarCases.includes(name))continue;
      await command('Emulation.setDeviceMetricsOverride',{width:1280,height,deviceScaleFactor:1,mobile:false});
      await test(name,`
        const search=$('#edit-search-game'),modal=$('#identity-search-modal'),list=$('#identity-search-list');
        const button=()=>list.querySelector(':scope > button');
        const candidate={name:'Verified candidate',steamAppId:400,provider:'steam'};
        const requests=command=>fixtureCalls.filter(call=>call.command===command);
        const act=(key,feedback=true)=>{lastDirectionalActionAt=0;return routeWorkspaceAction(key,feedback);};
        const state=()=>({name:draftName(),id:draftSteamId(),override:structuredClone(editDraft.game.override),cleared:steamIdClearPending});
        const noWrites=()=>check(!fixtureCalls.some(call=>/^(saveEditor|identifyOne|commit|clearManualSteamId)$/.test(call.command)),'Candidate committed settings or Steam');
        const stage=async(game=fixtureGame)=>{
          if(editorOpen())closeEdit();
          openEdit(structuredClone(game));await frames();fixtureCalls.length=0;
        };
        const focusCandidate=async name=>{
          const select=$('#identity-search-select'),trigger=workspaceDropdownTriggerForSelect(select);
          const wanted=[...select.options].findIndex(option=>option.textContent.startsWith(name+' · '));
          check(wanted>=0&&document.activeElement===trigger,'Wanted candidate is absent or the selector lost focus');
          if(select.selectedIndex!==wanted){
            check(act('accept')===5,'Candidate dropdown did not open');await frames();
            const state=workspaceDropdownForSelect(select);
            for(let steps=0;state.highlight!==wanted&&steps<select.options.length;steps++)
              check(act(state.highlight<wanted?'navigate-down':'navigate-up')===1,'Candidate highlight did not move');
            check(act('accept')===0&&select.selectedIndex===wanted,'Choosing a row did not set only the pending candidate');
          }
          check(document.activeElement===trigger&&act('navigate-down')===1&&document.activeElement===button(),'Direction did not reach candidate confirmation');
          return button();
        };
        const open=async(candidates=[candidate],extra={})=>{
          window.fixtureSearchIdentityReply={pending:false,candidates,...extra};focusWorkspaceElement(search);
          check(act('accept')===3,'A did not open identity search');
          await waitFor(()=>activeWorkspaceModal()===modal&&button());await frames();
          return focusCandidate(candidates[0].name);
        };
        const selected=(name,id)=>check(draftName()===name&&draftSteamId()===id&&activeWorkspaceModal()===$('#edit-modal')&&
          document.activeElement===search,'Wrong draft, layer, or return focus '+JSON.stringify({state:state(),
            modal:activeWorkspaceModal()?.id,focus:document.activeElement?.id,expected:{name,id}}));
        fixtureSnapshot.dataRoot='G:/Fixture/IdentityFeedback';
        applyLibrarySnapshot(structuredClone(fixtureSnapshot));fixtureEmit({kind:'event',event:'library-interaction-feedback'});
        await stage();await open();
        check(act('accept')===5,'Changed candidate did not emit one controller confirmation');
        selected(candidate.name,'400');check(requests('librarySelectionFeedback').length===0,'A also requested touch feedback');noWrites();
        await open();check(act('accept')===0,'Already explicit candidate repeated its confirmation');selected(candidate.name,'400');

        await stage();const displayed=state();const same={name:displayed.name,steamAppId:displayed.id,provider:'steam'};
        // The visible values start equal, but explicitly choosing them still creates a manual draft override.
        if(same.steamAppId){
          await open([same]);check(act('accept')===5&&editDraft.game.override.name===displayed.name&&
            editDraft.game.override.steamId===Number(displayed.id),'Implicit defaults were confused with an explicit draft');
        }
        await stage();await open([{name:'IGDB name only',igdbId:301}]);
        check(act('accept')===5&&draftName()==='IGDB name only'&&draftSteamId()==='620'&&
          !editDraft.game.override.igdbId&&!editDraft.game.override.steamId&&!steamIdClearPending,'IGDB candidate changed Steam identity');noWrites();
        const nativeGame=structuredClone(fixtureGame);
        nativeGame.steamNative=true;nativeGame.steam.nativeSteamAppId=620;
        await stage(nativeGame);await open();check(act('accept')===5,'Native Steam name change lost its feedback');
        selected(candidate.name,'620');check(!editDraft.game.override.steamId&&editDraft.steamIdEdits===0,'Native Steam manifest identity was overwritten');noWrites();

        await stage();const invalid=await open([{name:'Invalid Steam candidate',steamAppId:2147483648}]);
        const before=JSON.stringify(state());check(act('accept')===0&&JSON.stringify(state())===before&&activeWorkspaceModal()===modal,'Invalid AppID changed draft');
        invalid.disabled=true;invalid.click();check(JSON.stringify(state())===before,'Disabled result changed draft');
        await cancelIdentitySearch();
        await stage();const covered=await open();const cover=askConfirm('Fixture cover','No acceptance underneath');await frames();
        covered.focus();check(act('accept')===0&&activeWorkspaceModal()===$('#confirm-modal'),'A escaped top modal');
        covered.click();check(draftName()!==candidate.name,'Covered click changed draft');closeConfirm(false);await cover;
        covered.setAttribute('data-key-feedback-silent','');focusWorkspaceElement(covered);
        check(act('accept')===0,'Explicitly silent candidate produced feedback');selected(candidate.name,'400');noWrites();

        await stage();const replaced=await open([candidate],{pending:true,jobId:'fixture-cached',generation:1});
        fixtureEmit({kind:'event',event:'identity-search-complete',jobId:'fixture-cached',generation:1,
          executable:selectedActionGame.primaryExecutable,query:identitySearchOwner.query,candidates:[{name:'New candidate',steamAppId:500}]});
        await waitFor(()=>button()&&button()!==replaced);await frames();replaced.click();
        check(draftName()!==candidate.name&&activeWorkspaceModal()===modal,'Retired cached control changed draft');
        await focusCandidate('New candidate');check(act('accept')===5,'Replacement result did not own the confirmation');selected('New candidate','500');
        await stage();const retired=await open();const original=structuredClone(snapshot);
        focusWorkspaceElement(workspaceDropdownTriggerForSelect($('#identity-search-select')));
        check(act('accept')===5&&openWorkspaceDropdownState,'Expected an open dropdown before root retirement');
        applyLibrarySnapshot({...original,dataRoot:'G:/Fixture/RetiredIdentityRoot'});applyLibrarySnapshot(original);
        retired.click();check(draftName()!==candidate.name&&activeWorkspaceModal()!==modal&&!openWorkspaceDropdownState,'Root round trip revived a result or left its dropdown open');noWrites();
        await stage();const stale=await open();await cancelIdentitySearch();const current=await open();
        stale.click();check(draftName()!==candidate.name&&document.activeElement===current,'Reopening search revived an old button');
        check(act('accept',false)===true,'Non-feedback semantic input was not consumed');selected(candidate.name,'400');noWrites();
        await stage();const mouse=await open();mouse.click();selected(candidate.name,'400');
        check(requests('librarySelectionFeedback').length===0,'Programmatic click emitted touch confirmation');noWrites();
        window.stageIdentityCandidateTouch=async()=>{await stage();const touch=await open();const r=touch.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2};};
        window.finishIdentityCandidateTouch=()=>{selected(candidate.name,'400');check(requests('librarySelectionFeedback').length===1,'Trusted touch did not give exactly one confirmation');noWrites();};
      `,async()=>{
        const point=await evaluate('stageIdentityCandidateTouch()');
        await command('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
        await command('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
        await evaluate('finishIdentityCandidateTouch();delete window.stageIdentityCandidateTouch;delete window.finishIdentityCandidateTouch;delete window.fixtureSearchIdentityReply;closeEdit();');
      });
    }
    await command('Emulation.setTouchEmulationEnabled',{enabled:false});
  }
  if(!selectedSidebarCases||inlineIdentityCases.some(name=>selectedSidebarCases.includes(name))){
    await command('Emulation.setFocusEmulationEnabled',{enabled:true});
    await command('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
    for(const name of inlineIdentityCases){
      if(selectedSidebarCases&&!selectedSidebarCases.includes(name))continue;
      await command('Emulation.setDeviceMetricsOverride',{width:1280,height:Number(name.split('-').at(-1)),deviceScaleFactor:1,mobile:false});
      await test(name,`
        const select=$('#identity-name-candidates'),nameInput=$('#identity-name'),idInput=$('#identity-steam-id'),clear=$('#identity-steam-id-clear');
        fixtureEmit({kind:'event',event:'library-interaction-feedback'});
        const game=structuredClone(fixtureGame),exe=normalizedUiPath(game.primaryExecutable),previousCandidates=snapshot.identityCandidates;
        game.primaryProductName='Portal';game.steam={appId:620,suggestedName:'Portal'};
        const act=key=>{lastDirectionalActionAt=0;const e=new CustomEvent('workspace-action',{detail:key});e.ymccFeedback=0;window.dispatchEvent(e);return e.ymccFeedback;};
        const confirmations=()=>fixtureCalls.filter(call=>call.command==='librarySelectionFeedback').length;
        const choice=()=>workspaceDropdownForSelect(select).menu.querySelector('[data-option-index="1"]');
        const trigger=()=>workspaceDropdownTriggerForSelect(select);
        const stage=async(appId='',target=game)=>{
          if(editorOpen())closeEdit();
          snapshot.identityCandidates={[exe]:{candidates:appId?[{name:'Portal',steamAppId:appId}]:[]}};
          openEdit(structuredClone(target));await frames();fixtureCalls.length=0;
        };
        const open=()=>{focusWorkspaceElement(trigger());check(act('accept')===5&&choice(),'Candidate menu was not opened');return choice();};
        const choose=()=>{open();check(act('navigate-down')===1&&document.activeElement===choice(),'Direction did not move to the candidate');return act('accept');};
        const noWrites=()=>check(!fixtureCalls.some(call=>/^(saveEditor|saveManualName|clearManualSteamId|identifyOne|commit)$/.test(call.command)),'A draft action committed settings');
        const point=async element=>{
          element.scrollIntoView({block:'nearest'});await frames();
          const r=element.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,hit=document.elementFromPoint(x,y);
          check(hit&&element.contains(hit),'Touch target is covered by '+(hit?.id||hit?.className||'viewport edge'));
          return {x,y};
        };
        await stage(400);
        focusWorkspaceElement(nameInput);
        check(act('navigate-right')===1&&document.activeElement===trigger(),'Name candidate is not directionally reachable');
        const nameResult=choose(),manualName=editDraft.game.override.name,manualId=editDraft.game.override.steamId;
        focusWorkspaceElement(idInput);
        check(act('navigate-right')===1&&document.activeElement===clear,'Clear is not directionally reachable');
        const clearResult=act('accept'),cleared=editDraft.game.override.idCleared===true;
        check(nameResult===5&&manualName==='Portal'&&manualId===400&&clearResult===5&&cleared,
          'Draft actions: name feedback='+nameResult+', name='+manualName+', ID='+manualId+', clear feedback='+clearResult+', cleared='+cleared);
        check(act('accept')===0&&confirmations()===0,'Repeat clear or handoff generated a duplicate confirmation');noWrites();
        check(choose()===5&&draftSteamId()==='400'&&!steamIdClearPending&&!editDraft.game.override.idCleared,'Selecting a valid link did not replace the pending clear');
        check(choose()===0&&confirmations()===0,'Already explicit candidate generated another confirmation');
        await stage(2147483648);check(choose()===0&&draftSteamId()==='620'&&!editDraft.game.override.name,'Invalid AppID changed the draft');
        const native=structuredClone(game);native.steamNative=true;native.steam.nativeSteamAppId=620;
        const media=structuredClone(game);media.mediaOnly=true;media.gameMedia={appId:620};
        for(const fixed of [native,media]){
          await stage(400,fixed);check(choose()===5&&draftSteamId()==='620'&&!editDraft.game.override.steamId,'Candidate overwrote a fixed ID');
          check(clear.disabled,'Clear was enabled for a fixed ID');
        }
        await stage(400);const stale=open();renderIdentityNameCandidates(editDraft.game);stale.click();
        check(!editDraft.game.override.name&&workspaceDropdownForSelect(select).open,'Detached option wrote draft or closed current menu');
        const covered=choice(),cover=askConfirm('Fixture cover','Stop underlay actions');await frames();
        covered.click();clear.click();check(!editDraft.game.override.name&&draftSteamId()==='620','Covered edit changed the draft');
        closeConfirm(false);await cover;closeWorkspaceDropdown(false);
        const originalRoot=snapshot.dataRoot;snapshot.dataRoot='G:/Fixture/OtherInlineIdentityRoot';
        check(choose()===0&&!editDraft.game.override.name,'Candidate wrote into another library root');
        focusWorkspaceElement(clear);check(act('accept')===0&&draftSteamId()==='620','Clear applied to another library root');
        snapshot.dataRoot=originalRoot;
        open().click();check(editDraft.game.override.steamId===400&&confirmations()===0,'Programmatic selection either failed or sounded');
        clear.click();check(draftSteamId()===''&&confirmations()===0,'Programmatic clear either failed or sounded');noWrites();
        window.stageInlineIdentityTouch=async()=>{await stage(400);return point(open());};
        window.finishInlineNameTouch=()=>{check(editDraft.game.override.steamId===400&&confirmations()===1,'Touch candidate did not give exactly one feedback, ID='+draftSteamId()+', cues='+confirmations());noWrites();return point(clear);};
        window.finishInlineClearTouch=again=>{check(draftSteamId()===''&&editDraft.game.override.idCleared&&confirmations()===2,'Touch clear did not give exactly one feedback');noWrites();if(again)return point(clear);snapshot.identityCandidates=previousCandidates;};
      `,async()=>{
        for(const expression of ['stageInlineIdentityTouch()','finishInlineNameTouch()','finishInlineClearTouch(true)']){
          const point=await evaluate(expression);
          await command('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
          await command('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
        }
        await evaluate('finishInlineClearTouch(false);delete window.stageInlineIdentityTouch;delete window.finishInlineNameTouch;delete window.finishInlineClearTouch;closeEdit();');
      });
    }
    await command('Emulation.setTouchEmulationEnabled',{enabled:false});
  }
  if(!selectedSidebarCases||libraryPickerCases.some(name=>selectedSidebarCases.includes(name))){
    await command('Emulation.setFocusEmulationEnabled',{enabled:true});
    await command('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
    for(const name of libraryPickerCases){
      if(selectedSidebarCases&&!selectedSidebarCases.includes(name))continue;
      const height=Number(name.split('-').at(-1)), sources=name.includes('-sources-');
      await command('Emulation.setDeviceMetricsOverride',{width:1280,height,deviceScaleFactor:1,mobile:false});
      await test(name,`
        if(editorOpen())closeEdit();
        steamAddNotices.length=0;if(activeWorkspaceModal()===$('#steam-add-notice-modal'))closeSteamAddNotice();
        const action=key=>{lastDirectionalActionAt=0;controllerBackLastAt=0;const e=new CustomEvent('workspace-action',{detail:key});e.ymccFeedback=0;window.dispatchEvent(e);return e.ymccFeedback;};
        const count=command=>fixtureCalls.filter(call=>call.command===command).length;
        const [page,id,pick,save,path]=${sources} ? ['sources','pick-root-button','pickDirectory','addRoot','G:/Fixture/Selected']
          : ['manual','pick-game-button','pickExecutable','addGame','G:/Fixture/Games/Chosen/game.exe'];
        {
          const button=$('#'+id),other=page==='sources'?'manual':'sources';
          const stage=async(reply={cancelled:false,path})=>{
            fixtureSnapshot.dataRoot='G:/Fixture/Picker';fixtureSnapshot.config.roots=['G:/Fixture/Games'];
            applyLibrarySnapshot(structuredClone(fixtureSnapshot));librarySidebarPage(page);await frames();
            fixtureEmit({kind:'event',event:'library-interaction-feedback'});
            fixtureCalls.length=0;fixtureFailures={};window.fixturePickerReply=reply;window.fixtureHoldPicker=true;window.fixtureReleasePicker=null;
            window.fixtureHoldPickerWrite=false;window.fixtureReleasePickerWrite=null;window.fixtureMutePicker=false;
            window.fixtureManualGameChange=null;window.fixtureScanRootReply=null;
          };
          const open=()=>{
            check(document.activeElement===button,'Wrong picker entry focus');
            check(action('accept')===0&&count(pick)===1,'A did not open one picker silently');
          };
          const release=async()=>{await waitFor(()=>window.fixtureReleasePicker);fixtureReleasePicker();await waitFor(()=>!libraryPathPickerOwner);await frames();};
          await stage();open();librarySidebarPage(other);librarySidebarPage(page);await release();
          check(count(save)===0,'Stale '+pick+' reply wrote config after leaving and returning');
          await stage();open();
          const cover=askConfirm('Fixture cover','Retire pending picker');await frames();
          closeConfirm(false);check(await cover===false,'Picker accepted the cover');await release();
          check(count(save)===0,'Covered '+pick+' reply wrote config');
          await stage({cancelled:true});open();await release();check(count(save)===0,'Cancelled picker wrote config');
          await stage({cancelled:false,path:{invalid:true}});open();await release();check(count(save)===0,'Invalid path wrote config');
          await stage();open();applyLibrarySnapshot({...structuredClone(fixtureSnapshot),dataRoot:'G:/Fixture/Other'});
          await release();check(count(save)===0,'Picker from a different data root wrote config');
          await stage();open();applyLibrarySnapshot({...structuredClone(fixtureSnapshot),readOnly:true});
          await release();check(count(save)===0,'Read-only root admitted the picker write');
          await stage();open();action('accept');check(count(pick)===1,'Repeated A opened a second picker');
          window.dispatchEvent(new Event('blur'));window.dispatchEvent(new Event('focus'));
          await release();check(count(save)===1,'An owned picker focus round trip lost a valid selection');
          check(fixtureCalls.find(call=>call.command===save).arguments.path===path,'A different path was submitted');
          const cue='libraryPathWriteFeedback',scan=page==='sources'?'rescanChangedRoots':'rescanManualGame';
          check(count(scan)===1&&count(cue)===1&&fixtureCalls.findIndex(call=>call.command===cue)<fixtureCalls.findIndex(call=>call.command===scan),'Exactly one write confirmation must precede refresh');
          await stage();if(page==='sources')fixtureSnapshot.config.roots.push(path);else window.fixtureManualGameChange={changed:false};
          open();await release();check(count(save)===1&&!count(cue)&&!count(scan),'Duplicate write emitted a cue or scan');
          await stage();open();fixtureFailures[save]='fixture write denied';await release();check(!count(cue)&&!count(scan),'Failed write emitted a cue or scan');
          await stage();open();if(page==='sources')window.fixtureScanRootReply={dataRoot:'G:/Fixture/Wrong'};
          else window.fixtureManualGameChange={dataRoot:'G:/Fixture/Wrong'};
          await release();check(!count(cue)&&!count(scan),'Foreign write receipt emitted a cue or scan');
          if(page==='manual'){
            await stage();window.fixtureManualGameChange={executable:'G:/Fixture/Games/Chosen/Other.exe'};
            open();await release();check(count(save)===1&&!count(cue)&&!count(scan),'Another executable confirmed the selected game');
          }
          await stage();window.fixtureHoldPickerWrite=true;open();fixtureReleasePicker();
          await waitFor(()=>fixtureReleasePickerWrite);await cancelActiveTask();fixtureReleasePickerWrite();
          await waitFor(()=>!libraryPathPickerOwner);check(count(save)===1&&!count(cue)&&!count(scan),'Cancelled in-flight write confirmed or started a refresh');
          await stage();window.fixtureHoldPickerWrite=true;open();fixtureReleasePicker();
          await waitFor(()=>fixtureReleasePickerWrite);window.dispatchEvent(new Event('blur'));fixtureReleasePickerWrite();
          await waitFor(()=>!libraryPathPickerOwner);check(count(save)===1&&count(scan)===1&&!count(cue),'Focus loss revived a write confirmation or cancelled the business');
          await stage();window.fixtureMutePicker=true;open();await release();check(count(save)===1&&!count(cue),'Denied audio grant changed the write or produced sound');
          await stage();button.click();await release();check(count(save)===1&&!count(cue),'Program click borrowed sound authority');
          await stage();open();fixtureFailures[scan]='fixture scan failed';await release();
          check(count(cue)===1&&toastNotice.textContent.includes('重扫未完成'),'Scan failure hid a durable write or replayed confirmation');
          await stage();window.libraryPickerTouchPoint=()=>{const r=button.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2};};
          window.finishLibraryPickerTouch=async()=>{check(count(pick)===1,'Trusted touch did not open the picker');await release();check(count(cue)===1,'Trusted touch did not confirm the write once');};
        }
      `,async()=>{
        const point=await evaluate('libraryPickerTouchPoint()');
        await command('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
        await command('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
        await evaluate('finishLibraryPickerTouch()');
        await evaluate('delete window.fixturePickerReply;delete window.fixtureHoldPicker;delete window.fixtureReleasePicker;delete window.fixtureHoldPickerWrite;delete window.fixtureReleasePickerWrite;delete window.fixtureMutePicker;delete window.fixtureManualGameChange;delete window.libraryPickerTouchPoint;delete window.finishLibraryPickerTouch;');
      });
    }
    await command('Emulation.setTouchEmulationEnabled',{enabled:false});
    await command('Emulation.setFocusEmulationEnabled',{enabled:false});
  }
  if(!selectedSidebarCases||steamArtworkCases.some(name=>selectedSidebarCases.includes(name))){
    await command('Emulation.setFocusEmulationEnabled',{enabled:true});
    await command('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
    for(const [index,height] of [720,800].entries()){
      const name=steamArtworkCases[index];
      if(selectedSidebarCases&&!selectedSidebarCases.includes(name))continue;
      await command('Emulation.setDeviceMetricsOverride',{width:1280,height,deviceScaleFactor:1,mobile:false});
      await test(name,`
        const act=(key,permit=true)=>{lastDirectionalActionAt=0;const e=new CustomEvent('workspace-action',{detail:key});if(permit)e.ymccFeedback=0;window.dispatchEvent(e);return e.ymccFeedback;};
        const calls=command=>fixtureCalls.filter(call=>call.command===command);
        const receipts=()=>calls('librarySteamCardCommitFeedback').map(call=>call.arguments);
        const expect=(begin,end)=>check(receipts().filter(row=>!row.committed).length===begin&&receipts().filter(row=>row.committed).length===end,'Wrong artwork receipts '+JSON.stringify(receipts()));
        const cleanup=()=>{steamAddNotices.length=0;if(activeWorkspaceModal()===$('#steam-add-notice-modal'))closeSteamAddNotice();};
        const stage=async(single=false,patch={},running=false)=>{
          cleanup();if(editorOpen())closeEdit();
          Object.assign(fixtureSnapshot,{dataRoot:'G:/Fixture/Repair',library:{games:[fixtureGame]},manualOverrides:{items:{}},
            steamPlan:{items:[{...fixtureGame,status:'already-in-steam'}],summary:{}},steamPlanReadPending:false,steamPlanCacheOnly:false,
            steamAccounts:{accounts:[],steamStatus:'ready'},steamArtworkWriteConfirmed:true,steamArtworkFilesRepaired:1,
            steamArtworkPartial:false,steamArtworkCoverageIncomplete:false,steamArtworkViewStale:false,steamAccountWriteWarning:'',...patch});
          fixtureFailures={};window.fixtureHoldArtworkRepair=true;window.fixtureReleaseArtworkRepair=null;
          window.fixtureRemovalPreflight={steamRunning:running,steamPath:'G:/Fixture/steam.exe',
            ...(running?{steamClient:{pid:65,birth:'66',powerGeneration:'67',powerSequence:'68',powerSerial:'69'}}:{})};
          applyLibrarySnapshot(structuredClone({...fixtureSnapshot,dataRoot:'G:/Fixture/Repair'}));librarySidebarPage('library');
          activeTab='in-steam';selectedSteamDirectories=new Set([keyFor(fixtureGame)]);renderLibrary();
          if(single){openEdit(mergedGames()[0]);focusWorkspaceElement($('#artwork-long-preview'));}
          else focusWorkspaceElement($('#page-invert-selection'));
          await frames();fixtureEmit({kind:'event',event:'library-interaction-feedback'});fixtureCalls.length=0;
          const target=$(single?'#edit-repair-steam-artwork':'#update-steam-artwork-button');
          check(act('navigate-down')===1&&document.activeElement===target,'Direction did not reach repair: '+document.activeElement.id);
          return target;
        };
        const start=(permit=true)=>check(act('accept',permit)===(permit?0:undefined),'Repair played a generic accept');
        const waiting=async()=>{
          await waitFor(()=>fixtureReleaseArtworkRepair||!steamArtworkRequestInFlight);
          check(fixtureReleaseArtworkRepair&&calls('refreshSteamArtwork').length===1,'Wrong repair submission: '+JSON.stringify({calls:fixtureCalls,modal:activeWorkspaceModal()?.id,
            message:$('#steam-add-notice-message').textContent,canRepair:canRepairEditorSteamArtwork(),focus:document.activeElement.id,
            allowed:libraryRenderAllowed(),dropdown:!!workspaceDropdownCurrent(openWorkspaceDropdownState),busyHidden:busy.classList.contains('hidden'),
            input:workspaceInputTarget(document.activeElement),draftMatches:editDraft?.game===selectedActionGame}));
          return calls('refreshSteamArtwork')[0].arguments;
        };
        const finish=async reply=>{fixtureReleaseArtworkRepair(reply);await waitFor(()=>!steamArtworkRequestInFlight&&!busyOwner);await frames();};
        const originalButton=await stage(true);start();let args=await waiting();expect(1,0);
        check(args.expectedPrimaryExecutable===fixtureGame.primaryExecutable,'Single card lost primary binding');
        originalButton.click();await finish();expect(1,1);
        check(calls('refreshSteamArtwork').length===1&&receipts()[0].sequence===receipts()[1].sequence,'Duplicate write or result used a different input');
        await stage(false,{steamArtworkViewStale:true});start();args=await waiting();expect(1,0);
        check(args.expectedArtworkPrimaries.length===1&&normalizedUiPath(args.expectedArtworkPrimaries[0].primaryExecutable)===normalizedUiPath(fixtureGame.primaryExecutable),'Batch lost selected primary');
        await finish();expect(1,1);
        await stage();start();await waiting();
        await finish({dataRoot:fixtureSnapshot.dataRoot,steamWriteViewUnavailable:true,steamPlanError:'fixture refresh revoked',
          steamArtworkWriteConfirmed:true,steamArtworkFilesRepaired:1,steamArtworkViewStale:true,steamArtworkPartial:false,
          steamArtworkCoverageIncomplete:false,steamAccountWriteWarning:'游戏库列表刷新未确认，请刷新列表核对，勿重复修复。'});
        expect(1,1);
        check(snapshot.steamPlanReadPending===true&&snapshot.library.games.length===1,'Minimal write receipt replaced the cached library or allowed stale plan use');
        check($('#steam-add-notice-title').textContent==='Steam 素材已写入'&&$('#steam-add-notice-message').textContent.includes('勿重复修复'),
          'Confirmed write with a revoked refresh was presented as an incomplete write');
        cleanup();await frames();
        check(calls('refreshSteamArtwork').length===1&&!calls('commit').length&&!calls('closeSteam').length,'Acknowledging stale view replayed a write');
        await stage();start();await waiting();
        await finish({dataRoot:fixtureSnapshot.dataRoot,steamWriteViewUnavailable:true,steamPlanError:'fixture refresh revoked',
          steamArtworkWriteConfirmed:false,steamArtworkFilesRepaired:2,steamArtworkViewStale:true,steamArtworkPartial:true,
          steamArtworkCoverageIncomplete:false,steamAccountWriteWarning:'已确认的账户回执仍有效，请刷新核对，勿重复修复。'});
        expect(1,0);
        check(snapshot.steamPlanReadPending===true&&snapshot.library.games.length===1,'Partial repair discarded the cached library');
        const partialMessage=$('#steam-add-notice-message').textContent;
        check(partialMessage.includes('已写入并校验 2 个素材文件，部分账户未完成')&&partialMessage.includes('勿重复修复'),
          'Partial repair lost confirmed file count or overstated completion');
        cleanup();await frames();
        check(calls('refreshSteamArtwork').length===1&&!calls('commit').length&&!calls('closeSteam').length,'Acknowledging partial repair replayed a write');
        for(const patch of [{steamArtworkFilesRepaired:0},{steamArtworkWriteConfirmed:false},{steamArtworkPartial:true},
                            {steamArtworkCoverageIncomplete:true},{dataRoot:'G:/Fixture/Wrong'}]){
          await stage(false,patch);start();await waiting();await finish();expect(1,0);
        }
        await stage();start(false);await waiting();await finish();expect(0,0);
        for(const revoke of [()=>window.dispatchEvent(new Event('blur')),()=>cancelActiveTask()]){
          await stage();start();await waiting();await revoke();await finish();expect(1,0);
        }
        const steamExit=async()=>{await stage(false,{},true);start();await waitFor(()=>activeWorkspaceModal()?.id==='confirm-modal');expect(1,0);};
        await steamExit();act('back');await frames();expect(1,0);check(!calls('refreshSteamArtwork').length,'Cancelled consent submitted');
        await steamExit();check(act('navigate-down')===1,'Consent actions unreachable');
        if(document.activeElement===$('#confirm-cancel'))check(act('navigate-right')===1,'Consent confirm unreachable');
        check(document.activeElement===$('#confirm-confirm'),'Wrong consent focus');start();args=await waiting();expect(2,0);
        check(args.forceCloseSteam&&args.steamClient.pid===65,'Steam instance not bound');await finish();expect(2,1);
        check(receipts()[1].sequence===receipts()[2].sequence,'Result borrowed first consent');

        window.stageSteamArtworkTouch=async()=>{const target=await stage();const r=target.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2};};
        window.finishSteamArtworkTouch=async()=>{
          await waiting();await finish();expect(1,1);cleanup();
          window.fixtureHoldArtworkRepair=false;window.fixtureRemovalPreflight=null;
          for(const key of ['steamArtworkWriteConfirmed','steamArtworkFilesRepaired','steamArtworkPartial','steamArtworkCoverageIncomplete','steamArtworkViewStale','steamAccountWriteWarning'])delete fixtureSnapshot[key];
        };
      `,async()=>{
        const point=await evaluate('stageSteamArtworkTouch()');
        await command('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
        await command('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
        await evaluate('finishSteamArtworkTouch()');
      });
    }
    await command('Emulation.setTouchEmulationEnabled',{enabled:false});
    await command('Emulation.setFocusEmulationEnabled',{enabled:false});
  }
  if(!selectedSidebarCases||steamRemovalCases.some(name=>selectedSidebarCases.includes(name))){
    await command('Emulation.setFocusEmulationEnabled',{enabled:true});
    await command('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
    for(const [index,height] of [720,800].entries()){
      const name=steamRemovalCases[index];
      if(selectedSidebarCases&&!selectedSidebarCases.includes(name))continue;
      await command('Emulation.setDeviceMetricsOverride',{width:1280,height,deviceScaleFactor:1,mobile:false});
      await test(name,`
        const act=(key,permit=true)=>{lastDirectionalActionAt=0;controllerBackLastAt=0;const e=new CustomEvent('workspace-action',{detail:key});if(permit)e.ymccFeedback=0;window.dispatchEvent(e);return e.ymccFeedback;};
        const calls=command=>fixtureCalls.filter(x=>x.command===command);
        const receipts=()=>calls('libraryGameRemovalFeedback').map(x=>x.arguments);
        const expect=(starts,results)=>check(receipts().filter(x=>!x.committed).length===starts&&receipts().filter(x=>x.committed).length===results,'Wrong Steam removal receipts '+JSON.stringify(receipts()));
        const move=(key,target)=>{
          const before=document.activeElement.id,result=act('navigate-'+key);
          check(result===1&&document.activeElement===target,'Direction '+key+' from '+before+' reached '+document.activeElement.id+' instead of '+target.id+' (cue '+result+')');
        };
        const stage=async(single=false,running=false)=>{
          steamAddNotices.length=0;
          if(activeWorkspaceModal()===$('#steam-add-notice-modal'))closeSteamAddNotice();
          if(editorOpen())closeEdit();
          if(activeWorkspaceModal()===$('#steam-delete-modal'))closeSteamDelete();
          fixtureSnapshot.dataRoot='G:/Fixture/SteamRemove';fixtureSnapshot.config.manualGameDirectories=[fixtureGame.gameDirectory];
          fixtureSnapshot.library.games=[fixtureGame];fixtureSnapshot.steamPlan={items:[{...fixtureGame,status:'already-in-steam'}],summary:{}};
          fixtureSnapshot.steamPlanReadPending=false;fixtureSnapshot.steamRemovalViewStale=false;fixtureSnapshot.steamPlanCacheOnly=false;
          fixtureSnapshot.steamAccounts={accounts:[],steamStatus:'ready'};
          fixtureFailures={};window.fixtureHoldRemoval=true;window.fixtureReleaseRemoval=null;
          window.fixtureRemovalPreflight={steamRunning:running,steamPath:'G:/Fixture/steam.exe',
            ...(running?{steamClient:{pid:65,birth:'66',powerGeneration:'67',powerSequence:'68',powerSerial:'69'}}:{})};
          applyLibrarySnapshot(structuredClone(fixtureSnapshot));librarySidebarPage('library');
          activeTab='in-steam';selectedSteamDirectories=new Set([keyFor(fixtureGame)]);renderLibrary();
          if(single){openEdit(mergedGames()[0]);focusWorkspaceElement(workspaceDropdownTriggerForSelect($('#edit-bucket-select')));}
          else focusWorkspaceElement($('#page-invert-selection'));
          await frames();fixtureEmit({kind:'event',event:'library-interaction-feedback'});fixtureCalls.length=0;
          const target=$(single?'#edit-remove-from-steam':'#delete-button');
          if(!single)move('down',$('#update-steam-artwork-button'));
          const from=document.activeElement.getBoundingClientRect(),to=target.getBoundingClientRect();
          move(!single&&Math.min(from.bottom,to.bottom)>Math.max(from.top,to.top)?'right':'down',target);
          act('accept');await waitFor(()=>activeWorkspaceModal()?.id===(single?'confirm-modal':'steam-delete-modal'));
          check(!calls('deleteFromSteam').length,'Opening consent wrote Steam');
        };
        const choose=(id,permit=true)=>{
          const target=$('#'+id);
          if(document.activeElement!==target){
            if(id==='steam-delete-confirm')move('right',$('#steam-delete-cancel'));
            else check(act('navigate-down')===1,'Did not navigate from the dialog close control');
            if(document.activeElement!==target)move('right',target);
            check(document.activeElement===target,'Direction did not reach '+id+': '+document.activeElement.id);
          }
          check(act('accept',permit)===(permit?0:undefined),'Consent played a generic cue');
        };
        const waiting=async()=>{await waitFor(()=>fixtureReleaseRemoval);check(calls('deleteFromSteam').length===1&&!calls('removeGame').length,'Wrong Steam-only submission');return calls('deleteFromSteam')[0].arguments;};
        const publish=(patch={})=>fixtureEmit({kind:'event',event:'library-game-removal-committed',sequence:calls('deleteFromSteam')[0]?.arguments.feedbackSequence,dataRoot:fixtureSnapshot.dataRoot,...patch});
        const finish=async reply=>{fixtureReleaseRemoval(reply);await waitFor(()=>!busyOwner);await frames();};
        await stage(true);choose('confirm-confirm');let args=await waiting();
        check(args.expectedPrimaryExecutable===fixtureGame.primaryExecutable,'Wrong single card binding');expect(1,0);
        publish({dataRoot:'G:/Fixture/Wrong'});expect(1,0);publish();publish();expect(1,1);await finish();expect(1,1);

        await stage();choose('steam-delete-confirm');args=await waiting();check(args.expectedDeletePrimaries.length===1,'Wrong batch identity');expect(1,0);
        publish();expect(1,1);await finish();
        await stage();choose('steam-delete-confirm');await waiting();publish();
        await finish({dataRoot:fixtureSnapshot.dataRoot,steamWriteViewUnavailable:true,steamRemovalViewStale:true,steamRemovalPartial:false,
          steamPlanError:'fixture refresh revoked',steamAccountWriteWarning:'游戏库状态尚未确认更新，请重新打开或刷新游戏库核对。'});
        expect(1,1);
        check(snapshot.steamPlanReadPending===true&&snapshot.library.games.length===1,'Minimal delete receipt replaced the local library or trusted stale membership');
        check($('#steam-add-notice-title').textContent==='移出 Steam：请核对'&&$('#steam-add-notice-message').textContent.includes('Steam 删卡回执已确认，本地记录保留。'),
          'Committed delete with a revoked refresh lost the confirmation or implied local removal');
        closeSteamAddNotice();await frames();
        check(calls('deleteFromSteam').length===1&&!calls('removeGame').length&&!calls('closeSteam').length,'Acknowledging stale delete view replayed a write');
        await stage(false,true);choose('steam-delete-confirm');await waitFor(()=>activeWorkspaceModal()?.id==='confirm-modal');
        expect(1,0);choose('confirm-confirm');args=await waiting();expect(2,0);
        check(args.forceCloseSteam&&args.feedbackSequence===receipts()[1].sequence,'Second consent did not replace first grant');
        publish({sequence:receipts()[0].sequence});expect(2,0);publish();await finish();expect(2,1);

        await stage(false,true);choose('steam-delete-confirm');await waitFor(()=>activeWorkspaceModal()?.id==='confirm-modal');
        act('back');await frames();check(!calls('deleteFromSteam').length,'Cancelled exit submitted delete');expect(1,0);
        await stage();choose('steam-delete-confirm',false);args=await waiting();check(!('feedbackSequence' in args),'Unqualified input borrowed authorization');publish();await finish();expect(0,0);
        for(const revoke of [()=>window.dispatchEvent(new Event('blur')),()=>cancelActiveTask()]){
          await stage(true);choose('confirm-confirm');await waiting();await revoke();publish();await finish();expect(1,0);
        }
        await stage();choose('steam-delete-confirm');await waiting();await finish();expect(1,0);

        window.stageSteamRemovalTouch=async()=>{await stage();const r=$('#steam-delete-confirm').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2};};
        window.finishSteamRemovalTouch=async()=>{
          await waiting();publish();await finish();expect(1,1);
          window.fixtureHoldRemoval=false;window.fixtureRemovalPreflight=null;
          steamAddNotices.length=0;
          if(activeWorkspaceModal()===$('#steam-add-notice-modal'))closeSteamAddNotice();
        };
      `,async()=>{
        const point=await evaluate('stageSteamRemovalTouch()');
        await command('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
        await command('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
        await evaluate('finishSteamRemovalTouch()');
      });
    }
    await command('Emulation.setTouchEmulationEnabled',{enabled:false});
    await command('Emulation.setFocusEmulationEnabled',{enabled:false});
  }
  if(!selectedSidebarCases||gameRemovalCases.some(name=>selectedSidebarCases.includes(name))){
    await command('Emulation.setFocusEmulationEnabled',{enabled:true});
    await command('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
    for(const [index,height] of [720,800].entries()){
      const name=gameRemovalCases[index];
      if(selectedSidebarCases&&!selectedSidebarCases.includes(name))continue;
      await command('Emulation.setDeviceMetricsOverride',{width:1280,height,deviceScaleFactor:1,mobile:false});
      await test(name,`
        const action=(key,permit=true)=>{lastDirectionalActionAt=0;controllerBackLastAt=0;const e=new CustomEvent('workspace-action',{detail:key});if(permit)e.ymccFeedback=0;window.dispatchEvent(e);return e.ymccFeedback;};
        const call=command=>fixtureCalls.filter(x=>x.command===command);
        const sounds=()=>call('libraryGameRemovalFeedback').map(x=>x.arguments);
        const counts=(begin,end)=>check(sounds().filter(x=>!x.committed).length===begin&&sounds().filter(x=>x.committed).length===end,'Wrong feedback receipts '+JSON.stringify(sounds()));
        const stage=async(editor=false,running=null)=>{
          if(editorOpen())closeEdit();
          if(activeWorkspaceModal()===$('#steam-delete-modal'))closeSteamDelete();
          fixtureSnapshot.dataRoot='G:/Fixture/Remove';fixtureSnapshot.config.manualGameDirectories=[fixtureGame.gameDirectory];
          fixtureSnapshot.library.games=[fixtureGame];
          fixtureSnapshot.steamPlan={items:[{...fixtureGame,status:running===null?'waiting-steam-verification':'already-in-steam'}],summary:{}};
          fixtureSnapshot.steamPlanReadPending=false;fixtureSnapshot.steamRemovalViewStale=false;fixtureSnapshot.steamPlanCacheOnly=false;
          fixtureSnapshot.steamAccounts={accounts:[],steamStatus:'ready'};
          fixtureFailures={};window.fixtureHoldRemoval=true;window.fixtureReleaseRemoval=null;window.fixtureRemovalRefreshError=false;
          window.fixtureRemovalPreflight=running===null?null:{steamRunning:running,steamPath:'G:/Fixture/steam.exe',
            ...(running?{steamClient:{pid:55,birth:'56',powerGeneration:'57',powerSequence:'58',powerSerial:'59'}}:{})};
          applyLibrarySnapshot(structuredClone(fixtureSnapshot));librarySidebarPage(editor?'library':'manual');
          if(editor){openEdit(mergedGames()[0]);focusWorkspaceElement($('#edit-remove-game'));}
          await frames();fixtureEmit({kind:'event',event:'library-interaction-feedback'});fixtureCalls.length=0;
          if(!editor){
            check(document.activeElement===$('#pick-game-button'),'Manual entry focus lost');
            check(action('navigate-up')===1&&document.activeElement===$('#manual-game-list button'),'Direction did not reach manual delete');
          }
          check(action('accept')===3&&activeWorkspaceModal()?.id==='confirm-modal','A did not open one confirm modal');
        };
        const choose=(id='confirm-confirm',permit=true)=>{focusWorkspaceElement($('#'+id));check(action('accept',permit)===(permit?0:undefined),'Confirmation played a generic cue');};
        const emit=(patch={})=>fixtureEmit({kind:'event',event:'library-game-removal-committed',sequence:call('removeGame')[0]?.arguments.feedbackSequence,dataRoot:fixtureSnapshot.dataRoot,...patch});
        const finish=async()=>{fixtureReleaseRemoval();await waitFor(()=>!busyOwner);await frames();};
        const inFlight=async()=>{await waitFor(()=>fixtureReleaseRemoval);check(call('removeGame').length===1,'Wrong removal request count');};
        await stage();choose();await inFlight();counts(1,0);
        emit({dataRoot:'G:/Fixture/Wrong'});emit({sequence:-1});counts(1,0);
        emit();emit();counts(1,1);check(busyOwner&&sounds()[0].sequence===sounds()[1].sequence,'Result waited for refresh or used wrong input');
        fixtureRemovalRefreshError=true;await finish();counts(1,1);

        await stage(true);choose();await inFlight();check(call('removeGame')[0].arguments.fromLibraryCard===true,'Editor used the wrong removal source');
        emit();await finish();counts(1,1);
        for(const revoke of [()=>window.dispatchEvent(new Event('blur')),()=>{librarySidebarPage('sources');librarySidebarPage('manual');},()=>cancelActiveTask()]){
          await stage();choose();await inFlight();await revoke();emit();await finish();counts(1,0);
        }
        await stage();choose('confirm-confirm',false);await inFlight();check(!('feedbackSequence' in call('removeGame')[0].arguments),'Unqualified input borrowed an audio grant');
        emit();await finish();counts(0,0);
        await stage();action('back');await frames();check(!call('removeGame').length,'B deleted a record');counts(0,0);

        await stage(false,false);choose('confirm-alternative');await inFlight();
        check(call('removeGame')[0].arguments.removeSteamShortcut===true,'Missing combined deletion');emit();await finish();counts(1,1);
        await stage(false,false);choose('confirm-alternative');await inFlight();
        fixtureRemovalRefreshError='Steam 快捷方式已确认移除；睡眠状态变化取消了本地库记录删除。无需再次从 Steam 移除。';
        await finish();counts(1,0);
        check(snapshot.library.games.length===1&&snapshot.steamPlanReadPending===true,'Steam-only completion discarded the local card or left the old membership actionable');
        check($('#steam-add-notice-message').textContent===fixtureRemovalRefreshError,'Combined deletion lost the committed Steam stage or the local cancellation');
        closeSteamAddNotice();await frames();
        check(call('removeGame').length===1&&!call('deleteFromSteam').length&&!call('closeSteam').length,'Acknowledging partial removal replayed a write');
        await stage(false,true);choose('confirm-alternative');await waitFor(()=>$('#confirm-title').textContent==='关闭 Steam 并删除');
        const first=sounds()[0].sequence;choose();await inFlight();
        check(call('removeGame')[0].arguments.forceCloseSteam===true&&sounds()[1].sequence!==first,'Exit dialog reused first authorization');
        emit({sequence:first});counts(2,0);emit();await finish();counts(2,1);

        window.stageRemovalTouch=async()=>{await stage();const r=$('#confirm-confirm').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2};};
        window.finishRemovalTouch=async()=>{await inFlight();emit();await finish();counts(1,1);window.fixtureHoldRemoval=false;window.fixtureRemovalPreflight=null;};
      `,async()=>{
        const point=await evaluate('stageRemovalTouch()');
        await command('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
        await command('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
        await evaluate('finishRemovalTouch()');
      });
    }
    await command('Emulation.setTouchEmulationEnabled',{enabled:false});
    await command('Emulation.setFocusEmulationEnabled',{enabled:false});
  }
  if(!selectedSidebarCases||scanRootCases.some(name=>selectedSidebarCases.includes(name))){
    await command('Emulation.setFocusEmulationEnabled',{enabled:true});
    await command('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
    await evaluate(`
      window.scanRootTarget='G:/Fixture/Games';
      window.scanRootCalls=command=>fixtureCalls.filter(call=>call.command===command);
      window.scanRootCues=()=>scanRootCalls('libraryScanRootRemovalFeedback').map(call=>call.arguments);
      window.scanRootAction=action=>{lastDirectionalActionAt=0;controllerBackLastAt=0;const e=new CustomEvent('workspace-action',{detail:action});e.ymccFeedback=0;window.dispatchEvent(e);return e.ymccFeedback;};
      window.stageScanRoot=async()=>{
        if(editorOpen())closeEdit();
        fixtureSnapshot.dataRoot='G:/Fixture/Data';fixtureSnapshot.config.roots=[scanRootTarget];fixtureSnapshot.config.scanRootsExplicitlyCleared=false;
        window.fixtureHoldScanRoot=null;window.fixtureReleaseScanRoot=null;window.fixtureScanRootReply=null;fixtureFailures={};
        applyLibrarySnapshot(structuredClone(fixtureSnapshot));librarySidebarPage('sources');await frames();
        fixtureEmit({kind:'event',event:'library-interaction-feedback'});fixtureCalls.length=0;
      };
      window.openScanRootConfirm=()=>{
        const button=$('#root-list button'),pick=$('#pick-root-button'),scan=$('#scan-library-button');
        check(document.activeElement===pick,'Wrong source-page entry focus: '+document.activeElement.id);
        const pickRect=pick.getBoundingClientRect(),scanRect=scan.getBoundingClientRect();
        const sameRow=Math.min(pickRect.bottom,scanRect.bottom)-Math.max(pickRect.top,scanRect.top)>0;
        const towardScan=sameRow?(scanRect.left<pickRect.left?'navigate-left':'navigate-right'):'navigate-up';
        const result=scanRootAction(towardScan);
        check(result===1&&document.activeElement===scan,'Direction '+towardScan+' did not reach scan: '+document.activeElement.id+' result='+result);
        check(scanRootAction('navigate-up')===1&&document.activeElement===button,'Direction did not reach remove button: '+document.activeElement.outerHTML);
        check(scanRootAction('accept')===3&&activeWorkspaceModal()?.id==='confirm-modal','A did not open the removal modal once');
        check(document.activeElement===$('#confirm-close'),'Dialog did not default to its close control');
        check(scanRootAction('navigate-down')===1,'Direction did not reach the dialog actions');
        if(document.activeElement===$('#confirm-cancel'))check(scanRootAction('navigate-right')===1,'Direction did not leave cancel');
        check(document.activeElement===$('#confirm-confirm'),'Direction did not reach confirmation: '+document.activeElement.id);
      };
      window.finishScanRoot=async()=>{await waitFor(()=>busy.classList.contains('hidden'));await frames();};
      window.expectRootCues=(starts,completions)=>{
        const cues=scanRootCues();
        check(cues.filter(cue=>!cue.committed).length===starts&&cues.filter(cue=>cue.committed).length===completions,
          'Wrong root receipt count: '+JSON.stringify(cues));
        if(completions)check(cues[0].sequence===cues[1].sequence,'Confirmed a different input');
      };
    `);
    for(const [index,height] of [720,800].entries()){
      const name=scanRootCases[index];
      if(selectedSidebarCases&&!selectedSidebarCases.includes(name))continue;
      await command('Emulation.setDeviceMetricsOverride',{width:1280,height,deviceScaleFactor:1,mobile:false});
      await test(name,`
        await stageScanRoot();openScanRootConfirm();window.fixtureHoldScanRoot='rescanChangedRoots';
        check(scanRootAction('accept')===0,'A played a generic confirmation');
        await waitFor(()=>fixtureReleaseScanRoot);expectRootCues(1,1);
        check(scanRootCalls('removeRoot').length===1&&scanRootCalls('rescanChangedRoots').length===1&&snapshot.config.roots.length===0,'Did not apply the root before the scan');
        fixtureReleaseScanRoot();await finishScanRoot();expectRootCues(1,1);
        check(document.activeElement===$('#pick-root-button'),'Focus did not return to the sources page after removing the focused row');

        await stageScanRoot();openScanRootConfirm();check(scanRootAction('back')===4,'Cancel did not close the modal');
        await frames();expectRootCues(0,0);check(!scanRootCalls('removeRoot').length,'Cancel wrote config');

        await stageScanRoot();openScanRootConfirm();fixtureSnapshot.config.roots=[];fixtureSnapshot.config.scanRootsExplicitlyCleared=true;
        scanRootAction('accept');await waitFor(()=>scanRootCalls('removeRoot').length===1);await finishScanRoot();
        expectRootCues(1,0);check(!scanRootCalls('rescanChangedRoots').length&&snapshot.config.roots.length===0,'Already-absent target started a scan or retained old view');

        await stageScanRoot();openScanRootConfirm();fixtureScanRootReply={dataRoot:'G:/Fixture/Other'};
        scanRootAction('accept');await waitFor(()=>scanRootCalls('removeRoot').length===1);await finishScanRoot();
        expectRootCues(1,0);check(!scanRootCalls('rescanChangedRoots').length&&snapshot.config.roots.length===1,'Foreign root applied');

        await stageScanRoot();openScanRootConfirm();fixtureFailures.removeRoot='fixture config write refused';
        scanRootAction('accept');await waitFor(()=>scanRootCalls('removeRoot').length===1);await finishScanRoot();
        expectRootCues(1,0);check(!scanRootCalls('rescanChangedRoots').length&&snapshot.config.roots.length===1,'Failed config write applied');

        for(const revoke of [()=>{window.dispatchEvent(new Event('blur'));},()=>{librarySidebarPage('manual');librarySidebarPage('sources');},()=>{void cancelActiveTask();}]){
          await stageScanRoot();openScanRootConfirm();window.fixtureHoldScanRoot='removeRoot';scanRootAction('accept');
          await waitFor(()=>fixtureReleaseScanRoot);revoke();fixtureReleaseScanRoot();await finishScanRoot();expectRootCues(1,0);
        }

        await stageScanRoot();openScanRootConfirm();fixtureFailures.rescanChangedRoots='fixture scan failed';
        scanRootAction('accept');await waitFor(()=>scanRootCalls('rescanChangedRoots').length===1);await finishScanRoot();expectRootCues(1,1);
        check(snapshot.config.roots.length===0&&toastNotice.textContent.includes('扫描目录已移除')&&toastNotice.textContent.includes('重扫未完成'),'Failed rescan hid the durable root edit');
      `,async()=>{
        await evaluate(`stageScanRoot().then(()=>openScanRootConfirm())`);
        const point=await evaluate(`(()=>{const r=$('#confirm-confirm').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2};})()`);
        await command('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
        await command('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
        await evaluate(`(async()=>{await waitFor(()=>scanRootCalls('rescanChangedRoots').length===1);await finishScanRoot();expectRootCues(1,1);})()`);
      });
    }
    await command('Emulation.setTouchEmulationEnabled',{enabled:false});
    await command('Emulation.setFocusEmulationEnabled',{enabled:false});
  }
  for(const [width,height] of [[1280,720],[1280,800],[1920,1080]]){
    await command('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    await evaluate('prepareSidebarLayout()');
    const image=await command('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
    fs.writeFileSync(path.join(root,'sidebar-grid-'+width+'x'+height+'.png'),Buffer.from(image.data,'base64'));
  }
  if(!selectedSidebarCases||selectedSidebarCases.includes('running-Steam-shows-popup-and-B-returns-to-editor')) {
    await command('Emulation.setDeviceMetricsOverride',{width:1280,height:720,deviceScaleFactor:1,mobile:false});
    await evaluate(`resetCommitFixture().then(()=>{fixtureFailures.commit='请先关闭 Steam，再点击卡片中的加入 Steam 重试。';return joinEditedGameToSteam();}).then(()=>frames())`);
    const image=await command('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
    fs.writeFileSync(path.join(root,'steam-add-notice-1280x720.png'),Buffer.from(image.data,'base64'));
    await evaluate('closeSteamAddNotice()');
  }


  if(!selectedSidebarCases||selectedSidebarCases.includes('cards-prefer-readable-names-over-executable-placeholders')){
    try{
      await test('cards-prefer-readable-names-over-executable-placeholders', `
        await resetCommitFixture();closeEdit();
        window.fixtureNameRestore={snapshot,fixtureSnapshot,activeTab};window.fixtureNameRows=[];
        const slash=String.fromCharCode(92),labels=['Game.exe','START.BAT','helper.dll','library.bin','launch.cmd','setup123','unins000','launcher7','start3','game42','Portal','Game Dev Tycoon','manual Game.exe'];
        const games=labels.map((name,index)=>{const directory=['G:','Fixture','Naming',String(index)].join(slash);return {...structuredClone(fixtureGame),gameDirectory:directory,directoryName:'Readable title '+index,primaryExecutable:directory+slash+'Game.exe',primaryProductName:'',primaryFileDescription:'',status:'ready',contentType:'game'};});
        const identities={},overrides={};games.forEach((game,index)=>{identities[normalizedUiPath(game.primaryExecutable)]={executable:game.primaryExecutable,formalName:labels[index]};});
        overrides[normalizedUiPath(games[12].primaryExecutable)]={name:'Game.exe'};
        fixtureSnapshot={...fixtureSnapshot,config:{...fixtureSnapshot.config,manualBuckets:{}},library:{games},steamPlan:{items:games.map((game,index)=>({...game,status:'already-in-steam',formalName:labels[index]})),summary:{}},manualOverrides:{items:overrides},resolvedIdentities:identities};
        snapshot=normalizeWorkspaceSnapshot(structuredClone(fixtureSnapshot),snapshot);activeTab='in-steam';librarySidebarState().query='';renderLibrary();await frames();
        const cards=libraryCards();check(cards.length===labels.length,'Naming fixture lost authoritative installation cards');
        for(let index=0;index<games.length;index++){
          const card=cards.find(item=>item.dataset.directory===normalizedUiPath(games[index].gameDirectory));
          const expected=index<10?games[index].directoryName:index===12?'Game.exe':labels[index];
          const actual=card?.querySelector('.game-card-name')?.textContent;
          const accessible=card?.getAttribute('aria-label')?.startsWith(expected+'，')===true;
          fixtureNameRows.push({variant:labels[index],expected,actual,accessible,passed:actual===expected&&accessible});
        }
        check(fixtureNameRows.every(row=>row.passed),'Executable placeholder title hid readable card name');
        window.fixtureBindingRows=[];
        for(const kind of ['conflicting-cache','metadata-only-cache','same-id-cache','manual-title','native-conflicting-cache']){
          const game={...structuredClone(fixtureGame),gameDirectory:'G:/Fixture/Binding/'+kind,primaryExecutable:'G:/Fixture/Binding/'+kind+'/game.exe',directoryName:'Bound directory',primaryProductName:'Bound identity',status:'ready'};
          const row={...game,status:'already-in-steam',steamStoreAppId:1000,storefrontAppId:1000,appId:1000,identityStatus:'verified',steamVerificationStatus:'steam-verified',formalName:'Bound identity'};
          const key=normalizedUiPath(game.primaryExecutable),identities={},overrides={};
          identities[key]={steamAppId:kind==='same-id-cache'?1000:2000,appId:kind==='same-id-cache'?1000:2000,formalName:kind==='same-id-cache'?'Same identity refreshed title':'Foreign cached title'};
          if(kind==='metadata-only-cache')identities[key]={igdbId:77,formalName:'Auxiliary candidate title'};
          if(kind==='manual-title')overrides[key]={name:'User title'};
          if(kind==='native-conflicting-cache'){game.steamNative=true;game.nativeSteamAppId=1000;row.steamNative=true;row.nativeSteamAppId=1000;}
          fixtureSnapshot={...fixtureSnapshot,library:{games:[game]},steamPlan:{items:[row],summary:{}},manualOverrides:{items:overrides},resolvedIdentities:identities,gameMedia:{entries:{}}};
          const before=JSON.stringify(identities);
          applyLibrarySnapshot(structuredClone(fixtureSnapshot));activeTab=kind==='native-conflicting-cache'?'native-steam':'in-steam';librarySidebarState().query='';renderLibrary();await frames();
          const merged=mergedGames()[0],card=libraryCards()[0],expected=kind==='same-id-cache'?'Same identity refreshed title':kind==='manual-title'?'User title':'Bound identity';
          const observed={variant:kind,expected,actual:card?.querySelector('.game-card-name')?.textContent,accessible:card?.getAttribute('aria-label')?.startsWith(expected+'，')===true,appId:confirmedMediaAppId(merged),cacheUnchanged:JSON.stringify(snapshot.resolvedIdentities)===before,cards:libraryCards().length};
          observed.passed=observed.actual===expected&&observed.accessible&&observed.appId==='1000'&&observed.cacheUnchanged&&observed.cards===1;fixtureBindingRows.push(observed);
        }
        check(fixtureBindingRows.every(row=>row.passed),'Browser card mixed protected Steam identity/cache: '+JSON.stringify(fixtureBindingRows));
      `);
    }finally{
      const observed=await evaluate('window.fixtureNameRows||[]');
      fs.writeFileSync(path.join(root,'card-name-observed.json'),JSON.stringify({rows:observed,bindingRows:await evaluate('window.fixtureBindingRows||[]')},null,2),{flag:'wx'});
      const screenshot=await command('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
      fs.writeFileSync(path.join(root,'card-name-fallback-1920x1080.png'),Buffer.from(screenshot.data,'base64'),{flag:'wx'});
      await evaluate(`if(window.fixtureNameRestore){snapshot=fixtureNameRestore.snapshot;fixtureSnapshot=fixtureNameRestore.fixtureSnapshot;activeTab=fixtureNameRestore.activeTab;renderLibrary();delete window.fixtureNameRestore;}`);
    }
  }

  if(!selectedSidebarCases||selectedSidebarCases.some(name=>name.startsWith('steam-membership-'))){
  await evaluate(`
    window.membershipFocused=true;window.membershipHidden=false;
    Object.defineProperty(document,'hasFocus',{configurable:true,value:()=>membershipFocused});
    Object.defineProperty(document,'hidden',{configurable:true,get:()=>membershipHidden});
    window.membershipWait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
    window.resetMembershipReturn=async()=>{
      fixtureHoldPlan=false;fixturePlanReleases=[];delete fixtureFailures.plan;
      if(silentRefreshInFlight)await silentRefreshInFlight;
      if(editorOpen())closeEdit();if(refreshAfterScrapeTimer)clearTimeout(refreshAfterScrapeTimer);refreshAfterScrapeTimer=0;
      silentRefreshPending=false;silentRefreshAdvisory=false;silentRefreshPreserveWaiting=false;silentRefreshRetryAt=0;silentRenderPending=false;silentRefreshClosed=false;
      if(typeof silentRefreshSteamPlan!=='undefined')silentRefreshSteamPlan=false;
      membershipFocused=true;membershipHidden=false;steamRuntimeWatchClosed=false;steamRuntimeWatchForeground=true;steamRuntimeWatchOpened=true;steamRuntimeLastCheck=Date.now();
      fixtureSnapshot.dataRoot='G:/Fixture/MembershipLibrary';fixtureSnapshot.library.games=[structuredClone(fixtureGame)];
      fixtureSnapshot.steamPlan={items:[{...structuredClone(fixtureGame),status:'ready-to-add'}],summary:{readyToAdd:1,alreadyInSteam:0}};
      applyLibrarySnapshot(structuredClone(fixtureSnapshot));await frames();
      fixtureSnapshot.steamPlan={items:[{...structuredClone(fixtureGame),status:'already-in-steam',shortAppId:'123'}],summary:{readyToAdd:0,alreadyInSteam:1}};
      membershipFocused=false;window.dispatchEvent(new Event('blur'));fixtureCalls.length=0;
    };
    window.returnMembershipForeground=()=>{membershipFocused=true;membershipHidden=false;window.dispatchEvent(new Event('focus'));};
    window.membershipPlanCalls=()=>fixtureCalls.filter(call=>call.command==='plan');
  `);
  await test('steam-membership-return-refreshes-once', `
    await resetMembershipReturn();returnMembershipForeground();for(let i=0;i<100;i++)window.dispatchEvent(new Event('focus'));
    await membershipWait(450);check(membershipPlanCalls().length===1,'return to library did not request exactly one membership plan');
    check(category(mergedGames()[0])==='in-steam','fresh membership did not update card category');
    await membershipWait(3300);check(membershipPlanCalls().length===1,'runtime interval repeated the membership plan');
    membershipFocused=false;window.dispatchEvent(new Event('blur'));await membershipWait(300);check(!steamRuntimeWatchTimer&&!refreshAfterScrapeTimer,'hidden owner retained refresh timer');`);
  await test('steam-membership-hidden-return-waits-for-foreground', `
    await resetMembershipReturn();membershipHidden=true;membershipFocused=false;for(let i=0;i<100;i++){window.dispatchEvent(new Event('focus'));document.dispatchEvent(new Event('visibilitychange'));}
    await membershipWait(350);check(membershipPlanCalls().length===0,'hidden page queried Steam membership');
    membershipFocused=true;membershipHidden=false;document.dispatchEvent(new Event('visibilitychange'));await membershipWait(400);
    check(membershipPlanCalls().length===1&&category(mergedGames()[0])==='in-steam','visible return did not consume pending membership');`);
  await test('steam-membership-slow-return-coalesces-followup', `
    await resetMembershipReturn();fixtureHoldPlan=true;returnMembershipForeground();await membershipWait(350);
    check(membershipPlanCalls().length===1&&fixturePlanReleases.length===1,'slow membership read was not held');
    for(let i=0;i<50;i++){membershipFocused=false;window.dispatchEvent(new Event('blur'));returnMembershipForeground();}
    await membershipWait(300);check(membershipPlanCalls().length===1,'focus storm dispatched overlapping membership reads');
    fixtureHoldPlan=false;fixturePlanReleases.splice(0).forEach(fn=>fn());await membershipWait(600);
    check(membershipPlanCalls().length===2&&!silentRefreshInFlight,'coalesced return did not finish one followup');`);
  await test('steam-membership-old-root-return-is-discarded', `
    await resetMembershipReturn();fixtureHoldPlan=true;returnMembershipForeground();await membershipWait(350);check(fixturePlanReleases.length===1,'old-root membership was not held');
    const newer=structuredClone(snapshot);newer.dataRoot='G:/Fixture/NewMembershipLibrary';newer.library.games[0].directoryName='New root retained';applyLibrarySnapshot(newer);
    fixtureHoldPlan=false;fixturePlanReleases.splice(0).forEach(fn=>fn());await membershipWait(350);
    check(snapshot.dataRoot==='G:/Fixture/NewMembershipLibrary'&&snapshot.library.games[0].directoryName==='New root retained','old membership reply replaced new root');`);
  await test('steam-membership-unconfirmed-return-keeps-draft-and-retry', `
    for(const mode of ['native-error','cancelled','bridge-rejection']){
      await resetMembershipReturn();
      membershipFocused=true;applyLibrarySnapshot(structuredClone(fixtureSnapshot));openEdit(mergedGames()[0]);await frames();
      const draft=editDraft,remove=$('#edit-remove-from-steam'),membership=$('#edit-steam-membership');
      check(isVisuallyPresent(remove),mode+': confirmed control not reachable');
      membershipFocused=false;window.dispatchEvent(new Event('blur'));
      if(mode==='bridge-rejection')fixtureFailures.plan='owned bridge rejection';
      else fixtureSnapshot.steamPlanError=mode==='cancelled'?'':'owned native read failure';
      returnMembershipForeground();await membershipWait(400);
      check(membershipPlanCalls().length===1&&silentRefreshPending&&silentRefreshRetryAt-performance.now()>19000,mode+': missed the existing retry window');
      check(membership.textContent==='未确认'&&!isVisuallyPresent(remove)&&editDraft===draft,mode+': old action stayed enabled or the draft was lost');
      membershipFocused=false;window.dispatchEvent(new Event('blur'));await membershipWait(300);
      check(!refreshAfterScrapeTimer&&membershipPlanCalls().length===1,mode+': retried in the background');
      delete fixtureSnapshot.steamPlanError;
    }`);
  await test('steam-membership-failed-return-keeps-original-retry', `
    await resetMembershipReturn();fixtureFailures.plan='owned membership read failed';returnMembershipForeground();await membershipWait(400);
    check(membershipPlanCalls().length===1&&silentRefreshPending,'failed return did not retain pending membership');
    check(silentRefreshRetryAt-performance.now()>19000,'membership error shortened original retry window');
    delete fixtureFailures.plan;window.membershipRetryObservedAt=performance.now();`);
  if(!selectedSidebarCases||selectedSidebarCases.includes('steam-membership-failed-return-recovers-on-original-retry'))await sleep(20500);
  await test('steam-membership-failed-return-recovers-on-original-retry', `
    await membershipWait(400);check(performance.now()-membershipRetryObservedAt>=20000,'original retry window was not observed');
    check(membershipPlanCalls().length===2&&category(mergedGames()[0])==='in-steam','original retry did not recover membership');
    membershipFocused=false;window.dispatchEvent(new Event('blur'));await membershipWait(300);check(!steamRuntimeWatchTimer&&!refreshAfterScrapeTimer,'recovered read retained background timer');`);
  }
  const uiErrors=await evaluate(`fixtureCalls.filter(call=>call.command==='uiError')`);
  cases.push({name:'complete-shipping-UI-has-no-unhandled-errors',passed:uiErrors.length===0,...(uiErrors.length?{errors:uiErrors}:{})});
  const inputsUnchanged=inputFiles.every(file=>sourceHashes[file]===sha(file));
  cases.push({name:'tested-shipping-sources-unchanged',passed:inputsUnchanged});
  const report={selectedSidebarCases,sourceHashes,inputsUnchanged,viewportContracts:['1280x720','1280x800','1920x1080'],sidebarLayoutObservations:await evaluate('sidebarLayoutObservations'),physicalController:false,allPassed:cases.every(item=>item.passed),caseCount:cases.length,cases,realBrowserUsed:true,
    nativeBridge:'fixture-only',realSteamFilesModified:false,realGamesLaunched:false};
  fs.writeFileSync(path.join(root,'summary.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify(report,null,2));console.log('REPORT='+path.join(root,'summary.json'));
  if(!report.allPassed)process.exitCode=1;
} finally {
  const inventory=spawnSync('G:/YeManCC-Work/Environment/Toolchains/PowerShell/7.4.6/pwsh.exe',['-NoLogo','-NoProfile','-NonInteractive','-Command',`$items=Get-CimInstance Win32_Process;$parents=[System.Collections.Generic.HashSet[int]]::new();[void]$parents.Add(${browser.pid});$children=@();do{$added=$false;foreach($item in $items){if($parents.Contains([int]$item.ParentProcessId)-and -not $parents.Contains([int]$item.ProcessId)){[void]$parents.Add([int]$item.ProcessId);$children+=[pscustomobject]@{pid=[int]$item.ProcessId;parentPid=[int]$item.ParentProcessId;created=$item.CreationDate.ToUniversalTime().ToString('o')};$added=$true}}}while($added);ConvertTo-Json -InputObject @($children) -Compress`],{encoding:'utf8',windowsHide:true,timeout:5000});
  const children=inventory.status===0?JSON.parse(inventory.stdout.trim()||'[]'):null;
  fs.writeFileSync(path.join(root,'browser-descendants-before-close.json'),JSON.stringify({rootPid:browser.pid,inventoryExit:inventory.status,children},null,2),{flag:'wx'});
  if(socket?.readyState===1){try{await command('Browser.close');}catch{}}
  const browserDeadline=Date.now()+5000;while(browser.exitCode===null&&Date.now()<browserDeadline)await sleep(25);
  const live=()=>children===null?[]:children.filter(child=>{try{process.kill(child.pid,0);return true;}catch{return false;}});
  while(children!==null&&live().length&&Date.now()<browserDeadline)await sleep(25);
  const remaining=live();fs.writeFileSync(path.join(root,'browser-descendants-after-close.json'),JSON.stringify({rootExited:browser.exitCode!==null,inventoryConfirmed:children!==null,remaining},null,2),{flag:'wx'});
  if(browser.exitCode===null||children===null||remaining.length)process.exitCode=1;
  socket?.close();for(const item of waiting.values()){clearTimeout(item.timer);item.reject(new Error('Browser test closing'));}
  server.close();browser.kill();await sleep(150);fs.closeSync(log);
}
