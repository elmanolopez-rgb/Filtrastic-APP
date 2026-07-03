require('dotenv').config();
const path = require('path');
const fs = require('fs');
const express = require('express');
const cors = require('cors');
const morgan = require('morgan');

const { requireAuth } = require('./middleware/auth');
const authRoutes = require('./routes/auth');
const { router: adminRoutes } = require('./routes/admin');
const { router: ordenesRoutes } = require('./routes/ordenes');
const checklistRoutes = require('./routes/checklist');
const evidenciaRoutes = require('./routes/evidencia');
const medicionesRoutes = require('./routes/mediciones');
const inventarioRoutes = require('./routes/inventario');
const firmaRoutes = require('./routes/firma');
const syncRoutes = require('./routes/sync');

const app = express();
const PORT = process.env.PORT || 3000;
const UPLOADS_DIR = process.env.UPLOADS_DIR || path.join(__dirname, '..', 'uploads');
if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });

app.use(cors());
app.use(morgan('dev'));
app.use(express.json({ limit: '20mb' })); // firma y fotos en base64 pueden pesar varios MB
app.use(express.urlencoded({ extended: true, limit: '20mb' }));

// Archivos estáticos: frontend (public/) y fotos subidas (uploads/)
app.use(express.static(path.join(__dirname, '..', 'public')));
app.use('/uploads', express.static(UPLOADS_DIR));

// Rutas públicas
app.use('/api/auth', authRoutes);
app.use('/api/admin', adminRoutes); // login es público; el resto de sub-rutas valida el rol internamente
app.get('/api/health', (req, res) => res.json({ ok: true, hora: new Date().toISOString() }));

// A partir de aquí, todas las rutas requieren token de técnico
app.use('/api/ordenes', requireAuth, ordenesRoutes);
app.use('/api/checklist', requireAuth, checklistRoutes);
app.use('/api/evidencia', requireAuth, evidenciaRoutes);
app.use('/api/mediciones', requireAuth, medicionesRoutes);
app.use('/api/inventario', requireAuth, inventarioRoutes);
app.use('/api/firma', requireAuth, firmaRoutes);
app.use('/api/sync', requireAuth, syncRoutes);

// Cualquier otra ruta no-API devuelve la app (comportamiento típico de SPA/PWA)
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

// Manejo de errores centralizado
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Error interno del servidor.' });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Filtrastic App Técnico escuchando en puerto ${PORT}`);
});
