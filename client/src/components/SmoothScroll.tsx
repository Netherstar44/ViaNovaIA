import { useLayoutEffect } from "react";
import { useLocation } from "wouter";

// El navegador gestiona los enlaces internos, el desplazamiento táctil y
// prefers-reduced-motion mediante CSS. Solo reiniciamos al cambiar de ruta.
export default function SmoothScroll() {
  const [path] = useLocation();
  useLayoutEffect(() => {
    if (!window.location.hash) window.scrollTo({ top: 0, behavior: "instant" });
  }, [path]);
  return null;
}
