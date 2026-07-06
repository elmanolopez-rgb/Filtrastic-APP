/* ============================================================
   Filtrastic App Técnico — lógica de pantallas + IndexedDB
   Regla dura del proyecto: ninguna pantalla se bloquea por falta
   de señal. Toda acción se guarda primero en IndexedDB.
   ============================================================ */

const DB_NAME = 'filtrastic-db';
const DB_VERSION = 2;
let db;

// Definición fija del checklist técnico: 14 ítems / 4 secciones
const CHECKLIST_DEFINICION = [
  { item_codigo: 'c1', seccion: 'DIAGNOSTICO', pregunta: '¿El sistema anterior presenta fugas visibles?', tipo: 'YESNO', obligatorio: true },
  { item_codigo: 'c2', seccion: 'DIAGNOSTICO', pregunta: '¿La presión de entrada es adecuada (30-60 PSI)?', tipo: 'YESNO', obligatorio: true },
  { item_codigo: 'c3', seccion: 'DIAGNOSTICO', pregunta: '¿El espacio de instalación es accesible y ventilado?', tipo: 'YESNO', obligatorio: true },
  { item_codigo: 'c4', seccion: 'DIAGNOSTICO', pregunta: 'Notas del diagnóstico inicial', tipo: 'TEXT', obligatorio: false },
  { item_codigo: 'c5', seccion: 'INSTALACION', pregunta: '¿Se instalaron todos los filtros según especificación?', tipo: 'YESNO', obligatorio: true },
  { item_codigo: 'c6', seccion: 'INSTALACION', pregunta: '¿Las conexiones fueron probadas sin fugas?', tipo: 'YESNO', obligatorio: true },
  { item_codigo: 'c7', seccion: 'INSTALACION', pregunta: '¿El sistema quedó nivelado y fijado correctamente?', tipo: 'YESNO', obligatorio: true },
  { item_codigo: 'c8', seccion: 'INSTALACION', pregunta: 'Tiempo de instalación (minutos)', tipo: 'NUMERIC', obligatorio: false },
  { item_codigo: 'c9', seccion: 'CALIDAD', pregunta: '¿El flujo de salida es estable?', tipo: 'YESNO', obligatorio: true },
  { item_codigo: 'c10', seccion: 'CALIDAD', pregunta: '¿El agua de salida cumple los parámetros esperados?', tipo: 'YESNO', obligatorio: true },
  { item_codigo: 'c11', seccion: 'CALIDAD', pregunta: 'Observaciones de calidad', tipo: 'TEXT', obligatorio: false },
  { item_codigo: 'c12', seccion: 'ENTREGA', pregunta: '¿Se explicó el mantenimiento al cliente?', tipo: 'YESNO', obligatorio: true },
  { item_codigo: 'c13', seccion: 'ENTREGA', pregunta: '¿El área de trabajo quedó limpia y ordenada?', tipo: 'YESNO', obligatorio: true },
  { item_codigo: 'c14', seccion: 'ENTREGA', pregunta: 'Comentario final para el cliente', tipo: 'TEXT', obligatorio: false }
];

const SECCION_LABEL = { DIAGNOSTICO: 'Diagnóstico', INSTALACION: 'Instalación', CALIDAD: 'Pruebas de calidad', ENTREGA: 'Entrega' };

let estadoApp = { token: null, tecnico: null, otActual: null, detalleActual: null, respuestasChecklist: {} };

/* ---------------- IndexedDB ---------------- */
function abrirDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const _db = e.target.result;
      if (!_db.objectStoreNames.contains('sesion')) _db.createObjectStore('sesion', { keyPath: 'clave' });
      if (!_db.objectStoreNames.contains('ordenes')) _db.createObjectStore('ordenes', { keyPath: 'id' });
      if (!_db.objectStoreNames.contains('detalle_ot')) _db.createObjectStore('detalle_ot', { keyPath: 'ot_id' });
      if (!_db.objectStoreNames.contains('cola_acciones')) {
        const store = _db.createObjectStore('cola_acciones', { keyPath: 'accion_uuid' });
        store.createIndex('estado', 'estado');
      }
      if (!_db.objectStoreNames.contains('inventario')) _db.createObjectStore('inventario', { keyPath: 'id' });
      if (!_db.objectStoreNames.contains('mi_inventario_cache')) _db.createObjectStore('mi_inventario_cache', { keyPath: 'clave' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function idbPut(store, valor) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).put(valor);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
function idbGet(store, clave) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readonly');
    const req = tx.objectStore(store).get(clave);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
function idbGetAll(store) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readonly');
    const req = tx.objectStore(store).getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
function idbDelete(store, clave) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).delete(clave);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function uuid() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = Math.random() * 16 | 0;
    return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
  });
}

/* ---------------- Encolar acción pendiente (siempre primero, sin bloquear) ---------------- */
async function encolarAccion(tipo, ot_id, payload) {
  const accion = { accion_uuid: uuid(), tipo, ot_id, payload, creado_en: Date.now(), estado: 'pendiente' };
  await idbPut('cola_acciones', accion);
  actualizarBadgeSync();
  intentarSincronizar(); // dispara intento inmediato; si falla, el intervalo de 15s reintentará
  return accion;
}

/* ---------------- API helper: intenta red, nunca bloquea la UI esperando ---------------- */
async function apiFetch(path, opciones = {}) {
  const headers = Object.assign({ 'Content-Type': 'application/json' }, opciones.headers || {});
  if (estadoApp.token) headers['Authorization'] = `Bearer ${estadoApp.token}`;
  const resp = await fetch(path, { ...opciones, headers });
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({ error: 'Error de red' }));
    throw Object.assign(new Error(err.error || 'Error de red'), { status: resp.status, detalle: err });
  }
  return resp.json();
}

/* ---------------- Navegación de pantallas ---------------- */
function mostrarPantalla(id) {
  document.querySelectorAll('.pantalla').forEach(p => p.classList.remove('activa'));
  document.getElementById(id).classList.add('activa');
}
document.querySelectorAll('[data-volver]').forEach(btn => {
  btn.addEventListener('click', () => mostrarPantalla(btn.dataset.volver));
});

/* ---------------- Login ---------------- */
document.getElementById('btn-login').addEventListener('click', async () => {
  const usuario = document.getElementById('login-usuario').value.trim();
  const password = document.getElementById('login-password').value;
  const errorBox = document.getElementById('login-error');
  errorBox.classList.add('oculto');
  if (!usuario || !password) {
    errorBox.textContent = 'Ingresa usuario y contraseña.';
    errorBox.classList.remove('oculto');
    return;
  }
  try {
    const resp = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usuario, password })
    });
    const data = await resp.json();
    if (!resp.ok) throw new Error(data.error || 'No se pudo iniciar sesión.');
    estadoApp.token = data.token;
    estadoApp.tecnico = data.tecnico;
    await idbPut('sesion', { clave: 'auth', token: data.token, tecnico: data.tecnico });
    if (typeof activarNotificacionesPush === 'function') {
      activarNotificacionesPush('/api/push/subscribe', data.token);
    }
    await cargarDashboard();
    mostrarPantalla('pantalla-dashboard');
  } catch (err) {
    // Si no hay red, permitimos reintento; el login requiere conexión al menos la primera vez.
    errorBox.textContent = err.message.includes('fetch') ? 'Sin conexión. Se necesita Internet solo para el primer inicio de sesión.' : err.message;
    errorBox.classList.remove('oculto');
  }
});

document.getElementById('btn-cerrar-sesion').addEventListener('click', async () => {
  estadoApp.token = null;
  estadoApp.tecnico = null;
  await idbDelete('sesion', 'auth');
  mostrarPantalla('pantalla-login');
});

document.getElementById('btn-ver-historial').addEventListener('click', renderHistorial);
document.getElementById('btn-ver-mi-inventario').addEventListener('click', renderMiInventario);

async function renderHistorial() {
  mostrarPantalla('pantalla-historial');
  const cont = document.getElementById('historial-contenido');
  cont.innerHTML = '<p class="meta">Cargando...</p>';
  let ordenes = [];
  try {
    ordenes = await apiFetch(`/api/ordenes?tecnico_id=${estadoApp.tecnico.id}&historial=1`);
  } catch {
    ordenes = (await idbGetAll('ordenes')).filter(o => o.estado === 'COMPLETADA' || o.estado === 'PENDIENTE');
  }
  if (ordenes.length === 0) {
    cont.innerHTML = '<p style="text-align:center;color:var(--texto-suave);">Todavía no tienes órdenes trabajadas.</p>';
    return;
  }
  cont.innerHTML = ordenes.map(o => `
    <div class="ot-item">
      <div class="titulo">${o.numero} · ${o.titulo}</div>
      <div class="meta">${o.cliente_nombre} — ${o.sector}</div>
      <div style="margin-top:8px;display:flex;justify-content:space-between;align-items:center;">
        <span class="badge">${o.estado.replace('_',' ')}</span>
        <span class="meta">${new Date(o.actualizado_en).toLocaleString('es-GT')}</span>
      </div>
      ${o.motivo_pendiente ? `<p class="meta" style="color:#b45309;">Motivo: ${o.motivo_pendiente}</p>` : ''}
    </div>
  `).join('');
  cont.querySelectorAll('.ot-item').forEach((el, i) => el.addEventListener('click', () => abrirDetalle(ordenes[i].id)));
}

async function renderMiInventario() {
  mostrarPantalla('pantalla-mi-inventario');
  const cont = document.getElementById('mi-inventario-contenido');
  cont.innerHTML = '<p class="meta">Cargando...</p>';
  let items = [];
  try {
    items = await apiFetch('/api/inventario/mio');
    await idbPut('mi_inventario_cache', { clave: 'actual', items });
  } catch {
    const cache = await idbGet('mi_inventario_cache', 'actual');
    items = cache ? cache.items : [];
  }
  if (items.length === 0) {
    cont.innerHTML = '<p style="text-align:center;color:var(--texto-suave);">Aún no tienes material asignado. Pídele al administrador que te cargue tu mini-inventario.</p>';
    return;
  }
  cont.innerHTML = items.map(it => `
    <div class="ot-item">
      <div class="titulo">${it.nombre}</div>
      <div class="meta">${it.codigo} · ${it.categoria || ''}</div>
      <div style="margin-top:6px;display:flex;justify-content:space-between;">
        <span class="meta">Asignado histórico: ${it.cantidad_asignada} ${it.unidad}</span>
        <span class="badge">${it.cantidad_actual} ${it.unidad} en mano</span>
      </div>
    </div>
  `).join('');
}

/* ---------------- Dashboard ---------------- */
async function cargarDashboard() {
  const contenedor = document.getElementById('lista-ordenes');
  let ordenes = [];
  try {
    ordenes = await apiFetch(`/api/ordenes?tecnico_id=${estadoApp.tecnico.id}`);
    for (const o of ordenes) await idbPut('ordenes', o);
  } catch {
    ordenes = await idbGetAll('ordenes'); // sin señal: usar caché local
  }
  contenedor.innerHTML = '';
  if (ordenes.length === 0) {
    contenedor.innerHTML = '<p style="text-align:center;color:var(--texto-suave);">No tienes órdenes pendientes hoy.</p>';
    return;
  }
  ordenes.forEach(o => {
    const div = document.createElement('div');
    div.className = 'ot-item';
    div.innerHTML = `
      <div class="titulo">${o.numero} · ${o.titulo}</div>
      <div class="meta">${o.cliente_nombre} — ${o.sector}</div>
      <div class="meta">${o.direccion || ''}</div>
      <div style="margin-top:8px;display:flex;justify-content:space-between;align-items:center;">
        <span class="badge ${o.prioridad || ''}">${o.prioridad || 'NORMAL'}</span>
        <span class="meta">${o.estado.replace('_',' ')}</span>
      </div>`;
    div.addEventListener('click', () => abrirDetalle(o.id));
    contenedor.appendChild(div);
  });
}

/* ---------------- Detalle de OT ---------------- */
const SIGUIENTE_ESTADO = {
  ASIGNADA: 'EN_CAMINO', EN_CAMINO: 'EN_SITIO', EN_SITIO: 'EN_EJECUCION',
  EN_EJECUCION: 'PENDIENTE_CIERRE', PENDIENTE_CIERRE: 'COMPLETADA'
};
const ACCION_LABEL = {
  ASIGNADA: 'Iniciar traslado', EN_CAMINO: 'Marcar llegada (check-in)',
  EN_SITIO: 'Iniciar checklist', EN_EJECUCION: 'Marcar listo para cierre',
  PENDIENTE_CIERRE: 'Ir a firma del cliente'
};
// Desde cuál estado se puede reanudar cuando la orden estaba en PENDIENTE.
// Se guarda al marcar pendiente para saber a dónde volver.
const ESTADOS_CON_EXCEPCION = ['EN_CAMINO', 'EN_SITIO', 'EN_EJECUCION', 'PENDIENTE_CIERRE'];

async function abrirDetalle(ot_id) {
  estadoApp.otActual = ot_id;
  let detalle;
  try {
    detalle = await apiFetch(`/api/ordenes/${ot_id}`);
    await idbPut('detalle_ot', { ot_id, ...detalle });
  } catch {
    detalle = await idbGet('detalle_ot', ot_id);
  }
  if (!detalle) return;
  estadoApp.detalleActual = detalle;
  renderDetalle(detalle);
  mostrarPantalla('pantalla-detalle');
}

function renderDetalle(detalle) {
  const o = detalle.orden;
  document.getElementById('detalle-titulo').textContent = o.numero;
  const cont = document.getElementById('detalle-contenido');
  const accionTexto = ACCION_LABEL[o.estado];
  const enPendiente = o.estado === 'PENDIENTE';
  cont.innerHTML = `
    <div class="card">
      <div class="titulo" style="font-size:16px;font-weight:700;">${o.titulo}</div>
      <p class="meta">${o.cliente_nombre} · ${o.cliente_telefono || ''}</p>
      <p class="meta">${o.direccion || ''}</p>
      <p class="meta">${o.tipo_servicio} — ${o.sector}</p>
      <p class="meta">Estado actual: <b>${o.estado.replace('_',' ')}</b></p>
      ${enPendiente && o.motivo_pendiente ? `<p class="meta" style="color:#b45309;">Motivo pendiente: ${o.motivo_pendiente}</p>` : ''}
    </div>
    <div class="seccion-titulo">Flujo de trabajo</div>
    <button class="btn secundario" data-ir="pantalla-checklist">📋 Checklist técnico</button>
    <button class="btn secundario" data-ir="pantalla-evidencia" style="margin-top:8px;">📷 Evidencia fotográfica</button>
    <button class="btn secundario" data-ir="pantalla-calidad" style="margin-top:8px;">💧 Calidad de agua</button>
    <button class="btn secundario" data-ir="pantalla-inventario" style="margin-top:8px;">📦 Materiales usados</button>
    <button class="btn secundario" data-ir="pantalla-timeline" style="margin-top:8px;">🕘 Línea de tiempo</button>
    ${accionTexto ? `<button class="btn" id="btn-avanzar-estado" style="margin-top:16px;">${accionTexto}</button>` : ''}
    ${enPendiente ? `
      <div class="seccion-titulo">Reanudar trabajo</div>
      <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px;">
        <button class="btn secundario" data-reanudar="EN_CAMINO">En camino</button>
        <button class="btn secundario" data-reanudar="EN_SITIO">En sitio</button>
        <button class="btn secundario" data-reanudar="EN_EJECUCION">Ejecución</button>
      </div>` : ''}
    ${!enPendiente && ESTADOS_CON_EXCEPCION.includes(o.estado) ? `
      <button class="btn secundario" id="btn-marcar-pendiente" style="margin-top:8px;color:#b45309;border-color:#b45309;">⚠️ Marcar pendiente</button>` : ''}
    <div id="detalle-error" class="error-msg oculto" style="margin-top:12px;"></div>
  `;
  cont.querySelectorAll('[data-ir]').forEach(btn => {
    btn.addEventListener('click', () => {
      const destino = btn.dataset.ir;
      if (destino === 'pantalla-checklist') renderChecklist();
      if (destino === 'pantalla-evidencia') renderEvidencia();
      if (destino === 'pantalla-calidad') renderCalidad();
      if (destino === 'pantalla-inventario') renderInventario();
      if (destino === 'pantalla-timeline') renderTimeline();
      mostrarPantalla(destino);
    });
  });
  const btnAvanzar = document.getElementById('btn-avanzar-estado');
  if (btnAvanzar) btnAvanzar.addEventListener('click', () => avanzarEstado(o));
  const btnPendiente = document.getElementById('btn-marcar-pendiente');
  if (btnPendiente) btnPendiente.addEventListener('click', () => marcarPendiente(o));
  cont.querySelectorAll('[data-reanudar]').forEach(btn => {
    btn.addEventListener('click', () => cambiarEstadoManual(o, btn.dataset.reanudar));
  });
}

async function marcarPendiente(o) {
  const motivo = window.prompt('¿Por qué queda pendiente esta orden? (ej. cliente ausente, falta de material, acceso denegado)');
  if (!motivo || !motivo.trim()) return;
  await cambiarEstadoManual(o, 'PENDIENTE', motivo.trim());
}

async function cambiarEstadoManual(o, estado_nuevo, motivo_pendiente) {
  const errBox = document.getElementById('detalle-error');
  errBox.classList.add('oculto');
  const body = { estado_nuevo };
  if (motivo_pendiente) body.motivo_pendiente = motivo_pendiente;
  try {
    await apiFetch(`/api/ordenes/${o.id}/estado`, { method: 'PATCH', body: JSON.stringify(body) });
  } catch (err) {
    if (err.status && err.status !== 0) {
      errBox.textContent = err.detalle?.error || err.message;
      errBox.classList.remove('oculto');
      return;
    }
    await encolarAccion('estado', o.id, body);
  }
  o.estado = estado_nuevo;
  o.motivo_pendiente = estado_nuevo === 'PENDIENTE' ? motivo_pendiente : null;
  estadoApp.detalleActual.orden = o;
  await idbPut('detalle_ot', { ot_id: o.id, ...estadoApp.detalleActual });
  renderDetalle(estadoApp.detalleActual);
}

async function avanzarEstado(o) {
  const siguiente = SIGUIENTE_ESTADO[o.estado];
  if (!siguiente) return;
  if (siguiente === 'COMPLETADA') { mostrarPantalla('pantalla-firma'); return; }

  const errBox = document.getElementById('detalle-error');
  errBox.classList.add('oculto');
  try {
    // Intenta online primero para validar reglas de negocio (ítems obligatorios, fotos, etc.)
    await apiFetch(`/api/ordenes/${o.id}/estado`, { method: 'PATCH', body: JSON.stringify({ estado_nuevo: siguiente }) });
  } catch (err) {
    if (err.status && err.status !== 0) {
      // El servidor respondió con un rechazo de regla de negocio (409) — sí bloquea, es una validación real
      errBox.textContent = err.detalle?.error || err.message;
      errBox.classList.remove('oculto');
      return;
    }
    // Sin señal: se encola offline y se refleja el cambio localmente, sin bloquear al técnico
    await encolarAccion('estado', o.id, { estado_nuevo: siguiente });
  }
  o.estado = siguiente;
  estadoApp.detalleActual.orden.estado = siguiente;
  await idbPut('detalle_ot', { ot_id: o.id, ...estadoApp.detalleActual });
  renderDetalle(estadoApp.detalleActual);
}

/* ---------------- Checklist ---------------- */
function renderChecklist() {
  const detalle = estadoApp.detalleActual;
  const respuestasPrevias = {};
  (detalle.checklist || []).forEach(r => respuestasPrevias[r.item_codigo] = r.respuesta);

  const secciones = ['DIAGNOSTICO', 'INSTALACION', 'CALIDAD', 'ENTREGA'];
  const cont = document.getElementById('checklist-contenido');
  cont.innerHTML = secciones.map(sec => {
    const items = CHECKLIST_DEFINICION.filter(i => i.seccion === sec);
    return `<div class="seccion-titulo">${SECCION_LABEL[sec]}</div>` + items.map(item => {
      const valorPrevio = respuestasPrevias[item.item_codigo] ?? '';
      if (item.tipo === 'YESNO') {
        return `
        <div class="checklist-item" data-codigo="${item.item_codigo}">
          <div class="pregunta">${item.pregunta}${item.obligatorio ? ' *' : ''}</div>
          <div class="yesno-btns">
            <button type="button" class="si ${valorPrevio === 'SI' ? 'activo' : ''}" data-valor="SI">Sí</button>
            <button type="button" class="no ${valorPrevio === 'NO' ? 'activo' : ''}" data-valor="NO">No</button>
          </div>
        </div>`;
      }
      return `
        <div class="checklist-item" data-codigo="${item.item_codigo}">
          <div class="pregunta">${item.pregunta}${item.obligatorio ? ' *' : ''}</div>
          <input type="${item.tipo === 'NUMERIC' ? 'number' : 'text'}" data-input value="${valorPrevio}">
        </div>`;
    }).join('');
  }).join('');

  cont.querySelectorAll('.yesno-btns button').forEach(btn => {
    btn.addEventListener('click', () => {
      const wrap = btn.closest('.checklist-item');
      wrap.querySelectorAll('button').forEach(b => b.classList.remove('activo'));
      btn.classList.add('activo');
    });
  });
}

document.getElementById('btn-guardar-checklist').addEventListener('click', async () => {
  const cont = document.getElementById('checklist-contenido');
  const items = cont.querySelectorAll('.checklist-item');
  const respuestas = [];
  items.forEach(el => {
    const codigo = el.dataset.codigo;
    const def = CHECKLIST_DEFINICION.find(i => i.item_codigo === codigo);
    let valor = '';
    const activo = el.querySelector('button.activo');
    if (activo) valor = activo.dataset.valor;
    const input = el.querySelector('input[data-input]');
    if (input) valor = input.value;
    respuestas.push({ ...def, respuesta: valor });
  });
  const ot_id = estadoApp.otActual;
  for (const r of respuestas) {
    if (!r.respuesta && r.obligatorio) continue; // se guarda lo que sí hay; obligatorios vacíos bloquean el cierre, no el guardado
    await encolarAccion('checklist', ot_id, {
      item_codigo: r.item_codigo, seccion: r.seccion, pregunta: r.pregunta, tipo: r.tipo,
      obligatorio: r.obligatorio, respuesta: r.respuesta
    });
    const idx = estadoApp.detalleActual.checklist.findIndex(c => c.item_codigo === r.item_codigo);
    const registro = { ot_id, ...r };
    if (idx >= 0) estadoApp.detalleActual.checklist[idx] = registro; else estadoApp.detalleActual.checklist.push(registro);
  }
  await idbPut('detalle_ot', { ot_id, ...estadoApp.detalleActual });
  mostrarPantalla('pantalla-detalle');
});

/* ---------------- Evidencia fotográfica ---------------- */
function renderEvidencia() {
  const detalle = estadoApp.detalleActual;
  const etapas = ['inicial', 'instalacion', 'final'];
  const cont = document.getElementById('evidencia-contenido');
  cont.innerHTML = etapas.map(etapa => {
    const fotos = (detalle.fotos || []).filter(f => f.etapa === etapa);
    return `
      <div class="seccion-titulo">Etapa: ${etapa}</div>
      <div class="foto-grid" data-etapa="${etapa}">
        ${fotos.map(f => `<img class="miniatura" src="${f.url}">`).join('')}
        <label class="agregar">＋<input type="file" accept="image/*" capture="environment" class="oculto" data-input-foto="${etapa}"></label>
      </div>`;
  }).join('');

  cont.querySelectorAll('[data-input-foto]').forEach(input => {
    input.addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const etapa = input.dataset.inputFoto;
      const base64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      await encolarAccion('evidencia', estadoApp.otActual, { etapa, url: base64 });
      estadoApp.detalleActual.fotos.push({ etapa, url: base64, tomada_en: Date.now() });
      await idbPut('detalle_ot', { ot_id: estadoApp.otActual, ...estadoApp.detalleActual });
      renderEvidencia();
    });
  });
}

/* ---------------- Calidad de agua ---------------- */
function renderCalidad() {
  const cont = document.getElementById('calidad-contenido');
  cont.innerHTML = ['entrada', 'salida'].map(momento => `
    <div class="card">
      <div class="seccion-titulo" style="margin-top:0;">Medición de ${momento}</div>
      <label>TDS (ppm)</label><input type="number" step="any" data-campo="tds" data-momento="${momento}">
      <label>pH</label><input type="number" step="any" data-campo="ph" data-momento="${momento}">
      <label>PSI</label><input type="number" step="any" data-campo="psi" data-momento="${momento}">
      <label>Cloro (ppm)</label><input type="number" step="any" data-campo="cloro" data-momento="${momento}">
      <label>Salinidad</label><input type="number" step="any" data-campo="salinidad" data-momento="${momento}">
      <button class="btn secundario" data-guardar-medicion="${momento}">Guardar medición de ${momento}</button>
    </div>
  `).join('');

  cont.querySelectorAll('[data-guardar-medicion]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const momento = btn.dataset.guardarMedicion;
      const campos = cont.querySelectorAll(`[data-momento="${momento}"]`);
      const payload = { momento };
      campos.forEach(c => payload[c.dataset.campo] = c.value ? Number(c.value) : null);
      await encolarAccion('medicion', estadoApp.otActual, payload);
      estadoApp.detalleActual.mediciones.push(payload);
      await idbPut('detalle_ot', { ot_id: estadoApp.otActual, ...estadoApp.detalleActual });
      btn.textContent = '✓ Guardado';
      btn.disabled = true;
    });
  });
}

/* ---------------- Mini inventario ---------------- */
async function renderInventario() {
  const cont = document.getElementById('inventario-contenido');
  let items = [];
  try {
    items = await apiFetch('/api/inventario');
    for (const it of items) await idbPut('inventario', it);
  } catch {
    items = await idbGetAll('inventario');
  }
  const consumido = estadoApp.detalleActual.consumo || [];
  cont.innerHTML = `
    <div class="card">
      <label>Material</label>
      <select id="sel-material">${items.map(i => `<option value="${i.id}">${i.nombre} (${i.codigo})</option>`).join('')}</select>
      <label>Cantidad</label>
      <input type="number" id="input-cantidad" min="1" value="1">
      <button class="btn" id="btn-agregar-consumo">Registrar uso</button>
    </div>
    <div class="seccion-titulo">Materiales registrados en esta OT</div>
    <div id="lista-consumo">${consumido.map(c => `<div class="ot-item"><div class="titulo">${c.nombre || c.item_id}</div><div class="meta">Cantidad: ${c.cantidad}</div></div>`).join('') || '<p class="meta">Aún no se ha registrado ningún material.</p>'}</div>
  `;
  document.getElementById('btn-agregar-consumo').addEventListener('click', async () => {
    const item_id = Number(document.getElementById('sel-material').value);
    const cantidad = Number(document.getElementById('input-cantidad').value);
    if (!item_id || !cantidad || cantidad <= 0) return;
    const item = items.find(i => i.id === item_id);
    await encolarAccion('consumo', estadoApp.otActual, { item_id, cantidad });
    estadoApp.detalleActual.consumo.push({ item_id, cantidad, nombre: item?.nombre, codigo: item?.codigo });
    await idbPut('detalle_ot', { ot_id: estadoApp.otActual, ...estadoApp.detalleActual });
    renderInventario();
  });
}

/* ---------------- Firma digital ---------------- */
let lienzoCtx, dibujando = false, firmaTrazada = false;
function iniciarLienzoFirma() {
  const canvas = document.getElementById('lienzo-firma');
  canvas.width = canvas.clientWidth * 2;
  canvas.height = canvas.clientHeight * 2;
  lienzoCtx = canvas.getContext('2d');
  lienzoCtx.scale(2, 2);
  lienzoCtx.lineWidth = 2.2;
  lienzoCtx.lineCap = 'round';
  lienzoCtx.strokeStyle = '#1c1f24';

  const posicion = (e) => {
    const rect = canvas.getBoundingClientRect();
    const punto = e.touches ? e.touches[0] : e;
    return { x: punto.clientX - rect.left, y: punto.clientY - rect.top };
  };
  const empezar = (e) => { dibujando = true; const p = posicion(e); lienzoCtx.beginPath(); lienzoCtx.moveTo(p.x, p.y); };
  const mover = (e) => { if (!dibujando) return; e.preventDefault(); const p = posicion(e); lienzoCtx.lineTo(p.x, p.y); lienzoCtx.stroke(); firmaTrazada = true; };
  const soltar = () => { dibujando = false; };

  canvas.addEventListener('mousedown', empezar);
  canvas.addEventListener('mousemove', mover);
  window.addEventListener('mouseup', soltar);
  canvas.addEventListener('touchstart', empezar);
  canvas.addEventListener('touchmove', mover, { passive: false });
  canvas.addEventListener('touchend', soltar);
}
document.getElementById('btn-limpiar-firma').addEventListener('click', () => {
  const canvas = document.getElementById('lienzo-firma');
  lienzoCtx.clearRect(0, 0, canvas.width, canvas.height);
  firmaTrazada = false;
});
document.getElementById('btn-confirmar-firma').addEventListener('click', async () => {
  const errBox = document.getElementById('firma-error');
  errBox.classList.add('oculto');
  if (!firmaTrazada) {
    errBox.textContent = 'Se requiere la firma del cliente para cerrar la orden.';
    errBox.classList.remove('oculto');
    return;
  }
  const canvas = document.getElementById('lienzo-firma');
  const firma_base64 = canvas.toDataURL('image/png');
  const ot_id = estadoApp.otActual;

  try {
    await apiFetch('/api/firma', { method: 'POST', body: JSON.stringify({ ot_id, firma_base64 }) });
  } catch (err) {
    if (err.status && err.status !== 0) {
      errBox.textContent = err.detalle?.error || err.message;
      errBox.classList.remove('oculto');
      return;
    }
    await encolarAccion('firma', ot_id, { firma_base64 });
  }
  estadoApp.detalleActual.orden.estado = 'COMPLETADA';
  estadoApp.detalleActual.firma = { firma_base64 };
  await idbPut('detalle_ot', { ot_id, ...estadoApp.detalleActual });
  document.getElementById('exito-sub-texto').textContent = `Orden ${estadoApp.detalleActual.orden.numero} finalizada correctamente.`;
  mostrarPantalla('pantalla-exito');
});
document.getElementById('btn-exito-volver').addEventListener('click', async () => {
  await cargarDashboard();
  mostrarPantalla('pantalla-dashboard');
});

/* ---------------- Timeline ---------------- */
function renderTimeline() {
  const cont = document.getElementById('timeline-contenido');
  const eventos = estadoApp.detalleActual.timeline || [];
  if (eventos.length === 0) {
    cont.innerHTML = '<p class="meta">Aún no hay eventos registrados.</p>';
    return;
  }
  cont.innerHTML = eventos.map(ev => `
    <div class="timeline-item">
      <div class="punto"></div>
      <div class="txt">
        <div class="t">${ev.titulo}</div>
        <div class="f">${new Date(ev.ocurrido_en).toLocaleString('es-GT')}</div>
        ${ev.descripcion ? `<div class="f">${ev.descripcion}</div>` : ''}
      </div>
    </div>`).join('');
}

/* ---------------- Badge de sincronización ---------------- */
async function actualizarBadgeSync() {
  const badge = document.getElementById('estado-sync-badge');
  const texto = document.getElementById('estado-sync-texto');
  if (!badge) return;
  const pendientes = await idbGetAll('cola_acciones').then(a => a.filter(x => x.estado === 'pendiente'));
  if (!navigator.onLine) {
    badge.className = 'estado-sync offline';
    texto.textContent = 'sin conexión';
  } else if (pendientes.length > 0) {
    badge.className = 'estado-sync pendiente';
    texto.textContent = `${pendientes.length} pendiente(s) de subir`;
  } else {
    badge.className = 'estado-sync';
    texto.textContent = 'sincronizado';
  }
}
window.addEventListener('online', () => { actualizarBadgeSync(); intentarSincronizar(); });
window.addEventListener('offline', actualizarBadgeSync);

/* ---------------- Arranque de la app ---------------- */
async function iniciar() {
  db = await abrirDB();
  iniciarLienzoFirma();
  const sesion = await idbGet('sesion', 'auth');
  if (sesion) {
    estadoApp.token = sesion.token;
    estadoApp.tecnico = sesion.tecnico;
    await cargarDashboard();
    mostrarPantalla('pantalla-dashboard');
    if (typeof activarNotificacionesPush === 'function') {
      activarNotificacionesPush('/api/push/subscribe', sesion.token);
    }
  }
  actualizarBadgeSync();
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
}
iniciar();
