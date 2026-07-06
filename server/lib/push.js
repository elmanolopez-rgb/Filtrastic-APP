// Web Push estándar (VAPID) — no depende de Firebase. Con esto, mientras el
// técnico/supervisor haya aceptado notificaciones una vez (sesión iniciada
// en el navegador y permiso concedido), le llegan avisos aunque la PWA esté
// cerrada, igual que cualquier notificación push nativa de Android/Chrome.
//
// Para activarlo: generar un par de llaves una sola vez con
//   node scripts/generate-vapid.js
// y copiar el resultado a VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY en .env (o en
// Secrets de Render/Replit). Sin esas llaves, el envío se omite en silencio
// (log de aviso) para no romper el resto de la app.

const webpush = require('web-push');
const db = require('../db');

const PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY;
const PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY;
const SUBJECT = process.env.VAPID_SUBJECT || 'mailto:soporte@example.com';

let configurado = false;
if (PUBLIC_KEY && PRIVATE_KEY) {
  webpush.setVapidDetails(SUBJECT, PUBLIC_KEY, PRIVATE_KEY);
  configurado = true;
} else {
  console.warn('[PUSH] VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY no configuradas — las notificaciones push quedan desactivadas hasta que corras scripts/generate-vapid.js y las agregues al .env.');
}

// Envía la notificación a TODAS las suscripciones activas de un destinatario
// (una persona puede tener varios dispositivos/navegadores registrados).
async function enviarPush(destinatarioTipo, destinatarioId, payload) {
  if (!configurado) return { ok: false, motivo: 'vapid_no_configurado' };

  const { rows } = await db.query(
    'SELECT * FROM push_subscripcion WHERE destinatario_tipo = $1 AND destinatario_id = $2',
    [destinatarioTipo, destinatarioId]
  );
  if (rows.length === 0) return { ok: false, motivo: 'sin_suscripcion' };

  const cuerpo = JSON.stringify(payload);
  const resultados = await Promise.allSettled(
    rows.map((sub) =>
      webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        cuerpo
      )
    )
  );

  // Si una suscripción ya no es válida (410 Gone / 404), se elimina para no
  // seguir intentando enviarle en cada evento futuro.
  await Promise.all(
    resultados.map((r, i) => {
      if (r.status === 'rejected' && [404, 410].includes(r.reason && r.reason.statusCode)) {
        return db.query('DELETE FROM push_subscripcion WHERE id = $1', [rows[i].id]);
      }
      return Promise.resolve();
    })
  );

  return { ok: true, enviados: resultados.filter((r) => r.status === 'fulfilled').length };
}

module.exports = { enviarPush, vapidConfigurado: () => configurado, publicKey: () => PUBLIC_KEY };
