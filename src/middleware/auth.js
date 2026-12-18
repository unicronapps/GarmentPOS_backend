const jwt = require("jsonwebtoken");

function verifyToken(req, res) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) {
    res.status(401).json({ error: "Missing or malformed Authorization header" });
    return null;
  }

  const token = header.slice("Bearer ".length);

  try {
    return jwt.verify(token, process.env.JWT_SECRET);
  } catch (err) {
    res.status(401).json({ error: "Invalid or expired token" });
    return null;
  }
}

// For /admin/* routes (store creation, store search, staff creation) - the
// app admin, not scoped to any store.
function requireAdmin(req, res, next) {
  const payload = verifyToken(req, res);
  if (!payload) return;

  if (payload.role !== "admin") {
    return res.status(403).json({ error: "Admin access required" });
  }

  req.auth = { role: "admin" };
  next();
}

// For store-scoped routes (products, sales, returns, customers, etc.) - any
// logged-in staff member, whatever their role within the store.
function requireStaff(req, res, next) {
  const payload = verifyToken(req, res);
  if (!payload) return;

  if (!payload.staff_id) {
    return res.status(403).json({ error: "Staff access required" });
  }

  req.auth = {
    staff_id: payload.staff_id,
    store_id: payload.store_id,
    role: payload.role,
    store_name: payload.store_name,
  };
  next();
}

// For a route that needs a specific staff role within the store, e.g.
// requireRole("owner"). Must run after requireStaff.
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.auth || !roles.includes(req.auth.role)) {
      return res.status(403).json({ error: "Insufficient role" });
    }
    next();
  };
}

module.exports = { requireAdmin, requireStaff, requireRole };
