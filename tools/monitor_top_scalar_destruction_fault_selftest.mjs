import assert from 'node:assert/strict';
import {publisherInputs,runPublisher,sha,requirePublisher,robustCode} from './fixtures/monitor_top_string.mjs';
const input=publisherInputs(true);
requirePublisher(input);
const src=robustCode(input),end=src.indexOf('int main(int argc,char**argv)');
assert(end>0);
const code=src.slice(0,end)+String.raw`
int main(int argc,char**argv){assert(argc==3);const bool changed=std::string(argv[1])=="after";
std::set_terminate([]{std::cerr<<"TERMINATE bad_alloc in unchanged JSON replacement path\n";void* frames[24]{};const auto n=CaptureStackBackTrace(0,24,frames,nullptr);const auto process=GetCurrentProcess();SymInitialize(process,nullptr,TRUE);for(unsigned k=0;k<n;++k){alignas(SYMBOL_INFO) char storage[sizeof(SYMBOL_INFO)+2048]{};auto* symbol=reinterpret_cast<SYMBOL_INFO*>(storage);symbol->SizeOfStruct=sizeof(SYMBOL_INFO);symbol->MaxNameLen=2047;DWORD64 offset=0;if(SymFromAddr(process,reinterpret_cast<DWORD64>(frames[k]),&offset,symbol))std::cerr<<symbol->Name<<"\n";}std::_Exit(88);});
Input input=seed();json c=core(16);if(changed)legacyCall(input,c);else oldCall(input,c);json large=json::array();for(unsigned n=0;n<12000;++n)large.push_back(double(n)+.123456789);failAfter=2;bool caught=false;
try{if(changed)legacyCall(input,large);else oldCall(input,large);}catch(const std::bad_alloc&){failAfter=SIZE_MAX;caught=true;}failAfter=SIZE_MAX;
const auto expected=expectedSchema(oldCall(seed(),core(16)),seed()),actual=legacyCall(seed(),core(16));assert(actual==expected);std::ofstream(argv[2])<<json({{"ok",true},{"caught",caught},{"nextValidPayloadMatches",actual==expected},{"side",changed?"after":"before"}}).dump(2);return 0;}
`;
runPublisher(input,'scalar_destruction_fault',code,execute=>{
 const results={};
 for(const side of ['before','after']){
  const {run,value}=execute(side,side==='before'?88:0);
  results[side]={exitCode:run.status,signal:run.signal};
  if(side==='before'){
   assert(run.stderr.includes('json_value::destroy'),run.stderr);
   assert(run.stderr.includes('before::nativeMonitorTopPayloadText'),run.stderr);
  }else{
   assert(value.caught&&value.nextValidPayloadMatches);
   results[side].recovered=value.nextValidPayloadMatches;
  }
 }
 return {ok:true,results,scope:'One deterministic scalar-array allocation failure schedule in isolated native processes.'};
},['/Zi'],true);
