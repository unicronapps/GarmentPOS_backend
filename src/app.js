const express = require("express");
const cors = require("cors");

const adminRoutes = require("./routes/adminRoutes");
const dbRoutes = require("./routes/dbRoutes");
const productRoutes = require("./routes/productRoutes");
const customerRoutes = require("./routes/customerRoutes");
const stockMovementRoutes = require("./routes/stockMovementRoutes");
const saleRoutes = require("./routes/saleRoutes");
const returnRoutes = require("./routes/returnRoutes");

const app = express();

app.use(cors());
app.use(express.json());

app.get("/test", (req, res) => {
  res.json({ status: "ok" });
});

app.use("/db", dbRoutes);
app.use("/admin", adminRoutes);
app.use("/products", productRoutes);
app.use("/customers", customerRoutes);
app.use("/stock-movements", stockMovementRoutes);
app.use("/sales", saleRoutes);
app.use("/returns", returnRoutes);

app.use((req, res) => {
  res.status(404).json({ error: "Not found" });
});

module.exports = app;
