# Valmond

Valmond uses a React + Vite storefront and merchant editor, backed by the existing Node.js and SQLite service. Install Node.js 24+, then install dependencies with `npm install`.

For local development, run the backend with `VALMOND_PUBLIC_ORIGIN=http://127.0.0.1:5173 npm start` and Vite with `npm run dev` in separate terminals. Open `http://127.0.0.1:5173/`; the editor is at `/editor`. Vite proxies API, artwork, and media requests to the backend on port 3000; set `VALMOND_BACKEND` to override the proxy target. On PowerShell, set the origin with `$env:VALMOND_PUBLIC_ORIGIN = "http://127.0.0.1:5173"` before `npm start`.

For production, build the React app with `npm run build`, then run `npm start`. The Node server serves the built app and API from one origin.

## Project layout

- `app/server.mjs` starts the web server and provisions merchant accounts.
- `app/http/` handles the JSON API, sessions, and browser asset delivery.
- `app/storefront/` provides starter storefront data and image helpers.
- `app/editor/` validates and applies merchant draft edits.
- `app/db/` contains SQLite access, migrations, and migration tests.
- `client/` contains the React interfaces and Vite configuration.
- `public/` contains shared styles and finished artwork.
- `tools/` contains the image prep script and raw artwork.
- `.valmond-data/` holds local accounts, drafts, published sites, and uploads.

Prepare the shipped artwork with `python tools/prep.py` after installing Pillow.

## Create an editor account

Set `VALMOND_EDITOR_EMAIL` and `VALMOND_EDITOR_PASSWORD` in the server environment before the first start to provision the editor for the Valmond storefront. Use a password of at least 12 characters. For local development, you can put the variables in an ignored `.env` file and run `node --env-file=.env app/server.mjs`.

With the app already running, set `VALMOND_EDITOR_PASSWORD` in a separate terminal and run `npm run merchant:add -- valmond editor@example.com` to create the Valmond editor account. Use the same data directory as the server.

To provision another storefront, use its slug in place of `valmond`. That merchant signs in at `/editor` and their storefront becomes available at `/s/<slug>` on first publish.

## Edit and publish

Choose **Store settings** to edit the brand, season, and storefront copy. Choose **Add runway look** to add another look to the draft, then edit its copy and artwork. Existing looks can be reordered or deleted from the draft; at least one look must remain, and the published storefront is unchanged until you publish. In a look, use **Add a product** to enter a product name, USD price, optional material or details, and Shopify product ID. Edit a product's fields in place or delete it from the draft. IDs are stored for the commerce integration; products are not currently fetched from Shopify.

**Save draft** saves the current edits. **Preview draft** saves and opens a private React storefront preview. **Publish** saves the current edits and makes the full draft available to shoppers. Switching editor sections also saves your edits.

The drawer uses the template's demo shopping bag. The editor stores Shopify product IDs for the commerce integration.

## Host the app

Run `npm run build` before deploying, then run `npm start` on a Node.js 24+ host with a persistent disk. Use one service for the storefront, editor, and assets. Mount the disk at the directory configured by `VALMOND_DATA_DIR` to retain accounts, drafts, published sites, and uploaded artwork across deploys.

Database schema migrations run automatically at startup. Run `npm test` to verify the app's focused automated tests.

| Variable | Value |
| --- | --- |
| `PORT` | Port assigned by the host. Defaults to `3000`. |
| `VALMOND_HOST` | Set to `0.0.0.0` for a hosted service. Defaults to `127.0.0.1`. |
| `VALMOND_PUBLIC_ORIGIN` | The site's HTTPS origin, such as `https://valmond.example.com`. |
| `VALMOND_DATA_DIR` | The mounted persistent directory. Defaults to `.valmond-data` in the repo. |
| `VALMOND_EDITOR_EMAIL`, `VALMOND_EDITOR_PASSWORD` | First-run credentials for `/editor`. The database keeps the password hash. |
