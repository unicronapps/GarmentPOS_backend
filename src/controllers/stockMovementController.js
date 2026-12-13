const pool = require("../db/pool");

// Lists stock_movements for a single variant (variant_id) or every variant
// of a product (product_id), newest first. Joins in the variant's
// size/colour/barcode so the history reads without extra lookups.
async function getStockMovements(req, res) {
  const { store_id, variant_id, product_id } = req.query;

  if (!store_id) {
    return res.status(400).json({ error: "store_id is required" });
  }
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

module.exports = {
  getStockMovements,
};
