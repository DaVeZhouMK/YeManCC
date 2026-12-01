import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';

export async function startEdge(executable, root, backendPort) {
  const reserve = createServer();
  reserve.listen(0, '127.0.0.1');
  await once(reserve, 'listening');
  const { port } = reserve.address();
  await new Promise(resolve => reserve.close(resolve));
  const origin = `https://127.0.0.1:${port}`;
  const path = file => JSON.stringify(join(root, file).replaceAll('\\', '/'));
  const file = join(root, 'Caddyfile');
  const template = await readFile(new URL('./Caddyfile.example', import.meta.url), 'utf8');
  assert.ok(template.startsWith('reports.example.org {') && template.includes('127.0.0.1:8788'));
  await writeFile(file, '{\n admin off\n persist_config off\n auto_https disable_redirects\n}\n' + template
    .replace('reports.example.org {', `${origin} {\n bind 127.0.0.1\n tls ${path('leaf.pem')} ${path('leaf.key')}\n log`)
    .replace('127.0.0.1:8788', `127.0.0.1:${backendPort}`), { flag: 'wx' });

  const child = spawn(executable, ['run', '--config', file, '--adapter', 'caddyfile'], {
    cwd: root, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'],
    env: { SystemRoot: process.env.SystemRoot, TEMP: root, TMP: root, XDG_CONFIG_HOME: root, XDG_DATA_HOME: root },
  });
  const closed = new Promise(resolve => child.once('close', resolve));
  let failed, log = '';
  child.on('error', error => { failed = error; });
  child.stderr.on('data', bytes => { log += bytes; });
  const stop = async () => {
    if (child.pid && child.exitCode === null && child.signalCode === null) child.kill();
    await closed;
  };
  try {
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline && !failed && child.exitCode === null && child.signalCode === null) {
      if (log.includes('serving initial configuration')) return { origin, stop, log: () => log };
      await setTimeout(25);
    }
    throw new Error(`Caddy did not start: ${failed ?? log}`);
  } catch (error) { await stop(); throw error; }
}
