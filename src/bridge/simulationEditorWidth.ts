import type { captureSharedPowerPublicationPermit } from './powerLifecycleState';

type Permit = NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>;

/** Optional editor layout for one owner, serialized against its own late release. */
export function createSimulationEditorWidth(
  current: () => Permit | null,
  acquire: (permit: Permit) => Promise<{ ok: boolean }>,
  release: () => Promise<unknown>,
) {
  let wanted: string | undefined, epoch = 0, attempted = -1, owned = false;
  let inFlight: Promise<void> | undefined;
  const retire = () => release().catch(() => undefined);

  async function reconcile(): Promise<void> {
    const permit = current();
    const key = permit?.operationKey;
    if (key !== wanted) { wanted = key; ++epoch; }
    if (inFlight || attempted === epoch || !permit && !owned) return;
    const ticket = epoch;
    let done!: () => void;
    inFlight = new Promise(resolve => { done = resolve; });
    try {
      if (owned) { owned = false; await retire(); }
      else if (permit?.current()) {
        attempted = ticket;
        const result = await acquire(permit);
        if (result.ok) {
          if (ticket === epoch && permit.current()) owned = true;
          else await retire();
        }
      }
    } catch { /* The editor remains usable without the optional layout. */ }
    finally {
      inFlight = undefined;
      done();
      if (!owned && attempted === ticket && !permit?.current()) attempted = -1;
      // A superseded request must settle before a fresh permit can claim the same owner.
      if (attempted !== epoch && (owned || current()?.current())) void reconcile();
    }
  }
  // A caller disabling its permit can wait for the actual owner cleanup before
  // handing the single Native layout slot to another editor.
  return Object.assign(reconcile, { async drain() {
    await reconcile();
    while (inFlight) await inFlight;
  } });
}
