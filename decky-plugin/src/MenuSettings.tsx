/** @jsx localizedElement */
import { localizedElement, useDeckyLanguage } from './language';
import {quickAppGlyph} from '../../src/bridge/quickAppGlyphs'

// Steam can overlap its old and new panels. The host accepts one owner
// per channel, shared by the loader settings and the QAM gear.
const React=SP_REACT
type Panel={start:()=>void;stop:()=>void}
const channels={rumbleMenu:new WeakMap<object,Panel[]>(),musicMenu:new WeakMap<object,Panel[]>(),quick:new WeakMap<object,Panel[]>(),monitorMenu:new WeakMap<object,Panel[]>(),controls:new WeakMap<object,Panel[]>(),display:new WeakMap<object,Panel[]>()}
function mountPanel(client:any,channel:keyof typeof channels,attach:()=>()=>void){
 const owners=channels[channel]
 const stack=owners.get(client)??[]
 const panel:Panel={start(){panel.stop=attach()},stop(){}}
 if(!stack.length){
  owners.set(client,stack)
  client.setPassiveDemand(channel,true)
 }else stack[stack.length-1].stop()
 stack.push(panel)
 panel.start()
 return ()=>{
  const i=stack.indexOf(panel)
  if(i<0)return
  stack.splice(i,1)
  if(i!==stack.length)return
  panel.stop()
  if(stack.length)stack[stack.length-1].start()
  else{owners.delete(client);client.setPassiveDemand(channel,false)}
 }
}
// Both Steam settings surfaces can host this panel. Keep styles local to it.
const gearPaths={
 brightness:'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0',
 volume:'M3 9h4l5-4v14l-5-4H3zM16 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14',
 wifi:'M2 8a16 16 0 0 1 20 0M5.5 12a11 11 0 0 1 13 0M9 16a5.5 5.5 0 0 1 6 0M12 19h.01',
 bt:'M5 6l14 11-7 5V2l7 5L5 18',
 expand:'M6 9l6 6 6-6',collapse:'M6 15l6-6 6 6',
 refresh:'M20 10a8 8 0 1 0-2 7M20 4v6h-6',
 power:'M12 2v9M7 5a9 9 0 1 0 10 0',
 external:'M13 4h7v7m0-7L10 14m-1-9H5a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1v-4',
 check:'M4 12l5 5L20 6',
}
function gearIcon(name:keyof typeof gearPaths){
 return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={gearPaths[name]}/></svg>
}
const gearStyle=`
.ymcc-gear{width:100%;min-width:0;color:#e7edf3;--gear-blue:#85d2ff;--gear-sub:#b4c4d3;}
.ymcc-gear .ymcc-level{padding-block:6px!important;}
.ymcc-gear .ymcc-level [id$="_Label"]{flex:1;min-width:0;}
.ymcc-gear .gear-line{display:flex;align-items:center;gap:9px;width:100%;min-width:0;font-size:14px;line-height:20px;white-space:nowrap;text-align:left;}
.ymcc-gear .gear-line svg{flex:none;color:var(--gear-blue);}
.ymcc-gear .gear-value{margin-left:auto;font-variant-numeric:tabular-nums;font-weight:600;font-size:13px;color:var(--gear-blue);}
.ymcc-gear .gear-group{margin-top:7px;background:#ffffff08;border-radius:8px;}
.ymcc-gear .gear-heading,.ymcc-gear .gear-entry{box-sizing:border-box!important;display:flex!important;justify-content:center;align-items:center;gap:6px;min-width:0!important;width:100%!important;min-height:36px;height:auto!important;margin:0!important;padding:8px 10px!important;line-height:20px!important;font-size:13px!important;font-weight:500!important;border:0!important;border-radius:6px!important;white-space:nowrap;box-shadow:none!important;text-shadow:none!important;color:#e0e9f2!important;background:transparent!important;}
.ymcc-gear .gear-heading{background:#a5c6e318!important;padding:11px 12px!important;}
.ymcc-gear .gear-expanded .gear-heading{background:#2688c937!important;}
.ymcc-gear .gear-status{margin-left:auto;font-size:12px;color:var(--gear-sub);}
.ymcc-gear .gear-status.is-on,.ymcc-gear .gear-connected svg{color:#81dfbc;}
.ymcc-gear .gear-heading svg:last-child{color:var(--gear-sub);width:16px;}
.ymcc-gear .gear-tools{display:grid;grid-template-columns:minmax(0,1.35fr) minmax(0,1fr);gap:6px;padding:7px 7px 4px;}
.ymcc-gear .gear-confirm{grid-template-columns:minmax(0,1fr) minmax(0,1.4fr);}
.ymcc-gear .gear-tools .gear-entry{background:#b2d5ef14!important;padding-inline:4px!important;}
.ymcc-gear .gear-entry svg{width:15px;height:15px;}
.ymcc-gear .gear-entry .gear-line{font-size:13px;gap:6px;}
.ymcc-gear .gear-name{flex:1;min-width:0;white-space:nowrap;text-overflow:ellipsis;overflow:hidden;}
.ymcc-gear .gear-action{flex:none;color:var(--gear-blue);font-size:12px;font-weight:600;}
.ymcc-gear .gear-help{font-size:12px;line-height:18px;padding:8px 10px;color:var(--gear-sub);overflow-wrap:anywhere;}
.ymcc-gear .gear-warning{color:#ffca91;}
.ymcc-gear .gear-link{color:var(--gear-sub)!important;font-size:12px!important;}
.ymcc-gear .gear-group .gear-link{border-top:1px solid #ffffff12!important;}
.ymcc-gear :is(.gear-entry,.gear-heading):disabled{opacity:.65;}
.ymcc-gear :is(.gear-entry,.gear-heading):enabled:hover{background:#53769566!important;}
.ymcc-gear :is(.gear-entry,.gear-heading):is(:focus,.gpfocus){background:#dceeff!important;color:#10283d!important;outline:2px solid #97d9ff;outline-offset:1px;}
.ymcc-gear :is(.gear-entry,.gear-heading):is(:focus,.gpfocus) :is(svg,span){color:inherit!important;}
.ymcc-gear .gear-entry:is(:focus,.gpfocus,:hover) .gear-name{white-space:normal;overflow-wrap:anywhere;}
`
export function MenuSettings({host,ui,client,children}:any){
  useDeckyLanguage();
 const {Focusable,DialogButton,SliderField}=ui
 const [state,setState]=React.useState({} as any),[kind,setKind]=React.useState(''),[notice,setNotice]=React.useState('')
 const [pending,setPending]=React.useState(false)
 // A late A-button event from a cancelled prompt cannot confirm a new one.
 const [confirm,setConfirm]=React.useState(null as object|null)
 const [draft,setDraft]=React.useState({} as any)
 const sender=React.useRef(null as any)
 React.useLayoutEffect(()=>{
  if(!SliderField||!DialogButton||!Focusable||!client.sendControls||!host.crypto?.randomUUID)return
  return mountPanel(client,'controls',()=>{
   let seq=0,connected=false,wait:any,active=true,lastOp='',radio='',lightRevision=0
   const clientId=host.crypto.randomUUID()
   function finish(error=''){
    host.clearTimeout(wait);wait=undefined;setPending(false);setNotice(error);setDraft({})
    if(error){
     const failed=radio
     if(failed)setState((old:any)=>({...old,[failed]:undefined}))
     else setState((old:any)=>({...old,volume:null,brightness:null}))
     setConfirm(null)
    }
   }
   const send=(op:string,data:any={})=>{
    if(!active||wait!==undefined||!connected)return
    lastOp=op;radio=['bt','wifi'].includes(data.kind)?data.kind:''
    setPending(true);setNotice('');setConfirm(null)
    const request=++seq
    wait=host.setTimeout(()=>{
     if(active&&wait!==undefined&&seq===request)finish('操作超时，请刷新确认')
    },26000)
    if(!client.sendControls({...data,clientId,seq:request,op,at:Date.now(),...(op==='open'?{lightUpdates:true}:{})})&&connected)finish('需要新版 YMCC 或重新连接')
   }
   sender.current=send
   const stop=client.subscribeExtra((m:any)=>{
    if(!active||!connected||m?.type!=='ymcc-controls'||m.clientId!==clientId||m.seq!==seq)return
    // A profile change is independent of a pending radio response. Never let
    // it acknowledge an action or move an older drag to the new profile.
    if(m.kind==='brightness'&&m.update===true){
     if(m.ok!==true||typeof m.lightScope!=='string'||!Number.isSafeInteger(Number(m.lightScope))||Number(m.lightScope)<=lightRevision||
        !Number.isInteger(m.brightness)||m.brightness<0||m.brightness>100||typeof m.dedicated!=='boolean')return
     lightRevision=Number(m.lightScope)
     // Retire the native slider's buffered completion when its owner changes.
     setState((old:any)=>({...old,brightness:m.brightness,dedicated:m.dedicated,lightScope:m.lightScope,lightOwner:m.lightScope}))
     setDraft((old:any)=>old.brightness===undefined?old:{})
     return
    }
    if(wait===undefined)return
    if(m.ok!==true){finish(m.error||'状态未确认');return}
    if((m.kind??'')!==radio)return
    if(radio){
     if(typeof m.result?.enabled!=='boolean'){
      finish(lastOp==='settings'?'':'未能读取无线设备，请手动刷新')
      if(lastOp!=='list'&&lastOp!=='settings')send('list',{kind:m.kind})
      return
     }
     // A successful power request returns the radio state only. The Native
     // owner enumerates devices on list, never on power. Reuse the same lease.
     if(lastOp==='power'&&m.result.enabled&&!m.result.items?.length){
      finish()
      send('list',{kind:m.kind})
      return
     }
     setState((old:any)=>({...old,[m.kind]:m.result}))
    }else{
     const stale=Number(m.lightScope)<lightRevision
     if(!stale)lightRevision=Number(m.lightScope)||0
     setState((old:any)=>stale?{...old,volume:m.volume}:
      {...old,volume:m.volume,brightness:m.brightness,dedicated:m.dedicated,lightScope:m.lightScope})
    }
    finish()
   })
   setState({});setKind('');setConfirm(null);setDraft({});setPending(false)
   const off=client.subscribe((s:any)=>{
    if(!active||connected===s.connected)return
    connected=s.connected
    if(connected){lightRevision=0;send('open')}
    else{finish('等待重新连接');setState({});setKind('')}
   },{connectionOnly:true})
   return ()=>{
    active=false;sender.current=null;host.clearTimeout(wait);off();stop()
    if(connected)client.sendControls({clientId,seq:++seq,op:'close',at:Date.now()})
   }
  })
 },[client,host])
 // Native callbacks may arrive after a release, cancellation or peer change.
 // A drag draft alone must not invalidate the slider's completion callback.
 const current=React.useRef(null as any)
 React.useLayoutEffect(()=>{
  current.current={state,kind,confirm,pending}
  return ()=>{current.current=null}
 },[state,kind,confirm,pending])
 const live=()=>current.current?.state===state&&current.current.kind===kind&&
  current.current.confirm===confirm&&!current.current.pending&&!!sender.current
 const submit=(op:string,args?:any)=>{if(live())sender.current(op,args)}
 if(!SliderField||!DialogButton||!Focusable||!client.sendControls||!host.crypto?.randomUUID)return children??null
 const pick=(k:string)=>{if(!live())return;const next=k===kind?'':k;setKind(next);setConfirm(null);if(next)sender.current?.('list',{kind:next})}
 const radio=state[kind]
 const power=()=>{if(!live()||typeof radio?.enabled!=='boolean')return;if(kind==='bt'&&radio?.enabled&&!confirm){setConfirm({});return}
  setConfirm(null);sender.current?.('power',{kind,enabled:!radio?.enabled})}
 // Keep a single controls subscription and focus column. Only the quick
 // page composes its software rows between the levels and radios.
 const controls=<>
  {!children&&<style>{gearStyle}</style>}
  {(['brightness','volume'] as const).map(k=>{
   const label=k==='volume'?'音量':state.dedicated?'专属亮度':'全局亮度'
   const val=draft[k]??state[k]
   return <SliderField key={k==='brightness'?'brightness-'+(state.lightOwner??'initial'):k} className="ymcc-level" bottomSeparator="none" layout="below"
    label={<span className="gear-line">{gearIcon(k)}{label}<span className="gear-value">{Number.isInteger(val)?val+'%':'未就绪'}</span></span>}
    value={val??0} min={0} max={100} step={1} validValues="steps" minimumDpadGranularity={1} showValue={false} editableValue={false} disabled={pending||!Number.isInteger(val)}
    onChange={(value:number)=>{if(live())setDraft({[k]:value})}}
    onChangeComplete={(value:number)=>{if(!live())return;if(value!==state[k])sender.current?.('level',{kind:k,value,expected:state[k],...(k==='brightness'?{lightScope:state.lightScope}:{})});else setDraft({})}}/>
  })}
  {notice&&<div className="gear-help gear-warning" role="status">{notice}</div>}
  {children}
  {['bt','wifi'].map(k=>{
   const title=k==='wifi'?'Wi-Fi':'蓝牙',expanded=kind===k
   const enabled=radio?.enabled,known=typeof enabled==='boolean'
   const items=Array.isArray(radio?.items)?radio.items:[]
   return <Focusable key={k} focusable={false} flow-children="column" className={'gear-group'+(expanded?' gear-expanded':'')}>
    <DialogButton className="gear-heading" aria-expanded={expanded} disabled={pending} onClick={()=>pick(k)}>
     <span className="gear-line">{gearIcon(k)}{title}
      <span className={'gear-status'+(expanded&&enabled?' is-on':'')} role="status">
       {expanded&&(pending?'处理中…':known?enabled?'已开启':'已关闭':'')}
      </span>{gearIcon(expanded?'collapse':'expand')}
     </span>
    </DialogButton>
    {expanded&&(confirm?<div>
     <div className="gear-help gear-warning" role="alert">关闭蓝牙会断开手柄等设备</div>
     <Focusable className="gear-tools gear-confirm" focusable={false} flow-children="row">
      <DialogButton className="gear-entry" onClick={()=>{if(live())setConfirm(null)}}>取消</DialogButton>
      <DialogButton className="gear-entry" onClick={power}>确认关闭蓝牙</DialogButton>
     </Focusable>
    </div>:<>
     <Focusable className="gear-tools" focusable={false} flow-children="row">
      <DialogButton className="gear-entry" disabled={pending||!known} onClick={power}>{gearIcon('power')}{known?(enabled?'关闭':'开启')+(k==='wifi'?' Wi-Fi':title):'电源'}</DialogButton>
      <DialogButton className="gear-entry" disabled={pending} onClick={()=>submit('list',{kind:k})}>{gearIcon('refresh')}刷新</DialogButton>
     </Focusable>
     {enabled&&!pending&&k==='wifi'&&radio.cached===true&&<div className="gear-help" role="status">显示缓存的网络，请刷新确认</div>}
     {enabled&&!pending&&!items.length&&<div className="gear-help" role="status">{k==='wifi'?'未发现可用网络':'未发现蓝牙设备'}</div>}
     {enabled&&items.map((d:any)=>{
      const action=k==='wifi'?d.connected?'断开':'连接':d.paired?'管理':'配对'
      const op=k==='wifi'?d.connected?'disconnect':'connect':d.paired?'settings':'pair'
      return <DialogButton key={d.id} className="gear-entry" disabled={pending} onClick={()=>submit(op,{kind:k,device:d.id})}>
       <span className={'gear-line'+(d.connected?' gear-connected':'')}>
        {d.connected&&gearIcon('check')}<bdi className="gear-name" title={d.name}>{d.name}</bdi>
        <span className="gear-action">{action}</span>
       </span>
      </DialogButton>
     })}
     <DialogButton className="gear-entry gear-link" disabled={pending} onClick={()=>submit('settings',{kind:k})}>打开系统设置{gearIcon('external')}</DialogButton>
    </>)}
   </Focusable>
  })}
  {!kind&&<DialogButton className="gear-entry gear-link" disabled={pending} onClick={()=>submit('open')}>{gearIcon('refresh')}刷新亮度和音量</DialogButton>}
 </>
 return children?controls:<Focusable className="ymcc-gear" focusable={false} flow-children="column">{controls}</Focusable>
}

// Share the existing controls transport, but only lease display data while
// the settings panel is visible. The host owns choices, profile transitions and writes.
export function DisplaySettings({host,ui,client,Dropdown,fallbackFocus,disabled}:any){
  useDeckyLanguage();
 const [view,setView]=React.useState(null as any),[opened,setOpened]=React.useState('')
 const [busy,setBusy]=React.useState(true),[notice,setNotice]=React.useState('')
 const sender=React.useRef(null as any)
 React.useLayoutEffect(()=>mountPanel(client,'display',()=>{
  const clientId=host.crypto.randomUUID()
  let seq=0,alive=true,connected=false,waiting=false,revision=0,timer:any
  const clear=(text:string)=>{
   host.clearTimeout(timer);waiting=false;setBusy(false);setOpened('');setNotice(text);setView(null)
  }
  const send=(op:string,extra:any={})=>{
   if(!alive||!connected||waiting)return
   waiting=true;setBusy(true);setNotice('');setOpened('')
   const request=++seq
   const fail=()=>{if(alive&&waiting&&seq===request)clear('显示设置未确认')}
   timer=host.setTimeout(fail,10000)
   if(!client.sendControls({kind:'display',op,clientId,seq:request,at:Date.now(),...extra}))fail()
  }
  sender.current=send
  const stop=client.subscribeExtra((m:any)=>{
   if(!alive||!connected||m?.type!=='ymcc-controls'||m.kind!=='display'||m.clientId!==clientId||m.seq!==seq)return
   if(m.ok&&(!Number.isSafeInteger(m.revision)||m.revision<revision||!m.choice||
      !Array.isArray(m.sizes)||!Array.isArray(m.rates)))return
   host.clearTimeout(timer);waiting=false;setBusy(false);setOpened('')
   if(m.ok)revision=m.revision
   setView(m.ok?m:null);setNotice(m.ok?m.notice||'':m.error||'显示设置未就绪')
  })
  clear('等待重新连接')
  const off=client.subscribe((s:any)=>{
   if(!alive||connected===s.connected)return
   connected=s.connected
   if(!connected){clear('等待重新连接');return}
   revision=0;send('open')
  },{connectionOnly:true})
  return ()=>{
   alive=false;sender.current=null;host.clearTimeout(timer);off();stop()
   if(connected)client.sendControls({kind:'display',op:'close',clientId,seq:++seq,at:Date.now()})
  }
 }),[host,client])
 const current=React.useRef(null as any)
 React.useLayoutEffect(()=>{
  current.current=disabled||busy?null:view
  if(disabled)setOpened('')
  return ()=>{current.current=null}
 },[view,disabled,busy])
 const Row=ui.PanelSectionRow
 if(!view)return <Row><div className="ymcc-decky-unavailable" role="status">{notice||'正在读取显示设置…'}
  {!busy&&!disabled&&notice&&notice!=='等待重新连接'&&ui.DialogButton&&<ui.DialogButton onClick={()=>sender.current?.('open')}>重新读取</ui.DialogButton>}
 </div></Row>
 const field=(key:'size'|'hz',label:string,choices:any[])=>{
  const options=choices.map(({value,label})=>({data:String(value),label}))
  return <Row key={key}><Dropdown fallbackFocus={fallbackFocus} label={label}
   selectedOption={String(view.choice[key])} rgOptions={options}
   opened={opened===key} disabled={busy||disabled}
   onMenuWillOpen={()=>{if(current.current===view)setOpened(key);return false}}
   onCancel={()=>{if(current.current===view)setOpened('')}}
   onChange={({data}:any)=>{
    if(current.current!==view)return
    const next=choices.find(option=>String(option.value)===data)
    setOpened('')
    if(!disabled&&!busy&&next&&next.value!==view.choice[key])
     sender.current?.('choose',{revision:view.revision,field:key,value:next.value})
   }}/></Row>
 }
 return <>
  {field('size',view.dedicated?'专属分辨率':'全局分辨率',view.sizes)}
  {field('hz','刷新率',view.rates)}
  {notice&&<Row><div className="ymcc-decky-notice" role="status">{notice}</div></Row>}
 </>
}

const pageStyle=`
.ymcc-menu-surface{--ymcc-edge:#abc2d726;--ymcc-muted:#9eb2c5;color:#e7edf3;min-width:0}
.ymcc-gear .gear-toolbar,.ymcc-gear .gear-split{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:5px;margin-block:7px;min-width:0;width:100%}
.ymcc-gear .music-title{font-size:13px;line-height:19px;margin:8px 0 4px;white-space:nowrap;text-overflow:ellipsis;overflow:hidden;max-width:100%;color:#e1edfa}
.ymcc-gear .music-controls{display:grid;grid-template-columns:1fr 1.2fr 1fr;gap:5px;padding:4px 0 8px;width:100%}
.ymcc-gear .music-controls .gear-heading{padding:9px 1px!important;justify-content:center;font-size:13px!important}
.ymcc-gear .music-controls .music-main{background:#275475!important}
.ymcc-gear .music-controls .music-main:is(:focus,.gpfocus){background:#387ca9!important;outline:2px solid #93cafa}
.ymcc-gear .gear-split{grid-template-columns:minmax(0,1fr) 42px;align-items:stretch}
.ymcc-gear .gear-toolbar{grid-template-columns:repeat(4,minmax(0,1fr))}
.ymcc-gear .gear-toolbar .gear-heading{padding:9px 1px!important;flex-direction:column;gap:4px;font-size:12px!important}
.ymcc-gear .gear-toolbar svg,.ymcc-gear .gear-split svg{color:var(--gear-blue)}
.ymcc-gear .gear-danger,.ymcc-gear .gear-danger svg{color:#ffa1a1!important}
.ymcc-gear .gear-block{margin:6px 0}
.ymcc-gear .gear-app-pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;margin:6px 0}
.ymcc-gear .gear-app-pair .gear-entry{background:#a5c6e318!important;padding:8px!important;text-align:left}
.ymcc-gear .gear-app-pair svg{flex:none;width:18px;height:18px;color:var(--gear-blue)}
.ymcc-gear .gear-divider{height:1px;background:var(--ymcc-edge);margin:12px 0 9px;flex:none;width:100%}
.ymcc-gear .gear-section-title{display:flex;align-items:center;gap:10px;line-height:18px;font-size:12px;font-weight:600;color:#a9ccee;margin:12px 0 5px}
.ymcc-gear .gear-section-title::after{content:'';height:1px;background:var(--ymcc-edge);flex:1}
.ymcc-gear .gear-sub{padding:6px 8px;background:#87b3d00d;border-radius:7px;margin-block:5px}
.ymcc-gear .gear-split .gear-line{font-size:13px;gap:5px}
.ymcc-gear .gear-split .gear-action{margin-left:auto}
.ymcc-gear .gear-message{font-size:12px;color:#a7d7f5;line-height:18px;padding-block:6px;overflow-wrap:anywhere}
.ymcc-gear .gear-confirm-close{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin:7px 0}
.ymcc-menu-surface .ymcc-anchored-dropdown{width:100%;min-width:0}
.ymcc-menu-surface .ymcc-anchored-dropdown>div:first-child{display:grid!important;grid-template-columns:92px minmax(0,1fr);column-gap:8px;align-items:center;box-sizing:border-box;padding-block:6px!important}
.ymcc-menu-surface .ymcc-anchored-dropdown>div:first-child>div{min-width:0;width:auto!important;padding-inline:0!important}
.ymcc-menu-surface [id$="_Label"],.ymcc-menu-surface [role=combobox]{font-size:13px!important}
.ymcc-menu-surface [role=combobox]{min-width:0!important;width:100%!important;box-sizing:border-box!important;padding:7px 9px!important;line-height:18px!important;border-radius:6px!important}
.ymcc-menu-surface .ymcc-anchored-options{margin:2px 0 6px auto;width:calc(100% - 100px);max-height:220px;overflow:auto;background:#1a2530;border:1px solid #42586b;border-radius:7px}
.ymcc-menu-surface .ymcc-anchored-option{padding:9px;font-size:13px;line-height:18px;overflow-wrap:anywhere}
.ymcc-menu-surface .ymcc-anchored-option[aria-selected=true]{color:#86c8ff;background:#2d88d21f}
.ymcc-menu-surface .ymcc-anchored-option:is(:focus,.gpfocus){color:white;outline:2px solid #93cafa;outline-offset:-2px;background:#34546c}
`

// These are transient UI drafts only. Every new panel, peer or game opens
// with a fresh YMCC receipt; no write is replayed after a reconnect.
export function MenuPage({host,ui,client,kind,identity='',nativePanel,Dropdown,fallbackFocus,disabled,slots}:any){
  useDeckyLanguage();
 const {PanelSection,PanelSectionRow:Row,Focusable,DialogButton,SliderField,ToggleField}=ui
 const [view,setView]=React.useState(null as any),[busy,setBusy]=React.useState(true)
 const [primary,setPrimary]=React.useState([] as any[])
 const [message,setMessage]=React.useState(''),[opened,setOpened]=React.useState('')
 const [confirm,setConfirm]=React.useState(null as object|null),[draft,setDraft]=React.useState({} as any)
 const sender=React.useRef(null as any),latest=React.useRef(null as any)
 const rumble=kind==='rumbleMenu',quick=kind==='quick',music=kind==='musicMenu',monitor=kind==='monitorMenu'
 const supported=!!(host.crypto?.randomUUID&&client.sendControls&&DialogButton&&Focusable&&ToggleField&&SliderField)
 React.useLayoutEffect(()=>{
  if(!supported)return
  return mountPanel(client,kind,()=>{
   const clientId=host.crypto.randomUUID()
   let seq=0,revision=0,connected=false,waiting=false,active=true,timer:any,menu:any
   const clear=(error:string)=>{
    host.clearTimeout(timer);waiting=false;latest.current=null;menu=null
    setPrimary([]);setView(null);setMessage(error);setBusy(false);setConfirm(null);setDraft({});setOpened('')
   }
   const send=(op:string,extra:any={})=>{
    if(!active||!connected||waiting)return
    if(op==='open')revision=0
    waiting=true;setBusy(true);setOpened('');setConfirm(null);setMessage('')
    try{
     if(op==='choose'){
      const win=host.SteamUIStore?.GetFocusedWindowInstance?.()
      menu=win?.MenuStore??ui.Router?.WindowStore?.GamepadUIMainWindowInstance?.MenuStore
      // Pass the originating surface, not a PID or an app to launch. The overlay
      // may be destroyed before the game-close reply reaches this component.
      if(quick&&extra.field==='close'&&win?.IsGamepadUIOverlayWindow?.()===true&&
         win.IsAnyVRWindow?.()===false&&menu?.GetOpenSideMenu()===2&&menu.GetQuickAccessTab()===4)
       extra={...extra,value:'steam-overlay'}
     }
    }catch{menu=null}
    const request=++seq
    const fail=()=>{
     if(!active||!waiting||request!==seq)return
     clear('未收到确认，请重新读取')
     if(connected)client.sendControls({kind,op:'close',clientId,seq:++seq,at:Date.now()})
    }
    const long=['link','period','eco','folder','bass','syncBass'].includes(extra.field)
    timer=host.setTimeout(fail,long?135000:op==='choose'?45000:20000)
    if(!client.sendControls({kind,op,clientId,seq,revision,identity,at:Date.now(),...extra}))fail()
   }
   sender.current=send
   const stop=client.subscribeExtra((m:any)=>{
    if(!active||!connected||m?.type!=='ymcc-controls'||m.kind!==kind||m.clientId!==clientId||
       m.seq!==seq||!Number.isSafeInteger(m.revision)||m.revision<=revision)return
    revision=m.revision
    if(!m.ok||!Array.isArray(m.rows)){clear(m.error||'菜单未就绪');return}
    if(m.close&&waiting){
     try{
      if(menu?.GetOpenSideMenu()===2&&menu.GetQuickAccessTab()===(quick?4:music?7:5)){
       menu.CloseSideMenus()
       clear('已提交');return
      }
     }catch{/* Do not close a different Steam window. */}
     clear('操作已提交，请重新读取');return
    }
    host.clearTimeout(timer);waiting=false;menu=null;latest.current=null
    if(!m.pane)setPrimary(m.rows)
    setView(m);setBusy(false);setMessage(m.notice||'');setOpened('');setConfirm(null);setDraft({})
   })
   clear('等待连接 YMCC')
   const off=client.subscribe((s:any)=>{
    if(!active||connected===s.connected)return
    connected=s.connected;revision=0
    if(connected)send('open')
    else clear('等待重新连接')
   },{connectionOnly:true})
   return ()=>{
    active=false;sender.current=null;latest.current=null;host.clearTimeout(timer);off();stop()
    if(connected)client.sendControls({kind,op:'close',clientId,seq:++seq,at:Date.now()})
   }
  })
 },[client,host,kind,identity,supported])
 const blocked=busy||disabled||!view
 React.useLayoutEffect(()=>{
  latest.current=blocked?null:{view,confirm,draft}
  return ()=>{latest.current=null}
 },[blocked,view,confirm,draft])
 if(!supported)return nativePanel??null
 const live=()=>!!view&&latest.current?.view===view&&latest.current.confirm===confirm&&!!sender.current
 const pane=view?.pane,lossless=pane==='lossless'
 const open=(name:string)=>{if(live())sender.current('pane',{pane:pane===name?'':name})}
 const rows:any[]=view?.rows??[]
 const choose=(field:string,value?:any)=>{
  if(!live())return
  setOpened('')
  if(lossless&&field!=='saveLossless')setDraft((old:any)=>({...old,[field]:value}))
  else sender.current('choose',{field,value})
 }
 const field=(r:any)=>{
  const key=r.id,v=draft[key]??r.value
  const locked=!!(blocked||r.disabled||pane&&(key==='auto'||key==='topology')||lossless&&(key==='flow'||key==='multiplier')&&
    (draft.frame??rows.find(it=>it.id==='frame')?.value)==='NONE')
  if(r.options){
   const choices=r.options.map((item:any)=>({data:String(item.value),label:item.label}))
   return <Row key={key}><Dropdown fallbackFocus={fallbackFocus} label={r.label} selectedOption={String(v??'')}
    selectedLabel={key==='topology'?'选择模式':undefined}
    rgOptions={choices} disabled={locked} opened={opened===key}
    onMenuWillOpen={()=>{if(live()&&!locked)setOpened(key);return false}}
    onCancel={()=>setOpened('')} onChange={({data}:any)=>{
     const item=r.options.find((o:any)=>String(o.value)===data)
     if(item&&!locked&&live())choose(key,item.value)
    }}/></Row>
  }
  if(typeof v==='boolean')return <Row key={key}><ToggleField label={r.label} checked={v} bottomSeparator="none"
   disabled={locked} key={key+':'+(message?view.revision:0)} onChange={(next:boolean)=>{if(!locked&&next!==v)choose(key,next)}}/></Row>
  if(r.min!==undefined)return <Row key={key}><SliderField layout="below" bottomSeparator="none" className={rumble?"ymcc-decky-slider":"ymcc-level"}
   label={<span className={rumble?"ymcc-performance-label":"gear-line"}>{r.label}<span className="gear-value">{v}%</span></span>} min={r.min} max={r.max} step={r.step}
   validValues="steps" minimumDpadGranularity={1} showValue={false} editableValue={false} value={v} disabled={locked}
   onChange={(value:number)=>{if(!locked&&live())setDraft((d:any)=>({...d,[key]:value}))}}
   onChangeComplete={(value:number)=>{if(!locked&&live())choose(key,value)}}/></Row>
  return <Row key={key}><DialogButton className="gear-heading gear-block" disabled={locked} onClick={()=>{
   if(locked||!live())return
   if(key==='saveLossless'){
    const values=Object.fromEntries(rows.filter(it=>it.value!==undefined).map(it=>[it.id,latest.current.draft[it.id]??it.value]))
    if(values.frame==='NONE'&&values.scaling==='OFF'){setMessage('请至少开启帧生成或缩放');return}
    choose(key,values)
   }else choose(key)
  }}>{r.label}</DialogButton></Row>
 }
 // Embedded in the controller's existing PanelSection. Keep this channel
 // independent: a slow capability read must never block the gyro controls.
 if(rumble)return <>
  {rows.map(field)}
  {(message||busy)&&<Row><div className="ymcc-controller-feedback" role="status">{busy?'正在读取震动设置…':message}</div></Row>}
  {!view&&!busy&&<Row><DialogButton onClick={()=>sender.current?.('open')}>重新读取震动</DialogButton></Row>}
 </>
 const icons:Record<string,string>={
  switch:'M2 4h20v13H2zM7 21h10M12 17v4',desktop:'M5 5l7 6 7-6M5 12l7 6 7-6',
  download:'M3 4h18v12H3zM8 20h8M12 16v4M12 7v5M9 10l3 3 3-3',
  close:'M5 5l14 14M19 5L5 19'}
 const toolbar=primary.filter((r:any)=>icons[r.id])
 const apps=quick?primary.filter((r:any)=>typeof r.id==='string'&&/^app:\d+$/.test(r.id)):[]
 const appStatus=quick&&primary.find((r:any)=>r.id==='appsStatus')
 const pageButtons=quick?primary.filter((r:any)=>r.id==='appsPrev'||r.id==='appsNext'):[]
 const sub=pane&&<Focusable className="gear-sub" flow-children="column" focusable={false}
  onCancel={(e:any)=>{if(opened)return;e?.stopPropagation?.();open(pane);return true}}>
  {rows.map(field)}
  {lossless&&view.defaults&&<DialogButton className="gear-entry gear-link" disabled={blocked} onClick={()=>{if(live())setDraft({...view.defaults})}}>恢复默认</DialogButton>}
  <DialogButton className="gear-entry gear-link" disabled={blocked} onClick={()=>open(pane)}>取消</DialogButton>
 </Focusable>
 return <>
  {monitor&&view&&<PanelSection>{rows.filter(r=>r.id==='master').map(field)}</PanelSection>}
  {monitor&&(view?view.steam!==false:!busy)&&nativePanel}
  <div className="ymcc-menu-surface"><style>{gearStyle+pageStyle}</style>
   <PanelSection><Focusable className="ymcc-gear" focusable={false} flow-children="column">
    {monitor&&rows.filter(r=>r.id!=='master'&&r.id!=='sensors').map(field)}
    {music&&view&&<>
     <div className="music-title" role="status" title={view.track}>{view.track}</div>
     <Focusable className="music-controls" flow-children="row" focusable={false}>
      {rows.filter(r=>['prev','play','next'].includes(r.id)).map(r=>
       <DialogButton key={r.id} className={'gear-heading'+(r.id==='play'?' music-main':'')}
        disabled={blocked||r.disabled} onClick={()=>{if(!blocked&&!r.disabled)choose(r.id)}}>{r.label}</DialogButton>)}
     </Focusable>
     {['volume','mode','mute','bass','syncBass','folder','rescan'].map(id=>rows.find(r=>r.id===id)).filter(Boolean).map(field)}
    </>}
    {quick&&<>
     {toolbar.length>0&&<Focusable className="gear-toolbar" focusable={false} flow-children="row">
      {toolbar.map(r=><DialogButton key={r.id} className={'gear-heading'+(r.id==='close'?' gear-danger':'')}
       disabled={blocked||!!pane||r.disabled} onClick={()=>{if(!live()||r.disabled)return
        if(r.id==='close')setConfirm({});else choose(r.id)
       }}><svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
        <path d={icons[r.id]}/></svg>{r.label}</DialogButton>)}
     </Focusable>}
     {confirm&&<Focusable className="gear-confirm-close" focusable={false} flow-children="row" onCancel={()=>{setConfirm(null);return true}}>
      <DialogButton className="gear-heading" onClick={()=>setConfirm(null)}>取消</DialogButton>
      <DialogButton className="gear-heading gear-danger" disabled={blocked} onClick={()=>choose('close')}>确认关闭游戏</DialogButton>
     </Focusable>}
     {slots.profile}
     {primary.filter((r:any)=>r.id==='auto').map(field)}
     {slots.display}
     {primary.filter((r:any)=>r.id==='topology').map(field)}
     <MenuSettings host={host} ui={ui} client={client}>
      <div className="gear-section-title" role="heading" aria-level={3}>快捷软件</div>
      {slots.trainer}
      {slots.speed}
      <DialogButton className="gear-heading gear-block" aria-expanded={pane==='capture'} disabled={blocked} onClick={()=>open('capture')}>
       <span className="gear-line"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2">
        <circle cx="10" cy="10" r="8"/><circle cx="10" cy="10" r="3" fill="currentColor"/></svg>录像</span>
       {gearIcon(pane==='capture'?'collapse':'expand')}
      </DialogButton>
      {pane==='capture'&&sub}
      <Focusable className="gear-split" focusable={false} flow-children="row">
       {slots.lossless}
       <DialogButton className="gear-heading" aria-label="小黄鸭设置" aria-expanded={lossless} disabled={blocked} onClick={()=>open('lossless')}>
        <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" fill="none">
         <circle cx="12" cy="12" r="3.5"/><path d="M9 4l1-2h4l1 2 2 1 2-.4 2 3.6-1.6 2v3.6l1.6 2-2 3.6-2-.4-2 1-1 2h-4l-1-2-2-1-2 .4-2-3.6 1.6-2v-3.6L3 8.2l2-3.6L7 5z"/>
        </svg>
       </DialogButton>
      </Focusable>
      {lossless&&sub}
      {(apps.length>0||appStatus)&&<>
       <div className="gear-section-title" role="heading" aria-level={3}>快捷应用</div>
       {Array.from({length:Math.ceil(apps.length/2)},(_,i)=>
        <Focusable key={i} className="gear-app-pair" focusable={false} flow-children="row">
         {apps.slice(i*2,i*2+2).map((app:any)=>
          <DialogButton key={app.id} className="gear-entry" disabled={blocked||!!pane||app.disabled}
           onClick={()=>{if(!blocked&&!pane&&!app.disabled)choose(app.id)}}>
           <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round"
            aria-hidden="true" dangerouslySetInnerHTML={{__html:quickAppGlyph(app.appIcon)}}/>
           <bdi className="gear-name" title={app.label}>{app.label}</bdi>
          </DialogButton>)}
        </Focusable>)}
       {pageButtons.length>0&&<Focusable className="gear-app-pair" focusable={false} flow-children="row">
        {pageButtons.map((r:any)=><DialogButton key={r.id} className="gear-entry" disabled={blocked||!!pane||r.disabled}
         onClick={()=>{if(!blocked&&!pane&&!r.disabled)choose(r.id)}}>{r.label}</DialogButton>)}
       </Focusable>}
       {appStatus&&<div className="gear-help" role="status">{appStatus.label}</div>}
      </>}
      <div className="gear-divider" role="separator"/>
     </MenuSettings>
    </>}
    {(message||busy)&&<div className="gear-message" role="status">{busy?(view?'正在确认…':'正在读取…'):message}</div>}
    {!view&&!busy&&<DialogButton className="gear-entry" onClick={()=>sender.current?.('open')}>重新读取</DialogButton>}
    {quick&&slots.notice}
   </Focusable></PanelSection>
  </div>
  {music&&nativePanel}
 </>
}
