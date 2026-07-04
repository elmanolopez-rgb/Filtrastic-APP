// Autenticación simple por token firmado (sin dependencias extra de JWT).
// El técnico hace login en /api/auth/login y recibe un token que debe
// enviar en cada request como header: Authorization: Bearer <token>
const crypto = require('crypto');

const SECRET = process.env.SESSION_SECRET || 'dev-secret-cambiar-en-produccion';
const TOKEN_TTL_MS = 1000 * 60 * 60 * 24 * 14; // 14 días — el técnico no debe re-loguearse a cada rato en campo

function signToken(payload) {
  const body = Buffer.from(JSON.stringify({ ...payload, exp: Date.now() + TOKEN_TTL_MS })).toString('base64url');
  const sig = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifyToken(token) {
  if (!token || !token.includes('.')) return null;
  const [body, sig] = token.split('.');
  const expectedSig = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  if (sig !== expectedSig) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

function requireAuth(req, res, next) {
  const header = req.headers['authorization'] || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  const payload = verifyToken(token);
  if (!payload) {
    return res.status(401).json({ error: 'No autorizado. Inicia sesión de nuevo.' });
  }
  req.tecnico = payload; // { id, nombre }
  next();
}

module.exports = { requireAuth, signToken, verifyToken };
