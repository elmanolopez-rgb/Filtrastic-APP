/* ============================================================
   branding.js — aplica el nombre y color de marca desde /api/config
   en vez de tenerlos escritos a mano en el HTML. Así esta misma app
   se puede reusar para otra operación con solo cambiar APP_NAME /
   APP_COLOR en las variables de entorno del servidor.
   ============================================================ */
(async function aplicarMarca() {
  try {
    const resp = await fetch('/api/config');
    const cfg = await resp.json();
    if (cfg.appName) {
      document.querySelectorAll('[data-brand]').forEach((el) => {
        const sufijo = el.getAttribute('data-brand-sufijo') || '';
        el.textContent = sufijo ? `${cfg.appName} · ${sufijo}` : cfg.appName;
      });
      if (document.title) {
        document.title = document.title.replace(/^[^—]+/, `${cfg.appName} `);
      }
    }
    if (cfg.appColor) {
      document.documentElement.style.setProperty('--azul', cfg.appColor);
    }
    window.__APP_CONFIG__ = cfg;
  } catch (err) {
    console.warn('No se pudo cargar la configuración de marca:', err.message);
  }
})();
