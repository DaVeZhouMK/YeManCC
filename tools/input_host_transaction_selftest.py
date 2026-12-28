#!/usr/bin/env python3
"""Current-source Host transaction owner regression, private isolated test only."""
from pathlib import Path
import argparse,hashlib,json,os,sys
sys.dont_write_bytecode=True
sys.path.insert(0,str(Path(__file__).resolve().parent))
from fixtures.sleep_residency.output_scope import bind_output_environment,checked_output,fixture_temporary_directory,project_workspace
from input_host_process_retirement_selftest import function,helper,need
REPO=Path(__file__).resolve().parents[1]
def source_function(text):
 return function(text,'inputHostRequestPreparedLocked')['text']
def sha(b):return hashlib.sha256(b).hexdigest()
def save(p,o):p.write_text(json.dumps(o,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
def main(out):
 run=out/'actual-source';run.mkdir(parents=True)
 scratch=run/'temp';scratch.mkdir()
 parent=dict(os.environ);bind_output_environment(scratch,parent)
 compiler,env=helper.compiler_environment(run,parent_env=parent)
 mainBytes=(REPO/'native/main.cpp').read_bytes();request=source_function(mainBytes.decode('utf-8-sig'))
 begin=request.index('    // A Locked caller');end=request.index('    if (!g_inputHostProcess',begin)
 inputs={'candidate-entry.inc':request[begin:end].encode('utf-8'),'input_host_transaction_mutex.h':(REPO/'native/input_host_transaction_mutex.h').read_bytes(),'fixture.cpp':(REPO/'tools/input_host_transaction_selftest.cpp').read_bytes(),'json.hpp':(REPO/'deps/json/json.hpp').read_bytes()}
 for name,data in inputs.items():(run/name).write_bytes(data)
 results=[]
 for profile,flags in [('Release',['/O2','/DNDEBUG','/MT']),('Checked',['/Od','/RTC1','/D_DEBUG','/D_ITERATOR_DEBUG_LEVEL=2','/MTd'])]:
  args=[compiler,'/nologo','/std:c++20','/utf-8','/EHsc','/W4','/WX',*flags,str(run/'fixture.cpp'),'/I'+str(run),'/Fo'+str(run/(profile+'.obj')),'/Fe'+str(run/(profile+'.exe'))]
  built=helper.execute(args,run,env,run/(profile+'-build.log'),180)
  need(built.returncode==0,profile+' build: '+(built.stdout+built.stderr)[:1200])
  process=helper.execute([run/(profile+'.exe')],run,env,run/(profile+'-run.log'),35)
  need(process.returncode==0,profile+' execution: '+(process.stderr+process.stdout)[:1200])
  result=json.loads(process.stdout)
  need(result['pass'] and result['groups']==10 and result['checks']>=71,'incomplete transaction scenarios')
  save(run/(profile+'-result.json'),result)
  results.append({'profile':profile,**result});print(profile+' '+str(result['groups'])+' groups '+str(result['checks'])+' checks',flush=True)
 currentRequest=source_function((REPO/'native/main.cpp').read_bytes().decode('utf-8-sig'))
 need(currentRequest==request and (REPO/'native/input_host_transaction_mutex.h').read_bytes()==inputs['input_host_transaction_mutex.h'],'owned source changed during regression')
 need((REPO/'tools/input_host_transaction_selftest.cpp').read_bytes()==inputs['fixture.cpp'] and (REPO/'deps/json/json.hpp').read_bytes()==inputs['json.hpp'],'fixture or JSON source changed during regression')
 save(run/'source-binding.json',{'pass':True,'capturedMainSha256':sha(mainBytes),'actualCurrentRequestSha256':sha(request.encode()),'inputs':{n:sha(b) for n,b in inputs.items()},'productExecuted':False,'allProcessesTerminal':True,'results':results})
 save(out/'latest-actual-source.json',{'pass':True,'run':str(run),'actualSourceRequestUnchanged':True,'results':results})
if __name__=='__main__':
 p=argparse.ArgumentParser(description=__doc__);p.add_argument('--out')
 args=p.parse_args()
 if args.out is None:
  with fixture_temporary_directory(REPO,prefix='ymcc-host-transaction-',single_slot=True) as slot:
   main(Path(slot))
 else:
  out=checked_output(p,project_workspace(REPO),args.out)
  out.mkdir(parents=True,exist_ok=False)
  main(out)
