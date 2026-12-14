# VIANova para Android · versión de prueba

Abre `android/native` en Android Studio o ejecuta estos comandos desde la raíz en PowerShell. Usa JDK 17, Android SDK 36 y Node 22.23.4 para generar las guías desde el contenido web. Gradle reutiliza el wrapper del proyecto y copia los recursos de marca. La APK se ejecuta sin Node, WebView ni Capacitor.

```powershell
./android/gradlew.bat -p android/native testDebugUnitTest assembleDebug lintDebug
adb install -r android/native/build/outputs/apk/debug/ViaNovaNative-debug.apk
```

La variante debug se instala junto a la aplicación anterior como `com.vianova.app.nativepreview` y requiere Android 7 o posterior. La aplicación usa la API pública de VIANova en Vercel. Las publicaciones y mensajes enviados son reales. Usa una cuenta de pruebas autorizada.

## Recorrido de prueba

1. Abre la app en frío. El logo y las letras aparecen en secuencia. Con las animaciones del sistema desactivadas se entra directamente al inicio.
2. Abre una guía sin conexión. Reconecta, entra a Explorar, filtra por categoría y busca sin tildes. Abre una ficha y comprueba las sugerencias, la dirección y los medios publicados.
3. Cambia el tema del sistema. Revisa el teclado con la IA y el botón de publicación de ViaSocial. Comprueba TalkBack y texto grande en un teléfono real.
4. Con dos cuentas de prueba, valida registro, acceso, segundo factor cuando corresponda, comentarios, mensajes, notificaciones e historial de viajes. Cierra sesión y comprueba que la segunda cuenta no ve conversaciones de la primera.

## Límites de la migración

Consulta el [plan de rediseño y migración por entregas](REDISENO.md).

Las cookies se mantienen en memoria y se pierden al terminar el proceso. El navegador usa su propia sesión. Los visores 3D y 360°, el piloto facial en Configuración, la subida multimedia y la gestión avanzada del proveedor siguen en la web. La administración y las operaciones de transporte, reservas y pagos todavía requieren el cliente anterior o la web. Conserva la versión anterior durante la validación. Esta compilación de depuración no está firmada para distribución en tiendas.
