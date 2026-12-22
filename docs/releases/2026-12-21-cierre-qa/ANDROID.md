# Traspaso de ViaNova a Android

Esta entrega es web/API. **No cambia el paquete, firma, versionCode ni APK distribuido.** No reemplazar archivos publicados ni desinstalar una versión que conserva datos de prueba.

## Elegir la variante

- **Android nativo (Kotlin):** el proyecto vigente de prueba está en `android/native`. Usar [su guía de compilación](../../../android/native/README.md), JDK 17, Android SDK 36 y Node 22. El build debug se instala como `com.vianova.app.nativepreview`. No toma los assets de la SPA: una corrección web no aparece allí automáticamente.
- **Capacitor (cliente anterior):** usar la [guía de releases](../../RELEASES.md). Compilar `dist/public`, comprobar `VITE_NATIVE_API_BASE`, sincronizar con `npx cap sync android` y construir con la firma de la variante ya instalada. El valor de la API es público; nunca empaquetar secretos.

## Contratos y pruebas del APK

1. **Acceso y selección de rol:** con cuenta de QA autorizada, verificar registro, Google/2FA si corresponden, persistencia de sesión, cambio de rol, logout y enlaces directos. El nuevo registro local pide un usuario sin `@`; las cuentas existentes conservan su acceso. Enlazar `/products?seccion=servicios` para gestión web de servicios; conservar compatibilidad con `/my-products`.
2. **Perfil:** la respuesta del perfil histórico conserva su forma. Probar cuenta propia, cuenta ajena, bloqueo y logout; comprobar que no aparecen datos de otra cuenta al cambiar sesión. No enviar el identificador de login del visitante en la URL.
3. **Alias públicos:** feature flag apagada; no depender de rutas nuevas en el APK de producción. La transición app/web, los endpoints previstos y sus condiciones están en [el contrato de alias](../../public-handles.md). No confundir alias con una credencial ni sustituir el ID privado que usa el servidor para autorizar.
4. **Pagos:** no lanzar cobros ni presentar una reserva como pagada por volver del navegador. No añadir llaves privadas, firmas, control de confirmación ni cobros al cliente. Validar cualquier futuro retorno de Wompi consultando el estado al backend y usar primero sandbox.
5. **Equipo físico:** instalar una variante QA sin desinstalar la anterior, comprobar arranque en frío, Explorar/mapa, navegación y texto grande, enlaces, red lenta y reconexión. Probar también la apertura del flujo web desde el navegador integrado. No confundir la emulación de escritorio con Android físico.
6. **Entrega:** registrar commit, versión, variante, base de API, huella del certificado de firma y SHA-256 del APK. Probar instalación encima de la versión de la misma firma y documentar los límites que deja esta rama. Este informe no acredita una firma para Play Store.

No modificar producción, restablecer cuentas ni realizar movimientos de dinero para validar este traspaso.
