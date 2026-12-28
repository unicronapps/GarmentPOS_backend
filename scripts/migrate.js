// Runs one SQL file in a single transaction against the database configured
// in .env/.env.dev:  node scripts/migrate.js migrations/<file>.sql
const fs = require("fs");
const pool = require("../src/db/pool");

async function main() {
  const file = process.argv[2];
  if (!file) {
    throw new Error("usage: node scripts/migrate.js <file.sql>");
  }
  const sql = fs.readFileSync(file, "utf8");

  const client = await pool.connect();
  try {
    console.log(
      `Running ${file} on ${process.env.PGHOST}/${process.env.PGDATABASE}`
    );
    await client.query("BEGIN");
    await client.query(sql);
    await client.query("COMMIT");
    console.log("Done");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

main()
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
