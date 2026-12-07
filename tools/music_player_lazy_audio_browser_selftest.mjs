import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(resolve(root, 'package.json'));
const { build } = require('esbuild');
const runtime = process.env.YMCC_UI_BROWSER_MODULE_DIR || 'C:/Users/DaVe/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules';
const { chromium } = createRequire(resolve(runtime, '_music-audio.cjs'))('playwright');
const input = 'src/bridge/music.ts';
const before = execFileSync('git', ['show', `${process.argv[2] || 'HEAD'}:${input}`], { cwd: root, encoding: 'utf8' });
const after = readFileSync(resolve(root, input), 'utf8');
const origin = 'http://127.0.0.1:39001';

const wav = Buffer.alloc(44 + 8000 * 2 * 8);
wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32);
wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40);

async function bundle(source) {
  const result = await build({ stdin: { contents: source + '\nwindow.fixture = { initMusic, togglePlay, setVolume, toggleMute, stop, playing, currentName, volume };',
    resolveDir: resolve(root, 'src/bridge'), sourcefile: input, loader: 'ts' }, bundle: true, write: false, format: 'iife', plugins: [{
    name: 'mock-native-io', setup(b) {
      b.onResolve({ filter: /^\.\/api$/ }, () => ({ path: 'api', namespace: 'fixture' }));
      b.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: `
        export const dialog = {};
        export const fs = { readDir: async () => [{ name:'silence.wav', isFile:true }] };
        export const music = { get: async () => ({ enabled:true, folder:'fixture-only', baseUrl:'${origin}/', volume:0.35, mode:'sequential' }) };` }));
    },
  }] });
  return result.outputFiles[0].text;
}

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const rows = [];
try {
  for (const [arm, source] of [['before', before], ['after', after]]) {
    const context = await browser.newContext();
    try {
      const js = await bundle(source);
      let mediaRequests = 0;
      await context.route('**/*', async route => {
        const url = route.request().url();
        if (url === origin + '/') return route.fulfill({ contentType:'text/html', body:'<button>Play</button><script src="/app.js"></script>' });
        if (url === origin + '/app.js') return route.fulfill({ contentType:'application/javascript', body:js });
        if (url === origin + '/silence.wav') {
          mediaRequests++;
          return route.fulfill({ contentType:'audio/wav', body:wav });
        }
        return route.abort();
      });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', err => errors.push(err.message));
      await page.addInitScript(() => {
        const Audio = window.Audio;
        window.elements = [];
        window.Audio = function (...args) {
          const element = new Audio(...args);
          window.elements.push(element);
          return element;
        };
      });
      await page.goto(origin + '/');
      const idle = await page.evaluate(async () => {
        const imported = window.elements.length;
        await window.fixture.initMusic();
        const restoredVolume = window.fixture.volume.value;
        window.fixture.setVolume(0.42);
        window.fixture.toggleMute();
        document.querySelector('button').onclick = () => window.fixture.togglePlay();
        return { imported, initialized:window.elements.length, restoredVolume, song:window.fixture.currentName.value };
      });
      assert.equal(mediaRequests, 0);
      assert.deepEqual(idle, { imported:arm === 'before' ? 1 : 0, initialized:arm === 'before' ? 1 : 0, restoredVolume:0.35, song:'silence.wav' });
      const play = page.getByRole('button');
      await play.click();
      await page.waitForFunction(() => window.fixture.playing.value && window.elements[0]?.currentTime > 0);
      const playback = await page.evaluate(() => ({ count:window.elements.length, volume:window.elements[0].volume, muted:window.elements[0].muted }));
      assert.deepEqual(playback, { count:1, volume:0.42, muted:true });
      await play.click();
      await page.waitForFunction(() => !window.fixture.playing.value && window.elements[0].paused);
      await play.click();
      await page.waitForFunction(() => window.fixture.playing.value && !window.elements[0].paused);
      assert.equal(await page.evaluate(() => window.elements.length), 1);
      await page.evaluate(() => window.fixture.stop());
      assert(mediaRequests >= 1);
      assert.deepEqual(errors, []);
      rows.push({ arm, idle, playback, mediaRequests });
    } finally { await context.close(); }
  }
  console.log(JSON.stringify({ edge:browser.version(), rows }, null, 2));
} finally { await browser.close(); }
