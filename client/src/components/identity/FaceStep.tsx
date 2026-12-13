import { useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, ScanFace } from "lucide-react";
import { Button } from "@/components/ui/button";

type Props = {
  position: number;
  action: string;
  busy: boolean;
  guide?: string;
  capture: () => void;
  stop: () => void;
};

// El video se refleja como un espejo. La imagen que recibe el servidor conserva
// su orientación original, por lo que la flecha se invierte respecto al yaw.
export function FaceStep({ position, action, busy, guide, capture, stop }: Props) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setReady(true), 350);
    return () => window.clearTimeout(timer);
  }, []);
  const Icon = action === "left" ? ArrowRight : action === "right" ? ArrowLeft : ScanFace;
  const instruction = action === "left" ? "Gira la cabeza hacia tu derecha"
    : action === "right" ? "Gira la cabeza hacia tu izquierda" : "Mira de frente";
  return (
    <div className="space-y-3 rounded-2xl bg-muted p-4">
      <div className="flex gap-1.5" aria-hidden>
        {[0, 1, 2, 3, 4].map(i =>
          <span key={i} className={`h-1.5 flex-1 rounded-full ${i < position ? "bg-primary-ink" : i === position ? "bg-primary" : "bg-foreground/15"}`} />
        )}
      </div>
      <div className="flex items-center gap-3" role="status">
        <Icon className="size-7 shrink-0 text-primary-ink" aria-hidden />
        <div><p className="text-xs text-muted-foreground">Paso {position + 1} de 5</p>
          <p className="font-semibold">{instruction}</p>
        </div>
      </div>
      <p className="text-sm text-muted-foreground">{guide || "Usa luz frontal y mantén el teléfono derecho."}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={busy || !ready} onClick={capture}>
          {busy ? "Comprobando…" : "Confirmar posición"}
        </Button>
        <Button type="button" variant="outline" disabled={busy} onClick={stop}>Cerrar cámara</Button>
      </div>
    </div>
  );
}
