# ViaNova · cierre de QA P0–P6

Línea de base: `41da04d220484fef63070a92ac5f5d93e91784ab`. Alcance: [plan de pendientes](../../PLAN_CIERRE_PENDIENTES.md) y [matriz de QA](../../CHECKLIST_QA_VIANOVA.md). Se separa lo comprobado de lo preparado y lo que requiere una intervención externa. Ningún cambio borra datos, aplica migraciones de producción, configura secretos ni firma un APK.

## P0 · Pagos Wompi — en pausa

Se conserva el comportamiento anterior. La entrega no habilita cobros ni cambia llaves. Para retomar, usar únicamente llaves sandbox en el gestor de secretos y un comercio de prueba. El servidor debe fijar referencia, moneda y monto, validar el evento de Wompi y conciliar únicamente una transacción verificada, con idempotencia y sin confiar en la URL de retorno. Validar orden y reserva por separado, incluyendo estados pendientes, monto/moneda y duplicados, antes de evaluar operación comercial.

## P1 · Identidad pública — mitigación y transición preparadas

El alta local ya separa el correo del nuevo usuario; Google web y Android asignan un identificador que no deriva del correo. El login y las relaciones anteriores se mantienen. El alias opaco, sus endpoints mínimos y la migración aditiva se probaron con PostgreSQL temporal, incluidas dos aplicaciones consecutivas. Los endpoints están desactivados por defecto. El paso a alias en catálogo, perfiles, enlaces y APK sigue pendiente: [contrato y secuencia](../../public-handles.md).

## P2 · Registros QA — inventario preparado, sin modificaciones

`node scripts/inventory-qa-data.mjs --dry-run <manifiesto-privado.json>` acepta solo `userIds` y `serviceIds` exactos. Requiere `QA_INVENTORY_DATABASE_URL` explícita con un rol de lectura, hace un snapshot de solo lectura y devuelve conteos, no correos ni registros. No hay modo de aplicar, ni búsqueda por prefijo. Verificación: 3 pruebas de validación, consulta parametrizada y rechazo de modo de escritura. No se ejecutó contra datos reales. Para eliminar algo hace falta una lista de IDs aprobada, respaldo verificado y operación separada; el conteo no es un inventario exhaustivo de todas las dependencias.

## P3 · Dependencias — actualizado

Se actualizó `semver` en el lockfile, sin cambiar sus versiones mayores ni ExcelJS. Auditoría de producción: de 1 moderada, 0 altas y 0 críticas a **0 en todos los niveles** en esta ejecución. La prueba de exportación genera un XLSX y lo vuelve a abrir para verificar sus datos. Se conserva el gate `npm audit --omit=dev --audit-level=high`. El recuento del plan anterior es histórico.

## P4 · Rutas por rol

Navegación unificada para cada rol y URL directa sin renderizar contenido restringido mientras se comprueba la sesión. `/my-products` lleva a `/products?seccion=servicios` para proveedor o taxi; para otros roles con sesión, a `/settings`. Se conservan `/dashboard` para analíticas de administración y `/provider-dashboard` para enlaces existentes del APK. QA focal: 4 pruebas de la matriz y 13 recorridos Chromium con sesiones de prueba simuladas, los siete roles, anchos 360/768/1440 y cinco temas. Se conservan los controles del servidor; una redirección de UI no concede permisos.

## P5 · Rendimiento del perfil — verificado con datos sintéticos

Lecturas del perfil de datos en caliente: **5 → 1** sin sesión y **9 → 1** con sesión. En PostgreSQL temporal, 40 muestras por combinación y 20 ms de latencia simulada por consulta, la mediana pasó de **109,11 → 23,81 ms** sin sesión y **201,86 → 22,06 ms** para seguidor. Se verificaron paridad de respuesta, bloqueo, visibilidad de contactos, `no-store` y 404 de cuenta inexistente. Estas no son mediciones de producción y no incluyen arranque en frío. El índice propuesto es opcional y no se aplicó a producción. El borrado de cuentas queda sin cambios hasta comprobar integridad y retención en un entorno de QA representativo.

## P6 · Rendimiento y validación visual

Línea base: Vercel y Pages pasaron 5 comprobaciones HTTP públicas cada uno, incluida la salud de API y cabeceras de portada, con bundles distintos. El Worker histórico también respondió pero no es la URL canónica de Pages. El nuevo gate conserva un JSON por ejecución y exige el mismo SHA en frontend y API en los dos destinos; seis pruebas verifican, entre otros casos, el rechazo de una API sana que sirve otra revisión. Se compiló la función de Pages sin desplegarla. Un HTTP 200 no prueba paridad. Una vista previa de Pages aún puede dirigir la API a Vercel de producción si no se configura un upstream de QA; no declarar ese caso aprobado. Chromium: 15/15 combinaciones de cinco temas y tres anchos (360, 768 y 1440 px), sin desborde horizontal ni errores de página. Se verificaron dock táctil, navegación por teclado, movimiento reducido y panorama 2:1 sintético; no apareció el acceso 360° en una ficha sin panorama. Lighthouse móvil local, una corrida por ruta: accesibilidad 100/100 y CLS 0 en `/`, `/login` y `/explore`; LCP **6,29 / 4,84 / 7,07 s**, respectivamente. Estos números de laboratorio no certifican Core Web Vitals de producción; el LCP sigue teniendo margen de mejora. No se validó un Android/iOS físico. Ver [traspaso de Android](ANDROID.md).

## Criterio de publicación

QA integrado: TypeScript sin errores, 146/146 pruebas Node (incluye el gate de despliegues), 13/13 pruebas Python de TTS y auditoría de producción sin avisos. El script de build generó el servidor, el marcador de revisión y los artefactos SEO. Persisten avisos de tamaño de chunks, no errores de compilación.

- Ejecutar el typecheck, suite, build, auditoría y comprobar `dist/public/llms-full.txt`. Para entornos que no permiten el socket auxiliar de `tsx`, Node 22 admite `node --import tsx` para ejecutar la misma suite y el mismo script de build; conservar antes `npm run face:assets`.
- Comparar la revisión desplegada en **Vercel** y **Cloudflare** sobre el mismo SHA y distinguir la URL de Pages del Worker histórico. No dar homologación de hosting por un smoke test que solo confirmó salud.
- Mantener los resultados de QA sin datos de clientes, credenciales ni cargas de prueba privadas. No publicar ni modificar la app Android como parte de esta rama.
