#!/usr/bin/env python3
"""Execute complete actual Clear/quarantine consumers and actual pipe Runtime.

Only explicit IO/failure and external physical/SDK ports are replaced. Successful
HANDLE leaves use real private Win32 handles. No installation/product is run.
"""
from pathlib import Path
import argparse,hashlib,json,os,re,subprocess,sys,traceback
sys.dont_write_bytecode=True
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'tools'))
from fixtures.sleep_residency.output_scope import fixture_temporary_directory,checked_output,project_workspace,bind_output_environment
import input_timer_evidence_adapter_selftest as adapter
CAPTURE=ROOT.parents[2]/'Build/Validation/VirtualController-Lifecycle-20261021-G3E-XboxSwitch/native-verified'
FIX='tools/fixtures/input_host_clear_retirement'
SELF='tools/input_host_clear_retirement_selftest.py'
MEMORY='tools/input_pipe_retirement_memory_selftest.cpp'
NATIVE=('inputHostPrimaryThreadRetirementProvenLocked','inputHostPipeOnlyReturnAdmittedLocked','inputHostPipeCloseOwned','inputHostPipeRetirementProvenLocked','inputHostClearLocked',
        'inputHostReconcileQuarantine','inputHostReconcileQuarantineOnLifecycleThread','msiExplicitRearmRestoredLocked')
STOP=('inputHostOwnedCleanupProvenLocked','inputHostDisabledCleanupProvenLocked')
SOURCES=('native/main.cpp','native/input_host_pipe_transport.h','native/virtual_controller_stop_runtime.h',
         'native/input_host_process_retirement.h','native/log_snapshot_state.h','native/log_frequency_policy.h','native/fan_return_history.h','native/msi_explicit_rearm_ticket.h',
         'native/input_host_shared_power.h','native/input_host_remote_power.h',
         'native/sleep_power_state.h','native/sleep_power_observation.h','native/sleep_power_revocation.h',
         'native/sleep_power_remote_transport.h','native/sleep_power_remote_provider.h','native/sleep_power_remote_contract.h',
         'deps/json/json.hpp',MEMORY,
         'tools/input_pipe_test_allocation_fault.h',SELF,FIX+'/suite.cpp.in',FIX+'/README.md')
REQUIRED_NEGATIVE={
 'drop-clear-pipe-gate':'failed original Close keeps old tuple',
 'drop-lifecycle-pipe-gate':'failed original Close prevents physical restore',
 'rearm-before-clear':'all rearm gates run only after Clear closes old tuple'}

def sha(b):return hashlib.sha256(b).hexdigest()
def identity(p):return {'path':str(p),'sha256':sha(p.read_bytes()),'bytes':p.stat().st_size}
def read(p):return json.loads(p.read_text(encoding='utf-8-sig'))
def save(p,x):p.write_text(json.dumps(x,ensure_ascii=False,indent=2)+'\n',encoding='utf-8',newline='\n')
def need(v,msg):
 if not v: raise RuntimeError(msg)
def mask(text):
 return re.sub(r'//[^\r\n]*|/\*[\s\S]*?\*/|"(?:\\[\s\S]|[^"\\])*"|\'(?:\\[\s\S]|[^\'\\])*\'',lambda m:''.join('\n' if c=='\n' else ' ' for c in m[0]),text)
def extract(text,name):
 code=mask(text);hits=list(re.finditer(r'^static\s+(?:bool|void)\s+'+re.escape(name)+r'\s*\([^;]*?\)\s*(?:noexcept\s*)?\{',code,re.M))
 need(len(hits)==1,'expected unique complete production function '+name)
 start=hits[0].start();o=code.index('{',start);depth=0
 for end in range(o,len(code)):
  depth+=(code[end]=='{')-(code[end]=='}')
  if depth==0:
   value=text[start:end+1];return {'text':value,'sha256':sha(value.encode()),'line':code.count('\n',0,start)+1}
 raise RuntimeError('unclosed '+name)
def execute(argv,cwd,env,log,timeout=60):
 p=subprocess.run([str(x) for x in argv],cwd=cwd,env=env,capture_output=True,encoding='utf-8',errors='replace',timeout=timeout)
 log.write_text(p.stdout+p.stderr,encoding='utf-8');return p

def variants(parts):
 clear=parts['inputHostClearLocked']['text'];lifecycle=parts['inputHostReconcileQuarantineOnLifecycleThread']['text']
 gate='|| !pipeRetirementProven';early='if (!inputHostPipeRetirementProvenLocked()) return;'
 need(clear.count(gate)==2,'two actual Clear pipe guards')
 need(lifecycle.count(early)==1,'unique actual lifecycle pipe guard')
 call='    inputHostClearLocked();';wake='    const bool wakeExecutionReturnPreserved=inputHostWakeReturnedLocked(retiredHostEpoch,retiredRunId);'
 need(lifecycle.count(call)==1 and lifecycle.count(wake)==1,'actual Clear/rearm sequence anchors')
 reordered=lifecycle.replace(call,'    // controlled semantic fault: defer old tuple Clear',1).replace(wake,wake+'\n'+call,1)
 return [('current',clear,lifecycle,False),
         ('drop-clear-pipe-gate',clear.replace(gate,'|| false'),lifecycle,True),
         ('drop-lifecycle-pipe-gate',clear,lifecycle.replace(early,'if (false) return;',1),True),
         ('rearm-before-clear',clear,reordered,True)]

def render(template,prefix,raw,parts,clear,lifecycle):
 replacements={'@@PIPE_LEAVES@@':prefix,'@@PIPE_CLOSE@@':parts['inputHostPipeCloseOwned']['text'],
   '@@PIPE_WRAPPER@@':raw[0]+'\n'+parts['inputHostPipeRetirementProvenLocked']['text'],
   '@@PRIMARY_HELPER@@':parts['inputHostPrimaryThreadRetirementProvenLocked']['text'],
   '@@MSI_REARM@@':parts['msiExplicitRearmRestoredLocked']['text'],
   '@@CLEAR@@':clear,'@@OWNED@@':parts[STOP[0]]['text'],'@@DISABLED@@':parts[STOP[1]]['text'],
   '@@PIPE_ONLY_HELPER@@':parts['inputHostPipeOnlyReturnAdmittedLocked']['text'],
   '@@QUARANTINE_LOG@@':'template<class Build>\n'+parts['inputHostLogQuarantineObservationLocked']['text'],
   '@@BUS_QUARANTINE@@':parts['inputHostReconcileQuarantine']['text'],'@@LIFECYCLE_QUARANTINE@@':lifecycle}
 generated=template
 for mark,value in replacements.items():need(generated.count(mark)==1,'fixture marker '+mark);generated=generated.replace(mark,value)
 return generated

def main():
 ap=argparse.ArgumentParser(description=__doc__)
 ap.add_argument('--out');ap.add_argument('--toolchain',type=Path,default=None)
 ap.add_argument('--compare-generated',type=Path,help='Offline comparison only; never runs or accepts the suite')
 args=ap.parse_args()
 if args.out is None:
  with fixture_temporary_directory(ROOT,prefix='ymcc-host-clear-',single_slot=True) as slot:
   return run(args,Path(slot)/'run',False)
 return run(args,checked_output(ap,project_workspace(ROOT),str(args.out)),True)

def run(args,requested,retain):
 live=args.toolchain is None and not CAPTURE.exists()
 args.toolchain=args.toolchain or CAPTURE
 need(requested.is_absolute(),'fresh absolute output required');out=requested.resolve()
 need(not out.exists() and not out.is_relative_to(ROOT.resolve()) and not out.is_relative_to(args.toolchain.resolve()),'fresh private output outside source/toolchain required')
 out.mkdir(parents=True)
 receipt={'status':'PREPARING','pass':False,'wholeGoalComplete':False,'installedOrHardwareAccepted':False,
          'scope':'Complete actual Clear, wrapper, BUS/lifecycle quarantine, Owned/Disabled plus actual pipe Runtime; explicit external facts and controlled IO leaves.',
          'productSdkDriverServiceDeviceSleepDeploymentExecuted':False,'processExitUsedAsResourceReturn':False,
          'arbitraryOsBlockingBound':'UNKNOWN','out':str(out),'runs':[]}
 try:
  inputs={r:(ROOT/r).read_bytes() for r in SOURCES};src=out/'source'
  for r,b in inputs.items():p=src/r;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(b)
  receipt['sources']=[{'relative':r,'original':str(ROOT/r),'snapshot':str(src/r),'sha256':sha(b)} for r,b in inputs.items()]
  main_text=inputs['native/main.cpp'].decode('utf-8-sig');stop_text=inputs['native/virtual_controller_stop_runtime.h'].decode('utf-8-sig')
  parts={n:extract(main_text,n) for n in NATIVE};parts.update({n:extract(stop_text,n) for n in STOP})
  parts['inputHostLogQuarantineObservationLocked']=extract(main_text,'inputHostLogQuarantineObservationLocked')
  receipt['functions']={n:{k:v for k,v in b.items() if k!='text'} for n,b in parts.items()}
  save(out/'SOURCE-FREEZE.json',{'sources':receipt['sources'],'functions':parts})
  raw=re.findall(r'^static HANDLE g_inputHostUnadoptedPipe\s*=\s*nullptr\s*;',main_text,re.M);need(len(raw)==1,'actual raw-slot declaration')
  leaf=inputs[MEMORY].decode('utf-8-sig');anchor='using json=nlohmann::json;';need(leaf.count(anchor)==1,'existing memory leaves anchor');prefix=leaf[:leaf.index(anchor)]
  need(prefix.count('#include "input_host_pipe_transport.h"')==1,'actual Runtime included once')
  template=inputs[FIX+'/suite.cpp.in'].decode('utf-8-sig')
  if args.compare_generated:
   previous=args.compare_generated.resolve(); original=read(previous/'RESULT.json')
   need(original.get('executionPassed') is True,'comparison requires an executed original matrix')
   old=read(previous/'SOURCE-FREEZE.json')
   prior={x['relative']:x['sha256'] for x in old['sources']}
   need(set(prior)==set(inputs),'different declared source closure')
   changed=[name for name,data in inputs.items() if sha(data)!=prior[name]]
   run_pins={(row['profile'],row['variant']):row.get('generatedSourceSha256') for row in original['runs'] if row['accepted'] is True}
   need(len(original['runs'])==8 and len(run_pins)==8,'comparison requires all eight accepted matrix receipts')
   rows=[]
   for name,clear,lifecycle,negative in variants(parts):
    projected=render(template,prefix,raw,parts,clear,lifecycle).encode('utf-8')
    for profile in ('Release','Checked'):
     earlier=(previous/(profile+'-'+name)/'fixture.cpp').read_bytes()
     pin=run_pins.get((profile,name))
     rows.append({'profile':profile,'variant':name,'matches':projected==earlier,'sha256':sha(projected),
                  'executedSourceBinding':'MISSING' if pin is None else 'MATCH' if pin==sha(earlier) else 'MISMATCH'})
   tools=[*original['toolchain']['tools'],*original['boundToolInputs']]
   drift=[x['path'] for x in tools if not Path(x['path']).is_file() or sha(Path(x['path']).read_bytes())!=x['sha256']]
   during=[name for name,data in inputs.items() if (ROOT/name).read_bytes()!=data]
   result={'status':'OFFLINE_COMPARISON_ONLY','pass':False,'actualCases':0,'comparisonMatches':all(x['matches'] for x in rows),
       'changedWholeFiles':changed,'sourceChangedDuringReadback':during,'toolDrift':drift,'rows':rows,'originalReceipt':identity(previous/'RESULT.json')}
   save(out/'COMPARISON.json',result)
   return 0 if result['comparisonMatches'] and all(x['executedSourceBinding']=='MATCH' for x in rows) and not drift and not during and set(changed)<= {'native/main.cpp',SELF,FIX+'/README.md'} else 2
  scratch=out/'temp';scratch.mkdir()
  if live:
   parent={k:v for k,v in os.environ.items() if k.upper() not in ('INCLUDE','LIB','LIBPATH','VSCMD_START_DIR')};bind_output_environment(scratch,parent)
   cl,env=adapter.compiler_environment(out,parent_env=parent)
   dump=cl.parent/'dumpbin.exe'
   tools=[identity(p) for p in (cl,cl.parent/'link.exe',dump,adapter.VCVARS,Path(adapter.__file__))]
   receipt['toolchain']={'mode':'live-prehashed','tools':tools,'python':identity(Path(sys.executable))}
   bytool={}
   for category in ('INCLUDE','LIB'):
    for folder in filter(None,env[category].split(os.pathsep)):
     root=Path(folder).resolve()
     if not root.is_dir():continue
     for p in root.rglob('*.lib' if category=='LIB' else '*'):
      if p.is_file():bytool[str(p.resolve()).lower()]={'sha256':sha(p.read_bytes())}
  else:
   tc=args.toolchain.resolve();capPath=tc/'build-environment.json';manPath=tc/'toolchain-manifest.json';cap=read(capPath);man=read(manPath)
   env=dict(cap['environment'])
   for k in list(env):
    if k.upper() in ('CL','_CL_','LINK','_LINK_'):del env[k]
   env['INCLUDE']=';'.join(x['frozen'] for x in man['roots'] if x['category']=='INCLUDE')
   env['LIB']=';'.join(x['frozen'] for x in man['roots'] if x['category']=='LIB');env['LIBPATH']=env['LIB'];env['VSLANG']='1033'
   tools=[]
   for name in ('cl.exe','link.exe','dumpbin.exe'):
    p=Path(cap['tools'][name]['paths'][0]).resolve();bound=next((x for x in man['tools'] if x['original'].lower()==str(p).lower()),None)
    need(bound and sha(p.read_bytes())==bound['sha256'],'captured tool identity changed '+str(p));tools.append(identity(p))
   cl=Path(tools[0]['path']);dump=Path(tools[2]['path'])
   receipt['toolchain']={'capture':identity(capPath),'manifest':identity(manPath),'tools':tools,'python':identity(Path(sys.executable))}
   bytool={str(Path(x['frozen']).resolve()).lower():x for x in man['files']}
  bind_output_environment(scratch,env)
  bysource={str((src/r).resolve()).lower():sha(b) for r,b in inputs.items()};closure={}
  all_variants=variants(parts)
  for profile,flags in [('Release',['/O2','/DNDEBUG']),('Checked',['/Od','/RTC1'])]:
   for name,clear,lifecycle,negative in all_variants:
    target=out/(profile+'-'+name);target.mkdir();fixture=target/'fixture.cpp';deps=target/'dependencies.json';exe=target/'fixture.exe'
    generated=render(template,prefix,raw,parts,clear,lifecycle)
    fixture.write_text(generated,encoding='utf-8',newline='\n')
    cmd=[cl,'/nologo','/std:c++20','/utf-8','/EHsc','/W4','/WX','/wd4505','/MT',*flags,
         '/I'+str(src/'native'),'/I'+str(src/'deps/json'),'/I'+str(src/'tools'),
         '/sourceDependencies',deps,fixture,'/Fo'+str(target/'fixture.obj'),'/Fe'+str(exe),'/link','/VERBOSE:LIB']
    save(target/'command.json',[str(x) for x in cmd]);built=execute(cmd,target,env,target/'build.log')
    need(built.returncode==0,'actual production consumer must compile '+(str(target/'build.log') if retain else re.sub(r'(?m)^.*?fixture.cpp\(\d+\): ', '',built.stdout+built.stderr)[:1500]))
    data=read(deps)['Data'];actual=[data['Source'],*data['Includes']]
    for file in actual:
     p=Path(file).resolve();key=str(p).lower();actualSha=sha(p.read_bytes())
     if p==fixture.resolve():need(actualSha==sha(generated.encode()),'generated consumer changed')
     elif key in bysource:need(actualSha==bysource[key],'source snapshot changed '+file)
     else:
      need(key in bytool and actualSha==bytool[key]['sha256'],'compiler input outside captured authority '+file);closure[key]=identity(p)
    libs=re.findall(r'^\s*(?:Searching|正在搜索)\s+(.+?\.lib)\s*:',built.stdout+built.stderr,re.M|re.I);need(libs,'actual linker search receipt required')
    for file in libs:
     p=Path(file.strip()).resolve();key=str(p).lower();need(key in bytool and sha(p.read_bytes())==bytool[key]['sha256'],'linker input outside captured authority '+file);closure[key]=identity(p)
    ran=execute([exe],target,env,target/'run.log',20);need(ran.stdout.strip(),'no executed consumer result '+str(target));result=json.loads(ran.stdout);save(target/'RESULT.json',result)
    required_assertions=[REQUIRED_NEGATIVE[name]] if negative else []
    if name=='rearm-before-clear':
     required_assertions.append('actual Clear permits consumption of the exact newer ON ticket')
    if negative:
     accepted=ran.returncode==2 and result['pass'] is False and all(a in result['failures'] for a in required_assertions)
    else:
     accepted=ran.returncode==0 and result['pass'] is True and result['negativeOnlyRawSalvage']==0
    need(result['oracleLiveBeforeExit']==0 and result['handlesBefore']==result['handlesAfter'],'private resources not returned before exit')
    imp=execute([dump,'/imports',exe],target,env,target/'imports.txt',15)
    need(imp.returncode==0 and not any(x in imp.stdout.lower() for x in ('hid.dll','setupapi.dll','xinput','dinput8.dll','steam_api','winmm.dll','user32.dll')),'unexpected product/device import')
    row={'profile':profile,'variant':name,'expectedNegative':negative,'accepted':accepted,'exitCode':ran.returncode,'checks':result['checks'],
         'failedAssertions':result['failures'],'requiredNegative':REQUIRED_NEGATIVE.get(name),'requiredNegativeAssertions':required_assertions,
         'privateHandlesBefore':result['handlesBefore'],'privateHandlesAfter':result['handlesAfter'],
         'oracleLiveBeforeExit':result['oracleLiveBeforeExit'],'negativeOnlyRawSalvage':result['negativeOnlyRawSalvage'],
         'compilerInputCount':len(actual),'generatedSourceSha256':sha(generated.encode()),'binary':identity(exe),'result':identity(target/'RESULT.json')}
    receipt['runs'].append(row);save(out/'PROGRESS.json',receipt['runs'])
    print(json.dumps({k:row[k] for k in ('profile','variant','accepted','checks','exitCode')}),flush=True)
    need(accepted,'consumer did not satisfy required original assertion contract '+profile+'/'+name+' '+str(result['failures'])[:800])
  receipt['sourceChanged']=[r for r,b in inputs.items() if (ROOT/r).read_bytes()!=b]
  receipt['boundToolInputs']=list(closure.values())
  for row in [*tools,*closure.values()]:need(sha(Path(row['path']).read_bytes())==row['sha256'],'tool identity drift '+row['path'])
  receipt['executionPassed']=True
  receipt['pass']=not receipt['sourceChanged']
  receipt['status']='ACTUAL_CLEAR_QUARANTINE_PIPE_RETIREMENT_VERIFIED' if receipt['pass'] else 'EXECUTED_FROZEN_CONSUMERS_PASS_LIVE_SOURCE_CHANGED'
  receipt['remaining']=['full Stop/Start/Host/SDK not executed','physical and OEM return only explicit memory facts','arbitrary blocked dependencies bounded total destruction UNKNOWN','final parent whole-main integration and exact source registration separate']
  save(out/'RESULT.json',receipt)
  print(json.dumps({'status':receipt['status'],'toolchain':receipt['toolchain'].get('mode','captured'),'out':str(out) if retain else None,'sourceChanged':receipt['sourceChanged']}));return 0 if receipt['pass'] else 2
 except Exception as error:
  receipt.update({'status':'FAILED','pass':False,'error':str(error),'traceback':traceback.format_exc()});save(out/'RESULT.json',receipt);print(str(error),file=sys.stderr);return 1
if __name__=='__main__':sys.exit(main())
