// Panel de Operaciones: solo gerente de operaciones, jefe de operaciones o
// supervisor pueden crear órdenes de trabajo y asignarlas a un técnico.
const express = require('express');
const router = express.Router();
const db = require('../db');
const { signToken, verifyToken } = require('../middleware/auth');

const ROLES_PERMITIDOS = ['GERENTE_OPERACIONES', 'JEFE_OPERACIONES', 'SUPERVISOR'];

function requireAdminAuth(req, res, next) {
  const header = req.headers['authorization'] || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  const payload = verifyToken(token);
  if (!payload || payload.tipo !== 'supervisor' || !ROLES_PERMITIDOS.includes(payload.rol)) {
    return res.status(401).json({ error: 'No autorizado. Inicia sesión con una cuenta de Operaciones.' });
  }
  req.admin = payload;
  next();
}

// POST /api/admin/login  { usuario, password }
router.post('/login', async (req, res) => {
  const { usuario, password } = req.body || {};
  if (!usuario || !password) {
    return res.status(400).json({ error: 'Usuario y contraseña son requeridos.' });
  }
  try {
    const { rows } = await db.query(
      'SELECT id, nombre, usuario, password_hash, rol, activo FROM supervisor WHERE usuario = $1',
      [usuario]
    );
    const sup = rows[0];
    // NOTA: comparación en texto plano solo para la fase demo/Replit/Render.
    // Antes de producción, reemplazar por bcrypt.
    if (!sup || !sup.activo || sup.password_hash !== password) {
      return res.status(401).json({ error: 'Usuario o contraseña incorrectos.' });
    }
    const token = signToken({ id: sup.id, nombre: sup.nombre, rol: sup.rol, tipo: 'supervisor' });
    res.json({ token, supervisor: { id: sup.id, nombre: sup.nombre, rol: sup.rol } });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error interno al iniciar sesión.' });
  }
});

// GET /api/admin/tecnicos -> lista de técnicos activos, para el selector de asignación
router.get('/tecnicos', requireAdminAuth, async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT id, nombre, tipo, certificacion FROM tecnico WHERE activo = true ORDER BY nombre`
    );
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener técnicos.' });
  }
});

// GET /api/admin/ordenes -> todas las órdenes, más recientes primero (vista de Operaciones)
router.get('/ordenes', requireAdminAuth, async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT ot.*, t.nombre AS tecnico_nombre, s.nombre AS creado_por_nombre
       FROM orden_trabajo ot
       LEFT JOIN tecnico t ON t.id = ot.tecnico_id
       LEFT JOIN supervisor s ON s.id = ot.creado_por
       ORDER BY ot.creado_en DESC
       LIMIT 100`
    );
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener las órdenes.' });
  }
});

// POST /api/admin/ordenes -> crear y asignar una nueva orden de trabajo
router.post('/ordenes', requireAdminAuth, async (req, res) => {
  const {
    titulo, tipo_servicio, sector, cliente_nombre, cliente_contacto, cliente_telefono,
    direccion, programado_para, duracion_estimada_min, prioridad, tecnico_id,
    sistema_equipo, descripcion, notas
  } = req.body || {};

  if (!titulo || !tipo_servicio || !sector || !cliente_nombre || !tecnico_id) {
    return res.status(400).json({
      error: 'titulo, tipo_servicio, sector, cliente_nombre y tecnico_id son requeridos.'
    });
  }

  const client = await db.getClient();
  try {
    await client.query('BEGIN');

    // Genera un número de OT correlativo tipo FL-2026-001
    const anio = new Date().getFullYear();
    const conteo = await client.query(
      `SELECT COUNT(*)::int AS total FROM orden_trabajo WHERE numero LIKE $1`,
      [`FL-${anio}-%`]
    );
    const consecutivo = String(conteo.rows[0].total + 1).padStart(3, '0');
    const numero = `FL-${anio}-${consecutivo}`;

    const { rows } = await client.query(
      `INSERT INTO orden_trabajo (
         numero, titulo, tipo_servicio, sector, cliente_nombre, cliente_contacto, cliente_telefono,
         direccion, programado_para, duracion_estimada_min, prioridad, estado, tecnico_id, creado_por,
         sistema_equipo, descripcion, notas
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'ASIGNADA',$12,$13,$14,$15,$16)
       RETURNING *`,
      [
        numero, titulo, tipo_servicio, sector, cliente_nombre, cliente_contacto || null, cliente_telefono || null,
        direccion || null, programado_para || null, duracion_estimada_min || null, prioridad || 'MEDIA',
        tecnico_id, req.admin.id, sistema_equipo || null, descripcion || null, notas || null
      ]
    );

    await client.query(
      `INSERT INTO evento_timeline (ot_id, titulo, descripcion) VALUES ($1,$2,$3)`,
      [rows[0].id, 'Orden creada y asignada', `Asignada por ${req.admin.nombre} (${req.admin.rol})`]
    );

    await client.query('COMMIT');
    res.status(201).json(rows[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: 'Error al crear la orden de trabajo.' });
  } finally {
    client.release();
  }
});

module.exports = { router, requireAdminAuth };
