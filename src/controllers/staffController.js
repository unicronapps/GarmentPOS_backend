const pool = require("../db/pool");

const ROLES = ["owner", "manager", "seller"];

async function createStaff(req, res) {
  const { store_id, name, phone, role, is_active } = req.body;

  if (!store_id || !name || !phone || !role) {
    return res
      .status(400)
      .json({ error: "store_id, name, phone and role are required" });
  }

  if (!ROLES.includes(role)) {
    return res
      .status(400)
      .json({ error: `role must be one of: ${ROLES.join(", ")}` });
  }

  try {
    const conflict = await pool.query(
      `SELECT id, store_id FROM staff
       WHERE phone = $1 AND is_active = true AND store_id != $2`,
      [phone, store_id]
    );
    if (conflict.rows.length > 0) {
      return res.status(409).json({
        error:
          "This phone number is already active for staff at another store. Deactivate that staff member first.",
      });
    }

    const result = await pool.query(
      `INSERT INTO staff (store_id, name, phone, role, is_active)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, store_id, name, phone, role, is_active, created_at`,
      [store_id, name, phone, role, is_active ?? true]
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
    res.status(500).json({ error: "Failed to create staff" });
  }
}

async function getStaff(req, res) {
  const { store_id } = req.query;
  try {
    const result = store_id
      ? await pool.query(
          `SELECT id, store_id, name, phone, role, is_active, created_at
           FROM staff WHERE store_id = $1 ORDER BY created_at DESC`,
          [store_id]
        )
      : await pool.query(
          `SELECT id, store_id, name, phone, role, is_active, created_at
           FROM staff ORDER BY created_at DESC`
        );
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch staff" });
  }
}

async function getStaffById(req, res) {
  const { id } = req.params;
  try {
    const result = await pool.query(
      `SELECT id, store_id, name, phone, role, is_active, created_at
       FROM staff WHERE id = $1`,
      [id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Staff not found" });
    }
    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch staff" });
  }
}

async function updateStaff(req, res) {
  const { id } = req.params;
  const { name, phone, role, is_active } = req.body;

  if (role && !ROLES.includes(role)) {
    return res
      .status(400)
      .json({ error: `role must be one of: ${ROLES.join(", ")}` });
  }

  const updates = [];
  const values = [];
  let idx = 1;

  if (name !== undefined) {
    updates.push(`name = $${idx++}`);
    values.push(name);
  }
  if (phone !== undefined) {
    updates.push(`phone = $${idx++}`);
    values.push(phone);
  }
  if (role !== undefined) {
    updates.push(`role = $${idx++}`);
    values.push(role);
  }
  if (is_active !== undefined) {
    updates.push(`is_active = $${idx++}`);
    values.push(is_active);
  }
  if (updates.length === 0) {
    return res.status(400).json({ error: "No fields to update" });
  }

  values.push(id);

  try {
    const result = await pool.query(
      `UPDATE staff SET ${updates.join(", ")} WHERE id = $${idx}
       RETURNING id, store_id, name, phone, role, is_active, created_at`,
      values
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Staff not found" });
    }
    res.json(result.rows[0]);
  } catch (err) {
    if (err.code === "23505") {
      return res
        .status(409)
        .json({ error: "phone already in use for this store" });
    }
    console.error(err);
    res.status(500).json({ error: "Failed to update staff" });
  }
}

// Sanctioned way to free up a phone number for reuse at another store -
// see the cross-store active-phone check in createStaff.
async function deactivateStaff(req, res) {
  const { id } = req.params;
  try {
    const result = await pool.query(
      `UPDATE staff SET is_active = false WHERE id = $1
       RETURNING id, store_id, name, phone, role, is_active, created_at`,
      [id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Staff not found" });
    }
    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to deactivate staff" });
  }
}

async function deleteStaff(req, res) {
  const { id } = req.params;
  try {
    const result = await pool.query(
      "DELETE FROM staff WHERE id = $1 RETURNING id",
      [id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Staff not found" });
    }
    res.status(204).send();
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to delete staff" });
  }
}

module.exports = {
  createStaff,
  getStaff,
  getStaffById,
  updateStaff,
  deactivateStaff,
  deleteStaff,
};
