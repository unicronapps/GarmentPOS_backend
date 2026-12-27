const multer = require("multer");
const { compressImage } = require("../utils/compressImage");
const { uploadImage } = require("../storage/r2");

// Lambda caps request bodies at 6 MB (base64 adds ~33%), so keep uploads
// under 4 MB. Can be raised via env when running on a regular server.
const MAX_UPLOAD_MB = Number(process.env.MAX_UPLOAD_MB) || 4;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_MB * 1024 * 1024, files: 1 },
}).single("image");

// Parses the multipart body and turns upload errors into JSON responses.
function parseImage(req, res, next) {
  upload(req, res, (err) => {
    if (!err) return next();
    if (err.code === "LIMIT_FILE_SIZE") {
      return res
        .status(413)
        .json({ error: `image must be ${MAX_UPLOAD_MB} MB or smaller` });
    }
    res.status(400).json({ error: `Invalid upload: ${err.message}` });
  });
}

// Compresses and stores one image, returning the url to send in the
// product save's images array.
async function uploadProductImage(req, res) {
  if (!req.file) {
    return res.status(400).json({ error: "image file is required" });
  }

  let image;
  try {
    image = await compressImage(req.file.buffer);
  } catch (err) {
    if (err.statusCode) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error(err);
    return res.status(500).json({ error: "Failed to process image" });
  }

  try {
    const url = await uploadImage(req.auth.store_id, image.buffer);
    res.status(201).json({
      url,
      width: image.width,
      height: image.height,
      size_bytes: image.buffer.length,
    });
  } catch (err) {
    console.error(err);
    if (err.code === "R2_NOT_CONFIGURED") {
      return res.status(500).json({ error: err.message });
    }
    res.status(502).json({ error: "Failed to store image" });
  }
}

module.exports = { parseImage, uploadProductImage };
