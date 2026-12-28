const express = require("express");
const storeController = require("../controllers/storeController");
const staffController = require("../controllers/staffController");

const router = express.Router();

// Stores
router.post("/stores", storeController.createStore);
router.get("/stores", storeController.getStores);
router.get("/stores/:id", storeController.getStoreById);
router.put("/stores/:id", storeController.updateStore);
router.delete("/stores/:id", storeController.deleteStore);
// Adds colours and sizes to a store (by business type and/or custom entries)
router.post("/stores/:id/options", storeController.addStoreOptions);

// Staff
router.post("/createUser", staffController.createStaff);
router.post("/staff", staffController.createStaff);
router.get("/staff", staffController.getStaff);
router.get("/staff/:id", staffController.getStaffById);
router.put("/staff/:id", staffController.updateStaff);
router.put("/staff/:id/deactivate", staffController.deactivateStaff);
router.delete("/staff/:id", staffController.deleteStaff);

module.exports = router;
