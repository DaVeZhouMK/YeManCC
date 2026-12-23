import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Exercise the complete shipping HTML/JS in an isolated Edge profile. All
// native bridge replies are local fixtures; no real Steam/game data is used.
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const build = path.resolve(repo, '../../Build/CustomSteamLibrary');
const root = path.resolve(process.argv[2] || path.join(build, 'controller-input-' + Date.now()));
const requestedCase = process.argv[3];
assert(root.startsWith(build + path.sep) && !fs.existsSync(root), 'Use a fresh isolated Build directory');
fs.mkdirSync(root, { recursive: true });
const ui = process.env.YEMAN_LIBRARY_UI_DIRECTORY ? path.resolve(process.env.YEMAN_LIBRARY_UI_DIRECTORY) : path.join(repo, 'CustomSteamLibrary/workspace-ui');
assert(ui === path.join(repo, 'CustomSteamLibrary/workspace-ui') || ui.startsWith(build + path.sep), 'UI override must be an isolated Build package');
const edge = process.env.YEMAN_BROWSER_EXECUTABLE || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
assert(fs.existsSync(edge), 'Microsoft Edge is required');
const identityCorpusPath = process.env.YMCC_LOCAL_IDENTITY_UI_SNAPSHOT;
const identityCorpus = identityCorpusPath ? JSON.parse(fs.readFileSync(identityCorpusPath, 'utf8').replace(/^\uFEFF/, '')) : null;
if(identityCorpusPath) assert(path.resolve(identityCorpusPath).startsWith(build + path.sep), 'Actual identity snapshot must stay in Build');
const mock = `
  window.fixtureCalls = [];
  window.fixtureGame = { gameDirectory:'G:/Fixture/Games/Portal', directoryName:'Portal',
    primaryExecutable:'G:/Fixture/Games/Portal/Game.exe', primaryProductName:'Portal', status:'ready',
    candidates:[], steam:{appId:620, suggestedName:'Portal', status:'waiting-steam-verification'} };
  window.fixtureGame.gameDirectory = window.fixtureGame.gameDirectory.replaceAll('/',String.fromCharCode(92));
  window.fixtureGame.primaryExecutable = window.fixtureGame.primaryExecutable.replaceAll('/',String.fromCharCode(92));
  window.fixtureSnapshot = {dataRoot:'G:/Fixture/Data',config:{roots:['G:/Fixture/Games'],automaticScrapingEnabled:false},
    library:{games:[window.fixtureGame]},manualOverrides:{items:{}},
    steamPlan:{items:[],summary:{}},steamAccounts:{accounts:[],steamStatus:'installed-no-account'}};
  window.fixtureSteamAccounts={accounts:[{accountId:'1000',steamRoot:'G:/FixtureSteam'}],steamStatus:'ready'};
  const listeners = [];
  const steamPreflightTokens = new Set();
  window.chrome ||= {};
  window.chrome.webview = {
    hostObjects:{sync:{steamPreflightDelivery:{consume:token=>steamPreflightTokens.delete(token)}}},
    addEventListener(type, listener) { if(type==='message')listeners.push(listener); },
    postMessage(request) {
      window.fixtureCalls.push(structuredClone(request));
      if(request.id===0)return;
      let result = structuredClone(window.fixtureSnapshot);
      if(request.command==='removeRoot') {
        window.fixtureSnapshot.config.roots = window.fixtureSnapshot.config.roots.filter(root=>root!==request.arguments.path);
        result = structuredClone(window.fixtureSnapshot);
      }
      if(request.command==='steamAccounts')result=structuredClone(window.fixtureSteamAccounts);
      if(request.command==='steamCommitPreflight')result=structuredClone(window.fixtureSteamPreflight??{steamRunning:false});
      const writeError=request.command==='removeGame'?window.fixtureRemoveGameError:request.command==='deleteFromSteam'?window.fixtureSteamRemovalError:
        request.command==='refreshSteamArtwork'?window.fixtureSteamArtworkError:null;
      if(writeError) {
        const error=writeError;
        setTimeout(()=>listeners.forEach(listener=>listener({data:{kind:'response',id:request.id,ok:false,error}})),0);
        return;
      }
      if(request.command==='deleteFromSteam'&&window.fixtureSteamRemovalSnapshot) {
        window.fixtureSnapshot=structuredClone(window.fixtureSteamRemovalSnapshot);
        result=structuredClone(window.fixtureSnapshot);
      }
      if(request.command==='removeGame'&&window.fixtureRemoveGameResult)result=structuredClone(window.fixtureRemoveGameResult);
      if(request.command==='refreshSteamArtwork'&&window.fixtureSteamArtworkSnapshot) {
        window.fixtureSnapshot=structuredClone(window.fixtureSteamArtworkSnapshot);
        result=structuredClone(window.fixtureSnapshot);
      }
      if(request.command==='searchArtwork')result={candidates:[]};
      if(request.command==='steamState')result={running:false,steamPath:''};
      const reply=()=>{
        const response={kind:'response',id:request.id,ok:true,result};
        if(request.command==='steamCommitPreflight'){
          response.steamPreflightDelivery=String(request.id);
          steamPreflightTokens.add(response.steamPreflightDelivery);
        }
        listeners.forEach(listener=>listener({data:response}));
      };
      if(request.command==='steamCommitPreflight'&&window.fixtureHoldSteamPreflight){
        window.fixtureHoldSteamPreflight=false;
        window.fixtureReleaseSteamPreflight=reply;
      }else if(request.command==='plan'&&window.fixtureHoldNextPlan){
        window.fixtureHoldNextPlan=false;
        window.fixtureReleasePlan=reply;
      }else setTimeout(reply,0);
    }
  };
`;
const server = http.createServer((req, res) => {
  const name = new URL(req.url, 'http://localhost').pathname;
  const file = name === '/' ? 'index.html' : name.slice(1);
  if (!['index.html','app.js','styles.css'].includes(file)) { res.writeHead(404); res.end(); return; }
  let text = fs.readFileSync(path.join(ui, file), 'utf8');
  if (file === 'index.html') text = text.replace('<head>', '<head><script>' + mock + (identityCorpus ? '\nwindow.actualLocalIdentitySnapshot=' + JSON.stringify(identityCorpus).replaceAll('<','\\u003c') + ';' : '') + '</script>');
  res.writeHead(200, {'Content-Type': file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html'});
  res.end(text);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + server.address().port;
const log = fs.openSync(path.join(root, 'browser.log'), 'w');
const browser = spawn(edge, ['--headless=new','--disable-gpu','--no-first-run','--disable-extensions',
  '--disable-background-networking','--disable-background-timer-throttling','--disable-renderer-backgrounding','--remote-debugging-port=0','--remote-debugging-address=127.0.0.1',
  '--window-size=1280,900','--user-data-dir=' + path.join(root,'profile'),'about:blank'],
  {windowsHide:true,stdio:['ignore',log,log]});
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
async function test(name, body) {
  if(requestedCase && name!==requestedCase)return;
  try { await evaluate(`(async()=>{const editorOpen=()=>!document.querySelector('#edit-modal').classList.contains('hidden');${body};return true;})()`);cases.push({name,passed:true}); }
  catch(error){cases.push({name,passed:false,error:error.message});}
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
  await command('Emulation.setFocusEmulationEnabled',{enabled:true});
  await command('Page.navigate',{url:origin});
  for(let i=0;i<120;i++) {
    if(await evaluate(`Boolean(document.querySelector('#library-view:not(.hidden)') && typeof openEdit==='function')`))break;
    await sleep(50);
  }
  await evaluate(`
    window.check=(value,text)=>{if(!value)throw new Error(text);};
    window.frames=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    window.keyboardCalls=()=>fixtureCalls.filter(call=>call.command==='keyboard');
    window.resetEditor=async(native=false)=>{
      if(!document.querySelector('#edit-modal').classList.contains('hidden'))closeEdit();controllerBackLastAt=0;
      const game=structuredClone(fixtureGame);if(native)game.steamNative=true;
      openEdit(game);await frames();fixtureCalls.length=0;
    };
  `);
  for(let i=0;i<160;i++) {
    if(await evaluate(`Boolean(snapshot?.config?.roots?.length && mergedGames().length && pending.size===0)`))break;
    await sleep(50);
  }
  await test('X-opens-editor-without-editable-focus-or-keyboard', `
    activeTab=category(mergedGames()[0]);renderLibrary();const card=libraryCards()[0];check(card,'Missing game card');
    focusLibraryCard(card);fixtureCalls.length=0;routeWorkspaceAction('edit');await frames();
    check(editorOpen(),'X did not open editor');
    check(!isFormInputTarget(document.activeElement),'X focused editable input');
    check($('#identity-name').readOnly && $('#identity-steam-id').readOnly,'X entered text mode');
    check(keyboardCalls().length===0,'X requested software keyboard');`);
  await test('direction-keeps-text-fields-locked-without-keyboard', `
    fixtureCalls.length=0;for(let i=0;i<4;i++){focusWorkspaceElement($('#identity-name'));lastDirectionalActionAt=0;routeWorkspaceAction('navigate-down');}
    check($('#identity-name').readOnly && $('#identity-steam-id').readOnly,'Direction entered text mode');
    check(keyboardCalls().length===0,'Direction requested keyboard');`);
  await test('explicit-keyboard-action-can-request-keyboard', `
    await resetEditor();focusWorkspaceElement($('#identity-name'));check(requestGamepadKeyboard($('#identity-name')),'Explicit keyboard action failed');
    check(keyboardCalls().length===1 && !$('#identity-name').readOnly,'Explicit keyboard action did not target the name');`);
  await test('mouse-doubleclick-uses-the-same-safe-editor-entry', `
    closeEdit();activeTab=category(mergedGames()[0]);renderLibrary();fixtureCalls.length=0;
    const card=libraryCards()[0];card.dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));await frames();
    check(editorOpen() && keyboardCalls().length===0,'Mouse open differed from X');`);
  await test('cancel-last-root-removal-preserves-scan-scope', `
    closeEdit();renderEntry();fixtureCalls.length=0;const button=document.querySelector('.root-row button');
    check(button && !button.disabled,'Last root disabled');button.click();$('#confirm-cancel').click();await frames();
    check(snapshot.config.roots.length===1 && !fixtureCalls.some(c=>c.command==='removeRoot'),'Cancel removed root');`);
  await test('confirmed-last-root-removal-submits-and-renders-empty', `
    renderEntry();const expected=snapshot.config.roots[0];fixtureCalls.length=0;document.querySelector('.root-row button').click();
    $('#confirm-confirm').click();
    for(let i=0;i<50;i++){if(snapshot.config.roots.length===0)break;await new Promise(r=>setTimeout(r,40));}
    check(fixtureCalls.some(c=>c.command==='removeRoot' && normalizedUiPath(c.arguments.path)===normalizedUiPath(expected)),'Missing correct removal request');
    check(snapshot.config.roots.length===0 && document.querySelectorAll('.root-row').length===0,'Last root stayed visible');`);

  await evaluate(`
    window.libraryScrollSurface=()=>document.querySelector("#library-sidebar-scroll")||document.scrollingElement;
    window.libraryScrollTop=()=>libraryScrollSurface().scrollTop;
    window.installLargeLibrary=async()=>{
      if(editorOpen())closeEdit();
      const games=Array.from({length:100},(_,i)=>({
        ...structuredClone(fixtureGame),gameDirectory:'G:/Fixture/Games/Game '+String(i).padStart(3,'0'),
        primaryExecutable:'G:/Fixture/Games/Game '+String(i).padStart(3,'0')+'/Game.exe',
        directoryName:'Game '+String(i).padStart(3,'0'),primaryProductName:'Game '+String(i).padStart(3,'0')
      }));
      fixtureSnapshot={config:{roots:[],automaticScrapingEnabled:false},library:{games},manualOverrides:{items:{}},
        steamPlan:{items:games.map(game=>({...game,status:'waiting-steam-verification'})),summary:{}},steamAccounts:{accounts:[],steamStatus:'installed-no-account'}};
      snapshot=normalizeWorkspaceSnapshot(structuredClone(fixtureSnapshot));activeTab='not-in-steam';renderLibrary();await frames();
      focusWorkspaceElement(libraryCards()[0],false);libraryScrollSurface().scrollTo(0,libraryScrollSurface().scrollHeight);await frames();
      check(libraryScrollTop()>1000,'Fixture does not scroll: '+JSON.stringify({y:libraryScrollTop(),h:libraryScrollSurface().scrollHeight,cards:libraryCards().length,tab:activeTab,view:$('#library-view').className}));
    };
    window.visibleLibraryAnchor=()=>libraryCards().find(card=>{const r=card.getBoundingClientRect(),scroll=libraryScrollSurface();const top=scroll===document.scrollingElement?0:scroll.getBoundingClientRect().top;return r.bottom>top&&r.top<top+scroll.clientHeight;});
  `);
  await test('background-snapshot-at-bottom-keeps-scroll-and-unchanged-card-nodes', `
    await installLargeLibrary();const y=libraryScrollTop(),first=libraryCards()[0],last=libraryCards().at(-1),image=first.querySelector('.cover-placeholder');
    applyLibrarySnapshot(structuredClone(fixtureSnapshot));await frames();
    check(Math.abs(libraryScrollTop()-y)<=2,'Background snapshot jumped: '+y+' -> '+libraryScrollTop());
    check(first===libraryCards()[0]&&last===libraryCards().at(-1)&&image===first.querySelector('.cover-placeholder'),'Unchanged cards were rebuilt');`);
  await test('manual-plan-refresh-keeps-bottom-and-focus-without-scrolling-to-old-first-card', `
    const y=libraryScrollTop();await refreshSteamPlan();await frames();check(Math.abs(libraryScrollTop()-y)<=2,'Manual refresh jumped to remembered card');
    check(document.activeElement===libraryCards()[0],'Refresh lost original controller focus');`);

  await test('actual-manual-refresh-action-keeps-bottom', `
    manualRefreshProgress={phase:'idle'};const y=libraryScrollTop();fixtureCalls.length=0;
    await startNonBlockingRefresh();await frames();
    check(fixtureCalls.some(call=>call.command==='prepare'),'Manual refresh did not call production bridge command');
    check(Math.abs(libraryScrollTop()-y)<=2,'Actual manual refresh action reset viewport');
    manualRefreshProgress={phase:'idle'};renderArtworkRefreshControl();`);
  await test('changed-card-keeps-other-dom-and-viewport', `
    const y=libraryScrollTop(),unchanged=libraryCards().at(-1),changed=libraryCards()[1];
    const next=structuredClone(fixtureSnapshot);next.library.games[1].primaryProductName='Updated title';
    applyLibrarySnapshot(next);await frames();check(Math.abs(libraryScrollTop()-y)<=2,'Changed card reset viewport');
    check(libraryCards().at(-1)===unchanged&&libraryCards()[1]!==changed,'Changed card was not updated in isolation');`);

  await test('metadata-only-update-reuses-card-and-editor-sees-latest-executable', `
    const card=libraryCards().at(-1),key=card.dataset.directory,y=libraryScrollTop();
    const next=structuredClone(snapshot),game=next.library.games.find(g=>normalizedUiPath(g.gameDirectory)===normalizedUiPath(key));
    game.primaryExecutable=game.gameDirectory+'/Updated.exe';game.lastScannedAt=Date.now();
    const plan=next.steamPlan.items.find(row=>keyFor(row)===keyFor(game));plan.primaryExecutable=game.primaryExecutable;
    applyLibrarySnapshot(next);await frames();check(libraryCards().at(-1)===card,'Metadata-only update reloaded artwork');
    check(Math.abs(libraryScrollTop()-y)<=2,'Metadata-only update shifted viewport');
    card.dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));await frames();
    check(normalizedUiPath(selectedActionGame.primaryExecutable)===normalizedUiPath(game.primaryExecutable),'Reused card edited stale executable');closeEdit();
    focusWorkspaceElement(libraryCards()[0],false);libraryScrollSurface().scrollTo(0,y);await frames();`);
  await test('focused-card-update-does-not-reveal-it-above-user-scroll', `
    const y=libraryScrollTop(),focusedKey=document.activeElement?.dataset.directory;check(focusedKey,'Fixture card was not focused');const next=structuredClone(snapshot);next.library.games[0].primaryProductName='New focused title';
    applyLibrarySnapshot(next);await frames();check(Math.abs(libraryScrollTop()-y)<=2,'Replacing focused card scrolled to it');
    check(document.activeElement===libraryCards().find(card=>card.dataset.directory===focusedKey),'Updated focused card did not retain controller focus');`);
  await test('adding-a-row-above-preserves-visible-card-offset', `
    const card=visibleLibraryAnchor(),key=card.dataset.directory,top=card.getBoundingClientRect().top;
    const next=structuredClone(snapshot);for(let i=0;i<7;i++)next.library.games.push({...structuredClone(fixtureGame),
      directoryName:'AAA '+i,gameDirectory:'G:/Fixture/Games/AAA '+i,primaryExecutable:'G:/Fixture/Games/AAA '+i+'/Game.exe'});
    next.steamPlan.items=next.library.games.map(game=>({...game,status:'waiting-steam-verification'}));
    applyLibrarySnapshot(next);await frames();const restored=libraryCards().find(c=>c.dataset.directory===key);
    check(restored&&Math.abs(restored.getBoundingClientRect().top-top)<=2,'Inserted games shifted current view');`);
  await test('removing-games-above-preserves-visible-card-offset', `
    const card=visibleLibraryAnchor(),key=card.dataset.directory,top=card.getBoundingClientRect().top;
    const next=structuredClone(snapshot);next.library.games=next.library.games.filter(g=>!g.directoryName.startsWith('AAA'));
    applyLibrarySnapshot(next);await frames();check(Math.abs(libraryCards().find(c=>c.dataset.directory===key).getBoundingClientRect().top-top)<=2,'Removed earlier games shifted current view');`);
  await test('rapid-snapshots-do-not-leave-delayed-focus-scroll', `
    const y=libraryScrollTop();for(let i=0;i<12;i++)applyLibrarySnapshot(structuredClone(snapshot));await frames();
    libraryScrollSurface().scrollBy(0,-120);const moved=libraryScrollTop();await new Promise(r=>setTimeout(r,300));
    check(Math.abs(libraryScrollTop()-moved)<=2&&moved<y,'Late refresh callback overwrote newer user scroll');`);
  await test('selected-card-update-keeps-viewport-and-current-selection', `
    const card=visibleLibraryAnchor(),game=mergedGames().find(g=>normalizedUiPath(g.gameDirectory)===normalizedUiPath(card.dataset.directory));
    const y=libraryScrollTop(),selected=isPageSelected(game);toggleGameSelection(game);await frames();
    check(isPageSelected(game)!==selected,'Selection toggle stopped working');check(Math.abs(libraryScrollTop()-y)<=2,'Selection reset viewport: '+JSON.stringify({before:y,after:libraryScrollTop(),anchor:card.dataset.directory,anchorOldTop:card.getBoundingClientRect().top,active:document.activeElement?.dataset.directory}));`);

  await test('removing-the-first-visible-anchor-keeps-a-surviving-visible-neighbor', `
    const old=visibleLibraryAnchor(),neighbor=libraryCards().find(c=>c!==old&&c.offsetTop===old.offsetTop);
    check(neighbor,'Missing visible neighbor');const key=neighbor.dataset.directory,top=neighbor.getBoundingClientRect().top;
    const next=structuredClone(snapshot);next.library.games=next.library.games.filter(g=>normalizedUiPath(g.gameDirectory)!==normalizedUiPath(old.dataset.directory));
    applyLibrarySnapshot(next);await frames();check(Math.abs(libraryCards().find(c=>c.dataset.directory===key).getBoundingClientRect().top-top)<=2,'Removed anchor reset surviving neighbor');`);
  await test('controller-explicit-navigation-still-reveals-the-selected-card', `
    focusLibraryCard(libraryCards()[0]);await frames();check(libraryScrollTop()<500,'Controller navigation no longer reveals target card');
    focusLibraryCard(libraryCards().at(-1));await frames();check(libraryScrollTop()>1000,'Controller navigation cannot reach bottom');`);
  await test('refreshing-at-top-does-not-follow-old-first-game-after-insertion', `
    libraryScrollSurface().scrollTo(0,0);await frames();const next=structuredClone(snapshot);
    for(let i=0;i<6;i++)next.library.games.push({...structuredClone(fixtureGame),directoryName:'AAA '+i,gameDirectory:'G:/Fixture/AAA '+i,primaryExecutable:'G:/Fixture/AAA '+i+'/Game.exe'});
    next.steamPlan.items=next.library.games.map(game=>({...game,status:'waiting-steam-verification'}));
    applyLibrarySnapshot(next);await frames();check(libraryScrollTop()===0,'Top view followed displaced first card');`);
  await test('native-game-title-and-search-use-current-steam-manifest', `
    const game={gameDirectory:'G:/Fixture/Steam/BlackMythWukong',directoryName:'BlackMythWukong',
      primaryExecutable:'G:/Fixture/Steam/BlackMythWukong/b1-Win64-Shipping.exe',primaryProductName:'b1',
      primaryFileDescription:'b1',status:'ready',steamNative:true,nativeSteamAppId:2358720,
      nativeSteam:{appId:2358720,manifestName:'Black Myth: Wukong'}};
    fixtureSnapshot={config:{roots:[],automaticScrapingEnabled:false},library:{games:[game]},
      manualOverrides:{items:{}},steamPlan:{items:[],summary:{}},steamAccounts:{accounts:[]}};
    applyLibrarySnapshot(structuredClone(fixtureSnapshot));activeTab='native-steam';renderLibrary();await frames();
    const search=$('#library-search');
    for(const term of ['Black Myth: Wukong','b1','BlackMythWukong','unrelated title','']){
      search.value=term;search.dispatchEvent(new Event('input',{bubbles:true}));await frames();
      const cards=libraryCards();
      if(term==='unrelated title'){check(!cards.length,'Unrelated search exposed native card');continue;}
      check(cards.length===1&&cards[0].querySelector('.game-card-name').textContent==='Black Myth: Wukong','Wrong title or hidden card: '+term);
      check(cards[0].dataset.directory===keyFor(game)&&confirmedMediaAppId(mergedGames()[0])==='2358720','Title change altered card identity');
    }
  `);
  await test('native-steam-partial-scan-shows-read-only-retained-cards', `
    const pending={...structuredClone(fixtureGame),gameDirectory:'G:/Fixture/Steam/Pending',primaryProductName:'Pending native',steamNative:true,nativeSteamAppId:610,nativeSteamScanUnconfirmed:true};
    const live={...structuredClone(fixtureGame),gameDirectory:'G:/Fixture/Steam/Live',primaryProductName:'Live native',steamNative:true,nativeSteamAppId:611};
    live.primaryExecutable=live.gameDirectory+'/Live.exe';
    const historical={...pending,gameDirectory:'G:/Fixture/Steam/Historical',nativeSteamAppId:612,nativeSteamScanUnconfirmed:false};
    const duplicate={...pending,gameDirectory:'G:/Fixture/Steam/Alias',nativeSteamAppId:611};
    const libraryState={games:[live],unscannedGames:[pending,historical,duplicate],nativeSteamInstallationUnavailable:true};
    fixtureSnapshot={config:{roots:[],automaticScrapingEnabled:false},library:libraryState,manualOverrides:{items:{}},steamPlan:{items:[],summary:{}},steamAccounts:{accounts:[]}};
    applyLibrarySnapshot(structuredClone(fixtureSnapshot));activeTab='native-steam';renderLibrary();await frames();
    const card=libraryCards().find(c=>c.dataset.directory===keyFor(pending));
    check(card&&libraryCards().length===2&&mergedGames().length===1,'Retained card was lost, duplicate history resurfaced, or stale action data was merged');
    check($('#count-native-steam').textContent===formatCount(2)&&$('#library-result-count').textContent.includes('1 个待确认'),'Partial count lacked scope');
    check($('#library-subtitle').textContent==='已确认 '+formatCount(1)+' · 待确认 '+formatCount(1),'Native page showed unrelated global counts');
    check(card.querySelector('.native-scan-unconfirmed')?.textContent==='待确认'&&!card.querySelector('.sidebar-card-edit')&&card.getAttribute('aria-disabled')==='true'&&!card.dataset.executable,'Pending card exposed an edit affordance or stale executable');
    focusLibraryCard(card);await frames();check(document.activeElement===card&&$('#library-dock-edit').disabled,'Pending card could not be focused safely');
    card.click();card.dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));
    card.dispatchEvent(new KeyboardEvent('keydown',{key:'x',bubbles:true}));
    window.dispatchEvent(new CustomEvent('workspace-action',{detail:'edit'}));await frames();
    check(!editorOpen()&&!fixtureCalls.some(c=>['saveEditor','setPrimary','identifyOne'].includes(c.command)),'Pending card activated edit or a native mutation');
    fixtureSnapshot.library.games=[fixtureGame];
    applyLibrarySnapshot(structuredClone(fixtureSnapshot));await frames();
    check(activeTab==='native-steam'&&libraryCards().some(c=>c.dataset.directory===keyFor(pending)),'Background scan switched away from the retained native page');
    const restored={...pending};delete restored.nativeSteamScanUnconfirmed;
    fixtureSnapshot.library={games:[live,restored],unscannedGames:[historical]};
    applyLibrarySnapshot(structuredClone(fixtureSnapshot));await frames();
    const ready=libraryCards().find(c=>c.dataset.directory===keyFor(pending));
    check(ready&&ready!==card&&!ready.querySelector('.native-scan-unconfirmed')&&ready.querySelector('.sidebar-card-edit'),'Recovered card did not regain editing');
    focusLibraryCard(ready);window.dispatchEvent(new CustomEvent('workspace-action',{detail:'edit'}));await frames();
    check(editorOpen()&&selectedActionGame.nativeSteamAppId===610,'Recovered card did not open its own editor');closeEdit();`);

  await test('native-steam-local-horizontal-preview-renders-in-editor', `
    const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jY4sAAAAASUVORK5CYII=';
    const game={...structuredClone(fixtureGame),steamNative:true,nativeSteamAppId:620,contentType:'steam-native'};
    const plan={...game,status:'steam-native',artworkPreview:{long:{url:image,provider:'steam-librarycache-native',file:'G:/FixtureSteam/appcache/librarycache/620/hash/library_header.jpg'}}};
    fixtureSnapshot={config:{roots:[],automaticScrapingEnabled:false},library:{games:[game]},manualOverrides:{items:{}},steamPlan:{items:[plan],summary:{}},steamAccounts:{accounts:[]}};
    applyLibrarySnapshot(structuredClone(fixtureSnapshot));activeTab='native-steam';renderLibrary();openEdit(mergedGames()[0]);
    await new Promise(r=>setTimeout(r,100));await frames();
    check($('#artwork-long-preview img')?.getAttribute('src')===image,'Native horizontal preview missing in editor');
    check(keyboardCalls().length===0,'Native artwork refresh requested keyboard');closeEdit();`);

  await test('editor-record-removal-reachable-in-every-category-and-scoped-to-original-record', `
    const base=structuredClone(fixtureGame);
    const rows=[['not-in-steam','waiting-steam-verification'],['in-steam','already-in-steam'],
      ['native-steam','steam-native'],['unclassified','shortcut-id-conflict'],['non-game','']];
    for(const [page,status] of rows){
      let game={...base,steamNative:page==='native-steam',steam:{status}};
      if(page==='non-game')game={...game,primaryExecutable:'',status:'needs-review',manualBucket:'non-game'};
      fixtureSnapshot={dataRoot:'G:/Fixture/Data',config:{roots:[],automaticScrapingEnabled:false,manualBuckets:page==='non-game'?{[keyFor(game)]:{bucket:'non-game'}}:{}},
        library:{games:[game]},manualOverrides:{items:{}},steamPlan:{items:status?[{...game,status}]:[],summary:{}},steamAccounts:{accounts:[]}};
      applyLibrarySnapshot(structuredClone(fixtureSnapshot));activeTab=page;renderLibrary();
      const card=libraryCards()[0];check(card,'Missing category card for '+page);
      focusLibraryCard(card);routeWorkspaceAction('edit');await frames();check(editorOpen(),'Unable to edit '+page);
      const remove=$('#edit-remove-game');check(!remove.disabled&&isVisuallyPresent(remove),'Remove unavailable in '+page);
      focusWorkspaceElement($('#edit-back-button'));moveEditModalFocus('ArrowLeft');
      check(document.activeElement===remove,'Controller cannot reach Remove in '+page);
      fixtureCalls.length=0;remove.click();
      check(!$('#confirm-modal').classList.contains('hidden'),'Confirmation not visible for '+page+': '+JSON.stringify({focused:document.hasFocus(),status:editorSteamPlanStatus(selectedActionGame),busy:!busy.classList.contains('hidden'),queued:confirmationQueue.length}));
      const optional= !$('#confirm-alternative').classList.contains('hidden');
      check(optional===(page==='in-steam'||page==='unclassified'),'Wrong Steam side effect choice for '+page);
      if(page==='unclassified'){
        $('#confirm-confirm').click();await frames();
        const calls=fixtureCalls.filter(call=>call.command==='removeGame');
        check(calls.length===1&&calls[0].arguments.fromLibraryCard===true&&calls[0].arguments.removeSteamShortcut===false&&
          calls[0].arguments.gameDirectory===game.gameDirectory&&calls[0].arguments.expectedPrimaryExecutable===game.primaryExecutable,
          'Conflict did not allow exact local-only deletion');
      }else{
        $('#confirm-cancel').click();await frames();
        check(!fixtureCalls.some(call=>call.command==='removeGame'),'Cancel deleted '+page);
      }
      if(editorOpen())closeEdit();
    }`);

  await test('editor-combined-removal-requires-current-readable-steam-state', `
    const game={...structuredClone(fixtureGame),steam:{status:'already-in-steam'}};
    const remove=$('#edit-remove-game'),alternative=$('#confirm-alternative'),modal=$('#confirm-modal');
    const make=(planPatch={},snapshotPatch={})=>({dataRoot:'G:/Fixture/Data',config:{roots:[],automaticScrapingEnabled:false},
      library:{games:[game]},manualOverrides:{items:{}},steamPlan:{items:[{...game,status:'already-in-steam',...planPatch}],summary:{}},
      steamPlanError:null,steamAccounts:fixtureSteamAccounts,...snapshotPatch});
    const open=async(next)=>{
      if(editorOpen())closeEdit();fixtureSnapshot=next;applyLibrarySnapshot(structuredClone(next));
      openEdit(mergedGames().find(row=>keyFor(row)===keyFor(game)));await frames();fixtureCalls.length=0;
    };
    const writes=()=>fixtureCalls.filter(c=>['removeGame','deleteFromSteam','closeSteam'].includes(c.command));
    const expectLocalOnly=async(next,label,commitLocal=false)=>{
      await open(next);remove.click();
      check(!modal.classList.contains('hidden')&&alternative.classList.contains('hidden'),label+' exposed combined removal');
      $(commitLocal?'#confirm-confirm':'#confirm-cancel').click();await frames();
      const calls=writes();
      check(commitLocal?calls.length===1&&calls[0].command==='removeGame'&&calls[0].arguments.removeSteamShortcut===false:
        calls.length===0,label+' did not preserve the local-only path');
    };
    try{
      await expectLocalOnly(make({status:'shortcut-id-conflict',reason:'incomplete-steam-shortcut-record'}),'Malformed shortcut',true);
      await expectLocalOnly(make({}, {steamPlanError:'fixture read failed'}),'Failed membership read');
      await expectLocalOnly(make({}, {steamRemovalViewStale:true}),'Pending membership read');
      await expectLocalOnly(make({}, {steamAccounts:{...fixtureSteamAccounts,unavailableAccounts:[{accountId:'2000'}]}}),'Unreadable account');
      await expectLocalOnly(make({}, {steamPlan:{items:[],summary:{}}}),'Cached status without a current row');
      await open(make());remove.click();
      check(!modal.classList.contains('hidden')&&!alternative.classList.contains('hidden'),'Current verified card has no combined choice');
      const failed=make({}, {steamPlanError:'fixture lost account during confirmation'});
      fixtureSnapshot=failed;applyLibrarySnapshot(structuredClone(failed));
      alternative.click();await frames();
      check(writes().length===0&&editorOpen(),'Stale combined confirmation deleted a record or closed the editor');
      const client={pid:7261,birth:'1234',powerGeneration:'1',powerSequence:'0',powerSerial:'0'};
      const secondPrompt=async()=>{
        const deadline=performance.now()+2500;
        while((modal.classList.contains('hidden')||$('#confirm-confirm').textContent!=='关闭 Steam 并删除')&&performance.now()<deadline)await frames();
        check(!modal.classList.contains('hidden')&&$('#confirm-confirm').textContent==='关闭 Steam 并删除'&&!writes().length,'Missing separate Steam exit confirmation');
      };
      for(const source of ['editor','manual-list'])for(const mode of ['offline','cancel','replaced','confirmed']){
        await open(make({}, {config:{roots:[],automaticScrapingEnabled:false,manualGameDirectories:[game.gameDirectory]}}));
        if(source==='manual-list'){closeEdit();renderManualGameDirectories();}
        const trigger=source==='editor'?remove:$('#manual-game-list button');
        window.fixtureSteamPreflight=mode==='offline'?{steamRunning:false}:{steamRunning:true,steamClient:client};
        trigger.click();
        check(!modal.classList.contains('hidden')&&!alternative.classList.contains('hidden'),source+' has no combined choice');
        alternative.click();
        if(mode!=='offline'){
          await secondPrompt();
          if(mode==='replaced')applySteamRuntimeState({steamRunning:true,steamClient:{...client,pid:client.pid+1}});
          $(mode==='cancel'?'#confirm-cancel':'#confirm-confirm').click();
        }
        await frames();
        const calls=writes();
        if(mode==='cancel'||mode==='replaced'){check(calls.length===0,source+' sent a write without a current confirmation');continue;}
        check(calls.length===1&&calls[0].command==='removeGame',source+' split the exit and deletion into separate commands');
        const args=calls[0].arguments;
        check(args.removeSteamShortcut===true&&args.expectedPrimaryExecutable===game.primaryExecutable&&
          (mode==='offline'?!args.forceCloseSteam&&args.steamClient===undefined:
            args.forceCloseSteam===true&&JSON.stringify(args.steamClient)===JSON.stringify(client)),source+' lost the confirmed EXE or Steam instance');
      }
      await open(make());
      const beforeRevision=silentSteamReconcileRevision;
      window.fixtureSteamPreflight={steamRunning:false};
      window.fixtureRemoveGameError='已确认完成 1 个账户；另一个账户失败。自定义游戏库记录仍保留。';
      remove.click();alternative.click();await frames();
      const feedback=$('#steam-add-notice-modal');
      check(writes().length===1&&editorOpen()&&!feedback.classList.contains('hidden')&&
        $('#steam-add-notice-title').textContent==='移出 Steam：请核对','A partial combined deletion lost editor or Steam feedback, or retried a write');
      check(silentSteamReconcileRevision>beforeRevision&&snapshot.steamPlanReadPending&&
        !canCombineEditorRecordAndSteamRemoval(),'A partial combined deletion left stale membership actionable');
      $('#steam-add-notice-confirm').click();
      delete window.fixtureRemoveGameError;
      for(const view of ['stale','missing','read-only','cached']){
        await open(make());
        const stale={dataRoot:snapshot.dataRoot,steamRemovalViewStale:true,steamPlanError:'owned rescan failure'};
        const empty={...make(),library:{games:[]},steamPlan:{items:[],summary:{}}};
        window.fixtureRemoveGameResult=view==='missing'?{...stale,steamWriteViewUnavailable:true}:
          view==='read-only'?{...empty,readOnly:true}:view==='cached'?{...empty,steamPlanCacheOnly:true}:{...empty,...stale};
        remove.click();alternative.click();await frames();
        check(writes().length===1&&!editorOpen()&&!feedback.classList.contains('hidden')&&
          feedback.textContent.includes('无需再次删除')&&snapshot.steamPlanReadPending,
          'Confirmed combined deletion was presented as failed after '+view+' readback');
        $('#steam-add-notice-confirm').click();
        if(view==='missing'){
          openEdit(mergedGames().find(row=>keyFor(row)===keyFor(game)));
          check(!canRemoveEditorRecord(),'Missing post-delete view left a stale card locally removable');
          closeEdit();
        }
      }
    }finally{delete window.fixtureSteamPreflight;delete window.fixtureRemoveGameError;delete window.fixtureRemoveGameResult;if(editorOpen())closeEdit();}
  `);

  await test('editor-steam-status-removes-only-confirmed-shortcut-and-keeps-local-draft', `
    if(editorOpen())closeEdit();
    const game=structuredClone(fixtureGame),other={...game,gameDirectory:'G:/Fixture/Games/Other',primaryExecutable:'G:/Fixture/Games/Other/Other.exe'};
    const joined={...game,status:'already-in-steam'},otherJoined={...other,status:'already-in-steam'};
    const open=async(row,status='already-in-steam',steamPlanError=null)=>{
      if(editorOpen())closeEdit();
      fixtureSnapshot={dataRoot:'G:/Fixture/Data',config:{roots:[],automaticScrapingEnabled:false},library:{games:[row,other]},
        manualOverrides:{items:{}},steamPlan:{items:[{...row,status},otherJoined],summary:{}},steamPlanError,steamAccounts:fixtureSteamAccounts};
      applyLibrarySnapshot(structuredClone(fixtureSnapshot));openEdit(mergedGames().find(g=>keyFor(g)===keyFor(row)));await frames();
    };
    const waitUntil=async(predicate,message)=>{
      const deadline=performance.now()+2500;
      while(!predicate()&&performance.now()<deadline)await new Promise(resolve=>setTimeout(resolve,15));
      check(predicate(),message+': '+JSON.stringify({modal:activeWorkspaceModal()?.id,focus:document.hasFocus(),
        pending:!!editorSteamRemovalRequest,queued:confirmationQueue.length,notice:toastNotice.textContent,
        calls:fixtureCalls.map(c=>c.command)}));
    };
    const writes=()=>fixtureCalls.filter(c=>['deleteFromSteam','closeSteam','removeGame','commit'].includes(c.command));
    const remove=$('#edit-remove-from-steam'),membership=$('#edit-steam-membership'),modal=$('#confirm-modal');
    const instance={pid:7261,birth:'1234',powerGeneration:'1',powerSequence:'0',powerSerial:'0'};
    try {
      await open({...game,steamNative:true},'steam-native');
      check(membership.textContent==='原生 Steam'&&!isVisuallyPresent(remove),'Native game can be removed from Steam');
      await open(game,'shortcut-id-conflict');
      check(membership.textContent==='卡片冲突'&&!isVisuallyPresent(remove),'Conflict has a writable Steam action');
      await open(game,'already-in-steam','fixture denied');
      check(membership.textContent==='未确认'&&!isVisuallyPresent(remove),'Failed read exposed a cached delete action');
      await open(game);
      check(membership.textContent==='已加入'&&isVisuallyPresent(remove),'Joined shortcut lacks an action');
      const repair=$('#edit-repair-steam-artwork'),draftBeforeArtwork=editDraft;
      const missing=structuredClone(fixtureSnapshot);
      missing.steamPlan.items[0].artwork={tall:{present:false},long:{present:true},hero:{present:false}};
      applyLibrarySnapshot({...missing,steamPlanCacheOnly:true});
      check(repair.textContent==='同步 Steam 素材','Cached Steam evidence claimed missing artwork');
      applyLibrarySnapshot(missing);
      check(repair.textContent==='补齐 Steam 素材'&&repair.title.endsWith('竖版封面、详情背景')&&editDraft===draftBeforeArtwork,
        'Fresh Steam plan did not surface missing static slots without reopening or editing the draft');
      window.fixtureSteamArtworkSnapshot={...structuredClone(fixtureSnapshot),steamArtworkViewStale:false,steamArtworkFilesRepaired:2};
      window.fixtureHoldNextPlan=true;
      fixtureSnapshot=missing;
      scheduleSilentRefresh({advisory:true,steamPlan:true});
      await waitUntil(()=>Boolean(window.fixtureReleasePlan),'Could not hold the old Steam artwork plan');
      repair.click();
      await waitUntil(()=>!steamArtworkRequestInFlight,'Artwork repair did not complete');
      const oldRead=silentRefreshInFlight;
      window.fixtureReleasePlan();delete window.fixtureReleasePlan;
      await oldRead;
      check(repair.textContent==='同步 Steam 素材'&&editDraft===draftBeforeArtwork&&fixtureCalls.filter(call=>call.command==='refreshSteamArtwork').length===1,
        'Repair receipt did not clear missing slots, discarded the draft, or was overwritten by the delayed plan');
      routeWorkspaceAction('back');
      window.fixtureSteamArtworkSnapshot={...structuredClone(fixtureSnapshot),steamArtworkAlreadyCurrent:true,steamArtworkFilesRepaired:0};
      repair.click();
      await waitUntil(()=>!steamArtworkRequestInFlight,'No-change artwork result did not complete');
      check($('#steam-add-notice-title').textContent==='Steam 素材同步'&&$('#steam-add-notice-message').textContent.includes('无需写入'),
        'Verified no-change Steam artwork was reported as a failure or as a write');
      routeWorkspaceAction('back');
      for(const returnedReceipt of [true,false]){
        const settled=structuredClone(fixtureSnapshot);
        const start=fixtureCalls.length;
        window.fixtureSteamArtworkSnapshot=returnedReceipt?{...settled,steamArtworkViewStale:true,
          steamPlanError:'Fixture Steam plan unavailable',steamArtworkFilesRepaired:2}:null;
        window.fixtureSteamArtworkError=returnedReceipt?null:'Fixture artwork response lost';
        window.fixtureHoldNextPlan=true;
        repair.click();
        await waitUntil(()=>!steamArtworkRequestInFlight,'Uncertain artwork repair did not return');
        check(editorSteamMembership()==='unknown'&&editDraft===draftBeforeArtwork,
          'An uncertain artwork receipt exposed old Steam actions or discarded the draft');
        fixtureSnapshot=settled;
        await waitUntil(()=>Boolean(window.fixtureReleasePlan),'Uncertain artwork result did not request a fresh plan');
        const reconciliation=silentRefreshInFlight;
        window.fixtureReleasePlan();delete window.fixtureReleasePlan;
        await reconciliation;
        const calls=fixtureCalls.slice(start);
        check(editorSteamMembership()==='joined'&&editDraft===draftBeforeArtwork&&
          calls.filter(call=>call.command==='plan').length===1&&calls.filter(call=>call.command==='refreshSteamArtwork').length===1,
          'Artwork reconciliation failed to restore the editor or replayed a write');
        routeWorkspaceAction('back');
      }
      focusWorkspaceElement(workspaceDropdownTriggerForSelect($('#edit-bucket-select')));
      lastDirectionalActionAt=0;routeWorkspaceAction('navigate-down');
      check(document.activeElement===remove,'Controller cannot reach Steam removal below classification');

      fixtureCalls.length=0;fixtureSteamPreflight={steamRunning:null};
      remove.click();await waitUntil(()=>!editorSteamRemovalRequest,'Unknown Steam preflight did not settle');
      check(modal.classList.contains('hidden')&&!writes().length,'Unknown Steam presence allowed a delete');
      const feedback=$('#steam-add-notice-modal'),feedbackTitle=$('#steam-add-notice-title');
      check(!feedback.classList.contains('hidden')&&feedbackTitle.textContent==='移出 Steam：请核对'&&
        document.activeElement===$('#steam-add-notice-confirm'),'Preflight failure was not visible in the editor');
      routeWorkspaceAction('back');
      check(feedback.classList.contains('hidden')&&document.activeElement===remove,'Dismissing removal feedback did not restore focus');

      fixtureSteamPreflight={steamRunning:false};
      remove.click();await waitUntil(()=>!modal.classList.contains('hidden'),'Closed Steam skipped confirmation');
      check($('#confirm-confirm').textContent==='移出 Steam'&&!writes().length,'Closed Steam authorized an early write');
      $('#confirm-cancel').click();await waitUntil(()=>!editorSteamRemovalRequest,'Cancellation did not settle');
      check(!writes().length&&document.activeElement===remove,'Cancellation wrote to Steam or lost focus');

      fixtureSteamPreflight={steamRunning:true,steamClient:instance};
      remove.click();await waitUntil(()=>!modal.classList.contains('hidden'),'Running Steam skipped confirmation');
      applySteamRuntimeState({steamRunning:true,steamClient:{...instance,pid:instance.pid+1}});
      $('#confirm-confirm').click();await waitUntil(()=>!editorSteamRemovalRequest,'Expired confirmation did not settle');
      check(!writes().length,'Replaced Steam instance inherited the confirmation');

      const draft=editDraft;
      draft.game.primaryExecutable=other.primaryExecutable;draft.primaryDirty=true;
      fixtureSteamRemovalSnapshot=structuredClone(fixtureSnapshot);
      fixtureSteamRemovalSnapshot.steamPlan.items=[{...joined,status:'ready-not-selected'},otherJoined];
      remove.click();await waitUntil(()=>!modal.classList.contains('hidden'),'Running Steam confirmation unavailable');
      check($('#confirm-confirm').textContent==='关闭 Steam 并移出'&&$('#confirm-message').textContent.includes('启动配置会保留')&&!writes().length,
        'Running Steam confirmation is missing exit or scope');
      $('#confirm-confirm').click();await waitUntil(()=>!editorSteamRemovalRequest,'Steam removal did not settle');
      const [write]=writes();
      check(writes().length===1&&write.command==='deleteFromSteam'&&write.arguments.forceCloseSteam===true&&
        JSON.stringify(write.arguments.steamClient)===JSON.stringify(instance)&&write.arguments.selectionMode==='all-steam-accounts'&&
        JSON.stringify(write.arguments.selectedGameDirectories)===JSON.stringify([game.gameDirectory])&&
        write.arguments.expectedPrimaryExecutable===game.primaryExecutable,'Wrong account scope, saved EXE, or client');
      check(editorOpen()&&editDraft===draft&&draft.primaryDirty&&draft.game.primaryExecutable===other.primaryExecutable,'Draft was replaced');
      check(membership.textContent==='未加入'&&!isVisuallyPresent(remove)&&document.activeElement!==remove,'Removed action remained active');
      check(!feedback.classList.contains('hidden')&&feedbackTitle.textContent==='已移出 Steam'&&
        $('#steam-add-notice-message').textContent.includes('本地游戏库记录已保留'),'Confirmed write result did not display over the editor');
      routeWorkspaceAction('back');
      check(feedback.classList.contains('hidden')&&editorOpen()&&document.activeElement!==remove,'Closing result left the editor or focused a stale action');
      check(mergedGames().length===2&&category(mergedGames().find(g=>keyFor(g)===keyFor(game)))==='not-in-steam'&&
        category(mergedGames().find(g=>keyFor(g)===keyFor(other)))==='in-steam','Removal lost a local card or changed another shortcut');

    } finally {
      delete window.fixtureSteamPreflight;delete window.fixtureSteamRemovalSnapshot;
      delete window.fixtureSteamArtworkSnapshot;delete window.fixtureHoldNextPlan;
      delete window.fixtureSteamArtworkError;
      window.fixtureReleasePlan?.();delete window.fixtureReleasePlan;
      if(!modal.classList.contains('hidden'))closeConfirm(false);
      if(editorOpen())closeEdit();
    }`);

  await test('editor-steam-removal-feedback-distinguishes-failure-and-stale-readback', `
    const game=structuredClone(fixtureGame),wait=async(predicate)=>{
      const until=performance.now()+2500;
      while(!predicate()&&performance.now()<until)await new Promise(resolve=>setTimeout(resolve,15));
      check(predicate(),'Removal did not settle');
    };
    const confirmation=$('#confirm-modal'),feedback=$('#steam-add-notice-modal');
    try {
      for(const [batch,outcome] of [[false,'error'],[false,'cancelled'],[false,'stale'],
        [true,'error'],[true,'cancelled'],[true,'stale'],[true,'partial'],[true,'clean'],[true,'receipt-only']]){
        if(editorOpen())closeEdit();
        fixtureSnapshot={dataRoot:'G:/Fixture/Data',config:{roots:[],automaticScrapingEnabled:false},library:{games:[game]},
          manualOverrides:{items:{}},steamPlan:{items:[{...game,status:'already-in-steam'}],summary:{}},steamAccounts:fixtureSteamAccounts,steamPlanError:null};
        const other={...game,gameDirectory:game.gameDirectory+'2',primaryExecutable:game.primaryExecutable.replace('Portal','Portal2')};
        if(batch){fixtureSnapshot.library.games.push(other);fixtureSnapshot.steamPlan.items.push({...other,status:'already-in-steam'});}
        applyLibrarySnapshot(structuredClone(fixtureSnapshot));
        if(batch){librarySidebarPage('library',false);activeTab='in-steam';selectedSteamDirectories=new Set([keyFor(game),keyFor(other)]);renderLibrary();}
        else openEdit(mergedGames()[0]);
        await frames();
        const draft=editDraft;
        const failure=outcome==='error'||outcome==='cancelled',pending=outcome!=='clean';
        const removedRows=fixtureSnapshot.steamPlan.items.map(row=>({...row,status:'ready-not-selected'}));
        if(failure)window.fixtureSteamRemovalError=outcome==='cancelled'?'TASK_CANCELLED':'Fixture refused to write';
        else if(outcome==='receipt-only')window.fixtureSteamRemovalSnapshot={dataRoot:fixtureSnapshot.dataRoot,
          steamWriteViewUnavailable:true,steamRemovalViewStale:true,steamPlanError:'Fixture snapshot unavailable',steamAccountWriteWarning:'请刷新游戏库核对。'};
        else window.fixtureSteamRemovalSnapshot={...structuredClone(fixtureSnapshot),
          steamRemovalViewStale:pending,steamRemovalPartial:outcome==='partial',steamAccountWriteWarning:pending?'请刷新游戏库核对。':'',
          steamPlan:{items:pending?fixtureSnapshot.steamPlan.items:removedRows,summary:{}}};
        fixtureCalls.length=0;
        if(outcome==='stale'){
          window.fixtureHoldNextPlan=true;
          scheduleSilentRefresh({advisory:true,steamPlan:true});
          await wait(()=>Boolean(window.fixtureReleasePlan));
        }
        if(batch){
          if(outcome==='clean'){
            const client={pid:7261,birth:'1234',powerGeneration:'1',powerSequence:'0',powerSerial:'0'};
            for(const disposition of ['unknown','cancel','replacement','confirm']){
              window.fixtureSteamPreflight=disposition==='unknown'?{steamRunning:null}:{steamRunning:true,steamClient:client};
              $('#delete-button').click();await wait(()=>!$('#steam-delete-modal').classList.contains('hidden'));
              $('#steam-delete-confirm').click();
              if(disposition==='unknown'){
                await wait(()=>!batchSteamRemovalRequest);
                check(!feedback.classList.contains('hidden'),'Unknown batch preflight did not report failure');
                routeWorkspaceAction('back');
              } else {
                await wait(()=>!confirmation.classList.contains('hidden'));
                check($('#confirm-confirm').textContent==='关闭 Steam 并移出'&&!fixtureCalls.some(c=>c.command==='deleteFromSteam'),'Running Steam skipped explicit exit consent');
                if(disposition==='replacement')applySteamRuntimeState({steamRunning:true,steamClient:{...client,pid:7262}});
                $(disposition==='cancel'?'#confirm-cancel':'#confirm-confirm').click();
                await wait(()=>!batchSteamRemovalRequest);
              }
              if(disposition!=='confirm')check(!fixtureCalls.some(c=>['deleteFromSteam','closeSteam'].includes(c.command)),'Unconfirmed batch requested a Steam mutation');
            }
            const request=fixtureCalls.find(c=>c.command==='deleteFromSteam')?.arguments;
            check(request?.forceCloseSteam===true&&JSON.stringify(request.steamClient)===JSON.stringify(client),'Batch did not bind the confirmed Steam instance');
            delete window.fixtureSteamPreflight;
          } else {
          $('#delete-button').click();await wait(()=>!$('#steam-delete-modal').classList.contains('hidden'));
          $('#steam-delete-confirm').click();await wait(()=>!batchSteamRemovalRequest);
          }
        } else {
          $('#edit-remove-from-steam').click();await wait(()=>!confirmation.classList.contains('hidden'));
          $('#confirm-confirm').click();await wait(()=>!editorSteamRemovalRequest);
        }
        const message=$('#steam-add-notice-message').textContent;
        check(!feedback.classList.contains('hidden')&&($('#steam-add-notice-title').textContent==='移出 Steam：请核对')===pending&&
          (failure?message.includes(outcome==='cancelled'?'移出操作已取消':'Fixture refused to write'):outcome==='clean'?message.includes('本地游戏库记录已保留'):
            message.includes(outcome==='partial'?'仅已读取的 Steam 账户':'删卡回执已确认')&&message.includes('请刷新游戏库核对'))&&
          document.activeElement===$('#steam-add-notice-confirm')&&editDraft===draft,'Removal feedback hid the result, overstated success or lost the draft');
        const removalBlocked=()=>batch?confirmedBatchSteamCards().size===0:editorSteamMembership()==='unknown'&&!isVisuallyPresent($('#edit-remove-from-steam'));
        check(removalBlocked()&&Boolean(snapshot.steamPlanReadPending)===pending,
          outcome+' post-delete readback still allowed a second removal');
        if(outcome==='receipt-only')check(snapshot.library.games.length===2,'Receipt without a snapshot cleared local game cards');
        fixtureSnapshot={...snapshot,steamWriteViewUnavailable:false,steamPlanError:null,steamPlanReadPending:false,steamRemovalViewStale:false,steamRemovalPartial:false,steamAccountWriteWarning:'',
          steamPlan:{items:removedRows,summary:{}}};
        if(outcome==='stale'){
          const oldRead=silentRefreshInFlight;
          window.fixtureReleasePlan();delete window.fixtureReleasePlan;
          await oldRead;
          check(removalBlocked()&&snapshot.steamPlanReadPending,
            'A delayed pre-delete plan reauthorized removal after the stale receipt');
        }
        routeWorkspaceAction('back');
        await wait(()=>!snapshot.steamPlanReadPending&&(batch||$('#edit-steam-membership').textContent==='未加入'));
        const deletes=fixtureCalls.filter(c=>c.command==='deleteFromSteam');
        check(editDraft===draft&&fixtureCalls.filter(c=>c.command==='plan').length===(outcome==='stale'?2:pending?1:0)&&
          deletes.length===1&&deletes[0].arguments.selectedGameDirectories.length===(batch?2:1)&&
          !fixtureCalls.some(c=>c.command==='closeSteam'),outcome+' did not recover membership once without replaying a destructive action');
        delete window.fixtureSteamRemovalError;
        delete window.fixtureSteamRemovalSnapshot;
      }
    } finally {
      delete window.fixtureSteamPreflight;
      delete window.fixtureHoldNextPlan;window.fixtureReleasePlan?.();delete window.fixtureReleasePlan;
      delete window.fixtureSteamRemovalError;delete window.fixtureSteamRemovalSnapshot;
      if(!confirmation.classList.contains('hidden'))closeConfirm(false);
      if(!feedback.classList.contains('hidden'))closeSteamAddNotice();
      if(editorOpen())closeEdit();
    }
  `);

  await test('steam-add-receipt-reports-missing-static-artwork-on-existing-card', `
    const game=structuredClone(fixtureGame),directory=game.gameDirectory;
    const row=(artwork,status='already-in-steam')=>({gameDirectory:directory,status,launchUpdated:status==='already-in-steam',artwork});
    const account=(accountId,item)=>({accountId,mode:'steam-library-add-commit',committed:true,items:[item]});
    const result={};
    const run=async(items,name)=>{
      steamCommitReceipts.set(result,{mode:'steam-library-add-commit-all-accounts',accountResults:items});
      presentSteamAdd(result,[directory],normalizedUiPath(snapshot.dataRoot),name,{});
      await frames();
      const text=$('#steam-add-notice-message').textContent;
      check(!$('#steam-add-notice-modal').classList.contains('hidden'),'Steam receipt was not shown');
      closeSteamAddNotice();return text;
    };
    const full=account('22202',row({tall:{present:true},long:{present:true},hero:{present:true}}));
    const missing=account('89250578',row({tall:{present:false},long:{present:false},hero:{present:false}}));
    const single=await run([full,missing],'Whisper of the House');
    check(single.includes('已更新原 Steam 卡片')&&single.includes('竖版封面、横版封面、详情背景')&&single.includes('同步 Steam 素材'),
      'Launch update concealed the other account’s missing static assets');
    const batch=await run([full,missing],'');
    check(batch.includes('1 项原卡缺少静态素材'),'Batch did not count the affected game once');
    const unknown=await run([full,account('89250578',row({icon:{present:false},tall:{}}))],'Whisper of the House');
    check(!unknown.includes('同步 Steam 素材'),'Unknown or non-static assets were inferred missing');
    const added=await run([account('89250578',row({tall:{present:false}},'added-to-steam'))],'Whisper of the House');
    check(!added.includes('同步 Steam 素材'),'New shortcut inherited an existing-card advisory');
  `);

  await test('editor-steam-status-follows-list-snapshot-without-reopening', `
    if(editorOpen())closeEdit();
    const game=structuredClone(fixtureGame);
    fixtureSnapshot={dataRoot:'G:/Fixture/Data',config:{roots:[],automaticScrapingEnabled:false},library:{games:[game]},
      manualOverrides:{items:{}},steamPlan:{items:[{...game,status:'already-in-steam'}],summary:{}},steamAccounts:fixtureSteamAccounts};
    applyLibrarySnapshot(structuredClone(fixtureSnapshot));openEdit(mergedGames()[0]);await frames();
    const remove=$('#edit-remove-from-steam'),membership=$('#edit-steam-membership'),liveDraft=editDraft;
    const repair=$('#edit-repair-steam-artwork');
    check(isVisuallyPresent(remove),'Joined shortcut lacks an action');
    try {
      const partial=structuredClone(fixtureSnapshot);
      partial.steamAccounts.unavailableAccounts=[{accountId:'2000',readError:'shortcuts-read-failed'}];
      focusWorkspaceElement(remove);
      applyLibrarySnapshot(partial);
      check(membership.textContent.includes('已加入')&&membership.textContent.includes('暂不能移出')&&!isVisuallyPresent(remove)&&document.activeElement!==remove,
        'Unreadable account offered all-account removal or lost the known membership');
      fixtureCalls.length=0;await requestEditorSteamRemoval();
      check(!fixtureCalls.some(call=>['steamCommitPreflight','deleteFromSteam','closeSteam'].includes(call.command)),
        'Unreadable account started a Steam action');
      applyLibrarySnapshot(structuredClone(fixtureSnapshot));
      check(isVisuallyPresent(remove)&&editDraft===liveDraft,'Readable accounts did not restore the action in the same draft');
      const cancelled=structuredClone(fixtureSnapshot);
      cancelled.steamPlanError=''; // Native returns an empty string for a cancelled read.
      applyLibrarySnapshot(cancelled);
      check(membership.textContent==='未确认'&&!isVisuallyPresent(remove),'Cancelled plan authorized removal from its retained cache');
      check(category(mergedGames()[0])==='in-steam'&&editDraft===liveDraft,'Cancelled plan discarded read-only display state');
      const cached=structuredClone(fixtureSnapshot);
      cached.steamPlanError=null;cached.steamPlanCacheOnly=true;
      applyLibrarySnapshot(cached);applyLibrarySnapshot(cached);
      check(membership.textContent==='未确认'&&!isVisuallyPresent(remove)&&category(mergedGames()[0])==='in-steam'&&editDraft===liveDraft,
        'A local-only snapshot re-authorized a cancelled Steam plan');
      applyLibrarySnapshot(structuredClone(fixtureSnapshot));
      check(isVisuallyPresent(remove),'Subsequent confirmed snapshot did not restore the action');
      const changed=structuredClone(fixtureSnapshot);
      changed.steamPlan.items[0].status='ready-not-selected';
      const focusDescriptor=Object.getOwnPropertyDescriptor(document,'hasFocus');
      const start=fixtureCalls.length;
      const observed=()=>fixtureCalls.slice(start).filter(call=>call.command==='plan');
      const waitUntil=async(predicate)=>{
        const deadline=performance.now()+2500;
        while(!predicate()&&performance.now()<deadline)await new Promise(resolve=>setTimeout(resolve,15));
        check(predicate(),'Foreground Steam membership refresh did not settle: '+JSON.stringify({
          membership:membership.textContent,focused:document.hasFocus(),watchOpened:steamRuntimeWatchOpened,
          watchForeground:steamRuntimeWatchForeground,scheduled:silentRefreshPending,
          calls:fixtureCalls.slice(start).map(call=>call.command),status:snapshot.steamPlan?.items?.[0]?.status}));
      };
      try {
        // Simulate an external Steam deletion while the editor is in the background.
        syncSteamRuntimeWatch();
        check(steamRuntimeWatchOpened,'Fixture must finish the initial workspace open before the external deletion');
        Object.defineProperty(document,'hasFocus',{configurable:true,value:()=>false});
        window.dispatchEvent(new Event('blur'));
        fixtureSnapshot=changed;
        await new Promise(resolve=>setTimeout(resolve,300));
        check(observed().length===0&&membership.textContent==='已加入','Background library polled Steam or changed the editor');
      } finally {
        if(focusDescriptor)Object.defineProperty(document,'hasFocus',focusDescriptor);
        else delete document.hasFocus;
        window.dispatchEvent(new Event('focus'));
      }
      await waitUntil(()=>membership.textContent==='未加入');
      check(observed().length===1&&mergedGames().length===1&&editDraft===liveDraft&&!isVisuallyPresent(remove)&&
        !fixtureCalls.slice(start).some(call=>['deleteFromSteam','commit','removeGame','closeSteam'].includes(call.command)),
        'Returning to the library did not reconcile the external removal read-only');
      fixtureSnapshot={...changed,steamPlan:{...changed.steamPlan,items:[{...game,status:'already-in-steam'}]}};
      applyLibrarySnapshot(structuredClone(fixtureSnapshot));
      snapshot=normalizeWorkspaceSnapshot(changed,snapshot);
      focusWorkspaceElement(remove);renderLibrary();
      check(membership.textContent==='未加入'&&!isVisuallyPresent(remove)&&document.activeElement!==remove&&editDraft===liveDraft,
        'List render left the old Steam action or replaced the open draft');
      const primaryChanged=structuredClone(fixtureSnapshot);
      primaryChanged.library.games[0].primaryExecutable='G:/Fixture/Games/Portal/New.exe';
      snapshot=normalizeWorkspaceSnapshot(primaryChanged,snapshot);renderLibrary();
      check(membership.textContent==='未确认'&&!isVisuallyPresent(remove),'Stale plan authorized the old executable after inventory changed');
      check(repair.disabled,'Stale plan authorized artwork sync for the old executable');
    } finally { closeEdit(); }`);

  await test('batch-artwork-repair-only-uses-confirmed-unchanged-steam-cards', `
    const game=structuredClone(fixtureGame),key=keyFor(game);
    const manual={...game,gameDirectory:'G:/Fixture/Games/Manual',primaryExecutable:'G:/Fixture/Games/Manual/Game.exe'};
    const manualKey=keyFor(manual),button=$('#update-steam-artwork-button');
    const make=()=>({dataRoot:'G:/Fixture/Data',config:{roots:[],automaticScrapingEnabled:false,manualBuckets:{[manualKey]:{bucket:'in-steam'}}},
      library:{games:[game,manual]},manualOverrides:{items:{}},steamAccounts:fixtureSteamAccounts,
      steamPlan:{items:[{...game,status:'already-in-steam',shortAppId:'3139388963'},{...manual,status:'ready-not-selected'}],summary:{}}});
    const wait=async predicate=>{
      const until=performance.now()+2500;
      while(!predicate()&&performance.now()<until)await new Promise(resolve=>setTimeout(resolve,15));
      check(predicate(),'Batch artwork request did not settle');
    };
    const writes=()=>fixtureCalls.filter(c=>c.command==='refreshSteamArtwork'||c.command==='closeSteam');
    const open=(next,keys)=>{
      fixtureSnapshot=next;applyLibrarySnapshot(structuredClone(next));activeTab='in-steam';
      selectedSteamDirectories=new Set(keys);renderLibrary();fixtureCalls.length=0;
    };
    try{
      open(make(),[manualKey]);
      check(button.disabled&&category(mergedGames().find(row=>keyFor(row)===manualKey))==='in-steam','Manual grouping hid the card or authorized a Steam repair');
      open(make(),[key,manualKey]);
      check(!button.disabled&&button.textContent.includes('已选1个'),'Mixed selection did not count only confirmed cards');
      button.click();await wait(()=>writes().length===1&&!steamArtworkRequestInFlight);
      check(JSON.stringify(writes()[0].arguments.selectedGameDirectories)===JSON.stringify([key]),'Manual classification added an unconfirmed repair target');
      check(JSON.stringify(writes()[0].arguments.expectedArtworkPrimaries)===JSON.stringify([{gameDirectory:key,
        primaryExecutable:normalizedUiPath(game.primaryExecutable)}]),'Batch artwork dropped the confirmed primary at the Host boundary');
      closeSteamAddNotice();
      open(make(),[key]);window.fixtureHoldSteamPreflight=true;
      button.click();await wait(()=>Boolean(window.fixtureReleaseSteamPreflight));
      const replacement=make();replacement.steamPlan.items[0].shortAppId='2256943197';
      applyLibrarySnapshot(replacement);window.fixtureReleaseSteamPreflight();delete window.fixtureReleaseSteamPreflight;
      await wait(()=>!steamArtworkRequestInFlight);
      check(writes().length===0,'Replacement shortcut received the old repair request');
      open(make(),[key]);window.fixtureSteamPreflight={steamRunning:true,steamClient:{pid:7261,birth:'1234',powerGeneration:'1',powerSequence:'0',powerSerial:'0'}};
      button.click();await wait(()=>!$('#confirm-modal').classList.contains('hidden'));
      applyLibrarySnapshot({...make(),steamRemovalViewStale:true});$('#confirm-confirm').click();
      await wait(()=>!steamArtworkRequestInFlight);
      check(writes().length===0,'Unconfirmed membership triggered shutdown or repair after confirmation');
    }finally{
      delete window.fixtureHoldSteamPreflight;window.fixtureReleaseSteamPreflight?.();delete window.fixtureReleaseSteamPreflight;
      delete window.fixtureSteamPreflight;if(!$('#confirm-modal').classList.contains('hidden'))closeConfirm(false);
    }
  `);

  await test('saving-local-cover-offers-explicit-single-card-steam-sync', `
    const game={...structuredClone(fixtureGame)};
    const plan={...game,status:'already-in-steam',gridDirectory:'G:/FixtureSteam/userdata/2/config/grid',shortAppId:'3139388963',longAppId:'13483572925541908480',
      artwork:{tall:{present:false},long:{present:false},hero:{present:false}}};
    fixtureSnapshot={dataRoot:'G:/Fixture/Data',config:{roots:[],automaticScrapingEnabled:false},library:{games:[game]},manualOverrides:{items:{}},
      steamPlan:{items:[plan],summary:{}},steamAccounts:{accounts:[]},steamArtworkViewStale:false};
    applyLibrarySnapshot(structuredClone(fixtureSnapshot));activeTab='in-steam';renderLibrary();openEdit(mergedGames()[0]);await frames();
    fixtureCalls.length=0;
    artworkDraft.cover={state:'set',asset:{file:'G:/Fixture/Cover.jpg'}};artworkDraft.dirty.cover=true;
    $('#edit-save-content').click();
    for(let i=0;i<25&&$('#confirm-modal').classList.contains('hidden');++i)await frames();
    check(fixtureCalls.some(call=>call.command==='saveEditor'),'Local cover was not saved');
    check(!$('#confirm-modal').classList.contains('hidden')&&!fixtureCalls.some(call=>call.command==='refreshSteamArtwork'),
      'Steam write was not explicitly gated: '+JSON.stringify({calls:fixtureCalls.map(call=>call.command),focused:document.hasFocus(),queued:confirmationQueue.length,notice:$('#library-notice').textContent}));
    $('#confirm-confirm').click();await frames();
    const requests=fixtureCalls.filter(call=>call.command==='refreshSteamArtwork');
    check(requests.length===1&&requests[0].arguments.selectionMode==='all-steam-accounts'&&
      JSON.stringify(requests[0].arguments.selectedGameDirectories)===JSON.stringify([game.gameDirectory])&&
      requests[0].arguments.expectedPrimaryExecutable===game.primaryExecutable&&
      !requests[0].arguments.forceCloseSteam,'Save synced a wrong card or requested unnecessary shutdown');
    if(editorOpen())closeEdit();`);


  await test('verified-steam-identity-is-independent-of-artwork-and-candidate-numbers', `
    const steam={status:'needs-minimum-artwork',steamStoreAppId:620,identityStatus:'verified',steamVerificationStatus:'steam-verified'};
    check(isSteamReady({steam}),'Verified identity was gated by artwork');
    check(!isSteamReady({steam:{...steam,identityStatus:'unverified'}}),'Unverified numeric candidate classified as identified');
    check(!isSteamReady({steam:{...steam,steamVerificationStatus:'network-pending'}}),'Network-pending candidate classified as identified');
    check(!isSteamReady({steam:{...steam,steamStoreAppId:''}}),'Cleared ID restored by old verification status');`);
  if(identityCorpus) await test('entire-actual-local-corpus-keeps-verified-steam-identities-recognized-without-artwork', `
    if(editorOpen())closeEdit();fixtureSnapshot=structuredClone(actualLocalIdentitySnapshot);
    applyLibrarySnapshot(structuredClone(fixtureSnapshot));const games=mergedGames();check(games.length>=40,'Full local scan missing in actual UI');
    const verified=games.filter(game=>!isNativeSteamGame(game)&&game.steam?.steamVerificationStatus==='steam-verified'&&game.steam?.identityStatus==='verified');
    check(verified.length>=20,'Too few live Steam-verified games in UI corpus');
    const wrong=verified.filter(game=>category(game)!=='not-in-steam');
    check(wrong.length===0,'Verified SteamID was displayed as unidentified: '+JSON.stringify(wrong.map(g=>({exe:g.primaryExecutable,status:g.steam?.status,category:category(g)}))));
    activeTab='not-in-steam';renderLibrary();await frames();
    for(const game of verified)check(libraryCards().some(card=>normalizedUiPath(card.dataset.executable)===normalizedUiPath(game.primaryExecutable)),'Verified game missing from recognized page');`);
  assert(!requestedCase || cases.length===1, 'Unknown or unavailable collection case: '+requestedCase);
  const uiErrors=await evaluate(`fixtureCalls.filter(call=>call.command==='uiError')`);
  cases.push({name:'complete-shipping-UI-has-no-unhandled-errors',passed:uiErrors.length===0,...(uiErrors.length?{errors:uiErrors}:{})});
  const report={allPassed:cases.every(item=>item.passed),caseCount:cases.length,cases,realBrowserUsed:true,
    nativeBridge:'fixture-only',realSteamFilesModified:false,realGamesLaunched:false};
  fs.writeFileSync(path.join(root,'summary.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify(report,null,2));console.log('REPORT='+path.join(root,'summary.json'));
  if(!report.allPassed)process.exitCode=1;
} finally {
  socket?.close();for(const item of waiting.values()){clearTimeout(item.timer);item.reject(new Error('Browser test closing'));}
  server.close();browser.kill();await sleep(150);fs.closeSync(log);
}
