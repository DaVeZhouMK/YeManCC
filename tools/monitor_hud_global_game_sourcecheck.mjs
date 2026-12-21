import fs from 'node:fs';import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const file='native/monitor_desktop_hud.h',s=fs.readFileSync(file,'utf8');const cases=[];
const stack=fs.readFileSync('native/monitor_hud_display_stack.h','utf8');
const mapping=fs.readFileSync('native/monitor_gamepad_overlay.h','utf8');
const composition=fs.readFileSync('native/monitor_gamepad_composition.h','utf8');
const main=fs.readFileSync('native/main.cpp','utf8');
const controller=fs.readFileSync('src/components/ControllerShortcutsCard.vue','utf8');
function check(name,test){assert(test,name);cases.push(name)}
check('global viewport fixed to display, no foreground/client tracking',s.includes('if(s.global){')&&s.includes('r=info.rcWork;')&&!s.includes('foregroundAnchor')&&!s.includes('externalClient'));
check('global no longer discards all foreground events',!s.includes('if(s->global||!s->hwnd'));
check('both local-global and game-bound carrier install event hooks',s.includes('try{hook();}')&&!s.includes('try{if(!global)hook();}'));
check('own HUD feedback events excluded',s.includes('hwnd==s->hwnd||IsChild(s->hwnd,hwnd)')&&stack.includes('WINEVENT_OUTOFCONTEXT|WINEVENT_SKIPOWNPROCESS'));
check('event changes coalesced into one window message',s.includes('if(!s->queued){s->queued=true;if(!PostMessageW'));
check('same-geometry foreground switch stays non-activating',stack.includes('SWP_NOMOVE|SWP_NOSIZE|SWP_NOACTIVATE')&&s.includes('hudstack::raise(s->hwnd)')&&mapping.includes('hudstack::raise(display,false)'));
check('same-geometry monitor raise is event or confirmed late global occlusion only',s.includes('hudplacement::needsRaise(s->global,raise,!raise&&s->global&&hudstack::foregroundOccludes(s->hwnd,foreground))')&&s.includes('s->queuedRaise=false;'));
check('a separate Lossless renderer is checked once per global monitor frame before a non-activating repair',
  s.includes('!geometryChanged&&!raise&&s->global&&!s->notice&&config.coveringLosslessOutput&&s->losslessCheckSeq!=sequence')&&
  /s->losslessCheckSeq=sequence;\s*coveringOutput=config\.coveringLosslessOutput\(s->hwnd,foreground\);\s*if\(!placementCurrent\(\)\|\|GetForegroundWindow\(\)!=foreground\)return;/.test(s)&&
  s.includes('if(coveringOutput||hudplacement::needsRaise(')&&
  s.includes('hudstack::foregroundOccludes(s->hwnd,coveringOutput?coveringOutput:foreground)')&&
  main.includes('live->identityGeneration==target->identityGeneration')&&
  main.includes('ymcc::monitorlossless::coveringOutput(foreground,target->game.pid,target->game.processCreated,current,')&&
  main.includes('ymcc::hudstack::foregroundOccludes(display,output)'));
check('repair checks both topmost styles, foreground overlap and bounded native Z-order',stack.includes('GetWindowLongPtrW(root,GWL_EXSTYLE)&WS_EX_TOPMOST')&&stack.includes('GetWindowLongPtrW(display,GWL_EXSTYLE)&WS_EX_TOPMOST')&&stack.includes('IntersectRect(&intersection,&hud,&game)')&&stack.includes('before&&count<128')&&stack.includes('GW_HWNDPREV'));
check('window geometry never becomes a new telemetry collector',!s.includes('HWiNFO')&&!s.includes('GetSystemTimes')&&!s.includes('PdhCollectQueryData'));
check('native timers are only the existing contact, radial fade and lease timers',
  (s.match(/SetTimer\(/g)||[]).length===(s.match(/SetTimer\((?:s->hwnd|hwnd),(?:holdTimer|radialFadeTimer|leaseTimer),/g)||[]).length&&!stack.includes('SetTimer('));
check('mapping shares the watcher and successful desktop-frame cadence, with no own timer',mapping.includes('hudstack::Watch displayWatch_')&&mapping.includes('hudstack::raiseEvent(event)')&&
  /if\(\(config\.visibleFramePlaced\|\|config\.windowShown\|\|redisplayed\)&&IsWindowVisible\(s->hwnd\)\)\{[^]*?if\(!placementCurrent\(\)\)return;\s*\}\s*if\(config\.visibleFramePlaced\)config\.visibleFramePlaced\(s->hwnd\);\s*\}/.test(s)&&
  main.includes('if(g_gamepadStatusOverlay.enabled())g_gamepadStatusOverlay.checkDesktopStack(monitor);')&&!mapping.includes('SetTimer('));
check('desktop and mapping share composition target setup, with one mapping fallback',
  s.includes('hudcomposition::attachRoot(')&&composition.includes('hudcomposition::attachRoot(')&&
  composition.includes('DXGI_ALPHA_MODE_PREMULTIPLIED')&&main.includes('ymcc::monitorgamepad::DisplayPath::DesktopComposition')&&
  mapping.includes('retireShownFrame();layeredFallback_=true;request(owner);')&&mapping.includes('composition_.reset();'));
check('coordinator seeds only the admitted identity and does not replay old input',main.includes('g_gamepadStatusOverlay.reconcilePower(g_hwnd,admitted')&&
  /Frame seedGamepadStatusFrame\([^)]*\) noexcept \{\s*(?:\/\/[^\n]*\s*)?return \{\};\s*\}/.test(main));
check('failed mapping recovery reuses a visible desktop frame once under its current power scope',
  s.includes('if(!positioned||!s->layout)')&&s.includes('s->ready&&s->armed&&s->expires>wallNow()')&&
  mapping.includes('return IsWindowVisible(monitor)&&!hudstack::foregroundOccludes(monitor,focused);')&&
  mapping.includes('return paintFailed_&&!desktopRetryUsed_;')&&
  mapping.includes('if(!useDesktopStack_||!power_[0]||!current_||!current_(power_))return;')&&
  mapping.includes('if(!monitor||!needsDesktopRecovery()||!monitorInFront(monitor,GetForegroundWindow()))return;')&&
  mapping.includes('if(!retryMonitor||!needsDesktopRecovery()||!monitorInFront(retryMonitor,GetForegroundWindow()))return;')&&
  mapping.includes('desktopRetryUsed_=true;paintFailed_=false;geometry_=true;'));
check('transition receipts are retained without logging individual input frames',
  main.includes('"desktop-hud-event", "monitor-gamepad-display", "screen-touchpads-state"')&&
  mapping.includes('if(newScope)report(DisplayReceipt::Admitted,scope);')&&
  mapping.includes('if(first)report(DisplayReceipt::FirstFrame,scope);')&&
  mapping.includes('report(DisplayReceipt::Withdrawn,prior);'));
check('disabled controller diagram does not change the mapping follow rule',controller.includes(":diagram-artwork=\"props.persona === 'disabled' ? 'legion-go-s' : undefined\"")&&/constexpr Appearance personaAppearance[^}]*}\s*return Appearance::Xbox;/.test(mapping));
const report={passed:cases.length,cases,actualGameAccepted:false,actualNativeWindowAccepted:false,cpuBenchmark:false};
const text=JSON.stringify(report,null,2);
const output=process.env.YMCC_PLACEMENT_TEST_REPORT;
if(output){
  const root=path.resolve(fileURLToPath(new URL('../../../../',import.meta.url)));
  const target=path.resolve(output);
  const relative=path.relative(root,target);
  const parts=relative.split(path.sep);
  assert.ok(relative&&relative!=='..'&&!relative.startsWith(`..${path.sep}`)&&!path.isAbsolute(relative),
    'Report must stay in the workspace');
  assert.ok(path.extname(target).toLowerCase()==='.json'&&parts.every(part=>
    !/[:*?<>|"\x00-\x1f]|[. ]$/.test(part)&&
    !/^(?:CON|PRN|AUX|NUL|COM[1-9\u00b9\u00b2\u00b3]|LPT[1-9\u00b9\u00b2\u00b3])(?:\.|$)/i.test(part)),
    'Expected an ordinary .json report path');
  let parent=root;
  assert.equal(path.relative(parent,fs.realpathSync.native(parent)),'','Workspace is redirected');
  for(const part of parts.slice(0,-1)){
    parent=path.join(parent,part);
    const entry=fs.lstatSync(parent);
    assert.ok(entry.isDirectory()&&!entry.isSymbolicLink()&&!path.relative(parent,fs.realpathSync.native(parent)),
      'Report parent is redirected');
  }
  fs.writeFileSync(target,text,{flag:'wx'});
}
console.log(text);
