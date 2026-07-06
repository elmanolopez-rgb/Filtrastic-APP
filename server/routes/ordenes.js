// CRUD + transición de estados de Orden de Trabajo (OT)
const express = require('express');
const router = express.Router();
const db = require('../db');
const { enviarSMS } = require('../lib/sms');
const { notificarSupervisores } = require('../lib/notificar');

// La app del técnico opera sobre el tramo activo: ASIGNADA -> COMPLETADA,
// más la excepción PENDIENTE (no se pudo completar, por cualquier razón),
// que se puede declarar desde cualquier punto ya iniciado y reanudar después.
const TRANSICIONES_VALIDAS = {
  ASIGNADA: ['EN_CAMINO'],
  EN_CAMINO: ['EN_SITIO', 'PENDIENTE'],
  EN_SITIO: ['EN_EJECUCION', 'PENDIENTE'],
  EN_EJECUCION: ['PENDIENTE_CIERRE', 'PENDIENTE'],
  PENDIENTE_CIERRE: ['COMPLETADA', 'PENDIENTE'],
  PENDIENTE: ['EN_CAMINO', 'EN_SITIO', 'EN_EJECUCION'], // reanudar desde donde se dejó
  COMPLETADA: []
};

// Mensajes automáticos al cliente al marcar en camino / llegada
const MENSAJES_CLIENTE = {
  EN_CAMINO: (ot) => `Filtrastic: tu técnico va en camino para tu servicio "${ot.titulo}" (orden ${ot.numero}). Te avisamos cuando llegue.`,
  EN_SITIO: (ot) => `Filtrastic: tu técnico llegó y ya está iniciando el servicio "${ot.titulo}" (orden ${ot.numero}).`
};

async function registrarEvento(client, ot_id, titulo, descripcion) {
  await client.query(
    'INSERT INTO evento_timeline (ot_id, titulo, descripcion) VALUES ($1, $2, $3)',
    [ot_id, titulo, descripcion || null]
  );
}

// GET /api/ordenes?tecnico_id=&historial=1
// Sin historial=1: solo lo activo (para la pantalla principal del técnico).
// Con historial=1: incluye COMPLETADA (para la pestaña de órdenes trabajadas).
router.get('/', async (req, res) => {
  const { tecnico_id, historial } = req.query;
  if (!tecnico_id) return res.status(400).json({ error: 'tecnico_id es requerido.' });
  try {
    const filtroEstado = historial ? '' : `AND estado != 'COMPLETADA'`;
    const { rows } = await db.query(
      `SELECT id, numero, titulo, tipo_servicio, sector, cliente_nombre, direccion,
              lat, lng, programado_para, duracion_estimada_min, prioridad, estado,
              motivo_pendiente, actualizado_en
       FROM orden_trabajo
       WHERE tecnico_id = $1 ${filtroEstado}
       ORDER BY ${historial ? 'actualizado_en DESC' : 'programado_para ASC NULLS LAST'}`,
      [tecnico_id]
    );
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener órdenes.' });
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
// body: { estado_nuevo, motivo_pendiente? }  (motivo_pendiente obligatorio si estado_nuevo === 'PENDIENTE')
router.patch('/:id/estado', async (req, res) => {
  const { id } = req.params;
  const { estado_nuevo, motivo_pendiente } = req.body || {};
  if (!estado_nuevo) return res.status(400).json({ error: 'estado_nuevo es requerido.' });
  if (estado_nuevo === 'PENDIENTE' && !motivo_pendiente) {
    return res.status(400).json({ error: 'motivo_pendiente es requerido para marcar la orden como pendiente.' });
  }

  const client = await db.getClient();
  let otParaAvisos = null;
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT ot.*, t.nombre AS tecnico_nombre FROM orden_trabajo ot
       LEFT JOIN tecnico t ON t.id = ot.tecnico_id WHERE ot.id = $1 FOR UPDATE OF ot`,
      [id]
    );
    if (rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Orden no encontrada.' });
    }
    const ot = rows[0];
    const estadoActual = ot.estado;
    const permitidos = TRANSICIONES_VALIDAS[estadoActual] || [];
    if (!permitidos.includes(estado_nuevo)) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: `Transición no permitida de ${estadoActual} a ${estado_nuevo}.`,
        permitidos
      });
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

    await client.query(
      `UPDATE orden_trabajo
       SET estado = $1, actualizado_en = now(),
           motivo_pendiente = $2
       WHERE id = $3`,
      [estado_nuevo, estado_nuevo === 'PENDIENTE' ? motivo_pendiente : null, id]
    );
    const descripcionEvento = estado_nuevo === 'PENDIENTE' ? `Motivo: ${motivo_pendiente}` : null;
    await registrarEvento(client, id, `Cambio de estado: ${estadoActual} → ${estado_nuevo}`, descripcionEvento);

    await client.query('COMMIT');
    otParaAvisos = { ...ot, estado: estado_nuevo };
    res.json({ ok: true, estado: estado_nuevo });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: 'Error al actualizar el estado de la orden.' });
    return;
  } finally {
    client.release();
  }

  // Efectos secundarios (SMS al cliente, notificaciones internas) fuera de la
  // transacción — si fallan, no deben revertir el cambio de estado ya guardado.
  try {
    if (MENSAJES_CLIENTE[estado_nuevo] && otParaAvisos.cliente_telefono) {
      await enviarSMS(otParaAvisos.cliente_telefono, MENSAJES_CLIENTE[estado_nuevo](otParaAvisos));
    }
    if (estado_nuevo === 'COMPLETADA') {
      await notificarSupervisores({
        titulo: 'Orden completada',
        cuerpo: `${otParaAvisos.tecnico_nombre || 'Un técnico'} completó la orden ${otParaAvisos.numero} — ${otParaAvisos.cliente_nombre}.`,
        ot_id: otParaAvisos.id
      });
    }
    if (estado_nuevo === 'PENDIENTE') {
      await notificarSupervisores({
        titulo: 'Orden marcada como pendiente',
        cuerpo: `${otParaAvisos.tecnico_nombre || 'Un técnico'} dejó pendiente la orden ${otParaAvisos.numero} (${otParaAvisos.cliente_nombre}). Motivo: ${motivo_pendiente}`,
        ot_id: otParaAvisos.id
      });
    }
  } catch (err) {
    console.error('[ordenes] error en efectos secundarios (SMS/notificación):', err.message);
  }
});

module.exports = { router, TRANSICIONES_VALIDAS, registrarEvento };
