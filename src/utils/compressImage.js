const sharp = require("sharp");

const MAX_BYTES = 150 * 1024;
const SIDES = [1200, 1000, 800, 640];
const QUALITIES = [85, 80, 75, 70, 65];
// Only reached by extremely detailed images that don't fit at 640px/q65.
const FALLBACK_QUALITIES = [50, 35, 20, 10, 1];

function invalidImage() {
  return Object.assign(
    new Error("image must be a valid JPEG, PNG or WebP file"),
    { statusCode: 400 }
  );
}

// Centre-crops to a square and encodes as WebP, using the largest size and
// highest quality that fit in MAX_BYTES. Never upscales. Metadata (including
// GPS location) is dropped, after applying the EXIF rotation.
async function compressImage(input) {
  let metadata;
  try {
    metadata = await sharp(input).metadata();
  } catch (err) {
    throw invalidImage();
  }
  if (!["jpeg", "png", "webp"].includes(metadata.format)) {
    throw invalidImage();
  }

  const shortest = Math.min(metadata.width, metadata.height);
  const sides = [...new Set(SIDES.map((side) => Math.min(side, shortest)))];

  for (const side of sides) {
    let raw;
    try {
      // Decode and resize once per size, then only re-encode per quality.
      raw = await sharp(input)
        .rotate()
        .resize(side, side, { fit: "cover", position: "centre" })
        .raw()
        .toBuffer({ resolveWithObject: true });
    } catch (err) {
      throw invalidImage();
    }

    const { width, height, channels } = raw.info;
    const isSmallest = side === sides[sides.length - 1];
    const qualities = isSmallest
      ? [...QUALITIES, ...FALLBACK_QUALITIES]
      : QUALITIES;

    for (const quality of qualities) {
      const buffer = await sharp(raw.data, { raw: { width, height, channels } })
        .webp({ quality, smartSubsample: true })
        .toBuffer();
      if (buffer.length <= MAX_BYTES) {
        return { buffer, width, height };
      }
    }
  }

  throw Object.assign(new Error("image could not be compressed to 150 KB"), {
    statusCode: 400,
  });
}

module.exports = { compressImage, MAX_BYTES };
