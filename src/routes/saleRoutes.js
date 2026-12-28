const express = require("express");
const saleController = require("../controllers/saleController");
const staffSalesController = require("../controllers/staffSalesController");
const { requireRole } = require("../middleware/auth");

const router = express.Router();
const managersOnly = requireRole("owner", "manager");

router.post("/", saleController.createSale);
router.get("/", saleController.getSales);
// These must stay above "/:id", which would otherwise match them
router.get("/summary", staffSalesController.getSalesSummary);
router.get("/by-staff", managersOnly, staffSalesController.getSalesByStaff);
router.get("/by-staff/:staff_id", managersOnly, staffSalesController.getSalesForStaff);
router.get("/:id", saleController.getSaleById);

module.exports = router;
