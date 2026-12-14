import assert from "node:assert/strict";
import { test } from "node:test";
import { IdentityService } from "../server/identity/service.js";
import { FACE_MODEL, isCurrent, type FaceEngine, type FaceSample } from "../server/identity/policy.js";
import type { IdentityRecord, IdentityAudit, IdentityStore } from "../server/identity/store.js";
import { seal, unseal } from "../server/identity/crypto.js";
process.env.FACE_DISTANCE_THRESHOLD = "0.4";
process.env.FACE_CALIBRATION_ID = "SYNTHETIC-UNIT-TEST-ONLY";
process.env.FACE_CALIBRATION_APPROVED = "true";
process.env.BIOMETRIC_ENCRYPTION_KEY = "ab".repeat(32);
function harness() {
  let now = 1_800_000_000_000;
  const records = new Map<string, IdentityRecord>(), audit: IdentityAudit[] = [];
  const store: IdentityStore = {
    async get(s) { return structuredClone(records.get(s) ?? { revision: 0 }); },
    async save(s, r, a) { assert.equal(records.get(s)?.revision ?? 0, r.revision); records.set(s, structuredClone({ ...r, revision: r.revision + 1 })); audit.push(a); },
  };
  const engine: FaceEngine = { model: FACE_MODEL, async analyze(bytes) {
    const yaw = bytes[0] === 1 ? -0.3 : bytes[0] === 2 ? 0.3 : 0;
    return { descriptor: Array(128).fill(bytes[0] === 3 ? 1 : 0), yaw, roll: 0, light: 120, facePixels: 180, sharpness: 100 } satisfies FaceSample;
  } };
  const service = new IdentityService(engine, store, () => now);
  const tick = (ms = 500) => { now += ms; };
  const complete = async (purpose: "enroll" | "verify") => {
    let step: any = await service.challenge("driver", purpose);
    while (!step.done) { tick(); step = await service.frame("driver", step.id, Buffer.from([step.action === "left" ? 1 : step.action === "right" ? 2 : 0])); }
  };
  return { records, audit, store, service, tick, complete };
}
test("sin aprobación explícita de calibración no se puede iniciar un reto facial", async () => {
  const h = harness(); await h.service.consent("driver");
  const previous = process.env.FACE_CALIBRATION_APPROVED;
  delete process.env.FACE_CALIBRATION_APPROVED;
  try { await assert.rejects(h.service.challenge("driver", "enroll"), /calibración aprobada/); }
  finally { process.env.FACE_CALIBRATION_APPROVED = previous; }
});
test("flujo de política: enrolar → aprobación documental → verificar → identidad pública mínima", async () => {
  const h = harness(); await h.service.consent("driver"); await h.complete("enroll");
  assert.equal((await h.service.public("driver")).verified, false);
  await h.service.approve("driver", "admin", "Persona de prueba", "test-reference", "face");
  await h.complete("verify"); const visible = await h.service.public("driver");
  assert.equal(visible.name, "Persona de prueba"); assert.equal(visible.verified, true);
  assert.equal((await h.service.public("driver", true)).name, "Persona");
  assert.ok(!JSON.stringify(visible).includes("descriptor"));
});
test("otra persona es rechazada por distancia (motor simulado; no es un FAR real)", async () => {
  const h = harness(); await h.service.consent("driver"); await h.complete("enroll");
  await h.service.approve("driver", "admin", "Persona de prueba", "test-reference", "face");
  const c = await h.service.challenge("driver", "verify"); h.tick();
  await assert.rejects(h.service.frame("driver", c.id, Buffer.from([3])), /confirmar tu identidad/);
  assert.equal((await h.service.public("driver")).verified, false);
});
test("foto estática simple no supera el giro aleatorio", async () => {
  const h = harness(); await h.service.consent("driver"); let c: any = await h.service.challenge("driver", "enroll");
  h.tick(); c = await h.service.frame("driver", c.id, Buffer.from([0])); h.tick();
  await assert.rejects(h.service.frame("driver", c.id, Buffer.from([0])), /movimiento/);
  assert.equal(h.records.get("driver")?.template, undefined);
});
test("verificación vencida bloquea la política de disponibilidad", async () => {
  const h = harness(); await h.service.manual("driver"); await h.service.approve("driver", "admin", "Persona de prueba", "test-reference", "manual");
  assert.equal(isCurrent((await h.store.get("driver")), 1_800_000_000_000), true);
  h.tick(121 * 60_000); assert.equal((await h.service.public("driver")).verified, false);
});
test("revocar consentimiento elimina plantilla y reto e invalida el turno", async () => {
  const h = harness(); await h.service.consent("driver"); await h.complete("enroll"); await h.service.revoke("driver");
  const r = await h.store.get("driver"); assert.equal(r.template, undefined); assert.equal(r.challenge, undefined); assert.equal(r.consentAt, undefined);
  assert.equal((await h.service.public("driver")).verified, false);
  await assert.rejects(h.service.challenge("driver", "enroll"), /Autoriza/);
});
test("los retos son de un solo uso, caducan y abandonar cuenta como intento", async () => {
  const h = harness(); await h.service.consent("driver"); const first = await h.service.challenge("driver", "enroll");
  h.tick(); await h.service.frame("driver", first.id, Buffer.from([0])); h.tick();
  await assert.rejects(h.service.frame("driver", first.id, Buffer.from([0])), /utilizado/);
  for (let i = 0; i < 4; i++) await h.service.challenge("driver", "enroll");
  await assert.rejects(h.service.challenge("driver", "enroll"), /Demasiados/);
});
test("AES-GCM rechaza alteración y cambio de dueño", () => {
  const cipher = seal({ template: Array(128).fill(0.1) }, "driver");
  assert.equal(cipher.includes("template"), false); assert.equal(unseal<any>(cipher, "driver").template.length, 128);
  assert.throws(() => unseal(cipher, "other"));
  const parts = cipher.split('.'); parts[2] = Buffer.from('tampered').toString('base64');
  assert.throws(() => unseal(parts.join('.'), 'driver'));
});
test("retención de 30 días suprime plantillas al leer y el historial no contiene vectores", async () => {
  const h = harness(); await h.service.consent("driver"); await h.complete("enroll"); h.tick(31 * 86400_000);
  await h.service.read("driver"); assert.equal(h.records.get("driver")?.template, undefined);
  assert.equal(JSON.stringify(h.audit).includes("descriptor"), false);
});
test("modo desarrollo local: permite enrolar y acceder sin aprobación de calibración", async () => {
  const h = harness();
  const saved = { NODE_ENV: process.env.NODE_ENV, FACE_DEV_MODE: process.env.FACE_DEV_MODE, FACE_CALIBRATION_APPROVED: process.env.FACE_CALIBRATION_APPROVED };
  process.env.NODE_ENV = "test"; process.env.FACE_DEV_MODE = "true"; process.env.FACE_CALIBRATION_APPROVED = "false";
  try {
    await h.service.consent("driver"); await h.complete("enroll");
    assert.deepEqual(h.service.faceLoginStatus(await h.store.get("driver")), { ready: true, enrolled: true, locked: false });
  } finally {
    for (const [key, value] of Object.entries(saved)) value === undefined ? delete process.env[key] : process.env[key] = value;
  }
});
test("el modo desarrollo se ignora en producción", async () => {
  const h = harness();
  const saved = { NODE_ENV: process.env.NODE_ENV, FACE_DEV_MODE: process.env.FACE_DEV_MODE, FACE_CALIBRATION_APPROVED: process.env.FACE_CALIBRATION_APPROVED };
  process.env.NODE_ENV = "production"; process.env.FACE_DEV_MODE = "true"; process.env.FACE_CALIBRATION_APPROVED = "false";
  try {
    await h.service.consent("driver");
    await assert.rejects(h.service.challenge("driver", "enroll"), /calibración aprobada/);
  } finally {
    for (const [key, value] of Object.entries(saved)) value === undefined ? delete process.env[key] : process.env[key] = value;
  }
});
test("acceso facial 1:1: completa el reto sin conceder identidad verificada", async () => {
  const h = harness(); await h.service.consent("driver"); await h.complete("enroll");
  let step: any = await h.service.faceLoginChallenge("driver");
  while (!step.done) {
    h.tick();
    step = await h.service.faceLoginFrame("driver", step.id, Buffer.from([step.action === "left" ? 1 : step.action === "right" ? 2 : 0]));
  }
  assert.equal(step.done, true);
  assert.ok(step.distance <= 0.4);
  const after = await h.store.get("driver");
  assert.equal(after.verifiedAt, undefined);
  assert.equal(after.validUntil, 0);
  assert.equal(after.loginChallenge, undefined);
  assert.equal((await h.service.public("driver")).verified, false);
});
test("acceso facial rechaza un rostro distinto con error genérico", async () => {
  const h = harness(); await h.service.consent("driver"); await h.complete("enroll");
  const c = await h.service.faceLoginChallenge("driver"); h.tick();
  await assert.rejects(h.service.faceLoginFrame("driver", c.id, Buffer.from([3])), (error: any) =>
    error.status === 401 && !/plantilla|cuenta|enrol/i.test(error.message));
  assert.equal(h.records.get("driver")?.loginChallenge, undefined);
});
test("el acceso facial bloquea tras cinco retos abandonados", async () => {
  const h = harness(); await h.service.consent("driver"); await h.complete("enroll");
  for (let i = 0; i < 5; i++) await h.service.faceLoginChallenge("driver");
  await assert.rejects(h.service.faceLoginChallenge("driver"), /Demasiados/);
  assert.equal(h.service.faceLoginStatus(await h.store.get("driver")).locked, true);
});
test("el acceso facial no revela cuentas sin plantilla", async () => {
  const h = harness(); await h.service.consent("driver");
  await assert.rejects(h.service.faceLoginChallenge("driver"), (error: any) => error.status === 401);
  assert.equal(h.service.faceLoginStatus(await h.store.get("driver")).enrolled, false);
});
test("motor real: carga modelos locales y rechaza JPEG sintético sin rostro", async () => {
  const { VladFaceEngine } = await import("../server/identity/face-engine.js");
  const { createCanvas } = await import("@napi-rs/canvas");
  const canvas = createCanvas(640, 480); canvas.getContext("2d").fillRect(0, 0, 640, 480);
  const image = canvas.toBuffer("image/jpeg");
  await assert.rejects(new VladFaceEngine().analyze(image, false), process.versions.node.startsWith("22.") ? /un solo rostro/ : /Node 22/);
  image.fill(0); canvas.width = canvas.height = 1;
});

test("renovar una autorización antigua permite iniciar un reto con la versión vigente", async () => {
  const h = harness();
  await h.service.consent("driver");
  h.records.get("driver")!.consentVersion = "anterior";
  await assert.rejects(h.service.challenge("driver", "enroll"), /Autoriza/);
  await h.service.consent("driver");
  assert.equal((await h.service.challenge("driver", "enroll")).step, 0);
});

test("la producción sin revisión del consentimiento bloquea incluso credenciales previas", async () => {
  const h = harness();
  await h.service.consent("driver");
  await h.complete("enroll");
  const old = { NODE_ENV: process.env.NODE_ENV, FACE_CONSENT_LEGAL_APPROVED: process.env.FACE_CONSENT_LEGAL_APPROVED };
  try {
    process.env.NODE_ENV = "production";
    delete process.env.FACE_CONSENT_LEGAL_APPROVED;
    assert.equal(h.service.faceLoginStatus(await h.store.get("driver")).ready, false);
    await assert.rejects(h.service.faceLoginChallenge("driver"), /consentimiento/i);
  } finally {
    for (const [k, v] of Object.entries(old)) v === undefined ? delete process.env[k] : process.env[k] = v;
  }
});

test("enrolamiento: solo se permiten dos correcciones de calidad por reto", async () => {
  const h = harness();
  await h.service.consent("driver");
  let { id } = await h.service.challenge("driver", "enroll");
  for (let i = 0; i < 2; i++) {
    h.tick();
    const retry = await h.service.frame("driver", id, Buffer.from([1]));
    assert.ok("retry" in retry && retry.retry);
    assert.equal(retry.step, 0);
    id = retry.id;
  }
  h.tick();
  await assert.rejects(h.service.frame("driver", id, Buffer.from([1])), /reto nuevo/);
  assert.equal(h.records.get("driver")?.challenge, undefined);
  assert.equal(h.records.get("driver")?.template, undefined);
  assert.equal(h.audit.filter(a => a.result === "quality-retry").length, 2);
});
