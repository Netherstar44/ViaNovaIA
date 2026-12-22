import assert from "node:assert/strict";
import { test } from "node:test";
import { publicProfilePath } from "../shared/public-handles.js";
import { profileTarget, readOwnPath, readSharedProfile } from "../client/src/lib/public-profile.js";

const handle = "vn_0123456789abcdef0123456789abcdef";
const login = "cuenta@example.test";

test("el enlace de alias tiene un espacio propio y no admite logins ni segmentos mal formados", () => {
  assert.equal(publicProfilePath(handle), `/u/@${handle}`);
  for (const value of [null, login, "viajero", handle.slice(1), handle + "?", handle + "/posts", [handle]]) {
    assert.equal(publicProfilePath(value), null);
  }
  assert.deepEqual(profileTarget(`@${handle}`), { kind: "alias", handle });
  assert.deepEqual(profileTarget(`%40${handle}`), { kind: "alias", handle });
  for (const raw of ["@incompleto", "%40", "%", "@%2F", "%40" + login, "%2F", "%00"]) {
    assert.equal(profileTarget(raw).kind, "missing");
  }
  // El espacio de alias no captura logins históricos válidos.
  assert.equal(profileTarget(handle).kind, "legacy");
  assert.equal(profileTarget(encodeURIComponent(login), login).kind, "own");
  assert.equal(profileTarget(encodeURIComponent(login), "otra").kind, "legacy");
});

test("las lecturas envían la sesión sin referer ni caché y solo aceptan el alias esperado", async t => {
  const { signal } = new AbortController();
  let response: unknown = { handle, username: login };
  let status = 200;
  const paths: string[] = [];
  t.mock.method(globalThis, "fetch", async (path: string, init: RequestInit) => {
    paths.push(path);
    assert.equal(init.credentials, "include");
    assert.equal(init.referrerPolicy, "no-referrer");
    assert.equal(init.cache, "no-store");
    assert.equal(init.redirect, "error");
    assert.equal(init.signal, signal);
    return Response.json(response, { status });
  });
  assert.equal(await readOwnPath(signal), `/u/@${handle}`);
  response = { handle: login };
  assert.equal(await readOwnPath(signal), null);
  assert.equal(await readSharedProfile(login, signal), null);
  assert.deepEqual(paths, ["/api/public/me/handle", "/api/public/me/handle"]);
  const profile = { handle, displayName: "Perfil de prueba" };
  response = { profile: { ...profile, username: login, email: login } };
  assert.deepEqual(await readSharedProfile(handle, signal), profile);
  response = { profile: { ...profile, handle: `vn_${"f".repeat(32)}` } };
  assert.equal(await readSharedProfile(handle, signal), null);
  response = { profile: { ...profile, displayName: login } };
  assert.equal(await readSharedProfile(handle, signal), null);
  response = { profile };
  for (status of [401, 404, 503]) {
    assert.equal(await readSharedProfile(handle, signal), null);
  }
  assert.deepEqual(paths.slice(2), Array(6).fill(`/api/public/profiles/${handle}`));
});
