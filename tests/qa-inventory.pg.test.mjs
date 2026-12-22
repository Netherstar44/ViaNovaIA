// Prueba independiente, sin red. Se usó PGlite 0.3.14 instalado fuera del proyecto.
// PGLITE_PATH=/ruta/node_modules/@electric-sql/pglite node --test tests/qa-inventory.pg.test.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { neon, neonConfig } from '@neondatabase/serverless';
import { inventoryQa, parseInventory } from '../scripts/inventory-qa-data.mjs';

test('el inventario ejecuta una consulta de lectura por manifiesto y separa las dependencias', async t => {
  const require = createRequire(import.meta.url);
  const { PGlite } = require(process.env.PGLITE_PATH ? resolve(process.env.PGLITE_PATH) : '@electric-sql/pglite');
  const db = await PGlite.create();
  t.after(() => db.close());
  await db.exec(`
    CREATE TABLE users (id varchar PRIMARY KEY, username text UNIQUE);
    CREATE TABLE services (id varchar PRIMARY KEY, provider_username text, image_url text);
    CREATE TABLE availability_slots (id varchar PRIMARY KEY, service_id varchar REFERENCES services);
    CREATE TABLE bookings (slot_id varchar REFERENCES availability_slots);
    CREATE TABLE comments (location_id text);
    CREATE TABLE trips (id varchar PRIMARY KEY, user_id varchar REFERENCES users, status text);
    CREATE TABLE trip_stops (trip_id varchar REFERENCES trips, item_type text, item_id varchar);
    CREATE TABLE payment_intents (user_id varchar REFERENCES users, trip_id varchar REFERENCES trips);
    CREATE TABLE conversations (id varchar PRIMARY KEY, user_id varchar REFERENCES users);
    CREATE TABLE messages (conversation_id varchar REFERENCES conversations);
    CREATE TABLE user_roles (user_id varchar REFERENCES users);
    CREATE TABLE notifications (provider_username text, traveler_username text);
    INSERT INTO users VALUES ('u1', 'fixture'), ('u10', 'other');
    INSERT INTO services VALUES ('s1', 'fixture', ' '), ('s10', 'fixture', NULL), ('s2', 'other', 'photo');
    INSERT INTO availability_slots VALUES ('a', 's1'), ('b', 's10'), ('c', 's1');
    INSERT INTO bookings VALUES ('a'), ('a'), ('b');
    INSERT INTO comments VALUES ('s1'), ('s10');
    INSERT INTO trips VALUES ('t1', 'u1', 'draft'), ('t2', 'u1', 'planned'), ('t3', 'u10', 'draft');
    INSERT INTO trip_stops VALUES ('t1', 'product', 's1'), ('t2', 'service', 's10'), ('t3', 'service', 's1');
    INSERT INTO payment_intents VALUES ('u1', 't1'), ('u1', NULL), ('u10', 't2'), ('u10', 't3');
    INSERT INTO conversations VALUES ('c1', 'u1'), ('c2', 'u10');
    INSERT INTO messages VALUES ('c1'), ('c1'), ('c2');
    INSERT INTO user_roles VALUES ('u1'), ('u1'), ('u10');
    INSERT INTO notifications VALUES ('fixture', NULL), ('other', 'fixture'), ('other', NULL);
  `);

  // Conserva la parametrización real de Neon. Solo se sustituye el transporte HTTP.
  const previousFetch = neonConfig.fetchFunction;
  t.after(() => { neonConfig.fetchFunction = previousFetch; });
  let calls = 0;
  neonConfig.fetchFunction = async (_url, { headers, body }) => {
    calls++;
    const request = new Headers(headers);
    assert.equal(request.get('Neon-Batch-Isolation-Level'), 'RepeatableRead');
    assert.equal(request.get('Neon-Batch-Read-Only'), 'true');
    const { queries } = JSON.parse(body);
    assert.equal(queries.length, 1);
    const [{ query, params }] = queries;
    const result = await db.transaction(async tx => {
      await tx.exec('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
      return tx.query(query, params, { rowMode: 'array' });
    });
    return Response.json({ results: [{ fields: result.fields, rows: result.rows.map(row => row.map(String)) }] });
  };
  const sql = neon('postgresql://fixture@fixture.invalid/inventory');
  const inventory = ids => inventoryQa(sql, parseInventory(JSON.stringify(ids)));
  const selected = { userIds: ['u1', 'u1', 'missing'], serviceIds: ['s1', 'missing'] };
  const report = await inventory(selected);
  assert.deepEqual(report, {
    mode: 'dry-run',
    requested: { users: 2, services: 2 },
    counts: {
      users_found: 1, services_found: 1, associated_services: 2, services_without_image_url: 1,
      service_slots: 2, service_bookings: 2, location_comments: 1, service_trip_stops: 1,
      trips: 2, draft_trips: 1, trip_stops: 2, payment_intents: 3, user_roles: 2,
      conversations: 1, conversation_messages: 2, notifications: 2,
    },
  });
  assert.deepEqual(await inventory(selected), report);
  const byUser = await inventory({ userIds: ['u1'] });
  assert.equal(byUser.counts.associated_services, 2);
  assert.equal(byUser.counts.service_slots, 0);
  const byService = await inventory({ serviceIds: ['s1', 's2', 's10'] });
  assert.equal(byService.counts.services_without_image_url, 2);
  assert.equal(byService.counts.service_bookings, 3);
  assert.equal(byService.counts.trips, 0);
  assert.equal(byService.counts.service_trip_stops, 2);
  assert.equal(calls, 4);
});
