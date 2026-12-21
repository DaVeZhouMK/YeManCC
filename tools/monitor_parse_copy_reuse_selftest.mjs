// Count scratch row copies separately from successful bounded staging.
import {runReuseFixture} from './monitor_parse_reuse_selftest.mjs';
const extra=String.raw`
 // 1Hz ordinary worker input; stable contents still need the original stamp
 // and identity checks, but do not need a new scratch copy on a cache hit.
 json copyWork=json::array();
 for(const auto period:{1000u,1500u,2000u,3000u,6000u,60000u}){
  auto rows=simple;while(rows.size()<2048)rows.push_back({"Unused row "+std::to_string(rows.size()),"W",double(rows.size()),0});
  auto data=buffer(rows,period,268,64);Reuse copyOwner;stageCalls=stageBytes=0;
  std::uint64_t workloadCopies=0,workloadBytes=0;bool allValid=true;
  for(unsigned i=0;i<300;++i){
   const auto poll=1700000000ULL+((i*1000u)/period)*period/1000u;put(data,12,poll);
   auto h=std::make_unique<NativeMonitorHw>();rowCopyBytes=rowCopyCalls=0;
   const bool ok=parse(data,*h,&copyOwner);
   workloadCopies+=rowCopyCalls;workloadBytes+=rowCopyBytes;
   allValid=allValid&&ok&&h->sharedOk&&h->producerPollTime==poll&&h->cpuPowerValid;
  }
  check("300 ordinary inputs preserve exact producer time and actual CPU readings",allValid);
#if CURRENT_CONTRACT
  const std::uint64_t expected=0;
  check("staged row and sensor bytes follow distinct producer stamps",stageCalls==300000u/period&&stageBytes==stageCalls*(2048u*316u+64u*268u));
#else
  const std::uint64_t expected=OWNED_BUFFER&&period>=1500?0u:(FAST_COPY?300000u/period:300u);
 #endif
  check("normal workload executes exactly the required bounded scratch copies",workloadCopies==expected&&workloadBytes==expected*2048u*316u);
  copyWork.push_back({{"kind","advancing-polls"},{"periodMs",period},{"calls",300},{"rows",rows.size()},{"stagedCalls",stageCalls},{"stagedBytes",stageBytes},{"rowCopies",workloadCopies},{"rowCopyBytes",workloadBytes}});
 }
 // None of the unsupported/big/no-owner paths gains a live-value shortcut.
 for(unsigned mode=0;mode<4;++mode){
  const auto period=mode==0?1000u:mode==1?0u:3000u;
  auto rows=simple;if(mode==2)while(rows.size()<3400)rows.push_back({"Unused large row","W",1,0});
  auto data=buffer(rows,period);Reuse fallbackOwner;stageCalls=stageBytes=0;
  std::uint64_t copies=0,bytes=0;
  for(unsigned i=0;i<12;++i){rowCopyBytes=rowCopyCalls=0;NativeMonitorHw h;assert(parse(data,h,mode==3?nullptr:&fallbackOwner));copies+=rowCopyCalls;bytes+=rowCopyBytes;}
#if CURRENT_CONTRACT
  const unsigned scratch=mode<2?0:12,staged=12-scratch;
  check("bounded staging and scratch stay exclusive",copies==scratch&&bytes==scratch*rows.size()*316u&&stageCalls==staged&&stageBytes==staged*(rows.size()*316u+32u*268u));
#else
  check("unsupported or absent reuse owner retains its bounded copy path",copies==12&&bytes==12u*rows.size()*316u);
 #endif
  copyWork.push_back({{"kind","fallback"},{"mode",mode},{"calls",12},{"rows",rows.size()},{"stagedCalls",stageCalls},{"stagedBytes",stageBytes},{"rowCopies",copies},{"rowCopyBytes",bytes}});
 }
 // Reused cache records must always describe the scratch bytes actually parsed.
 {
  auto data=buffer(simple,3000);Reuse correctionOwner;NativeMonitorHw old;
  assert(parse(data,old,&correctionOwner));rowCopyBytes=rowCopyCalls=0;NativeMonitorHw same;assert(parse(data,same,&correctionOwner));
  check("unchanged producer rows bypass only the scratch copy",rowCopyCalls==(FAST_COPY?0u:1u)&&capture(old)==capture(same));
  const auto ro=48u+32u*268u;put(data,ro+284,37.0);rowCopyBytes=rowCopyCalls=0;
  NativeMonitorHw correction;assert(parse(data,correction,&correctionOwner));
  check("same-poll CPU value correction forces reparsing through owned or scratch rows",rowCopyCalls==(OWNED_BUFFER?0u:1u)&&correction.packagePower==37.0&&correction.producerPollTime==old.producerPollTime);
  rowCopyBytes=rowCopyCalls=0;NativeMonitorHw correctedRepeat;assert(parse(data,correctedRepeat,&correctionOwner));
  check("corrected source becomes reusable without aliasing live bytes",rowCopyCalls==(FAST_COPY?0u:1u)&&capture(correction)==capture(correctedRepeat));
 }
`;

await runReuseFixture({extra,copy:true});
