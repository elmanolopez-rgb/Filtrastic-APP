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

## 4bis. Panel de Operaciones (crear y asignar órdenes de trabajo)

Solo pueden entrar cuentas con rol `GERENTE_OPERACIONES`, `JEFE_OPERACIONES` o `SUPERVISOR`
(tabla `supervisor` en la base de datos). Desde ahí se crea una orden de trabajo, se asigna
a un técnico activo, y esa orden aparece de inmediato en el dashboard de ese técnico en la
app principal — no requiere ningún paso manual adicional.

Para agregar más cuentas de Operaciones o más técnicos, la forma más simple sin usar Shell
es insertar filas directamente desde el **External Connection** de la base de datos en Render
(pestaña "Info" de tu base de datos → copia el External Database URL → conéctate con una
herramienta como TablePlus, DBeaver o pgAdmin) y ejecutar un `INSERT` similar al de la
migración (`migrations/001_init.sql`, sección de datos semilla).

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
