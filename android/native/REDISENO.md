# VIANova Android · rediseño y salida de Capacitor

Punto de partida en Git `6e69289`. Este documento es un plan pendiente. Marcar una tarea solo con evidencia de ejecución. El primer entregable es una APK con el recorrido Inicio → búsqueda → ficha → IA → volver, antes de extender la estética a las demás pantallas.

## Diagnóstico y dirección visual

A 360 px la web abre con marca, paisaje de borde a borde, buscador y lugares. En Kotlin, `MainActivity.home()` encierra el paisaje en 264 dp, deja el buscador en otra pestaña y convierte categorías y guías en filas idénticas. La misma función `link()` representa acciones de cuenta, lugares y propuestas de IA. La ficha da más peso a “Volver” y al título que a la fotografía. Corregir primero la jerarquía y el recorrido.

Referencia viva en `client/src/pages/Home.tsx`, `client/src/index.css`, `client/src/styles/glass.css` y `client/src/components/MobileDock.tsx`. Comparar con la web móvil usando el mismo catálogo y tema. La foto editorial de Cocora pertenece a la portada. Cada negocio debe mostrar sus propios recursos o indicar que faltan. Revisar la discrepancia observada entre la ficha de Tatacoa y la foto de montañas nevadas con el responsable del catálogo. No alterar datos de producción.

## Primer corte · cinco commits revisables

- [ ] **01 · Base visual.** Conservar Kotlin y vistas nativas. Extraer de MainActivity el tema, tipografía, barra inferior y componentes de carga, vacío, error y reintento. Separar pantallas progresivamente. Reutilizar marca, icono alado y animación de inicio. Usar Poppins en títulos e Inter en lectura tras comprobar licencias y archivos locales. Probar 30/34 sp en portada, 22/28 en secciones, 16/24 en lectura. Márgenes de 16 dp, ritmo de 8 dp, áreas táctiles de 48 dp. Amarillo #FFBF00 con texto oscuro para la acción principal. Derivar claro, oscuro, sunset, ocean y forest de los tokens web. Evitar desenfoques, contenedores anidados y etiquetas redondeadas decorativas.
- [ ] **02 · Inicio.** Cabecera compacta con marca, tema, notificaciones y cuenta. Paisaje a todo el ancho con degradado de contraste, “Planifica tu viaje con VIANova” resaltando la marca, buscador “¿A dónde quieres ir?”, acceso secundario a la IA y crédito del lugar. Altura flexible según texto. Con 360 × 800 dp y fuente normal deben verse el buscador y el comienzo de “Lugares para descubrir”. Si hay varias portadas autorizadas, permitir avance, pausa y gesto. Sin avance automático con movimiento reducido.
- [ ] **03 · Descubrimiento.** Resolver la búsqueda desde Inicio en Explorar sin imponer la categoría hotel. Filtros en panel inferior, categorías con subrayado, listado fotográfico reciclable y mapa sincronizado con resultados que tengan coordenadas válidas. Mantener consulta, posición y filtros al volver. Comprobar acentos, resultados posteriores al primer lote, cambio rápido de categoría, desconexión y recuperación. Separar sin resultados de fallo de red.
- [ ] **04 · Ficha y guías.** Abrir con foto y flecha accesible sobre fondo contrastado. Debajo, nombre, ubicación, información real, medios disponibles y acción contextual. Guías con portada editorial y lectura sin conexión. Sugerencias por contexto, excluyendo la ficha actual. Probar un registro sin foto, uno con 3D y uno con 360°. Una sola acción de cierre por visor y soporte del botón Atrás.
- [ ] **05 · Asistente.** Usar el emblema propio, encabezado compacto, propuestas ligadas al destino y compositor fijo encima del teclado. Conservar el borrador y el lugar de origen al volver. Mostrar espera, cancelación y reintento sin duplicar mensajes. No mezclar historiales entre cuentas. Validar el recorrido completo en la APK antes de replicar componentes.

## Resto de la migración

| Orden | Trabajo | Evidencia para cerrar |
| --- | --- | --- |
| 06 | Cuenta y configuración. Perfil, temas, privacidad, sesión y segundo factor. Verificación facial solo en configuración. | Dos cuentas de prueba, sesión caducada, rotación, proceso terminado, cierre de sesión y cachés aisladas. |
| 07 | ViaSocial, comentarios, mensajes, avisos y publicación con selector multimedia del sistema. | Publicar accesible con teclado y barra inferior. Cancelar, reintentar y comprobar permisos denegados con datos de prueba. |
| 08 | Empresa, catálogo, alojamientos, calendario y sugerencias. Sustituir filas genéricas por tareas, fechas y disponibilidad. | Proveedor autorizado edita solo su oferta en entorno de prueba. Validar solapamientos y conflictos con el servidor. |
| 09 | Visores nativos y captura. Evaluar soporte glTF, texturas y proyección esférica antes de añadir dependencias. | Cuadrícula a −90°, 0°, +90°, panorama parcial, memoria liberada, giroscopio real, importación y cobertura de captura medida. |
| 10 | Piloto facial nativo con cámara, óvalo, flecha y avance al detectar pose. Reutilizar el contrato del servidor, consentimiento, alternativa manual y revocación. | Medir latencia y probar rechazo de foto estática, rostro distinto, caducidad y borrado. Mantener piloto separado de acceso y operaciones sensibles hasta calibración independiente, revisión legal y evaluación de suplantación. |
| 11 | Transporte de viajero y conductor, reservas, pagos y administración por rol. | Verificar viaje con identidad vigente, cancelación, pérdida de red, reserva concurrente, reintento sin cobro doble y permisos. Solo entorno de pruebas autorizado. |
| 12 | Inventario final de rutas de App.tsx frente a pantallas Kotlin y funciones de Capacitor. | Cada recorrido tiene prueba, responsable y estado. Validar actualización firmada, datos locales, enlaces, permisos y reversión antes de retirar el cliente anterior. |

## Cómo continuar

Leer AGENTS.md y las skills del área. Revisar el estado de Git y empezar por la primera casilla abierta. Trabajar en `android/native`, sin WebView ni cambios generales de framework. Mantener los enlaces al navegador identificados hasta reemplazar cada función. Justificar cualquier biblioteca por compatibilidad, mantenimiento y coste. No incluir APK, credenciales ni capturas privadas en Git.

Para cada corte guardar capturas comparables antes y después con datos autorizados. Medir arranque en frío, fotogramas lentos durante desplazamiento y memoria tras abrir y cerrar diez fichas en el mismo Android de gama media. Registrar modelo, versión, valores iniciales y finales. No extrapolar el emulador a rendimiento real. Probar 360, 768 y 1440 dp, modo horizontal, fuente al 200 %, TalkBack, animaciones desactivadas, teclado, red lenta y sin conexión. En pantallas amplias usar lista y detalle juntos cuando haya espacio.

Desde la raíz con JDK 17, SDK 36 y Node 22.23.4 en PowerShell 7:

```powershell
./android/gradlew.bat -p android/native testDebugUnitTest lintDebug assembleDebug
npm run check && npm test && npm run build
npm audit --omit=dev --audit-level=high
git diff --cached --check && gitleaks protect --staged --redact=100 --no-banner --no-color
```

Registrar por entrega el commit, pantallas verificadas, métricas, fallos pendientes y qué sigue abriendo el navegador. Ver [instalación y pruebas](README.md). Publicación en tienda, firma y sustitución de la app anterior requieren una decisión explícita.
