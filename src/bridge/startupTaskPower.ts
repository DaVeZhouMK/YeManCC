import { bindScheduledTaskPower, withFirstTaskPower, type TaskPower } from './yeman';

/** Keep automatic startup eligible across Ready changes until its first write starts. */
export async function withStartupTaskPower(signal: AbortSignal | undefined,
    run: (power: TaskPower, beforeWrite: () => void) => Promise<void>): Promise<void> {
    const lifetime = signal ?? new AbortController().signal;
    while (!lifetime.aborted) {
        let retry = false;
        await withFirstTaskPower(lifetime, async submitted => {
            const bound = bindScheduledTaskPower(submitted);
            let startedWrite = false;
            let retirement: { error: unknown } | undefined;
            const check = () => {
                try { bound.check(); }
                catch (error) { retirement = { error }; throw error; }
            };
            const power = {
                ...bound, check,
                async confirm() {
                    try { await bound.confirm(); }
                    catch (error) { check(); throw error; }
                },
            };
            try { await run(power, () => { startedWrite = true; }); }
            catch (error) {
                if (startedWrite || !retirement || retirement.error !== error) throw error;
                retry = true;
            }
        }, true);
        if (!retry) return;
    }
}
