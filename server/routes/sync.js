// Endpoint único de sincronización: recibe un lote de acciones pendientes
// (checklist + fotos + mediciones + consumo + firma) capturadas offline y
// las procesa EN ORDEN dentro de una sola transacción por acción, de forma
// idempotente (accion_uuid) para que un reintento nunca duplique datos.
const express = require('express');
const router = express.Router();
const db = require('../db');
const { registrarEvento } = require('./ordenes');
const { enviarSMS } = require('../lib/sms');
const { notificarSupervisores } = require('../lib/notificar');

const MENSAJES_CLIENTE = {
  EN_CAMINO: (ot) => `Filtrastic: tu técnico va en camino para tu servicio "${ot.titulo}" (orden ${ot.numero}). Te avisamos cuando llegue.`,
  EN_SITIO: (ot) => `Filtrastic: tu técnico llegó y ya está iniciando el servicio "${ot.titulo}" (orden ${ot.numero}).`
};

// POST /api/sync
// body: { acciones: [ { tipo, accion_uuid, ot_id, payload }, ... ] }
// tipo ∈ 'checklist' | 'evidencia' | 'medicion' | 'consumo' | 'firma' | 'estado'
router.post('/', async (req, res) => {
  const { acciones } = req.body || {};
  if (!Array.isArray(acciones)) {
    return res.status(400).json({ error: 'acciones debe ser un arreglo.' });
  }

  const resultados = [];

  for (const accion of acciones) {
    const client = await db.getClient();
    try {
      await client.query('BEGIN');
      const { tipo, accion_uuid, ot_id, payload } = accion;

      switch (tipo) {
        case 'checklist': {
          const { item_codigo, seccion, pregunta, tipo: tipoItem, obligatorio, respuesta } = payload;
          const { rows } = await client.query(
            `INSERT INTO checklist_respuesta (ot_id, item_codigo, seccion, pregunta, tipo, obligatorio, respuesta, respondido_en)
             VALUES ($1,$2,$3,$4,$5,COALESCE($6,true),$7, now())
             ON CONFLICT (ot_id, item_codigo)
             DO UPDATE SET respuesta = EXCLUDED.respuesta, respondido_en = now()
             RETURNING *`,
            [ot_id, item_codigo, seccion, pregunta, tipoItem, obligatorio, respuesta]
          );
          resultados.push({ accion_uuid, ok: true, registro: rows[0] });
          break;
        }
        case 'evidencia': {
          const { etapa, url } = payload;
          const { rows } = await client.query(
            `INSERT INTO evidencia_foto (ot_id, etapa, url, accion_uuid, tomada_en) VALUES ($1,$2,$3,$4, now())
             ON CONFLICT (accion_uuid) DO UPDATE SET accion_uuid = EXCLUDED.accion_uuid
             RETURNING *`,
            [ot_id, etapa, url, accion_uuid]
          );
          resultados.push({ accion_uuid, ok: true, registro: rows[0] });
          break;
        }
        case 'medicion': {
          const { momento, tds, ph, psi, cloro, salinidad } = payload;
          const { rows } = await client.query(
            `INSERT INTO medicion_agua (ot_id, momento, tds, ph, psi, cloro, salinidad, accion_uuid, medido_en)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8, now())
             ON CONFLICT (accion_uuid) DO UPDATE SET accion_uuid = EXCLUDED.accion_uuid
             RETURNING *`,
            [ot_id, momento, tds ?? null, ph ?? null, psi ?? null, cloro ?? null, salinidad ?? null, accion_uuid]
          );
          resultados.push({ accion_uuid, ok: true, registro: rows[0] });
          break;
        }
        case 'consumo': {
          const { item_id, cantidad } = payload;
          const existente = await client.query('SELECT * FROM consumo_material WHERE accion_uuid = $1', [accion_uuid]);
          if (existente.rows.length > 0) {
            resultados.push({ accion_uuid, ok: true, ya_procesado: true });
          } else {
            const consumo = await client.query(
              `INSERT INTO consumo_material (ot_id, item_id, cantidad, accion_uuid) VALUES ($1,$2,$3,$4) RETURNING *`,
              [ot_id, item_id, cantidad, accion_uuid]
            );
            const item = await client.query(
              `UPDATE inventario_item SET stock_actual = stock_actual - $1 WHERE id = $2 RETURNING *`,
              [cantidad, item_id]
            );
            if (item.rows[0] && item.rows[0].stock_actual < item.rows[0].stock_minimo) {
              await client.query(
                `INSERT INTO alerta_stock (item_id, stock_actual, stock_minimo) VALUES ($1,$2,$3)`,
                [item_id, item.rows[0].stock_actual, item.rows[0].stock_minimo]
              );
            }
            await client.query(
              `UPDATE tecnico_inventario ti SET cantidad_actual = GREATEST(cantidad_actual - $1, 0), actualizado_en = now()
               FROM orden_trabajo ot
               WHERE ot.id = $2 AND ti.tecnico_id = ot.tecnico_id AND ti.item_id = $3`,
              [cantidad, ot_id, item_id]
            );
            resultados.push({ accion_uuid, ok: true, registro: consumo.rows[0] });
          }
          break;
        }
        case 'firma': {
          const { firma_base64 } = payload;
          const { rows } = await client.query(
            `INSERT INTO firma_digital (ot_id, firma_base64, firmado_en) VALUES ($1,$2, now())
             ON CONFLICT (ot_id) DO UPDATE SET firma_base64 = EXCLUDED.firma_base64, firmado_en = now()
             RETURNING *`,
            [ot_id, firma_base64]
          );
          const ot = await client.query('SELECT estado FROM orden_trabajo WHERE id = $1 FOR UPDATE', [ot_id]);
          if (ot.rows[0] && ot.rows[0].estado === 'PENDIENTE_CIERRE') {
            await client.query(
              `UPDATE orden_trabajo SET estado = 'COMPLETADA', actualizado_en = now() WHERE id = $1`,
              [ot_id]
            );
            await registrarEvento(client, ot_id, 'Cambio de estado: PENDIENTE_CIERRE → COMPLETADA', 'Firma digital capturada (sync)');
          }
          resultados.push({ accion_uuid, ok: true, registro: rows[0] });
          break;
        }
        case 'estado': {
          const { estado_nuevo, motivo_pendiente } = payload;
          const actual = await client.query(
            `SELECT ot.*, t.nombre AS tecnico_nombre FROM orden_trabajo ot
             LEFT JOIN tecnico t ON t.id = ot.tecnico_id WHERE ot.id = $1 FOR UPDATE OF ot`,
            [ot_id]
          );
          if (actual.rows.length && actual.rows[0].estado !== estado_nuevo) {
            await client.query(
              `UPDATE orden_trabajo SET estado = $1, actualizado_en = now(), motivo_pendiente = $2 WHERE id = $3`,
              [estado_nuevo, estado_nuevo === 'PENDIENTE' ? (motivo_pendiente || 'Sin detalle (capturado offline)') : null, ot_id]
            );
            await registrarEvento(client, ot_id, `Cambio de estado: ${actual.rows[0].estado} → ${estado_nuevo}`, 'Sincronizado desde offline');

            // Efectos secundarios best-effort — no deben tumbar la sincronización si fallan.
            const ot = { ...actual.rows[0], estado: estado_nuevo };
            (async () => {
              try {
                if (MENSAJES_CLIENTE[estado_nuevo] && ot.cliente_telefono) {
                  await enviarSMS(ot.cliente_telefono, MENSAJES_CLIENTE[estado_nuevo](ot));
                }
                if (estado_nuevo === 'COMPLETADA') {
                  await notificarSupervisores({
                    titulo: 'Orden completada',
                    cuerpo: `${ot.tecnico_nombre || 'Un técnico'} completó la orden ${ot.numero} — ${ot.cliente_nombre}.`,
                    ot_id: ot.id
                  });
                }
                if (estado_nuevo === 'PENDIENTE') {
                  await notificarSupervisores({
                    titulo: 'Orden marcada como pendiente',
                    cuerpo: `${ot.tecnico_nombre || 'Un técnico'} dejó pendiente la orden ${ot.numero} (${ot.cliente_nombre}). Motivo: ${motivo_pendiente || 'sin detalle'}`,
                    ot_id: ot.id
                  });
                }
              } catch (e) {
                console.error('[sync] error en efectos secundarios de estado:', e.message);
              }
            })();
          }
          resultados.push({ accion_uuid, ok: true });
          break;
        }
        default:
          resultados.push({ accion_uuid, ok: false, error: `Tipo de acción desconocido: ${tipo}` });
          await client.query('ROLLBACK');
          client.release();
          continue;
      }

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      console.error('Error procesando acción de sync:', accion, err);
      resultados.push({ accion_uuid: accion.accion_uuid, ok: false, error: err.message });
    } finally {
      client.release();
    }
  }

  res.json({ resultados });
});

module.exports = router;
