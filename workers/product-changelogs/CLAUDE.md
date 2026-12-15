# product-changelogs

Worker-specific notes. The root `CLAUDE.md` covers repo-wide conventions; `README.md` covers what the sync does.

## First deploy and cutover (one-off)

Order matters, because the Zap and this worker must not both write to the database. Once it is attached, the Zap's writes would fail anyway.

1. Merge, then deploy from the repo root: `./scripts/deploy.sh product-changelogs --name product-changelogs --yes`. The deployed name must equal the directory name. This creates `workers.json`; commit it.
2. Disable the `product-changelogs-rss` Zap (workflow `01a24503-4b90-7b63-a7bf-3cb75faeb13d`) through the zapier-sdk retirement PR.
3. Attach: `cd workers/product-changelogs && ntn workers databases attach productChangelogs 6d311e8f-6533-4dbe-8c86-6c7581b58942`. **This runs a real sync straight away** (see `outbound-sync/CLAUDE.md`). The first cycle rewrites the last 15 dates of each Mintlify feed and the page-feed items from 2026-12-14 on, all of which already exist, so it should create nothing.
4. Check: `ntn workers sync status productChangelogsSync`, and confirm in Notion that no duplicate Keys appeared and the icons load.

Nothing is lost between steps 2 and 3: the feeds still list anything published meanwhile, and the first cycle picks it up.

## Things that bite

- **Keys are byte-identical to the `Key` property** (`keyFor` in `src/feeds.ts`). Changing the format would create a second copy of every page (see the root CLAUDE.md).
- **`PAGE_FEEDS_SINCE`** keeps page feeds from touching older pages. The Claude articles from before 2026-12-09 were skipped on purpose (that backfill was declined), so don't move it back past that date without asking.
- **No `upstreamUpdatedAt`**: there is one writer, and it would block body fixes from reaching existing rows.
- **To rewrite every page in the feeds** (after a parsing fix, for example): `ntn workers sync state reset productChangelogsSync && ntn workers sync trigger productChangelogsSync`. Pages are matched on Key, so they are updated in place.
- Body cleanup (`cleanBody`, `escapeMarkdownV2Literals`) is shared in spirit with the Zap's copy in zapier-sdk; the Zap is retired, so this is now the only live copy besides `packages/shared`.
