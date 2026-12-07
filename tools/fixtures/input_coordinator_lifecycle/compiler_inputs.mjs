import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';

// The extracted XInput scan is used by BUS-only fixture call sites.
export function bindLifecycleBusDiscovery(source){
 const reads=source.match(/\bpublishUi\b/g)??[];
 const observations=source.match(/\bdiscoveryObserved\b/g)??[];
 const desktopContext=/\b(?:desktopSession|desktopUnboundXboxSamples|diagnosticReadIdentity)\b/.test(source);
 if(!reads.length&&!observations.length&&!desktopContext)return {text:source,receipt:null};
 if(reads.length&&(reads.length!==1||!/^    const bool win5GuideDemand = publishUi && win5MenuBoard\(\) &&\r?$/m.test(source)))
  throw Error('WIN5_XINPUT_PUBLICATION_SCOPE_CHANGED');
 if(observations.length&&(observations.length!==2||!/^    if \(discoveryObserved\) \*discoveryObserved = discoveryPass;\r?$/m.test(source)))
  throw Error('XINPUT_DISCOVERY_OBSERVER_SCOPE_CHANGED');
 const text='static_assert(probeSrc == kGpReadBus);\n'+
  (reads.length?'constexpr bool publishUi = false;\n':'')+
  (observations.length?'bool* const discoveryObserved = nullptr;\n':'')+
  (desktopContext?'constexpr std::uint64_t desktopSession = 0;\nDWORD desktopUnboundXboxSamples = 0;\nconst auto diagnosticReadIdentity = g_xinputSlotIdentityEpoch.load(std::memory_order_acquire);\n':'')+source;
 const sha=value=>createHash('sha256').update(value).digest('hex');
 return {text,receipt:{beforeSha256:sha(source),afterSha256:sha(text),...(reads.length?{publishUi:false}:{}),...(observations.length?{discoveryObserved:null}:{}),...(desktopContext?{desktopSession:0,desktopUnboundXboxSamples:0,diagnosticReadIdentity:'g_xinputSlotIdentityEpoch'}:{}),probeSource:'kGpReadBus'}};
}

// Select only observed compiler inputs. Snapshot copies remain archived separately.
// A missing/unknown source or generated include fails closed; nothing is inferred
// from a directory prefix alone when validating a concrete compiler observation.
export function nativeCompilerInputClosure({records, buildLog, snapshotRoot, generatedFiles, requiredSources, externalToolFiles}) {
 const key=p=>path.resolve(p).toLowerCase(),root=key(snapshotRoot)+path.sep;
 const bySnapshot=new Map();
 for(const row of records){const p=key(row.snapshot);if(bySnapshot.has(p))throw Error('DUPLICATE_SNAPSHOT_RECORD');bySnapshot.set(p,row);}
 const generated=new Set(generatedFiles.map(key));
 const external=externalToolFiles===undefined?null:new Set(externalToolFiles.map(key));
 const includes=[...new Set(buildLog.split(/\r?\n/).filter(x=>/(?:including file:|包含文件:)/i.test(x)).map(x=>x.match(/[A-Z]:\\.*$/i)?.[0]?.trim()).filter(Boolean).map(key))];
 if(!includes.length)throw Error('COMPILER_INCLUDE_OBSERVATIONS_REQUIRED');
 const inert=key(path.join(snapshotRoot,'native/main.inert.cpp'));
 if(!generated.has(inert)||!includes.includes(inert))throw Error('COMPILED_NATIVE_BODY_NOT_OBSERVED');
 const required=new Set(requiredSources);
 for(const rel of required)if(records.filter(r=>r.path===rel).length!==1)throw Error('REQUIRED_NATIVE_SOURCE_MISSING:'+rel);
 for(const observed of includes){
  if(generated.has(observed))continue;
  if(observed.startsWith(root)){if(!bySnapshot.has(observed))throw Error('UNBOUND_SNAPSHOT_COMPILER_INPUT:'+observed);continue;}
  // System includes are separately pinned by the existing manifest finalizer.
  if(external?external.has(observed):/^[c]:\\/i.test(observed))continue;
  throw Error('UNBOUND_EXTERNAL_COMPILER_INPUT:'+observed);
 }
 const used=new Set(includes),bound=records.filter(r=>required.has(r.path)||used.has(key(r.snapshot)));
 const uncompiled=records.filter(r=>!bound.includes(r));
 return {records:bound,copiedButUncompiled:uncompiled,observedIncludePaths:includes,meaning:'Exact primary/control source plus compiler-observed snapshot includes; copied uncompiled files are archived, not claimed as compiled product input.'};
}

// Optional explicit Terminal29 toolchain; the legacy installed path is unchanged.
export function offlineNativeCompilerPreamble({selection, workspaceRoot, shellPin, toolPins, toolFiles}) {
 const checked=p=>{
  if(typeof p!=='string'||!path.isAbsolute(p)||/[";%!&|<>^\r\n]/.test(p))throw Error('OFFLINE_NATIVE_PATH_INVALID');
  return path.resolve(p);
 };
 const {vcRoot,sdkRoot,sdkVersion}=selection;
 const root=checked(workspaceRoot),vc=checked(vcRoot),sdk=checked(sdkRoot),system=path.dirname(checked(shellPin?.path));
 const same=(a,b)=>a.toLowerCase()===b.toLowerCase();
 for(const dir of [vc,sdk]){
  const rel=path.relative(root,dir);
  if(!rel||rel==='..'||rel.startsWith('..'+path.sep)||path.isAbsolute(rel)||!same(fs.realpathSync(dir),dir))throw Error('OFFLINE_NATIVE_TOOL_ROOT_OUTSIDE_WORKSPACE');
 }
 if(typeof sdkVersion!=='string'||!/^\d+(?:\.\d+){3}$/.test(sdkVersion))throw Error('OFFLINE_NATIVE_SDK_VERSION_INVALID');
 const bin=path.join(vc,'bin/Hostx64/x64');
 const required=[...['cl.exe','link.exe','c1xx.dll','c2.dll'].map(n=>path.join(bin,n)),path.join(system,'where.exe'),path.join(system,'chcp.com'),path.join(vc,'include/vcruntime.h'),path.join(vc,'lib/x64/libcmt.lib'),...['Include/ucrt/crtdbg.h','Include/um/Windows.h','Lib/ucrt/x64/ucrt.lib','Lib/um/x64/WindowsApp.lib'].map(p=>{const [kind,...rest]=p.split('/');return path.join(sdk,kind,sdkVersion,...rest);})];
 const pinned=new Set(toolFiles.map(file=>path.resolve(file).toLowerCase()));
 for(const file of required)if(!pinned.has(file.toLowerCase())||!same(fs.realpathSync(file),file))throw Error('OFFLINE_NATIVE_REQUIRED_TOOL_PIN_MISSING:'+file);
 for(const name of ['cl.exe','link.exe'])if(!same(checked(toolPins?.[name]?.path),path.join(bin,name)))throw Error('OFFLINE_NATIVE_COMPILER_PIN_MISMATCH:'+name);
 const include=[path.join(vc,'include'),...['ucrt','shared','um','winrt','cppwinrt'].map(n=>path.join(sdk,'Include',sdkVersion,n))];
 const lib=[path.join(vc,'lib/x64'),...['ucrt','um'].map(n=>path.join(sdk,'Lib',sdkVersion,n,'x64'))];
 return ['@echo off','setlocal DisableDelayedExpansion',`set "PATH=${bin};${system}"`,`set "VCToolsInstallDir=${vc}${path.sep}"`,`set "WindowsSdkDir=${sdk}${path.sep}"`,`set "WindowsSDKVersion=${sdkVersion}${path.sep}"`,`set "INCLUDE=${include.join(';')}"`,`set "LIB=${lib.join(';')}"`,'set "LIBPATH="','set "CL="','set "_CL_="','set "LINK="','set "_LINK_="'].join('\r\n')+'\r\n';
}
