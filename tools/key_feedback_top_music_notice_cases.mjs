import assert from 'node:assert/strict';

export async function topMusicNoticeFeedback(page,input,expected,late){
  const disc=page.getByRole('button',{name:'音乐播放',exact:true});
  const notice=page.getByRole('alertdialog',{name:'音乐播放提示'});
  const choose=notice.getByRole('button',{name:'选择音乐文件夹'});
  const dismiss=notice.getByRole('button',{name:'知道了'});
  const anchor=page.locator('[data-settings-section="device"]');
  const active=element=>element.evaluate(el=>el===document.activeElement);
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds);
  const calls=()=>page.evaluate(()=>{const {picks,writes}=window.__fixture.musicTransport;return {picks,writes};});
  const picker=()=>page.waitForFunction(()=>typeof window.__fixture.musicTransport.finishPick==='function');
  const writer=()=>page.waitForFunction(()=>typeof window.__fixture.musicTransport.finishWrite==='function');
  const respond=(which,value)=>page.evaluate(({which,value})=>{
    const f=window.__fixture.musicTransport;const fn=f[which];delete f[which];fn(value);
  },{which,value});
  const path='C:/fixture/transport';
  await page.evaluate(()=>{window.__fixture.musicTransport={picks:0,writes:[],tracks:[]};});
  await anchor.focus();
  assert.equal(await disc.evaluate(el=>el.tabIndex),-1);
  assert.equal(await disc.getAttribute('data-gp-ignore'),'');
  const open=async(audible=true)=>{
    await clear();await disc.tap();await notice.waitFor();
    assert.equal(await active(dismiss),true);
    assert.deepEqual(await sounds(),audible?expected('ShowModal'):[]);
  };
  const closed=()=>page.locator('.music-folder-notice').waitFor({state:'detached'});
  await open();
  assert.deepEqual(await input('nav-left'),expected('BasicNav'));
  assert.ok(await active(choose));
  assert.deepEqual(await input('nav-right'),expected('BasicNav'));
  assert.ok(await active(dismiss));
  if(!late){
    assert.deepEqual(await input('back'),expected('HideModal'));
    await closed();assert.ok(await active(anchor));
    await open();assert.deepEqual(await input('confirm'),expected('HideModal'));await closed();
    await open();await clear();await dismiss.tap();await closed();
    assert.deepEqual(await sounds(),expected('HideModal'));
    await open();assert.deepEqual(await input('back',[1,1,1]),[]);await closed();
    await page.evaluate(()=>window.__sectionFeedback.setSound(false));
    await open(false);assert.deepEqual(await input('nav-left'),[]);assert.ok(await active(choose));
    assert.deepEqual(await input('back'),[]);await closed();
    await page.evaluate(()=>window.__sectionFeedback.setSound(true));
    assert.deepEqual(await calls(),{picks:0,writes:[]});
    await open();assert.deepEqual(await input('nav-left'),expected('BasicNav'));
    assert.deepEqual(await input('confirm'),[]);await picker();
    await respond('finishPick',null);await closed();
    assert.deepEqual(await sounds(),[]);assert.deepEqual(await calls(),{picks:1,writes:[]});
    await open();await clear();await choose.tap();await picker();await respond('finishPick',path);await writer();
    assert.deepEqual(await sounds(),[]);await respond('finishWrite','mismatch');await closed();
    assert.deepEqual(await sounds(),[]);
    await open();assert.deepEqual(await input('nav-left'),expected('BasicNav'));
  }else{
    await page.evaluate(()=>{const div=document.createElement('div');div.id='cover-music';div.dataset.gpModal='';div.style.cssText='position:fixed;inset:0;z-index:99999';document.body.append(div);});
    assert.deepEqual(await input('back'),[]);
    assert.equal(await notice.isVisible(),true,'The old popup cannot claim the upper layer’s B');
    await page.locator('#cover-music').evaluate(el=>el.remove());
    await dismiss.focus();assert.deepEqual(await input('nav-left'),expected('BasicNav'));
  }
  assert.deepEqual(await input('confirm'),[]);await picker();
  await respond('finishPick',path);await writer();assert.deepEqual(await sounds(),[]);
  if(late){assert.deepEqual(await input('back'),expected('HideModal'));await closed();await clear();}
  await respond('finishWrite','accepted');
  await page.waitForFunction(()=>document.querySelector('.music-disc')?.getAttribute('title')?.startsWith('播放：'));
  await closed();
  assert.deepEqual(await sounds(),late?[]:expected('DefaultOk'));
  assert.deepEqual(await calls(),late?{picks:1,writes:[path]}:{picks:3,writes:[path,path]});
}
