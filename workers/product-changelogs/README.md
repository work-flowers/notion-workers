# product-changelogs

A [Notion Worker](https://developers.notion.com/workers) that keeps the **Product Changelogs** database (data source `6d311e8f-6533-4dbe-8c86-6c7581b58942`) current: one page per changelog entry per product, with the product's logo as the page icon.

It replaces the `product-changelogs-rss` Zap in work-flowers/zapier-sdk (Dec 2026), which billed about 300 Zapier tasks a month. This worker runs hourly for roughly 1 to 2 Notion credits a day. Before that Zap, two workers (`api-changelog-sync`, `lovable-changelog-sync`, removed 2026-11-06) did this job; see git history.

## Feeds

| Product | Feed | Body from | Key |
| :-- | :-- | :-- | :-- |
| Notion API | `developers.notion.com/page/changelog/rss.xml` | that date's section of the `.md` page | `notion-api:<ISO date>` |
| Lovable | `docs.lovable.dev/changelog/rss.xml` | that date's section of the `.md` page | `lovable:<ISO date>` |
| Notion | `www.notion.com/releases/rss.xml` | the release page, as markdown | `notion:releases/<date>` |
| Claude | `claude.com/resources/articles/rss.xml` | the article page, as markdown | `claude:resources/articles/<slug>` |

The keys are the ones the Zap wrote, so the sync updates the Zap's pages in place.

## How it works

One incremental sync, `productChangelogsSync`, every hour:

```mermaid
flowchart TD
  S["Hourly cycle"] --> F["For each feed: read the RSS"]
  F --> K{"body kind"}
  K -- mintlify --> MD["Fetch the .md page once,<br/>slice each date's section"]
  MD --> H{"body hash changed<br/>since last cycle?"}
  K -- page --> N{"Key not seen yet and<br/>published on or after 2026-12-14?"}
  N -- yes --> P["Fetch the page,<br/>Readability + Turndown to markdown"]
  H -- yes --> U
  P --> U["Upsert on Key:<br/>Name, Product, Entry Date, URL, Key,<br/>icon, page body"]
  H -- no --> X["skip"]
  N -- no --> X
```

- **Mintlify feeds** (Notion API, Lovable) give one RSS item per date and no body, so the text comes from the site's own `.md` page. Lovable keeps adding to a day's entry, so a changed body hash rewrites that page.
- **Page feeds** (Notion releases, Claude) are written once per article. The worker converts the page itself, where the Zap used Zapier's Web Parser. All 155 Notion release pages and all 50 Claude articles in the feeds converted cleanly in a dry run on 2026-12-15.
- **No raw HTML reaches Notion.** Every `<` outside code is escaped, because one body that Notion's markdown parser rejects fails the whole cycle (as with `worker-readme-sync`, Oct to Dec 2026).
- **A feed that is down is skipped**, and the others still sync. A feed failing 24 cycles in a row (a day) fails the sync, and the repo's hourly health check then pauses it and files an alert.
- **Icons** are the PNGs in [`assets/`](assets/), served from this public repo on `main`. A sync can set only an external image URL as an icon, not a Notion file upload.
- **No deletes**: the feeds only list recent items, so an entry gone from a feed is still a past entry.

## Attached database

The database is **attached**, not managed, so its existing rows, views and the **Summary** column survive. While it is attached:

- Name, Product, Entry Date, URL and Key are read-only in Notion. **Summary** is not declared and stays editable.
- **Nothing else can add or delete rows**, by hand or through the API. Archiving a row still works.
- Before retiring this worker, run `ntn workers databases detach productChangelogs` first. Deleting the worker does not release the database.

## Adding a feed

1. Add an entry to `FEEDS` in [`src/index.ts`](src/index.ts) (`mintlify` if it is a Mintlify changelog with a `.md` twin, otherwise `page` with a `since` date), the Product option to the schema in the same file, and the logo PNG to `assets/`.
2. Check the output with `npm run preview -- /tmp/preview`, which builds what a first cycle would write, without touching Notion.
3. Deploy. A new `page` feed writes items from its `since` date. Set it earlier to backfill.

## Cost

About 720 cycles a month. Most of them read four feeds and two `.md` pages and write nothing. At the ~0.1 to 0.2 credits per run seen on similar syncs, that is roughly 70 to 150 credits a month ($0.70 to $1.50). Check with `ntn workers usage --json` from this directory.

## Development

```bash
npm install                      # from the repo root
npm run check --workspace=notion-worker-product-changelogs
npm test --workspace=notion-worker-product-changelogs
npm run preview --workspace=notion-worker-product-changelogs -- /tmp/preview
./scripts/deploy.sh product-changelogs --yes   # from the repo root
```

From a cloud session, `preview` needs `NODE_USE_ENV_PROXY=1 NODE_EXTRA_CA_CERTS=/root/.ccr/ca-bundle.crt` to reach the feeds through the proxy.
