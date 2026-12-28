// Run at the repository root with React 18, ReactDOM 18 and Playwright available to Node.
// Steam widgets and hardware are inert. This runs the original production TSX in Chromium.
const path=require('path')
;(async()=>{
 const {withBrowserFixtureOutput}=await import('./fixtures/browser_fixture_output.mjs')
 const {fixtureBrowserExecutable}=await import('./fixtures/hwinfo_fixture_output.mjs')
 const {launchBootBrowser}=await import('./boot_modes_fixture/harness.mjs')
 const channel=process.env.YMCC_TEST_BROWSER
 const override=process.env.YMCC_UI_BROWSER_EXE
 if(channel&&override)throw Error('Specify one Decky browser selector')
 const options=override?{executablePath:fixtureBrowserExecutable(override)}:{channel:channel||'msedge'}
 const receipt=await withBrowserFixtureOutput(null,async()=>{
const {chromium}=require('playwright')
const esbuild=require(require.resolve('esbuild',{paths:[process.cwd()]}))
const code=esbuild.buildSync({entryPoints:['decky-plugin/src/MenuSettings.tsx'],bundle:true,write:false,
 jsxFactory:'React.createElement',jsxFragment:'React.Fragment',format:'iife',globalName:'menuModule'}).outputFiles[0].text
const dropdown=esbuild.buildSync({entryPoints:['decky-plugin/src/AnchoredDropdown.tsx'],bundle:true,write:false,
 jsxFactory:'React.createElement',jsxFragment:'React.Fragment',format:'iife',globalName:'dropdownModule'}).outputFiles[0].text
 const session=await launchBootBrowser(()=>chromium,options)
 const {browser}=session
 try{
 const page=await browser.newPage()
 const errors=[]
 page.on('pageerror',e=>errors.push(String(e)))
 await page.setContent('<!doctype html><body></body>')
 for(const name of ['react','react-dom'])await page.addScriptTag({path:path.join(path.dirname(require.resolve(name+'/package.json')),'umd',name+'.production.min.js')})
 await page.addScriptTag({content:'const SP_REACT=React;'+code+';'+dropdown})
 const report=await page.evaluate(async()=>{
 const tick=()=>new Promise(r=>setTimeout(r,10)),flush=fn=>ReactDOM.flushSync(fn),el=React.createElement
 const requests=[],demand=new Set(),links=new Set(),replies=new Set(),tests=[]
 let online=true, counter=0,light,level,display,confirmBtn
 const client={
 setPassiveDemand(ch,v){v?demand.add(ch):demand.delete(ch)},
 subscribe(fn){links.add(fn);fn({connected:online});return ()=>links.delete(fn)},
 subscribeExtra(fn){replies.add(fn);return ()=>replies.delete(fn)},
 sendControls(r){if(!online||!demand.has(['quick','monitorMenu','musicMenu','rumbleMenu','display'].includes(r.kind)?r.kind:'controls'))return false;requests.push(r);return true}}
 const host={crypto:{randomUUID:()=>'mock-'+(++counter)},setTimeout:setTimeout.bind(window),clearTimeout:clearTimeout.bind(window)}
 const check=(title,ok)=>tests.push([title,!!ok])
 const ui={Field:p=>el('div',null,p.description,p.children),Focusable:p=>el('section',{className:p.className},p.children),
 SliderField:p=>{if(p.label.props.children.includes('音量'))level=p;else light=p;return el('span',null,p.label)},
 DialogButton:p=>{if(String(p.children).includes('确认关闭'))confirmBtn=p;return el('button',{onClick:p.onClick,disabled:p.disabled,className:p.className,'aria-expanded':p['aria-expanded']},p.children)},
 PanelSectionRow:p=>el('div',null,p.children)}
 const choices={},toggles={}
 ui.PanelSection=p=>el('div',null,p.children)
 ui.ToggleField=p=>{toggles[p.label]=p;return el('button',{onClick:()=>p.onChange(!p.checked),disabled:p.disabled},p.label)}
 // Exercise the real inline dropdown and its focus return, only stub Steam widgets.
 window.DFL={
  Focusable:React.forwardRef((p,ref)=>el('div',{ref,role:p.role,tabIndex:p.focusable?0:-1,className:p.className,
   'aria-selected':p['aria-selected'],'aria-disabled':p['aria-disabled'],onClick:p.onActivate,onKeyDownCapture:p.onKeyDownCapture},p.children)),
  DropdownItem:p=>el('div',null,p.label,el('button',{disabled:p.disabled,onClick:p.onMenuWillOpen,
   ref:element=>p.dropDownControlRef.current={element}},p.rgOptions.find(o=>o.data===p.selectedOption)?.label))
 }
 const topologyLabel='多显示器切换'
 const Dropdown=p=>{
  if(p.label.includes('分辨率'))display=p
  choices[p.label]=p
  return p.label===topologyLabel?el(dropdownModule.AnchoredDropdown,p):el('span',null,p.label)
 }
 const mount=async(type,props={})=>{const root=document.body.appendChild(document.createElement('div'));const v=ReactDOM.createRoot(root)
 flush(()=>v.render(el(menuModule[type],{ui,client,host,Dropdown,...props})));await tick()
 return {root,close(){flush(()=>v.unmount());root.remove()},click(label){const b=[...root.querySelectorAll('button')].find(b=>b.textContent===label);if(!b)return false;flush(()=>b.click());return true}}}
 const connect=value=>flush(()=>{online=value;for(const fn of links)fn({connected:online})})
 const last=()=>requests.at(-1)
 const ack=(p=last(),more={})=>flush(()=>{for(const fn of replies)fn({type:'ymcc-controls',clientId:p.clientId,kind:p.op==='level'?undefined:p.kind,seq:p.seq,ok:true,volume:35,brightness:50,choice:{size:'',hz:0},sizes:[{label:'保持当前',value:''},{label:'small',value:'small'}],rates:[],revision:1,...more})})
 const a=await mount('MenuSettings');ack()
 const b=await mount('MenuSettings');ack()
 a.close()
 check('older gear cleanup preserves new demand',demand.has('controls'))
 b.click('Wi-Fi');check('replacement can list Wi-Fi',last().op==='list')
 b.close()
 const p=await mount('MenuSettings');ack()
 const q=await mount('MenuSettings');ack();q.close()
 check('underlying loader resumes with fresh read',last().op==='open'&&demand.has('controls'))
 p.close()
 const g=await mount('MenuSettings');ack()
 let beforeDrag=requests.length
 const drag=level
 flush(()=>drag.onChange(55));flush(()=>drag.onChange(59))
 check('slider drafts emit no device traffic',requests.length===beforeDrag)
 flush(()=>drag.onChangeComplete(59));flush(()=>drag.onChangeComplete(59))
 check('current volume commits once',requests.length===beforeDrag+1&&last().op==='level'&&last().kind==='volume'&&last().value===59&&last().expected===35)
 ack(last(),{volume:59})
 const stale=level;connect(false);connect(true);ack(last(),{volume:59})
 let n=requests.length;flush(()=>stale.onChangeComplete(78))
 check('previous slider release after reconnect is retired',requests.length===n)
 if(last().op==='level')ack()
 g.click('Wi-Fi');ack(last(),{result:{enabled:true,items:[{name:'Demo',id:'1'}]}})
 check('Wi-Fi item rendered',g.root.innerText.includes('Demo'))
 g.click('Demo连接')
 check('wireless connect reaches only the selected entry',last().kind==='wifi'&&last().op==='connect'&&last().device==='1')
 ack(last(),{result:{enabled:true,items:[{name:'Demo',id:'1',connected:true}]}})
 g.click('Demo断开')
 check('wireless disconnect reaches the same entry',last().kind==='wifi'&&last().op==='disconnect'&&last().device==='1')
 ack(last(),{result:{enabled:true,items:[{name:'Demo',id:'1'}]}})
 g.click('刷新');ack(last(),{ok:false,error:'offline'})
 check('failure clears previously actionable wireless results',!g.root.innerText.includes('Demo'))
 g.click('蓝牙');ack(last(),{result:{enabled:true,items:[]}})
 n=requests.length;g.click('关闭蓝牙');check('BT off requires confirmation',requests.length===n&&confirmBtn)
 const oldConfirm=confirmBtn;g.click('取消')
 if(oldConfirm)flush(()=>oldConfirm.onClick())
 check('late confirmed click after cancel cannot switch off BT',requests.length===n)
 if(last().op==='power')ack(last(),{result:{enabled:false,items:[]}})
 g.click('关闭蓝牙')
 flush(()=>oldConfirm.onClick())
 check('previous confirmation cannot accept a re-opened prompt',requests.length===n)
 g.click('确认关闭蓝牙')
 check('deliberate two-step confirmation issues one BT change',last().op==='power'&&last().enabled===false&&last().kind==='bt'&&requests.length===n+1)
 ack(last(),{result:{enabled:false,items:[]}})
 g.click('开启蓝牙');n=requests.length;ack(last(),{result:{enabled:true,items:[]}})
 check('BT power on performs one list, not a false empty list',requests.length===n+1&&last().op==='list'&&last().kind==='bt')
 if(last().op==='list')ack(last(),{result:{enabled:true,items:[{id:'q',name:'Controller'}]}})
 g.click('刷新');n=requests.length;ack(last(),{result:{}})
 check('incomplete list terminates without a loop',requests.length===n&&g.root.innerText.includes('未能读取'))
 const clickHead=label=>flush(()=>[...g.root.querySelectorAll('.gear-heading')].find(b=>b.textContent.startsWith(label)).click())
 check('standalone fallback uses the same Bluetooth then Wi-Fi order',g.root.querySelector('.gear-heading').textContent.startsWith('蓝牙'))
 const openHeads=()=>[...g.root.querySelectorAll('.gear-heading')].map(e=>e.getAttribute('aria-expanded')).join()
 n=requests.length;clickHead('蓝牙')
 check('collapse requires no refresh',openHeads()==='false,false'&&n===requests.length)
 clickHead('Wi-Fi')
 check('Wi-Fi list only once on expand',openHeads()==='false,true'&&last().kind==='wifi'&&last().op==='list'&&requests.length===n+1)
 ack(last(),{result:{enabled:true,cached:true,items:[{id:'w',name:'WIFI DEV'}]}})
 check('stale WLAN scan is identified',g.root.innerText.includes('缓存'))
 clickHead('蓝牙')
 check('BT replaces the Wi-Fi view, no stale controls',openHeads()==='true,false'&&!g.root.innerText.includes('WIFI DEV')&&last().kind==='bt')
 ack(last(),{result:{enabled:true,items:[{id:'b1',name:'Headset',paired:true},{id:'b2',name:'Controller'}]}})
 g.click('Controller配对')
 check('pair addresses only selected BT device',last().kind==='bt'&&last().op==='pair'&&last().device==='b2')
 ack(last(),{result:{enabled:true,items:[{id:'b1',name:'Headset',paired:true}]}})
 g.click('Headset管理')
 check('paired device opens settings',last().op==='settings'&&last().kind==='bt')
 ack(last(),{result:{}})
 g.click('刷新')
 ack(last(),{result:{enabled:false,items:[{name:'Stale',id:'s'}]}})
 check('powered-off blocks stale results',!g.root.innerText.includes('Stale')&&g.root.innerText.includes('开启蓝牙'))
 clickHead('蓝牙')
 g.click('刷新亮度和音量')
 check('manual level read remains available',last().op==='open'&&!last().kind)
 ack()
 const oldSlider=light
 const brightnessUpdate=(scope,brightness,dedicated=true)=>ack(last(),{kind:'brightness',update:true,lightScope:scope,brightness,dedicated})
 n=requests.length;brightnessUpdate('42',50)
 check('same brightness but new dedicated profile is rendered without a read',g.root.innerText.includes('专属亮度')&&requests.length===n)
 flush(()=>oldSlider.onChangeComplete(60))
 check('an old brightness release cannot write to a new game with the same value',requests.length===n)
 if(last().op==='level')ack()
 brightnessUpdate('43',72,false);brightnessUpdate('42',50)
 check('late brightness publication rejected',g.root.innerText.includes('全局亮度')&&g.root.innerText.includes('72%'))
 const validLight=light;flush(()=>validLight.onChange(67));brightnessUpdate('42',50)
 check('retired brightness update cannot erase a current drag',g.root.innerText.includes('67%'))
 flush(()=>validLight.onChangeComplete(67))
 check('current brightness release carries the displayed scope',last().kind==='brightness'&&last().expected===72&&last().lightScope==='43')
 ack(last(),{brightness:67,lightScope:'44'})
 clickHead('Wi-Fi');n=requests.length
 brightnessUpdate('45',59)
 check('notification during Wi-Fi scan does not settle radio',last().op==='list'&&last().kind==='wifi'&&g.root.innerText.includes('59%')&&g.root.querySelector('.gear-heading').disabled)
 ack(last(),{result:{enabled:false,items:[]}})
 g.click('开启 Wi-Fi');ack(last(),{result:{enabled:true,items:[]}})
 check('Wi-Fi on lists once',last().kind==='wifi'&&last().op==='list'&&requests.length===n+2)
 n=requests.length;ack(last(),{result:{enabled:true,items:[]}})
 check('empty Wi-Fi list is terminal',requests.length===n&&g.root.innerText.includes('未发现可用网络'))
 clickHead('Wi-Fi')
 const y=await mount('DisplaySettings');const yOpen=last();ack()
 check('distinct channels coexist',demand.size===2&&y.root.innerText.includes('分辨率'))
 const staleSelection=display
 connect(false);connect(true);await tick()
 const next=requests.slice(requests.indexOf(yOpen)+1)
 check('reconnect only reads and restores both',next.length===2&&next.every(r=>r.op==='open')&&next.some(r=>r.kind==='display'))
 for(const r of next)ack(r)
 ack(yOpen,{revision:100,dedicated:true})
 check('old display response does not paint on new peer',!y.root.innerText.includes('专属'))
 n=requests.length;flush(()=>staleSelection.onChange({data:'small'}))
 check('stale selection after reconnect is retired',n===requests.length)
 const y2=await mount('DisplaySettings');const read=last();ack()
 y.close()
 check('old Y cleanup preserves display demand',demand.has('display'))
 flush(()=>display.onMenuWillOpen());flush(()=>display.onChange({data:'small'}))
 check('current dropdown submits once',last().op==='choose'&&last().clientId===read.clientId)
 const edit=last()
 connect(false);connect(true)
 check('interrupted display write is never replayed',requests.slice(requests.indexOf(edit)+1).length===2&&requests.slice(requests.indexOf(edit)+1).every(v=>v.op==='open'))
 const fresh=requests.slice(requests.indexOf(edit)+1)
 for(const r of fresh)ack(r,r.kind==='display'?{ok:false,error:'timeout'}:{})
 check('failed display read allows explicit retry',y2.click('重新读取')&&last().kind==='display'&&last().op==='open')
 const again=last()
 ack(again,{revision:2});ack(edit,{revision:10,dedicated:true})
 check('old display write receipt cannot replace retry',y2.root.innerText.includes('全局分辨率'))
 y2.close();g.close()
 const slots={profile:'全局模式',display:el(menuModule.DisplaySettings,{ui,host,client,Dropdown}),trainer:'修改器',speed:'游戏变速',lossless:el('button',null,'启用小黄鸭')}
 const gear=await mount('MenuPage',{kind:'quick',identity:'2077',slots})
 const toolbar=[['switch','切换程序'],['desktop','返回桌面'],['pause','暂停游戏'],['download','关屏下载'],['close','关闭游戏']].map(([id,label])=>({id,label}))
 const openQuick=requests.findLast(r=>r.kind==='quick'&&r.op==='open')
 const levelsOpen=requests.findLast(r=>r.kind===undefined&&r.op==='open')
 const modesOpen=requests.findLast(r=>r.kind==='display'&&r.op==='open')
 ack(modesOpen)
 ack(levelsOpen,{lightScope:'1',dedicated:false})
 toolbar.push({id:'topology',label:'多显示器切换',options:[{value:'internal',label:'仅显示本机'},{value:'external',label:'仅显示外接'},{value:'clone',label:'同时显示'},{value:'extend',label:'扩展模式'}]})
 toolbar.push({id:'trainerBoot',label:'修改器合集开机启动',value:false})
 const apps=['此电脑','edge浏览器','任务管理器','关屏下载','复古键盘']
 toolbar.push(...apps.map((label,i)=>({id:'app:'+i,label,appIcon:['computer-b','browser-b','task-a','download-a','keyboard-a'][i]})))
 ack(openQuick,{rows:toolbar,pane:''})
 check('one quick lease and one shared controls lease for both levels and radios',openQuick.kind==='quick'&&openQuick.identity==='2077'&&demand.size===3&&demand.has('display')&&demand.has('controls')&&demand.has('quick'))
 const expected=['全局分辨率','刷新率','多显示器切换','全局亮度','音量','快捷软件','修改器','游戏变速','录像','启用小黄鸭','快捷应用',...apps,'蓝牙','Wi-Fi']
 check('legacy trainer startup hidden',!gear.root.textContent.includes('修改器合集开机启动'))
 // Toolbar and the saved app grid may both contain 关屏下载.
 const ordered=expected.map(label=>gear.root.innerText.indexOf(label,apps.includes(label)?gear.root.innerText.indexOf('快捷应用'):0))
 check('real DOM order: display, levels, software with recording, Bluetooth and Wi-Fi',ordered.every((v,i)=>v>=0&&(!i||v>ordered[i-1])))
 const plain=gear.root.querySelector('[role=separator]')
 check('software and apps each have a title and radios follow one plain divider',[...gear.root.querySelectorAll('.gear-section-title')].map(el=>el.textContent).join('/')==='快捷软件/快捷应用'&&plain?.textContent===''&&plain.nextElementSibling?.textContent.includes('蓝牙'))
 const grid=[...gear.root.querySelectorAll('.gear-app-pair')]
 check('two per gamepad row and final odd app is not stretched',grid.map(r=>r.children.length).join()==='2,2,1'&&grid[0].children[0].offsetTop===grid[0].children[1].offsetTop&&grid[2].children[0].offsetWidth===grid[0].children[0].offsetWidth)
 check('only existing app entries with shared local glyphs',grid.flatMap(r=>[...r.querySelectorAll('button svg')]).filter(el=>el.querySelector('path')).length===5&&!/添加应用|恢复默认|删除|重命名/.test(gear.root.innerText))
 check('each slider and radio appears once',gear.root.querySelectorAll('.gear-group').length===2&&gear.root.innerText.split('全局亮度').length===2)
 check('legacy pause omitted; download immediately before close',gear.root.querySelector('.gear-toolbar').textContent==='切换程序返回桌面关屏下载关闭游戏'&&gear.root.querySelectorAll('.gear-toolbar button').length===4)
 check('split duck uses independent activation and settings',gear.root.querySelectorAll('.gear-split button').length===2)
 const modes=choices[topologyLabel]
 check('handheld topology offers exactly four actions without claiming current state',modes.selectedLabel==='选择模式'&&modes.selectedOption===''&&modes.rgOptions.map(o=>o.label).join('/')==='仅显示本机/仅显示外接/同时显示/扩展模式')
 n=requests.length
 gear.click('选择模式')
 const options=[...gear.root.querySelectorAll('[role=option]')]
 check('inline switcher starts on the handheld and has no extra placeholder option',options.length===4&&document.activeElement===options[0]&&options[0].textContent==='仅显示本机')
 const key=key=>flush(()=>document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true})))
 key('ArrowDown');key('ArrowDown')
 check('moving to mirror does not apply it',document.activeElement===options[2]&&options[2].textContent==='同时显示'&&requests.length===n)
 key('Escape')
 check('cancel returns focus to the same trigger without writing',document.activeElement.textContent==='选择模式'&&!gear.root.querySelector('[role=listbox]')&&requests.length===n)
 n=requests.length
 gear.click('关闭游戏');gear.click('取消')
 check('cancel close has no host effect',n===requests.length)
 flush(()=>gear.root.querySelector('.gear-split button:last-child').click())
 check('settings requests the YMCC pane only',last().op==='pane'&&last().pane==='lossless')
 ack(last(),{revision:2,pane:'lossless',rows:[{id:'frame',value:'LSFG3',label:'帧生成',options:[{value:'LSFG4',label:'LSFG 4.0'}]},
  {id:'boot',value:false,label:'开机启动'},{id:'saveLossless',label:'应用'}]})
 check('app buttons disabled while editing another pane',[...gear.root.querySelectorAll('.gear-app-pair button')].every(b=>b.disabled))
 check('topology cannot be edited inside a different pane',choices[topologyLabel].disabled)
 check('trainer startup cannot write through a different settings pane',!toggles['修改器合集开机启动'])
 const editing=choices['帧生成'];n=requests.length
 flush(()=>editing.onChange({data:'LSFG4'}));gear.click('开机启动')
 check('no write while drafting settings',requests.length===n)
 gear.click('应用')
 check('one submit for all settings',requests.length===n+1&&last().field==='saveLossless'&&last().value.frame==='LSFG4'&&last().value.boot)
 ack(last(),{revision:3,pane:'',rows:toolbar})
 gear.click('录像');check('capture is lazy',last().op==='pane'&&last().pane==='capture')
 ack(last(),{revision:4,pane:'capture',rows:[{id:'record',label:'开始录制'}]})
 check('recording expands in place',/游戏变速[\s\S]*录像[\s\S]*开始录制[\s\S]*启用小黄鸭/.test(gear.root.textContent))
 let closed=0
 host.SteamUIStore={GetFocusedWindowInstance:()=>({MenuStore:{GetOpenSideMenu:()=>2,GetQuickAccessTab:()=>4,CloseSideMenus:()=>closed++}})}
 gear.click('开始录制');const rec=last()
 check('only the host can accept recording',rec.field==='record'&&closed===0)
 ack(rec,{revision:5,pane:'capture',rows:[],close:true})
 check('accepted capture releases QAM',closed===1)
 gear.close()
 const multiGear=await mount('MenuPage',{kind:'quick',slots})
 ack(requests.findLast(r=>r.kind==='display'&&r.op==='open'),{ok:false,error:'显示模式未确认'})
 ack(requests.findLast(r=>r.kind==='quick'&&r.op==='open'),{rows:toolbar,pane:''})
 check('switch back is available without a single-monitor resolution list',multiGear.root.innerText.includes(topologyLabel)&&!choices[topologyLabel].disabled)
 n=requests.length
 multiGear.click('选择模式')
 const fromMulti=choices[topologyLabel],handheld=multiGear.root.querySelector('[role=option]')
 flush(()=>{handheld.click();handheld.click()})
 check('a double activation submits one host action, not a resolution edit',requests.length===n+1&&last().kind==='quick'&&last().field==='topology'&&last().value==='internal')
 connect(false);connect(true)
 n=requests.length;flush(()=>fromMulti.onChange({data:'external'}))
 check('stale topology gestures cannot change the new session',requests.length===n)
 multiGear.close()
 const launcher=await mount('MenuPage',{kind:'quick',slots})
 ack(requests.findLast(r=>r.kind==='quick'&&r.op==='open'),{rows:toolbar,pane:''})
 const appBtn=launcher.root.querySelector('.gear-app-pair button')
 n=requests.length
 flush(()=>{appBtn.click();appBtn.click()})
 check('double activation requests one mapped launch with no path or value',requests.length===n+1&&last().field==='app:0'&&last().value===undefined&&last().path===undefined)
 ack(last(),{revision:2,close:true,rows:[]})
 check('successful launch closes the owning gear',closed===2)
 launcher.close()
 for(const overlay of [true,false]){
  const owner={IsGamepadUIOverlayWindow:()=>overlay,IsAnyVRWindow:()=>false,
   MenuStore:{GetOpenSideMenu:()=>2,GetQuickAccessTab:()=>4,CloseSideMenus:()=>closed++}}
  host.SteamUIStore={GetFocusedWindowInstance:()=>owner}
  const page=await mount('MenuPage',{kind:'quick',slots,identity:'2077'})
  ack(requests.findLast(r=>r.kind==='quick'&&r.op==='open'),{rows:toolbar,pane:''})
  const prior=requests.length
  page.click('关闭游戏');page.click('确认关闭游戏')
  check('confirmed close is single and names only its own surface '+overlay,requests.length===prior+1&&last().field==='close'&&last().value===(overlay?'steam-overlay':undefined))
  const receipt=last()
  page.close()
  ack(receipt,{revision:2,rows:[],close:true})
  check('late close cannot dismiss a replacement window '+overlay,closed===2)
 }
 const bolt=await mount('MenuPage',{kind:'monitorMenu',nativePanel:el('div',null,'Steam FPS')})
 const provider={id:'provider',label:'监控来源',value:'ymcc',options:[{value:'ymcc',label:'YMCC'},{value:'steam',label:'Steam'}]}
 const hud={id:'drag',label:'锁定拖动',value:true}
 const master={id:'master',label:'监控总开关',value:true}
 ack(last(),{revision:1,rows:[master,hud,{id:'sensors',label:'启动 HWiNFO'},provider],steam:false})
 check('retired HWiNFO button stays absent with an older host',!bolt.root.textContent.includes('HWiNFO'))
 check('master is first and unique',bolt.root.textContent.startsWith('监控总开关')&&bolt.root.textContent.split('监控总开关').length===2)
 check('YMCC replaces native FPS and provider is last',!bolt.root.textContent.includes('Steam FPS')&&bolt.root.textContent.endsWith('锁定拖动监控来源'))
 const previous=choices['监控来源']
 flush(()=>previous.onChange({data:'steam'}))
 check('no optimistic native show',last().field==='provider'&&last().value==='steam'&&!bolt.root.textContent.includes('Steam FPS'))
 ack(last(),{revision:2,rows:[{...master,value:false},{...provider,value:'steam'}],steam:true})
 check('Steam original panel restored following receipt',bolt.root.textContent.includes('Steam FPS')&&!bolt.root.textContent.includes('锁定拖动'))
 n=requests.length;flush(()=>previous.onChange({data:'ymcc'}))
 check('stale provider callback is inert',requests.length===n)
 check('master precedes the native Steam panel',bolt.root.textContent.startsWith('监控总开关Steam FPS'))
 bolt.click('监控总开关')
 check('one master click sends a single explicit boolean',last().field==='master'&&last().value===true&&requests.length===n+1)
 ack(last(),{revision:3,rows:[master,hud,provider],steam:false})
 check('confirmed master enable hides Steam and keeps the selector last',!bolt.root.textContent.includes('Steam FPS')&&bolt.root.textContent.endsWith('监控来源'))
 n=requests.length
 connect(false);connect(true)
 check('reconnect reopens without replaying selection',last().op==='open'&&last().kind==='monitorMenu'&&requests.length===n+1)
 bolt.close()
 const rumble=await mount('MenuPage',{kind:'rumbleMenu'})
 const feedbackRow={id:'strength',label:'震动强度',min:0,max:100,step:1,value:70}
 ack(last(),{rows:[feedbackRow]})
 const strength=light
 n=requests.length
 flush(()=>strength.onChange(32));flush(()=>strength.onChange(33))
 check('rumble draft has no device traffic',requests.length===n&&rumble.root.textContent.includes('33%'))
 flush(()=>strength.onChangeComplete(33));flush(()=>strength.onChangeComplete(33))
 check('one rumble strength request on release',requests.length===n+1&&last().kind==='rumbleMenu'&&last().value===33)
 ack(last(),{revision:2,rows:[{...feedbackRow,value:33}]})
 connect(false);connect(true);ack(last(),{rows:[{...feedbackRow,disabled:true}]})
 n=requests.length;flush(()=>strength.onChangeComplete(91));flush(()=>light.onChangeComplete(74))
 check('retired and unsupported rumble sliders do not write',light.disabled&&requests.length===n)
 rumble.close()
 check('rumble demand retired',!demand.has('rumbleMenu'))
 const player=await mount('MenuPage',{kind:'musicMenu',nativePanel:el('div',null,'Steam 原声音轨')})
 const musicRows=[{id:'prev',label:'上一首'},{id:'play',label:'播放'},{id:'next',label:'下一首'},
  {id:'bass',label:'掌机专用低音强化',value:false},{id:'syncBass',label:'同步为开机不启动'},
  {id:'mode',label:'播放模式',value:'random',options:[{value:'random',label:'随机'}]},{id:'mute',label:'音乐静音',value:false},
  {id:'folder',label:'选择音乐文件夹'},{id:'volume',label:'音乐音量',min:0,max:100,step:1,value:40}]
 ack(last(),{track:'旅行.mp3',rows:musicRows})
 check('single active player with native soundtrack preserved',last().kind==='musicMenu'&&demand.size===1&&
  player.root.querySelector('.music-title').textContent==='旅行.mp3'&&player.root.querySelector('.music-controls').textContent==='上一首播放下一首'&&player.root.textContent.endsWith('Steam 原声音轨'))
 check('music order with legacy host rows',/下一首.*音乐音量.*播放模式.*音乐静音.*掌机专用低音强化.*同步为开机不启动.*选择音乐文件夹.*Steam 原声音轨/s.test(player.root.textContent))
 n=requests.length;player.click('播放');player.click('播放')
 check('single music command before acknowledgement',last().field==='play'&&requests.length===n+1)
 ack(last(),{revision:2,track:'旅行.mp3',rows:musicRows})
 player.click('掌机专用低音强化')
 check('bass goes through the one mounted owner',last().kind==='musicMenu'&&last().field==='bass'&&last().value===true)
 connect(false);connect(true)
 check('music reconnect never replays the bass write',last().op==='open'&&last().kind==='musicMenu'&&requests.length===n+3)
 ack(last(),{track:'旅行.mp3',rows:musicRows.map(r=>r.id==='bass'?{...r,disabled:true}:r)})
 n=requests.length;player.click('掌机专用低音强化')
 check('unconfirmed audio source disables the switch',toggles['掌机专用低音强化'].disabled&&requests.length===n)
 ack(last(),{revision:2,track:'旅行.mp3',rows:musicRows.map(r=>r.id==='bass'?{...r,value:true}:r)})
 check('confirmed bass readback renders on',toggles['掌机专用低音强化'].checked===true)
 const oldBass=toggles['掌机专用低音强化'];connect(false);n=requests.length
 flush(()=>oldBass.onChange(false))
 check('disconnect removes controls but retains Steam soundtrack and rejects stale bass action',requests.length===n&&
  !player.root.innerText.includes('低音强化')&&player.root.innerText.includes('Steam 原声音轨'))
 player.close()
 check('all leases released',!links.size&&!replies.size&&!demand.size)
 return tests
 })
 return {report,errors}
 }finally{await session.close()}
 })
 const {report,errors}=receipt
 console.log(JSON.stringify({report,errors,cleanup:{closed:true,mode:'controls-browser'}}))
 if(errors.length||report.length!==98||new Set(report.map(([title])=>title)).size!==98||
    report.some(([,ok])=>ok!==true))process.exitCode=1
})().catch(e=>{console.error(e);process.exitCode=1})
