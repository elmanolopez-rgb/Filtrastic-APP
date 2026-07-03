// Ejecuta migrations/001_init.sql contra DATABASE_URL
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

async function main() {
  if (!process.env.DATABASE_URL) {
    console.error('ERROR: falta DATABASE_URL en .env o en Secrets de Replit.');
    process.exit(1);
  }
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const sqlPath = path.join(__dirname, '..', 'migrations', '001_init.sql');
  const sql = fs.readFileSync(sqlPath, 'utf8');
  console.log('Aplicando migración 001_init.sql ...');
  try {
    await pool.query(sql);
    console.log('Migración aplicada correctamente.');
  } catch (err) {
    console.error('Error aplicando migración:', err.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

main();
