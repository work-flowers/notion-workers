# notion-worker-set-company-logo

A Notion Worker with a single **webhook** capability, `setCompanyLogo`.

When a Notion database automation fires its **Send webhook** action, this Worker:

1. Reads the triggering page id from the automation payload (`body.data.id`).
2. Retrieves the page's **Website** property and cleans it to a bare domain
   (strips `https://`/`http://`, `www.`, and any path/query/port).
3. Sets the page icon to `https://img.logo.dev/{domain}?token={LOGO_DEV_TOKEN}`.
4. Sets the page **cover** to the brand's first social banner from the
   logo.dev Brand API (`GET /v2/brands?domain=…`), skipping any "banner" that
   is really the logo or brandmark. The Worker downloads the banner and uploads it
   to Notion (`<domain>-banner.png`), because logo.dev's asset URLs are
   temporary, so an external cover would break, and they answer HEAD with
   404, so Notion's own `external_url` import refuses them.

### Cover rules

- Only replaced when the page has **no cover**, or a cover this Worker set
  (`<domain>-banner.png`/`.jpg`, or the old `<domain>-cover.svg` colour covers). A
  cover someone picked by hand is kept.
- No brand, no banner, or a brand logo.dev is still crawling for the first
  time: the cover is left as it is and the run log says why. Press
  **Update page icon** again a few minutes later for a fresh crawl.
- A cover failure never blocks the icon: icon and cover go in one PATCH, and
  the cover is dropped from it if the lookup or import fails.
- Each Brand API lookup costs logo.dev credits (5 per lookup on 2026-12-18).
  No Zapier tasks: the Worker calls logo.dev and Notion directly.

### History

Until 2026-12-05 the deployed Worker also set a generated colour SVG cover
(`<domain>-cover.svg`) from code that was never committed; the redeploy for
the Notion API 2026-12-01 bump shipped the repo version and dropped it. The
logo.dev banner replaced it on 2026-12-18. Commit every change before
deploying.

## Setup

```bash
npm install
npm run check          # type-check

# Secrets
ntn workers env set NOTION_API_TOKEN=ntn_...        # PAT, or internal integration token
ntn workers env set LOGO_DEV_TOKEN=pk_xxxxxxxx      # logo.dev publishable token (icon)
ntn workers env set LOGO_DEV_SECRET_KEY=sk_xxxxxxx  # logo.dev secret key (Brand API, cover)
# Optional — defaults to "Website":
ntn workers env set WEBSITE_PROPERTY="Website"

ntn workers deploy
ntn workers webhooks list                           # copy the setCompanyLogo URL
```

If `NOTION_API_TOKEN` is an **internal integration** (not a personal access
token), connect it to the target database: open the database → ••• →
Connections → add the integration. A PAT acts as you and needs no connection.

## Wire up the Notion automation

In the source database: **New automation** → trigger (e.g. *Page added* or
*Website is edited*) → action **Send webhook** → paste the `setCompanyLogo`
URL from `ntn workers webhooks list`.

The automation's webhook payload delivers the triggering page object under
`data`, which is where the Worker reads the page id from.

## Notes

- The **Website** property may be a URL, email, phone, rich-text, title, or
  formula(string) property — the handler extracts a string from any of these.
- The webhook URL itself is the shared secret; treat it as sensitive. Notion
  returns `202` immediately and runs the handler async, retrying non-fatal
  errors up to 3 times.

## Local test

```bash
ntn workers exec setCompanyLogo --local -d '{"data":{"id":"<page-id>"}}'
```

Requires `NOTION_API_TOKEN` and `LOGO_DEV_TOKEN` in a local `.env`
(`ntn workers env pull`).
