const pool = require("../db/pool");

// Splits "a,b,c" (or an array, if the client sent one) into a clean string
// array; returns [] for missing/empty input.
function toIdList(value) {
  if (!value) return [];
  const raw = Array.isArray(value) ? value : String(value).split(",");
  return raw.map((v) => v.trim()).filter(Boolean);
}

// Search products by substring name match, optionally filtered by one or
// more category_ids and/or one or more brand_ids (both ANY-of, combinable).
// GET /product-search?name=shirt&category_id=a,b&brand_id=x,y
async function searchProducts(req, res) {
  const store_id = req.auth.store_id;
  const { name } = req.query;
  const categoryIds = toIdList(req.query.category_id);
  const brandIds = toIdList(req.query.brand_id);

  const conditions = ["store_id = $1"];
  const params = [store_id];

  if (name) {
    params.push(`%${name}%`);
    conditions.push(`name ILIKE $${params.length}`);
  }
  if (categoryIds.length > 0) {
    params.push(categoryIds);
    conditions.push(`category_id = ANY($${params.length}::uuid[])`);
  }
  if (brandIds.length > 0) {
    params.push(brandIds);
    conditions.push(`brand_id = ANY($${params.length}::uuid[])`);
  }

  try {
    const result = await pool.query(
      `SELECT * FROM products WHERE ${conditions.join(" AND ")} ORDER BY created_at DESC`,
      params
    );

    const products = await Promise.all(
      result.rows.map(async (product) => {
        const [variantsResult, imagesResult] = await Promise.all([
          pool.query(
            "SELECT * FROM variants WHERE product_id = $1 ORDER BY created_at",
            [product.id]
          ),
          pool.query("SELECT * FROM product_images WHERE product_id = $1", [
            product.id,
          ]),
        ]);
        return {
          ...product,
          variants: variantsResult.rows,
          images: imagesResult.rows,
        };
      })
    );

    res.json(products);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to search products" });
  }
}

module.exports = { searchProducts };
