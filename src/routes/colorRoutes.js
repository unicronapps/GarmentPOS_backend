const express = require("express");
const colorController = require("../controllers/colorController");

const router = express.Router();

router.post("/", colorController.createColor);
router.get("/", colorController.getColors);
router.put("/:id", colorController.updateColor);

module.exports = router;
