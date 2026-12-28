// Offline projection of the current restore transaction, not a hardware test.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {returnProjectionSource,returnSourceHash,returnSourceCopier,runReturnReplay,prepareLeafReplay,leafInputVerifier,saveReturnLog} from '../virtual_return_replay.mjs';
import {pinTransitionBuild} from '../baseline_build_storage.mjs';

const CPP=String.raw`
#include <string>
#include <cstdio>
#include <atomic>
#include <functional>
#include <vector>
#include <string_view>
#include <cctype>
struct Owner { std::string persona,hostInstanceId,runId; unsigned epoch; };
struct Retired { bool required; Owner owner; };
struct Ownership {
 bool needed; Retired value;
 bool retirementRequired() const {return needed;}
 const Retired& retirement() const {return value;}
};
struct Lock {bool held; bool ownedByCurrentThread()const{return held;}};
static Lock g_inputHostMx{};
struct Physical {
 bool resolved=true;
 unsigned vendorId=0x28de,productId=0x1205,usagePage=0xffff,usage=1;
 std::string baseContainerDeviceInstanceId="USB\\VID_28DE&PID_1205\\FIXTURE",deviceInstanceId="HID\\NEPTUNE\\TEST";
};
struct Journal {
 bool active=true;
 Physical physical;
 std::vector<Physical> physicalSources{physical};
};
static Journal g_hidHideVisibilityJournal;
namespace ymcc::neptune_source {
 static bool simulatedChassis=true;
 static bool chassis(){return simulatedChassis;}
}
#include "admission.inc"
struct Probe {
 unsigned revoke=0,calls=0;
 bool transportFault=false,failFirst=false,accepted=false;
 unsigned preCommit=0,postCommit=0,physicalCalls=0;
 unsigned readbackMask=31;
 bool durableOk=true,restored=false;
};
static bool project(unsigned mask,bool& proved,Probe* probe=nullptr){
 auto yes=[&](unsigned i){return bool(mask&(1u<<i));};
 std::function<bool()> exact=[](){return true;};
 auto* exactPreTargetReturn=yes(1)?nullptr:&exact;
 bool xinputPlaneAbsent=!yes(2),msiSdFenceRequired=!yes(3);
 g_inputHostMx.held=yes(4);
 const bool quarantineLog=hidHideQuarantineResultOwned(yes(0)?"quarantine-endpoint-absent":"manual");
 g_hidHideVisibilityJournal.active=yes(6);
 std::string ownedSdReturnInstance=yes(9)?"host":"",ownedSdReturnRun="run";
 unsigned ownedSdReturnEpoch=1;
 Ownership g_psEndpointOwnership{yes(5),{yes(7),{yes(8)?"dualsense-edge":"elite",
   yes(10)?ownedSdReturnInstance:"other",yes(11)?"run":"other",yes(12)?1u:2u}}};
 bool g_inputHostProcess=!yes(13),g_inputHostPrimaryThread=!yes(14),g_inputHostActive=!yes(15);
 auto inputHostPipeRetirementProvenLocked=[&]{return yes(16);};
 int ownedSdReturnPower=0;
 auto captureSharedPowerLifecycle=[&](int&){return yes(17);};
 auto psRetiredReturnProvenLocked=[&]{return yes(18);};
 #include "gate.inc"
 proved=deckPsAbsent;
 if(probe){
  // Active two-path journal, no carried merge, no sweep, no MSI authority.
  // Scope, unhide and settlement predicates only. No real CLI or storage.
  if(exactPreTargetReturn||xinputPlaneAbsent||msiSdFenceRequired||!yes(6))return false;
  auto inputHostTargetReturnSdRestorePendingLocked=[](){return false;};
  auto inputHostTargetReturnSdRestoreAbsenceLocked=[](int){return false;};
  auto g_inputHostRunId=ownedSdReturnRun,g_inputHostHostInstanceId=ownedSdReturnInstance;
  auto g_inputHostEpoch=ownedSdReturnEpoch;
  const unsigned ownedSdReturnIntent=3,ownedSdReturnJournal=9;
  std::atomic<unsigned> g_inputHostVirtualIntentRevision{3},g_inputHostVirtualIntentWriters{0};
  std::atomic<bool> g_wakeHoldPhysicalUnhide{false};
  bool powerCurrent=true;
  auto sharedPowerLifecycleCurrent=[&](int){return powerCurrent;};
  struct Local {bool cloakChanged=false,applicationAdded=false;unsigned transactionId=9;std::vector<std::wstring> hiddenByUs{L"A",L"B"};} journal;
  auto& g_hidHideVisibilityJournal=journal;
  const bool g_inputHostTransportFault=probe->transportFault;
  auto revoke=[&](unsigned fault){
   switch(fault){
    case 1:g_inputHostRunId.clear();break;
    case 2:++g_inputHostEpoch;break;
    case 3:g_inputHostHostInstanceId.clear();break;
    case 4:++journal.transactionId;break;
    case 5:g_inputHostProcess=true;break;
    case 6:g_inputHostPrimaryThread=true;break;
    case 7:g_inputHostActive=true;break;
    case 8:g_inputHostVirtualIntentWriters=1;break;
    case 9:++g_inputHostVirtualIntentRevision;break;
    case 10:g_wakeHoldPhysicalUnhide=true;break;
    case 11:powerCurrent=false;break;
    case 12:g_psEndpointOwnership.value.owner.epoch++;break;
   }
  };
  auto msiNativeForegroundVisibility=[](const std::wstring&,bool){std::abort();return false;};
  auto hidHideRun=[&](const std::wstring& command){
   if(command!=(probe->calls?L"--dev-unhide \"B\"":L"--dev-unhide \"A\""))std::abort();
   if(++probe->calls==1)revoke(probe->revoke);
   return !(probe->failFirst&&probe->calls==1);
  };
  const bool msiSdOwnedEndpointAbsent=false,msiOwnedOffEndpointAbsent=false;
  auto inputHostRuntimeMsiReturnProofCurrentLocked=[](){return false;};
  #include "fallback.inc"
  if(cliFallbackCommands!=int(probe->calls))std::abort();
  probe->accepted=cliFallbackAllOk;
  const bool msiOwnedReturn=false,ownedApplicationsReturned=true;
  const bool restoreReadback=probe->readbackMask&1;
  const int restoreTargetCount=2,restoreTargetsChecked=(probe->readbackMask&2)?2:1;
  const int restoreRemaining=!(probe->readbackMask&4);
  const int restoreMissingIdentity=!(probe->readbackMask&8),restoreUnknown=!(probe->readbackMask&16);
  const int restoreAfter=0;
  auto inputHostTargetReturnAfterPhysicalRestoreLocked=[&](int,bool known,const auto& paths,const std::function<bool()>& current){
   if(!known||paths.size()!=2||!current||!current())std::abort();
   ++probe->physicalCalls;
   revoke(probe->postCommit);
   return probe->durableOk;
  };
  revoke(probe->preCommit);
  #include "settlement.inc"
  // Current log attribution must distinguish a carried Neptune proof
  // from fallback XInput evidence; a label is never a new absence proof.
  if(reportedScope!=(deckPsAbsent?"PS-retired-target-PnP":"xinput-plane")||
     virtualEndpointAbsent!=deckPsAbsent)std::abort();
  probe->restored=restored;
 }
 return true; // Only past this gate, not permission to unhide or release.
}
// Model the tail of the SD pending check as maximally permissive. A refusal
// before that tail is conclusive; passage alone never authorizes a write.
struct Fence { bool on; bool required()const{return on;} };
struct Session { bool ready()const{return true;} };
static void worker(unsigned mask,bool& passed){
 auto bit=[&](unsigned n){return (mask&(1u<<n))!=0;};
 const bool pipeOnlyReturn=bit(0),psReturnRequired=bit(1);
 const Fence g_msiSteamDeckReleaseDebt{bit(2)},g_msiSteamDeckReleaseFence{bit(3)};
 auto msiSteamDeckRecheckOwnedRemovalDebt=[&]{return bit(4);};
 auto psRetiredReturnProvenLocked=[&]{return bit(5);};
 const bool g_xinputPhysicalSourceLocked=bit(6),msiOwnedOffEndpointAbsent=bit(7);
 const unsigned g_xinputConnectedMask=bit(8),g_xinputPhysicalSourceMask=0;
 auto inputHostRuntimeMsiReturnProofCurrentLocked=[&]{return bit(9);};
 bool runtimeMsiProofEvaluated=false,runtimeMsiProofCurrent=false;
 const Ownership g_psEndpointOwnership{psReturnRequired,{}};
 const bool g_inputHostReleaseQuarantined=true,g_inputHostProcess=false;
 const bool g_inputHostPrimaryThread=false,g_inputHostActive=false;
 const unsigned g_inputHostEpoch=1;
 const std::string g_inputHostRunId="run",g_inputHostHostInstanceId="host";
 std::atomic<unsigned> g_inputHostVirtualIntentWriters{bit(10)?1u:0u};
 Session session;
 struct State {Session* session;};
 State state{&session};
 const Lock g_inputHostMx{true};
 #include "worker.inc"
 passed=true;
}
#include "ps_endpoint_ownership.h"
#define NOMINMAX
#include <windows.h>
// Only the fixture's own executable exits. No external process or device.
static unsigned publicationExit=0;
static BOOL WINAPI fixtureReplace(LPCWSTR from,LPCWSTR to,DWORD flags){
 if(publicationExit==1)ExitProcess(71);
 BOOL moved=MoveFileExW(from,to,flags);
 if(moved&&publicationExit==2)ExitProcess(72);
 return moved;
}
static BOOL WINAPI fixtureWrite(HANDLE file,LPCVOID data,DWORD count,LPDWORD written,LPOVERLAPPED async){
 if(publicationExit==3)ExitProcess(73);
 if(publicationExit==4){
  if(count<2||!WriteFile(file,data,count/2,written,async)||*written!=count/2)ExitProcess(29);
  ExitProcess(74);
 }
 return WriteFile(file,data,count,written,async);
}
#define WriteFile fixtureWrite
#define MoveFileExW fixtureReplace
#include "virtual_target_return_session.h"
#undef MoveFileExW
#undef WriteFile
namespace duty=ymcc::targetReturn;
// In-memory matrix plus one isolated Windows file-session replay.
struct ReplaySession {
 duty::Session* disk=nullptr;
 duty::Record live;
 bool permit=false;
 unsigned attempts=0,commits=0;
 struct Error {std::string reason="injected-commit-failure";};
 Error error()const{return {};}
 bool ready()const{return true;}
 const duty::Record* record()const{return &live;}
 bool consumeOrigin(std::uint64_t revision,const duty::Origin& origin){
  ++attempts;
  if(disk){
   if(!disk->consumeOrigin(revision,origin)){
    if(disk->error().code!=duty::SessionErrorCode::RetryableIo||
       disk->error().reason!="atomic-replace-failed"||!disk->error().win32Error)std::abort();
    return false;
   }
   live=*disk->record();++commits;return true;
  }
  duty::Record next,decoded;
  std::string bytes;
  if(!duty::consumeOrigin(live,revision,origin,next)||!duty::encode(next,bytes)||
     !duty::decode(bytes,decoded))std::abort();
  if(!permit)return false;
  live=std::move(decoded);++commits;return true;
 }
};
struct Entry {duty::Origin origin;bool psQuarantineProven=false;};
struct Runtime {
 ReplaySession* session;
 std::vector<Entry> targets;
 std::vector<duty::Origin> proven;
 std::string lastError;
};
static bool verifyTail(unsigned mask,const std::wstring& file=L""){
 auto yes=[&](unsigned n){return bool(mask&(1u<<n));};
 ymcc::psEndpointOwnership::State g_psEndpointOwnership;
 g_psEndpointOwnership.hello({},{"host","run","target","dualsense-edge",7});
 g_psEndpointOwnership.captureRetirement(true);
 g_psEndpointOwnership.invalidate("offline-test");
 const Lock g_inputHostMx{yes(3)};
 const bool g_inputHostProcess=!yes(4);
 Journal g_hidHideVisibilityJournal;
 g_hidHideVisibilityJournal.active=!yes(5);
 const std::string g_inputHostRunId=yes(6)?"run":"new";
 const unsigned g_inputHostEpoch=yes(7)?7:8;
 const bool virtualEndpointAbsent=yes(2),psReturnRequired=true,runtimeReturnRequired=false;
 const bool wakeHold=!yes(1);
 auto stoppedMsiReturnCurrent=[](){return false;};
 auto hidHideRestorePhysicalTransaction=[&](std::string_view reason){
  return reason=="quarantine-endpoint-absent" && yes(0);
 };
 ReplaySession store;
 store.permit=yes(8);
 duty::Origin origin{"tx",{41,"123"},{42,"456"},"host","run","target","dualsense-edge","",7};
 auto unrelated=origin;unrelated.transactionId="other";unrelated.runId="other-run";
 store.live.machineBinding="test-only";
 store.live.obligations={{origin,{},std::nullopt,true},{unrelated,{},std::nullopt,true}};
 if(!duty::validRecord(store.live))return false;
 std::unique_ptr<duty::Session> disk;
 duty::fileDetail::Handle blocker(INVALID_HANDLE_VALUE);
 if(!file.empty()){
  if(mask!=255||duty::load(file,"test-only").state!=duty::LoadState::Missing||
     !duty::store(file,store.live).committed())return false;
  disk.reset(new duty::Session(duty::Session::open(file,"test-only")));
  if(!disk->ready())return false;
  store.disk=disk.get();
  blocker.value=CreateFileW(file.c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,FILE_FLAG_OPEN_REPARSE_POINT,nullptr);
  if(!blocker.valid())return false;
 }
 auto persisted=[&](bool done){
  if(!disk)return true;
  const auto snapshot=duty::load(file,"test-only");
  std::string expectedBytes,actualBytes,sessionBytes;
  return snapshot.state==duty::LoadState::Valid && disk->ready() &&
   duty::encode(store.live,expectedBytes)&&duty::encode(*snapshot.record,actualBytes)&&
   duty::encode(*disk->record(),sessionBytes)&&expectedBytes==actualBytes&&actualBytes==sessionBytes&&
   snapshot.record->revision==(done?2:1);
 };
 Runtime state{&store,{{origin},{unrelated}},{unrelated}};
 auto GetCurrentProcess=[](){return 1;};
 auto inputHostTargetReturnCaptureOwner=[&](int){return std::optional{origin.parent};};
 auto note=[](const char*,const char*,const duty::Origin*){};
 #include "retry.inc"
 struct Debt {bool cleared=false; void clear(){cleared=true;}} g_msiSteamDeckReleaseDebt;
 bool g_inputHostReleaseQuarantined=true,g_inputHostStartBlocked=false;
 struct Power {bool current()const{return false;}} runtimeReturnPower;
 auto inputHostTargetReturnAfterRuntimeQuarantineLocked=[](const auto&,unsigned,const Power&){std::abort();return false;};
 auto finish=[&](){
  #include "tail.inc"
 };
 finish();
 const bool expected=mask==511;
 if(store.attempts!=unsigned(mask%256==255)||store.commits!=unsigned(expected)||g_inputHostStartBlocked!=expected||
    g_msiSteamDeckReleaseDebt.cleared!=expected||g_inputHostReleaseQuarantined==expected||
    g_psEndpointOwnership.retirementRequired()==expected)return false;
 auto intact=[&](bool done){
  return persisted(done)&&store.live.revision==(done?2:1)&&store.live.obligations.size()==(done?1:2)&&
   contains(unrelated)&&contains(origin)!=done&&state.targets.size()==(done?1:2)&&
   duty::sameOrigin(state.targets.back().origin,unrelated)&&!state.proven.empty()&&
   duty::sameOrigin(state.proven.front(),unrelated);
 };
 if(!intact(expected))return false;
 if(mask==255){
  if(state.proven.size()!=2||!state.targets.front().psQuarantineProven)return false;
  finish();
  if(store.attempts!=2||state.proven.size()!=2||!intact(false)||!g_inputHostReleaseQuarantined||
     !g_psEndpointOwnership.retirementRequired())return false;
  if(disk){
   if(!CloseHandle(blocker.value))return false;
   blocker.value=INVALID_HANDLE_VALUE;
   disk.reset();
   disk.reset(new duty::Session(duty::Session::open(file,"test-only")));
   store.disk=disk.get();
   if(!persisted(false))return false;
  }
  store.permit=true;
  finish();
  if(disk){
   disk.reset();
   disk.reset(new duty::Session(duty::Session::open(file,"test-only")));
   store.disk=disk.get();
  }
  return store.attempts==3&&store.commits==1&&intact(true)&&state.proven.size()==1&&
    !g_psEndpointOwnership.retirementRequired()&&!g_inputHostReleaseQuarantined&&g_inputHostStartBlocked;
 }
 if(!expected){
  // A stale tuple must never consume the retained proof, even on retry.
  if(g_psEndpointOwnership.confirmRetirement("new",7)||
     g_psEndpointOwnership.confirmRetirement("run",8)||
     !g_psEndpointOwnership.retirementRequired())return false;
 }
 return true;
}
static int publicationTest(const std::wstring& cwd,std::string_view mode){
 const bool repeat=mode.starts_with("repeat-");
 const bool steady=mode=="steady";
 if(repeat)mode.remove_prefix(7);
 if(steady)mode="after";
 const bool start=!mode.starts_with("reload-");
 if(!start)mode.remove_prefix(7);
 const unsigned fault=mode=="before"?1:mode=="after"?2:mode=="empty"?3:mode=="partial"?4:0;
 if(!fault)return 21;
 const bool before=fault!=2;
 if(repeat&&!before)return 28;
 if(repeat)mode="before";
 const auto file=cwd+L"\\"+std::wstring(mode.begin(),mode.end())+L".json";
 const duty::Origin tx{"tx",{41,"123"},{42,"456"},"host","run","target","dualsense-edge","",7};
 auto other=tx;other.transactionId="other";other.runId="other-run";
 if(start&&!repeat&&!steady){
  duty::Record initial;initial.machineBinding="test-only";
  initial.obligations={{tx,{},std::nullopt,true},{other,{},std::nullopt,true}};
  if(duty::load(file,"test-only").state!=duty::LoadState::Missing||
     !duty::store(file,initial).committed())return 22;
 }
 auto session=duty::Session::open(file,"test-only");
 if(!session.ready()||session.openedFrom()!=duty::LoadState::Valid)return 23;
 auto matches=[&](bool pending){
  const auto& r=*session.record();
  return r.revision==(pending?1:2)&&r.obligations.size()==(pending?2:1)&&
   duty::sameOrigin(r.obligations.back().origin,other)&&r.obligations.back().targetMayExist&&
   (!pending||(duty::sameOrigin(r.obligations.front().origin,tx)&&r.obligations.front().targetMayExist));
 };
 if(steady){
  if(!matches(false))return 30;
  for(unsigned i=0;i<32;++i){
   const unsigned revision=2+2*i;
   if(!session.reserveTarget(revision,tx,{true,true})||
      !session.consumeOrigin(revision+1,tx))return 31;
   const auto& current=*session.record();
   if(current.revision!=revision+2||current.obligations.size()!=1||
      !duty::sameOrigin(current.obligations.front().origin,other))return 32;
  }
  return 0;
 }
 if(!matches(start||before))return 24;
 if(start){
  publicationExit=fault;
  session.consumeOrigin(1,tx);
  return 25; // Must not return normally on either injected boundary.
 }
 // Fresh process, synthetic authority only. Reopening alone never commits.
 if(before&&!session.consumeOrigin(1,tx))return 26;
 if(!matches(false)||session.consumeOrigin(1,tx)||session.consumeOrigin(2,tx)||!matches(false))return 27;
 return 0;
}
// Audit is read-only. Private retirement also requires pinned file IDs. A match is not
// evidence of ownership outside this runner's private, pinned output.
static int auditCandidates(const std::wstring& cwd,int argc,char** argv){
 const std::string_view action=argv[1];
 const bool interrupted=action=="interrupt-private";
 const bool resume=action=="resume-private";
 const bool retire=interrupted||resume||action=="retire-private";
 if(argc!=(retire?11:6))return 40;
 auto matchesId=[](HANDLE h,const char* expected){
  BY_HANDLE_FILE_INFORMATION info{};
  if(!GetFileInformationByHandle(h,&info))return false;
  const auto id=(std::uint64_t(info.nFileIndexHigh)<<32)|info.nFileIndexLow;
  return id&&std::to_string(id)==expected;
 };
 std::vector<std::unique_ptr<duty::fileDetail::Handle>> held;
 std::vector<HANDLE> duplicates;
 const auto ledger=cwd+L"\\before.json";
 auto session=duty::Session::open(ledger,"test-only");
 if(!session.ready()||session.openedFrom()!=duty::LoadState::Valid)return 41;
 auto second=duty::Session::open(ledger,"test-only");
 if(second.ready()||second.error().code!=duty::SessionErrorCode::RetryableIo)return 42;
 auto readPinned=[](HANDLE h,std::string& bytes){
  BY_HANDLE_FILE_INFORMATION info{};
  if(!GetFileInformationByHandle(h,&info)||info.nNumberOfLinks!=1||info.nFileSizeHigh||
     info.nFileSizeLow>duty::maxRecordBytes||
     (info.dwFileAttributes&(FILE_ATTRIBUTE_DIRECTORY|FILE_ATTRIBUTE_REPARSE_POINT)))return false;
  bytes.resize(info.nFileSizeLow);
  DWORD n=0;
  return bytes.empty()||(ReadFile(h,bytes.data(),info.nFileSizeLow,&n,nullptr)&&n==info.nFileSizeLow);
 };
 duty::fileDetail::Handle canonical(CreateFileW(ledger.c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,
    OPEN_EXISTING,FILE_FLAG_OPEN_REPARSE_POINT,nullptr));
 std::string original,encoded;
 if(!readPinned(canonical.value,original)||!duty::encode(*session.record(),encoded)||encoded!=original)return 43;
 if(retire&&(!matchesId(canonical.value,argv[6])||session.record()->revision!=2))return 48;
 unsigned equal=0,different=0,empty=0,incomplete=0;
 std::set<std::string> names;
 for(int i=2;i<6;++i){
  std::string name=argv[i];
  const std::string prefix="before.json.tmp.";
  if(!name.starts_with(prefix)||name.size()>80||!names.insert(name).second)return 44;
  const auto suffix=name.substr(prefix.size());
  if(suffix.empty()||suffix.front()=='.'||suffix.back()=='.'||suffix.find("..")!=std::string::npos||
     suffix.find_first_not_of("0123456789.")!=std::string::npos||std::count(suffix.begin(),suffix.end(),'.')!=2)return 44;
  const auto path=cwd+L"\\"+std::wstring(name.begin(),name.end());
  // Resume uses the original complete list, never a fresh glob. Only the
  // exact first slot can be gone. Even an identical replacement is refused.
  if(resume&&i==2){
   if(GetFileAttributesW(path.c_str())!=INVALID_FILE_ATTRIBUTES||GetLastError()!=ERROR_FILE_NOT_FOUND)return 51;
   continue;
  }
  // A live writer preventing sharing must prevent inspection.
  {
   duty::fileDetail::Handle busy(CreateFileW(path.c_str(),GENERIC_READ,0,nullptr,OPEN_EXISTING,FILE_FLAG_OPEN_REPARSE_POINT,nullptr));
   if(!busy.valid())return 45;
   duty::fileDetail::Handle refused(CreateFileW(path.c_str(),GENERIC_READ,0,nullptr,OPEN_EXISTING,FILE_FLAG_OPEN_REPARSE_POINT,nullptr));
   if(refused.valid()||GetLastError()!=ERROR_SHARING_VIOLATION)return 46;
  }
  held.emplace_back(new duty::fileDetail::Handle(CreateFileW(path.c_str(),GENERIC_READ|(retire?DELETE:0),
      0,nullptr,OPEN_EXISTING,FILE_FLAG_OPEN_REPARSE_POINT,nullptr)));
  auto& candidate=*held.back();
  if(retire&&!matchesId(candidate.value,argv[i+5]))return 48;
  std::string bytes;
  if(!readPinned(candidate.value,bytes))return 47;
  duty::Record decoded;
  if(bytes.empty())++empty;
  else if(!duty::decode(bytes,decoded))++incomplete;
  else if(bytes==original){++equal;duplicates.push_back(candidate.value);}
  else ++different;
 }
 if(retire){
  // Verify the whole four-file test set before marking either exact duplicate.
  if(equal!=(resume?1u:2u)||different||empty!=1||incomplete!=1)return 49;
  if(duplicates.back()!=held.back()->value||(!resume&&duplicates.front()!=held.front()->value))return 49;
  FILE_DISPOSITION_INFO disposition{TRUE};
  for(HANDLE h:duplicates){
   if(!SetFileInformationByHandle(h,FileDispositionInfo,&disposition,sizeof disposition))return 50;
   if(interrupted)ExitProcess(75);
  }
 }
 std::printf("%u %u %u %u\n",equal,different,empty,incomplete);
 return 0;
}
int main(int argc,char** argv){
 wchar_t cwd[512]{};
 const auto length=GetCurrentDirectoryW(512,cwd);
 if(!length||length>=512||std::wstring(cwd)!=LR"(G:\YeManCC-Work\Testing\YMCC\Evidence\Build\Sim\Temp\hwinfo-cold-return-single\r)")return 17;
 if(argc>=3&&(std::string_view(argv[1])=="audit"||std::string_view(argv[1])=="retire-private"||
    std::string_view(argv[1])=="interrupt-private"||std::string_view(argv[1])=="resume-private"))return auditCandidates(cwd,argc,argv);
 if(argc==2)return publicationTest(cwd,argv[1]);
 if(argc!=1)return 20;
 if(!verifyTail(255,std::wstring(cwd)+L"\\deck-test.json"))return 18;
 for(unsigned mask=0;mask<512;++mask)if(!verifyTail(mask))return 16;
 for(unsigned m=0;m<4096;++m){
  bool passed=false;
  worker(m,passed);
  const bool expected=(m&1)||((m&4)?(m&16):(m&2)?(m&32):
      (((m&64)&&!(m&256))||(m&128)||(m&512)||(!(m&8)&&!(m&1024)&&(m&2048))));
  if(passed!=expected)return 10;
 }
 unsigned blocked=0,accepted=0;
 constexpr unsigned all=(1u<<19)-1;
 bool matched=false;
 for(unsigned fault=0;fault<=12;++fault){
  Probe p{fault};
  bool result=project(all,matched,&p);
  if(!matched||result!=(fault==0)||p.calls!=(fault?1u:2u))return 5;
 }
 // No PS settlement without a complete current readback. Inject each
 // revocation both before the simulated write and at its return boundary.
 for(unsigned n=0;n<32;++n)for(unsigned durable=0;durable<2;++durable){
  Probe p;p.readbackMask=n;p.durableOk=durable;
  if(!project(all,matched,&p)||p.calls!=2||p.physicalCalls!=(n==31)||
     p.restored!=(n==31&&durable))return 13;
 }
 for(unsigned fault=1;fault<=12;++fault){
  Probe before;before.preCommit=fault;
  if(!project(all,matched,&before)||before.physicalCalls||before.restored)return 14;
  Probe after;after.postCommit=fault;
  if(!project(all,matched,&after)||after.physicalCalls!=1||after.restored)return 15;
 }
 Probe failed;failed.failFirst=true;
 if(!project(all,matched,&failed)||failed.accepted||failed.calls!=2)return 6;
 // A positive worker observation may expire before the locked recheck.
 // Preserve the exact Neptune journal and flip only the final proof.
 for(unsigned n=0;n<106;++n){
  bool admitted=false;
  worker(2u|32u|2048u,admitted);
  Probe expired;expired.transportFault=true;
  if(!admitted||project(all^(1u<<18),matched,&expired)||expired.calls)return 12;
 }
 Probe rejected;
 if(project(all^(1u<<18),matched,&rejected)||rejected.calls)return 7;
 // Withdraw Neptune qualification only. Simulate repeated entry with
 // unresolved identity, stale endpoint proof and unchanged owned paths.
 g_hidHideVisibilityJournal.physical.resolved=false;
 unsigned repeated=0;
 for(unsigned n=0;n<106;++n){
  Probe p;p.transportFault=true;
  if(!project(all^(1u<<18),matched,&p)||matched||!p.accepted||p.calls!=2||p.restored||p.physicalCalls)return 8;
  repeated+=p.calls;
  // The direct-loop reproducer above bypasses the worker. Force even
  // the pending tail open and check the same stable PS retirement duty.
  bool admitted=false;
  worker(2u|2048u,admitted);
  if(admitted)return 11;
 }
 Probe alive;
 if(!project(all^(1u<<13),matched,&alive)||alive.calls)return 9;
 g_hidHideVisibilityJournal=Journal{};
 // Hold the other inputs eligible but withdraw the last retirement proof.
 // A non-Neptune journal bypasses this gate, not the whole restore path.
 for(unsigned m=0;m<8192;++m){
  auto& j=g_hidHideVisibilityJournal;
  j=Journal{};
  auto& p=j.physical;
  if(m&1)p.resolved=false;
  if(m&2)p.vendorId++;
  if(m&4)p.productId++;
  if(m&8)p.usagePage--;
  if(m&16)p.usage++;
  if(m&32)p.baseContainerDeviceInstanceId="USB\\VID_28DE&PID_1206\\TEST";
  if(m&64)p.deviceInstanceId+="vigem";
  if(m&128)p.deviceInstanceId+="hm-ctl";
  if(m&256)p.deviceInstanceId+="HidMaestro";
  j.physicalSources[0]=p;
  if(m&512)j.physicalSources[0].deviceInstanceId+="x";
  if(m&1024)j.physicalSources[0].baseContainerDeviceInstanceId+="x";
  if(m&2048)j.physicalSources.push_back(p);
  ymcc::neptune_source::simulatedChassis=!(m&4096);
  bool proved=false;
  if(inputHostNeptuneJournalLocked()!=(m==0)||project((1u<<18)-1,proved)!=(m!=0)||proved)return 2;
 }
 g_hidHideVisibilityJournal=Journal{};
 ymcc::neptune_source::simulatedChassis=true;
 g_inputHostMx.held=true;
 if(hidHideQuarantineResultOwned(nullptr))return 3;
 g_hidHideVisibilityJournal.physicalSources.clear();
 if(inputHostNeptuneJournalLocked())return 4;
 g_hidHideVisibilityJournal=Journal{};
 for(unsigned m=0;m<(1u<<19);++m){
  const bool scoped=(m&127)==127,proof=(m>>7)==4095;
  bool proved=false;
  const bool passed=project(m,proved);
  if(passed!=(!scoped||proof)||proved!=((m&126)==126&&proof)){
   std::printf("unexpected mask %u",m);return 1;
  }
  blocked+=!passed;accepted+=scoped&&proved;
 }
 std::printf("524288 %u %u %u\n",blocked,accepted,repeated);
}
`;
const repo=fileURLToPath(new URL('../../../',import.meta.url));
const preview=process.argv.length===3&&process.argv[2]==='--check-projection';
if(preview)assert(!process.env.YMCC_SIM_MANAGED_RUN,'Standalone projection only');
else assert.deepEqual(process.argv.slice(2),['--workspace-deck-quarantine']);
function projection(){

 const generatedText=new Map();
 function stage(name,text){
  assert.equal(path.basename(name),name);
  assert(!generatedText.has(name)&&Buffer.byteLength(text)<=256*1024,'Deck projection size or name');
  generatedText.set(name,text);
 }
 const {path:file,sha256:before,text:main}=returnProjectionSource(path.join(repo,'native/main.cpp'));
 const start='const bool deckPsReturn=',end='if(quarantineLog && deckPsReturn && !deckPsAbsent)return false;';
 const i=main.indexOf(start),j=main.indexOf(end);
 assert(i>=0&&j>i&&j-i<4096&&main.lastIndexOf(start)===i&&main.lastIndexOf(end)===j);
 const write=main.indexOf('for (const auto& path : journal.hiddenByUs)',j);
 assert(write>j&&write<j+20000);
 const gate=main.slice(i,j+end.length);
 const scope=main.indexOf('const bool ownedSdTargetAbsent=deckPsAbsent',j);
 const stop=main.indexOf('const bool virtualEndpointAbsent =',scope);
 const host=main.indexOf('const bool hostAlive = g_inputHostProcess && !g_inputHostTransportFault;',stop);
 const tail=main.indexOf('if (!exactPreTargetReturn && journal.cloakChanged',write);
 assert(j<scope&&scope<stop&&stop<host&&host<write&&write<tail&&tail-write<1024);
 const endpointEnd=main.indexOf(';',stop);
 const targets=main.indexOf('const bool ownedTargetsReturned=restoreTargetCount==0',tail);
 const targetsEnd=main.indexOf(';',targets);
 const settle=main.indexOf('const bool ownedSdReturnCurrent=ownedSdReturnScopeCurrent();',targetsEnd);
 const restored=main.indexOf('const bool restored=ownedConfigurationReturned',settle);
 const finish=main.indexOf(';',restored);
 assert(stop<endpointEnd&&endpointEnd<host&&targets>tail&&targetsEnd>targets&&settle>targetsEnd&&
        restored>settle&&finish>restored&&finish-tail<16000);
 const settlement='settlement.inc';
 stage(settlement,[
  main.slice(targets,targetsEnd+1),main.slice(settle,finish+1)
 ].join('\n'));
 const fallback='fallback.inc';
 const scopeField='{"virtualEndpointAbsentScope",deckPsAbsent?';
 const label=main.indexOf(scopeField,finish);
 const labelEnd=main.indexOf('},',label);
 assert(label>finish&&label-finish<1600&&labelEnd>label&&labelEnd-label<800);
 const expression=main.slice(label+scopeField.indexOf('deckPsAbsent'),labelEnd);
 stage(fallback,main.slice(scope,endpointEnd+1)+main.slice(host,tail)+
  '\n}\nconst std::string_view reportedScope='+expression+';\n');
 const headers=['virtual_target_return_runtime.h','neptune_source_runtime.h'].map(n=>returnProjectionSource(path.join(repo,'native',n)));
 const [journal,neptune]=headers.map(h=>h.text);
 function actual(source,signature){
  const a=source.indexOf(signature),b=source.indexOf('\n}',a);
  assert(a>=0&&source.lastIndexOf(signature)===a&&b>a&&b-a<2048,signature);
  return source.slice(a,b+2);
 }
 const pending=journal.indexOf('static bool inputHostTargetReturnSdRestorePendingLocked() {');
 assert(pending>=0);
 const guard=journal.indexOf('if(!g_inputHostMx.ownedByCurrentThread()',pending);
 const cutoff=journal.indexOf('const auto* record=state.session->record()',guard);
 const endpoint=main.indexOf('const bool virtualEndpointAbsent = pipeOnlyReturn || (g_msiSteamDeckReleaseDebt.required()');
 const power=main.indexOf('const auto quarantinePower =',endpoint);
 const refusal='if (!virtualEndpointAbsent && !ownedSdReturnCandidate) return;';
 const decision=main.indexOf(refusal,power);
 assert(guard>pending&&guard-pending<180&&cutoff>guard&&cutoff-guard<1000);
 assert(endpoint>=0&&power>endpoint&&power-endpoint<1200&&decision>power&&decision-power<4000);
 const worker='worker.inc';
 stage(worker,[
  'auto inputHostTargetReturnSdRestorePendingLocked=[&]()->bool{',
  journal.slice(guard,cutoff),'return bit(11);};',
  main.slice(endpoint,power),main.slice(decision,decision+refusal.length)
 ].join('\n'));
 const tailStart=main.indexOf('const bool restored = hidHideRestorePhysicalTransaction("quarantine-endpoint-absent");',decision);
 const tailStop=main.indexOf('const auto retiredHostEpoch=',tailStart);
 const psStart=journal.indexOf('static bool inputHostTargetReturnAfterPsQuarantineLocked(');
 const psGuard=journal.indexOf('if(!g_inputHostMx.ownedByCurrentThread()',psStart);
 const psEnd=journal.indexOf('}catch(...){note("settlement-deferred","PS-quarantine-record-exception"',psGuard);
 const retry='retry.inc';
 const functions=['sameFlow','contains','flushProven'].map(name=>{
  const signature='static bool '+name+'(';
  const f=actual(journal,signature);
  return 'auto '+name+'=[&]'+f.slice(signature.length-1)+';';
 });
 stage(retry,functions.join('\n'));
 assert(tailStart>decision&&tailStop>tailStart&&tailStop-tailStart<2400);
 assert(psStart>=0&&psGuard>psStart&&psEnd>psGuard&&psEnd-psStart<6000);
 const tailFile='tail.inc';
 stage(tailFile,[
  'auto inputHostTargetReturnAfterPsQuarantineLocked=[&](const auto& retired,bool qualifiedAbsence){',
  journal.slice(psGuard,psEnd),'};',
  main.slice(tailStart,tailStop)
 ].join('\n'));
 const copies=[];
 const localHeaders=['native/ps_endpoint_ownership.h','native/virtual_target_return_record.h','native/virtual_target_return_store.h','native/virtual_target_return_session.h','deps/json/json.hpp'].map(relative=>{
  const original={path:path.join(repo,relative),sha256:returnSourceHash(path.join(repo,relative))},snapshot=path.basename(relative);
  headers.push(original);
  copies.push(original);
  return snapshot;
 });
 const admission=[
  actual(main,'static std::string hidHideUpper(std::string value) {'),
  actual(main,'static bool hidHideIsVirtualIdentity(const std::string& deviceInstanceId, const std::string& base) {'),
  actual(main,'static bool hidHideQuarantineResultOwned(const char* reason) {'),
  'namespace ymcc::neptune_source {',actual(neptune,'inline bool collection(unsigned vid,'),'}',
  actual(journal,'static bool inputHostNeptuneJournalLocked(){')
 ].join('\n');
 const name='Release-deck-quarantine';
 const src='gate.cpp',inc='gate.inc';
 stage(inc,gate);
 stage(src,CPP);
 const helper='admission.inc';
 stage(helper,admission);
 const parts=[inc,helper,fallback,worker,settlement,tailFile,retry,...localHeaders];
 const bytes=[...generatedText.values()].reduce((total,value)=>total+Buffer.byteLength(value),0);
 assert(bytes<=512*1024&&generatedText.size===8&&new Set([src,...parts]).size===13);
 for(const part of parts)assert(generatedText.has(part)||localHeaders.includes(part));
 return {file,before,headers,copies,generatedText,name,src,parts,bytes};
}
const plan=projection();
if(preview){
 console.log(JSON.stringify({mode:'source-only',nativeExecuted:false,generatedFiles:plan.generatedText.size,
  projectedBytes:plan.bytes,headers:plan.copies.length}));
}else{
const args=['--workspace-msvc'];
await runReturnReplay(repo,args,true,async run=>{
 const {out,cl,env,byTool,inventory,identity,read,hash}=await prepareLeafReplay(repo,args,true);
 const {file,before,headers,copies,generatedText,name}=plan;
 assert.equal(hash(file),before);
 for(const h of headers)assert.equal(hash(h.path),h.sha256);
 const copy=returnSourceCopier(out);
 for(const h of copies)copy(h.path,path.join(out,path.basename(h.path)),h.sha256);
 for(const [leaf,text] of generatedText)fs.writeFileSync(path.join(out,leaf),text,{flag:'wx'});
 const exe=path.join(out,name+'.exe'),src=path.join(out,plan.src),parts=plan.parts.map(p=>path.join(out,p));
 const generated=new Map([src,...parts].map(p=>[p.toLowerCase(),identity(p)]));
 const options={cwd:out,env,encoding:'utf8',windowsHide:true,timeout:60000,maxBuffer:1024**2};
 const dep=path.join(out,'inputs.json');
 const built=run(cl,['/nologo','/std:c++20','/utf-8','/EHsc','/MT','/O2','/sourceDependencies',dep,
   src,'/Fo'+path.join(out,name+'.obj'),'/Fe'+exe,'/link','/VERBOSE:LIB'],options);
 const log=(built.stdout??'')+(built.stderr??'');
 saveReturnLog(path.join(out,'build.log'),log);
 assert.equal(built.status,0,log.slice(0,650));
 const verifier=leafInputVerifier(identity,byTool,new Map()),data=read(dep).Data;
 for(const part of parts)assert(data.Includes.some(p=>path.resolve(p).toLowerCase()===part.toLowerCase()));
 for(const p of [data.Source,...data.Includes])verifier.verify(p,generated);
 const libs=new Set([...log.matchAll(/([A-Za-z]:[\\/][^\r\n]*?\.lib)(?=[:\s(]|$)/gi)].map(m=>m[1].trim()));
 assert(libs.size);
 for(const lib of libs)verifier.verify(lib);
 const linked=pinTransitionBuild(out,name);
 assert.equal(linked.executableSha256,hash(exe));
 linked.releaseObject();
 const result=run(exe,[],{...options,timeout:10000});
 assert.equal(result.status,0,result.stdout);
 const ledger=read(path.join(out,'deck-test.json'));
 assert.equal(ledger.revision,2);
 assert.deepEqual(ledger.obligations.map(x=>x.origin.transactionId),['other']);
 assert(!fs.readdirSync(out).some(n=>n.startsWith('deck-test.json.tmp.')));
 assert.equal(result.stdout.trim(),'524288 4095 1 212');
 let originalBytes,committedBytes;
 for(const [mode,status] of [['before',71],['after',72],['empty',73],['partial',74]]){
  const target=path.join(out,mode+'.json');
  const child=run(exe,[mode],{...options,timeout:10000});
  assert.equal(child.status,status,mode+' publication boundary');
  const pending=mode!=='after';
  const first=read(target);
  assert.equal(first.revision,pending?1:2);
  assert.deepEqual(first.obligations.map(x=>x.origin.transactionId),pending?['tx','other']:['other']);
  const leftovers=()=>fs.readdirSync(out).filter(n=>n.startsWith(mode+'.json.tmp.'));
  const files=leftovers();
  assert.equal(files.length,pending?1:0);
  const orphan=pending?path.join(out,files[0]):null;
  const orphanHash=orphan&&hash(orphan);
  if(orphan){
   assert(files[0].startsWith(mode+'.json.tmp.'+child.pid+'.'));
   if(mode==='before'){
    originalBytes=fs.readFileSync(target);
    committedBytes=fs.readFileSync(orphan);
    assert.equal(read(orphan).revision,2);
   }
   assert.deepEqual(fs.readFileSync(target),originalBytes);
   const length=mode==='empty'?0:mode==='partial'?Math.floor(committedBytes.length/2):committedBytes.length;
   assert.deepEqual(fs.readFileSync(orphan),committedBytes.subarray(0,length));
  }
  // Bounded crash series on ONE ledger. Observe the product's behavior,
  // never promote a candidate. Retire only verified duplicates after reload.
  const fileId=file=>{
   const s=fs.lstatSync(file,{bigint:true});
   assert(s.isFile()&&s.nlink===1n&&s.ino>0n);
   return String(s.ino);
  };
  const ids=files.map(n=>fileId(path.join(out,n)));
  const pinned=new Map(files.map(n=>[n,hash(path.join(out,n))]));
  if(mode==='before'){
   for(const [fault,code,size] of [['empty',73,0],['partial',74,Math.floor(committedBytes.length/2)],
                                 ['before',71,committedBytes.length]]){
    const retry=run(exe,['repeat-'+fault],{...options,timeout:10000});
    assert.equal(retry.status,code);
    assert.deepEqual(fs.readFileSync(target),originalBytes);
    const fresh=leftovers().filter(n=>!pinned.has(n));
    assert.equal(fresh.length,1);
    assert(fresh[0].startsWith('before.json.tmp.'+retry.pid+'.'));
    const candidate=path.join(out,fresh[0]);
    assert.deepEqual(fs.readFileSync(candidate),committedBytes.subarray(0,size));
    ids.push(fileId(candidate));
    pinned.set(fresh[0],hash(candidate));
   }
  }
  const audit=(expected,expectedHash)=>{
   const names=[...pinned.keys()];
   for(const [n,digest] of pinned)assert.equal(hash(path.join(out,n)),digest);
   const review=run(exe,['audit',...names],{...options,timeout:10000});
   assert.equal(review.status,0,'candidate audit');
   assert.equal(review.stdout.trim(),expected);
   for(const [n,digest] of pinned)assert.equal(hash(path.join(out,n)),digest);
   assert.equal(hash(target),expectedHash);
  };
  const priorHash=hash(target);
  if(mode==='before'){
   audit('0 2 1 1',priorHash);
   for(const invalid of ['before.json','before.json.owner','before.json.tmp.1.2.3.extra',files[0]]){
    const bad=run(exe,['audit',files[0],invalid,...[...pinned.keys()].slice(2)],{...options,timeout:10000});
    assert.equal(bad.status,44);
   }
  }
  const reopened=run(exe,['reload-'+mode],{...options,timeout:10000});
  assert.equal(reopened.status,0,mode+' reload');
  if(mode==='before'){
   const publishedHash=hash(target);
   audit('2 0 1 1',publishedHash);
   console.log('Read-only candidate audit: 0 -> 2 exact duplicates, 1 empty, 1 partial; owner/reader conflicts and 4 invalid lists rejected.');
  }
  assert.deepEqual(leftovers().sort(),[...pinned.keys()].sort());
  for(const [n,digest] of pinned)assert.equal(hash(path.join(out,n)),digest);
  if(mode==='before')console.log('Same ledger: exits=4, retainedCandidates='+pinned.size+
    ', bytes='+leftovers().reduce((sum,n)=>sum+fs.statSync(path.join(out,n)).size,0));
  if(orphan)assert.equal(hash(orphan),orphanHash);
  else assert.equal(hash(target),priorHash);
  assert.deepEqual(fs.readFileSync(target),committedBytes);
  const final=read(target);
  assert.equal(final.revision,2);
  assert.deepEqual(final.obligations.map(x=>x.origin.transactionId),['other']);
  if(mode==='before'){
   const names=[...pinned.keys()],canonical=fileId(target);
   const retire=(id,expected,action='retire-private')=>run(exe,[action,...names,id,...expected],{...options,timeout:10000});
   assert.equal(new Set(ids).size,4);
   assert.equal(retire('0',ids).status,48);
   // The first and last candidates have identical bytes. Substituting even
   // the final ID must prevent retirement of the already inspected first one.
   assert.equal(retire(canonical,[...ids.slice(0,3),ids[0]]).status,48);
   for(const [n,digest] of pinned)assert.equal(hash(path.join(out,n)),digest);
   assert.equal(retire(canonical,ids,'resume-private').status,51);
   assert.equal(retire(canonical,ids,'interrupt-private').status,75);
   assert.deepEqual(leftovers().sort(),names.slice(1).sort());
   assert.equal(fileId(target),canonical);
   assert.deepEqual(fs.readFileSync(target),committedBytes);
   // Partial progress is not authorization to accept stale identities.
   assert.equal(retire(canonical,[...ids.slice(0,3),ids[0]],'resume-private').status,48);
   assert.deepEqual(leftovers().sort(),names.slice(1).sort());
   for(const n of leftovers())assert.equal(hash(path.join(out,n)),pinned.get(n));
   assert.equal(retire(canonical,ids,'resume-private').status,0);
   assert.equal(retire(canonical,ids,'resume-private').status,45);
   assert.deepEqual(leftovers().sort(),names.slice(1,3).sort());
   for(const n of leftovers())assert.equal(hash(path.join(out,n)),pinned.get(n));
   assert.equal(fileId(target),canonical);
   assert.deepEqual(fs.readFileSync(target),committedBytes);
   console.log('Private retirement: interrupted after first duplicate, exact resume succeeded; premature, stale-ID and repeated resume refused; empty/partial preserved.');
  }
 }
 const entries=fs.readdirSync(out).sort();
 const steady=run(exe,['steady'],{...options,timeout:15000});
 assert.equal(steady.status,0,'normal repeated commits');
 const stable=read(path.join(out,'after.json'));
 assert.equal(stable.revision,66);
 assert.deepEqual(stable.obligations,JSON.parse(committedBytes.toString()).obligations);
 assert.deepEqual(fs.readdirSync(out).sort(),entries);
 console.log('64 successful same-ledger commits: no additional entries');
 assert.equal(hash(exe),linked.executableSha256);
 assert.equal(hash(file),before);
 for(const h of headers)assert.equal(hash(h.path),h.sha256);
 inventory.verify();
 linked.retire(false);
 console.log('Deck quarantine projection: empty/partial/pre/post replace process exits and fresh session reloads; 8192 journal combinations, null reason and empty sources; 524288 cases; 4095 early refusals; 1 matched proof; 12 mid-loop revocations; 64 readback/durability cases; 24 before/after settlement revocations; 512 PS retirement/commit combinations; memory and Windows file: two failed replacements, reopen, one exact-origin retry, reload; 4096 worker combinations; 106 positive worker / expired transaction proofs blocked; 106 direct-loop entries / 212 simulated calls, 0 worker admissions under stable pending PS retirement and negative proof.');
});
}
