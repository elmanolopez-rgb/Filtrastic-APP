// Panel de Operaciones: administradores (Gerencia/Jefatura/Supervisión),
// gestión de técnicos (ficha completa + mini-inventario), creación y
// asignación de órdenes, y visibilidad de todo lo trabajado por cada técnico.
const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const db = require('../db');
const { signToken, verifyToken } = require('../middleware/auth');
const { notificar } = require('../lib/notificar');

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

// ---------------------------------------------------------------- LOGIN
// POST /api/admin/login  { usuario, password }  (usuario puede ser el usuario o el correo)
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
    if (!sup || !sup.activo) {
      return res.status(401).json({ error: 'Usuario o contraseña incorrectos.' });
    }
    const esValido = sup.password_hash.startsWith('$2')
      ? await bcrypt.compare(password, sup.password_hash)
      : sup.password_hash === password; // compatibilidad con filas viejas en texto plano
    if (!esValido) {
      return res.status(401).json({ error: 'Usuario o contraseña incorrectos.' });
    }
    const token = signToken({ id: sup.id, nombre: sup.nombre, rol: sup.rol, tipo: 'supervisor' });
    res.json({ token, supervisor: { id: sup.id, nombre: sup.nombre, rol: sup.rol, correo: sup.correo } });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error interno al iniciar sesión.' });
  }
});

// ---------------------------------------------------------- ADMINISTRADORES
// GET /api/admin/administradores -> lista (cualquier cuenta de Operaciones puede ver quiénes hay)
router.get('/administradores', requireAdminAuth, async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT id, nombre, usuario, correo, rol, activo, creado_en FROM supervisor ORDER BY creado_en`
    );
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener administradores.' });
  }
});

// POST /api/admin/administradores -> cualquier cuenta de Operaciones puede crear otra
// body: { nombre, usuario, correo, password, rol }
router.post('/administradores', requireAdminAuth, async (req, res) => {
  const { nombre, usuario, correo, password, rol } = req.body || {};
  if (!nombre || !usuario || !password || !rol) {
    return res.status(400).json({ error: 'nombre, usuario, password y rol son requeridos.' });
  }
  if (!ROLES_PERMITIDOS.includes(rol)) {
    return res.status(400).json({ error: `rol debe ser uno de: ${ROLES_PERMITIDOS.join(', ')}` });
  }
  try {
    const hash = await bcrypt.hash(password, 10);
    const { rows } = await db.query(
      `INSERT INTO supervisor (nombre, usuario, correo, password_hash, rol, activo, creado_por)
       VALUES ($1,$2,$3,$4,$5,true,$6)
       RETURNING id, nombre, usuario, correo, rol, activo`,
      [nombre, usuario, correo || null, hash, rol, req.admin.id]
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'Ese usuario o correo ya existe.' });
    console.error(err);
    res.status(500).json({ error: 'Error al crear el administrador.' });
  }
});

// PATCH /api/admin/administradores/:id -> activar/desactivar o cambiar rol/contraseña
router.patch('/administradores/:id', requireAdminAuth, async (req, res) => {
  const { id } = req.params;
  const { activo, rol, password } = req.body || {};
  try {
    if (password) {
      const hash = await bcrypt.hash(password, 10);
      await db.query('UPDATE supervisor SET password_hash = $1 WHERE id = $2', [hash, id]);
    }
    if (rol !== undefined) {
      if (!ROLES_PERMITIDOS.includes(rol)) return res.status(400).json({ error: 'Rol inválido.' });
      await db.query('UPDATE supervisor SET rol = $1 WHERE id = $2', [rol, id]);
    }
    if (activo !== undefined) {
      await db.query('UPDATE supervisor SET activo = $1 WHERE id = $2', [activo, id]);
    }
    const { rows } = await db.query(
      'SELECT id, nombre, usuario, correo, rol, activo FROM supervisor WHERE id = $1', [id]
    );
    res.json(rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al actualizar el administrador.' });
  }
});

// -------------------------------------------------------------- TÉCNICOS
// GET /api/admin/tecnicos -> lista completa (para el selector de asignación y el panel de gestión)
router.get('/tecnicos', requireAdminAuth, async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT id, nombre, telefono, certificacion, numero_certificado, nivel, tipo,
              empresa_tercero, usuario, activo, creado_en
       FROM tecnico WHERE activo = true ORDER BY nombre`
    );
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener técnicos.' });
  }
});

// POST /api/admin/tecnicos -> dar de alta un técnico (interno o tercerizado)
// body: { nombre, telefono, usuario, password, numero_certificado, nivel, tipo, empresa_tercero }
router.post('/tecnicos', requireAdminAuth, async (req, res) => {
  const { nombre, telefono, usuario, password, numero_certificado, nivel, tipo, empresa_tercero } = req.body || {};
  if (!nombre || !usuario || !password) {
    return res.status(400).json({ error: 'nombre, usuario y password son requeridos.' });
  }
  if (nivel && !['JUNIOR', 'SENIOR', 'MASTER'].includes(nivel)) {
    return res.status(400).json({ error: 'nivel debe ser JUNIOR, SENIOR o MASTER.' });
  }
  const tipoFinal = tipo === 'tercerizado' ? 'tercerizado' : 'interno';
  if (tipoFinal === 'tercerizado' && !empresa_tercero) {
    return res.status(400).json({ error: 'empresa_tercero es requerido cuando tipo es tercerizado.' });
  }
  try {
    const hash = await bcrypt.hash(password, 10);
    const { rows } = await db.query(
      `INSERT INTO tecnico (nombre, telefono, numero_certificado, nivel, tipo, empresa_tercero,
                             usuario, password_hash, activo, creado_por)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,true,$9)
       RETURNING id, nombre, telefono, numero_certificado, nivel, tipo, empresa_tercero, usuario, activo`,
      [nombre, telefono || null, numero_certificado || null, nivel || null, tipoFinal,
       tipoFinal === 'tercerizado' ? empresa_tercero : null, usuario, hash, req.admin.id]
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'Ese usuario de técnico ya existe.' });
    console.error(err);
    res.status(500).json({ error: 'Error al crear el técnico.' });
  }
});

// PATCH /api/admin/tecnicos/:id -> editar ficha (certificación, nivel, empresa, activo, contraseña)
router.patch('/tecnicos/:id', requireAdminAuth, async (req, res) => {
  const { id } = req.params;
  const { telefono, numero_certificado, nivel, tipo, empresa_tercero, activo, password } = req.body || {};
  if (nivel && !['JUNIOR', 'SENIOR', 'MASTER'].includes(nivel)) {
    return res.status(400).json({ error: 'nivel debe ser JUNIOR, SENIOR o MASTER.' });
  }
  try {
    if (password) {
      const hash = await bcrypt.hash(password, 10);
      await db.query('UPDATE tecnico SET password_hash = $1 WHERE id = $2', [hash, id]);
    }
    await db.query(
      `UPDATE tecnico SET
         telefono = COALESCE($1, telefono),
         numero_certificado = COALESCE($2, numero_certificado),
         nivel = COALESCE($3, nivel),
         tipo = COALESCE($4, tipo),
         empresa_tercero = CASE WHEN $4 = 'tercerizado' THEN COALESCE($5, empresa_tercero) ELSE NULL END,
         activo = COALESCE($6, activo)
       WHERE id = $7`,
      [telefono, numero_certificado, nivel, tipo, empresa_tercero, activo, id]
    );
    const { rows } = await db.query(
      `SELECT id, nombre, telefono, numero_certificado, nivel, tipo, empresa_tercero, usuario, activo
       FROM tecnico WHERE id = $1`, [id]
    );
    res.json(rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al actualizar el técnico.' });
  }
});

// --------------------------------------------- MINI-INVENTARIO DEL TÉCNICO
// GET /api/admin/tecnicos/:id/inventario -> lo que ese técnico trae consigo
router.get('/tecnicos/:id/inventario', requireAdminAuth, async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT ti.id, ti.item_id, ti.cantidad_asignada, ti.cantidad_actual, ti.actualizado_en,
              ii.codigo, ii.nombre, ii.unidad, ii.categoria
       FROM tecnico_inventario ti JOIN inventario_item ii ON ii.id = ti.item_id
       WHERE ti.tecnico_id = $1 ORDER BY ii.categoria, ii.nombre`,
      [req.params.id]
    );
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener el inventario del técnico.' });
  }
});

// POST /api/admin/tecnicos/:id/inventario -> asignar/agregar material al técnico.
// body: { item_id? , codigo?, nombre?, unidad?, categoria?, cantidad }
// Si no existe item_id pero sí codigo+nombre+unidad, se crea el ítem en el catálogo
// maestro (así queda libre agregar material/accesorios que aún no estén en el SKU).
router.post('/tecnicos/:id/inventario', requireAdminAuth, async (req, res) => {
  const tecnico_id = req.params.id;
  let { item_id, codigo, nombre, unidad, categoria, cantidad } = req.body || {};
  cantidad = Number(cantidad);
  if (!cantidad || cantidad <= 0) return res.status(400).json({ error: 'cantidad (>0) es requerida.' });

  const client = await db.getClient();
  try {
    await client.query('BEGIN');

    if (!item_id) {
      if (!codigo || !nombre || !unidad) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Da item_id de un material existente, o codigo+nombre+unidad para crear uno nuevo.' });
      }
      const existente = await client.query('SELECT id FROM inventario_item WHERE codigo = $1', [codigo]);
      if (existente.rows.length > 0) {
        item_id = existente.rows[0].id;
      } else {
        const nuevo = await client.query(
          `INSERT INTO inventario_item (codigo, nombre, unidad, categoria, stock_actual, stock_minimo)
           VALUES ($1,$2,$3,$4,0,0) RETURNING id`,
          [codigo, nombre, unidad, categoria || null]
        );
        item_id = nuevo.rows[0].id;
      }
    }

    const { rows } = await client.query(
      `INSERT INTO tecnico_inventario (tecnico_id, item_id, cantidad_asignada, cantidad_actual, asignado_por)
       VALUES ($1,$2,$3,$3,$4)
       ON CONFLICT (tecnico_id, item_id) DO UPDATE SET
         cantidad_asignada = tecnico_inventario.cantidad_asignada + EXCLUDED.cantidad_asignada,
         cantidad_actual = tecnico_inventario.cantidad_actual + EXCLUDED.cantidad_actual,
         actualizado_en = now()
       RETURNING *`,
      [tecnico_id, item_id, cantidad, req.admin.id]
    );
    await client.query('COMMIT');
    res.status(201).json(rows[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: 'Error al asignar material al técnico.' });
  } finally {
    client.release();
  }
});

// --------------------------------------------------------------- ÓRDENES
// GET /api/admin/ordenes?tecnico_id=&estado= -> vista de Operaciones, con filtros opcionales
// (así el admin ve TODO lo trabajado por cada técnico, o solo lo pendiente/completado)
router.get('/ordenes', requireAdminAuth, async (req, res) => {
  const { tecnico_id, estado } = req.query;
  const condiciones = [];
  const params = [];
  if (tecnico_id) { params.push(tecnico_id); condiciones.push(`ot.tecnico_id = $${params.length}`); }
  if (estado) { params.push(estado); condiciones.push(`ot.estado = $${params.length}`); }
  const where = condiciones.length ? `WHERE ${condiciones.join(' AND ')}` : '';
  try {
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
  let creada = null;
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
    creada = rows[0];
    res.status(201).json(creada);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: 'Error al crear la orden de trabajo.' });
    return;
  } finally {
    client.release();
  }

  // Notifica (interno + push) al técnico que tiene una orden nueva.
  try {
    await notificar('tecnico', creada.tecnico_id, {
      titulo: 'Nueva orden de trabajo asignada',
      cuerpo: `${creada.numero} · ${creada.titulo} — ${creada.cliente_nombre}`,
      ot_id: creada.id,
      url: '/'
    });
  } catch (err) {
    console.error('[admin] error notificando al técnico:', err.message);
  }
});

// GET /api/admin/notificaciones -> notificaciones del administrador logueado (para su campanita / polling)
router.get('/notificaciones', requireAdminAuth, async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT * FROM notificacion WHERE destinatario_tipo = 'supervisor' AND destinatario_id = $1
       ORDER BY creado_en DESC LIMIT 50`,
      [req.admin.id]
    );
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener notificaciones.' });
  }
});

// PATCH /api/admin/notificaciones/:id/leida
router.patch('/notificaciones/:id/leida', requireAdminAuth, async (req, res) => {
  try {
    await db.query(
      `UPDATE notificacion SET leida = true WHERE id = $1 AND destinatario_tipo = 'supervisor' AND destinatario_id = $2`,
      [req.params.id, req.admin.id]
    );
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al marcar la notificación.' });
  }
});

// POST /api/admin/push/subscribe -> registra la suscripción push de este administrador
router.post('/push/subscribe', requireAdminAuth, async (req, res) => {
  const { endpoint, keys } = req.body?.subscription || req.body || {};
  if (!endpoint || !keys?.p256dh || !keys?.auth) {
    return res.status(400).json({ error: 'Suscripción push inválida.' });
  }
  try {
    await db.query(
      `INSERT INTO push_subscripcion (destinatario_tipo, destinatario_id, endpoint, p256dh, auth)
       VALUES ('supervisor',$1,$2,$3,$4)
       ON CONFLICT (endpoint) DO UPDATE SET destinatario_id = EXCLUDED.destinatario_id`,
      [req.admin.id, endpoint, keys.p256dh, keys.auth]
    );
    res.status(201).json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al guardar la suscripción push.' });
  }
});

module.exports = { router, requireAdminAuth };
