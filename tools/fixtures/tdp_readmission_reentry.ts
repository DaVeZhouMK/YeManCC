import { onSharedPowerLifecycle } from '../../src/bridge/powerLifecycleState';

let reenter: ((revision: number) => void) | undefined;
if (process.argv.includes('--shared-sleep-only')) {
  onSharedPowerLifecycle(power => {
    if (!reenter || power.phase !== 'resuming') return;
    const deliver = reenter;
    reenter = undefined;
    deliver(power.admissionRevision ?? 0);
  });
}

export function armTdpReadmission(deliver: (revision: number) => void): void {
  reenter = deliver;
}
