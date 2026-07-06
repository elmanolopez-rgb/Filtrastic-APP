// Envío de SMS al teléfono del cliente cuando el técnico marca "en camino"
// y cuando marca "llegada". Usa la API REST de Twilio directamente (sin el
// SDK, para no sumar una dependencia pesada) — solo necesita variables de
// entorno. Si no están configuradas, no rompe nada: solo deja constancia en
// el log del servidor, para que el resto de la app siga funcionando en modo
// demo/desarrollo sin cuenta de Twilio.

const TWILIO_SID = process.env.TWILIO_ACCOUNT_SID;
const TWILIO_TOKEN = process.env.TWILIO_AUTH_TOKEN;
const TWILIO_FROM = process.env.TWILIO_FROM_NUMBER;

function normalizarTelefono(telefono, codigoPaisPorDefecto) {
  if (!telefono) return null;
  const limpio = telefono.replace(/[^\d+]/g, '');
  if (limpio.startsWith('+')) return limpio;
  const cc = codigoPaisPorDefecto || process.env.SMS_CODIGO_PAIS_DEFECTO || '+502'; // Guatemala
  return `${cc}${limpio}`;
}

async function enviarSMS(telefonoDestino, mensaje) {
  const destino = normalizarTelefono(telefonoDestino);
  if (!destino) {
    console.warn('[SMS] Sin número de teléfono del cliente, no se envía SMS.');
    return { ok: false, motivo: 'sin_telefono' };
  }

  if (!TWILIO_SID || !TWILIO_TOKEN || !TWILIO_FROM) {
    console.log(`[SMS][SIMULADO — configura TWILIO_* en .env para enviar de verdad] Para: ${destino} · "${mensaje}"`);
    return { ok: true, simulado: true };
  }

  try {
    const url = `https://api.twilio.com/2010-04-01/Accounts/${TWILIO_SID}/Messages.json`;
    const body = new URLSearchParams({ To: destino, From: TWILIO_FROM, Body: mensaje });
    const auth = Buffer.from(`${TWILIO_SID}:${TWILIO_TOKEN}`).toString('base64');
    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': `Basic ${auth}`,
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      console.error('[SMS] Error de Twilio:', data);
      return { ok: false, motivo: data.message || 'error_twilio' };
    }
    return { ok: true, sid: data.sid };
  } catch (err) {
    console.error('[SMS] Error al enviar:', err.message);
    return { ok: false, motivo: err.message };
  }
}

module.exports = { enviarSMS, normalizarTelefono };
