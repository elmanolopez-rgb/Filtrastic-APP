-- Ampliación: administradores múltiples, ficha completa de técnico,
-- mini-inventario por técnico, estado PENDIENTE, notificaciones y push.
-- Ejecutar con: npm run migrate  (aplica todos los .sql en orden dentro de migrations/)

BEGIN;

-- ---------------------------------------------------------------------
-- 1. Administradores: correo para poder identificarlos e iniciar sesión
--    también por correo, y para poder crear más administradores.
-- ---------------------------------------------------------------------
ALTER TABLE supervisor ADD COLUMN IF NOT EXISTS correo TEXT UNIQUE;
ALTER TABLE supervisor ADD COLUMN IF NOT EXISTS creado_por INTEGER REFERENCES supervisor(id);
ALTER TABLE supervisor ADD COLUMN IF NOT EXISTS creado_en TIMESTAMP DEFAULT now();

-- ---------------------------------------------------------------------
-- 2. Ficha completa del técnico: certificación, nivel, empresa tercero.
-- ---------------------------------------------------------------------
ALTER TABLE tecnico ADD COLUMN IF NOT EXISTS numero_certificado TEXT;
ALTER TABLE tecnico ADD COLUMN IF NOT EXISTS nivel TEXT CHECK (nivel IN ('JUNIOR', 'SENIOR', 'MASTER'));
ALTER TABLE tecnico ADD COLUMN IF NOT EXISTS empresa_tercero TEXT; -- solo aplica si tipo = 'tercerizado'
ALTER TABLE tecnico ADD COLUMN IF NOT EXISTS creado_por INTEGER REFERENCES supervisor(id);
ALTER TABLE tecnico ADD COLUMN IF NOT EXISTS creado_en TIMESTAMP DEFAULT now();

-- ---------------------------------------------------------------------
-- 3. Mini-inventario por técnico: lo que el administrador le asigna,
--    con la opción abierta de agregar cualquier material/accesorio
--    (si el código SKU no existe todavía en inventario_item, se crea).
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tecnico_inventario (
  id SERIAL PRIMARY KEY,
  tecnico_id INTEGER NOT NULL REFERENCES tecnico(id),
  item_id INTEGER NOT NULL REFERENCES inventario_item(id),
  cantidad_asignada INTEGER NOT NULL DEFAULT 0, -- histórico: total que se le ha entregado
  cantidad_actual INTEGER NOT NULL DEFAULT 0,   -- lo que trae consigo ahora mismo
  asignado_por INTEGER REFERENCES supervisor(id),
  actualizado_en TIMESTAMP DEFAULT now(),
  UNIQUE(tecnico_id, item_id)
);

-- ---------------------------------------------------------------------
-- 4. Estado de excepción PENDIENTE: instalación/servicio no se pudo
--    completar por alguna razón (cliente ausente, falta de material, etc.)
-- ---------------------------------------------------------------------
ALTER TABLE orden_trabajo ADD COLUMN IF NOT EXISTS motivo_pendiente TEXT;

-- ---------------------------------------------------------------------
-- 5. Notificaciones internas (nueva orden asignada, orden cerrada o
--    puesta en pendiente) — se guardan aunque el destinatario no tenga
--    push configurado, para que las vea al entrar a la app.
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS notificacion (
  id SERIAL PRIMARY KEY,
  destinatario_tipo TEXT NOT NULL CHECK (destinatario_tipo IN ('tecnico', 'supervisor')),
  destinatario_id INTEGER NOT NULL,
  ot_id INTEGER REFERENCES orden_trabajo(id),
  titulo TEXT NOT NULL,
  cuerpo TEXT,
  leida BOOLEAN NOT NULL DEFAULT false,
  creado_en TIMESTAMP DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_notif_destinatario ON notificacion(destinatario_tipo, destinatario_id, leida);

-- ---------------------------------------------------------------------
-- 6. Suscripciones Web Push: para que lleguen notificaciones aunque
--    el técnico/supervisor no tenga la app abierta (mientras la sesión
--    del navegador siga instalada/iniciada). Estándar Web Push (VAPID),
--    funciona en Android/Chrome/Edge sin depender de Firebase.
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS push_subscripcion (
  id SERIAL PRIMARY KEY,
  destinatario_tipo TEXT NOT NULL CHECK (destinatario_tipo IN ('tecnico', 'supervisor')),
  destinatario_id INTEGER NOT NULL,
  endpoint TEXT UNIQUE NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  creado_en TIMESTAMP DEFAULT now()
);

-- ---------------------------------------------------------------------
-- 7. Contraseñas con hash real (bcrypt) en vez de texto plano.
--    Se re-hashean las cuentas demo de la 001 y se crea la cuenta de
--    administrador raíz solicitada (Elvin, rol GERENTE_OPERACIONES,
--    máximo nivel -- puede crear otros administradores).
--    Contraseña temporal asignada: Myd2py4z67q#xt  (pídele que la
--    cambie en cuanto entre; el correo es un valor de partida -- actualízalo
--    con tu correo real vía UPDATE supervisor SET correo = '...' WHERE usuario = 'elvin';)
-- ---------------------------------------------------------------------
UPDATE supervisor SET password_hash = '$2b$10$jFO96dsGU9bO738vXMIWUeoE1Hw41ojhq4Dh6TbzGQ3DgKnrbM5iS'
  WHERE usuario = 'supervisor' AND password_hash = 'supervisor';
UPDATE tecnico SET password_hash = '$2b$10$jFO96dsGU9bO738vXMIWUenImZjexRhGbTN0pusKb0sMasPKySBNe'
  WHERE usuario = 'demo' AND password_hash = 'demo';

INSERT INTO supervisor (nombre, usuario, correo, password_hash, rol, activo)
VALUES (
  'Elvin',
  'elvin',
  'elvin@filtrastic.com',
  '$2b$10$jFO96dsGU9bO738vXMIWUeSyWXTxAGKxOiTbwCElsKC7PbFfLVQ/i',
  'GERENTE_OPERACIONES',
  true
)
ON CONFLICT (usuario) DO NOTHING;

COMMIT;
