import { useEffect, useRef, useState, type RefObject } from "react";
import { ArrowLeft, ArrowRight, LoaderCircle, ScanFace } from "lucide-react";
import { Button } from "@/components/ui/button";
import { loadPoseDetector, positionHint, stablePose } from "./pilot-pose";

type Props = {
  video: RefObject<HTMLVideoElement | null>;
  retryHint?: string;
  action: string;
  position: number;
  busy: boolean;
  capture: (jpeg?: string) => void;
  stop: () => void;
};

export function PilotGuide({ retryHint, video, action, position, busy, capture, stop }: Props) {
  const [hint, setHint] = useState("Sigue la indicación y mantén la posición.");
  const [paused, setPaused] = useState(Boolean(retryHint));
  const [manual, setManual] = useState(false);
  const sent = useRef(false);
  const submit = useRef(capture);
  useEffect(() => { submit.current = capture; }, [capture]);
  const { direction, text } = positionHint(action);
  const Icon = direction === "right" ? ArrowRight : direction === "left" ? ArrowLeft : ScanFace;

  useEffect(() => {
    if (paused || busy || sent.current) return;
    let cancelled = false, streak = 0, lastTime = -1;
    let timer: number;
    const start = performance.now();
    const fallback = window.setTimeout(() => setManual(true), 2500);
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    const run = async () => {
      const face = await loadPoseDetector();
      const options = new face.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.55 });
      const tick = async () => {
        const node = video.current;
        if (cancelled || sent.current || !node || document.hidden) return;
        if (!ctx) throw Error();
        if (node.readyState >= 2 && node.videoWidth && node.currentTime !== lastTime) {
          lastTime = node.currentTime;
          const ratio = Math.min(1, 640 / Math.max(node.videoWidth, node.videoHeight));
          if (!canvas.width || canvas.width !== Math.round(node.videoWidth * ratio) || canvas.height !== Math.round(node.videoHeight * ratio)) {
            canvas.width = Math.round(node.videoWidth * ratio);
            canvas.height = Math.round(node.videoHeight * ratio);
          }
          ctx.drawImage(node, 0, 0, canvas.width, canvas.height);
          const faces = await face.detectAllFaces(canvas, options).withFaceLandmarks(true);
          if (cancelled || sent.current || document.hidden || video.current !== node) return;
          const result = faces.length === 1 ? faces[0] : null;
          if (!result || Math.min(result.detection.box.width, result.detection.box.height) < 120) {
            streak = 0;
            setHint(faces.length > 1 ? "Solo debe aparecer una persona." : "Acércate al óvalo y busca luz frontal.");
          } else {
            const points = result.landmarks.positions;
            const a = points[36], b = points[45], nose = points[30];
            const yaw = (nose.x - (a.x + b.x) / 2) / Math.max(1, Math.hypot(b.x - a.x, b.y - a.y));
            const tilted = Math.abs(Math.atan2(b.y - a.y, b.x - a.x)) > 0.23;
            streak = tilted ? 0 : stablePose(action, yaw, streak);
            setHint(tilted ? "Mantén la cabeza recta." : streak ? "Mantén la posición…" :
              direction === "center" ? "Vuelve al centro del óvalo." :
              Math.abs(yaw) >= 0.6 ? "Gira un poco menos." : "Sigue la flecha despacio.");
            if (streak >= 2 && performance.now() - start >= 400) {
              const jpeg = canvas.toDataURL("image/jpeg", 0.8).split(",")[1];
              sent.current = true;
              submit.current(jpeg);
              return;
            }
          }
        }
        if (!cancelled) timer = window.setTimeout(loop, 110);
      };
      const loop = () => void tick().catch(fail);
      loop();
    };
    const fail = () => {
      if (cancelled) return;
      setHint("Sigue la indicación y confirma la posición manualmente.");
      setManual(true);
    };
    void run().catch(fail);
    return () => { cancelled = true; clearTimeout(timer); clearTimeout(fallback); };
  }, [action, busy, direction, paused, video]);

  return <>
    <div aria-hidden className="pointer-events-none relative col-start-1 row-start-2 min-h-0 self-stretch overflow-hidden rounded-2xl">
      <div className="absolute left-1/2 top-1/2 h-[74%] aspect-[4/5] max-w-[70%] -translate-x-1/2 -translate-y-1/2 rounded-[50%] border-[3px] border-white/90 shadow-[0_0_0_100vmax_rgb(0_0_0/0.36)]" />
      <div className={`absolute grid size-12 place-items-center rounded-full bg-primary text-primary-foreground shadow-lg ${direction === "center" ? "bottom-2 left-1/2 -translate-x-1/2" : "top-1/2 -translate-y-1/2 " + (direction === "left" ? "left-2" : "right-2")}`}>
        {busy ? <LoaderCircle className="size-7 motion-safe:animate-spin" /> : <Icon strokeWidth={3} className="size-8 motion-safe:animate-pulse" />}
      </div>
    </div>
    <div className="relative col-start-1 row-start-2 flex self-start gap-1.5 p-2" aria-hidden>
      {[0, 1, 2, 3, 4].map(i => <span key={i} className={`h-1 flex-1 rounded-full ${i <= position ? "bg-primary" : "bg-white/50"}`} />)}
    </div>
    <div className="col-start-1 row-start-1 pb-2 text-center" role="status">
      <p className="text-xs font-semibold text-muted-foreground">Paso {position + 1} de 5</p>
      <p className="text-lg font-bold">{text}</p>
    </div>
    <div className="col-start-1 row-start-3 space-y-2 pt-2 text-center">
      <p className="text-sm" role="status">{busy ? "Comprobando posición…" : paused ? retryHint : hint}</p>
      <div className="flex flex-wrap justify-center gap-2">
        {paused && !busy && <Button type="button" onClick={() => setPaused(false)}>Reintentar posición</Button>}
        {!paused && manual && !busy && <Button type="button" onClick={() => {
          if (!sent.current) { sent.current = true; capture(); }
        }}>Confirmar posición</Button>}
        <Button type="button" variant="outline" disabled={busy} onClick={stop}>Cerrar cámara</Button>
      </div>
    </div>
  </>;
}
