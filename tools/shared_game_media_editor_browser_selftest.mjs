import fs from'node:fs';import path from'node:path';import{createRequire}from'node:module';
const out=process.argv[2];if(!out)throw Error('validation directory required');const root=path.resolve(out,'..');
const selection=process.argv[4];if(selection&&(!process.argv[3]||!['--playback-popup','--wallpaper-mode'].includes(selection)))throw Error('unsupported editor scenario selection');
const popupHeight=Number(process.env.YMCC_PLAYBACK_POPUP_HEIGHT||720);if(![720,800].includes(popupHeight))throw Error('unsupported playback popup height');
const require=createRequire('C:/Users/DaVe/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/package.json');const{chromium}=require('playwright');const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});const page=await browser.newPage({hasTouch:Boolean(selection)});page.setDefaultTimeout(12000);const errors=[],results=[];page.on('pageerror',e=>errors.push(e.message));let checks=0;const check=(ok,label)=>{checks++;if(!ok)throw Error(label);};
// Optional explicit source input makes this existing consumer self-contained.
// With no override, retain the original local preview-server contract.
if(process.argv[3]){
 const ui=path.resolve(path.dirname(process.argv[3])),samples='G:/YeManCC-Work/Build/Tasks/YMCC-Decky-SharedWallpaper-20261017/preview';
 const oldPlayback="if(args.action==='playback')media.playback={start:args.start,end:args.end,fit:args.fit};";
 const fixtureSource=fs.readFileSync(path.join(samples,'library-fixture.js'),'utf8');
 if(!fixtureSource.includes(oldPlayback))throw Error('preview fixture playback contract changed');
 const fixture=fixtureSource.replace(oldPlayback,"if(args.action==='playback'){media.playback={start:args.start,end:args.end,fit:args.fit};if(args.startMode==='from-start')media.playback.startMode=args.startMode;}")
   .replace('const listeners=new Set();', "const listeners=new Set();window.playbackFeedbackTrace=[];window.fixtureEditorReply=data=>{for(const listener of listeners)listener({data});};window.enablePlaybackFeedback=()=>fixtureEditorReply({kind:'event',event:'library-playback-feedback'});")
   .replace("const command=message.command,args=message.arguments||{};let result;", "const command=message.command,args=message.arguments||{};let result;if(command==='libraryPlaybackFeedback'){playbackFeedbackTrace.push({sequence:args.sequence,committed:args.committed});return;}if(command==='mediaEdit'&&args.action==='playback'){playbackFeedbackTrace.push('write');if(window.__LIBRARY_H5_FIXTURE__.rejectPlayback){queueMicrotask(()=>{for(const listener of listeners)listener({data:{kind:'response',id:message.id,ok:false,error:'fixture rejected playback write'}});});return;}}");
 await page.route('http://127.0.0.1:13139/**',route=>{
  const name=path.basename(new URL(route.request().url()).pathname)||'index.html';
  if(['index.html','library','app.js','styles.css'].includes(name)){
   const file=name==='library'?'index.html':name;let body=fs.readFileSync(path.join(ui,file));
   if(file==='index.html')body=Buffer.from(body.toString('utf8').replace('</head>','<script>'+fixture+'</script></head>'));
   return route.fulfill({contentType:file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html; charset=utf-8',body});
  }
  if(['cover.jpg','header.jpg','wallpaper.jpg','sample.mp4'].includes(name)){
   const bytes=fs.readFileSync(path.join(samples,name)),range=route.request().headers()['range'];
   if(name==='sample.mp4'&&range){const m=/^bytes=(\d+)-(\d*)$/.exec(range);if(m){const start=Number(m[1]),end=Math.min(bytes.length-1,m[2]?Number(m[2]):bytes.length-1);
    if(start<=end&&start<bytes.length)return route.fulfill({status:206,contentType:'video/mp4',headers:{'Accept-Ranges':'bytes','Content-Range':`bytes ${start}-${end}/${bytes.length}`},body:bytes.subarray(start,end+1)});
    return route.fulfill({status:416,headers:{'Content-Range':`bytes */${bytes.length}`},body:''});}}
   return route.fulfill({contentType:name.endsWith('.mp4')?'video/mp4':'image/jpeg',body:bytes});
  }
  return route.fulfill({status:404,body:''});
 });
}
fs.mkdirSync(out,{recursive:true});fs.mkdirSync(path.join(root,'preview'),{recursive:true});
try{
 if(selection==='--wallpaper-mode'){
  await page.setViewportSize({width:1280,height:popupHeight});
  await page.goto('http://127.0.0.1:13139/library/');
  await page.evaluate(()=>{document.hasFocus=()=>true;window.dispatchEvent(new Event('focus'));});
  await page.waitForFunction(()=>selectedActionGame?.gameMedia?.key==='steam-570'&&!$('#edit-modal').classList.contains('hidden'));
  await page.evaluate(()=>{
   const bridge=chrome.webview,post=bridge.postMessage;
   window.modeProbe={writes:[]};
   bridge.postMessage=function(message){
    if(message.command==='mediaEdit'&&message.arguments.action==='mode'){
     modeProbe.writes.push(structuredClone(message));playbackFeedbackTrace.push('write');return;
    }
    return post.call(this,message);
   };
   window.stageMode=(wallpaperMode,modeExplicit)=>{
    playbackFeedbackTrace.length=0;modeProbe.writes.length=0;
    const entry={...selectedActionGame.gameMedia,wallpaperMode,modeExplicit};
    snapshot.gameMedia.entries[entry.key]=selectedActionGame.gameMedia=entry;
    presentSharedWallpaperEditor();
   };
   window.replyMode=(override={},reject=false)=>{
    const {id,arguments:args}=modeProbe.writes[0];
    const result={...args,bindingRevision:args.bindingRevision+1,wallpaperMode:args.mode,modeExplicit:true,...override};
    fixtureEditorReply(reject?{kind:'response',id,ok:false,error:'fixture rejected stale media revision'}:{kind:'response',id,ok:true,result});
   };
   enablePlaybackFeedback();
  });
  const stage=(mode='dynamic',explicit=true)=>page.evaluate(([mode,explicit])=>stageMode(mode,explicit),[mode,explicit]);
  const button=mode=>page.locator('[data-shared-wallpaper-mode="'+mode+'"]');
  const act=action=>page.evaluate(action=>{lastDirectionalActionAt=0;controllerBackLastAt=0;return routeWorkspaceAction(action,true);},action);
  const trace=()=>page.evaluate(()=>structuredClone(playbackFeedbackTrace));
  const show=async mode=>{check(await button(mode).getAttribute('aria-pressed')==='true','Wrong presented mode: '+mode);};
  const events=async(want,label)=>{
   const rows=await trace(),names=rows.map(row=>typeof row==='string'?row:row.committed?'commit':'begin');
   check(JSON.stringify(names)===JSON.stringify(want),label+': '+JSON.stringify(rows));
   if(want.includes('commit'))check(rows[0].sequence===rows.at(-1).sequence,label+' sequence');
   results.push({label,events:names});
  };
  const reply=async(override={},reject=false)=>{
   await page.evaluate(([override,reject])=>replyMode(override,reject),[override,reject]);
   await page.waitForFunction(()=>!sharedWallpaperBusy&&!sharedWallpaperPreviewChoice);
  };
  const focus=mode=>button(mode).focus();
  const select=async mode=>{await focus(mode);check(await act('accept')===0,'Mode A must not issue a generic confirmation');};

  await stage();await page.locator('#artwork-wallpaper-preview').focus();
  check(await act('navigate-down')===1,'From preview there must be one real direction cue');
  check(await page.evaluate(()=>document.activeElement.matches('[data-shared-wallpaper-mode]')),'Direction did not reach the mode row');
  if(!await button('static').evaluate(node=>node===document.activeElement))check(await act('navigate-left')===1,'Mode row left did not navigate');
  check(await button('static').evaluate(node=>node===document.activeElement),'Direction did not reach static');
  check(await act('accept')===0,'Static A emitted a generic confirmation');
  await events(['begin','write'],'pending static');await show('static');
  await act('accept');await events(['begin','write'],'duplicate input while saving');
  await reply();await events(['begin','write','commit'],'one controller confirmation');await show('static');
  await page.evaluate(()=>replyMode());await events(['begin','write','commit'],'duplicate receipt');

  await stage('static');await select('static');await events([],'already saved same mode');
  await stage('static',false);await select('static');await events(['write'],'legacy same selection still persists');
  await reply();await events(['write'],'legacy same selection has no confirmation');
  await stage('static');await button('dynamic').tap();await events(['begin','write'],'trusted touch');
  await reply();await events(['begin','write','commit'],'one touch confirmation');await show('dynamic');
  await stage();await button('static').click();await reply();await events(['write'],'mouse saves without touch feedback');

  for(const [label,override,reject] of [
   ['stale revision rejected',{},true],['wrong mode',{wallpaperMode:'dynamic'}],['wrong binding',{key:'steam-620'}],
   ['wrong AppID',{appId:620}],['wrong revision',{bindingRevision:0}],['receipt did not persist explicit mode',{modeExplicit:false}],
   ['legacy receipt without explicit mode',{modeExplicit:undefined}]
  ]){
   await stage();await select('static');await reply(override,reject);await events(['begin','write'],label);
   if(label!=='legacy receipt without explicit mode')await show('dynamic');
  }
  for(const [label,mode,explicit,bump] of [
   ['matching snapshot before receipt','static',true,1],['same revision conflicting mode','dynamic',true,1],
   ['same revision conflicting explicitness','static',false,1],['superseded receipt','dynamic',true,2]
  ]){
   await stage();await select('static');
   await page.evaluate(([mode,explicit,bump])=>{
    const next=structuredClone(snapshot),key=selectedActionGame.gameMedia.key;
    const row=next.gameMedia.entries[key];row.wallpaperMode=mode;row.modeExplicit=explicit;row.bindingRevision+=bump;
    applyLibrarySnapshot(next);
   },[mode,explicit,bump]);
   await reply();await events(label.startsWith('matching')?['begin','write','commit']:['begin','write'],label);
   await show(mode);
  }
  await stage();await select('static');await page.evaluate(()=>window.dispatchEvent(new Event('blur')));
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await reply();await events(['begin','write'],'focus return cannot revive receipt');
  await stage();await select('static');
  check(await page.evaluate(()=>{const select=$('#edit-bucket-select'),state=upgradeWorkspaceSelect(select);const opened=openWorkspaceDropdown(state);closeWorkspaceDropdown();return opened;}),'Editor dropdown did not open');
  await reply();await events(['begin','write'],'opened and closed editor dropdown');
  await stage('static');await select('dynamic');
  await page.locator('#shared-wallpaper-playback-open').click();
  check(await page.locator('#shared-wallpaper-playback-modal').isVisible(),'Playback did not cover the editor');await act('back');
  await reply();await events(['begin','write'],'opened and closed covering playback popup');
  await stage();await select('static');
  await page.evaluate(()=>{const game=selectedActionGame;closeEdit();openEdit(game);});
  await reply();await events(['begin','write'],'same card reopened before receipt');
  await stage();await select('static');
  await page.evaluate(()=>{
   const original=structuredClone(snapshot);
   applyLibrarySnapshot({...original,dataRoot:'G:/Fixture/OtherRoot'});
   applyLibrarySnapshot(original);
  });
  await reply();await events(['begin','write'],'data root round trip');
  await stage();await select('static');
  await page.evaluate(()=>{selectedActionGame.gameMedia={...selectedActionGame.gameMedia,key:'exe-other-binding',appId:0};});
  await reply();await events(['begin','write'],'same card with a different binding');
  check(await page.evaluate(()=>selectedActionGame.gameMedia.key==='exe-other-binding'),'Old receipt replaced the editor binding');
  check(errors.length===0,'Page errors: '+errors.join('; '));
  fs.writeFileSync(out+'/editor-wallpaper-mode-results.json',JSON.stringify({ok:true,selector:selection,viewport:{width:1280,height:popupHeight},checks,errors,results},null,2));
 }else
 if(selection==='--playback-popup'){
  await page.setViewportSize({width:1280,height:popupHeight});
  await page.goto('http://127.0.0.1:13139/library/');
  await page.evaluate(()=>{document.hasFocus=()=>true;window.dispatchEvent(new Event('focus'));});
  const launch=page.locator('#shared-wallpaper-playback-open'),popup=page.locator('#shared-wallpaper-playback-modal');
  const trigger=name=>popup.locator(`[data-select-id="shared-wallpaper-${name}"] .workspace-dropdown-trigger`);
  const visibleList=page.locator('.workspace-dropdown-menu.is-open');
  const focused=loc=>loc.evaluate(node=>document.activeElement===node);
  const pad=action=>page.evaluate(action=>window.dispatchEvent(new CustomEvent('workspace-action',{detail:action})),action);
  const fields=()=>page.evaluate(()=>structuredClone(__LIBRARY_H5_FIXTURE__.snapshot.gameMedia.entries['steam-570'].playback));
  const idle=()=>page.waitForFunction(()=>!sharedWallpaperBusy&&!sharedWallpaperActivePlayback&&!sharedWallpaperPendingPlayback.size);
  const trace=()=>page.evaluate(()=>playbackFeedbackTrace.splice(0));
  const once=(rows)=>rows.length===3&&rows[0].committed===false&&rows[1]==='write'&&rows[2].committed===true&&rows[0].sequence===rows[2].sequence;
  const choose=async(name,label)=>{await trigger(name).click();await visibleList.getByRole('option',{name:label,exact:true}).click();};
  await page.waitForFunction(()=>document.querySelector('#artwork-wallpaper-preview video')?.currentTime>8.25);
  check(!await popup.isVisible(),'no playback form before explicit open');
  const controls=page.locator('.shared-wallpaper-modes button');
  const controlRects=()=>controls.evaluateAll(buttons=>buttons.map(button=>{
   const {x,y,width,height}=button.getBoundingClientRect();
   return {x,y,width,height,hit:button.contains(document.elementFromPoint(x+width/2,y+height/2))};
  }));
  const refreshWallpaper=(mode,active=false)=>page.evaluate(({mode,active})=>{
   const entry=selectedActionGame.gameMedia;
   entry.wallpaperMode=mode;
   snapshot.mediaDownloads=active?{active:{[entry.key]:{phase:'downloading',bytes:4,totalBytes:10}}}:{};
   renderSharedWallpaperPreview();
  },{mode,active});
  await launch.scrollIntoViewIfNeeded();
  const fixedRects=await controlRects();
  check(fixedRects.length===3&&fixedRects.every(rect=>rect.hit),'all three controls are visible and hit-testable');
  await refreshWallpaper('dynamic',true);
  check(await page.locator('#shared-wallpaper-download-status').getAttribute('data-status')==='downloading'&&await page.locator('#shared-wallpaper-download-status').isVisible(),'download progress is visible alongside the controls');
  check(JSON.stringify(await controlRects())===JSON.stringify(fixedRects),'download progress moved or covered wallpaper controls');
  const {x,y,width,height}=fixedRects[2];
  await page.mouse.move(x+width/2,y+height/2);
  await page.mouse.down();
  await refreshWallpaper('static');
  check(JSON.stringify(await controlRects())===JSON.stringify(fixedRects),'static refresh moved or hid wallpaper controls');
  await page.mouse.up();
  check(await popup.isVisible()&&await focused(trigger('start-mode')),'playback click was lost during the change to static');
  await refreshWallpaper('dynamic',true);
  await refreshWallpaper('static');
  check(await popup.isVisible()&&await focused(trigger('start-mode')),'refresh closed the playback dialog or stole its focus');
  await popup.getByRole('button',{name:'返回',exact:true}).click();
  check(!await popup.isVisible()&&await focused(launch),'closing playback settings returns focus in static mode');
  await refreshWallpaper('dynamic');
  await page.locator('#artwork-wallpaper-preview').focus();await pad('navigate-down');await pad('navigate-right');
  await page.waitForTimeout(180);await pad('navigate-right');check(await focused(launch),'controller navigation reaches playback from the wallpaper');
  await pad('accept');check(await popup.isVisible()&&await focused(trigger('start-mode')),'A opens the real modal and focuses playback form');
  check((await trigger('start-mode').innerText()).includes('随机播放'),'legacy row opens as random');
  await page.evaluate(()=>enablePlaybackFeedback());
  await pad('accept');await visibleList.getByRole('option',{name:'随机播放'}).waitFor();
  await page.waitForFunction(()=>document.activeElement?.matches('.workspace-dropdown-option[aria-selected=true]'));
  await pad('back');check(!await visibleList.isVisible()&&await popup.isVisible()&&await focused(trigger('start-mode')),'first B closes only the list and restores its trigger');
  await pad('accept');await page.waitForFunction(()=>document.activeElement?.matches('.workspace-dropdown-option[aria-selected=true]'));
  await pad('navigate-down');await pad('accept');
  await idle();
  check(once(await trace()),'controller selection did not publish exactly one committed result after its write');
  check((await fields()).startMode==='from-start'&&(await fields()).start===8,'from-start persists without overwriting the random intro');
  check(await trigger('skip').isDisabled(),'from-start visibly disables the ignored intro setting');
  const current=await page.locator('#artwork-wallpaper-preview video').evaluate(v=>v.currentTime);
  check(current<3,'the editing preview really sought to the start');
  await page.screenshot({path:root+'/preview/editor-playback-popup-1280x'+popupHeight+'.png'});
  await page.waitForTimeout(120);await pad('navigate-down');check(await focused(trigger('length')),'controller skips the disabled intro setting');
  await pad('back');check(!await popup.isVisible()&&await focused(launch)&&await page.locator('#edit-modal').isVisible(),'second-level B returns to the wallpaper button');
  await launch.click();await page.evaluate(()=>{__LIBRARY_H5_FIXTURE__.latency=120;});
  await choose('length','60 秒');await popup.getByRole('button',{name:'返回',exact:true}).tap();
  await idle();check(!await popup.isVisible()&&(await fields()).end===68,'touch back closes the popup while its accepted write continues');
  const closed=await trace();check(closed.length===2&&closed[0].committed===false&&closed[1]==='write','a late save confirmed after popup close');
  await page.evaluate(()=>{const game=mergedGames().find(g=>!g.mediaOnly);closeEdit();openEdit(game);});
  await launch.click();check((await trigger('start-mode').innerText()).includes('从头播放')&&(await trigger('length').innerText()).includes('60 秒'),'saved form and duration load again when the game is reopened');
  await page.evaluate(()=>{__LIBRARY_H5_FIXTURE__.rejectPlayback=true;});
  await choose('start-mode','随机播放');await idle();
  check((await fields()).startMode==='from-start'&&(await trigger('start-mode').innerText()).includes('从头播放')&&await popup.getByRole('status').isVisible(),'rejected save restores the persisted selection and reports failure in the modal');
  const rejected=await trace();check(rejected.length===2&&rejected[0].committed===false&&rejected[1]==='write','rejected playback returned a committed result');
  await page.evaluate(()=>{__LIBRARY_H5_FIXTURE__.rejectPlayback=false;});
  await trigger('start-mode').tap();await visibleList.getByRole('option',{name:'随机播放',exact:true}).tap();await idle();
  check(once(await trace()),'touch selection did not publish the same committed result as the controller');
  const random=await fields();check(!('startMode' in random)&&random.start===8&&random.end===68&&random.fit==='cover'&&!await trigger('skip').isDisabled(),'explicit random restores the old trim and fit with legacy-compatible storage');
  await choose('start-mode','随机播放');await idle();check((await trace()).length===0,'reselecting the current option started feedback or a write');
  await page.evaluate(()=>{__LIBRARY_H5_FIXTURE__.latency=250;});
  await choose('length','90 秒');
  await page.evaluate(()=>{window.dispatchEvent(new Event('blur'));window.dispatchEvent(new Event('focus'));});
  await idle();
  const blurred=await trace();check(blurred.length===2&&blurred[0].committed===false&&blurred[1]==='write'&&(await fields()).end===98,'returning focus revived the old save feedback');
  await page.evaluate(()=>{__LIBRARY_H5_FIXTURE__.latency=400;});
  await choose('length','120 秒');await choose('length','60 秒');await idle();
  const superseded=await trace();
  check(superseded.length===5&&superseded[0].committed===false&&superseded[1]==='write'&&superseded[2].committed===false&&superseded[3]==='write'&&superseded[4].committed===true&&superseded[2].sequence===superseded[4].sequence&&(await fields()).end===68,'a superseded selection confirmed or prevented its successor');
  check(errors.length===0,'no unexpected browser exception');
  fs.writeFileSync(out+'/editor-playback-popup-results.json',JSON.stringify({ok:true,selector:selection,viewport:{width:1280,height:popupHeight},checks,errors,scope:'Production editor UI and real video in isolated Edge; semantic controller events and fixture native persistence.'},null,2));
  console.log('EDITOR_PLAYBACK_POPUP_OK '+checks);
 }else{
 for(const viewport of [{width:1440,height:1100},{width:1920,height:1080},{width:1280,height:800},{width:1280,height:720},{width:1024,height:640}]){
  await page.setViewportSize(viewport);await page.goto('http://127.0.0.1:13139/library/');if(process.argv[3])await page.evaluate(()=>{document.hasFocus=()=>true;window.dispatchEvent(new Event('focus'));});await page.locator('#edit-modal:not(.hidden)').waitFor();await page.waitForFunction(()=>document.querySelector('#artwork-cover-preview img')?.naturalWidth>0&&document.querySelector('#artwork-wallpaper-preview video')?.currentTime>8.25);
  const layout=await page.evaluate(()=>{const box=id=>{const r=document.querySelector(id).getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,right:r.right,bottom:r.bottom};};return {headerControls:[...document.querySelectorAll('.shared-wallpaper-modes .button:not(.hidden)')].map(n=>{const r=n.getBoundingClientRect();return {label:n.textContent.trim(),top:r.top,bottom:r.bottom,height:r.height,left:r.left,right:r.right};}),cover:box('#artwork-cover-preview'),long:box('#artwork-long-preview'),wallpaper:box('#artwork-wallpaper-preview'),settings:box('.shared-wallpaper-settings'),wallpaperFrame:box('.artwork-pane[data-artwork-type=wallpaper]'),staticButton:box('[data-shared-wallpaper-mode=static]'),extraArtworkFrames:document.querySelectorAll('.artwork-preview-frame').length,artworkBorders:[...document.querySelectorAll('.edit-artwork-panel,.edit-artwork-panel .artwork-pane,.edit-artwork-panel .artwork-dropzone')].map(n=>getComputedStyle(n).borderTopWidth),imageFit:getComputedStyle(document.querySelector('#artwork-wallpaper-preview video')).objectFit,artworkPanel:box('.edit-artwork-panel'),coverPane:box('.artwork-pane[data-artwork-type=cover]'),longPane:box('.artwork-pane[data-artwork-type=long]'),wallpaperPane:box('.artwork-pane[data-artwork-type=wallpaper]'),artworkTitles:document.querySelectorAll('.edit-artwork-panel .artwork-pane h3').length,dialog:box('#edit-modal .edit-modal-card'),footer:box('#edit-modal .edit-actions'),title:document.querySelector('#edit-modal').innerText,scroll:document.querySelector('#edit-modal .edit-modal-card').scrollHeight,client:document.querySelector('#edit-modal .edit-modal-card').clientHeight};});
  check(Math.abs(layout.cover.width/layout.cover.height-2/3)<.01,'portrait retains2:3');check(Math.abs(layout.wallpaper.width-(layout.wallpaperFrame.width-20*layout.headerControls[0].height/42))<1&&Math.abs(layout.wallpaper.height-(layout.wallpaperFrame.height-20*layout.headerControls[0].height/42))<1,'wallpaper fits inside its single padded bubble');check(layout.imageFit==='cover','video preserves source proportions while filling');check(layout.settings.y>=layout.wallpaper.y&&layout.settings.bottom<=layout.wallpaper.bottom&&layout.settings.x>=layout.wallpaper.x&&layout.settings.right<=layout.wallpaper.right,'wallpaper toolbar sits inside its image');check(layout.artworkTitles===0,'three artwork headings removed');check(layout.extraArtworkFrames===0&&parseFloat(layout.artworkBorders[0])>0&&layout.artworkBorders.slice(1).every(w=>parseFloat(w)===0),'one outer border with three background bubbles and no inner image frames');check(Math.abs(layout.coverPane.y-layout.wallpaperPane.y)<.7&&Math.abs(layout.longPane.bottom-layout.wallpaperPane.bottom)<.7,'left artwork bubbles align with wallpaper at top and bottom');check(Math.abs(layout.cover.y-layout.wallpaper.y)<.7&&Math.abs(layout.long.bottom-layout.wallpaper.bottom)<.7,'actual cover and landscape image edges align with wallpaper');check([layout.coverPane,layout.longPane,layout.wallpaperPane].every(r=>r.x>=layout.artworkPanel.x&&r.y>=layout.artworkPanel.y&&r.right<=layout.artworkPanel.right&&r.bottom<=layout.artworkPanel.bottom),'all three bubbles stay inside the outer frame');check(layout.headerControls.length===3&&layout.headerControls.every(r=>r.right<=layout.settings.right&&r.left>=layout.settings.x),'three toolbar controls fit');check(layout.dialog.x>=0&&layout.dialog.right<=viewport.width+1&&layout.dialog.y>=0&&layout.footer.bottom<=viewport.height+1,'dialog and footer inside viewport');check(!layout.title.includes('游戏视觉')&&!layout.title.includes('指定封面、横版与壁纸'),'removed descriptive heading');check(layout.scroll<=layout.client+2,'no internal clipping or scrollbar');results.push({viewport,layout});
  await page.screenshot({path:root+'/preview/editor-'+viewport.width+'x'+viewport.height+'.png'});
 }
 await page.setViewportSize({width:1440,height:1100});await page.goto('http://127.0.0.1:13139/library/');if(process.argv[3])await page.evaluate(()=>{document.hasFocus=()=>true;window.dispatchEvent(new Event('focus'));});await page.locator('#edit-modal:not(.hidden)').waitFor();await page.locator('#shared-wallpaper-playback-open').click();await page.locator('[data-select-id="shared-wallpaper-length"] .workspace-dropdown-trigger').click();await page.getByRole('option',{name:'60 秒',exact:true}).click();await page.waitForFunction(()=>__LIBRARY_H5_FIXTURE__.snapshot.gameMedia.entries['steam-570'].playback.end===68);
 const remaining=await page.evaluate(()=>{const v=document.querySelector('#artwork-wallpaper-preview video'),p=__LIBRARY_H5_FIXTURE__.snapshot.gameMedia.entries['steam-570'].playback;return Math.max(1,Math.round(Math.min(v.duration,p.end)-p.start));});check(await page.locator('#shared-wallpaper-duration-hint').textContent()==='本片播放约 '+remaining+' 秒','duration label uses actual remaining clip metadata');
 await page.evaluate(()=>{__LIBRARY_H5_FIXTURE__.latency=80;const skip=document.getElementById('shared-wallpaper-skip'),length=document.getElementById('shared-wallpaper-length');skip.value='15';skip.dispatchEvent(new Event('change'));skip.value='5';skip.dispatchEvent(new Event('change'));length.value='30';length.dispatchEvent(new Event('change'));});
 await page.waitForFunction(()=>{const p=__LIBRARY_H5_FIXTURE__.snapshot.gameMedia.entries['steam-570'].playback;return p.start===5&&p.end===35;});check(true,'rapid changes save latest combined selection');
 await page.waitForFunction(()=>!sharedWallpaperBusy&&sharedWallpaperPendingPlayback.size===0);await page.locator('#shared-wallpaper-playback-back').click();await page.locator('[data-shared-wallpaper-mode="static"]').click();await page.waitForFunction(()=>document.querySelector('#artwork-wallpaper-preview img'));check(await page.locator('#shared-wallpaper-playback-open').isVisible(),'static mode keeps playback settings available');check(await page.locator('.shared-wallpaper-modes').isVisible(),'type selection remains available');await page.screenshot({path:root+'/preview/editor-static-1440x1100.png'});
 check(await page.locator('[data-shared-wallpaper-mode=static]').textContent()==='静态壁纸'&&await page.locator('[data-shared-wallpaper-mode=dynamic]').textContent()==='动态壁纸','wallpaper buttons use complete names');
 await page.evaluate(async()=>{const media=__LIBRARY_H5_FIXTURE__.snapshot.gameMedia.entries['steam-570'];media.wallpaperMode='static';media.asset=media.assets.static;media.previewUrl=media.staticPreviewUrl;document.querySelector('#edit-modal').classList.add('hidden');snapshot=await invoke('mediaState');editDraft=null;openEdit(mergedGames().find(game=>!game.mediaOnly));});
 await page.waitForFunction(()=>document.querySelector('#artwork-wallpaper-preview img')?.naturalWidth>0);check(await page.locator('[data-shared-wallpaper-mode=static]').getAttribute('aria-pressed')==='true','opening editor honors the saved static choice with cached video present');check(await page.locator('#artwork-wallpaper-preview video').count()===0,'saved static mode releases the video preview');check(await page.evaluate(()=>__LIBRARY_H5_FIXTURE__.snapshot.gameMedia.entries['steam-570'].wallpaperMode==='static'),'automatic preview never changes saved wallpaper choice');
 await page.evaluate(async()=>{const media=__LIBRARY_H5_FIXTURE__.snapshot.gameMedia.entries['steam-570'];delete media.assets.dynamic;media.dynamicPreviewUrl='';media.dynamicReady=false;document.querySelector('#edit-modal').classList.add('hidden');snapshot=await invoke('mediaState');editDraft=null;openEdit(mergedGames().find(game=>!game.mediaOnly));});
 await page.waitForFunction(()=>document.querySelector('#artwork-wallpaper-preview img')?.naturalWidth>0);check(await page.locator('[data-shared-wallpaper-mode=static]').getAttribute('aria-pressed')==='true','saved static choice remains usable when cached video is removed');check(await page.locator('#artwork-wallpaper-preview video').count()===0,'static fallback releases the old video');
 check(errors.length===0,'no page errors');fs.writeFileSync(out+'/editor-layout-browser-results.json',JSON.stringify({ok:true,checks,results,errors,scope:'actual production library HTML CSS and JS; fixture native transport, real official video and static art'},null,2));console.log('EDITOR_LAYOUT_BROWSER_OK '+checks);
 }
}catch(error){fs.writeFileSync(path.join(out,'failure-state.json'),JSON.stringify(await page.evaluate(()=>{const v=document.querySelector('#artwork-wallpaper-preview video');return {focused:document.hasFocus(),visibility:document.visibilityState,renderAllowed:libraryRenderAllowed(),video:v?{time:v.currentTime,paused:v.paused,readyState:v.readyState,duration:v.duration,error:v.error?.code,source:v.currentSrc}:null};}),null,2));await page.screenshot({path:root+'/preview/editor-layout-failure.png'});throw error;}finally{await browser.close();}
