# Identidad pública por alias: transición compatible

## Activo al desplegar el código

- El registro local conserva el correo en su campo privado y acepta nombres de usuario nuevos de 3 a 40 letras ASCII, cifras, puntos, guiones y guiones bajos. Un correo no es un nombre público.
- Las altas nuevas con Google web y Android generan un nombre de usuario aleatorio. No usan la dirección ni su parte local como nombre de usuario o nombre visible de respaldo.
- El inicio de sesión, cuentas existentes, enlaces históricos y relaciones internas conservan sus claves. No se renombra ninguna cuenta.

En los listados generales de servicios y productos, los campos históricos de proveedor dejan de mostrar identificadores con forma de correo. Los clientes deben admitir una cadena vacía. Se conservan los identificadores internos para reservas y propiedad. El texto de las nuevas recomendaciones de catálogo omite esos correos.

## Preparado, desactivado por defecto

`migrations/public-handles.sql` asigna a cada cuenta activa un alias opaco único. Agrega una columna y un índice sin cambiar las claves que identifican sesiones, pedidos o relaciones. Las cuentas nuevas reciben un alias por defecto una vez aplicada la migración.

Habilitar `PUBLIC_PROFILE_HANDLES_ENABLED=true` **solo** tras probar el SQL en una base aislada, verificar sesión y existencia de `social_blocks`, y acordar la ventana de despliegue. Con la opción apagada las rutas responden 404 sin consultar la base.

| Solicitud | Respuesta |
| --- | --- |
| `GET /api/public/me/handle` | Cuenta autenticada: `{ "handle": "vn_…"}`. El usuario se obtiene de la sesión, no del navegador. |
| `GET /api/public/profiles/:handle` | `{ "profile": { "handle": "vn_…", "displayName": "…" } }`. No incluye correo de acceso, contacto, identificador interno ni nombre de usuario. Rechaza cuentas eliminadas y respeta bloqueos del usuario con sesión. |

Activar el directorio también habilita `providerHandle` en `GET /api/services?category=hotel` y `provider_handle` en `GET /api/products`. Solo se comparte un alias válido de cuenta activa, o bien `null`. Los campos de login históricos de esos dos listados quedan vacíos con la opción activa. La ficha web de producto enlaza al perfil solo con un alias válido.

No se indexa ni se almacena en cachés compartidas este directorio. No permite enumerar, asignar ni cambiar alias. Un alias no es un secreto ni sustituye autorización.

## Prueba y traspaso a Android

1. Validar la migración dos veces en PostgreSQL de QA: solo se asigna una vez por cuenta activa existente; el alias no depende de su nombre ni correo; los alias resultan distintos y una alta nueva recibe uno automáticamente.
2. Con alias activos, una cuenta de QA consulta su alias autenticada, lo comparte y verifica el perfil con otra cuenta, con bloqueo y desde una sesión anónima.
3. En la web, `/profile` ofrece **Copiar enlace** solo si el directorio devuelve un alias válido. `/u/@vn_…` muestra una tarjeta de lectura con nombre y alias. Sin el directorio, la vista propia usa `/profile/preview` con sesión. Los enlaces anteriores del titular se sustituyen con `replace` usando su sesión. Las etiquetas de URL de perfil se omiten del HTML de la aplicación. Integrar también los dos endpoints en Android. Mostrar el alias para compartir y no construir URLs nuevas con `/u/<login>`. Google, sesiones, login manual y relaciones privadas siguen con el contrato actual. No se requiere compilar APK para desplegar las altas corregidas.
4. Antes de retirar campos de compatibilidad, migrar todos los enlaces y acciones sobre usuarios en web y Android: perfil, social, reseñas, taxi, mensajería y catálogo. El catálogo debe usar alias para presentación sin alterar las claves de propietario usadas en pedidos. Resolver enlaces históricos al lado del servidor, sin volver a mostrar el identificador privado.
5. Verificar la transición en ambas plataformas y desactivar el indicador si hay una regresión. La columna aditiva puede conservarse; no ejecutar una migración destructiva para revertir.

**Alcance:** la tarjeta web permite compartir alias. Las consultas por proveedor, las relaciones, los viajes históricos y los enlaces de terceros aún conservan el contrato anterior. Resolver correos ajenos mediante un buscador público facilitaría la enumeración de cuentas. La mitigación de altas nuevas no elimina los identificadores preexistentes de esos contratos. No anunciar P1 cerrado hasta completar y probar el corte de clientes.
