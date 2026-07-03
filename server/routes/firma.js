// Firma digital del cliente — guardarla dispara la transición a COMPLETADA
const express = require('express');
const router = express.Router();
const db = require('../db');
const { registrarEvento } = require('./ordenes');

// POST /api/firma
// body: { ot_id, firma_base64 }
router.post('/', async (req, res) => {
  const { ot_id, firma_base64 } = req.body || {};
  if (!ot_id || !firma_base64) {
    return res.status(400).json({ error: 'ot_id y firma_base64 son requeridos.' });
  }
  const client = await db.getClient();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `INSERT INTO firma_digital (ot_id, firma_base64, firmado_en)
       VALUES ($1,$2, now())
       ON CONFLICT (ot_id) DO UPDATE SET firma_base64 = EXCLUDED.firma_base64, firmado_en = now()
       RETURNING *`,
      [ot_id, firma_base64]
    );

    const ot = await client.query('SELECT estado FROM orden_trabajo WHERE id = $1 FOR UPDATE', [ot_id]);
    if (ot.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Orden no encontrada.' });
    }
    if (ot.rows[0].estado === 'PENDIENTE_CIERRE') {
      await client.query(
        `UPDATE orden_trabajo SET estado = 'COMPLETADA', actualizado_en = now() WHERE id = $1`,
        [ot_id]
      );
      await registrarEvento(client, ot_id, 'Cambio de estado: PENDIENTE_CIERRE → COMPLETADA', 'Firma digital capturada');
    }

    await client.query('COMMIT');
    res.status(201).json(rows[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: 'Error al guardar la firma digital.' });
  } finally {
    client.release();
  }
});

module.exports = router;
