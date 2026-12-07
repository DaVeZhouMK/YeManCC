const auto setMouse=[] {return steamDeckMouseSet({{"percent",160},{"fixturePowerEpoch",powerEpoch}});};
const auto advancePower=[] {++powerEpoch;};
reset();
const auto oldPower=powerEpoch;
advancePower();
expect(steamDeckMouseSet({{"percent",160},{"fixturePowerEpoch",oldPower}}).value("reason",std::string{})=="steam-mouse-power-expired"&&receipts.empty(),"late IPC cannot bind to successor Ready");
beforePowerCommit=advancePower;
expect(setMouse().value("reason",std::string{})=="steam-mouse-power-expired"&&receipts.empty(),"power revocation at intent commit cannot queue a write");

expect(setMouse().value("ok",false)&&receipts.value("pending",false),"same-scope request reaches the original pending lane");
const auto original=receipts;
advancePower();g_sdmEventPending=true;sdmApplyLocked();
expect(writes==0&&liveMutations==0&&receipts==original&&!g_sdmEventPending,"new Ready cannot replay expired queued intent");
expect(!sdmStateLocked().value("pending",true),"current state hides expired pending intent");
expect(setMouse().value("ok",false),"fresh explicitly submitted request is independent of expired pending intent");
sdmApplyLocked();
expect(liveMutations==1&&!receipts.value("pending",true),"same-scope live write retains original success path");

reset();applySetReturned=false;applyBackups=0;applyBackupHook=advancePower;
expect(setMouse().value("ok",false),"live request is queued before backup race");
sdmApplyLocked();
expect(applyBackups==1&&liveMutations==0&&writes==0&&!g_sdmEventPending,"revocation during backup prevents live submission");

reset();applySetReturned=false;applyAfterSet=advancePower;
expect(setMouse().value("ok",false),"live request is queued before receipt race");
sdmApplyLocked();
expect(liveMutations==1&&receipts.value("phase",std::string{})=="live-inflight","submitted old-scope write cannot record completed receipt");
sdmApplyLocked();
expect(liveMutations==1&&writes==0&&!g_sdmEventPending,"uncertain submitted requests never replay on new Ready");
