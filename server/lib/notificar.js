// Punto único para notificar a un técnico o a un supervisor: siempre queda
// guardada en la tabla `notificacion` (así aparece al entrar a la app aunque
// no tenga push activo) y además se intenta enviar por Web Push para que
// llegue al instante incluso con la app cerrada.
const db = require('../db');
const { enviarPush } = require('./push');

// destinatarioTipo: 'tecnico' | 'supervisor'
async function notificar(destinatarioTipo, destinatarioId, { titulo, cuerpo, ot_id = null, url = '/' }) {
  const { rows } = await db.query(
    `INSERT INTO notificacion (destinatario_tipo, destinatario_id, ot_id, titulo, cuerpo)
     VALUES ($1,$2,$3,$4,$5) RETURNING *`,
    [destinatarioTipo, destinatarioId, ot_id, titulo, cuerpo || null]
  );
  enviarPush(destinatarioTipo, destinatarioId, { titulo, cuerpo, url, ot_id }).catch((err) =>
    console.error('[notificar] error enviando push:', err.message)
  );
  return rows[0];
}

// Notifica a TODOS los supervisores/administradores activos a la vez
// (usado cuando una orden se cierra o se marca pendiente).
async function notificarSupervisores({ titulo, cuerpo, ot_id = null, url = '/admin.html' }) {
  const { rows } = await db.query('SELECT id FROM supervisor WHERE activo = true');
  await Promise.all(rows.map((s) => notificar('supervisor', s.id, { titulo, cuerpo, ot_id, url })));
}

module.exports = { notificar, notificarSupervisores };
