const express = require("express");
const stockMovementController = require("../controllers/stockMovementController");

const router = express.Router();

router.get("/", stockMovementController.getStockMovements);

module.exports = router;
