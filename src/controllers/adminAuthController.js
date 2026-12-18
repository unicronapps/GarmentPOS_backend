const jwt = require("jsonwebtoken");

const TOKEN_EXPIRY = "24h";

// Single static credential for now - there's only one app admin (the owner
// of this whole platform, not a store owner). Not a staff row: has no
// store_id, manages all stores.
async function login(req, res) {
  const { password } = req.body;

  if (!password) {
    return res.status(400).json({ error: "password is required" });
  }

  if (password !== process.env.ADMIN_PASSWORD) {
    return res.status(401).json({ error: "Invalid password" });
  }

  const token = jwt.sign({ role: "admin" }, process.env.JWT_SECRET, {
    expiresIn: TOKEN_EXPIRY,
  });

  res.json({ token });
}

module.exports = { login };
