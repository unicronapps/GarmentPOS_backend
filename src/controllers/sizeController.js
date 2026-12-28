const pool = require("../db/pool");
const { findSizeGroup } = require("../utils/storeOptions");

async function getSizes(req, res) {
  const store_id = req.auth.store_id;
  const includeInactive = req.query.include_inactive === "true";

  try {
    const result = await pool.query(
      `SELECT * FROM store_sizes
       WHERE store_id = $1 AND (is_active OR $2)
       ORDER BY size_group, sort_order, label`,
      [store_id, includeInactive]
    );
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch sizes" });
  }
}

// Adds a size to the store's list. Adding one that was hidden brings it back.
async function createSize(req, res) {
  const store_id = req.auth.store_id;
  const { sort_order } = req.body;
  const label = String(req.body.label ?? "").trim();
  const requestedGroup = String(req.body.size_group ?? "").trim();

  if (!requestedGroup || !label) {
    return res.status(400).json({ error: "size_group and label are required" });
  }

  try {
    const size_group = await findSizeGroup(pool, store_id, requestedGroup);
    const existing = await pool.query(
      `SELECT id, is_active FROM store_sizes
       WHERE store_id = $1 AND size_group = $2 AND lower(label) = lower($3)`,
      [store_id, size_group, label]
    );

    if (existing.rows.length > 0) {
      const { id, is_active } = existing.rows[0];
      if (is_active) {
        return res.status(409).json({ error: "size already exists", id });
      }
      const restored = await pool.query(
        `UPDATE store_sizes
         SET is_active = true, sort_order = COALESCE($1, sort_order)
         WHERE id = $2 AND store_id = $3
         RETURNING *`,
        [sort_order ?? null, id, store_id]
      );
      return res.json(restored.rows[0]);
    }

    const result = await pool.query(
      `INSERT INTO store_sizes (store_id, size_group, label, sort_order)
       VALUES ($1, $2, $3, $4)
       RETURNING *`,
      [store_id, size_group, label, sort_order ?? 100]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    if (err.code === "23505") {
      return res.status(409).json({ error: "size already exists" });
    }
    console.error(err);
    res.status(500).json({ error: "Failed to create size" });
  }
}

// Edits, hides (is_active: false) or renames a size. A rename also updates the
// label on linked variants; past sales keep the old one.
async function updateSize(req, res) {
  const { id } = req.params;
  const store_id = req.auth.store_id;
  const fields = ["label", "sort_order", "is_active"];

  if (req.body.label !== undefined && !String(req.body.label).trim()) {
    return res.status(400).json({ error: "label cannot be empty" });
  }

  const updates = [];
  const values = [];
  for (const field of fields) {
    if (req.body[field] !== undefined) {
      values.push(
        field === "label" ? String(req.body.label).trim() : req.body[field]
      );
      updates.push(`${field} = $${values.length}`);
    }
  }
  if (updates.length === 0) {
    return res.status(400).json({ error: "No fields to update" });
  }

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    values.push(id, store_id);
    const result = await client.query(
      `UPDATE store_sizes SET ${updates.join(", ")}
       WHERE id = $${values.length - 1} AND store_id = $${values.length}
       RETURNING *`,
      values
    );
    if (result.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Size not found" });
    }
    const size = result.rows[0];

    if (req.body.label !== undefined) {
      await client.query(
        "UPDATE variants SET size = $1 WHERE store_id = $2 AND size_id = $3",
        [size.label, store_id, id]
      );
    }

    await client.query("COMMIT");
    res.json(size);
  } catch (err) {
    await client.query("ROLLBACK");
    if (err.code === "23505") {
      return res.status(409).json({
        error:
          "that size is already in the group, or a product already has that size/colour",
      });
    }
    console.error(err);
    res.status(500).json({ error: "Failed to update size" });
  } finally {
    client.release();
  }
}

module.exports = { getSizes, createSize, updateSize };
