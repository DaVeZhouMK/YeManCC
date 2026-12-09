import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import {parse} from 'vue/compiler-sfc';
import {extract} from './fixtures/legion_motion_consumer/extract_main.mjs';

const root=path.resolve(import.meta.dirname,'..');
const read=file=>fs.readFileSync(path.join(root,file),'utf8');
const main=read('native/main.cpp');
if(process.argv[2]==='--native-source'){
  const start=main.indexOf('    ipc_on("app.openUninstall",');
  const end=main.indexOf('    ipc_on("app.exit",',start);
  assert(start>=0&&end>start);
  const handler=main.slice(start,end);
  const receipt=read('native/maintenance_registry_receipt.h');
  const first=receipt.indexOf('template<class Current,class Resolve,class Submit>');
  const last=receipt.indexOf('inline bool saveReceipt',first);
  assert(first>=0&&last>first);
  const sourceFence=main.indexOf('if(cmd=="app.openUninstall"&&(!sourceView||sourceView!=g_view.Get()))');
  assert(sourceFence>=0&&sourceFence<main.indexOf('if (ipc_cmd_async(cmd))',sourceFence));
  console.log(String.raw`#include <algorithm>
#include <cassert>
#include <cstdint>
#include <functional>
#include <iostream>
#include <atomic>
#include <filesystem>
#include "json.hpp"
using json=nlohmann::json;
using INT_PTR=std::intptr_t;
namespace sleeppower {
struct SharedPowerV1 { std::uint64_t generation,suspendSerial,observedNotificationSequence,publicationRevision; };
}
static sleeppower::SharedPowerV1 live{2,3,4,20};
static bool ready=true, retireOnResolve=false, revoke=false;
static unsigned resolves=0, launches=0;
namespace ymcc {
namespace sleeppower {
using ::sleeppower::SharedPowerV1;
bool powerPublicationCurrent(void*,const SharedPowerV1& p){return ready&&p.publicationRevision==live.publicationRevision;}
}
namespace maintenance {
std::wstring installedUninstaller(){++resolves;if(retireOnResolve){revoke=true;++live.publicationRevision;}return L"G:/fixture/YeManCC-Uninstall.exe";}
${receipt.slice(first,last)}
}}
static void* readSharedSystemPower=nullptr;
static bool captureSharedPowerLifecycle(sleeppower::SharedPowerV1& p){p=live;return ready;}
struct MockRevocation{explicit operator bool()const{return true;}bool cancelled()const{return revoke;}};
static MockRevocation observeSharedPowerRevocation(const sleeppower::SharedPowerV1&){return {};}
static struct { bool isolated=false; } g_aiFanMockSession;
static std::atomic_bool g_exitRequested=false;
static void* g_hwnd=nullptr;
static constexpr int SW_SHOWNORMAL=1;
static std::function<json(const json&)> open;
static std::function<void()> shellCallback;
static INT_PTR shellResult=33;
static void* ShellExecuteW(void*,const wchar_t*,const wchar_t*,const wchar_t*,const wchar_t*,int){
  ++launches;
  if(shellCallback)shellCallback();
  return reinterpret_cast<void*>(shellResult);
}
static void ipc_on(const char*,std::function<json(const json&)> f){open=std::move(f);}
${extract(main,'captureTdpPowerScope').code}
${extract(main,'captureTdpPowerPublication').code}
int main(){
${handler}
  auto args=[](unsigned generation,unsigned publication){return json{{"powerScope",json::array({generation,3,4})},{"powerPublicationRevision",publication}};};
  assert(open(json::object())==false);
  assert(open(args(1,20))==false);
  assert(open(args(2,19))==false);
  ready=false;assert(open(args(2,20))==false);ready=true;
  assert(resolves==0&&launches==0);
  retireOnResolve=true;assert(open(args(2,20))==false);assert(resolves==1&&launches==0);
  retireOnResolve=false;revoke=false;assert(open(args(2,21))==true);assert(resolves==2&&launches==1);
  unsigned nestedCalls=0;
  shellCallback=[&]{
    ++nestedCalls;
    if(nestedCalls==1)assert(open(args(2,21))==false);
  };
  assert(open(args(2,21))==true);
  assert(nestedCalls==1&&resolves==3&&launches==2);
  shellCallback={};
  shellResult=32;
  assert(open(args(2,21))==false);
  assert(resolves==4&&launches==3);
  shellResult=33;
  assert(open(args(2,21))==true);
  assert(resolves==5&&launches==4);
  std::cout<<"9 Native maintenance admission cases passed (inert install and shell ports)\n";
}`);
}else{
  const script=parse(read('src/views/SettingsView.vue')).descriptor.scriptSetup.content;
  const file=ts.createSourceFile('SettingsView.ts',script,ts.ScriptTarget.Latest,true);
  const get=name=>{
    const matches=file.statements.filter(n=>ts.isFunctionDeclaration(n)&&n.name?.text===name);
    assert.equal(matches.length,1);
    return matches[0].getText(file);
  };
  const body=ts.transpile(`${get('capturePositionPower')}\n${get('openUninstall')}\nopenUninstall`,{target:ts.ScriptTarget.ES2022});
  const ready=(publicationRevision=20)=>({known:true,key:'2:3:4',scope:[2,3,4],publicationRevision});
  function setup(power, revokeBeforeInvoke=false){
    let cues=0,resolve,reject;
    const requests=[],maintenanceOpening={value:false},maintenanceError={value:''};
    const open=vm.runInNewContext(body,{maintenanceOpening,maintenanceError,getSharedPowerLifecycle:()=>power,
      sharedPowerWriteScope:p=>p?.scope,sharedPowerOperationKey:p=>p?.key,
      updateActionFeedback:()=>{
        if(revokeBeforeInvoke)power=ready(21);
        return ()=>++cues;
      },
      invoke(cmd,args){requests.push({cmd,args});return new Promise((done,fail)=>{resolve=done;reject=fail;});}});
    return {open:()=>open({}),requests,maintenanceOpening,maintenanceError,cues:()=>cues,
      move:p=>{power=p;},resolve:value=>resolve(value),reject:()=>reject(new Error('simulated IPC failure'))};
  }
  for(const initial of [null,{...ready(),scopeReadbackPending:true}]){
    const x=setup(initial);await x.open();assert.equal(x.requests.length,0);assert(x.maintenanceError.value);
  }
  const revoked=setup(ready(),true);
  await revoked.open();
  assert.equal(revoked.requests.length,0);
  assert.equal(revoked.cues(),0);
  assert(revoked.maintenanceError.value);
  assert.equal(revoked.maintenanceOpening.value,false);

  for(const [reply,late] of [[true,false],[false,false],['error',false],[true,true],[false,true],['error',true]]){
    const x=setup(ready()),work=x.open();await x.open();
    assert.deepEqual(JSON.parse(JSON.stringify(x.requests)),[{cmd:'app.openUninstall',args:{powerScope:[2,3,4],powerPublicationRevision:20}}]);
    if(late)x.move(ready(21));
    if(reply==='error')x.reject();else x.resolve(reply);
    await work;
    assert.equal(x.cues(),!late&&reply===true?1:0);
    assert.equal(Boolean(x.maintenanceError.value),!late&&reply!==true);
    assert.equal(x.maintenanceOpening.value,false);
  }
  console.log('9 Settings maintenance admission cases passed (simulated IPC)');
}
