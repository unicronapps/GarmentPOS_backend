const express = require("express");
const productSearchController = require("../controllers/productSearchController");

const router = express.Router();

router.get("/", productSearchController.searchProducts);

module.exports = router;
