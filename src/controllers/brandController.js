const pool = require("../db/pool");

async function createBrand(req, res) {
  const store_id = req.auth.store_id;
  const { name } = req.body;

  if (!name) {
    return res.status(400).json({ error: "name is required" });
  }

  try {
    const result = await pool.query(
      `INSERT INTO brands (store_id, name) VALUES ($1, $2) RETURNING *`,
      [store_id, name]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    if (err.code === "23505") {
      return res
        .status(409)
        .json({ error: "brand name already exists for this store" });
    }
    if (err.code === "23503") {
      return res.status(400).json({ error: "store_id does not exist" });
    }
    console.error(err);
    res.status(500).json({ error: "Failed to create brand" });
  }
}

async function getBrands(req, res) {
  const store_id = req.auth.store_id;

  try {
    const result = await pool.query(
      "SELECT * FROM brands WHERE store_id = $1 ORDER BY name",
      [store_id]
    );
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch brands" });
  }
}

async function updateBrand(req, res) {
  const { id } = req.params;
  const store_id = req.auth.store_id;
  const { name } = req.body;

  if (!name) {
    return res.status(400).json({ error: "name is required" });
  }

  try {
    const result = await pool.query(
      "UPDATE brands SET name = $1 WHERE id = $2 AND store_id = $3 RETURNING *",
      [name, id, store_id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Brand not found" });
    }
    res.json(result.rows[0]);
  } catch (err) {
    if (err.code === "23505") {
      return res
        .status(409)
        .json({ error: "brand name already exists for this store" });
    }
    console.error(err);
    res.status(500).json({ error: "Failed to update brand" });
  }
}

async function deleteBrand(req, res) {
  const { id } = req.params;
  const store_id = req.auth.store_id;
  try {
    const result = await pool.query(
      "DELETE FROM brands WHERE id = $1 AND store_id = $2 RETURNING id",
      [id, store_id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Brand not found" });
    }
    res.status(204).send();
  } catch (err) {
    if (err.code === "23503") {
      return res
        .status(409)
        .json({ error: "brand is in use by one or more products" });
    }
    console.error(err);
    res.status(500).json({ error: "Failed to delete brand" });
  }
}

module.exports = {
  createBrand,
  getBrands,
  updateBrand,
  deleteBrand,
};
