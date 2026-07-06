// Ejecuta, en orden, todos los archivos migrations/NNN_*.sql contra DATABASE_URL.
// Idempotente: cada .sql usa IF NOT EXISTS / ON CONFLICT, así que correr esto
// varias veces (incluso en una base ya migrada) no rompe nada.
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

async function main() {
  if (!process.env.DATABASE_URL) {
    console.error('ERROR: falta DATABASE_URL en .env o en Secrets de Replit/Render.');
    process.exit(1);
  }
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.DATABASE_URL.includes('localhost') ? false : { rejectUnauthorized: false }
  });

  const dir = path.join(__dirname, '..', 'migrations');
  const archivos = fs.readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort(); // 001_..., 002_..., etc.

  try {
    for (const archivo of archivos) {
      const sql = fs.readFileSync(path.join(dir, archivo), 'utf8');
      console.log(`Aplicando migración ${archivo} ...`);
      await pool.query(sql);
    }
    console.log('Todas las migraciones se aplicaron correctamente.');
  } catch (err) {
    console.error('Error aplicando migración:', err.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

main();
