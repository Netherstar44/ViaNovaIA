import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import type { Server } from "node:http";
import { after, before, beforeEach, test } from "node:test";
import { neonConfig } from "@neondatabase/serverless";
import bcrypt from "bcryptjs";
import express from "express";
import { registerRoutes } from "../server/routes/index.js";
import { csrfProtection, signToken } from "../server/security.js";

const actor = { id: "fixture-id", username: "fixture-owner" };
const other = { id: "fixture-other-id", username: "fixture-other" };
const version = "763";
const originalEndpoint = neonConfig.fetchEndpoint;
const originalFetch = neonConfig.fetchFunction;
const originalDb = process.env.DATABASE_URL;
const originalJwt = process.env.JWT_SECRET;
let server: Server;
let url: string;
let password: string;
let match: boolean;
let missing: boolean;
let failure: boolean;
type Query = { query: string; params: string[] };
const reads: Query[] = [];
const batches: Query[][] = [];

function response(fields: string[], rows: string[][]) {
  return { fields: fields.map(name => ({ name, dataTypeID: name === "matched" ? 16 : 25 })), rows, rowCount: rows.length };
}

before(async () => {
  assert.equal(process.env.NODE_ENV, "test");
  process.env.JWT_SECRET = randomBytes(32).toString("hex");
  process.env.DATABASE_URL = "postgresql://fixture@fixture.invalid/qa";
  neonConfig.fetchEndpoint = "https://fixture.invalid/sql";
  neonConfig.fetchFunction = async (input: string, init: RequestInit) => {
    assert.equal(String(input), "https://fixture.invalid/sql");
    const statement = JSON.parse(String(init?.body));
    if (statement.queries) {
      batches.push(statement.queries);
      if (failure) return Response.json({ message: "private-db-detail", code: "23503" }, { status: 400 });
      return Response.json({ results: [response(["matched"], [[match ? "t" : "f"]]), response([], [])] });
    }
    reads.push(statement);
    return Response.json(response(["id", "username", "password", "version"],
      missing ? [] : [[actor.id, actor.username, password, version]]));
  };

  const app = express();
  app.use(csrfProtection);
  app.use(express.json());
  await registerRoutes(app);
  app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(500).json({ message: err.message });
  });
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  url = `http://127.0.0.1:${address.port}/api/user/account`;
});

beforeEach(() => {
  reads.length = batches.length = 0;
  password = "external";
  match = true;
  missing = failure = false;
});

after(async () => {
  neonConfig.fetchEndpoint = originalEndpoint;
  neonConfig.fetchFunction = originalFetch;
  if (originalDb === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = originalDb;
  if (originalJwt === undefined) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = originalJwt;
  if (server) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
});

async function request(body: object, loggedIn = true) {
  return fetch(url, {
    method: "DELETE",
    headers: {
      "Content-Type": "application/json",
      ...(loggedIn ? { Authorization: `Bearer ${signToken(actor)}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

test("account deletion: session, account and confirmation are required before any write", async () => {
  assert.equal((await request({ confirm: "ELIMINAR" }, false)).status, 401);
  assert.equal(reads.length, 0);
  missing = true;
  assert.equal((await request({ confirm: "ELIMINAR" })).status, 404);
  missing = false;
  assert.equal((await request({})).status, 400);
  password = await bcrypt.hash(randomBytes(12).toString("hex"), 4);
  assert.equal((await request({ confirm: "ELIMINAR", password: "wrong" })).status, 401);
  assert.equal(reads.length, 3);
  assert.equal(batches.length, 0);
});

test("account deletion: one atomic cleanup bound to the session and the verified row", async () => {
  const secret = randomBytes(12).toString("hex");
  password = await bcrypt.hash(secret, 4);
  const result = await request({ password: secret, username: other.username, userId: other.id });
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { message: "Cuenta eliminada correctamente" });
  assert.equal(result.headers.get("cache-control"), "no-store");
  assert.match(result.headers.get("set-cookie") ?? "", /^token=;/);
  assert.match(result.headers.get("server-timing") ?? "", /^account-cleanup;dur=\d+(\.\d+)?$/);
  assert.equal(reads.length, 1);
  assert.deepEqual(reads[0].params, [actor.id, actor.username]);
  assert.equal(batches.length, 1);
  const [lock, cleanup] = batches[0];
  assert.deepEqual(lock.params, [actor.id, actor.username, version]);
  assert.match(lock.query, /FOR UPDATE/);
  assert.deepEqual(cleanup.params, []);
  for (const query of [reads[0], lock, cleanup]) {
    for (const value of [other.id, other.username, actor.id, actor.username, password, secret]) {
      assert.equal(query.query.includes(value), false);
    }
  }
});

test("account deletion: exact confirmation still works without a local password", async () => {
  const result = await request({ confirm: "ELIMINAR" });
  assert.equal(result.status, 200);
  assert.match(result.headers.get("set-cookie") ?? "", /^token=;/);
  assert.equal(reads.length, 1);
  assert.equal(batches.length, 1);
});

test("account deletion: stale authorization leaves the session intact", async () => {
  match = false;
  const result = await request({ confirm: "ELIMINAR" });
  assert.equal(result.status, 409);
  assert.equal(result.headers.has("set-cookie"), false);
  assert.equal(result.headers.has("server-timing"), false);
  assert.equal(batches.length, 1);
});

test("account deletion: a rejected batch cannot acknowledge deletion or leak database details", async () => {
  failure = true;
  const result = await request({ confirm: "ELIMINAR" });
  assert.equal(result.status, 500);
  assert.equal(result.headers.has("set-cookie"), false);
  assert.deepEqual(await result.json(), { message: "No se pudo eliminar la cuenta" });
  assert.equal(reads.length, 1);
  assert.equal(batches.length, 1);
});
