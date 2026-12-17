static unsigned checks=0,selections=0,pressCycles=0;
static void check(bool condition,const char* message){++checks;if(!condition)throw std::runtime_error(message);}
static void setIdentity(YmccFamily family,const std::string& cls){g_machineIdentity.family=family;g_machineIdentity.deviceClass=cls;g_machineIdentity.resolved=true;}
static void clearKeys(){g_oemKbDown=0;g_oemKbDownRaw.store(0);g_oemMouseLeft=g_oemMouseX2=false;oemBackHookRecompute();}
static void checkAliasConsumers(){
 for(const auto family:families)for(const auto& row:aliases){
  testContainerReady=testUsbReady=false;g_rog={};
  const std::string canonical(row.canonical);
  const int expected=oemChordProfileIdFor(family,canonical);
  const auto oldProfile=g_oemBackProfileId.load();const auto oldEpoch=g_oemShortcutEdgeEpoch.load();
  setIdentity(family,row.alias);oemBackMappingRefreshGate(true,"steamdeck",true);
  check(g_oemBackProfileId.load()==expected,"full gate consumes unified canonical profile");
  check(g_oemShortcutEdgeEpoch.load()==oldEpoch+(oldProfile==expected?0u:1u),"full gate keeps profile-change epoch");
  check(g_oemHooksWanted.load()==(oemChordProfileFor(expected).count>0),"full gate uses original hook capability");
  check(g_oemBackMappingEnabled.load()==(family!=YmccFamily::ValveSteamDeck),"physical Deck mapping exclusion retained");
  const auto selected=oemBoundCatalogForFamily(family,row.alias),original=oemCatalogForFamily(family,canonical);
  check(selected.keys==original.keys&&selected.count==original.count,"original static key table is consumed by reference");
  auto actualQuery=actualOemKeysGet();const auto actualPressed=gamepadOemPressedKeys(~uint64_t(0));
  setIdentity(family,canonical);
  auto canonicalQuery=actualOemKeysGet();const auto canonicalPressed=gamepadOemPressedKeys(~uint64_t(0));
  check(actualQuery.at("deviceClass")==row.alias&&canonicalQuery.at("deviceClass")==canonical,
        "query reports the original requested class even for a canonical alias");
  actualQuery.erase("deviceClass");canonicalQuery.erase("deviceClass");
  check(actualQuery==canonicalQuery,"query aliases retain complete canonical capture predicates and routes");
  check(actualPressed==canonicalPressed,"pressed enumeration aliases retain canonical key IDs");
  json expectedPressed=json::array();for(int i=0;i<original.count;++i){uint64_t bit=0;if(nativeKeyboardShortcutMaskBit(original.keys[i].keyId,bit)&&bit>=(1ull<<20))expectedPressed.push_back(original.keys[i].keyId);}
  check(actualPressed==expectedPressed,"pressed enumeration reaches every original canonical key");
  check(actualQuery.at("keys").size()==static_cast<size_t>(original.count),"query executes every selected key");
  const auto& profile=oemChordProfileFor(expected);
  for(int index=0;index<profile.count;++index){
   const auto& rule=profile.rules[index];uint64_t wantMask=0;int wantState=0,wantPhysical=0;
   oemChordEvalRules(expected,rule.keys,rule.mouseChord,true,&wantMask,&wantState,&wantPhysical,nullptr,nullptr);
   g_gpdBackIfaceReady.store(true);g_gpdBackIfaceGen.store(71);
   g_oemKbDown=rule.keys;g_oemKbDownRaw.store(0);g_oemMouseLeft=g_oemMouseX2=rule.mouseChord;
   oemBackHookRecompute();
   check(g_oemKeyMask.load()==wantMask&&g_oemBackStateKb.load()==wantState,"actual hook publishes selected original rule");
   clearKeys();check(g_oemKeyMask.load()==0&&g_oemBackStateKb.load()==0,"actual key-up clears published state");++pressCycles;
  }
  ++selections;
 }
}
static void checkFreshGatesAndReturn(){
 setIdentity(YmccFamily::Gpd,"HandheldCompanion.Devices.GPDWin5");oemBackMappingRefreshGate(true,"steamdeck",true);
 for(const bool ready:{true,false,true,false}){
  g_gpdBackIfaceReady.store(ready);g_gpdBackIfaceGen.fetch_add(1);g_oemKbDown=kVkF14;g_oemKbDownRaw.store(0);g_oemMouseLeft=g_oemMouseX2=false;
  oemBackHookRecompute();
  check(g_oemBackStateKb.load()==(ready?1:0),"same cached model must recheck live GPD interface");
  check(g_gpdChordSnapPhysical.load()==1&&g_gpdChordPubGen.load()==g_gpdBackIfaceGen.load(),"physical diagnostic and publication generation retained");
  clearKeys();check(g_oemKeyMask.load()==0,"GPD refusal and acceptance both release");
 }
 setIdentity(YmccFamily::AsusRogAllyClassic,"hc.device.ROGAlly");g_rog.inputPath=L"memory-only-identity";
 for(const bool ready:{false,true,false,true}){
  testContainerReady=ready;testUsbReady=false;oemBackMappingRefreshGate(true,"steamdeck",true);
  check(g_oemRawPathActive.load()==ready&&g_oemHooksWanted.load()!=ready,"same cached model rechecks raw identity ownership");
 }
 testContainerReady=false;testUsbReady=true;oemBackMappingRefreshGate(true,"steamdeck",true);
 check(g_oemRawPathActive.load(),"existing USB-instance identity fallback retained");
 testUsbReady=false;oemBackMappingRefreshGate(true,"steamdeck",true);check(!g_oemRawPathActive.load()&&g_oemHooksWanted.load(),"lost identity falls back to original hook route");
 setIdentity(YmccFamily::Gpd,"HandheldCompanion.Devices.GPDWin5");g_rog={};oemBackMappingRefreshGate(true,"steamdeck",true);g_gpdBackIfaceReady.store(true);
 g_oemKbDown=kVkF14;g_oemKbDownRaw.store(kVkF15);g_oemMouseLeft=g_oemMouseX2=false;oemBackHookRecompute();
 oemRawPathReset("fixture-source-removed");
 check(g_oemKbDown==kVkF14&&g_oemKbDownRaw.load()==0,"raw source return preserves hook lane");
 check(g_oemBackStateKb.load()==1&&g_oemKeyMask.load()==kOemBitL4,"raw source return recomputes surviving hook input");
 clearKeys();
 for(const char* persona:{"disabled","xbox360","steamdeck","elite","dualsense-edge"})for(const bool target:{false,true}){
  oemBackMappingRefreshGate(target,persona,false);
  const std::string value(persona);const bool want=target&&(value=="steamdeck"||value=="elite"||value=="dualsense-edge");
  check(g_oemBackMappingEnabled.load()==want,"persona/target gate remains live and backMapping compatibility field does not control it");
 }
 const std::string deck="hc.device.SteamDeck";setIdentity(YmccFamily::ValveSteamDeck,deck);
 const auto query=actualOemKeysGet();check(query.at("keys").size()==2,"Deck retains two declared keys");
 for(const auto& key:query.at("keys"))check(key.at("captureImplemented")==true&&key.at("captureRoute")=="neptune-hid"&&key.at("triggerCapability")=="full"&&!key.contains("captureReason"),"Deck reuses its authenticated HID reader");
 check(gamepadOemPressedKeys(kOemBitSpecial)==json::array({"special"})&&gamepadOemPressedKeys(kOemBitSpecial2)==json::array({"special2"}),"Deck keys independent");
 setIdentity(YmccFamily::ValveSteamDeck,"HandheldCompanion.Devices.SteamMachine");
 check(actualOemKeysGet().at("keys").empty(),"non-Deck class cannot claim Neptune");
 for(const auto family:families)for(const char* cls:{"","unknown","HandheldCompanion.Devices.AYANEOFlip1SFuture"}){
  setIdentity(family,cls);oemBackMappingRefreshGate(false,"disabled",false);
  check(g_oemBackProfileId.load()==oemChordProfileIdFor(family,std::string(cls)),"unknown and reviewed extensions retain original family fallback");
  const auto original=oemCatalogForFamily(family,std::string(cls));check(actualOemKeysGet().at("keys").size()==static_cast<size_t>(original.count),"extension query fallback retained");
 }
}
// Field archive 20261105: DMI APEX, 0x22/0x23 press/release were already
// published by the native vendor reader, but the catalog hid both source keys.
static void checkOneXVendorCatalogConsumers(){
 const char* canonicalClasses[]={"OneXPlayerX1","OneXPlayerX1AMD","OneXPlayerX1Intel","OneXPlayerX1Pro","OneXPlayerX1Mini","OneXPlayerApex","OneXPlayerX2","OneXPlayerX2MiniPro","OneXPlayer3"};
 for(const auto* shortName:canonicalClasses){
  setIdentity(YmccFamily::OneXPlayer,std::string("HandheldCompanion.Devices.")+shortName);
  oemBackMappingRefreshGate(false,"disabled",false);
  check(g_oemHooksWanted.load(),"OneX dedicated keyboard consumer remains available without a virtual target");
  const auto query=actualOemKeysGet();unsigned rear=0;
  for(const auto& key:query.at("keys")){const std::string id=key.at("keyId");if(id!="l4"&&id!="r4")continue;
   ++rear;check(key.at("captureImplemented")==true,"OneX rear source capture remains implemented");
   uint64_t bit=0;check(nativeKeyboardShortcutMaskBit(id,bit),"OneX key binds canonical action mask");
   check(gamepadOemPressedKeys(bit)==json::array({id}),"observed OneX rear reaches actual pressed-key consumer");
   check(gamepadOemPressedKeys(0).empty(),"OneX rear key-up clears actual pressed-key consumer");
  }
  check(rear==2,"every admitted OneX vendor rear model exposes two keys including Apex");
 }
 setIdentity(YmccFamily::OneXPlayer,"HandheldCompanion.Devices.OneXPlayer3");
 const auto op3=actualOemKeysGet();for(const char* id:{"home","gkey"}){bool found=false;for(const auto& key:op3.at("keys"))if(key.at("keyId")==id){found=true;check(key.at("triggerCapability")=="full","latest OP3 Home and G-Key retain held and release capability");}check(found,"latest OP3 exposes Home and G-Key");}
 for(const char* id:{"l4","r4","gkey","home"}){uint64_t bit=0;check(nativeKeyboardShortcutMaskBit(id,bit)&&gamepadOemPressedKeys(bit)==json::array({id}),"OP3 dedicated and rear bits reach actual consumer");}
 setIdentity(YmccFamily::OneXPlayer,"HandheldCompanion.Devices.OneXPlayerApex");const auto apex=actualOemKeysGet();bool orange=false;for(const auto& key:apex.at("keys"))if(key.at("keyId")=="orange"){orange=true;check(key.at("physicalForm")=="hid-button","Apex Orange retains supported vendor form while keyboard fallback stays in profile");check(key.at("captureRoute")=="keyboard-vk-or-onex-vendor-held","Apex Orange documents both observed keyboard and supported vendor input");}check(orange,"Apex dedicated Orange retained");
 std::vector<std::string>physical;for(const auto& key:apex.at("keys"))if(key.at("backIndex")==0){check(key.contains("physicalKeyIds"),"Apex operation carries total-library physical identity");for(const auto& id:key.at("physicalKeyIds"))physical.push_back(id.get<std::string>());}
 std::sort(physical.begin(),physical.end());physical.erase(std::unique(physical.begin(),physical.end()),physical.end());
 check(physical==std::vector<std::string>{"keyboard","orange","turbo"},"Apex six actions represent three physical special keys");
 for(const char* cls:{"HandheldCompanion.Devices.OneXPlayerX1","HandheldCompanion.Devices.OneXPlayerX2","HandheldCompanion.Devices.OneXPlayer3","HandheldCompanion.Devices.OneXPlayerApexFuture"})check(ymcc::capabilities::oem::onex::physicalKeyIds(cls,"orangelp")[0].empty(),"Apex physical identity grouping does not alter other OneX models");

}
static void checkGpdMenus(){
 for(const char* board:{"WIN2","G1618-03","G1618-04","G1618-05","G1617-01","G1617-02","G1617-02-L",
                        "G1619-03","G1619-04","G1619-05","G1638-01"}){
  MachineIdentity id{"GPD",board,board};ymccResolveFamily(id);g_machineIdentity=id;
  const auto keys=actualOemKeysGet().at("keys");
  const bool menu=std::string_view(board)!="WIN2";
  check(id.resolved&&ymcc::win5Menu::menuBoard(id.manufacturer,id.product,id.deviceClass)==menu,"actual GPD board pairing");
  if(!menu){check(keys.empty(),"Win2 does not invent a source");continue;}
  const auto& key=keys.back();
  check(key.at("keyId")=="gpd-menu"&&key.at("triggerCapability")=="click-only"&&
        key.at("physicalForm")=="embedded"&&key.at("keyboardContributions").empty(),"dedicated Menu, never a mouse or keyboard chord");
  check(!ymcc::win5Menu::menuBoard("OTHER",id.product,id.deviceClass)&&
        !ymcc::win5Menu::menuBoard("GPD",id.product+"-FAKE",id.deviceClass),"refuse unknown GPD DMI");
 }
}
static void checkWinMax3(){
 namespace gpd=ymcc::capabilities::oem::gpd;
 check(gpd::winMax3.consumerClass==max3FanIdentity[0]&&gpd::winMax3.deviceId==max3FanIdentity[1]&&
       gpd::matchesWinMax3(max3FanIdentity[2],max3FanIdentity[3]),"MAX3 buttons and fan share the same chassis identity");
 check(!gpd::matchesWinMax3("NOT GPD","G1638-01")&&!gpd::matchesWinMax3("GPD","G1638-01-PRO")&&
       !gpd::matchesWinMax3("GPD","Ryzen AI Max+ 388"),"MAX3 does not admit vendor substrings, board variants or CPU-only input");
 check(gpd::winMax3HidMatches(0x2f24,0x137,0xff00,1,11)&&!gpd::winMax3HidMatches(0x2f24,0x135,0xff00,1,64)&&
       !gpd::winMax3HidMatches(0x2f24,0x137,0xff00,2,64)&&!gpd::winMax3HidMatches(0x2f24,0x137,0xff00,1,10),
       "MAX3 only admits the qualified V2 input collection");
 for(const auto& [manufacturer,board,cpu]:std::array<std::array<const char*,3>,3>{{
       {"NOT GPD","G1638-01","AMD Ryzen AI Max+ 388"},
       {"GPD","G1638-01-PRO","AMD Ryzen AI Max+ 388"},
       {"GPD","","AMD Ryzen AI Max+ 388"}}}){
  MachineIdentity other{manufacturer,board,"G1638-01",cpu};ymccResolveFamily(other);
  check(!other.resolved&&other.deviceClass.empty(),"actual resolver rejects invalid chassis even with a matching CPU and system product");
 }
 MachineIdentity actual{ymccDmiNormalize("gpd"),ymccDmiNormalize("g1638-01"),"G1638-01","AMD Ryzen AI Max+ 388"};
 ymccResolveFamily(actual);g_machineIdentity=actual;
 check(actual.resolved&&actual.family==YmccFamily::Gpd&&actual.deviceClass==max3FanIdentity[0]&&
       actual.gyroMatrixId.empty()&&actual.accelMatrixId.empty(),"actual resolver admits the MAX3 DMI without borrowing Win5 motion");
 oemBackMappingRefreshGate(false,"disabled",false);
 check(g_oemBackProfileId.load()==int(OemChordProfileId::GpdWin5)&&g_oemHooksWanted.load(),
       "MAX3 consumes the Win5 chord profile without virtual back mapping");
 const auto max3=actualOemKeysGet();
 check(max3.at("deviceId")==max3FanIdentity[1]&&max3.at("keys").size()==6 && max3.at("keys").back().at("keyId")==ymcc::win5Menu::keyId,
       "MAX3 query preserves five trial keys plus standalone Menu");
 g_gpdBackIfaceReady.store(true);
 const auto& profile=oemChordProfileFor(g_oemBackProfileId.load());
 for(int i=0;i<profile.count;++i){
  g_oemKbDown=profile.rules[i].keys;oemBackHookRecompute();
  check(g_oemKeyMask.load()==profile.rules[i].bit&&gamepadOemPressedKeys(profile.rules[i].bit).size()==1,
        "MAX3 shortcut consumers preserve independent keyboard and rear keys");
  clearKeys();check(g_oemKeyMask.load()==0,"MAX3 keyboard release clears the semantic key");
 }
 setIdentity(YmccFamily::Gpd,"HandheldCompanion.Devices.GPDWin5");
 const auto win5=actualOemKeysGet().at("keys");
 check(win5.size()==6&&win5.back().at("keyId")==ymcc::win5Menu::keyId,"Win5 keeps its own Menu route");
 for(size_t i=0;i<5;++i)
  check(win5[i]==max3.at("keys")[i],"MAX3 reuses the five Win5 trial key declarations unchanged");
}
static void checkApexAir(){
 namespace onex=ymcc::capabilities::oem::onex;
 for(const auto& [vendor,board]:{std::pair{"OTHER","ONEXPLAYER APEX AIR"},
       std::pair{"ONE-NETBOOK","ONEXPLAYER APEX I"},std::pair{"ONE-NETBOOK","ONEXPLAYER APEX AIR PRO"},
       std::pair{"ONE-NETBOOK",""},std::pair{" ONE-NETBOOK ","ONEXPLAYER APEX AIR"}}){
  MachineIdentity other{vendor,board,"ONEXPLAYER APEX AIR","INTEL(R) ARC(TM) G3","DEFAULT STRING"};
  ymccResolveFamily(other);
  check(!other.resolved&&other.deviceClass.empty(),"AIR rejects unreviewed DMI even with the same CPU and system product");
 }
 MachineIdentity old{"ONE-NETBOOK","ONEXPLAYER APEX","ONEXPLAYER APEX"};ymccResolveFamily(old);
 check(old.resolved&&old.deviceClass=="HandheldCompanion.Devices.OneXPlayerApex","old Apex keeps its own class");
 MachineIdentity actual{ymccDmiNormalize("one-netbook"),ymccDmiNormalize("ONEXPLAYER Apex Air"),
        "ONEXPLAYER APEX AIR","INTEL(R) ARC(TM) G3","DEFAULT STRING"};
 ymccResolveFamily(actual);g_machineIdentity=actual;
 check(actual.resolved&&actual.family==YmccFamily::OneXPlayer&&onex::isApexAir(actual.deviceClass)&&
       actual.gyroMatrixId.empty()&&actual.accelMatrixId.empty()&&actual.inputHidKey.empty(),"AIR uses its own class with no inherited HID or axes");
 check(!onex::descriptorFor(actual.deviceClass).valid&&!ymcc::capabilities::find(actual.deviceClass),"AIR is not a legacy vendor reader or HC factory entry");
 oemBackMappingRefreshGate(false,"disabled",false);clearKeys();
 check(g_oemBackProfileId.load()==int(OemChordProfileId::OneXCommonKeyboard)&&g_oemHooksWanted.load(),"AIR uses shared OneX common keyboard with virtual controller OFF");
 const auto query=actualOemKeysGet();const auto& keys=query.at("keys");
 check(query.at("deviceId").get<std::string>()==onex::apexAir.deviceId&&query.at("supported")==true&&keys.size()==2,"AIR query exposes only its two supported keys");
 for(int i=0;i<2;++i){
  const auto& key=keys.at(i);const auto* expected=i==0?"turbo":"keyboard";
  check(key.at("keyId")==expected&&key.at("captureImplemented")==true&&key.at("captureRoute")==
        (i==0?"onex-common-raw-keyboard":"keyboard-vk")&&
        key.at("physicalForm")=="keyboard-vk"&&key.at("backIndex")==0,"AIR keys are keyboard only and never rear buttons");
 }
 for(const auto cls:{"HandheldCompanion.Devices.OneXPlayerApex","HandheldCompanion.Devices.OneXPlayerX1",
                     "HandheldCompanion.Devices.OneXPlayerX2","HandheldCompanion.Devices.OneXPlayer3"})
  check(!onex::usesCommonKeyboardSignal(cls)&&oemChordProfileIdFor(YmccFamily::OneXPlayer,cls)!=int(OemChordProfileId::OneXCommonKeyboard),
        "unqualified OneX models keep their existing source");
 const auto internal=reinterpret_cast<HANDLE>(6227573),external=reinterpret_cast<HANDLE>(42);
 auto raw=[](HANDLE device, USHORT vk, USHORT flags) {
  RAWKEYBOARD kb{};kb.VKey=vk;kb.Flags=flags;return oemOneXCommonObserveRawTurbo(device,kb);
 };
 auto turbo=[&](HANDLE device) {
  // focus-trace.log:10, sequences 9-14. Keep order, VK and break/E0 flags.
  raw(device,0x11,0);raw(device,0x12,0);raw(device,0x5b,2);
  raw(device,0x11,1);raw(device,0x12,1);raw(device,0x5b,3);
 };
 check(onex::commonKeyboardInterfaceMatches(testOneXKeyboardPath),"observed Raw Input name matches the shared interface");
 check(!onex::commonKeyboardInterfaceMatches(LR"(\\?\HID#VID_1A86&PID_FE00&MI_02#7&x#{884b96c3-56ef-11d1-bc8c-00a0c91405dd})")&&
       !onex::commonKeyboardInterfaceMatches(LR"(\\?\HID#VID_1A86&PID_FE00&MI_00#7&x#{4d1e55b2-f16f-11cf-88cb-001111000030})"),
       "matching VID/PID alone does not admit a non-keyboard collection");
 testRawSemanticEdges.clear();turbo(external);turbo(nullptr);
 g_powerLifecycle.store(PowerLifecycle::Suspended);turbo(internal);g_powerLifecycle.store(PowerLifecycle::Ready);
 g_keyboardModifierRawSubscribed.store(false);turbo(internal);g_keyboardModifierRawSubscribed.store(true);
 check(testRawSemanticEdges.empty()&&!g_oemOneXCommonRawOwner,"other source, no device, suspended and unregistered input are rejected");
 g_oemKbDown=kVkCtrl|kVkWin|kVkAlt;oemBackHookRecompute();
 check(g_oemKeyMask.load()==0,"LL cannot publish OneX common Turbo");
 g_oemKbDown=kVkAlt;oemBackHookRecompute();raw(internal,0x11,0);raw(internal,0x5b,2);
 check(g_oemKeyMask.load()==0&&testRawSemanticEdges.empty(),"two sources cannot complete a chord together");
 raw(internal,0x11,1);raw(internal,0x5b,3);g_oemKbDown=0;oemBackHookRecompute();
 turbo(internal);
 check(testRawSemanticEdges==std::vector<uint64_t>{kOemBitTurbo,0}&&g_oemKeyMask.load()==0,
       "observed OneX common Turbo reaches shortcuts with one press and one release");
 ++pressCycles;
 // focus-trace.log:65, sequences 139-149. The Raw lane lacks O DOWN;
 // the LL callback contains the complete Keyboard chord including O DOWN/UP.
 testRawSemanticEdges.clear();g_oemKbDown=kVkCtrl;raw(internal,0x11,0);
 g_oemKbDown|=kVkWin;raw(internal,0x5b,2);
 g_oemKbDown|=kVkO;oemBackHookRecompute();
 check(g_oemKeyMask.load()==kOemBitKeyboard&&gamepadOemPressedKeys(g_oemKeyMask.load())==json::array({"keyboard"}),
       "complete LL sequence publishes the Keyboard key");
 g_oemKbDown&=~kVkCtrl;oemBackHookRecompute();raw(internal,0x11,1);
 g_oemKbDown&=~kVkWin;oemBackHookRecompute();raw(internal,0x5b,3);
 g_oemKbDown&=~kVkO;oemBackHookRecompute();raw(internal,0x4f,1);
 check(g_oemKeyMask.load()==0&&testRawSemanticEdges.empty(),"missing Raw O DOWN does not duplicate or stick Keyboard");
 ++pressCycles;
 raw(internal,0x11,0);raw(internal,0x12,0);raw(internal,0x5b,2);raw(internal,0x5b,2);raw(external,0x12,1);
 check(testRawSemanticEdges==std::vector<uint64_t>{kOemBitTurbo}&&g_oemKeyMask.load()==kOemBitTurbo,"repeat and foreign release do not change held Turbo");
 g_oemKbDown=kVkCtrl|kVkWin|kVkO;oemBackHookRecompute();oemRawPathReset("test-device-change");
 check(g_oemKeyMask.load()==kOemBitKeyboard,"removing Raw state leaves Keyboard's LL state intact");
 g_oemRawAdmitDev=g_oemOneXCommonRawOwner=nullptr;clearKeys();
}
static void checkDedicatedRoutes(){
 using namespace ymcc::win5Menu;
 auto resolve=[](const char* manufacturer,const char* model){
  g_machineIdentity={};g_machineIdentity.manufacturer=manufacturer;g_machineIdentity.product=model;
  ymccResolveFamily(g_machineIdentity);g_machineIdentity.resolved=true;
 };
 auto expect=[&](const char* maker,const char* board,Route route){
  resolve(maker,board);
  check(embeddedGuideRoute()==route&&std::string_view(embeddedGuideCode())==codeFor(route),"exact DMI selects Guide");
  const auto response=actualOemKeysGet();int count=0;
  for(const auto& key:response.at("keys"))if(guideCode(key.at("keyId").get<std::string>())){
   ++count;
   check(key.at("keyId")==codeFor(route)&&key.at("triggerCapability")=="click-only"&&key.at("captureRoute")=="embedded-guide","isolated single-press catalog");
  }
  check(count==1&&win5MenuBoard(),"one scoped Guide");
  g_machineIdentity.resolved=false;check(!win5MenuBoard(),"unresolved board denied");
  g_machineIdentity.resolved=true;g_machineIdentity.manufacturer="OTHER";check(!win5MenuBoard(),"wrong manufacturer denied");
 };
 expect("GPD","G1618-05",Route::Gpd);
 for(const char* model:{"RC73XA","RC73YA"})expect("ASUSTEK COMPUTER INC.",model,Route::XboxAlly);
 for(const char* maker:{"ONE-NETBOOK","ONE-NETBOOK TECHNOLOGY CO., LTD."})
  for(const char* model:{"ONEXPLAYER 2 ARP23","ONEXPLAYER 2 PRO ARP23P","ONEXPLAYER 2 PRO ARP23P EVA-01"})expect(maker,model,Route::OneX2);
 for(const char* model:{"RC71L","RC72LA","RC73XA-FAKE","RC73Y",""}){resolve("ASUSTEK COMPUTER INC.",model);check(!win5MenuBoard(),"no classic or lookalike ROG");}
 for(const char* model:{"ONEXPLAYER X1 A","ONEXPLAYER APEX","ONEXPLAYER X2","ONEXPLAYER 2 ARP23X","ONEXPLAYER 3"}){resolve("ONE-NETBOOK",model);check(!win5MenuBoard(),"no unrelated OneX Guide");}
 auto other=[](YmccFamily family,const char* cls,const char* existing){
  setIdentity(family,std::string("HandheldCompanion.Devices.")+cls);
  const auto response=actualOemKeysGet();bool found=false;
  for(const auto& key:response.at("keys")){
   const auto id=key.at("keyId").get<std::string>();
   check(!guideCode(id),"no alias to unrelated hardware inputs");
   if(id==existing)found=true;
  }
  check(found&&!win5MenuBoard(),"existing alternative path preserved");
 };
 other(YmccFamily::MsiClaw,"ClawA1M","qs");
 other(YmccFamily::Ayanero,"AYANEOKUN","guide");
 other(YmccFamily::OneXPlayer,"OneXPlayerX1","special");
 other(YmccFamily::OneXPlayer,"OneXPlayer3","gkey");
 other(YmccFamily::OneXPlayer,"OneXPlayerApex","keyboard");
 other(YmccFamily::ValveSteamDeck,"SteamDeck","special2");
}
// SystemVersion here is a simulated DMI field, never the HID firmware.
static void checkStableChassisKeys(){
 for(const auto board:{"MS-1T41","MS-1T42","MS-1T52","MS-1T8K","MS-1T91","G1618-05","ONEXPLAYER APEX","ONEXPLAYER 3"}){
  const std::string_view b=board;
  const bool claw=b.starts_with("MS-");
  const char* maker=claw?"MICRO-STAR INTERNATIONAL CO., LTD.":b=="G1618-05"?"GPD":"ONE-NETBOOK";
  json baseline;int profile=-1;
  for(const auto version:{"","10F","V03","1002-C","UNKNOWN-NEW"}){
   g_machineIdentity={};g_machineIdentity.manufacturer=maker;g_machineIdentity.product=board;
   g_machineIdentity.systemVersion=version;ymccResolveFamily(g_machineIdentity);g_machineIdentity.resolved=true;
   oemBackMappingRefreshGate(true,"steamdeck",true);
   auto keys=actualOemKeysGet().at("keys");
   check(!keys.empty(),"stable chassis has no OEM keys");
   if(baseline.is_null()){baseline=keys;profile=g_oemBackProfileId.load();}
   check(keys==baseline&&profile==g_oemBackProfileId.load(),"system version changed dedicated or rear route");
   if(claw){
    check(g_machineIdentity.family==YmccFamily::MsiClaw,"Claw board lost");
    for(const auto id:{"claw","qs","m1","m2"}){
     bool found=false;for(const auto& k:keys)if(k.at("keyId")==id)found=true;
     check(found,"Claw dedicated or rear key missing");
    }
   }
  }
 }
}
int main(int argc,char** argv){try{
 if(argc==2&&std::string_view(argv[1])=="--winmax3-only"){checkWinMax3();checkGpdMenus();}
 else if(argc==2&&std::string_view(argv[1])=="--apex-air-only")checkApexAir();
 else{checkAliasConsumers();checkFreshGatesAndReturn();checkOneXVendorCatalogConsumers();checkGpdMenus();checkWinMax3();checkApexAir();checkDedicatedRoutes();checkStableChassisKeys();}
 std::cout<<json{{"status","PASS"},{"checks",checks},{"selections",selections},{"pressReleaseCycles",pressCycles},{"completeProductionGate",true},{"productionQuery",true},{"productionHook",true},{"hardwareIo",false}}.dump()<<'\n';return 0;
}catch(const std::exception& error){std::cout<<json{{"status","FAIL"},{"checks",checks},{"error",error.what()}}.dump()<<'\n';return 1;}}
