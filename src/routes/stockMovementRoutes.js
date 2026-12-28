const express = require("express");
const stockMovementController = require("../controllers/stockMovementController");

const router = express.Router();

router.get("/", stockMovementController.getStockMovements);
router.post("/", stockMovementController.createStockMovement);

module.exports = router;
