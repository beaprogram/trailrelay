import { cleanObservation } from './protocol.mjs';

export async function initialize(db) {
  await db.execAsync(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS observation (
      id TEXT PRIMARY KEY,
      payload TEXT NOT NULL,
      version INTEGER NOT NULL CHECK (version >= 0),
      state TEXT NOT NULL CHECK (state IN ('pending', 'sent', 'conflict')),
      operation TEXT,
      remote TEXT,
      CHECK ((state = 'sent' AND operation IS NULL) OR (state != 'sent' AND operation IS NOT NULL)),
      CHECK ((state = 'conflict') = (remote IS NOT NULL))
    );
  `);
}

function decode(row) {
  return { ...row, payload: JSON.parse(row.payload), remote: row.remote && JSON.parse(row.remote) };
}

export async function observations(db) {
  return (await db.getAllAsync('SELECT * FROM observation ORDER BY rowid DESC')).map(decode);
}

export async function stage(db, id, operation, observation) {
  const payload = JSON.stringify(cleanObservation(observation));
  const result = await db.runAsync(`
    INSERT INTO observation(id, payload, version, state, operation)
    VALUES (?, ?, 0, 'pending', ?)
    ON CONFLICT(id) DO UPDATE SET payload=excluded.payload, state='pending', operation=excluded.operation
    WHERE observation.state != 'conflict'
  `, id, payload, operation);
  if (!result.changes) throw new Error('Resolve the server conflict before editing.');
}

export async function resolve(db, id, operation, keepMine) {
  await db.runAsync(`
    UPDATE observation
    SET payload=CASE WHEN ? THEN payload ELSE json_extract(remote, '$.payload') END,
        version=json_extract(remote, '$.version'),
        state=CASE WHEN ? THEN 'pending' ELSE 'sent' END,
        operation=CASE WHEN ? THEN ? ELSE NULL END,
        remote=NULL
    WHERE id=? AND state='conflict'
  `, +keepMine, +keepMine, +keepMine, operation, id);
}

export async function sync(db, url, request = fetch) {
  const pending = (await db.getAllAsync("SELECT * FROM observation WHERE state='pending'")).map(decode);
  let sent = 0;
  let conflicts = 0;
  for (const item of pending) {
    const response = await request(`${url}/observations/${item.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ operation: item.operation, version: item.version, payload: item.payload }),
    });
    if (response.status === 409) {
      const { current } = await response.json();
      if (!current) throw new Error('The server rejected this operation key.');
      const result = await db.runAsync(
        "UPDATE observation SET state='conflict', remote=? WHERE id=? AND operation=? AND state='pending'",
        JSON.stringify(current), item.id, item.operation,
      );
      conflicts += result.changes;
      continue;
    }
    if (!response.ok) throw new Error(`Sync failed (HTTP ${response.status}).`);
    const { version } = await response.json();
    const result = await db.runAsync(`
      UPDATE observation SET version=?, state='sent', operation=NULL
      WHERE id=? AND operation=? AND state='pending'
    `, version, item.id, item.operation);
    sent += result.changes;
  }
  const response = await request(`${url}/observations`);
  if (!response.ok) throw new Error(`Refresh failed (HTTP ${response.status}).`);
  for (const remote of await response.json()) {
    await db.runAsync(`
      INSERT INTO observation(id, payload, version, state) VALUES (?, ?, ?, 'sent')
      ON CONFLICT(id) DO UPDATE SET payload=excluded.payload, version=excluded.version
      WHERE observation.state='sent' AND excluded.version > observation.version
    `, remote.id, JSON.stringify(remote.payload), remote.version);
  }
  return { sent, conflicts };
}
