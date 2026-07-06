// Login del técnico. No estaba explícito como endpoint en el documento de
// arquitectura, pero la pantalla "Login" sí lo está — se agrega aquí para
// que el flujo completo funcione de punta a punta.
const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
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
    if (!tecnico || !tecnico.activo) {
      return res.status(401).json({ error: 'Usuario o contraseña incorrectos.' });
    }
    // Compatibilidad: si algún registro viejo quedó con texto plano, también se acepta,
    // pero cualquier cuenta creada/editada desde el panel de admin ya guarda bcrypt.
    const esValido = tecnico.password_hash.startsWith('$2')
      ? await bcrypt.compare(password, tecnico.password_hash)
      : tecnico.password_hash === password;
    if (!esValido) {
      return res.status(401).json({ error: 'Usuario o contraseña incorrectos.' });
    }
    const token = signToken({ id: tecnico.id, nombre: tecnico.nombre, tipo: 'tecnico' });
    res.json({ token, tecnico: { id: tecnico.id, nombre: tecnico.nombre } });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error interno al iniciar sesión.' });
  }
});

module.exports = router;
