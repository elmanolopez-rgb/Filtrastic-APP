// Panel de Operaciones. Roles: ADMIN, GERENTE_OPERACIONES, JEFE_OPERACIONES, SUPERVISOR.
// Solo ADMIN puede crear otros administradores. Cualquiera de estos roles
// puede crear/asignar órdenes, registrar técnicos y administrar el inventario.
const express = require('express');
const router = express.Router();
const db = require('../db');
const { signToken, verifyToken } = require('../middleware/auth');
const push = require('../push');

const ROLES_PERMITIDOS = ['ADMIN', 'GERENTE_OPERACIONES', 'JEFE_OPERACIONES', 'SUPERVISOR'];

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

// Solo el rol ADMIN puede crear otros administradores/supervisores
function requireAdminRol(req, res, next) {
  if (req.admin.rol !== 'ADMIN') {
    return res.status(403).json({ error: 'Solo una cuenta Administrador puede realizar esta acción.' });
  }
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
      'SELECT id, nombre, usuario, correo, password_hash, rol, activo FROM supervisor WHERE usuario = $1 OR correo = $1',
      [usuario]
    );
    const sup = rows[0];
    // NOTA: comparación en texto plano solo para la fase demo. Antes de producción, reemplazar por bcrypt.
    if (!sup || !sup.activo || sup.password_hash !== password) {
      return res.status(401).json({ error: 'Usuario o contraseña incorrectos.' });
    }
    const token = signToken({ id: sup.id, nombre: sup.nombre, rol: sup.rol, tipo: 'supervisor' });
    res.json({ token, supervisor: { id: sup.id, nombre: sup.nombre, rol: sup.rol, correo: sup.correo } });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error interno al iniciar sesión.' });
  }
});

// ============ ADMINISTRADORES / SUPERVISORES ============

// GET /api/admin/administradores -> lista de cuentas de Operaciones (solo ADMIN)
router.get('/administradores', requireAdminAuth, requireAdminRol, async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT id, nombre, usuario, correo, rol, activo FROM supervisor ORDER BY nombre`
    );
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener administradores.' });
  }
});

// POST /api/admin/administradores -> crear un nuevo administrador/supervisor (solo ADMIN)
router.post('/administradores', requireAdminAuth, requireAdminRol, async (req, res) => {
  const { nombre, usuario, correo, password, rol } = req.body || {};
  if (!nombre || !usuario || !correo || !password || !rol) {
    return res.status(400).json({ error: 'nombre, usuario, correo, password y rol son requeridos.' });
  }
  if (!ROLES_PERMITIDOS.includes(rol)) {
    return res.status(400).json({ error: `rol debe ser uno de: ${ROLES_PERMITIDOS.join(', ')}` });
  }
  try {
    const { rows } = await db.query(
      `INSERT INTO supervisor (nombre, usuario, correo, password_hash, rol, creado_por, activo)
       VALUES ($1,$2,$3,$4,$5,$6,true) RETURNING id, nombre, usuario, correo, rol, activo`,
      [nombre, usuario, correo, password, rol, req.admin.id]
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'Ese usuario ya existe.' });
    console.error(err);
    res.status(500).json({ error: 'Error al crear el administrador.' });
  }
});

// ============ TÉCNICOS ============

// GET /api/admin/tecnicos -> lista de técnicos, con datos extendidos
router.get('/tecnicos', requireAdminAuth, async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT id, nombre, telefono, correo, certificacion, numero_certificado, nivel, tipo,
              empresa_nombre, usuario, activo
       FROM tecnico ORDER BY nombre`
    );
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener técnicos.' });
  }
});

// POST /api/admin/tecnicos -> registrar un nuevo técnico
router.post('/tecnicos', requireAdminAuth, async (req, res) => {
  const {
    nombre, telefono, correo, usuario, password, numero_certificado, nivel,
    tipo, empresa_nombre
  } = req.body || {};

  if (!nombre || !usuario || !password) {
    return res.status(400).json({ error: 'nombre, usuario y password son requeridos.' });
  }
  if (nivel && !['JUNIOR', 'SENIOR', 'MASTER'].includes(nivel)) {
    return res.status(400).json({ error: 'nivel debe ser JUNIOR, SENIOR o MASTER.' });
  }
  const tipoFinal = tipo === 'tercerizado' ? 'tercerizado' : 'interno';
  if (tipoFinal === 'tercerizado' && !empresa_nombre) {
    return res.status(400).json({ error: 'empresa_nombre es requerido para técnicos tercerizados.' });
  }

  try {
    const { rows } = await db.query(
      `INSERT INTO tecnico (nombre, telefono, correo, certificacion, numero_certificado, nivel, tipo,
                             empresa_nombre, usuario, password_hash, creado_por, activo)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,true)
       RETURNING id, nombre, telefono, correo, numero_certificado, nivel, tipo, empresa_nombre, usuario, activo`,
      [
        nombre, telefono || null, correo || null, nivel ? `Técnico ${nivel}` : null, numero_certificado || null,
        nivel || null, tipoFinal, tipoFinal === 'tercerizado' ? empresa_nombre : null, usuario, password, req.admin.id
      ]
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'Ese usuario ya existe.' });
    console.error(err);
    res.status(500).json({ error: 'Error al registrar el técnico.' });
  }
});

// ============ CATÁLOGO DE MATERIALES (SKU) ============

// GET /api/admin/inventario -> catálogo maestro completo
router.get('/inventario', requireAdminAuth, async (req, res) => {
  try {
    const { rows } = await db.query(`SELECT * FROM inventario_item ORDER BY categoria, nombre`);
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener el catálogo.' });
  }
});

// POST /api/admin/inventario -> agregar un nuevo material/accesorio al catálogo (libre, sin límite de categorías)
router.post('/inventario', requireAdminAuth, async (req, res) => {
  const { codigo, nombre, categoria, subcategoria, unidad, uso_principal, stock_actual, stock_minimo } = req.body || {};
  if (!codigo || !nombre || !categoria || !unidad) {
    return res.status(400).json({ error: 'codigo, nombre, categoria y unidad son requeridos.' });
  }
  try {
    const { rows } = await db.query(
      `INSERT INTO inventario_item (codigo, nombre, categoria, subcategoria, unidad, uso_principal, stock_actual, stock_minimo)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [codigo, nombre, categoria, subcategoria || null, unidad, uso_principal || null, stock_actual || 0, stock_minimo || 0]
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'Ese código SKU ya existe.' });
    console.error(err);
    res.status(500).json({ error: 'Error al agregar el material.' });
  }
});

// ============ MINI-INVENTARIO DEL TÉCNICO ============

// GET /api/admin/tecnicos/:id/inventario -> lo que ese técnico tiene asignado
router.get('/tecnicos/:id/inventario', requireAdminAuth, async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT ti.*, ii.codigo, ii.nombre, ii.unidad, ii.categoria
       FROM tecnico_inventario ti JOIN inventario_item ii ON ii.id = ti.item_id
       WHERE ti.tecnico_id = $1 ORDER BY ii.categoria, ii.nombre`,
      [req.params.id]
    );
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener el mini-inventario del técnico.' });
  }
});

// POST /api/admin/tecnicos/:id/inventario -> asignar o actualizar cantidad de un material a un técnico
router.post('/tecnicos/:id/inventario', requireAdminAuth, async (req, res) => {
  const { item_id, cantidad_asignada } = req.body || {};
  if (!item_id || cantidad_asignada === undefined) {
    return res.status(400).json({ error: 'item_id y cantidad_asignada son requeridos.' });
  }
  try {
    const { rows } = await db.query(
      `INSERT INTO tecnico_inventario (tecnico_id, item_id, cantidad_asignada, asignado_por, actualizado_en)
       VALUES ($1,$2,$3,$4, now())
       ON CONFLICT (tecnico_id, item_id)
       DO UPDATE SET cantidad_asignada = EXCLUDED.cantidad_asignada, asignado_por = EXCLUDED.asignado_por, actualizado_en = now()
       RETURNING *`,
      [req.params.id, item_id, cantidad_asignada, req.admin.id]
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al asignar el material al técnico.' });
  }
});

// ============ ÓRDENES DE TRABAJO ============

// GET /api/admin/ordenes -> todas las órdenes, más recientes primero. ?tecnico_id= filtra por técnico.
router.get('/ordenes', requireAdminAuth, async (req, res) => {
  try {
    const { tecnico_id } = req.query;
    const condiciones = [];
    const params = [];
    if (tecnico_id) {
      params.push(tecnico_id);
      condiciones.push(`ot.tecnico_id = $${params.length}`);
    }
    const where = condiciones.length ? `WHERE ${condiciones.join(' AND ')}` : '';
    const { rows } = await db.query(
      `SELECT ot.*, t.nombre AS tecnico_nombre, s.nombre AS creado_por_nombre
       FROM orden_trabajo ot
       LEFT JOIN tecnico t ON t.id = ot.tecnico_id
       LEFT JOIN supervisor s ON s.id = ot.creado_por
       ${where}
       ORDER BY ot.creado_en DESC
       LIMIT 200`,
      params
    );
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener las órdenes.' });
  }
});

// GET /api/admin/ordenes/:id -> detalle + línea de tiempo (para ver cada hito con su hora)
router.get('/ordenes/:id', requireAdminAuth, async (req, res) => {
  try {
    const ot = await db.query(
      `SELECT ot.*, t.nombre AS tecnico_nombre FROM orden_trabajo ot
       LEFT JOIN tecnico t ON t.id = ot.tecnico_id WHERE ot.id = $1`,
      [req.params.id]
    );
    if (ot.rows.length === 0) return res.status(404).json({ error: 'Orden no encontrada.' });
    const timeline = await db.query(
      `SELECT * FROM evento_timeline WHERE ot_id = $1 ORDER BY ocurrido_en ASC`,
      [req.params.id]
    );
    res.json({ orden: ot.rows[0], timeline: timeline.rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener el detalle de la orden.' });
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

    const anio = new Date().getFullYear();
    const conteo = await client.query(
      `SELECT COUNT(*)::int AS total FROM orden_trabajo WHERE numero LIKE $1`,
      [`OT-${anio}-%`]
    );
    const consecutivo = String(conteo.rows[0].total + 1).padStart(3, '0');
    const numero = `OT-${anio}-${consecutivo}`;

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

    // Notifica al técnico que tiene una nueva orden (push + registro en pantalla)
    push.notificar('tecnico', tecnico_id, 'NUEVA_ORDEN',
      `Se te asignó la orden ${numero}: ${titulo}`, rows[0].id
    ).catch(e => console.warn('No se pudo notificar al técnico:', e.message));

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
