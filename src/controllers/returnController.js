const pool = require("../db/pool");

const REFUND_METHODS = ["cash", "upi", "card", "points"];

// Same rate as saleController's loyalty redemption: 1 point = ₹1.
const REDEEM_RATE = 1;

async function createReturn(req, res) {
  const store_id = req.auth.store_id;
  const staff_id = req.auth.staff_id;
  const { sale_id, reason, refund_method, items = [] } = req.body;

  if (!sale_id) {
    return res.status(400).json({ error: "sale_id is required" });
  }
  if (!REFUND_METHODS.includes(refund_method)) {
    return res.status(400).json({
      error: `refund_method must be one of: ${REFUND_METHODS.join(", ")}`,
    });
  }
  if (items.length === 0) {
    return res.status(400).json({ error: "items must not be empty" });
  }
  for (const it of items) {
    if (!it.sale_item_id || !it.qty || it.qty <= 0 || it.refund_amount === undefined || it.refund_amount < 0) {
      return res.status(400).json({
        error:
          "each item requires sale_item_id, a positive qty and a non-negative refund_amount",
      });
    }
  }

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const saleResult = await client.query(
      "SELECT * FROM sales WHERE id = $1 AND store_id = $2",
      [sale_id, store_id]
    );
    if (saleResult.rows.length === 0) {
      throw Object.assign(new Error("Sale not found for this store"), {
        statusCode: 404,
      });
    }
    const sale = saleResult.rows[0];

    if (refund_method === "points" && !sale.customer_id) {
      throw Object.assign(
        new Error("sale has no customer_id; cannot refund as points"),
        { statusCode: 400 }
      );
    }

    const returnResult = await client.query(
      `INSERT INTO returns (store_id, sale_id, staff_id, reason)
       VALUES ($1, $2, $3, $4)
       RETURNING *`,
      [store_id, sale_id, staff_id, reason ?? null]
    );
    const ret = returnResult.rows[0];

    const savedItems = [];
    let totalRefund = 0;

    for (const it of items) {
      const saleItemResult = await client.query(
        `SELECT * FROM sale_items WHERE id = $1 AND sale_id = $2 AND store_id = $3 FOR UPDATE`,
        [it.sale_item_id, sale_id, store_id]
      );
      if (saleItemResult.rows.length === 0) {
        throw Object.assign(
          new Error(`Sale item ${it.sale_item_id} not found for this sale`),
          { statusCode: 404 }
        );
      }
      const saleItem = saleItemResult.rows[0];

      const priorReturnedResult = await client.query(
        `SELECT COALESCE(SUM(qty), 0) AS qty FROM return_items WHERE sale_item_id = $1`,
        [it.sale_item_id]
      );
      const priorReturned = Number(priorReturnedResult.rows[0].qty);
      if (priorReturned + it.qty > saleItem.qty) {
        throw Object.assign(
          new Error(
            `Cannot return ${it.qty} of sale item ${it.sale_item_id}: only ${saleItem.qty - priorReturned} remaining to return`
          ),
          { statusCode: 400 }
        );
      }

      const itemResult = await client.query(
        `INSERT INTO return_items (store_id, return_id, sale_item_id, qty, refund_amount)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING *`,
        [store_id, ret.id, it.sale_item_id, it.qty, it.refund_amount]
      );
      savedItems.push(itemResult.rows[0]);
      totalRefund += Number(it.refund_amount);

      if (saleItem.variant_id) {
        await client.query(
          `INSERT INTO stock_movements (store_id, variant_id, qty, reason, return_id, staff_id)
           VALUES ($1, $2, $3, 'return', $4, $5)`,
          [store_id, saleItem.variant_id, it.qty, ret.id, staff_id]
        );
        await client.query(
          `UPDATE variants SET stock_qty = stock_qty + $1 WHERE id = $2 AND store_id = $3`,
          [it.qty, saleItem.variant_id, store_id]
        );
      }
    }

    let pointsCredited = null;
    let savedPayment = null;

    if (refund_method === "points") {
      pointsCredited = totalRefund / REDEEM_RATE;
      await client.query(
        `INSERT INTO loyalty_entries (store_id, customer_id, return_id, points)
         VALUES ($1, $2, $3, $4)`,
        [store_id, sale.customer_id, ret.id, pointsCredited]
      );
      await client.query(
        `UPDATE customers SET points_balance = points_balance + $1 WHERE id = $2`,
        [pointsCredited, sale.customer_id]
      );
    } else {
      const paymentResult = await client.query(
        `INSERT INTO payments (store_id, return_id, staff_id, method, amount)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING *`,
        [store_id, ret.id, staff_id, refund_method, -totalRefund]
      );
      savedPayment = paymentResult.rows[0];
    }

    await client.query("COMMIT");

    res.status(201).json({
      ...ret,
      items: savedItems,
      refund_method,
      refund_amount: totalRefund,
      ...(pointsCredited !== null ? { points_credited: pointsCredited } : {}),
      ...(savedPayment ? { payment: savedPayment } : {}),
    });
  } catch (err) {
    await client.query("ROLLBACK");

    if (err.statusCode) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    if (err.code === "23503") {
      return res.status(400).json({ error: "a referenced id does not exist" });
    }
    console.error(err);
    res.status(500).json({ error: "Failed to create return" });
  } finally {
    client.release();
  }
}

async function getReturns(req, res) {
  const store_id = req.auth.store_id;
  const { sale_id } = req.query;

  try {
    const result = sale_id
      ? await pool.query(
          "SELECT * FROM returns WHERE store_id = $1 AND sale_id = $2 ORDER BY created_at DESC",
          [store_id, sale_id]
        )
      : await pool.query(
          "SELECT * FROM returns WHERE store_id = $1 ORDER BY created_at DESC",
          [store_id]
        );
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch returns" });
  }
}

async function getReturnById(req, res) {
  const { id } = req.params;
  const store_id = req.auth.store_id;
  try {
    const returnResult = await pool.query(
      "SELECT * FROM returns WHERE id = $1 AND store_id = $2",
      [id, store_id]
    );
    if (returnResult.rows.length === 0) {
      return res.status(404).json({ error: "Return not found" });
    }

    const [itemsResult, paymentsResult] = await Promise.all([
      pool.query("SELECT * FROM return_items WHERE return_id = $1", [id]),
      pool.query("SELECT * FROM payments WHERE return_id = $1", [id]),
    ]);

    res.json({
      ...returnResult.rows[0],
      items: itemsResult.rows,
      payments: paymentsResult.rows,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch return" });
  }
}

module.exports = {
  createReturn,
  getReturns,
  getReturnById,
};
