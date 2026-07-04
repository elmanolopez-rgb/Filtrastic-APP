// Notificaciones push del navegador (Web Push / VAPID) — sin costo, sin
// depender de un proveedor externo. Permite avisar a técnicos y
// administradores aunque tengan la app cerrada, mientras la sesión siga
// activa en ese dispositivo (el navegador mantiene la suscripción).
const webpush = require('web-push');
const db = require('./db');

const VAPID_PUBLIC = process.env.VAPID_PUBLIC_KEY;
const VAPID_PRIVATE = process.env.VAPID_PRIVATE_KEY;
const habilitado = Boolean(VAPID_PUBLIC && VAPID_PRIVATE);

if (habilitado) {
  webpush.setVapidDetails('mailto:soporte@tuempresa.com', VAPID_PUBLIC, VAPID_PRIVATE);
} else {
  console.warn('Push notifications deshabilitadas: faltan VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY en el entorno.');
}

async function guardarSuscripcion(destinatario_tipo, destinatario_id, suscripcion) {
  await db.query(
    `INSERT INTO push_subscription (destinatario_tipo, destinatario_id, endpoint, p256dh, auth)
     VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (endpoint) DO UPDATE SET destinatario_tipo = EXCLUDED.destinatario_tipo, destinatario_id = EXCLUDED.destinatario_id`,
    [destinatario_tipo, destinatario_id, suscripcion.endpoint, suscripcion.keys.p256dh, suscripcion.keys.auth]
  );
}

// Envía el push real (si está configurado) y siempre deja un registro en
// la tabla `notificacion` para que se pueda ver el historial en pantalla
// aunque el navegador no soporte o no haya aceptado notificaciones push.
async function notificar(destinatario_tipo, destinatario_id, tipo, mensaje, ot_id = null) {
  await db.query(
    `INSERT INTO notificacion (destinatario_tipo, destinatario_id, ot_id, tipo, mensaje) VALUES ($1,$2,$3,$4,$5)`,
    [destinatario_tipo, destinatario_id, ot_id, tipo, mensaje]
  );

  if (!habilitado) return;

  const { rows } = await db.query(
    `SELECT * FROM push_subscription WHERE destinatario_tipo = $1 AND destinatario_id = $2`,
    [destinatario_tipo, destinatario_id]
  );

  const payload = JSON.stringify({ titulo: tipo === 'NUEVA_ORDEN' ? 'Nueva orden asignada' : 'Actualización de orden', mensaje, ot_id });

  for (const sub of rows) {
    const suscripcion = { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } };
    try {
      await webpush.sendNotification(suscripcion, payload);
    } catch (err) {
      // Suscripción vencida o inválida (410/404) — se elimina para no seguir intentando
      if (err.statusCode === 410 || err.statusCode === 404) {
        await db.query('DELETE FROM push_subscription WHERE endpoint = $1', [sub.endpoint]);
      } else {
        console.warn('No se pudo enviar push:', err.message);
      }
    }
  }
}

module.exports = { habilitado, guardarSuscripcion, notificar, vapidPublicKey: VAPID_PUBLIC };
