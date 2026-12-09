import {runFanBridgeClock} from './fixtures/fan_bridge_clock_runner.mjs';

await runFanBridgeClock('fan_late_off_intent_selftest.ts',process.argv.slice(2),{commonjs:true,rowsKey:'results'});
