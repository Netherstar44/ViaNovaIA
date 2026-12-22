// Tras compilar, servir solo en loopback y sustituir los datos de negocio con fixtures.
import { preview } from "vite";

const server = await preview({ preview: { host: "127.0.0.1", port: 5097, strictPort: true, open: false } });
try {
  process.env.QA_UI_BASE = "http://127.0.0.1:5097";
  process.env.QA_ANONYMOUS_RESPONSE = "401";
  await import("./e2e-role-navigation.mjs");
  process.env.QA_ANONYMOUS_RESPONSE = "null";
  await import("./e2e-role-navigation.mjs?null");
  await import("./e2e-public-profiles.mjs");
  await import("./e2e-route-payments.mjs");
} finally {
  server.httpServer.closeAllConnections();
  server.httpServer.close();
}
await import("./e2e-private-cache.mjs");
await import("./e2e-product-accessibility.mjs");
