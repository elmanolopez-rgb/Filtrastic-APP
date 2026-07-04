// Ejecuta migrations/001_init.sql contra DATABASE_URL
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

async function main() {
  if (!process.env.DATABASE_URL) {
    console.error('ERROR: falta DATABASE_URL en .env o en Secrets/Environment.');
    process.exit(1);
  }
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const dir = path.join(__dirname, '..', 'migrations');
  const archivos = fs.readdirSync(dir).filter(f => f.endsWith('.sql')).sort();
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
