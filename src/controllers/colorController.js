const pool = require("../db/pool");

async function getColors(req, res) {
  const store_id = req.auth.store_id;
  const includeInactive = req.query.include_inactive === "true";

  try {
    const result = await pool.query(
      `SELECT * FROM store_colors
       WHERE store_id = $1 AND (is_active OR $2)
       ORDER BY sort_order, name`,
      [store_id, includeInactive]
    );
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch colours" });
  }
}

// Adds a colour to the store's list. Adding one that was hidden brings it back.
async function createColor(req, res) {
  const store_id = req.auth.store_id;
  const { hex, family, sort_order } = req.body;
  const name = String(req.body.name ?? "").trim();

  if (!name) {
    return res.status(400).json({ error: "name is required" });
  }

  try {
    const existing = await pool.query(
      "SELECT id, is_active FROM store_colors WHERE store_id = $1 AND lower(name) = lower($2)",
      [store_id, name]
    );

    if (existing.rows.length > 0) {
      const { id, is_active } = existing.rows[0];
      if (is_active) {
        return res.status(409).json({ error: "colour already exists", id });
      }
      const restored = await pool.query(
        `UPDATE store_colors
         SET is_active = true, hex = COALESCE($1, hex), family = COALESCE($2, family),
             sort_order = COALESCE($3, sort_order)
         WHERE id = $4 AND store_id = $5
         RETURNING *`,
        [hex ?? null, family ?? null, sort_order ?? null, id, store_id]
      );
      return res.json(restored.rows[0]);
    }

    const result = await pool.query(
      `INSERT INTO store_colors (store_id, name, hex, family, sort_order)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [store_id, name, hex ?? null, family ?? null, sort_order ?? 100]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    if (err.code === "23505") {
      return res.status(409).json({ error: "colour already exists" });
    }
    console.error(err);
    res.status(500).json({ error: "Failed to create colour" });
  }
}

// Edits, hides (is_active: false) or renames a colour. A rename also updates the
// name on linked variants and their product images; past sales keep the old one.
async function updateColor(req, res) {
  const { id } = req.params;
  const store_id = req.auth.store_id;
  const fields = ["name", "hex", "family", "sort_order", "is_active"];

  if (req.body.name !== undefined && !String(req.body.name).trim()) {
    return res.status(400).json({ error: "name cannot be empty" });
  }

  const updates = [];
  const values = [];
  for (const field of fields) {
    if (req.body[field] !== undefined) {
      values.push(
        field === "name" ? String(req.body.name).trim() : req.body[field]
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

    const existing = await client.query(
      "SELECT name FROM store_colors WHERE id = $1 AND store_id = $2 FOR UPDATE",
      [id, store_id]
    );
    if (existing.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Colour not found" });
    }
    const oldName = existing.rows[0].name;

    values.push(id, store_id);
    const result = await client.query(
      `UPDATE store_colors SET ${updates.join(", ")}
       WHERE id = $${values.length - 1} AND store_id = $${values.length}
       RETURNING *`,
      values
    );
    const color = result.rows[0];

    if (color.name !== oldName) {
      await client.query(
        `UPDATE product_images SET colour = $1
         WHERE store_id = $2 AND lower(colour) = lower($3)
           AND product_id IN (
             SELECT product_id FROM variants WHERE store_id = $2 AND color_id = $4)`,
        [color.name, store_id, oldName, id]
      );
      await client.query(
        "UPDATE variants SET colour = $1 WHERE store_id = $2 AND color_id = $3",
        [color.name, store_id, id]
      );
    }

    await client.query("COMMIT");
    res.json(color);
  } catch (err) {
    await client.query("ROLLBACK");
    if (err.code === "23505") {
      return res.status(409).json({
        error:
          "that name is already in the list, or a product already has that size/colour",
      });
    }
    console.error(err);
    res.status(500).json({ error: "Failed to update colour" });
  } finally {
    client.release();
  }
}

module.exports = { getColors, createColor, updateColor };
