// Guardar mediciones de calidad de agua: TDS / pH / PSI / cloro / salinidad
const express = require('express');
const router = express.Router();
const db = require('../db');

// POST /api/mediciones
// body: { ot_id, momento, tds, ph, psi, cloro, salinidad }
router.post('/', async (req, res) => {
  const { ot_id, momento, tds, ph, psi, cloro, salinidad, accion_uuid } = req.body || {};
  if (!ot_id || !momento) return res.status(400).json({ error: 'ot_id y momento son requeridos.' });
  if (!['entrada', 'salida'].includes(momento)) {
    return res.status(400).json({ error: 'momento debe ser "entrada" o "salida".' });
  }
  try {
    const { rows } = await db.query(
      `INSERT INTO medicion_agua (ot_id, momento, tds, ph, psi, cloro, salinidad, accion_uuid, medido_en)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8, now())
       ON CONFLICT (accion_uuid) DO UPDATE SET accion_uuid = EXCLUDED.accion_uuid
       RETURNING *`,
      [ot_id, momento, tds ?? null, ph ?? null, psi ?? null, cloro ?? null, salinidad ?? null, accion_uuid || null]
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al guardar la medición de agua.' });
  }
});

module.exports = router;
