/* ============================================================
   admin.js — Panel de Operaciones (Gerente/Jefe/Supervisor)
   Crea y asigna órdenes, gestiona técnicos (ficha + mini-inventario),
   administra otras cuentas de Operaciones, y muestra notificaciones
   en tiempo (casi) real vía polling + push en background.
   ============================================================ */

let adminToken = null;
let adminInfo = null;
let tecnicoDetalleId = null;
let intervaloPolling = null;

function mostrarAdmin(id) {
  document.querySelectorAll('#admin-app .pantalla').forEach(p => p.classList.remove('activa'));
  document.getElementById(id).classList.add('activa');
}

async function adminFetch(path, opciones = {}) {
  const headers = Object.assign({ 'Content-Type': 'application/json' }, opciones.headers || {});
  if (adminToken) headers['Authorization'] = `Bearer ${adminToken}`;
  const resp = await fetch(path, { ...opciones, headers });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(data.error || 'Error de red');
  return data;
}

document.getElementById('btn-admin-login').addEventListener('click', async () => {
  const usuario = document.getElementById('admin-usuario').value.trim();
  const password = document.getElementById('admin-password').value;
  const errBox = document.getElementById('admin-login-error');
  errBox.classList.add('oculto');
  try {
    const data = await adminFetch('/api/admin/login', { method: 'POST', body: JSON.stringify({ usuario, password }) });
    adminToken = data.token;
    adminInfo = data.supervisor;
    sessionStorage.setItem('admin_token', adminToken);
    sessionStorage.setItem('admin_info', JSON.stringify(adminInfo));
    await iniciarPanel();
  } catch (err) {
    errBox.textContent = err.message;
    errBox.classList.remove('oculto');
  }
});

document.getElementById('btn-admin-logout').addEventListener('click', () => {
  adminToken = null;
  adminInfo = null;
  sessionStorage.removeItem('admin_token');
  sessionStorage.removeItem('admin_info');
  if (intervaloPolling) clearInterval(intervaloPolling);
  mostrarAdmin('admin-login');
});

/* ---------------- Tabs ---------------- */
document.querySelectorAll('.tab-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('activa'));
    document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('activa'));
    btn.classList.add('activa');
    document.getElementById(btn.dataset.tab).classList.add('activa');
    if (btn.dataset.tab === 'tab-tecnicos') cargarTecnicosAdmin();
    if (btn.dataset.tab === 'tab-admins') cargarAdmins();
    if (btn.dataset.tab === 'tab-notif') cargarNotificaciones();
  });
});

async function iniciarPanel() {
  document.getElementById('admin-saludo').textContent = `${adminInfo.nombre} · ${adminInfo.rol.replace('_', ' ')}`;
  mostrarAdmin('admin-panel');
  await cargarTecnicos();
  await cargarOrdenes();
  await actualizarConteoNotificaciones();
  // "Tiempo real" ligero: refresca notificaciones y la lista de órdenes cada
  // 15s mientras el panel está abierto. Lo instantáneo de verdad (aunque la
  // pestaña esté cerrada) lo cubre la notificación push.
  if (intervaloPolling) clearInterval(intervaloPolling);
  intervaloPolling = setInterval(() => {
    actualizarConteoNotificaciones();
    if (document.getElementById('tab-ordenes').classList.contains('activa')) cargarOrdenes();
  }, 15000);
}

/* ---------------- Técnicos (selector para asignar OT) ---------------- */
async function cargarTecnicos() {
  const select = document.getElementById('f-tecnico');
  const filtro = document.getElementById('f-filtro-tecnico');
  try {
    const tecnicos = await adminFetch('/api/admin/tecnicos');
    select.innerHTML = tecnicos.map(t => `<option value="${t.id}">${t.nombre} (${t.nivel || t.tipo})</option>`).join('');
    filtro.innerHTML = '<option value="">Todos</option>' + tecnicos.map(t => `<option value="${t.id}">${t.nombre}</option>`).join('');
  } catch (err) {
    select.innerHTML = '<option value="">No se pudieron cargar los técnicos</option>';
  }
}

/* ---------------- Órdenes ---------------- */
const ESTADO_LABEL = {
  ASIGNADA: 'Asignada', EN_CAMINO: 'En camino', EN_SITIO: 'En sitio',
  EN_EJECUCION: 'En ejecución', PENDIENTE_CIERRE: 'Pendiente cierre',
  PENDIENTE: 'Pendiente (excepción)', COMPLETADA: 'Completada'
};

async function cargarOrdenes() {
  const cont = document.getElementById('lista-ot-admin');
  const tecnico_id = document.getElementById('f-filtro-tecnico').value;
  const estado = document.getElementById('f-filtro-estado').value;
  const qs = new URLSearchParams();
  if (tecnico_id) qs.set('tecnico_id', tecnico_id);
  if (estado) qs.set('estado', estado);
  try {
    const ordenes = await adminFetch(`/api/admin/ordenes?${qs.toString()}`);
    if (ordenes.length === 0) {
      cont.innerHTML = '<p class="meta">No hay órdenes con ese filtro.</p>';
      return;
    }
    cont.innerHTML = ordenes.map(o => `
      <div class="ot-row">
        <div class="info">
          <div class="num">${o.numero} · ${o.titulo}</div>
          <div class="meta">${o.cliente_nombre} — asignada a ${o.tecnico_nombre || 'sin técnico'}</div>
          ${o.motivo_pendiente ? `<div class="meta" style="color:#b45309;">Motivo pendiente: ${o.motivo_pendiente}</div>` : ''}
        </div>
        <span class="tag-estado ${o.estado}">${ESTADO_LABEL[o.estado] || o.estado}</span>
      </div>`).join('');
  } catch (err) {
    cont.innerHTML = `<p class="error-msg">${err.message}</p>`;
  }
}
document.getElementById('f-filtro-tecnico').addEventListener('change', cargarOrdenes);
document.getElementById('f-filtro-estado').addEventListener('change', cargarOrdenes);

document.getElementById('btn-crear-ot').addEventListener('click', async () => {
  const errBox = document.getElementById('admin-crear-error');
  errBox.classList.add('oculto');

  const payload = {
    titulo: document.getElementById('f-titulo').value.trim(),
    tipo_servicio: document.getElementById('f-tipo-servicio').value,
    sector: document.getElementById('f-sector').value,
    cliente_nombre: document.getElementById('f-cliente-nombre').value.trim(),
    cliente_contacto: document.getElementById('f-cliente-contacto').value.trim(),
    cliente_telefono: document.getElementById('f-cliente-telefono').value.trim(),
    direccion: document.getElementById('f-direccion').value.trim(),
    programado_para: document.getElementById('f-programado').value || null,
    prioridad: document.getElementById('f-prioridad').value,
    tecnico_id: Number(document.getElementById('f-tecnico').value),
    sistema_equipo: document.getElementById('f-sistema').value.trim(),
    descripcion: document.getElementById('f-descripcion').value.trim()
  };

  if (!payload.titulo || !payload.cliente_nombre || !payload.tecnico_id) {
    errBox.textContent = 'Título, cliente y técnico asignado son obligatorios.';
    errBox.classList.remove('oculto');
    return;
  }

  try {
    await adminFetch('/api/admin/ordenes', { method: 'POST', body: JSON.stringify(payload) });
    ['f-titulo', 'f-cliente-nombre', 'f-cliente-contacto', 'f-cliente-telefono', 'f-direccion', 'f-sistema', 'f-descripcion']
      .forEach(id => document.getElementById(id).value = '');
    document.getElementById('f-programado').value = '';
    document.querySelector('.tab-btn[data-tab="tab-ordenes"]').click();
    await cargarOrdenes();
  } catch (err) {
    errBox.textContent = err.message;
    errBox.classList.remove('oculto');
  }
});

/* ---------------- Técnicos: gestión completa ---------------- */
document.getElementById('t-tipo').addEventListener('change', (e) => {
  document.getElementById('t-empresa-wrap').classList.toggle('oculto', e.target.value !== 'tercerizado');
});

async function cargarTecnicosAdmin() {
  const cont = document.getElementById('lista-tecnicos-admin');
  try {
    const tecnicos = await adminFetch('/api/admin/tecnicos');
    if (tecnicos.length === 0) {
      cont.innerHTML = '<p class="meta">Aún no hay técnicos registrados.</p>';
      return;
    }
    cont.innerHTML = tecnicos.map(t => `
      <div class="ot-row" data-id="${t.id}" style="cursor:pointer;">
        <div class="info">
          <div class="num">${t.nombre} ${t.nivel ? `· ${t.nivel}` : ''}</div>
          <div class="meta">${t.tipo === 'tercerizado' ? `Tercerizado — ${t.empresa_tercero || 'sin empresa'}` : 'Interno'} ${t.numero_certificado ? `· Cert. ${t.numero_certificado}` : ''}</div>
        </div>
        <span class="tag-estado">Ver inventario</span>
      </div>`).join('');
    cont.querySelectorAll('.ot-row').forEach(row => {
      row.addEventListener('click', () => abrirTecnicoDetalle(Number(row.dataset.id), tecnicos.find(t => t.id === Number(row.dataset.id))));
    });
  } catch (err) {
    cont.innerHTML = `<p class="error-msg">${err.message}</p>`;
  }
}

document.getElementById('btn-crear-tecnico').addEventListener('click', async () => {
  const errBox = document.getElementById('tecnico-crear-error');
  errBox.classList.add('oculto');
  const payload = {
    nombre: document.getElementById('t-nombre').value.trim(),
    telefono: document.getElementById('t-telefono').value.trim(),
    usuario: document.getElementById('t-usuario').value.trim(),
    password: document.getElementById('t-password').value,
    numero_certificado: document.getElementById('t-certificado').value.trim(),
    nivel: document.getElementById('t-nivel').value || null,
    tipo: document.getElementById('t-tipo').value,
    empresa_tercero: document.getElementById('t-empresa').value.trim()
  };
  if (!payload.nombre || !payload.usuario || !payload.password) {
    errBox.textContent = 'Nombre, usuario y contraseña son obligatorios.';
    errBox.classList.remove('oculto');
    return;
  }
  try {
    await adminFetch('/api/admin/tecnicos', { method: 'POST', body: JSON.stringify(payload) });
    ['t-nombre', 't-telefono', 't-usuario', 't-password', 't-certificado', 't-empresa'].forEach(id => document.getElementById(id).value = '');
    document.getElementById('t-nivel').value = '';
    document.getElementById('t-tipo').value = 'interno';
    document.getElementById('t-empresa-wrap').classList.add('oculto');
    await cargarTecnicosAdmin();
    await cargarTecnicos();
  } catch (err) {
    errBox.textContent = err.message;
    errBox.classList.remove('oculto');
  }
});

/* ---------------- Ficha de técnico + mini-inventario ---------------- */
async function abrirTecnicoDetalle(id, tecnico) {
  tecnicoDetalleId = id;
  document.getElementById('tecnico-detalle-nombre').textContent = tecnico ? tecnico.nombre : 'Técnico';
  mostrarAdmin('admin-tecnico-detalle');
  await cargarCatalogoParaSelect();
  await cargarInventarioTecnico();
}
document.getElementById('btn-volver-tecnicos').addEventListener('click', () => mostrarAdmin('admin-panel'));

async function cargarCatalogoParaSelect() {
  const select = document.getElementById('inv-item-existente');
  try {
    const catalogo = await adminFetch('/api/inventario'); // requiere token de técnico normalmente, pero usa el mismo authMiddleware genérico
    select.innerHTML = '<option value="">— Elegir del catálogo —</option>' +
      catalogo.map(i => `<option value="${i.id}">${i.codigo} · ${i.nombre}</option>`).join('');
  } catch {
    select.innerHTML = '<option value="">— Catálogo no disponible, usa un código nuevo —</option>';
  }
}

async function cargarInventarioTecnico() {
  const cont = document.getElementById('lista-inventario-tecnico');
  try {
    const items = await adminFetch(`/api/admin/tecnicos/${tecnicoDetalleId}/inventario`);
    if (items.length === 0) {
      cont.innerHTML = '<p class="meta">Este técnico todavía no tiene material asignado.</p>';
      return;
    }
    cont.innerHTML = items.map(it => `
      <div class="ot-row">
        <div class="info">
          <div class="num">${it.nombre}</div>
          <div class="meta">${it.codigo} · asignado histórico: ${it.cantidad_asignada} ${it.unidad}</div>
        </div>
        <span class="tag-estado">${it.cantidad_actual} ${it.unidad} en mano</span>
      </div>`).join('');
  } catch (err) {
    cont.innerHTML = `<p class="error-msg">${err.message}</p>`;
  }
}

document.getElementById('btn-asignar-material').addEventListener('click', async () => {
  const errBox = document.getElementById('inv-error');
  errBox.classList.add('oculto');
  const item_id = document.getElementById('inv-item-existente').value || undefined;
  const codigo = document.getElementById('inv-codigo-nuevo').value.trim() || undefined;
  const nombre = document.getElementById('inv-nombre-nuevo').value.trim() || undefined;
  const unidad = document.getElementById('inv-unidad-nuevo').value.trim() || undefined;
  const cantidad = Number(document.getElementById('inv-cantidad').value);

  if (!item_id && !(codigo && nombre && unidad)) {
    errBox.textContent = 'Elige un material del catálogo, o completa código + nombre + unidad para uno nuevo.';
    errBox.classList.remove('oculto');
    return;
  }
  try {
    await adminFetch(`/api/admin/tecnicos/${tecnicoDetalleId}/inventario`, {
      method: 'POST',
      body: JSON.stringify({ item_id, codigo, nombre, unidad, cantidad })
    });
    ['inv-codigo-nuevo', 'inv-nombre-nuevo', 'inv-unidad-nuevo'].forEach(id => document.getElementById(id).value = '');
    document.getElementById('inv-cantidad').value = 1;
    document.getElementById('inv-item-existente').value = '';
    await cargarInventarioTecnico();
    await cargarCatalogoParaSelect();
  } catch (err) {
    errBox.textContent = err.message;
    errBox.classList.remove('oculto');
  }
});

/* ---------------- Administradores ---------------- */
async function cargarAdmins() {
  const cont = document.getElementById('lista-admins');
  try {
    const admins = await adminFetch('/api/admin/administradores');
    cont.innerHTML = admins.map(a => `
      <div class="ot-row">
        <div class="info">
          <div class="num">${a.nombre} ${!a.activo ? '(inactivo)' : ''}</div>
          <div class="meta">${a.usuario} ${a.correo ? `· ${a.correo}` : ''}</div>
        </div>
        <span class="tag-estado">${a.rol.replace('_', ' ')}</span>
      </div>`).join('');
  } catch (err) {
    cont.innerHTML = `<p class="error-msg">${err.message}</p>`;
  }
}

document.getElementById('btn-crear-admin').addEventListener('click', async () => {
  const errBox = document.getElementById('admin-crear-admin-error');
  errBox.classList.add('oculto');
  const payload = {
    nombre: document.getElementById('a-nombre').value.trim(),
    correo: document.getElementById('a-correo').value.trim(),
    usuario: document.getElementById('a-usuario').value.trim(),
    password: document.getElementById('a-password').value,
    rol: document.getElementById('a-rol').value
  };
  if (!payload.nombre || !payload.usuario || !payload.password) {
    errBox.textContent = 'Nombre, usuario y contraseña son obligatorios.';
    errBox.classList.remove('oculto');
    return;
  }
  try {
    await adminFetch('/api/admin/administradores', { method: 'POST', body: JSON.stringify(payload) });
    ['a-nombre', 'a-correo', 'a-usuario', 'a-password'].forEach(id => document.getElementById(id).value = '');
    await cargarAdmins();
  } catch (err) {
    errBox.textContent = err.message;
    errBox.classList.remove('oculto');
  }
});

/* ---------------- Notificaciones + push ---------------- */
async function actualizarConteoNotificaciones() {
  try {
    const notifs = await adminFetch('/api/admin/notificaciones');
    const noLeidas = notifs.filter(n => !n.leida).length;
    const badge = document.getElementById('notif-conteo');
    if (noLeidas > 0) { badge.textContent = noLeidas; badge.classList.remove('oculto'); }
    else badge.classList.add('oculto');
  } catch { /* silencioso: es solo el contador */ }
}

async function cargarNotificaciones() {
  const cont = document.getElementById('lista-notificaciones');
  try {
    const notifs = await adminFetch('/api/admin/notificaciones');
    if (notifs.length === 0) {
      cont.innerHTML = '<p class="meta">Sin notificaciones todavía.</p>';
      return;
    }
    cont.innerHTML = notifs.map(n => `
      <div class="notif-item ${n.leida ? '' : 'no-leida'}" data-id="${n.id}">
        <div>${n.titulo}</div>
        <div class="meta">${n.cuerpo || ''}</div>
        <div class="meta">${new Date(n.creado_en).toLocaleString('es-GT')}</div>
      </div>`).join('');
    cont.querySelectorAll('.notif-item').forEach(el => {
      el.addEventListener('click', async () => {
        await adminFetch(`/api/admin/notificaciones/${el.dataset.id}/leida`, { method: 'PATCH' });
        el.classList.remove('no-leida');
        actualizarConteoNotificaciones();
      });
    });
  } catch (err) {
    cont.innerHTML = `<p class="error-msg">${err.message}</p>`;
  }
}
document.getElementById('btn-notificaciones').addEventListener('click', () => {
  document.querySelector('.tab-btn[data-tab="tab-notif"]').click();
});

document.getElementById('btn-activar-push').addEventListener('click', async () => {
  const btn = document.getElementById('btn-activar-push');
  const r = await activarNotificacionesPush('/api/admin/push/subscribe', adminToken);
  btn.textContent = r.ok ? '✅ Notificaciones activadas' : `No se pudo activar (${r.motivo})`;
});

// Restaura sesión si ya había una activa en esta pestaña
(function iniciar() {
  const token = sessionStorage.getItem('admin_token');
  const info = sessionStorage.getItem('admin_info');
  if (token && info) {
    adminToken = token;
    adminInfo = JSON.parse(info);
    iniciarPanel();
  }
})();
