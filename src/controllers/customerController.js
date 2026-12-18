const pool = require("../db/pool");

async function createCustomer(req, res) {
  const store_id = req.auth.store_id;
  const { phone, name } = req.body;

  if (!phone) {
    return res.status(400).json({ error: "phone is required" });
  }

  try {
    const result = await pool.query(
      `INSERT INTO customers (store_id, phone, name)
       VALUES ($1, $2, $3)
       RETURNING *`,
      [store_id, phone, name ?? null]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    if (err.code === "23505") {
      return res
        .status(409)
        .json({ error: "phone already in use for this store" });
    }
    if (err.code === "23503") {
      return res.status(400).json({ error: "store_id does not exist" });
    }
    console.error(err);
    res.status(500).json({ error: "Failed to create customer" });
  }
}

// Lists customers for a store, or searches by phone (partial match) when
// `phone` is given - the lookup a store person does at checkout.
async function getCustomers(req, res) {
  const store_id = req.auth.store_id;
  const { phone } = req.query;

  try {
    const result = phone
      ? await pool.query(
          `SELECT * FROM customers
           WHERE store_id = $1 AND phone ILIKE $2
           ORDER BY created_at DESC`,
          [store_id, `%${phone}%`]
        )
      : await pool.query(
          `SELECT * FROM customers WHERE store_id = $1 ORDER BY created_at DESC`,
          [store_id]
        );
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch customers" });
  }
}

async function getCustomerById(req, res) {
  const { id } = req.params;
  const store_id = req.auth.store_id;
  try {
    const result = await pool.query(
      "SELECT * FROM customers WHERE id = $1 AND store_id = $2",
      [id, store_id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Customer not found" });
    }
    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch customer" });
  }
}

// Full loyalty points history for a customer (earns and redemptions),
// newest first, joined with the sale's bill_no for context where present.
async function getLoyaltyEntries(req, res) {
  const { id } = req.params;
  const store_id = req.auth.store_id;

  try {
    const customerResult = await pool.query(
      "SELECT id FROM customers WHERE id = $1 AND store_id = $2",
      [id, store_id]
    );
    if (customerResult.rows.length === 0) {
      return res.status(404).json({ error: "Customer not found" });
    }

    const result = await pool.query(
      `SELECT le.*, s.bill_no
       FROM loyalty_entries le
       LEFT JOIN sales s ON s.id = le.sale_id
       WHERE le.customer_id = $1
       ORDER BY le.created_at DESC`,
      [id]
    );
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch loyalty entries" });
  }
}

async function updateCustomer(req, res) {
  const { id } = req.params;
  const store_id = req.auth.store_id;
  const { phone, name } = req.body;

  const updates = [];
  const values = [];
  let idx = 1;

  if (phone !== undefined) {
    updates.push(`phone = $${idx++}`);
    values.push(phone);
  }
  if (name !== undefined) {
    updates.push(`name = $${idx++}`);
    values.push(name);
  }

  if (updates.length === 0) {
    return res.status(400).json({ error: "No fields to update" });
  }

  values.push(id, store_id);

  try {
    const result = await pool.query(
      `UPDATE customers SET ${updates.join(", ")} WHERE id = $${idx} AND store_id = $${idx + 1} RETURNING *`,
      values
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Customer not found" });
    }
    res.json(result.rows[0]);
  } catch (err) {
    if (err.code === "23505") {
      return res
        .status(409)
        .json({ error: "phone already in use for this store" });
    }
    console.error(err);
    res.status(500).json({ error: "Failed to update customer" });
  }
}

async function deleteCustomer(req, res) {
  const { id } = req.params;
  const store_id = req.auth.store_id;
  try {
    const result = await pool.query(
      "DELETE FROM customers WHERE id = $1 AND store_id = $2 RETURNING id",
      [id, store_id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Customer not found" });
    }
    res.status(204).send();
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to delete customer" });
  }
}

module.exports = {
  createCustomer,
  getCustomers,
  getCustomerById,
  getLoyaltyEntries,
  updateCustomer,
  deleteCustomer,
};
