const path=require('path'),fs=require('fs'),assert=require('node:assert/strict'),crypto=require('crypto')
const {wsServer}=require(path.join(path.dirname(require.resolve('playwright-core')),'lib/utilsBundle.js'))
const esbuild=require('esbuild')
const {chromium}=require('playwright'),{once}=require('events'),sleep=ms=>new Promise(r=>setTimeout(r,ms))
const [mode,root]=process.argv.slice(2)
assert(['dual','offline','cpu'].includes(mode)&&root)
const sha=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')
// Load the locked router with only @decky/ui.sleep substituted. The socket
// redirect is isolated to this page. No installed service is used.
;(async()=>{
 const {withBrowserFixtureOutput}=await import('../browser_fixture_output.mjs')
 const {fixtureBrowserExecutable}=await import('../hwinfo_fixture_output.mjs')
 const {launchBootBrowser}=await import('../../boot_modes_fixture/harness.mjs')
 const override=process.env.YMCC_UI_BROWSER_EXE
 const options=override?{executablePath:fixtureBrowserExecutable(override)}:{channel:'msedge'}
 await withBrowserFixtureOutput(null,async()=>{
 const pins=require('./inputs.json')
 for(const file of ['wsrouter.ts','logger.ts'])assert.equal(sha(path.join(root,file)),pins[file])
 const server=new wsServer({host:'127.0.0.1',port:0})
 await once(server,'listening')
 const port=server.address().port
 let session
 try{
  session=await launchBootBrowser(()=>chromium,options)
  const {browser}=session
  const page=await browser.newPage(),errors=[],start=Date.now(),events=[]
  const note=(event,fields={})=>{const row={event,ms:Date.now()-start,...fields};events.push(row);console.log(JSON.stringify(row))}
  note('inputs',{browser:browser.version(),router:sha(path.join(root,'wsrouter.ts')),client:sha('decky-plugin/src/mirrorClient.ts')})
  page.on('console',m=>{if(m.text().startsWith('timer:'))note('schedule',{delay:Number(m.text().slice(6))})});page.on('pageerror',e=>errors.push(String(e)))
  let wan=true,attempts=0
  await page.route('**/*',r=>{
   if(!r.request().url().startsWith('https://simulated-wan.invalid/'))return r.abort()
   attempts++;return wan?r.fulfill({status:200,body:'ok',headers:{'Access-Control-Allow-Origin':'*'}}):r.abort('internetdisconnected')
  })
  const client=esbuild.buildSync({entryPoints:['decky-plugin/src/mirrorClient.ts'],bundle:true,format:'iife',globalName:'ym',write:false}).outputFiles[0].text
  const loader=(await esbuild.build({entryPoints:[path.join(root,'wsrouter.ts')],plugins:[{name:'ui-sleep',setup(b){
   b.onResolve({filter:/^@decky\/ui$/},()=>({path:'sleep',namespace:'test'}))
   b.onLoad({filter:/.*/,namespace:'test'},()=>({contents:'export const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))'}))
  }}],define:{deckyAuthToken:JSON.stringify('inert-only')},bundle:true,format:'iife',globalName:'deck',write:false})).outputFiles[0].text
  await page.addScriptTag({content:client})
  await page.addScriptTag({content:loader})
  let router,mirror,rid=0,mid=0,revision=0,hold=false,held,decline=0,writeCount=0,gen=1
  server.on('connection',(s,req)=>{
   const official=req.url.startsWith('/ws?')
   const id=official?++rid:++mid
   if(official)router=s;else mirror=s
   note('open',{official,id})
   s.on('close',code=>note('close',{official,id,code}))
   if(!official&&decline>0){decline--;s.terminate();return}
   s.on('message',buf=>{
    const r=JSON.parse(buf.toString())
    if(official){
     note('router',{id,type:r.type,count:r.messages?.length})
     if(r.type===4)for(const m of r.messages)s.send(JSON.stringify({type:1,id:m.id,result:'router-ok'}))
     return
    }
    note('ymcc',{id,tagged:!!r.probeId,cmd:r.command,stop:r.subscribe===false,gen})
    if(r.command!=='snapshot'){writeCount++;return}
    if(r.subscribe===false)return
    const snapshot={runId:'session1',generation:gen,revision:++revision,ready:true,provenance:{kind:'ymcc-native',pid:123},game:null,fan:{supported:true,enabled:true,preset:'soft',choices:[{data:'soft',label:'Soft'}]}}
    const reply=()=>s.send(JSON.stringify({type:'snapshot',runId:'session1',probeId:r.probeId,snapshot}))
    if(hold){held=reply;return}
    reply()
   })
  })
  const wait=async(fn,max=9000)=>{
    const t=Date.now()
    while(!await fn()){
      if(Date.now()-t>max)throw Error('failed waiting for '+fn)
      await sleep(40)
    }
  }
  await page.evaluate(async port=>{
    const WS=window.WebSocket
    // Redirect only the packaged router's hard-coded service address to our sandbox.
    window.WebSocket=class extends WS{constructor(url){const local=url.replace('127.0.0.1:1337/ws?', '127.0.0.1:'+port+'/ws?')
      if(new URL(local).origin!=='ws://127.0.0.1:'+port)throw Error('unexpected service')
      super(local)}}
    window.backend=new deck.WSRouter()
    window.loop={endpoint:'ws://127.0.0.1:'+port+'/mirror',token:'inert',runId:'session1'}
    window.c=new ym.MirrorClient({clientId:'v4sleep',bootstrap:()=>loop,socket:url=>new WebSocket(url),schedule:(fn,ms)=>{console.log('timer:'+ms);return setTimeout(fn,ms)},cancel:id=>clearTimeout(id)})
    window.done=0
    window.openStorm=()=>{for(let j=0;j<250;j++)void c.checkConnectionOnOpen()}
    c.setPassiveDemand('connection',true)
    await backend.connect()
  },port)
  const verified=()=>page.evaluate(()=>c.connectionVerified('session1')&&!c.connectionChecking('session1'))
  const marked=async()=>page.evaluate(async()=>await fetch('https://simulated-wan.invalid/ping').then(r=>r.ok).catch(()=>false))
  const burst=async()=>{
    const seq=revision
    await page.evaluate(()=>openStorm())
    await wait(verified)
    assert.equal(revision,seq+1,'a burst requires exactly one current read')
  }
  if(mode==='cpu'){
  await wait(verified)
  const session=await page.context().newCDPSession(page)
  await session.send('Performance.enable',{timeDomain:'threadTicks'})
  const ticks=async()=>Object.fromEntries((await session.send('Performance.getMetrics')).metrics.map(x=>[x.name,x.value]))
  await page.evaluate(()=>{
   window.busy=ms=>{let n=1,started=performance.now();do{for(let i=0;i<5000;i++)n=(Math.imul(n,31)+i)>>>0}while(performance.now()-started<ms);return {elapsed:performance.now()-started,n}}
  })
  const run=async(ms,mode)=>{
   const sockets=mid,stats=await ticks(),at=Date.now()
   hold=true;held=null
   const work=page.evaluate(({ms,mode})=>{
    openStorm()
    const v=busy(ms)
    if(mode==='input-first')openStorm()
    return v
   },{ms,mode})
   await wait(()=>!!held)
   await sleep(150)
   if(mode==='lost-both'){router.terminate();mirror.terminate()}
   else held()
   gen++;hold=false
   const cost=await work,after=await ticks()
   const busyEnd=Date.now()
   await wait(verified,18500)
   await wait(()=>page.evaluate(()=>backend.ws.readyState===1),9000)
   const recovery=Date.now()-busyEnd
   assert(cost.elapsed>=ms && Number.isFinite(after.TaskDuration-stats.TaskDuration) && after.TaskDuration>stats.TaskDuration)
   if(mode==='small')assert.equal(mid,sockets)
   if(mode==='lost-both')assert.equal(mid,sockets+1)
   note('busy-recovered',{mode,cost,scriptSeconds:after.ScriptDuration-stats.ScriptDuration,taskSeconds:after.TaskDuration-stats.TaskDuration,recovery,connections:mid-sockets,rid,wallMs:Date.now()-at})
  }
  await run(1300,'small')
  await run(15300,'echo-first')
  await run(15300,'input-first')
  await run(6000,'lost-both')
  await page.evaluate(()=>c.setVisible(true))
  await wait(()=>page.evaluate(()=>c.snapshot().snapshot?.ready))
  const result=await page.evaluate(async()=>{
   const w=c.mutate('fan.setPreset',{preset:'soft'}).then(()=>false,()=>true)
   busy(4300);openStorm()
   return {refused:await w,busy:c.snapshot().busy}
  })
  await wait(verified);await wait(()=>page.evaluate(()=>c.snapshot().snapshot?.ready))
  assert(result.refused&&!result.busy);assert.equal(writeCount,1)
  assert.deepEqual(errors,[])
  await page.evaluate(()=>c.dispose());note('PASS',{mid,rid,writeCount,result,errors})
  }else if(mode==='offline'){
  await wait(verified)
  await page.evaluate(()=>{window.network=[];for (const n of ['offline','online'])window.addEventListener(n,()=>network.push(n))})
  await page.context().setOffline(true)
  await wait(()=>page.evaluate(()=>!navigator.onLine))
  const was=revision
  await page.evaluate(()=>openStorm())
  await sleep(550)
  const existing={verified:await verified(),newReads:revision-was,mid,rid}
  note('browser-offline-existing',existing)
  mirror.terminate();router.terminate()
  await sleep(5500)
  note('browser-offline-reconnect',{verified:await verified(),mid,rid,loader:await page.evaluate(()=>backend.ws.readyState)})
  await page.context().setOffline(false)
  await wait(()=>page.evaluate(()=>navigator.onLine))
  await wait(verified,18500);await wait(()=>page.evaluate(()=>backend.ws.readyState===1),12000)
  const rev=revision
  await burst();assert(revision>rev)
  const network=await page.evaluate(()=>network)
  assert.deepEqual(network,['offline','online'])
  assert(!errors.length&&writeCount===0&&rid>=2&&mid>=2)
  await page.evaluate(()=>c.dispose())
  note('PASS',{mid,rid,network,writeCount,errors})
  }else{
  await wait(verified);assert(await marked())
  wan=false;assert(!await marked());await burst()
  assert.equal(mid,1);assert.equal(rid,1);note('external-only-pass')
  router.terminate()
  await wait(()=>page.evaluate(()=>backend.ws.readyState===3))
  await burst();assert.equal(mid,1);assert.equal(rid,1);note('official-down-mirror-ok')
  await page.evaluate(()=>{void backend.call('test.read').then(result=>{if(result==='router-ok')done++})})
  await wait(()=>page.evaluate(()=>done===1));assert.equal(rid,2);assert.equal(mid,1)
  note('router-full-sync-pass')
  mirror.terminate()
  await wait(async()=>mid===2&&await verified());assert.equal(rid,2);note('mirror-only-pass')
  const session=await page.context().newCDPSession(page)
  await session.send('Debugger.enable')
  const freezes=[]
  session.on('Debugger.paused',()=>{freezes.push(['freeze',Date.now()-start]);note('paused')})
  session.on('Debugger.resumed',()=>{freezes.push(['resume',Date.now()-start]);note('resumed')})
  let parked
  const freeze=async()=>{
   const n=freezes.length
   await session.send('Debugger.pause')
   parked=page.evaluate(()=>performance.now())
   await wait(()=>freezes.length===n+1&&freezes.at(-1)[0]==='freeze')
  }
  const resume=async()=>{
   const n=freezes.length
   await session.send('Debugger.resume');await parked
   await wait(()=>freezes.length===n+1&&freezes.at(-1)[0]==='resume')
  }
  hold=true
  await page.evaluate(()=>openStorm());await wait(()=>!!held)
  await freeze();await sleep(15400)
  hold=false;held();gen++;await sleep(100);await resume()
  await wait(verified);await burst()
  assert(mid<=3);note('queued-timeout-pass',{mid})
  const first=mid,second=rid
  await freeze();mirror.terminate();router.terminate();decline=2
  await sleep(400);await resume()
  const faultAt=Date.now()
  await sleep(10000)
  note('original-10s-observation',{verified:await verified(),mid,rid})
  await wait(async()=>mid>=first+3&&await verified(),51000)
  note('eventual-local',{elapsed:Date.now()-faultAt})
  assert(!await marked());await burst()
  await wait(()=>rid===second+1&&page.evaluate(()=>backend.ws.readyState===1))
  assert.equal(mid,first+3);note('both-disrupted-local-first-pass',{mid,rid})
  const last=mid
  router.terminate();mirror.terminate();wan=true;assert(await marked())
  await wait(async()=>mid===last+1&&await verified(),34000)
  await wait(()=>rid===second+2&&page.evaluate(()=>backend.ws.readyState===1))
  await burst();note('both-disrupted-wan-first-pass',{mid,rid})
  for(let i=0;i<3;i++){await freeze();await sleep(130);await resume();await burst()}
  assert(freezes[1][1]-freezes[0][1]>=15400)
  assert.equal(freezes.filter(([k])=>k==='freeze').length,5)
  assert.equal(freezes.filter(([k])=>k==='resume').length,5)
  assert.equal(writeCount,0);assert.equal(attempts,4);assert.deepEqual(errors,[])
  assert.equal(mid,last+1)
  await sleep(250);const before=events.length;await sleep(1100);assert.equal(events.length,before)
  await page.evaluate(()=>c.dispose());await sleep(450);assert.equal(mid,last+1)
  note('PASS',{mid,rid,writeCount,attempts,freezes,errors,tagged:events.filter(x=>x.tagged).length})
  }
 }finally{
  try{await session?.close()}
  finally{
   for(const socket of server.clients)socket.terminate()
   await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()))
  }
 }
 })
 console.log(JSON.stringify({event:'cleanup',mode,closed:true}))
})().catch(e=>{console.error(e);process.exitCode=1})
