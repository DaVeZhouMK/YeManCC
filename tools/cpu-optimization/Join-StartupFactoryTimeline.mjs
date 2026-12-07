import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const requestFamily = api => api==='environment-default' || api.startsWith('CreateCoreWebView2EnvironmentWithOptions-') ? 'environment' :
  api==='composition-controller' || /^CreateCoreWebView2(?:CompositionController|Controller(?:WithOptions)?)$/.test(api) ? 'controller' :
  api.startsWith('Navigate-') ? 'navigation' : api;

function peakRequests(requests, start, end) {
  const groups = Object.values(Object.groupBy(requests,r=>JSON.stringify([r.role,r.generation,requestFamily(r.api)])));
  return groups.filter(g=>g.some(r=>Object.values(r.stages).some(m=>m.qpc<end))).map(g=>{
    const first = g[0];
    const accepted = g.filter(r=>r.accepted===true && r.stages['sdk-return'].qpc<end);
    const observedBeforeEnd = g.filter(r=>r.stages['sdk-entry']?.qpc<end);
    const entriesWithoutReturn = observedBeforeEnd.filter(r=>!(r.stages['sdk-return']?.qpc<end));
    const acceptToCallback = accepted.filter(r=>{
      const cb = r.stages['callback-entry'];
      return cb && r.stages['sdk-return'].qpc<=start && end<=cb.qpc;
    });
    const submittedWhileEarlierAcceptedAwaitedCallback = [];
    for (const later of accepted) for (const earlier of accepted) {
      const submitted = later.stages['sdk-entry'].qpc;
      const cb = earlier.stages['callback-entry'];
      if (earlier !== later && cb && earlier.stages['sdk-return'].qpc<submitted && submitted<cb.qpc) {
        submittedWhileEarlierAcceptedAwaitedCallback.push({earlier:earlier.id,later:later.id});
      }
    }
    const linkedAfterObservedFailure = [];
    for (const later of observedBeforeEnd) {
      const earlier = g.find(r=>r.id===later.parent);
      if (!earlier) continue;
      for (const stage of ['sdk-return','callback-entry','attach-return']) {
        const failure = earlier.stages[stage];
        if (failure?.hr<0 && failure.qpc<=later.stages['sdk-entry'].qpc) {
          linkedAfterObservedFailure.push({earlier:earlier.id,later:later.id,stage});
        }
      }
    }
    return {role:first.role,generation:first.generation,family:requestFamily(first.api),
      acceptedBeforePeakEnd:accepted.map(r=>r.id),
      rejectedBeforePeakEnd:g.filter(r=>r.accepted===false && r.stages['sdk-return'].qpc<end).map(r=>r.id),
      enteredWithoutReturnBeforePeakEnd:entriesWithoutReturn.map(r=>r.id),
      peakInsideAcceptedToCallback:acceptToCallback.map(r=>r.id),
      submittedWhileEarlierAcceptedAwaitedCallback,linkedAfterObservedFailure};
  });
}

function factoryOverlap(intervals, start, end) {
  const active=intervals.filter(x=>x.from<end && start<x.to);
  const overlaps=[];
  for(let i=0;i<active.length;i++) for(let j=i+1;j<active.length;j++) {
    const [a,b]=[active[i],active[j]];
    if(a.id===b.id) continue;
    const from=Math.max(start,a.from,b.from), to=Math.min(end,a.to,b.to);
    if(from>=to) continue;
    overlaps.push({first:a.id,firstStage:a.stage,second:b.id,secondStage:b.stage,from,to,ticks:to-from,
      sameRoleGenerationFamily:a.role===b.role && a.generation===b.generation && requestFamily(a.api)===requestFamily(b.api)});
  }
  return overlaps;
}

export function joinStartupFactory(replay, factory, launch, roleReplay, stackReplay) {
  assert.equal(factory.status,'DECODED_PENDING_TREE_JOIN');
  assert.match(factory.sha,/^[0-9A-F]{64}$/);
  assert.equal(factory.sha,replay.etlSha?.toUpperCase());
  assert.equal(factory.eventsLost,0);
  assert.equal(replay.EventsLost,0);
  assert.equal(factory.pid,launch.pid);
  assert.equal(factory.birth,launch.birth);
  assert.equal(replay.freq,launch.frequency);
  const {lo,hi,freq}=replay;
  assert.ok([lo,hi,freq,launch.rootStartMin,launch.rootStartMax].every(Number.isSafeInteger));
  assert.ok(freq>0 && lo===launch.rootStartMin && hi===launch.hi && hi-lo===5*freq);
  const roots=replay.processes.filter(p=>p.Pid===factory.pid && p.start>=lo && p.start<=launch.rootStartMax);
  assert.equal(roots.length,1);
  const root=roots[0];
  assert.match(root.key,/^[0-9a-f]+$/i);
  assert.notEqual(root.key,'0');
  const marks=factory.marks.filter(x=>x.qpc>=lo && x.qpc<hi);
  assert.ok(marks.length>0);
  for(const m of marks) assert.ok([m.qpc,m.eventQpc].every(Number.isSafeInteger) && root.start<=m.qpc && m.qpc<=m.eventQpc && m.eventQpc<root.end);
  const requests=Object.entries(Object.groupBy(marks,m=>m.id)).map(([id,group])=>{
    const stages=Object.fromEntries(group.map(m=>[m.stage,m]));
    const first=group[0];
    const entry=stages['sdk-entry'];
    const returned=stages['sdk-return'];
    const callback=stages['callback-entry'];
    const attach=stages['attach-entry'];
    const attached=stages['attach-return'];
    for(const mark of [returned,callback,attach,attached]) if(entry && mark) assert.ok(mark.qpc>=entry.qpc);
    if(callback && attach) assert.ok(attach.qpc>=callback.qpc);
    if(attach && attached) assert.ok(attached.qpc>=attach.qpc);
    return { id:Number(id),parent:first.parent,role:first.role,api:first.api,generation:first.generation,
      accepted:entry&&returned ? returned.hr>=0 : null, callbackObserved:!!callback, stages };
  });
  const groups=Object.values(Object.groupBy(requests,r=>JSON.stringify([r.role,r.generation,r.api]))).map(g=>({
    role:g[0].role,generation:g[0].generation,api:g[0].api,accepted:g.filter(r=>r.accepted===true).map(r=>r.id),
    unresolved:g.filter(r=>r.accepted===null).map(r=>r.id),
  }));
  const sdkIntervals=requests.flatMap(r=>{
    const entry=r.stages['sdk-entry'], returned=r.stages['sdk-return'], callback=r.stages['callback-entry'];
    const buckets=[];
    if(entry&&returned&&entry.qpc<returned.qpc) buckets.push({stage:'sdk-call',from:entry.qpc,to:returned.qpc});
    if(r.accepted===true&&callback&&returned.qpc<callback.qpc) buckets.push({stage:'accepted-awaiting-callback',from:returned.qpc,to:callback.qpc});
    return buckets.map(b=>({id:r.id,role:r.role,generation:r.generation,api:r.api,...b}));
  });
  const scope=replay.scopes.filter(s=>s.label==='dynamic-tree');
  assert.equal(scope.length,1);
  function annotate({widthMs,start,end,cpuTicks}) {
    assert.ok([start,end,cpuTicks].every(Number.isSafeInteger) && cpuTicks>=0 && start>=lo && end<=hi && end-start===Math.floor(widthMs*freq/1000));
    const nearest = m => 1000*(m.qpc-end)/freq;
    return {widthMs,start,end,cpuTicks,cpuMs:1000*cpuTicks/freq,requestFamilies:peakRequests(requests,start,end),
      observedFactoryOverlaps:factoryOverlap(sdkIntervals,start,end),
      mainFactoryStages:marks.filter(m=>m.role==='main').map(m=>({id:m.id,api:m.api,stage:m.stage,offsetFromPeakEndMs:nearest(m)}))};
  }
  const widths=[10,25,100];
  const globalRows=widths.map(widthMs=>{
    const match=scope[0].windows.filter(w=>w.widthMs===widthMs);
    assert.equal(match.length,1);
    return match[0];
  });
  const windows=globalRows.map(annotate);
  if(replay.webViewPeakRoles!==undefined) {
    const rows=replay.webViewPeakRoles;
    assert.ok(Array.isArray(rows) && rows.length===windows.length,'Expected one WebView role summary per global peak');
    for(const [i,row] of rows.entries()) {
      const peak=windows[i];
      for(const key of ['widthMs','start','end','cpuTicks']) assert.equal(row[key],peak[key],'WebView role window mismatch');
      const webTicks=globalRows[i].parts.filter(p=>p.Name.toLowerCase()==='msedgewebview2.exe').reduce((sum,p)=>sum+p.ticks,0);
      assert.ok(Number.isSafeInteger(row.webViewTicks) && row.webViewTicks===webTicks && webTicks<=peak.cpuTicks,
        'WebView tick total does not match the global peak parts');
      const identities=new Set();
      assert.ok(Array.isArray(row.roles));
      for(const r of row.roles) {
        assert.ok(['direct-browser','renderer','gpu','utility','crashpad','unknown'].includes(r.role));
        assert.ok(r.utilitySubtype===null || (r.role==='utility' && typeof r.utilitySubtype==='string' && r.utilitySubtype.length>0));
        assert.ok(Number.isSafeInteger(r.ticks) && r.ticks>0);
        const key=JSON.stringify([r.role,r.utilitySubtype]);
        assert.ok(!identities.has(key),'Duplicate WebView role bucket');
        identities.add(key);
      }
      assert.equal(row.roles.reduce((sum,r)=>sum+r.ticks,0),webTicks,'WebView role ticks do not reconcile');
      peak.webView={ticks:webTicks,roles:row.roles};
    }
  }
  let rendererBirthPeaks;
  if(replay.rendererBirthPeaks) {
    const {pid,birthQpc,processKey,browser}=replay.rendererBirthPeaks;
    const identity=(pid,birth,key)=>JSON.stringify([pid,birth,key]);
    const processes=new Map(replay.processes.map(p=>[identity(p.Pid,p.start,p.key),p]));
    assert.equal(processes.size,replay.processes.length);
    const renderer=processes.get(identity(pid,birthQpc,processKey));
    const mainBrowser=processes.get(identity(browser.pid,browser.birthQpc,browser.processKey));
    assert.ok(Number.isSafeInteger(birthQpc)&&lo<birthQpc&&birthQpc<hi);
    assert.ok(renderer?.Name.toLowerCase()==='msedgewebview2.exe'&&mainBrowser?.Name.toLowerCase()==='msedgewebview2.exe');
    assert.ok(renderer.Parent===mainBrowser.Pid&&mainBrowser.Parent===root.Pid&&
      root.start<=mainBrowser.start&&mainBrowser.start<birthQpc&&birthQpc<mainBrowser.end);
    function checkedParts(row) {
      assert.ok(Array.isArray(row.parts));
      const seen=new Set();
      let sum=0;
      for(const {Pid,birthQpc,key,Name,ticks} of row.parts) {
        const id=identity(Pid,birthQpc,key);
        const process=processes.get(id);
        assert.ok(!seen.has(id)&&process?.Name===Name&&process.start<row.end);
        assert.ok(Number.isSafeInteger(ticks)&&ticks>0);
        seen.add(id);
        sum+=ticks;
      }
      assert.equal(sum,row.cpuTicks);
      return row.parts;
    }
    const sections=['before','crossing','after'];
    rendererBirthPeaks={pid,birthQpc,processKey,browser};
    for(const section of sections) {
      const rows=replay.rendererBirthPeaks[section];
      assert.equal(rows.length,widths.length);
      rendererBirthPeaks[section]=widths.map((widthMs,i)=>{
        const width=Math.floor(widthMs*freq/1000);
        const [from,to]=section==='before'?[lo,birthQpc]:section==='after'?[birthQpc,hi]:
          [Math.max(lo,birthQpc-width+1),Math.min(hi,birthQpc+width-1)];
        const row=rows[i];
        if(to-from<width) { assert.equal(row,null); return null; }
        assert.ok(row&&row.widthMs===widthMs&&row.from===from&&row.to===to&&from<=row.start&&row.end<=to&&
          row.cpuTicks<=windows[i].cpuTicks);
        const annotated=annotate(row);
        const parts=checkedParts(row);
        if(from<=windows[i].start&&windows[i].end<=to) {
          assert.deepEqual([row.start,row.cpuTicks],[windows[i].start,windows[i].cpuTicks]);
          const byIdentity=rows=>Object.fromEntries(rows.map(p=>[identity(p.Pid,p.birthQpc,p.key),p.ticks]));
          assert.deepEqual(byIdentity(parts),byIdentity(checkedParts(globalRows[i])));
        }
        return {...annotated,parts};
      });
    }
  }
  let rendererBirthCrossing;
  if(roleReplay) {
    for(const field of ['etlSha','inputSha','lo','hi','freq','EventsLost']) assert.equal(roleReplay[field],replay[field],field);
    assert.deepEqual(roleReplay.processes,replay.processes);
    assert.deepEqual(roleReplay.scopes,replay.scopes);
    const crossing=roleReplay.rendererBirthCrossing;
    const split=roleReplay.firstRendererBirthSplit;
    assert.ok(crossing&&split&&Number.isSafeInteger(split.birthQpc));
    assert.equal(crossing.birthQpc,split.birthQpc);
    const first=roleReplay.unphasedStartupRoles.processes.filter(p=>p.role==='renderer')
      .sort((a,b)=>a.birthQpc-b.birthQpc||a.Pid-b.Pid)[0];
    assert.ok(first&&first.Pid===split.Pid&&first.key===split.key&&first.birthQpc===split.birthQpc);
    assert.ok(replay.processes.some(p=>p.Pid===first.Pid&&p.key===first.key&&p.start===first.birthQpc));
    assert.deepEqual(crossing.windows.map(w=>w.widthMs),widths);
    const birth=split.birthQpc;
    rendererBirthCrossing={birthQpc:birth, pid:first.Pid, processKey:first.key,
      windows:crossing.windows.map((w,i)=>{
        const width=Math.floor(w.widthMs*freq/1000);
        assert.ok(w.start<birth&&birth<w.end&&w.cpuTicks<=windows[i].cpuTicks);
        assert.equal(w.from,Math.max(lo,birth-width+1));
        assert.equal(w.to,Math.min(hi,birth+width-1));
        assert.ok(w.from<=w.start&&w.end<=w.to);
        if(windows[i].start<birth&&birth<windows[i].end) {
          assert.equal(w.start,windows[i].start);
          assert.equal(w.cpuTicks,windows[i].cpuTicks);
        }
        return {...annotate(w),beforeBirthMs:1000*(birth-w.start)/freq,afterBirthMs:1000*(w.end-birth)/freq};
      })};
  }
  let scheduledFactoryTiming;
  if(replay.factoryScheduleCells) {
    assert.ok(rendererBirthPeaks);
    const phases=['global','before','crossing','after'];
    assert.deepEqual(Object.keys(replay.factoryScheduleCells).sort(),[...phases].sort());
    const identity=p=>JSON.stringify([p.Pid,p.birthQpc,p.key]);
    const cutsInWindow=(start,end)=>[start,...new Set(marks.map(m=>m.qpc).filter(q=>start<q&&q<end).sort((a,b)=>a-b)),end];
    scheduledFactoryTiming=Object.fromEntries(phases.map(phase=>{
      const windows=phase==='global'?globalRows:replay.rendererBirthPeaks[phase];
      const cells=replay.factoryScheduleCells[phase];
      assert.equal(cells.length,windows.length);
      return [phase,windows.map((w,i)=>{
        const c=cells[i];
        if(!w) { assert.equal(c,null); return null; }
        assert.deepEqual([c.widthMs,c.start,c.end],[w.widthMs,w.start,w.end]);
        assert.deepEqual(c.cuts,cutsInWindow(w.start,w.end));
        const parts=new Map(w.parts.map(p=>[identity(p),p]));
        assert.equal(c.processes.length,parts.size);
        const intervals=sdkIntervals.filter(b=>b.from<w.end&&w.start<b.to);
        const intervalCpu=intervals.map(b=>({...b,ticks:0}));
        const coverage=c.cuts.slice(1).map((end,j)=>intervals.flatMap((b,k)=>b.from<=c.cuts[j]&&end<=b.to?[k]:[]));
        const processes=c.processes.map(p=>{
          const id=identity(p), part=parts.get(id);
          assert.ok(part,'unexpected or duplicate factory schedule process');
          parts.delete(id);
          assert.equal(p.ticks.length,coverage.length);
          assert.ok(p.ticks.every(t=>Number.isSafeInteger(t)&&t>=0));
          assert.equal(p.ticks.reduce((a,b)=>a+b,0),part.ticks);
          let sdkUnionTicks=0;
          const byInterval={};
          p.ticks.forEach((t,j)=>{
            if(!t || !coverage[j].length) return;
            sdkUnionTicks+=t;
            for(const k of coverage[j]) {
              const {id,stage}=intervals[k], label=`${id}:${stage}`;
              byInterval[label]=(byInterval[label]??0)+t;
              intervalCpu[k].ticks+=t;
            }
          });
          return {...part,sdkUnionTicks,outsideSdkTicks:part.ticks-sdkUnionTicks,byInterval};
        });
        assert.equal(parts.size,0);
        assert.equal(processes.reduce((n,p)=>n+p.ticks,0),w.cpuTicks);
        const sdkUnionTicks=processes.reduce((n,p)=>n+p.sdkUnionTicks,0);
        return {widthMs:w.widthMs,start:w.start,end:w.end,cpuTicks:w.cpuTicks,
          sdkUnionTicks,outsideSdkTicks:w.cpuTicks-sdkUnionTicks,intervals:intervalCpu,processes};
      })];
    }));
  }
  let browserStackTiming, treeStackTiming;
  if(stackReplay) {
    const {phase,signals:s}=stackReplay;
    assert.ok(rendererBirthPeaks&&['global','before','crossing','after'].includes(phase));
    assert.equal(s.schema,'ymcc-peak-signals-v1');
    assert.deepEqual([s.etlSha,s.lo,s.hi,s.frequency,s.switches,s.eventsLost],
      [replay.etlSha,lo,hi,freq,replay.switches,0]);
    assert.deepEqual(s.windows.map(w=>w.widthMs),widths);
    const browser=rendererBirthPeaks.browser;
    const browserSample=x=>x.pid===browser.pid&&x.processBirthQpc===browser.birthQpc&&x.processKey===browser.processKey;
    const selected=phase==='global'?globalRows:replay.rendererBirthPeaks[phase];
    const seen=new Set();
    for(const x of s.exactStackFrames) {
      const key=JSON.stringify([x.at,x.pid,x.processBirthQpc,x.processKey,x.tid,x.threadBirthQpc]);
      assert.ok(Number.isSafeInteger(x.at)&&Number.isSafeInteger(x.threadBirthQpc)&&x.threadBirthQpc<=x.at&&
        !seen.has(key)&&Array.isArray(x.frames)&&x.frames.length>0);
      assert.deepEqual(x.peakWidthsMs,selected.filter(w=>w&&w.start<=x.at&&x.at<w.end).map(w=>w.widthMs));
      assert.ok(x.peakWidthsMs.length>0);
      seen.add(key);
    }
    browserStackTiming={phase,browser,limitation:'exact sample counts only; time overlap is not exclusive CPU or causal attribution',
      windows:selected.map((row,i)=>{
        assert.ok(row&&Array.isArray(row.threadParts));
        assert.deepEqual([s.windows[i].peak.from,s.windows[i].peak.to,s.windows[i].cpuTicks],[row.start,row.end,row.cpuTicks]);
        const samples=s.exactStackFrames.filter(x=>browserSample(x)&&x.peakWidthsMs.includes(row.widthMs));
        const threadKey=(tid,birth)=>JSON.stringify([tid,birth]);
        const threads=new Set(row.threadParts.filter(t=>browserSample({pid:t.Pid,processBirthQpc:t.processBirthQpc,processKey:t.key})&&t.threadBirthQpc!==null)
          .map(t=>threadKey(t.Tid,t.threadBirthQpc)));
        const matched=samples.filter(x=>threads.has(threadKey(x.tid,x.threadBirthQpc)));
        const intervals=sdkIntervals.filter(b=>b.from<row.end&&row.start<b.to);
        return {widthMs:row.widthMs,start:row.start,end:row.end,exactBrowserSamples:samples.length,
          matchedPeakThreadSamples:matched.length,samplesWithoutMatchingPeakThread:samples.length-matched.length,
          distinctMatchedThreads:new Set(matched.map(x=>threadKey(x.tid,x.threadBirthQpc))).size,
          samplesOutsideObservedSdkIntervals:matched.filter(x=>!intervals.some(b=>b.from<=x.at&&x.at<b.to)).length,
          intervals:intervals.map(b=>({...b,matchedSamples:matched.filter(x=>b.from<=x.at&&x.at<b.to).length}))};
      })};
    const processIdentity=(pid,birth,key)=>JSON.stringify([pid,birth,key]);
    const threadIdentity=(identity,tid,birth)=>JSON.stringify([identity,tid,birth]);
    const processNames=new Map(replay.processes.map(p=>[processIdentity(p.Pid,p.start,p.key),p.Name]));
    treeStackTiming={phase,limitation:browserStackTiming.limitation,windows:selected.map(row=>{
      const byProcess=new Map(row.parts.map(p=>{
        const identity=processIdentity(p.Pid,p.birthQpc,p.key);
        assert.equal(processNames.get(identity),p.Name);
        return [identity,{pid:p.Pid,processBirthQpc:p.birthQpc,processKey:p.key,image:p.Name,scheduledCpuTicks:p.ticks,
          exactSamples:0,matchedPeakThreadSamples:0,matchedSamplesOutsideSdkIntervals:0,intervalSampleCounts:{}}];
      }));
      assert.equal(byProcess.size,row.parts.length);
      const threads=new Set(row.threadParts.filter(t=>t.threadBirthQpc!==null).map(t=>{
        const identity=processIdentity(t.Pid,t.processBirthQpc,t.key);
        assert.ok(byProcess.has(identity));
        return threadIdentity(identity,t.Tid,t.threadBirthQpc);
      }));
      const intervals=sdkIntervals.filter(b=>b.from<row.end&&row.start<b.to);
      const samples=s.exactStackFrames.filter(x=>x.peakWidthsMs.includes(row.widthMs));
      let samplesWithoutScheduledProcess=0;
      for(const x of samples) {
        const identity=processIdentity(x.pid,x.processBirthQpc,x.processKey);
        assert.ok(processNames.has(identity),'sample process generation is not in the replay tree');
        const part=byProcess.get(identity);
        if(!part) { samplesWithoutScheduledProcess++; continue; }
        part.exactSamples++;
        if(!threads.has(threadIdentity(identity,x.tid,x.threadBirthQpc))) continue;
        part.matchedPeakThreadSamples++;
        let covered=false;
        for(const b of intervals) if(b.from<=x.at&&x.at<b.to) {
          covered=true;
          const id=`${b.id}:${b.stage}`;
          part.intervalSampleCounts[id]=(part.intervalSampleCounts[id]??0)+1;
        }
        if(!covered) part.matchedSamplesOutsideSdkIntervals++;
      }
      const processes=[...byProcess.values()];
      assert.equal(processes.reduce((n,p)=>n+p.exactSamples,0)+samplesWithoutScheduledProcess,samples.length);
      return {widthMs:row.widthMs,start:row.start,end:row.end,cpuTicks:row.cpuTicks,exactSamples:samples.length,
        samplesWithoutScheduledProcess,processes};
    })};
  }
  return {status:'JOINED_DIAGNOSTIC_ONLY',etlSha:factory.sha,pid:factory.pid,kernelBirthQpc:root.start,processKey:root.key,
    frequency:freq,scope:'instrumented SDK sites only; request families are timing evidence, not duplicate or CPU causation proof',
    requests,groups,windows,outsideWindowMarkers:factory.marks.length-marks.length,productImprovementProven:false,
    ...(rendererBirthCrossing&&{rendererBirthCrossing}),...(rendererBirthPeaks&&{rendererBirthPeaks}),...(browserStackTiming&&{browserStackTiming,treeStackTiming}),
    ...(scheduledFactoryTiming&&{scheduledFactoryTiming})};
}

function readInputs(args) {
  if (args.length===1 && args[0]==='--stdin') {
    const {replay,factory,launch,stacks}=JSON.parse(readFileSync(0,'utf8'));
    return [replay,factory,launch,undefined,stacks];
  }
  const stackIndex=args.indexOf('--stacks');
  let stackPath;
  if(stackIndex!==-1) {
    assert.equal(stackIndex,args.length-2,'--stacks requires one final stack report path');
    [,stackPath]=args.splice(stackIndex,2);
  }
  assert.ok(args.length===3||args.length===4,'replay.json factory-decode.json launch.json [role-replay.json] [--stacks stack-report.json]');
  const read=p=>JSON.parse(readFileSync(p,'utf8').replace(/^\uFEFF/,''));
  const [replay,factory,launch,role]=args.map(read);
  return [replay,factory,launch,role,stackPath&&read(stackPath)];
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(joinStartupFactory(...readInputs(process.argv.slice(2))),null,2));
}
