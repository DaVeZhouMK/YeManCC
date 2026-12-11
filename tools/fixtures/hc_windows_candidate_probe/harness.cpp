// Real production observer/request/probe/query/export with controlled WinRT boundaries.
// @@BASE@@
#include "windows_sensor_probe.h"
#include <limits>
#include <sstream>
#include <thread>
using DWORD=std::uint32_t;using HANDLE=void*;
static constexpr DWORD WAIT_TIMEOUT=258,WAIT_OBJECT_0=0,WAIT_FAILED=0xffffffff,QS_ALLINPUT=0,MWMO_INPUTAVAILABLE=0,PM_REMOVE=0;
static constexpr std::int64_t E_FAIL=-2147467259LL,E_INVALIDARG=-2147024809LL,ERROR_CANCELLED=1223,ERROR_TIMEOUT=1460;
static std::int64_t HRESULT_FROM_WIN32(std::int64_t x){return -x;}
struct MSG{};static bool PeekMessageW(MSG*,void*,int,int,int){return false;}static void TranslateMessage(MSG*){}static void DispatchMessageW(MSG*){}
static std::wstring U2W(const std::string& s){return std::wstring(s.begin(),s.end());}static std::string W2U(const std::wstring& s){return std::string(s.begin(),s.end());}
static std::mutex g_sensorThreadMx;static HANDLE g_sensorThread=reinterpret_cast<void*>(1),g_sensorThreadWake=reinterpret_cast<void*>(2);
static bool fixtureThreadAlive=true,fixtureWakeSuccess=true,g_inputCaptureReady=true;
enum class PowerLifecycle{Ready,Suspended};static std::atomic<PowerLifecycle> g_powerLifecycle{PowerLifecycle::Ready};
static DWORD WaitForSingleObject(HANDLE,DWORD){return fixtureThreadAlive?WAIT_TIMEOUT:WAIT_OBJECT_0;}static bool SetEvent(HANDLE){return fixtureWakeSuccess;}
static unsigned openCalls=0,subscribeCalls=0,unsubscribeCalls=0,pumpCalls=0,currentReads=0,intervalWrites=0,fixtureReportInterval=16;
static std::int32_t fixtureReadingTransform=0;static bool fixtureFrameFailure=false;
static bool fixtureNullReading=false;static std::function<void()> fixtureGetterHook;
static bool fixtureDuplicate=false,fixtureBadNumeric=false,fixtureWrongId=false;
static std::map<unsigned,std::int64_t> fixtureOpenErrors;
static std::function<void()> fixtureOpenHook,fixturePumpHook;
namespace winrt {
struct event_token {std::int64_t value=0;};
struct hresult_error:std::exception{std::int64_t number;explicit hresult_error(std::int64_t n):number(n){}struct Code{std::int64_t value;};Code code()const{return{number};}};
}
struct FixtureReading {
 unsigned kind=0;std::string id;bool valid=true;
 explicit operator bool()const{return valid;}
 double axis(unsigned i)const{return fixtureBadNumeric?(std::numeric_limits<double>::quiet_NaN)():double((id.find("IMUB")!=std::string::npos?100:10)+i);}
 double AngularVelocityX()const{return axis(1);}double AngularVelocityY()const{return axis(2);}double AngularVelocityZ()const{return axis(3);}
 double AccelerationX()const{return axis(4);}double AccelerationY()const{return axis(5);}double AccelerationZ()const{return axis(6);}
 struct Time{std::int64_t value;struct Span{std::int64_t v;std::int64_t count()const{return v;}};Span time_since_epoch()const{return{value};}};
 Time Timestamp()const{return{fixtureDuplicate?1000000:1000000+std::int64_t(pumpCalls)*10000};}
};
struct FixtureArgs{FixtureReading reading;FixtureReading Reading()const{return reading;}};
struct Handler{unsigned kind;std::string id;std::function<void(const FixtureArgs&)> callback;};
static std::map<std::int64_t,Handler> fixtureHandlers;static std::int64_t fixtureNextToken=0;
namespace winrt::Windows::Devices::Sensors {
template<unsigned Kind>class Sensor;
template<unsigned Kind>struct Operation{std::wstring id;Sensor<Kind> GetResults()const;};
template<unsigned Kind>class Sensor {
 std::wstring id_;
public:
 Sensor(std::nullptr_t=nullptr){}explicit Sensor(std::wstring id):id_(std::move(id)){}
 explicit operator bool()const{return !id_.empty();}
 std::wstring DeviceId()const{return fixtureWrongId?L"wrong-id":id_;}
 std::int32_t ReadingTransform()const{if(fixtureFrameFailure)throw winrt::hresult_error(-88);return fixtureReadingTransform;}
 unsigned ReportInterval()const{return fixtureReportInterval;}
 void ReportInterval(unsigned interval)const{++intervalWrites;fixtureReportInterval=interval;}
 FixtureReading GetCurrentReading()const{++currentReads;if(fixtureGetterHook)fixtureGetterHook();return {Kind,W2U(id_),!fixtureNullReading};}
 static Operation<Kind> FromIdAsync(const std::wstring& id){return{id};}
 template<class Callback>winrt::event_token ReadingChanged(Callback callback)const{
  ++subscribeCalls;const auto token=++fixtureNextToken;const auto copy=*this;
  fixtureHandlers[token]={Kind,W2U(id_),[callback,copy](const FixtureArgs& args){callback(copy,args);}};return{token};
 }
 void ReadingChanged(winrt::event_token token)const{++unsubscribeCalls;fixtureHandlers.erase(token.value);}
};
template<unsigned Kind>Sensor<Kind> Operation<Kind>::GetResults()const{++openCalls;if(fixtureOpenHook)fixtureOpenHook();if(fixtureOpenErrors.count(Kind))throw winrt::hresult_error(fixtureOpenErrors.at(Kind));return Sensor<Kind>(id);}
using Gyrometer=Sensor<0>;using Accelerometer=Sensor<1>;using GyrometerReading=FixtureReading;using AccelerometerReading=FixtureReading;
}
namespace ymcc::sensors {
template<class Operation,class Cancel>auto getStaResults(Operation op,ULONGLONG deadline,Cancel stop){if(stop())throw winrt::hresult_error(-ERROR_CANCELLED);if(GetTickCount64()>=deadline)throw winrt::hresult_error(-ERROR_TIMEOUT);return op.GetResults();}
}
static DWORD MsgWaitForMultipleObjectsEx(unsigned,void*,DWORD remaining,DWORD,DWORD){
 fixtureTick+=remaining;++pumpCalls;if(fixturePumpHook)fixturePumpHook();
 const auto handlers=fixtureHandlers;for(const auto& [token,handler]:handlers)handler.callback({FixtureReading{handler.kind,handler.id}});return 0;
}
static DWORD fixtureLastError=71;static bool fixtureWriteOk=true;static unsigned fixtureWrites=0;static std::map<std::wstring,std::string> fixtureFiles;
static DWORD GetLastError(){return fixtureLastError;}static void SetLastError(DWORD x){fixtureLastError=x;}
static std::wstring yemancc_data_dir(){return L"fixture";}static std::string nativeLifecycleTimestamp(){return "fixture-time";}
static bool sgWriteFileAtomic(const std::wstring& p,const std::string& body){++fixtureWrites;fixtureLastError=99;if(!fixtureWriteOk)return false;fixtureFiles[p]=body;return true;}
// @@SOURCE@@
static unsigned fixturePublication=1;
static unsigned fixtureRevocation=1;
static bool fixtureAdmitted=true;
struct PowerPolicyWriteScope {
 unsigned publication=fixturePublication;
 unsigned revocation=fixtureRevocation;
 bool current()const{return fixtureAdmitted&&revocation==fixtureRevocation;}
 bool publicationCurrent()const{return current()&&publication==fixturePublication;}
};
// @@PROBE@@
static json inputCaptureWindowsSourceProbeRequest(){return inputCaptureWindowsSourceProbeRequest(PowerPolicyWriteScope{});}
// Qualification behavior is composed in the dedicated selection fixture.
static json inputCaptureWindowsSourceEligibilityStatus(){return {{"scope","qualification-fixture-not-run"}};}
static json inputCaptureSensorApiInventoryStatus(){return json::object();}
static json inputCaptureWindowsProcessingReceiptSnapshot(){return json::object();}
static json inputCaptureWindowsSourceSelectionStatus(){return json::object();}
// @@EXPORT@@
static void prepareProbe(){fixtureAfterInventoryQueryHook={};fixtureMetaHook={};reset();fixtureHandlers.clear();fixtureNextToken=0;openCalls=subscribeCalls=unsubscribeCalls=pumpCalls=currentReads=intervalWrites=0;fixtureReportInterval=16;fixtureReadingTransform=0;fixtureFrameFailure=false;fixtureNullReading=false;fixtureGetterHook={};fixtureThreadAlive=fixtureWakeSuccess=g_inputCaptureReady=true;fixtureDuplicate=fixtureBadNumeric=fixtureWrongId=false;fixtureOpenHook={};fixturePumpHook={};fixtureOpenErrors.clear();fixtureLastError=71;fixtureWriteOk=true;fixtureWrites=0;fixtureFiles.clear();g_powerLifecycle=PowerLifecycle::Ready;g_windowsSourceProbeHistory.clear();g_windowsSourceProbePending.reset();g_windowsSourceProbeBusy=false;g_windowsSourceProbeNextId=0;inputCaptureWindowsProbeSetStaOpen(true);inputCaptureObserveWindowsInventory(ticket());}
static json runProbe(){const auto owner=g_inputCaptureSink;const auto selected=fixtureMeta;const auto beforeSamples=owner->samples;const auto ack=inputCaptureWindowsSourceProbeRequest();check(ack.value("ok",false),"request accepted with current qualified metadata");if(!ack.value("ok",false))return json::object();inputCaptureRunWindowsSourceProbe();const auto status=inputCaptureWindowsSourceProbeStatus();check(!g_windowsSourceProbeBusy&&fixtureHandlers.empty()&&subscribeCalls==unsubscribeCalls,"all subscriptions removed and busy cleared");check(intervalWrites==0,"probe never writes report interval");check(owner->samples==beforeSamples&&fixtureMeta.gyroDeviceId==selected.gyroDeviceId&&fixtureMeta.accelDeviceId==selected.accelDeviceId,"probe cannot write selected input or metadata");check(status.contains("lastObservation")&&status["lastObservation"].value("requestId",uint64_t{})==ack["requestId"],"result preserves exact request id");return status;}
static void purePolicy(){namespace pr=ymcc::sensors::probe;
 std::array<std::vector<inv::Device>,2> devices{{{device(g1),device(g2)},{device(a1),device(a2)}}};auto p=pr::plan(devices,true,true);check(p.pairs.size()==2&&!p.truncated,"plan finds two distinct metadata pairs");check(pr::plan(devices,false,true).pairs.empty()&&pr::plan(devices,true,false).pairs.empty(),"incomplete or stale metadata cannot plan opens");devices[0].push_back(device(g1));check([&]{const auto plan=pr::plan(devices,true,true);return std::count_if(plan.pairs.begin(),plan.pairs.end(),[](const auto& pair){return !pair.gyro.empty()&&!pair.accel.empty();})==1;}(),"duplicate id disqualifies provider");devices[0].back().id="acpi#imua#1#{gyro}";check([&]{const auto plan=pr::plan(devices,true,true);return std::count_if(plan.pairs.begin(),plan.pairs.end(),[](const auto& pair){return !pair.gyro.empty()&&!pair.accel.empty();})==1;}(),"case folded duplicate cannot evade plan");devices[0].back()=device("ACPI#IMUA#1#{GYRO-SECOND}");check([&]{const auto plan=pr::plan(devices,true,true);return std::count_if(plan.pairs.begin(),plan.pairs.end(),[](const auto& pair){return !pair.gyro.empty()&&!pair.accel.empty();})==1;}(),"multiple enabled gyros are not paired by order");
 devices={};for(unsigned i=0;i<8;++i){const auto provider="P"+std::to_string(i);devices[0].push_back({"g"+std::to_string(i),"",provider,true});devices[1].push_back({"a"+std::to_string(i),"",provider,true});}p=pr::plan(devices,true,true);check(p.pairs.size()==4&&p.eligiblePairs==8&&p.truncated,"four-pair budget remains explicit");
 const auto scope=ticket();pr::Collector c(scope,{{"P",g1,a1}},1000);c.opened(0,0);c.opened(0,1);check(c.observe(0,0,{1,2,3,100,1000},scope),"first finite observation accepted");check(!c.observe(0,0,{1,2,3,100,1001},scope)&&!pr::ready(c.snapshot().pairs[0].parts[0],1001),"duplicate timestamps cannot prove advancement");check(!c.observe(0,0,{1,2,3,99,1002},scope),"timestamp regression rejected");check(!c.observe(0,0,{1,2,3,101,999},scope),"receipt before probe start rejected");check(!c.observe(0,0,{1,2,3,101,2500},scope),"deadline excludes late observations");check(!c.observe(0,0,{(std::numeric_limits<double>::infinity)(),2,3,101,1002},scope),"nonfinite axes rejected");check(c.observe(0,0,{1,2,3,102,1003},scope)&&pr::ready(c.snapshot().pairs[0].parts[0],1003),"two distinct valid timestamps prove advancing evidence");check(!pr::ready(c.snapshot().pairs[0].parts[0],2504),"raw evidence expires without timestamp rewriting");
 check(!c.observe(0,0,{(std::numeric_limits<double>::quiet_NaN)(),2,3,103,1004},scope)&&!pr::ready(c.snapshot().pairs[0].parts[0],1004),"new invalid numeric report retires previously fresh usability");check(!c.observe(0,0,{1,2,3,103,1005},scope)&&!pr::ready(c.snapshot().pairs[0].parts[0],1005),"cached invalid-report timestamp cannot restore usability even with finite values");check(c.observe(0,0,{1,2,3,104,1005},scope)&&pr::ready(c.snapshot().pairs[0].parts[0],1005),"new progressing finite report restores usability");
 auto changed=scope;changed.power++;check(!c.observe(0,1,{1,2,3,105,1006},changed),"power change refuses callback");auto other=std::make_shared<Sink>();changed.binding=ymcc::windows_motion::retain(other,73);changed.power=scope.power;check(!c.observe(0,1,{1,2,3,105,1006},changed),"different owner with equal counters refuses callback");g_inputCaptureSink->activeBindingGeneration=74;check(!c.observe(0,1,{1,2,3,105,1006},scope),"retired owner binding refuses callback");g_inputCaptureSink->activeBindingGeneration=73;c.finish();check(!c.observe(0,1,{1,2,3,105,1006},scope),"late event after close refused");
}
int main(int argc,char**argv){try{
 prepareProbe();++fixtureInventoryRevocation;
 check(inputCaptureWindowsSourceProbeRequest()["reason"]=="inventory-not-current"&&openCalls==0,"same-generation Ready cannot use the pre-withdrawal WinRT census to start a probe");
 prepareProbe();const auto completed=runProbe();const auto completedHistory=completed["lastObservation"];
 ++fixturePublication;
 check(inputCaptureWindowsSourceProbeStatus()["currentPairEvidence"][0]["rawPairCurrent"]==true,"metadata-only publication refresh preserves completed raw evidence");
 fixtureAdmitted=false;++fixtureRevocation;
 auto expired=inputCaptureWindowsSourceProbeStatus();
 check(expired["contextCurrent"]==false&&expired["observationState"]=="source-retired"&&expired["currentPairEvidence"][0]["rawPairCurrent"]==false&&expired["currentPairEvidence"][0]["parts"][0]["rawSourceCurrent"]==false&&expired["lastObservation"]==completedHistory,"notification withdrawal invalidates live evidence but preserves recorded samples");
 fixtureAdmitted=true;++fixturePublication;
 expired=inputCaptureWindowsSourceProbeStatus();
 check(expired["contextCurrent"]==false&&expired["currentPairEvidence"][0]["rawPairCurrent"]==false&&expired["lastObservation"]==completedHistory,"same-generation Ready does not requalify previous probe");
 const auto renewed=runProbe();
 check(renewed["contextCurrent"]==true&&renewed["currentPairEvidence"][0]["rawPairCurrent"]==true&&renewed["lastObservation"]["requestId"]!=completedHistory["requestId"],"fresh probe after Ready requalifies only its own samples");
 prepareProbe();purePolicy();prepareProbe();auto status=runProbe();check(status["observationState"]=="complete"&&status["currentPairEvidence"].size()==2,"two real composition pairs complete");for(const auto& pair:status["currentPairEvidence"])check(pair["rawPairCurrent"]==true&&pair["transformQualified"]==false&&pair["eligibleForOutputSelection"]==false,"raw advancement never grants transform or output permission");const auto first=status["lastObservation"]["pairs"][0];check(first["parts"][0]["first"]["x"]==11&&first["parts"][1]["last"]["x"]==14,"actual raw gyro and accel callbacks preserved without matrix");check(first["parts"][0]["distinctTimestamps"]==2&&first["parts"][1]["distinctTimestamps"]==2,"two advancing event timestamps required per kind");const auto opens=openCalls;for(unsigned i=0;i<8;++i)(void)inputCaptureWindowsSourceProbeStatus();check(openCalls==opens&&g_inputCaptureSink->samples==0,"query never opens sensors or submits input");const auto history=status["lastObservation"];fixtureTick+=1501;status=inputCaptureWindowsSourceProbeStatus();check(status["currentPairEvidence"][0]["rawPairCurrent"]==false&&status["lastObservation"]==history,"history retained while current raw evidence expires");
 prepareProbe();fixtureEnumerate=[](auto kind,auto,const auto&){return kind==inv::Kind::Gyro?listing({device(g1),device("ACPI#IMUA#1#{GYRO-SECOND}")}):listing({device(a1)});};inputCaptureObserveWindowsInventory(ticket());status=runProbe();unsigned rawGyros=0,rawAccels=0;for(const auto& entry:status["currentPairEvidence"]){check(entry["rawPairCurrent"]==false,"ambiguous streams never acquire an invented pair");for(const auto& part:entry["parts"])if(part["rawSourceCurrent"]==true){if(part["kind"]=="gyro")++rawGyros;else ++rawAccels;}}check(openCalls==3&&rawGyros==2&&rawAccels==1&&status["observationState"]=="complete","same-provider two gyros and one accel all observed independently");
 prepareProbe();fixtureEnumerate=[](auto kind,auto,const auto&){return kind==inv::Kind::Gyro?listing({device(g1)}):inv::Listing{};};inputCaptureObserveWindowsInventory(ticket());status=runProbe();check(openCalls==1&&status["currentPairEvidence"][0]["rawPairCurrent"]==false&&status["currentPairEvidence"][0]["parts"][0]["rawSourceCurrent"]==true,"unpaired gyro can be observed without opening an empty accel id");
 prepareProbe();fixtureEnumerate=[](auto kind,auto,const auto&){return kind==inv::Kind::Gyro?listing({device(g1),device(g1)}):listing({device(a1)});};inputCaptureObserveWindowsInventory(ticket());status=runProbe();check(openCalls==2&&status["currentPairEvidence"].size()==2,"duplicate metadata source opened once without pairing");
 prepareProbe();fixtureEnumerate=[](auto kind,auto,const auto&){inv::Listing value;for(unsigned i=0;i<(kind==inv::Kind::Gyro?5u:4u);++i)value.devices.push_back(device("ACPI#IMUA#1#{"+std::string(kind==inv::Kind::Gyro?"GYRO":"ACCEL")+std::to_string(i)+"}"));value.reportedCount=value.devices.size();return value;};inputCaptureObserveWindowsInventory(ticket());status=runProbe();check(openCalls==8&&status["lastObservation"]["plannedSources"]==8&&status["lastObservation"]["observableSources"]==9&&status["lastObservation"]["truncated"]==true,"eight independent sources fit the explicit object limit and remaining source stays unobserved");for(const auto& entry:status["currentPairEvidence"])check(entry["rawPairCurrent"]==false,"bounded independent streams never acquire inferred pairs");
 prepareProbe();fixtureReportInterval=0;status=runProbe();check(currentReads>=8&&subscribeCalls==0&&intervalWrites==0&&status["observationState"]=="complete","default zero interval obtains advancing direct readings without changing rate");check(status["lastObservation"]["pairs"][0]["parts"][0]["reportIntervalMs"]==0,"zero observed interval is retained as default, not no sensor");
 prepareProbe();fixtureReportInterval=0;fixtureNullReading=true;status=runProbe();check(status["observationState"]=="timed-out"&&status["currentPairEvidence"][0]["rawPairCurrent"]==false&&status["lastObservation"]["pairs"][0]["parts"][0]["readErrors"].get<unsigned>()>0,"missing direct readings stay unknown and cannot pass");
 prepareProbe();fixtureGetterHook=[]{++fixturePower;};status=runProbe();check(currentReads==1&&openCalls==1&&status["observationState"]=="source-retired","retirement during direct read cancels remaining open/read work");
 prepareProbe();fixtureReadingTransform=2;status=runProbe();check(status["lastObservation"]["pairs"][0]["parts"][0]["readingTransform"]==2&&status["currentPairEvidence"][0]["rawPairCurrent"]==true,"remapped coordinate report retained without discarding raw observations");
 prepareProbe();fixtureFrameFailure=true;status=runProbe();check(status["lastObservation"]["pairs"][0]["parts"][0]["readingTransform"].is_null()&&status["lastObservation"]["pairs"][0]["parts"][0]["readingTransformHresult"]==-88&&status["currentPairEvidence"][0]["rawPairCurrent"]==true,"unavailable frame metadata stays unknown without breaking raw detection");
 prepareProbe();fixtureDuplicate=true;status=runProbe();check(status["observationState"]=="timed-out"&&status["currentPairEvidence"][0]["rawPairCurrent"]==false,"cached duplicate timestamps do not pass");check(status["lastObservation"]["pairs"][0]["parts"][0]["duplicateTimestamps"].get<unsigned>()>0,"duplicate evidence recorded");
 prepareProbe();fixtureBadNumeric=true;status=runProbe();check(status["currentPairEvidence"][0]["rawPairCurrent"]==false&&status["lastObservation"]["pairs"][0]["parts"][0]["rejectedNumeric"].get<unsigned>()>0,"nonfinite stream stays unusable with diagnostics");
 prepareProbe();fixtureWrongId=true;status=runProbe();check(subscribeCalls==0&&status["currentPairEvidence"][0]["rawPairCurrent"]==false,"FromId result identity must match before subscription");
 prepareProbe();fixtureOpenErrors[1]=-77;status=runProbe();check(status["observationState"]=="partial"&&status["currentPairEvidence"][0]["rawPairCurrent"]==false&&status["lastObservation"]["pairs"][0]["parts"][1]["openHresult"]==-77,"open failure remains distinct from source readiness");
 for(const std::string cause:{"power","binding","owner","stop","suspend","ready","metadata","command"}){
  prepareProbe();fixturePumpHook=[cause]{if(pumpCalls!=1)return;if(cause=="power")++fixturePower;if(cause=="binding")g_inputCaptureSink->activeBindingGeneration=74;if(cause=="owner")g_inputCaptureSink=std::make_shared<Sink>();if(cause=="stop")g_sensorThreadMailbox.submit(ymcc::sensors::ThreadRequest::Stop);if(cause=="suspend")g_powerLifecycle=PowerLifecycle::Suspended;if(cause=="ready")g_inputCaptureReady=false;if(cause=="metadata")fixtureMeta.gyroDeviceId="changed";if(cause=="command")g_sensorThreadMailbox.submit(ymcc::sensors::ThreadRequest::Resubscribe);};
  // Metadata mutation is an injected external change, not an observer write.
  const auto ack=inputCaptureWindowsSourceProbeRequest();check(ack.value("ok",false),"retirement test accepted");inputCaptureRunWindowsSourceProbe();status=inputCaptureWindowsSourceProbeStatus();check(!g_windowsSourceProbeBusy&&fixtureHandlers.empty(),"retirement releases all subscriptions "+cause);check(status["observationState"]==(cause=="command"?"cancelled":"source-retired"),"retirement has explicit terminal state "+cause);for(const auto& pair:status["currentPairEvidence"])check(pair["rawPairCurrent"]==false,"retired probe never supplies current evidence "+cause);if(cause=="metadata")check(status["lastObservation"]["selectedMetadataChangedDuringProbe"]==true&&status["lastObservation"]["selectionWrittenByProbe"]==false,"external metadata change distinguished from probe writes");
 }
 prepareProbe();const auto ack=inputCaptureWindowsSourceProbeRequest();check(ack.value("ok",false),"queued probe accepted");check(inputCaptureWindowsSourceProbeRequest()["reason"]=="busy","one pending probe bound");g_sensorThreadMailbox.submit(ymcc::sensors::ThreadRequest::Stop);inputCaptureRunWindowsSourceProbe();check(openCalls==0&&!g_windowsSourceProbeBusy,"stop before take cancels without opening");
 prepareProbe();check(inputCaptureWindowsSourceProbeRequest().value("ok",false),"abandon accepted request");inputCaptureRunWindowsSourceProbe(true);check(openCalls==0&&!g_windowsSourceProbeBusy&&inputCaptureWindowsSourceProbeStatus()["observationState"]=="cancelled","thread-exit abandon cannot open candidates");
 prepareProbe();check(inputCaptureWindowsSourceProbeRequest().value("ok",false),"pending before inactive binding accepted");g_inputCaptureSink->activeBindingGeneration=0;inv::Schedule schedule;actorTail(schedule);check(!g_windowsSourceProbeBusy&&openCalls==0&&inputCaptureWindowsSourceProbeStatus()["observationState"]=="source-retired","actual idle tail retires pending request even with generation zero");
 prepareProbe();fixtureOpenHook=[]{++fixturePower;};status=runProbe();check(openCalls==1&&subscribeCalls==0&&status["observationState"]=="source-retired","retirement during FromId cannot reach subscription");
 prepareProbe();fixtureOpenHook=[]{fixtureTick=3000;};status=runProbe();check(openCalls==1&&subscribeCalls==0&&status["observationState"]=="timed-out","deadline after immediate operation prevents new subscription");
 prepareProbe();unsigned metaReads=0;fixtureMetaHook=[&]{if(++metaReads==2)g_inputCaptureSink=std::make_shared<Sink>();};check(inputCaptureWindowsSourceProbeRequest()["reason"]=="source-changed"&&openCalls==0&&!g_windowsSourceProbeBusy,"equal counters on replacement owner cannot reuse old observation");fixtureMetaHook={};
 prepareProbe();fixtureAfterInventoryQueryHook=[]{g_inputCaptureSink=std::make_shared<Sink>();};check(inputCaptureWindowsSourceProbeRequest()["reason"]=="source-changed"&&openCalls==0&&!g_windowsSourceProbeBusy,"owner replacement after metadata query cannot borrow old observation at equal counters");fixtureAfterInventoryQueryHook={};
 prepareProbe();check(inputCaptureWindowsSourceProbeRequest().value("ok",false),"request before close accepted");inputCaptureWindowsProbeSetStaOpen(false);inputCaptureRunWindowsSourceProbe(true);check(!g_windowsSourceProbeBusy&&!g_windowsSourceProbePending&&inputCaptureWindowsSourceProbeRequest()["reason"]=="sensor-thread-unavailable"&&openCalls==0,"closed probe inbox cannot accept after final drain while STA handle remains live");
 for(unsigned race=0;race<100;++race){prepareProbe();std::atomic<bool> go{false};std::thread poster([&]{while(!go.load())std::this_thread::yield();(void)inputCaptureWindowsSourceProbeRequest();});std::thread closing([&]{while(!go.load())std::this_thread::yield();inputCaptureWindowsProbeSetStaOpen(false);});go=true;poster.join();closing.join();inputCaptureRunWindowsSourceProbe(true);check(!g_windowsSourceProbeBusy&&!g_windowsSourceProbePending&&openCalls==0,"request/STA-close race leaves no pending or busy orphan");}
 prepareProbe();fixtureAdmitted=false;
 check(inputCaptureWindowsSourceProbeRequest()["reason"]=="power-transition"&&openCalls==0&&!g_windowsSourceProbeBusy,"denied probe cannot enter the inbox");
 fixtureAdmitted=true;
 prepareProbe();fixtureAfterInventoryQueryHook=[]{++fixturePublication;};
 check(inputCaptureWindowsSourceProbeRequest()["reason"]=="power-transition"&&!g_windowsSourceProbePending&&!g_windowsSourceProbeBusy,"publication change during preparation rejects before queue");
 prepareProbe();check(inputCaptureWindowsSourceProbeRequest().value("ok",false),"current publication queues a probe");
 ++fixturePublication;inputCaptureRunWindowsSourceProbe();
 check(openCalls==0&&!g_windowsSourceProbeBusy&&inputCaptureWindowsSourceProbeStatus()["observationState"]=="source-retired","new Ready publication cannot open old pending probe");
 prepareProbe();fixtureOpenHook=[]{++fixturePublication;};status=runProbe();
 check(openCalls==1&&subscribeCalls==0&&status["observationState"]=="source-retired","same-cycle publication change in open prevents subscription and later opens");
 prepareProbe();fixturePumpHook=[]{++fixturePublication;};status=runProbe();
 check(subscribeCalls!=0&&subscribeCalls==unsubscribeCalls&&status["observationState"]=="source-retired","publication change during observation removes subscriptions and retires result");
 prepareProbe();g_windowsSensorInventory.clear();check(inputCaptureWindowsSourceProbeRequest()["reason"]=="inventory-not-current"&&openCalls==0,"missing census cannot become open request");
 prepareProbe();fixtureEnumerate=[](auto,auto,const auto&){return inv::Listing{};};inputCaptureObserveWindowsInventory(ticket());status=inputCaptureWindowsSourceProbeRequest();check(status["reason"]=="no-observable-winrt-source"&&status["doesNotMeanNoPhysicalSensor"]==true&&openCalls==0,"empty WinRT metadata does not deny MSI SensorAPI motion");
 prepareProbe();fixtureThreadAlive=false;check(inputCaptureWindowsSourceProbeRequest()["reason"]=="sensor-thread-unavailable"&&!g_windowsSourceProbeBusy,"dead STA cannot retain request");prepareProbe();fixtureWakeSuccess=false;check(inputCaptureWindowsSourceProbeRequest()["reason"]=="sensor-thread-wake-failed"&&!g_windowsSourceProbeBusy&&!g_windowsSourceProbePending,"failed wake rolls back queued probe");
 prepareProbe();status=runProbe();auto path=exportWindowsSensorEvidence();check(!path.empty()&&fixtureLastError==71,"actual export saves and restores caller error");const auto exported=json::parse(fixtureFiles.at(path));check(exported["sourceProbe"]["lastObservation"]["requestId"]==status["lastObservation"]["requestId"]&&exported["nativeEvidenceVersion"]==3&&exported["exportEntry"]=="logs.exportAll","existing log export includes actual raw probe evidence");fixtureWriteOk=false;check(exportWindowsSensorEvidence().empty(),"failed export cannot claim stale file");
 const auto report=json{{"status",failures.empty()?"pass":"fail"},{"checks",checks},{"failures",failures},{"actualNativeProbeRequest",true},{"actualNativeProbeExecution",true},{"actualNativeQueryAndExport",true},{"winrtBoundaryControlled",true},{"wholeNativeThreadProcExecuted",false},{"hardwareIo",false},{"normalAppStarted",false},{"newProductDlls",json::array()}};std::ofstream(argv[1])<<report.dump(2);std::cout<<checks<<" checks / "<<failures.size()<<" failures\n";return failures.empty()?0:1;
 }catch(const std::exception& e){std::cerr<<e.what()<<'\n';return 2;}}

