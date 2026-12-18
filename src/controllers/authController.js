const jwt = require("jsonwebtoken");
const pool = require("../db/pool");

const TOKEN_EXPIRY = "90d";

// Hardcoded until a real SMS/OTP provider is wired up.
const FIXED_OTP = "1234";

// phone is only unique per store (UNIQUE (store_id, phone)), so the same
// phone number could belong to staff at different stores. Returns every
// matching row so callers can detect and handle that ambiguity themselves.
async function findActiveStaffRowsByPhone(phone) {
  const result = await pool.query(
    "SELECT * FROM staff WHERE phone = $1 ORDER BY created_at ASC",
    [phone],
  );
  return result.rows;
}

async function sendOtp(req, res) {
  const { phone } = req.body;

  if (!phone) {
    return res.status(400).json({ error: "phone is required" });
  }

  try {
    const rows = await findActiveStaffRowsByPhone(phone);

    if (rows.length === 0) {
      return res
        .status(404)
        .json({ error: "No staff found with this phone number" });
    }
    if (!rows.some((r) => r.is_active)) {
      return res.status(403).json({ error: "Staff account is inactive" });
    }

    // No SMS provider yet - OTP is hardcoded (FIXED_OTP) until one is wired up.
    res.json({ message: "OTP sent" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to send OTP" });
  }
}

async function verifyOtp(req, res) {
  const { phone, otp } = req.body;

  if (!phone || !otp) {
    return res.status(400).json({ error: "phone and otp are required" });
  }

  if (otp !== FIXED_OTP) {
    return res.status(401).json({ error: "Invalid phone or OTP" });
  }

  try {
    const rows = await findActiveStaffRowsByPhone(phone);

    if (rows.length === 0) {
      return res.status(401).json({ error: "Invalid phone or OTP" });
    }

    const activeRows = rows.filter((r) => r.is_active);
    if (activeRows.length === 0) {
      return res.status(403).json({ error: "Staff account is inactive" });
    }
    if (activeRows.length > 1) {
      return res.status(409).json({
        error:
          "This phone number is registered to staff at more than one store. Contact the app admin to resolve this before logging in.",
      });
    }

    const staff = activeRows[0];

    const storeResult = await pool.query("SELECT * FROM stores WHERE id = $1", [
      staff.store_id,
    ]);
    const store = storeResult.rows[0];

    const token = jwt.sign(
      {
        staff_id: staff.id,
        store_id: staff.store_id,
        role: staff.role,
        store_name: store.name,
      },
      process.env.JWT_SECRET,
      { expiresIn: TOKEN_EXPIRY },
    );

    res.json({
      token,
      staff: {
        id: staff.id,
        store_id: staff.store_id,
        name: staff.name,
        phone: staff.phone,
        role: staff.role,
      },
      store,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to verify OTP" });
  }
}

module.exports = {
  sendOtp,
  verifyOtp,
};
