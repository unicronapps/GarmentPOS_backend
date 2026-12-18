const pool = require("../db/pool");

async function createCategory(req, res) {
  const store_id = req.auth.store_id;
  const { name } = req.body;

  if (!name) {
    return res.status(400).json({ error: "name is required" });
  }

  try {
    const result = await pool.query(
      `INSERT INTO categories (store_id, name) VALUES ($1, $2) RETURNING *`,
      [store_id, name]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    if (err.code === "23505") {
      return res
        .status(409)
        .json({ error: "category name already exists for this store" });
    }
    if (err.code === "23503") {
      return res.status(400).json({ error: "store_id does not exist" });
    }
    console.error(err);
    res.status(500).json({ error: "Failed to create category" });
  }
}

async function getCategories(req, res) {
  const store_id = req.auth.store_id;

  try {
    const result = await pool.query(
      "SELECT * FROM categories WHERE store_id = $1 ORDER BY name",
      [store_id]
    );
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch categories" });
  }
}

async function updateCategory(req, res) {
  const { id } = req.params;
  const store_id = req.auth.store_id;
  const { name } = req.body;

  if (!name) {
    return res.status(400).json({ error: "name is required" });
  }

  try {
    const result = await pool.query(
      "UPDATE categories SET name = $1 WHERE id = $2 AND store_id = $3 RETURNING *",
      [name, id, store_id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Category not found" });
    }
    res.json(result.rows[0]);
  } catch (err) {
    if (err.code === "23505") {
      return res
        .status(409)
        .json({ error: "category name already exists for this store" });
    }
    console.error(err);
    res.status(500).json({ error: "Failed to update category" });
  }
}

async function deleteCategory(req, res) {
  const { id } = req.params;
  const store_id = req.auth.store_id;
  try {
    const result = await pool.query(
      "DELETE FROM categories WHERE id = $1 AND store_id = $2 RETURNING id",
      [id, store_id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Category not found" });
    }
    res.status(204).send();
  } catch (err) {
    if (err.code === "23503") {
      return res
        .status(409)
        .json({ error: "category is in use by one or more products" });
    }
    console.error(err);
    res.status(500).json({ error: "Failed to delete category" });
  }
}

module.exports = {
  createCategory,
  getCategories,
  updateCategory,
  deleteCategory,
};
