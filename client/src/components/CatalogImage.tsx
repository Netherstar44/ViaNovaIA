import { useState } from "react";

export function CatalogImage({ src, alt, className = "" }: { src?: string | null; alt?: string; className?: string }) {
  const [failed, setFailed] = useState<string>();
  const message = src ? "No se pudo cargar la foto" : "Sin fotografía publicada";
  return src && failed !== src ? <img onError={() => setFailed(src)} src={src} alt={alt ?? "Fotografía del servicio"} loading="lazy" decoding="async" className={className} />
    : <div role="img" aria-label={message} className={`flex items-center justify-center bg-secondary text-muted-foreground ${className}`}><span className="px-3 text-center text-sm">{message}</span></div>;
}
