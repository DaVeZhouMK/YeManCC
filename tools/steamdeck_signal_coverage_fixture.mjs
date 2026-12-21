import {spawnSync} from 'node:child_process';
import path from 'node:path';
import {withMotionOutput} from './fixtures/hc_reviewed_calibration/toolchain.mjs';

const [python, requested, baseline] = process.argv.slice(2);
const workspace = path.resolve(import.meta.dirname, '../../../..');
const script = path.join(import.meta.dirname, 'verify_steamdeck_pad_signal_coverage.py');
const worker = 'import runpy,sys;from pathlib import Path;sys.exit(runpy.run_path(sys.argv[1])["verify"](Path(sys.argv[2]),Path(sys.argv[3]) if sys.argv[3] else None,retain=sys.argv[4]=="retain"))';
await withMotionOutput(workspace, requested || undefined, out => {
    const env = {...process.env, DOTNET_CLI_HOME:out, MSBUILDDISABLENODEREUSE:'1',
        NUGET_PACKAGES:path.join(out,'packages'), NUGET_HTTP_CACHE_PATH:path.join(out,'http-cache'),
        NUGET_PLUGINS_CACHE_PATH:path.join(out,'plugins-cache')};
    const child = spawnSync(python, ['-I','-B','-c',worker,script,out,baseline,requested?'retain':'temporary'], {
        cwd:out, env, stdio:'inherit', windowsHide:true, timeout:240000,
    });
    if (child.error) throw child.error;
    process.exitCode = child.status ?? 1;
});
