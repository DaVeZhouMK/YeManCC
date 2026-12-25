// Production recorder with bounded synthetic traffic, no hardware access.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {trackChild} from './fixtures/monitor_native_publication.mjs';
import {resolveHwinfoBaseline,withHwinfoFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';
import {monitorWorkspaceMsvc} from './fixtures/monitor_workspace_msvc.mjs';
import {createFixtureCaseScratch} from './boot_modes_fixture/harness.mjs';

const currentOnly=process.argv.length===3&&process.argv[2]==='--current-only';
assert(currentOnly||process.argv.length===2,'Only --current-only is supported');
const history=process.env.YMCC_MONITOR_PRESSURE_INPUT||'../../../Build/Tasks/YMCC-Steam-HUD-Probe/monitor-detail-backpressure-20261016';
const expected='18badbd6578526bea651492afa0ec52128096d4cca065115209c1b0953257587';
const prior=currentOnly?null:resolveHwinfoBaseline(path.join(history,'before/monitor_detail_log.h'),expected);
const hash=data=>createHash('sha256').update(data).digest('hex');
const current=fs.readFileSync('native/monitor_detail_log.h');
const baseline=prior?fs.readFileSync(prior):null;
if(baseline)assert.equal(hash(baseline),expected);
const pins={currentOnly,before:baseline?hash(baseline):null,after:hash(current),test:hash(fs.readFileSync(import.meta.filename))};
const explicit=process.env.YMCC_MONITOR_PRESSURE_TASK;
const child=trackChild();
const result=withHwinfoFixtureOutput(explicit,'detail-backpressure',out=>{
 const scratch=explicit?createFixtureCaseScratch(out):null;
 const cwd=scratch?.root??out;
 try{
  const {vc,env}=monitorWorkspaceMsvc(cwd);
  for(const [name,header] of [['previous',baseline],['current',current]]){
   if(!header)continue;
   const text=header.toString('utf8').replace('#pragma once','')
    .replace('#include "../deps/json/json.hpp"','#include "json.hpp"')
    .replace('namespace ymcc::monitordetail {','namespace '+name+' {');
   fs.writeFileSync(path.join(cwd,name+'.h'),text,{flag:'wx'});
  }
const source=String.raw`
#include <windows.h>
#include <future>
#include <chrono>
#include <iostream>
#include <fstream>
#include <vector>
#ifndef CURRENT_ONLY
#include "previous.h"
#endif
#include "current.h"
using json=nlohmann::json;
template<class Q,class L>struct Harness {
 bool enabled=true,reject=false;unsigned submits=0,encodes=0,copies=0,closes=0;
 std::vector<std::function<void()>> jobs;std::vector<std::string>written;Q queue;
 Harness(L l={}):queue({[this]{return enabled;},[this](auto f){++submits;if(reject)return false;jobs.push_back(std::move(f));return true;},[this](auto line){written.emplace_back(line);return true;},[]{return true;},[this]{++closes;}},l){}
 bool sample(std::uint64_t now,const json& cache){auto permit=queue.permit(now);if(!permit)return false;++copies;const auto view=cache;auto row=current::snapshotRecord(view,now,7);++encodes;return queue.offer(row.dump(),*permit);}
 bool tinyRow(std::uint64_t now){auto permit=queue.permit(now);if(!permit)return false;++copies;++encodes;return queue.offer("{}",*permit);}
 void run(){while(!jobs.empty()){auto f=std::move(jobs.front());jobs.erase(jobs.begin());f();}}
 void gate(bool value){enabled=value;queue.gateChanged(value);}
};
#ifndef CURRENT_ONLY
using Old=Harness<previous::Queue,previous::Limits>;
#endif
using New=Harness<current::Queue,current::Limits>;
int main(int argc,char**argv){if(argc!=2)return 3;json checks=json::array(),work=json::object();int failures=0;auto check=[&](const char*name,bool ok){checks.push_back({{"name",name},{"ok",ok}});if(!ok)++failures;};
 const json cache={{"available",true},{"seq",1},{"collectedAt",100000},{"top","{\"cpuPower\":30}"},{"fps","{\"fps\":120}"}};
 {
  current::Limits b;b.queueRows=3;New after(b);
  for(unsigned i=0;i<100;++i)after.sample(i*1000,cache);
#ifndef CURRENT_ONLY
  previous::Limits a;a.queueRows=3;Old before(a);
  for(unsigned i=0;i<100;++i)before.sample(i*1000,cache);
  check("baseline reproduces encoding all 100 records for a stalled three-row queue",before.encodes==100&&before.queue.stats()["pendingRows"]==3);
#endif
  check("full queue is rejected before copying or JSON encoding",after.encodes==3&&after.copies==3);
  check("all skipped full samples remain counted without retaining more data",after.queue.stats()["droppedQueueFull"]==97&&after.queue.stats()["pendingRows"]==3);
  check("backpressure keeps exactly one already-scheduled drain job",after.jobs.size()==1&&after.submits==1);
  after.run();
  std::vector<std::string> expected;
  for(unsigned i=0;i<3;++i)expected.push_back(current::snapshotRecord(cache,i*1000,7).dump());
  check("only the admitted rows reach the sink, in order",after.written==expected);
#ifndef CURRENT_ONLY
  before.run();check("admitted records and original payload text remain byte-identical",before.written==after.written&&after.written.size()==3);
#endif
  check("draining restores the full row and byte budget",after.queue.stats()["pendingRows"]==0&&after.queue.stats()["pendingBytes"]==0);
  check("a subsequent real sample is admitted after pressure clears",after.sample(100000,cache));after.run();check("resumed sample is written once",after.written.size()==4);
#ifdef CURRENT_ONLY
  work["hundredStalledSamples"]={{"afterSnapshotCopies",after.copies-1},{"afterJsonEncodes",after.encodes-1}};
#else
  work["hundredStalledSamples"]={{"beforeSnapshotCopies",before.copies},{"afterSnapshotCopies",after.copies-1},{"beforeJsonEncodes",before.encodes},{"afterJsonEncodes",after.encodes-1}};
#endif
 }
 {
  current::Limits b;b.queueRows=3;New after(b);after.reject=true;
  for(unsigned i=0;i<3;++i)after.tinyRow(i*1000);
  after.reject=false;after.tinyRow(3000);
#ifndef CURRENT_ONLY
  previous::Limits a;a.queueRows=3;Old before(a);before.reject=true;
  for(unsigned i=0;i<3;++i)before.tinyRow(i*1000);before.reject=false;
  before.tinyRow(3000);
  check("baseline reproduces an unscheduled full queue after submit recovers",before.jobs.empty()&&before.queue.stats()["pendingRows"]==3);
#endif
  check("full-queue admission retries scheduling without encoding another sample",after.jobs.size()==1&&after.encodes==3);
  after.run();check("recovered executor drains the original bounded backlog",after.written.size()==3&&after.queue.stats()["pendingRows"]==0);
  check("new data can flow after scheduler rejection and full-queue recovery",after.tinyRow(4000));after.run();check("recovery does not duplicate or lose admitted rows",after.written.size()==4);
 }
 {
  current::Limits l;l.queueRows=2;New h(l);h.reject=true;h.tinyRow(0);h.tinyRow(1000);const auto attempts=h.submits,encodes=h.encodes;
  for(unsigned t=2000;t<3000;t+=10)h.tinyRow(t);
  check("100 rapid pressure attempts use only one 1Hz scheduler retry",h.submits==attempts+1);
  check("rejected scheduling on a full queue does not allocate or encode rows",h.encodes==encodes&&h.queue.stats()["pendingRows"]==2&&h.queue.stats()["droppedQueueFull"]==1);
  h.reject=false;h.tinyRow(3000);h.run();check("a later existing collection tick recovers without a retry timer",h.written.size()==2&&h.queue.stats()["pendingRows"]==0);
 }
 {
  const auto charge=std::string("{}").capacity()+1;current::Limits b;b.queueBytes=2*charge;New after(b);
#ifndef CURRENT_ONLY
  previous::Limits a;a.queueBytes=2*charge;Old before(a);
  for(unsigned i=0;i<10;++i)before.tinyRow(i*1000);
  check("baseline encodes ten samples",before.encodes==10);
#endif
  for(unsigned i=0;i<10;++i)after.tinyRow(i*1000);
  check("exact byte-cap pressure is rejected before encoding",after.encodes==2&&after.queue.stats()["pendingBytes"]==2*charge);
  check("byte-cap skipped samples and strict limit are retained",after.queue.stats()["droppedQueueFull"]==8&&after.queue.stats()["pendingRows"]==2);after.run();check("byte-limited queue recovers all charged memory",after.queue.stats()["pendingBytes"]==0);
 }
 {
  current::Limits l;l.queueRows=2;New h(l);h.reject=true;h.tinyRow(0);h.tinyRow(1000);h.gate(false);const auto submitted=h.submits;const auto encoded=h.encodes;
  h.reject=false;for(unsigned i=2;i<10;++i)h.tinyRow(i*1000);
  check("detail-off produces no encode or retry even under pressure",h.encodes==encoded&&h.submits==submitted);
  h.gate(true);h.tinyRow(10000);h.run();check("gate-off/on cannot replay retired queued snapshots",h.written.empty()&&h.queue.stats()["droppedGate"]==2);
  check("new gate epoch resumes after stale pressure drains",h.tinyRow(11000));h.run();check("only new-epoch snapshot is written",h.written.size()==1);
 }
 {
  std::promise<void> entered,release;auto future=release.get_future().share();std::function<void()> job;bool on=true;unsigned writes=0;current::Limits l;l.queueRows=2;
  current::Queue q({[&]{return on;},[&](auto f){job=std::move(f);return true;},[&](auto){if(++writes==1){entered.set_value();future.wait();}return true;},[]{return true;},[]{}},l);
  auto p=q.permit(0);q.offer("{}",*p);auto sink=std::async(std::launch::async,[&]{job();});entered.get_future().wait();
  auto producer=std::async(std::launch::async,[&]{auto next=q.permit(1000);if(!next||!q.offer("{}",*next))return false;const auto denied=q.permit(2000);return !denied&&q.stats()["pendingRows"]==2;});
  const bool free=producer.wait_for(std::chrono::milliseconds(500))==std::future_status::ready;check("pre-encoding pressure check does not wait on blocked file writer",free);if(free)check("in-flight record stays charged before pre-encoding admission",producer.get());release.set_value();sink.get();if(!free)producer.get();check("writer release drains both records and releases budget",writes==2&&q.stats()["pendingRows"]==0&&q.stats()["pendingBytes"]==0);
 }
 {
  unsigned writes=0;bool flushOk=false;
  std::vector<std::function<void()>> jobs;
  current::Limits limits;limits.queueRows=2;
  current::Queue q({[]{return true;},[&](auto task){jobs.push_back(std::move(task));return true;},
   [&](auto){++writes;if(writes==2)throw std::runtime_error("synthetic IO failure");return writes>2;},
   [&]{return flushOk;},[]{}},limits);
  auto offer=[&](unsigned tick){auto token=q.permit(tick);return token&&q.offer("{}",*token);};
  check("fill the queue before sink IO failures",offer(0)&&offer(1000)&&jobs.size()==1);
  jobs.at(0)();
  auto failed=q.stats();
  check("false and throwing sinks release both rows and bytes",
    failed["droppedIo"]==2&&failed["written"]==0&&failed["pendingRows"]==0&&failed["pendingBytes"]==0);
  check("admission and scheduling recover after IO failure",offer(2000)&&jobs.size()==2);
  check("failed export flush is reported after the queued write",!q.flushForExport()&&writes==3);
  flushOk=true;jobs.at(1)();
  check("a subsequent successful flush never duplicates a written row",
    q.flushForExport()&&writes==3&&q.stats()["written"]==1&&q.stats()["droppedIo"]==2&&q.stats()["pendingBytes"]==0);
 }
#ifdef CURRENT_ONLY
 constexpr bool currentOnly=true;
#else
 constexpr bool currentOnly=false;
#endif
 json result={{"currentOnly",currentOnly},{"ok",failures==0},{"failures",failures},{"checks",checks},{"deterministicWork",work},{"hardwareReads",false},{"newPollingTimers",false},{"cpuUsageMeasured",false},{"installedFilesChanged",false}};std::ofstream(argv[1])<<result.dump(2);std::cout<<"Detailed log backpressure: "<<checks.size()<<" checks, "<<failures<<" failed\n"<<work.dump(2)<<"\n";for(const auto& c:checks)if(!c["ok"].get<bool>())std::cout<<"FAIL "<<c["name"]<<"\n";return failures?2:0;
}
`;

  const stem=path.join(cwd,'pressure'),receipt=path.join(cwd,'RESULT.json');
  fs.writeFileSync(stem+'.cpp',source,{flag:'wx'});
  const deadline=performance.now()+45000;
  function invoke(command,args){
   const timeout=Math.floor(deadline-performance.now());
   assert(timeout>0,'Backpressure compile and execution timeout');
   const run=child.run(command,args,{cwd,env,encoding:'utf8',windowsHide:true,timeout,maxBuffer:2e6});
   assert.ifError(run.error);
   assert.equal(run.status,0,((run.stdout||'')+(run.stderr||'')).slice(-3500));
  }
  invoke(vc,['/nologo','/std:c++20','/utf-8','/EHsc','/O2','/W4',...(currentOnly?['/DCURRENT_ONLY']:[]),
    '/I'+path.resolve('deps/json'),stem+'.cpp','/Fo'+stem+'.obj','/Fe'+stem+'.exe']);
  invoke(stem+'.exe',[receipt]);
  assert.equal(hash(fs.readFileSync('native/monitor_detail_log.h')),pins.after);
  if(prior)assert.equal(hash(fs.readFileSync(prior)),pins.before);
  assert.equal(hash(fs.readFileSync(import.meta.filename)),pins.test);
  assert(fs.statSync(receipt).size<=1024*1024);
  const raw=fs.readFileSync(receipt),r=JSON.parse(raw);
  assert(r.currentOnly===currentOnly&&r.ok&&r.failures===0&&r.checks.length===(currentOnly?29:33)&&r.checks.every(c=>c.ok===true));
  if(explicit){
   fs.writeFileSync(path.join(out,'SOURCE-PINS.json'),JSON.stringify({...pins,receipt:hash(raw)}),{flag:'wx'});
   fs.writeFileSync(path.join(out,'RESULT.json'),raw,{flag:'wx'});
  }
  return {currentOnly,checks:r.checks.length,work:r.deterministicWork};
 }finally{if(!child.pending())scratch?.remove();}
},{retainScratch:child.pending});
console.log(JSON.stringify(result));
