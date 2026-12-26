// Feed the actual window-title PowerShell fixture's cache through the shared
// Y / Decky consumer. Only memory files and inert worker receipts are used.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createTrainerRecoveryFixture,flush} from './fixtures/game_trainer_recovery_fixture.mjs';
const receipt=JSON.parse(fs.readFileSync(process.argv[2],'utf8').replace(/^\uFEFF/,'')).diabloiiresurrected;
assert.equal(receipt.identity.method,'ymcc-local-editor');
const cases={
 early:r=>{r.gameName=r.identity.gameName='d2r';r.identity.windowTitle='';r.identity.executablePath='D:\\Games\\Diablo II Resurrected Infernal Edition\\D2R.exe';},
 stemOnly:r=>{r.gameName=r.identity.gameName='d2r';r.identity.windowTitle='';},
 editor:()=>{},wrongId:r=>r.gcmResourceId+='x',download:r=>{r.downloaded=true;r.downloadOutcome='downloaded';},
 stale:r=>r.identity.processCreated='99',wrongTitle:r=>r.identity.windowTitle='Diablo III',
 noSnapshot:r=>r.identity.snapshotPath='',borrowedSteam:r=>r.identity.steamAppId='1091500',
 cyberpunk:r=>{
  r.gameName=r.trainerGameName=r.identity.gameName=r.identity.windowTitle='Cyberpunk 2077';
  r.identity.method='ymcc-game-target';r.identity.steamAppId='1091500';r.identity.aliases=[r.gameName];
  r.identity.executablePath='D:\\Game\\Cyberpunk2077.exe';delete r.identity.editorResourceId;delete r.gcmResourceId;
 }
};
for(const [key,change] of Object.entries(cases)){
 const f=await createTrainerRecoveryFixture(),r=structuredClone(receipt);
 const g={title:r.gameName,name:'D2R.exe',path:r.identity.executablePath,pid:r.identity.processId,processCreated:r.identity.processCreated};
 change(r);
 if(key==='early'||key==='stemOnly')Object.assign(g,{title:r.gameName,path:r.identity.executablePath});
 if(key==='cyberpunk')Object.assign(g,{title:r.gameName,name:'Cyberpunk2077.exe',path:r.identity.executablePath});
 const stop=f.lifecycle.subscribeTrainerLifecycle(()=>{});
 try{
  f.fx.game=g;f.fx.seedIndex({[f.trainer.trainerGameKey(g.title)]:r});
  f.fx.put(f.fx.powerDir+'\\YeManTrainerLaunch.ps1','inert');
  await flush();
  const options={processTarget:g,isTargetCurrent:()=>true};
  const ready=await f.trainer.restoreReadyGameTrainer(g.title,g.path,options);
  assert.equal(!!ready,key==='early'||key==='editor'||key==='cyberpunk',key);
  assert.equal(f.fx.workers.length,0);
  if(ready){
   const at=(args,name)=>args[args.indexOf(name)+1];
   f.fx.workerHook=async(_,args)=>{
    assert.equal(at(args,'-Mode'),'Trainer');
    if(key==='editor')assert.equal(at(args,'-GcmResourceId'),receipt.gcmResourceId);
    f.fx.put(at(args,'-ResultPath'),JSON.stringify(f.fx.requestReceipt(args,{ok:true,pending:false,code:'started'})));
    return {ok:true};
   };
   await f.trainer.launchReadyGameTrainer(g.title,g.path,options);
   assert.equal(f.fx.workers.length,1);
  }
  assert.equal(f.fx.launches.length,0);console.log('PASS',key);
 }finally{stop();f.fx.dispose();}
}
