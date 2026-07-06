/* ============================================================
   push-client.js — pide permiso de notificaciones, registra el
   service worker y envía la suscripción al backend. Se usa igual
   desde la app del técnico y desde el panel de administración;
   solo cambia el endpoint y el token que se le pasa.
   ============================================================ */

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

// endpointSubscribe: '/api/push/subscribe' o '/api/admin/push/subscribe'
async function activarNotificacionesPush(endpointSubscribe, token) {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    return { ok: false, motivo: 'no_soportado' };
  }
  try {
    const permiso = await Notification.requestPermission();
    if (permiso !== 'granted') return { ok: false, motivo: 'permiso_denegado' };

    const cfg = window.__APP_CONFIG__ || (await fetch('/api/config').then((r) => r.json()));
    if (!cfg.vapidPublicKey) return { ok: false, motivo: 'vapid_no_configurado' };

    const registro = await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;

    let suscripcion = await registro.pushManager.getSubscription();
    if (!suscripcion) {
      suscripcion = await registro.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(cfg.vapidPublicKey)
      });
    }

    await fetch(endpointSubscribe, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ subscription: suscripcion })
    });
    return { ok: true };
  } catch (err) {
    console.warn('No se pudo activar notificaciones push:', err.message);
    return { ok: false, motivo: err.message };
  }
}
