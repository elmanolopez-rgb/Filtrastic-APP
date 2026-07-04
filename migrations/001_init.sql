-- Filtrastic App Técnico — esquema inicial
-- Ejecutar con: psql $DATABASE_URL -f migrations/001_init.sql
-- o con: npm run migrate

BEGIN;

-- Usuarios que pueden crear y asignar órdenes de trabajo.
-- Roles permitidos: GERENTE_OPERACIONES | JEFE_OPERACIONES | SUPERVISOR
CREATE TABLE IF NOT EXISTS supervisor (
  id SERIAL PRIMARY KEY,
  nombre TEXT NOT NULL,
  usuario TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  rol TEXT NOT NULL CHECK (rol IN ('GERENTE_OPERACIONES', 'JEFE_OPERACIONES', 'SUPERVISOR')),
  activo BOOLEAN DEFAULT true
);

CREATE TABLE IF NOT EXISTS tecnico (
  id SERIAL PRIMARY KEY,
  nombre TEXT NOT NULL,
  telefono TEXT,
  certificacion TEXT,
  tipo TEXT NOT NULL DEFAULT 'interno', -- interno | tercerizado
  empresa_tercero_id INTEGER NULL,
  usuario TEXT UNIQUE,
  password_hash TEXT,
  activo BOOLEAN DEFAULT true
);

CREATE TABLE IF NOT EXISTS orden_trabajo (
  id SERIAL PRIMARY KEY,
  numero TEXT UNIQUE NOT NULL,          -- ej. FL-2025-047
  titulo TEXT NOT NULL,
  tipo_servicio TEXT NOT NULL,          -- Instalación | Mantenimiento
  sector TEXT NOT NULL,                 -- HOGAR | COMERCIO | EMPRESA
  cliente_nombre TEXT NOT NULL,
  cliente_contacto TEXT,
  cliente_telefono TEXT,
  direccion TEXT,
  lat NUMERIC, lng NUMERIC,
  programado_para TIMESTAMP,
  duracion_estimada_min INTEGER,
  prioridad TEXT,                       -- ALTA | MEDIA | URGENTE
  estado TEXT NOT NULL DEFAULT 'ASIGNADA',
  tecnico_id INTEGER REFERENCES tecnico(id),
  creado_por INTEGER REFERENCES supervisor(id),
  sistema_equipo TEXT,
  descripcion TEXT,
  notas TEXT,
  creado_en TIMESTAMP DEFAULT now(),
  actualizado_en TIMESTAMP DEFAULT now()
);

-- Compatibilidad con bases de datos ya desplegadas antes de que existiera
-- la tabla supervisor: agrega la columna si orden_trabajo ya existía.
ALTER TABLE orden_trabajo ADD COLUMN IF NOT EXISTS creado_por INTEGER REFERENCES supervisor(id);

CREATE TABLE IF NOT EXISTS checklist_respuesta (
  id SERIAL PRIMARY KEY,
  ot_id INTEGER REFERENCES orden_trabajo(id),
  item_codigo TEXT NOT NULL,            -- c1, c2...
  seccion TEXT NOT NULL,                -- DIAGNOSTICO | INSTALACION | CALIDAD | ENTREGA
  pregunta TEXT NOT NULL,
  tipo TEXT NOT NULL,                   -- YESNO | NUMERIC | TEXT
  obligatorio BOOLEAN NOT NULL DEFAULT true,
  respuesta TEXT,
  respondido_en TIMESTAMP DEFAULT now(),
  UNIQUE(ot_id, item_codigo)
);

CREATE TABLE IF NOT EXISTS evidencia_foto (
  id SERIAL PRIMARY KEY,
  ot_id INTEGER REFERENCES orden_trabajo(id),
  etapa TEXT NOT NULL,                  -- inicial | instalacion | final
  url TEXT NOT NULL,
  accion_uuid TEXT UNIQUE,              -- id generado en el cliente (IndexedDB), evita duplicados al reintentar sync
  tomada_en TIMESTAMP DEFAULT now()
);

CREATE TABLE IF NOT EXISTS medicion_agua (
  id SERIAL PRIMARY KEY,
  ot_id INTEGER REFERENCES orden_trabajo(id),
  momento TEXT NOT NULL,                -- entrada | salida
  tds NUMERIC, ph NUMERIC, psi NUMERIC, cloro NUMERIC, salinidad NUMERIC,
  accion_uuid TEXT UNIQUE,              -- id generado en el cliente, evita duplicados al reintentar sync
  medido_en TIMESTAMP DEFAULT now()
);

CREATE TABLE IF NOT EXISTS inventario_item (
  id SERIAL PRIMARY KEY,
  codigo TEXT UNIQUE NOT NULL,          -- FLT-SED-5U
  nombre TEXT NOT NULL,
  unidad TEXT NOT NULL,
  categoria TEXT,
  stock_actual INTEGER DEFAULT 0,
  stock_minimo INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS consumo_material (
  id SERIAL PRIMARY KEY,
  ot_id INTEGER REFERENCES orden_trabajo(id),
  item_id INTEGER REFERENCES inventario_item(id),
  cantidad INTEGER NOT NULL,
  accion_uuid TEXT UNIQUE,              -- id generado en el cliente, evita duplicados al reintentar sync
  creado_en TIMESTAMP DEFAULT now()
);

CREATE TABLE IF NOT EXISTS firma_digital (
  id SERIAL PRIMARY KEY,
  ot_id INTEGER REFERENCES orden_trabajo(id) UNIQUE,
  firma_base64 TEXT NOT NULL,
  firmado_en TIMESTAMP DEFAULT now()
);

CREATE TABLE IF NOT EXISTS evento_timeline (
  id SERIAL PRIMARY KEY,
  ot_id INTEGER REFERENCES orden_trabajo(id),
  titulo TEXT NOT NULL,
  descripcion TEXT,
  ocurrido_en TIMESTAMP DEFAULT now()
);

-- Alertas de stock bajo (out of scope las notificaciones, pero se registra el evento)
CREATE TABLE IF NOT EXISTS alerta_stock (
  id SERIAL PRIMARY KEY,
  item_id INTEGER REFERENCES inventario_item(id),
  stock_actual INTEGER NOT NULL,
  stock_minimo INTEGER NOT NULL,
  generado_en TIMESTAMP DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ot_tecnico ON orden_trabajo(tecnico_id);
CREATE INDEX IF NOT EXISTS idx_ot_estado ON orden_trabajo(estado);
CREATE INDEX IF NOT EXISTS idx_checklist_ot ON checklist_respuesta(ot_id);
CREATE INDEX IF NOT EXISTS idx_evidencia_ot ON evidencia_foto(ot_id);
CREATE INDEX IF NOT EXISTS idx_medicion_ot ON medicion_agua(ot_id);
CREATE INDEX IF NOT EXISTS idx_timeline_ot ON evento_timeline(ot_id);

-- Datos semilla mínimos para poder probar la app de inmediato
INSERT INTO supervisor (nombre, usuario, password_hash, rol, activo)
VALUES ('Supervisor Demo', 'supervisor', 'supervisor', 'SUPERVISOR', true)
ON CONFLICT (usuario) DO NOTHING;

INSERT INTO tecnico (nombre, telefono, certificacion, tipo, usuario, password_hash, activo)
VALUES ('Técnico Demo', '5555-0000', 'Cert. Filtrastic Nivel 1', 'interno', 'demo', 'demo', true)
ON CONFLICT (usuario) DO NOTHING;

INSERT INTO inventario_item (codigo, nombre, unidad, categoria, stock_actual, stock_minimo) VALUES
  ('FLT-SED-5U', 'Filtro sedimentos 5 micras', 'unidad', 'Filtros', 40, 10),
  ('FLT-CARB-BLK', 'Filtro carbón activado bloque', 'unidad', 'Filtros', 30, 8),
  ('MEMB-RO-100', 'Membrana RO 100 GPD', 'unidad', 'Membranas', 15, 5),
  ('TUB-1-4-PE', 'Tubería 1/4" polietileno (m)', 'metro', 'Tubería', 100, 20),
  ('CONECT-RAPID', 'Conector rápido 1/4"', 'unidad', 'Conexiones', 60, 15)
ON CONFLICT (codigo) DO NOTHING;

COMMIT;
