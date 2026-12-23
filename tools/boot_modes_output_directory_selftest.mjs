import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {bootFixtureChildEnvironment, captureBootFixturePng, createBootFileScratch, displayOwnerDirectory, launchBootBrowser, outputDirectory, repo, reserveBootFixtureReport, writeBootFixtureFile} from './boot_modes_fixture/harness.mjs';

const workspace = 'G:/YeManCC-Work';
// Directed only: do not turn the normal output controls into native builds.
if (process.argv[2] === '--file-ui-storage') {
  assert.equal(process.argv.length,3);
  const {gunzipSync}=await import('node:zlib');
  const {createHash}=await import('node:crypto');
  const {createDiskEvidence,readDiskEvidence,bundleUiEvidence,publishDiskReport}=await import('./boot_modes_fixture/diskSettings.mjs');
  const {withMotionOutput}=await import('./fixtures/hc_reviewed_calibration/toolchain.mjs');
  await withMotionOutput(workspace,undefined,async out=>{
    const packed=createDiskEvidence(out,true);
    const loose=createDiskEvidence(out,false);
    const values=[
      ['selected-settings.json',Buffer.from([0xef,0xbb,0xbf,123,125,13,10])],
      ['file-trace.json','[]'],
      ['persisted/yeman-settings.json',Buffer.alloc(120000,32)],
      ['persisted/yeman-settings.json.corrupt-native-12-34-5',Buffer.from([255,0,128])],
    ];
    for(const [name,raw] of values){
      packed.save(name,raw);
      loose.save(name,raw);
    }
    const receipt=packed.receipt(),file=path.join(out,receipt.archive);
    const bytes=fs.readFileSync(file);
    assert.equal(receipt.packed,bytes.length);
    assert.equal(receipt.sha256,createHash('sha256').update(bytes).digest('hex'));
    assert(receipt.packed<receipt.bytes);
    const rows=gunzipSync(bytes).toString().trimEnd().split('\n').map(line=>JSON.parse(line));
    assert.equal(rows.length,values.length);
    for(const [index,row] of rows.entries()){
      assert.equal(row.path,values[index][0]);
      assert.deepEqual(Buffer.from(row.base64,'base64'),fs.readFileSync(path.join(out,row.path)));
    }
    assert.throws(()=>packed.save('file-trace.json','error'),/Repeated disk artifact/);
    assert.throws(()=>packed.save('persisted/../outside',''),/single leaf/);
    assert.throws(()=>createDiskEvidence(out,true).save('file-trace.json','error'),/EEXIST/);
    assert.throws(()=>packed.save('huge.json',Buffer.alloc(16*1024*1024)),/per-case budget/);
    assert.deepEqual(fs.readFileSync(file),bytes);
    const restored=readDiskEvidence(out,receipt);
    for(const [name,raw] of values)assert.deepEqual(restored.get(name),Buffer.from(raw));
    assert.throws(()=>packed.save('FILE-TRACE.json','x'),/Repeated disk artifact/);
    assert.throws(()=>readDiskEvidence(out,{...receipt,files:2}),/Expected values/);
    assert.throws(()=>readDiskEvidence(out,{...receipt,bytes:0}),/Expected values/);
    const changed=Buffer.from(bytes);changed[0]^=1;
    fs.writeFileSync(file,changed);
    assert.throws(()=>readDiskEvidence(out,receipt),/Disk evidence digest/);
    assert.throws(()=>packed.save('extra.json',''),/content changed/);
    assert.deepEqual(fs.readFileSync(file),changed);
    const cases=['720-one','800-two'].map((name,i)=>{
      const dir=path.join(out,'files',name);
      fs.mkdirSync(dir,{recursive:true});
      const evidence=createDiskEvidence(dir,true);
      evidence.save('marker.json','case-'+i);
      return {height:Number(name.slice(0,3)),pass:true,name,fileEvidence:evidence.receipt()};
    });
    const report={pass:true,assertions:cases};
    assert.equal(bundleUiEvidence(out,{...report,pass:false}),undefined);
    assert.throws(()=>bundleUiEvidence(out,{...report,assertions:[cases[0],cases[0]]}),/Invalid case name/);
    const pending=[],name='bundle-receipt.json';
    const bundle=bundleUiEvidence(out,report,pending);
    const originals=()=>cases.forEach(row=>assert(fs.existsSync(path.join(out,'files',row.name,row.fileEvidence.archive))));
    originals();
    assert.throws(()=>publishDiskReport(out,name,report,pending,()=>{throw Error('receipt blocked');}),/receipt blocked/);
    originals();
    assert.throws(()=>publishDiskReport(out,name,report,pending,(d,n)=>writeBootFixtureFile(d,n,'{}')),/readback mismatch/);
    originals();
    publishDiskReport(out,name,{...report,pass:false},pending,writeBootFixtureFile);
    originals();
    const broken={verify(){throw Error('last group mismatch');},retire(){assert.fail('premature cleanup');}};
    assert.throws(()=>publishDiskReport(out,name,report,[...pending,broken],writeBootFixtureFile),/last group mismatch/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(out,name),'utf8')).pass,false);
    originals();
    let published=false;
    const late={verify(){if(published)throw Error('post-write change');},retire(){assert.fail('premature cleanup');}};
    assert.throws(()=>publishDiskReport(out,name,{...report},[...pending,late],(...args)=>{
      writeBootFixtureFile(...args);published=true;
    }),/post-write change/);
    const rejected=JSON.parse(fs.readFileSync(path.join(out,name),'utf8'));
    assert.equal(rejected.pass,false);
    assert.match(rejected.evidenceFailure,/post-write change/);
    originals();
    publishDiskReport(out,name,report,pending,writeBootFixtureFile);
    assert.equal(bundle.cases,2);
    for(const [i,row] of cases.entries()){
      const dir=path.join(out,'files',row.name);
      assert(!fs.existsSync(dir));
      assert.equal(readDiskEvidence(dir,row.fileEvidence).get('marker.json').toString(),'case-'+i);
      assert.throws(()=>readDiskEvidence(dir,cases[1-i].fileEvidence));
    }
    const blob=path.join(out,'files',bundle.archive);
    fs.truncateSync(blob,bundle.packed-1);
    assert.throws(()=>readDiskEvidence(path.join(out,'files',cases[0].name),cases[0].fileEvidence));
    console.log(JSON.stringify(receipt));
  });
  process.exit(0);
}
if (process.argv[2] === '--all-module-storage') {
  assert.equal(process.argv.length,3);
  const {gunzipSync}=await import('node:zlib');
  const {runtimeBundle}=await import('./boot_modes_fixture/harness.mjs');
  const {prepareDiskSettings}=await import('./boot_modes_fixture/diskSettings.mjs');
  const {verifyAllBootModuleStorage}=await import('./boot_modes_fixture/legacyOrigin.mjs');
  const {withMotionOutput}=await import('./fixtures/hc_reviewed_calibration/toolchain.mjs');
  await withMotionOutput(workspace,undefined,async out=>{
    const native=prepareDiskSettings(path.join(out,'native'),{storageRoot:out,tempRoot:out});
    try {
      const run=async(name,keepCopies)=>{
        // Each run changes the mock settings. Compare fresh instances.
        const env=await runtimeBundle(out,{inMemory:true});
        try {
          return await verifyAllBootModuleStorage({...env,native,storageRoot:path.join(out,name),keepCopies});
        } finally { env.releaseRuntime?.(); }
      };
      const packed=await run('packed',false), files=await run('files',true);
      const archive=path.join(out,'packed','persisted.jsonl.gz');
      const records=gunzipSync(fs.readFileSync(archive),{maxOutputLength:16*1024*1024})
        .toString().trimEnd().split('\n').map(line=>JSON.parse(line));
      assert.equal(records.length,98);
      assert.equal(packed.rows.length,56);
      assert.equal(files.rows.length,56);
      assert(!fs.existsSync(path.join(out,'packed','persisted')));
      let bytes=0,count=0;
      for(const [i,row] of files.rows.entries())for(const [j,commit] of row.completed.entries()){
        const actual=packed.rows[i].completed[j].fileEvidence;
        const record=records[count++];
        assert.equal(actual.archive,archive);
        assert.equal(actual.line,count);
        assert.deepEqual([record.mode,record.module,record.stage],[row.mode,row.module,commit.stage]);
        for(const key of ['main','backup']){
          const raw=fs.readFileSync(commit.fileEvidence[key]);
          assert(raw.equals(Buffer.from(record[key])),key+' mismatch at line '+count);
          bytes+=raw.length;
        }
      }
      assert.equal(count,records.length);
      const packedBytes=fs.statSync(archive).size;
      assert(packedBytes<bytes);
      console.log(JSON.stringify({rows:packed.rows.length,count,bytes,packedBytes}));
    } finally { await native.close(); }
  });
  process.exit(0);
}
if (process.argv[2] === '--browser-owner-storage') {
  assert.equal(process.argv.length,3);
  const {withBootBrowserScratch}=await import('./boot_modes_fixture/harness.mjs');
  const {withBrowserFixtureOutput}=await import('./fixtures/browser_fixture_output.mjs');
  let root;
  await withBrowserFixtureOutput(null,async out=>{
    root=path.resolve(out);
    let profile,session,late,release,closeFails=true;
    const gate=new Promise(resolve=>{release=resolve;});
    const factory=()=>({async launch(options){
      profile=options.downloadsPath;
      assert.equal(path.dirname(profile),root);
      return {async close(){if(closeFails)throw Error('synthetic close');}};
    }});
    await assert.rejects(withBootBrowserScratch(root,()=>{},async()=>{
      late=gate.then(()=>launchBootBrowser(factory));
      session=await launchBootBrowser(factory);
    }),/unfinished sessions/);
    assert(fs.existsSync(profile));
    release();
    await assert.rejects(late,/owner retired/);
    await assert.rejects(session.close(),/Browser close failed/);
    assert(fs.existsSync(profile));
    closeFails=false;
    await session.close();
    assert(!fs.existsSync(profile));
    const normal=await launchBootBrowser(factory);
    const remove=fs.rmSync;
    let attempts=0;
    try{
      fs.rmSync=(dir,options)=>{
        if(dir===profile&&++attempts<=2)throw Object.assign(Error('busy'),{code:'EBUSY'});
        return remove(dir,options);
      };
      await normal.close();
    }finally{fs.rmSync=remove;}
    assert.equal(attempts,3);
    assert(!fs.existsSync(profile));
  });
  assert(!fs.existsSync(root));
  console.log('PASS owned browser profile, missing close, retry, retired launch and cleanup');
} else if (process.argv[2] === '--boot-archive-storage') {
  assert.equal(process.argv.length,3);
  const {withBootFixtureOutput}=await import('./fixtures/hwinfo_fixture_output.mjs');
  let owner;
  await withBootFixtureOutput(['--ephemeral'],async (work,_writer,archive)=>{
    owner=path.dirname(work);
    const nested=path.join(work,'performance-preferences-owner');
    fs.mkdirSync(nested);
    fs.writeFileSync(path.join(nested,'owner.stdout.log'),'nested evidence',{flag:'wx'});
    fs.writeFileSync(path.join(work,'boot-modes-runtime.json'),JSON.stringify({pass:false,reason:'control'}),{flag:'wx'});
    const file=archive();
    assert.equal(file,path.join(owner,'failure.zip'));
    assert.deepEqual(fs.readdirSync(owner),['failure.zip']);
    const {matchingBootArchive}=await import('./fixtures/hwinfo_fixture_output.mjs');
    const bytes=fs.readFileSync(file),peer=path.join(path.dirname(owner),'hypothetical-peer');
    assert.equal(matchingBootArchive(peer,bytes),file);
    assert.equal(matchingBootArchive(owner,bytes),null);
    const changed=Buffer.from(bytes);
    changed[changed.length-1]^=1;
    assert.equal(matchingBootArchive(peer,changed),null);
    const {archivePowerShell,archiveEnvironment}=await import('./fixtures/fixture_failure_budget.mjs');
    const probe=spawnSync(archivePowerShell,['-NoProfile','-NonInteractive','-Command',`
      $ErrorActionPreference='Stop'
      $zip=[IO.Compression.ZipFile]::OpenRead((Join-Path $PWD 'failure.zip'))
      try {
        if ($zip.Entries.Count -ne 2) {throw 'unexpected count'}
        foreach ($name in 'boot-modes-runtime.json','performance-preferences-owner/owner.stdout.log'){
          $reader=[IO.StreamReader]::new($zip.GetEntry($name).Open())
          try {$reader.ReadToEnd()} finally {$reader.Dispose()}
        }
      } finally {$zip.Dispose()}
    `],{cwd:owner,env:archiveEnvironment(owner,bootFixtureChildEnvironment(owner)),windowsHide:true,timeout:15000,encoding:'utf8'});
    assert.ifError(probe.error);
    assert.equal(probe.status,0,probe.stderr);
    const [report,log]=probe.stdout.trim().split(/\r?\n/);
    assert.deepEqual(JSON.parse(report),{pass:false,reason:'control'});
    assert.equal(log,'nested evidence');
    return true;
  },{ephemeral:true});
  assert.equal(fs.existsSync(owner),false);
  console.log('PASS boot archive nested readback and cleanup');
} else if (process.argv[2] === '--boot-page-storage') {
  assert.equal(process.argv.length,3);
  const {buildBrowser,bootPageServer}=await import('./boot_modes_fixture/buildBrowser.mjs');
  const {hash,listenBootFixture,runtimeBundle}=await import('./boot_modes_fixture/harness.mjs');
  const {createHash}=await import('node:crypto');
  const owned=createBootFileScratch();
  const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
  const names=['boot-browser.css','boot-browser.js','index.html'];
  try{
    const runtime=await runtimeBundle(owned.root,{inMemory:true});
    const seed=await runtime.boot.captureBootModeSnapshot();
    const compact=await buildBrowser(owned.root,seed,{inMemory:true});
    const pinned=[];
    const server=bootPageServer(compact,(name,bytes)=>pinned.push([name,digest(bytes)]));
    await listenBootFixture(server);
    try{
      const origin='http://127.0.0.1:'+server.address().port;
      for(const name of names){
        const res=await fetch(origin+'/'+(name==='index.html'?'':name));
        assert.equal(res.status,200);
        assert.equal(digest(Buffer.from(await res.arrayBuffer())),compact.generated[name].sha256);
        assert.equal(compact.generated[name].retained,false);
      }
      const media='boot-modes/xbox.svg';
      const response=await fetch(origin+'/'+media);
      assert.equal(response.status,200);
      assert.equal(digest(Buffer.from(await response.arrayBuffer())),hash(path.join(repo,'public',media)));
      assert.deepEqual(pinned,[['public/'+media,hash(path.join(repo,'public',media))]]);
      for(const name of ['missing-file','__proto__','constructor'])assert.equal((await fetch(origin+'/'+name)).status,404);
      assert.equal((await fetch(origin+'/%zz')).status,400);
    }finally{
      await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
    }
    assert.deepEqual(fs.readdirSync(owned.root),[]);
    const full=await buildBrowser(owned.root,seed);
    assert.deepEqual(fs.readdirSync(owned.root).sort(),names);
    assert.deepEqual(full.sourceHashes,compact.sourceHashes);
    for(const name of names){
      const file=path.join(owned.root,name);
      assert.deepEqual(full.generated[name],{...compact.generated[name],retained:true});
      assert.equal(hash(file),full.generated[name].sha256);
      assert.equal(fs.statSync(file).size,full.generated[name].bytes);
    }
  }finally{owned.remove();}
  assert(!fs.existsSync(owned.root));
  console.log('Boot page storage: memory and retained assets identical, media pinned, loopback checked, scratch returned');
} else if (process.argv[2] === '--startup-wire-storage') {
  assert.equal(process.argv.length,3);
  const {gunzipSync}=await import('node:zlib');
  const owned=createBootFileScratch();
  try {
    const env=bootFixtureChildEnvironment(owned.root);
    const name='explicit startup controller choices stay separate from ordinary toggles across four modes';
    const read=(mode,...flags)=>{
      const dir=path.join(owned.root,mode);
      const child=spawnSync(process.execPath,['tools/boot_modes_selftest.mjs','--out-dir',dir,'--case',name,...flags],
        {cwd:repo,env,windowsHide:true,encoding:'utf8',timeout:60000});
      assert.ifError(child.error);
      assert.equal(child.status,0,(child.stderr||child.stdout).slice(-2048));
      return JSON.parse(fs.readFileSync(path.join(dir,'EXPLICIT-STARTUP-NATIVE-WIRES.json'),'utf8'));
    };
    const packed=read('packed'),separate=read('separate','--keep-startup-wires');
    const {readStartupWires}=await import('./boot_modes_fixture/startupWires.mjs');
    const fromPacked=rows=>readStartupWires(path.join(owned.root,'packed'),rows);
    const fromFiles=rows=>readStartupWires(path.join(owned.root,'separate'),rows);
    assert.deepEqual(fromPacked(packed),fromFiles(separate));
    const portable=packed;
    const legacy=packed.map(row=>({...row,archive:path.join(owned.root,'packed',row.archive)}));
    assert.deepEqual(fromPacked(legacy),fromFiles(separate));
    const relocated=path.join(owned.root,'relocated');
    fs.mkdirSync(relocated);
    fs.copyFileSync(legacy[0].archive,path.join(relocated,portable[0].archive),fs.constants.COPYFILE_EXCL);
    assert.deepEqual(readStartupWires(relocated,portable),fromFiles(separate));
    assert.throws(()=>readStartupWires(relocated,legacy),/path mismatch/);
    assert.throws(()=>readStartupWires(relocated,portable.map(row=>({...row,archive:'../packed/'+row.archive}))),/path mismatch/);
    assert.deepEqual(fromFiles(separate.map(row=>({...row,file:path.basename(row.file)}))),fromPacked(packed));
    const {gzipSync}=await import('node:zlib');
    const restored=separate.map(row=>({...row,file:path.join(relocated,path.basename(row.file))}));
    const historical=Object.fromEntries(separate.map(row=>[path.basename(row.file),fs.readFileSync(row.file,'utf8')]));
    fs.writeFileSync(path.join(relocated,'startup-controller.legacy.json.gz'),gzipSync(JSON.stringify(historical)),{flag:'wx'});
    assert.deepEqual(readStartupWires(relocated,restored),fromPacked(packed));
    fs.writeFileSync(restored[0].file,'{}',{flag:'wx'});
    assert.throws(()=>readStartupWires(relocated,restored),/Conflicting archived wire/);
    assert.throws(()=>readStartupWires(path.join(owned.root,'packed'),packed,1),/Startup file size/);
    const wrongLine=structuredClone(packed);wrongLine[0].line=2;
    assert.throws(()=>fromPacked(wrongLine),/index mismatch/);
    const wrongPath=structuredClone(separate);wrongPath[0].file=separate[1].file;
    assert.throws(()=>fromFiles(wrongPath),/path mismatch/);
    const archive=path.join(owned.root,'packed','startup-controller.jsonl.gz');
    const lines=gunzipSync(fs.readFileSync(archive)).toString('utf8').split('\n');
    assert.equal(lines.pop(),'');
    assert.equal(lines.length,28);
    assert.equal(packed.length,28);
    assert.equal(separate.length,28);
    assert.equal(fs.readdirSync(path.dirname(archive)).length,3);
    for(const [index,{archive:source,line,...record}] of packed.entries()){
      const {file,...expected}=separate[index];
      assert.deepEqual(record,expected);
      assert.equal(source,path.basename(archive));
      assert.equal(line,index+1);
      assert.equal(lines[index],fs.readFileSync(file,'utf8'));
    }
    const failed=path.join(owned.root,'failed');
    const inject=`import assert from 'node:assert/strict';
      const check=assert.deepEqual;
      let seen=0;
      assert.deepEqual=(a,b,message)=>{
        check(a,b,message);
        if(message==='ordinary controller ON must not enter global mode memory'&&++seen===4)
          throw Error('controlled fourth controller failure');
      };`;
    const child=spawnSync(process.execPath,['--import=data:text/javascript;base64,'+Buffer.from(inject).toString('base64'),
      'tools/boot_modes_selftest.mjs','--out-dir',failed,'--case',name],
      {cwd:repo,env,windowsHide:true,encoding:'utf8',timeout:60000});
    assert.ifError(child.error);
    assert.equal(child.status,1);
    const report=JSON.parse(fs.readFileSync(path.join(failed,'boot-modes-runtime.json'),'utf8'));
    assert.equal(report.pass,false);
    assert.match(report.assertions[0].error,/controlled fourth controller failure/);
    for(const leaf of ['EXPLICIT-STARTUP-NATIVE-WIRES.json','startup-controller.jsonl.gz'])
      assert(!fs.existsSync(path.join(failed,leaf)));
    const partial=JSON.parse(gunzipSync(fs.readFileSync(path.join(failed,'startup-controller.incomplete.json.gz'))));
    assert.equal(partial.status,'INCOMPLETE');
    assert.equal(partial.pass,false);
    assert.equal(partial.completed.length,3);
    const loose=path.join(owned.root,'failed-separate');
    const interrupted=spawnSync(process.execPath,['--import=data:text/javascript;base64,'+Buffer.from(inject).toString('base64'),
      'tools/boot_modes_selftest.mjs','--out-dir',loose,'--case',name,'--keep-startup-wires'],
      {cwd:repo,env,windowsHide:true,encoding:'utf8',timeout:60000});
    assert.ifError(interrupted.error);
    assert.equal(interrupted.status,1);
    assert.match(JSON.parse(fs.readFileSync(path.join(loose,'boot-modes-runtime.json'))).assertions[0].error,/controlled fourth controller failure/);
    assert.equal(fs.readdirSync(loose).filter(x=>x.startsWith('startup-controller-')).length,3);
    assert(!fs.existsSync(path.join(loose,'startup-controller.incomplete.json.gz')));
    for(const [index,{settings,...metadata}] of partial.completed.entries()){
      const {file,...expected}=separate[index];
      assert.deepEqual(metadata,expected);
      assert.equal(JSON.stringify(settings),lines[index]);
    }
  } finally {owned.remove();}
  console.log('Startup controller: 28 matching settings; fourth-case failure preserves three completed settings');
} else if (['--browser-storage','--browser-storage-guards'].includes(process.argv[2])) {
  assert.equal(process.argv.length,3);
  const {checkScratchBudget}=await import('./fixtures/fixture_failure_budget.mjs');
  const current=path.join(workspace,'boot-file-ui-abcdef');
  const budget=(count,size,children=0,link=false)=>{
    const parent=path.dirname(current);
    return checkScratchBudget(current,'browser',{
      readdirSync:p=>p===parent?[path.basename(current),'other',...Array.from({length:count},(_,i)=>'boot-file-ui-'+String(i).padStart(6,'0'))]:Array(children).fill('item'),
      lstatSync:p=>({isSymbolicLink:()=>link,isDirectory:()=>path.dirname(p)===parent,isFile:()=>true,size})
    });
  };
  // Infinite directory models: a scan past the first denied entry fails.
  for(const kind of ['siblings','grouped','loose','read-error']){
    const parent=path.dirname(current);
    const cap=kind==='loose'?2049:kind==='read-error'?1:64;
    let seen=0,opened=0,closed=0;
    const io={readdirSync(){throw Error('Eager scan');},opendirSync(dir,options){
      assert.equal(options.bufferSize,16);opened++;
      let sent=false;
      return {closeSync(){closed++;},readSync(){
        if(dir===parent&&kind!=='siblings'){
          if(sent)return null;
          sent=true;return {name:kind==='grouped'?'browser-failures':'boot-file-ui-123456'};
        }
        assert(++seen<=cap,'Unbounded directory scan');
        if(kind==='read-error')throw Error('synthetic read failure');
        return {name:kind==='grouped'?String(seen).padStart(64,'0')+'.zip':'boot-file-ui-'+String(seen).padStart(6,'0')};
      }};
    },lstatSync:p=>({isDirectory:()=>path.dirname(p)===parent,isSymbolicLink:()=>false,isFile:()=>p.endsWith('.zip'),size:1,nlink:1})};
    assert.throws(()=>checkScratchBudget(current,'browser',io),kind==='read-error'?/synthetic read failure/:kind==='loose'?/ENTRY_LIMIT/:/RUN_LIMIT/);
    assert.equal(seen,cap);assert.equal(opened,closed);
  }
  assert.equal(budget(63,0).runs,63);
  assert.throws(()=>budget(64,0),/BROWSER_FAILURE_RUN_LIMIT/);
  assert.equal(budget(1,112*1024*1024,1).bytes,112*1024*1024);
  assert.throws(()=>budget(1,112*1024*1024+1,1),/BROWSER_FAILURE_BYTE_LIMIT/);
  assert.equal(budget(1,0,2048).entries,2048);
  assert.throws(()=>budget(1,0,2049),/BROWSER_FAILURE_ENTRY_LIMIT/);
  assert.throws(()=>budget(1,0,0,true),/BROWSER_FAILURE_LINK/);
  const grouped=(count,legacy,size=1,links=1)=>{
    const parent=path.dirname(current),store=path.join(parent,'browser-failures');
    return checkScratchBudget(current,'browser',{
      readdirSync:p=>p===parent?['browser-failures',...Array.from({length:legacy},(_,i)=>'boot-file-ui-'+String(i).padStart(6,'0'))]:
        p===store?Array.from({length:count},(_,i)=>String(i).padStart(64,'0')+'.zip'):[],
      lstatSync:p=>({isSymbolicLink:()=>false,isDirectory:()=>path.dirname(p)===parent,isFile:()=>true,nlink:links,size})
    });
  };
  assert.deepEqual(grouped(2,61),{runs:63,entries:2,bytes:2});
  assert.throws(()=>grouped(3,61),/BROWSER_FAILURE_RUN_LIMIT/);
  assert.equal(grouped(1,0,16*1024*1024).bytes,16*1024*1024);
  assert.throws(()=>grouped(1,0,0),/BROWSER_FAILURE_INVALID_FILE/);
  assert.throws(()=>grouped(1,0,16*1024*1024+1),/BROWSER_FAILURE_BYTE_LIMIT/);
  assert.throws(()=>grouped(8,0,15*1024*1024),/BROWSER_FAILURE_BYTE_LIMIT/);
  assert.throws(()=>grouped(1,0,112*1024*1024+1),/BROWSER_FAILURE_BYTE_LIMIT/);
  assert.throws(()=>grouped(1,0,1,2),/BROWSER_FAILURE_LINK/);
  for(const [family,prefix] of [['browser','boot-file-ui-'],['boot','hwinfo-boot-']]){
    const parent=path.dirname(current);
    const probe=(size,leaf='failure.zip')=>checkScratchBudget(path.join(parent,prefix+'abcdef'),family,{
      readdirSync:p=>p===parent?[prefix+'123456']:[leaf],
      lstatSync:p=>({isSymbolicLink:()=>false,isDirectory:()=>path.dirname(p)===parent,
        isFile:()=>path.dirname(p)!==parent,nlink:1,size})
    });
    assert.equal(probe(16*1024*1024).bytes,16*1024*1024);
    assert.throws(()=>probe(0),/FAILURE_INVALID_FILE/);
    assert.throws(()=>probe(16*1024*1024+1,'FAILURE.ZIP'),/FAILURE_BYTE_LIMIT/);
    assert.equal(probe(0,'compile.log').bytes,0);
  }
  checkBrowserOutputGuards();
  if(process.argv[2]==='--browser-storage')await checkBrowserStorageLifecycle();

  function checkBrowserOutputGuards(){
    const env=bootFixtureChildEnvironment(process.env.YMCC_SIM_MANAGED_RUN||path.join(workspace,'Testing/YMCC/Evidence/Build/Sim'));
    env.YMCC_UI_BROWSER_OUT=workspace+'/Testing/YMCC/Evidence/Build/Sim/Cache';
    env.YMCC_CARD_PREVIEW_OUT=env.YMCC_UI_BROWSER_OUT;
    env.YMCC_SCALING_TEST_OUT=env.YMCC_UI_BROWSER_OUT;
    const block='import fs from "node:fs";fs.mkdirSync=fs.writeFileSync=fs.mkdtempSync=()=>{throw Error("unexpected write")};';
    const preload='--import=data:text/javascript;base64,'+Buffer.from(block).toString('base64');
    const entries=['controller_creation_layout_browser','controller_preview_retention_browser','controller_shortcuts_preview_browser','continuous_performance_browser','controller_display_browser','controller_output_actions_browser',
      'controller_shortcut_editor_responsive_browser','controller_shortcut_ui_merge_browser','controller_keyboard_sequence_feedback_browser',
      'monitor_controller_browser','monitor_hud_scaling_browser','controller_editor_refinement_browser','controller_selection_blink_browser','controller_summon_rebind_browser',
      'controller_editor_scale_focus_browser','controller_shortcut_repair_browser',
      'controller_shortcut_data_browser','controller_oem_recording_browser','gamepad_oem_preview','music_player_alignment_browser','quick_app_ui_browser'];
    for(const entry of entries){
      const r=spawnSync(process.execPath,[preload,'tools/'+entry+'_selftest.mjs'],
        {cwd:repo,env,encoding:'utf8',windowsHide:true,timeout:10000});
      assert.ifError(r.error);
      assert.equal(r.status,1,entry);
      assert.match(r.stderr,/Error: FIXTURE_STORAGE_OUTPUT_ESCAPE/,entry+': '+r.stderr.slice(0,300));
    }
    console.log('Browser storage: '+entries.length+' entry guards passed');
  }
  async function checkBrowserStorageLifecycle(){
  const {withBrowserFixtureOutput} = await import('./fixtures/browser_fixture_output.mjs');
  const owned=createBootFileScratch();
  const envKeys=['TEMP','TMP','TMPDIR','ESBUILD_TEMP_DIR'];
  const prior=envKeys.map(key=>process.env[key]);
  const destination=path.join(owned.root,'explicit');
  try {
    const run=async out=>{
      for(const key of envKeys)assert.equal(process.env[key],path.resolve(out));
      await assert.rejects(withBrowserFixtureOutput(null,()=>assert.fail()),/FIXTURE_STORAGE_BUSY/);
      fs.writeFileSync(path.join(out,'test.txt'),'original',{flag:'wx'});
      return out;
    };
    const scratch=await withBrowserFixtureOutput(null,run);
    assert(!fs.existsSync(scratch));
    let empty;
    await assert.rejects(withBrowserFixtureOutput(null,async out=>{
      empty=out;
      throw Error('before evidence');
    }),/before evidence/);
    assert(empty&&!fs.existsSync(empty));
    let pending,unfinished,profilePath,closeFails=true;
    await assert.rejects(withBrowserFixtureOutput(null,async out=>{
      unfinished=path.resolve(out);
      pending=await launchBootBrowser(()=>({async launch(options){
        profilePath=options.downloadsPath;
        fs.writeFileSync(path.join(profilePath,'live.txt'),'live',{flag:'wx'});
        return {async close(){if(closeFails)throw Error('busy')}};
      }}));
      await assert.rejects(pending.close(),/Browser close failed/);
      assert.fail('unclosed session');
    }),{code:'ERR_ASSERTION',message:'unclosed session'});
    assert.deepEqual(fs.readdirSync(path.dirname(unfinished)),[path.basename(unfinished)]);
    assert.equal(fs.readFileSync(path.join(profilePath,'live.txt'),'utf8'),'live');
    closeFails=false;
    await pending.close();
    assert.deepEqual(fs.readdirSync(unfinished),[]);
    fs.rmdirSync(unfinished);
    fs.rmdirSync(path.dirname(unfinished));
    if (!process.env.YMCC_SIM_MANAGED_RUN) {
    const {archivePowerShell,archiveEnvironment}=await import('./fixtures/fixture_failure_budget.mjs');
    const {browserFailureArchive}=await import('./fixtures/browser_fixture_output.mjs');
    const {createHash,randomUUID}=await import('node:crypto');
    const store=path.join(path.dirname(owned.root),'browser-failures');
    const original=new Set(fs.existsSync(store)?fs.readdirSync(store):[]);
    const key=randomUUID();
    const receipt=async (message,body)=>{
      let owner,error;
      await assert.rejects(withBrowserFixtureOutput(null,async out=>{
        owner=path.dirname(out);
        fs.mkdirSync(path.join(out,'logs'));
        fs.writeFileSync(path.join(out,'logs/browser.log'),body,{flag:'wx'});
        assert.fail(key+message);
      }),e=>{error=e;return e.code==='ERR_ASSERTION'&&e.message===key+message;});
      const archive=browserFailureArchive(error);
      assert(archive&&!fs.existsSync(owner));
      assert.equal(path.dirname(archive),store);
      assert(!original.has(path.basename(archive)));
      const digest=createHash('sha256').update(fs.readFileSync(archive)).digest('hex').toUpperCase();
      assert.equal(path.basename(archive),digest+'.zip');
      return archive;
    };
    const first=await receipt('same','controlled result');
    const firstStamp=fs.statSync(first,{bigint:true}).mtimeNs;
    const readback=spawnSync(archivePowerShell,['-NoProfile','-NonInteractive','-Command',`
      $ErrorActionPreference='Stop'
      $zip=[IO.Compression.ZipFile]::OpenRead($env:YMCC_TEST_ONLY_ARCHIVE)
      try {
        if ($zip.Entries.Count -ne 1) {throw 'unexpected count'}
        $reader=[IO.StreamReader]::new($zip.GetEntry('logs/browser.log').Open())
        try {$reader.ReadToEnd()} finally {$reader.Dispose()}
      } finally {$zip.Dispose()}
    `],{cwd:owned.root,env:{...archiveEnvironment(owned.root,bootFixtureChildEnvironment(owned.root)),YMCC_TEST_ONLY_ARCHIVE:first},encoding:'utf8',windowsHide:true,timeout:15000});
    assert.ifError(readback.error);
    assert.equal(readback.status,0,readback.stderr);
    assert.equal(readback.stdout.trim(),'controlled result');
    assert.equal(await receipt('same','controlled result'),first);
    for(const [message,body] of [['different','controlled result'],['same','controlled change']]){
      const next=await receipt(message,body);
      assert.notEqual(next,first);
      fs.unlinkSync(next);
    }
    assert.equal(fs.statSync(first,{bigint:true}).mtimeNs,firstStamp);
    fs.unlinkSync(first);
    }
    const explicitOwner=path.join(owned.root,'explicit-session');
    let unclosed,profileDir;
    await assert.rejects(withBrowserFixtureOutput(explicitOwner,async()=>{
      unclosed=await launchBootBrowser(()=>({async launch(opts){
        profileDir=opts.downloadsPath;
        assert.equal(path.dirname(profileDir),explicitOwner);
        return {async close(){}};
      }}));
    }),/unfinished sessions/);
    assert(fs.existsSync(profileDir));
    await unclosed.close();
    assert.deepEqual(fs.readdirSync(explicitOwner),[]);
    fs.rmdirSync(explicitOwner);
    const explicitEmpty=path.join(owned.root,'empty');
    await assert.rejects(withBrowserFixtureOutput(explicitEmpty,async()=>{throw Error('empty explicit');}),/empty explicit/);
    assert.deepEqual(fs.readdirSync(explicitEmpty),[]);
    fs.rmdirSync(explicitEmpty);
    const changed=path.join(owned.root,'changed');
    await assert.rejects(withBrowserFixtureOutput(changed,async out=>{
      fs.renameSync(out,changed+'-original');
      fs.mkdirSync(out);
      throw Error('after replacement');
    }),error=>error instanceof AggregateError&&error.cause.message==='after replacement'&&
      error.errors[1].message==='Browser fixture output replaced');
    assert(fs.existsSync(changed)&&fs.existsSync(changed+'-original'));
    fs.rmdirSync(changed);
    fs.rmdirSync(changed+'-original');
    await assert.rejects(withBrowserFixtureOutput(destination,async out=>{
      await run(out);
      throw Error('controlled failure');
    }),/controlled failure/);
    assert.deepEqual(envKeys.map(key=>process.env[key]),prior);
    await assert.rejects(withBrowserFixtureOutput(destination,run),{code:'EEXIST'});
    assert.equal(fs.readFileSync(path.join(destination,'test.txt'),'utf8'),'original');
    fs.unlinkSync(path.join(destination,'test.txt'));
    fs.rmdirSync(destination);
    await withBrowserFixtureOutput(path.join(owned.root,'success'),run);
    assert.equal(fs.readFileSync(path.join(owned.root,'success','test.txt'),'utf8'),'original');
    fs.unlinkSync(path.join(owned.root,'success','test.txt'));
    fs.rmdirSync(path.join(owned.root,'success'));
    await withBrowserFixtureOutput(null,async()=>{
      let profile,attempts=0,closed=false,busy=true;
      const session=await launchBootBrowser(()=>({async launch(options){
        profile=options.downloadsPath;
        fs.writeFileSync(path.join(profile,'profile.txt'),'owned');
        return {async close(){closed=true;}};
      }}));
      const remove=fs.rmSync;
      try{
        fs.rmSync=(dir,options)=>{
          if(dir===profile){
            assert(closed);
            attempts++;
            if(busy||attempts<=2)throw Object.assign(Error('profile busy'),{code:'EBUSY'});
          }
          return remove(dir,options);
        };
        await assert.rejects(session.close(),{code:'EBUSY'});
        assert.equal(attempts,4);
        assert.equal(fs.readFileSync(path.join(profile,'profile.txt'),'utf8'),'owned');
        busy=false;
        attempts=0;
        await session.close();
      }finally{fs.rmSync=remove;}
      assert.equal(attempts,3);
      assert(!fs.existsSync(profile));
    });
  } finally { owned.remove(); }
  assert(!fs.existsSync(owned.root));
  console.log('Browser storage: temp restore, exclusive writer, success cleanup and retained receipts passed');
  }
} else if (['--boot-runtime-storage','--mouse-runtime-storage'].includes(process.argv[2])) {
  assert.equal(process.argv.length,3);
  const {runtimeBundle,importBootMemoryModule} = await import('./boot_modes_fixture/harness.mjs');
  const {createHash} = await import('node:crypto');
  const bytes=Buffer.from('//'+ 'x'.repeat(128*1024)+'\nexport function fail(){throw Error("controlled boot failure")}');
  const digest=createHash('sha256').update(bytes).digest('hex');
  const memory=await importBootMemoryModule('boot-runtime',bytes);
  assert.notEqual(memory,await importBootMemoryModule('boot-runtime',bytes));
  assert.throws(memory.fail,error=>error.message==='controlled boot failure'&&error.stack.length<4096&&
    error.stack.includes('ymcc-fixture://boot-runtime/'+digest+'.mjs:2:')&&!error.stack.includes('data:text/javascript'));
  // Concurrent loads must not share mutable state or route unrelated imports.
  const concurrent=Buffer.from('export const state=[];export const url=import.meta.url;');
  const [left,right,builtin]=await Promise.all([
    importBootMemoryModule('boot-runtime',concurrent),
    importBootMemoryModule('boot-runtime',concurrent),
    import('node:path')
  ]);
  left.state.push(1);
  assert.deepEqual(right.state,[]);
  assert.notEqual(left.url,right.url);
  assert.equal(builtin.default,path);
  await assert.rejects(importBootMemoryModule('boot-runtime',Buffer.from('throw Error("controlled evaluation failure")')),
    /controlled evaluation failure/);
  const afterFailure=await importBootMemoryModule('boot-runtime',concurrent);
  assert.deepEqual(afterFailure.state,[]);
  assert.notEqual(afterFailure.url,left.url);
  const cases = process.argv[2] === '--mouse-runtime-storage' ? [
    'legacy input references never promote a running mouse template into another mode',
    'legacy global origin never launches missing inherited software or fabricates input activation',
    'global mouse defaults to automatic YMCC and explicit scene overrides remain independent',
    'deferred mouse reconnect respects retirement or replacement of the pending input snapshot',
    'saving a future mouse/persona draft and choosing a different next boot preserve the original startup deferred handoff',
    'deferred mouse resumes from public Ready',
    'overlapping native mouse events serialize one provider read and one confirmed backend/start transaction',
  ] : [
    'selected legacy schedule tiers survive modern global inheritance without replacing explicit controls',
    'old performance presets preserve unspecified frame sides and apply explicit OFF without capturing references',
    'first boot frame rates honor legacy sources, explicit off, and device templates',
    'empty and metadata-only scheduling fields never claim performance during frame restoration',
    'a frame-only scene never claims the global performance schedule on startup',
    'platform preparation actual native reader and strict audio startup reader reject unknown observation',
    'actual display platform rejects invented brightness and retains saved but inactive power-plan receipts',
    'startup applies the monitor owner selection and matches its durable receipt in every mode',
    'save returns increasing revisions, rejects stale writers, and preserves games and unrelated extensions',
  ];
  const owned = createBootFileScratch();
  try {
    const bundle=path.join(owned.root,'boot-runtime.mjs');
    const load=()=>runtimeBundle(owned.root,{reuseCompiled:true});
    const first=await load(), before=fs.statSync(bundle,{bigint:true});
    first.inputs.push('first-instance-only');
    first.mockedModules.push('first-instance-only');
    first.ports.calls.push({op:'first-instance-only'});
    const next=await load(), after=fs.statSync(bundle,{bigint:true});
    for(const key of ['dev','ino','birthtimeNs','mtimeNs','size'])assert.equal(after[key],before[key]);
    for(const key of ['ports','model','boot'])assert.notEqual(first[key],next[key]);
    assert(!next.inputs.includes('first-instance-only'));
    assert(!next.mockedModules.includes('first-instance-only'));
    assert(!next.ports.calls.some(row=>row.op==='first-instance-only'));
    fs.appendFileSync(bundle,'\n// controlled drift\n');
    await assert.rejects(load(),/Compiled runtime changed/);
    await assert.rejects(runtimeBundle(owned.root,{reuseCompiled:true,bootModesSource:'src/bridge/bootModes.ts'}),/cannot reuse/);
    const memoryLoad=()=>runtimeBundle(owned.root,{inMemory:true,reuseCompiled:true});
    const a=await memoryLoad();
    a.inputs.push('memory-only');
    a.ports.calls.push({op:'memory-only'});
    const b=await memoryLoad();
    assert.notEqual(a.boot,b.boot);
    assert(!b.inputs.includes('memory-only'));
    assert(!b.ports.calls.some(row=>row.op==='memory-only'));
    await assert.rejects(runtimeBundle(owned.root,{inMemory:true,reuseCompiled:true,bootModesSource:'src/bridge/bootModes.ts'}),/cannot reuse/);
    const disposable=path.join(owned.root,'disposable');
    fs.mkdirSync(disposable);
    const filename=path.join(disposable,'boot-runtime.mjs');
    const instance=await runtimeBundle(disposable,{reuseCompiled:true,disposable:true});
    fs.renameSync(filename,filename+'.before');
    fs.copyFileSync(filename+'.before',filename,fs.constants.COPYFILE_EXCL);
    assert.throws(()=>instance.releaseRuntime(),/replaced boot runtime/);
    assert(fs.existsSync(filename)&&fs.existsSync(filename+'.before'));
    const env=bootFixtureChildEnvironment(owned.root);
    const receipts=[];
    for(const [mode,flags] of [['standard',[]],['compact',['--runtime-receipt-only']],['retained',['--keep-bundles']]]){
      const out=path.join(owned.root,mode);
      const result=spawnSync(process.execPath,['tools/boot_modes_selftest.mjs','--out-dir',out,
        ...cases.flatMap(name=>['--case',name]),...flags],
        {cwd:repo,env,windowsHide:true,encoding:'utf8',timeout:60000});
      assert.ifError(result.error);
      assert.equal(result.status,0,(result.stderr||result.stdout).slice(-2048));
      assert.deepEqual(fs.readdirSync(out).sort(),mode==='retained'?['boot-modes-runtime.json','boot-runtime.mjs']:['boot-modes-runtime.json']);
      const raw=fs.readFileSync(path.join(out,'boot-modes-runtime.json'),'utf8');
      const report=JSON.parse(raw);
      assert.equal(report.pass,true);
      assert.deepEqual(report.assertions.map(row=>row.name).sort(),[...cases].sort());
      assert(report.assertions.every(row=>row.pass===true));
      receipts.push(raw);
    }
    for(const [index,raw] of receipts.entries()){
      if(raw===receipts[0])continue;
      const before=JSON.parse(receipts[0]).sourceHashes,after=JSON.parse(raw).sourceHashes;
      const changed=[...new Set([...Object.keys(before),...Object.keys(after)])].filter(name=>before[name]!==after[name]);
      if(changed.length)assert.fail('Boot runtime source hashes changed between storage modes 0 and '+index+': '+changed.slice(0,5).join(', '));
      let at=0;
      while(at<raw.length&&raw[at]===receipts[0][at])at++;
      const context=text=>text.slice(Math.max(0,at-80),at+90);
      assert.fail('Boot runtime storage changed the selected receipt: mode '+index+' at '+at+
        '\nstandard: '+context(receipts[0])+'\nactual: '+context(raw));
    }
  } finally { owned.remove(); }
  assert(!fs.existsSync(owned.root));
  console.log('Boot runtime storage: bounded stack, fresh modules, stable bundle, independent inputs, drift rejection and '+cases.length+' identical case receipts passed');
} else if (process.argv[2] === '--monitor-generation-storage') {
  assert.equal(process.argv.length,3);
  const {runMonitorGeneration} = await import('./boot_modes_fixture/monitorGeneration.mjs');
  const {prepareLockedSettings} = await import('./boot_modes_fixture/lockedSettings.mjs');
  const {hash} = await import('./boot_modes_fixture/harness.mjs');
  const {workspaceMsvcRoot} = await import('./fixtures/monitor_workspace_msvc.mjs');
  const tools = workspaceMsvcRoot();
  process.env.YMCC_BOOT_FIXTURE_MSVC = path.join(tools,'vc');
  process.env.YMCC_BOOT_FIXTURE_SDK = path.join(tools,'sdk');
  const owned = createBootFileScratch();
  const nativeDir = path.join(owned.root,'native');
  const json = file => JSON.parse(fs.readFileSync(file,'utf8'));
  const read = out => json(path.join(out,'MONITOR-GENERATION.json'));
  const single = ['--monitor-generation-only=global/on/current'];
  try {
    const oldDir=path.join(owned.root,'prior');
    fs.mkdirSync(oldDir);
    fs.writeFileSync(path.join(oldDir,'file-settings.obj'),'original',{flag:'wx'});
    assert.throws(()=>prepareLockedSettings(oldDir),/requires fresh output/);
    assert.deepEqual(fs.readdirSync(oldDir),['file-settings.obj']);
    assert.equal(fs.readFileSync(path.join(oldDir,'file-settings.obj'),'utf8'),'original');
    const cache=path.join(workspace,'Testing/YMCC/Evidence/Build/Sim/Cache');
    for(const options of [{storageRoot:cache},{tempRoot:cache}]){
      const {prepareDiskSettings}=await import('./boot_modes_fixture/diskSettings.mjs');
      assert.throws(()=>prepareDiskSettings(nativeDir,options),/FIXTURE_STORAGE_OUTPUT_ESCAPE/);
      assert(!fs.existsSync(nativeDir));
    }
    const native = prepareLockedSettings(nativeDir,{storageRoot:owned.root});
    let intermediate;
    try {
      intermediate=path.join(nativeDir,fs.readdirSync(nativeDir).find(n=>n.startsWith('scratch-')));
      const build=json(path.join(nativeDir,'native-build.json'));
      assert.deepEqual(build.binaries.map(b=>b.name),['file-settings.exe','file-settings.obj']);
      for(const entry of build.binaries){
        const file=path.join(intermediate,entry.name);
        assert.equal(hash(file),entry.sha256);
        assert.equal(fs.statSync(file).size,entry.bytes);
      }
      assert.equal(build.exeSha256,build.binaries[0].sha256);
      const one = path.join(owned.root,'one');
      await runMonitorGeneration(one,single,{native});
      const original = read(one);
      assert.equal(original.complete,true);
      assert.equal(original.sharedRuntime,null);
      assert(fs.statSync(path.join(one,'global-on-current/initial/boot-runtime.mjs')).isFile());
      await assert.rejects(runMonitorGeneration(one,single,{native}),/requires fresh output/);
      assert.deepEqual(read(one),original);

      const changed = path.join(owned.root,'changed');
      let mutated = false;
      const changing = {...native,invoke(file,request) {
        if (!mutated) {
          const target = path.join(changed,'monitor-generation-runtime/boot-runtime.mjs');
          fs.appendFileSync(target,'\n// controlled drift\n');
          mutated = true;
        }
        return native.invoke(file,request);
      }};
      await assert.rejects(runMonitorGeneration(changed,[],{native:changing}),/Compiled runtime changed/);
      assert(mutated);
      assert.equal(read(changed).actualRows,1);
      assert.equal(read(changed).complete,false);

      const late = path.join(owned.root,'late');
      const trace = path.join(late,'global-on-current/file-trace.json');
      const write = fs.writeFileSync;
      fs.writeFileSync = (file,...args)=>{
        if (typeof file==='string' && path.resolve(file)===trace) throw Error('controlled final trace failure');
        return write(file,...args);
      };
      try {
        await assert.rejects(runMonitorGeneration(late,single,{native}),/controlled final trace failure/);
      } finally { fs.writeFileSync = write; }
      const failed = read(late);
      assert.equal(failed.actualRows,failed.selectedNames.length);
      assert.equal(failed.complete,false);

      const blocked=path.join(owned.root,'blocked-report');
      const report=path.join(blocked,'MONITOR-GENERATION.json');
      const link=fs.linkSync;
      fs.linkSync=(src,dest)=>{
        if(dest===report)throw Error('controlled receipt publication failure');
        return link(src,dest);
      };
      try{
        await assert.rejects(runMonitorGeneration(blocked,single,{native}),/controlled receipt publication failure/);
      }finally{fs.linkSync=link;}
      assert(!fs.existsSync(report));
      assert(!fs.readdirSync(blocked).some(name=>name.endsWith('.part')));
      const preserved=path.join(blocked,'global-on-current');
      assert(fs.existsSync(path.join(preserved,'file-trace.json')));
      for(const leaf of ['yeman-settings.json','yeman-settings.json.bak']){
        assert.equal(hash(path.join(preserved,'PowerControl',leaf)),hash(path.join(preserved,'persisted',leaf)));
      }
      assert(native.sourceIntake().every(row=>row.unchanged));
    } finally {
      const closing=native.close();
      assert.equal(closing,native.close());
      await closing;
    }
    assert(!fs.existsSync(intermediate));
    const end = json(path.join(nativeDir,'native-request-count.json'));
    assert(end.requests>0);
    assert.equal(end.requests,end.replies);
    assert.equal(end.binariesRemoved,true);
    assert.equal(end.pending,0);
    assert.equal(end.exitCode,0);
    assert.equal(end.signalCode,null);
    const changedDir=path.join(owned.root,'changed-binary');
    const second=prepareLockedSettings(changedDir,{storageRoot:owned.root});
    const folder=path.join(changedDir,fs.readdirSync(changedDir).find(n=>n.startsWith('scratch-')));
    const object=path.join(folder,'file-settings.obj');
    try {
      fs.appendFileSync(object,'controlled drift');
    } finally {
      await assert.rejects(second.close(),/Disk helper binary changed/);
    }
    const failed=json(path.join(changedDir,'native-request-count.json'));
    assert.equal(failed.exitCode,0);
    assert.equal(failed.binariesRemoved,false);
    assert.match(failed.cleanupError,/Disk helper binary changed/);
    assert.deepEqual(fs.readdirSync(folder).sort(),['file-settings.exe','file-settings.obj']);
  } finally { owned.remove(); }
  assert(!fs.existsSync(owned.root));
  console.log('Monitor disk controls: single scene, existing receipt, shared code drift, failed trace, native cleanup and changed binary refusal passed; scratch returned');
  process.exitCode=0;
} else {
const outside = /must be inside/;
const invalid = /Invalid fixture evidence directory/;
const required = /An evidence directory is required/;
const ordinary = /must use ordinary directories/;
const simStorage = workspace + '/Testing/YMCC/Evidence/Build/Sim';
const escape = /FIXTURE_STORAGE_OUTPUT_ESCAPE/;
const cases = [
  [[workspace + '/Temp/fixture'], escape],
  [[simStorage], escape],
  [[simStorage + '/Temp'], escape],
  [[simStorage + '/Runs'], escape],
  [[simStorage + '/Cache/fixture'], escape],
  [[simStorage + '/Runs-other/fixture'], escape],
  [['--out-dir', workspace], outside],
  [[workspace + '-other/fixture'], outside],
  [['C:/YMCC-fixture-must-not-be-created'], outside],
  [[workspace + '/dir/../fixture'], invalid],
  [[workspace + '/dir./fixture'], invalid],
  [[workspace + '/file:stream'], invalid],
  [[workspace + '/NUL.txt'], invalid],
  [['G:drive-relative'], invalid],
  [[String.raw`\\?\G:\YeManCC-Work\fixture`], invalid],
  [[], required],
  [['--out-dir', '--stdout-only'], required],
  [['--out-dir', workspace + '/first', '--out-dir', workspace + '/second'], required],
];
// Negative controls must never write, even if the directory guard regresses.
function rejectsWithoutMkdir(args, error) {
  const mkdir = fs.mkdirSync;
  fs.mkdirSync = () => assert.fail('Rejected fixture arguments reached mkdir');
  try { assert.throws(() => outputDirectory(args), error); }
  finally { fs.mkdirSync = mkdir; }
}
for (const [args, error] of cases) rejectsWithoutMkdir(args, error);
const savedRun=process.env.YMCC_SIM_MANAGED_RUN;
try {
  process.env.YMCC_SIM_MANAGED_RUN=simStorage+'/Runs/.';
  rejectsWithoutMkdir([simStorage+'/Runs/other/output'],/FIXTURE_STORAGE_INVALID_RUN/);
  const missing=path.join(simStorage,'Runs','absent-'+process.pid);
  assert(!fs.existsSync(missing));
  process.env.YMCC_SIM_MANAGED_RUN=missing;
  rejectsWithoutMkdir([path.join(missing,'out')],/FIXTURE_STORAGE_INVALID_RUN/);
  assert.throws(()=>createBootFileScratch(),/FIXTURE_STORAGE_INVALID_RUN/);
  assert(!fs.existsSync(missing));
  const resolve=path.resolve;
  if(savedRun===undefined)delete process.env.YMCC_SIM_MANAGED_RUN;
  else process.env.YMCC_SIM_MANAGED_RUN=savedRun;
  const sandbox=createBootFileScratch();
  try {
    const base=path.join(sandbox.root,'Sim');
    let isolated;
    try {
      path.resolve=(...args)=>args.length===1&&args[0]===simStorage?base:resolve(...args);
      isolated=await import('./boot_modes_fixture/harness.mjs?isolated-run-storage');
    } finally {path.resolve=resolve;}
    const run=path.join(base,'Runs','controlled');
    fs.mkdirSync(run,{recursive:true});
    process.env.YMCC_SIM_MANAGED_RUN=run;
    for(const dir of ['Runs/controlled','Runs/controlled-other/out','Temp/example']){
      assert.throws(()=>isolated.fixtureOutputDirectory(path.join(base,dir)),escape);
    }
    assert.equal(isolated.fixtureOutputDirectory(path.join(run,'out')),path.join(run,'out'));
    fs.rmdirSync(run);
    assert.throws(()=>isolated.outputDirectory([path.join(run,'out')]),/FIXTURE_STORAGE_INVALID_RUN/);
    assert(!fs.existsSync(run));
    delete process.env.YMCC_SIM_MANAGED_RUN;
    const temp=path.join(base,'Temp');
    assert.equal(isolated.fixtureScratchParent(),temp);
    fs.rmdirSync(temp);
    const restored=isolated.createBootFileScratch();
    assert.equal(path.dirname(restored.root),temp);
    restored.remove();
    assert.deepEqual(fs.readdirSync(temp),[]);
  } finally {sandbox.remove();}
} finally {
  if(savedRun===undefined)delete process.env.YMCC_SIM_MANAGED_RUN;
  else process.env.YMCC_SIM_MANAGED_RUN=savedRun;
}

const scratchOwner = createBootFileScratch();
const scratch = scratchOwner.root;
const expectedParent = path.resolve(process.env.YMCC_SIM_MANAGED_RUN || workspace + '/Testing/YMCC/Evidence/Build/Sim/Temp');
assert.equal(path.dirname(scratch),expectedParent);
const dir = path.join(scratch, 'output');
const link = path.join(scratch, 'redirect');
try {
  assert.equal(outputDirectory([dir]), dir);
  assert.equal(outputDirectory(['--out-dir', dir]), dir);
  fs.symlinkSync(dir, link, 'junction');
  rejectsWithoutMkdir([link], ordinary);
  rejectsWithoutMkdir([path.join(link, 'must-not-exist')], ordinary);
  assert.deepEqual(fs.readdirSync(dir), []);
} finally {
  // Only remove these exact entries under the directory created by mkdtemp.
  if (fs.lstatSync(link, {throwIfNoEntry:false})?.isSymbolicLink()) fs.unlinkSync(link);
  if (fs.existsSync(dir)) fs.rmdirSync(dir);
  scratchOwner.remove();
}
assert.equal(fs.existsSync(scratch), false);
console.log(`${cases.length + 10} boot fixture output checks passed; scratch removed`);

const owned = createBootFileScratch();
const redirected = path.join(owned.root, 'redirect');
const storage = path.join(owned.root, 'nested');
try {
  fs.mkdirSync(storage);
  fs.writeFileSync(path.join(storage, 'settings.json'), '{}');
  fs.symlinkSync(storage, redirected, 'junction');
  assert.throws(() => owned.remove(), /Unexpected boot file scratch entry/);
  assert.equal(fs.readFileSync(path.join(storage, 'settings.json'), 'utf8'), '{}');
} finally {
  if (fs.lstatSync(redirected, {throwIfNoEntry:false})?.isSymbolicLink()) fs.unlinkSync(redirected);
  owned.remove();
}
assert.equal(fs.existsSync(owned.root), false);
const moved = createBootFileScratch();
const original = moved.root + '-original';
fs.renameSync(moved.root, original);
try {
  fs.mkdirSync(moved.root);
  assert.throws(() => moved.remove(), /Refusing to remove replaced/);
  assert.equal(fs.existsSync(moved.root), true);
} finally {
  if (fs.existsSync(moved.root)) fs.rmdirSync(moved.root);
  fs.renameSync(original, moved.root);
  moved.remove();
}
assert.equal(fs.existsSync(moved.root), false);
console.log('6 owned scratch checks passed; no scratch remains');

const tempKeys = ['TEMP', 'TMP', 'TMPDIR'];
const tempState = () => tempKeys.map(key => process.env[key]);
const initialTemp = tempState();
let browserRoot, refuseClose = true;
const bootBrowser = await launchBootBrowser(() => ({async launch(options) {
  assert.equal(options.channel, 'msedge');
  browserRoot = options.downloadsPath;
  assert.equal(path.dirname(browserRoot), expectedParent);
  assert.equal(options.tracesDir, browserRoot);
  assert.equal(os.tmpdir(), browserRoot);
  assert.deepEqual(tempState(), tempKeys.map(() => browserRoot));
  assert.deepEqual(tempKeys.map(key => options.env[key]), tempKeys.map(() => browserRoot));
  await assert.rejects(launchBootBrowser(() => assert.fail('overlapping launch')), /Concurrent/);
  fs.writeFileSync(path.join(browserRoot, 'artifact'), 'test');
  return {async close() {if (refuseClose) throw Error('cannot stop');}};
}}));
assert.deepEqual(tempState(), initialTemp);
await assert.rejects(bootBrowser.close(), /Browser close failed; retained scratch/);
assert.equal(fs.existsSync(browserRoot), true);
refuseClose = false;
await bootBrowser.close();
assert.equal(fs.existsSync(browserRoot), false);
let failedRoot;
await assert.rejects(launchBootBrowser(() => ({async launch(options) {
  failedRoot = options.downloadsPath;
  throw Error('fake launch failure');
}})), /fake launch failure/);
assert.equal(fs.existsSync(failedRoot), false);
assert.deepEqual(tempState(), initialTemp);
console.log('13 browser scratch port checks passed; no browser launched');

const processScratch = createBootFileScratch();
try {
  const inherited = {...process.env, Temp:'C:/old-temp', Node_V8_Coverage:'C:/old-coverage', nOde_optIons:'--invalid-injected-option', _cL_:'/FoC:/old-object', lINk:'/OUT:C:/old-exe', YMCC_TEST_KEEP:'kept'};
  const env = bootFixtureChildEnvironment(processScratch.root, inherited);
  assert.equal(inherited.Temp, 'C:/old-temp');
  assert.equal(inherited.Node_V8_Coverage, 'C:/old-coverage');
  assert.equal(Object.keys(env).filter(key => key.toUpperCase() === 'TEMP').length, 1);
  assert.equal(env.ESBUILD_TEMP_DIR, processScratch.root);
  assert.equal(env.NODE_DISABLE_COMPILE_CACHE, '1');
  assert.throws(() => bootFixtureChildEnvironment(path.join(processScratch.root,'missing')), /must already exist/);
  const run = spawnSync(process.execPath, ['-e', `console.log(JSON.stringify({
    dir: require('node:os').tmpdir(),coverage:process.env.NODE_V8_COVERAGE??null,
    flags:process.env._CL_??null,link:process.env.LINK??null,keep:process.env.YMCC_TEST_KEEP}))`],
    {cwd:processScratch.root,env,encoding:'utf8',timeout:5000});
  assert.equal(run.status,0,run.error?.message??run.stderr);
  assert.deepEqual(JSON.parse(run.stdout),{dir:processScratch.root,coverage:null,flags:null,link:null,keep:'kept'});
  assert.deepEqual(fs.readdirSync(processScratch.root),[]);
} finally {processScratch.remove();}
assert.equal(fs.existsSync(processScratch.root),false);
console.log('10 child environment checks passed; no child artifacts');

const generated = createBootFileScratch();
const originalOutput = path.join(generated.root,'original');
const ordinaryOutput = path.join(generated.root,'boot-runtime.mjs');
const linkOutput = path.join(generated.root,'boot-browser.css');
const redirectOutput = path.join(generated.root,'index.html');
try {
  assert.equal(writeBootFixtureFile(generated.root,'boot-runtime.mjs','first'),ordinaryOutput);
  writeBootFixtureFile(generated.root,'boot-runtime.mjs','second');
  const open=fs.openSync, write=fs.writeFileSync;
  const tooLarge=/FIXTURE_STORAGE_FILE_BYTES/;
  try {
    fs.openSync=fs.writeFileSync=()=>assert.fail('Oversized artifact reached disk');
    assert.throws(()=>writeBootFixtureFile(generated.root,'boot-runtime.mjs',Buffer.alloc(16*1024*1024+1)),tooLarge);
    const text='\u754c'.repeat(6*1024*1024);
    assert.throws(()=>writeBootFixtureFile(generated.root,'boot-runtime.mjs',text),tooLarge);
    assert.throws(()=>reserveBootFixtureReport(generated.root,'oversize.json','Oversize',{text},[]),tooLarge);
  } finally { fs.openSync=open; fs.writeFileSync=write; }
  assert.deepEqual(fs.readdirSync(generated.root),['boot-runtime.mjs']);
  assert.equal(fs.readFileSync(ordinaryOutput,'utf8'),'second');
  fs.writeFileSync(originalOutput,'keep');
  fs.linkSync(originalOutput,linkOutput);
  assert.throws(()=>writeBootFixtureFile(generated.root,'boot-browser.css','bad'),/redirected or shared/);
  assert.equal(fs.readFileSync(originalOutput,'utf8'),'keep');
  fs.symlinkSync(generated.root,redirectOutput,'junction');
  assert.throws(()=>writeBootFixtureFile(generated.root,'index.html','bad'),/redirected or shared/);
  for(const name of ['../file','file:stream','NUL.txt','file.'])assert.throws(()=>writeBootFixtureFile(generated.root,name,'bad'),/ordinary single leaf/);
  const rename=fs.renameSync;
  fs.renameSync=()=>{throw Error('test publication failure');};
  try {assert.throws(()=>writeBootFixtureFile(generated.root,'boot-runtime.mjs','failed'),/test publication failure/);} finally {fs.renameSync=rename;}
  assert.equal(fs.readFileSync(ordinaryOutput,'utf8'),'second');
  assert(!fs.readdirSync(generated.root).some(name=>name.startsWith('.boot-write-')));
} finally {
  if(fs.lstatSync(linkOutput,{throwIfNoEntry:false})?.isFile())fs.unlinkSync(linkOutput);
  if(fs.lstatSync(redirectOutput,{throwIfNoEntry:false})?.isSymbolicLink())fs.unlinkSync(redirectOutput);
  generated.remove();
}
assert.equal(fs.existsSync(generated.root),false);
console.log('17 generated output checks passed; scratch removed');

const startupEvidence = createBootFileScratch();
const stage = path.join(startupEvidence.root,'kernel-session');
const priorResult = path.join(startupEvidence.root,'boot-mode-startup-native.json');
function invokeStartup() {
  return spawnSync(process.execPath,['tools/boot_mode_startup_selftest.mjs',startupEvidence.root],
    {cwd:repo,env:bootFixtureChildEnvironment(startupEvidence.root),encoding:'utf8',timeout:5000});
}
try {
  fs.symlinkSync(startupEvidence.root,stage,'junction');
  const redirected = invokeStartup();
  assert.equal(redirected.status,1,redirected.error?.message);
  assert.match(redirected.stderr,/Startup fixture requires fresh evidence/);
  assert.deepEqual(fs.readdirSync(startupEvidence.root),['kernel-session']);
  fs.unlinkSync(stage);
  fs.writeFileSync(priorResult,'old receipt');
  const existing = invokeStartup();
  assert.equal(existing.status,1,existing.error?.message);
  assert.match(existing.stderr,/Startup fixture requires fresh evidence/);
  assert.equal(fs.readFileSync(priorResult,'utf8'),'old receipt');
  assert.deepEqual(fs.readdirSync(startupEvidence.root),['boot-mode-startup-native.json']);
} finally {
  if (fs.lstatSync(stage,{throwIfNoEntry:false})?.isSymbolicLink()) fs.unlinkSync(stage);
  startupEvidence.remove();
}
assert.equal(fs.existsSync(startupEvidence.root),false);
console.log('8 native startup admission checks passed; compiler and registry not reached');


const runtimeEvidence = createBootFileScratch();
const receipt = 'boot-modes-runtime.json';
const bundle = 'boot-runtime.mjs';
const memoryCase = 'global mouse defaults to automatic YMCC and explicit scene overrides remain independent';
function invokeRuntime(out, ...args) {
  const result = spawnSync(process.execPath, ['tools/boot_modes_selftest.mjs', '--out-dir', out, '--case', memoryCase, ...args],
    {cwd:repo,env:bootFixtureChildEnvironment(runtimeEvidence.root),encoding:'utf8',timeout:10000});
  assert.ifError(result.error);
  return result;
}
function rejectRuntimeReuse(out) {
  const snapshot = () => Object.fromEntries(fs.readdirSync(out).sort().map(name => [name,fs.readFileSync(path.join(out,name))]));
  const before = snapshot();
  const result = invokeRuntime(out);
  assert.equal(result.status,1);
  assert.match(result.stderr,/Boot Modes runtime requires fresh evidence/);
  assert.deepEqual(snapshot(),before);
}
try {
  const prior = path.join(runtimeEvidence.root,'prior');
  fs.mkdirSync(prior);
  fs.writeFileSync(path.join(prior,receipt),'{"pass":false,"sentinel":"original failure"}\n');
  rejectRuntimeReuse(prior);
  const oldPartial = path.join(runtimeEvidence.root,'old-partial');
  fs.mkdirSync(oldPartial);
  fs.writeFileSync(path.join(oldPartial,bundle),'original partial bundle');
  rejectRuntimeReuse(oldPartial);
  const interrupted = path.join(runtimeEvidence.root,'interrupted');
  const failure = invokeRuntime(interrupted,'--controller-input',path.join(runtimeEvidence.root,'missing-input.json'));
  assert.equal(failure.status,1);
  assert.match(failure.stderr,/Missing actual editor receipt/);
  const incomplete = JSON.parse(fs.readFileSync(path.join(interrupted,receipt),'utf8'));
  assert.equal(incomplete.status,'INCOMPLETE');
  assert.equal(incomplete.pass,false);
  rejectRuntimeReuse(interrupted);
  const completed = path.join(runtimeEvidence.root,'completed');
  const success = invokeRuntime(completed);
  assert.equal(success.status,0,success.stderr||success.stdout);
  const result = JSON.parse(fs.readFileSync(path.join(completed,receipt),'utf8'));
  assert.equal(result.pass,true);
  assert.deepEqual(result.counts,{passed:1,failed:0});
  assert.deepEqual(fs.readdirSync(completed),[receipt]);
  rejectRuntimeReuse(completed);
  const retained=path.join(runtimeEvidence.root,'retained');
  const saved=invokeRuntime(retained,'--keep-bundles');
  assert.equal(saved.status,0,saved.stderr);
  assert.deepEqual(fs.readdirSync(retained).sort(),[receipt,bundle]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(retained,receipt),'utf8')),result);
  const failed=path.join(runtimeEvidence.root,'failed');
  const invalid=invokeRuntime(failed,'--case','unregistered storage control');
  assert.equal(invalid.status,1);
  assert.deepEqual(fs.readdirSync(failed).sort(),[receipt,bundle]);
  assert.equal(JSON.parse(fs.readFileSync(path.join(failed,receipt),'utf8')).pass,false);
  rejectRuntimeReuse(failed);
  const mixed=path.join(runtimeEvidence.root,'mixed');
  const other='queued disable then enable follows latest mode and does not overlap .earlystart writes';
  const mixedRun=invokeRuntime(mixed,'--case',other);
  assert.equal(mixedRun.status,0,mixedRun.stderr||mixedRun.stdout);
  assert.deepEqual(fs.readdirSync(mixed),[receipt]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(mixed,receipt),'utf8')).counts,{passed:2,failed:0});
  const compact = path.join(runtimeEvidence.root,'compact');
  const compactRun = invokeRuntime(compact,'--runtime-receipt-only');
  assert.equal(compactRun.status,0,compactRun.stderr||compactRun.stdout);
  const compactResult = JSON.parse(fs.readFileSync(path.join(compact,receipt),'utf8'));
  assert.deepEqual(compactResult,result);
  assert.deepEqual(fs.readdirSync(compact),[receipt]);
  rejectRuntimeReuse(compact);
  const rejected = path.join(runtimeEvidence.root,'rejected-compact');
  const unrelated = invokeRuntime(rejected,'--runtime-receipt-only','--case','not a compact case');
  assert.equal(unrelated.status,1);
  assert.match(unrelated.stderr,/receipt-only supports only/);
  assert.equal(fs.existsSync(rejected),false);
} finally {runtimeEvidence.remove();}
assert.equal(fs.existsSync(runtimeEvidence.root),false);
console.log('9 runtime evidence scenarios passed; all scratch removed');


const browserEvidence = createBootFileScratch();
try {
  for (const [entry,reportName,partial,label,args,expectedError] of [
    ['browser','boot-modes-browser.json','boot-browser.css','browser',[],/requires a local browser/],
    ['file_ui','boot-modes-file-ui.json','file-ui-progress.jsonl','file UI',['--owned-native-reuse'],/requires the owned native provider/],
  ]) {
    const invoke = out => {
      const result = spawnSync(process.execPath,['tools/boot_modes_'+entry+'_selftest.mjs','--out-dir',out,...args],
        {cwd:repo,env:{...bootFixtureChildEnvironment(browserEvidence.root),SELENIUM_REMOTE_URL:'blocked-for-fixture-test'},encoding:'utf8',timeout:20000});
      assert.ifError(result.error);
      assert.equal(result.status,1,result.stderr||result.stdout);
      return result;
    };
    const snapshot = dir => Object.fromEntries(fs.readdirSync(dir).sort().map(name=>[name,fs.readFileSync(path.join(dir,name))]));
    const rejectReuse = dir => {
      const before = snapshot(dir);
      assert(invoke(dir).stderr.includes('Boot Modes '+label+' requires fresh evidence'));
      assert.deepEqual(snapshot(dir),before);
    };
    for (const [kind,leaf] of [['prior',reportName],['partial',partial],['old-screenshot','orphan.PNG']]) {
      const out = path.join(browserEvidence.root,entry+'-'+kind);
      fs.mkdirSync(out);
      fs.writeFileSync(path.join(out,leaf),'original evidence\n');
      rejectReuse(out);
    }
    const fresh = path.join(browserEvidence.root,entry+'-fresh');
    invoke(fresh);
    const result = JSON.parse(fs.readFileSync(path.join(fresh,reportName),'utf8'));
    assert.equal(result.pass,false);
    assert.notEqual(result.status,'INCOMPLETE');
    assert.match(result.assertions[0].error,expectedError);
    assert(!fs.readdirSync(fresh).some(name=>name.startsWith('.boot-write-')));
    rejectReuse(fresh);
  }
} finally {browserEvidence.remove();}
assert.equal(fs.existsSync(browserEvidence.root),false);
console.log('8 browser/file UI evidence scenarios passed; no browser or native helper launched');


const screenshotScratch = createBootFileScratch();
const screenshotPath = path.join(screenshotScratch.root,'fixture.png');
const linkedFile = path.join(screenshotScratch.root,'shared.png');
const pngBytes = Buffer.from('png test port bytes');
let captures=0;
const page = {async screenshot(options){assert.deepEqual(options,{type:'png'});captures++;return pngBytes;}};
try {
  fs.writeFileSync(linkedFile,'original evidence');
  fs.linkSync(linkedFile,screenshotPath);
  await assert.rejects(captureBootFixturePng(page,screenshotScratch.root,'fixture.png'),/redirected or shared/);
  await assert.rejects(captureBootFixturePng(page,screenshotScratch.root,'../fixture.png'),/ordinary single leaf/);
  assert.equal(captures,0);
  fs.unlinkSync(screenshotPath);
  await assert.rejects(captureBootFixturePng({async screenshot(options){
    assert.deepEqual(options,{type:'png'});
    fs.linkSync(linkedFile,screenshotPath);
    return pngBytes;
  }},screenshotScratch.root,'fixture.png'),/redirected or shared/);
  assert.equal(fs.readFileSync(linkedFile,'utf8'),'original evidence');
  fs.unlinkSync(screenshotPath);
  assert.equal(await captureBootFixturePng(page,screenshotScratch.root,'fixture.png'),screenshotPath);
  assert.deepEqual(fs.readFileSync(screenshotPath),pngBytes);
  assert.equal(await captureBootFixturePng(page,screenshotScratch.root,'fixture.png'),screenshotPath);
  assert.equal(captures,2);
  assert.equal(await captureBootFixturePng({async screenshot(options){
    assert.deepEqual(options,{type:'png',animations:'disabled'});
    return pngBytes;
  }},screenshotScratch.root,'fixture.png',{animations:'disabled'}),screenshotPath);
  assert.deepEqual(fs.readdirSync(screenshotScratch.root).sort(),['fixture.png','shared.png']);
} finally {
  if(fs.lstatSync(screenshotPath,{throwIfNoEntry:false})?.nlink>1)fs.unlinkSync(screenshotPath);
  screenshotScratch.remove();
}
assert.equal(fs.existsSync(screenshotScratch.root),false);
console.log('6 screenshot publication scenarios passed; no browser launched');

const screen = createBootFileScratch();
const screenLink = path.join(screen.root,'redirect');
const screenReport = 'browser-verification.json';
const screenOutputEnv = 'YEMAN_SCREEN_TOUCHPADS_POLISH_VALIDATION';
const screenDefault = path.resolve(repo,'../../Build/Validation/ScreenTouchpads-Polish');
const snapshotLegacy = () => fs.existsSync(screenDefault) ? fs.readdirSync(screenDefault).sort().map(name=>{
  const info=fs.lstatSync(path.join(screenDefault,name));
  return [name,info.size,info.mtimeMs];
}) : null;
try {
  const env=bootFixtureChildEnvironment(screen.root);
  for (const key of Object.keys(env)) if ([screenOutputEnv,'SELENIUM_REMOTE_URL','YMCC_UI_BROWSER_MODULE_DIR','YMCC_UI_BROWSER_EXE'].includes(key.toUpperCase())) delete env[key];
  const invoke=(out,args,error,extra={SELENIUM_REMOTE_URL:'blocked-for-fixture-test'})=>{
    const childEnv={...env,...extra,...(out===null?{}:{[screenOutputEnv]:out})};
    const run=spawnSync(process.execPath,['tools/screen_touchpads_polish_browser_selftest.mjs',...args],
      {cwd:repo,env:childEnv,encoding:'utf8',timeout:20000});
    assert.ifError(run.error);
    assert.equal(run.status,1,run.stderr||run.stdout);
    assert.match(run.stderr,error);
    assert.doesNotMatch(run.stdout,/SCREEN_TOUCHPADS_BROWSER_RECEIPT /);
    return run;
  };
  const before=snapshotLegacy();
  invoke(null,[],/requires a local browser/);
  assert.deepEqual(snapshotLegacy(),before);
  const invalidScope=path.join(screen.root,'invalid-scope');
  invoke(invalidScope,['--unknown-screen-scope'],/Unknown screen touchpad case selection/);
  assert.equal(fs.existsSync(invalidScope),false);
  for(const [name,file] of [['prior',screenReport],['orphan','orphan.PNG']]){
    const dir=path.join(screen.root,name);
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir,file),'original evidence\n');
    invoke(dir,[],/requires fresh evidence/);
    assert.deepEqual(fs.readdirSync(dir),[file]);
    assert.equal(fs.readFileSync(path.join(dir,file),'utf8'),'original evidence\n');
  }
  const linkTarget=path.join(screen.root,'link-target');
  fs.mkdirSync(linkTarget);
  fs.symlinkSync(linkTarget,screenLink,'junction');
  invoke(screenLink,[],ordinary);
  assert.deepEqual(fs.readdirSync(linkTarget),[]);
  const fresh=path.join(screen.root,'fresh');
  invoke(fresh,[],/requires a local browser/);
  const incomplete=fs.readFileSync(path.join(fresh,screenReport),'utf8');
  assert.deepEqual(JSON.parse(incomplete),{suite:'screen-touchpads-browser',status:'INCOMPLETE',pass:false});
  invoke(fresh,[],/requires fresh evidence/);
  assert.deepEqual(fs.readdirSync(fresh),[screenReport]);
  assert.equal(fs.readFileSync(path.join(fresh,screenReport),'utf8'),incomplete);

  // Actual fixture entry and in-memory Vue/esbuild bundle; the only launch port is a local test double.
  const modules=path.join(screen.root,'node_modules');
  const playwright=path.join(modules,'playwright');
  fs.mkdirSync(playwright,{recursive:true});
  fs.writeFileSync(path.join(playwright,'index.js'),`
    exports.chromium={async launch(o){
      const a=require('node:assert/strict'),p=require('node:path');
      a.equal(o.executablePath,process.env.YMCC_UI_BROWSER_EXE);
      a.equal(o.channel,undefined);
      a.equal(p.dirname(o.downloadsPath),p.dirname(process.env.ESBUILD_TEMP_DIR));
      a.equal(o.downloadsPath,o.tracesDir);
      for(const k of ['TEMP','TMP','TMPDIR'])a.equal(o.env[k],o.downloadsPath);
      require('node:fs').writeFileSync(p.join(o.downloadsPath,'probe'),'test');
      throw Error('controlled screen launch failure at '+o.downloadsPath);
    }};`);
  const tempRoot=path.dirname(screen.root);
  const launchOut=path.join(screen.root,'launch-failure');
  const failed=invoke(launchOut,['--wake-readback-only'],/controlled screen launch failure/,{
    YMCC_UI_BROWSER_MODULE_DIR:modules,YMCC_UI_BROWSER_EXE:path.join(screen.root,'not-executed.exe')
  });
  const scratchLeaf=/^Error: controlled screen launch failure at (.+)$/m.exec(failed.stderr)?.[1].trim();
  assert(scratchLeaf);
  assert.equal(path.dirname(scratchLeaf),tempRoot);
  assert.match(path.basename(scratchLeaf),/^boot-browser-/);
  assert.equal(fs.existsSync(scratchLeaf),false);
  assert.deepEqual(fs.readdirSync(launchOut),[screenReport]);
  assert.equal(fs.readFileSync(path.join(launchOut,screenReport),'utf8'),incomplete);
} finally {
  if(fs.lstatSync(screenLink,{throwIfNoEntry:false})?.isSymbolicLink())fs.unlinkSync(screenLink);
  screen.remove();
}
assert.equal(fs.existsSync(screen.root),false);
console.log('8 screen touchpad browser entry scenarios passed; no browser launched and all scratch removed');

const mediaProbe=createBootFileScratch();
const mediaRedirect=path.join(mediaProbe.root,'redirected');
try{
  const modules=path.join(mediaProbe.root,'node_modules');
  fs.mkdirSync(path.join(modules,'playwright'),{recursive:true});
  fs.writeFileSync(path.join(modules,'playwright','index.js'),`
    exports.chromium={async launch(o){
      const a=require('node:assert/strict'),fs=require('node:fs'),p=require('node:path');
      a.equal(p.dirname(o.downloadsPath),p.dirname(process.env.ESBUILD_TEMP_DIR));
      a.equal(o.tracesDir,o.downloadsPath);
      fs.writeFileSync(p.join(o.downloadsPath,'probe'),'test');
      process.stderr.write('owned-media-browser:'+o.downloadsPath+'\\n');
      if(process.env.YMCC_MEDIA_FAKE_FAIL==='1')throw Error('controlled media launch failure');
      let closed=0;
      return {async newBrowserCDPSession(){return {async send(name){return name==='SystemInfo.getInfo'?{fake:true}:{processInfo:[]};}};},
        async newPage(){let checks=0;return {
          async goto(url){
            a.equal(new URL(url).hostname,'127.0.0.1');
            a.equal((await fetch(url)).status,200);
            const read=await fetch(new URL('/asset/real.mp4',url),{headers:{Range:'bytes=1-3'}});
            a.equal(read.status,206);a.equal(read.headers.get('content-range'),'bytes 1-3/6');a.equal(await read.text(),'bcd');
            const head=await fetch(new URL('/asset/real.mp4',url),{method:'HEAD'});
            a.equal(head.status,200);a.equal(head.headers.get('content-length'),'6');
            const miss=await fetch(new URL('/asset/not-fixture.mp4',url));a.equal(miss.status,404);await miss.arrayBuffer();checks++;
          },
          context(){return {async newCDPSession(){return {on(){},async send(){}};}};},
          async addScriptTag(args){a.deepEqual(Object.keys(args),['content']);a.match(args.content,/WallpaperPlayers/);checks++;},
          async evaluate(fn,args){if(args)a.equal(args.appId,123);},
          async waitForFunction(fn,params,opts){a.equal(params,undefined);a.equal(opts.timeout,20000);},
          async waitForTimeout(){},
          locator(){return {async evaluate(){return {frames:2,dropped:0};}};},
          async close(){a.equal(checks,2);closed++;}
        };},async close(){a.equal(closed,2);}
      };
    }};`);
  const env=bootFixtureChildEnvironment(mediaProbe.root);
  for(const key of Object.keys(env))if(['SELENIUM_REMOTE_URL','YMCC_UI_BROWSER_MODULE_DIR','YMCC_UI_BROWSER_EXE','YMCC_MEDIA_FAKE_FAIL'].includes(key.toUpperCase()))delete env[key];
  const invoke=(args,extra={})=>{
    const child=spawnSync(process.execPath,['tools/shared_game_media_playback_power_browser_probe.mjs',...args],{
      cwd:repo,env:{...env,YMCC_UI_BROWSER_MODULE_DIR:modules,...extra},encoding:'utf8',timeout:20000});
    assert.ifError(child.error);
    return child;
  };
  function failed(child,expected){assert.equal(child.status,1,child.stderr||child.stdout);assert.match(child.stderr,expected);assert.equal(child.stdout,'');}
  failed(invoke([]),/explicit --media-root/);
  failed(invoke(['--media-root','D:/ymcc-probe-must-not-be-read']),/must be inside/);
  const inputDir=path.join(mediaProbe.root,'input');
  fs.mkdirSync(path.join(inputDir,'config'),{recursive:true});
  fs.mkdirSync(path.join(inputDir,'artwork','video'),{recursive:true});
  fs.symlinkSync(inputDir,mediaRedirect,'junction');
  failed(invoke(['--media-root',mediaRedirect]),ordinary);
  const input=path.join(inputDir,'artwork','video','asset.mp4'),manifest=path.join(inputDir,'config','game-media.json');
  const setAsset=id=>fs.writeFileSync(manifest,JSON.stringify({entries:{'steam-123':{assets:{dynamic:{id,extension:'mp4'}}}}}));
  fs.writeFileSync(input,'abcdef');
  const args=['--media-root',inputDir,'--app-id','123','--quick'];
  setAsset('../asset');
  failed(invoke(args),/ordinary MP4 fixture asset/);
  setAsset('asset');
  failed(invoke(args,{SELENIUM_REMOTE_URL:'blocked-for-fixture-test'}),/requires a local browser/);
  const ownedScratchIsGone=child=>{
    const leaf=/^owned-media-browser:(.+)$/m.exec(child.stderr)?.[1].trim();
    assert(leaf);
    assert.equal(path.dirname(leaf),path.dirname(mediaProbe.root));
    assert.match(path.basename(leaf),/^boot-browser-/);
    assert.equal(fs.existsSync(leaf),false);
  };
  const launchFailure=invoke(args,{YMCC_MEDIA_FAKE_FAIL:'1'});
  failed(launchFailure,/controlled media launch failure/);
  ownedScratchIsGone(launchFailure);
  const complete=invoke(args);
  assert.equal(complete.status,0,complete.stderr||complete.stdout);
  ownedScratchIsGone(complete);
  const result=JSON.parse(complete.stdout);
  assert.equal(result.ok,true);
  assert.deepEqual(result.source,{bytes:6,appId:123});
  assert.deepEqual(result.rows.map(row=>row.viewport),[[1920,1080],[3840,2160]]);
  assert.deepEqual(fs.readdirSync(mediaProbe.root).sort(),['input','node_modules','redirected']);
  assert.equal(fs.readFileSync(input,'utf8'),'abcdef');
}finally{
  if(fs.lstatSync(mediaRedirect,{throwIfNoEntry:false})?.isSymbolicLink())fs.unlinkSync(mediaRedirect);
  mediaProbe.remove();
}
assert.equal(fs.existsSync(mediaProbe.root),false);
console.log('7 wallpaper probe scenarios passed; actual loopback HTTP, browser port doubled, no retained output');
}
