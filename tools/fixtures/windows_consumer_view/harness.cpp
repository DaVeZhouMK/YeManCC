// @@BASE@@
#include "windows_source_view.h"
#include "dsu_frame.h"
#include "sleep_power_observation.h"
using UINT32=std::uint32_t;using UINT64=std::uint64_t;using ULONGLONG=std::uint64_t;
// @@METADATA_DECL@@
// @@LEGACY_DECL@@
static std::mutex g_sensorMetaMx;
static InputCaptureSensorMeta g_sensorMeta;
static thread_local const InputCaptureSensorMeta* t_windowsProcessingMeta=nullptr;
static thread_local const ymcc::windows_motion::Stamp* t_windowsProcessingStamp=nullptr;
using WindowsSensorView=ymcc::sensors::view::Snapshot<InputCaptureSensorMeta>;
static thread_local const WindowsSensorView* t_windowsProcessingView=nullptr;
struct InputCaptureSensorSink {
 std::mutex mx;std::atomic<std::uint64_t> activeBindingGeneration{7};
 bool gyroOk=true,accelOk=true;double gx=1,gy=2,gz=3,ax=4,ay=5,az=6;
 std::uint64_t gyroBindingGeneration=7,accelBindingGeneration=7,gyroTimestamp100ns=100000,accelTimestamp100ns=100000;
 std::uint64_t gyroReceiptTick=1000,accelReceiptTick=1000,gyroSequence=5,accelSequence=6,gyroRejectedSamples=0,accelRejectedSamples=0;
 double gyroTimeOfDayMs=10,accelTimeOfDayMs=10;
};
static std::shared_ptr<InputCaptureSensorSink> g_inputCaptureSink;
static std::uint64_t currentPower=3;
static std::uint64_t fixturePowerRevision=1,fixturePowerNotification=1;
static std::uint64_t currentPowerGeneration(){return currentPower;}
static ymcc::sleeppower::SharedPowerV1 fixtureDsuPower(){
 using namespace ymcc::sleeppower;
 return {sizeof(SharedPowerV1),1,currentPowerGeneration(),fixturePowerRevision,fixturePowerNotification,0,kKnown|kHardwareAllowed,1};
}
[[maybe_unused]] static int __cdecl readSharedSystemPower(ymcc::sleeppower::SharedPowerV1* out,std::uint32_t bytes){
 if(bytes!=sizeof(*out))return 0;*out=fixtureDsuPower();return 1;
}
[[maybe_unused]] static bool sgShouldKeepInputDuringStandby(){return false;}
static bool fixtureModelBound=true;
static json inputCaptureCandidateMatrixReceipt(const InputCaptureSensorMeta&){const auto value=model();return{{"gyro",{{"id",value.gyroMatrixId},{"sourceSha256",value.gyroSha256}}},{"accel",{{"id",value.accelMatrixId},{"sourceSha256",value.accelSha256}}}};}
static json inputCaptureMotionCapabilityReceipt(const InputCaptureSensorMeta&,bool){return{{"deviceClass",model().deviceClass},{"sourceRoute","windows-sensors"},{"modelSelectorBound",fixtureModelBound}};}
static double hcSinkTimeOfDayMs(std::uint64_t timestamp)noexcept{return double(timestamp/10000);}
// @@EVIDENCE@@
// @@VIEW@@
static WindowsSensorView fixtureSensorView(){
#if YMCC_FIXTURE_SPLIT_VIEW
 auto defaultView=inputCaptureWindowsDefaultViewSnapshot(false);
 std::optional<WindowsSensorView> privateView;
 return inputCaptureWindowsSensorViewSnapshot(defaultView,privateView);
#else
 return inputCaptureWindowsSensorViewSnapshot();
#endif
}
// @@META_GETTER@@
// @@LEGACY_GETTER@@
static void ymccResolveMachineIdentityOnce(){}static void inputCaptureResolveHcMotionSelector(){}
// Controlled processor boundary for this raw-view test; real-DLL ownership has a separate suite.
static std::shared_ptr<std::atomic<bool>> fixtureProcessingLease=std::make_shared<std::atomic<bool>>(true);
static bool inputCaptureLegionControllerMotionRoute(){return false;}
static bool inputCaptureWindowsProcessingAdopt(WindowsSensorView& view){
 if(view.privateSource&&!view.processingOwnerAccepted)return false;
 view.submission=ymcc::windows_motion::forProcessing(view.submission,fixtureProcessingLease);
 return ymcc::windows_motion::current(view.submission);
}
static void inputCaptureWindowsProcessingRetire(){fixtureProcessingLease->store(false);}

struct TickCosts{std::uint64_t metaUs=0;};static TickCosts g_tickPreHostSub;static constexpr int kTickCostPreHostMeta=0;
struct TickPreHostSubScope{TickPreHostSubScope(int,std::uint64_t*){}};
static std::atomic<unsigned> g_xinputTopologyEpoch{1},g_xinputSlotIdentityEpoch{1};
static std::atomic<std::uint64_t> g_msiMainSourceRevision{1},g_msiFeedbackModeGeneration{1};
static bool inputHostPhysicalPublicationSourceAdmitted(bool live,bool){return live;}
static bool legionMotionSubmissionCurrent(const ymcc::legion_motion::Sample&,std::uint64_t){return false;}
struct InputFrameSubmission{ymcc::input::frameSubmission::Ticket ticket;std::optional<ymcc::windows_motion::Stamp> windowsMotion;bool rejected=false;ymcc::input::frameSubmission::Verdict reason=ymcc::input::frameSubmission::Verdict::Allowed;};
// @@HOST_GATE@@
// @@DSU_POWER_POLICY@@
// @@DSU_GATE@@
struct ReadView{std::array<double,6> raw{};bool gyro=false,accel=false;InputCaptureSensorMeta meta;InputCaptureLegacySensorFields fields;ymcc::windows_motion::Stamp stamp,calibration,reviewed,dsu,host;std::uint64_t gyroSequence=0,accelSequence=0;};
// This fixture exercises the Windows route with no Neptune processor.
namespace ymcc::capabilities::deck { constexpr int motionProvider=1; }
static ReadView readConsumer(const std::function<void()>& between={}){
 double gx=0,gy=0,gz=0,ax=0,ay=0,az=0;bool gyro=false,accel=false;
 std::uint64_t gyroTimestamp100ns=0,accelTimestamp100ns=0,gyroReceiptTick=0,accelReceiptTick=0,gyroSequence=0,accelSequence=0,gyroRejectedSamples=0,accelRejectedSamples=0,gyroBindingGeneration=0,accelBindingGeneration=0;
 double gyroTimeOfDayMs=0,accelTimeOfDayMs=0;
 enum class YmccFamily { Other, ValveSteamDeck };
 const struct { YmccFamily family; } g_machineIdentity{YmccFamily::Other};
 const int inputSource=0,connectedMask=0;
 const bool live=true;
 std::optional<int> g_neptuneProcessor;
// @@CONSUMER_PREFIX@@
 if(between)between();
// @@CONSUMER_META@@
 ReadView result;result.raw={gx,gy,gz,ax,ay,az};result.gyro=gyro;result.accel=accel;result.meta=sensorMeta;result.fields=inputCaptureLegacySensorFieldsSnapshot();result.stamp=windowsSensorView.submission;result.gyroSequence=gyroSequence;result.accelSequence=accelSequence;
// @@CALIBRATION_STAMP@@
 result.calibration=calibrationSensorFrame;
 const bool reviewed=true,hcMatrixAdmitted=true,calibrationPairProven=false;
// @@REVIEWED_STAMP@@
 result.reviewed=reviewedFrame;
 ymcc::dsu::Frame dsuFrame;
// @@DSU_STAMP@@
 result.dsu=dsuFrame.source.windows;
 const bool controllerMotionRoute=false,gyroSubmitAllowed=true;
// @@HOST_STAMP@@
 result.host=windowsMotionSource;
 return result;
}
template<class Slot> static auto fixtureLoadPublication(Slot& slot) {
 if constexpr(requires { slot.load(); }) return slot.load();
 else return std::atomic_load(&slot);
}
template<class Slot,class Value> static void fixtureStorePublication(Slot& slot,Value&& value) {
 if constexpr(requires { slot.store(std::forward<Value>(value)); }) slot.store(std::forward<Value>(value));
 else std::atomic_store(&slot,std::forward<Value>(value));
}
static void resetView(){
#if YMCC_FIXTURE_SELECTION_OWNER
 g_windowsSelectionWorkerContext.store(std::shared_ptr<const WindowsSelectionWorkerContext>{});
 std::atomic_store(&g_windowsDefaultSelectedRoute,std::shared_ptr<const ss::ActiveSource>{});
#endif
#if YMCC_FIXTURE_PUBLICATION_FENCE
 fixtureStorePublication(g_windowsDefaultPublicationFence,std::shared_ptr<const ymcc::windows_motion::PublicationFence>{});
#endif
fixtureProcessingLease=std::make_shared<std::atomic<bool>>(true);g_inputCaptureSink=std::make_shared<InputCaptureSensorSink>();g_sensorMeta={};g_sensorMeta.gyroDeviceId="HID#VID_8087&PID_0AC2#1#{GYRO}";g_sensorMeta.accelDeviceId="HID#VID_8087&PID_0AC2#1#{ACCEL}";g_sensorMeta.gyroFamily=g_sensorMeta.accelFamily="sensorapi";g_sensorMeta.gyroHcLegacyFields=g_sensorMeta.accelHcLegacyFields=true;g_sensorMeta.gyroPresent=g_sensorMeta.accelPresent=true;g_windowsChoiceCounter->activeBindingGeneration=20;g_windowsSourceModuleLifetime=1;fixtureStorePublication(g_windowsPrivateConsumerProjection,std::shared_ptr<const WindowsPrivateConsumerProjection>{});currentPower=3;fixtureModelBound=true;t_windowsProcessingMeta=nullptr;t_windowsProcessingStamp=nullptr;g_xinputTopologyEpoch=1;g_xinputSlotIdentityEpoch=1;}
template<class Source> static void setDsuPower(Source& source){
 auto power=fixtureDsuPower();power.generation=3;
 if constexpr(requires{source.sharedPower;})source.sharedPower=power;
 else source.power=power.generation; // The fixed pre-publication control uses the old frame.
}
static ymcc::dsu::Frame dsuFor(const ymcc::windows_motion::Stamp& stamp){ymcc::dsu::Frame value;value.live=value.motionReady=true;setDsuPower(value.source);value.source.windows=stamp;auto& physical=value.source.physical;physical.window={1,fakeNow,fakeNow,3,1,true};physical.identity=1;physical.live=physical.routeKnown=true;value.validate=inputCaptureDsuFrameCurrent;value.raw={1,2,3,4,5,6};value.transformed=value.raw;return value;}
static bool hostFor(const ymcc::windows_motion::Stamp& stamp,bool neutral=false){InputFrameSubmission frame;frame.ticket.neutral=neutral;frame.windowsMotion=stamp;return inputHostWindowsMotionSubmissionCurrent(frame);}
static void attachPrivate(Backend& backend,bool accepted,bool committed=true){
#if YMCC_FIXTURE_SELECTION_OWNER
 inputCaptureWindowsSelectionPublishContext();auto context=g_windowsSelectionWorkerContext.load();
 if(!context){auto created=std::make_shared<WindowsSelectionWorkerContext>();created->capture=backend.parent().scope;created->lifetime=backend.parent().lifetime;created->model=model();context=created;
  g_windowsSelectionWorkerContext.store(context);}
#endif
 auto value=std::make_shared<WindowsPrivateConsumerProjection>();
#if YMCC_FIXTURE_SELECTION_OWNER
 value->context=context;
#endif
 value->source=backend.retained;value->selected=Backend::current(&backend);value->parent=backend.parent();value->processingOwnerAccepted=accepted;
#if YMCC_FIXTURE_PUBLICATION_FENCE
 const auto frame=value->source->frame(value->selected,value->parent,fakeNow);if(!frame||!frame->captureScope)throw std::runtime_error("fixture private frame unavailable");
 auto stamp=ymcc::windows_motion::guarded(frame->captureScope->binding,frame->scope.binding,value->selected.captureLease);
 if(committed)stamp=ymcc::windows_motion::forProcessing(stamp,fixtureProcessingLease);
 value->publication=committed?ymcc::windows_motion::PublicationFence::committed(stamp):ymcc::windows_motion::PublicationFence::pending(stamp);
#endif
 fixtureStorePublication(g_windowsPrivateConsumerProjection,std::shared_ptr<const WindowsPrivateConsumerProjection>(std::move(value)));
}
int main(int argc,char** argv){try{
 check(inputCaptureSensorProviderKey("ACPI#bosc0200#1#{aabbccdd-eeff-1234}")=="ACPI#BOSC0200#1","ACPI class suffix is not part of provider identity");
 check(inputCaptureSensorProviderKey("HID#vid_8087#7&other#{aabbccdd-eeff-1234}")=="HID#VID_8087#7&OTHER","HID provider keeps the physical instance");
 check(inputCaptureSensorProviderKey("HID#pad#one#{other}acpi#bosc0200#2#{class}")=="ACPI#BOSC0200#2","later ACPI token retains precedence");
 check(inputCaptureSensorProviderKey("unknown-source#{lowercase-aabbccdd}")=="UNKNOWN-SOURCE#{LOWERCASE-AABBCCDD}","unrecognized source retains its complete normalized suffix");
 resetSdk();resetView();auto first=readConsumer();check(first.gyro&&first.accel&&first.raw==std::array<double,6>{1,2,3,4,5,6},"actual default processor prefix consumes exact coherent raw fields");check(first.meta.gyroFamily=="sensorapi"&&first.fields.gyro&&first.fields.accel,"actual metadata and MSI field helpers read pinned source");for(const auto& stamp:{first.calibration,first.reviewed,first.dsu,first.host})check(ymcc::windows_motion::same(stamp,first.stamp),"actual four consumer assignments share same composite stamp");check(hostFor(first.host)&&ymcc::dsu::admit(dsuFor(first.dsu),fakeNow).motion,"actual Host/DSU gates accept current source");++g_windowsChoiceCounter->activeBindingGeneration;check(!hostFor(first.host)&&!ymcc::dsu::admit(dsuFor(first.dsu),fakeNow).motion,"default frames before first choice retire while default capture remains alive");check(g_inputCaptureSink->activeBindingGeneration==7,"choice cutover never resets default capture counter");
 resetView();auto pinned=readConsumer([]{std::lock_guard<std::mutex> lock(g_sensorMetaMx);g_sensorMeta.gyroDeviceId="changed";g_sensorMeta.gyroFamily="winrt";g_sensorMeta.gyroHcLegacyFields=false;});check(pinned.meta.gyroDeviceId!="changed"&&pinned.fields.gyro,"metadata and legacy layout cannot change midway through actual processor prefix");check(!t_windowsProcessingMeta&&!t_windowsProcessingStamp,"processing scope restores thread-local view");
 resetView();auto outer=fixtureSensorView();{ymcc::sensors::view::ProcessingScope<InputCaptureSensorMeta> scope(outer,t_windowsProcessingMeta,t_windowsProcessingStamp);try{auto inner=outer;inner.metadata.gyroDeviceId="inner";ymcc::sensors::view::ProcessingScope<InputCaptureSensorMeta> nested(inner,t_windowsProcessingMeta,t_windowsProcessingStamp);check(inputCaptureSensorMetaSnapshot().gyroDeviceId=="inner","nested scope pins its own metadata");throw std::runtime_error("unwind");}catch(...){check(inputCaptureSensorMetaSnapshot().gyroDeviceId==outer.metadata.gyroDeviceId,"exception restores outer processing metadata");}}check(!t_windowsProcessingMeta&&!t_windowsProcessingStamp,"exception leaves no stale processing pointer");
 resetView();{auto outer=fixtureSensorView();outer.profile="profile-a";outer.calibrationKey="key-a";
 {ymcc::sensors::view::ProcessingScope<InputCaptureSensorMeta> scope(outer,t_windowsProcessingMeta,t_windowsProcessingStamp,&t_windowsProcessingView);check(t_windowsProcessingView==&outer&&t_windowsProcessingView->calibrationKey=="key-a","actual processing scope pins the complete profile and key");
 try{auto inner=outer;inner.profile="profile-b";inner.calibrationKey="key-b";ymcc::sensors::view::ProcessingScope<InputCaptureSensorMeta> nested(inner,t_windowsProcessingMeta,t_windowsProcessingStamp,&t_windowsProcessingView);check(t_windowsProcessingView==&inner&&t_windowsProcessingView->profile=="profile-b","nested scope pins its own complete profile");throw std::runtime_error("unwind-profile");}catch(...){check(t_windowsProcessingView==&outer&&t_windowsProcessingView->calibrationKey=="key-a","exception restores the complete outer profile");}}
 check(!t_windowsProcessingView&&!t_windowsProcessingMeta&&!t_windowsProcessingStamp,"complete processing scope leaves no stale thread-local source");}
 resetView();auto cpuFrame=readConsumer();auto rawCapture=cpuFrame.stamp;rawCapture.processingLease.reset();
 check(bool(cpuFrame.stamp.processingLease)&&hostFor(cpuFrame.host)&&ymcc::dsu::admit(dsuFor(cpuFrame.dsu),fakeNow).motion,"controlled CPU owner reaches actual Host and DSU gates");
 fixtureProcessingLease->store(false);
 check(ymcc::windows_motion::current(rawCapture),"retiring processor keeps the native capture and choice alive");
 check(!hostFor(cpuFrame.host)&&!ymcc::dsu::admit(dsuFor(cpuFrame.dsu),fakeNow).motion,"retired CPU lease rejects already-built Host and DSU frames");
 check(!ymcc::windows_motion::current(cpuFrame.calibration)&&!ymcc::windows_motion::current(cpuFrame.reviewed),"calibration and reviewed stamps share the CPU revocation");
 auto replacement=std::make_shared<std::atomic<bool>>(true);auto redecorated=ymcc::windows_motion::forProcessing(cpuFrame.stamp,replacement);
 check(!ymcc::windows_motion::current(redecorated),"an expired CPU decoration cannot be replaced to revive the frame");
 resetView();auto beforeStop=readConsumer();g_inputCaptureSink->activeBindingGeneration=0;check(!hostFor(beforeStop.host)&&!ymcc::dsu::admit(dsuFor(beforeStop.dsu),fakeNow).motion,"default physical capture retirement reaches actual final gates");check(hostFor(beforeStop.host,true),"neutral source release remains permitted by the actual source gate");auto neutral=dsuFor(beforeStop.dsu);neutral.semanticNeutral=true;auto release=ymcc::dsu::admit(neutral,fakeNow);check(release.pad&&!release.motion,"DSU neutral cannot revive motion");
 resetView();auto malformed=readConsumer().stamp;malformed.choiceBinding.reset();check(!ymcc::windows_motion::current(malformed),"missing choice pointer cannot retain nonzero choice generation");auto guardedAgain=ymcc::windows_motion::guarded(readConsumer().stamp,ymcc::windows_motion::retain(g_windowsChoiceCounter,20));check(!ymcc::windows_motion::current(guardedAgain),"existing guard cannot be overwritten to revive a stamp");
 resetSdk();resetView();{Backend backend;backend.choice=g_windowsChoiceCounter;backend.active.scope.binding=ymcc::windows_motion::retain(backend.choice,20);backend.defaultFrame();const auto original=readConsumer();ss::SelectionTransaction txn;check(txn.apply(request(1),backend.ops()).outcome==ss::Outcome::Committed,"actual typed private preparation supplies selected consumer cache");attachPrivate(backend,false);auto pending=readConsumer();check(!pending.gyro&&!pending.accel,"private data is not processed before processor ownership acceptance");attachPrivate(backend,true);auto selected=readConsumer();check(selected.gyro&&selected.accel&&selected.raw==std::array<double,6>{1,2,3,104,105,106},"actual private cache frame reaches processor prefix");check(selected.meta.gyroFamily=="winrt"&&!selected.fields.gyro&&!selected.fields.accel,"private WinRT source never borrows default MSI field layout");const auto fresh=backend.retained->evidence(fakeNow,backend.parent());check(selected.gyroSequence==fresh.sources[0].observations.distinct&&selected.accelSequence==fresh.sources[1].observations.distinct,"raw values and sequence metadata come from one cache frame");check(!hostFor(original.host)&&hostFor(selected.host),"first private choice retires original output while preserving original capture");check(ymcc::dsu::admit(dsuFor(selected.dsu),fakeNow).motion,"actual DSU gate admits current private snapshot");backend.leases.at(backend.active.resource)->close();check(!hostFor(selected.host)&&!ymcc::dsu::admit(dsuFor(selected.dsu),fakeNow).motion,"native close revokes already-built private final submissions");fixtureStorePublication(g_windowsPrivateConsumerProjection,std::shared_ptr<const WindowsPrivateConsumerProjection>{});backend.cleanup();}
 resetSdk();resetView();{Backend backend;backend.choice=g_windowsChoiceCounter;backend.active.scope.binding=ymcc::windows_motion::retain(backend.choice,20);backend.defaultFrame();ss::SelectionTransaction txn;
 check(txn.apply(request(1),backend.ops()).outcome==ss::Outcome::Committed,"private capture supplies actual candidate publication test");attachPrivate(backend,true,false);auto candidate=readConsumer();
 check(candidate.gyro&&candidate.accel&&ymcc::windows_motion::current(candidate.stamp),"candidate input and processing remain current before output commitment");
 check(!hostFor(candidate.host)&&!ymcc::dsu::admit(dsuFor(candidate.dsu),fakeNow).motion,"uncommitted candidate cannot pass actual Host or DSU final gates");
#if YMCC_FIXTURE_PUBLICATION_FENCE
 check(hostFor(candidate.host,true),"neutral release remains available while candidate publication is withheld");
 InputFrameSubmission pendingSubmission;pendingSubmission.windowsMotion=candidate.host;
 check(!inputHostWindowsMotionSubmissionCurrent(pendingSubmission)&&pendingSubmission.reason==ymcc::input::frameSubmission::Verdict::SourcePublicationPending&&std::string(ymcc::input::frameSubmission::name(pendingSubmission.reason))=="windows-source-publication-not-committed","uncommitted output has a distinct diagnostic reason from a retired input");
 const auto padOnly=ymcc::dsu::admit(dsuFor(candidate.dsu),fakeNow);check(padOnly.pad&&!padOnly.motion,"pending motion keeps physical DSU pad admission independent");

 auto held=fixtureLoadPublication(g_windowsPrivateConsumerProjection);const auto pendingFence=held->publication;
 attachPrivate(backend,true,true);auto committed=readConsumer();
 check(hostFor(committed.host)&&ymcc::dsu::admit(dsuFor(committed.dsu),fakeNow).motion,"fresh committed snapshot passes actual final gates");
 check(!hostFor(candidate.host)&&!ymcc::dsu::admit(dsuFor(candidate.dsu),fakeNow).motion,"committing fresh snapshot never reopens an older pending frame");
 check(ymcc::windows_motion::sameInput(candidate.stamp,committed.stamp)&&ymcc::windows_motion::same(candidate.stamp,committed.stamp),"publication change preserves actual input and calibration provenance");
 auto promoted=ymcc::windows_motion::forPublication(candidate.stamp,fixtureLoadPublication(g_windowsPrivateConsumerProjection)->publication);
 check(!ymcc::windows_motion::current(promoted),"already-built candidate stamp cannot be redecorated for publication");
 auto changedCpu=committed.stamp;changedCpu.processingLease=std::make_shared<std::atomic<bool>>(true);
 check(!hostFor(changedCpu)&&!ymcc::dsu::admit(dsuFor(changedCpu),fakeNow).motion,"commit grant cannot be borrowed by another live CPU processing lease");
 const auto granted=fixtureLoadPublication(g_windowsPrivateConsumerProjection)->publication;granted->revoke();
 check(ymcc::windows_motion::current(committed.stamp)&&!hostFor(committed.host)&&!ymcc::dsu::admit(dsuFor(committed.dsu),fakeNow).motion,"publication revocation keeps sampling and CPU alive but rejects retained output");
 auto noPermission=committed.stamp;noPermission.publication.reset();check(!hostFor(noPermission),"private native lease fails output closed when publication fence is omitted");
 auto other=committed.stamp;other.captureLease=std::make_shared<std::atomic<bool>>(true);
 check(!ymcc::windows_motion::currentForOutput(other),"permission cannot be borrowed by a different native capture lease");
 check(!ymcc::windows_motion::PublicationFence::committed(ymcc::windows_motion::guarded(held->selected.frame->captureScope->binding,held->selected.scope.binding,held->selected.captureLease)),"unprocessed source cannot mint a committed publication fence");
#endif
 fixtureStorePublication(g_windowsPrivateConsumerProjection,std::shared_ptr<const WindowsPrivateConsumerProjection>{});backend.cleanup();}
#if YMCC_FIXTURE_PUBLICATION_FENCE
 resetView();{const auto raw=fixtureSensorView();const auto withheld=ymcc::windows_motion::PublicationFence::pending(raw.submission);fixtureStorePublication(g_windowsDefaultPublicationFence,withheld);const auto pendingDefault=readConsumer();
 check(pendingDefault.gyro&&pendingDefault.fields.gyro&&ymcc::windows_motion::current(pendingDefault.stamp)&&!hostFor(pendingDefault.host),"default return can process original MSI SensorAPI data while its publication is withheld");
 const auto restored=ymcc::windows_motion::PublicationFence::committed(pendingDefault.stamp);fixtureStorePublication(g_windowsDefaultPublicationFence,restored);const auto resumed=readConsumer();
 check(hostFor(resumed.host)&&!hostFor(pendingDefault.host),"default commitment admits only fresh committed snapshots");
 restored->revoke();check(!hostFor(resumed.host)&&ymcc::windows_motion::current(resumed.stamp),"default publication revoke preserves original capture and processor");
 fixtureStorePublication(g_windowsDefaultPublicationFence,std::shared_ptr<const ymcc::windows_motion::PublicationFence>{});
 check(hostFor(readConsumer().host)&&!hostFor(resumed.host),"ending explicit control restores the original default policy without reviving its revoked frames");}
#endif
 resetSdk();resetView();{Backend backend;backend.choice=g_windowsChoiceCounter;backend.active.scope.binding=ymcc::windows_motion::retain(backend.choice,20);backend.defaultFrame();ss::SelectionTransaction txn;check(txn.apply(request(1),backend.ops()).outcome==ss::Outcome::Committed,"private source for model-binding guard");attachPrivate(backend,true);fixtureModelBound=false;auto missing=readConsumer();check(!missing.gyro&&!missing.accel,"unbound model cannot enter private processor snapshot");fixtureStorePublication(g_windowsPrivateConsumerProjection,std::shared_ptr<const WindowsPrivateConsumerProjection>{});backend.cleanup();}
 }catch(const std::exception& error){failures.push_back(std::string("fixture exception: ")+error.what());}
 check(ymcc::sensors::sensorapi::fixtureCalls==0,"unselected SensorAPI SDK leaf is never invoked by typed consumer scope");
 json report={{"status",failures.empty()?"pass":"fail"},{"checks",checks},{"failures",failures},{"actualSnapshotGettersProcessorPrefixFourStampsAndFinalGatesExecuted",true},{"sdkModelAndProcessorAcceptanceControlled",true},{"wholeBusExecuted",false},{"realGamepadMotionExecuted",false},{"hardwareIo",false},{"newProductDlls",json::array()}};if(argc>1)std::ofstream(argv[1])<<report.dump(2);std::cout<<report.dump()<<std::endl;return failures.empty()?0:1;}
