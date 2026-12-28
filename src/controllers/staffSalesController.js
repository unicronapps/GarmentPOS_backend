const pool = require("../db/pool");

// from/to are calendar days in the store's time zone, both inclusive.
const TIME_ZONE = "Asia/Kolkata";

// One row per bill in the date range. $1 store_id, $2 from, $3 to.
// A return counts against the bill it came from, whenever it was made.
const SALES_IN_RANGE = `
  SELECT s.id, s.staff_id, s.customer_id, s.bill_no, s.created_at,
         s.subtotal, s.discount, s.tax, s.total,
         (SELECT COALESCE(SUM(si.qty), 0) FROM sale_items si
           WHERE si.sale_id = s.id)::int AS items_count,
         (SELECT COALESCE(SUM(ri.refund_amount), 0)
            FROM returns r
            JOIN return_items ri ON ri.return_id = r.id
           WHERE r.sale_id = s.id) AS refunded
  FROM sales s
  WHERE s.store_id = $1
    AND ($2::date IS NULL
         OR s.created_at >= $2::date::timestamp AT TIME ZONE '${TIME_ZONE}')
    AND ($3::date IS NULL
         OR s.created_at < ($3::date + 1)::timestamp AT TIME ZONE '${TIME_ZONE}')`;

// Totals per staff member. With $4 null, lists active staff (even with no
// sales) and inactive staff who sold something in the range.
const STAFF_TOTALS = `
  WITH range_sales AS (${SALES_IN_RANGE})
  SELECT st.id AS staff_id, st.name, st.role, st.is_active,
         COUNT(rs.id)::int AS bill_count,
         COALESCE(SUM(rs.items_count), 0)::int AS items_sold,
         COALESCE(SUM(rs.total), 0) AS total_sales,
         COALESCE(SUM(rs.refunded), 0) AS refunded,
         COALESCE(SUM(rs.total - rs.refunded), 0) AS net_sales
  FROM staff st
  LEFT JOIN range_sales rs ON rs.staff_id = st.id
  WHERE st.store_id = $1 AND ($4::uuid IS NULL OR st.id = $4::uuid)
  GROUP BY st.id
  HAVING $4::uuid IS NOT NULL OR st.is_active OR COUNT(rs.id) > 0
  ORDER BY net_sales DESC, st.name`;

function isDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

// Reads ?from=&to= (both optional). Sends a 400 and returns null if invalid.
function readRange(req, res) {
  const from = req.query.from || null;
  const to = req.query.to || null;

  if ((from && !isDate(from)) || (to && !isDate(to))) {
    res.status(400).json({ error: "from and to must be dates as YYYY-MM-DD" });
    return null;
  }
  if (from && to && from > to) {
    res.status(400).json({ error: "from cannot be after to" });
    return null;
  }
  return { from, to };
}

async function getSalesByStaff(req, res) {
  const store_id = req.auth.store_id;
  const range = readRange(req, res);
  if (!range) return;

  try {
    const result = await pool.query(STAFF_TOTALS, [
      store_id,
      range.from,
      range.to,
      null,
    ]);
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch sales by staff" });
  }
}

async function getSalesForStaff(req, res) {
  const store_id = req.auth.store_id;
  const { staff_id } = req.params;
  const range = readRange(req, res);
  if (!range) return;

  const params = [store_id, range.from, range.to, staff_id];

  try {
    const totals = await pool.query(STAFF_TOTALS, params);
    if (totals.rows.length === 0) {
      return res.status(404).json({ error: "Staff not found" });
    }

    const sales = await pool.query(
      `WITH range_sales AS (${SALES_IN_RANGE})
       SELECT rs.*, c.name AS customer_name, c.phone AS customer_phone
       FROM range_sales rs
       LEFT JOIN customers c ON c.id = rs.customer_id
       WHERE rs.staff_id = $4
       ORDER BY rs.created_at DESC`,
      params
    );
    res.json({ ...totals.rows[0], sales: sales.rows });
  } catch (err) {
    // 22P02: staff_id is not a uuid
    if (err.code === "22P02") {
      return res.status(404).json({ error: "Staff not found" });
    }
    console.error(err);
    res.status(500).json({ error: "Failed to fetch sales for staff" });
  }
}

// Day-by-day totals. Sellers always get their own sales, whatever they send.
async function getSalesSummary(req, res) {
  const { store_id, staff_id, role } = req.auth;
  const range = readRange(req, res);
  if (!range) return;
  if (!range.from || !range.to) {
    return res.status(400).json({ error: "from and to are required" });
  }
  if ((new Date(range.to) - new Date(range.from)) / 86400000 > 92) {
    return res.status(400).json({ error: "the range can be at most 93 days" });
  }

  const isManager = ["owner", "manager"].includes(role);
  const onlyStaff = isManager ? req.query.staff_id || null : staff_id;

  try {
    const result = await pool.query(
      `WITH range_sales AS (${SALES_IN_RANGE}),
       days AS (
         SELECT generate_series($2::date, $3::date, interval '1 day')::date AS day
       )
       SELECT to_char(d.day, 'YYYY-MM-DD') AS date,
              COUNT(rs.id)::int AS bill_count,
              COALESCE(SUM(rs.items_count), 0)::int AS items_sold,
              COALESCE(SUM(rs.total), 0) AS total_sales,
              COALESCE(SUM(rs.refunded), 0) AS refunded
       FROM days d
       LEFT JOIN range_sales rs
         ON (rs.created_at AT TIME ZONE '${TIME_ZONE}')::date = d.day
        AND ($4::uuid IS NULL OR rs.staff_id = $4::uuid)
       GROUP BY d.day
       ORDER BY d.day`,
      [store_id, range.from, range.to, onlyStaff]
    );
    res.json({ days: result.rows });
  } catch (err) {
    // 22P02: staff_id is not a uuid
    if (err.code === "22P02") {
      return res.status(400).json({ error: "staff_id is not valid" });
    }
    console.error(err);
    res.status(500).json({ error: "Failed to fetch the sales summary" });
  }
}

module.exports = {
  getSalesByStaff,
  getSalesForStaff,
  getSalesSummary,
};
