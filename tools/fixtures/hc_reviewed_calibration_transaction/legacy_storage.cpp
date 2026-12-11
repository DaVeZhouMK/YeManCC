// Existing calibration consumer, legacy storage mode: no sensor, DLL or device.
#define NOMINMAX
#include <windows.h>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <functional>
#include <algorithm>
#include <atomic>
#include <cmath>
#include <limits>
#include <cstdlib>
#include <cctype>
#include <chrono>
#include <vector>
#include "json.hpp"
#include "settings_baseline.h"
#include "reviewed_gyro_calibration.h"
#include "hc_model_motion_catalog.h"
using json=nlohmann::json;
namespace candidate {
enum class YmccFamily{Unknown};struct Identity{YmccFamily family{};std::string deviceClass;};static Identity g_machineIdentity;
struct View{bool privateSource=false;};static View* t_windowsProcessingView=nullptr;
static const ymcc::hc_model_motion::Recipe* inputCaptureSourceQualifiedCalibrationRecipe(){return nullptr;}
static const ymcc::hc_model_motion::Recipe* inputCaptureExtendedCalibrationRecipe(){return nullptr;}
static const ymcc::hc_model_motion::Recipe* inputCaptureReviewedCalibrationRecipe(){return nullptr;}
static json inputCaptureExtendedCalibrationSourceIdentity(const std::string&){return nullptr;}
struct InputCaptureSensorMeta{bool gyroPresent=true;std::string gyroDeviceId="fixture-legacy-device";};static InputCaptureSensorMeta g_sensorMeta;
static InputCaptureSensorMeta inputCaptureSensorMetaSnapshot(){return g_sensorMeta;}
static std::string inputCaptureCalibrationStorageKey(const std::string&);
static std::function<void()> fixtureAfterFlush;
static bool fixtureFailFlush=false;static unsigned fixtureFlushCalls=0,fixtureFailFlushAt=0;
static BOOL FlushFileBuffers(HANDLE handle){if(fixtureFailFlush||++fixtureFlushCalls==fixtureFailFlushAt){SetLastError(ERROR_WRITE_FAULT);return FALSE;}const auto result=::FlushFileBuffers(handle);if(result&&fixtureAfterFlush){auto action=std::move(fixtureAfterFlush);fixtureAfterFlush={};action();}return result;}
static std::vector<json> fixtureEvents,fixtureUiEvents;
static void appendNativeLifecycleLog(const char* name,const json& value){fixtureEvents.push_back({{"event",name},{"body",value}});}
static void gamepadSerialPostEvent(const char* name,const json& value){fixtureUiEvents.push_back({{"event",name},{"body",value}});}
// @@STORAGE_FUNCTIONS@@
static bool fixtureSessionCurrent=true;
static bool inputCaptureStoreCalibration(const std::string& id,float x,float y,float z,int weight,float confidence) {
    return inputCaptureStoreCalibration(id,x,y,z,weight,confidence,[]{return fixtureSessionCurrent;});
}
static std::string inputCaptureCalibrationStorageKey(const std::string& id){return inputCaptureCalibrationKeyUpper(id);}
enum class GyroCalibStage{None,ApplyOffset,ExitManual};static std::atomic<GyroCalibStage> g_gyroCalibStageAtomic{GyroCalibStage::None};
static std::atomic<bool> g_autoCalibTrusted{false},g_autoCalibFinished{false},g_calibSourceAuto{false};
static bool g_gyroCalibMsiSession=false,g_gmProcessedThisTick=true,g_gyroCalibFreshPairThisTick=true;
static std::uint64_t g_gyroCalibSessionBinding=1,g_gyroCalibBindingThisTick=1;static std::string g_gyroCalibSessionDeviceId="fixture-legacy-device";
static unsigned g_gyroCalibProcessedTicks=1,g_gyroCalibPollWindowMs=3000;
static float g_gyroCalibConfidence=1,g_gyroCalibOx=0,g_gyroCalibOy=0,g_gyroCalibOz=0;
// @@TRUST_DECLARATION@@
static int handle=1;static void* g_gm=&handle;
static ymcc::reviewed_calibration::Offset effectiveOffset;
static void g_gmSetOffset(void*,float x,float y,float z,int weight){effectiveOffset={x,y,z,weight};}
static void g_gmGetOffset(void*,float* x,float* y,float* z){*x=effectiveOffset.x;*y=effectiveOffset.y;*z=effectiveOffset.z;}
static void g_gmSetMode(void*,int){}
static void inputCapturePostCalibStatus(int){}
static void inputCaptureRestoreManualGyroPrior(){}
static void inputCaptureGyroCalibrationStamp(json&){}
static void inputCaptureReviewedCalibrationNoteApplied(const std::string&,int){}
static struct {} g_windowsManualGyroPrior;
static void inputCaptureGyroCalibrationTick(){const auto autoMeta=inputCaptureSensorMetaSnapshot();const auto sessionCurrent=[]{return fixtureSessionCurrent;};switch(g_gyroCalibStageAtomic.load()){
// @@ACTUAL_APPLY_OFFSET@@
default:break;}}
static ymcc::reviewed_calibration::Context g_reviewedCalibrationContext;
static const std::chrono::steady_clock::time_point g_gmSessionStart{};
static bool fixtureSourceCurrent=true;
static unsigned manualReleases=0;
static void inputCaptureManualGyroRelease(){++manualReleases;}
static bool inputCaptureGyroCalibrationPowerCurrent(){return true;}
static bool inputCaptureReviewedCalibrationSourceCurrent(const ymcc::reviewed_calibration::Source& source){
 return fixtureSourceCurrent&& &source==&g_reviewedCalibrationContext.transaction.source;
}
// @@ACTUAL_REVIEWED_FINALIZE@@
}
static int checks=0;static json failures=json::array();
static void txCheck(bool ok,const std::string& label){++checks;if(!ok)failures.push_back(label);}
int main(int argc,char**argv){try{
 if(argc!=2)return 2;const auto file=std::filesystem::path(candidate::inputCaptureCalibrationJsonPath());
 const auto expected=std::filesystem::path(argv[1]).parent_path()/"isolated-appdata"/"YeManCC"/"calibration.json";
 if(std::filesystem::absolute(file).lexically_normal()!=std::filesystem::absolute(expected).lexically_normal())throw std::runtime_error("Legacy fixture cannot access real calibration path");
 std::filesystem::create_directories(file.parent_path());std::uint64_t scenarios=0;
 const auto read=[&](){json value;std::ifstream input(file);input>>value;return value;};
 const auto bytes=[&](){std::ifstream input(file,std::ios::binary);return std::string(std::istreambuf_iterator<char>(input),{});};
 const auto writeText=[&](const std::string& value){std::ofstream output(file,std::ios::binary|std::ios::trunc);output<<value;if(!output)throw std::runtime_error("Legacy fixture setup failed");};
 const auto lastResult=[&](){for(auto i=candidate::fixtureEvents.rbegin();i!=candidate::fixtureEvents.rend();++i)if((*i)["event"]=="gyro-calibration-result")return (*i)["body"];throw std::runtime_error("No actual ApplyOffset receipt");};
 // @@LEGACY_STORAGE_STORM@@
 const auto original=bytes();
 candidate::fixtureAfterFlush=[] {candidate::fixtureSessionCurrent=false;};
 const bool revoked=candidate::inputCaptureStoreCalibration(legacyId,0.25f,-0.5f,0.75f,10,1);
 candidate::fixtureSessionCurrent=true;
 txCheck(!revoked&&bytes()==original,"revoked calibration cannot replace the original after temporary flush");++scenarios;
 // Shared finalizer, not a claim that this synthetic device has a reviewed recipe.
 const std::string key="FIXTURE_RECEIPT_BRIDGE";
 const std::string seed="{\"OTHER_DEVICE\":{\"sentinel\":37}}";
 for(int row=0;row<3;++row){
  using namespace candidate;
  writeText(seed);fixtureEvents.clear();fixtureUiEvents.clear();
  const bool saveExpected=row!=2,finalSourceCurrent=row==0,accepted=row==0;
  fixtureSessionCurrent=true;fixtureSourceCurrent=true;manualReleases=0;
  g_reviewedCalibrationContext={};auto& tx=g_reviewedCalibrationContext.transaction;
  tx.active=true;tx.source.handle=g_gm;tx.source.session=g_gmSessionStart;tx.source.power=7;
  tx.storageKey=key;tx.prior={1,2,3,4};g_reviewedCalibrationContext.owner={g_gm,g_gmSessionStart,key,4};
  g_gyroCalibStageAtomic.store(GyroCalibStage::ApplyOffset);g_autoCalibTrusted=false;g_autoCalibFinished=false;
  effectiveOffset={8,9,10,8};g_gyroCalibConfidence=0.8f;
  if(!saveExpected)fixtureAfterFlush=[] {fixtureSessionCurrent=false;};
  const auto storage=inputCaptureWriteCalibrationRecord(key,nullptr,8,9,10,8,0.8f,[]{return fixtureSessionCurrent;});
  const auto afterWrite=bytes();const auto document=read();
  fixtureSourceCurrent=finalSourceCurrent;
  inputCaptureReviewedCalibrationFinish(storage.reason.c_str(),storage,saveExpected,true);
  const auto result=lastResult();
  const auto label="native store/finalize row "+std::to_string(row)+": ";
  txCheck(storage.saved==saveExpected&&storage.verified==saveExpected&&storage.replaced==saveExpected,label+"actual writer receipt");
  txCheck(document.at("OTHER_DEVICE").at("sentinel")==37&&
      (saveExpected?document.contains(key)&&document.at(key).at("xOffset")==8:afterWrite==seed),label+"disk readback and unrelated record");
  txCheck(bytes()==afterWrite&&result.at("saved")==saveExpected&&result.at("storageReadbackVerified")==saveExpected&&
      result.at("storageReason")==storage.reason,label+"finalizer does not rewrite disk or storage receipt");
  txCheck(result.at("applied")==accepted&&result.at("applyVerified")==saveExpected&&result.at("sourceCurrent")==finalSourceCurrent&&
      result.at("rolledBack")==!accepted&&result.at("reason")== (accepted?storage.reason:"source-retired-before-finalize"),label+"application and source receipt distinct");
  txCheck((!saveExpected?storage.reason=="source-retired-before-replace":true)&&
      effectiveOffset.x==(accepted?8:1)&&effectiveOffset.y==(accepted?9:2)&&effectiveOffset.z==(accepted?10:3)&&effectiveOffset.weight==(accepted?8:4)&&
      g_autoCalibTrusted.load()==accepted&&g_autoCalibFinished.load()==accepted,label+"GM trust and owned rollback");
  txCheck(tx.active==finalSourceCurrent&&manualReleases==(finalSourceCurrent?0u:1u)&&
      g_gyroCalibStageAtomic.load()==(finalSourceCurrent?GyroCalibStage::ExitManual:GyroCalibStage::None)&&
      fixtureUiEvents.size()==1&&fixtureUiEvents.back().at("body")==result,label+"stage, release and matching UI payload");
  ++scenarios;
 }
 const auto report=json{{"status",failures.empty()?"pass":"fail"},{"checks",checks},{"scenarios",scenarios},{"failures",failures},{"actualProductionStorage",true},{"actualApplyOffsetCase",true},{"actualReviewedFinalizerStorageBridgeCases",3},{"actualWin32FileApis",true},{"sourceQualification","inert-null; legacy storage only"},{"math","inert; calibration convergence not tested"},{"hardwareIo",false},{"realCalibrationFileTouched",false}};
 std::ofstream(argv[1])<<report.dump(2)<<'\n';std::cout<<report.dump()<<'\n';return failures.empty()?0:1;
}catch(const std::exception& error){std::cerr<<error.what()<<'\n';return 2;}}
