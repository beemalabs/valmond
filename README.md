# Valmond

Run the storefront and merchant editor in one Node.js 24+ process. Install Node.js, then run `npm start`.

- `http://localhost:3000/` shows the published Valmond storefront.
- `http://localhost:3000/editor` opens the merchant editor.

## Project layout

- `app/server.mjs` starts the web server and provisions merchant accounts.
- `app/http/` handles HTTP routes and browser asset delivery.
- `app/storefront/` builds published storefronts and draft previews.
- `app/editor/` handles draft edits and renders the merchant screens.
- `app/db/` contains SQLite access, migrations, and migration tests.
- `public/` contains the runway page, browser scripts and styles, and finished artwork.
- `tools/` contains the image prep script and raw artwork.
- `.valmond-data/` holds local accounts, drafts, published sites, and uploads.

Open `public/index.html` for a standalone preview of the starter runway.

Prepare the shipped artwork with `python tools/prep.py` after installing Pillow.

## Create an editor account

Set `VALMOND_EDITOR_EMAIL` and `VALMOND_EDITOR_PASSWORD` in the server environment before the first start to provision the editor for the Valmond storefront. Use a password of at least 12 characters. For local development, you can put the variables in an ignored `.env` file and run `node --env-file=.env app/server.mjs`.

With the app already running, set `VALMOND_EDITOR_PASSWORD` in a separate terminal and run `npm run merchant:add -- valmond editor@example.com` to create the Valmond editor account. Use the same data directory as the server.

To provision another storefront, use its slug in place of `valmond`. That merchant signs in at `/editor` and their storefront becomes available at `/s/<slug>` on first publish.

## Edit and publish

Choose **Store settings** to edit the brand, season, and storefront copy. Choose **Add runway look** to add another look to the draft, then edit its copy and artwork. Existing looks can be reordered or deleted from the draft; at least one look must remain, and the published storefront is unchanged until you publish. In a look, use **Add a product** to enter a product name, USD price, optional material or details, and Shopify product ID. Edit a product's fields in place or delete it from the draft. IDs are stored for the commerce integration; products are not currently fetched from Shopify.

**Save draft** saves the current edits. **Preview draft** saves and opens the draft privately, using the public storefront renderer. **Publish** saves the current edits and makes the full draft available to shoppers. Switching editor sections also saves your edits.

The drawer uses the template's demo shopping bag. The editor stores Shopify product IDs for the commerce integration.

## Host the app

Run `npm start` on a Node.js 24+ host with a persistent disk. Use one service for the storefront, editor, and assets. Mount the disk at the directory configured by `VALMOND_DATA_DIR` to retain accounts, drafts, published sites, and uploaded artwork across deploys.

Database schema migrations run automatically at startup. Run `npm test` to verify the app's focused automated tests.

| Variable | Value |
| --- | --- |
| `PORT` | Port assigned by the host. Defaults to `3000`. |
| `VALMOND_HOST` | Set to `0.0.0.0` for a hosted service. Defaults to `127.0.0.1`. |
| `VALMOND_PUBLIC_ORIGIN` | The site's HTTPS origin, such as `https://valmond.example.com`. |
| `VALMOND_DATA_DIR` | The mounted persistent directory. Defaults to `.valmond-data` in the repo. |
| `VALMOND_EDITOR_EMAIL`, `VALMOND_EDITOR_PASSWORD` | First-run credentials for `/editor`. The database keeps the password hash. |
