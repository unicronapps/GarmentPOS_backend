const path = require("path");
const { Pool } = require("pg");

require("dotenv").config({
  path: path.join(__dirname, "..", "..", ".env", ".env.dev"),
});

const pool = new Pool({
  host: process.env.PGHOST,
  port: Number(process.env.PGPORT),
  database: process.env.PGDATABASE,
  user: process.env.PGUSER,
  password: process.env.PGPASSWORD,
  ssl: { rejectUnauthorized: false },
  // Use PG_POOL_MAX=1 on Lambda: each instance serves one request at a time.
  max: Number(process.env.PG_POOL_MAX) || 10,
  idleTimeoutMillis: 10000,
  connectionTimeoutMillis: 10000,
});

module.exports = pool;
