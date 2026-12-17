# Zapier Durables → Notion database (Worker sync)

Documents every **deployed Zapier Durable** in a Zapier account as a row in a
managed Notion database: metadata as properties, the Zap's README from the
account's Zap repo (for work.flowers,
[`work-flowers/zapier-sdk`](https://github.com/work-flowers/zapier-sdk)) as the
page body.

Feasibility notes and the empirical testing behind these design decisions live
in [`docs/zapier-durables-docs-worker.md`](../../docs/zapier-durables-docs-worker.md).

Three databases: **Zapier Zaps** (one row per deployed durable), **Zapier Zap
Runs** (one row per run, related back to its Zap) and **Zapier Daily Task
Usage** (estimated tasks per Zap per day), plus a **usage dashboard** custom
block over the last. Error triage tickets used to live here too and moved out
on 2026-10-03; see *Error triage* below.

**Portable.** Nothing in the code names a workspace, repo or database. The same
worker can be installed for a client who runs Next Gen Zaps: their repo and
People database are environment variables, and without them it documents the
Zaps from Zapier alone. See *Installing for a client* below.

## What it does

### `zapsSync` — incremental, daily

1. `listWorkflows()` (experimental Zapier SDK) — the row set is exactly what is
   deployed, so non-deployed repo directories and classic Code-step Zaps never
   appear.
2. `getWorkflow()` per durable for `current_version` — the only place
   `connections`, `dependencies` and `zapier_durable_version` are exposed.
   Plus, once per cycle, `listConnections` and one `getApp` per distinct app
   key, to resolve the `Apps` column.
3. GitHub, for each directory's `zap.json` and `README.md`.
4. The People database, to resolve the creator's Zapier id to a Notion person.

It runs **daily** (every 6 hours until 2026-12-05, cut to save Zapier tasks), and a cycle costs upstream calls only for durables that
have *changed*. Three caches in sync state, each keyed on an identity the cheap
listing calls already return:

- `versions`, keyed on `current_version_id`, skips `getWorkflow` — and with it
  the `listConnections` / `getApp` lookups — until the Zap is republished.
- `dirs`, keyed on each repo directory's tree sha, skips the `zap.json` and
  `README.md` reads until someone edits that directory.
- `rows`, a fingerprint of each row's properties as last emitted, skips the
  write itself when nothing moved.

So a quiet cycle is one execution and three calls (`listWorkflows`, the repo
listing, one People query) and emits nothing. A cycle after one republish pays
for, and writes, that one Zap. Measured on 2026-10-03: a quiet cycle is one
execution of ~10s writing 0 rows, against 8–10 executions and ~395s for every
daily cycle before. Every 7 days a cycle re-emits every row's
properties as a self-heal, at no upstream cost. A state reset costs one cold
cycle and nothing more.

**It is incremental, not replace, because replace mode throws state away.** The
platform resets a replace sync's state at the end of every cycle, so until
2026-10-03, when this was a replace sync, none of the caches above ever survived
to the next cycle. Every daily cycle was cold (8–10 executions, ~395s), and every
README body was re-sent daily, wiping hand-added blocks. Incremental mode keeps
state, but it also means nothing sweeps: the execution that completes a cycle
deletes, explicitly, any row whose workflow `listWorkflows` no longer returns.

A cold cycle is **spread over several executions**, walking repo directories
first and then any workflow no directory claimed. That pagination is not a
nicety: doing it all in one execution is what pushed this sync past the ~300s
timeout in August 2026, where it failed 325 times in a row. A timed-out handler
never commits its state, so without committable slices the memoisation above
could never take hold — every retry would be another cold start.

### `runsBackfill` / `runsDelta` — run history

`runsBackfill` (manual) walks all history, one page per execution chain.
`runsDelta` (daily) re-scans the recent window. Both write to **Zapier Zap
Runs**, and the `Zap` relation sets itself: it matches on the Zaps primary key,
which is `Workflow ID`.

Three things about `listWorkflowRuns` drive the design, all probed rather than
assumed:

- **`workflow` is required** — no account-wide listing, so every cycle makes at
  least one call per durable.
- **Only `pageSize` is honoured.** `limit`, `status`, `since` and `updatedAfter`
  are accepted and then silently ignored, each returning the full unfiltered
  set. There is no server-side date filter.
- **Rows come back newest-first**, which is what makes the previous point
  workable: the delta pages from the newest end and stops client-side.

A run also mutates after creation — `updated_at != created_at` on every row
observed, typically ~20s later as it reaches `finished`. So the delta re-scans a
one-hour overlap and re-upserts, rather than taking only strictly newer rows;
otherwise runs would freeze at whatever status they held mid-flight.

Measured against live data (211 runs across the nine durables deployed at the
time; the figures scale with run volume, not with this snapshot):

| Scenario | Rows emitted | API calls |
|---|---|---|
| Cold start, no watermarks | 211 | 9 |
| Warm, watermarks set | 12 | 9 |
| Watermarks 30 days stale | 211 (full recovery) | 9 |

**Both run syncs are incremental, not replace — deliberately.** The usual
backfill pattern uses replace mode so mark-and-sweep cleans up drift, but Zapier
ages runs out of its own history. A replace-mode pass would then delete exactly
the records this database exists to preserve. Nothing in either sync ever emits
a delete.

### Error triage — moved to a durable

Until 2026-10-03 an hourly `errorsDelta` sync here walked every durable's run
history and upserted **Zapier Error Triage** tickets. Zapier now emails the Zap
owner on every failed Code Zap run, so the
[`zapier-error-email-to-triage`](https://github.com/work-flowers/zapier-sdk/tree/main/zapier-error-email-to-triage)
durable builds tickets from those emails instead. The triage database was
detached from this worker (`ntn workers databases detach errors`) rather than
deleted, so its 57 historical tickets and their relations are intact. See
*Error triage (moved out)* in this worker's `CLAUDE.md`.

#### Run intensity — the operations journal

`getDurableRun` (keyed on `durable_run_id`, not the workflow run id) is the only
place Zapier exposes what a run *actually did*: an operations journal, one entry
per executed step or wait, each with its own `retry_count`, plus an execution
summary. It returns `output` in the same call, so four columns come from one
request:

| Column | Source |
|---|---|
| `Output` | the run's return value |
| `Operations` | executed operations — steps and waits |
| `Retries` | summed `retry_count` across operations |
| `Attempts` | `execution.summary.total_attempts` — whole-execution retries |

**This is the closest thing to a usage signal Zapier exposes**, and unlike the
Zaps database's static call-site counts it varies run to run:

| Zap | Ops per run (3 samples) | Static `Steps` |
|---|---|---|
| `enrich-contact-records` | 5, 4, 4 | 6 |
| `luma-guest-updated` | 2, 4, 2 | 7 |
| `luma-guest-registered` | 6, 6, 6 | 12 |

The gap is branching: a Zap with 6 step call sites runs 4–5 of them depending on
which path it takes. Zero operations is legitimate — a run can fail before any
step executes.

Run status is therefore up to a day stale, which is the trade for the lighter
cadence — failures are not, because Zapier's alert emails feed triage directly. The delta
caps the fetch at the newest 60 rows per durable and logs the
shortfall rather than passing silently. The **backfill fetches detail for every
row**, so a one-off re-run populates these columns across all history — at the
cost of one extra call and ~12 KB per run (26 KB observed), which is why it
takes a small page (25) one page at a time and spreads the work over more
executions. Everything but the counts and `output` is discarded.

`input` is **not** synced. It carries the whole trigger payload — up to ~10.6 KB,
and for the Notion-webhook durables it is full page objects including property
values. Mirroring that would duplicate CRM content into a second place for no
documentation value.

### `usageSync` and the usage dashboard — daily

Rebuilds the BigQuery task-usage dashboard inside Notion, without BigQuery or
Fivetran. Zapier bills a Next Gen Zap one task per app action and per
`sdk.fetch`; it publishes no per-run figure, so the sync **estimates** it:

1. `src/stepCosts.ts` reads each published version's `source_files` and counts
   the paid calls inside every `ctx.step` (Zapier Tables calls are free). It is
   a line-for-line port of the Fivetran connector's `step_costs.py`, with the
   same tests, so the two estimates agree.
2. For every run, the step journal (`getDurableRun`) says which steps ran and
   how each one ended. Zapier bills only calls that succeed, so a completed
   step counts its paid calls once (its earlier failed attempts were free) and
   a step that ended failed or exhausted counts 0. A bulk or batch call is one
   task, which is what step 1 counts. A step the source doesn't account for is
   counted under `Unmatched Steps` and, unless it failed, priced at 1 task
   (most steps make one paid call; pricing them at 0 let the estimate drift
   ~150 tasks under Zapier's count by 2026-12-17). Keep that count near zero by
   teaching `stepCosts.ts` the pattern, since a free step it can't read is
   overcounted.
3. Runs are added up per Zap per calendar day, in `USAGE_TIME_ZONE`, into one
   row per day per Zap. The key is `<day>/<workflow id>`.

Each cycle walks every durable's runs newest first, down to where the last
cycle stopped (a per-Zap mark in sync state), so a run is read once. Runs from
the last 15 minutes wait for the next cycle, so they have settled. The first
cycle reads `USAGE_HISTORY_DAYS` back (default 35). Like the run syncs it is
incremental and never sweeps: Zapier ages runs out, and the days must stay.

It walks separately from `runsDelta` because the delta caps journal reads per
durable, and an estimate needs every run's journal. The workflow API reads are
free of Zapier tasks (checked through the Fivetran connector on 2026-12-05);
they cost only this worker's executions.

**The dashboard** (`blocks/usage-dashboard`, custom block `usageDashboard`)
binds three data sources: the usage database, the Zaps database (for names
and on/off state; a click on a Zap name opens its row there in a side peek) and a **Usage log** you create by hand. It shows the
current billing period's total and projection, the last 7 days' rate, budget
left a day, a running total against the previous period and an even pace to
plan, daily bars with a click-to-open breakdown, what rose and fell, tasks per
run, runs per day, a per-Zap table, Zapier's own readings against the estimate,
and dated notes. Readings and notes can be added from the block. Every chart
shows the day's figures in a tooltip on hover.

Add it as a block on a page (type `/` and pick it), not as a custom view on a
database: a view binds only its own database, so the other two sources stay
unbound and the dashboard has nothing to load.

The Usage log is an ordinary database with these columns:

| Column | Type | Use |
|---|---|---|
| Note | Title | What happened, or a label for the reading |
| Date | Date | The note's day, the reading's day, or the day a plan starts |
| Type | Select: `Note`, `Reading`, `Plan` | |
| Next Gen Zap tasks | Number | A reading: Zapier's NGZ figure for the period to date |
| All tasks | Number | A reading: Zapier's figure for everything |
| Plan tasks | Number | A plan: tasks included per billing period |

The newest `Plan` row sets the plan, and its date's day of the month is the
billing day. Without one, periods run by calendar month with no budget.

The block reads in 7-day windows (a query returns at most 999 rows), so a
period and its predecessor take about ten queries. Develop it outside Notion
with `npm run dev:block --workspace=notion-worker-zapier-durables-docs` and
open `/?mock` (add `&theme=dark`).

## Design decisions worth knowing

- **Join on `workflow_id` from `zap.json`**, not on names and not on the
  `// Source of truth:` header (missing from three directories).
  `luma-event-to-notion/zap.json` uses a `deployments[]` array — one directory,
  two workflows — so both rows share one README body.
- **`trigger_url` is never synced.** It embeds a secret token. The synced link
  is `https://zapier.com/durables-editor/<workflow-id>`.
- **Explicit deletes with a non-empty guard.** The completing execution deletes
  rows whose workflow is gone, but an empty `listWorkflows` is far more likely
  to be an upstream blip than a genuine "all Zaps deleted", so the sync throws
  rather than deleting every row.
- **`Creator ID` sits next to `Creator`.** Only Dennis's People record has a
  `Zapier User ID` so far; keeping the raw id visible makes an unresolved
  creator obvious rather than silently blank. The lookup returns an *email*
  because `Builder.people()` takes email addresses.
- **`Connections` and `Apps` are multi-selects.** `Connections` holds the alias
  each connection is bound to in the source (`notion_wf`, `apollo`); `Apps`
  holds the apps the durable actually touches, which has no single source
  field — `current_version.app_versions` is null on every workflow, so it is
  assembled from the trigger's `selected_api` plus the `app_key` of every bound
  connection, then resolved to display titles via `getApp` (a private app's key
  is `App243984CLIAPI`, whose title is "Ninjapear (Unofficial)"). Both lookups
  are cached for the whole cycle.

  **The declared options in `src/options.ts` are the whole allowed set, not
  seeds.** Verified 2026-07-26: the platform *silently drops* a multi-select
  value that is not a declared option — no error, the cell is just written
  empty. `gmail-attachments-to-drive-by-type` synced with both columns blank for
  exactly this reason. So **a new app or connection alias needs a code change
  and a deploy**; `assertDeclared` logs the offending value so the next one shows
  up in the run logs rather than as a mystery blank cell. Colours are per app,
  and a connection alias takes the colour of the app it binds, so `apollo` and
  `Apollo` read as a pair.
- **`Steps` and `Action Call Sites` are complexity, not usage.** They count
  *call sites* — places in the source where a call is written — off
  `current_version.source_files`, so they cost no extra API call. A `ctx.step()`
  inside a loop is one call site and N executions, and a step usually wraps one
  or more actions, so the two columns nest and must not be summed. Zapier
  exposes no per-run task or step counts, so there is nothing better to derive
  usage from; treat these as "which Zaps are heavy", not as billing.
- **The content hash covers the page body alone.** `pageContentMarkdown`
  replaces the *entire* page body, and that includes anything a person added by
  hand — verified 2026-07-26: an appended block is wiped and a child page is
  moved to trash. So the body must be re-sent as rarely as possible. Hashing
  every field meant any property change re-sent it, and `Updated` moves whenever
  the Zap is edited, so hand-added blocks rarely survived a day. Keyed on the
  body, they survive until the README itself changes. (Until 2026-10-03 that
  protection only held *within* a cycle — see the `zapsSync` section.)

## Markdown handling

Notion's markdown conversion was tested empirically rather than assumed. Mermaid
fences are verbatim (`<br/>` is fine), pipe tables convert to real Notion
tables, and code spans, bold and links inside cells become genuine annotations.

Three real defects are fixed in `src/markdown.ts`; see its header comments for
the tested behaviour and the alternatives that were rejected. All three share
one root cause: **Notion makes one block per source line.**

**Soft line wraps.** A hard-wrapped README paragraph arrives as a stack of
one-line paragraph blocks, and the blank line between two paragraphs is lost
entirely; list continuations split off from their item. Standard Markdown treats
a single newline inside a paragraph as a soft wrap, so paragraphs and list items
are reflowed onto one line each. Headings, rules, table markup, raw HTML and
indented code are never reflowed. On `enrich-contact-records` this takes 178
source lines to 135.

**Escaped pipes in tables.** `\|` inside a cell splits the cell, drops content
and shifts every later column. All five READMEs with tables contain exactly one.
Only affected tables are re-emitted as native table XML, where a literal `|` is
safe.

**Blockquotes.** Notion turns *every* `>` line into its own quote block, so a
soft-wrapped paragraph shatters into a stack of one-line bars, a bare `>`
renders as a visible "Empty quote", and a fenced code block inside a quote is
destroyed — the ``` collapses to an escaped backtick and the code becomes
quoted prose.

A whole quote is therefore collapsed onto **one `>` line**, with its internal
structure carried by `<br>`: a single break between logical lines, a double
between paragraphs. That renders as one quote block rather than a stack.
`<br>` is a real line break, not literal text — the serializer round-trips
literal markup escaped (`\<br\>`, `&lt;br&gt;`) and parsed markup bare, and a
bare `<br>` stays bare. Two trailing spaces and a backslash line break were both
tested and rejected: the first collapses back to separate lines, the second is
escaped to visible text.

Fenced code is lifted out of the quote to top level, since Notion cannot nest a
code block in a quote. Six of the READMEs use blockquotes;
`internal-user-ids-to-table-and-notion` was worst hit, with 4 bare separators
and 4 fences inside quotes — its five quote blocks collapse to two.

## Adding your own content to a Zap page

**Don't — it will be lost when the README changes.** The page body belongs to
the sync. Tested: an appended block is deleted and a child page is trashed the
next time the body is written.

The hash change above means that only happens when the README itself changes
rather than on every property update, so notes can survive a while. But nothing
inside a synced page is safe long term. Put durable commentary in the README
itself (it is the source of truth and syncs automatically), or in a separate
page that links to the Zap row rather than living inside it.

## Configuration

Only the Zapier Code Workflows calls go through Zapier. Notion and GitHub are
called directly, because every `sdk.fetch` through a Zapier connection bills one
Zapier task (Dec 2026).

- `NOTION_API_TOKEN`: the shared `notion-worker-automations` integration, which
  must be shared with the People database (the creator lookup reads it).
- `GITHUB_TOKEN` (optional, recommended): a fine-grained PAT with read-only
  Contents on the `ZAP_DOCS_REPO` repo. Without it the two listing calls per
  execution run anonymously at 60/hour per (shared) egress IP; file reads go to
  raw.githubusercontent.com and need no token while the repo is public.

```shell
ntn workers env set NOTION_API_TOKEN=ntn_xxx
ntn workers env set GITHUB_TOKEN=github_pat_xxx
ntn workers env set ZAPIER_CLIENT_ID=xxx
ntn workers env set ZAPIER_CLIENT_SECRET=xxx
```

Per-install settings. **None has a default**, so one install can never read
another's repo or workspace:

| Variable | Without it | work.flowers value |
|---|---|---|
| `ZAP_DOCS_REPO` | No README bodies or GitHub URLs; Zaps come from Zapier alone | `work-flowers/zapier-sdk` |
| `PEOPLE_DATA_SOURCE_ID` | `Creator` stays empty (`Creator ID` still shows) | `a0791b07-11ac-8364-9113-07ea21165718` |
| `USAGE_TIME_ZONE` | Days are counted in UTC | `Asia/Singapore` |
| `USAGE_HISTORY_DAYS` | The first usage cycle reads 35 days | (default) |

The People data source needs a `Zapier User ID` text column and a `Person`
people column. Changing `USAGE_TIME_ZONE` later rebuilds the usage history
from what Zapier still holds, and so does a deploy that bumps
`RUN_PRICING_VERSION` in `src/usage.ts` (a change to how a run is priced).
Rows older than `USAGE_HISTORY_DAYS` keep their old figures, and the oldest
rebuilt day is partial, since the walk starts partway through it.

### Installing for a client

1. A Zapier client credential for the client's account (`ZAPIER_CLIENT_ID`,
   `ZAPIER_CLIENT_SECRET`), and their Zap repo in `ZAP_DOCS_REPO` if they have
   one (one repo per client, from `zapier-durables-template`).
2. Copy this worker into the client's own workers repo and deploy it from
   there, with its own `workers.json` (never copy ours). This repo's
   `deploy.sh` only deploys into work.flowers. Set the variables above.
3. Trigger `zapsSync`, `runsBackfill` and `usageSync` once.
4. Create the Usage log database with a `Plan` row, add the
   `usageDashboard` block to a page and bind its three sources.

**One gap for clients:** the `Apps` and `Connections` multi-select options in
`src/options.ts` are workFlowers' apps and aliases, and Notion silently drops a
value that isn't declared. A client's own apps show as blank cells (with a
warning in the run logs) until they are added there.

> **`@zapier/zapier-sdk` is pinned to `^0.91.0` on purpose.** The Code Workflows
> methods do not exist in `0.53.x` (what most of this repo pins), and `1.x`
> removes the `./experimental` export entirely.

## Develop

```shell
npm run check --workspace=notion-worker-zapier-durables-docs
npm test --workspace=notion-worker-zapier-durables-docs
npm run build:block --workspace=notion-worker-zapier-durables-docs
```

## Deploy

Use the script rather than a bare `ntn workers deploy` — the script resolves the
repo root from its own path, so it works from any directory:

```shell
./scripts/deploy.sh zapier-durables-docs          # from the repo root
../../scripts/deploy.sh zapier-durables-docs      # from this worker directory
```

The `ntn workers sync ...` commands below must run **inside** this worker
directory — `ntn` finds `workers.json` by walking up from the CWD.

Then preview before letting anything write:

```shell
ntn workers sync trigger zapsSync    --preview
ntn workers sync trigger runsDelta   --preview
ntn workers sync trigger usageSync   --preview
```

> Preview renders **properties only** — page content is never shown, so an empty
> body in a preview is not a bug. Verified against `api-changelog-sync`, which
> definitely writes bodies and previews the same way.

Run history needs one manual backfill before the delta is meaningful.
The backfill also populates `Output`/`Operations`/`Retries`/`Attempts` on every
historical row, so re-run it after a deploy that adds those columns:

```shell
ntn workers sync trigger runsBackfill
```

To redo it from scratch:

```shell
ntn workers sync state reset runsBackfill && ntn workers sync trigger runsBackfill
```

