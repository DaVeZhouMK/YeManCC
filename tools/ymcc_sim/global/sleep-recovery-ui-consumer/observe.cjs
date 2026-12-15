'use strict';
// Add passive evidence to the existing controller; do not rewrite the fixture or its program.
require('../fan-monitor-browser-consumer/observe.cjs');
const path=require('node:path'),Module=require('node:module'),crypto=require('node:crypto'),http=require('node:http');
const {config,root,native,observation,writeObservation,protectEvidenceWrites}=require('../fan-monitor-browser-consumer/io.cjs');
if(config.scratchRoot)protectEvidenceWrites(path.join(config.scratchRoot,'output'),['result.json','sleep-auto-switch-360.png','sleep-auto-switch-cropped.png']);
const trace={serverClosed:0,pageErrors:[],snapshotErrors:[],snapshots:[],served:[]};
const MAX_SERVED_RESPONSES=64,MAX_SERVED_BYTES=16*1024*1024;
const servedBodies=new Map();
let servedIndex=0,capturedBytes=0,evidenceFailed=false;
function reportEvidenceFailure(error){evidenceFailed=true;console.error('Sleep UI observation not written:',error.message);}
const digest=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const createServer=http.createServer;
http.createServer=function(listener){
 const server=createServer.call(this,function(request,response){
  const chunks=[],end=response.end,write=response.write;
  const capture=(chunk,encoding)=>{
   if(evidenceFailed||chunk===undefined||chunk===null||typeof chunk==='function')return;
   const enc=typeof encoding==='string'?encoding:undefined;
   const length=typeof chunk==='string'?Buffer.byteLength(chunk,enc):chunk.byteLength;
   if(servedIndex>=MAX_SERVED_RESPONSES||capturedBytes+length>MAX_SERVED_BYTES){
    chunks.length=0;
    reportEvidenceFailure(Error('SLEEP_UI_SERVED_EVIDENCE_LIMIT'));
    return;
   }
   capturedBytes+=length;
   chunks.push(Buffer.from(chunk,enc));
  };
  response.write=function(chunk,encoding,...rest){capture(chunk,encoding);return write.call(this,chunk,encoding,...rest);};
  response.end=function(chunk,encoding,...rest){
   capture(chunk,encoding);
   if(!evidenceFailed&&servedIndex>=MAX_SERVED_RESPONSES)reportEvidenceFailure(Error('SLEEP_UI_SERVED_EVIDENCE_LIMIT'));
   if(evidenceFailed){chunks.length=0;return end.call(this,chunk,encoding,...rest);}
   const bytes=Buffer.concat(chunks),index=servedIndex++,extension=request.url==='/fixture.js'?'.js':'.html';
   chunks.length=0;
   try{
    const sha256=digest(bytes),key=extension+':'+sha256;
    let file=servedBodies.get(key);
    if(file){
     if(!native.read(file).equals(bytes))throw Error('SLEEP_UI_SERVED_BODY_CHANGED: '+file);
    }else{
     const program=path.join(root,'executed-program.js');
     if(config.reuseCompiledBody===true&&extension==='.js'&&observation.builds.length===1&&native.read(program).equals(bytes))file=program;
     else{const name='served-'+index+extension;writeObservation(name,bytes);file=path.join(root,name);}
     servedBodies.set(key,file);
    }
    const row={url:request.url,file,sha256,bytes:bytes.length,finished:false};trace.served.push(row);response.once('finish',()=>{row.finished=true;});
   }catch(error){reportEvidenceFailure(error);}
   return end.call(this,chunk,encoding,...rest);
  };
  return listener(request,response);
 });
 server.once('close',()=>{trace.serverClosed++;});return server;
};
require('node:module').syncBuiltinESMExports();
const load=Module._load,wrapped=new WeakMap();
Module._load=function(name,parent,isMain){
 const actual=load.apply(this,arguments);if(name!=='playwright')return actual;if(wrapped.has(actual))return wrapped.get(actual);
 const launch=actual.chromium.launch.bind(actual.chromium);
 const chromium=new Proxy(actual.chromium,{get(target,key){if(key!=='launch')return Reflect.get(target,key);return async options=>{
  const browser=await launch(options),newPage=browser.newPage.bind(browser),close=browser.close.bind(browser),pages=[];
  async function snapshot(page,reason){
   if(page.isClosed())return;
   try{const memory=await page.evaluate(()=>{const f=window.__fixture;return f?{calls:structuredClone(f.calls),opened:structuredClone(f.opened),sessionStorageKeys:Object.keys(sessionStorage),localStorageKeys:Object.keys(localStorage)}:null;});if(!memory)throw Error('FIXTURE_MEMORY_MISSING');trace.snapshots.push({page:pages.indexOf(page),reason,...memory});}
   catch(error){trace.snapshotErrors.push({page:pages.indexOf(page),reason,message:error.message});}
  }
  browser.newPage=async options=>{
   const page=await newPage(options);pages.push(page);page.on('pageerror',error=>trace.pageErrors.push({page:pages.indexOf(page),message:String(error)}));
   const reload=page.reload.bind(page),pageClose=page.close.bind(page);
   page.reload=async(...args)=>{await snapshot(page,'before-original-reload');return reload(...args);};
   page.close=async(...args)=>{await snapshot(page,'before-original-page-close');return pageClose(...args);};
   return page;
  };
  browser.close=async(...args)=>{for(const page of pages)await snapshot(page,'before-original-browser-close');return close(...args);};
  return browser;
 };}});
 const api={...actual,chromium};wrapped.set(actual,api);return api;
};
process.prependOnceListener('exit',()=>{
 try{writeObservation('ui-observation.json',JSON.stringify(trace,null,2));}catch(error){reportEvidenceFailure(error);}
 if(evidenceFailed)process.exitCode=2;
});
