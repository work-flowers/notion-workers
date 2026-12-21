# social-content-dashboard

A **custom block** capability (Notion alpha), not a sync. See `README.md` for
what it renders and how to bind it, and
[`docs/custom-blocks.md`](../../docs/custom-blocks.md) for how custom blocks work
in general. This file only records what's specific to this block.

## Shape

- `src/index.ts` — the `worker.customBlock()` declaration (one data source, `posts`).
- `blocks/social-content-dashboard/src/model.ts` — all the arithmetic, pure and
  tested in `model.test.ts`. Calendar maths is integer-only.
- `rows.ts` — typed row values to `Post`, and the yearly query windows. Also pure.
- `index.tsx` — queries and wiring; `App.tsx` — the UI.

## Decisions

- **Reads the raw `sc_*` numbers, never the formula columns.** `Impressions`,
  `Reactions`, `Comments`, `Shares` and `Engagement` in Social Content are
  formulas over `sc_linkedin_*` (Impressions is even a string, "👁️ 1,234").
  Blocks read formulas as display text only, and the aggregate rate has to be
  recomputed from counts anyway.
- **No sync.** Scheduled.so writes the metrics into Social Content; a second
  copy would only drift. Any per-post metrics block should read the same columns.
- **One query per calendar year**, five windows, the oldest open-ended. Social
  Content held ~790 rows on 2026-12-21 (drafts and cancelled included), close
  to the 999-row cap of a single query. Status is filtered client-side
  (`/publish/i`), because a server-side status filter naming an option the bound
  schema lacks fails the whole query. If a single year ever passes 999 rows the
  footer says so; split windows by half-year then.
- **Missing impressions stay missing**: such posts count as posts, never in a
  rate or median. Don't coerce `null` to 0 in `rows.ts`.
- Colours: NDS chrome, series 1–2 are the azure/violet steps validated for
  `newsletter-dashboard`.
