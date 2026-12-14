import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth";
import { apiRequest } from "@/lib/queryClient";
import { BIOMETRIC_CONSENT, CONSENT_VERSION, PILOT_CONSENT, PILOT_CONSENT_VERSION, type PublicIdentity } from "@shared/identity";
import { Button } from "@/components/ui/button";
import { IdentityBadge } from "./IdentityBadge";

import { PilotGuide } from "./PilotGuide";
import { loadPoseDetector } from "./pilot-pose";
import { FaceStep } from "./FaceStep";

type Step = { message?: string; id: string; action: string; step: number };
type Quality = { facePixels: number; light: number; sharpness: number; yaw: number; roll: number };
type PilotStep = {
  id?: string;
  action?: string;
  step?: number;
  quality?: Quality;
  distance?: number;
  threshold?: number;
  result?: string;
  message?: string;
  done?: boolean;
  rejected?: boolean;
  retry?: boolean;
};
type PilotStatus = {
  eligible: boolean;
  hasAuthorization: boolean;
  consent: boolean;
  enrolled: boolean;
  ready: boolean;
  model: string | null;
  threshold: number | null;
  retentionDays: number;
  last: { at: string; distance: number | null; quality: number | null } | null;
};
type Status = {
  identity: PublicIdentity;
  consent: boolean;
  enrolled: boolean;
  pendingApproval: boolean;
  manualRequested: boolean;
  faceReady?: boolean;
  manualReady?: boolean;
  calibration?: { ready: boolean; development: boolean; reason: string | null };
  faceLogin?: { ready: boolean; enrolled: boolean; locked: boolean };
  pilot?: PilotStatus;
};

function describeQuality(quality?: Quality): string {
  if (!quality) return "";
  return `Calidad: rostro ${quality.facePixels} px · luz ${quality.light}% · nitidez ${quality.sharpness} · giro ${quality.yaw}`;
}

export function IdentityVerification() {
  const qc = useQueryClient();
  const username = useAuth(state => state.user?.username);
  const { data, refetch, isLoading, isError, isFetching } = useQuery<Status>({
    queryKey: ["/api/identity/me", username],
    queryFn: async ({ signal }) => {
      const response = await apiRequest("GET", "/api/identity/me", undefined, signal);
      return response.json();
    },
    staleTime: 0,
    gcTime: 0,
    refetchInterval: 15_000,
  });
  const available = !!data && !isLoading && !isError;
  const faceReady = available && data.faceReady === true;
  const [accepted, setAccepted] = useState(false), [busy, setBusy] = useState(false);
  const [step, setStep] = useState<Step | null>(null), [message, setMessage] = useState("");
  const [cameraOpen, setCameraOpen] = useState(false);
  const video = useRef<HTMLVideoElement>(null), stream = useRef<MediaStream | null>(null);
  const cancelled = useRef(false);
  const [guide, setGuide] = useState("");

  // Piloto experimental: estado independiente del flujo oficial.
  const [pilotAccepted, setPilotAccepted] = useState(false);
  const [pilotStep, setPilotStep] = useState<PilotStep | null>(null);
  const [pilotMessage, setPilotMessage] = useState("");

  useEffect(() => {
    if (!step) return;
    let stopped = false, timer: ReturnType<typeof setTimeout>;
    const detect = async () => {
      try {
        const base = `${import.meta.env.BASE_URL}face-models/1.7.15`;
        const face = await import(/* @vite-ignore */ `${base}/face-api.esm.js`);
        if (!face.nets.tinyFaceDetector.isLoaded) await face.nets.tinyFaceDetector.loadFromUri(base);
        const loop = async () => {
          if (stopped) return;
          if (video.current?.readyState === 4) {
            const faces = await face.detectAllFaces(video.current, new face.TinyFaceDetectorOptions({ inputSize: 160, scoreThreshold: 0.6 }));
            if (!stopped) setGuide(faces.length === 1 ? "Rostro localizado. La calidad y la identidad las decide el servidor." : "Muestra un solo rostro completo con luz frontal.");
          }
          if (!stopped) timer = setTimeout(loop, 600);
        };
        await loop();
      } catch { if (!stopped) setGuide("Guía automática no disponible. Puedes continuar; el servidor comprobará la calidad."); }
    };
    void detect();
    return () => { stopped = true; clearTimeout(timer); };
    // A single lightweight local detector per camera session. No client descriptors.
  }, [!!step]);

  const stop = () => {
    stream.current?.getTracks().forEach(t => t.stop());
    stream.current = null;
    setGuide("");
    setStep(null);
    setPilotStep(null);
    setCameraOpen(false);
  };
  useEffect(() => { if (isError && (step || pilotStep)) stop(); }, [isError, step, pilotStep]);
  useEffect(() => { cancelled.current = false; return () => { cancelled.current = true; stream.current?.getTracks().forEach(t => t.stop()); }; }, []);

  const run = async (fn: () => Promise<void>, sync = true) => {
    setBusy(true); setMessage("");
    try { await fn(); if (sync) { await refetch(); await qc.invalidateQueries({ queryKey: ["taxi"] }); } }
    catch (e) {
      let text = e instanceof Error ? e.message : "No se pudo completar la verificación.";
      try { text = JSON.parse(text.replace(/^\d+:\s*/, '')).message || text; } catch { /* Camera/browser messages are already plain text. */ }
      setMessage(e instanceof Error && e.name === "NotAllowedError" ? "Permite el acceso a la cámara desde el navegador para continuar." : text);
    }
    finally { setBusy(false); }
  };

  /** Igual que run, pero los mensajes del piloto no se mezclan con el flujo oficial. */
  const runPilot = async (fn: () => Promise<void>, sync = true) => {
    setBusy(true); setPilotMessage("");
    try { await fn(); if (sync) await refetch(); }
    catch (e) {
      let text = e instanceof Error ? e.message : "No se pudo completar la prueba experimental.";
      try {
        const parsed = JSON.parse(text.replace(/^\d+:\s*/, ''));
        text = parsed.message || text;
        if (parsed.quality) setPilotStep(prev => prev ? { ...prev, quality: parsed.quality, distance: parsed.distance, result: "rejected" } : prev);
      } catch { /* Mensaje de cámara o navegador ya legible. */ }
      setPilotMessage(e instanceof Error && e.name === "NotAllowedError" ? "Permite el acceso a la cámara desde el navegador para continuar." : text);
    }
    finally { setBusy(false); }
  };

  const openCamera = async () => {
    if (stream.current && video.current) return;
    if (!window.isSecureContext || !navigator.mediaDevices) throw new Error("Usa HTTPS o localhost para abrir la cámara.");
    const media = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } }, audio: false });
    if (cancelled.current) { media.getTracks().forEach(t => t.stop()); return; }
    stream.current = media;
    setCameraOpen(true);
    try { if (video.current) { video.current.srcObject = media; await video.current.play(); } }
    catch (error) { stop(); throw error; }
  };

  const captureJpeg = () => {
    if (!video.current?.videoWidth) throw new Error("Espera a que aparezca la cámara.");
    const node = video.current;
    const canvas = document.createElement("canvas");
    const ratio = Math.min(1, 640 / Math.max(node.videoWidth, node.videoHeight));
    canvas.width = Math.round(node.videoWidth * ratio); canvas.height = Math.round(node.videoHeight * ratio);
    canvas.getContext("2d")!.drawImage(node, 0, 0, canvas.width, canvas.height);
    const jpeg = canvas.toDataURL("image/jpeg", 0.8).split(",")[1];
    canvas.width = canvas.height = 1;
    return jpeg;
  };

  const preview = () => run(async () => { await openCamera(); }, false);

  const begin = () => run(async () => {
    try {
      await openCamera();
      if (cancelled.current) return;
      const next = await (await apiRequest("POST", "/api/identity/challenge", { purpose: data?.enrolled ? "verify" : "enroll" })).json();
      if (stream.current) setStep(next);
    } catch (e) { stop(); throw e; }
  });

  const capture = () => run(async () => {
    if (!step) throw new Error("Espera a que aparezca la cámara.");
    try {
      const next = await (await apiRequest("POST", "/api/identity/frame", { id: step.id, jpeg: captureJpeg() })).json();
      if (next.done) { stop(); setMessage(next.pendingApproval ? "Enrolamiento recibido. Un administrador debe cotejar el documento y aprobar tu nombre." : "Identidad verificada. Ya puedes iniciar el turno."); }
      else if (stream.current) setStep(next);
    } catch (e) { stop(); throw e; }
  });

  const beginPilot = () => runPilot(async () => {
    void loadPoseDetector().catch(() => undefined);
    try {
      await openCamera();
      if (cancelled.current) return;
      const next = await (await apiRequest("POST", "/api/identity/pilot/challenge", { purpose: data?.pilot?.enrolled ? "verify" : "enroll" })).json();
      if (stream.current || next.done || next.rejected) setPilotStep(next);
      setPilotMessage("");
    } catch (e) { stop(); throw e; }
  }, false);

  const capturePilot = (jpeg?: string) => runPilot(async () => {
    if (!pilotStep?.id) throw new Error("Solicita un reto nuevo para continuar.");
    try {
      const next: PilotStep = await (await apiRequest("POST", "/api/identity/pilot/frame", { id: pilotStep.id, jpeg: jpeg ?? captureJpeg() })).json();
      setPilotMessage(next.retry ? "" : next.message || "");
      if (next.done || next.rejected) {
        // Conserva el informe final (calidad/distancia) y cierra solo la cámara.
        stream.current?.getTracks().forEach(t => t.stop());
        stream.current = null;
        setCameraOpen(false);
        void refetch();
      }
      if (stream.current || next.done || next.rejected) setPilotStep(next);
    } catch (e) { stop(); throw e; }
  }, false);

  useEffect(() => {
    if (cameraOpen) video.current?.parentElement?.scrollIntoView({ block: "center", behavior: "instant" });
  }, [cameraOpen, !!step, !!pilotStep?.action]);

  useEffect(() => {
    if (!cameraOpen) return;
    const close = () => { stop(); setMessage("Cámara cerrada. Puedes empezar de nuevo."); };
    const onHidden = () => { if (document.hidden) close(); };
    const track = stream.current?.getVideoTracks()[0];
    track?.addEventListener("ended", close);
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      track?.removeEventListener("ended", close);
      document.removeEventListener("visibilitychange", onHidden);
    };
  }, [cameraOpen]);

  const pilot = data?.pilot;
  useEffect(() => {
    if ((step && (!faceReady || !data?.consent)) ||
        (pilotStep?.action && (!pilot?.ready || !pilot.consent))) stop();
  }, [step, pilotStep, faceReady, data?.consent, pilot?.ready, pilot?.consent]);

  return <section id="verificacion-facial" className="rounded-2xl border border-border bg-card p-4 space-y-3 [&_button]:max-w-full [&_button]:whitespace-normal" aria-labelledby="verificacion-facial-titulo">
    <h2 id="verificacion-facial-titulo" className="text-lg font-semibold">Verificación facial</h2>
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" disabled={busy || cameraOpen} onClick={preview}>Abrir cámara de vista previa</Button>
      {faceReady && <Button disabled={!data?.consent || data.pendingApproval || busy || !!step || !!pilotStep?.action} onClick={begin}>{data?.enrolled ? "Verificar con cámara" : "Añadir mi rostro"}</Button>}
      {available && data.manualReady && <Button variant="outline" disabled={busy} onClick={() => run(async () => { stop(); await apiRequest("POST", "/api/identity/manual"); setMessage("Revisión manual solicitada. Contacta al administrador para cotejar el documento."); })}>Solicitar revisión manual</Button>}
    </div>
    {isLoading && <p role="status" className="text-sm text-muted-foreground">Consultando tu verificación…</p>}
    {isError && <div role="alert" className="space-y-2 rounded-xl border border-border bg-secondary p-3 text-sm">
      <p>La verificación facial no está disponible en este momento. Contacta al administrador o vuelve a intentarlo.</p>
      <Button variant="outline" disabled={isFetching} onClick={() => refetch()}>Reintentar conexión</Button>
    </div>}
    {available && <IdentityBadge identity={data?.identity} />}
    {faceReady && data?.calibration?.development && <p role="status" className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-3 text-sm text-foreground">
      Modo desarrollo local: la calibración facial <strong>no está aprobada</strong>. Puedes registrar y probar tu rostro en este equipo, pero no se considera evidencia de producción ni concede una identidad verificada.
    </p>}
    {available && !faceReady && <p role="status" className="text-sm text-muted-foreground">La verificación oficial está pendiente{data?.calibration?.reason ? ` — ${data.calibration.reason}` : "."} {pilot?.ready && "Puedes probar el reconocimiento experimental a continuación."}</p>}
    <p className="text-sm text-muted-foreground">Un administrador aprueba el nombre al revisar tu documento. Puedes elegir revisión manual sin usar el rostro.</p>
    {faceReady && !data?.consent && <><p className="text-sm text-muted-foreground">Para activar «Añadir mi rostro», revisa y guarda primero esta autorización específica.</p><details className="text-sm"><summary className="cursor-pointer py-2">Consentimiento biométrico (borrador: revisar con abogado)</summary><p className="py-2">{BIOMETRIC_CONSENT}</p></details>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={accepted} onChange={e => setAccepted(e.target.checked)} className="mt-1 h-5 w-5" />Autorizo específicamente el tratamiento facial descrito en el borrador.</label>
      <Button disabled={!accepted || busy} onClick={() => run(async () => { await apiRequest("POST", "/api/identity/consent", { version: CONSENT_VERSION, accepted: true }); })}>Guardar autorización</Button></>}
    <div className="flex flex-wrap gap-2">
      {available && (data?.consent || data?.enrolled) && <Button variant="outline" disabled={busy} onClick={() => run(async () => { stop(); await apiRequest("DELETE", "/api/identity/consent"); setAccepted(false); setMessage("Autorización revocada y plantilla eliminada."); })}>Revocar y eliminar plantilla</Button>}
    </div>
    {available && data.pendingApproval && <p role="status" className="rounded-xl bg-muted p-3 text-sm">Rostro registrado. La verificación de identidad queda pendiente de aprobación documental.</p>}
    {available && data.faceLogin?.ready && data.faceLogin.enrolled && !data.faceLogin.locked &&
      <p className="text-sm font-medium">Para entrar con tu rostro, elige «Rostro» en la pantalla de acceso.</p>}

    {available && pilot?.hasAuthorization && (!pilot.eligible || !pilot.consent) && (
      <Button variant="outline" disabled={busy} onClick={() => run(async () => {
        stop();
        await apiRequest("DELETE", "/api/identity/pilot/consent");
        setMessage("Autorización revocada y muestra piloto eliminada.");
      })}>Revocar y eliminar muestra piloto</Button>
    )}
    {available && pilot?.eligible && <div className="space-y-3 rounded-xl border border-amber-500/40 bg-amber-500/5 p-4">
      <div>
        <h3 className="text-base font-semibold">Prueba experimental de reconocimiento facial</h3>
        <p className="text-sm text-muted-foreground">
          Compara tu rostro con una muestra de tu cuenta. Sin calibración aprobada,
          <strong> tu identidad todavía no está validada</strong>. Esta prueba no concede insignias verificadas,
          no inicia sesión y no autoriza cambios sensibles.
        </p>
      </div>

      {!pilot.ready && <p role="status" className="text-sm text-foreground">
        El motor facial o la clave de cifrado no están configurados en el servidor. La prueba no puede ejecutarse todavía.
      </p>}

      {pilot.consent && <p className="text-xs text-muted-foreground">
        Muestra piloto: {pilot.enrolled ? `activa, se elimina como máximo en ${pilot.retentionDays} día(s)` : "sin enrolar"} ·
        umbral experimental {pilot.threshold ?? "—"} · modelo {pilot.model ?? "—"}
      </p>}
      {pilot.last && <p className="text-xs text-muted-foreground">
        Último resultado: distancia {pilot.last.distance ?? "—"} · luz {pilot.last.quality ?? "—"}% ·
        {" "}{new Date(pilot.last.at).toLocaleString("es-CO")}
      </p>}

      {!pilot.consent ? <>
        <p className="text-sm">{PILOT_CONSENT}</p>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" checked={pilotAccepted} onChange={e => setPilotAccepted(e.target.checked)} className="mt-1 h-5 w-5" />
          Autorizo esta prueba experimental y entiendo que no valida mi identidad.
        </label>
        <Button disabled={!pilot.ready || !pilotAccepted || busy} onClick={() => runPilot(async () => {
          await apiRequest("POST", "/api/identity/pilot/consent", { version: PILOT_CONSENT_VERSION, accepted: true });
        })}>Guardar autorización del piloto</Button>
      </> : <>
        <p className="text-sm">Sigue las flechas. La cámara enviará una imagen por posición automáticamente al mantener la cabeza quieta.</p>
        <div className="flex flex-wrap gap-2">
          <Button disabled={!pilot.ready || busy || !!step || !!pilotStep?.action} onClick={beginPilot}>
            {pilot.enrolled ? "Probar reconocimiento con cámara" : "Añadir mi rostro al piloto"}
          </Button>
          <Button variant="outline" disabled={busy} onClick={() => runPilot(async () => {
            stop();
            await apiRequest("DELETE", "/api/identity/pilot/consent");
            setPilotAccepted(false);
            setPilotMessage("Autorización del piloto revocada y muestra eliminada.");
          })}>Revocar y eliminar muestra piloto</Button>
        </div>
        {!cameraOpen && pilotStep?.quality && <p className="text-xs text-muted-foreground">{describeQuality(pilotStep.quality)} · distancia {pilotStep.distance ?? "—"} · resultado {pilotStep.result === "passed" ? "coincidencia" : "rechazado"}</p>}
      </>}
      <p role="status" aria-live="polite" className="text-sm break-words">{pilotMessage}</p>
    </div>}

    <div hidden={!cameraOpen} className={pilotStep?.action ? "relative grid grid-cols-1 grid-rows-[auto_auto_auto] scroll-my-16" : undefined}>
    <video ref={video} muted autoPlay playsInline aria-label="Cámara para verificar tu rostro" hidden={!cameraOpen} className={pilotStep?.action ? "col-start-1 row-start-2 h-[min(46dvh,340px)] w-full -scale-x-100 rounded-2xl bg-black object-contain" : "max-h-64 w-full -scale-x-100 rounded-xl bg-black object-contain"} />
    {cameraOpen && pilotStep?.action && <PilotGuide key={pilotStep.id} video={video} position={pilotStep.step ?? 0}
      retryHint={pilotStep.retry ? pilotStep.message : undefined} action={pilotStep.action} busy={busy} capture={capturePilot} stop={stop} />}
    </div>
    {cameraOpen && !step && !pilotStep?.action && <div className="space-y-2"><p className="text-sm text-muted-foreground">Esta vista previa permanece en tu dispositivo. El registro del rostro solo empieza después de guardar tu autorización y cuando el servicio esté disponible.</p><Button variant="outline" disabled={busy} onClick={stop}>Cerrar cámara</Button></div>}
    {cameraOpen && step && <FaceStep key={step.id} position={step.step} action={step.action} busy={busy}
      guide={step.message || guide} capture={capture} stop={stop} />}
    {!pilotStep?.action && <p role="status" aria-live="polite" className="text-sm break-words">{busy ? "Procesando en el servidor…" : message}</p>}
  </section>;
}
