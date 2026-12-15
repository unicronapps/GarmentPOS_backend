const express = require("express");
const returnController = require("../controllers/returnController");

const router = express.Router();

router.post("/", returnController.createReturn);
router.get("/", returnController.getReturns);
router.get("/:id", returnController.getReturnById);

module.exports = router;
