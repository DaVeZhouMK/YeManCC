import assert from 'node:assert/strict';
import {publisherInputs,runPublisher,sha,requirePublisher,robustCode} from './fixtures/monitor_top_string.mjs';
const input=publisherInputs(false),parent=requirePublisher(input);
if(process.argv.includes('--verify-only')){
 console.log(JSON.stringify({ok:true,publisher:input.pins.after,structure:input.pins.structure}));
}else{
let prefix=input.generated;prefix=prefix.slice(0,prefix.indexOf('int main(int argc,char**argv)'));
const start=prefix.indexOf('void* operator new('),end=prefix.indexOf('static void check(',start);assert(start>0&&end>start);prefix=prefix.slice(0,start)+prefix.slice(end);
const code=prefix+String.raw`
static std::size_t sink=0;
static double measure(bool changed,bool moved,std::size_t slots){
 auto input=seed();auto source=core(slots);
 auto run=[&](){if(moved){auto owned=source;const auto value=changed?newCall(input,owned,&owned):beforeMoveCall(input,owned);sink+=value.size();}else{const auto value=changed?legacyCall(input,source):oldCall(input,source);sink+=value.size();}};
 for(unsigned i=0;i<300;++i)run();
 ULONG64 before=0,after=0;check(QueryThreadCycleTime(GetCurrentThread(),&before)!=0,"initial thread cycles");
 for(unsigned i=0;i<2500;++i)run();
 check(QueryThreadCycleTime(GetCurrentThread(),&after)!=0&&after>before,"final thread cycles");
 return double(after-before)/2500.0;
}
int main(int argc,char**argv){check(argc==2,"timing output supplied");json rows=json::array();
 for(unsigned round=0;round<9;++round)for(bool moved:{false,true})for(std::size_t slots:{0U,16U,128U}){
  double before=0,after=0;if(round%2){after=measure(true,moved,slots);before=measure(false,moved,slots);}else{before=measure(false,moved,slots);after=measure(true,moved,slots);}
  rows.push_back({{"round",round},{"moved",moved},{"coreSlots",slots},{"beforeCyclesPerCall",before},{"afterCyclesPerCall",after},{"ratio",after/before}});
 }
 json report={{"ok",true},{"rows",std::move(rows)},{"sink",sink},{"scope","Default-allocator isolated actual full publisher, thread cycle counts, 9 paired alternating rounds. Owned-call cycle includes equal preparation copy of core input on both sides. No acquisition, running YMCC/HWiNFO CPU percentage, game or hardware test."}};std::ofstream(argv[1])<<report.dump(2);
}
`;

runPublisher(input,'string_timing',code,execute=>{
const result=execute().value,median=xs=>xs.sort((a,b)=>a-b)[Math.floor(xs.length/2)];
const summary=[];
for(const moved of [false,true])for(const slots of [0,16,128]){const rows=result.rows.filter(x=>x.moved===moved&&x.coreSlots===slots);assert.equal(rows.length,9);summary.push({moved,coreSlots:slots,pairedMedianRatio:median(rows.map(x=>x.ratio)),improvedPairs:rows.filter(x=>x.ratio<1).length,pairs:rows.length});}

result.summary=summary;
result.sourcePins={publisher:input.pins.after,structure:parent.sourcePins.structure,generatedFixtureSha256:input.pins.generated,timingCppSha256:sha(code),releaseDefines:['NDEBUG']};
return result;
},['/DNDEBUG']);
}
