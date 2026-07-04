# Filtrastic — App Técnico (PWA offline-first)

Versión funcional (no mockup) de la app de técnicos de Filtrastic, construida según
`Arquitectura_APP_Filtrastic.docx`: Node.js + Express + PostgreSQL en el backend,
PWA offline-first con IndexedDB en el frontend.

> **Nota importante:** esta es una **aplicación web (PWA)**, no un archivo `.apk` nativo
> de Android — así lo define el propio documento de arquitectura ("PWA offline-first").
> Se instala desde el navegador ("Agregar a pantalla de inicio") y funciona sin conexión
> igual que una app nativa. Si en algún momento necesitas un `.apk` real para Play Store,
> se puede empaquetar esta misma PWA con Bubblewrap/TWA — es un paso aparte, dímelo y lo armamos.

## 1. Subir a GitHub

```bash
cd filtrastic-app-tecnico
git init
git add .
git commit -m "App técnico Filtrastic: backend Express + PostgreSQL, PWA offline-first"
git branch -M main
git remote add origin https://github.com/<tu-usuario>/<tu-repo>.git
git push -u origin main
```

## 2. Levantar en Replit

1. Importa el repo de GitHub en Replit ("Create Repl" → "Import from GitHub").
2. En la pestaña **Secrets** de Replit, agrega:
   - `DATABASE_URL` — si usas la base de datos PostgreSQL integrada de Replit, Replit la genera sola al crearla desde la pestaña "Database".
   - `SESSION_SECRET` — cualquier cadena larga y aleatoria.
3. Instala dependencias y aplica el esquema:
   ```bash
   npm install
   npm run migrate
   ```
4. Ejecuta:
   ```bash
   npm start
   ```
5. Replit expondrá una URL pública — ábrela desde el celular del técnico y usa "Agregar a pantalla de inicio" para instalarla como PWA.

## 3. Probar localmente

```bash
cp .env.example .env       # y completa DATABASE_URL con tu Postgres local
npm install
npm run migrate
npm run dev
```

Login de prueba (creado por la migración):
- **Técnico:** usuario `demo` · contraseña `demo` → `https://tu-app.onrender.com/`
- **Administrador (crea todo lo demás):** usuario `admin` · contraseña `Admin2026Seguro` → `https://tu-app.onrender.com/admin.html`

⚠️ Cambia la contraseña del administrador apenas puedas — la comparación de
contraseñas hoy es en texto plano (fase demo); antes de producción real,
reemplázala por bcrypt en `server/routes/admin.js` y `server/routes/auth.js`.

## 4bis. Panel de Operaciones — jerarquía de roles

- **ADMIN**: puede crear otras cuentas de Operaciones (`GERENTE_OPERACIONES`,
  `JEFE_OPERACIONES`, `SUPERVISOR`, u otro `ADMIN`) desde la pestaña
  "Administradores" — solo visible para este rol.
- **Cualquier rol de Operaciones** puede: registrar técnicos (con nivel
  Junior/Senior/Master, número de certificado, si es interno o tercerizado
  y para qué empresa), crear y asignar órdenes de trabajo, agregar materiales
  al catálogo (SKU) y asignar el mini-inventario que cada técnico trae consigo.
- Todas las órdenes de todos los técnicos son visibles para Operaciones en la
  pestaña "Órdenes", con línea de tiempo de cada hito (en camino, llegada,
  inicio de ejecución, pendiente o cierre) con su hora exacta.

## 4ter. Estado "Pendiente" (excepción)

Desde que el técnico marca "en camino" en adelante, puede dejar la orden como
**Pendiente** por cualquier motivo (lo escribe al momento). Operaciones ve el
motivo y la hora en la línea de tiempo. El técnico puede "Retomar" la orden
después: vuelve al paso de ejecución donde el checklist y las fotos ya
guardadas siguen disponibles.

## 4quater. Notificaciones push (sin costo, sin proveedor externo)

Se usan notificaciones **Web Push** del propio navegador (protocolo estándar,
gratis) para avisar:
- Al técnico, cuando se le asigna una nueva orden.
- A todos los administradores/supervisores activos, cuando una orden se
  completa o queda pendiente.
- Al propio técnico, como confirmación de esas dos acciones.

Estas notificaciones llegan **aunque la app esté cerrada**, mientras el
navegador conserve la sesión y el permiso de notificaciones concedido en ese
dispositivo (no requiere que la pestaña esté abierta, pero si el dispositivo
está completamente apagado no llegan hasta que vuelva a tener señal).

**Para activarlas, genera un par de llaves una sola vez:**
```bash
npm run generate-vapid
```
Copia el `VAPID_PUBLIC_KEY` y `VAPID_PRIVATE_KEY` que imprime y agrégalos
como variables de entorno en Render (pestaña **Environment** de tu Web
Service). Sin estas dos variables, la app sigue funcionando normal, solo que
las notificaciones quedan solo como historial en pantalla (pestaña
"Notificaciones" del panel), sin el push real del navegador.

## 4quinquies. Mensajes SMS/WhatsApp al cliente

Quedó fuera de esta versión a petición explícita — no está conectado ningún
proveedor. Si más adelante se quiere activar (por ejemplo con Twilio), los
puntos exactos donde hay que enganchar el envío son los cambios de estado a
`EN_CAMINO` y `EN_SITIO` en `server/routes/ordenes.js` y `server/routes/sync.js`.

## 4sexies. Nombre de la app (sin "Filtrastic" fijo en el código)

El nombre que se muestra en el login y en el título de la pestaña ahora sale
de una variable de entorno, no está escrito en el código:
```
APP_NOMBRE=Nombre de tu Empresa
```
Si no la defines, usa un nombre genérico por defecto. Esto permite reutilizar
este mismo proyecto para otro negocio sin tocar el código.

## 4. Qué automatiza esta versión

- **Trazabilidad:** cada cambio de estado de una OT, cada checklist, foto, medición,
  consumo de material y firma queda registrado con marca de tiempo en PostgreSQL, y
  cada transición de estado se refleja automáticamente en `evento_timeline`.
- **Menor esfuerzo humano:** el técnico no necesita señal para trabajar — toda acción
  se guarda localmente y se sincroniza sola; el descuento de inventario y las alertas
  de stock bajo son automáticos al sincronizar, sin pasos manuales adicionales.
- **Autorización de funciones:** el login por token protege todos los endpoints (`/api/*`)
  excepto `/api/auth/login`; cada técnico solo ve y modifica sus propias órdenes.

## 5. Estructura

```
filtrastic-app-tecnico/
├── server/            → Express (rutas, middleware de auth, conexión a Postgres)
├── public/             → PWA (HTML/CSS/JS + IndexedDB + service worker)
├── migrations/         → esquema SQL + datos semilla
├── scripts/migrate.js  → aplica migrations/001_init.sql
└── package.json
```

## 6. Fuera de alcance (según el documento de arquitectura)

Panel de Supervisor/Admin, facturación FEL, notificaciones push/WhatsApp y el
módulo de Técnicos Tercerizados quedan explícitamente fuera de este proyecto.

## 7. Siguientes pasos sugeridos

- Cambiar la comparación de contraseña en `server/routes/auth.js` por `bcrypt` antes de producción (hoy compara texto plano, suficiente solo para la fase demo).
- Reemplazar el guardado de fotos en disco local (`server/routes/evidencia.js`) por un bucket externo (S3, Replit Object Storage, etc.) si el volumen de fotos crece.
- Generar iconos reales de la marca para `public/icon-192.png` y `public/icon-512.png` (hoy son un placeholder con la letra "F").
