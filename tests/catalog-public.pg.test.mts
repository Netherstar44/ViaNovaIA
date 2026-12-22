// NODE_ENV=test y PGLITE_PATH absoluto. Base efímera, sin conexiones a servicios.
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { test } from "node:test";
import { neonConfig } from "@neondatabase/serverless";
import { getTableColumns } from "drizzle-orm";
import express from "express";
import { services } from "../shared/schema.js";
import { registerRoutes } from "../server/routes/index.js";
import { identities } from "../server/identity/routes.js";

test("listados públicos antes y después de activar los alias sin cambiar el propietario", async t => {
  assert.equal(process.env.NODE_ENV, "test");
  const { PGlite } = createRequire(import.meta.url)(process.env.PGLITE_PATH || "@electric-sql/pglite");
  const db = await PGlite.create();
  t.after(() => db.close());
  const previous = process.env;
  process.env = { NODE_ENV: "test", NO_PROXY: "127.0.0.1", DATABASE_URL: "postgresql://fixture@fixture.invalid/local" };
  const { fetchEndpoint, fetchFunction } = neonConfig;
  t.after(() => {
    process.env = previous;
    neonConfig.fetchEndpoint = fetchEndpoint;
    neonConfig.fetchFunction = fetchFunction;
  });
  const columns = Object.values(getTableColumns(services)).map(c => c.name + " text").join(", ");
  await db.exec(`
    CREATE TABLE users(id text primary key, username text unique, name text, avatar_url text, deleted_at timestamp);
    CREATE TABLE services(${columns});
    CREATE TABLE products(id text, provider_id text, provider_username text, role_category text,
      name text, description text, price numeric, currency text, stock int, cover_image text,
      is_active boolean, created_at timestamp, updated_at timestamp);
    CREATE TABLE media_assets(id text, entity_id text, entity_type text, owner_id text,
      asset_type text, file_url text, title text, created_at timestamp);
    INSERT INTO users VALUES ('a','owner@example.test','owner@example.test',null,null);
    INSERT INTO services(id, provider_username, name, category) VALUES ('s','owner@example.test','Hotel','hotel');
    INSERT INTO products(id, provider_id, provider_username, role_category, name, is_active)
      VALUES ('p','a','owner@example.test','hotel','Habitación',true);
  `);
  neonConfig.fetchEndpoint = "https://fixture.invalid/sql";
  neonConfig.fetchFunction = async (url: string, init: RequestInit) => {
    assert.equal(String(url), "https://fixture.invalid/sql");
    const {query, params} = JSON.parse(String(init.body));
    const {fields, rows} = await db.query(query, params, {rowMode: "array"});
    return Response.json({fields, rows: rows.map(row => row.map(v =>
      v == null ? null : typeof v === "boolean" ? (v ? "t" : "f") : String(v))), rowCount: rows.length});
  };
  const verification = t.mock.method(identities, "public", async () => ({verified: true}));
  const app = express();
  await registerRoutes(app);
  const server = app.listen(0, "127.0.0.1");
  t.after(() => { server.closeAllConnections(); server.close(); });
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port;
  async function check(expected: string | null) {
    const get = async (url: string) => {
      const response = await fetch(base + url, { redirect: "error" });
      assert.equal(response.status, 200);
      const data = await response.json();
      assert.doesNotMatch(JSON.stringify(data), /owner@example\.test/i);
      return data;
    };
    const [service] = (await get("/api/services?category=hotel")).services;
    assert.equal(service.providerUsername, "");
    assert.equal(service.providerHandle, expected);
    assert.equal(service.responsibleVerified, true);
    assert.equal(verification.mock.calls.at(-1).arguments[0], "owner@example.test");
    const [product] = (await get("/api/products")).products;
    assert.equal(product.provider_username, "");
    assert.equal(product.provider_handle, expected);
    assert.equal(product.provider_name, "Proveedor de ViaNova");
    assert.equal(product.id, "p");
  }
  await check(null);
  await db.exec(await readFile(new URL("../migrations/public-handles.sql", import.meta.url), "utf8"));
  const handle = (await db.query("SELECT public_handle FROM users")).rows[0].public_handle;
  assert.match(handle, /^vn_[0-9a-f]{32}$/);
  process.env.PUBLIC_PROFILE_HANDLES_ENABLED = "true";
  await check(handle);
  await db.exec("UPDATE users SET deleted_at = now()");
  await check(null);
  assert.equal((await db.query("SELECT provider_username FROM products")).rows[0].provider_username, "owner@example.test");
  assert.equal((await db.query("SELECT provider_username FROM services")).rows[0].provider_username, "owner@example.test");
});
