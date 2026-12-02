import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, test } from 'node:test';
import { pool, server, setup } from '../api/server.mjs';
import { initialize, observations, resolve, stage, sync } from '../storage.mjs';

const payload = { title: 'Boardwalk rail loose', details: 'Second span', surface: 'Boardwalk', severity: 'Needs attention', photo: null };
let http, url;
before(async () => {
  await setup();
  http = server();
  await new Promise(r => http.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${http.address().port}`;
});
after(async () => {
  if (http) await new Promise(r => http.close(r));
  await pool.end();
});

function local(filename = ':memory:') {
  const sqlite = new DatabaseSync(filename);
  return {
    execAsync: async statement => sqlite.exec(statement),
    runAsync: async (statement, ...bindings) => sqlite.prepare(statement).run(...bindings),
    getAllAsync: async (statement, ...bindings) => sqlite.prepare(statement).all(...bindings),
    close: () => sqlite.close(),
  };
}

test('closed and reopened SQLite recovers an offline edit and photo after a lost acknowledgement', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'trailrelay-'));
  const filename = path.join(tmp, 'device.db');
  let device = local(filename);
  const id = randomUUID(), operation = randomUUID();
  const photo = (await readFile(new URL('fixtures/observation.jpg', import.meta.url))).toString('base64');
  try {
    await initialize(device);
    await stage(device, id, operation, { ...payload, photo });
    device.close();
    device = local(filename);
    await assert.rejects(sync(device, url, async (input, options) => {
      const response = await fetch(input, options);
      assert.equal(response.status, 200);
      throw new Error('Connection lost after commit');
    }), /after commit/);
    assert.equal((await observations(device)).find(row => row.id === id).state, 'pending');
    const result = await sync(device, url);
    assert.equal(result.sent, 1);
    const row = (await observations(device)).find(row => row.id === id);
    assert.equal(row.version, 1);
    assert.equal(row.payload.photo, photo);
    assert.equal((await pool.query('SELECT count(*)::int AS count FROM receipt WHERE operation=$1', [operation])).rows[0].count, 1);
  } finally {
    device.close();
    await rm(tmp, { recursive: true, force: true });
  }
});

test('parallel edits produce one version and one deliberate resolution', async () => {
  const first = local(), second = local();
  const id = randomUUID();
  try {
    await Promise.all([initialize(first), initialize(second)]);
    await stage(first, id, randomUUID(), payload);
    await sync(first, url);
    await sync(second, url);
    await stage(first, id, randomUUID(), { ...payload, title: 'First team edit' });
    await stage(second, id, randomUUID(), { ...payload, title: 'Second team edit' });
    const results = await Promise.all([sync(first, url), sync(second, url)]);
    assert.equal(results.reduce((sum, item) => sum + item.conflicts, 0), 1);
    const losing = results[0].conflicts ? first : second;
    const conflict = (await observations(losing)).find(row => row.id === id);
    assert.equal(conflict.remote.version, 2);
    assert.notEqual(conflict.payload.title, conflict.remote.payload.title);
    await resolve(losing, id, randomUUID(), true);
    await sync(losing, url);
    const written = (await observations(losing)).find(row => row.id === id);
    assert.equal(written.version, 3);
    assert.equal(written.payload.title, conflict.payload.title);
  } finally { first.close(); second.close(); }
});

test('operation id binds contents and photo validation is enforced', async () => {
  const id = randomUUID(), operation = randomUUID();
  const put = data => fetch(`${url}/observations/${id}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  assert.equal((await put({ operation, version: 0, payload: { ...payload, photo: '/9j/4A==' } })).status, 400);
  assert.equal((await put({ operation, version: 0, payload })).status, 200);
  const repeat = await put({ operation, version: 0, payload });
  assert.equal((await repeat.json()).replayed, true);
  assert.equal((await put({ operation, version: 0, payload: { ...payload, title: 'Altered request' } })).status, 409);
});
