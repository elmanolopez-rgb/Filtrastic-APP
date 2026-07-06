// Suscripción Web Push y notificaciones internas del TÉCNICO (requireAuth ya
// aplicado por server/index.js antes de llegar aquí).
const express = require('express');
const router = express.Router();
const db = require('../db');

// POST /api/push/subscribe
router.post('/subscribe', async (req, res) => {
  const { endpoint, keys } = req.body?.subscription || req.body || {};
  if (!endpoint || !keys?.p256dh || !keys?.auth) {
    return res.status(400).json({ error: 'Suscripción push inválida.' });
  }
  try {
    await db.query(
      `INSERT INTO push_subscripcion (destinatario_tipo, destinatario_id, endpoint, p256dh, auth)
       VALUES ('tecnico',$1,$2,$3,$4)
       ON CONFLICT (endpoint) DO UPDATE SET destinatario_id = EXCLUDED.destinatario_id`,
      [req.tecnico.id, endpoint, keys.p256dh, keys.auth]
    );
    res.status(201).json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al guardar la suscripción push.' });
  }
});

// GET /api/push/notificaciones -> lista para el técnico (aunque no tenga push activo)
router.get('/notificaciones', async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT * FROM notificacion WHERE destinatario_tipo = 'tecnico' AND destinatario_id = $1
       ORDER BY creado_en DESC LIMIT 50`,
      [req.tecnico.id]
    );
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener notificaciones.' });
  }
});

// PATCH /api/push/notificaciones/:id/leida
router.patch('/notificaciones/:id/leida', async (req, res) => {
  try {
    await db.query(
      `UPDATE notificacion SET leida = true WHERE id = $1 AND destinatario_tipo = 'tecnico' AND destinatario_id = $2`,
      [req.params.id, req.tecnico.id]
    );
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al marcar la notificación.' });
  }
});

module.exports = router;
