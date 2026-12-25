import { localizedTemplate, textSizes } from './src/locale/compiler';
import { defineConfig, normalizePath, type Plugin } from 'vite';
import { readFileSync } from 'node:fs';
import vue from '@vitejs/plugin-vue';
import { RADIAL_USER_AVAILABLE } from './src/radial/availability';
import { fileURLToPath, URL } from 'node:url';

const configuredOutDir = process.env.YEMAN_BUILD_WEB_DIR?.trim();
const configuredPublicDir = process.env.YEMAN_BUILD_PUBLIC_DIR?.trim();

// Load each locale from its own dictionary. A lazy object literal avoids both a
// permanent raw JSON copy and an asynchronous first frame after switching.
const englishModule = normalizePath(fileURLToPath(new URL('./src/locale/english.ts', import.meta.url)));
const englishFile = fileURLToPath(new URL('./src/locale/en.json', import.meta.url));
const japaneseModule = normalizePath(fileURLToPath(new URL('./src/locale/japanese.ts',import.meta.url)));
const japaneseFile = fileURLToPath(new URL('./src/locale/ja.json',import.meta.url));
const lazyEnglish: Plugin = {
  name: 'ymcc-lazy-english',
  buildStart() {
    this.emitFile({type:'asset',fileName:'assets/YMCC-Mincho-OFL.txt',source:readFileSync(new URL('./src/assets/mincho/LICENSE.txt',import.meta.url))});
  },
  apply: 'build',
  enforce: 'pre',
  load(id) {
    if (id !== englishModule && id !== japaneseModule) return;
    const file = id === japaneseModule ? japaneseFile : englishFile;
    this.addWatchFile(file);
    const labels = JSON.parse(readFileSync(file, 'utf8'));
    if (!labels || typeof labels !== 'object' || Array.isArray(labels) ||
        Object.entries(labels).some(([key, value]) => key === '__proto__' || typeof value !== 'string'))
      throw new Error('Expected a UI label dictionary');
    return 'let table; export function '+(id === japaneseModule ? 'japaneseLabels' : 'englishLabels')+'() { return table ??= ' + JSON.stringify(labels) + '; }';
  },
};

// base './' => relative asset paths so the built dist works both from
// a file:// dev server and from the shell's virtual host (https://app.localhost).
export default defineConfig({
  base: './',
  publicDir: configuredPublicDir || 'public',
  plugins: [lazyEnglish,{name:'ymcc-labels',enforce:'pre',transform:localizedTemplate},vue()],
  css: {postcss:{plugins:[textSizes]}},
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  build: {
    outDir: configuredOutDir || 'dist',
    emptyOutDir: true,
    target: 'es2020',
    assetsDir: 'assets',
    rollupOptions: { input: { ...(RADIAL_USER_AVAILABLE ? { radial: fileURLToPath(new URL('./radial-output.html', import.meta.url)) } : {}), main: fileURLToPath(new URL('./index.html', import.meta.url)), hud: fileURLToPath(new URL('./hud-output.html', import.meta.url)), notice: fileURLToPath(new URL('./notice-output.html', import.meta.url)) } },
  },
  server: {
    port: 5173,
    strictPort: false,
  },
});
