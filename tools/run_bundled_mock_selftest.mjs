import path from 'node:path';
import {lstatSync,realpathSync,statSync} from 'node:fs';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {buildSync} from 'esbuild';
import {bootFixtureChildEnvironment,displayOwnerDirectory} from './boot_modes_fixture/harness.mjs';

const root=path.resolve(import.meta.dirname,'..');
const entries=new Map([
    ['ccd-memory','ccd_memory_selftest'],
    ['rtss-overlay','rtss_overlay_selftest'],
    ['monitor-data','monitor_data_selftest'],
    ['schedule-tdp','performance_schedule_tdp_selftest'],
]);
const [, , selector, ...args]=process.argv;
const entry=entries.get(selector);
assert(entry,'Unknown bundled mock selftest: '+selector);
const workspace='G:/YeManCC-Work';
const relative=path.relative(workspace,root);
const localWorkspace=process.platform==='win32'&&!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep);
if(localWorkspace){
    const env=bootFixtureChildEnvironment(path.join(workspace,'Testing/YMCC/Temp'));
    for(const key of ['TEMP','TMP','TMPDIR','ESBUILD_TEMP_DIR'])process.env[key]=env[key];
}
for(const key of selector==='rtss-overlay'?['YMCC_RTSS_CONFIG_RESULT','YEMAN_RTSS_AWAIT_TEST_OUT']:[]){
    // A file destination must not exist. For directory output, the fixture reserves the report files with wx.
    if(process.env[key])process.env[key]=displayOwnerDirectory(process.env[key]);
}
if (selector === 'monitor-data') {
    const flag = '--native-payload-dir';
    const index = args.indexOf(flag);
    if (index !== -1) {
        assert(index === args.lastIndexOf(flag) && args[index + 1] && !args[index + 1].startsWith('--'),
            `${flag} requires one directory`);
        assert(!args.includes('--hwinfo-fps') && !args.includes('--power-receipts'),
            `${flag} is only used by the complete monitor-data fixture`);
    }
    if (!args.includes('--hwinfo-fps') && !args.includes('--power-receipts')) {
        const fixtures = [
            ['YMCC_R198_FROZEN_FIXTURE', 'frozen-top-payload.json', '../../Batches/R198/evidence/frozen-top-payload-198.json'],
            ['YMCC_R199_BAD_STATES_FIXTURE', 'bad-states-top-payloads.json', '../../Batches/R199/evidence/bad-states-top-payloads-199.json'],
        ];
        const directory = index === -1 ? null : localWorkspace
            ? displayOwnerDirectory(args[index + 1]) : path.resolve(args[index + 1]);
        const paths = fixtures.map(([key, name, defaultPath]) => {
            const file = directory ? path.join(directory, name) : path.resolve(process.env[key] ?? defaultPath);
            if (localWorkspace) displayOwnerDirectory(path.dirname(file));
            const info = localWorkspace ? lstatSync(file, { throwIfNoEntry: false })
                : statSync(file, { throwIfNoEntry: false });
            if (localWorkspace && info?.isFile()) {
                assert(path.relative(file, realpathSync.native(file)) === '',
                    `Redirected native monitor payload ${file}`);
            }
            assert(info?.isFile() && info.size > 0,
                `Missing or empty native monitor payload ${file}. Pass ${flag} with the generated pair, or set ${key}.`);
            return [key, file];
        });
        for (const [key, file] of paths) process.env[key] = file;
        if (directory) args.splice(index, 2);
    }
}
const filename=path.join(import.meta.dirname,entry+'.cjs');
const {outputFiles:[bundle]}=buildSync({
    entryPoints:['tools/'+entry+'.ts'],absWorkingDir:root,
    platform:'node',format:'cjs',bundle:true,write:false,alias:{'@':'./src'},
});
const fixture={exports:{}};
process.argv=[process.execPath,filename,...args];
new Function('require','module','exports','__filename','__dirname',bundle.text)(
    createRequire(filename),fixture,fixture.exports,filename,path.dirname(filename),
);
