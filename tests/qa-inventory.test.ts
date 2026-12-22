import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { inventoryQa, parseInventory } from '../scripts/inventory-qa-data.mjs';

test('QA inventory requires exact ID lists and deduplicates entries', () => {
  assert.deepEqual(parseInventory('{"userIds":["qa-1","qa-1"],"serviceIds":["service_2"]}'), {
    userIds: ['qa-1'], serviceIds: ['service_2'],
  });
  assert.throws(() => parseInventory('{"userIds":null,"serviceIds":["s1"]}'));
  for (const input of ['{}', '[]', 'null', '{"userIds":["qa%"]}', '{"userIds":["a@b.example"]}', '{"serviceIds":[1]}', '{"prefix":"qa"}']) {
    assert.throws(() => parseInventory(input));
  }
});

test('QA inventory selects only by parameterized IDs in a read-only snapshot', async () => {
  const fixture = { users_found: 1, services_found: 0, trips: 0 };
  const sql = {
    transaction(fn, options) {
      assert.deepEqual(options, { isolationLevel: 'RepeatableRead', readOnly: true });
      const tagged = (strings, ...args) => ({ strings: strings.join('?'), args });
      const [query] = fn(tagged);
      assert.deepEqual(query.args, [['qa-1'], ['service_2']]);
      assert.match(query.strings, /WHERE id = ANY\(\?::varchar\[\]\)/);
      assert.match(query.strings, /FROM services WHERE id = ANY\(\?::varchar\[\]\)/);
      assert.match(query.strings, /FROM bookings WHERE slot_id IN \(SELECT id FROM target_slots\)/);
      assert.match(query.strings, /FROM trip_stops WHERE item_type = 'service'/);
      assert.doesNotMatch(query.strings, /\b(DELETE|UPDATE|INSERT|DROP)\b/);
      return [[fixture]];
    },
  };
  assert.deepEqual(await inventoryQa(sql, { userIds: ['qa-1'], serviceIds: ['service_2'] }), {
    mode: 'dry-run', requested: { users: 1, services: 1 }, counts: fixture,
  });
});

test('QA inventory CLI has no apply mode', () => {
  const result = spawnSync(process.execPath, ['scripts/inventory-qa-data.mjs', '--apply', 'not-read.json'], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Inventario no ejecutado/);
});
