import path from 'node:path';
import {createRequire} from 'node:module';
import {fixtureBrowserExecutable,resolveHwinfoInput,withHwinfoFixtureOutput} from './hwinfo_fixture_output.mjs';
import {withBrowserFixtureOutput} from './browser_fixture_output.mjs';

// No persistent artifacts unless a managed caller explicitly requests a receipt.
export async function withWorkspaceBrowser(root,requested,run,exe=process.env.YMCC_UI_BROWSER_EXE){
  const runtime=process.env.YMCC_UI_BROWSER_MODULE_DIR||path.resolve(root,'../../../Temp/YMCC-StaticBlockedUI-Dependencies/node_modules');
  if(!path.isAbsolute(runtime))throw Error('Expected absolute workspace browser module directory');
  resolveHwinfoInput(path.join(runtime,'playwright/package.json'));
  const load=createRequire(path.join(runtime,'_fan-wake-chain.cjs'));
  const driver=resolveHwinfoInput(load.resolve('playwright'));
  const executablePath=fixtureBrowserExecutable(exe);
  const execute=async dir=>{
    const keys=['TMP','TEMP','TMPDIR','ESBUILD_TEMP_DIR','HOME','USERPROFILE','APPDATA','LOCALAPPDATA','CHROME_CRASHPAD_DATABASE_PATH'];
    const prior=keys.map(key=>process.env[key]);
    try{
      for(const key of keys)process.env[key]=dir;
      await run(requested?dir:null,load(driver).chromium,executablePath,load);
    }finally{
      keys.forEach((key,i)=>{if(prior[i]===undefined)delete process.env[key];else process.env[key]=prior[i]});
    }
  };
  if(requested)return withBrowserFixtureOutput(requested,execute);
  return withHwinfoFixtureOutput(null,'browser',execute,{logCleanup:console.error});
}
export async function withFanBrowser(root,requested,run){
  for(const key of ['YMCC_FAN_BRIDGE_SOURCE_BEFORE','YMCC_FAN_VIEW_SOURCE_BEFORE']){
    if(process.env[key])resolveHwinfoInput(process.env[key]);
  }
  return withWorkspaceBrowser(root,requested,run);
}
