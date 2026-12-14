// Yaw is measured on the original stream. The preview is mirrored.
export function positionHint(action: string) {
  if (action === "left") return { direction: "right", text: "Gira hacia tu derecha" };
  if (action === "right") return { direction: "left", text: "Gira hacia tu izquierda" };
  return { direction: "center", text: "Mira de frente" };
}

export function stablePose(action: string, yaw: number, previous: number) {
  // Leave margin inside the server's pose limits for the smaller local model.
  const match = action === "center" ? Math.abs(yaw) < 0.09
    : action === "left" ? yaw < -0.24 && yaw > -0.60
    : action === "right" && yaw > 0.24 && yaw < 0.60;
  return match ? previous + 1 : 0;
}

let loading: Promise<any> | undefined;
export function loadPoseDetector() {
  const base = `${import.meta.env.BASE_URL}face-models/1.7.15`;
  return loading ??= (async () => {
    const face = await import(/* @vite-ignore */ `${base}/face-api.esm.js`);
    await Promise.all([face.nets.tinyFaceDetector, face.nets.faceLandmark68TinyNet]
      .map(net => net.isLoaded ? undefined : net.loadFromUri(base)));
    return face;
  })().catch(error => { loading = undefined; throw error; });
}
