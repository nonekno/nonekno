import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createBackend } from '../server/src/backends/index.ts';

test('local: deleting the last file removes its now-empty folders, never the vault folder', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'nk-prune-'));
  const vault = path.join(root, 'vault');
  const b = await createBackend({ type: 'local', path: vault });
  await b.put('d/ab/one', Readable.from([Buffer.from('1')]));
  await b.put('d/ab/two', Readable.from([Buffer.from('2')]));
  await b.put('d/cd/three', Readable.from([Buffer.from('3')]));
  await b.delete('d/ab/one');
  assert.ok((await fs.readdir(path.join(vault, 'd'))).includes('ab'), 'folder with a file left stays');
  await b.delete('d/ab/two');
  assert.deepEqual(await fs.readdir(path.join(vault, 'd')), ['cd']);
  await b.delete('d/cd/three');
  assert.deepEqual(await fs.readdir(vault), [], 'd/ removed too, vault folder kept');
  await b.put('d/ab/again', Readable.from([Buffer.from('x')])); // recreated on demand
  assert.equal((await b.stat('d/ab/again'))?.size, 1);
  await b.close?.();
  await fs.rm(root, { recursive: true, force: true });
});
