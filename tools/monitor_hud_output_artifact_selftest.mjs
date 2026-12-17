// Exercise the shipped page with only the WebView2 transport and clock replaced.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { launchBootBrowser } from './boot_modes_fixture/harness.mjs';
import { resolveHwinfoInput } from './fixtures/hwinfo_fixture_output.mjs';
import { hudPackageFile, replayHudArtifact } from './fixtures/monitor_hud_artifact.mjs';

const [distArg, outArg] = process.argv.slice(2);
assert(process.argv.length === 4, 'Usage: node tools/monitor_hud_output_artifact_selftest.mjs <vite-dist|--build> <evidence-dir>');
const require = createRequire(process.env.YMCC_UI_BROWSER_MODULE_DIR
  ? path.join(process.env.YMCC_UI_BROWSER_MODULE_DIR, '_hud_artifact.cjs') : import.meta.url);
const driver = hudPackageFile(require.resolve('playwright'));
assert(process.env.YMCC_UI_BROWSER_EXE, 'Set YMCC_UI_BROWSER_EXE to the workspace browser');
const executablePath = resolveHwinfoInput(process.env.YMCC_UI_BROWSER_EXE);
async function exercise({entry,read,checks,errors,states}) {
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = createServer((req, res) => {
  const name = req.url.split('?')[0].slice(1);
  if (name !== entry && !/^assets\/[\w.-]+\.(?:js|css)$/.test(name)) return res.writeHead(404).end();
  try {
    const bytes = read(name);
    res.writeHead(200, { 'Content-Type': mime[path.extname(name)] }).end(bytes);
  } catch (error) {
    errors.push(String(error));
    res.writeHead(404).end();
  }
});
await new Promise((resolve,reject) => {
  server.once('error',reject);
  server.listen(0, '127.0.0.1', resolve);
});

const hudId = 1, nonce = 'artifact-hud-replay-20261209', start = 1700000000000;
const frameFields = ['fps', 'fps1', 'frametime', 'frametimeGraph'];
const fields = Object.fromEntries([...frameFields, 'cpuTemp', 'cpuPower', 'fpsLimit'].map(key => [key, true]));
let session;
try {
  session = await launchBootBrowser(() => require(driver).chromium,{executablePath});
  const page = await session.browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on('pageerror', error => errors.push(String(error)));
  await page.clock.install({ time: start });
  await page.clock.pauseAt(start + 1000);
  await page.addInitScript(() => {
    const channel = new EventTarget();
    window.__hudRequests = [];
    window.__hudReceive = data => channel.dispatchEvent(new MessageEvent('message', { data }));
    window.chrome ??= {};
    window.chrome.webview = {
      addEventListener: channel.addEventListener.bind(channel),
      postMessage(request) {
        window.__hudRequests.push(request);
        if (request.cmd === 'desktopHud.ready') queueMicrotask(() => window.__hudReceive({
          id: request.id, result: { id: request.args.hudId, width: 1280, height: 720 },
        }));
        if (request.cmd === 'desktopHud.layout' || request.cmd === 'desktopHud.close') {
          queueMicrotask(() => window.__hudReceive({ id: request.id, result: true }));
        }
      },
    };
  });
  await page.goto(`http://127.0.0.1:${server.address().port}/${entry}?hudId=${hudId}&nonce=${nonce}`);
  const requests = () => page.evaluate(() => window.__hudRequests);
  const ready = (await requests()).filter(r => r.cmd === 'desktopHud.ready');
  assert.equal(ready.length, 1);
  assert.deepEqual(ready[0].args, { hudId, nonce });

  let seq = 0;
  async function send({ source = 'hwinfo-presented', unlabelled = false, fps = 101, fps1 = 79, pollAt, lagMs = 0, lowLagMs = 0, averageOnly = false, ...envelope } = {}) {
    const now = await page.evaluate(() => Date.now());
    const observed = pollAt ?? (now - lagMs), deadline = observed + (lagMs ? 6000 : 5000);
    const data = {
      source: 'ymcc-uniform', stale: false, hardwareSession: 1,
      ...(!unlabelled && { fpsSource: source }), fpsObservedAt: observed, fpsTarget: 'session|generation|2264|created',
      freshUntil: { fps: deadline, fps1: deadline - lowLagMs, frametime: deadline, hardware: now + 6000, fpsLimit: now + 6000 },
      values: { fps, fps1, frametime: 9.9, cpuTemp: 65, cpuPower: 27.5, fpsLimit: 144 },
      coreUsage: [], coreClocks: [], frameTimes: [9.9, 9.1, 11, 9.3, 10.4, 9.9, 8.7, 10.1],
    };
    if (averageOnly) {
      delete data.freshUntil.fps1;
      delete data.freshUntil.frametime;
      data.values.fps1 = data.values.frametime = null;
      data.frameTimes = [];
    }
    await page.evaluate(data => window.__hudReceive({ event: 'desktopHud.frame', data }), {
      type: 'desktop-hud', protocol: 1, hudId, nonce, seq: ++seq, expiresAt: now + 6500, show: true,
      preferences: { enabled: true, output: 'ymcc', ymcc: { fields, hideUnavailable: true, dragLocked: true } },
      data, ...envelope,
    });
    await page.clock.runFor(40);
  }
  async function shape(label) {
    const state = await page.locator('#hud').evaluate(root => ({
      visibility: getComputedStyle(root).visibility,
      fpsLabel: root.querySelector('[data-hud-metric="fps"] .hud-fps-label, [data-hud-metric="fps"] .hud-honeycomb-fps-caption')?.textContent.trim(),
      fields: Object.fromEntries(Array.from(root.querySelectorAll('[data-hud-metric]'), node => {
        const value = node.dataset.hudMetric === 'fps' ? node.querySelector('strong') : node;
        return [node.dataset.hudMetric, value?.textContent.trim()];
      })),
    }));
    states[label] = state;
    return state;
  }
  function hardware(state) {
    assert.equal(state.visibility, 'visible');
    assert.match(state.fields.cpuTemp, /65/);
    assert.match(state.fields.cpuPower, /27\.5/);
    assert.match(state.fields.fpsLimit, /144/);
  }
  function noFps(state) {
    hardware(state);
    assert.equal(state.fields.fps, 'FPS'); // Selected placeholder, not a measurement.
    for (const key of frameFields.slice(1)) assert(!Object.hasOwn(state.fields, key), JSON.stringify(state));
  }
  function hasFps(state, fps = 101) {
    hardware(state);
    assert.equal(state.fields.fps, String(fps));
    assert.match(state.fields.fps1, /79/);
    assert.match(state.fields.frametime, /9\.9/);
    assert(Object.hasOwn(state.fields, 'frametimeGraph'));
  }

  if (process.env.YMCC_BIN_WIRE_RESULT) {
    const receipt = JSON.parse(readFileSync(resolveHwinfoInput(process.env.YMCC_BIN_WIRE_RESULT), 'utf8'));
    assert.equal(receipt.ok, true);
    const {wire,nextWire} = receipt.results.after.cases.find(c => c.name === 'Win5 .bin wire preserves the slow HW period');
    const packet = JSON.parse(wire);
    assert.equal(packet.game, '13_sentinels_aegis_rim_real.bin');
    const {build} = createRequire(import.meta.url)('esbuild');
    const bundle = await build({stdin:{resolveDir:process.cwd(),loader:'ts',contents:`
      import {createMonitorDataHub} from './src/bridge/monitorData';
      import {hudFromUniformSnapshot} from './src/bridge/monitorHudModel';
      export function consume(fps,at,withTop=false){
        const top=withTop?JSON.stringify({ts:at,tempC:65,cpuTempValid:true,hwLifetimeMs:6000}):null;
        const fail=()=>{throw Error('unexpected acquisition')};
        const hub=createMonitorDataHub({now:()=>at,invoke:fail,readTextFile:fail,setTimer:fail,clearTimer:fail});
        const view=hub.admitDisplayPublication({schema:1,available:true,session:1,generation:1,seq:1,
          relayEpoch:0,collectedAt:at,heartbeatAt:at,hwinfoOkAt:at,topActive:withTop,fpsActive:true,hwDown:false,top,fps});
        return hudFromUniformSnapshot(view,at);
      }`},bundle:true,platform:'browser',format:'iife',define:{'import.meta.env':'{}'},globalName:'binReplay',alias:{'@':path.resolve('src')},write:false});
    const producer = await session.browser.newPage();
    await producer.addScriptTag({content:bundle.outputFiles[0].text});
    const consume = async text => producer.evaluate(([wire,at])=>window.binReplay.consume(wire,at),[text,await page.evaluate(()=>Date.now())]);
    const data = await consume(wire);
    assert.equal(data.freshUntil.fps,packet.fpsValidUntil);
    assert.equal(data.freshUntil.fps1,packet.fps1ValidUntil);
    const preferences={enabled:true,output:'ymcc',ymcc:{fields,layout:'singleRow',scale:0.7,hideUnavailable:true}};
    await send({data,preferences});
    await page.clock.runFor(2960);
    assert.equal((await shape('Win5 bin single observation')).fields.fps,'FPS');
    const next = await consume(nextWire);
    assert.equal(next.fpsObservedAt-data.fpsObservedAt,3000);
    assert.equal(next.freshUntil.fps,packet.fpsValidUntil+3000);
    await send({data:next,preferences});
    const live = await shape('Win5 bin three seconds');
    assert.equal(live.visibility,'visible');
    assert.equal(live.fields.fps,'120');
    assert.match(live.fields.fps1,/80/);
    await page.clock.runFor(5100);
    const expired = await shape('Win5 bin deadline');
    assert.notEqual(expired.fields.fps,'120');
    assert(!expired.fields.fps1);
    checks.push('Native .bin wire through snapshot admission, HUD model, single row and expiry');
    await page.reload();
    seq=0;
    const background=receipt.results.after.cases.find(c=>c.backgroundWire)?.backgroundWire;
    if(background){
      assert.equal(background.length,5);
      const origin=await page.evaluate(()=>Date.now());
      const shift=origin-JSON.parse(background[0]).fpsObservedAt;
      for(const [index,text] of background.entries()){
        const wire=JSON.parse(text);
        for(const key of ['ts','fpsObservedAt','fpsValidUntil','fps1ObservedAt','fps1ValidUntil','frameTimeTs','frameTimeValidUntil','hardwareObservedAt','hardwareValidUntil']){
          if(wire[key]>0)wire[key]+=shift;
        }
        if(index===4){
          await page.clock.runFor(2860);
          assert.equal((await shape('last 100ms of original proof')).fields.fps,'75');
          await page.clock.runFor(300);
          assert.equal((await shape('expired before delayed delivery')).fields.fps,'FPS');
        }else if(index)await page.clock.runFor(2960);
        const data=await consume(JSON.stringify(wire));
        assert.equal(data.fpsObservedAt,origin+Math.floor(index/2)*6000);
        await send({data,preferences});
        const state=await shape('background handoff '+index);
        assert.equal(state.fields.fps,['FPS','FPS','75','75','92'][index]);
      }
      checks.push('Background poll cannot qualify on cached frames or delay the next valid game frame');
      const target=JSON.parse(background[4]);
      const identity=['1',target.pid,target.processCreated].join('|');
      await page.clock.runFor(5800);
      const missingAt=await page.evaluate(()=>Date.now());
      await send({preferences,data:{source:'ymcc-uniform',hardwareSession:1,stale:false,
        values:{fps:null,cpuTemp:65},freshUntil:{hardware:missingAt+6000},coreUsage:[],coreClocks:[],frameTimes:[]}});
      assert.equal((await shape('two diverted polls')).fields.fps,'FPS');
      await page.clock.runFor(2960);
      const resumedAt=await page.evaluate(()=>Date.now());
      await send({preferences,data:{source:'ymcc-uniform',hardwareSession:1,stale:false,
        fpsTarget:identity,fpsObservedAt:resumedAt,fpsSource:'hwinfo-displayed',
        values:{fps:88},freshUntil:{fps:resumedAt+6000},coreUsage:[],coreClocks:[],frameTimes:[]}});
      assert.equal((await shape('first game reading after two diverted polls')).fields.fps,'88');
      checks.push('A fresh same-game reading returns immediately after hardware-only updates');
      await page.reload();
      seq=0;
    }
    const local=receipt.results.after.cases.find(c=>c.localAverageReplay)?.localAverageReplay;
    if(local){
      assert.equal(local.length,6);
      const shift=await page.evaluate(()=>Date.now())+3000-JSON.parse(local[1]).fpsObservedAt;
      for(const [index,text] of local.entries()){
        if(index)await page.clock.runFor(2960);
        const at=await page.evaluate(()=>Date.now());
        const frame=text?JSON.parse(text):null;
        for(const key of ['ts','fpsObservedAt','fpsValidUntil','fps1ObservedAt','fps1ValidUntil','frameTimeTs','frameTimeValidUntil','hardwareObservedAt','hardwareValidUntil']){
          if(frame?.[key]>0)frame[key]+=shift;
        }
        const data=await producer.evaluate(([fps,now])=>window.binReplay.consume(fps,now,true),[frame?JSON.stringify(frame):null,at]);
        assert.equal(data.values.cpuTemp,65);
        assert.ok(data.freshUntil.hardware>at);
        await send({data,preferences});
        assert.equal((await shape('local game replay '+index)).fields.fps,['FPS','FPS','60','60','FPS','75'][index]);
      }
      checks.push('Editor ignored, game held for one background poll, expired and resumed on first fresh reading');
      await page.reload();
      seq=0;
    }
    const ally=receipt.results.after.cases.filter(c=>c.rc71lWire);
    if(ally.length){
      assert.deepEqual(ally.map(c=>JSON.parse(c.rc71lWire).pid),[17400,11984,2896]);
      for(const {rc71lWire,nextWire} of ally){
        const first=JSON.parse(rc71lWire);
        const origin=await page.evaluate(()=>Date.now());
        const offset=origin-first.fpsObservedAt;
        for(const [index,text] of [rc71lWire,nextWire].entries()){
          if(index)await page.clock.runFor(2960);
          const wire=JSON.parse(text);
          for(const key of ['ts','fpsObservedAt','fpsValidUntil','fps1ObservedAt','fps1ValidUntil','frameTimeTs','frameTimeValidUntil','hardwareObservedAt','hardwareValidUntil']){
            if(wire[key]>0)wire[key]+=offset;
          }
          const data=await consume(JSON.stringify(wire));
          assert.equal(data.fpsTarget,['1',first.pid,first.processCreated].join('|'));
          await send({data,preferences});
          assert.equal((await shape('RC71L '+first.pid+' poll '+index)).fields.fps,index?'120':'FPS');
        }
        checks.push('RC71L display '+first.game+' PID '+first.pid);
      }
      await page.reload();
      seq=0;
    }
    const fast=receipt.results.after.cases.find(c=>c.fastWire)?.fastWire;
    if(fast){
      assert.equal(fast.length,40);
      const offset=await page.evaluate(()=>Date.now())-JSON.parse(fast[0]).fpsObservedAt;
      for(const [index,text] of fast.entries()){
        if(index)await page.clock.runFor(460);
        const wire=JSON.parse(text);
        for(const key of ['ts','fpsObservedAt','fpsValidUntil','fps1ObservedAt','fps1ValidUntil','frameTimeTs','frameTimeValidUntil','hardwareObservedAt','hardwareValidUntil']){
          if(wire[key]>0)wire[key]+=offset;
        }
        const data=await consume(JSON.stringify(wire));
        await send({data,preferences});
        const expected=index<6?'FPS':index%20===10||index%2?'62':'61';
        assert.equal((await shape('500 ms update '+index)).fields.fps,expected);
      }
      await page.clock.runFor(6000);
      assert.equal((await shape('500 ms silence')).fields.fps,'FPS');
      checks.push('500 ms alternating game readings, two desktop diversions and expiry');
      await page.reload();
      seq=0;
    }
    await producer.close();
  }
  await send({ nonce: 'different-hud-nonce' });
  assert.deepEqual((await shape('foreign nonce')).fields, {});
  checks.push('foreign nonce cannot mount the production HUD');

  // The page receives each 5s sample 1.1s after the producer timestamp.
  // The previous frame expires 100ms before the next delivery.
  await send({ lagMs: 1100, fps: 129 });
  noFps(await shape('slow entry first observation'));
  await page.clock.runFor(4860);
  noFps(await shape('slow entry first deadline'));
  const gapAt = await page.evaluate(() => Date.now());
  await send({ data: {
    source: 'ymcc-uniform', stale: false, hardwareSession: 1,
    freshUntil: { hardware: gapAt + 6000, fpsLimit: gapAt + 6000 },
    values: { fps: null, cpuTemp: 65, cpuPower: 27.5, fpsLimit: 144 },
    coreUsage: [], coreClocks: [], frameTimes: [],
  } });
  noFps(await shape('slow entry hardware-only projection'));
  await page.clock.runFor(60);
  await send({ lagMs: 1100, fps: 130 });
  hasFps(await shape('slow entry second observation'), 130);
  await page.clock.runFor(4860);
  noFps(await shape('slow entry second deadline'));
  await page.clock.runFor(100);
  await send({ lagMs: 1100, source: 'hwinfo-lossless-displayed', fps: 190 });
  const slowLs = await shape('slow entry Lossless correction');
  hasFps(slowLs, 190);
  assert.equal(slowLs.fpsLabel, 'LS FPS');
  checks.push('slow HW entry survives timer-first delivery, hides expired values and accepts verified Lossless output');

  for (const source of ['rtss', undefined]) {
    for (let i = 0; i < 4; i++) {
      await send({ source, unlabelled: !source, fps: 199 });
      noFps(await shape(`${source ?? 'unlabelled'} packet ${i + 1}`));
      if (i < 3) await page.clock.runFor(960);
    }
    checks.push(`${source ?? 'unlabelled'} measurements cannot qualify; temperature, watts and configured cap remain`);
  }

  for (let i = 0; i < 4; i++) {
    await send();
    const state = await shape(`HWiNFO packet ${i + 1}`);
    if (i < 3) { noFps(state); await page.clock.runFor(960); }
    else hasFps(state);
  }
  checks.push('four advancing HWiNFO samples qualify FPS, low, frame time and curve at three seconds');

  await send({ source: 'hwinfo-lossless-presented' });
  const lossless = await shape('Lossless source on the same numeric FPS');
  hasFps(lossless);
  assert.equal(lossless.fpsLabel, 'LS FPS');
  await send({ source: 'hwinfo-lossless-presented', fps: 199 });
  hasFps(await shape('Lossless readout'), 199);
  await send({ source: 'hwinfo-lossless-displayed', fps: 199 });
  const displayed = await shape('Lossless Displayed wins at unchanged FPS');
  hasFps(displayed, 199);
  assert.equal(displayed.fpsLabel, 'LS FPS');
  await send({ source: 'hwinfo-displayed', fps: 199 });
  const direct = await shape('Direct Displayed after Lossless');
  hasFps(direct, 199);
  assert.equal(direct.fpsLabel, 'FPS帧数');
  checks.push('Displayed winning preserves LS FPS and returning to the game restores the ordinary label');
  for (const [label, high, lower] of [
    ['FPS帧数', ['hwinfo-presented', 120, 115], ['hwinfo-displayed', 61, 46]],
    ['LS FPS', ['hwinfo-lossless-displayed', 180, 83], ['hwinfo-lossless-presented', 162, 74]],
  ]) {
    const pollAt = await page.evaluate(() => Date.now());
    for (const [source, fps, fps1] of [high, lower, high]) {
      await send({ source, fps, fps1, pollAt });
      const state = await shape(`${label} same poll seq ${seq}`);
      assert.equal(state.fpsLabel, label);
      assert.equal(state.fields.fps, String(fps));
      assert.equal(state.fields.fps1, `1% Low${fps1}FPS`);
    }
    checks.push(`${label} updates average and Low on same-poll withdrawal and recovery`);
  }
  await send();
  const gameAgain = await shape('game source after Lossless output');
  hasFps(gameAgain);
  assert.equal(gameAgain.fpsLabel, 'FPS帧数');
  checks.push('Lossless FPS is labeled on the production HUD and switches back to game FPS without relabeling the control');
  const panel = await page.locator('[data-monitor-hud]').elementHandle();
  for (const [crosshair, source] of [
    ['cross', 'hwinfo-presented'],
    ['cross', 'hwinfo-lossless-displayed'],
    ['none', 'hwinfo-lossless-displayed'],
    ['none', 'hwinfo-presented'],
  ]) {
    await send({source, preferences:{enabled:true,output:'ymcc',ymcc:{fields,hideUnavailable:true,dragLocked:true,crosshair}}});
    const state = await shape(crosshair + ' / ' + source);
    hasFps(state);
    assert.equal(state.fpsLabel, source.includes('lossless') ? 'LS FPS' : 'FPS帧数');
    assert.equal(await page.locator('[data-monitor-scene]').count(), crosshair==='none'?0:1);
    assert(await panel.evaluate(node => node === document.querySelector('[data-monitor-hud]')));
  }
  await panel.dispose();
  checks.push('locked crosshair toggles keep the live panel, FPS, Low and curve for both game and Lossless');

  for (const [source, fps, label] of [
    ['hwinfo-lossless-displayed', 180, 'LS FPS'],
    ['hwinfo-presented', 101, 'FPS帧数'],
  ]) {
    await send({source, fps, averageOnly:true});
    const partial = await shape(source + ' average only after switch');
    hardware(partial);
    assert.equal(partial.fields.fps, String(fps));
    assert.equal(partial.fpsLabel, label);
    for (const key of frameFields.slice(1)) assert(!Object.hasOwn(partial.fields, key), JSON.stringify(partial));
    await send({source, fps});
    hasFps(await shape(source + ' full frame after switch'), fps);
    checks.push(source + ': switching clears the old Low and curve until new samples arrive');
  }

  for (const source of ['hwinfo-lossless-displayed', 'hwinfo-presented']) {
    await send({source, lowLagMs: 4000});
    const before = await shape(source + ' before Low expiry');
    hasFps(before);
    await page.clock.runFor(960);
    const after = await shape(source + ' at Low expiry');
    const {fps1, ...remaining} = before.fields;
    assert.deepEqual(after.fields, remaining);
    assert.equal(after.fpsLabel, before.fpsLabel);
    await send({source});
    hasFps(await shape(source + ' Low restored'));
    checks.push(source + ': Low expires independently without losing FPS or frame time and recovers immediately');
  }

  await send({ source: 'rtss', fps: 199, seq: seq - 1 });
  hasFps(await shape('reordered RTSS packet'));
  await send({ source: 'rtss', fps: 199 });
  noFps(await shape('accepted transport with RTSS measurement'));
  checks.push('reordered packet is ignored; admitted RTSS packet cannot supply FPS');

  await send({ fps: 103 });
  hasFps(await shape('fresh HWiNFO resumes'), 103);
  await page.clock.runFor(4960);
  noFps(await shape('measurement deadline reached, live transport'));
  checks.push('FPS expiry clears the frame family before hardware or transport expires');

  await page.clock.runFor(1500);
  const calls = await requests();
  assert.equal(calls.filter(r => r.cmd === 'desktopHud.close').length, 1);
  assert(calls.some(r => r.cmd === 'desktopHud.layout' && r.args.width > 0 && r.args.height > 0));
  assert.equal((await shape('transport deadline reached')).visibility, 'hidden');
  assert.deepEqual(errors, []);
  checks.push('layout was acknowledged and the expired transport closes once');
} finally {
  try { await session?.close(); }
  finally {
    await new Promise(resolve => {
      server.close(resolve);
      server.closeAllConnections();
    });
  }
}
}
console.log(JSON.stringify(await replayHudArtifact(distArg,outArg,exercise)));
