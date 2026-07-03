/* ============================================================
   sync-engine.js — cola offline → sube al recuperar señal
   Revisa la conexión cada 15 segundos (regla del documento de
   arquitectura, sección 2) y envía en orden todo lo pendiente
   al endpoint único /api/sync.
   ============================================================ */

let sincronizando = false;

async function intentarSincronizar() {
  if (sincronizando) return;
  if (!navigator.onLine) { actualizarBadgeSync(); return; }
  if (!estadoApp.token) return;

  const pendientes = (await idbGetAll('cola_acciones')).filter(a => a.estado === 'pendiente');
  if (pendientes.length === 0) { actualizarBadgeSync(); return; }

  sincronizando = true;
  try {
    // Se envían en el orden en que se crearon, tal como exige el documento de arquitectura
    pendientes.sort((a, b) => a.creado_en - b.creado_en);
    const lote = pendientes.map(a => ({ tipo: a.tipo, accion_uuid: a.accion_uuid, ot_id: a.ot_id, payload: a.payload }));

    const resp = await fetch('/api/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${estadoApp.token}` },
      body: JSON.stringify({ acciones: lote })
    });

    if (!resp.ok) throw new Error('El servidor rechazó el lote de sincronización.');
    const data = await resp.json();

    // El técnico nunca ve un error: si una acción individual falla, se reintenta
    // sola en el próximo ciclo; las que sí se confirmaron se marcan como sincronizadas.
    for (const resultado of data.resultados) {
      if (resultado.ok) {
        await idbDelete('cola_acciones', resultado.accion_uuid);
      }
    }
  } catch (err) {
    // Sin conexión real o error de red: se reintentará en el próximo ciclo de 15s
    console.warn('Sincronización pendiente, se reintentará:', err.message);
  } finally {
    sincronizando = false;
    actualizarBadgeSync();
  }
}

// Regla del documento: "Un service worker revisa la conexión cada 15 segundos"
setInterval(intentarSincronizar, 15000);

// Primer intento al cargar, por si ya hay acciones pendientes de una sesión anterior
window.addEventListener('load', () => setTimeout(intentarSincronizar, 1500));
