const express = require("express");
const productController = require("../controllers/productController");
const productImageController = require("../controllers/productImageController");

const router = express.Router();

// Upload one image; the returned url goes in the product save's images array
router.post(
  "/images",
  productImageController.parseImage,
  productImageController.uploadProductImage
);

// Create or update a product together with its variants and images
router.post("/", productController.saveProduct);
router.put("/:id", (req, res) =>
  productController.saveProduct(
    Object.assign(req, { body: { ...req.body, id: req.params.id } }),
    res
  )
);

router.get("/", productController.getProducts);
router.get("/search", productController.searchProductsByName);
router.get("/variants/by-barcode", productController.getVariantByBarcode);

router.get("/variants/:variantId/other-barcodes", productController.getOtherBarcodes);
router.post("/variants/:variantId/other-barcodes", productController.addOtherBarcode);
router.put("/other-barcodes/:id", productController.updateOtherBarcode);
router.delete("/other-barcodes/:id", productController.deleteOtherBarcode);

router.get("/:id", productController.getProductById);
router.delete("/:id", productController.deleteProduct);

module.exports = router;
