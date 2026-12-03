'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const tail = 'steam-controller.log';
function readControllerTailFallback(directory) {
  if (!fs.existsSync(path.join(directory, 'log-export-snapshot.json'))) return null;
  const result = spawnSync('python', ['-B', path.join(__dirname, 'steam_tail_alias_reader.py'),
    '--directory', '--optional', '--', path.resolve(directory), tail], { maxBuffer: 3 * 1024 * 1024, windowsHide: true });
  if (result.error) throw result.error;
  if (result.status === 3) return null;
  if (result.status !== 0) throw Error(result.stderr.toString('utf8').trim() || 'Steam controller tail reader failed');
  return result.stdout;
}

function readRequiredControllerTail(directory) {
  const file = path.join(directory, tail);
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8');
  const bytes = readControllerTailFallback(directory);
  if (bytes === null) throw Error(`Missing Steam controller tail: ${file}`);
  return bytes.toString('utf8');
}

module.exports = { readControllerTailFallback, readRequiredControllerTail };
