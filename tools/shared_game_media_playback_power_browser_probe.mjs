// Isolated playback/cost probe. Supply an existing G: workspace fixture media tree.
// Usage: node tools/shared_game_media_playback_power_browser_probe.mjs --media-root <dir> [--app-id <id>] [--quick]
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import os from 'node:os';
import {createRequire} from 'node:module';
import {parseArgs} from 'node:util';
import {displayOwnerDirectory,launchBootBrowser,repo,require as requireProject} from './boot_modes_fixture/harness.mjs';

const {values:args}=parseArgs({options:{'media-root':{type:'string'},'app-id':{type:'string',default:'1091500'},quick:{type:'boolean'}}});
if(!args['media-root'])throw Error('An explicit --media-root inside G:/YeManCC-Work is required');
if(!/^[1-9]\d{0,9}$/.test(args['app-id']))throw Error('Invalid --app-id');
const appId=Number(args['app-id']);
if(process.env.SELENIUM_REMOTE_URL)throw Error('Wallpaper playback probe requires a local browser');
const mediaRoot=displayOwnerDirectory(args['media-root']);
function ordinaryInput(dir,leaf){
  const file=path.join(displayOwnerDirectory(dir),leaf),stat=fs.lstatSync(file);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||path.relative(file,fs.realpathSync.native(file)))throw Error('Media fixture input must be an ordinary unshared file: '+file);
  return {file,stat};
}
const manifest=ordinaryInput(path.join(mediaRoot,'config'),'game-media.json');
const index=JSON.parse(fs.readFileSync(manifest.file,'utf8'));
const asset=index.entries?.['steam-'+appId]?.assets?.dynamic;
if(typeof asset?.id!=='string'||!/^[a-z0-9_-]{1,128}$/i.test(asset.id)||!/^mp4$/i.test(asset.extension??''))throw Error('An ordinary MP4 fixture asset is required for the selected app');
const {file,stat}=ordinaryInput(path.join(mediaRoot,'artwork/video'),asset.id+'.'+asset.extension);
const size=stat.size;
if(!size)throw Error('Empty fixture MP4');
const compiler=requireProject('esbuild');
let bundle;
try{
  bundle=(await compiler.build({entryPoints:[path.join(repo,'decky-plugin/src/wallpaperPlayers.ts')],bundle:true,platform:'browser',format:'iife',globalName:'YMCCPlayers',write:false})).outputFiles[0].text;
}finally{compiler.stop();}

const server=http.createServer((req,res)=>{
  if(req.url==='/'){
    res.writeHead(200,{'Content-Type':'text/html'}).end('<!doctype html><style>html,body{margin:0;background:#18202d}#target,#output{position:absolute;inset:0}</style><div id="target"><div id="output"></div>');
    return;
  }
  if(req.url!=='/asset/real.mp4'||!['GET','HEAD'].includes(req.method)){res.writeHead(404).end();return;}
  const range=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range||'');
  const a=range?Number(range[1]):0,b=range?.[2]?Math.min(size-1,Number(range[2])):size-1;
  if(a>b||a>=size){res.writeHead(416,{'Content-Range':'bytes */'+size}).end();return;}
  res.writeHead(range?206:200,{'Content-Type':'video/mp4','Accept-Ranges':'bytes','Content-Length':b-a+1,...(range?{'Content-Range':`bytes ${a}-${b}/${size}`}:{})});
  if(req.method==='HEAD'){res.end();return;}
  const stream=fs.createReadStream(file,{start:a,end:b});
  stream.on('error',()=>res.destroy());
  res.on('close',()=>stream.destroy());
  stream.pipe(res);
});
await new Promise((resolve,reject)=>{
  server.once('error',reject);
  server.listen(0,'127.0.0.1',()=>{server.off('error',reject);resolve();});
});
const runtime=process.env.YMCC_UI_BROWSER_MODULE_DIR||'C:/Users/DaVe/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules';
let browserRun,result;
try{
  browserRun=await launchBootBrowser(()=>createRequire(path.join(runtime,'_wallpaper-playback-probe.cjs'))('playwright').chromium,{executablePath:process.env.YMCC_UI_BROWSER_EXE});
  const {browser}=browserRun,browserCDP=await browser.newBrowserCDPSession();
  const gpu=await browserCDP.send('SystemInfo.getInfo').catch(e=>({error:String(e)}));
  const processes=async()=>Object.fromEntries((await browserCDP.send('SystemInfo.getProcessInfo')).processInfo.map(row=>[row.id,row]));
  const rows=[],port=server.address().port;
  const cases=args.quick?[[1920,1080,'production',0],[3840,2160,'production',0]]:[[1920,1080,'production',0],[1920,1080,'none',0],[1920,1080,'production',24],[3840,2160,'production',0],[3840,2160,'none',0],[3840,2160,'production',24]];
  for(const [width,height,filter,blur] of cases){
    const page=await browser.newPage({viewport:{width,height}});
    try{
      const cdp=await page.context().newCDPSession(page),properties={};
      cdp.on('Media.playerPropertiesChanged',e=>{for(const p of e.properties)properties[p.name]=p.value;});
      await cdp.send('Media.enable');
      await page.goto(`http://127.0.0.1:${port}/`);
      await page.addScriptTag({content:bundle});
      await page.evaluate(({appId,blur,filter,port})=>{
        Math.random=()=>.35;
        window.pool=new YMCCPlayers.WallpaperPlayers(document,()=>{});
        pool.show(document.querySelector('#output'),{contextSeq:1,appId:String(appId),opacity:.64,blur,entry:{assetId:'real',revision:'1',bindingRevision:1,kind:'video',url:`http://127.0.0.1:${port}/asset/real.mp4`,playback:{start:8,end:38,fit:'cover'}}});
        if(filter==='none')document.querySelector('video').style.filter='none';
      },{appId,blur,filter,port});
      await page.waitForFunction(()=>{const v=document.querySelector('video');return v?.dataset.ymccPrepared==='true'&&!v.paused;},undefined,{timeout:20000});
      await page.waitForTimeout(800);
      const a=await processes();
      const quality=()=>page.locator('video').evaluate(v=>({time:v.currentTime,width:v.videoWidth,height:v.videoHeight,frames:v.getVideoPlaybackQuality().totalVideoFrames,dropped:v.getVideoPlaybackQuality().droppedVideoFrames,filter:getComputedStyle(v).filter}));
      const qa=await quality(),start=performance.now();
      await page.waitForTimeout(4000);
      const b=await processes(),elapsedSec=(performance.now()-start)/1000,qb=await quality(),cpu={};
      for(const [id,row] of Object.entries(b))if(a[id]&&row.type===a[id].type)cpu[row.type]=(cpu[row.type]||0)+Math.max(0,row.cpuTime-a[id].cpuTime);
      const cpuSec=Object.values(cpu).reduce((x,y)=>x+y,0);
      rows.push({viewport:[width,height],filter,blur,elapsedSec,cpuByType:cpu,machineCpuPercent:cpuSec/elapsedSec/os.availableParallelism()*100,oneCorePercent:cpuSec/elapsedSec*100,quality:qb,frames:qb.frames-qa.frames,dropped:qb.dropped-qa.dropped,decoder:properties});
      await page.evaluate(()=>pool.stop());
    }finally{await page.close();}
  }
  result={ok:true,at:new Date().toISOString(),source:{bytes:size,appId},rows,gpu,scope:'real cached H264 and production WallpaperPlayers; own headless Edge process CPU and Media decoder facts; not Steam CEF, GPU utilization, wall power or battery watts'};
}finally{
  try{await browserRun?.close();}
  finally{await new Promise((resolve,reject)=>{server.close(error=>error?reject(error):resolve());server.closeAllConnections();});}
}
console.log(JSON.stringify(result));
