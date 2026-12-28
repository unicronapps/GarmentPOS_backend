const express = require("express");
const sizeController = require("../controllers/sizeController");

const router = express.Router();

router.post("/", sizeController.createSize);
router.get("/", sizeController.getSizes);
router.put("/:id", sizeController.updateSize);

module.exports = router;
