# ViaNova · informe de cierre P0–P6

**22 de diciembre de 2026 · Rama local de QA `chore/cierre-qa-vianova`.** La revisión reúne los cambios comprobados en laboratorio. No hay publicación acreditada. El comercio Wompi está en revisión, los alias siguen desactivados por defecto y los registros reales siguen intactos.

| Prioridad | Resultado en esta entrega | Pendiente para aceptar la operación |
| --- | --- | --- |
| P0 | Checkout y conciliación de rutas verificados con fixtures | Sandbox oficial, contención real, validación comercial |
| P1 | Altas, tarjeta por alias y listados generales protegidos | Corte de relaciones históricas, clientes antiguos y APK |
| P2 | Inventario de lectura validado en base temporal | IDs aprobados, respaldo, conciliación y limpieza autorizada |
| P3 | Auditoría de producción sin avisos y XLSX validado | Repetir en CI |
| P4 | Navegación probada por rol | Confirmación de UX y dispositivos |
| P5 | Menos consultas y baja transaccional en laboratorio | Permisos, concurrencia y p95 en QA representativa |
| P6 | Matriz visual, calendario y accesibilidad comprobados | LCP, equipos físicos y paridad entre hostings |

Partimos de `41da04d220484fef63070a92ac5f5d93e91784ab` y conservamos el candidato `7d8fb1711b1fb458aaa2ada4e46ba5dd65963441` y sus diez commits. Antes de integrar el trabajo de pagos se inspeccionaron el estado, el historial y las diferencias del checkout independiente. El respaldo privado de siete archivos quedó verificado mediante aplicación directa e inversa. SHA-256 del parche original `9609e66e3a427015a893bb0501b55ae89e2dd4b5b5b253bd5321606d4e72590c`. El bundle de la entrega contiene la versión revisada. El manifiesto externo fija el SHA final y el árbol exacto para evitar una referencia circular dentro del commit.

Se contrastaron el [plan original](../../PLAN_CIERRE_PENDIENTES.md), el [README](../../../README.md), la [matriz funcional](../../CHECKLIST_QA_VIANOVA.md) y la [lista de remediación](../../../CHECKLIST_REMEDIACION_SEGURIDAD_VIANOVA.md). Las cifras anteriores de datos y dependencias son históricas. El orden P0–P6 de este informe corresponde al plan y no sustituye la clasificación de severidad de seguridad.

## P0 · Pago de rutas por Wompi

**Antes.** Se podía ofrecer un enlace de prueba estático y había un control de confirmación manual. Faltaba probar la conciliación ante reintentos, sustitución de intentos y respuestas del proveedor.

**Cambio.** Sin configuración completa y uniforme se obtiene `unavailable`. El servidor fija la ruta, el titular, la moneda COP, los centavos, referencia y expiración de 30 minutos. Firma el [checkout hospedado](https://docs.wompi.co/docs/colombia/widget-checkout-web/) y limita el destino a `https://checkout.wompi.co/p/`. Solo la clave pública prevista por Wompi y la firma derivada forman parte del enlace. Los secretos permanecen en el servidor. Se comprueban las propiedades firmadas del [evento](https://docs.wompi.co/docs/colombia/eventos/) y la [transacción consultada al proveedor](https://docs.wompi.co/docs/colombia/seguimiento-de-transacciones/). El retorno del navegador aporta identificadores. El estado indicado en la URL carece de autoridad.

Se impide acreditar una referencia, importe, divisa o ambiente distinto. La reclamación del viaje y la creación del intento son atómicas. La conciliación actualiza recibo y viaje en la misma sentencia con unicidad por transacción y ambiente. Una aprobación tardía de un intento sustituido suspende el checkout pendiente del mismo ambiente y exige revisión. Un enlace ya abierto externamente puede terminar. Se conserva su recibo para revisión, sin prometer cancelación en Wompi. La revocación y los importes cambiados también requieren revisión. Se retiran la confirmación manual y la caché de retornos. Solo `sandbox_paid` representa una aprobación de prueba.

**QA posterior.** Diez escenarios PostgreSQL con transporte simulado verificaron propiedad, idempotencia, validación, eventos y retorno en distinto orden, expiración, aprobación tardía y reversión completa. Chromium pasó siete recorridos con respuestas locales, incluido el enlace de prueba de estructura válida sin abrirlo, consulta pendiente, reintento con la misma operación y ausencia de pago por URL. Otra prueba con service worker real confirmó purga de la caché anterior, ausencia de entradas de pagos y perfiles y conservación del shell. La conexión única de PGlite serializa consultas. No prueba contención entre sesiones independientes.

**Para validar con el proveedor.** El portal indica «Cuenta en estado de revisión». El titular completó su parte. No existe confirmación de activación comercial. En un entorno aislado, el responsable debe configurar mediante su gestor de secretos `WOMPI_PUBLIC_KEY`, `WOMPI_PRIVATE_KEY`, `WOMPI_INTEGRITY_SECRET` y `WOMPI_EVENTS_SECRET` del mismo sandbox, `PAYMENT_SANDBOX_MODE=true`, `WOMPI_ENABLE_LIVE=false` y `PUBLIC_URL` de QA. Registrar `/api/payments/wompi/webhook/test` para `transaction.updated`. Comprobar modo sandbox, proveedor y expiración, comparar el recibo con el panel de prueba y ensayar reintento, rechazo, anulación, duplicados y dos sesiones. Validar el índice de transacciones contra duplicados históricos antes del despliegue. Requiere responsable de conciliación, criterio de reembolso, controles de retención y autorización específica antes de producción. No se usaron llaves reales, checkout externo ni cobros. El alcance se limita a rutas. Órdenes, reservas y taxi requieren su propia validación.

## P1 · Separación de identidad y acceso

**Antes.** El usuario de acceso podía coincidir con un correo y reaparecer en enlaces y datos de proveedores. No se volvió a contar personas ni filas reales.

**Cambio.** Alta local con un usuario distinto del correo. Alta Google web y móvil con identificador aleatorio. La migración [public-handles.sql](../../../migrations/public-handles.sql) es aditiva. El directorio entrega un alias opaco y nombre visible, respeta bloqueos en ambos sentidos y omite el login, contacto e ID. La tarjeta compartida usa `/u/@vn_…`. Los enlaces anteriores del propio titular se sustituyen desde su sesión. El listado general de servicios y productos descarta identificadores con forma de correo aunque el directorio esté apagado. El texto nuevo del catálogo también los omite. Con el directorio activo se suprime el login en ambos listados y se ofrece el alias de la cuenta activa. Ver [contrato completo](../../public-handles.md).

**QA posterior.** Las siete pruebas iniciales de alias se conservaron. El conjunto focal ampliado pasó 14/14 con medios y catálogo. Se aplicó la migración dos veces en PostgreSQL temporal, se probó el catálogo con el esquema anterior y el nuevo, una cuenta eliminada y conservación de las claves de propietario. Chromium validó cinco recorridos de alias y el enlace de proveedor en las 15 combinaciones del producto.

**Pendiente.** La opción `PUBLIC_PROFILE_HANDLES_ENABLED` queda apagada. Requiere copia recuperable, migración ensayada, tabla de bloqueos y acuerdo para el cambio de clientes. Mantener el acceso anterior. Revisar búsquedas por proveedor, relaciones sociales, cuentas históricas, reseñas, chat, viajes y APK. Los enlaces de terceros antiguos siguen el contrato previo. No se habilitó un buscador público por correo. Desactivar la opción para revertir la lectura sin borrar la columna.

## P2 · Inventario de datos de prueba

**Antes.** Los conteos por prefijo del plan eran inconsistentes. No identifican registros autorizados.

**Cambio y QA.** El inventario acepta solo `userIds` y `serviceIds` exactos, valida el manifiesto y ejecuta una consulta parametrizada en transacción de solo lectura y aislamiento repetible. Devuelve 16 conteos de alcance y dependencias, entre ellas servicios sin imagen, cupos, reservas, comentarios, recorridos, paradas, pagos, roles y mensajes. Tres pruebas unitarias y una de PostgreSQL comprobaron rechazo de escritura, deduplicación, resultados estables y separación entre selección de usuarios y servicios.

**Pendiente.** Sin IDs aprobados y respaldo recuperable no se ejecuta sobre datos reales. El procedimiento futuro usa una conexión exclusiva de lectura en `QA_INVENTORY_DATABASE_URL` y `node scripts/inventory-qa-data.mjs --dry-run "$MANIFIESTO_PRIVADO"`. Revisar claves foráneas, conservación y huérfanos por separado. Cada eliminación requiere alcance aprobado, copia restaurada de prueba, transacción y comprobación posterior de catálogo y perfil. No hay modo `--apply`. No se eliminó ningún registro real.

## P3 · Dependencias e informes XLSX

El plan citaba ocho avisos moderados y el README reflejaba otra medición histórica. En la línea de trabajo anterior al ajuste quedaba una moderada de `semver`. Se actualizó el lockfile dentro de las versiones mayores existentes sin degradar ExcelJS. La auditoría de dependencias de producción del 22 de diciembre devolvió cero avisos en todos los niveles. `tests/analytics-export.test.ts` genera, abre y valida un libro XLSX. Se conserva `npm audit --omit=dev --audit-level=high` en CI y Pages. La auditoría corresponde al árbol de producción de ese día.

## P4 · Accesos y navegación por rol

**Antes.** Los destinos tras entrar, abrir un panel o visitar una ruta privada eran inconsistentes. **Ahora** la decisión se centraliza en `client/src/lib/role-home.ts`. La sesión se comprueba antes de mostrar contenido protegido. El servidor conserva la autoridad sobre rol y propiedad.

| Estado o rol | Destino |
| --- | --- |
| Sin sesión en ruta privada | `/login` |
| Viajero sin selección inicial | `/select-role` |
| Viajero, hotel, restaurante, recreación y traducción | `/dashboard` |
| Taxi | `/taxi-dashboard` |
| Administración | `/admin`, con acceso a analíticas desde `/dashboard` |

Se retuvo `/my-products` por compatibilidad. Para proveedores y taxi abre `/products?seccion=servicios`. Para el resto con sesión abre `/settings`. Se conserva `/provider-dashboard`. Cuatro pruebas de matriz y 13 escenarios Chromium por cada respuesta anónima (401 anterior y 200 con usuario nulo) cubren los siete roles, sesión demorada, enlaces directos y cinco temas. Falta la validación de uso en equipos físicos y la aceptación del mapa por producto.

## P5 · Perfil y baja de cuenta

El plan registraba unos 3 s de perfil y 4,3 s de baja en otro contexto. Para comparar el código bajo las mismas condiciones se usó PostgreSQL en memoria, 40 muestras por variante, datos sintéticos y 20 ms añadidos por viaje al almacén de datos. Las cifras siguientes son milisegundos de laboratorio.

| Caso | Llamadas antes → después | Mediana antes → después | p95 antes → después |
| --- | --- | --- | --- |
| Lectura de perfil anónimo en caliente | 5 → 1 | 105,56 → 21,93 | 133,69 → 23,31 |
| Lectura de perfil con seguidor | 9 → 1 | 189,72 → 21,76 | 254,11 → 22,73 |
| Baja por HTTP local | 23 → 5 | 509,17 → 123,77 | 598,37 → 152,08 |

Se preservó la serie anterior de perfil (medianas 105,37 → 21,94 y 190,15 → 21,90 ms) y baja (520,23 → 125,62 ms). La repetición de la baja sin latencia añadida dio 42,79 → 18,77 ms de mediana y 91,95 → 22,62 ms p95. No hubo errores en las muestras positivas. Las mediciones de perfil aíslan la lectura en caliente. La baja incluye la ruta HTTP y autenticación del fixture. No se extrapolan a producción ni a arranques en frío.

- Perfil conserva visibilidad de contactos y bloqueos y devuelve `private, no-store`, también en 404. `Server-Timing` separa `profile-read`. El índice de seguidores propuesto se probó en memoria sin DDL concurrente. No se aplicó a sistemas externos.
- La baja conserva la comprobación de contraseña o confirmación y reúne la limpieza en un lote transaccional. Comprueba titular y versión de fila bajo bloqueo, devuelve 409 ante cambios y mide `account-cleanup`. Se compararon instantáneas sintéticas de 27 tablas, referencias de terceros, cascadas, revocación de sesión y conservación de registros. Los errores de integridad y de disparador provocaron reversión completa.
- Pendiente verificar permisos y comportamiento de Neon con conexiones independientes y cuentas temporales autorizadas, retención legal y cuentas Google con hash generado. Verificar p95 de extremo a extremo por debajo de 800 ms en perfil y 1,5 s en baja, errores 5xx y latencias en frío. No usar cuentas reales para medir.

## P6 · Interfaz, calendario y tiempos de carga

En el calendario los botones de día medían 17 px y las flechas 18 px. Ahora miden al menos 32 px. En 75 muestras de texto de producto, precio, total y disponibilidad, 15 estaban por debajo de 4,5 de contraste. Tras el ajuste quedaron cero y el mínimo pasó de 1,50 a 4,89. Se midió texto calculado sobre el fondo predominante de cada recorte. Este muestreo no acredita toda la interfaz.

Chromium 158 pasó las 15 combinaciones de 360, 768 y 1440 px con claro, oscuro, atardecer, océano y bosque en la portada y otras 15 combinaciones en el producto. Se verificaron límites horizontales, buscador, dock, marca, navegación táctil y de teclado, movimiento reducido y panorama 2:1 sintético. La tarjeta sin panorama no ofrece esfera. Se mantuvo el tratamiento CSS. En el ensayo de portada `es-CO` se pasó de dos solicitudes externas bloqueadas a cero.

La precarga adaptable de AVIF se limita a la portada. En tres pares alternados con 412 × 823, DPR 1,75, gzip, red de 1600 kb/s y 150 ms de latencia, el LCP observado en navegador pasó de 4084, 3884 y 3600 ms a 3116, 3132 y 2920 ms. La mediana bajó de **3884 a 3116 ms**. Se pidió una sola imagen de portada y ninguna en login o catálogo. Esta comparación aislada usa un protocolo distinto del de Lighthouse.

| Ruta | Lighthouse móvil inicial → posterior | LCP inicial → posterior | Accesibilidad posterior | CLS posterior |
| --- | --- | --- | --- | --- |
| `/` | 65 → 64 | 5,20 → 5,97 s | 100 | 0 |
| `/login` | 50 → 69 | 6,96 → 4,93 s | 100 | 0 |
| `/explore` | 60 → 64 | 7,03 → 6,91 s | 100 | 0 |

Una ejecución local por ruta y versión, con respuestas de prueba. La portada fue más lenta en esta pasada de Lighthouse. El objetivo de accesibilidad de 95 se cumplió. El LCP sigue pendiente, en particular en Explorar. Revisar chunks de más de 500 kB, carga de la ruta y tiempos de renderizado, luego repetir en equipos físicos Android e iOS y con tráfico representativo. Ver [traspaso de Android](ANDROID.md).

## QA integrada y seguridad defensiva

Antes de la continuación figuraban 146 pruebas Node, incluido el control de despliegue, y 13 Python. En la rama integrada se comprobó lo siguiente.

| Comprobación | Resultado y evidencia |
| --- | --- |
| Node 22.23.4, TypeScript y build | Sin errores. Generación de SPA, servidor, SEO, `llms-full.txt` y marcador. Avisos de tamaño de chunks. |
| Node | 163/163 de aplicación, con 34 de seguridad incluidas, más 13/13 de despliegue. |
| PostgreSQL temporal | 23/23 adicionales, distribuidas en dos ejecuciones independientes con PGlite. |
| Python | 13/13 de voz. |
| Navegador | 26 recorridos por rol, 5 de alias, 7 de pago, caché activa, 15 de producto y 15 de portada. |
| Integración de despliegue en memoria | Cuatro casos, dos positivos y dos rechazos esperados. |

Las secciones 2, 3, 5–9 y 13 de la matriz funcional y 1.2–1.4, 1.6, 1.9–1.13, 2.5, 2.8–2.13 y 4 de remediación motivaron pruebas locales de sesión, rol, propiedad, CORS, CSRF, datos de pago, subidas, cabeceras, límites y caché. La verificación defensiva usa fixtures y regresiones existentes. No certifica todos los permisos de negocio ni auditoría completa. Quedan pendientes recorridos reales de segundo factor, correo, Google, reservas, órdenes, transporte, push, mapas, permisos en móvil, límites distribuidos, revisión de registros operativos y observación en los dos despliegues. Se conservan las casillas históricas sin marcar lo que no se ejecutó.

## Vercel y Cloudflare Pages

Se compararon los orígenes canónicos en paralelo mediante GET anónimos, sin cookies, escrituras ni datos de negocio. Las lecturas incluyen portada y cabeceras, catálogo, guía y canonical, login y noindex, y salud de API. El Worker histórico no forma parte de la evidencia de Pages.

| Hosting | 01:17 UTC | 11:01:06 UTC | 11:01:22 UTC | Entrada en el reintento | SHA acreditado en frontend / API |
| --- | --- | --- | --- | --- | --- |
| [Vercel](https://via-nova-ia.vercel.app) | 5/5 | 5/5 | 5/5 | `index-B130Je2B.js` | ninguno / ninguno |
| [Pages](https://vianova.pages.dev) | 5/5 | 4/5 | 5/5 | `index-2OrPnhGx.js` | ninguno / ninguno |

La segunda pasada tuvo timeout de portada en Pages y de los marcadores de ambos hosts. En el reintento los marcadores no acreditaron revisión. Las entradas diferentes por sí solas no determinan el commit. **Paridad sin acreditar**. Vercel registró éxito en la base remota. El job histórico 49187436971 omitió Pages por indisponibilidad del token en ese job. El estado actual de los secretos no se verificó.

El control nuevo exige el mismo SHA completo en ambos marcadores y cabeceras de salud, coincidencia de la entrada con su HTML, API sin caché y origen elegible. Solo cuando hay coincidencia consulta la sesión anónima y comprueba CORS. El simulador local aprobó 6/6 por destino en las parejas canónica y de QA. Rechazó el proxy limitado a salud (Pages 4/5) y el origen denegado (Pages 5/6). El proxy de preview bloquea el uso de producción para datos de negocio. Un origen para salud anónima obtenido del marcador permitido no habilita una API funcional.

## Publicación y reversión

Se confirmó identidad `Netherstar44`, destino `Netherstar44/ViaNovaIA`, base remota intacta y ausencia de la rama candidata remota durante la comprobación. Los commits locales usan la identidad de GitHub de la rama. El conector había devuelto 403 al crear un objeto y sigue sin mostrar una instalación accesible. El ensayo de push en seco encontró Git sin sesión de escritura. La sesión web no se transfirió a la terminal. No se concedieron permisos globales ni se tocó el proyecto administrado por terceros, configuración de cuentas, secretos ni `vercel.json`. Sin push, PR, merge ni publicación confirmada.

1. El titular puede habilitar una sesión limitada exclusivamente al repositorio con escritura de contenido y, para este lote que modifica un workflow, permiso de escritura de workflows. Usar el gestor seguro del entorno. No pegar tokens en chat, archivos, URL ni historial. Si solo hay autorización amplia, conservar el bundle local.
2. Antes del push, confirmar de nuevo identidad, destino y referencias. Si otra persona avanzó la rama o la base, detener la publicación y revisar la divergencia. Publicar exclusivamente `HEAD:refs/heads/chore/cierre-qa-vianova`, sin forzar ni fusionar. Esto puede iniciar vistas previas. Mantener desactivados cobros, migración de identidad y operaciones de datos. Separar su activación por lotes con QA propia.
3. El responsable del hosting debe confirmar credenciales de Pages en el job, preview inmutable de Vercel para el mismo SHA, datos de QA aislados, `BACKEND_URL` de Pages preview apuntando a esa API y `CORS_ALLOWED_ORIGINS` con ambos orígenes exactos. Sin esos requisitos o ante protección de la preview, dejar pendiente y conservar el informe del job. No eludir la protección.
4. Repetir el control remoto con las dos URLs de preview en cada lote. Aceptar solo `sameRevision: true`, los seis controles por host y recorridos de aplicación en un entorno de QA autorizado. Para revertir un cambio, preparar un commit inverso revisado en QA, repetir pruebas y verificar nuevamente ambos destinos. No reescribir historial ni eliminar columnas o registros.

## Reproducción local

Usar una copia limpia de la rama, sin configuración de producción. El ZIP guarda la lista de commits, el bundle incremental, los parches separados, resúmenes de evidencia y los scripts adicionales del laboratorio. Preparar Node 22, Python con las dependencias de las pruebas y Chromium. El CLI local de `tsx` encontró una restricción de IPC. Se usó el cargador de Node con los mismos globs y el mismo build, incluido el paso previo de assets.

```bash
npm ci --include=dev
npm run check
NODE_ENV=test node --import tsx --test tests/*.test.ts
node --test scripts/qa-deployments.test.mjs
python3 -m unittest discover -s tests -p 'test_*.py'
npm audit --omit=dev --audit-level=high
npm run face:assets
node --import tsx script/build.ts
test -s dist/public/llms-full.txt
EXPECTED_REVISION="$(git rev-parse HEAD)" node --import tsx scripts/qa-deployments-local.mjs
```

Los paquetes de prueba adicionales se instalaron en prefijos independientes para no alterar las dependencias de producción. Configurar las rutas absolutas con `PG_NUEVO` y `PG_PERF` apuntando al paquete `@electric-sql/pglite` en versiones 0.6.4 y 0.3.14, respectivamente. `PLAYWRIGHT_CORE_PATH` apunta a `playwright-core` 1.66.1 y `CHROMIUM_PATH` al ejecutable Chromium 158.

```bash
export NODE_ENV=test
PGLITE_PATH="$PG_NUEVO" node --import tsx --test tests/wompi-postgres.integration.mts tests/public-profiles.pg.test.mts tests/catalog-public.pg.test.mts
PGLITE_PATH="$PG_PERF" node --import tsx --test tests/account-deletion.pg.test.mts tests/profile-http.pg.test.mts tests/qa-inventory.pg.test.mjs
PGLITE_PATH="$PG_PERF" node --import tsx scripts/benchmark-profile.mts
PGLITE_PATH="$PG_PERF" ACCOUNT_BENCHMARK_SAMPLES=40 node --import tsx --test tests/account-deletion.pg.test.mts
node scripts/qa-browser-local.mjs
```

Una vez publicadas y autorizadas ambas vistas previas, fijar sus orígenes HTTPS exactos. El resultado queda por defecto en `release-qa/deployments.json`.

```bash
: "${URL_VERCEL_QA:?Falta el origen de Vercel de QA}"
: "${URL_PAGES_QA:?Falta el origen de Pages de QA}"
EXPECTED_REVISION="$(git rev-parse HEAD)" VERCEL_SITE_URL="$URL_VERCEL_QA" \
  CLOUDFLARE_SITE_URL="$URL_PAGES_QA" QA_WAIT_SECONDS=120 node scripts/qa-deployments.mjs
```
