// Subir fotos de evidencia (etapa inicial / instalacion / final)
const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');
const db = require('../db');

const UPLOADS_DIR = process.env.UPLOADS_DIR || path.join(__dirname, '..', '..', 'uploads');
if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOADS_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname) || '.jpg';
    cb(null, `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`);
  }
});
const upload = multer({ storage, limits: { fileSize: 15 * 1024 * 1024 } });

function guardarBase64(base64Data) {
  const matches = /^data:(image\/\w+);base64,(.+)$/.exec(base64Data);
  const ext = matches ? `.${matches[1].split('/')[1]}` : '.jpg';
  const data = matches ? matches[2] : base64Data;
  const filename = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`;
  const filepath = path.join(UPLOADS_DIR, filename);
  fs.writeFileSync(filepath, Buffer.from(data, 'base64'));
  return `/uploads/${filename}`;
}

// POST /api/evidencia  (multipart/form-data: campo "foto")  o  (application/json: { ot_id, etapa, foto_base64 })
router.post('/', upload.single('foto'), async (req, res) => {
  try {
    const ot_id = req.body.ot_id;
    const etapa = req.body.etapa; // inicial | instalacion | final
    const accion_uuid = req.body.accion_uuid || null; // generado en el cliente para evitar duplicados al reintentar
    if (!ot_id || !etapa) return res.status(400).json({ error: 'ot_id y etapa son requeridos.' });

    let url;
    if (req.file) {
      url = `/uploads/${req.file.filename}`;
    } else if (req.body.foto_base64) {
      url = guardarBase64(req.body.foto_base64);
    } else {
      return res.status(400).json({ error: 'Debe enviarse una foto (multipart) o foto_base64.' });
    }

    const { rows } = await db.query(
      `INSERT INTO evidencia_foto (ot_id, etapa, url, accion_uuid, tomada_en) VALUES ($1,$2,$3,$4, now())
       ON CONFLICT (accion_uuid) DO UPDATE SET accion_uuid = EXCLUDED.accion_uuid
       RETURNING *`,
      [ot_id, etapa, url, accion_uuid]
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al subir la evidencia fotográfica.' });
  }
});

module.exports = router;
