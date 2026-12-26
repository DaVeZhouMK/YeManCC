// Offline production recorder, file caps and export bounds. No app, games or hardware.
import fs from 'node:fs';import path from 'node:path';import {spawnSync} from 'node:child_process';
import {monitorWorkspaceMsvc} from './fixtures/monitor_workspace_msvc.mjs';
import {pinMonitorBuild} from './fixtures/baseline_build_storage.mjs';
import {withHwinfoFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';
let uncertain=false,readerPending=false;
const root=process.cwd();
await withHwinfoFixtureOutput(process.env.YMCC_MONITOR_DETAIL_OUT,'detail-bounds',(out)=>{
 if(fs.readdirSync(out).length||/[%"\r\n]/.test(out))throw Error('Fresh ordinary fixture output required');
 const {vc,env}=monitorWorkspaceMsvc(out);
 // Project only the recorder into a fixture namespace. Keep the real queue,
 // export reader and original recorder compiled alongside it.
 const header=fs.readFileSync(path.join(root,'native/monitor_detail_log.h'),'utf8');
 const begin=header.indexOf('class StrictFile {'),end=header.indexOf('struct QueueDeps {',begin);
 const rename='std::filesystem::rename(active_,backup,ec);';
 const recorder=header.slice(begin,end);
 if(begin<0||end<0||recorder.split(rename).length!==2)throw Error('Recorder rename projection drift');
 const projected=recorder.replace(rename,'probeRename(active_,backup,ec);');
const native=String.raw`
#include <windows.h>
#include <future>
#include <iostream>
#include <vector>
#include <limits>
#include <thread>
#include <chrono>
#include "monitor_detail_log.h"
#include "log_jsonl_boundary.h"
#include "input_capture_log_evidence.h"
#include "monitor_export_state.h"
#include "log_export_evidence.h"
#include "steam_log_export.h"
namespace candidate {
using namespace ymcc::monitordetail;
void probeRename(const std::filesystem::path& src,const std::filesystem::path& dst,std::error_code& ec){
    const auto name=std::filesystem::absolute(dst).wstring();
    const DWORD len=static_cast<DWORD>(name.size()*sizeof(wchar_t));
    const DWORD size=static_cast<DWORD>(sizeof(FILE_RENAME_INFO))+len;
    std::vector<unsigned char> storage(size);
    auto* info=reinterpret_cast<FILE_RENAME_INFO*>(storage.data());
    info->Flags=FILE_RENAME_FLAG_REPLACE_IF_EXISTS|FILE_RENAME_FLAG_POSIX_SEMANTICS;
    info->FileNameLength=len;
    std::memcpy(info->FileName,name.data(),len);
    HANDLE source=CreateFileW(src.c_str(),DELETE,FILE_SHARE_READ|FILE_SHARE_WRITE|FILE_SHARE_DELETE,
                              nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
    if(source==INVALID_HANDLE_VALUE){ec.assign(GetLastError(),std::system_category());return;}
    const bool moved=SetFileInformationByHandle(source,FileRenameInfoEx,info,size)!=FALSE;
    const DWORD code=moved?ERROR_SUCCESS:GetLastError();
    CloseHandle(source);
    ec.assign(code,std::system_category());
}
${projected}
}
using namespace ymcc::monitordetail;
using json=nlohmann::json;
int main(int argc,char**argv){if(argc<2)return 3;
 if(argc==3&&(std::string_view(argv[1])=="--hold"||std::string_view(argv[1])=="--pipe")){
    if(std::string_view(argv[1])=="--pipe"){
        DWORD n=0;
        if(!WriteFile(GetStdHandle(STD_OUTPUT_HANDLE),"O",1,&n,nullptr)||n!=1||
           !WriteFile(GetStdHandle(STD_ERROR_HANDLE),"E",1,&n,nullptr)||n!=1)return 23;
    }
    HANDLE gate=OpenEventA(SYNCHRONIZE,FALSE,argv[2]);
    if(!gate)return 12;
    const DWORD status=WaitForSingleObject(gate,5000);CloseHandle(gate);
    return status==WAIT_OBJECT_0?0:13;
 }
 const std::filesystem::path root=argv[1];std::filesystem::create_directories(root);int failures=0;bool backupOverlapRotated=false;unsigned launchedChildren=0,terminalChildren=0;json checks=json::array();auto check=[&](const char* name,bool ok){checks.push_back({{"name",name},{"ok",ok}});if(!ok){++failures;std::cerr<<"FAIL "<<name<<"\n";}};
{
 // Exit only this isolated writer, without unwinding its stream destructors.
 const auto p=root/"exit-current.log",q=root/"exit-flushed.log",r=root/"exit-control.log";
 const auto row=[](size_t n){return std::string("{\"s\":\"")+std::string(n-9,'x')+"\"}";};
 const auto block=row(32768),first=block+"\n";
 // Synthetic UTF-8 boundary: first byte of a three-byte character at byte 4096.
 const auto legacyPath=root/"exit-utf8-4k.log",modernPath=root/"exit-utf8-current.log";
 auto mixed=row(4608);mixed.replace(4095,3,"\xe4\xb8\xad");
 if(argc==3&&std::string_view(argv[2])=="--writer-exit"){
    std::ofstream legacy(legacyPath,std::ios::binary);
    StrictFile modern([&]{return modernPath;});
    if(!legacy.rdbuf()->pubsetbuf(nullptr,4096)||!modern.append(mixed,0))return 20;
    legacy<<mixed<<'\n';
    if(!legacy)return 21;
    StrictFile current([&]{return p;}),published([&]{return q;});
    for(auto* owner:{&current,&published}){
       if(!owner->append(block,0)||!owner->append(block,0)||!owner->append("{}",0))return 7;
       if(owner->bufferEvidence().at("boundaryFlushOk")!=1)return 8;
    }
    if(!published.flush())return 9;
    std::ofstream control(r,std::ios::binary);
    if(!control.rdbuf()->pubsetbuf(nullptr,4096))return 10;
    for(unsigned n:{4611u,4631u,4631u})control<<row(n)<<'\n';
    if(!control)return 11;
    ExitProcess(73);
 }
 const auto read=[](const auto& file){std::ifstream in(file,std::ios::binary);return std::string(std::istreambuf_iterator<char>(in),{});};
 const auto cut=read(r);
 const auto fragment=mixed.substr(0,4096);
 const auto visible=read(modernPath);
 check("4K writer exit splits a UTF-8 scalar",json::accept(mixed)&&read(legacyPath)==fragment&&
       static_cast<unsigned char>(fragment.back())==0xe4&&!json::accept(fragment));
 check("current writer exit exposes no split UTF-8 scalar",std::filesystem::exists(modernPath)&&
       (visible.empty()||visible==mixed+"\n"));
 StrictFile nextUtf8([&]{return legacyPath;});
 const bool resumed=nextUtf8.append("{}",1000);nextUtf8.close();
 check("successor separates but does not rewrite torn UTF-8",resumed&&read(legacyPath)==fragment+"\n{}\n"&&
       nextUtf8.tailSeparatorEvidence()["accepted"]==1&&nextUtf8.tailSeparatorEvidence()["last"]["offsetBytes"]==4096);
 check("writer exit retains flushed boundary, no partial next row",read(p)==first);
 check("explicit stream flush before writer exit retains all rows",read(q)==first+first+"{}\n");
 check("4K control exit leaves exact interrupted third row",cut==row(4611)+"\n"+row(4631)+"\n"+row(4631).substr(0,3046));
 StrictFile clean([&]{return p;}),repair([&]{return r;});
 const bool appended=clean.append("{}",1000)&&repair.append("{}",1000);
 clean.close();repair.close();
 check("successor appends directly after intact boundary",appended&&read(p)==first+"{}\n"&&clean.tailSeparatorEvidence().at("accepted")==0);
 check("successor exposes one separator after interrupted control",appended&&read(r)==cut+"\n{}\n"&&
       repair.tailSeparatorEvidence().at("accepted")==1&&repair.tailSeparatorEvidence().at("last").at("offsetBytes")==12288);
}
struct Harness{bool enabled=false,reject=false;std::vector<std::function<void()>>jobs;std::vector<std::string>written;int flushes=0,closes=0;Queue queue;Harness(Limits l={}):queue({[this]{return enabled;},[this](auto f){if(reject)return false;jobs.push_back(std::move(f));return true;},[this](auto line){written.emplace_back(line);return true;},[this]{++flushes;return true;},[this]{++closes;}},l){}void set(bool v){enabled=v;queue.gateChanged(v);}bool send(std::uint64_t now,std::string line="{}"){auto p=queue.permit(now);return p&&queue.offer(std::move(line),*p);}void run(){while(!jobs.empty()){auto f=std::move(jobs.front());jobs.erase(jobs.begin());f();}}};
{
 Harness h;check("detail off grants no permit, queues no work and writes nothing",!h.send(0)&&h.jobs.empty()&&h.written.empty());h.queue.gateChanged(false);check("repeated default-off state schedules no close/file job",h.jobs.empty());h.set(true);check("first detailed sample accepted",h.send(0));bool throttled=true;for(int i=100;i<1000;i+=100)throttled=throttled&&!h.send(i);check("100ms curve updates cannot increase 1Hz diagnostic sampling",throttled);check("next second can sample",h.send(1000));check("one pending pool job drains multiple rows",h.jobs.size()==1);h.run();check("both admitted rows reach sink",h.written.size()==2);check("all queue memory released after drain",h.queue.stats()["pendingBytes"]==0&&h.queue.stats()["pendingRows"]==0);
}
{
 Limits l;l.queueRows=3;Harness h(l);h.set(true);for(int n=0;n<100;++n)h.send(n*1000);check("row cap is strict during a stalled executor",h.queue.stats()["pendingRows"]==3&&h.jobs.size()==1);check("queue-full drops are visible",h.queue.stats()["droppedQueueFull"]==97);h.run();check("stall recovery writes only bounded retained rows",h.written.size()==3);
}
{
 Limits l;l.queueRows=16;l.queueBytes=80;Harness h(l);h.set(true);for(int n=0;n<10;++n)h.send(n*1000,std::string(24,'x'));check("memory cap accounts string capacity, not just payload length",h.queue.stats()["pendingBytes"].get<size_t>()<=80&&h.queue.stats()["droppedQueueFull"].get<size_t>()>0);
 auto full=h.queue.stats();const auto sample=h.queue.stats(false);
 const json limits={{"sampleIntervalMs",1000},{"recordMaxBytes",32768},{"queueMaxBytes",80},{"queueMaxRows",16},{"fileMaxBytes",2097152},{"retainedFileCount",2}};
 bool fullLimits=true;bool sampleOmitsLimits=true;
 for(const auto& [key,value]:limits.items()){fullLimits=fullLimits&&full.contains(key)&&full.at(key)==value;sampleOmitsLimits=sampleOmitsLimits&&!sample.contains(key);full.erase(key);}
 check("full stats retain actual queue limits, including a configured override",fullLimits);
 check("sample stats omit only fixed limits, keeping pending rows and queue drops",sampleOmitsLimits&&sample==full&&sample.at("pendingRows").get<size_t>()>0&&sample.at("droppedQueueFull").get<size_t>()>0);
 h.run();check("byte budget returns to zero",h.queue.stats()["pendingBytes"]==0);
 Harness huge(l);huge.set(true);std::string reserved="{}";reserved.reserve(1024*1024);check("a small row cannot smuggle an oversized reserved buffer into the queue",!huge.send(0,std::move(reserved))&&huge.queue.stats()["pendingBytes"]==0);
}
{
 Limits l;l.recordBytes=32;Harness h(l);h.set(true);check("oversized row is rejected without a pool job",!h.send(0,std::string(32,'x'))&&h.jobs.empty()&&h.queue.stats()["droppedOversize"]==1);
}
{
 Harness h;h.set(true);h.send(0);h.send(1000);const auto old=h.queue.permit(2000);h.set(false);h.set(true);check("an in-progress encoder from an earlier gate epoch cannot re-enter",old&&!h.queue.offer("{}",*old));h.run();check("off-on does not replay queued pre-off samples",h.written.empty()&&h.queue.stats()["droppedGate"]==3);check("off edge closes on executor only",h.closes==1);h.send(3000);h.run();check("fresh records work after re-enable",h.written.size()==1);
}
{
 Harness h;h.set(true);h.reject=true;h.send(0);check("pool rejection is bounded and observable",h.queue.stats()["pendingRows"]==1&&h.queue.stats()["submitFailures"]==1&&h.jobs.empty());h.reject=false;h.send(1000);h.run();check("a later allowed sample recovers a failed schedule",h.written.size()==2&&h.queue.stats()["pendingRows"]==0);
}
{
 Harness h;h.set(true);h.send(0);check("export drains and flushes on its caller worker",h.written.empty());const bool flushed=h.queue.flushForExport();check("export includes the pending partial batch",flushed&&h.written.size()==1&&h.flushes==1);h.send(1000);check("export cannot duplicate the already queued pool job",h.jobs.size()==1);h.run();check("queued worker after export does not double-write",h.written.size()==2);
}
{
 int flushes=0,captures=0;
 Queue q({[]{return true;},[](auto){return false;},[](auto line){return line!="failed";},[&]{return ++flushes==2;},[]{}});
 const SampleKey sample{9007199254740993ULL,2,3,4,5};
 const auto first=q.permit(0),second=q.permit(1000);
 check("both samples admitted",first&&second&&q.offer("written",*first,sample)&&q.offer("failed",*second,SampleKey{1,2,3,8,9}));
 std::optional<SampleKey> lastWritten;
 const bool early=q.flushForExport(&lastWritten);
 const bool source=q.withExportSourceBoundary([&]{++captures;});
 check("failed initial flush remains distinct from successful source-open flush",!early&&source&&flushes==2&&captures==1);
 check("failed append does not replace last successful sample",lastWritten&&lastWritten->evidence()==sample.evidence());
 const auto third=q.permit(2000);
 check("unkeyed sample admitted",third&&q.offer("unkeyed",*third));
 q.flushForExport(&lastWritten);
 check("successful unkeyed append clears the earlier sample",!lastWritten);
}
{
 Harness h;h.set(true);h.send(0);h.queue.requestClose();check("idle close drains pending records on the executor",h.written.empty()&&h.closes==0);h.run();check("idle close preserves the detailed gate for later samples",h.written.size()==1&&h.closes==1&&h.send(1000));h.run();check("logging resumes after an idle batch close",h.written.size()==2);
}
{
 std::promise<void> entered,release;auto releaseFuture=release.get_future().share();std::function<void()>job;bool enabled=true;Limits l;l.queueRows=2;
 Queue q({[&]{return enabled;},[&](auto f){job=std::move(f);return true;},[&](auto){entered.set_value();releaseFuture.wait();return true;},[]{return true;},[]{}},l);
 auto p=q.permit(0);q.offer("{}",*p);auto sink=std::async(std::launch::async,[&]{job();});entered.get_future().wait();
 auto producer=std::async(std::launch::async,[&]{auto p1=q.permit(1000);const bool accepted=q.offer("{}",*p1);auto p2=q.permit(2000);const bool refused=!p2 || !q.offer("{}",*p2);return accepted&&refused;});
 const bool producerFree=producer.wait_for(std::chrono::milliseconds(500))==std::future_status::ready;check("blocked disk sink does not block the monitor producer",producerFree);if(producerFree)check("in-flight row remains charged against the row budget",producer.get());
 // Switch gate off before releasing, so the second queued row is discarded.
 enabled=false;q.gateChanged(false);release.set_value();sink.get();if(!producerFree)producer.get();check("stalled-write recovery releases memory and drops retired samples",q.stats()["pendingRows"]==0&&q.stats()["pendingBytes"]==0);
}
{
 bool on=true;std::vector<std::function<void()>>jobs;Queue q({[&]{return on;},[&](auto f){jobs.push_back(std::move(f));return true;},[](auto){return false;},[]{return true;},[]{}});auto p=q.permit(0);q.offer("{}",*p);jobs.front()();check("I/O failure drops diagnostics and releases its entire budget",q.stats()["droppedIo"]==1&&q.stats()["pendingBytes"]==0);
}
{
 using namespace ymcc::logexport;
 const auto source=root/"monitor-detail.log", target=root/"monitor-staged.log";
 const auto bytes=[](const auto& path){std::ifstream in(path,std::ios::binary);return std::string(std::istreambuf_iterator<char>(in),{});};
 const std::string oldRow="{\"value\":\""+std::string(72,'a')+"\"}", newRow="{\"value\":\""+std::string(72,'b')+"\"}";
 Limits l;l.fileBytes=128;l.recordBytes=100;l.flushRows=16;l.flushMs=5000;
 StrictFile file([&]{return source;},l);
 std::promise<void> insideWrite, releaseWrite, captureRequested;
 auto release=releaseWrite.get_future();
 Queue q({[]{return true;},[](auto){return true;},[&](std::string_view row){
     if(row==oldRow){insideWrite.set_value();release.wait();}
     return file.append(row,0);
 },[&]{return file.flush();},[&]{file.close();}},l);
 auto first=q.permit(0);check("monitor row queues before concurrent export",first&&q.offer(oldRow,*first));
 auto writer=std::async(std::launch::async,[&]{q.drain();});insideWrite.get_future().wait();
 bool rotatedBeforeCopy=false;
 const SnapshotSourceSync sync=[&](const auto& capture){
     captureRequested.set_value();
     const bool flushed=q.withExportSourceBoundary(capture);
     auto second=q.permit(1000);
     const bool queued=second&&q.offer(newRow,*second);
     auto rotation=std::async(std::launch::async,[&]{q.flushForExport();});rotation.get();
     rotatedBeforeCopy=queued&&file.rotations()==1&&bytes(source)==newRow+"\n";
     return flushed;
 };
 SnapshotCopyEvidence observed;DWORD error=0;
 auto exporting=std::async(std::launch::async,[&]{return snapshotSharedLog(source,target,error,0,&observed,&sync);});
 captureRequested.get_future().wait();
 check("export waits for current writer before opening the file",exporting.wait_for(std::chrono::milliseconds(100))==std::future_status::timeout);
 releaseWrite.set_value();writer.get();const bool copied=exporting.get();
 check("local writer rotates with a live export handle after the lock is released",rotatedBeforeCopy);
 check("snapshot reads the flushed old file through rotation, never the new active file",copied&&error==0&&bytes(target)==oldRow+"\n"&&observed.sourceBytesAtOpen==oldRow.size()+1&&snapshotCopyEvidence(observed)["monitorWriterBoundary"]=="captured-under-writer-lock");
 file.close();
 const auto prior=root/"prior-tail.log", priorTarget=root/"prior-tail-staged.log";
 {std::ofstream out(prior,std::ios::binary);out<<"{}\n{";}
 const SnapshotSourceSync noWrite=[&](const auto& capture){return q.withExportSourceBoundary(capture);};
 check("synchronized export retains existing partial tail byte for byte",snapshotSharedLog(prior,priorTarget,error,0,&observed,&noWrite)&&bytes(prior)=="{}\n{"&&bytes(priorTarget)==bytes(prior)&&stagedFileEvidence(priorTarget,"monitor-detail.log")["partialOrInvalidTrailingRecord"]==true);
 Queue failing({[]{return false;},[](auto){return false;},[](auto){return false;},[]{return false;},[]{}});
 const SnapshotSourceSync failedFlush=[&](const auto& capture){return failing.withExportSourceBoundary(capture);};
 check("flush failure preserves the normal best-effort copy and is reported",snapshotSharedLog(prior,root/"flush-failed.log",error,0,&observed,&failedFlush)&&bytes(root/"flush-failed.log")==bytes(prior)&&snapshotCopyEvidence(observed)["monitorWriterBoundary"]=="flush-failed");
 check("open failure retains the original Win32 error without creating a destination",!snapshotSharedLog(root/"missing.log",root/"missing-staged.log",error,0,&observed,&noWrite)&&error==ERROR_FILE_NOT_FOUND&&!std::filesystem::exists(root/"missing-staged.log")&&snapshotCopyEvidence(observed)["monitorWriterBoundary"]=="source-open-failed");
 check("unrelated shared copies retain their original observation shape",snapshotSharedLog(prior,root/"unrelated-staged.log",error,0,&observed)&&bytes(root/"unrelated-staged.log")==bytes(prior)&&!snapshotCopyEvidence(observed).contains("monitorWriterBoundary"));
}
{
 Limits l;l.fileBytes=256;l.recordBytes=128;l.flushRows=4;l.flushMs=5000;const auto path=root/"rotation.log";StrictFile file([&]{return path;},l);bool bounded=true;
 for(int n=0;n<100;++n){const auto line=json({{"seq",n},{"value",std::string(20,'v')}}).dump();bounded=bounded&&file.append(line,n*1000);file.flush();for(const auto& p:{path,std::filesystem::path(path.wstring()+L".1")})if(std::filesystem::exists(p))bounded=bounded&&std::filesystem::file_size(p)<=256;}
 file.close();check("active+one backup rotate before either file crosses its hard cap",bounded&&file.rotations()>0);size_t files=0,bytes=0;bool jsonl=true;for(const auto& p:{path,std::filesystem::path(path.wstring()+L".1")})if(std::filesystem::exists(p)){++files;bytes+=std::filesystem::file_size(p);std::ifstream in(p);std::string line;while(std::getline(in,line))jsonl=jsonl&&!json::parse(line,nullptr,false).is_discarded();}
 check("rotation retains exactly two bounded files with intact JSON rows",files==2&&bytes<=512&&jsonl);
}
{
 Limits l;l.fileBytes=128;l.recordBytes=64;const auto path=root/"rotation-blocked.log";{std::ofstream out(path);out<<std::string(120,'x');}auto backup=path;backup+=L".1";std::filesystem::create_directories(backup);{std::ofstream out(backup/"owned-obstacle");out<<"fixture";}
 StrictFile file([&]{return path;},l);bool refused=true;for(int n=0;n<10;++n)refused=refused&&!file.append("{\"sample\":1}",n*1000);file.close();check("failed backup replacement never permits unbounded appends",refused&&std::filesystem::file_size(path)==120&&file.failures()>0);auto failureFacts=file.failureEvidence();check("bounded first-last IO evidence retains real stage/code without paths",failureFacts["observed"]==true&&failureFacts["first"]["tick"]==0&&failureFacts["last"]["tick"]==9000&&failureFacts["first"]["stage"]=="active-rename"&&failureFacts["last"]["errorCodeObserved"]==true&&failureFacts["sourcePathsIncluded"]==false);
}
{
 // Independent StrictFile owners sharing the active path: no artificial
 // deny-delete handle. This models overlap, not the identity of a field owner.
 const auto active=root/"writer-overlap.log",backup=root/"writer-overlap.log.1";
 const auto read=[](const auto& p){std::ifstream in(p,std::ios::binary);return std::string(std::istreambuf_iterator<char>(in),{});};
 Limits limits;limits.fileBytes=128;limits.recordBytes=128;
 StrictFile older([&]{return active;},limits),newer([&]{return active;},limits);
 const std::string original=std::string(117,' ')+"{}",sample="{\"seq\":99}";
 check("first writer flushes without releasing the active stream",older.append(original,0)&&older.flush()&&read(active)==original+"\n");
 std::uint64_t tick=42698609;
 Queue next({[]{return true;},[](auto){return true;},[&](std::string_view row){return newer.append(row,tick);},
             [&]{return newer.flush();},[&]{newer.close();}},limits);
 auto submit=[&]{
    const auto permit=next.permit(tick);
    if(!permit||!next.offer(sample,*permit))return false;
    next.drain();return true;
 };
 bool admitted=true;
 for(unsigned i=0;i<9;i++){
    // Synthetic spacing with the same first/last ticks as the ROG receipt.
    tick=42698609+8125*i/8;
    admitted&=submit();
 }
 const auto evidence=newer.failureEvidence(),during=next.stats();
 std::cout<<"active stream overlap failures="<<newer.failures()<<" droppedIo="<<during["droppedIo"]<<" "<<evidence.dump()<<"\n";
 check("active stream overlap reports sharing violation at both ends",admitted&&newer.failures()==9&&
       evidence["first"]["errorCode"]==ERROR_SHARING_VIOLATION&&evidence["last"]["errorCode"]==ERROR_SHARING_VIOLATION&&
       evidence["first"]["stage"]=="active-rename"&&evidence["last"]["stage"]=="active-rename"&&
       evidence["first"]["tick"]==42698609&&evidence["last"]["tick"]==42706734);
 check("nine refused appends drain without overwriting the active log",during["accepted"]==9&&during["written"]==0&&
       during["droppedIo"]==9&&during["pendingRows"]==0&&read(active)==original+"\n"&&!std::filesystem::exists(backup));
 older.close();tick+=1000;
 const bool retried=submit()&&newer.flush();newer.close();
 const auto after=next.stats();
 check("next sample rotates after old writer closes without replaying the nine dropped rows",retried&&
       after["accepted"]==10&&after["written"]==1&&after["droppedIo"]==9&&newer.rotations()==1&&
       newer.failures()==9&&read(active)==sample+"\n"&&read(backup)==original+"\n");
}
{
 // Only launch this offline fixture. The child never opens either log;
 // vary inheritance while holding the parent writer open through creation.
 for(int variant:{0,1,2,3,4,5}){
    // ROG/Win5 report launch uses DETACHED_PROCESS. The console mode is
    // independent of the inherited handle list; test both with private children.
    const bool detached=variant>=4;
    const int mode=detached?(variant==4?1:3):variant;
    const auto launchCheck=[&](const char* label,bool ok){
        const auto key=std::string(detached?"detached ":"")+label;
        check(key.c_str(),ok);
    };
    const bool limited=mode==3,withPipe=limited||mode==1;
    const BOOL inherit=mode!=0;
    const bool closedFirst=mode==2;
    const auto readLog=[](const auto& path){std::ifstream in(path,std::ios::binary);return std::string(std::istreambuf_iterator<char>(in),{});};
    const auto log=root/(detached?(limited?"detach-list.log":"detach-on.log"):limited?"inherit-list.log":closedFirst?"inherit-closed.log":inherit?"inherit-on.log":"inherit-off.log");
    const auto name=std::string("Local\\YMCCMonitorGate-")+std::to_string(GetCurrentProcessId())+"-"+std::to_string(variant);
    const auto gate=CreateEventA(nullptr,TRUE,FALSE,name.c_str());
    if(!gate||GetLastError()==ERROR_ALREADY_EXISTS)return 14;
    Limits limits;limits.fileBytes=128;limits.recordBytes=128;
    StrictFile owner([&]{return log;},limits);
    const auto prior=std::string(117,' ')+"{}";
    const bool seeded=owner.append(prior,0)&&owner.flush();
    wchar_t image[MAX_PATH]={};
    const auto length=GetModuleFileNameW(nullptr,image,MAX_PATH);
    if(!length||length>=MAX_PATH)return 15;
    std::wstring command=L"\""+std::wstring(image)+L"\" --hold "+std::wstring(name.begin(),name.end());
    // Compare broad inheritance to a single output pipe allowlist. This
    // is a fixture control, not the production runCapture launcher.
    STARTUPINFOEXW ex{};auto& si=ex.StartupInfo;si.cb=limited?sizeof(ex):sizeof(si);
    PROCESS_INFORMATION pi{};HANDLE reader=nullptr,writer=nullptr;
    std::vector<unsigned char> attributes;
    if(withPipe){
        command.replace(command.find(L" --hold "),8,L" --pipe ");
        SECURITY_ATTRIBUTES sa{sizeof(sa),nullptr,TRUE};
        if(!CreatePipe(&reader,&writer,&sa,0)||!SetHandleInformation(reader,HANDLE_FLAG_INHERIT,0))return 24;
        si.dwFlags=STARTF_USESTDHANDLES;si.hStdOutput=si.hStdError=writer;
    }
    if(limited){
        SIZE_T bytes=0;
        InitializeProcThreadAttributeList(nullptr,1,0,&bytes);
        if(!bytes||bytes>65536)return 25;
        attributes.resize(bytes);
        ex.lpAttributeList=reinterpret_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(attributes.data());
        if(!InitializeProcThreadAttributeList(ex.lpAttributeList,1,0,&bytes))return 26;
        if(!UpdateProcThreadAttribute(ex.lpAttributeList,0,PROC_THREAD_ATTRIBUTE_HANDLE_LIST,
                &writer,sizeof(writer),nullptr,nullptr))return 27;
    }
    // Scaled input-capture rotation: actual JSONL open, MoveFileEx and
    // retry counters. Only the clock and threshold are synthetic.
    const auto input=root/("input-"+std::to_string(variant)+".jsonl");
    auto prev=input;prev+=L".prev";
    const std::string old="{\"old\":1}\n",crossed=prior+"\n",next="{\"input\":2}\n";
    {std::ofstream out(prev,std::ios::binary);out<<old;}
    std::ofstream capture;
    std::uint64_t opened=0;
    const auto reopen=[&]{return ymcc::logging::openJsonLineAppend(capture,input,nullptr,nullptr,nullptr,16384,&opened);};
    if(!reopen()||opened!=0||!(capture<<crossed<<std::flush))return 22;
    ymcc::logging::CaptureLogFailureEvidence evidence;
    if(closedFirst){owner.close();capture.close();}
    const bool started=CreateProcessW(image,command.data(),nullptr,nullptr,inherit,
        (detached?DETACHED_PROCESS:CREATE_NO_WINDOW)|(limited?EXTENDED_STARTUPINFO_PRESENT:0),nullptr,nullptr,&si,&pi)!=0;
    if(limited)DeleteProcThreadAttributeList(ex.lpAttributeList);
    if(withPipe)CloseHandle(writer);
    if(!started)return 16;
    ++launchedChildren;
    CloseHandle(pi.hThread);
    owner.close();
    const bool rotated=owner.append("{\"next\":1}",1000);owner.close();
    if(capture.is_open())capture.close();
    const bool moved=!capture.fail()&&MoveFileExW(input.c_str(),prev.c_str(),MOVEFILE_REPLACE_EXISTING);
    const DWORD moveError=moved?0:GetLastError();
    evidence.observeRotation(446546,!capture.fail(),moved,moveError);
    bool intact=reopen()&&opened==(moved?0:crossed.size())&&bool(capture<<next<<std::flush);
    capture.close();
    intact=intact&&!capture.fail()&&readLog(input)==(moved?next:crossed+next)&&readLog(prev)==(moved?crossed:old);
    // Same held child, synthetic writer ticks; not a real export duration.
    const auto errorAtFirst=owner.failureEvidence();
    const bool firstRefusal=mode==1&&owner.failures()==1&&owner.rotations()==0&&errorAtFirst["last"]["stage"]=="active-rename"&&
        errorAtFirst["last"]["errorCode"]==ERROR_SHARING_VIOLATION&&readLog(log)==prior+"\n";
    unsigned attempts=1;
    bool repeated=true;
    if(mode==1&&!rotated){
        for(unsigned i=1;i<9;++i){
            const auto now=1000ULL+i*8125ULL/8;
            const bool accepted=owner.append("{\"next\":1}",now);
            owner.close();++attempts;
            const auto observed=owner.failureEvidence();
            repeated=repeated&&!accepted&&owner.failures()==attempts&&owner.rotations()==0&&
                observed["first"]==errorAtFirst["first"]&&observed["last"]["tick"]==now&&
                observed["last"]["stage"]=="active-rename"&&
                observed["last"]["errorCode"]==ERROR_SHARING_VIOLATION&&readLog(log)==prior+"\n";
        }
    }
    const bool live=WaitForSingleObject(pi.hProcess,0)==WAIT_TIMEOUT;
    SetEvent(gate);
    DWORD exitCode=0;
    const DWORD waited=WaitForSingleObject(pi.hProcess,6500);
    if(waited!=WAIT_OBJECT_0){
        std::cerr<<"Unconfirmed fixture child termination; wait="<<waited<<"\n";
        return 28;
    }
    ++terminalChildren;
    const bool retired=GetExitCodeProcess(pi.hProcess,&exitCode)&&exitCode==0;
    CloseHandle(pi.hProcess);CloseHandle(gate);
    if(withPipe){
        char out[2]{};DWORD available=0,n=0;
        const bool delivered=retired&&PeekNamedPipe(reader,nullptr,0,nullptr,&available,nullptr)&&available==2&&
            ReadFile(reader,out,2,&n,nullptr)&&n==2&&std::string_view(out,2)=="OE";
        CloseHandle(reader);
        launchCheck(limited?"allowlist delivers both output streams":"broad inheritance delivers both output streams",delivered);
    }
    std::cout<<"input rotation "<<variant<<" moved="<<moved<<" error="<<moveError<<"\n";
    if(!moved){
        intact=intact&&mode==1&&moveError==ERROR_SHARING_VIOLATION&&!evidence.rotationDue(447545)&&
            evidence.rotationDue(447546)&&retired&&MoveFileExW(input.c_str(),prev.c_str(),MOVEFILE_REPLACE_EXISTING);
        if(intact){
            evidence.observeRotation(447546,true,true,0);
            intact=readLog(prev)==crossed+next&&reopen()&&opened==0&&bool(capture<<"{}\n");
            capture.close();intact=intact&&!capture.fail()&&readLog(input)=="{}\n";
        }
    }
    const auto stats=evidence.snapshot(false,true).rotation;
    launchCheck(limited?"capture pipe-only immediate rotation":mode==0?"capture no inheritance":mode==1?"capture inherited writer preserves overflow and retries":"capture preclosed writer",
        live&&retired&&intact&&stats.replaced==1&&stats.replaceFailures==(moved?0u:1u)&&!stats.retryDelayed);
    const auto error=owner.failureEvidence();
    std::cout<<"inheritance "<<variant<<" rotated="<<rotated<<" last="<<error["last"].dump()<<"\n";
    launchCheck(limited?"allowlist child held through rename":closedFirst?"closed writer before inheriting child launch":inherit?"inheriting child held through rename":"non-inheriting child held through rename",seeded&&live&&retired);
    launchCheck(limited?"allowlist allows immediate rotation":closedFirst?"closed writer allows immediate rotation":inherit?"inheritance control preserves original on sharing refusal":"no inheritance allows immediate rotation",
       rotated?owner.rotations()==1&&owner.failures()==0:
        firstRefusal);
    if(mode==1){
        launchCheck("single child overlap has consistent attempt history",live&&retired&&repeated&&
            (rotated?attempts==1&&owner.failures()==0:attempts==9&&owner.failures()==9));
        std::cout<<"single child attempts="<<attempts<<" failed="<<owner.failures()<<"\n";
    }
    const bool ok=rotated||owner.append("{\"next\":1}",attempts==9?10125:2000);owner.close();
    auto saved=log;saved+=L".1";
    launchCheck(limited?"allowlist preserves both generations":closedFirst?"preclosed writer preserves both generations":inherit?"writer recovers after inheriting child exits":"no-inherit control needs no retry",ok&&owner.rotations()==1&&
        readLog(saved)==prior+"\n"&&readLog(log)=="{\"next\":1}\n");
 }
}
{
 // SD counts and the +953/+1000 ms endpoints are field observations.
 // Earlier failure ticks are synthetic, not reconstructed from the exports.
 using Evidence=ymcc::logging::CaptureLogFailureEvidence;
 for(unsigned count:{3u,8u}){
    const auto path=root/("input-retries-"+std::to_string(count)+".jsonl");
    auto previous=path;previous+=L".prev";
    const auto read=[](const auto& p){std::ifstream in(p,std::ios::binary);return std::string(std::istreambuf_iterator<char>(in),{});};
    std::string expected="{\"seed\":1}\n";
    {std::ofstream out(path,std::ios::binary);out<<expected;}
    {std::ofstream out(previous,std::ios::binary);out<<"{}\n";}
    const auto guard=CreateFileW(path.c_str(),GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_WRITE,
        nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
    if(guard==INVALID_HANDLE_VALUE)return 29;
    Evidence evidence;
    const std::uint64_t last=count==3?33208859:31071968;
    const auto append=[&](std::uint64_t tick){
        std::ofstream stream;std::uint64_t bytes=0;
        if(!ymcc::logging::openJsonLineAppend(stream,path,nullptr,nullptr,nullptr,16384,&bytes)||bytes!=expected.size())return false;
        const auto line=json{{"t",tick}}.dump()+"\n";
        stream<<line;stream.close();expected+=line;
        return !stream.fail()&&read(path)==expected;
    };
    bool ok=true;
    for(unsigned i=0;i<count;++i){
        const auto now=last-1000*(count-1-i);
        if(!evidence.rotationDue(now)){ok=false;break;}
        const bool moved=MoveFileExW(path.c_str(),previous.c_str(),MOVEFILE_REPLACE_EXISTING)!=0;
        const DWORD error=moved?0:GetLastError();
        evidence.observeRotation(now,true,moved,error);
        if(moved||error!=ERROR_SHARING_VIOLATION||!append(now)||read(previous)!="{}\n"||
           evidence.rotationDue(now+953)||!append(now+953)||evidence.rotationDue(now+999)){
            ok=false;break;
        }
    }
    CloseHandle(guard);
    const auto before=evidence.snapshot(false,true).rotation;
    ok=ok&&before.retryDelayed&&before.replaceFailures==count&&before.lastFailureTick==last&&
       evidence.rotationDue(last+1000)&&MoveFileExW(path.c_str(),previous.c_str(),MOVEFILE_REPLACE_EXISTING);
    if(ok){
        evidence.observeRotation(last+1000,true,true,0);
        ok=read(previous)==expected;expected.clear();
        ok=ok&&append(last+1000);
    }
    const auto report=Evidence::describe(evidence.snapshot(false,true),GetCurrentProcessId());
    const auto& rotation=report.at("rotationV1");
    check(count==3?"three blocked moves preserve SD retry boundary":"eight blocked moves preserve SD retry boundary",
        ok&&rotation.at("replaced")==1&&rotation.at("replaceFailures")==count&&rotation.at("lastAttemptFailed")==false&&
        rotation.at("lastFailure")==json{{"stage","replace"},{"tickMs",last},{"win32Error",32}}&&report.at("failureObservations")==0);
 }
}
{
 // Isolate the reader's filename from the export callback and writer state.
 for(int role=0;role<3;++role){
    const auto active=root/("reader-control-"+std::to_string(role)+".log");
    auto backup=active;backup+=L".1";
    const auto read=[](const auto& p){std::ifstream in(p,std::ios::binary);return std::string(std::istreambuf_iterator<char>(in),{});};
    const std::string original=std::string(117,' ')+"{}\n",prior="{\"old\":true}\n",row="{\"sample\":2}";
    {std::ofstream out(active,std::ios::binary);out<<original;}
    {std::ofstream out(backup,std::ios::binary);out<<prior;}
    Limits limits;limits.recordBytes=64;limits.fileBytes=128;
    StrictFile file([&]{return active;},limits);
    const auto reader=CreateFileW((role==0?active:backup).c_str(),GENERIC_READ,
        FILE_SHARE_READ|FILE_SHARE_WRITE|FILE_SHARE_DELETE,nullptr,OPEN_EXISTING,
        FILE_ATTRIBUTE_NORMAL|FILE_FLAG_SEQUENTIAL_SCAN,nullptr);
    if(reader==INVALID_HANDLE_VALUE)return 17;
    if(role==2&&!CloseHandle(reader))return 18;
    const bool rotated=file.append(row,1000);file.close();
    bool stable=true;
    if(role!=2){
        char buf[128]{};DWORD n=0;
        stable=ReadFile(reader,buf,sizeof(buf),&n,nullptr)&&std::string(buf,n)==(role==0?original:prior);
        if(!CloseHandle(reader))return 19;
    }
    const auto failure=file.failureEvidence();
    std::cout<<"reader-control "<<role<<" rotated="<<rotated<<" last="<<failure["last"].dump()<<"\n";
    if(!rotated){
        stable=stable&&role==1&&file.rotations()==0&&file.failures()==1&&
            failure["last"]["stage"]=="active-rename"&&failure["last"]["errorCode"]==ERROR_ACCESS_DENIED&&
            read(active)==original&&read(backup)==prior&&file.append(row,2000);
        file.close();
    }
    check(role==0?"shared active reader retains original":role==1?"shared backup reader preserves both generations":"closed backup reader permits rotation",
        stable&&file.rotations()==1&&read(active)==row+"\n"&&read(backup)==original);
 }
}
{
 // Export cancellation must release the old backup and never leave a
 // partial staging file. Exercise the real second read and both close paths.
 using namespace ymcc::logexport;
 const auto read=[](const auto& p){std::ifstream in(p,std::ios::binary);return std::string(std::istreambuf_iterator<char>(in),{});};
 const std::string original=std::string(65533,' ')+"{}\n",prior=original+"{}\n",row="{\"sample\":3}";
 for(int stop=0;stop<3;++stop){
    const auto active=root/("cancel-backup-"+std::to_string(stop)+".log");
    auto backup=active,copy=active;backup+=L".1";copy+=L".stage";
    {std::ofstream out(active,std::ios::binary);out<<original;}
    {std::ofstream out(backup,std::ios::binary);out<<prior;}
    Limits limits;limits.recordBytes=64;limits.fileBytes=65540;
    StrictFile file([&]{return active;},limits);
    SnapshotCopyEvidence e;DWORD error=0;
    bool closed=false,immediate=false;
    const auto schedule=[&]{
        if(stop==1&&e.successfulWriteBytes==65536)return true;
        if(!closed&&std::string_view(e.stage)=="destination-close"){
            closed=true;
            immediate=file.append(row,1000);file.close();
            return stop==2;
        }
        return false;
    };
    const bool copied=snapshotSharedLog(backup,copy,error,0,&e,nullptr,"monitorWriterBoundary",schedule);
    if(stop==1){
        immediate=read(backup)==prior&&read(active)==original&&file.append(row,1000);file.close();
    }
    const bool complete=e.sourceSizeKnown&&e.sourceBytesAtOpen==prior.size()&&e.destinationCreated&&
        e.successfulWriteBytes==(stop==1?65536:prior.size())&&e.successfulReadBytes==e.successfulWriteBytes&&
        e.readCalls==e.writeCalls&&e.readCalls==(stop==1?1u:2u)&&closed==(stop!=1);
    const bool staging=stop==0?copied&&e.copyComplete&&error==0&&read(copy)==prior:
        !copied&&!e.copyComplete&&error==ERROR_CANCELLED&&std::string_view(e.stage)=="canceled"&&!std::filesystem::exists(copy);
    check(stop==0?"backup complete releases before return":stop==1?"backup mid-copy cancel releases and removes partial":
        "backup post-close cancel removes staged bytes",complete&&staging&&immediate&&file.failures()==0&&
        file.rotations()==1&&read(backup)==original&&read(active)==row+"\n");
 }
}
{
 // Probe the replacement destination, not just the active filename.
 // Use the cancellation seam to schedule a real rotation after the backup
 // handle is open. No artificial writer lock is supplied for the .1 copy.
 using namespace ymcc::logexport;
 const auto active=root/"backup-overlap.log",backup=root/"backup-overlap.log.1",copy=root/"backup-export.log";
 const auto read=[](const auto& p){std::ifstream in(p,std::ios::binary);return std::string(std::istreambuf_iterator<char>(in),{});};
 const std::string original=std::string(117,' ')+"{}\n",prior="{\"old\":true}\n",row="{\"sample\":2}";
 {std::ofstream out(active,std::ios::binary);out<<original;}
 {std::ofstream out(backup,std::ios::binary);out<<prior;}
 // Isolate Win32 destination replacement from the recorder, exporter and queue.
 // Keep the real overlap assertion independent even if the OS also refuses.
 {
    const auto src=root/"replace-control.log",dst=root/"replace-control.log.1";
    {std::ofstream f(src,std::ios::binary);f<<original;}
    {std::ofstream f(dst,std::ios::binary);f<<prior;}
    HANDLE h=CreateFileW(dst.c_str(),GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_WRITE|FILE_SHARE_DELETE,
                         nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL|FILE_FLAG_SEQUENTIAL_SCAN,nullptr);
    const bool opened=h!=INVALID_HANDLE_VALUE;
    const bool moved=opened&&MoveFileExW(src.c_str(),dst.c_str(),MOVEFILE_REPLACE_EXISTING);
    const DWORD code=moved?ERROR_SUCCESS:GetLastError();
    char bytes[64]{};DWORD count=0;
    const bool held=opened&&ReadFile(h,bytes,sizeof(bytes),&count,nullptr)&&std::string(bytes,count)==prior;
    const bool closed=opened&&CloseHandle(h);
    const bool state=moved?(!std::filesystem::exists(src)&&read(dst)==original):
       ((code==ERROR_ACCESS_DENIED||code==ERROR_SHARING_VIOLATION)&&read(src)==original&&read(dst)==prior);
    check("direct replacement preserves open reader and both generation identities",held&&closed&&state);
    const bool settled=moved||(closed&&MoveFileExW(src.c_str(),dst.c_str(),MOVEFILE_REPLACE_EXISTING));
    check("direct replacement settles after destination close",settled&&!std::filesystem::exists(src)&&read(dst)==original);
    std::cout<<"direct replacement opened="<<opened<<" moved="<<moved<<" code="<<code<<" settled="<<settled<<"\n";
 }
 // Fixture only: compare extended rename against both destination share modes.
 for(bool shareDelete:{false,true}){
    const auto src=root/"rename-probe.log",dst=root/"rename-probe.log.1";
    {std::ofstream f(src,std::ios::binary);f<<original;}
    {std::ofstream f(dst,std::ios::binary);f<<prior;}
    constexpr DWORD shares=FILE_SHARE_READ|FILE_SHARE_WRITE;
    HANDLE reader=CreateFileW(dst.c_str(),GENERIC_READ,shares|(shareDelete?FILE_SHARE_DELETE:0),
                              nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL|FILE_FLAG_SEQUENTIAL_SCAN,nullptr);
    HANDLE source=CreateFileW(src.c_str(),DELETE,shares|FILE_SHARE_DELETE,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
    const auto name=std::filesystem::absolute(dst).wstring();
    const DWORD len=static_cast<DWORD>(name.size()*sizeof(wchar_t));
    const DWORD size=static_cast<DWORD>(sizeof(FILE_RENAME_INFO))+len;
    std::vector<unsigned char> storage(size);
    auto* info=reinterpret_cast<FILE_RENAME_INFO*>(storage.data());
    info->Flags=FILE_RENAME_FLAG_REPLACE_IF_EXISTS|FILE_RENAME_FLAG_POSIX_SEMANTICS;
    info->FileNameLength=len;
    std::memcpy(info->FileName,name.data(),len);
    const bool ready=reader!=INVALID_HANDLE_VALUE&&source!=INVALID_HANDLE_VALUE;
    const bool moved=ready&&SetFileInformationByHandle(source,FileRenameInfoEx,info,size);
    const DWORD code=moved?ERROR_SUCCESS:GetLastError();
    const bool closed=source!=INVALID_HANDLE_VALUE&&CloseHandle(source);
    char bytes[64]{};DWORD count=0;
    const bool held=ready&&ReadFile(reader,bytes,sizeof(bytes),&count,nullptr)&&std::string(bytes,count)==prior;
    const bool state=moved?(!std::filesystem::exists(src)&&read(dst)==original):
        (read(src)==original&&read(dst)==prior);
    const bool released=reader!=INVALID_HANDLE_VALUE&&CloseHandle(reader);
    std::cout<<"rename probe shareDelete="<<shareDelete<<" moved="<<moved<<" code="<<code<<" held="<<held<<" state="<<state<<"\n";
    check(shareDelete?"extended rename keeps shared reader on old generation":"extended rename respects deny-delete reader",
          ready&&closed&&released&&held&&state&&(shareDelete?moved:(!moved&&(code==ERROR_ACCESS_DENIED||code==ERROR_SHARING_VIOLATION))));
 }
 Limits limits;limits.recordBytes=64;limits.fileBytes=128;
 StrictFile file([&]{return active;},limits);
 const auto guard=CreateFileW(backup.c_str(),GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_WRITE,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
 const bool denied=!file.append(row,1000);file.close();
 if(guard!=INVALID_HANDLE_VALUE)CloseHandle(guard);
 const auto refused=file.failureEvidence();
 check("backup deny-delete preserves both log generations",guard!=INVALID_HANDLE_VALUE&&denied&&
       read(active)==original&&read(backup)==prior&&file.rotations()==0&&refused.at("observed")==true);
 std::cout<<"backup deny-delete evidence: "<<refused.dump()<<"\n";
 SnapshotCopyEvidence evidence;DWORD error=0;
 bool attempted=false,rotated=false;
 const auto schedule=[&]{
    if(!attempted&&evidence.sourceSizeKnown){
       attempted=true;
       rotated=file.append(row,3000);file.close();
    }
    return false;
 };
 const bool copied=snapshotSharedLog(backup,copy,error,0,&evidence,nullptr,"monitorWriterBoundary",schedule);
 check("backup export reads original generation during replacement",attempted&&copied&&error==0&&read(copy)==prior);
 std::cout<<"backup export overlap rotated="<<rotated<<" evidence="<<file.failureEvidence().dump()<<"\n";
 backupOverlapRotated=rotated;
 check("backup export handle permits replacement",rotated&&file.rotations()==1&&read(backup)==original&&read(active)==row+"\n");
 if(!rotated){
    const auto errorAtRotation=file.failureEvidence().at("last");
    const auto failures=file.failures();
    check("refusal while exporting backup preserves both sources",file.rotations()==0&&
       errorAtRotation.at("stage")=="active-rename"&&errorAtRotation.at("tick")==3000&&
       errorAtRotation.at("errorCodeObserved")==true&&read(backup)==prior&&read(active)==original);
    check("retry before deadline does not mutate files or inflate failure counter",
       !file.append(row,3999)&&file.failures()==failures&&read(backup)==prior&&read(active)==original);
    const bool recovered=file.append(row,4000);file.close();
    const bool intact=recovered&&file.rotations()==1&&read(backup)==original&&read(active)==row+"\n"&&read(copy)==prior;
    check("after backup export closes next eligible append rotates and keeps staged bytes",intact);
    std::cout<<"backup retry at +1000ms intact="<<intact<<" failures="<<file.failures()<<"\n";
 }
}
{
 // Drive the real queue through the same overlap. A retry admits a new
 // sample; it must not silently report an earlier rejected row as written.
 using namespace ymcc::logexport;
 const auto runOverlap=[&]<class Recorder>(const char* stem,bool probe,bool deny){
 const auto active=root/stem,backup=root/(std::string(stem)+".1"),copy=root/(probe?std::string(stem)+".stage":"queued-overlap.stage");
 const auto bytes=[](const auto& p){std::ifstream f(p,std::ios::binary);return std::string(std::istreambuf_iterator<char>(f),{});};
 const std::string prior="{\"old\":true}\n",first=std::string(117,' ')+"{}",second="{\"sample\":2}",third="{\"sample\":3}";
 {std::ofstream f(backup,std::ios::binary);f<<prior;}
 Limits l;l.recordBytes=128;l.fileBytes=128;
 Recorder file([&]{return active;},l);
 std::uint64_t tick=0;
 Queue q({[]{return true;},[](auto){return true;},[&](auto line){return file.append(line,tick);},
          [&]{return file.flush();},[&]{file.close();}},l);
 std::optional<SampleKey> last;
 const auto push=[&](std::uint64_t seq,const std::string& row){
    tick=(seq-1)*1000;
    auto permit=q.permit(tick);
    if(!permit||!q.offer(row,*permit,SampleKey{7,8,9,seq,static_cast<std::int64_t>(tick)}))return false;
    q.drain();q.flushForExport(&last);return true;
 };
 check(deny?"candidate denied start":probe?"candidate shared start":"queued backup starts with committed first sample",push(1,first)&&last&&last->seq==1);
 bool attempted=false,queued=false;
 SnapshotCopyEvidence evidence;DWORD error=0;
 const auto overlap=[&]{
    if(!attempted&&evidence.sourceSizeKnown){attempted=true;queued=push(2,second);}
    return false;
 };
 const HANDLE blocker=deny?CreateFileW(backup.c_str(),GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_WRITE,
     nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr):INVALID_HANDLE_VALUE;
 const bool copied=snapshotSharedLog(backup,copy,error,0,&evidence,nullptr,"monitorWriterBoundary",overlap);
 const bool dropped=file.rotations()==0;
 if(probe){
    const bool released=!deny||(blocker!=INVALID_HANDLE_VALUE&&CloseHandle(blocker));
    check(deny?"candidate blocked rotation preserves both generations":"candidate shared rotation commits during export",
          released&&dropped==deny&&file.failures()==(deny?1:0)&&bytes(copy)==prior&&
          bytes(backup)==(deny?prior:first+"\n")&&bytes(active)==(deny?first:second)+"\n");
 }
 const auto mid=q.stats();
 check(deny?"candidate denied overlap":probe?"candidate shared overlap":"queued backup overlap accounts for committed sample only",attempted&&queued&&copied&&!error&&bytes(copy)==prior&&
    mid["accepted"]==2&&mid["written"]==(dropped?1:2)&&mid["droppedIo"]==(dropped?1:0)&&
    mid["pendingRows"]==0&&mid["pendingBytes"]==0&&last&&last->seq==(dropped?1:2));
 const bool next=push(3,third);file.close();
 const auto end=q.stats();
 check(deny?"candidate denied recovery":probe?"candidate shared recovery":"queued backup recovery never replays a dropped row",next&&last&&last->seq==3&&end["accepted"]==3&&
    end["written"]==(dropped?2:3)&&end["droppedIo"]==(dropped?1:0)&&end["pendingRows"]==0&&
    file.rotations()==1&&bytes(copy)==prior&&bytes(backup)==first+"\n"&&bytes(active)==(dropped?"":second+"\n")+third+"\n");
 std::cout<<stem<<" queued overlap dropped="<<dropped<<" writes="<<end["written"]<<" drops="<<end["droppedIo"]<<"\n";
 };
 runOverlap.operator()<StrictFile>("queued-overlap.log",false,false);
 runOverlap.operator()<candidate::StrictFile>("queued-shared.log",true,false);
 runOverlap.operator()<candidate::StrictFile>("queued-denied.log",true,true);
}
{
 // ROG PID 19172: only the first/last ticks and aggregate count are observed.
 // Intermediate ticks and the reader lifetime below are synthetic controls.
 for(bool allowDelete:{false,true}){
    const auto active=root/(allowDelete?"series-shared.log":"series-blocked.log");
    auto backup=active;backup+=L".1";
    const auto bytes=[](const auto& p){std::ifstream f(p,std::ios::binary);return std::string(std::istreambuf_iterator<char>(f),{});};
    const std::string seed=std::string(118,' ')+"{}\n",prior="{\"old\":1}\n";
    {std::ofstream f(active,std::ios::binary);f<<seed;}
    {std::ofstream f(backup,std::ios::binary);f<<prior;}
    const auto reader=CreateFileW(active.c_str(),GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_WRITE|
       (allowDelete?FILE_SHARE_DELETE:0),nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
    if(reader==INVALID_HANDLE_VALUE)return 37;
    Limits limits;limits.fileBytes=128;limits.recordBytes=64;
    StrictFile file([&]{return active;},limits);
    std::uint64_t tick=0;
    Queue q({[]{return true;},[](auto){return true;},[&](auto line){return file.append(line,tick);},
             [&]{return file.flush();},[&]{file.close();}},limits);
    std::optional<SampleKey> last;
    std::string expected;
    bool valid=true;
    const auto submit=[&](unsigned i){
        const auto row=std::string("{\"n\":")+std::to_string(i)+"}";
        auto permit=q.permit(tick);
        if(!permit||!q.offer(row,*permit,SampleKey{1,1,1,i,static_cast<std::int64_t>(tick)}))return false;
        q.drain();q.flushForExport(&last);
        if(allowDelete||i==10)expected+=row+"\n";
        const auto stats=q.stats();
        const auto lost=allowDelete?0u:(i<10?i:9u);
        return stats["accepted"]==i&&stats["written"]==i-lost&&stats["droppedIo"]==lost&&
               stats["pendingRows"]==0&&stats["pendingBytes"]==0&&file.failures()==lost&&
               (i==lost?!last:last&&last->seq==i);
    };
    for(unsigned i=1;i<=9;++i){
        tick=42698609ULL+(i-1)*8125ULL/8;
        valid=submit(i)&&valid;
    }
    file.close();
    const auto facts=file.failureEvidence();
    if(!CloseHandle(reader))return 38;
    if(allowDelete)valid=valid&&file.rotations()==1&&bytes(backup)==seed&&bytes(active)==expected;
    else valid=valid&&file.rotations()==0&&bytes(active)==seed&&bytes(backup)==prior&&
        facts["first"]["tick"]==42698609&&facts["last"]["tick"]==42706734&&
        facts["first"]["stage"]=="active-rename"&&facts["last"]["stage"]=="active-rename"&&
        facts["first"]["errorCode"]==ERROR_SHARING_VIOLATION&&facts["last"]["errorCode"]==ERROR_SHARING_VIOLATION;
    check(allowDelete?"shared reader keeps nine queued writes":"deny-delete reader accounts for nine queued IO drops",valid);
    tick+=1000;
    const bool recovered=submit(10);file.close();
    check(allowDelete?"shared series keeps all ten rows":"blocked series recovers only the next row",
          recovered&&file.rotations()==1&&bytes(backup)==seed&&bytes(active)==expected);
 }
}
{
 // Same 1 Hz admissions as the series test, but a single delayed drain.
 // Backoff is driven by writer time, not by each sample's observation time.
 const auto active=root/"stalled-series.log";
 auto backup=active;backup+=L".1";
 const std::string seed=std::string(118,' ')+"{}\n",prior="{\"old\":1}\n";
 {std::ofstream f(active,std::ios::binary);f<<seed;}
 {std::ofstream f(backup,std::ios::binary);f<<prior;}
 const auto bytes=[](const auto& p){std::ifstream f(p,std::ios::binary);return std::string(std::istreambuf_iterator<char>(f),{});};
 const auto guard=CreateFileW(active.c_str(),GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_WRITE,
     nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
 if(guard==INVALID_HANDLE_VALUE)return 39;
 Limits l;l.fileBytes=128;l.recordBytes=64;
 StrictFile file([&]{return active;},l);
 std::uint64_t writerTick=9000;
 std::function<void()> job;
 Queue q({[]{return true;},[&](auto run){job=std::move(run);return true;},
     [&](auto line){return file.append(line,writerTick);},[&]{return file.flush();},[&]{file.close();}},l);
 const auto admit=[&](unsigned seq){
    auto p=q.permit(1000ULL*seq);
    return p&&q.offer(std::string("{\"n\":")+std::to_string(seq)+"}",*p,SampleKey{1,1,1,seq,1000LL*seq});
 };
 bool all=true;
 for(unsigned n=1;n<=9;++n)all=admit(n)&&all;
 check("stalled series admits nine rows before writer starts",all&&job&&q.stats()["pendingRows"]==9&&file.failures()==0);
 if(!job)return 40;
 job();
 if(!CloseHandle(guard))return 41;
 std::optional<SampleKey> last;q.flushForExport(&last);
 const auto stats=q.stats(),e=file.failureEvidence();
 check("single blocked drain drops nine rows with one rename failure",
    !last&&stats["accepted"]==9&&stats["written"]==0&&stats["droppedIo"]==9&&stats["pendingRows"]==0&&
    stats["pendingBytes"]==0&&file.failures()==1&&e["first"]==e["last"]&&e["first"]["tick"]==9000&&
    e["first"]["stage"]=="active-rename"&&e["first"]["errorCode"]==ERROR_SHARING_VIOLATION&&
    bytes(active)==seed&&bytes(backup)==prior);
 writerTick=10000;job={};
 const bool next=admit(10);
 if(job)job();
 q.flushForExport(&last);file.close();
 check("stalled series next eligible row rotates without stale replay",next&&job&&last&&last->seq==10&&
    file.failures()==1&&file.rotations()==1&&q.stats()["written"]==1&&q.stats()["droppedIo"]==9&&
    bytes(active)=="{\"n\":10}\n"&&bytes(backup)==seed);
}
{
 // ACTIVE_RENAME_RETENTION_CONTROL_BEGIN
 Limits l;l.fileBytes=128;l.recordBytes=64;const auto path=root/"active-sharing-refusal.log";
 auto backup=path;backup+=L".1";const std::string activeBytes(120,'a'),backupBytes="{\"previous\":true}\n";
 {std::ofstream file(path,std::ios::binary);file<<activeBytes;}{std::ofstream file(backup,std::ios::binary);file<<backupBytes;}
 HANDLE reader=CreateFileW(path.c_str(),GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_WRITE,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
 StrictFile file([&]{return path;},l);const bool refused=!file.append("{\"sample\":1}",1000);file.close();
 const auto read=[](const auto& p){std::ifstream in(p,std::ios::binary);return std::string(std::istreambuf_iterator<char>(in),{});};
 check("active rename sharing refusal preserves both original files",reader!=INVALID_HANDLE_VALUE&&refused&&read(path)==activeBytes&&read(backup)==backupBytes&&file.rotations()==0);
 auto evidence=file.failureEvidence();check("sharing failure remains explicit without claiming a rotation",evidence["first"]["stage"]=="active-rename"&&evidence["first"]["errorCode"]==ERROR_SHARING_VIOLATION&&file.failures()==1);
 if(reader!=INVALID_HANDLE_VALUE)CloseHandle(reader);
 check("next permitted sample replaces backup only after sharing lock released",file.append("{\"sample\":1}",2000));file.close();
 check("successful replacement retains prior active bytes as backup",read(backup)==activeBytes&&read(path)=="{\"sample\":1}\n"&&file.rotations()==1);
 // ACTIVE_RENAME_RETENTION_CONTROL_END
}
{
 Limits l;l.fileBytes=128;l.recordBytes=64;const auto path=root/"partial-tail.log";{std::ofstream out(path);out<<"partial";}StrictFile file([&]{return path;},l);
 const auto read=[](const auto& p){std::ifstream in(p,std::ios::binary);return std::string(std::istreambuf_iterator<char>(in),{});};
 check("unopened writer reports no separator observation",file.tailSeparatorEvidence()==json{{"schemaVersion",1},{"accepted",0},{"last",nullptr}});
 check("interrupted previous tail is separated from the new JSON record",file.append("{\"new\":1}",1000));file.close();
 check("tail repair preserves original bytes and remains capped",read(path)=="partial\n{\"new\":1}\n"&&std::filesystem::file_size(path)<=128);
 const auto observed=file.tailSeparatorEvidence();
 check("receipt locates the exact inserted LF in the original bytes",observed==json{{"schemaVersion",1},{"accepted",1},{"last",{{"tick",1000},{"offsetBytes",7},{"precedingBytes",{{"length",7},{"sha256","9834a14ab9bcaa0f6a8da71073617eac8f004e596a3fa11d807b84631b825d9d"}}}}}}&&read(path).at(7)=='\n');
 check("reopening an already LF-terminated file does not report a separator",file.append("{}",2000)&&file.tailSeparatorEvidence()==observed);file.close();
 {std::ofstream out(path,std::ios::binary|std::ios::app);out<<"{";}
 const auto offset=std::filesystem::file_size(path);
 const bool appended=file.append("{}",3000);file.close();
 check("another non-LF tail advances the count and replaces the bounded last receipt",appended&&file.tailSeparatorEvidence()==json{{"schemaVersion",1},{"accepted",2},{"last",{{"tick",3000},{"offsetBytes",offset},{"precedingBytes",{{"length",22},{"sha256","aa406b32cc809149be8c22993b9f0d89eeb3a4cf98bbe14fa59df7fbf4b8afe5"}}}}}}&&read(path).substr(static_cast<std::size_t>(offset)-1)=="{\n{}\n");
}
{
 const auto path=root/"long-tail.log";
 {std::ofstream out(path,std::ios::binary);out<<"prefix"<<std::string(256,'x');}
 StrictFile file([&]{return path;});const bool appended=file.append("{}",4000);file.close();
 const auto last=file.tailSeparatorEvidence().at("last");
 check("long interrupted tail hashes only the last 256 bytes",appended&&last.value("offsetBytes",0)==262&&
     last.value("precedingBytes",json{})==json{{"length",256},{"sha256","85e62acd750c4eb56b7b6a1d66dca5bfaac5f062608a1a893410d0288936c09a"}});
}
{
 // Two writer instances at the Win5 9244 offset, not a real process crash.
 const auto path=root/"interrupted-handoff.log";
 const std::string head="{\"writerPid\":1}\n",fragment="{\"payload\":\""+std::string(2703,'x');
 const std::string next="{\"writerPid\":2}",fresh="{\"writerPid\":3}";
 constexpr size_t offset=1495953;
 Limits l;l.fileBytes=offset+1+next.size()+1;l.recordBytes=8192;
 {
  std::ofstream seed(path,std::ios::binary);
  size_t remaining=offset-head.size()-fragment.size();
  const std::string row=std::string(4093,' ')+"{}\n";
  while(remaining>=row.size()+3){seed<<row;remaining-=row.size();}
  seed<<std::string(remaining-3,' ')<<"{}\n"<<head<<fragment;
 }
 StrictFile writer([&]{return path;},l);
 const bool added=writer.append(next,5000);writer.close();
 const auto receipt=writer.tailSeparatorEvidence();
 check("exact-fit reopen inserts one LF at field offset with bounded suffix",added&&
       receipt.at("accepted")==1&&receipt.at("last").at("offsetBytes")==offset&&
       receipt.at("last").at("precedingBytes").at("sha256")=="85e62acd750c4eb56b7b6a1d66dca5bfaac5f062608a1a893410d0288936c09a");
 StrictFile successor([&]{return path;},l);
 const bool rotated=successor.append(fresh,6000);successor.close();
 auto backup=path;backup+=L".1";
 std::ifstream old(backup,std::ios::binary),active(path,std::ios::binary);
 old.seekg(static_cast<std::streamoff>(offset-head.size()-fragment.size()));
 const std::string suffix(std::istreambuf_iterator<char>(old),{}),current(std::istreambuf_iterator<char>(active),{});
 check("rotation preserves interrupted bytes and adjacent rows without repairing JSON",rotated&&
       successor.rotations()==1&&suffix==head+fragment+"\n"+next+"\n"&&current==fresh+"\n"&&
       json::parse(fragment,nullptr,false).is_discarded()&&std::filesystem::file_size(backup)==l.fileBytes);
 check("new writer does not inherit prior separator count",successor.tailSeparatorEvidence().at("accepted")==0&&
       writer.tailSeparatorEvidence()==receipt);
}
{
 Limits l;l.fileBytes=9;l.recordBytes=8;const auto path=root/"partial-tail-rotate.log";
 {std::ofstream out(path,std::ios::binary);out<<"broken";}
 StrictFile file([&]{return path;},l);const bool appended=file.append("{}",1000);file.close();
 auto backup=path;backup+=L".1";std::ifstream in(backup,std::ios::binary);const std::string old(std::istreambuf_iterator<char>(in),{});
 check("rotation with no room for the LF preserves the old tail without reporting insertion",appended&&file.rotations()==1&&old=="broken"&&file.tailSeparatorEvidence()["last"].is_null()&&file.tailSeparatorEvidence()["accepted"]==0);
}
{
 // Four distinct Win5 malformed contexts. Sizes include LF for intact
 // predecessors, but not the later separator after the observed fragment.
 // Last complete row size is a synthetic stand-in, not a recovered payload.
 struct Window {unsigned a,b,c,fragment;};
 const Window windows[]={{0,4611,4631,3046},{6021,6011,6028,2420},
                         {4533,4575,4561,2715},{0,4415,4379,3494}};
 unsigned index=0,defaultMatches=0,controlMatches=0;
 for(const auto& w:windows){
    const auto tag=std::to_string(++index);
    const auto active=root/("handoff-current-"+tag+".log");
    const auto ordinary=root/("handoff-default-"+tag+".log");
    const auto control=root/("handoff-4k-"+tag+".log");
    const auto read=[](const auto& p){std::ifstream in(p,std::ios::binary);return std::string(std::istreambuf_iterator<char>(in),{});};
    StrictFile writer([&]{return active;});
    std::ofstream plain(ordinary,std::ios::binary),buffered4k(control,std::ios::binary);
    const bool hint=buffered4k.rdbuf()->pubsetbuf(nullptr,4096)!=nullptr;
    const size_t cut=w.a+w.b+w.c+w.fragment;
    std::string expected;
    bool ok=true;
    for(unsigned length:{w.a,w.b,w.c,w.c}){
        if(!length)continue;
        const auto row=std::string("{\"s\":\"")+std::string(length-9,'x')+"\"}";
        for(auto* stream:{&plain,&buffered4k}){
            stream->write(row.data(),static_cast<std::streamsize>(row.size()));
            stream->put('\n');
        }
        ok&=writer.append(row,0);
        expected+=row+"\n";
        const auto visible=read(active);
        ok&=visible==expected.substr(0,visible.size())&&(visible.empty()||visible.back()=='\n');
    }
    const auto torn=expected.substr(0,cut);
    defaultMatches+=read(ordinary)==torn;
    controlMatches+=read(control)==torn;
    check(("field offset corresponds to a partial JSON prefix, window "+tag).c_str(),cut%4096==0&&cut<expected.size()&&
          json::parse(torn.substr(cut-w.fragment),nullptr,false).is_discarded());
    check(("current monitor never exposes partial row between appends, window "+tag).c_str(),ok);
    writer.close();plain.close();buffered4k.close();
    check(("all streams preserve completed records after close, window "+tag).c_str(),
          hint&&plain&&buffered4k&&read(active)==expected&&read(ordinary)==expected&&read(control)==expected);
 }
 check("4 KiB control reproduces all four synthetic prefix cuts",controlMatches==4);
 std::cout<<"Win5 synthetic cut matches default="<<defaultMatches<<"/4 explicit4K="<<controlMatches<<"/4\n";
}
{
 // Observe the actual bytes visible between successful append calls, before
 // explicit flush/close. Do not assume filebuf honors a requested capacity.
 const auto path=root/"monitor-spill.log";
 StrictFile file([&]{return path;});
 const auto read=[&]{std::ifstream in(path,std::ios::binary);return std::string(std::istreambuf_iterator<char>(in),{});};
 const auto idle=file.bufferEvidence();
 check("no buffer hints before open",idle.at("hintAccepted")==0&&idle.at("hintDeclined")==0);
 std::string expected;bool accepted=true,complete=true;unsigned partial=0;
 for(unsigned n:{6020u,6010u,6027u,3172u,4358u,4353u,32767u,32767u,32767u}){
    const auto row=std::string("{\"s\":\"")+std::string(n-8,'x')+"\"}";
    accepted&=file.append(row,0);expected+=row+"\n";
    const auto visible=read();
    complete&=visible==expected.substr(0,visible.size());
    if(!visible.empty()&&visible.back()!='\n')++partial;
 }
 std::cout<<"non-LF visible prefixes after append: "<<partial<<"/9\n";
 check("buffer spill between monitor appends leaves only complete physical lines",accepted&&complete&&partial==0);
 check("large batches roll over on a row boundary without per-sample flush",file.flushes()>0&&file.flushes()<5);
 const auto buffered=file.bufferEvidence();
 check("capacity flush counts exclude ordinary flushes",buffered==json{{"requestedBytes",65536},{"hintAccepted",1},
     {"hintDeclined",0},{"boundaryFlushOk",2},{"boundaryFlushFailed",0},{"counterLimit",9007199254740991ULL}});
 check("export flush does not change capacity counters",file.flush()&&file.bufferEvidence()==buffered);
 file.close();check("close emits all accepted monitor rows in order",read()==expected);
 check("reopen records a new hint and retains capacity counts",file.append("{}",6000)&&
       file.bufferEvidence().at("hintAccepted")==2&&file.bufferEvidence().at("boundaryFlushOk")==2);
 file.close();
}
{
 Limits l;l.flushRows=16;l.flushMs=5000;const auto path=root/"batched.log";StrictFile file([&]{return path;},l);for(int n=0;n<5;++n)file.append("{}",n*1000);check("1Hz detailed samples are buffered instead of flushing each row",file.flushes()==0);file.append("{}",5000);check("time batch flushes after five seconds",file.flushes()==1);file.close();
}
{
 const json cache={{"available",true},{"collectedAt",1000},{"session",123},{"generation",4},{"seq",9},{"top","{\"tdpW\":30}"},{"fps","{\"fps\":120}"}};auto row=snapshotRecord(cache,2000,7);check("detail snapshots retain original inner timestamps/text without fabrication",row["snapshot"]["top"]==cache["top"]&&row["snapshot"]["collectedAt"]==1000&&row["observedAtMs"]==2000);check("periodic snapshots use the high-frequency monitor lane",row["lane"]=="high-frequency"&&row["event"]=="monitor-data-snapshot"&&row["payloadMaxBytes"]==12288);
 auto giant=cache;giant["top"]=std::string(1024*1024,'x');row=snapshotRecord(giant,2000,7);check("huge raw snapshots become bounded complete omission records",row["snapshot"]["rawPayloadOmitted"]==true&&row.dump().size()<32768&&!row["snapshot"].contains("top"));
 json settings={{"rtss",{{"monitorOutput",{{"enabled",true},{"output","ymcc"},{"ymcc",{{"layout","capsule"},{"fields",{{"fps",true},{"cpuTemp",true}}},{"underlayImage","data:image/png;base64,"+std::string(3*1024*1024,'A')}}}}}}}};
 const auto summary=ymcc::monitorexport::snapshot(cache,{{"processor","CPU"}},settings,2000,"parsed");const auto encoded=ymcc::monitorexport::encode(summary);
 check("export metadata does not duplicate raw monitoring snapshots",!summary["snapshot"].contains("top")&&summary["snapshot"]["topPresent"]==true&&summary["rawSnapshotIncluded"]==false);
 check("imported multi-megabyte background bytes never enter the summary",summary["savedMonitorPreferences"]["ymcc"]["underlayImageOmitted"]==true&&encoded.find("data:image/png;base64,")==std::string::npos&&encoded.size()+1<=ymcc::monitorexport::maxSummaryBytes);
 check("export keeps active field switches and style without images",summary["savedMonitorPreferences"]["ymcc"]["fields"]["fps"]==true&&summary["savedMonitorPreferences"]["ymcc"]["layout"]=="capsule");
 auto invalidFields=settings;auto& badFields=invalidFields["rtss"]["monitorOutput"]["ymcc"]["fields"];badFields=json::object();for(int n=0;n<200;++n)badFields["!invalid"+std::to_string(n)]=true;badFields[std::string(1024*1024,'z')]=true;badFields["zzValidBeyondBudget"]=true;const auto scanned=ymcc::monitorexport::snapshot(cache,json::object(),invalidFields,2000,"parsed");check("unknown field scans and key lengths are bounded",scanned["savedMonitorPreferences"]["ymcc"]["fields"].empty());
 auto oversized=summary;oversized["forged"]=std::string(1024*1024,'x');const auto fallback=ymcc::monitorexport::encode(oversized);check("final export cap yields complete JSON rather than byte-truncated JSON",fallback.size()+1<=32768&&!json::parse(fallback,nullptr,false).is_discarded()&&json::parse(fallback)["summaryOmitted"]==true);
 check("export inspector recognizes detailed monitor file and its rotation as JSONL",ymcc::logexport::jsonLinesEvidenceName("monitor-detail.log")&&ymcc::logexport::jsonLinesEvidenceName("monitor-detail.log.1"));
}
json result={{"launchedChildren",launchedChildren},{"terminalChildren",terminalChildren},{"backupOverlapRotated",backupOverlapRotated},{"ok",failures==0},{"cases",checks},{"failures",failures},{"hardwareReads",false},{"installedFilesChanged",false}};std::ofstream(root/"DETAIL-BOUNDS-RESULT.json")<<result.dump(2);std::cout<<"Detailed monitor: "<<checks.size()<<" cases, "<<failures<<" failed\n";return failures?2:0;
}
`;
fs.writeFileSync(out+'/detail-bounds.cpp',native);
// One wall budget across the direct compiler and both isolated launches.
const deadline=performance.now()+45000;
const log=path.join(out,'DETAIL-BOUNDS-BUILD.log');
function execute(stage,program,args,expected){
 const timeout=Math.floor(deadline-performance.now());
 if(timeout<=0)throw Error('Detail bounds wall budget exhausted before '+stage);
 uncertain=true;
 // A reader process exit alone cannot release files used by its children.
 if(stage==='reader')readerPending=true;
 const run=spawnSync(program,args,{cwd:out,env,windowsHide:true,encoding:'utf8',timeout,maxBuffer:3e6});
 uncertain=!!run.error||!!run.signal||!Number.isInteger(run.status);
 const text=(run.stdout||'')+(run.stderr||'');
 fs.writeFileSync(log,stage+' exit='+run.status+'\n'+text,{flag:stage==='compile'?'wx':'a'});
 if(text)console.log(text.slice(-4000));
 if(!uncertain&&stage==='reader'&&run.status===2)return 2;
 if(uncertain||run.status!==expected)throw Error(stage+' failed: '+(run.error?.message||run.signal||run.status));
}
const exe=path.join(out,'detail-bounds.exe'),fixtures=path.join(out,'fixtures');
execute('compile',vc,['/nologo','/std:c++20','/utf-8','/EHsc','/MT','/W4',path.join(out,'detail-bounds.cpp'),
 '/I'+path.join(root,'native'),'/I'+path.join(root,'deps/json'),'/Fo'+path.join(out,'detail-bounds.obj'),'/Fe'+exe],0);
const build=pinMonitorBuild(out,'detail-bounds');
if(!process.env.YMCC_MONITOR_DETAIL_OUT)build.releaseObject();
execute('interrupted writer',exe,[fixtures,'--writer-exit'],73);
const readerStatus=execute('reader',exe,[fixtures],0)??0;
const result=JSON.parse(fs.readFileSync(path.join(fixtures,'DETAIL-BOUNDS-RESULT.json'),'utf8'));
// A completed native assertion failure still needs a complete receipt.
// Do not let extra retry checks mask a missing inheritance or reader control.
 const retryCases=[
  'refusal while exporting backup preserves both sources',
  'retry before deadline does not mutate files or inflate failure counter',
  'after backup export closes next eligible append rotates and keeps staged bytes'
 ];
function validateReceipt(result,status){
 const required=[
  'single child overlap has consistent attempt history',
  'allowlist delivers both output streams','broad inheritance delivers both output streams',
  'capture pipe-only immediate rotation','allowlist child held through rename',
  'allowlist allows immediate rotation','allowlist preserves both generations',
  'three blocked moves preserve SD retry boundary','eight blocked moves preserve SD retry boundary',
  'capture no inheritance','capture inherited writer preserves overflow and retries','capture preclosed writer',
  '4K writer exit splits a UTF-8 scalar','current writer exit exposes no split UTF-8 scalar',
  'successor separates but does not rewrite torn UTF-8',
  'row cap is strict during a stalled executor','all queue memory released after drain',
  'closed writer before inheriting child launch','inheriting child held through rename',
  'non-inheriting child held through rename','closed writer allows immediate rotation',
  'inheritance control preserves original on sharing refusal','no inheritance allows immediate rotation',
  'preclosed writer preserves both generations','writer recovers after inheriting child exits',
  'no-inherit control needs no retry','shared active reader retains original',
  'shared backup reader preserves both generations','closed backup reader permits rotation',
  'backup deny-delete preserves both log generations','backup export reads original generation during replacement',
  'backup complete releases before return','backup mid-copy cancel releases and removes partial',
  'backup post-close cancel removes staged bytes',
  'stalled series admits nine rows before writer starts','single blocked drain drops nine rows with one rename failure',
  'stalled series next eligible row rotates without stale replay',
  'shared reader keeps nine queued writes','deny-delete reader accounts for nine queued IO drops',
  'shared series keeps all ten rows','blocked series recovers only the next row',
  'candidate denied start','candidate shared start','candidate denied overlap','candidate shared overlap',
  'candidate denied recovery','candidate shared recovery','candidate blocked rotation preserves both generations',
  'candidate shared rotation commits during export',
  'queued backup starts with committed first sample','queued backup overlap accounts for committed sample only',
  'queued backup recovery never replays a dropped row',
  'extended rename keeps shared reader on old generation','extended rename respects deny-delete reader',
  'direct replacement preserves open reader and both generation identities','direct replacement settles after destination close',
  'backup export handle permits replacement','close emits all accepted monitor rows in order'
 ];
 const rows=result?.cases;
 for(const name of ['allowlist delivers both output streams','broad inheritance delivers both output streams',
    'capture pipe-only immediate rotation','capture inherited writer preserves overflow and retries',
    'allowlist child held through rename','inheriting child held through rename',
    'allowlist allows immediate rotation','inheritance control preserves original on sharing refusal',
    'allowlist preserves both generations','writer recovers after inheriting child exits',
    'single child overlap has consistent attempt history'])required.push('detached '+name);
 if(result?.launchedChildren!==6||result?.terminalChildren!==result.launchedChildren)
  throw Error('Incomplete fixture child termination evidence');
 if(!Array.isArray(rows)||rows.length<138||rows.some(c=>typeof c?.name!=='string'||!c.name||typeof c.ok!=='boolean')||
    result.hardwareReads!==false||result.installedFilesChanged!==false)
  throw Error('Incomplete detail bounds receipt');
 for(const name of required)if(rows.filter(c=>c.name===name).length!==1)
  throw Error('Missing or duplicate detail bounds case: '+name);
 if(typeof result.backupOverlapRotated!=='boolean')throw Error('Missing backup overlap outcome');
 const rotation=rows.find(c=>c.name==='backup export handle permits replacement');
 if(!result.backupOverlapRotated&&rotation.ok)throw Error('Inconsistent backup replacement outcome');
 for(const name of retryCases){
  const expected=result.backupOverlapRotated?0:1;
  if(rows.filter(c=>c.name===name).length!==expected)throw Error('Invalid backup retry evidence: '+name);
 }
 const failed=rows.filter(c=>!c.ok);
 if(result.failures!==failed.length||result.ok!==(failed.length===0)||status!==(failed.length?2:0))
  throw Error('Inconsistent detail bounds exit or failure count');
 return failed;
}
const failed=validateReceipt(result,readerStatus);
readerPending=false;
// Mutate copies only. A valid native FAIL must not conceal missing retry evidence.
const invalid=[{...result,backupOverlapRotated:undefined},{...result,backupOverlapRotated:!result.backupOverlapRotated}];
for(const name of retryCases){
 const row=result.cases.find(c=>c.name===name);
 invalid.push({...result,cases:[...result.cases,row??{name,ok:true}]});
 if(row)invalid.push({...result,cases:result.cases.filter(c=>c!==row)});
}
for(const sample of invalid){
 try{validateReceipt(sample,readerStatus);}
 catch(error){if(/backup (overlap|replacement|retry)/.test(error.message))continue;throw error;}
 throw Error('Invalid backup receipt accepted');
}
console.log('Backup receipt controls rejected:',invalid.length);
console.log('Receipt verified:',result.cases.length,'cases;',failed.length,'failed');
if(failed.length)throw Error('Detail bounds failed: '+failed.map(c=>c.name).join('; '));
if(!process.env.YMCC_MONITOR_DETAIL_OUT){
 const retired=build.retire(false);
 console.log('Detail bounds retired bytes:',retired.removedObject.bytes+retired.executable.bytes);
}
},{retainScratch:()=>uncertain||readerPending});
