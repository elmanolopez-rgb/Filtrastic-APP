// Endpoints para registrar/consultar suscripciones de notificaciones push
// y notificaciones en pantalla (historial), tanto para técnicos como
// para administradores/supervisores.
const express = require('express');
const router = express.Router();
const db = require('../db');
const push = require('../push');
const { verifyToken } = require('../middleware/auth');

// Detecta si el token es de técnico o de administrador/supervisor y
// devuelve { tipo, id } sin exigir un rol específico (cualquier sesión válida).
function identificar(req, res, next) {
  const header = req.headers['authorization'] || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  const payload = verifyToken(token);
  if (!payload) return res.status(401).json({ error: 'No autorizado.' });
  if (payload.tipo === 'supervisor') {
    req.destinatario = { tipo: 'supervisor', id: payload.id };
  } else {
    req.destinatario = { tipo: 'tecnico', id: payload.id };
  }
  next();
}

// GET /api/push/vapid-public-key -> clave pública para suscribirse en el navegador
router.get('/vapid-public-key', (req, res) => {
  res.json({ publicKey: push.vapidPublicKey || null, habilitado: push.habilitado });
});

// POST /api/push/subscribe  { subscription }
router.post('/subscribe', identificar, async (req, res) => {
  try {
    const { subscription } = req.body || {};
    if (!subscription || !subscription.endpoint) {
      return res.status(400).json({ error: 'subscription es requerido.' });
    }
    await push.guardarSuscripcion(req.destinatario.tipo, req.destinatario.id, subscription);
    res.status(201).json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al guardar la suscripción.' });
  }
});

// GET /api/push/notificaciones -> historial en pantalla (fallback si el push del navegador no llegó)
router.get('/notificaciones', identificar, async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT * FROM notificacion WHERE destinatario_tipo = $1 AND destinatario_id = $2
       ORDER BY creado_en DESC LIMIT 30`,
      [req.destinatario.tipo, req.destinatario.id]
    );
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener notificaciones.' });
  }
});

// PATCH /api/push/notificaciones/:id/leido
router.patch('/notificaciones/:id/leido', identificar, async (req, res) => {
  try {
    await db.query(
      `UPDATE notificacion SET leido = true WHERE id = $1 AND destinatario_tipo = $2 AND destinatario_id = $3`,
      [req.params.id, req.destinatario.tipo, req.destinatario.id]
    );
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al marcar la notificación.' });
  }
});

module.exports = router;
