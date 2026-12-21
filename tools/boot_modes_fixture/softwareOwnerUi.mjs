import assert from 'node:assert/strict';
const APP_NAME='Four-mode software owner',APP_PATH='C:/fixture/software-owner.exe';

const settled=page=>page.locator('.launch .add:enabled').waitFor();
async function addLibraryWithoutConsent({page,article,focus,command,read,name:appName,path:appPath}){
 const before=read(),inputBefore=structuredClone(before.input),templatesBefore=structuredClone(before.extensions?.bootModes);
 await focus(page,article.locator('.add'));await command(page,'confirm');
 const manage=article.getByRole('button',{name:'添加本地应用',exact:true});assert.equal(await manage.isEnabled(),true);
 await focus(page,manage);await command(page,'confirm');
 const modal=page.locator('[data-gp-modal="boot-mode-apps"]');await modal.waitFor();
 const name=modal.getByRole('textbox',{name:'应用名称',exact:true}),path=modal.getByRole('textbox',{name:'应用路径',exact:true});
 await focus(page,name);await name.fill(appName);await command(page,'nav-down');
 assert.equal(await path.evaluate(el=>el===document.activeElement),true,'app name -> path natural down');await path.fill(appPath);
 await focus(page,modal.getByRole('button',{name:'添加应用',exact:true}));await command(page,'confirm');await modal.waitFor({state:'detached'});
 await settled(page);
 const saved=read(),bank=saved.extensions.bootModes.global;
 assert.deepEqual(bank.softwareLaunch.paths,templatesBefore.global.softwareLaunch.paths,'library edit granted startup');
 assert.deepEqual(saved.extensions.bootModes.scenes,templatesBefore.scenes);
 assert(bank.softwareLaunch.listed.includes(appPath));
 assert.deepEqual(saved.input,inputBefore,'adding an app must not apply input');
 assert.equal(saved.quickApps.apps.filter(row=>row.path===appPath).length,1);
}

export async function editSoftwareOwner({page,mode,focus,command,read,ids}){
 const article=page.locator('[data-boot-module="softwareLaunch"]');
 const baseline=read().extensions.bootModes;
 await settled(page);
 await addLibraryWithoutConsent({page,article,focus,command,read,name:APP_NAME,path:APP_PATH});
 const fx=article.locator('[data-app-module="audioOptimization"]').getByRole('button',{name:'启动',exact:true});
 await focus(page,fx);await command(page,'confirm');await settled(page);
 assert.equal(await fx.getAttribute('aria-pressed'),'true');
 const timing=page.locator('[data-field="softwareLaunch.timing"] button');
 const slider=page.locator('[data-field="softwareLaunch.delay"] input'),delay=ids.indexOf(mode)+2;
 await focus(page,timing);await command(page,'nav-right');assert.equal(await slider.evaluate(el=>el===document.activeElement),true,'timing -> delay must follow the same visual row');
 await command(page,'confirm');assert.equal(await page.evaluate(()=>window.__bootGamepad.editing()),true,'slider requires explicit edit');
 const initial=Number(await slider.inputValue());
 for(let n=0;n<Math.abs(delay-initial);n++)await command(page,delay>initial?'nav-right':'nav-left');
 await command(page,'confirm');await settled(page);assert.equal(Number(await slider.inputValue()),delay);
 await focus(page,timing);await command(page,'confirm');
 await page.locator('[role="listbox"]').waitFor();
 const positions=await page.locator('[role="listbox"]').getByRole('option').evaluateAll(nodes=>({current:nodes.findIndex(el=>el===document.activeElement),target:nodes.findIndex(el=>el.textContent.trim()==='仅手动')}));
 assert(positions.current>=0&&positions.target>=0,'manual timing must be reachable');
 for(let n=0;n<Math.abs(positions.target-positions.current);n++)await command(page,positions.target>positions.current?'nav-down':'nav-up');
 await command(page,'confirm');await page.locator('[role="listbox"]').waitFor({state:'detached'});await settled(page);
 const toggle=article.locator('[data-app-module="softwareLaunch"]').filter({hasText:APP_NAME}).getByRole('button',{name:'启动',exact:true});assert.equal(await toggle.getAttribute('aria-pressed'),'false');await focus(page,toggle);await command(page,'confirm');
 await settled(page);
 assert.equal(await toggle.getAttribute('aria-pressed'),'true');
 assert.deepEqual(read().extensions.bootModes.scenes,baseline.scenes);
 return {baseline,expected:{paths:[APP_PATH],listed:[APP_PATH],timing:'manual',delay},libraryAddedWithoutStartupConsent:true,inputUnchanged:true,naturalTimingSliderDirection:true};
}

export async function verifySoftwareOwner({page,mode,owner,saved,focus,command,read}){
 assert.deepEqual(saved.global.softwareLaunch,owner.expected);
 assert.equal(saved.global.audioOptimization.enabled,true);
 assert.deepEqual(saved.scenes,owner.baseline.scenes);
 const edit=page.getByRole('button',{name:'编辑配置',exact:true});
 await focus(page,edit);await command(page,'confirm');await page.locator('.boot-workbench').waitFor();
 assert.equal(await page.locator('.boot-workbench .launch').count(),0);
 await command(page,'back');await page.locator('.boot-workbench').waitFor({state:'detached'});
 await settled(page);
 assert.equal((await page.locator('[data-field="softwareLaunch.timing"] button').innerText()).trim(),'仅手动');
 assert.equal(Number(await page.locator('[data-field="softwareLaunch.delay"] input').inputValue()),owner.expected.delay);
 assert.equal(await page.locator('[data-boot-module="softwareLaunch"]').locator('[data-app-module="softwareLaunch"]').filter({hasText:APP_NAME}).getByRole('button',{name:'启动',exact:true}).getAttribute('aria-pressed'),'true');
 await addLibraryWithoutConsent({page,article:page.locator('[data-boot-module="softwareLaunch"]'),focus,command,read,
  name:APP_NAME+' after save',path:'C:/fixture/software-owner-after-save.exe'});
 assert.deepEqual(read().extensions.bootModes.global.softwareLaunch.paths,saved.global.softwareLaunch.paths);
 return {policy:owner.expected,libraryAddedWithoutStartupConsent:true,existingPresetLibraryEditWithoutConsent:true,inputUnchanged:true,naturalTimingSliderDirection:true,reopened:true,siblingsPreserved:true};
}
