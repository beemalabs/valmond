import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { isEmail, isSlug } from "./validation.mjs";
import { createRequestHandler } from "./http/handler.mjs";
import { hashPassword, openStore } from "./db/store.mjs";
import { openPostgresStore } from "./db/postgres-store.mjs";
import { createS3MediaStorage, createLocalMediaStorage } from "./media-storage.mjs";

const root = new URL("../", import.meta.url);
const publicRoot = new URL("../public/", import.meta.url);
const clientRoot = new URL("../client/dist/", import.meta.url);
const dataDir = process.env.VALMOND_DATA_DIR || fileURLToPath(new URL(".valmond-data/", root));
const databaseUrl = process.env.DATABASE_URL;
const hasR2Settings = ["R2_ENDPOINT", "R2_BUCKET", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY"]
  .some((name) => process.env[name]);
const mediaStorage = hasR2Settings
  ? createS3MediaStorage({
    endpoint: process.env.R2_ENDPOINT,
    bucket: process.env.R2_BUCKET,
    accessKeyId: process.env.R2_ACCESS_KEY_ID,
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
  })
  : createLocalMediaStorage();
const publicOrigin = readPublicOrigin(process.env.VALMOND_PUBLIC_ORIGIN);
if (databaseUrl && !mediaStorage.external) {
  throw new Error("Configure R2_ENDPOINT, R2_BUCKET, R2_ACCESS_KEY_ID, and R2_SECRET_ACCESS_KEY with DATABASE_URL.");
}
const store = databaseUrl ? await openPostgresStore(databaseUrl) : openStore(dataDir);

function readPublicOrigin(value) {
  if (!value) return null;
  const url = new URL(value);
  if (!["https:", "http:"].includes(url.protocol) || url.pathname !== "/" || url.search || url.hash || url.username || url.password) {
    throw new Error("VALMOND_PUBLIC_ORIGIN must be an origin such as https://store.example.com.");
  }
  return url.origin;
}

async function provision(slug, inputEmail, password) {
  const email = inputEmail?.trim().toLowerCase();
  if (!isSlug(slug) || !isEmail(email)) throw new Error("Provide a valid store slug and email address.");
  if (!password || password.length < 12 || password.length > 128) {
    throw new Error("Set VALMOND_EDITOR_PASSWORD to a password between 12 and 128 characters.");
  }
  if (await store.merchant(email)) throw new Error("This email already has an editor account.");
  if (!await store.provision(slug, email, await hashPassword(password))) throw new Error("This storefront already has an owner.");
}

if (process.argv[2] === "add-merchant") {
  try {
    await provision(process.argv[3], process.argv[4], process.env.VALMOND_EDITOR_PASSWORD);
    console.log(`Editor account created for ${process.argv[3]}.`);
  } finally {
    await store.close();
  }
} else {
  const email = process.env.VALMOND_EDITOR_EMAIL;
  const password = process.env.VALMOND_EDITOR_PASSWORD;
  if ((email || password) && !(await store.site("valmond")).email) await provision("valmond", email, password);

  const server = createServer(
    { requestTimeout: 60000, headersTimeout: 15000 },
    createRequestHandler({
      publicRoot,
      clientRoot,
      store,
      publicOrigin,
      mediaStorage,
      shopify: {
        clientId: process.env.SHOPIFY_CLIENT_ID,
        clientSecret: process.env.SHOPIFY_CLIENT_SECRET,
        tokenEncryptionKey: process.env.SHOPIFY_TOKEN_ENCRYPTION_KEY,
      },
    }),
  );
  const host = process.env.VALMOND_HOST || "127.0.0.1";
  const port = Number(process.env.PORT || 3000);
  server.listen(port, host, () => console.log(`Valmond is ready on http://${host}:${server.address().port}`));
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => server.close(async () => {
      await store.close();
      process.exitCode = 0;
    }));
  }
}
