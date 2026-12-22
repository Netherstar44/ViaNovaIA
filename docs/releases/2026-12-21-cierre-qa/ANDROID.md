# ViaNova · guía de integración Android

**Entrega del 22 de diciembre de 2026 para el responsable del APK.** El cambio entregado abarca web y API. Se conservan el código Android, las versiones y las firmas. No se compiló, firmó, instaló ni distribuyó una aplicación móvil en este ciclo.

## Preparar una prueba aislada

| Variante | Estado en Git | Conexión y alcance |
| --- | --- | --- |
| Kotlin en `android/native` | 1.1, código 2. Android ≥ 7 (API 24), compile y target 36. JDK 17, Android Gradle Plugin 8.13.2, Kotlin 2.2.10 y Node 22.23.4 para las guías. | Debug usa `com.vianova.app.nativepreview`. La base de release es `com.vianova.app`. Los cambios de la SPA no se incorporan a Kotlin automáticamente. |
| Capacitor en `android/app` | 1.0, código 1. API mínima 24, compile y target 36. | `com.vianova.app`. Este identificador coincide con el de release nativo. Conservar la instalación y los datos al comparar variantes. |

1. Usar el SHA completo del manifiesto y un entorno HTTPS de QA con base y cuentas sintéticas. Comprobar el marcador `/release-revision.json` de la web y la cabecera `X-ViaNova-Revision` de `/api/health` antes de pruebas que escriban datos. Para Pages confirmar `X-ViaNova-Proxy: qa`. Un proxy de solo salud es insuficiente.
2. **Kotlin** usa la constante `SITE` de `android/native/src/main/kotlin/com/vianova/app/Travel.kt`, actualmente dirigida al Vercel público. El responsable debe parametrizar el origen de debug y confirmar que peticiones, enlaces, redirecciones y cabecera Origin quedan en QA. En `Api.kt` las cookies viven en memoria. Se pierden al terminar el proceso. El navegador externo tiene otra sesión.
3. **Capacitor** requiere fijar `VITE_NATIVE_API_BASE` al origen aislado antes del build. Sin ese valor puede terminar en Pages público. Tras compilar la web, sincronizar con `npx cap sync android` y revisar el destino efectivo. Solo el cliente Capacitor usa el contrato `X-Client-Platform: capacitor` cuando procede. Conservar el almacenamiento protegido y enviar autorización exclusivamente a la API configurada.
4. No copiar cookies ni tokens al navegador, URL, telemetría o informes. Las variables del servidor, los secretos de firma, la conexión de datos y las credenciales de la pasarela nunca se empaquetan. Si la aplicación no puede alcanzar QA aislado, limitarse a fixtures locales.

## Contratos mínimos

Las rutas siguientes parten de la API de QA. Consumir JSON. Los códigos de estado prevalecen sobre indicaciones del navegador.

| Flujo | Contrato y comportamiento esperado |
| --- | --- |
| Alta y acceso | `POST /api/auth/register` recibe `username`, `email`, `password` y opcionalmente `name`. El nuevo usuario cumple `[A-Za-z0-9_.-]{3,40}`. El acceso anterior por correo sigue en `POST /api/auth/login` con `username` y `password`. En Google móvil enviar `idToken` a `POST /api/auth/google/mobile` únicamente con la integración de pruebas aprobada. |
| Sesión | Ante `requires2FA`, usar el `username` devuelto y el código de seis dígitos en `POST /api/auth/verify-2fa`. `GET /api/auth/me` admite 200 con `user: null`. Ante 401 renovar acceso y ante 403 respetar la restricción. Ante 423 o 429 detener reintentos. `POST /api/auth/logout` limpia la sesión. Descartar memoria de cuenta, historial de pagos y datos de perfil al cambiar de usuario. |
| Rutas web | Viajero nuevo con selección pendiente → `/select-role`. Viajero y hotel, restaurante, recreación o traducción → `/dashboard`. Taxi → `/taxi-dashboard`. Administrador → `/admin`. Para servicios de proveedor o taxi usar `/products?seccion=servicios`. `/my-products` sigue como alias y los demás usuarios con sesión llegan a `/settings`. Mantener `/provider-dashboard` para compatibilidad. |
| Perfil | Conservar `GET /api/social/users/:username/profile` para relaciones vigentes. El servidor deduce al visitante desde la sesión. Respetar `private, no-store`. Nunca añadir el login del visitante a la URL. Mantener separación entre acceso, nombre visible e identificador de propietario. |
| Alias | `PUBLIC_PROFILE_HANDLES_ENABLED` está apagada por defecto. Requiere migración aditiva revisada y `social_blocks`. Con sesión, `GET /api/public/me/handle` devuelve `{handle}`. `GET /api/public/profiles/:handle` devuelve `{profile:{handle,displayName}}`. Compartir solo `/u/@vn_…` con 32 dígitos hexadecimales minúsculos. Ante 404 o bloqueo ocultar el enlace y evitar reconstruirlo con correos. |
| Catálogo | `GET /api/services?category=hotel` entrega `services[].providerHandle` y `GET /api/products` entrega `products[].provider_handle`. Admitir null. Los campos antiguos de proveedor pueden llegar vacíos. Usar el ID del producto o servicio en sus operaciones. El alias solo permite navegar a la tarjeta pública. |
| Baja | `DELETE /api/user/account` exige sesión y la confirmación que corresponde a la cuenta. Ante 409 volver a autenticar y confirmar, sin repetir automáticamente. Para este traspaso, comprobar la interfaz con respuestas simuladas. |

## Pago de rutas

El comercio sigue en revisión. La implementación nativa actual delega operaciones avanzadas a la web. Antes de cualquier validación con el proveedor, el responsable del servidor debe verificar `PAYMENT_SANDBOX_MODE=true`, `WOMPI_ENABLE_LIVE=false`, origen de retorno aislado y configuración del sandbox. Este ciclo usó fixtures.

1. Consultar `GET /api/payments/config` con sesión. Aceptar checkout únicamente si `provider=wompi`, `mode=sandbox`, `hostedCheckout=true` y `sandbox=true`. En `unavailable` retirar el enlace. No admitir live en la variante QA.
2. Para una ruta propia ya trazada, `POST /api/payments/intents` con `{tripId,method:"wompi",idempotencyKey}`. Generar una clave por operación, por ejemplo un UUID, y reutilizarla tras desconexión. El 201 devuelve `{intent}`. Conservar la referencia de forma transitoria y asociada al titular. El servidor calcula COP, centavos y vencimiento.
3. Antes de abrir la URL, repetir las validaciones de `client/src/lib/route-payments.ts`. Exigir HTTPS, host exacto `checkout.wompi.co`, ruta `/p/`, firma de integridad presente, valores únicos que coincidan con la intención y vigencia sin expirar. Abrir en navegador externo. Nunca adjuntar credenciales de la aplicación al checkout.
4. Al volver a `/payments?reference=…&id=…` verificar el origen y la sesión. Un enlace de aplicación necesita asociación de dominio verificada. Sin asociación, permitir volver manualmente y actualizar historial. Enviar solo `{reference,transactionId}` a `POST /api/payments/reconcile`. Ante `pending` o 503 volver a consultar con los mismos datos. Ignorar cualquier estado o monto de la URL.
5. Leer `GET /api/payments/intents?tripId=…` → `{intents}` o `GET /api/payments/intents/:id` → `{intent}`. `sandbox_paid` significa aprobación de prueba. En `requires_review` detener el flujo y evitar segundos pagos. Ante 409 refrescar la intención vigente. `failed`, `expired` y `cancelled` cierran el enlace. El antiguo `sandbox-confirm` devuelve 410 con sesión. El webhook es exclusivo del servidor. El recibo de ruta no confirma reservas, órdenes ni viajes de taxi.

## Instalación y QA a cargo del responsable Android

Con el destino de debug confirmado y conservando la instalación anterior, ejecutar desde la raíz en PowerShell según [la guía nativa](../../../android/native/README.md).

```powershell
./android/gradlew.bat -p android/native testDebugUnitTest assembleDebug lintDebug
adb install -r android/native/build/outputs/apk/debug/ViaNovaNative-debug.apk
```

Comprobar que el nombre de salida coincide con el generado. Si hay conflicto de firma, paquete o versión, detener la actualización y conservar los datos. No desinstalar la app anterior ni forzar un downgrade.

- Probar arranque en frío, pérdida de proceso, modo avión, reconexión, dos cuentas sintéticas secuenciales, 2FA y cambio de rol. Ningún historial debe cruzar cuentas.
- Revisar TalkBack, fuente grande, teclado, temas, orientación, enlaces, mapa con permisos denegados, catálogo, cupos, guía offline y ficha con y sin panorama 2:1.
- Probar con fixtures el retorno antes del webhook, repetición, pago pendiente, cancelación, expiración y revisión. Verificar que un enlace antiguo no reabre el cobro. No guardar URLs completas.
- Registrar fecha, SHA de app y API, variante, versión, versión de Android, resultado por caso y SHA-256 del archivo si el responsable lo genera. Mantener fuera del informe datos de usuarios, trazas de sesión e identificadores del dispositivo.

**Pendiente** · QA en dispositivos físicos, integración móvil de alias y retorno, y comprobación de actualización compatible. La publicación en tiendas queda fuera de esta entrega.
