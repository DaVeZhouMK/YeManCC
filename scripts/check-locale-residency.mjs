// Offline only. Exercise the actual production dictionary loader and the
// unbundled fallback through the same formatter, without a running WebView.
import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { build } from 'esbuild'
import { loadConfigFromFile, normalizePath } from 'vite'

const { config } = await loadConfigFromFile({ command: 'build', mode: 'production' })
const loader = config.plugins.find(p => p.name === 'ymcc-lazy-english')
assert.equal(loader.apply, 'build')
const input = normalizePath(resolve('src/locale/english.ts'))
const file = resolve('src/locale/en.json')
const dictionary = JSON.parse(readFileSync(file, 'utf8'))
const read = new Set()
const context = { addWatchFile: path => read.add(path) }
assert.equal(loader.load.call(context, input + '.unrelated'), undefined)
const generated = loader.load.call(context, input)
assert.deepEqual([...read], [file])

async function consumer(production) {
  const result = await build({
    stdin: { contents: "export * from './src/locale/render'; export * from './src/locale/english'", resolveDir: process.cwd() },
    bundle: true, write: false, platform: 'node', format: 'cjs',
    plugins: production ? [{ name: 'observe-table', setup(b) {
      b.onLoad({filter: /english\.ts$/}, ({path}) => {
        assert.equal(normalizePath(path), input)
        // Observe the binding only; do not call the loader to inspect it.
        return { contents: generated + '\nexport const peek = () => table' }
      })
    }}] : []
  })
  const mod = { exports: {} }
  new Function('module', 'exports', 'require', result.outputFiles[0].text)(
    mod, mod.exports, () => { throw Error('unexpected runtime dependency') })
  return mod.exports
}

const ordinary = await consumer(false)
const compiled = await consumer(true)
const inputs = [null, undefined, 42, false, '', 'CPU', '最大 18 W', '当前：50%（已接受）',
  '16 个逻辑处理器', 'C:\\中文\\文件.exe', ...Object.keys(dictionary).flatMap(k => [k, ' '+k+' '])]
let firstTable
for (const lang of ['zh-CN', 'en', 'zh-CN', 'en']) {
  ordinary.prefs.lang = compiled.prefs.lang = lang
  for (const value of inputs) {
    assert.equal(compiled.uiText(value), ordinary.uiText(value))
    if (lang === 'zh-CN') assert.equal(compiled.uiText(value), value)
  }
  if (lang === 'zh-CN' && !firstTable) assert.equal(compiled.peek(), undefined)
  if (lang === 'en') {
    firstTable ??= compiled.peek()
    assert.equal(compiled.peek(), firstTable)
    assert.deepEqual(compiled.peek(), dictionary)
    assert.equal(compiled.englishLabels(), compiled.peek())
  }
}
console.log('PASS synchronous English labels, cold Chinese, repeated switches:', inputs.length)
