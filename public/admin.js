/* ============================================================
   admin.js — Panel de Operaciones (Gerente/Jefe/Supervisor)
   Crea órdenes de trabajo y las asigna a un técnico. Estas
   quedan disponibles de inmediato en la app del técnico.
   ============================================================ */

let adminToken = null;
let adminInfo = null;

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
  mostrarAdmin('admin-login');
});

async function iniciarPanel() {
  document.getElementById('admin-saludo').textContent = `${adminInfo.nombre} · ${adminInfo.rol.replace('_', ' ')}`;
  mostrarAdmin('admin-panel');
  await cargarTecnicos();
  await cargarOrdenes();
}

async function cargarTecnicos() {
  const select = document.getElementById('f-tecnico');
  try {
    const tecnicos = await adminFetch('/api/admin/tecnicos');
    select.innerHTML = tecnicos.map(t => `<option value="${t.id}">${t.nombre} (${t.tipo})</option>`).join('');
  } catch (err) {
    select.innerHTML = '<option value="">No se pudieron cargar los técnicos</option>';
  }
}

const ESTADO_LABEL = {
  ASIGNADA: 'Asignada', EN_CAMINO: 'En camino', EN_SITIO: 'En sitio',
  EN_EJECUCION: 'En ejecución', PENDIENTE_CIERRE: 'Pendiente cierre', COMPLETADA: 'Completada'
};

async function cargarOrdenes() {
  const cont = document.getElementById('lista-ot-admin');
  try {
    const ordenes = await adminFetch('/api/admin/ordenes');
    if (ordenes.length === 0) {
      cont.innerHTML = '<p class="meta">Aún no se ha creado ninguna orden.</p>';
      return;
    }
    cont.innerHTML = ordenes.map(o => `
      <div class="ot-row">
        <div class="info">
          <div class="num">${o.numero} · ${o.titulo}</div>
          <div class="meta">${o.cliente_nombre} — asignada a ${o.tecnico_nombre || 'sin técnico'}</div>
        </div>
        <span class="tag-estado">${ESTADO_LABEL[o.estado] || o.estado}</span>
      </div>`).join('');
  } catch (err) {
    cont.innerHTML = `<p class="error-msg">${err.message}</p>`;
  }
}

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
