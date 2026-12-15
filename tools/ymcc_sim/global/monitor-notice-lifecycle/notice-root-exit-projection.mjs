import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

const reviewedHash=text=>createHash('sha256').update(text.replace(/\r\n/g,'\n')).digest('hex');

export function projectExitReceiver(mainText){
 const text=mainText.replace(/\r\n/g,'\n');
 const definition=anchor=>{
  const start=text.indexOf(anchor),last=text.indexOf('\n}',start);
  assert(start>=0&&start===text.lastIndexOf(anchor)&&last>start,`EXPECTED_UNIQUE_EXIT_RECEIVER_DEFINITION ${anchor}`);
  return text.slice(start,last+2);
 };
 const original=definition('static void ipc_dispatch(ICoreWebView2* sourceView, LPCWSTR raw) {');
 const omissions=[];
 let receiver=original;
 const omit=(label,start,end,expected,replacement)=>{
  const a=original.indexOf(start),b=original.indexOf(end,a+start.length);
  assert(a>=0&&a===original.lastIndexOf(start)&&b>a&&b===original.lastIndexOf(end),`EXIT_RECEIVER_OMISSION_BOUNDARY ${label}`);
  const omitted=original.slice(a,b),sha256=reviewedHash(omitted);
  // A changed omission may intercept app.exit and must be reviewed again.
  assert([expected].flat().includes(sha256),`REVIEW_CHANGED_OMITTED_EXIT_RECEIVER_BRANCH ${label}: ${sha256}`);
  omissions.push({label,sha256});
  receiver=receiver.replace(omitted,()=>typeof replacement==='function'?replacement(sha256):replacement);
 };
 const sharedEventStart='        const auto eventField = req.find("event");';
 const feedbackStart='        using KeyFeedbackEvent=ymcc::keyfeedback::Event;';
 const sharedEvent=original.includes(sharedEventStart);
 const gyroStart=sharedEvent?'        if (eventName == "gyro.telemetry.interest") {':'        if (req.value("event", std::string{}) == "gyro.telemetry.interest") {';
 if(original.includes(feedbackStart))omit('unrelated key feedback events',sharedEvent?sharedEventStart:feedbackStart,gyroStart,
  sharedEvent?'4416286bc34f91d09ac1c5948cb2257e2a89378efa25e45b07891b0a6d6f81cb':'2d96af72aee61aa04c793446b06fe9d6a0dea06ec3e766063e45a82d734c4fc0','');
 omit('unrelated renderer events',gyroStart,
  '        const auto generation = fromChild ? 0 :',sharedEvent?'ddb238f61c2eff49f0f5be3259c7ba1767bb3e74c0ae98d942d8db8831b84605':'a285835ff5b91d7bd886b0a56408b985414d6a22b80c8ac25471f3480db6fb24','');
 const libraryPreparation='bd31d1310fd7e0b48422a711c62bf4e3c8860c9806142ad08078b5d9ffb31ee0';
 const currentLibraryPreparation='00919181bf40724e7684c3b2738723e4ea264658de724e336b293d41369bcc69';
 omit('unrelated command preparation','        // ── 异步路径：白名单命令 offload 到 worker',
  '        if (ipc_cmd_async(cmd)) {',[
   'ad7a323a076181cc3deaa7035f2b42b07905a533601e5dce30cbfc64771b35a7',
   // Adds power binding and a deadline for game.suspend, not app.exit.
   'd65d057f69765731d268658476aafc21e0d70c5db2739ff5a954d30b5a316bb9',
   libraryPreparation,
   currentLibraryPreparation,
  ],sha=>{
   if(sha!==libraryPreparation&&sha!==currentLibraryPreparation)return '';
   // These unconditionally called classifiers must reject app.exit before any work.
   assert.equal(reviewedHash(definition('static void captureLosslessControlAdmission(const std::string& cmd, json& args) {')),
    '1ee49aaf2ba02cb121e79af67b37c8d5e5129fc45243f97ff85acc7f775ef9f9','REVIEW_CHANGED_LOSSLESS_EXIT_CLASSIFICATION');
   assert.equal(reviewedHash(definition('static std::optional<CustomLibraryMutation::Kind> customLibraryMutationKind(const std::string& cmd,const json& a) {')),
    'a5af5e38da82402128466698ebb890b1b705852c0bc690de843ed4643b3c3a8f','REVIEW_CHANGED_LIBRARY_EXIT_CLASSIFICATION');
   return '        const std::uint64_t libraryTicket=0;\n';
  });
 omit('async worker body','            IpcFn fn = it->second;',
  '        // ── 同步路径（原行为）──',[
   '7e55ec20ae5169575b0cae3d09ea8b1a65be3bc43428d12022718c1cd8b74b3e',
   '5c11ac04a50739fddb05f55e6f9f51d9470ee4d97497be6e376eaddd607c1230',
   'd0b16119cac9dcbab510125ccb4aff3664fab63154c0bcb60a2c53c4a9d8bfcd',
   // Linked Steam edit receipts are confined to the asynchronous path.
   '219a2530d9c3fb41016946561dabb27fae33391b43f40c3732d3c0dda2c7e14e',
  ],
  '            (void)generation;\n            unexpectedAsyncDispatch = true;\n            return;\n        }\n\n');
 return {text:[definition('static std::string W2U(const wchar_t* w, int len = -1) {'),
  definition('static bool ipc_cmd_async(const std::string& cmd) {'),receiver].join('\n\n')+'\n',omissions};
}

export function projectNoticeRootExit(mainText,{dispatch=false,intent=false}={}){
 assert(!intent||dispatch,'EXIT_INTENT_REQUIRES_ROOT_DISPATCH');
 const entry='    case WM_DESTROY: {',end='appendNativeLifecycleLog("window-destroy"',call='g_monitorNoticeCarrier.shutdown();';
 const begin=mainText.indexOf(entry),last=mainText.indexOf(end,begin),firstCall=mainText.indexOf(call,begin);
 assert(begin>=0&&begin===mainText.lastIndexOf(entry)&&last>begin&&firstCall>begin&&firstCall<last&&firstCall===mainText.lastIndexOf(call),'EXPECTED_ROOT_DESTROY_NOTICE_OWNER');
 const result={call,line:mainText.slice(0,firstCall).split('\n').length};
 if(!dispatch)return result;
 const startProc=mainText.indexOf('static LRESULT CALLBACK WndProc(HWND h, UINT m, WPARAM w, LPARAM l) {');
 const endCase=mainText.indexOf('    case WM_HOTKEY:',last);
 assert(startProc>=0&&startProc<begin&&endCase>last,'REVIEWED_ROOT_WNDPROC_REQUIRED');
 const rawCase=mainText.slice(begin,endCase).replace(/\r?\n$/,'');
 const reviewedSha=reviewedHash(rawCase);
 // Adjacent Shell, dialog and input-feedback owners are fixture substitutes.
 assert.equal(reviewedSha,'73f85accf2a0fd1cdc1090f898ce080a1da7f3ab646114656c643ea3d3459077','REVIEW_CHANGED_ROOT_DESTROY_BRANCH_BEFORE_EXECUTION');
 const quitHelper='static thread_local bool g_nativeQuitPosted=false;\nstatic void postNativeQuit(int code) {\n    g_nativeQuitPosted=true;\n    PostQuitMessage(code);\n}';
 assert.equal(mainText.replace(/\r\n/g,'\n').split(quitHelper).length,2,'REVIEW_CHANGED_NATIVE_QUIT_HELPER');
 assert.equal(rawCase.split(call).length,2);
 Object.assign(result,{destroy:rawCase+'\n',omittedDestroy:rawCase.replace(call,'(void)g_monitorNoticeCarrier;')+'\n',reviewedSha});
 if(!intent)return result;
 const defs=mainText.match(/^#define (?:WM_APP_EXIT|WM_APP_EXIT_READY) +\(WM_USER \+ [67]\) .*$/gm);
 assert.deepEqual(defs?.map(line=>line.match(/^#define (\w+) +\(WM_USER \+ (\d+)\)/).slice(1)),[['WM_APP_EXIT','6'],['WM_APP_EXIT_READY','7']]);
 const parts=[
  ['WM_APP_EXIT','WM_RECOVERY_WEBVIEW_PING','201d5327dcbc4c86c19ed7d83d13cf3c8bd5208e24b8142c43920d129312faa2'],
  ['WM_APP_EXIT_READY','WM_POWER_RESUME_READY','50b81c491573503db9d35fbdbfa7a08420455fbd70ada6a9642a36f4b9ef31f1'],
  ['WM_CLOSE','kMsiNativeForegroundObserverMessage','79f6412218afe6a541e676811ad00b0d071b4a50cc923f86e01052ddf31a2600'],
 ];
 const cases=parts.map(([name,next,expected])=>{
  const offset=mainText.lastIndexOf(`    case ${name}:`,begin),limit=mainText.indexOf(`    case ${next}:`,offset);
  assert(startProc<offset&&offset<limit&&limit<begin,`PROJECTED_ROOT_EXIT_CASE_RANGE ${name}`);
  const text=mainText.slice(offset,limit).replace(/\r?\n$/,'');
  assert.equal(reviewedHash(text),expected,`REVIEW_CHANGED_ROOT_EXIT_BRANCH_BEFORE_EXECUTION ${name}`);
  return text;
 });
 const ipcMarker='    ipc_on("app.exit",',ipcStart=mainText.indexOf(ipcMarker),ipcEnd=mainText.indexOf('    ipc_on("app.dataDir",',ipcStart);
 assert(ipcStart>=0&&ipcStart===mainText.lastIndexOf(ipcMarker)&&ipcStart<ipcEnd&&ipcEnd<startProc,'EXPECTED_UNIQUE_APP_EXIT_HANDLER');
 const ipc=mainText.slice(ipcStart,ipcEnd),reviewedIpcSha=reviewedHash(ipc);
 assert.equal(reviewedIpcSha,'daa2926efd235116394ec07401ca85da6cc2a3b1c20e4cbe4a141aec16975001','REVIEW_CHANGED_APP_EXIT_HANDLER_BEFORE_EXECUTION');
 const receiver=projectExitReceiver(mainText);
 const registrations=[...mainText.matchAll(/^    g_view->add_WebMessageReceived\(\r?\n        Callback<ICoreWebView2WebMessageReceivedEventHandler>\(\r?\n(        \[\]\(ICoreWebView2\* sender, ICoreWebView2WebMessageReceivedEventArgs\* a\) -> HRESULT \{[\s\S]*?^        \})\)\.Get\(\), nullptr\);/gm)];
 assert.equal(registrations.length,1,'EXPECTED_UNIQUE_MAIN_WEBVIEW_MESSAGE_CALLBACK');
 const [registration,callback]=registrations[0];
 return Object.assign(result,{intentCases:[...defs,...cases].join('\n')+'\n',ipc,reviewedIpcSha,receiver,
  callback:'static const auto mainWebMessageReceived =\n'+callback+';\n',
  callbackOffset:registrations[0].index+registration.indexOf(callback),
  registration,registrationOffset:registrations[0].index});
}
