# social-post-metrics

A **custom block** capability, not a sync. It shows the performance of the one
Social Content post whose page it sits on. General custom-block mechanics live
in [`docs/custom-blocks.md`](../../docs/custom-blocks.md); this file records
what is specific to this block.

## Shape

- `src/index.ts` — the `worker.customBlock("socialPostMetrics")` declaration.
- `blocks/post-metrics/src/metrics.ts` — all the arithmetic (rates, medians,
  percentile ranks, peers), pure so `test/metrics.test.ts` can exercise it.
- `rows.ts` — typed property values → `Post`. Reads `data.getPropertiesByKey()`
  directly; it does **not** carry the 0.1 adapter (`notion.ts` /
  `notion-rows.ts`) the older blocks share, so the "byte-identical copies"
  check in the guide doesn't apply here.
- `notion.ts` — the containing page's id (parsed from its URL, as in
  `partnerstack-sync`), a live subscription to that row through the bound
  source, and one query for benchmark rows.

## Where the numbers come from

Everything is a plain number property on the Social Content row, written by
Scheduled.so: `sc_linkedin_impressions`, `_reactions`, `_comments`, `_shares`,
`sc_post_clicks`, `sc_linkedin_profile_views`, `sc_linkedin_followers_gained`,
plus the hand-entered `Reach`, `Saves`, `Sends`. Despite the `linkedin` in
their names they hold the counts for every channel (an X post's impressions are
in `sc_linkedin_impressions`). No sync is needed.

The database's `Impressions`, `Engagement`, `Reactions`, `Comments` and
`Shares` are formulas that only decorate those numbers. A block reads a
formula as a text string, so this block binds the raw numbers and recomputes:
engagement rate = (reactions + comments + shares) / impressions, the same
definition as the `Engagement` formula. The `social-content-dashboard` worker
uses the same definition; keep the two in step.

## Rules worth keeping

- **Unknown is not zero.** No impressions → no rate (`—`), not 0%. A peer with
  a blank `Reach`/`Saves`/`Sends` is left out of that metric's median rather
  than counted as 0, because those are only filled for some channels.
- **Peers** are other rows with impressions > 0, not canceled, sharing at
  least one channel with the post. The query filters `impressions > 0` server
  side (about 520 rows in Dec 2026, under the 999 cap); the rest is
  client-side in `peersFor()`. If posts with impressions ever pass 999, window
  the query by `Publication Date` (see the guide).
- Optional metrics show in the table only when this post has a value.
- A post younger than 7 days gets a "still climbing" note.

## Placement

Add it to the **Social Content page layout** (a tab, or a view in the Content
tab), so every post page shows its own numbers. That's done in the UI; the
MCP's `page_layout` schema has no custom-block module. Bind `posts` to the
Social Content data source and map the keys (names match the properties). On a
page that isn't a Social Content row it says where it belongs instead.

### Grants: no `containing_page` (TKT-1132)

The block declares only `page.read` on `data_source:posts`. It shipped with
`containing_page` as well, and Notion then asked for approval again on **every
post page**: a `containing_page` approval follows the page, and in a page
layout each row is a different containing page. A `data_source:<key>`
approval is given once per bound data source. The page the block sits on is
a Social Content row, which the data source grant covers, so the block reads
the containing page's URL (for its id) and the row itself under that grant.
Don't add `containing_page` back; if the host ever refuses the containing-page
read, the block shows the error code rather than the "add me to the layout"
note. Changing grants made viewers approve once more after the deploy.

`?mock` renders a fictional fixture (`&post=p07` an X post, `&post=new` the
empty state, `&theme=dark`). This repo is public: no real post data in the
fixture or tests.
