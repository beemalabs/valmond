# Valmond

Valmond uses a React + Vite storefront and merchant editor, backed by a Node.js service. Local development defaults to SQLite; hosted deployments can use PostgreSQL and S3-compatible image storage. Install Node.js 24+, then install dependencies with `npm install`.

For local development, run the backend with `VALMOND_PUBLIC_ORIGIN=http://127.0.0.1:5173 npm start` and Vite with `npm run dev` in separate terminals. Open `http://127.0.0.1:5173/`; the editor is at `/editor`. Vite proxies API, artwork, and media requests to the backend on port 3000; set `VALMOND_BACKEND` to override the proxy target. On PowerShell, set the origin with `$env:VALMOND_PUBLIC_ORIGIN = "http://127.0.0.1:5173"` before `npm start`.

For production, build the React app with `npm run build`, then run `npm start`. The Node server serves the built app and API from one origin.

## Project layout

- `app/server.mjs` starts the web server and provisions merchant accounts.
- `app/http/` handles the JSON API, sessions, and browser asset delivery.
- `app/storefront/` provides starter storefront data and image helpers.
- `app/editor/` validates and applies merchant draft edits.
- `app/db/` contains SQLite and PostgreSQL stores, migrations, and the SQLite-to-PostgreSQL import command.
- `client/` contains the React interfaces and Vite configuration.
- `public/` contains shared styles and finished artwork.
- `tools/` contains the image prep script and raw artwork.
- `.valmond-data/` holds local accounts, drafts, published sites, and uploads.

Prepare the shipped artwork with `python tools/prep.py` after installing Pillow.

## Provision a brand

Set `VALMOND_EDITOR_EMAIL` and `VALMOND_EDITOR_PASSWORD` in the server environment before the first start to provision the editor for the Valmond storefront. Use a password of at least 12 characters. For local development, you can put the variables in an ignored `.env` file and run `node --env-file=.env app/server.mjs`.

Each brand starts with a unique storefront slug and one owner email. In a shell with the same database and storage settings as the server, set `VALMOND_EDITOR_PASSWORD` for the owner and run `npm run merchant:add -- atelier owner@atelier.example`. Substitute the brand's slug and owner email. Use `valmond` as the slug to provision the owner of the default storefront.

The owner signs in at `/editor` and lands in their brand's editor. They can connect their Shopify store in **Store settings** and publish when the storefront is ready. Shoppers can then visit `/s/<brand-slug>`.

## Edit and publish

Choose **Store settings** to edit the brand, season, and storefront copy. Choose **Add runway look** to add another look to the draft, then edit its copy and artwork. You can reorder or delete looks in the draft while keeping at least one. Once Shopify is connected, **Sync products from Shopify** imports active products. In a look, choose an imported product and the variants you want shoppers to see. For **Add a product**, choose a product and at least one available variant, then review its display name and optional material or details. For older pieces linked by product ID alone, select the variants and publish the look to make it shoppable.

**Save draft** saves the current edits. **Preview draft** saves and opens a private React storefront preview. **Publish** saves the current edits and makes the full draft available to shoppers. Switching editor sections also saves your edits.

In **Store settings**, connect a Shopify store with its `*.myshopify.com` domain. Valmond authorizes the connection to read products and encrypts expiring access and refresh tokens in its database. Tokens are refreshed server-side when needed. **Sync products from Shopify** imports and caches up to 1,000 active products and the first 25 variants of each. The editor flags products with more variants. **Disconnect store** removes Valmond's saved connection, imported catalog, and pending authorization attempts. The app remains installed in Shopify.

The shopping drawer loads variant names, prices in the Shopify storefront currency, and availability from the Shopify Storefront API. Make the linked products available to the Shopify Online Store sales channel and publish the look in Valmond. Shoppers can add the exact variants to their bag and continue to Shopify-hosted checkout. Draft previews show live product information. Checkout uses the published storefront.

To allow guest purchases, go to **Settings → Checkout** in Shopify admin and turn off **Require customers to sign in to their account before checkout**. Manage optional shopper accounts under **Settings → Customer accounts** in Shopify.

If Shopify reports “Online Store channel is locked,” open **Online Store → Preferences** in Shopify. When the store is ready for shoppers, turn off **Password protection** under **Store access** and save. Shopify requires an eligible plan to remove password protection. [Shopify password protection](https://help.shopify.com/en/manual/online-store/themes/password-page)

## Host the app

Run `npm run build` before deploying, then run `npm start` on a Node.js 24+ web-service host. The Node server serves the built app, editor, API, and assets from one origin. Set `VALMOND_HOST=0.0.0.0` and use the `PORT` provided by your host.

For local development, Valmond uses SQLite and stores uploaded image bytes in the database under `.valmond-data`. For a hosted deployment, configure PostgreSQL and S3-compatible object storage (Cloudflare R2 is supported). The app then stores store data and image metadata in PostgreSQL and image objects in the bucket; the production service does not need a persistent local disk.

Create a PostgreSQL database and a private R2 bucket. Add the following server-side environment variables in your hosting provider's secret settings:

| Variable | Value |
| --- | --- |
| `PORT` | Port assigned by the host. Defaults to `3000`. |
| `VALMOND_HOST` | Set to `0.0.0.0` for a hosted service. Defaults to `127.0.0.1`. |
| `VALMOND_PUBLIC_ORIGIN` | The site's HTTPS origin, such as `https://valmond.example.com`. |
| `DATABASE_URL` | PostgreSQL connection URL. If set, PostgreSQL is used instead of local SQLite. |
| `R2_ENDPOINT` | R2 S3 API endpoint, such as `https://<account-id>.r2.cloudflarestorage.com`. |
| `R2_BUCKET` | Private bucket name. |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | The paired S3 Access Key ID (32 characters) and Secret Access Key created for this bucket. |
| `SHOPIFY_CLIENT_ID`, `SHOPIFY_CLIENT_SECRET` | Shopify app credentials from the Shopify Dev Dashboard. |
| `SHOPIFY_TOKEN_ENCRYPTION_KEY` | Base64-encoded 32-byte key used to encrypt Shopify access and refresh tokens at rest. Generate with `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"` and keep it stable; losing it makes stored Shopify tokens unreadable. |
| `PG_POOL_MAX` | Optional maximum PostgreSQL connections per app instance; defaults to `10`. |
| `VALMOND_DATA_DIR` | Local SQLite directory only. Defaults to `.valmond-data` in the repo. |
| `VALMOND_EDITOR_EMAIL`, `VALMOND_EDITOR_PASSWORD` | First-run credentials for `/editor`. The database keeps the password hash. |

For Shopify, set the Dev Dashboard version's App URL to `https://shopify.dev/apps/default-app-home` and its allowed redirection URL to `https://your-valmond-domain.com/api/shopify/callback`, replacing the example domain with the HTTPS origin in `VALMOND_PUBLIC_ORIGIN`. Configure the app with the `read_products` scope and the legacy OAuth install flow. The connection form appears in **Store settings** after these server-side credentials and the encryption key are configured.

Database tables are created automatically when the app starts. Before migrating an existing local installation, back up `.valmond-data`, create a fresh PostgreSQL database and R2 bucket, and set `DATABASE_URL`, `R2_ENDPOINT`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, and `R2_SECRET_ACCESS_KEY` in the migration shell. Then run:

```powershell
$env:VALMOND_SQLITE_PATH = ".valmond-data\valmond.sqlite"
npm run db:migrate:postgres
```

The migration command copies store drafts, published content, merchant password hashes, sessions, Shopify connections and imported products, and uploaded images. It refuses to overwrite a non-empty PostgreSQL database. After confirming the migrated data, configure the same PostgreSQL, R2, and Shopify token encryption variables on the hosted web service. Keep the SQLite backup until the remote storefront and editor have been verified.

Use one app instance during initial deployment. Run `npm test` to verify the focused automated tests.
