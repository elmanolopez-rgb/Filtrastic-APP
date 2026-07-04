/* ============================================================
   admin.js — Panel de Operaciones
   Roles: ADMIN, GERENTE_OPERACIONES, JEFE_OPERACIONES, SUPERVISOR.
   Solo ADMIN ve y usa la pestaña "Administradores".
   ============================================================ */

let adminToken = null;
let adminInfo = null;
let tecnicoSeleccionadoId = null;
let cacheTecnicos = [];
let cacheCatalogo = [];
let intervaloPolling = null;

function mostrarAdmin(id) {
  document.querySelectorAll('#admin-app .pantalla').forEach(p => p.classList.remove('activa'));
  document.getElementById(id).classList.add('activa');
}

function mostrarTab(id) {
  document.querySelectorAll('.subpantalla').forEach(p => p.classList.remove('activa'));
  document.getElementById(id).classList.add('activa');
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('activo', b.dataset.tab === id));
}

async function adminFetch(path, opciones = {}) {
  const headers = Object.assign({ 'Content-Type': 'application/json' }, opciones.headers || {});
  if (adminToken) headers['Authorization'] = `Bearer ${adminToken}`;
  const resp = await fetch(path, { ...opciones, headers });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(data.error || 'Error de red');
  return data;
}

/* ---------------- Marca configurable ---------------- */
(async function cargarBranding() {
  try {
    const config = await fetch('/api/config').then(r => r.json());
    document.getElementById('admin-titulo-login').textContent = `${config.nombre_app} · Operaciones`;
    document.title = `${config.nombre_app} · Operaciones`;
  } catch { /* se queda el texto genérico */ }
})();

/* ---------------- Login ---------------- */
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
document.querySelectorAll('.tabs button').forEach(btn => {
  btn.addEventListener('click', () => {
    mostrarTab(btn.dataset.tab);
    if (btn.dataset.tab === 'tab-notif') cargarNotificaciones();
  });
});

async function iniciarPanel() {
  document.getElementById('admin-saludo').textContent = `${adminInfo.nombre} · ${adminInfo.rol.replace(/_/g, ' ')}`;
  document.getElementById('tab-btn-admins').classList.toggle('oculto', adminInfo.rol !== 'ADMIN');
  mostrarAdmin('admin-panel');
  mostrarTab('tab-ordenes');
  await cargarTecnicos();
  await cargarOrdenes();
  cargarCatalogo();
  suscribirNotificacionesAdmin();
  if (intervaloPolling) clearInterval(intervaloPolling);
  // Actualización casi en tiempo real de la lista de órdenes, sin depender solo del push
  intervaloPolling = setInterval(() => {
    if (document.getElementById('tab-ordenes').classList.contains('activa')) cargarOrdenes();
  }, 8000);
}

/* ---------------- Técnicos ---------------- */
async function cargarTecnicos() {
  try {
    cacheTecnicos = await adminFetch('/api/admin/tecnicos');
    const selectOT = document.getElementById('f-tecnico');
    const selectFiltro = document.getElementById('f-filtro-tecnico');
    selectOT.innerHTML = cacheTecnicos.map(t => `<option value="${t.id}">${t.nombre}${t.nivel ? ' · ' + t.nivel : ''}</option>`).join('');
    selectFiltro.innerHTML = '<option value="">Todos los técnicos</option>' +
      cacheTecnicos.map(t => `<option value="${t.id}">${t.nombre}</option>`).join('');
    renderListaTecnicos();
  } catch (err) {
    document.getElementById('lista-tecnicos-admin').innerHTML = `<p class="error-msg">${err.message}</p>`;
  }
}

function renderListaTecnicos() {
  const cont = document.getElementById('lista-tecnicos-admin');
  if (cacheTecnicos.length === 0) {
    cont.innerHTML = '<p class="meta">Aún no hay técnicos registrados.</p>';
    return;
  }
  cont.innerHTML = cacheTecnicos.map(t => `
    <div class="ot-row" data-tecnico="${t.id}">
      <div class="info">
        <div class="num">${t.nombre} ${t.nivel ? '· ' + t.nivel : ''}</div>
        <div class="meta">${t.tipo === 'tercerizado' ? 'Tercerizado — ' + (t.empresa_nombre || '') : 'Interno'} ${t.numero_certificado ? '· Cert. ' + t.numero_certificado : ''}</div>
      </div>
      <span class="tag-estado">Mini-inventario</span>
    </div>`).join('');
  cont.querySelectorAll('[data-tecnico]').forEach(el => {
    el.addEventListener('click', () => abrirMiniInventario(Number(el.dataset.tecnico)));
  });
}

document.getElementById('t-tipo').addEventListener('change', (e) => {
  document.getElementById('wrap-empresa').classList.toggle('oculto', e.target.value !== 'tercerizado');
});

document.getElementById('btn-crear-tecnico').addEventListener('click', async () => {
  const errBox = document.getElementById('tecnico-crear-error');
  errBox.classList.add('oculto');
  const payload = {
    nombre: document.getElementById('t-nombre').value.trim(),
    usuario: document.getElementById('t-usuario').value.trim(),
    password: document.getElementById('t-password').value,
    telefono: document.getElementById('t-telefono').value.trim(),
    correo: document.getElementById('t-correo').value.trim(),
    numero_certificado: document.getElementById('t-certificado').value.trim(),
    nivel: document.getElementById('t-nivel').value || null,
    tipo: document.getElementById('t-tipo').value,
    empresa_nombre: document.getElementById('t-empresa').value.trim()
  };
  if (!payload.nombre || !payload.usuario || !payload.password) {
    errBox.textContent = 'Nombre, usuario y contraseña son obligatorios.';
    errBox.classList.remove('oculto');
    return;
  }
  try {
    await adminFetch('/api/admin/tecnicos', { method: 'POST', body: JSON.stringify(payload) });
    ['t-nombre', 't-usuario', 't-password', 't-telefono', 't-correo', 't-certificado', 't-empresa']
      .forEach(id => document.getElementById(id).value = '');
    await cargarTecnicos();
  } catch (err) {
    errBox.textContent = err.message;
    errBox.classList.remove('oculto');
  }
});

/* ---------------- Mini-inventario del técnico ---------------- */
async function abrirMiniInventario(tecnicoId) {
  tecnicoSeleccionadoId = tecnicoId;
  const tecnico = cacheTecnicos.find(t => t.id === tecnicoId);
  document.getElementById('mini-inv-titulo').textContent = `Mini-inventario de ${tecnico ? tecnico.nombre : ''}`;
  document.getElementById('card-mini-inventario').classList.remove('oculto');

  if (cacheCatalogo.length === 0) await cargarCatalogo();
  let asignado = [];
  try {
    asignado = await adminFetch(`/api/admin/tecnicos/${tecnicoId}/inventario`);
  } catch { /* si falla, se muestra el catálogo en cero */ }
  const cantidades = {};
  asignado.forEach(a => cantidades[a.item_id] = a.cantidad_asignada);

  const cont = document.getElementById('mini-inventario-lista');
  cont.innerHTML = cacheCatalogo.map(item => `
    <div class="fila-inv" data-item="${item.id}">
      <div class="nombre">${item.nombre} <span class="meta">(${item.codigo})</span></div>
      <input type="number" min="0" value="${cantidades[item.id] || 0}">
    </div>`).join('');

  document.getElementById('card-mini-inventario').scrollIntoView({ behavior: 'smooth' });
}

document.getElementById('btn-guardar-mini-inv').addEventListener('click', async () => {
  if (!tecnicoSeleccionadoId) return;
  const filas = document.querySelectorAll('#mini-inventario-lista .fila-inv');
  try {
    for (const fila of filas) {
      const item_id = Number(fila.dataset.item);
      const cantidad_asignada = Number(fila.querySelector('input').value) || 0;
      await adminFetch(`/api/admin/tecnicos/${tecnicoSeleccionadoId}/inventario`, {
        method: 'POST', body: JSON.stringify({ item_id, cantidad_asignada })
      });
    }
    document.getElementById('btn-guardar-mini-inv').textContent = '✓ Guardado';
    setTimeout(() => document.getElementById('btn-guardar-mini-inv').textContent = 'Guardar cambios', 1500);
  } catch (err) {
    alert(err.message);
  }
});

/* ---------------- Catálogo (SKU) ---------------- */
async function cargarCatalogo() {
  try {
    cacheCatalogo = await adminFetch('/api/admin/inventario');
    const cont = document.getElementById('lista-catalogo');
    cont.innerHTML = cacheCatalogo.map(i => `
      <div class="ot-row" style="cursor:default;">
        <div class="info">
          <div class="num">${i.nombre}</div>
          <div class="meta">${i.codigo} · ${i.categoria}${i.subcategoria ? ' / ' + i.subcategoria : ''} · stock ${i.stock_actual} ${i.unidad}</div>
        </div>
      </div>`).join('');
  } catch (err) {
    document.getElementById('lista-catalogo').innerHTML = `<p class="error-msg">${err.message}</p>`;
  }
}

document.getElementById('btn-crear-item').addEventListener('click', async () => {
  const errBox = document.getElementById('inv-crear-error');
  errBox.classList.add('oculto');
  const payload = {
    codigo: document.getElementById('i-codigo').value.trim(),
    nombre: document.getElementById('i-nombre').value.trim(),
    categoria: document.getElementById('i-categoria').value.trim(),
    subcategoria: document.getElementById('i-subcategoria').value.trim(),
    unidad: document.getElementById('i-unidad').value.trim(),
    stock_actual: Number(document.getElementById('i-stock').value) || 0,
    stock_minimo: Number(document.getElementById('i-stock-min').value) || 0
  };
  if (!payload.codigo || !payload.nombre || !payload.categoria || !payload.unidad) {
    errBox.textContent = 'Código SKU, nombre, categoría y unidad son obligatorios.';
    errBox.classList.remove('oculto');
    return;
  }
  try {
    await adminFetch('/api/admin/inventario', { method: 'POST', body: JSON.stringify(payload) });
    ['i-codigo', 'i-nombre', 'i-categoria', 'i-subcategoria', 'i-unidad'].forEach(id => document.getElementById(id).value = '');
    document.getElementById('i-stock').value = '0';
    document.getElementById('i-stock-min').value = '0';
    await cargarCatalogo();
  } catch (err) {
    errBox.textContent = err.message;
    errBox.classList.remove('oculto');
  }
});

/* ---------------- Órdenes de trabajo ---------------- */
const ESTADO_LABEL = {
  ASIGNADA: 'Asignada', EN_CAMINO: 'En camino', EN_SITIO: 'En sitio',
  EN_EJECUCION: 'En ejecución', PENDIENTE_CIERRE: 'Pendiente cierre',
  PENDIENTE: 'Pendiente', COMPLETADA: 'Completada'
};

document.getElementById('f-filtro-tecnico').addEventListener('change', cargarOrdenes);

async function cargarOrdenes() {
  const cont = document.getElementById('lista-ot-admin');
  try {
    const tecnicoId = document.getElementById('f-filtro-tecnico').value;
    const url = tecnicoId ? `/api/admin/ordenes?tecnico_id=${tecnicoId}` : '/api/admin/ordenes';
    const ordenes = await adminFetch(url);
    if (ordenes.length === 0) {
      cont.innerHTML = '<p class="meta">Aún no se ha creado ninguna orden.</p>';
      return;
    }
    cont.innerHTML = ordenes.map(o => `
      <div class="ot-row" data-ot="${o.id}">
        <div class="info">
          <div class="num">${o.numero} · ${o.titulo}</div>
          <div class="meta">${o.cliente_nombre} — asignada a ${o.tecnico_nombre || 'sin técnico'}</div>
        </div>
        <span class="tag-estado ${o.estado}">${ESTADO_LABEL[o.estado] || o.estado}</span>
      </div>`).join('');
    cont.querySelectorAll('[data-ot]').forEach(el => {
      el.addEventListener('click', () => abrirDetalleOT(Number(el.dataset.ot)));
    });
  } catch (err) {
    cont.innerHTML = `<p class="error-msg">${err.message}</p>`;
  }
}

async function abrirDetalleOT(otId) {
  mostrarTab('tab-detalle-ot');
  const cont = document.getElementById('detalle-ot-admin-contenido');
  cont.innerHTML = '<p class="meta">Cargando...</p>';
  try {
    const { orden, timeline } = await adminFetch(`/api/admin/ordenes/${otId}`);
    cont.innerHTML = `
      <div class="card">
        <div class="titulo" style="font-weight:700;">${orden.numero} · ${orden.titulo}</div>
        <p class="meta">${orden.cliente_nombre} — ${orden.tecnico_nombre || 'sin técnico'}</p>
        <p class="meta">Estado: <b>${ESTADO_LABEL[orden.estado] || orden.estado}</b></p>
        ${orden.motivo_pendiente ? `<p class="meta">Motivo pendiente: ${orden.motivo_pendiente}</p>` : ''}
      </div>
      <div class="seccion-titulo">Línea de tiempo</div>
      ${timeline.map(ev => `
        <div class="timeline-item">
          <div class="punto"></div>
          <div class="txt">
            <div class="t">${ev.titulo}</div>
            <div class="f">${new Date(ev.ocurrido_en).toLocaleString('es-GT')}</div>
            ${ev.descripcion ? `<div class="f">${ev.descripcion}</div>` : ''}
          </div>
        </div>`).join('') || '<p class="meta">Sin eventos todavía.</p>'}
    `;
  } catch (err) {
    cont.innerHTML = `<p class="error-msg">${err.message}</p>`;
  }
}
document.getElementById('btn-volver-ordenes').addEventListener('click', () => mostrarTab('tab-ordenes'));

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
    await cargarOrdenes();
  } catch (err) {
    errBox.textContent = err.message;
    errBox.classList.remove('oculto');
  }
});

/* ---------------- Administradores (solo ADMIN) ---------------- */
async function cargarAdmins() {
  if (adminInfo.rol !== 'ADMIN') return;
  try {
    const admins = await adminFetch('/api/admin/administradores');
    document.getElementById('lista-admins').innerHTML = admins.map(a => `
      <div class="ot-row" style="cursor:default;">
        <div class="info">
          <div class="num">${a.nombre}</div>
          <div class="meta">${a.usuario} · ${a.correo || ''} · ${a.rol.replace(/_/g, ' ')}</div>
        </div>
      </div>`).join('');
  } catch (err) {
    document.getElementById('lista-admins').innerHTML = `<p class="error-msg">${err.message}</p>`;
  }
}

document.getElementById('tab-btn-admins').addEventListener('click', cargarAdmins);

document.getElementById('btn-crear-admin').addEventListener('click', async () => {
  const errBox = document.getElementById('admin-crear-cuenta-error');
  errBox.classList.add('oculto');
  const payload = {
    nombre: document.getElementById('a-nombre').value.trim(),
    usuario: document.getElementById('a-usuario').value.trim(),
    correo: document.getElementById('a-correo').value.trim(),
    password: document.getElementById('a-password').value,
    rol: document.getElementById('a-rol').value
  };
  if (!payload.nombre || !payload.usuario || !payload.correo || !payload.password) {
    errBox.textContent = 'Todos los campos son obligatorios.';
    errBox.classList.remove('oculto');
    return;
  }
  try {
    await adminFetch('/api/admin/administradores', { method: 'POST', body: JSON.stringify(payload) });
    ['a-nombre', 'a-usuario', 'a-correo', 'a-password'].forEach(id => document.getElementById(id).value = '');
    await cargarAdmins();
  } catch (err) {
    errBox.textContent = err.message;
    errBox.classList.remove('oculto');
  }
});

/* ---------------- Notificaciones ---------------- */
async function cargarNotificaciones() {
  const cont = document.getElementById('lista-notificaciones');
  try {
    const notifs = await adminFetch('/api/push/notificaciones');
    if (notifs.length === 0) {
      cont.innerHTML = '<p class="meta">Sin actividad reciente.</p>';
      return;
    }
    cont.innerHTML = notifs.map(n => `
      <div class="notif-item">
        <div>${n.mensaje}</div>
        <div class="meta">${new Date(n.creado_en).toLocaleString('es-GT')}</div>
      </div>`).join('');
  } catch (err) {
    cont.innerHTML = `<p class="error-msg">${err.message}</p>`;
  }
}

function base64UrlAUint8Array(base64Url) {
  const padding = '='.repeat((4 - (base64Url.length % 4)) % 4);
  const base64 = (base64Url + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  return Uint8Array.from([...raw].map(c => c.charCodeAt(0)));
}

async function suscribirNotificacionesAdmin() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;
  try {
    if (!navigator.serviceWorker.controller) {
      await navigator.serviceWorker.register('/sw.js');
    }
    const { publicKey, habilitado } = await fetch('/api/push/vapid-public-key').then(r => r.json());
    if (!habilitado || !publicKey) return;
    const permiso = await Notification.requestPermission();
    if (permiso !== 'granted') return;
    const registro = await navigator.serviceWorker.ready;
    let suscripcion = await registro.pushManager.getSubscription();
    if (!suscripcion) {
      suscripcion = await registro.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: base64UrlAUint8Array(publicKey)
      });
    }
    await adminFetch('/api/push/subscribe', { method: 'POST', body: JSON.stringify({ subscription: suscripcion }) });
  } catch (err) {
    console.warn('No se pudo activar notificaciones push:', err.message);
  }
}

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
