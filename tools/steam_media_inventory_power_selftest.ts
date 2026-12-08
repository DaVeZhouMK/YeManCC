import {strict as assert} from 'node:assert';

type Request={id:number;cmd:string;args:{path?:string;mask?:number;powerScope?:number[]}};
const bus=new EventTarget(), calls:Request[]=[];
const state=(sequence:number,pending=false)=>({phase:'ready' as const,generation:7,suspendSerial:2,
  observedNotificationSequence:sequence,publicationRevision:sequence+100,known:true,notificationPending:pending,hardwareWritesAllowed:!pending});
let latest=state(1),receive!:(value:{data:unknown})=>void;
let hold='';let blocked:Request|undefined;
const root='G:\\YeManCC-Work\\Synthetic\\Steam';
const facts={available:true,version:1,requested:1,installations:[{path:root,error:0}]};
const rows=[{name:'appmanifest_570.acf',isFile:true},{name:'appmanifest_571.acf',isFile:true}];
const manifest=(id:number)=>`"AppState" { "appid" "${id}" "name" "Game ${id}" "installdir" "Game${id}" }`;
const reply=(message:Request,data:object)=>receive({data:{id:message.id,...data}});
const stage=(message:Request)=>message.cmd==='steamInformation.get'?'roots':message.cmd==='fs.readDir'?'directory':message.args.path?.endsWith('libraryfolders.vdf')?'folders':message.args.path?.endsWith('_570.acf')?'first':'second';
const result=(message:Request)=>{switch(stage(message)){
  case 'roots':return facts;
  case 'directory':return rows;
  case 'folders':return '';
  case 'first':return manifest(570);
  default:return manifest(571);
}};
Object.assign(bus,{chrome:{webview:{addEventListener(_type:string,handler:typeof receive){receive=handler;},postMessage(message:Request){
  if(message.cmd==='power.lifecycle'){queueMicrotask(()=>reply(message,{result:latest}));return;}
  calls.push(message);
  if(stage(message)===hold){blocked=message;return;}
  queueMicrotask(()=>reply(message,{result:result(message)}));
}}}});
(globalThis as any).window=bus;
const {onSharedPowerLifecycle,beginSharedPowerLifecycleReadback}=await import('../src/bridge/powerLifecycleState');
const {installedSteamWallpaperTargets:scan}=await import('../src/bridge/steamMediaSource');
const {steamInformation}=await import('../src/bridge/api');
const tick=()=>new Promise<void>(resolve=>setImmediate(resolve));
const publish=(sequence:number,pending=false)=>{latest=state(sequence,pending);beginSharedPowerLifecycleReadback()(latest);};
let checks=0;
const eq=(received:unknown,wanted:unknown)=>{assert.deepEqual(received,wanted);++checks;};
const release=onSharedPowerLifecycle(()=>{});
try{
  let sequence=1;publish(sequence);
  for(const where of ['roots','folders','directory','first','second']){
    const offset=calls.length;hold=where;blocked=undefined;
    const retired=scan().then(value=>({value}),error=>({error:error.message}));await tick();
    const old:Request|undefined=blocked;assert(old,`no held ${where}`);
    const previousCount=calls.length;
    publish(++sequence);hold='';reply(old,{result:result(old)});
    eq(await retired,{error:'media-power-transition'});
    eq(calls.length,previousCount); // No optional-failure continuation or partial result.
    eq(calls.slice(offset).every(request=>JSON.stringify(request.args.powerScope)===JSON.stringify([7,2,sequence-1])),true);
  }
  hold='second';blocked=undefined;
  const denied=scan().then(value=>({value}),error=>({error:error.message}));await tick();
  assert(blocked);reply(blocked,{error:'media-power-transition'});
  eq(await denied,{error:'media-power-transition'});
  const n=calls.length;publish(++sequence,true);
  await assert.rejects(scan,/media-power-transition/);++checks;eq(calls.length,n);
  publish(++sequence);hold='';
  const values=await scan();eq(values.map(v=>v.appId),[570,571]);
  eq(calls.slice(n).every(request=>JSON.stringify(request.args.powerScope)===JSON.stringify([7,2,sequence])),true);
  hold='roots';blocked=undefined;
  const ordinary=steamInformation.installationRoots();await tick();const ordinaryRequest:Request|undefined=blocked;assert(ordinaryRequest);
  blocked=undefined;
  const scoped=scan();await tick();const scopedRequest:Request|undefined=blocked;assert(scopedRequest);
  eq(ordinaryRequest.args,{mask:1});eq(scopedRequest.args,{mask:1,powerScope:[7,2,sequence]});
  hold='';reply(ordinaryRequest,{result:facts});reply(scopedRequest,{result:facts});
  eq(await ordinary,[root]);eq((await scoped).map(v=>v.appId),[570,571]);
  (globalThis as any).document=Object.assign(new EventTarget(),{visibilityState:'visible'});
  const {SharedGameMedia}=await import('../src/bridge/sharedGameMedia');
  const ownerCalls:Array<{command:string;args:any}>=[];
  const owner=new SharedGameMedia({backgroundEnabled:()=>true,workAllowed:()=>true,invoke:(async(command:string,args:unknown)=>{
    ownerCalls.push({command,args});
    if(command==='gameMedia.inventory')return [{appId:572,name:'Local',verified:true}];
    if(command==='gameMedia.background')return {};
    throw Error(`Unexpected ${command}`);
  }) as any});
  try{
    hold='second';blocked=undefined;
    const manual=owner.supplement(true,true,'fixture-batch');await tick();
    assert(blocked);reply(blocked,{error:'media-power-transition'});await manual;
    eq(ownerCalls.map(c=>c.command),['gameMedia.inventory']);
    hold='';await owner.supplement(true,true,'fixture-batch');
    eq(ownerCalls.map(c=>c.command),['gameMedia.inventory','gameMedia.inventory','gameMedia.background']);
    eq(ownerCalls.at(-1)?.args.inventoryRequestId,'fixture-batch');
  }finally{owner.stop();}
  console.log(`PASS ${checks} checks`);
}finally{release();}
