import assert from "node:assert/strict";
import test from "node:test";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { createLocalMediaStorage, createS3MediaStorage } from "./media-storage.mjs";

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
    accessKeyId: "test-key",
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

test("S3 media storage requires complete credentials", () => {
  assert.throws(() => createS3MediaStorage({ endpoint: "https://example.invalid" }), /R2_ENDPOINT/);
});
