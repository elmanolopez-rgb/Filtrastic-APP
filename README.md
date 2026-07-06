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
- **Operaciones (crear y asignar órdenes):** usuario `supervisor` · contraseña `supervisor` → `https://tu-app.onrender.com/admin.html`

## 4bis. Panel de Operaciones — administradores, técnicos e inventario

Solo pueden entrar cuentas con rol `GERENTE_OPERACIONES`, `JEFE_OPERACIONES` o `SUPERVISOR`
(tabla `supervisor`). **Se creó una cuenta de administrador raíz para Elvin**:

- Usuario: `elvin`  ·  Correo de partida: `elvin@filtrastic.com`  ·  Contraseña temporal: `Myd2py4z67q#xt`
- Cámbiale el correo real y la contraseña en cuanto entres (pestaña Administradores, o
  `UPDATE supervisor SET correo = '...' WHERE usuario = 'elvin';` directo en la base).

Desde el panel (`/admin.html`), con pestañas:

- **Órdenes** — todas las órdenes, filtrables por técnico y por estado (incluye la excepción `PENDIENTE`).
- **Nueva orden** — se crea y se asigna a un técnico; le llega notificación (interna + push) al instante.
- **Técnicos** — alta con nombre, teléfono, usuario/contraseña, **número de certificado, nivel
  (Junior/Senior/Master), tipo (interno/tercerizado) y empresa** si es tercerizado. Al abrir un
  técnico se le puede asignar su **mini-inventario** (material que trae consigo), eligiendo del
  catálogo SKU existente o dando de alta un código nuevo si todavía no existe.
- **Administradores** — cualquier cuenta de Operaciones puede crear otra (nombre, correo, usuario, contraseña, rol).
- **Notificaciones** — lo que le ha llegado a esa cuenta (orden completada, orden pendiente) + botón
  para activar notificaciones push en ese dispositivo, aunque el panel esté cerrado.

## 4ter. Excepción PENDIENTE, SMS al cliente y notificaciones push

- El técnico puede marcar una orden como **PENDIENTE** desde cualquier punto ya iniciado
  (en camino, en sitio, en ejecución, o pendiente de cierre), con un motivo obligatorio.
  Desde ahí puede **reanudar** hacia el punto donde se quedó.
- Al marcar **en camino** y **llegada**, se envía un SMS automático al teléfono del cliente
  (vía Twilio si configuras `TWILIO_*` en `.env`; si no, se simula en el log del servidor,
  para poder probar todo sin cuenta de Twilio).
- Al **asignar** una orden nueva, el técnico recibe notificación al instante. Al **completar**
  o **marcar pendiente** una orden, el/los administradores reciben notificación al instante.
  Estas notificaciones usan **Web Push (VAPID)** — llegan aunque la app esté cerrada, mientras
  el navegador tenga la sesión y el permiso concedidos. Actívalas una vez con:
  ```
  npm run generate-vapid
  ```
  y copia el resultado (`VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY`) a tu `.env` / Secrets de Render.
  Sin esto configurado, el resto de la app sigue funcionando normal; solo el push queda inactivo
  (las notificaciones internas se siguen guardando y se ven al entrar a la app).

## 4quater. Marca blanca (reusar esta app para otra operación)

Ya no hay ningún texto de marca fijo en el HTML. El nombre y color se leen de variables de
entorno (`APP_NAME`, `APP_COLOR` en `.env`) a través de `/api/config`, y se aplican tanto al
título de las pantallas como al `manifest.json` (nombre de instalación de la PWA).

## 4. Qué automatiza esta versión

- **Trazabilidad:** cada cambio de estado de una OT, cada checklist, foto, medición,
  consumo de material y firma queda registrado con marca de tiempo en PostgreSQL, y
  cada transición de estado se refleja automáticamente en `evento_timeline`.
- **Menor esfuerzo humano:** el técnico no necesita señal para trabajar — toda acción
  se guarda localmente y se sincroniza sola; el descuento de inventario (global y del
  mini-inventario del técnico) y las alertas de stock bajo son automáticos al sincronizar.
- **Autorización de funciones:** el login por token protege todos los endpoints (`/api/*`)
  excepto `/api/auth/login` y `/api/admin/login`; cada técnico solo ve y modifica sus
  propias órdenes, y solo cuentas de Operaciones pueden crear técnicos/administradores/órdenes.
- **Contraseñas con hash (bcrypt):** ya no se guardan en texto plano.

## 5. Estructura

```
filtrastic-app-tecnico/
├── server/
│   ├── routes/         → auth, admin, ordenes, checklist, evidencia, mediciones,
│   │                      inventario, firma, sync, push
│   ├── lib/             → sms.js (Twilio), push.js (Web Push/VAPID), notificar.js
│   └── middleware/auth.js
├── public/             → PWA técnico (index.html/app.js) + Panel (admin.html/admin.js)
│                          + branding.js + push-client.js + sw.js
├── migrations/         → 001_init.sql (base) + 002_ampliacion.sql (ampliación)
├── scripts/            → migrate.js (aplica todas las .sql en orden), generate-vapid.js
└── package.json
```

## 6. Fuera de alcance (queda pendiente si se necesita más adelante)

Facturación FEL, integración con WhatsApp/Wassenger, y un mapa en vivo de ubicación
del técnico (GPS en tiempo real) no están incluidos en esta ampliación.

## 7. Siguientes pasos sugeridos

- Configurar `TWILIO_*` para que el SMS al cliente salga de verdad (hoy se simula en el log si falta).
- Correr `npm run generate-vapid` y guardar las llaves en Secrets de Render para activar el push en producción.
- Cambiar el correo y la contraseña de la cuenta `elvin` apenas entres por primera vez.
- Reemplazar el guardado de fotos en disco local (`server/routes/evidencia.js`) por un bucket externo (S3, Replit Object Storage, etc.) si el volumen de fotos crece.
- Generar iconos reales de la marca para `public/icon-192.png` y `public/icon-512.png` (hoy son un placeholder).

