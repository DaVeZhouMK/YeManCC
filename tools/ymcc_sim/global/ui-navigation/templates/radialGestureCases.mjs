import assert from 'node:assert/strict';
import path from 'node:path';
export async function radialGestureCases({browser,url,height,actionCase,task}){
 const context=await browser.newContext({viewport:{width:1280,height},hasTouch:true}),page=await context.newPage();
 const fresh=async()=>{await page.evaluate(()=>{window.__radialUsage?.unmount();window.__mountRadialWheel();});};
 const pad=async input=>{await page.evaluate(input=>window.__radialUsage.api.gamepad(input),input);};
 const count=()=>page.evaluate(()=>window.__radialUsage.events.length);
 const cues=()=>page.evaluate(()=>window.__radialUsage.cues);
 const direction=async(x,y,phase='down',heldMs=0)=>pad({action:'direction',x,y,phase,heldMs});
 try{
  await page.goto(new URL('/product.html?route=/radial&height='+height,url).href);await page.waitForFunction(()=>window.__previewReady&&window.__mountRadialWheel);await fresh();
  await actionCase('Direction release confirms once; source cancellation and stick centre never execute',height,async()=>{
   await direction(1,0);assert.equal(await count(),0);assert.deepEqual(await cues(),['BasicNav']);
   await direction(1,0,'hold',300);await direction(1,0,'release');assert.deepEqual(await page.evaluate(()=>window.__radialUsage.events),[{id:'ymcc',value:undefined}]);
   await direction(1,0,'release');assert.equal(await count(),1);assert.deepEqual(await cues(),['BasicNav']);
   await fresh();await pad({lx:1,ly:0});await pad({lx:1,ly:0});await pad({lx:0,ly:0});await pad({action:'accept'});assert.equal(await count(),0);assert.equal(await page.locator('.sector-selected').count(),0);assert.deepEqual(await cues(),['BasicNav']);
   await direction(1,0);await pad({action:'direction-cancel'});await direction(1,0,'release');assert.equal(await count(),0);
   await direction(1,0);await page.evaluate(()=>window.__radialUsage.api.pointer('down',248,248,8));await direction(1,0,'release');await page.evaluate(()=>window.__radialUsage.api.pointer('up',248,248,8));await direction(1,0,'release');assert.equal(await count(),0);
   await fresh();await pad({action:'nav-right'});assert.deepEqual(await cues(),['BasicNav']);
   await pad({action:'nav-right'});assert.deepEqual(await cues(),['BasicNav']);assert.equal(await count(),0);
  });
  await actionCase('Same direction hold opens second level; inward direction returns without committing',height,async()=>{
   await fresh();await direction(1,1);assert.equal(await page.locator('.wheel-child').count(),0);
   await direction(1,1,'hold',599);assert.equal(await page.locator('.wheel-child').count(),0);assert.deepEqual(await cues(),['BasicNav']);
   await direction(1,1,'hold',600);assert.equal(await page.locator('.wheel-child').count(),3);assert.equal(await page.locator('[data-radial-wheel]').getAttribute('data-radial-level'),'child');assert.equal(await count(),0);
   await direction(1,1,'hold',690);await direction(1,1,'release');assert.equal(await count(),0);assert.deepEqual(await cues(),['BasicNav','ShowModal']);
   await direction(-1,-1);assert.equal(await page.locator('[data-radial-wheel]').getAttribute('data-radial-level'),'primary');await direction(-1,-1,'release');assert.equal(await count(),0);assert.deepEqual(await cues(),['BasicNav','ShowModal','HideModal']);
   await direction(1,1);await direction(1,1,'hold',600);await direction(1,1,'release');
   await direction(0,1);await direction(0,1,'release');assert.deepEqual(await page.evaluate(()=>window.__radialUsage.events),[{id:'thisPc',value:undefined}]);
  });
  await actionCase('Same-frame D-pad and A confirm only the newly selected target',height,async()=>{
   const chord=(x,y)=>pad({action:'direction',phase:'down',x,y,heldMs:0,confirm:true});
   const events=()=>page.evaluate(()=>window.__radialUsage.events);
   await fresh();await direction(0,-1);await chord(1,0);
   assert.deepEqual(await cues(),['BasicNav','BasicNav']);assert.deepEqual(await events(),[{id:'ymcc',value:undefined}]);
   await direction(1,0,'release');assert.equal(await count(),1);
   await fresh();await chord(1,1);assert.deepEqual(await cues(),['BasicNav','ShowModal']);assert.equal(await count(),0);
   await chord(-1,-1);await direction(-1,-1,'release');
   assert.deepEqual(await cues(),['BasicNav','ShowModal','HideModal']);assert.equal(await count(),0);
   await chord(1,1);await chord(0,1);await direction(0,1,'release');
   assert.deepEqual(await cues(),['BasicNav','ShowModal','HideModal','ShowModal','BasicNav']);
   assert.deepEqual(await events(),[{id:'thisPc',value:undefined}]);
   await fresh();await direction(1,0);await chord(0,0);await direction(1,0,'release');
   assert.deepEqual(await cues(),['BasicNav']);assert.equal(await count(),0);
   await fresh();await chord(0,-1);await chord(1,0);await direction(1,0,'release');
   assert.deepEqual(await cues(),['BasicNav','ShowModal']);assert.deepEqual(await events(),[{id:'tdp',value:15}]);
  });
  await actionCase('Analog hold extends submenu and partial inward movement restores first level',height,async()=>{
   await fresh();await pad({lx:1,ly:-1});assert.equal(await page.locator('.wheel-child').count(),0);
   await page.waitForTimeout(630);await pad({lx:1,ly:-1});assert.equal(await page.locator('.wheel-child').count(),3);
   await pad({lx:.38,ly:-.38});assert.equal(await page.locator('[data-radial-wheel]').getAttribute('data-radial-level'),'primary');assert.equal(await count(),0);
   await pad({lx:0,ly:0});await pad({action:'accept'});assert.equal(await count(),0);assert.deepEqual(await cues(),['BasicNav','ShowModal','HideModal']);
  });
  await actionCase('A, release and touch enter a submenu once; neutral cancels silently',height,async()=>{
   await fresh();await direction(1,1);await pad({action:'accept'});await pad({action:'accept'});
   assert.deepEqual(await cues(),['BasicNav','ShowModal']);await pad({action:'back'});assert.deepEqual(await cues(),['BasicNav','ShowModal','HideModal']);
   await fresh();await direction(1,1);await direction(1,1,'release');assert.deepEqual(await cues(),['BasicNav','ShowModal']);
   await fresh();await page.evaluate(()=>{const api=window.__radialUsage.api;api.pointer('down',326,326,19);api.pointer('up',326,326,19);});
   assert.deepEqual(await cues(),['ShowModal']);assert.equal(await count(),0);
   await fresh();await page.evaluate(()=>{const api=window.__radialUsage.api;api.pointer('down',326,326,20);api.pointer('cancel',326,326,20,true);});assert.deepEqual(await cues(),[]);
   await fresh();await pad({lx:1,ly:-1});await page.waitForTimeout(630);await pad({lx:1,ly:-1});await pad({lx:0,ly:0});
   assert.deepEqual(await cues(),['BasicNav','ShowModal']);assert.equal(await count(),0);
  });
  await actionCase('Top numeric bubble is 4:3 with a glowing linear track and staged application',height,async()=>{
   await fresh();await direction(0,-1);assert.deepEqual(await cues(),['BasicNav']);await pad({action:'direction-cancel'});await direction(0,-1,'release');assert.deepEqual(await cues(),['BasicNav']);
   await direction(0,-1);await direction(0,-1,'release');assert.deepEqual(await cues(),['BasicNav','ShowModal']);
   const bubble=page.locator('[data-radial-value-bubble]');await bubble.waitFor();
   const r=await bubble.locator('.value-bubble-surface').boundingBox();assert.ok(Math.abs(r.width/r.height-4/3)<.01);
   const thumb=page.locator('[data-radial-dial-thumb]');assert.equal(await thumb.getAttribute('role'),'slider');assert.equal(await thumb.getAttribute('aria-valuenow'),'15');assert.notEqual(await thumb.evaluate(el=>getComputedStyle(el).filter),'none');
   const box=await page.locator('.wheel-geometry').boundingBox(),cdp=await context.newCDPSession(page);
   for(const [type,x] of [['touchStart',248],['touchMove',304],['touchEnd',304]])await cdp.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x:box.x+x*box.width/496,y:box.y+126*box.height/496,id:1,radiusX:6,radiusY:6,force:1}]});
   const value=Number(await thumb.getAttribute('aria-valuenow'));assert.ok(value>15&&value<30);assert.equal(await count(),0);
   const adjusted=['BasicNav','ShowModal','SliderUp','SliderUp'];
   assert.deepEqual(await cues(),adjusted.slice(0,-1));
   await direction(1,0);await direction(1,0,'release');assert.equal(Number(await thumb.getAttribute('aria-valuenow')),value+1);assert.equal(await count(),0);assert.deepEqual(await cues(),adjusted);
   await page.locator('[data-radial-wheel]').screenshot({path:path.join(task,'evidence','radial-top-slider-'+height+'.png')});
   await page.evaluate(()=>{const api=window.__radialUsage.api;api.pointer('down',342,126,9);api.pointer('cancel',342,126,9,true);});
   assert.deepEqual(await cues(),adjusted);assert.equal(Number(await thumb.getAttribute('aria-valuenow')),30);
   await pad({action:'value-up'});assert.deepEqual(await cues(),adjusted);
   await pad({action:'value-down'});assert.deepEqual(await cues(),[...adjusted,'SliderDown']);assert.equal(await count(),0);
   await pad({action:'back'});assert.equal(await count(),0);assert.equal(await bubble.count(),0);assert.deepEqual(await cues(),[...adjusted,'SliderDown','HideModal']);
   await direction(0,-1);await direction(0,-1,'release');await pad({action:'value-up'});await pad({action:'accept'});assert.deepEqual(await page.evaluate(()=>window.__radialUsage.events),[{id:'tdp',value:16}]);
   assert.deepEqual(await cues(),[...adjusted,'SliderDown','HideModal','ShowModal','SliderUp']);
  });
 }finally{await page.evaluate(()=>window.__radialUsage?.unmount()).catch(()=>{});await context.close();}
}
