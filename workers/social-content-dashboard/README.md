# social-content-dashboard

A Notion **custom block** (alpha) that turns the **Social Content** database
(Social and Email Marketing) into an interactive metrics dashboard across all
published posts. Read-only, no sync: Scheduled.so already writes each post's
metrics into the database's raw `sc_*` number columns, and the block reads
those directly under the viewer's own permissions.

## What it shows

- **Filters**: date range (30 days, 90 days, 12 months, all time), channel and
  type. Everything below follows them.
- **Stat tiles**: posts, impressions, median impressions per post, engagement
  rate, engagements, clicks and followers gained, each with the change against
  the equally long window before (none for *All time*).
- **Trend**: impressions per week (90 days or less) or month, with the
  engagement rate for the same bucket as a line. Hover a bucket for its counts.
- **Breakdowns** by type, channel and day of week, each switchable between
  total impressions, median impressions per post and engagement rate.
- **Posts table**, sortable by date, impressions, engagement rate, reactions,
  comments, clicks or followers. A title opens the post's Notion page in a side
  peek; *View post ↗* opens the live post (after Notion's link confirmation).

## How the numbers work

- Engagement = reactions + comments + shares, the same definition as the
  database's `Engagement` formula.
- **Every rate is Σ engagements ÷ Σ impressions**, not the average of per-post
  rates, so a 15-impression post can't weigh as much as a 120,000 one.
- A post without impressions recorded (about a quarter of them, mostly older
  posts) counts as a post but is left out of rates and medians. A bucket or
  group with no impressions shows `—`, not 0%.
- Ranking posts by engagement rate only considers posts with 100+ impressions.
- Only posts whose Status contains "Published" and whose Publication Date is
  today or earlier are counted. Days are the viewer's local day.

## Binding

Insert the block on a page (`/` → the block's name), bind **Social posts** to
the Social Content data source and map:

| Block key | Social Content property |
|---|---|
| Name | Name |
| Publication Date | Publication Date |
| Status | Status |
| Channel | Channel |
| Type | Type |
| sc_post_url | sc_post_url |
| sc_linkedin_impressions / reactions / comments / shares | the same `sc_linkedin_*` columns |
| sc_post_clicks, sc_linkedin_followers_gained, sc_linkedin_profile_views | the same columns |
| Reach, Saves, Sends | optional |

Map the raw `sc_*` numbers, **not** the `Impressions` / `Engagement` /
`Reactions` / `Comments` / `Shares` formulas: a block only reads formulas as
display strings.

## Develop

```sh
npm run check --workspace=notion-worker-social-content-dashboard
npm test --workspace=notion-worker-social-content-dashboard
npm run dev:block --workspace=notion-worker-social-content-dashboard   # then open /?mock (or /?mock&theme=dark)
./scripts/deploy.sh social-content-dashboard                          # from the repo root
```

`?mock` renders seeded synthetic posts shaped like the real data (no real
titles, since this repo is public).
