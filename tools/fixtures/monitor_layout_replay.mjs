import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createFixtureCaseScratch,launchBootBrowser} from '../boot_modes_fixture/harness.mjs';
import {resolveHwinfoInput,resolveHwinfoOutput,withHwinfoFixtureOutput} from './hwinfo_fixture_output.mjs';
import {hudPackageFile} from './monitor_hud_artifact.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const MiB = 1024*1024;

function launch() {
  const require = createRequire(process.env.YMCC_UI_BROWSER_MODULE_DIR
    ? path.join(process.env.YMCC_UI_BROWSER_MODULE_DIR,'_hud_layout.cjs') : import.meta.url);
  const driver = hudPackageFile(require.resolve('playwright'));
  assert(process.env.YMCC_UI_BROWSER_EXE,'Set YMCC_UI_BROWSER_EXE to the workspace browser');
  const executablePath = resolveHwinfoInput(process.env.YMCC_UI_BROWSER_EXE);
  return launchBootBrowser(()=>require(driver).chromium,{executablePath});
}

// Keep the original renderer, viewport, screenshot and assertion calls in each
// fixture. Only the file-backed test needs an HTML file during normal playback.
export async function replayLayout({variable,name,receipt,html,folder,htmlName='index.html',fileBacked=false},exercise) {
  const explicit = process.env[variable];
  const args = process.argv.slice(2);
  const keep = args.length===1 && args[0]==='--keep-artifacts';
  assert(!args.length || (keep && explicit),'Use --keep-artifacts only with an explicit '+variable);
  assert(/^[\w-]+\.json$/i.test(receipt) && /^[\w-]+\.html$/i.test(htmlName) &&
    (!folder || /^[\w-]+$/.test(folder)),'Invalid layout output name');
  const htmlBytes = Buffer.byteLength(html);
  assert(htmlBytes<=8*MiB,'HUD layout HTML exceeds 8 MiB');
  const summary = await withHwinfoFixtureOutput(explicit,name,async out=>{
    const dir = path.resolve(out,folder||'.');
    if (folder && !fs.existsSync(dir)) fs.mkdirSync(dir);
    const owner = fs.lstatSync(resolveHwinfoOutput(dir),{bigint:true});
    assert.equal(fs.readdirSync(dir).length,0,'HUD layout requires a fresh output directory');
    function write(leaf,bytes) {
      const current = fs.lstatSync(resolveHwinfoOutput(dir),{bigint:true});
      assert(current.dev===owner.dev && current.ino===owner.ino && current.birthtimeNs===owner.birthtimeNs,
        'Refusing to publish into a replaced layout directory');
      fs.writeFileSync(path.join(dir,leaf),bytes,{flag:'wx'});
    }
    const images = [], problems = [];
    let imageBytes = 0;
    async function capture(target,leaf,options={}) {
      assert(/^[\w-]+\.png$/i.test(leaf) && !Object.hasOwn(options,'path'),'Invalid layout screenshot');
      assert(images.length<32,'Too many layout screenshots');
      const bytes = await target.screenshot({...options,type:'png'});
      imageBytes+=bytes.length;
      assert(imageBytes<=8*MiB,'Layout screenshots exceed 8 MiB');
      // Some tests revisit the same state after toggling it off and on.
      const key=leaf.toLowerCase();
      if (images.some(item=>item.name.toLowerCase()===key)) leaf=(images.length+1)+'-'+leaf;
      if (keep) write(leaf,bytes);
      images.push({name:leaf,bytes:bytes.length,sha256:hash(bytes)});
    }
    let session, server, scratch, report;
    try {
      if (keep) write(htmlName,html);
      let url;
      if (fileBacked) {
        scratch=createFixtureCaseScratch(dir);
        const file=path.join(scratch.root,htmlName);
        fs.writeFileSync(file,html,{flag:'wx'});
        url=pathToFileURL(file).href;
      } else {
        server=createServer((req,res)=>{
          res.setHeader('Content-Type','text/html;charset=utf-8');
          res.end(html);
        });
        await new Promise((resolve,reject)=>{
          server.once('error',reject);
          server.listen(0,'127.0.0.1',resolve);
        });
        url='http://127.0.0.1:'+server.address().port+'/';
      }
      session=await launch();
      report=await exercise({browser:session.browser,url,capture});
      assert(report && report.ok!==false && report.cases.length>0,'Missing layout checks');
    } catch(error) {
      problems.push(error);
      const page=session?.browser.contexts().flatMap(c=>c.pages()).find(p=>!p.isClosed());
      if(page && explicit) {
        try {
          const bytes=await page.screenshot({fullPage:true,timeout:5000});
          if(bytes.length<=MiB)write('failure.png',bytes);
        } catch(diagnostic) { problems.push(diagnostic); }
      }
    } finally {
      try { await session?.close(); } catch(error) { problems.push(error); }
      if(server?.listening) {
        try {
          await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});
        } catch(error) { problems.push(error); }
      }
      try { scratch?.remove(); } catch(error) { problems.push(error); }
    }
    if(explicit) {
      const evidence={...report,ok:!problems.length,artifacts:{kept:keep,html:{name:htmlName,bytes:htmlBytes,sha256:hash(html)},images},
        failures:problems.map(error=>String(error).slice(-4096))};
      try {
        const bytes=JSON.stringify(evidence)+'\n';
        assert(Buffer.byteLength(bytes)<=MiB,'Layout receipt exceeds 1 MiB');
        write(receipt,bytes);
      } catch(error) { problems.push(error); }
    }
    if(problems.length===1)throw problems[0];
    if(problems.length)throw new AggregateError(problems,'HUD layout replay or cleanup failed',{cause:problems[0]});
    return {ok:true,name,cases:report.cases.length,checks:report.checks?.length,measurements:report.measurements??report.metrics?.length,
      screenshots:images.length,htmlBytes,imageBytes,kept:keep,receipt:explicit?path.join(dir,receipt):null};
  });
  console.log(JSON.stringify(summary));
  return summary;
}
