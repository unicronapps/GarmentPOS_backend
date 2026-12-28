const pool = require("../db/pool");
const { deleteImages } = require("../storage/r2");
const { resolveColor, resolveSize } = require("../utils/storeOptions");

async function getProducts(req, res) {
  const store_id = req.auth.store_id;
  try {
    const result = await pool.query(
      "SELECT * FROM products WHERE store_id = $1 ORDER BY created_at DESC",
      [store_id]
    );
    if (req.query.include !== "details") {
      return res.json(result.rows);
    }

    // Three queries in total, however many products there are
    const [variants, images] = await Promise.all([
      pool.query("SELECT * FROM variants WHERE store_id = $1 ORDER BY created_at", [store_id]),
      pool.query("SELECT * FROM product_images WHERE store_id = $1", [store_id]),
    ]);
    const byProduct = (rows) =>
      rows.reduce((map, row) => {
        (map[row.product_id] ||= []).push(row);
        return map;
      }, {});
    const variantsOf = byProduct(variants.rows);
    const imagesOf = byProduct(images.rows);

    res.json(
      result.rows.map((product) => ({
        ...product,
        variants: variantsOf[product.id] ?? [],
        images: imagesOf[product.id] ?? [],
      }))
    );
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch products" });
  }
}

// Finds where a barcode is already in use for this store, whether as a
// variant's own generated barcode or as another variant's other-barcode -
// so addOtherBarcode/updateOtherBarcode can report exactly which item holds it.
async function findBarcodeOwner(store_id, barcode) {
  const ownResult = await pool.query(
    `SELECT v.id AS variant_id, v.size, v.colour, p.name AS product_name
     FROM variants v
     JOIN products p ON p.id = v.product_id
     WHERE v.store_id = $1 AND v.barcode = $2`,
    [store_id, barcode]
  );
  if (ownResult.rows.length > 0) {
    return { ...ownResult.rows[0], as: "the variant's own barcode" };
  }

  const otherResult = await pool.query(
    `SELECT v.id AS variant_id, v.size, v.colour, p.name AS product_name
     FROM variant_other_barcodes ob
     JOIN variants v ON v.id = ob.variant_id
     JOIN products p ON p.id = v.product_id
     WHERE ob.store_id = $1 AND ob.barcode = $2`,
    [store_id, barcode]
  );
  if (otherResult.rows.length > 0) {
    return { ...otherResult.rows[0], as: "another other-barcode" };
  }

  return null;
}

// Looks up a single variant by barcode (scoped to a store, since barcode
// is only unique per-store) - the POS scan-to-add-item lookup.
async function getVariantByBarcode(req, res) {
  const store_id = req.auth.store_id;
  const { barcode } = req.query;

  if (!barcode) {
    return res.status(400).json({ error: "barcode is required" });
  }

  try {
    let result = await pool.query(
      `SELECT v.*, p.name AS product_name, p.category, p.brand, p.gst_rate
       FROM variants v
       JOIN products p ON p.id = v.product_id
       WHERE v.store_id = $1 AND v.barcode = $2`,
      [store_id, barcode]
    );

    if (result.rows.length === 0) {
      result = await pool.query(
        `SELECT v.*, p.name AS product_name, p.category, p.brand, p.gst_rate
         FROM variant_other_barcodes ob
         JOIN variants v ON v.id = ob.variant_id
         JOIN products p ON p.id = v.product_id
         WHERE ob.store_id = $1 AND ob.barcode = $2`,
        [store_id, barcode]
      );
    }

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "No variant found for this barcode" });
    }
    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch variant by barcode" });
  }
}

// Lists the extra (non-generated) barcodes attached to a variant, e.g.
// manufacturer-printed ones.
async function getOtherBarcodes(req, res) {
  const store_id = req.auth.store_id;
  const { variantId } = req.params;
  try {
    const result = await pool.query(
      "SELECT * FROM variant_other_barcodes WHERE store_id = $1 AND variant_id = $2 ORDER BY created_at",
      [store_id, variantId]
    );
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch other barcodes" });
  }
}

async function addOtherBarcode(req, res) {
  const store_id = req.auth.store_id;
  const { variantId } = req.params;
  const { barcode } = req.body;

  if (!barcode) {
    return res.status(400).json({ error: "barcode is required" });
  }

  try {
    const variantResult = await pool.query(
      "SELECT id FROM variants WHERE id = $1 AND store_id = $2",
      [variantId, store_id]
    );
    if (variantResult.rows.length === 0) {
      return res.status(404).json({ error: "Variant not found" });
    }

    const owner = await findBarcodeOwner(store_id, barcode);
    if (owner) {
      return res.status(409).json({
        error: `This barcode is already used by ${owner.product_name} (size ${owner.size}, colour ${owner.colour}) as ${owner.as}`,
        variant_id: owner.variant_id,
      });
    }

    const result = await pool.query(
      `INSERT INTO variant_other_barcodes (store_id, variant_id, barcode)
       VALUES ($1, $2, $3)
       RETURNING *`,
      [store_id, variantId, barcode]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    if (err.code === "23505") {
      return res.status(409).json({ error: "barcode already exists for this store" });
    }
    console.error(err);
    res.status(500).json({ error: "Failed to add other barcode" });
  }
}

async function updateOtherBarcode(req, res) {
  const store_id = req.auth.store_id;
  const { id } = req.params;
  const { barcode } = req.body;

  if (!barcode) {
    return res.status(400).json({ error: "barcode is required" });
  }

  try {
    const existingResult = await pool.query(
      "SELECT id, barcode FROM variant_other_barcodes WHERE id = $1 AND store_id = $2",
      [id, store_id]
    );
    if (existingResult.rows.length === 0) {
      return res.status(404).json({ error: "Other barcode not found" });
    }

    const owner =
      barcode === existingResult.rows[0].barcode
        ? null
        : await findBarcodeOwner(store_id, barcode);
    if (owner) {
      return res.status(409).json({
        error: `This barcode is already used by ${owner.product_name} (size ${owner.size}, colour ${owner.colour}) as ${owner.as}`,
        variant_id: owner.variant_id,
      });
    }

    const result = await pool.query(
      `UPDATE variant_other_barcodes
       SET barcode = $1
       WHERE id = $2 AND store_id = $3
       RETURNING *`,
      [barcode, id, store_id]
    );
    res.json(result.rows[0]);
  } catch (err) {
    if (err.code === "23505") {
      return res.status(409).json({ error: "barcode already exists for this store" });
    }
    console.error(err);
    res.status(500).json({ error: "Failed to update other barcode" });
  }
}

async function deleteOtherBarcode(req, res) {
  const store_id = req.auth.store_id;
  const { id } = req.params;
  try {
    const result = await pool.query(
      "DELETE FROM variant_other_barcodes WHERE id = $1 AND store_id = $2 RETURNING id",
      [id, store_id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Other barcode not found" });
    }
    res.status(204).send();
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to delete other barcode" });
  }
}

// Searches products by partial name match (case-insensitive), optionally
// scoped to a store, and returns each product with its variants and images.
async function searchProductsByName(req, res) {
  const store_id = req.auth.store_id;
  const { name } = req.query;

  if (!name) {
    return res.status(400).json({ error: "name is required" });
  }

  try {
    const result = await pool.query(
      "SELECT * FROM products WHERE store_id = $1 AND name ILIKE $2 ORDER BY created_at DESC",
      [store_id, `%${name}%`]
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

async function getProductById(req, res) {
  const { id } = req.params;
  const store_id = req.auth.store_id;
  try {
    const productResult = await pool.query(
      "SELECT * FROM products WHERE id = $1 AND store_id = $2",
      [id, store_id]
    );
    if (productResult.rows.length === 0) {
      return res.status(404).json({ error: "Product not found" });
    }

    const [variantsResult, imagesResult] = await Promise.all([
      pool.query(
        "SELECT * FROM variants WHERE product_id = $1 ORDER BY created_at",
        [id]
      ),
      pool.query("SELECT * FROM product_images WHERE product_id = $1", [id]),
    ]);

    res.json({
      ...productResult.rows[0],
      variants: variantsResult.rows,
      images: imagesResult.rows,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch product" });
  }
}

// Deletes stored files for images dropped from a product, skipping any still
// used by another product. Runs after the save has committed, so a failure is
// only logged.
async function cleanUpImages(store_id, urls) {
  if (urls.length === 0) return;
  try {
    const result = await pool.query(
      "SELECT url FROM product_images WHERE store_id = $1 AND url = ANY($2::text[])",
      [store_id, urls]
    );
    const inUse = new Set(result.rows.map((row) => row.url));
    await deleteImages(
      store_id,
      urls.filter((url) => !inUse.has(url))
    );
  } catch (err) {
    console.error("Failed to delete unused product images", err);
  }
}

// Creates or updates a product together with its variants and images in one
// transaction, matching the single save-page UI (create when body has no id,
// edit when it does). Variants/images omitted from the payload are removed;
// ones with an id are updated, ones without are inserted.
async function saveProduct(req, res) {
  const store_id = req.auth.store_id;
  const staff_id = req.auth.staff_id;
  const {
    id,
    name,
    category,
    brand,
    category_id,
    brand_id,
    hsn_code,
    gst_rate,
    is_active,
    variants = [],
    images = [],
  } = req.body;

  if (!name) {
    return res.status(400).json({ error: "name is required" });
  }

  for (const v of variants) {
    if (!v.size || !v.colour || !v.barcode || v.selling_price === undefined) {
      return res.status(400).json({
        error:
          "each variant requires size, colour, barcode and selling_price",
      });
    }
    if (v.opening_qty !== undefined && v.opening_qty <= 0) {
      return res
        .status(400)
        .json({ error: "opening_qty must be a positive number" });
    }
  }

  for (const img of images) {
    if (!img.url) {
      return res.status(400).json({ error: "each image requires a url" });
    }
  }

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    let product;
    if (id) {
      const result = await client.query(
        `UPDATE products
         SET name = $1, category = $2, brand = $3, category_id = $4, brand_id = $5,
             hsn_code = $6, gst_rate = $7, is_active = $8
         WHERE id = $9 AND store_id = $10
         RETURNING *`,
        [
          name,
          category ?? null,
          brand ?? null,
          category_id ?? null,
          brand_id ?? null,
          hsn_code ?? null,
          gst_rate ?? 0,
          is_active ?? true,
          id,
          store_id,
        ]
      );
      if (result.rows.length === 0) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "Product not found" });
      }
      product = result.rows[0];
    } else {
      const result = await client.query(
        `INSERT INTO products (store_id, name, category, brand, category_id, brand_id, hsn_code, gst_rate, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING *`,
        [
          store_id,
          name,
          category ?? null,
          brand ?? null,
          category_id ?? null,
          brand_id ?? null,
          hsn_code ?? null,
          gst_rate ?? 0,
          is_active ?? true,
        ]
      );
      product = result.rows[0];
    }

    const keptVariantIds = [];
    const savedVariants = [];
    for (const v of variants) {
      const colour = await resolveColor(client, store_id, v.color_id, v.colour);
      const size = await resolveSize(client, store_id, v.size_id, v.size);

      if (v.id) {
        const result = await client.query(
          `UPDATE variants
           SET size = $1, colour = $2, barcode = $3, cost_price = $4,
               selling_price = $5, mrp = $6, low_stock_level = $7, is_active = $8,
               size_id = COALESCE($11::uuid, CASE WHEN lower(size) = lower($1) THEN size_id END),
               color_id = COALESCE($12::uuid, CASE WHEN lower(colour) = lower($2) THEN color_id END)
           WHERE id = $9 AND product_id = $10
           RETURNING *`,
          [
            size.name,
            colour.name,
            v.barcode,
            v.cost_price ?? 0,
            v.selling_price,
            v.mrp ?? 0,
            v.low_stock_level ?? 2,
            v.is_active ?? true,
            v.id,
            product.id,
            size.id,
            colour.id,
          ]
        );
        if (result.rows.length === 0) {
          throw Object.assign(
            new Error(`Variant ${v.id} not found for this product`),
            { statusCode: 404 }
          );
        }
        let updatedVariant = result.rows[0];

        if (
          v.stock_qty !== undefined &&
          v.stock_qty !== updatedVariant.stock_qty
        ) {
          if (!staff_id) {
            throw Object.assign(
              new Error("staff_id is required when stock_qty changes"),
              { statusCode: 400 }
            );
          }
          const delta = v.stock_qty - updatedVariant.stock_qty;
          await client.query(
            `INSERT INTO stock_movements (store_id, variant_id, qty, reason, staff_id)
             VALUES ($1, $2, $3, 'correction', $4)`,
            [store_id, updatedVariant.id, delta, staff_id]
          );
          const requanted = await client.query(
            `UPDATE variants SET stock_qty = $1 WHERE id = $2 RETURNING *`,
            [v.stock_qty, updatedVariant.id]
          );
          updatedVariant = requanted.rows[0];
        }

        savedVariants.push(updatedVariant);
        keptVariantIds.push(v.id);
      } else {
        const result = await client.query(
          `INSERT INTO variants
            (store_id, product_id, size, colour, barcode, cost_price, selling_price, mrp, low_stock_level, is_active, size_id, color_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
           RETURNING *`,
          [
            store_id,
            product.id,
            size.name,
            colour.name,
            v.barcode,
            v.cost_price ?? 0,
            v.selling_price,
            v.mrp ?? 0,
            v.low_stock_level ?? 2,
            v.is_active ?? true,
            size.id,
            colour.id,
          ]
        );
        let newVariant = result.rows[0];

        if (v.opening_qty) {
          if (!staff_id) {
            throw Object.assign(
              new Error("staff_id is required when opening_qty is set"),
              { statusCode: 400 }
            );
          }
          await client.query(
            `INSERT INTO stock_movements (store_id, variant_id, qty, reason, staff_id)
             VALUES ($1, $2, $3, 'correction', $4)`,
            [store_id, newVariant.id, v.opening_qty, staff_id]
          );
          const updated = await client.query(
            `UPDATE variants SET stock_qty = stock_qty + $1 WHERE id = $2 RETURNING *`,
            [v.opening_qty, newVariant.id]
          );
          newVariant = updated.rows[0];
        }

        savedVariants.push(newVariant);
        keptVariantIds.push(newVariant.id);
      }
    }

    const droppedVariants =
      keptVariantIds.length > 0
        ? await client.query(
            "SELECT id FROM variants WHERE product_id = $1 AND id != ALL($2::uuid[])",
            [product.id, keptVariantIds]
          )
        : await client.query("SELECT id FROM variants WHERE product_id = $1", [
            product.id,
          ]);

    for (const { id: droppedId } of droppedVariants.rows) {
      const hasMovements = await client.query(
        "SELECT 1 FROM stock_movements WHERE variant_id = $1 LIMIT 1",
        [droppedId]
      );
      if (hasMovements.rows.length > 0) {
        // has stock history: deactivate instead of deleting, to keep the ledger intact
        await client.query(
          "UPDATE variants SET is_active = false WHERE id = $1",
          [droppedId]
        );
      } else {
        await client.query("DELETE FROM variants WHERE id = $1", [droppedId]);
      }
    }

    const previousImages = await client.query(
      "SELECT url FROM product_images WHERE product_id = $1",
      [product.id]
    );

    const keptImageIds = [];
    const savedImages = [];
    for (const img of images) {
      if (img.id) {
        const result = await client.query(
          `UPDATE product_images
           SET colour = $1, url = $2
           WHERE id = $3 AND product_id = $4
           RETURNING *`,
          [img.colour ?? null, img.url, img.id, product.id]
        );
        if (result.rows.length === 0) {
          throw Object.assign(
            new Error(`Image ${img.id} not found for this product`),
            { statusCode: 404 }
          );
        }
        savedImages.push(result.rows[0]);
        keptImageIds.push(img.id);
      } else {
        const result = await client.query(
          `INSERT INTO product_images (store_id, product_id, colour, url)
           VALUES ($1, $2, $3, $4)
           RETURNING *`,
          [store_id, product.id, img.colour ?? null, img.url]
        );
        savedImages.push(result.rows[0]);
        keptImageIds.push(result.rows[0].id);
      }
    }

    if (keptImageIds.length > 0) {
      await client.query(
        "DELETE FROM product_images WHERE product_id = $1 AND id != ALL($2::uuid[])",
        [product.id, keptImageIds]
      );
    } else {
      await client.query("DELETE FROM product_images WHERE product_id = $1", [
        product.id,
      ]);
    }

    await client.query("COMMIT");

    res.status(id ? 200 : 201).json({
      ...product,
      variants: savedVariants,
      images: savedImages,
    });

    const savedUrls = new Set(savedImages.map((img) => img.url));
    cleanUpImages(
      store_id,
      previousImages.rows
        .map((row) => row.url)
        .filter((url) => !savedUrls.has(url))
    );
  } catch (err) {
    await client.query("ROLLBACK");

    if (err.statusCode) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    if (err.code === "23505") {
      return res.status(409).json({
        error:
          "duplicate barcode, or size/colour already exists for this product",
      });
    }
    if (err.code === "23503") {
      return res
        .status(400)
        .json({ error: "store_id or staff_id does not exist" });
    }
    console.error(err);
    res.status(500).json({ error: "Failed to save product" });
  } finally {
    client.release();
  }
}

async function deleteProduct(req, res) {
  const { id } = req.params;
  const store_id = req.auth.store_id;
  try {
    const result = await pool.query(
      "DELETE FROM products WHERE id = $1 AND store_id = $2 RETURNING id",
      [id, store_id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Product not found" });
    }
    res.status(204).send();
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to delete product" });
  }
}

module.exports = {
  saveProduct,
  getProducts,
  searchProductsByName,
  getProductById,
  getVariantByBarcode,
  deleteProduct,
  getOtherBarcodes,
  addOtherBarcode,
  updateOtherBarcode,
  deleteOtherBarcode,
};
