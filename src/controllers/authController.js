const jwt = require("jsonwebtoken");
const pool = require("../db/pool");

const TOKEN_EXPIRY = "12h";

// Hardcoded until a real SMS/OTP provider is wired up.
const FIXED_OTP = "1234";

async function login(req, res) {
  const { phone, otp } = req.body;

  if (!phone || !otp) {
    return res.status(400).json({ error: "phone and otp are required" });
  }

  if (otp !== FIXED_OTP) {
    return res.status(401).json({ error: "Invalid phone or OTP" });
  }

  try {
    // phone is only unique per store (UNIQUE (store_id, phone)), so the same
    // phone number could belong to staff at different stores. If more than
    // one matches, pick the oldest for now - picking which store to log
    // into is a future improvement, not needed yet.
    const result = await pool.query(
      "SELECT * FROM staff WHERE phone = $1 ORDER BY created_at ASC",
      [phone]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({ error: "Invalid phone or OTP" });
    }
    const matched = result.rows[0];

    if (!matched.is_active) {
      return res.status(403).json({ error: "Staff account is inactive" });
    }

    const token = jwt.sign(
      {
        staff_id: matched.id,
        store_id: matched.store_id,
        role: matched.role,
      },
      process.env.JWT_SECRET,
      { expiresIn: TOKEN_EXPIRY }
    );

    res.json({
      token,
      staff: {
        id: matched.id,
        store_id: matched.store_id,
        name: matched.name,
        phone: matched.phone,
        role: matched.role,
      },
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to log in" });
  }
}

module.exports = {
  login,
};
