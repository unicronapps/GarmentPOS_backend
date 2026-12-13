const express = require("express");
const pool = require("../db/pool");

const router = express.Router();

router.get("/tables", async (req, res) => {
  const schema = req.query.schema || "public";
  try {
    const result = await pool.query(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = $1 ORDER BY table_name`,
      [schema]
    );
    res.json(result.rows.map((r) => r.table_name));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to list tables" });
  }
});

module.exports = router;
