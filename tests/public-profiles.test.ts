import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import express from "express";
import {
  availableGoogleUsername,
  publicDisplayName,
  registrationUsername,
} from "../server/account-names.js";
import {
  createPublicProfilesRouter, type PublicProfileDirectory,
} from "../server/routes/public-profiles.routes.js";

const HANDLE = "vn_0123456789abcdef0123456789abcdef";

test("el alta local mantiene un nombre público separado del correo", () => {
  assert.equal(registrationUsername("  juan_perez-2  "), "juan_perez-2");
  assert.equal(registrationUsername("reservas@example.test"), null);
  assert.equal(registrationUsername(`${"p".repeat(44)}@example.test`), null);
  assert.equal(registrationUsername("nombre\napellido"), null);
  assert.equal(registrationUsername("x".repeat(41)), null);
  assert.equal(publicDisplayName("Rutas de Neiva", "Perfil"), "Rutas de Neiva");
  assert.equal(publicDisplayName("Consultas: reservas@example.test", "Perfil"), "Perfil");
  assert.equal(publicDisplayName("   ", "Perfil"), "Perfil");
});

test("Google crea nombres sin derivarlos de identidad externa y reintenta si están ocupados", async () => {
  const seen: string[] = [];
  const username = await availableGoogleUsername(async candidate => {
    seen.push(candidate);
    return seen.length < 3;
  });
  assert.equal(seen.length, 3);
  assert.equal(username, seen[2]);
  assert.match(username!, /^user_[0-9a-f]{24}$/);
  assert.equal(await availableGoogleUsername(async () => true), null);
});

test("el directorio requiere opt-in y no devuelve el login ni contactos en su DTO", async t => {
  let enabled = false;
  let lookups = 0;
  const directory: PublicProfileDirectory = {
    async own() { throw new Error("No se esperaba una consulta sin sesión"); },
    async profile(handle, viewerId) {
      assert.equal(handle, HANDLE);
      assert.equal(viewerId, undefined);
      lookups++;
      const rowWithPrivateFields = {
        publicHandle: handle,
        name: "reservas@example.test",
        username: "reservas@example.test",
        email: "reservas@example.test",
        contactPhone: "confidencial",
      };
      return rowWithPrivateFields;
    },
  };
  const app = express();
  app.use("/api/public", createPublicProfilesRouter(directory, () => enabled));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}/api/public`;

  assert.equal((await fetch(`${base}/profiles/${HANDLE}`)).status, 404);
  assert.equal(lookups, 0);
  enabled = true;
  assert.equal((await fetch(`${base}/profiles/${encodeURIComponent("reservas@example.test")}`)).status, 404);
  assert.equal((await fetch(`${base}/me/handle`)).status, 401);
  assert.equal(lookups, 0);
  const res = await fetch(`${base}/profiles/${HANDLE}`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "private, no-store");
  assert.equal(res.headers.get("x-robots-tag"), "noindex");
  assert.deepEqual(await res.json(), { profile: { handle: HANDLE, displayName: "Perfil de ViaNova" } });
  assert.equal(lookups, 1);
});

test("la ruta de alta rechaza un correo como usuario sin tocar almacenamiento", async t => {
  const { registerRoutes } = await import("../server/routes/index.js");
  const app = express();
  app.use(express.json());
  await registerRoutes(app);
  const server = app.listen(0, "127.0.0.1");
  t.after(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const res = await fetch(`http://127.0.0.1:${address.port}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      username: "reservas@example.test",
      email: "reservas@example.test",
      password: "Prueba-aislada123",
      acceptTerms: true,
    }),
  });
  assert.equal(res.status, 400);
  assert.match((await res.json()).message, /correo va en otro campo/);
});
