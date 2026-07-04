// CRUD + transición de estados de Orden de Trabajo (OT)
const express = require('express');
const router = express.Router();
const db = require('../db');
const push = require('../push');

// Tramo normal: ASIGNADA -> COMPLETADA.
// Excepción: desde EN_CAMINO, EN_SITIO o EN_EJECUCION el técnico puede dejar
// la orden en PENDIENTE por cualquier razón, y retomarla después.
const TRANSICIONES_VALIDAS = {
  ASIGNADA: ['EN_CAMINO'],
  EN_CAMINO: ['EN_SITIO', 'PENDIENTE'],
  EN_SITIO: ['EN_EJECUCION', 'PENDIENTE'],
  EN_EJECUCION: ['PENDIENTE_CIERRE', 'PENDIENTE'],
  PENDIENTE_CIERRE: ['COMPLETADA', 'PENDIENTE'],
  PENDIENTE: ['EN_CAMINO', 'EN_SITIO', 'EN_EJECUCION'], // se retoma desde donde se dejó
  COMPLETADA: []
};

// Columna de marca de tiempo que se actualiza al entrar a cada estado (si aplica)
const COLUMNA_HORA = {
  EN_CAMINO: 'hora_en_camino',
  EN_SITIO: 'hora_en_sitio',
  EN_EJECUCION: 'hora_inicio_ejecucion',
  PENDIENTE: 'hora_pendiente',
  COMPLETADA: 'hora_cierre'
};

async function registrarEvento(client, ot_id, titulo, descripcion) {
  await client.query(
    'INSERT INTO evento_timeline (ot_id, titulo, descripcion) VALUES ($1, $2, $3)',
    [ot_id, titulo, descripcion || null]
  );
}

// Notifica a TODOS los administradores/supervisores activos (cualquiera de
// los roles de Operaciones) cuando una orden se cierra o queda pendiente.
async function notificarSupervisores(tipo, mensaje, ot_id) {
  try {
    const { rows } = await db.query('SELECT id FROM supervisor WHERE activo = true');
    await Promise.all(rows.map(s => push.notificar('supervisor', s.id, tipo, mensaje, ot_id)));
  } catch (err) {
    console.warn('No se pudo notificar a supervisores:', err.message);
  }
}

// GET /api/ordenes?tecnico_id=  -> lista de OT activas asignadas al técnico (para el dashboard de hoy)
router.get('/', async (req, res) => {
  const { tecnico_id } = req.query;
  if (!tecnico_id) return res.status(400).json({ error: 'tecnico_id es requerido.' });
  try {
    const { rows } = await db.query(
      `SELECT id, numero, titulo, tipo_servicio, sector, cliente_nombre, direccion,
              lat, lng, programado_para, duracion_estimada_min, prioridad, estado, motivo_pendiente
       FROM orden_trabajo
       WHERE tecnico_id = $1 AND estado NOT IN ('COMPLETADA')
       ORDER BY programado_para ASC NULLS LAST`,
      [tecnico_id]
    );
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener órdenes.' });
  }
});

// GET /api/ordenes/historial?tecnico_id=  -> órdenes completadas o pendientes, quedan visibles para el técnico
router.get('/historial', async (req, res) => {
  const { tecnico_id } = req.query;
  if (!tecnico_id) return res.status(400).json({ error: 'tecnico_id es requerido.' });
  try {
    const { rows } = await db.query(
      `SELECT id, numero, titulo, cliente_nombre, estado, motivo_pendiente, hora_cierre, hora_pendiente, actualizado_en
       FROM orden_trabajo
       WHERE tecnico_id = $1 AND estado IN ('COMPLETADA', 'PENDIENTE')
       ORDER BY actualizado_en DESC
       LIMIT 100`,
      [tecnico_id]
    );
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener el historial de órdenes.' });
  }
});

// GET /api/ordenes/:id -> detalle completo (OT + checklist + fotos + mediciones + consumo + firma + timeline)
router.get('/:id', async (req, res) => {
  const { id } = req.params;
  try {
    const ot = await db.query('SELECT * FROM orden_trabajo WHERE id = $1', [id]);
    if (ot.rows.length === 0) return res.status(404).json({ error: 'Orden no encontrada.' });

    const [checklist, fotos, mediciones, consumo, firma, timeline] = await Promise.all([
      db.query('SELECT * FROM checklist_respuesta WHERE ot_id = $1 ORDER BY id', [id]),
      db.query('SELECT * FROM evidencia_foto WHERE ot_id = $1 ORDER BY tomada_en', [id]),
      db.query('SELECT * FROM medicion_agua WHERE ot_id = $1 ORDER BY medido_en', [id]),
      db.query(
        `SELECT cm.*, ii.codigo, ii.nombre, ii.unidad
         FROM consumo_material cm JOIN inventario_item ii ON ii.id = cm.item_id
         WHERE cm.ot_id = $1`,
        [id]
      ),
      db.query('SELECT * FROM firma_digital WHERE ot_id = $1', [id]),
      db.query('SELECT * FROM evento_timeline WHERE ot_id = $1 ORDER BY ocurrido_en ASC', [id])
    ]);

    res.json({
      orden: ot.rows[0],
      checklist: checklist.rows,
      fotos: fotos.rows,
      mediciones: mediciones.rows,
      consumo: consumo.rows,
      firma: firma.rows[0] || null,
      timeline: timeline.rows
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener el detalle de la orden.' });
  }
});

// PATCH /api/ordenes/:id/estado -> transición de estado (valida salto permitido)
// body: { estado_nuevo, motivo }  — motivo es obligatorio solo para pasar a PENDIENTE
router.patch('/:id/estado', async (req, res) => {
  const { id } = req.params;
  const { estado_nuevo, motivo } = req.body || {};
  if (!estado_nuevo) return res.status(400).json({ error: 'estado_nuevo es requerido.' });

  const client = await db.getClient();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query('SELECT * FROM orden_trabajo WHERE id = $1 FOR UPDATE', [id]);
    if (rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Orden no encontrada.' });
    }
    const orden = rows[0];
    const estadoActual = orden.estado;
    const permitidos = TRANSICIONES_VALIDAS[estadoActual] || [];
    if (!permitidos.includes(estado_nuevo)) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: `Transición no permitida de ${estadoActual} a ${estado_nuevo}.`,
        permitidos
      });
    }

    // Excepción PENDIENTE: requiere motivo, disponible desde cualquier punto del flujo activo
    if (estado_nuevo === 'PENDIENTE' && !motivo) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Debes indicar el motivo para dejar la orden pendiente.' });
    }

    // Regla de negocio: no pasar a PENDIENTE_CIERRE si falta algún ítem obligatorio del checklist
    if (estado_nuevo === 'PENDIENTE_CIERRE') {
      const pendientes = await client.query(
        `SELECT item_codigo FROM checklist_respuesta
         WHERE ot_id = $1 AND obligatorio = true AND (respuesta IS NULL OR respuesta = '')`,
        [id]
      );
      if (pendientes.rows.length > 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          error: 'Faltan ítems obligatorios del checklist.',
          items_faltantes: pendientes.rows.map(r => r.item_codigo)
        });
      }
      const fotos = await client.query(
        `SELECT DISTINCT etapa FROM evidencia_foto WHERE ot_id = $1`,
        [id]
      );
      const etapasCubiertas = fotos.rows.map(r => r.etapa);
      const faltanFotos = ['inicial', 'instalacion', 'final'].filter(e => !etapasCubiertas.includes(e));
      if (faltanFotos.length > 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Faltan fotos obligatorias.', etapas_faltantes: faltanFotos });
      }
    }

    // Regla de negocio: no pasar a COMPLETADA sin firma digital
    if (estado_nuevo === 'COMPLETADA') {
      const firma = await client.query('SELECT id FROM firma_digital WHERE ot_id = $1', [id]);
      if (firma.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'No se puede completar sin firma digital.' });
      }
    }

    const columnaHora = COLUMNA_HORA[estado_nuevo];
    const motivoFinal = estado_nuevo === 'PENDIENTE' ? motivo : orden.motivo_pendiente;

    await client.query(
      `UPDATE orden_trabajo
       SET estado = $1, motivo_pendiente = $2, actualizado_en = now()
           ${columnaHora ? `, ${columnaHora} = now()` : ''}
       WHERE id = $3`,
      [estado_nuevo, motivoFinal, id]
    );
    await registrarEvento(
      client, id, `Cambio de estado: ${estadoActual} → ${estado_nuevo}`,
      estado_nuevo === 'PENDIENTE' ? `Motivo: ${motivo}` : null
    );

    await client.query('COMMIT');

    // Notificaciones en tiempo real: al completar o dejar pendiente, aviso a
    // Operaciones y confirmación al propio técnico. Al ser asignada ya se
    // notifica desde /api/admin/ordenes (POST).
    if (estado_nuevo === 'COMPLETADA') {
      notificarSupervisores('ORDEN_COMPLETADA', `La orden ${orden.numero} fue completada.`, id);
      push.notificar('tecnico', orden.tecnico_id, 'ORDEN_COMPLETADA', `Completaste la orden ${orden.numero}.`, id)
        .catch(() => {});
    } else if (estado_nuevo === 'PENDIENTE') {
      notificarSupervisores('ORDEN_PENDIENTE', `La orden ${orden.numero} quedó pendiente: ${motivo}`, id);
      push.notificar('tecnico', orden.tecnico_id, 'ORDEN_PENDIENTE', `Marcaste la orden ${orden.numero} como pendiente.`, id)
        .catch(() => {});
    }

    res.json({ ok: true, estado: estado_nuevo });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: 'Error al actualizar el estado de la orden.' });
  } finally {
    client.release();
  }
});

module.exports = { router, TRANSICIONES_VALIDAS, registrarEvento };
