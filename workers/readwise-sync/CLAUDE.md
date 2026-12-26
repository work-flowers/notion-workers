# readwise-sync

Syncs Dennis's Readwise book library into a managed Notion database. It combines two Readwise APIs that hold different book lists (`src/readwise.ts`):

- **Readwise Books**, the reading tracker (`GET https://readwise.io/books/api/v1/books/`, `limit=1000`, follows `next`). It is the backbone: every book on a shelf, with reading dates, rating, progress and catalogue data. On 2026-11-21 it held 1,155 books, of which 1,090 were live; the other 65 sit on the `deleted` shelf and are skipped. 628 came from a Goodreads import, and most of those have no highlights. This endpoint isn't in Readwise's public API docs; it was found by probing, and it backs the Readwise MCP's `books_*` tools.
- **Readwise highlights** (`GET /api/v2/books/?category=books`): only books that have highlights (379 on 2026-11-21). It supplies highlight count, last highlight, source, tags, document note and the highlights page link.

Readwise Library holds per-book metadata and the highlight count. The highlights themselves go to a second database, Book Highlights (see below).

## Notion

- Database **Readwise Library**: `41f91b07-11ac-8173-866c-d7cbe0937aba`
- Data source: `41f91b07-11ac-81d1-9128-000b796f69f2` (query with `POST /v1/data_sources/{id}/query`)
- Primary key: `Book ID`. For tracker books it is the tracker book id. A highlighted book with no tracker entry is keyed `h<highlights id>`. The key is byte-identical to the change `key`.
- `Readwise ID` is the highlights (v2) book id. It was the primary key until 2026-11-21, when the database switched to the tracker; the switch replaced every row once. Rows without it have no highlights.
- Each page gets the cover as both page cover and icon: the tracker's catalogue cover, else the highlights cover, else 📕. Bookwise's cover addresses redirect to its CDN, so the sync writes the address at the end of the redirect (`src/covers.ts`, one request per cover, 640 px wide): a custom block can't follow a redirect to another host. If one can't be resolved, that page keeps the Bookwise address until the next run, and the block shows a placeholder for it.

## Sync

`readwiseBooksSync` is described here; the goals and highlights syncs have their own sections below. It is `replace` mode and runs every `6h`. Each call refetches both lists (3 requests) plus the genre labels (1 request) and returns the next 250 changes in a stable order, so no state carries the library. Replace mode removes books deleted in Readwise or moved to the `deleted` shelf.

- **Matching a highlighted book to a tracker book** (`matchBooks`): by ASIN, then by normalised title plus the first author's surname, then by title alone when only one tracker book has that title. Normalisation drops subtitles, punctuation and leading articles, and decodes HTML entities. On ties a finished book wins, and each tracker book takes at most one highlights book. On 2026-11-21, 373 of 379 highlighted books matched. The remaining 6 got `h…` rows with no shelf: 4 aren't in the tracker; Ullrich's *Hitler* has highlights for both volumes but only one tracker entry; and Readwise's own tutorial book.
- **Dates:** `Started` and `Finished` are dates without a time. Readwise stores them as local midnight in UTC, 16:00Z for Singapore (Goodreads imports use 00:00Z), so they are converted to the date in `READER_TIME_ZONE` (`Asia/Singapore`). Change that constant if the reader moves.
- **Every date column is a calendar date with no time.** `Last Highlight` and `Updated in Readwise` are converted to the date in `READER_TIME_ZONE` too. All dates display as `YYYY/MM/DD`. That's the closest built-in format to ISO 8601: Notion date columns, and the SDK's `DateFormat`, have no `YYYY-MM-DD` option.
- **`Shelf`:** Unsorted (gray), Want to Read (blue), Currently Reading (yellow), Finished (green), Did Not Finish (red). `Rating` is a number (Readwise allows halves).
- **`Progress`:** a percent, only set for books read in a tracked app, and rounded in code to whole percentage points. The SDK's number schema only takes a `format`, so it cannot set display rounding or *Show as: Bar*. Those are UI-only settings on the column.
- **Select fallbacks:** `Origin` and `Source` only accept the values seen on 2026-11-21. Anything new is written as `other`; add it to `ORIGINS` or `SOURCES` to give it its own option.
- **`Tags`** is comma-joined rich text, not a multi-select, because Readwise tags are free-form and a multi-select needs every option declared in the schema.
- **Read-only columns:** every declared property is read-only in Notion. Add human-owned columns to the data source by hand and list them here.

## Genres and goals

Both exist for the reading tracker block below.

- **`Genre`** (on Readwise Library) is one of eight genres, or blank for unclassified. Readwise has no genre field. Two sources, in this order:
  1. `src/book-genres.ts`, books sorted by hand. It is a **copy** of `supabase/functions/_shared/book-genres.ts` in `denchiuten/reader-rhizome`, the reading page's repo. Correct a genre there, copy the file here, redeploy.
  2. The label that page's backend serves (`src/genre-labels.ts`), which AI assigns once a day. The request needs only the publishable key that page ships to browsers.
- **A failed label request never fails the sync.** It logs `Genre labels unavailable` and leaves `Genre` out of the upsert for books that aren't hand-sorted. **Unverified:** whether an omitted property keeps its old value or is cleared. If genres vanish after such a run, that is why, and the next good run refills them.
- **Reading Goals** (`readingGoals`, `readingGoalsSync`, daily) has one row per year with a goal in Readwise (`GET /books/api/v1/stats/summary?period=year&year=…`, `target_books_read`). 2026 is the first year with one, so earlier years aren't requested.

## Book Highlights

`bookHighlights` has one row per highlight in a book, about 14,000 of them, from Readwise's export API (`GET /api/v2/export/`, `src/highlights.ts`). It exists because a custom block can read page properties but not page bodies, and Readwise's own Notion export keeps highlights in page bodies.

- **`bookHighlightsBackfill`** (`replace`, manual) loads every highlight. **Run it once after the first deploy**: `ntn workers sync trigger bookHighlightsBackfill`. After that it is only for repairs.
- **`bookHighlightsSync`** (`incremental`, every 6h) asks for what changed since its last run, with `includeDeleted`, so it also removes highlights deleted in Readwise. Its first run only records the time.
- `Readwise ID` is the same value as on Readwise Library, and is how the block finds a book's highlights. `Location` has no fixed unit (Kindle location, page or order), so it only compares within one book.
- Highlights of articles are skipped. Highlights of private books are not: nothing in the export says a book is private.

## Reading tracker block (`readingTracker`)

A custom block in `blocks/reading-tracker/` (general guide: [`docs/custom-blocks.md`](../../docs/custom-blocks.md)): the Books tab of the reading page at https://reading.chiuten.co, without its highlight graph. Bind **Books** to Readwise Library, **Goals** to Reading Goals and **Highlights** to Book Highlights. Goals and Highlights are optional: without them the goal bar and the highlights view are left out.

- **Shows** finished books that have a finish date, and books being read. Private books are left out. One query holds at most 999 finished books (510 in December 2026); past that the footer says the oldest are missing.
- **Ported from `denchiuten/reader-rhizome`.** `src/components`, `src/lib` and `block.css` keep that repo's file names and formatting so a change there can be carried over by diffing. What differs on purpose:
  - `components/ui/dialog.tsx` and `ClimbYear.tsx`, because nothing in a block can fill the screen (see "Dialogs and full-screen views" in the guide).
  - `lib/reading.ts` reads dates and genres as the worker wrote them.
  - Details open the book's highlights in the same panel (`BookHighlights.tsx`) instead of the highlight graph, and reviews render as plain text.
- **Highlights view:** the book's page edge with one mark per highlight, placed by `Location` and scaled to the last highlight, because the book's own length isn't known in those units. A book with no highlights has no button. Neither does any book for a viewer who can't read Book Highlights; the SDK's docs say the rest of the block still loads then (`data_source_inaccessible`), which is **not yet checked** on a public page.
- **Climb the year** fills the window and draws back as the stack grows, so every book so far stays in view. All of that placing is `climbView` in `lib/climb.ts`, which depends on nothing in Notion.
- **Covers** are each page's cover, loaded from Bookwise's CloudFront host, two Amazon hosts and Readwise's S3 bucket under `network.fetch` grants. A workspace owner approves those once. Until then, books show the placeholder. In Climb the year, a book with no cover shows its title on its genre colour instead.
- **Look:** its own night-blue theme with bundled fonts, the same in light and dark Notion.
- `npm test` covers row mapping, highlights, genres and dialog placement. `?mock` renders invented books (`npm run dev:block`, then `/?mock`). **This repo is public: never commit real reading data**, including in the dev shell's `data/` folder.
- The worker moved to TypeScript 6 and ES2022 with the block, for the reason given in `partnerstack-sync/CLAUDE.md`.

## Relation to Readwise Highlights

**Readwise Highlights Library (New)** (database `fea91b07-11ac-8358-a88c-81f6a63df711`, data source `52791b07-11ac-8314-bade-07f8c9276aa2`, under *Dennis' Reading*) is written by Readwise's own Notion export: one page per document, highlights in the page body. This worker only writes its relation column. It replaced the original Readwise Highlights database (data source `2d791b07-11ac-814b-af18-000b6272383c`) on 2026-11-26, after that one was corrupted. If Readwise's export is ever pointed at another database, change `HIGHLIGHTS_DATA_SOURCE_ID` in `src/relink.ts` and re-point the relation as below.

- **`Highlights Page`** on Readwise Library is a two-way relation (the reverse column on Highlights is `Readwise Library`). It was **added by hand via the API on 2026-11-21, re-pointed at the new database on 2026-11-26, and is not in the worker schema**: declaring it would make it read-only, and a managed schema's relations can only target worker databases. Rebuilding the database from code won't recreate it. Re-add it with `PATCH /v1/data_sources/41f91b07-11ac-81d1-9128-000b796f69f2` (`relation` → the Highlights `data_source_id` above, `dual_property.synced_property_name: "Readwise Library"`), or with the Notion MCP's `update-data-source`: `ALTER COLUMN "Highlights Page" SET RELATION('<highlights data source>', DUAL 'Readwise Library')`. Re-targeting it clears every existing link; the next relink refills them.
- **Join** (`src/relink.ts`): only rows with a `Readwise ID` are considered. Each one's highlights record is refetched, and the join uses that record's ASIN against the one in the Highlights page's Amazon `URL` (`/gp/product/<ASIN>`). When that fails, it falls back to normalised title + author. This uses the highlights API's title and author, which are the same values Readwise's export writes, rather than the tracker's, which differ ("House of Morgan" vs "The House of Morgan"). On 2026-11-21 this linked 374 of 379 highlighted books (353 by ASIN, 21 by title + author), with every title verified. The 5 unlinked books have no page in Highlights because Readwise doesn't export them (0 highlights, or Readwise's own tutorial book).
- **Why it can't be done at deploy time:** we did not use a `type: "attached"` database, because deploys would migrate the schema of a database that Readwise's integration owns.
- **When it runs:** each sync cycle ends with `relink` calls. They run *after* the call that returned the upserts, because upserts only land once `execute` returns. Each call writes at most 120 rows, at 3 requests/second, and repeats until no row differs. It writes only rows whose relation differs from the match, so a steady-state run writes 0. It never clears a relation when no match exists, so a link added by hand to an unmatched book stays; a hand-made link on a *matched* book gets overwritten. Sync upserts leave the relation alone (checked by re-running after the first relink: 0 writes).

## Credentials

- `READWISE_API_TOKEN`: env var on the worker. Source: 1Password **chiuts** (personal) account, item `readwise-api`, field `credential`.
- `NOTION_API_TOKEN`: env var on the worker, used only by the relink step. Its value is the PAT below rather than the shared `notion-worker-automations` integration, because this one already has access to both databases (the parent page *Dennis' Reading* is shared with it).
- 1Password **work-flowers** account, item `notion-pat-dennis-readwise-library` (bot `dennis-readwise-library`): a work.flowers PAT with both Workers and public-API access. Besides the env var, it is the fallback for deploys (below) and for reading rows back.
- **Deploy with the saved `ntn` login:** `./scripts/deploy.sh readwise-sync`, which stops if that login is on another workspace. A routine deploy leaves the worker's env vars alone and needs nothing from 1Password. Each `op read` asks for an approval, so use the PAT only when the saved login doesn't work or is on a client's workspace, and run it all as one script:

  ```shell
  export NOTION_API_TOKEN=$(op read "op://Employee/notion-pat-dennis-readwise-library/credential" --account work-flowers.1password.com)
  export NOTION_WORKSPACE_ID=9607e18f-5d82-4842-8b96-ca0d32e66011
  ./scripts/deploy.sh readwise-sync
  ```
