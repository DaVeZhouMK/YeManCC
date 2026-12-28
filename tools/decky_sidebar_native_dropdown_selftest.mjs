// Exact local anchored component, not a desktop-only native position assumption.
import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import vm from 'node:vm';import {createRequire} from 'node:module';import {root,task,writeValidation} from './fixtures/decky_task_paths.mjs';
const require=createRequire(path.join(root,'package.json')),{transformSync}=require('esbuild'),source=fs.readFileSync(process.env.YMCC_ANCHORED_SOURCE_OVERRIDE||path.join(root,'decky-plugin/src/AnchoredDropdown.tsx'),'utf8');
const refs=[{current:{querySelector:()=>({focus:()=>optionFocus++}),querySelectorAll:()=>options,ownerDocument:{visibilityState:'visible',get activeElement(){return active;}}}},{current:{element:{focus:()=>triggerFocus++}}},{current:false}];let ri=0,optionFocus=0,triggerFocus=0,active=null,opened=0,cancelled=0,changes=[];const effects=[],layoutEffects=[],options=[0,1,2].map(index=>({focus:()=>active=options[index]}));
const react={createElement:(type,props,...children)=>({type,props,children}),useRef:initial=>{const i=ri++;return refs[i]??= {current:initial};},useEffect:fn=>effects.push(fn),useLayoutEffect:fn=>layoutEffects.push(fn)},DFL={DropdownItem:'DropdownItem',Focusable:'Focusable'},module={exports:{}};
let languageCode;
function loadLanguage(globals){
 const require=createRequire(path.join(root,'package.json'));
 languageCode??=require('esbuild').buildSync({entryPoints:[path.join(root,'decky-plugin/src/language.ts')],
  bundle:true,write:false,platform:'node',format:'cjs',external:['vue']}).outputFiles[0].text;
 const module={exports:{}};
 vm.runInNewContext(languageCode,{module,exports:module.exports,SP_REACT:globals.SP_REACT,DFL:globals.DFL,
  require:name=>{assert.equal(name,'vue');return require('vue');}});
 return module.exports;
}
const componentCode=transformSync(source,{loader:'tsx',format:'cjs',jsxFactory:'SP_REACT.createElement'}).code;
function mountModule(module,SP_REACT,language='zh-CN'){
 const locale=loadLanguage({SP_REACT,DFL});
 locale.setDeckyLanguage(language);
 vm.runInNewContext(componentCode,{module,exports:module.exports,SP_REACT,DFL,
  require:name=>{assert.equal(name,'./language');return locale;}});
}
mountModule(module,react);
const props={label:'core',selectedOption:'a',rgOptions:[{data:'a',label:'first'},{data:'b',label:'last'},{data:'follow',label:'global',disabled:true}],disabled:false,opened:false,onMenuWillOpen:show=>{opened++;show();return false;},onCancel:()=>cancelled++,onChange:choice=>changes.push(choice.data)};
const render=()=>{ri=0;effects.length=0;layoutEffects.length=0;const tree=module.exports.AnchoredDropdown({...props});layoutEffects.forEach(fn=>fn());return tree;};const cases=[];const check=(name,fn)=>{fn();cases.push(name);};
check('native trigger intercept always returns false: centered Steam menu is never called',()=>{const tree=render(),trigger=tree.children[0];assert.equal(trigger.props.controlled,true);assert.equal(trigger.props.onMenuWillOpen(),false);assert.equal(opened,1);assert.equal(tree.children[1],false);});
check('list is a child immediately after trigger, native focusable option order preserved',()=>{props.opened=true;const tree=render(),list=tree.children[1];assert.equal(list.props.role,'listbox');assert.equal(list.props['flow-children'],'column');assert.deepEqual(Array.from(list.children[0],n=>n.children[0]),['first','last','global']);assert.equal(list.children[0][2].props.focusable,false);effects.forEach(fn=>fn());assert.equal(optionFocus,1);});
check('cancelled dropdown returns focus to its own original native trigger',()=>{props.opened=false;render();effects.forEach(fn=>fn());assert.equal(triggerFocus,1);});
check('Escape and Steam B cancellation are consumed within the QAM list',()=>{props.opened=true;let stopped=0;const tree=render(),event={key:'Escape',preventDefault:()=>stopped++,stopPropagation:()=>stopped++};tree.props.onKeyDownCapture(event);assert.equal(cancelled,1);tree.children[1].props.onCancel(event);assert.equal(cancelled,2);assert.equal(stopped,4);});
check('keyboard Home/End and arrows focus available options without auto-applying a value',()=>{const tree=render();const event=key=>({key,preventDefault(){},stopPropagation(){}});tree.props.onKeyDownCapture(event('Home'));assert.equal(active,options[0]);tree.props.onKeyDownCapture(event('ArrowDown'));assert.equal(active,options[1]);tree.props.onKeyDownCapture(event('End'));assert.equal(active,options[2]);assert.equal(changes.length,0);});
check('disabled global choice cannot activate; explicit option delegates one selected data',()=>{const list=render().children[1];list.children[0][2].props.onActivate();assert.equal(changes.length,0);list.children[0][1].props.onActivate();assert.deepEqual(changes,['b']);});
// Native Steam cancellation must remain registered before the conditional list
// mounts; DOM focus alone does not prove the native focus tree has its handler.
check('permanent non-focusable native group owns both trigger and options without a second focus tree',()=>{const tree=render();assert.equal(tree.type,'Focusable');assert.equal(tree.props.focusable,false);assert.equal(tree.props['flow-children'],'column');assert.equal(typeof tree.props.onCancel,'function');});
check('native cancellation before passive option focus consumes the open menu and does not select a value',()=>{props.opened=true;const before=cancelled,changeCount=changes.length;const tree=render();let consumed=0;assert.equal(tree.props.onCancel({preventDefault(){consumed++;},stopPropagation(){consumed++;}}),true);assert.equal(cancelled,before+1);assert.equal(consumed,2);assert.equal(changes.length,changeCount);});
check('the already registered native callback sees fresh immutable open/closed props',()=>{props.opened=false;const before=cancelled,callback=render().props.onCancel;assert.equal(callback(),false);props.opened=true;const tree=render();assert.equal(tree.props.onCancel,callback);assert.equal(callback(),true);assert.equal(cancelled,before+1);props.opened=false;render();assert.equal(callback(),false);assert.equal(cancelled,before+1);});
check('closed native scope does not consume Steam back/cancel or steal QAM focus',()=>{props.opened=false;const before=cancelled,tree=render();let consumed=0;assert.equal(tree.props.onCancel({preventDefault(){consumed++;},stopPropagation(){consumed++;}}),false);assert.equal(consumed,0);assert.equal(cancelled,before);});
check('native trigger owns focus styling without a second highlight around its label',()=>{for(const opened of [false,true]){props.opened=opened;const tree=render(),trigger=tree.children[0];assert.equal(trigger.type,'DropdownItem');assert.equal(trigger.props.highlightOnFocus,false);assert.equal(trigger.props.controlled,true);assert.equal(trigger.props.dropDownControlRef,refs[1]);assert.equal(tree.props.focusable,false);}});
check('selected pending menu defers trigger focus while disabled and restores it exactly once after acknowledgement',()=>{
 props.opened=true;props.disabled=false;render();effects.forEach(fn=>fn());const before=triggerFocus;
 props.opened=false;props.disabled=true;render();effects.forEach(fn=>fn());assert.equal(triggerFocus,before);
 render();effects.forEach(fn=>fn());assert.equal(triggerFocus,before);
 props.disabled=false;render();effects.forEach(fn=>fn());assert.equal(triggerFocus,before+1);
 render();effects.forEach(fn=>fn());assert.equal(triggerFocus,before+1);assert.equal(props.opened,false);
});
// Fresh component openings with real hook dependency/cleanup semantics. These
// are the original anchored consumer, not a second detached selection model.
function guardedDropdown(language='zh-CN'){let cursor=0,values=[],effects=[],cleanups=new Map(),selected=[],opens=0,cancels=0;const options=[{data:'a',label:'A'},{data:'b',label:'B'},{data:'off',label:'Disabled',disabled:true}];const props={label:'触摸板',selectedOption:'a',rgOptions:options,disabled:false,opened:false,onMenuWillOpen(){opens++;return false;},onCancel(){cancels++;},onChange(option){selected.push(option.data);}};const React={createElement:(type,props,...children)=>({type,props,children}),useRef(initial){const n=cursor++;return values[n]??={current:initial};},useEffect(fn,deps){const n=cursor++,old=values[n];if(!old||deps.some((v,i)=>v!==old[i])){values[n]=deps;effects.push(()=>{cleanups.get(n)?.();cleanups.set(n,fn());});}}};const m={exports:{}};mountModule(m,React,language);const render=()=>{cursor=0;const tree=m.exports.AnchoredDropdown({...props});while(effects.length)effects.shift()();return tree;};return {props,selected,render,option(data){return render().children[1].children[0].find(o=>o.children[0]===options.find(o=>o.data===data).label);},counts:()=>({opens,cancels}),unmount(){for(const stop of cleanups.values())stop?.();}};}
check('a trigger-only status is not an inline choice or a native command',()=>{
 const f=guardedDropdown();
 Object.assign(f.props,{selectedOption:'idle',selectedLabel:'未启用加速',opened:true});
 const tree=f.render(),trigger=tree.children[0],list=tree.children[1].children[0];
 assert.equal(trigger.props.rgOptions.find(o=>o.data===trigger.props.selectedOption).label,'未启用加速');
 assert.deepEqual(Array.from(list,n=>n.children[0]),['A','B','Disabled']);
 trigger.props.onChange({data:'idle'});assert.equal(f.selected.length,0);
 Object.assign(f.props,{selectedOption:'b',selectedLabel:'B 已变速'});
 const live=f.render();assert.equal(live.children[0].props.rgOptions.find(o=>o.data==='b').label,'B 已变速');
 assert.equal(live.children[1].children[0][1].children[0],'B');f.option('b').props.onActivate();assert.deepEqual(f.selected,['b']);f.unmount();
});
check('one opening admits only one native A or mouse option activation before a React render',()=>{const f=guardedDropdown();f.props.opened=true;const b=f.option('b');b.props.onActivate();b.props.onActivate();assert.deepEqual(f.selected,['b']);f.unmount();});
check('disabled native trigger and options never emit an open or selection intent',()=>{const f=guardedDropdown();f.props.opened=true;f.props.disabled=true;const t=f.render();t.children[0].props.onMenuWillOpen();f.option('b').props.onActivate();assert.equal(f.counts().opens,0);assert.equal(f.selected.length,0);f.unmount();});
check('a stale closed native selection cannot open a menu and submit a value',()=>{const f=guardedDropdown(),t=f.render();t.children[0].props.onChange({data:'b'});assert.equal(f.counts().opens,0);assert.equal(f.selected.length,0);f.unmount();});
check('old inline option cannot select into a second opening with the same field',()=>{const f=guardedDropdown();f.props.opened=true;const old=f.option('b');f.props.opened=false;f.render();f.props.opened=true;f.render();old.props.onActivate();assert.equal(f.selected.length,0);f.option('b').props.onActivate();assert.deepEqual(f.selected,['b']);f.unmount();});
check('unmount fences already captured native option callbacks',()=>{const f=guardedDropdown();f.props.opened=true;const old=f.option('b');f.unmount();old.props.onActivate();assert.equal(f.selected.length,0);});
check('an option disabled by current props cannot be applied by a previous render callback',()=>{const f=guardedDropdown();f.props.opened=true;const old=f.option('b');f.props.rgOptions=f.props.rgOptions.map(o=>o.data==='b'?{...o,disabled:true}:o);f.render();old.props.onActivate();assert.equal(f.selected.length,0);f.unmount();});
check('localized listbox preserves option identities and disabled selection guards',()=>{
 for(const [lang,label,cancel] of [['zh-CN','方案选项','取消'],['en','Options','Cancel'],['ja','設定選択','取消']]){
  const f=guardedDropdown(lang);
  try{
   f.props.opened=true;
   const list=f.render().children[1];
   assert.equal(list.props['aria-label'],label);
   assert.equal(list.children[1].children[0],cancel);
   assert.deepEqual(f.props.rgOptions.map(o=>o.data),['a','b','off']);
   list.children[0][2].props.onActivate();
   assert.deepEqual(f.selected,[]);
   const pick=list.children[0][1].props.onActivate;
   pick();pick();
   assert.deepEqual(f.selected,['b']);
  }finally{f.unmount();}
 }
});
writeValidation(path.join(task,'validation/MAINLINE22-ANCHORED-DROPDOWN.json'),JSON.stringify({cases:cases.length,results:cases,productionComponent:true,actualSteamFocus:false,hardwareWrites:0},null,2));console.log('Anchored dropdown PASS '+cases.length);
