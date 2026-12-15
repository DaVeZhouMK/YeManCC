// One five-second wake check, with one continuation for a confirmed failure
// before launch in the public power gate or its prerequisite reads.
export interface NetworkAccelerationWakeClock {
  setTimeout: (callback: () => void, delayMs: number) => ReturnType<typeof setTimeout>;
  clearTimeout: (timer: ReturnType<typeof setTimeout>) => void;
}
export function createNetworkAccelerationWakeRecovery(
  recheck: (generation: number, suspendSerial: number, notificationSequence: number) => Promise<unknown>,
  clock: NetworkAccelerationWakeClock = {
    setTimeout: (callback, delayMs) => setTimeout(callback, delayMs),
    clearTimeout: timer => clearTimeout(timer),
  },
  requestCurrentPower: () => void = () => {},
  confirmCurrentPower: (accept: (generation: number, suspendSerial: number, notificationSequence: number) => void) => () => void = () => () => {},
) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let generation = 0, suspendSerial = 0, attempts = 0, epoch = 0, disposed = false;
  let notificationSequence = -1, waitingAfter = -1;
  let ready = false, inFlight = false, finished = false;
  let confirmationRequired = false, confirmedEpoch = -1;
  let powerConfirmation: { release?: () => void } | null = null;
  const validSequence = (value: number | undefined): value is number =>
    value !== undefined && Number.isSafeInteger(value) && value >= 0;
  const closeGate = () => {
    ready = false;
    ++epoch;
    retireConfirmation();
    if (timer !== null) { clock.clearTimeout(timer); timer = null; }
  };
  const retireConfirmation = () => {
    const old = powerConfirmation;
    powerConfirmation = null;
    old?.release?.();
  };
  const startCycle = (next: number, serial: number) => {
    closeGate();
    confirmationRequired = false;
    generation = next; suspendSerial = serial; attempts = 0; inFlight = false; finished = false;
    notificationSequence = waitingAfter = -1;
  };
  function requestConfirmation() {
    if (powerConfirmation) return;
    const ticket = epoch, next = generation, serial = suspendSerial;
    const confirmation: NonNullable<typeof powerConfirmation> = {};
    powerConfirmation = confirmation;
    const release = confirmCurrentPower((confirmed, confirmedSerial, confirmedSequence) => {
      if (disposed || ticket !== epoch || powerConfirmation !== confirmation || confirmed !== next || confirmedSerial !== serial ||
          !validSequence(confirmedSequence) || confirmedSequence < notificationSequence) return;
      notificationSequence = confirmedSequence;
      confirmedEpoch = ticket;
      retireConfirmation();
      arm();
    });
    if (powerConfirmation === confirmation) confirmation.release = release;
    else release();
  }
  function arm() {
    if (disposed || !ready || inFlight || finished || attempts >= 2 || timer !== null || powerConfirmation || notificationSequence <= waitingAfter) return;
    if (confirmationRequired && confirmedEpoch !== epoch) {
      requestConfirmation();
      return;
    }
    const ticket = epoch, next = generation, serial = suspendSerial;
    const ownsScope = () => !disposed && generation === next && suspendSerial === serial;
    timer = clock.setTimeout(() => {
      if (!ownsScope() || !ready || ticket !== epoch) return;
      timer = null;
      inFlight = true;
      ++attempts;
      const sequence = notificationSequence;
      void recheck(next, serial, sequence).then(value => {
        if (!ownsScope()) return;
        inFlight = false;
        const reply = value as { generation?: number; suspendSerial?: number; notificationSequence?: number;
          ok?: boolean; reason?: string; submitted?: boolean } | null;
        const prerequisiteUnavailable = reply?.reason === 'startup-state-unavailable' || reply?.reason === 'process-state-unavailable';
        const needsReadyConfirmation = reply?.reason === 'power-deferred-before-launch' ||
          reply?.reason === 'publication-advanced-before-launch' || (prerequisiteUnavailable && ticket !== epoch);
        finished = !(reply?.generation === next && reply.suspendSerial === serial && reply.notificationSequence === sequence &&
          reply.ok === false && reply.submitted === false &&
          (needsReadyConfirmation || prerequisiteUnavailable || reply.reason === 'notification-advanced-before-launch'));
        if (!finished && reply?.reason === 'notification-advanced-before-launch') {
          waitingAfter = sequence;
          if (attempts < 2 && notificationSequence <= waitingAfter) requestCurrentPower();
        } else if (!finished && attempts < 2 && needsReadyConfirmation) {
          // Native could not confirm the gate. Cached or repeated Ready cannot
          // substitute for a shared read started after this explicit denial.
          confirmationRequired = true;
          requestConfirmation();
        }
        arm();
      }, () => {
        if (!ownsScope()) return;
        inFlight = false;
        finished = true;
      });
    }, 5000);
  }
  return {
    schedule(next: number, serial: number | undefined, sequence: number | undefined): void {
      if (disposed || !Number.isSafeInteger(next) || next <= 0 || next < generation ||
          serial === undefined || !Number.isSafeInteger(serial) || serial < suspendSerial || !validSequence(sequence)) return;
      if (next !== generation || serial !== suspendSerial) startCycle(next, serial);
      else if (sequence < notificationSequence) return;
      notificationSequence = sequence;
      ready = true;
      arm();
    },
    observe(next: number, serial: number | undefined, sequence: number | undefined): void {
      // A sequence-only publication may advance a retained check; it cannot create one.
      if (disposed || next !== generation || serial !== suspendSerial || !validSequence(sequence) || sequence <= notificationSequence) return;
      notificationSequence = sequence;
      arm();
    },
    cancel(next?: number, serial?: number, sequence?: number): void {
      if (disposed) return;
      const knownGeneration = next !== undefined && Number.isSafeInteger(next) && next > 0;
      const knownSerial = validSequence(serial);
      if ((knownGeneration && next < generation) || (knownSerial && serial < suspendSerial)) return;
      if (!knownGeneration || !knownSerial) {
        closeGate();
        return;
      }
      if (next !== generation || serial !== suspendSerial) startCycle(next, serial);
      else {
        if (validSequence(sequence) && sequence < notificationSequence) return;
        closeGate();
      }
      if (validSequence(sequence)) notificationSequence = sequence;
    },
    dispose(): void { disposed = true; closeGate(); },
  };
}
