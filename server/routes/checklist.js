// Guardar respuestas del checklist técnico (14 ítems / 4 secciones)
const express = require('express');
const router = express.Router();
const db = require('../db');

// POST /api/checklist
// body: { ot_id, item_codigo, seccion, pregunta, tipo, obligatorio, respuesta }
router.post('/', async (req, res) => {
  const { ot_id, item_codigo, seccion, pregunta, tipo, obligatorio, respuesta } = req.body || {};
  if (!ot_id || !item_codigo || !seccion || !pregunta || !tipo) {
    return res.status(400).json({ error: 'Faltan campos requeridos del checklist.' });
  }
  try {
    const { rows } = await db.query(
      `INSERT INTO checklist_respuesta (ot_id, item_codigo, seccion, pregunta, tipo, obligatorio, respuesta, respondido_en)
       VALUES ($1,$2,$3,$4,$5,COALESCE($6,true),$7, now())
       ON CONFLICT (ot_id, item_codigo)
       DO UPDATE SET respuesta = EXCLUDED.respuesta, respondido_en = now()
       RETURNING *`,
      [ot_id, item_codigo, seccion, pregunta, tipo, obligatorio, respuesta]
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al guardar la respuesta del checklist.' });
  }
});

module.exports = router;
