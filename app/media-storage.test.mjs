import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { createLocalMediaStorage, createS3MediaStorage } from "./media-storage.mjs";

const testAccessKeyId = "0123456789abcdef".repeat(2);

test("local media storage returns SQLite image bytes", async () => {
  const media = createLocalMediaStorage();
  const bytes = Buffer.from("local image");
  assert.equal(media.external, false);
  assert.equal(await media.get({ bytes }), bytes);
});

test("S3 media storage uploads, reads, and deletes private objects by stable key", async () => {
  const commands = [];
  const client = {
    async send(command) {
      commands.push(command);
      if (command instanceof GetObjectCommand) {
        return { Body: { transformToByteArray: async () => Uint8Array.from([1, 2, 3]) } };
      }
      return {};
    },
  };
  const media = createS3MediaStorage({
    endpoint: "https://account.r2.cloudflarestorage.com",
    bucket: "valmond-media",
    accessKeyId: testAccessKeyId,
    secretAccessKey: "test-secret",
  }, client);

  await media.put({ id: "image-id", type: "image/webp", bytes: Buffer.from([1, 2, 3]) });
  assert.deepEqual(await media.get({ object_key: "media/image-id" }), Buffer.from([1, 2, 3]));
  await media.delete("media/image-id");

  assert.ok(commands[0] instanceof PutObjectCommand);
  assert.equal(commands[0].input.Key, "media/image-id");
  assert.equal(commands[0].input.Bucket, "valmond-media");
  assert.equal(commands[0].input.ContentType, "image/webp");
  assert.ok(commands[1] instanceof GetObjectCommand);
  assert.ok(commands[2] instanceof DeleteObjectCommand);
});

test("R2 uploads omit the SDK's optional request checksum", async (context) => {
  let uploadHeaders;
  let uploadPath;
  const server = createServer((req, res) => {
    uploadHeaders = req.headers;
    uploadPath = req.url;
    req.resume();
    req.on("end", () => {
      res.writeHead(200);
      res.end();
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  context.after(() => new Promise((resolve) => server.close(resolve)));

  const media = createS3MediaStorage({
    endpoint: `http://127.0.0.1:${server.address().port}/some/path/`,
    bucket: "valmond-media",
    accessKeyId: testAccessKeyId,
    secretAccessKey: "test-secret",
    region: "us",
  });

  await media.put({ id: "image-id", type: "image/png", bytes: Buffer.from([1, 2, 3]) });

  assert.equal(uploadHeaders["x-amz-checksum-crc32"], undefined);
  assert.equal(uploadHeaders["x-amz-sdk-checksum-algorithm"], undefined);
  assert.match(uploadHeaders.authorization, /\/auto\/s3\/aws4_request/);
  assert.match(uploadPath, /^\/valmond-media\/media\/image-id\?/);
});

test("S3 media storage requires complete credentials", () => {
  assert.throws(() => createS3MediaStorage({ endpoint: "https://example.invalid" }), /R2_ENDPOINT/);
});

test("S3 media storage rejects an invalid-length R2 access key ID", () => {
  assert.throws(() => createS3MediaStorage({
    endpoint: "https://account.r2.cloudflarestorage.com",
    bucket: "valmond-media",
    accessKeyId: "123456789012345",
    secretAccessKey: "test-secret",
  }), /32-character S3 Access Key ID/);
});
