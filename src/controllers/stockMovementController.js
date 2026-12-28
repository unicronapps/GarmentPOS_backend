const pool = require("../db/pool");

// Lists stock_movements for a single variant (variant_id) or every variant
// of a product (product_id), newest first. Joins in the variant's
// size/colour/barcode so the history reads without extra lookups.
async function getStockMovements(req, res) {
  const store_id = req.auth.store_id;
  const { variant_id, product_id } = req.query;

  if (!variant_id && !product_id) {
    return res
      .status(400)
      .json({ error: "variant_id or product_id is required" });
  }

  try {
    const result = variant_id
      ? await pool.query(
          `SELECT sm.*, v.size, v.colour, v.barcode, v.product_id
           FROM stock_movements sm
           JOIN variants v ON v.id = sm.variant_id
           WHERE sm.store_id = $1 AND sm.variant_id = $2
           ORDER BY sm.created_at DESC`,
          [store_id, variant_id]
        )
      : await pool.query(
          `SELECT sm.*, v.size, v.colour, v.barcode, v.product_id
           FROM stock_movements sm
           JOIN variants v ON v.id = sm.variant_id
           WHERE sm.store_id = $1 AND v.product_id = $2
           ORDER BY sm.created_at DESC`,
          [store_id, product_id]
        );
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch stock movements" });
  }
}

const ADD_REASONS = ["purchase", "correction"];
const REMOVE_REASONS = ["damage", "lost", "supplier_return", "correction", "other"];

// qty is positive to add stock and negative to remove it. The app makes the id,
// so a retried request is not counted twice.
async function createStockMovement(req, res) {
  const { store_id, staff_id } = req.auth;
  const { id, variant_id, qty, reason } = req.body;
  const note = String(req.body.note ?? "").trim() || null;

  if (!id || !variant_id || !Number.isInteger(qty) || qty === 0) {
    return res.status(400).json({ error: "id, variant_id and a non-zero whole qty are required" });
  }
  if (!(qty > 0 ? ADD_REASONS : REMOVE_REASONS).includes(reason)) {
    return res.status(400).json({ error: "choose a valid reason" });
  }
  if (reason === "other" && !note) {
    return res.status(400).json({ error: "enter the reason" });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // Locks the variant so a sale cannot change the stock in between
    const found = await client.query(
      "SELECT stock_qty FROM variants WHERE id = $1 AND store_id = $2 FOR UPDATE",
      [variant_id, store_id]
    );
    if (found.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Size and colour not found" });
    }
    let { stock_qty } = found.rows[0];

    const done = await client.query(
      "SELECT 1 FROM stock_movements WHERE id = $1 AND store_id = $2",
      [id, store_id]
    );
    if (done.rows.length === 0) {
      if (stock_qty + qty < 0) {
        await client.query("ROLLBACK");
        return res.status(409).json({ error: `Only ${stock_qty} in stock` });
      }
      await client.query(
        `INSERT INTO stock_movements (id, store_id, variant_id, qty, reason, note, staff_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [id, store_id, variant_id, qty, reason, note, staff_id]
      );
      const updated = await client.query(
        "UPDATE variants SET stock_qty = stock_qty + $1 WHERE id = $2 RETURNING stock_qty",
        [qty, variant_id]
      );
      stock_qty = updated.rows[0].stock_qty;
    }

    await client.query("COMMIT");
    res.json({ variant_id, stock_qty });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error(err);
    res.status(500).json({ error: "Failed to change stock" });
  } finally {
    client.release();
  }
}

module.exports = {
  getStockMovements,
  createStockMovement,
};
