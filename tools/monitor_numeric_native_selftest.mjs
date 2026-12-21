// Pure production memory/network normalizer. No Windows/sensor calls.
import {runSmallMonitor} from './fixtures/monitor_small_native.mjs';
import {resolveHwinfoInput} from './fixtures/hwinfo_fixture_output.mjs';
const header=resolveHwinfoInput(process.env.YMCC_MONITOR_NUMERIC_NATIVE_HEADER??'native/monitor_memory_network.h').replaceAll('\\','/');
const source=`#include <iostream>
#include <limits>
#include "${header}"
int main(){int failed=0,total=0;auto check=[&](const char*name,bool ok){++total;if(!ok)++failed;std::cout<<(ok?"PASS ":"FAIL ")<<name<<"\\n";};using namespace ymcc::monitormemory;
 auto m=normalize({8192,24576,32768,99});check("contradictory load derives from coherent physical capacities",m.load==25);
 m=normalize({8192,24576,32768,24.9});check("reported direct-load rounding preserved",m.load==24.9);
 m=normalize({8192,24576,16384,50});check("impossible available size invalidates the conflicting tuple",m.used<0&&m.available<0&&m.load<0&&m.total==16384);
 m=normalize({8192,24576,40000,50});check("sum conflict is not derived",m.used<0&&m.available<0&&m.load<0);
 m=normalize({0,32768,32768,0});check("genuine empty-used memory remains zero",m.used==0&&m.load==0);
 m=normalize({8192,24576,-1,-1});check("missing total/load derives from used+available",m.total==32768&&m.load==25);
 m=normalize({-1,24576,32768,-1});check("used derives only from total and available",m.used==8192&&m.load==25);
 m=normalize({8192,-1,32768,-1});check("available derives only from total and used",m.available==24576&&m.load==25);
 m=normalize({-1,-1,-1,0});check("load-only genuine zero preserved",m.load==0&&m.total<0);
 m=normalize({std::numeric_limits<double>::infinity(),-1,-1,-1});check("nonfinite amount stays unavailable",m.used<0&&m.load<0);
 auto amount=[&](const char*u,double v){return toMb(MonitorFoldedText(std::string_view(u)),v);};
 check("GB memory is reported in MiB convention",amount("GB",8)==8192);check("byte memory converts to MiB",amount("B",8388608)==8);check("invalid amount unit unavailable",amount("rpm",8)<0);
 auto rate=[&](const char*u,double v){return toMBps(MonitorFoldedText(std::string_view(u)),v,u);};
 check("KB/s uses decimal byte rate",rate("KB/s",4200)==4.2);check("MiB/s uses binary multiplier to decimal MB/s",rate("MiB/s",1)==1.048576);check("bit unit is not mistaken for bytes",rate("Mb/s",100)==12.5&&rate("mb/s",8)==1);check("unsupported unit stays unavailable",rate("Mb/min",100)<0);
 std::cout<<"TOTAL "<<total<<" FAILED "<<failed<<"\\n";return failed?2:0;}
`;
const result=runSmallMonitor({
 source,flags:['/W4'],output:process.env.YMCC_MONITOR_NUMERIC_NATIVE_OUT,report:'NATIVE-NUMERIC-RESULT.json',
 parse(stdout){
  const lines=stdout.trim().split(/\r?\n/);
  const cases=lines.filter(l=>/^(PASS|FAIL) /.test(l)).map(l=>({name:l.slice(5),ok:l.startsWith('PASS')}));
  return {ok:cases.length===17&&cases.every(c=>c.ok)&&lines.at(-1)==='TOTAL 17 FAILED 0',cases,header,exitCode:0};
 }
});
console.log('Native numeric:',result.cases.length,'PASS',result.cases.length,'FAIL',0);
