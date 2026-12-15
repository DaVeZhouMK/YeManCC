'use strict';
const fs=require('node:fs'),fp=require('node:fs/promises'),path=require('node:path'),child=require('node:child_process'),http=require('node:http'),https=require('node:https'),net=require('node:net'),tls=require('node:tls'),dgram=require('node:dgram'),workers=require('node:worker_threads');
const native={read:fs.readFileSync.bind(fs),write:fs.writeFileSync.bind(fs),real:fs.realpathSync.native.bind(fs.realpathSync),exists:fs.existsSync.bind(fs),spawn:child.spawn};
const config=JSON.parse(native.read(process.env.YMCC_FAN_BROWSER_BOUNDARY,'utf8')),root=native.real(config.caseRoot),tool=JSON.parse(native.read(config.toolFile,'utf8'));
function writeObservation(name,bytes){native.write(path.join(root,name),bytes,{flag:'wx'});}
const observation={denied:[],sourceReads:[],processes:[],browserRequests:[],port:null,serversCreated:0,browserLaunched:0,browserClosed:0,pagesCreated:0,builds:[],runtimeFiles:[],exitCode:null,caseRoot:root,scratchRoot:config.scratchRoot??null};
const normalize=file=>path.resolve(file).replace(/^\\\\\?\\/,'').toLowerCase(),within=(base,file)=>{const b=normalize(base),f=normalize(file);return f===b||f.startsWith(b+path.sep);},writeRoots=[root,...(config.scratchRoot?[native.real(config.scratchRoot)]:[])],readRoots=[...writeRoots,...config.readRoots].map(file=>native.real(file)),descriptors=new Map(),reads=new Set();
// Keep the original selftest unchanged while creating its fixed evidence leaves exclusively.
const originalEvidence=new Set();
const readOnlyRoots=(config.readOnlyRoots??[]).map(file=>native.real(file));
function protectEvidenceWrites(directory,names){
 for(const name of names){
  if(!/^[a-z0-9_-][a-z0-9_.-]*$/i.test(name))deny('evidence-leaf');
  const file=path.join(directory,name);
  checkWrite(file,'evidence-output');
  originalEvidence.add(normalize(file));
 }
}
protectEvidenceWrites(path.join(root,'private-output','fan-browser'),['index.html','fan-85.png','RESULT.json']);
function exclusiveEvidenceOptions(args){
 const file=resolved(args[0]);
 if(file&&originalEvidence.has(normalize(file))){
  if(typeof args[2]==='function')args.splice(2,0,undefined);
  const options=args[2];args[2]={...(typeof options==='string'?{encoding:options}:options),flag:'wx'};
 }
}
function resolved(input){let file=input instanceof URL?require('node:url').fileURLToPath(input):Buffer.isBuffer(input)?input.toString():input;if(typeof file!=='string')return null;file=path.resolve(file);let parent=file;while(!native.exists(parent)){const next=path.dirname(parent);if(next===parent)return file;parent=next;}return path.join(native.real(parent),path.relative(parent,file));}
function deny(operation){observation.denied.push(operation);throw Error('FAN_BROWSER_FORBIDDEN:'+operation);}
function checkRead(input,operation){if(typeof input==='number'){if(!descriptors.has(input))deny(operation+':unknown-fd');return;}const file=resolved(input);if(!file||!readRoots.some(base=>within(base,file)))deny(operation+'@'+String(file));reads.add(file);}
function checkWrite(input,operation){if(typeof input==='number'){if(descriptors.get(input)!=='write')deny(operation+':unknown-write-fd');return;}const file=resolved(input);if(!file||!writeRoots.some(base=>within(base,file))||writeRoots.some(base=>normalize(file)===normalize(base))||readOnlyRoots.some(base=>within(base,file)||within(file,base)))deny(operation+'@'+String(file));}
const writing=flags=>typeof flags==='number'?Boolean(flags&(fs.constants.O_WRONLY|fs.constants.O_RDWR|fs.constants.O_CREAT|fs.constants.O_TRUNC|fs.constants.O_APPEND)):/[wa+]/.test(String(flags??'r'));
for(const name of ['readFileSync','readFile','existsSync','statSync','lstatSync','stat','lstat','accessSync','access','readdirSync','readdir','realpathSync','realpath']){const fn=fs[name];fs[name]=function(...args){checkRead(args[0],'fs.'+name);return fn.apply(this,args);};}
for(const name of ['writeFileSync','writeFile','appendFileSync','appendFile','mkdirSync','mkdir','mkdtempSync','mkdtemp','unlinkSync','unlink','rmSync','rm','rmdirSync','rmdir','chmodSync','chmod','truncateSync','truncate']){const fn=fs[name];fs[name]=function(...args){checkWrite(args[0],'fs.'+name);if(name==='writeFileSync'||name==='writeFile')exclusiveEvidenceOptions(args);return fn.apply(this,args);};}
for(const name of ['copyFileSync','copyFile','cpSync','cp']){const fn=fs[name];fs[name]=function(...args){checkRead(args[0],'fs.'+name+':read');checkWrite(args[1],'fs.'+name+':write');return fn.apply(this,args);};}
for(const name of ['renameSync','rename']){const fn=fs[name];fs[name]=function(...args){checkWrite(args[0],'fs.'+name+':from');checkWrite(args[1],'fs.'+name+':to');return fn.apply(this,args);};}
for(const name of ['symlinkSync','symlink','linkSync','link'])fs[name]=()=>deny('fs.'+name);
for(const[name,check]of [['createReadStream',checkRead],['createWriteStream',checkWrite]]){const fn=fs[name];fs[name]=function(...args){check(args[0],'fs.'+name);return fn.apply(this,args);};}
fs.realpathSync.native=function(...args){checkRead(args[0],'fs.realpathSync.native');return native.real(...args);};
const open=fs.openSync;fs.openSync=function(file,flags,...rest){const write=writing(flags);(write?checkWrite:checkRead)(file,'fs.openSync');const fd=open.call(this,file,flags,...rest);descriptors.set(fd,write?'write':'read');return fd;};
const close=fs.closeSync;fs.closeSync=function(fd){descriptors.delete(fd);return close.call(this,fd);};
const pOpen=fp.open;fp.open=async function(file,flags,...rest){(writing(flags)?checkWrite:checkRead)(file,'fsp.open');return pOpen.call(this,file,flags,...rest);};
for(const name of ['readFile','stat','lstat','access','readdir','realpath']){const fn=fp[name];fp[name]=async function(...args){checkRead(args[0],'fsp.'+name);return fn.apply(this,args);};}
for(const name of ['writeFile','appendFile','mkdir','mkdtemp','unlink','rm','rmdir','chmod','truncate']){const fn=fp[name];fp[name]=async function(...args){checkWrite(args[0],'fsp.'+name);if(name==='writeFile')exclusiveEvidenceOptions(args);return fn.apply(this,args);};}
for(const name of ['copyFile','cp']){const fn=fp[name];fp[name]=async function(...args){checkRead(args[0],'fsp.'+name+':read');checkWrite(args[1],'fsp.'+name+':write');return fn.apply(this,args);};}
for(const name of ['symlink','link','rename'])fp[name]=async()=>deny('fsp.'+name);
const serverListen=net.Server.prototype.listen;net.Server.prototype.listen=function(...args){if(!(this instanceof http.Server)||args[0]!==0||args[1]!=='127.0.0.1'||++observation.serversCreated!==1)deny('listener');this.once('listening',()=>{observation.port=this.address().port;});return serverListen.apply(this,args);};
for(const[api,names]of [[http,['request','get']],[https,['request','get','createServer']],[net,['connect','createConnection','createServer']],[tls,['connect','createServer']],[dgram,['createSocket']]])for(const name of names)api[name]=()=>deny('network.'+name);
net.Socket.prototype.connect=function(){return deny('network.Socket.connect');};globalThis.fetch=()=>deny('fetch');globalThis.WebSocket=class{constructor(){deny('WebSocket');}};workers.Worker=class{constructor(){deny('Worker');}};process.dlopen=()=>deny('native-addon');
child.spawn=function(program,args,options){const actual=native.real(program),compiler=actual===native.real(tool.esbuildExecutable)&&JSON.stringify(args)===JSON.stringify(['--service='+tool.esbuildVersion,'--ping']),profile=Array.isArray(args)&&args.find(value=>value.startsWith('--user-data-dir=')),browser=actual===native.real(tool.browserExecutable)&&args.includes('--remote-debugging-pipe')&&args.some(value=>value.startsWith('--headless'))&&profile&&within(config.scratchRoot??root,resolved(profile.slice('--user-data-dir='.length)));if(!compiler&&!browser)deny('process');observation.processes.push({program,args,compiler,browser});return native.spawn.call(this,program,args,options);};
for(const name of ['spawnSync','exec','execSync','execFile','execFileSync','fork'])child[name]=()=>deny('process.'+name);
process.once('exit',exitCode=>{observation.exitCode=process.exitCode??exitCode;observation.sourceReads=[...reads].sort();try{writeObservation('boundary-observation.json',JSON.stringify(observation,null,2));}catch(error){console.error('Boundary observation not written:',error.message);process.exitCode=2;}});
require('node:module').syncBuiltinESMExports();module.exports={native,config,tool,root,observation,within,deny,writeObservation,protectEvidenceWrites};
