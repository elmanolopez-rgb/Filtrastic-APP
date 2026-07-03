// Conexión PostgreSQL (pool) — usada por todas las rutas
const { Pool } = require('pg');

if (!process.env.DATABASE_URL) {
  console.warn('ADVERTENCIA: DATABASE_URL no está definido. Configúralo en .env o en Secrets de Replit.');
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  // Replit / muchos proveedores gestionados requieren SSL; se desactiva la
  // verificación estricta del certificado porque el proveedor gestiona la cadena.
  ssl: process.env.DATABASE_URL && process.env.DATABASE_URL.includes('localhost')
    ? false
    : { rejectUnauthorized: false }
});

pool.on('error', (err) => {
  console.error('Error inesperado en el pool de PostgreSQL:', err);
});

module.exports = {
  query: (text, params) => pool.query(text, params),
  getClient: () => pool.connect(),
  pool
};
