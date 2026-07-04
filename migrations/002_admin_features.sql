-- 002 — Jerarquía de administradores, técnicos extendidos, catálogo SKU,
-- estado PENDIENTE con motivo, notificaciones push.
-- Se ejecuta junto con 001_init.sql vía "npm run migrate".

BEGIN;

-- Rol ADMIN: puede crear otros administradores/supervisores y técnicos.
ALTER TABLE supervisor DROP CONSTRAINT IF EXISTS supervisor_rol_check;
ALTER TABLE supervisor ADD CONSTRAINT supervisor_rol_check
  CHECK (rol IN ('ADMIN', 'GERENTE_OPERACIONES', 'JEFE_OPERACIONES', 'SUPERVISOR'));
ALTER TABLE supervisor ADD COLUMN IF NOT EXISTS correo TEXT;
ALTER TABLE supervisor ADD COLUMN IF NOT EXISTS creado_por INTEGER REFERENCES supervisor(id);

-- Datos extendidos del técnico
ALTER TABLE tecnico ADD COLUMN IF NOT EXISTS numero_certificado TEXT;
ALTER TABLE tecnico ADD COLUMN IF NOT EXISTS nivel TEXT CHECK (nivel IN ('JUNIOR', 'SENIOR', 'MASTER'));
ALTER TABLE tecnico ADD COLUMN IF NOT EXISTS empresa_nombre TEXT; -- si es tercerizado y trabaja para una empresa
ALTER TABLE tecnico ADD COLUMN IF NOT EXISTS correo TEXT;
ALTER TABLE tecnico ADD COLUMN IF NOT EXISTS creado_por INTEGER REFERENCES supervisor(id);

-- Catálogo maestro de materiales (SKU) — libre para agregar más ítems desde el panel de administración
ALTER TABLE inventario_item ADD COLUMN IF NOT EXISTS subcategoria TEXT;
ALTER TABLE inventario_item ADD COLUMN IF NOT EXISTS uso_principal TEXT;

-- Mini-inventario asignado a cada técnico (lo que trae consigo en campo)
CREATE TABLE IF NOT EXISTS tecnico_inventario (
  id SERIAL PRIMARY KEY,
  tecnico_id INTEGER NOT NULL REFERENCES tecnico(id),
  item_id INTEGER NOT NULL REFERENCES inventario_item(id),
  cantidad_asignada INTEGER NOT NULL DEFAULT 0,
  asignado_por INTEGER REFERENCES supervisor(id),
  actualizado_en TIMESTAMP DEFAULT now(),
  UNIQUE(tecnico_id, item_id)
);

-- Estado PENDIENTE: excepción para dejar una instalación pendiente por cualquier razón
ALTER TABLE orden_trabajo ADD COLUMN IF NOT EXISTS motivo_pendiente TEXT;
-- Marcas de tiempo explícitas de cada hito, para reportes rápidos sin recorrer evento_timeline
ALTER TABLE orden_trabajo ADD COLUMN IF NOT EXISTS hora_en_camino TIMESTAMP;
ALTER TABLE orden_trabajo ADD COLUMN IF NOT EXISTS hora_en_sitio TIMESTAMP;
ALTER TABLE orden_trabajo ADD COLUMN IF NOT EXISTS hora_inicio_ejecucion TIMESTAMP;
ALTER TABLE orden_trabajo ADD COLUMN IF NOT EXISTS hora_pendiente TIMESTAMP;
ALTER TABLE orden_trabajo ADD COLUMN IF NOT EXISTS hora_cierre TIMESTAMP;

-- Suscripciones a notificaciones push del navegador (Web Push), por técnico o por administrador.
-- Permite avisar aunque la app esté cerrada, mientras la sesión siga activa en ese dispositivo.
CREATE TABLE IF NOT EXISTS push_subscription (
  id SERIAL PRIMARY KEY,
  destinatario_tipo TEXT NOT NULL CHECK (destinatario_tipo IN ('tecnico', 'supervisor')),
  destinatario_id INTEGER NOT NULL,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  creado_en TIMESTAMP DEFAULT now()
);

-- Bitácora de notificaciones (para mostrar un historial en pantalla, además del push del navegador)
CREATE TABLE IF NOT EXISTS notificacion (
  id SERIAL PRIMARY KEY,
  destinatario_tipo TEXT NOT NULL CHECK (destinatario_tipo IN ('tecnico', 'supervisor')),
  destinatario_id INTEGER NOT NULL,
  ot_id INTEGER REFERENCES orden_trabajo(id),
  tipo TEXT NOT NULL,      -- NUEVA_ORDEN | ORDEN_COMPLETADA | ORDEN_PENDIENTE
  mensaje TEXT NOT NULL,
  leido BOOLEAN DEFAULT false,
  creado_en TIMESTAMP DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_notif_destinatario ON notificacion(destinatario_tipo, destinatario_id, leido);
CREATE INDEX IF NOT EXISTS idx_tecnico_inv_tecnico ON tecnico_inventario(tecnico_id);

-- Primer administrador de la operación (puede crear más administradores/supervisores y técnicos)
INSERT INTO supervisor (nombre, usuario, correo, password_hash, rol, activo)
VALUES ('Administrador Principal', 'admin', 'admin@tuempresa.com', 'Admin2026Seguro', 'ADMIN', true)
ON CONFLICT (usuario) DO NOTHING;

-- Catálogo SKU inicial (extracto representativo de IT-05; se puede seguir agregando desde el panel)
INSERT INTO inventario_item (codigo, nombre, categoria, subcategoria, unidad, uso_principal, stock_actual, stock_minimo) VALUES
  ('FIL-MEM-0001', 'Membrana ultrafiltración 0.01 micras (cartucho)', 'Filtración', 'MEM', 'PZA', 'Sistemas de filtración', 10, 3),
  ('FIL-MEM-0002', 'Membrana ósmosis inversa 75 GPD', 'Filtración', 'MEM', 'PZA', 'Sistemas de filtración', 10, 3),
  ('FIL-MEM-0003', 'Membrana ósmosis inversa 100 GPD', 'Filtración', 'MEM', 'PZA', 'Sistemas de filtración', 10, 3),
  ('FIL-MEM-0004', 'Membrana ósmosis inversa 200 GPD', 'Filtración', 'MEM', 'PZA', 'Sistemas de filtración', 5, 2),
  ('FIL-CAR-0001', 'Cartucho sedimento 10" 5 micras', 'Filtración', 'CAR', 'PZA', 'Sistemas de filtración', 40, 10),
  ('FIL-CAR-0002', 'Cartucho sedimento 10" 1 micra', 'Filtración', 'CAR', 'PZA', 'Sistemas de filtración', 30, 10),
  ('FIL-CAR-0003', 'Cartucho carbón activado 10" bloque', 'Filtración', 'CAR', 'PZA', 'Sistemas de filtración', 30, 8),
  ('FIL-CAR-0004', 'Cartucho carbón activado 10" granular', 'Filtración', 'CAR', 'PZA', 'Sistemas de filtración', 20, 5),
  ('FIL-CAR-0009', 'Carcasa portafiltro 10"', 'Filtración', 'CAR', 'PZA', 'Sistemas de filtración', 15, 5),
  ('FIL-CAR-0010', 'Carcasa portafiltro Big Blue 20"', 'Filtración', 'CAR', 'PZA', 'Sistemas de filtración', 8, 2),
  ('FIL-TAN-0001', 'Tanque de presión 3.2 galones', 'Filtración', 'TAN', 'PZA', 'Sistemas de filtración', 10, 3),
  ('FIL-TAN-0002', 'Tanque de presión 10 galones', 'Filtración', 'TAN', 'PZA', 'Sistemas de filtración', 5, 2),
  ('FIL-LLA-0001', 'Llave de grifo acero inox (grifo de salida filtro)', 'Filtración', 'LLA', 'PZA', 'Sistemas de filtración', 15, 5),
  ('CNX-PF-0001', 'Conector recto push fit 1/4" x 1/4"', 'Conexiones', 'PF', 'PZA', 'Conexiones de tubería', 60, 15),
  ('CNX-PF-0002', 'Conector recto push fit 3/8" x 3/8"', 'Conexiones', 'PF', 'PZA', 'Conexiones de tubería', 60, 15),
  ('CNX-PF-0004', 'Codo 90° push fit 1/4"', 'Conexiones', 'PF', 'PZA', 'Conexiones de tubería', 40, 10),
  ('CNX-PF-0005', 'Codo 90° push fit 3/8"', 'Conexiones', 'PF', 'PZA', 'Conexiones de tubería', 40, 10),
  ('CNX-PF-0006', 'Tee push fit 1/4" x 1/4" x 1/4"', 'Conexiones', 'PF', 'PZA', 'Conexiones de tubería', 30, 8),
  ('CNX-PF-0011', 'Conector push fit a rosca macho 1/4" x 1/4" NPT', 'Conexiones', 'PF', 'PZA', 'Conexiones de tubería', 30, 8),
  ('VAL-B4-0001', 'Válvula de paso 1/4"', 'Válvulas', 'B4', 'PZA', 'Control de flujo / presión', 20, 5),
  ('VAL-B4-0003', 'Válvula check 1/4"', 'Válvulas', 'B4', 'PZA', 'Control de flujo / presión', 20, 5),
  ('VAL-B4-0005', 'Válvula solenoide 12V 1/4" NC', 'Válvulas', 'B4', 'PZA', 'Control de flujo / presión', 10, 3),
  ('VAL-B2-0001', 'Válvula de paso de 3/8"', 'Válvulas', 'B2', 'PZA', 'Control de flujo / presión', 20, 5),
  ('VAL-B2-0002', 'Válvula check 3/8"', 'Válvulas', 'B2', 'PZA', 'Control de flujo / presión', 20, 5),
  ('MAN-PE-0001', 'Manguera polietileno 1/4" (metro)', 'Manguera Filtración', 'PE', 'ML', 'Conexión equipos filtración', 100, 20),
  ('MAN-PE-0002', 'Manguera polietileno 3/8" (metro)', 'Manguera Filtración', 'PE', 'ML', 'Conexión equipos filtración', 100, 20),
  ('ELE-BOM-0001', 'Bomba booster para OR 24V', 'Eléctrico', 'BOM', 'PZA', 'Automatización / medición', 5, 2),
  ('ELE-FUE-0001', 'Fuente poder 12V DC 2A', 'Eléctrico', 'FUE', 'PZA', 'Automatización / medición', 8, 2),
  ('ELE-FUE-0002', 'Fuente poder 24V DC 2A', 'Eléctrico', 'FUE', 'PZA', 'Automatización / medición', 8, 2),
  ('ELE-UV-0001', 'Lámpara UV entrada/salida 1/4" con sensor de flujo', 'Eléctrico', 'UV', 'PZA', 'Automatización / medición', 5, 2),
  ('HER-SEL-0001', 'Cinta teflón 1/2" (rollo)', 'Herramientas', 'SEL', 'RLL', 'Instalación / campo', 20, 5),
  ('HER-SEL-0003', 'Pegamento PVC 1/8"', 'Herramientas', 'SEL', 'PZA', 'Instalación / campo', 15, 5),
  ('HER-FIJ-0001', 'Soporte pared para carcasas (par)', 'Herramientas', 'FIJ', 'PAR', 'Instalación / campo', 15, 5),
  ('HER-MED-0001', 'Medidor TDS/conductividad/salinidad/PH de bolsillo', 'Herramientas', 'MED', 'PZA', 'Instalación / campo', 6, 2),
  ('HER-MED-0002', 'Medidor de cloro libre de bolsillo', 'Herramientas', 'MED', 'PZA', 'Instalación / campo', 6, 2),
  ('CON-ETI-0002', 'Etiqueta de mantenimiento con fecha (rollo x100)', 'Consumibles', 'ETI', 'RLL', 'Empaque / identificación', 10, 3),
  ('CON-BRI-0001', 'Brida de seguridad plástica (tie wrap) 20cm x100', 'Consumibles', 'BRI', 'PKT', 'Instalación / campo', 10, 3)
ON CONFLICT (codigo) DO NOTHING;

COMMIT;
