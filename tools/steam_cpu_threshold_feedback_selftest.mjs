// Production SteamView, Dropdown, settings repository and gamepad engine; only IPC is in memory.
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {withHwinfoFixtureOutput,withFreshFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';
import {displayOwnerDirectory} from './boot_modes_fixture/harness.mjs';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const root=path.resolve(import.meta.dirname,'..');
const [requested,...extra]=process.argv.slice(2);
const usage='Usage: node tools/steam_cpu_threshold_feedback_selftest.mjs [absolute-fresh-directory]';
assert(!extra.length,usage);
if(requested==='--help')console.log(usage);
else if(requested===undefined)await scratch();
else{
 assert(path.isAbsolute(requested),usage);
 await withFreshFixtureOutput(requested,out=>scratch(out),{boundedOutput:true});
}
async function scratch(output){
 return withHwinfoFixtureOutput(null,'browser',async (dir,env)=>{
  const keys=['TEMP','TMP','TMPDIR','ESBUILD_TEMP_DIR'];
  const prior=keys.map(key=>process.env[key]);
  try{
   for(const key of keys)process.env[key]=dir;
   await run(output||dir,env,dir);
  }finally{
   keys.forEach((key,i)=>{if(prior[i]===undefined)delete process.env[key];else process.env[key]=prior[i];});
  }
 },{logCleanup:()=>{}});
}
async function run(out,env,dir){
const workspace=path.resolve(root,'../../..');
const runtime=displayOwnerDirectory(process.env.YMCC_UI_BROWSER_MODULE_DIR||path.join(workspace,'Testing/YMCC/Evidence/PowerPageLaunch-20261207/browser-deps'));
const load=createRequire(path.join(runtime,'_section-feedback.cjs'));
const driver=fs.realpathSync.native(load.resolve('playwright'));
displayOwnerDirectory(path.dirname(driver));
const {chromium}=load(driver);
const defaults=['monitor-historical-browser-20261213-intake/browsers','WakePasswordPw-20261207']
 .map(folder=>path.join(workspace,'Temp',folder,'chromium_headless_shell-1194/chrome-win/headless_shell.exe'));
const executablePath=process.env.YMCC_UI_BROWSER_EXE||defaults.find(file=>fs.existsSync(file));
assert(executablePath&&path.isAbsolute(executablePath),'Missing local headless browser');
displayOwnerDirectory(path.dirname(executablePath));
assert(fs.lstatSync(executablePath).isFile()&&!path.relative(executablePath,fs.realpathSync.native(executablePath)));

const preview=path.join(dir,'preview');
const templates=path.join(root,'tools/ymcc_sim/global/ui-navigation/templates');
fs.mkdirSync(preview);
for(const item of fs.readdirSync(templates,{withFileTypes:true})){
 if(item.isFile()&&(item.name==='build.mjs'||/\.(ts|css|vue)$/.test(item.name))){
  fs.copyFileSync(path.join(templates,item.name),path.join(preview,item.name),fs.constants.COPYFILE_EXCL);
 }
}
const ipcPath=path.join(preview,'memoryIpc.ts');
const ipc=fs.readFileSync(ipcPath,'utf8');
const ipcEntry='export async function invoke(cmd:string,args:any={}){';
assert.equal(ipc.split(ipcEntry).length,2,'Memory IPC insertion point');
// Add an opt-in fixture only to the disposable preview copy. Unarmed reads/writes
// use the stock preview so initialization is identical to the other UI fixtures.
const ipcHook=`
const thresholdKey='steamWallpaperDownloadCpuThreshold';
const cpuFixture={
 mode:'',writes:[] as any[],postReads:0,nextRead:false,
 releaseWrite:null as null|(()=>void),releaseRead:null as null|(()=>void),
 read:()=>JSON.parse(files.get(shortcutSettingsPath)!),
 install(doc:any){files.set(shortcutSettingsPath,JSON.stringify(doc));stamp++;},
 seed(){
  const doc=this.read();
  Object.assign(doc.ui,{[thresholdKey]:15,steamWallpaperPauseOnBattery:true,steamWallpaperBackgroundDownload:true,steamDynamicWallpaperEnabled:true,videoBatteryPause:false});
  doc.extensions.bootModes={schema:1,revision:7,boot:'global',current:'global',
   global:{steamWallpaper:{enabled:true,download:true,cpuThreshold:15}},
   scenes:{steam:{overrides:{steamWallpaper:{cpuThreshold:50}}}},presets:{}};
  this.install(doc);
 },
 async write(args:any){
  const before=args.baseline,next=JSON.parse(args.content);
  this.writes.push({before,next,powerScope:args.powerScope,powerPublicationRevision:args.powerPublicationRevision});
  await new Promise<void>(resolve=>{this.releaseWrite=()=>{this.releaseWrite=null;resolve();};});
  const disk=this.read();
  // Mirror the lock-time boot-owner rejection for this single changed owner.
  if(this.mode==='write-conflict'){
   disk.extensions.bootModes.revision++;
   disk.extensions.bootModes.global.steamWallpaper.download=false;
   this.install(disk);
  }
  if(JSON.stringify(before.extensions.bootModes)!==JSON.stringify(disk.extensions.bootModes))return {ok:false,content:''};
  if(this.mode==='receipt-mismatch')return {ok:true,content:JSON.stringify(disk)};
  // Merge the actual changed leaves, preserving a concurrent sibling edit.
  disk.ui.videoBatteryPause=true;
  disk.ui[thresholdKey]=next.ui[thresholdKey];
  disk.extensions.bootModes=next.extensions.bootModes;
  this.install(disk);
  this.nextRead=true;
  return {ok:true,content:JSON.stringify(disk),stamp:stamp+':1:1'};
 },
 async readAfterWrite(){
  this.nextRead=false;this.postReads++;
  await new Promise<void>(resolve=>{this.releaseRead=()=>{this.releaseRead=null;resolve();};});
  const disk=this.read();
  if(this.mode==='readback-conflict'){
   disk.ui[thresholdKey]=20;
   disk.extensions.bootModes.global.steamWallpaper.cpuThreshold=20;
   disk.extensions.bootModes.revision++;
   disk.ui.steamWallpaperBackgroundDownload=false;
   this.install(disk);
  }
  if(this.mode==='readback-failed')throw Error('content-read-failed');
  return JSON.stringify(disk);
 },
};
(window as any).__steamCpuThresholdFixture=cpuFixture;
`;
fs.writeFileSync(ipcPath,ipc.replace(ipcEntry,ipcHook+ipcEntry+`
 if(args.path===shortcutSettingsPath&&cpuFixture.mode){
  if(cmd==='fs.readTextFile'&&cpuFixture.nextRead)return cpuFixture.readAfterWrite();
  if(cmd==='settings.write')return cpuFixture.write(args);
 }
`));
const entryPath=path.join(preview,'entry.ts');
fs.appendFileSync(entryPath,'\n(window as any).__steamCpuReload=loadUiSettings;\n');
const {buildProductPreview}=await import(pathToFileURL(path.join(preview,'build.mjs')).href);
const {assets:site,receipt}=await buildProductPreview({sourceRoot:root,memoryOnly:true});
assert.equal(receipt.pass,true,'Production preview build');
const assets={'/product.html':'text/html','/product.js':'text/javascript','/product.css':'text/css'};
const server=createServer((req,res)=>{
 const name=new URL(req.url,'http://127.0.0.1').pathname;
 if(!Object.hasOwn(assets,name)){res.writeHead(404).end();return;}
 res.setHeader('Content-Type',assets[name]+'; charset=utf-8');
 res.end(site[name]);
});
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
const cases=[],failures=[];
const power=[3,2,10], ok=[{cue:'DefaultOk',document:'section-feedback',power}];
const key='steamWallpaperDownloadCpuThreshold';
let browser;
try{
 browser=await chromium.launch({headless:true,executablePath,env});
 for(const mode of ['match','write-conflict','receipt-mismatch','readback-conflict','readback-failed','section-roundtrip']){
  const page=await browser.newPage({viewport:{width:1280,height:720}}), pageErrors=[];
  page.on('pageerror',error=>pageErrors.push(error.message));
  page.setDefaultTimeout(6000);
  try{
   await page.goto('http://127.0.0.1:'+server.address().port+'/product.html?route=/steam&nativeWidth=1&sectionFeedback=1');
   await page.waitForFunction(()=>window.__previewReady);
   const seeded=await page.evaluate(async()=>{
    const f=window.__steamCpuThresholdFixture;
    f.seed();await window.__steamCpuReload();
    const state={phase:'ready',known:true,generation:3,suspendSerial:2,observedNotificationSequence:10,
      publicationRevision:10,notificationPending:false,hardwareWritesAllowed:true,inputReady:true,hibernateAvailable:true};
    window.__uiPowerFixture.state=state;window.__emitNativeEvent('power.lifecycleChanged',state);window.__sectionFeedback.start();
    return f.read();
   });
   await page.waitForFunction(stamp=>JSON.stringify(window.__sectionFeedback.scope())===JSON.stringify(stamp),power);
   let seq=0;
   const input=action=>page.evaluate(async ({action,stamp,uiSeq})=>{
    const f=window.__sectionFeedback;f.sounds.length=0;
    window.dispatchEvent(new CustomEvent('ipc:gamepad.ui-input',{detail:{action,uiSeq,repeat:false,
      provenance:{session:'steam-threshold-fixture',keyFeedbackPower:stamp,keyFeedbackConfirm:false,
        inputPowerScope:f.scope(),inputPowerPublicationRevision:window.__uiPowerFixture.state.publicationRevision}}}));
    while(f.pending())await new Promise(requestAnimationFrame);
    return f.sounds.slice();
   },{action,stamp:power,uiSeq:++seq});
   const playing=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
   const tab=page.locator('[data-settings-section="integration"]');
   const download=page.locator('[data-steam-wallpaper-setting="download"] [role="switch"]');
   const row=page.locator('[data-steam-wallpaper-setting="cpu"]');
   const trigger=row.locator('.dd-trigger');
   const alert=page.locator('[data-steam-wallpaper-error="cpu"][role="alert"]');
   const label=()=>trigger.locator('.dd-value').innerText();
   const active=el=>el.evaluate(e=>document.activeElement===e);
   const held=kind=>page.waitForFunction(kind=>Boolean(window.__steamCpuThresholdFixture[kind]),kind);
   const release=kind=>page.evaluate(kind=>window.__steamCpuThresholdFixture[kind](),kind);
   await tab.focus();await input('confirm');await download.focus();
   assert.deepEqual(await input('nav-down'),[{cue:'BasicNav',document:'section-feedback',power}]);
   assert.equal(await active(trigger),true,'Directional input from the download switch reaches CPU threshold');
   assert.deepEqual(await input('nav-up'),[{cue:'BasicNav',document:'section-feedback',power}]);
   assert.equal(await active(download),true,'Directional return reaches the download switch');
   await input('nav-down');
   await page.evaluate(mode=>window.__steamCpuThresholdFixture.mode=mode,mode);
   assert.equal(await label(),'15%');
   assert.deepEqual(await input('confirm'),ok,'Menu open retains its own cue');
   await page.getByRole('listbox').waitFor();
   assert.deepEqual(await input('confirm'),[],'Choosing the current option is silent');
   assert.equal(await page.evaluate(()=>window.__steamCpuThresholdFixture.writes.length),0);
   assert.equal(await active(trigger),true);
   assert.deepEqual(await input('confirm'),ok);
   await page.getByRole('listbox').waitFor();
   await input('nav-down');await input('nav-down');
   assert.equal(await active(page.getByRole('option',{name:'30%',exact:true})),true);
   assert.deepEqual(await input('confirm'),[],'No selection cue before write reply');
   await held('releaseWrite');
   assert.equal(await trigger.isDisabled(),true);
   assert.equal(await row.getAttribute('aria-busy'),'true');
   assert.equal(await label(),'15%');
   await input('confirm');
   assert.equal(await page.evaluate(()=>window.__steamCpuThresholdFixture.writes.length),1,'No duplicate write while pending');
   await release('releaseWrite');
   const readback=!['write-conflict','receipt-mismatch'].includes(mode);
   if(readback){
    await held('releaseRead');
    assert.equal(await label(),'15%','Write receipt does not replace pending readback');
    assert.deepEqual(await playing(),[]);
    if(mode==='section-roundtrip'){
     await page.locator('[data-settings-section="library"]').click();
     await tab.click();
     await page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
    }
    await release('releaseRead');
   }
   await page.waitForFunction(()=>!document.querySelector('[data-steam-wallpaper-setting="cpu"] .dd-trigger').disabled);
   if(mode==='match'){
    await page.waitForFunction(()=>window.__sectionFeedback.sounds.length===1);
    assert.deepEqual(await playing(),ok,'One cue after matching durable readback');
    assert.equal(await alert.count(),0);
   }else if(mode==='section-roundtrip'){
    assert.deepEqual(await playing(),[],'An abandoned section cannot announce a late receipt after reentry');
    assert.equal(await alert.count(),0);
   }else{
    await alert.waitFor();
    assert.match(await alert.innerText(),/CPU/);
    assert.deepEqual(await playing(),[],'Conflict or unverified readback is silent');
   }
   assert.equal(await label(),mode==='readback-conflict'?'20%':readback&&mode!=='readback-failed'?'30%':'15%');
   const {disk,writes,reads}=await page.evaluate(()=>{
    const f=window.__steamCpuThresholdFixture;return {disk:f.read(),writes:f.writes,reads:f.postReads};
   });
   assert.equal(reads,Number(readback));
   assert.equal(writes.length,1,'Never retry a failed selection automatically');
   assert.deepEqual(writes[0].powerScope,power);
   assert(Number.isSafeInteger(writes[0].powerPublicationRevision));
   assert.deepEqual(writes[0].before,seeded);
   const attempted=structuredClone(seeded);
   attempted.ui[key]=30;
   attempted.extensions.bootModes.global.steamWallpaper.cpuThreshold=30;
   attempted.extensions.bootModes.revision++;
   assert.deepEqual(writes[0].next,attempted,'Only the UI threshold and corresponding boot preference changed');
   const diskExpected=structuredClone(readback?attempted:seeded);
   if(readback)diskExpected.ui.videoBatteryPause=true;
   if(mode==='write-conflict'){
    diskExpected.extensions.bootModes.revision++;
    diskExpected.extensions.bootModes.global.steamWallpaper.download=false;
   }
   if(mode==='readback-conflict'){
    diskExpected.ui[key]=20;
    diskExpected.ui.steamWallpaperBackgroundDownload=false;
    diskExpected.extensions.bootModes.global.steamWallpaper.cpuThreshold=20;
    diskExpected.extensions.bootModes.revision++;
   }
   assert.deepEqual(disk,diskExpected,'Sibling settings and competing writer values remain intact');
   assert.deepEqual(pageErrors,[]);
   assert.deepEqual(await page.evaluate(()=>window.__previewErrors),[]);
   cases.push({mode,cues:await playing(),writes:writes.length,postReads:reads,display:await label()});
   console.log('PASS '+mode);
  }catch(error){failures.push({mode,error:String(error.stack||error)});console.error(mode,error);}
  finally{await page.close();}
 }
}finally{
 await browser?.close();await new Promise(resolve=>server.close(resolve));
 fs.writeFileSync(path.join(out,'results.json'),JSON.stringify({cases,failures,scope:'Production Vue, settings repository and gamepad engine; memory IPC only'},null,2),{flag:'wx'});
}
assert.deepEqual(failures,[]);

}
