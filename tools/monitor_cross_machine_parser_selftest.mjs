// Actual parser/publisher across explicitly synthetic machine-shaped packets.
// Optionally reencode existing recorded rows. No live sensor reads.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {runPublicationParser} from './fixtures/monitor_native_publication.mjs';
const marker=' if(argc>2){std::ifstream in(argv[2]);';
const cases=String.raw`
 int faultFailures=0;auto evidence=[&](const char* name,bool ok){std::cout<<(ok?"PASS ":"FAIL ")<<name<<"\n";if(!ok)++faultFailures;};
 p=parse({{"CPU Package Power","W",30},{"CPU Package","C",70},{"Core Clock","MHz",3500},{"CPU Core Voltage","mV",850}});assert(p["cpuPowerValid"]==true&&p["tdpW"]==30&&p["cpuTempValid"]==true&&p["tempC"]==70&&p["cpuClockValid"]==true&&p["cpuVoltageV"]==.85);save("synthetic-Intel-package-sensors-not-G3E-live-rows",p);
 p=parse({{"CPU Package Power","W",120},{"CPU (Tctl/Tdie)","C",65},{"CPU Core Voltage (SVI3 TFN)","V",1.1}});assert(p["tdpW"]==120&&p["tempC"]==65&&p["cpuVoltageV"]==1.1);save("synthetic-AMD-package-and-SVI-sensors",p);
 p=parse({{"GPU Clock","MHz",1800,1},{"GPU Core Load","%",80,1},{"GPU Temperature","C",65,1}});assert(p["gpuSelectionPresent"]==true&&p["gpuPowerW"].is_null()&&p["gpuUsagePct"]==80&&p["gpuClockMhz"]==1800);save("single-iGPU-without-power-never-invents-zero-W",p);
 p=parse({{"Core VIDs","V",1.2},{"GPU VID","V",1.1}});assert(p["cpuVoltageV"].is_null()&&p["gpuVoltageV"].is_null());save("requested-voltage-not-used-as-measured-rail",p);
 {
  auto b=buffer({{"Charge Rate","mW",-24000,6},{"Estimated Remaining Time","s",7200,6}});NativeMonitorHw hw;bool unstable=false;assert(monitorParseHWiNFOView(b.data(),b.size(),hw,unstable));assert(hw.chargeWFound&&hw.chargeW==-24&&hw.remainMin==120);save("single-battery-mW-and-seconds",{{"chargeW",hw.chargeW},{"remainMin",hw.remainMin}});
 }
 {
  auto b=buffer({{"Discharge Rate","W",24,6}});NativeMonitorHw hw;bool unstable=false;assert(monitorParseHWiNFOView(b.data(),b.size(),hw,unstable));assert(hw.chargeWFound&&hw.chargeW==-24);save("positive-discharge-magnitude-becomes-signed-W",{{"chargeW",hw.chargeW}});
 }
 {
  auto b=buffer({{"Charge Rate","W",-8,6},{"Charge Rate","W",-4,7}});NativeMonitorHw hw;bool unstable=false;assert(monitorParseHWiNFOView(b.data(),b.size(),hw,unstable));evidence("multiple HWiNFO battery groups cannot prove system watts",!hw.chargeWFound);save("multi-battery-partial-last-row-never-claims-system-power",{{"chargeWFound",hw.chargeWFound}});
 }
 {
  auto b=buffer({{"Estimated Remaining Time","min",60,6},{"Estimated Remaining Time","min",120,7}});NativeMonitorHw hw;bool unstable=false;assert(monitorParseHWiNFOView(b.data(),b.size(),hw,unstable));evidence("multiple HWiNFO battery groups cannot prove system runtime",hw.remainMin<0);save("multi-battery-last-pack-duration-never-claims-system-duration",{{"remainMin",hw.remainMin}});
 }
`;
runPublicationParser({
  variable:'YMCC_MONITOR_MACHINE_OUT',name:'cross-machine',
  baseline:process.env.YMCC_MONITOR_MACHINE_BASELINE,recordedRows:true,
  receipt:'NATIVE-MEMORY-PAYLOADS.json',report:'MACHINE-PARSER-RESULT.json',logFile:'MACHINE-PARSER-BUILD.log',
  buildSource({generated,main,prior}){
    if(!main.includes('hwHealthy && hw.chargeWFound && !batteryFallback.hasMultipleSystemBatteries()')||!main.includes('hw.remainMin >= 0 && !batteryFallback.hasMultipleSystemBatteries()'))throw Error('sole worker must fence partial HWiNFO data when existing Windows cache confirms multiple packs');
    let source=generated;
    if(prior){
      const parser=text=>{
        const start=text.indexOf('static bool monitorParseHWiNFOView(');
        const end=text.indexOf('static bool monitorReadHWiNFO(',start);
        assert(start>=0&&end>start,'parser boundary');
        return text.slice(start,end);
      };
      const current=parser(main),replacement=parser(fs.readFileSync(prior,'utf8'));
      assert.equal(source.split(current).length,2,'Expected exactly one current parser');
      source=source.replace(current,()=>replacement);
      assert(source.includes(replacement),'Historical parser not bound');
    }
    assert.equal(source.split(marker).length,2,'Missing archived-row boundary');
    return source.replace(marker,()=>cases+" if(faultFailures)return 2;\n"+marker);
  },
  verify(rows,archivedRowCount){
    const archive=archivedRowCount>0;
    assert.equal(rows.length,28+Number(archive));
    assert.equal(rows.some(row=>row.name==='readonly-local-rows-reencoded-through-production-parser'),archive);
    return {ok:true,exitCode:0,scenarios:rows.length,archivedRowsIncluded:archive,archivedRowCount,
      scope:'Actual HWiNFO parser/sole publisher; machine-shaped synthetic label fixtures are not attributed to missing G3E sensor logs.'};
  },
});
