// PGLITE_PATH debe apuntar al paquete @electric-sql/pglite (probado con 0.3.14).
// NODE_ENV=test node --import tsx --test tests/account-deletion.pg.test.mts
// ACCOUNT_BENCHMARK_SAMPLES=40 añade las mediciones sin latencia y con 20 ms por petición.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createRequire } from "node:module";
import { isAbsolute } from "node:path";
import { test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { neonConfig } from "@neondatabase/serverless";
import bcrypt from "bcryptjs";
import { getTableColumns } from "drizzle-orm";
import express from "express";
import { registerRoutes } from "../server/routes/index.js";
import { csrfProtection, signToken } from "../server/security.js";
import { users } from "../shared/schema.js";

const path = process.env.PGLITE_PATH;
assert.ok(path && isAbsolute(path), "Indica la ruta absoluta de @electric-sql/pglite en PGLITE_PATH");
const { PGlite } = createRequire(import.meta.url)(path);
const samples = Number(process.env.ACCOUNT_BENCHMARK_SAMPLES || 0);
assert.ok(Number.isInteger(samples) && samples >= 0 && samples <= 100);

const columns = Object.values(getTableColumns(users))
  .filter(column => !["id", "username", "password", "deleted_at", "password_changed_at"].includes(column.name))
  .map(column => column.name + " text").join(", ");
const accountSchema = `
CREATE TABLE users(id varchar PRIMARY KEY, username text UNIQUE NOT NULL, password text NOT NULL, deleted_at timestamp, password_changed_at timestamp, ${columns});
CREATE TABLE revoked_tokens(jti text PRIMARY KEY, expires_at timestamp);
CREATE TABLE rides(id int PRIMARY KEY, traveler_username text NOT NULL, taxi_username text, fare integer);
CREATE TABLE services(provider_username text);
CREATE TABLE earnings(taxi_username text, ride_id integer REFERENCES rides(id), amount integer);
CREATE TABLE bookings(traveler_username text, provider_username text);
CREATE TABLE trips(id int PRIMARY KEY, user_id varchar REFERENCES users(id) ON DELETE CASCADE);
CREATE TABLE trip_stops(id int PRIMARY KEY, trip_id integer REFERENCES trips(id) ON DELETE CASCADE);
`;
const schema = `
CREATE TABLE social_messages(sender_username text, recipient_username text);
CREATE TABLE social_posts(id varchar PRIMARY KEY, user_id varchar REFERENCES users(id) ON DELETE CASCADE);
CREATE TABLE social_likes(post_id varchar REFERENCES social_posts(id) ON DELETE CASCADE, user_id varchar REFERENCES users(id) ON DELETE CASCADE);
CREATE TABLE social_comments(post_id varchar REFERENCES social_posts(id) ON DELETE CASCADE, user_id varchar REFERENCES users(id) ON DELETE CASCADE);
CREATE TABLE social_followers(follower_id varchar REFERENCES users(id), following_id varchar REFERENCES users(id));
CREATE TABLE social_blocks(blocker_id varchar REFERENCES users(id), blocked_id varchar REFERENCES users(id));
CREATE TABLE social_reports(reporter_id varchar REFERENCES users(id), reported_id varchar REFERENCES users(id));
CREATE TABLE notifications(provider_username text, traveler_username text);
CREATE TABLE reviews(author_username text, target_username text);
CREATE TABLE payment_methods(username text);
CREATE TABLE password_reset_tokens(user_id varchar REFERENCES users(id));
CREATE TABLE user_roles(user_id varchar REFERENCES users(id));
CREATE TABLE chat_messages(user_id varchar REFERENCES users(id) ON DELETE CASCADE);
CREATE TABLE conversations(id varchar PRIMARY KEY, user_id varchar REFERENCES users(id));
CREATE TABLE messages(conversation_id varchar REFERENCES conversations(id));
CREATE TABLE media(user_id varchar REFERENCES users(id));
CREATE TABLE passkeys(user_id varchar REFERENCES users(id) ON DELETE CASCADE);
CREATE TABLE products(id int PRIMARY KEY, provider_id varchar REFERENCES users(id) ON DELETE CASCADE);
CREATE TABLE orders(product_id integer REFERENCES products(id) ON DELETE CASCADE, buyer_id varchar REFERENCES users(id) ON DELETE CASCADE);
`;
const seedUsers = `
INSERT INTO users(id,username,password,role) VALUES ('a','fixture-a','external','traveler'),('b','fixture-b','external','taxi'),('c','fixture-c','external','hotel');
INSERT INTO rides VALUES (1,'fixture-a','fixture-b',1),(2,'fixture-b','fixture-a',2),(3,'fixture-a','fixture-a',3),(4,'fixture-b','fixture-c',4),(5,'fixture-a',NULL,5);
INSERT INTO services VALUES ('fixture-a'),('fixture-b');
INSERT INTO earnings VALUES ('fixture-a',2,80),('fixture-b',1,20);
INSERT INTO bookings VALUES ('fixture-a','fixture-b'),('fixture-b','fixture-a');
INSERT INTO trips VALUES(1,'a'), (2,'b'); INSERT INTO trip_stops VALUES (1,1), (2,2);
`;
const seed = `
INSERT INTO social_messages VALUES ('fixture-a','fixture-b'),('fixture-b','fixture-a'),('fixture-c','fixture-b');
INSERT INTO social_posts VALUES ('1','a'),('2','b');
INSERT INTO social_likes VALUES ('1','b'), ('2','a'),('2','c');
INSERT INTO social_comments SELECT * FROM social_likes;
INSERT INTO social_followers VALUES ('a','b'), ('b','a'),('b','c');
INSERT INTO social_blocks SELECT * FROM social_followers;
INSERT INTO social_reports SELECT * FROM social_followers;
INSERT INTO notifications SELECT * FROM social_messages;
INSERT INTO reviews SELECT * FROM social_messages;
INSERT INTO payment_methods VALUES ('fixture-a'),('fixture-c');
INSERT INTO password_reset_tokens VALUES ('a'),('c');
INSERT INTO user_roles VALUES ('a'),('b');
INSERT INTO chat_messages VALUES ('a'),('c');
INSERT INTO conversations VALUES ('conv-1','a'),('conv-2','b');
INSERT INTO messages VALUES ('conv-1'),('conv-2');
INSERT INTO media VALUES ('a'),('b');
INSERT INTO passkeys VALUES ('a'),('b');
INSERT INTO products VALUES (1,'a'),(2,'b');
INSERT INTO orders VALUES (1,'b'),(2,'a'),(2,'c');
`;

const tables = Array.from((accountSchema + schema).matchAll(/CREATE TABLE (\w+)/g), match => match[1]);
const deleted = "Cuenta eliminada";
const expected = {
  users: [["b", "fixture-b"], ["c", "fixture-c"]],
  revoked_tokens: [[1]],
  rides: [
    [1, deleted, "fixture-b", 1], [2, "fixture-b", deleted, 2],
    [3, deleted, deleted, 3], [4, "fixture-b", "fixture-c", 4], [5, deleted, null, 5],
  ],
  services: [["fixture-a"], ["fixture-b"]],
  earnings: [["fixture-a", 2, 80], ["fixture-b", 1, 20]],
  bookings: [["fixture-a", "fixture-b"], ["fixture-b", "fixture-a"]],
  trips: [[2, "b"]], trip_stops: [[2, 2]],
  social_messages: [["fixture-c", "fixture-b"]], social_posts: [["2", "b"]],
  social_likes: [["2", "c"]], social_comments: [["2", "c"]],
  social_followers: [["b", "c"]], social_blocks: [["b", "c"]], social_reports: [["b", "c"]],
  notifications: [["fixture-c", "fixture-b"]], reviews: [["fixture-c", "fixture-b"]],
  payment_methods: [["fixture-c"]], password_reset_tokens: [["c"]], user_roles: [["b"]],
  chat_messages: [["c"]], conversations: [["conv-2", "b"]], messages: [["conv-2"]],
  media: [["b"]], passkeys: [["b"]], products: [[2, "b"]], orders: [[2, "c"]],
};

type Statement = { query: string; params: string[] };
type Connection = {
  query(sql: string, values: string[], options: { rowMode: "array" }): Promise<{
    fields?: unknown[]; rows: unknown[][]; affectedRows?: number;
  }>;
};

// Respeta la representación de valores y el límite transaccional de Neon HTTP.
async function execute(connection: Connection, statement: Statement) {
  const { fields, rows, affectedRows } = await connection.query(statement.query, statement.params, { rowMode: "array" });
  return {
    fields: fields ?? [],
    rowCount: affectedRows ?? rows.length,
    rows: rows.map(row => row.map(value => {
      if (value == null) return null;
      if (typeof value === "boolean") return value ? "t" : "f";
      return value instanceof Date ? value.toISOString() : String(value);
    })),
  };
}

test("baja de cuenta con PostgreSQL en memoria", async t => {
  assert.equal(process.env.NODE_ENV, "test");
  const db = await PGlite.create();
  t.after(() => db.close());
  const keys = ["NODE_ENV", "JWT_SECRET", "DATABASE_URL"] as const;
  const previous = keys.map(key => [key, process.env[key]] as const);
  const { fetchEndpoint, fetchFunction } = neonConfig;
  t.after(() => {
    neonConfig.fetchEndpoint = fetchEndpoint;
    neonConfig.fetchFunction = fetchFunction;
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  // El modo test omite revalidación y revocación. Activamos ambas solo en este proceso aislado.
  process.env.NODE_ENV = "development";
  process.env.JWT_SECRET = randomBytes(32).toString("hex");
  process.env.DATABASE_URL = "postgresql://fixture@fixture.invalid/qa";
  let calls = 0, batches = 0, latency = 0;
  let errorCode: string | undefined;
  let beforeBatch: (() => Promise<void>) | undefined;
  neonConfig.fetchEndpoint = "https://fixture.invalid/sql";
  neonConfig.fetchFunction = async (url: string, init: RequestInit) => {
    assert.equal(String(url), "https://fixture.invalid/sql");
    const request = JSON.parse(String(init.body));
    calls++;
    if (latency) await pause(latency);
    try {
      if (!request.queries) return Response.json(await execute(db, request));
      batches++;
      await beforeBatch?.();
      const results = await db.transaction(async (tx: Connection) => {
        const answers = [];
        for (const statement of request.queries) answers.push(await execute(tx, statement));
        return answers;
      });
      return Response.json({ results });
    } catch (error) {
      errorCode = (error as { code?: string }).code;
      return Response.json({ message: "Error de prueba", code: errorCode }, { status: 400 });
    }
  };

  const app = express();
  app.use(csrfProtection, express.json());
  await registerRoutes(app);
  app.use((_error: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(500).json({ message: "Baja rechazada" });
  });
  const server = app.listen(0, "127.0.0.1");
  t.after(() => new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve())));
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const url = `http://127.0.0.1:${address.port}/api/user/account`;
  const session = () => signToken({ id: "a", username: "fixture-a" });

  async function remove(token = session(), body: object = { confirm: "ELIMINAR", userId: "b", username: "fixture-b" }) {
    calls = batches = 0;
    errorCode = undefined;
    const start = performance.now();
    const res = await fetch(url, {
      method: "DELETE", redirect: "error",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
    await res.json();
    const elapsed = performance.now() - start;
    assert.equal(res.headers.get("set-cookie")?.startsWith("token=;") ?? false, res.status === 200);
    if (res.status === 200) {
      assert.equal(res.headers.get("cache-control"), "no-store");
      assert.match(res.headers.get("server-timing") ?? "", /^account-cleanup;dur=\d+(\.\d+)?$/);
      assert.equal(errorCode, undefined);
      assert.equal(calls, 5);
      assert.equal(batches, 1);
    }
    return { status: res.status, elapsed };
  }

  // Cada caso usa un esquema distinto de la misma instancia efímera.
  let sequence = 0;
  async function setup(full = true) {
    const name = `qa_${++sequence}`;
    await db.exec(`CREATE SCHEMA ${name}; SET search_path TO ${name};` +
      accountSchema + (full ? schema : "") + seedUsers + (full ? seed : ""));
  }

  async function rows() {
    const result: Record<string, unknown> = {};
    for (const table of tables) {
      const projection = table === "users" ? "id,username" : table === "revoked_tokens" ? "count(*)::int" : "*";
      result[table] = (await db.query(`SELECT ${projection} FROM ${table} ORDER BY 1`, [], { rowMode: "array" })).rows;
    }
    return result;
  }

  await t.test("sesión, confirmación, alcance y retención en 27 tablas", async () => {
    await setup();
    const initial = await rows();
    assert.equal((await remove("")).status, 401);
    assert.equal((await remove(session(), {})).status, 400);
    assert.equal((await remove(signToken({ id: "missing", username: "missing" }))).status, 401);
    assert.deepEqual(await rows(), initial);
    const token = session();
    assert.equal((await remove(token)).status, 200);
    assert.deepEqual(await rows(), expected);
    assert.equal((await remove(token)).status, 401);
  });

  await t.test("la confirmación escrita no sustituye a la contraseña local", async () => {
    await setup();
    const password = randomBytes(16).toString("hex");
    await db.query("UPDATE users SET password=$1 WHERE id='a'", [await bcrypt.hash(password, 4)]);
    const initial = await rows();
    assert.equal((await remove(session(), { password: "incorrect", confirm: "ELIMINAR" })).status, 401);
    assert.deepEqual(await rows(), initial);
    assert.equal((await remove(session(), { password })).status, 200);
    assert.deepEqual(await rows(), expected);
  });

  for (const [reason, code, constraint] of [
    ["clave externa", "23503", "CREATE TABLE retained(user_id varchar REFERENCES users(id)); INSERT INTO retained VALUES('a')"],
    ["fallo al anonimizar", "23514", "ALTER TABLE rides ADD CHECK (taxi_username <> 'Cuenta eliminada')"],
    ["borrado final omitido", "P0001", `CREATE FUNCTION qa_keep() RETURNS trigger AS $$ BEGIN RETURN NULL; END; $$ LANGUAGE plpgsql;
      CREATE TRIGGER qa_keep BEFORE DELETE ON users FOR EACH ROW EXECUTE PROCEDURE qa_keep()`],
  ]) {
    await t.test(`reversión completa por ${reason}`, async () => {
      await setup();
      await db.exec(constraint);
      const initial = await rows();
      assert.equal((await remove()).status, 500);
      assert.equal(errorCode, code);
      assert.equal(batches, 1);
      assert.deepEqual(await rows(), initial);
    });
  }

  for (const [field, change] of [
    ["contraseña", "UPDATE users SET password='changed' WHERE id='a'"],
    ["titular", `UPDATE users SET username='renamed' WHERE id='a';
      INSERT INTO users(id,username,password) VALUES ('d','fixture-a','external')`],
  ]) {
    await t.test(`409 ante un cambio de ${field} antes del bloqueo`, async () => {
      await setup();
      let afterChange: Awaited<ReturnType<typeof rows>> | undefined;
      beforeBatch = async () => {
        await db.exec(change);
        afterChange = await rows();
      };
      try {
        assert.equal((await remove()).status, 409);
        assert.deepEqual(await rows(), afterChange);
      } finally {
        beforeBatch = undefined;
      }
    });
  }

  await t.test("las tablas opcionales pueden no existir", async () => {
    await setup(false);
    assert.equal((await remove()).status, 200);
    assert.deepEqual((await db.query("SELECT id FROM users ORDER BY id")).rows, [{ id: "b" }, { id: "c" }]);
  });

  if (samples) {
    await setup();
    for (const delay of [0, 20]) {
      latency = delay;
      const times = [];
      for (let i = 0; i < samples; i++) {
        // La única conexión es PGlite.create() en memoria.
        await db.exec("TRUNCATE TABLE " + tables.join(",") + ";" + seedUsers + seed);
        const result = await remove();
        assert.equal(result.status, 200);
        times.push(result.elapsed);
      }
      times.sort((a, b) => a - b);
      const percentile = (p: number) => +times[Math.ceil(samples * p) - 1].toFixed(2);
      t.diagnostic(JSON.stringify({ samples, latency, calls, batches, p50Ms: percentile(0.5), p95Ms: percentile(0.95) }));
    }
  }
});
