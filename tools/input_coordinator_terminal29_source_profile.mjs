// Exact private source preparation for the shared-input-power29 consumer.
// Membership and static adaptation never grant compile or runtime authority.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {createHash}from'node:crypto';import{fileURLToPath}from'node:url';
import{readLifecycleLogData}from'./fixtures/input_coordinator_lifecycle/lifecycle-log-data.mjs';
import{SNAPSHOT_MANIFEST,validateSourceSnapshotRoots}from'./ymcc_sim/global/source-snapshot.mjs';
const repo=fileURLToPath(new URL('../',import.meta.url)),relative='tools/ymcc_sim/global/controller-coordinator-pipe/r3-terminal29-compile-source-profile.json',PROFILE='720f2c3ec61da702ab5cc37962ebda1ba8a96fcc936f9e7b371c9d24d3c3c1e3',CONTRACT='current105-terminal29-shared-input-power-v1',sha=b=>createHash('sha256').update(b).digest('hex');
const settledRelative='tools/ymcc_sim/global/controller-coordinator-pipe/r3-terminal29-gpd-settled-fixture-inputs.json';
const SETTLED_PROFILE='75d0250cec717a101aa286f0a3147ede567f4e0260d4328154b6af19224b0642';
const settledTerminalProducers=[
 {bytes:248151,sha256:'453e2ea6bc60aad3dbb4fa1260ac08b12f17a9c611467a65dc9a55650eae8d87'},
 {bytes:248319,sha256:'3187dcd64d94b9acd7768f56ef7fdfca3bd02a290b9174f5d8a58346a549e6c0'},
 {bytes:248835,sha256:'ac421b065c90f9360e40e2b94db7785000e375e7fa195c3476d804fc53f1bdff'},
];
// The PS suspend case now tests cancellation and revision-only pause separately.
const psSuspendFixture={
 fixture:{relative:'tools/fixtures/input_coordinator_lifecycle/fixture.cpp',
  original:{bytes:366363,sha256:'0b659d6fc1fc37cbf2d3361ba006a7b4c26d4497c6b4bc319f2d57c174b86a08'},
  projected:{bytes:368367,sha256:'6442162a1cbb09fd291fdbe377f935fd0634b461cc6b69095d4c0ac59bf00734'}},
 pipeCases:{relative:'tools/fixtures/input_coordinator_lifecycle/pipe_cases.inc',
  original:{bytes:272266,sha256:'2c5bbf2f3e93ee3a91a4a828f7a2c34f911b9f8d5b9cb8273cadb37167ec8c44'}},
 psWakeCases:{relative:'tools/fixtures/input_coordinator_lifecycle/ps_wake_cases.inc',
  bytes:42143,sha256:'f2a4ff71f7aff350c44889ac0a3872f9c2364aea3fbf6389626e6ae93d9bbee9'},
 producerData:{bytes:254181,sha256:'3076a761f49136045ff14302e92add5ac5411ef49f1d77f985898ed973bae6bb',
  locations:[{sourceLine:701,sourceUtf8Byte:102546},{sourceLine:810,sourceUtf8Byte:118771}]},
};
// The exit-receipt-only update does not enter the original full-pipe case list.
const psExitReceiptFixture={...psSuspendFixture,
 pipeCases:{...psSuspendFixture.pipeCases,
  original:{bytes:272648,sha256:'66725a98d64f4fdb8228f6c3488b612100ec332acea402367be025ee78d5c2e0'}},
 producerData:{bytes:254601,sha256:'02f4a46bc0eb646812d4ac5cba90836821c76b75a18c0b8a9058c4380c434fb7',
  locations:[{sourceLine:702,sourceUtf8Byte:102727},{sourceLine:811,sourceUtf8Byte:118952}]},
};
// The directed ROG case exercises delivery through the real public projection.
const publicReadyFixture={...psExitReceiptFixture,
 pipeCases:{...psExitReceiptFixture.pipeCases,
  original:{bytes:278494,sha256:'ce78a7536c9a1423a9911173125656ef66d0da702a179f9e338607c0e7d04a8c'}},
 producerData:{bytes:257520,sha256:'46f48da7348abf61774fab5f70a34f05b38130b82f2aaf4f1d0205b6788c0530',
  locations:[{sourceLine:743,sourceUtf8Byte:105646},{sourceLine:852,sourceUtf8Byte:121871}]},
};
// This successor only replaces the fixture's HidHide registry reads.
const publicReadyHidHideFixture={...publicReadyFixture,
 fixture:{...publicReadyFixture.fixture,
  original:{bytes:367574,sha256:'c9b68aa06a945bdda7067c89b804cfdc4ed69f1be1128bdf66872be703043697'},
  projected:{bytes:369578,sha256:'57f370b9d75005369196ed9f3d4ed69ca0fd26e77bd28bf4a039de142d3ffc8f'}},
 header:{relative:'native/hidhide_installed_version.h',bytes:3400,sha256:'073dd38a3e7a1143bc37e9d7d57614ac56ebfc2100142dcfe709d78bba259bb6'},
};
// The already-OFF wake variant is directed-only; it does not enter the Terminal29 modes.
const publicReadyAlreadyOffFixture={...publicReadyHidHideFixture,
 fixture:{...publicReadyHidHideFixture.fixture,
  original:{bytes:372277,sha256:'4d3384626a96db0f1eda2551e6f622e5b6a68aee229d127e0ad8a47a6eb9337e'},
  projected:{bytes:374281,sha256:'d4dd620e49bb9e5d978a00d2ac2194de021a263622fb942b219337bcaa8e8625'}}};
// The HELLO expiry selector is opt-in; the default full pipe remains selected without it.
const publicReadyHelloExpiryFixture={...publicReadyAlreadyOffFixture,
 fixture:{...publicReadyAlreadyOffFixture.fixture,
  original:{bytes:372419,sha256:'2abaf7d77ad593112404f984f369bb6a81752ff25caf1b8d0cad7318e1d2bb7d'},
  projected:{bytes:374423,sha256:'730bb1c15a3f4e028ef62e31e8f0b9d808957988edd5fafde8a8138d8e8a1797'}}};
const publicReadyRadialPowerFixture={...publicReadyHelloExpiryFixture,
 fixture:{...publicReadyHelloExpiryFixture.fixture,
  original:{bytes:372501,sha256:'75693baf3ba080872e6a229d903d56095b6dd39fc5597fa382e41614bf0f6ecf'},
  projected:{bytes:374505,sha256:'a6d7c33d09a4c5c41fa1775c3e98d09be3c85456153e8f67c2feef6e752cd023'}}};
// The PC wake-after-OFF probe is opt-in; the formal case calls keep the default.
const publicReadyLatePcPipeCases={...publicReadyFixture.pipeCases,
 original:{bytes:279719,sha256:'249afe032a3d10e64a37865b3f3389586ce712e70592981b2c67b06e77800dd2'}};
// Failure evidence and first-Start timeout assertions extend the existing cases.
const publicReadyTimeoutEvidencePipeCases={...publicReadyLatePcPipeCases,
 original:{bytes:281247,sha256:'d93fb1b79604647f89620c35d4444ace823a0e9524e2e7a61d424e0064cd6bd2'}};
// The quarantine case also reports the retired run's return transaction IDs.
const publicReadyReturnTransactionsPipeCases={...publicReadyTimeoutEvidencePipeCases,
 original:{bytes:281752,sha256:'6d4fbd4a52c274c3736b2bf0f0a979ae1d1f3b727b12109caee0788411c72abf'}};
// Exact pair with opt-in managed EOF and stricter owned child receipt checks.
const publicReadyManagedEofFixture={...publicReadyRadialPowerFixture,
 fixture:{...publicReadyRadialPowerFixture.fixture,
  original:{bytes:377897,sha256:'99b3d471b555dfadc251548dc040f9e5e382a5096983bb8706a7a806c1121013'},
  projected:{bytes:379901,sha256:'52720702ff444a5543b2f43f0beaffe58900d95d06504da1b9d3a631bb19cf43'}}};
// Only wmain's private settings root checks change; the managed EOF cases stay paired.
const publicReadyPrivateSettingsFixture={...publicReadyManagedEofFixture,
 fixture:{...publicReadyManagedEofFixture.fixture,
  original:{bytes:379520,sha256:'45a1bf7ab268227fee81e527045048c8446a87ba78c883623ae12d33fe1b248f'},
  projected:{bytes:381524,sha256:'7a1bc165072ebd1e61b2ebb4ffa4893f165a02af6a38020eed1eb6c1ec8a08dd'}}};
// The opt-in PC wake case uses the same full-pipe and lifecycle defaults.
const publicReadyPcWakeFixture={...publicReadyPrivateSettingsFixture,
 fixture:{...publicReadyPrivateSettingsFixture.fixture,
  original:{bytes:385585,sha256:'ba02ed34051eb8233f656629b5ab6a5c1d8129cd8572b3708425fdc4859e8f4b'},
  projected:{bytes:387589,sha256:'89e77dc83743b801a79d5ad5083bb7224c1d263c1f185015a9cc6cfb13b7c8f6'}}};
// The opt-in Win5 issued-frame case leaves default full-pipe modes unchanged.
const publicReadyWin5IssuedFrameFixture={...publicReadyPcWakeFixture,
 fixture:{...publicReadyPcWakeFixture.fixture,
  original:{bytes:385883,sha256:'f9d7fba113d43ebf680f5684b9fea19e62869fb653cf61f0da8eff6d64b88490'},
  projected:{bytes:387887,sha256:'f32ac7edf2f98485812d84979c6ee9dce61df8d83035f065a89a4103bd1fbdc5'}}};
const publicReadyMouseStopReceiptFixture={...publicReadyWin5IssuedFrameFixture,
 fixture:{...publicReadyWin5IssuedFrameFixture.fixture,
  original:{bytes:386280,sha256:'212616532cc618134f62071ec696e940741cb34c19bf43c3d61cae542ba40ab4'},
  projected:{bytes:388284,sha256:'c23a3992273e2da050c145ceb7b6e171b8d7efbf064dda3520f27466fd60c611'}},
 tuple:{relative:'tools/fixtures/input_coordinator_lifecycle/tuple_recovery_cases.inc',
  bytes:63560,sha256:'2448da666e439f037c48a2ecaa4cb10b34a85af393b988e802ad3be070697e25'}};
const publicReadyManagedEofPipeCases={...publicReadyReturnTransactionsPipeCases,
 original:{bytes:294834,sha256:'6a082f627bca2abb92303cde58419a8a703218bedb2806d5fe0a49fda6c2a079'}};
const publicReadyPcWakePipeCases={...publicReadyManagedEofPipeCases,
 original:{bytes:298051,sha256:'92a44a772f434bcc421e028425ed2d4ef6496c51ae3642a77b7629f3f4ecaf95'}};
const publicReadyPcWakeDiagnosticPipeCases={...publicReadyPcWakePipeCases,
 original:{bytes:298782,sha256:'473876cc550f74ced27b90c7fcab46ac4fa84b80160f7b508bed39d8e48e37ca'}};
// Keep the same PC wake cases and deadlines while binding the child settlement trace.
const publicReadyPcWakeSettlementPipeCases={...publicReadyPcWakeDiagnosticPipeCases,
 original:{bytes:301234,sha256:'ce5f5d51005e2260754410ee30048e9e234d0066c2d2fb314e21b4fff416536e'}};
const publicReadyPcWakeMouseReceiptPipeCases={...publicReadyPcWakeSettlementPipeCases,
 original:{bytes:301920,sha256:'399d9ff42674b1494a36232d51b8b9ca30cddc6950d535d88804de2ddeee5d35'}};
const publicReadyPcWakeQueuedMouseReceiptPipeCases={...publicReadyPcWakeMouseReceiptPipeCases,
 original:{bytes:301960,sha256:'cc2fffe6570270df6a7e373027124e33f6f9f1e4cbfc6cd830e9c0638f878767'},
 prepareAck:{relative:'tools/fixtures/input_coordinator_lifecycle/prepare_ack_cases.inc',bytes:12154,sha256:'8299845cfc48a03e2aff7250f8cfdb44eb85a6f3f381005aa15cfb6f95e1a4b6'}};
const publicReadyDeferredPsReturnPipeCases={...publicReadyPcWakeQueuedMouseReceiptPipeCases,
 original:{bytes:303449,sha256:'22124869e16f5e4929721e83252f1417d3d9b1e15d3da4cd1e1452214592a576'},
 prepareAck:{...publicReadyPcWakeQueuedMouseReceiptPipeCases.prepareAck,bytes:12527,sha256:'7829d42f980b234c4b875d359a64e5b8e61ef3913f9c844858f10496ea570a05'}};
const publicReadyRecreateRevocationPipeCases={...publicReadyDeferredPsReturnPipeCases,
 original:{bytes:304510,sha256:'af8e05bc242dcef1bf6ca1fc8af5691d74c052adf8af5a9c157ec1a80cb4c591'}};
// Directed cases added outside both accepted log literals. Their selection stays unchanged.
const publicReadyDirectedProducer={bytes:259158,sha256:'158bc756e0b163bd9dc0967619d95dbb3ab8d6e98539f8415bcd0f1ce0da4024',
 locations:[{sourceLine:753,sourceUtf8Byte:106541},{sourceLine:862,sourceUtf8Byte:122766}]};
// The public Ready-only IPC projection changed; both default log row pins are intact.
const publicReadyIpcProducer={bytes:259306,sha256:'6e1e54e8e8fc7d5b40cf693d393b82ddd7c5d9bad4325cea15f914109fa5ddc4',
 locations:[{sourceLine:755,sourceUtf8Byte:106689},{sourceLine:864,sourceUtf8Byte:122914}]};
// BUS fixture binding and ADLX copy removal leave both log literals unchanged.
const publicReadyBusProducer={bytes:259552,sha256:'28ed6ce62a203c8023dcba586b16d5931dac0d8537010e0db000d17ce8b22a30',
 locations:[{sourceLine:756,sourceUtf8Byte:106774},{sourceLine:865,sourceUtf8Byte:122999}]};
// The directed public Ready case recognizes successor fact ports; both default log rows are unchanged.
const publicReadyFactPortProducer={bytes:260032,sha256:'97d9106b4eb502ad3c0544bb1eb65684177863a32d9f0c535f3403199bf73237',
 locations:[{sourceLine:760,sourceUtf8Byte:107254},{sourceLine:869,sourceUtf8Byte:123479}]};
// Updated directed projection adapters only shift the two immutable log literals.
const publicReadyDeferredConsumerProducer={bytes:260078,sha256:'4833b6f0d3c9762ef9adb7df5bf8bfc92def88c568eb42b184ec6734451d6809',
 locations:[{sourceLine:760,sourceUtf8Byte:107300},{sourceLine:869,sourceUtf8Byte:123525}]};
// Directed failed-Start build diagnostics leave both log rows unchanged.
const publicReadyFailedStartDiagnosticsProducer={bytes:260961,sha256:'7dc82ddefc333cb91b7dd973cb5ebc3a7019a60854c64d6e44bc8b3205f3bd2f',
 locations:publicReadyDeferredConsumerProducer.locations};
// The directed HELLO expiry selector and its plan-only variant shift the log rows.
const publicReadyHelloExpiryProducers=[
 {bytes:267950,sha256:'9fc8692b00ea8e4257be34f53445b5c8af409a15d569927fdc0a5edc33a6ada7',
  locations:[{sourceLine:766,sourceUtf8Byte:108016},{sourceLine:875,sourceUtf8Byte:124241}]},
 {bytes:267826,sha256:'bca004eec87b0e0c147dd7d02906009db2e21e5ccf4afab8e606b8b44c791f36',
  locations:[{sourceLine:765,sourceUtf8Byte:107958},{sourceLine:874,sourceUtf8Byte:124183}]},
 {bytes:265571,sha256:'102eb8a7e572daa09a62411b0e6288d93e4c265ae3391b5bea5fee89535312bf',
  locations:[{sourceLine:748,sourceUtf8Byte:106721},{sourceLine:857,sourceUtf8Byte:122946}]},
 // Build-stage observations are emitted only for directed cases.
 {bytes:265737,sha256:'60d77f1ea35815d05ec4f96dde34814d6b88765d30eb99dce55112ea661e1912',
  locations:[{sourceLine:748,sourceUtf8Byte:106721},{sourceLine:857,sourceUtf8Byte:122946}]},
 {bytes:261879,sha256:'35b28c00ad5ea12daa173daa39f1044903c0f6d32acdb3366557c5c28e9fbf46',
  locations:[{sourceLine:762,sourceUtf8Byte:107682},{sourceLine:871,sourceUtf8Byte:123907}]},
 {bytes:262305,sha256:'273fea04192d47d966ea56409cf0be257ff23824fc3ab875091354c2cb0427eb',
  locations:[{sourceLine:770,sourceUtf8Byte:108131},{sourceLine:879,sourceUtf8Byte:124356}]},
 {bytes:263396,sha256:'e196d337c41050df79e44bb43526fd609a610d9ec49d248070f52af71e43ad43',
  locations:[{sourceLine:771,sourceUtf8Byte:108241},{sourceLine:880,sourceUtf8Byte:124466}]},
 // Directed Failed Start dependency capture and PS exit build timing leave both log rows unchanged.
 {bytes:263608,sha256:'76f3c5bdc5b717cc76c051bf082069f5c62ce830411fb6198d6ce2f0b7a6f6e3',
  locations:[{sourceLine:774,sourceUtf8Byte:108432},{sourceLine:883,sourceUtf8Byte:124657}]},
 {bytes:264370,sha256:'b8e2ece4d018995a9c53e30310afb7d164a497a15bfd81df83e229a0b54fd087',
  locations:[{sourceLine:775,sourceUtf8Byte:108572},{sourceLine:884,sourceUtf8Byte:124797}]},
 // Only the directed PS exit receipt pair accepts an explicit optimization mode.
 {bytes:264442,sha256:'72504e02fcc7604476f6cf74dd354b3ae2d75cc4e722f65d3f6c05e9e8c07395',
  locations:[{sourceLine:775,sourceUtf8Byte:108644},{sourceLine:884,sourceUtf8Byte:124869}]},
 // Preparation and compile timing changed; the two decoded log rows are unchanged.
 {bytes:268942,sha256:'e6ac33edd6a73e20ff9dd6f1fbfcc16b6930c404e7ae5bd6c7478cdba55ced3c',
  locations:[{sourceLine:778,sourceUtf8Byte:108926},{sourceLine:887,sourceUtf8Byte:125151}]},
 {bytes:269414,sha256:'cc8355d431f3bb630155b4bd8399ca9e25dcc531a1e4eb6fc458f904e9534ac8',
  locations:[{sourceLine:778,sourceUtf8Byte:109188},{sourceLine:887,sourceUtf8Byte:125413}]},
 // The Win5 issued-frame classifier checks the GPD device identity after both log rows.
 {bytes:269649,sha256:'7e60b5929441e12bd47864bb2f00a64057699d5cfc23ff8ac264aa0cea9aa7f6',
  locations:[{sourceLine:778,sourceUtf8Byte:109188},{sourceLine:887,sourceUtf8Byte:125413}]},
 // The directed Win5 OFF case adds one selector line before both log rows.
 {bytes:269990,sha256:'6e9d4516d7deb1d3d580dd79b4d06135c67f27299f1aba756d545cd05f303f17',
  locations:[{sourceLine:779,sourceUtf8Byte:109261},{sourceLine:888,sourceUtf8Byte:125486}]},
 // The PS binding mutation changes only the fixture generator after both log rows.
 {bytes:270544,sha256:'231e7c0a0dc7ab3ca9b0b26b59e93d6979cc9f112b33c0701ff3bf791bfea0a5',
  locations:[{sourceLine:779,sourceUtf8Byte:109261},{sourceLine:888,sourceUtf8Byte:125486}]},
 // Directed Win5 query-no-data cases leave both log literals unchanged.
 {bytes:270670,sha256:'b634837e92788b85561d523bd18491588b44e588d1f70997bc14c35fd4c350cb',
  locations:[{sourceLine:780,sourceUtf8Byte:109382},{sourceLine:889,sourceUtf8Byte:125607}]},
];
const steamRouteStatusHeaders=[
 {relative:'native/steam_original_recovery_runtime.h',bytes:120398,
  sha256:'1aea9f3a528ded1da119aaf13729fda4ea28f361955b8541dfbf5f3a3cfbafe2'},
 {relative:'native/steam_original_recovery_runtime.h',bytes:120876,
  sha256:'8b855beec8b4f6fbafc331dc2c3d0124a57269d20508265f81d5d801cab812a5'},
 // The bounded power queue successor leaves the three guarded entry bodies intact.
 {relative:'native/steam_original_recovery_runtime.h',bytes:121582,
  sha256:'59bf9868b21bf3318016877e585b1f8d49a2ae3edf20e1680f67f4fc32c763a7'},
 // Startup with no unique game defers only the per-route status write.
 {relative:'native/steam_original_recovery_runtime.h',bytes:121734,
  sha256:'42aa687d0d98687d10840d232398112b492fd939aaa4a34dc10414e541345e19'},
 // Managed group requests keep the offline Start, snapshot and engine guard bodies unchanged.
 {relative:'native/steam_original_recovery_runtime.h',bytes:125239,
  sha256:'c5755a97a76f733438c5a4110ddf0d8ab02c084489ee3ffffa6315806f24a2bf'},
 // Wake queue continuation leaves all three offline guard bodies unchanged.
 {relative:'native/steam_original_recovery_runtime.h',bytes:126388,
  sha256:'fefd1e254b292b8d295be48f167b3e9c880c75913680c23d5dd70c695fd70d53'},
 // Equivalent live and historical startup handoffs select the live receipt.
 {relative:'native/steam_original_recovery_runtime.h',bytes:126518,
  sha256:'0c9c760f8d3b7dd67edf5ead747489f733ce65f7be84681f0321365644ebc67f'},
 // The game-log wakeup for an unbound startup preserves the three offline guards.
 {relative:'native/steam_original_recovery_runtime.h',bytes:129165,
  sha256:'004910814765c74f8c3d2db2ba120ebf16d5ce6a46285e87ed045d464ed092ca'},
 // Exact startup-removal successor; Start, export and engine guards retain their pins.
 {relative:'native/steam_original_recovery_runtime.h',bytes:132417,
  sha256:'bd554fdf19aed957818bf21ee5e73153db255ef27b38e7aa7bf46f4236cf4add'},
 {relative:'native/steam_original_recovery_runtime.h',bytes:133873,
  sha256:'04a85fc6816eb842bd0980216056389a2652688e7903269c9a0bbe2c84dbcc3b'},
];
export {relative as terminal29CompileProfileRelative,settledRelative as terminal29SettledProfileRelative};
export const terminal29ExternalPriorityTopology=Object.freeze({
 relative:'native/external_controller_priority_runtime.h',bytes:46071,
 sha256:'86c8d4199d449b14aaa6ffb68c3266bb5b2005ace1d08e442fb88ead00e919ee',
});
export const terminal29ExternalPriorityTopologyVariants=Object.freeze([
 terminal29ExternalPriorityTopology,
 Object.freeze({relative:terminal29ExternalPriorityTopology.relative,bytes:47302,
  sha256:'b9868aa280095d89b6231c6f232d43b6259e287213cb83af9c03331d62201e3c'}),
]);
function exact(root,row){assert(row&&typeof row.relative==='string'&&!path.isAbsolute(row.relative)&&!row.relative.includes('\\')&&row.relative.split('/').every(p=>p!=='.'&&p!=='..'),'TERMINAL29_RELATIVE_SOURCE_REQUIRED');const file=path.join(root,row.relative),st=fs.lstatSync(file);assert(st.isFile()&&!st.isSymbolicLink(),'TERMINAL29_REGULAR_SOURCE_REQUIRED');assert.equal(path.resolve(fs.realpathSync(file)).toLowerCase(),path.resolve(file).toLowerCase(),'TERMINAL29_REDIRECTED_SOURCE');const bytes=fs.readFileSync(file);assert.equal(bytes.length,row.bytes,'TERMINAL29_SOURCE_SIZE:'+row.relative);assert.equal(sha(bytes),row.sha256,'TERMINAL29_SOURCE_SHA:'+row.relative);return bytes;}
const key=file=>path.resolve(file).toLowerCase();
function verifyCaptureRoot(sourceRoot,pins){
 const same=key(sourceRoot)===key(repo),st=fs.lstatSync(sourceRoot);
 assert(st.isDirectory()&&!st.isSymbolicLink()&&key(fs.realpathSync.native(sourceRoot))===key(sourceRoot),'TERMINAL29_PLAIN_SOURCE_ROOT_REQUIRED');
 if(same)return;
 const bounds=validateSourceSnapshotRoots(repo,sourceRoot);
 assert.notEqual(key(path.dirname(bounds.snapshotRoot)),key(path.dirname(bounds.sourceRoot)),'TERMINAL29_EXACT_CORE_CAPTURE_REQUIRED');
 const file=path.join(sourceRoot,SNAPSHOT_MANIFEST);
 assert(key(fs.realpathSync.native(file))===key(file)&&fs.lstatSync(file).isFile(),'TERMINAL29_PLAIN_MANIFEST_REQUIRED');
 const capture=JSON.parse(fs.readFileSync(file));
 assert(capture.status==='PASS'&&key(capture.sourceRoot)===key(repo)&&key(capture.snapshotRoot)===key(sourceRoot),'TERMINAL29_CAPTURE_MANIFEST_REQUIRED');
 for(const pin of pins){
  const rows=capture.files.filter(row=>row.path===pin.relative);
  assert.equal(rows.length,1,'TERMINAL29_UNIQUE_CAPTURE_PROFILE_REQUIRED');
  exact(sourceRoot,pin);
  assert(rows[0].size===pin.bytes&&rows[0].sha256===pin.sha256,'TERMINAL29_CAPTURE_PROFILE_CHANGED');
 }
}
function bindSettledFixture(profile,sourceRoot,pins){
 const fixtureBytes=fs.statSync(path.join(sourceRoot,profile.fixture.relative)).size;
 if(fixtureBytes===profile.fixture.bytes)return null;
 const settledBytes=fs.readFileSync(path.join(repo,settledRelative));
 assert.equal(sha(settledBytes),SETTLED_PROFILE,'TERMINAL29_SETTLED_PROFILE_CHANGED');
 const settled=JSON.parse(settledBytes);
 assert.equal(settled.schemaVersion,1);assert.equal(settled.kind,'TERMINAL29_GPD_SETTLED_FIXTURE_INPUT_SUCCESSOR');
 assert.equal(settled.priorProfileSha256,PROFILE);
 const hidHideRegistry=[publicReadyHidHideFixture,publicReadyAlreadyOffFixture,publicReadyHelloExpiryFixture,publicReadyRadialPowerFixture,publicReadyManagedEofFixture,publicReadyPrivateSettingsFixture,publicReadyPcWakeFixture,publicReadyWin5IssuedFrameFixture,publicReadyMouseStopReceiptFixture].find(row=>fixtureBytes===row.fixture.original.bytes);
 const psSuspend=Boolean(hidHideRegistry)||fixtureBytes===psSuspendFixture.fixture.original.bytes;
 const pipeBytes=psSuspend?fs.statSync(path.join(sourceRoot,psSuspendFixture.pipeCases.relative)).size:0;
 const psExitReceipt=pipeBytes===psExitReceiptFixture.pipeCases.original.bytes;
 const pcWake=hidHideRegistry===publicReadyPcWakeFixture||hidHideRegistry===publicReadyWin5IssuedFrameFixture||hidHideRegistry===publicReadyMouseStopReceiptFixture;
 const managedEof=hidHideRegistry===publicReadyManagedEofFixture||hidHideRegistry===publicReadyPrivateSettingsFixture||pcWake;
 const helloExpiry=managedEof||hidHideRegistry===publicReadyHelloExpiryFixture||hidHideRegistry===publicReadyRadialPowerFixture;
 const latePcPipe=pcWake
  ?[publicReadyPcWakePipeCases,publicReadyPcWakeDiagnosticPipeCases,publicReadyPcWakeSettlementPipeCases,publicReadyPcWakeMouseReceiptPipeCases,publicReadyPcWakeQueuedMouseReceiptPipeCases,publicReadyDeferredPsReturnPipeCases,publicReadyRecreateRevocationPipeCases].find(row=>pipeBytes===row.original.bytes)
  :managedEof
  ?(pipeBytes===publicReadyManagedEofPipeCases.original.bytes?publicReadyManagedEofPipeCases:undefined)
  :helloExpiry
  ?[publicReadyTimeoutEvidencePipeCases,publicReadyReturnTransactionsPipeCases].find(row=>pipeBytes===row.original.bytes)
  :hidHideRegistry===publicReadyAlreadyOffFixture&&
  [publicReadyLatePcPipeCases,publicReadyTimeoutEvidencePipeCases].find(row=>pipeBytes===row.original.bytes);
 const publicReady=Boolean(latePcPipe)||pipeBytes===publicReadyFixture.pipeCases.original.bytes;
 if(helloExpiry)assert(latePcPipe,'TERMINAL29_HELLO_EXPIRY_FIXTURE_PAIR_REQUIRED');
 if(hidHideRegistry)assert(publicReady,'TERMINAL29_HIDHIDE_REGISTRY_PUBLIC_READY_FIXTURE_PAIR_REQUIRED');
 const {fixture,pipeCases:previousPipeCases,producerData:previousProducer}=hidHideRegistry??(publicReady?publicReadyFixture:psExitReceipt?psExitReceiptFixture:psSuspend?psSuspendFixture:settled);
 const pipeCases=latePcPipe||previousPipeCases;
 const producerBytes=fs.statSync(path.join(sourceRoot,profile.producerData.relative)).size;
 const producerData=(publicReady?[publicReadyDirectedProducer,publicReadyIpcProducer,publicReadyBusProducer,publicReadyFactPortProducer,publicReadyDeferredConsumerProducer,publicReadyFailedStartDiagnosticsProducer,...publicReadyHelloExpiryProducers].find(row=>row.bytes===producerBytes):undefined)??previousProducer;
 assert.equal(fixture.relative,profile.fixture.relative);
 assert.equal(profile.fixtureSourceOverrides.filter(row=>row.relative===pipeCases.relative).length,1);
 assert.deepEqual(profile.lifecycleInputRepair.changes,[]);
 const withIdentity=(relative,value)=>({relative,...value});
 const replacements=new Map([[fixture.relative,fixture.original],[pipeCases.relative,pipeCases.original]]);
 if(hidHideRegistry?.tuple){
  const {relative,...identity}=hidHideRegistry.tuple;
  assert.deepEqual(profile.tupleInputRepair.changes,[]);
  replacements.set(relative,identity);
  profile.tupleInputRepair={before:identity,after:identity,changes:[]};
 }
 if(pipeCases.prepareAck)replacements.set(pipeCases.prepareAck.relative,pipeCases.prepareAck);
 if(psSuspend){const {relative,...identity}=psSuspendFixture.psWakeCases;replacements.set(relative,identity);}
 assert([...replacements].every(([relative])=>profile.inputs.filter(row=>row.relative===relative).length===1));
 profile.inputs=profile.inputs.map(row=>replacements.has(row.relative)?withIdentity(row.relative,replacements.get(row.relative)):row);
 profile.fixture=withIdentity(fixture.relative,fixture.original);
 profile.lifecycleInputRepair={before:fixture.projected,after:fixture.projected,changes:[]};
 profile.fixtureSourceOverrides=profile.fixtureSourceOverrides.map(row=>row.relative===pipeCases.prepareAck?.relative?
  {...row,before:pipeCases.prepareAck,after:pipeCases.prepareAck,changes:[]}:row.relative!==pipeCases.relative?row:
  psSuspend?{...row,before:pipeCases.original,after:pipeCases.original,changes:[]}:
   {...row,before:pipeCases.original,after:pipeCases.projected});
 assert.equal(producerData.locations.length,profile.producerData.literals.length);
 profile.producerData={...profile.producerData,bytes:producerData.bytes,sha256:producerData.sha256,
  literals:profile.producerData.literals.map((row,index)=>({...row,...producerData.locations[index]}))};
 const pin={relative:settledRelative,bytes:settledBytes.length,sha256:SETTLED_PROFILE};
 pins.push(pin);
 if(!psSuspend)return pin;
 const capturedInputs=[...Array.from(replacements,([relative,identity])=>withIdentity(relative,identity)),
  {relative:profile.producerData.relative,bytes:producerData.bytes,sha256:producerData.sha256}];
 if(hidHideRegistry){
  const header=hidHideRegistry.header;
  exact(sourceRoot,header);
  capturedInputs.push(header);
 }
 pins.push(...capturedInputs);
 return {...pin,revision:publicReady?'PUBLIC_READY_DELIVERY':psExitReceipt?'PS_EXIT_RECEIPT':'PS_SUSPEND_SCOPE',capturedInputs,
   ...(hidHideRegistry?{hidHideRegistryHeader:hidHideRegistry.header}:{})};
}
export function terminal29CompileSourceProfile(sourceRoot){
 assert(path.isAbsolute(sourceRoot),'TERMINAL29_ABSOLUTE_SOURCE_ROOT');const bytes=fs.readFileSync(path.join(repo,relative));assert.equal(sha(bytes),PROFILE,'TERMINAL29_PROFILE_CHANGED');const profile=JSON.parse(bytes);assert.equal(profile.kind,'CURRENT105_TERMINAL29_SHARED_POWER_COMPILE_SOURCE_V1');assert.equal(profile.managedInputContract,CONTRACT);assert.deepEqual(profile.sourceCapture,{binding:'G_CORE_WORKSPACE_OWNER_V1',fullSourceExpectationApproved:false});
 const pins=[{relative,bytes:bytes.length,sha256:PROFILE}];
 const fixtureSuccessor=bindSettledFixture(profile,sourceRoot,pins);
 // The optional GPD projections live after both immutable log literals.
 // Length selects a pin; the parser still checks the whole file and both rows.
 if(fixtureSuccessor&&!fixtureSuccessor.revision){
  const bytes=fs.statSync(path.join(sourceRoot,profile.producerData.relative)).size;
  const producer=settledTerminalProducers.find(row=>row.bytes===bytes);
  if(producer)profile.producerData={...profile.producerData,...producer};
 }
 // Steam entry body pins remain unchanged for the reviewed status variants.
 let runtimeHeaderSuccessor;
 const steamRouteStatusHeader=fixtureSuccessor?.revision==='PUBLIC_READY_DELIVERY'&&steamRouteStatusHeaders.find(
  row=>row.bytes===fs.statSync(path.join(sourceRoot,profile.runtimeHeader.relative)).size);
 if(steamRouteStatusHeader){
  exact(sourceRoot,steamRouteStatusHeader);
  assert.equal(profile.inputs.filter(row=>row.relative===steamRouteStatusHeader.relative).length,1);
  runtimeHeaderSuccessor={before:profile.runtimeHeader,after:steamRouteStatusHeader};
  profile.runtimeHeader=steamRouteStatusHeader;
  profile.inputs=profile.inputs.map(row=>row.relative===steamRouteStatusHeader.relative?steamRouteStatusHeader:row);
  pins.push(steamRouteStatusHeader);
 }
 // The revised product's connector read has a separate fixture OS port.
 let externalTopologyHeaderSuccessor;
 const topologySize=fs.statSync(path.join(sourceRoot,terminal29ExternalPriorityTopology.relative)).size;
 const topology=terminal29ExternalPriorityTopologyVariants.find(row=>row.bytes===topologySize);
 if(topology){
  exact(sourceRoot,topology);
  const prior=profile.inputs.filter(row=>row.relative===topology.relative);
  assert.equal(prior.length,1);
  externalTopologyHeaderSuccessor={before:prior[0],after:topology};
  profile.inputs=profile.inputs.map(row=>row.relative===topology.relative?topology:row);
  pins.push(topology);
 }
 verifyCaptureRoot(sourceRoot,pins);
 exact(repo,profile.baselineCompileProfile);for(const row of profile.inputs)exact(sourceRoot,row);readLifecycleLogData(sourceRoot,profile.producerData);assert.equal(profile.sourceApproval,false);assert.equal(profile.publicRuntime,false);
 return {...profile,nativeGuardProvenance:{actualManagedInputContract:CONTRACT,nativeSpecManagedInputContract:CONTRACT,nativeSpecKind:profile.kind,nativeSpecPath:path.join(repo,relative),nativeSpecSha256:PROFILE,...(fixtureSuccessor?{fixtureSuccessor}:{}),...(runtimeHeaderSuccessor?{runtimeHeaderSuccessor}:{}),...(externalTopologyHeaderSuccessor?{externalTopologyHeaderSuccessor}:{}),reusedNativeSpec:false,compileOnly:true,runtimeAuthorityGranted:false,sourceApprovalGranted:false},steamRecovery:{runtimeHeader:{...profile.runtimeHeader,path:path.join(sourceRoot,profile.runtimeHeader.relative)},startSha256:profile.startSha256,exportSnapshotSha256:profile.exportSnapshotSha256,bridgeSha256:profile.bridgeSha256}};
}
function transform(original,entry){assert.equal(sha(original),entry.before.sha256,'TERMINAL29_REPAIR_INPUT_CHANGED');assert.equal(Buffer.byteLength(original),entry.before.bytes);let text=original.toString('utf8');for(const change of entry.changes){assert.equal(text.split(change.before).length,2,'TERMINAL29_EXACT_REPAIR_ANCHOR');text=text.replace(change.before,()=>change.after);}assert.equal(sha(text),entry.after.sha256,'TERMINAL29_REPAIR_OUTPUT_CHANGED');let reverse=text;for(const change of [...entry.changes].reverse()){assert.equal(reverse.split(change.after).length,2);reverse=reverse.replace(change.after,()=>change.before);}assert.equal(reverse,original.toString('utf8'));return text;}
function bindRadialFixturePower(text,sourceRoot){
 const relative='native/virtual_controller_ui_output_runtime.h';
 const header=fs.readFileSync(path.join(sourceRoot,relative));
 const signature=[...header.toString('utf8').matchAll(/^static void radialInputIsolationOwnership[^\r\n]+/gm)].map(row=>row[0]);
 assert.equal(signature.length,1,'TERMINAL29_UNIQUE_RADIAL_OWNER_DECLARATION_REQUIRED');
 const legacy='static void radialInputIsolationOwnership(bool active) {';
 const shared='static void radialInputIsolationOwnership(bool active,const ymcc::sleeppower::SharedPowerV1& power) {';
 assert(signature[0]===legacy||signature[0]===shared,'TERMINAL29_RADIAL_OWNER_DECLARATION_CHANGED');
 const before='CachedRadialOwnerScope(){radialInputIsolationOwnership(true);}';
 const current='CachedRadialOwnerScope(){ymcc::sleeppower::SharedPowerV1 power;if(captureSharedPowerLifecycle(power))radialInputIsolationOwnership(true,power);}';
 if(signature[0]===shared&&text.split(current).length===2&&text.split(before).length===1)
  return {text,receipt:{relative,headerSha256:sha(header),usesSharedPower:true,inputSha256:sha(text),outputSha256:sha(text)}};
 assert.equal(text.split(before).length,2,'TERMINAL29_EXACT_RADIAL_FIXTURE_OWNER_REQUIRED');
 const after='CachedRadialOwnerScope(){ymcc::sleeppower::SharedPowerV1 power; if(!captureSharedPowerLifecycle(power))throw std::logic_error("foreground-neutral-public-power-capture-failed"); radialInputIsolationOwnership(true,power);}';
 const usesSharedPower=signature[0]===shared;
 const result=usesSharedPower?text.replace(before,()=>after):text;
 if(usesSharedPower)assert.equal(result.replace(after,()=>before),text);
 return {text:result,receipt:{relative,headerSha256:sha(header),usesSharedPower,inputSha256:sha(text),outputSha256:sha(result)}};
}
export function repairTerminal29Observation(observation,options){const p=terminal29CompileSourceProfile(options.sourceRoot);assert.equal(observation.originalSha256,p.fixture.sha256);const text=transform(observation.text,p.lifecycleInputRepair);const radial=bindRadialFixturePower(text,options.sourceRoot);return{...observation,text:radial.text,radialFixturePower:radial.receipt,lifecycleFixtureInputRepair:{kind:'EXACT_TERMINAL29_EXISTING_INPUT_REPAIR',inputSha256:p.lifecycleInputRepair.before.sha256,outputSha256:p.lifecycleInputRepair.after.sha256,changes:p.lifecycleInputRepair.changes.map(r=>({label:r.label})),sourceCaptureModified:false,assertionsRemoved:0,fullParentAccepted:false}};}
export function repairTerminal29Tuple(original,options){const p=terminal29CompileSourceProfile(options.sourceRoot);return Buffer.from(transform(original,p.tupleInputRepair));}
