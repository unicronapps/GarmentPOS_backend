const express = require("express");
const cors = require("cors");

const adminRoutes = require("./routes/adminRoutes");
const adminAuthRoutes = require("./routes/adminAuthRoutes");
const authRoutes = require("./routes/authRoutes");
const dbRoutes = require("./routes/dbRoutes");
const productRoutes = require("./routes/productRoutes");
const productSearchRoutes = require("./routes/productSearchRoutes");
const brandRoutes = require("./routes/brandRoutes");
const categoryRoutes = require("./routes/categoryRoutes");
const colorRoutes = require("./routes/colorRoutes");
const sizeRoutes = require("./routes/sizeRoutes");
const customerRoutes = require("./routes/customerRoutes");
const stockMovementRoutes = require("./routes/stockMovementRoutes");
const saleRoutes = require("./routes/saleRoutes");
const returnRoutes = require("./routes/returnRoutes");
const { requireAdmin, requireStaff } = require("./middleware/auth");

const app = express();

app.use(cors());
app.use(express.json());

// Log every request and its body. Must stay after express.json() and before the routes.
app.use((req, res, next) => {
  console.log(`${req.method} ${req.originalUrl}`, JSON.stringify(req.body ?? {}));
  next();
});

app.get("/test", (req, res) => {
  res.json({ status: "ok" });
});

app.use("/db", dbRoutes);
app.use("/admin/login", adminAuthRoutes);
app.use("/admin", requireAdmin, adminRoutes);
app.use("/auth", authRoutes);
app.use("/products", requireStaff, productRoutes);
app.use("/product-search", requireStaff, productSearchRoutes);
app.use("/brands", requireStaff, brandRoutes);
app.use("/categories", requireStaff, categoryRoutes);
app.use("/colors", requireStaff, colorRoutes);
app.use("/sizes", requireStaff, sizeRoutes);
app.use("/customers", requireStaff, customerRoutes);
app.use("/stock-movements", requireStaff, stockMovementRoutes);
app.use("/sales", requireStaff, saleRoutes);
app.use("/returns", requireStaff, returnRoutes);

app.use((req, res) => {
  res.status(404).json({ error: "Not found" });
});

module.exports = app;
