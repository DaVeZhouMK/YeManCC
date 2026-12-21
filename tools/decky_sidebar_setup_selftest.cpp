#define WIN32_LEAN_AND_MEAN
#include "../native/decky_sidebar_setup.h"
#include "../native/decky_sidebar_diagnostics.h"
#include <fstream>
#include <iostream>
using namespace ymcc::deckysetup;
static unsigned cases=0;
static Json isolatedMarkerMeasurements=Json::array();
static void check(bool v,const char* s){if(!v)throw std::runtime_error(s);cases++;}
static void file(const std::filesystem::path& p,const char* s="fixture"){std::filesystem::create_directories(p.parent_path());std::ofstream(p)<<s;}
// The original setup consumer can also execute the exact main Environment
// function with declared inert registry/observer ports. Ordinary/default setup
// keeps every existing assertion and requires no generated include.
#ifdef YMCC_DECKY_ENVIRONMENT_SOURCE
#include YMCC_DECKY_ENVIRONMENT_SOURCE
#endif
int wmain(int argc,wchar_t** argv){try{
#ifdef YMCC_DECKY_ENVIRONMENT_SOURCE
 if(argc==3&&std::wstring(argv[2])==L"--environment-source")return environmentSourceCases(std::filesystem::absolute(argv[1]).lexically_normal());
#endif
 if(argc!=2)throw std::runtime_error("Expected Setup19 task directory");
 const auto allowed=std::filesystem::path(LR"(G:\YeManCC-Work\Build\Tasks\YMCC-Decky-Sidebar\Build\Setup19)").lexically_normal();
 const auto base=std::filesystem::absolute(argv[1]).lexically_normal();if(base!=allowed && base.filename()!=L"setup-fixture"){std::wcerr<<L"actual="<<base.native()<<L" expected="<<allowed.native()<<std::endl;throw std::runtime_error("Fixture scope rejected");}
 const auto root=base/(L"run-"+std::to_wstring(GetCurrentProcessId())+L"-"+std::to_wstring(GetTickCount64()));
 const auto steam=root/L"Steam",home=root/L"PowerControl"/L"decky",marker=steam/L".cef-enable-remote-debugging";
 const Digest digest=[](const std::wstring&){return std::string(loaderSha);};
 check(inspect(steam,home,digest)["reason"]=="steam-not-installed","no Steam");file(steam/L"steam.exe");
 auto missing=prepare(steam,home,digest,false);
 check(missing["reason"]=="resource-missing","no Loader");
 check(missing["loaderPath"]==pathText(home/L"PluginLoader_noconsole.exe"),"actual loader path reported");
 check(missing["missingPath"]==missing["loaderPath"],"missing path not hidden by default install");
 check(missing["resourceDirectory"]==pathText(home),"actual resource directory reported");check(!std::filesystem::exists(marker),"no early marker");
 file(home/L"PluginLoader_noconsole.exe");check(prepare(steam,home,[](const std::wstring&){return "bad";},false)["reason"]=="resource-hash-mismatch","bad checksum");
 check(!std::filesystem::exists(marker),"bad Loader no marker");check(inspect(steam,home,digest)["reason"]=="plugin-missing","no plugin");
 file(home/L"plugins"/L"ymcc-sidebar"/L"plugin.json");file(home/L"plugins"/L"ymcc-sidebar"/L"dist"/L"index.js");
 check(inspect(steam,home,digest)["reason"]=="steam-debug-missing","inspect missing marker");check(!std::filesystem::exists(marker),"inspection read-only");
 auto result=prepare(steam,home,digest,true);check(result["reason"]=="steam-restart-required"&&result["createdSteamDebugMarker"]==true,"running Steam restart notice");
 check(result["loaderExpectedSha256"]==loaderSha&&result["loaderObservedSha256"]==loaderSha&&result["loaderHashMatched"]==true&&result["loaderOrigin"]=="official-release"&&result["loaderVersion"]==ymcc::deckyidentity::version&&result["loaderConsumerContract"]==1&&result["loaderModified"]==false,"prepare carries the observed/pinned Loader identity without sidebar demand");
 const auto identityLog=ymcc::deckydiag::record("prepare",result);
 check(identityLog["loaderObservedSha256"]==loaderSha&&identityLog["loaderHashMatched"]==true,"native diagnostic retains checked Loader identity");
 const auto wrong=prepare(steam,home,[](const std::wstring&){return std::string(64,'a');},false);
 check(wrong["reason"]=="resource-hash-mismatch"&&wrong["loaderHashMatched"]==false&&!wrong.contains("loaderConsumerContract"),"mismatch never claims the current policy is running");
 check(ymcc::deckydiag::record("prepare",wrong)["loaderObservedSha256"]==std::string(64,'a'),"valid mismatched digest is retained for deployment diagnosis");
 check(!ymcc::deckydiag::record("runtime",result).contains("loaderObservedSha256"),"identity only logs at its existing preparation boundary");
 check(!ymcc::deckydiag::record("prepare",{{"loaderObservedSha256","C:/PRIVATE/token"},{"loaderPolicyVersion",1001},{"loaderHashMatched","true"}}).contains("loaderObservedSha256"),"arbitrary diagnostic text is not a Loader digest");
 check(ymcc::deckydiag::record("prepare",{{"loaderPolicyVersion",-1},{"loaderHashMatched","true"}}).size()==1,"invalid policy or boolean types are omitted");
 check(std::filesystem::file_size(marker)==0,"empty marker");file(marker,"PRESERVE-USER-TEXT");check(prepare(steam,home,digest,false)["ready"]==true,"idempotent prepare");
 std::ifstream in(marker);std::string text;in>>text;in.close();check(text=="PRESERVE-USER-TEXT","existing contents preserved");
 // Exact resolved task path checked before each removal, never the real Steam install.
 if(std::filesystem::weakly_canonical(marker.parent_path())!=std::filesystem::weakly_canonical(root/L"Steam"))throw std::runtime_error("marker scope rejected");
 std::filesystem::remove(marker);std::filesystem::create_directory(marker);check(prepare(steam,home,digest,false)["reason"]=="steam-debug-unsafe-path","directory marker refused");
 std::filesystem::remove(marker);check(prepare(steam,home,digest,false)["ready"]==true,"stopped Steam no restart");
 // Native startup prewarm uses this same preparation consumer, including OFF/power cancellation.
 const auto canceledSteam=root/L"CanceledSteam";file(canceledSteam/L"steam.exe");
 const auto canceledMarker=canceledSteam/L".cef-enable-remote-debugging";
 bool prewarmAllowed=false;unsigned reads=0;
 auto canceled=prepare(canceledSteam,home,[&](const std::wstring&){++reads;return std::string(loaderSha);},false,[&]{return prewarmAllowed;});
 check(canceled["reason"]=="preparation-cancelled"&&!std::filesystem::exists(canceledMarker)&&reads==0,"OFF cancels prewarm before resource IO");
 prewarmAllowed=true;
 canceled=prepare(canceledSteam,home,[&](const std::wstring&){++reads;prewarmAllowed=false;return std::string(loaderSha);},false,[&]{return prewarmAllowed;});
 check(canceled["reason"]=="preparation-cancelled"&&!std::filesystem::exists(canceledMarker),"OFF during hash prevents late marker creation");
 prewarmAllowed=true;check(prepare(canceledSteam,home,digest,false,[&]{return prewarmAllowed;})["ready"]==true,"fresh admitted prewarm prepares known-stopped Steam");
 file(canceledMarker,"KEEP-CANCEL-CONTENT");prewarmAllowed=false;
 check(prepare(canceledSteam,home,digest,false,[&]{return prewarmAllowed;})["reason"]=="preparation-cancelled","canceled repeat cannot claim readiness");
 std::ifstream preserved(canceledMarker);std::string preservedText;preserved>>preservedText;preserved.close();check(preservedText=="KEEP-CANCEL-CONTENT","cancellation preserves existing debug marker content");
 const auto safe=ymcc::deckydiag::record("runtime",{{"reason","loader-start-failed"},{"error",5},{"loaderPath","fixture-only"},{"token","NEVER-LOG"},{"endpoint","ws://private"},{"gameIdentity","PRIVATE"},{"args",{{"password","PRIVATE"}}}});
 check(safe["reason"]=="loader-start-failed"&&safe["error"]==5,"reason and Windows error retained");
 check(!safe.contains("token")&&!safe.contains("endpoint")&&!safe.contains("args")&&!safe.contains("gameIdentity"),"secrets and mutation args excluded");
 check(ymcc::deckydiag::maxBytes==1024ull*1024ull,"bounded diagnostic size");
 // Managed receipt verification is the real startup consumer, not a separate model.
 const auto receipt=home/L".ymcc-managed.receipt";
 Json manifest={{"schemaVersion",1},{"owner","YMCC"},{"origin","official-release"},{"loaderVersion",ymcc::deckyidentity::version},{"loaderSha256",loaderSha},{"files",Json::array()}};
 for(const auto* name:managedFiles){file(home/name);manifest["files"].push_back({{"path",pathText(std::filesystem::path(name))},{"bytes",std::filesystem::file_size(home/name)},{"sha256",std::string(name==managedFiles[0]?loaderSha:std::string(64,'c'))}});}
 auto writeReceipt=[&](const Json& value){std::ofstream(receipt,std::ios::binary)<<value.dump();};
 const Digest managedDigest=[&](const std::wstring& path){return std::filesystem::path(path).filename()==L"PluginLoader_noconsole.exe"?std::string(loaderSha):std::string(64,'c');};
 writeReceipt(manifest);result=inspect(steam,home,managedDigest);
 check(result["ready"]==true&&result["managedPackageVerified"]==true,"exact paired package verified");
 check(ymcc::deckydiag::record("prepare",result)["managedPackageVerified"]==true,"package verification available in native diagnostics");
 auto broken=manifest;broken["loaderVersion"]="v99.0.0";writeReceipt(broken);check(inspect(steam,home,managedDigest)["reason"]=="resource-upgrade-required","native/package version mismatch cannot claim healthy");
 broken=manifest;broken["files"][0]["sha256"]=std::string(64,'f');writeReceipt(broken);check(inspect(steam,home,managedDigest)["reason"]=="resource-package-invalid","Loader entry cannot diverge from official identity");
 broken=manifest;broken["files"][1]["path"]="../outside";writeReceipt(broken);check(inspect(steam,home,managedDigest)["reason"]=="resource-package-invalid","receipt traversal rejected");
 broken=manifest;broken["files"][1]=broken["files"][0];writeReceipt(broken);check(inspect(steam,home,managedDigest)["reason"]=="resource-package-invalid","duplicate receipt path rejected");
 broken=manifest;std::reverse(broken["files"].begin(),broken["files"].end());writeReceipt(broken);
 check(inspect(steam,home,managedDigest).value("managedPackageVerified",false),"receipt order does not change the allowed file set");
 broken=manifest;broken["files"][1]["path"]="license.decky-loader";writeReceipt(broken);
 check(inspect(steam,home,managedDigest)["reason"]=="resource-package-invalid","wire names remain case-sensitive on Windows");
 broken=manifest;broken["files"][1]["path"]=std::string("LICENSE.decky-loader")+'\0';writeReceipt(broken);
 check(inspect(steam,home,managedDigest)["reason"]=="resource-package-invalid","wire filename cannot use a valid prefix followed by NUL");
 broken=manifest;broken["files"][1]["sha256"]=123u;writeReceipt(broken);
 check(inspect(steam,home,managedDigest)["reason"]=="resource-package-invalid","non-string digest is not accepted");
 broken=manifest;broken["files"][1]["bytes"]=0;writeReceipt(broken);check(inspect(steam,home,managedDigest)["reason"]=="resource-package-invalid","invalid length rejected");
 writeReceipt(manifest);file(home/L"plugins/ymcc-sidebar/dist/index.js","changed size");check(inspect(steam,home,managedDigest)["reason"]=="resource-package-mismatch","corrupt plugin length detected before bootstrap");
 file(home/L"plugins/ymcc-sidebar/dist/index.js");check(inspect(steam,home,[&](const std::wstring& path){return std::filesystem::path(path).filename()==L"index.js"?std::string(64,'f'):managedDigest(path);})["reason"]=="resource-package-mismatch","equal-length corrupt plugin hash detected");
 std::filesystem::remove(home/L"LICENSE.decky-loader");check(inspect(steam,home,managedDigest)["reason"]=="resource-package-mismatch","partial package missing immutable asset detected");file(home/L"LICENSE.decky-loader");
 file(receipt,"not-json");check(inspect(steam,home,managedDigest)["reason"]=="resource-package-invalid","corrupt receipt fails closed");
 file(receipt,std::string(131073,'x').c_str());check(inspect(steam,home,managedDigest)["reason"]=="resource-package-invalid","oversized receipt cannot make unbounded read");
 std::filesystem::remove(receipt);result=inspect(steam,home,managedDigest);check(result["ready"]==true&&result["managedPackageVerified"]==false,"legacy install uses existing official identity until managed migration");
 // First upgrade through an OLD updater has package metadata but no receipt.
 const auto bundled=root/L"YeManCC"/L"decky-package.json";std::filesystem::create_directories(bundled.parent_path());
 {
  auto prior=manifest;
  prior["loaderVersion"]="v3.3.1";
  prior["loaderSha256"]="8b7a36146591a3d3b54ba69c986dc508e2aea21f56652520b21e1126deebe65b";
  prior["files"][0]["sha256"]=prior["loaderSha256"];
  writeReceipt(manifest);std::ofstream(bundled,std::ios::binary)<<prior.dump();
  std::optional<Json> cache;bool maintenance=true;
  result=inspect(steam,home,managedDigest,bundled,NoInspectNote{},&maintenance,&cache);
  check(result["ready"]==true&&result["managedPackageSource"]=="receipt-after-stale-package"&&!maintenance&&cache&&cache->is_null(),"current v4 receipt and fully matching live files allow read-only startup after stale v3 package");
  check(inspect(steam,home,[&](const std::wstring& path){return std::filesystem::path(path).filename()==L"index.js"?std::string(64,'a'):managedDigest(path);},bundled)["reason"]=="resource-package-mismatch","stale package cannot mask changed plugin");
  writeReceipt(prior);
  check(inspect(steam,home,managedDigest,bundled)["reason"]=="resource-upgrade-required","two v3 records do not authorize v4");
  std::ofstream(bundled,std::ios::binary)<<manifest.dump();
  check(inspect(steam,home,managedDigest,bundled)["managedPackageSource"]=="package-after-stale-receipt","new package with old receipt still verifies");
  std::filesystem::remove(receipt);
 }
 std::ofstream(bundled,std::ios::binary)<<"\xef\xbb\xbf"<<manifest.dump();
 result=inspect(steam,home,managedDigest,bundled);check(result["ready"]==true&&result["managedPackageVerified"]==true&&result["managedPackageSource"]=="package","first old-updater upgrade verifies BOM package metadata without receipt");
 file(receipt,"broken receipt");check(inspect(steam,home,managedDigest,bundled)["reason"]=="resource-package-invalid","valid package never masks corrupt installed receipt");std::filesystem::remove(receipt);
 check(inspect(steam,home,managedDigest,root/L"missing-package.json")["reason"]=="resource-package-invalid","supplied missing package metadata cannot masquerade as verified legacy");
 check(inspect(steam,home,[&](const std::wstring& path){return std::filesystem::path(path).filename()==L"index.js"?std::string(64,'f'):managedDigest(path);},bundled)["reason"]=="resource-package-mismatch","first-upgrade fallback verifies plugin bytes too");
 broken=manifest;broken["loaderVersion"]="v99.0.0";std::ofstream(bundled,std::ios::binary)<<broken.dump();check(inspect(steam,home,managedDigest,bundled)["reason"]=="resource-upgrade-required","first upgrade still binds current native official version");
 std::ofstream(bundled,std::ios::binary)<<manifest.dump();std::filesystem::remove(marker);result=prepare(steam,home,managedDigest,false,{},bundled);
 check(result["ready"]==true&&result["managedPackageVerified"]==true&&result["managedPackageSource"]=="package","marker preparation retains first-upgrade verification on its final read");
 // Extend this original marker-final-read consumer. The isolated IO port uses
 // the real inspect/contract reader and fixture files; parent Digest is a
 // distinct forbidden route, not an alternative implementation of prepare.
 for(const auto* variant:{"stopped","running","canceled","invalid","existing"}){
  const auto isolatedSteam=root/(std::string("Isolated-")+variant);file(isolatedSteam/L"steam.exe");
  const auto isolatedMarker=isolatedSteam/L".cef-enable-remote-debugging";
  const std::string mode=variant;bool isolatedAllowed=true;unsigned isolatedReads=0,parentDigests=0;
  if(mode=="existing")file(isolatedMarker,"KEEP-ISOLATED-TEXT");
  ymcc::deckyresources::Options isolated;isolated.enabled=false;
  isolated.isolatedPreparation=[&]{
   ++isolatedReads;auto observed=inspect(isolatedSteam,home,managedDigest,bundled);
   if(isolatedReads==2&&mode=="canceled")isolatedAllowed=false;
   if(isolatedReads==2&&mode=="invalid"){observed["ready"]=false;observed["reason"]="resource-package-mismatch";}
   return observed;
  };
  const Digest noParentHash=[&](const std::wstring&)->std::string{++parentDigests;throw std::runtime_error("isolated-marker-parent-digest");};
  const auto observed=prepare(isolatedSteam,home,noParentHash,mode=="running",[&]{return isolatedAllowed;},bundled,isolated);
  const auto expected=mode=="running"?"steam-restart-required":mode=="canceled"?"preparation-cancelled":mode=="invalid"?"resource-package-mismatch":"ready";
  const auto reason=observed.value("reason",std::string{});const bool created=observed.value("createdSteamDebugMarker",false);
  isolatedMarkerMeasurements.push_back({{"variant",mode},{"isolatedReads",isolatedReads},{"parentDigestCalls",parentDigests},{"reason",reason},{"ready",observed.value("ready",false)},{"createdMarker",created}});
  check(parentDigests==0&&isolatedReads==(mode=="existing"?1u:2u)&&reason==expected&&observed.value("ready",false)==(mode=="stopped"||mode=="existing")&&created==(mode!="existing"),"isolated marker final read escaped its owner or changed readiness");
  if(mode=="existing"){std::ifstream saved(isolatedMarker);std::string content;saved>>content;check(content=="KEEP-ISOLATED-TEXT","isolated repeat overwrote user marker content");}
 }

 // Reproduce the real Windows collision before testing the bounded startup migration.
 const auto legacy=home/L".ymcc-managed.json",moved=home/L"settings"/L".ymcc-managed.json";
 file(legacy,manifest.dump().c_str());file(moved,"older-settings-receipt-preserved");
 check(!MoveFileW(legacy.c_str(),moved.c_str())&&GetLastError()==ERROR_ALREADY_EXISTS,"official root JSON migration reproduces WinError183 on Windows");
 check(inspect(steam,home,managedDigest,bundled)["ready"]==true&&std::filesystem::exists(legacy)&&!std::filesystem::exists(receipt),"inspection reads a valid legacy receipt without migrating files");
 int migrationChecks=0;result=prepare(steam,home,managedDigest,false,[&]{return ++migrationChecks<2;},bundled);
 check(result["reason"]=="preparation-cancelled"&&std::filesystem::exists(legacy)&&!std::filesystem::exists(receipt),"cancellation after legacy validation vetoes migration");
 result=prepare(steam,home,managedDigest,false,{},bundled);
 check(result["ready"]==true&&!std::filesystem::exists(legacy)&&std::filesystem::exists(receipt),"startup moves validated legacy JSON to non-JSON receipt before Loader");
 {std::ifstream retained(moved);std::string value;retained>>value;check(value=="older-settings-receipt-preserved","startup does not alter settings-side metadata or user settings");}
 for(int restart=0;restart<2;restart++)for(const auto& item:std::filesystem::directory_iterator(home))if(item.path().extension()==L".json")check(MoveFileW(item.path().c_str(),(home/L"settings"/item.path().filename()).c_str()),"official migration can repeat without receipt collisions");
 check(prepare(steam,home,managedDigest,false,{},bundled)["ready"]==true,"second startup retains safe receipt and remains ready");
 file(legacy,manifest.dump().c_str());check(prepare(steam,home,managedDigest,false,{},bundled)["ready"]==true&&!std::filesystem::exists(legacy),"identical duplicate legacy receipt is archived without overwrite");
 broken=manifest;broken["files"][2]["sha256"]=std::string(64,'d');file(legacy,broken.dump().c_str());
 check(prepare(steam,home,managedDigest,false,{},bundled)["reason"]=="resource-receipt-conflict"&&std::filesystem::exists(legacy),"conflicting verified receipts fail closed without choosing stale assets");
 std::filesystem::remove(legacy);file(legacy,"{broken");
 check(prepare(steam,home,managedDigest,false,{},bundled)["reason"]=="resource-package-invalid"&&std::filesystem::exists(legacy),"invalid old JSON cannot be silently erased for a successful launch");
 std::filesystem::remove(legacy);
 std::cout<<Json({{"cases",cases},{"status","passed"},{"isolatedMarkerMeasurements",isolatedMarkerMeasurements},{"fakeSteamDirectory",true},{"testDigestInjected",true},{"realSteamWrites",0},{"hardwareWrites",0},{"externalPython",false},{"externalNode",false}}).dump()<<std::endl;return 0;
 }catch(const std::exception& e){std::cerr<<e.what()<<std::endl;return 1;}}
