import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const workspace = 'G:\\YeManCC-Work';
const mainline = path.join(workspace, 'Mainline', 'YeManCC-source', 'YeManCC');
const tempRoot = path.join(workspace, 'Temp');
const admitted = [tempRoot, path.join(workspace, 'Build'), path.join(workspace, 'Testing', 'YMCC', 'Evidence')];

function isChild(parent, candidate) {
    const relative = path.relative(parent, candidate);
    return relative !== '' && !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`);
}

function checkEntry(entry, directory) {
    const info = fs.lstatSync(entry);
    if (info.isSymbolicLink() || (directory ? !info.isDirectory() : !info.isFile() || info.nlink !== 1) ||
        path.relative(entry, fs.realpathSync.native(entry)) !== '') {
        throw new Error(`HWiNFO fixture refuses redirected or unexpected output: ${entry}`);
    }
}

function checkDirectory(dir) {
    const parent = path.dirname(dir);
    if (parent !== dir) checkDirectory(parent);
    checkEntry(dir, true);
}

function checkContents(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const filename = path.join(dir, entry.name);
        checkEntry(filename, entry.isDirectory());
        if (entry.isDirectory()) checkContents(filename);
    }
}

export function resolveHwinfoInput(source) {
    const baseline = path.resolve(source);
    if (!isChild(workspace, baseline)) throw new Error('Historical HWiNFO input must be inside the workspace');
    if (!fs.existsSync(baseline)) throw new Error(`Historical HWiNFO input is missing: ${baseline}`);
    checkDirectory(path.dirname(baseline));
    checkEntry(baseline, false);
    return baseline;
}

export function resolveHwinfoBaseline(source, expectedSha256) {
    const baseline = resolveHwinfoInput(source);
    const actualSha256 = crypto.createHash('sha256').update(fs.readFileSync(baseline)).digest('hex');
    if (actualSha256 !== expectedSha256) {
        throw new Error(`Historical HWiNFO SHA-256 mismatch: ${baseline} (expected ${expectedSha256}, got ${actualSha256})`);
    }
    return baseline;
}

export function withHwinfoFixtureOutput(explicit, prefix, run) {
    if (path.relative(mainline, process.cwd()) !== '') throw new Error('Run the HWiNFO fixture from the sole workspace mainline');
    checkDirectory(mainline);
    let output;
    if (explicit) {
        output = path.resolve(explicit);
        // Generated PowerShell uses these output paths in single-quoted literals.
        if (!admitted.some(base => isChild(base, output)) || /['<>|?*\x00-\x1f]/.test(output) ||
            output.slice(3).split(path.sep).some(segment => /[ .]$|:|^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i.test(segment))) {
            throw new Error('HWiNFO fixture output must be a plain path under workspace Temp, Build or Evidence');
        }
        if (!fs.existsSync(output)) {
            checkDirectory(path.dirname(output));
            fs.mkdirSync(output);
        }
        checkDirectory(output);
        checkContents(output);
    } else {
        checkDirectory(tempRoot);
        output = fs.mkdtempSync(path.join(tempRoot, `hwinfo-${prefix}-`));
    }
    const created = fs.statSync(output);
    const childEnv = { ...process.env, TEMP: output, TMP: output, TMPDIR: output };
    const cleanup = () => {
        if (!explicit) {
            checkDirectory(output);
            const current = fs.statSync(output);
            if (path.relative(tempRoot, path.dirname(output)) !== '' || current.ino !== created.ino || current.birthtimeMs !== created.birthtimeMs) {
                throw new Error(`HWiNFO fixture refuses to remove replaced scratch: ${output}`);
            }
            checkContents(output);
            fs.rmSync(output, { recursive: true });
            if (fs.existsSync(output)) throw new Error(`HWiNFO fixture scratch remains: ${output}`);
            console.log(`YMCC_FIXTURE_CLEANUP_OK: ${output}`);
        }
    };
    let result;
    try {
        result = run(output.split(path.sep).join('/'), childEnv);
    } catch (error) {
        cleanup();
        throw error;
    }
    if (result && typeof result.then === 'function') return Promise.resolve(result).finally(cleanup);
    cleanup();
    return result;
}
