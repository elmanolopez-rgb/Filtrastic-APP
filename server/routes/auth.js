// Login del técnico. No estaba explícito como endpoint en el documento de
// arquitectura, pero la pantalla "Login" sí lo está — se agrega aquí para
// que el flujo completo funcione de punta a punta.
const express = require('express');
const router = express.Router();
const db = require('../db');
const { signToken } = require('../middleware/auth');

// POST /api/auth/login  { usuario, password }
router.post('/login', async (req, res) => {
  const { usuario, password } = req.body || {};
  if (!usuario || !password) {
    return res.status(400).json({ error: 'Usuario y contraseña son requeridos.' });
  }
  try {
    const { rows } = await db.query(
      'SELECT id, nombre, usuario, password_hash, activo FROM tecnico WHERE usuario = $1',
      [usuario]
    );
    const tecnico = rows[0];
    // NOTA: comparación en texto plano solo para la fase demo/Replit.
    // Antes de producción, reemplazar password_hash por bcrypt y comparar con bcrypt.compare.
    if (!tecnico || !tecnico.activo || tecnico.password_hash !== password) {
      return res.status(401).json({ error: 'Usuario o contraseña incorrectos.' });
    }
    const token = signToken({ id: tecnico.id, nombre: tecnico.nombre });
    res.json({ token, tecnico: { id: tecnico.id, nombre: tecnico.nombre } });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error interno al iniciar sesión.' });
  }
});

module.exports = router;
