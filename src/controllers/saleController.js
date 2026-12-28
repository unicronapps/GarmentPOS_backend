const pool = require("../db/pool");

const PAYMENT_METHODS = ["cash", "upi", "card", "exchange_credit"];

// 1 point = ₹1 of discount when redeemed; 1 point earned per ₹100 spent.
// Hardcoded for now; revisit if per-store configurability is ever needed.
const REDEEM_RATE = 1;
const EARN_RATE = 100;

// Category, colour and size of a custom line are optional. A given id must
// belong to the store, and its name is taken from that row.
async function describeCustomItem(client, store_id, it) {
  const details = {};
  for (const [idField, nameField, table, column] of [
    ["category_id", "category", "categories", "name"],
    ["color_id", "colour", "store_colors", "name"],
    ["size_id", "size", "store_sizes", "label"],
  ]) {
    details[idField] = it[idField] || null;
    details[nameField] = it[nameField] ?? null;
    if (!details[idField]) continue;

    const result = await client.query(
      `SELECT ${column} AS name FROM ${table} WHERE id = $1 AND store_id = $2`,
      [details[idField], store_id]
    );
    if (result.rows.length === 0) {
      throw Object.assign(
        new Error(`${idField} ${details[idField]} not found for this store`),
        { statusCode: 400 }
      );
    }
    details[nameField] = result.rows[0].name;
  }
  return details;
}

async function createSale(req, res) {
  const store_id = req.auth.store_id;
  const staff_id = req.auth.staff_id;
  const {
    customer_id,
    items = [],
    discount = 0,
    points_to_redeem = 0,
    payments = [],
  } = req.body;

  if (items.length === 0) {
    return res.status(400).json({ error: "items must not be empty" });
  }
  for (const it of items) {
    if (!it.qty || it.qty <= 0) {
      return res.status(400).json({ error: "each item requires a positive qty" });
    }
    if (it.is_custom) {
      if (it.unit_price === undefined || it.unit_price < 0) {
        return res.status(400).json({
          error: "each custom item requires a non-negative unit_price",
        });
      }
    } else if (!it.variant_id) {
      return res
        .status(400)
        .json({ error: "each item requires variant_id, or is_custom with unit_price" });
    }
  }
  for (const p of payments) {
    if (!PAYMENT_METHODS.includes(p.method) || !p.amount || p.amount <= 0) {
      return res.status(400).json({
        error: `each payment requires a positive amount and method one of: ${PAYMENT_METHODS.join(", ")}`,
      });
    }
  }
  if (points_to_redeem < 0) {
    return res
      .status(400)
      .json({ error: "points_to_redeem cannot be negative" });
  }
  if (points_to_redeem > 0 && !customer_id) {
    return res
      .status(400)
      .json({ error: "customer_id is required to redeem points" });
  }

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const lineItems = [];
    let subtotal = 0;
    let tax = 0;

    for (const it of items) {
      if (it.is_custom) {
        const unitPrice = Number(it.unit_price);
        const gstRate = Number(it.gst_rate ?? 0);
        const itemDiscount = it.discount ?? 0;
        const lineTotal = unitPrice * it.qty - itemDiscount;
        const lineTax = (lineTotal * gstRate) / (100 + gstRate);

        subtotal += lineTotal;
        tax += lineTax;

        lineItems.push({
          ...(await describeCustomItem(client, store_id, it)),
          variant_id: null,
          is_custom: true,
          item_name: it.item_name ?? null,
          qty: it.qty,
          unit_price: unitPrice,
          unit_cost: 0,
          gst_rate: gstRate,
          line_total: lineTotal,
        });
        continue;
      }

      const result = await client.query(
        `SELECT v.id, v.selling_price, v.cost_price, v.stock_qty, p.gst_rate,
                v.size, v.colour, v.color_id, v.size_id, p.category_id,
                COALESCE((SELECT c.name FROM categories c WHERE c.id = p.category_id),
                         p.category) AS category
         FROM variants v
         JOIN products p ON p.id = v.product_id
         WHERE v.id = $1 AND v.store_id = $2
         FOR UPDATE`,
        [it.variant_id, store_id]
      );
      if (result.rows.length === 0) {
        throw Object.assign(
          new Error(`Variant ${it.variant_id} not found for this store`),
          { statusCode: 404 }
        );
      }
      const variant = result.rows[0];
      if (variant.stock_qty < it.qty) {
        throw Object.assign(
          new Error(
            `Insufficient stock for variant ${it.variant_id}: have ${variant.stock_qty}, need ${it.qty}`
          ),
          { statusCode: 400 }
        );
      }

      const unitPrice = Number(variant.selling_price);
      const unitCost = Number(variant.cost_price);
      const gstRate = Number(variant.gst_rate);
      const itemDiscount = it.discount ?? 0;
      const lineTotal = unitPrice * it.qty - itemDiscount;
      const lineTax = (lineTotal * gstRate) / (100 + gstRate);

      subtotal += lineTotal;
      tax += lineTax;

      lineItems.push({
        variant_id: it.variant_id,
        category_id: variant.category_id,
        category: variant.category,
        color_id: variant.color_id,
        colour: variant.colour,
        size_id: variant.size_id,
        size: variant.size,
        is_custom: false,
        item_name: null,
        qty: it.qty,
        unit_price: unitPrice,
        unit_cost: unitCost,
        gst_rate: gstRate,
        line_total: lineTotal,
      });
    }

    let redeemedAmount = 0;
    let customer = null;
    if (customer_id) {
      const custResult = await client.query(
        `SELECT * FROM customers WHERE id = $1 AND store_id = $2 FOR UPDATE`,
        [customer_id, store_id]
      );
      if (custResult.rows.length === 0) {
        throw Object.assign(
          new Error(`Customer ${customer_id} not found for this store`),
          { statusCode: 404 }
        );
      }
      customer = custResult.rows[0];

      if (points_to_redeem > 0) {
        if (customer.points_balance < points_to_redeem) {
          throw Object.assign(
            new Error(
              `Insufficient points balance: have ${customer.points_balance}, requested ${points_to_redeem}`
            ),
            { statusCode: 400 }
          );
        }
        redeemedAmount = points_to_redeem * REDEEM_RATE;
      }
    }

    const total = subtotal - discount - redeemedAmount;
    if (total < 0) {
      throw Object.assign(
        new Error("total cannot be negative after discount and redemption"),
        { statusCode: 400 }
      );
    }

    if (payments.length === 0 && total > 0) {
      throw Object.assign(new Error("payments must not be empty"), {
        statusCode: 400,
      });
    }
    const paymentsSum = payments.reduce((sum, p) => sum + p.amount, 0);
    if (Math.abs(paymentsSum - total) > 0.01) {
      throw Object.assign(
        new Error(
          `payments must sum to total: expected ${total}, got ${paymentsSum}`
        ),
        { statusCode: 400 }
      );
    }

    const billNoResult = await client.query(
      `SELECT COALESCE(MAX(bill_no), 0) + 1 AS next_bill_no FROM sales WHERE store_id = $1`,
      [store_id]
    );
    const billNo = billNoResult.rows[0].next_bill_no;

    const saleResult = await client.query(
      `INSERT INTO sales (store_id, bill_no, customer_id, staff_id, subtotal, discount, tax, total)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [store_id, billNo, customer_id ?? null, staff_id, subtotal, discount, tax, total]
    );
    const sale = saleResult.rows[0];

    const savedItems = [];
    for (const li of lineItems) {
      const itemResult = await client.query(
        `INSERT INTO sale_items (store_id, sale_id, variant_id, is_custom, item_name, qty, unit_price, unit_cost, gst_rate, line_total,
           category_id, category, color_id, colour, size_id, size)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
         RETURNING *`,
        [
          store_id,
          sale.id,
          li.variant_id,
          li.is_custom,
          li.item_name,
          li.qty,
          li.unit_price,
          li.unit_cost,
          li.gst_rate,
          li.line_total,
          li.category_id,
          li.category,
          li.color_id,
          li.colour,
          li.size_id,
          li.size,
        ]
      );
      savedItems.push(itemResult.rows[0]);

      if (li.is_custom) continue;

      await client.query(
        `INSERT INTO stock_movements (store_id, variant_id, qty, reason, sale_id, staff_id)
         VALUES ($1, $2, $3, 'sale', $4, $5)`,
        [store_id, li.variant_id, -li.qty, sale.id, staff_id]
      );
      await client.query(
        `UPDATE variants SET stock_qty = stock_qty - $1 WHERE id = $2`,
        [li.qty, li.variant_id]
      );
    }

    const savedPayments = [];
    for (const p of payments) {
      const payResult = await client.query(
        `INSERT INTO payments (store_id, sale_id, staff_id, method, amount, reference)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [store_id, sale.id, staff_id, p.method, p.amount, p.reference ?? null]
      );
      savedPayments.push(payResult.rows[0]);
    }

    let pointsEarned = 0;
    if (customer_id) {
      if (points_to_redeem > 0) {
        await client.query(
          `INSERT INTO loyalty_entries (store_id, customer_id, sale_id, points)
           VALUES ($1, $2, $3, $4)`,
          [store_id, customer_id, sale.id, -points_to_redeem]
        );
      }

      pointsEarned = Math.floor(total / EARN_RATE);
      if (pointsEarned > 0) {
        await client.query(
          `INSERT INTO loyalty_entries (store_id, customer_id, sale_id, points)
           VALUES ($1, $2, $3, $4)`,
          [store_id, customer_id, sale.id, pointsEarned]
        );
      }

      const netPointsChange = pointsEarned - points_to_redeem;
      if (netPointsChange !== 0) {
        await client.query(
          `UPDATE customers SET points_balance = points_balance + $1 WHERE id = $2`,
          [netPointsChange, customer_id]
        );
      }
    }

    await client.query("COMMIT");

    res.status(201).json({
      ...sale,
      items: savedItems,
      payments: savedPayments,
      points_redeemed: points_to_redeem,
      points_earned: pointsEarned,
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
    res.status(500).json({ error: "Failed to create sale" });
  } finally {
    client.release();
  }
}

async function getSales(req, res) {
  const { store_id, staff_id } = req.auth;
  const { customer_id, mine } = req.query;
  const limit = Math.min(parseInt(req.query.limit, 10) || 0, 200) || null;

  try {
    const result = await pool.query(
      `SELECT * FROM sales
       WHERE store_id = $1
         AND ($2::uuid IS NULL OR customer_id = $2::uuid)
         AND ($3::uuid IS NULL OR staff_id = $3::uuid)
       ORDER BY created_at DESC
       LIMIT $4`, // LIMIT NULL returns everything
      [store_id, customer_id || null, mine === "true" ? staff_id : null, limit]
    );
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch sales" });
  }
}

async function getSaleById(req, res) {
  const { id } = req.params;
  const store_id = req.auth.store_id;
  try {
    const saleResult = await pool.query(
      "SELECT * FROM sales WHERE id = $1 AND store_id = $2",
      [id, store_id]
    );
    if (saleResult.rows.length === 0) {
      return res.status(404).json({ error: "Sale not found" });
    }

    const [itemsResult, paymentsResult, loyaltyResult] = await Promise.all([
      pool.query("SELECT * FROM sale_items WHERE sale_id = $1", [id]),
      pool.query("SELECT * FROM payments WHERE sale_id = $1", [id]),
      pool.query("SELECT * FROM loyalty_entries WHERE sale_id = $1", [id]),
    ]);

    const pointsRedeemed = loyaltyResult.rows
      .filter((e) => e.points < 0)
      .reduce((sum, e) => sum - e.points, 0);
    const pointsEarned = loyaltyResult.rows
      .filter((e) => e.points > 0)
      .reduce((sum, e) => sum + e.points, 0);

    res.json({
      ...saleResult.rows[0],
      items: itemsResult.rows,
      payments: paymentsResult.rows,
      points_redeemed: pointsRedeemed,
      points_earned: pointsEarned,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch sale" });
  }
}

module.exports = {
  createSale,
  getSales,
  getSaleById,
};
