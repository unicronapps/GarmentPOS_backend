const { randomUUID } = require("crypto");
const {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
} = require("@aws-sdk/client-s3");

const REQUIRED_ENV = [
  "R2_ACCOUNT_ID",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "R2_BUCKET",
  "R2_PUBLIC_URL",
];

let cached;

// Created on first use, so the rest of the API still runs without R2 settings.
function getStorage() {
  if (cached) return cached;

  const missing = REQUIRED_ENV.filter((key) => !process.env[key]);
  if (missing.length > 0) {
    throw Object.assign(
      new Error(`Image storage is not configured: missing ${missing.join(", ")}`),
      { code: "R2_NOT_CONFIGURED" }
    );
  }

  cached = {
    bucket: process.env.R2_BUCKET,
    publicUrl: process.env.R2_PUBLIC_URL.replace(/\/+$/, ""),
    client: new S3Client({
      region: "auto",
      endpoint: `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId: process.env.R2_ACCESS_KEY_ID,
        secretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
      },
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
    }),
  };
  return cached;
}

function storePrefix(store_id) {
  return `stores/${store_id}/products/`;
}

async function uploadImage(store_id, buffer) {
  const { client, bucket, publicUrl } = getStorage();
  const key = `${storePrefix(store_id)}${randomUUID()}.webp`;
  await client.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: buffer,
      ContentType: "image/webp",
      CacheControl: "public, max-age=31536000, immutable",
    })
  );
  return `${publicUrl}/${key}`;
}

// Image URLs are supplied by the client, so only files under this store's own
// prefix are ever deleted; anything else (external URLs, other stores) is ignored.
async function deleteImages(store_id, urls) {
  if (urls.length === 0) return;
  const { client, bucket, publicUrl } = getStorage();
  const base = `${publicUrl}/`;
  const keys = urls
    .filter((url) => url.startsWith(base + storePrefix(store_id)))
    .map((url) => url.slice(base.length));

  await Promise.all(
    keys.map((Key) =>
      client.send(new DeleteObjectCommand({ Bucket: bucket, Key }))
    )
  );
}

module.exports = { uploadImage, deleteImages };
