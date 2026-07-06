// Catálogo global + consumo de materiales por OT (descuenta stock_actual del
// almacén y, si el técnico trae ese material en su mini-inventario, también
// se descuenta de ahí) + vista del mini-inventario propio del técnico.
const express = require('express');
const router = express.Router();
const db = require('../db');

// GET /api/inventario -> catálogo completo (para que el técnico elija materiales en pantalla)
router.get('/', async (req, res) => {
  try {
    const { rows } = await db.query('SELECT * FROM inventario_item ORDER BY categoria, nombre');
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener el inventario.' });
  }
});

// GET /api/inventario/mio -> mini-inventario del técnico autenticado (lo que trae consigo)
router.get('/mio', async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT ti.item_id, ti.cantidad_asignada, ti.cantidad_actual, ti.actualizado_en,
              ii.codigo, ii.nombre, ii.unidad, ii.categoria
       FROM tecnico_inventario ti JOIN inventario_item ii ON ii.id = ti.item_id
       WHERE ti.tecnico_id = $1
       ORDER BY ii.categoria, ii.nombre`,
      [req.tecnico.id]
    );
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener tu mini-inventario.' });
  }
});

// POST /api/inventario/consumo
// body: { ot_id, item_id, cantidad }
router.post('/consumo', async (req, res) => {
  const { ot_id, item_id, cantidad, accion_uuid } = req.body || {};
  if (!ot_id || !item_id || !cantidad || cantidad <= 0) {
    return res.status(400).json({ error: 'ot_id, item_id y cantidad (>0) son requeridos.' });
  }
  const client = await db.getClient();
  try {
    await client.query('BEGIN');

    // Idempotencia: si esta acción (por accion_uuid) ya fue procesada, no descontar stock de nuevo
    if (accion_uuid) {
      const existente = await client.query(
        'SELECT * FROM consumo_material WHERE accion_uuid = $1',
        [accion_uuid]
      );
      if (existente.rows.length > 0) {
        const item = await client.query('SELECT stock_actual FROM inventario_item WHERE id = $1', [item_id]);
        await client.query('COMMIT');
        return res.status(200).json({ consumo: existente.rows[0], stock_actual: item.rows[0]?.stock_actual, ya_procesado: true });
      }
    }

    const consumo = await client.query(
      `INSERT INTO consumo_material (ot_id, item_id, cantidad, accion_uuid) VALUES ($1,$2,$3,$4) RETURNING *`,
      [ot_id, item_id, cantidad, accion_uuid || null]
    );
    const item = await client.query(
      `UPDATE inventario_item SET stock_actual = stock_actual - $1 WHERE id = $2 RETURNING *`,
      [cantidad, item_id]
    );
    if (item.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Material no encontrado.' });
    }
    const actualizado = item.rows[0];
    if (actualizado.stock_actual < actualizado.stock_minimo) {
      await client.query(
        `INSERT INTO alerta_stock (item_id, stock_actual, stock_minimo) VALUES ($1,$2,$3)`,
        [item_id, actualizado.stock_actual, actualizado.stock_minimo]
      );
    }

    // Si el técnico trae este material en su mini-inventario, se le descuenta ahí también.
    await client.query(
      `UPDATE tecnico_inventario ti SET cantidad_actual = GREATEST(cantidad_actual - $1, 0), actualizado_en = now()
       FROM orden_trabajo ot
       WHERE ot.id = $2 AND ti.tecnico_id = ot.tecnico_id AND ti.item_id = $3`,
      [cantidad, ot_id, item_id]
    );

    await client.query('COMMIT');
    res.status(201).json({ consumo: consumo.rows[0], stock_actual: actualizado.stock_actual });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: 'Error al registrar el consumo de material.' });
  } finally {
    client.release();
  }
});

module.exports = router;
