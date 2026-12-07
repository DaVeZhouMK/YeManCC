// Use installed Valve CSS and CSSLoader's current class aliases in an isolated Edge page.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';

const [steam, mappingFile, output] = process.argv.slice(2);
assert(steam && mappingFile && output, 'Pass Steam root, CSSLoader mapping and output directory');
const require = createRequire('C:/Users/DaVe/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/_fixture.cjs');
const {chromium} = require('playwright');
const {PNG} = require('pngjs');
const native = fs.readFileSync(path.join(steam, 'steamui/css/sp.css'), 'utf8');
const themes = path.resolve(import.meta.dirname, '../PowerControl/steam-appearance/themes');
const map = new Map(Object.values(JSON.parse(fs.readFileSync(mappingFile, 'utf8')))
  .flatMap(aliases => aliases.slice(0,-1).map(alias => [alias, aliases.at(-1)])));
const resolve = name => map.get(name) ?? name;
const translate = css => css.replace(/\.([_a-zA-Z]+[_a-zA-Z0-9-]*)/g, (match,name) => map.has(name) ? '.' + resolve(name) : match);
const names = Object.fromEntries(Object.entries({
  play:'appactionbutton_ButtonChild_2AzIX', green:'appactionbutton_Green_3cI5T',
  cover:'appportrait_LibraryItemBox_WYgDg', setting:'gamepaddialog_Field',
  dialog:'gamepaddialog_Button_1kn70',
  streaming:'appactionbutton_StreamingSelector_2q-gZ',
}).map(([key,name]) => [key,resolve(name)]));
for(const name of Object.values(names)) assert(native.includes('.'+name), `Installed Valve rule missing for ${name}`);

const browser = await chromium.launch({headless:true,executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
try {
  const page = await browser.newPage();
  await page.setContent(`<body class="BasicUI"><main style="margin:48px;display:grid;gap:25px;width:230px">
    <button id="outside">Outside</button>
    <div class="${names.green}"><button id="play" class="${names.play} Focusable">Play</button><button id="stream" class="${names.play} ${names.streaming} Focusable">Stream</button></div>
    <button id="action" class="${names.play} Focusable">Manage</button>
    <div id="setting" class="${names.setting} Focusable" tabindex="0">Setting</div>
    <button id="dialog" class="${names.dialog} DialogButton">Dialog</button>
    <div style="background:#344264;height:120px" id="cover" class="${names.cover} Focusable" tabindex="0">Game</div>
    </main></body>`);
  const nativeStyle = await page.addStyleTag({content:native});
  const controls = ['play','stream','action','setting','dialog','cover'];
  const read = () => page.evaluate(ids => Object.fromEntries(ids.map(id => {
    const el=document.getElementById(id), s=getComputedStyle(el), r=el.getBoundingClientRect();
    return [id,{fill:s.backgroundColor,outline:s.outlineStyle,width:s.outlineWidth,color:s.outlineColor,
      animation:s.animationName,box:[r.x,r.y,r.width,r.height]}];
  })),controls);
  const select = id => page.evaluate(id => {
    for(const node of document.querySelectorAll('.gpfocus')) node.classList.remove('gpfocus');
    document.getElementById(id)?.classList.add('gpfocus');
  },id);
  await page.locator('#outside').focus();
  const css = name => fs.readFileSync(path.join(themes,'Round',name),'utf8');
  const shared = await page.addStyleTag({content:translate(css('shared.css') + css('intensity/10px.css'))});
  const option = await page.addStyleTag({content:translate(css('round-outline.css'))});
  const resting = await read(), rows = {};
  for(const id of controls){
    await select(id);
    const painted = await read();
    assert.equal(await page.evaluate(() => document.activeElement.id),'outside');
    for(const peer of controls.filter(peer=>peer!==id)) assert.deepEqual(painted[peer],resting[peer],`${id} must not highlight ${peer}`);
    assert.deepEqual(painted[id].box,resting[id].box,`${id} must not move or resize`);
    rows[id]=painted[id];
  }
  fs.mkdirSync(output,{recursive:true});
  fs.writeFileSync(path.join(output,'paint.json'),JSON.stringify({names,resting,rows},null,2));
  assert.equal(rows.play.fill,'rgb(89, 191, 64)','Play stays green during a gamepad-only focus handoff');
  assert.equal(rows.stream.fill,'rgb(255, 255, 255)','Streaming selector stays white inside the green Play group');
  assert.equal(rows.action.fill,'rgb(26, 159, 255)','Manage stays blue during a gamepad-only focus handoff');
  for(const id of ['setting','dialog','cover']){
    assert.equal(rows[id].outline,'solid',`${id} paints a static selection outline`);
    assert.equal(rows[id].width,'2px');
    assert.equal(rows[id].animation,'none');
  }
  // Replay the visible page receiving new selection classes before browser focus returns.
  await page.evaluate(() => document.body.classList.remove('BasicUI'));
  await select('play');
  assert.notEqual((await read()).play.fill,rows.play.fill,'Desktop never uses the fallback');
  await page.evaluate(() => document.body.classList.add('BasicUI'));
  await page.locator('#play').evaluate(el=>{el.disabled=true;});
  assert.notEqual((await read()).play.fill,rows.play.fill,'Disabled Play must not paint as playable');
  await page.locator('#play').evaluate(el=>{el.disabled=false;});
  assert.equal((await read()).play.fill,rows.play.fill);
  for(const id of ['cover','play','setting','action','cover']){
    await select(id);
    const frame=await read();
    for(const peer of controls) assert.deepEqual(frame[peer],peer===id?rows[id]:resting[peer]);
  }
  await page.locator('#play').focus();
  await select('play');
  assert.equal((await read()).play.fill,rows.play.fill,'Native DOM focus keeps Valve green');
  await page.locator('#outside').focus();
  assert.equal((await read()).play.fill,rows.play.fill,'Release of browser focus does not clear gamepad paint');
  await select('missing');
  assert.deepEqual(await read(),resting,'Moving off the control clears the fallback');
  // Exercise cascade order independently of selection state and slot geometry.
  await nativeStyle.evaluate(el => el.parentNode.append(el));
  const lateNative={};
  const paintOnly=({fill,outline,width,color})=>({fill,outline,width,color});
  for(const id of controls){
    await select(id);
    lateNative[id]=paintOnly((await read())[id]);
  }
  fs.writeFileSync(path.join(output,'late-native-paint.json'),JSON.stringify(lateNative,null,2));
  for(const id of controls) assert.deepEqual(lateNative[id],paintOnly(rows[id]),`${id}: late native CSS must not erase selection paint`);
  // A scroll clip can flush against all four sides of a selected item.
  // Computed outline style alone cannot tell whether these pixels survived.
  const cropped = {};
  for(const id of ['cover','setting','dialog']){
    const target=page.locator('#'+id);
    const clipId='clip-'+id;
    await target.evaluate((el,clipId)=>{
      const clip=document.createElement('div');
      const {width,height}=el.getBoundingClientRect();
      clip.id=clipId;
      Object.assign(clip.style,{overflow:'hidden',width:`${width}px`,height:`${height}px`,background:'#20242a'});
      el.before(clip);clip.append(el);
      Object.assign(el.style,{width:'100%',height:'100%',display:'block',boxSizing:'border-box'});
    },clipId);
    await select(id);
    const sample=async suffix=>{
      const raster=await page.locator('#'+clipId).screenshot({path:path.join(output,clipId+suffix+'.png'),scale:'css'});
      const image=PNG.sync.read(raster);
      const pixel=(x,y)=>Array.from(image.data.subarray((y*image.width+x)*4,(y*image.width+x)*4+3));
      const x=Math.floor(image.width*0.78);
      const edge=pixel(x,0), interior=pixel(x,5);
      return {edge,interior,contrast:Math.max(...edge.map((c,i)=>Math.abs(c-interior[i])))};
    };
    cropped[id]=await sample('');
    await target.focus();
    assert.equal(await target.evaluate(el=>el.matches('.gpfocus:focus')),true);
    cropped[id+'AfterFocus']=await sample('-after-focus');
    await page.locator('#outside').focus();
    cropped[id+'AfterBlur']=await sample('-after-blur');
  }
  fs.writeFileSync(path.join(output,'clipped-pixels.json'),JSON.stringify(cropped,null,2));
  for(const [id,pixels] of Object.entries(cropped)) assert(pixels.contrast>=45,`${id}: selected edge must be visible even with an ancestor clip`);
  // The details actions use a fill, not a border. Verify painted pixels survive
  // a tight clip and remain distinct from the unselected button through handoff.
  const actionPixels = {};
  for(const id of ['play','action']){
    const target=page.locator('#'+id);
    await target.evaluate(el=>{
      const clip=document.createElement('div');
      const {width,height}=el.getBoundingClientRect();
      Object.assign(clip.style,{overflow:'hidden',width:`${width}px`,height:`${height}px`});
      el.before(clip);clip.append(el);
      Object.assign(el.style,{width:'100%',height:'100%',display:'block',boxSizing:'border-box'});
    });
    const sample=async phase=>{
      const raster=await target.screenshot({path:path.join(output,id+'-'+phase+'.png'),scale:'css'});
      const image=PNG.sync.read(raster);
      const x=Math.floor(image.width*0.8), y=Math.floor(image.height*0.6);
      return Array.from(image.data.subarray((y*image.width+x)*4,(y*image.width+x)*4+3));
    };
    await select('missing');
    const rest=await sample('rest');
    await select(id);
    const before=await sample('gamepad');
    await target.focus();
    assert.equal(await target.evaluate(el=>el.matches('.gpfocus:focus')),true);
    const focused=await sample('dom');
    await page.locator('#outside').focus();
    const after=await sample('blur');
    actionPixels[id]={rest,before,focused,after};
  }
  fs.writeFileSync(path.join(output,'clipped-action-pixels.json'),JSON.stringify(actionPixels,null,2));
  for(const [id,{rest,before,focused,after}] of Object.entries(actionPixels)){
    const contrast=rgb=>Math.max(...rgb.map((value,i)=>Math.abs(value-rest[i])));
    const expected=id==='play'?[89,191,64]:[26,159,255];
    assert(contrast(before)>=45,`${id}: gamepad selection must paint a distinct fill`);
    assert.deepEqual(before,expected,`${id}: the sample must read the fill, not a label pixel`);
    assert.deepEqual(focused,before,`${id}: DOM focus must keep the same selection fill`);
    assert.deepEqual(after,before,`${id}: DOM blur must return to the same gamepad fill`);
  }
  await select('play');
  await option.evaluate(el=>el.remove());
  assert.notEqual((await read()).play.fill,rows.play.fill,'Disabling the Round outline option removes the added paint');
  await shared.evaluate(el=>el.remove());
  console.log('PASS: same visible Play/Manage fills and visible settings/dialog/cover outlines through clipped focus handoff');
} finally { await browser.close(); }
