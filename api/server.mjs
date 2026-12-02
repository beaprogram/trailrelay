import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import pg from 'pg';
import { cleanObservation, maxPhotoBytes, validId } from '../protocol.mjs';

export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL ?? 'postgres://trail:trail-local-demo@127.0.0.1:55443/trailrelay',
});

export async function setup() {
  await pool.query(await readFile(new URL('schema.sql', import.meta.url), 'utf8'));
}

async function body(request) {
  let size = 0;
  const parts = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 3 * 1024 * 1024) {
      const error = new Error('Observation exceeds the request size limit.');
      error.status = 413;
      throw error;
    }
    parts.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(parts));
  } catch {
    throw new Error('Expected a JSON object.');
  }
}

async function save(id, input) {
  const { operation, version } = input ?? {};
  if (!validId(operation) || !Number.isInteger(version) || version < 0 || version >= 2 ** 31 - 1) {
    throw new Error('A valid operation and version are required.');
  }
  const payload = cleanObservation(input.payload);
  if (payload.photo) {
    const photo = Buffer.from(payload.photo, 'base64');
    if (photo.length > maxPhotoBytes || photo.toString('base64') !== payload.photo ||
        photo.at(-2) !== 255 || photo.at(-1) !== 217) {
      throw new Error('The photo must contain complete JPEG bytes of at most 2 MiB.');
    }
  }
  const digest = createHash('sha256').update(JSON.stringify({ id, version, payload })).digest('hex');
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    await db.query('SELECT pg_advisory_xact_lock(1, hashtext($1))', [operation]);
    await db.query('SELECT pg_advisory_xact_lock(2, hashtext($1))', [id]);
    const { rows: [receipt] } = await db.query('SELECT * FROM receipt WHERE operation=$1', [operation]);
    if (receipt) {
      await db.query('COMMIT');
      return receipt.request_hash === digest ?
        [200, { id, version: receipt.version, replayed: true }] :
        [409, { error: 'This operation key has different contents.' }];
    }
    const { rows: [current] } = await db.query('SELECT * FROM observation WHERE id=$1', [id]);
    if ((current?.version ?? 0) !== version) {
      await db.query('COMMIT');
      return [409, { error: 'The shared observation changed.', current }];
    }
    const updatedVersion = version + 1;
    await db.query(`
      INSERT INTO observation(id, version, payload) VALUES ($1,$2,$3)
      ON CONFLICT(id) DO UPDATE SET version=excluded.version, payload=excluded.payload
    `, [id, updatedVersion, payload]);
    await db.query(`
      INSERT INTO receipt(operation, observation_id, request_hash, version) VALUES ($1,$2,$3,$4)
    `, [operation, id, digest, updatedVersion]);
    await db.query('COMMIT');
    return [200, { id, version: updatedVersion }];
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }
}

const localOrigins = /^https?:\/\/(?:127\.0\.0\.1|localhost):\d+$/;

export function server() {
  return createServer(async (request, response) => {
    const origin = request.headers.origin;
    if (origin && localOrigins.test(origin)) response.setHeader('Access-Control-Allow-Origin', origin);
    response.setHeader('Vary', 'Origin');
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    const send = (status, data) => {
      response.writeHead(status, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(data));
    };
    try {
      if (request.method === 'OPTIONS' && origin && localOrigins.test(origin)) {
        response.writeHead(204, {
          'Access-Control-Allow-Methods': 'GET, PUT, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type',
        });
        return response.end();
      }
      const path = new URL(request.url, 'http://localhost').pathname;
      if (request.method === 'GET' && path === '/health') {
        await pool.query('SELECT 1');
        return send(200, { status: 'ok' });
      }
      if (request.method === 'GET' && path === '/observations') {
        return send(200, (await pool.query('SELECT * FROM observation ORDER BY id')).rows);
      }
      const match = path.match(/^\/observations\/([^/]+)$/);
      if (request.method === 'PUT' && match && validId(match[1])) {
        if (!request.headers['content-type']?.startsWith('application/json')) {
          return send(415, { error: 'Use application/json.' });
        }
        if (Number(request.headers['content-length']) > 3 * 1024 * 1024) {
          return send(413, { error: 'Observation exceeds the request size limit.' });
        }
        return send(...await save(match[1].toLowerCase(), await body(request)));
      }
      return send(404, { error: 'Unknown route.' });
    } catch (error) {
      if (error.code) {
        console.error('Database request failed', error.code);
        return send(503, { error: 'Sync is temporarily unavailable.' });
      }
      return send(error.status ?? 400, { error: error.message });
    }
  });
}
