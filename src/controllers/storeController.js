const pool = require("../db/pool");
const {
  DEFAULT_BUSINESS_TYPES,
  applyStoreOptions,
} = require("../utils/storeOptions");

async function createStore(req, res) {
  const {
    name,
    subdomain,
    phone,
    address,
    gstin,
    upi_id,
    points_per_100,
    rupees_per_point,
    business_types = DEFAULT_BUSINESS_TYPES,
  } = req.body;

  if (!name || !phone) {
    return res.status(400).json({ error: "name and phone are required" });
  }

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const result = await client.query(
      `INSERT INTO stores
        (name, subdomain, phone, address, gstin, upi_id, points_per_100, rupees_per_point)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [
        name,
        subdomain ?? null,
        phone,
        address ?? null,
        gstin ?? null,
        upi_id ?? null,
        points_per_100 ?? 0,
        rupees_per_point ?? 0,
      ]
    );
    const { id } = result.rows[0];

    // The column defaults to garments; start empty so that the store ends up
    // with exactly the types asked for.
    await client.query("UPDATE stores SET business_types = '{}' WHERE id = $1", [
      id,
    ]);
    const store = await applyStoreOptions(client, id, { business_types });

    await client.query("COMMIT");
    res.status(201).json(store);
  } catch (err) {
    await client.query("ROLLBACK");
    if (err.statusCode) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    if (err.code === "23505") {
      return res.status(409).json({ error: "subdomain already in use" });
    }
    console.error(err);
    res.status(500).json({ error: "Failed to create store" });
  } finally {
    client.release();
  }
}

// Adds more colours and sizes to a store. Body: { business_types?, colors?,
// sizes? } - any mix, any number of times; an empty body means garments.
async function addStoreOptions(req, res) {
  const { id } = req.params;
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const store = await applyStoreOptions(client, id, req.body);
    if (!store) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Store not found" });
    }
    const colors = await client.query(
      "SELECT * FROM store_colors WHERE store_id = $1 ORDER BY sort_order, name",
      [id]
    );
    const sizes = await client.query(
      "SELECT * FROM store_sizes WHERE store_id = $1 ORDER BY size_group, sort_order, label",
      [id]
    );

    await client.query("COMMIT");
    res.json({ store, colors: colors.rows, sizes: sizes.rows });
  } catch (err) {
    await client.query("ROLLBACK");
    if (err.statusCode) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error(err);
    res.status(500).json({ error: "Failed to add store options" });
  } finally {
    client.release();
  }
}

async function getStores(req, res) {
  const { name } = req.query;
  try {
    const result = name
      ? await pool.query(
          "SELECT * FROM stores WHERE name ILIKE $1 ORDER BY created_at DESC",
          [`%${name}%`]
        )
      : await pool.query("SELECT * FROM stores ORDER BY created_at DESC");
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch stores" });
  }
}

async function getStoreById(req, res) {
  const { id } = req.params;
  try {
    const result = await pool.query("SELECT * FROM stores WHERE id = $1", [
      id,
    ]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Store not found" });
    }
    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch store" });
  }
}

async function updateStore(req, res) {
  const { id } = req.params;
  const fields = [
    "name",
    "subdomain",
    "phone",
    "address",
    "gstin",
    "upi_id",
    "points_per_100",
    "rupees_per_point",
  ];

  const updates = [];
  const values = [];
  let idx = 1;

  for (const field of fields) {
    if (req.body[field] !== undefined) {
      updates.push(`${field} = $${idx}`);
      values.push(req.body[field]);
      idx++;
    }
  }

  if (updates.length === 0) {
    return res.status(400).json({ error: "No fields to update" });
  }

  values.push(id);

  try {
    const result = await pool.query(
      `UPDATE stores SET ${updates.join(", ")} WHERE id = $${idx} RETURNING *`,
      values
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Store not found" });
    }
    res.json(result.rows[0]);
  } catch (err) {
    if (err.code === "23505") {
      return res.status(409).json({ error: "subdomain already in use" });
    }
    console.error(err);
    res.status(500).json({ error: "Failed to update store" });
  }
}

async function deleteStore(req, res) {
  const { id } = req.params;
  try {
    const result = await pool.query(
      "DELETE FROM stores WHERE id = $1 RETURNING id",
      [id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Store not found" });
    }
    res.status(204).send();
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to delete store" });
  }
}

module.exports = {
  createStore,
  getStores,
  getStoreById,
  updateStore,
  deleteStore,
  addStoreOptions,
};
