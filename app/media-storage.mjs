import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

export function createLocalMediaStorage() {
  return {
    external: false,
    async get(image) {
      return image.bytes;
    },
    async put() {},
    async delete() {},
  };
}

export function createS3MediaStorage({
  endpoint,
  bucket,
  accessKeyId,
  secretAccessKey,
}, client = null) {
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    throw new Error("Set R2_ENDPOINT, R2_BUCKET, R2_ACCESS_KEY_ID, and R2_SECRET_ACCESS_KEY.");
  }

  const endpointUrl = new URL(endpoint);
  if (endpointUrl.pathname !== "/" || endpointUrl.search || endpointUrl.hash) {
    throw new Error("R2_ENDPOINT must be the bucket's Cloudflare R2 endpoint without a path.");
  }

  const s3 = client ?? new S3Client({
    endpoint: endpointUrl.origin,
    region: "auto",
    forcePathStyle: true,
    credentials: { accessKeyId, secretAccessKey },
    // R2 rejects the SDK's optional checksum on single-part object uploads.
    requestChecksumCalculation: "WHEN_REQUIRED",
  });

  return {
    external: true,
    async put({ id, type, bytes }) {
      await s3.send(new PutObjectCommand({
        Bucket: bucket,
        Key: `media/${id}`,
        Body: bytes,
        ContentType: type,
      }));
    },
    async get(image) {
      const result = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: image.object_key }));
      if (!result.Body) throw new Error(`Image object ${image.object_key} has no body.`);
      return Buffer.from(await result.Body.transformToByteArray());
    },
    async delete(key) {
      await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    },
  };
}
