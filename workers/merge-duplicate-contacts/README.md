# merge-duplicate-contacts

Merges a Notion Contact into the record its `Duplicate of` relation points at, then moves
the merged-away record to Notion's trash. Nothing is ever permanently deleted.

A port of the [`merge-duplicate-contacts` Zap](https://github.com/work-flowers/zapier-sdk/tree/main/merge-duplicate-contacts)
with the same behaviour. That Zap cost 5 to 9 Zapier tasks per merge (every Notion call
through `sdk.fetch` is a task); here the same calls are plain REST requests from the Worker,
so a merge costs no Zapier tasks, only a sliver of Notion Worker credits (see Cost).
The Zap's README stays the long-form spec: why it replaced the Contact Merger agent, the
history of each rule, and its verified cases.

## Trigger

Notion database automation on **Contacts**: `Duplicate of` **edited** → Send webhook to
`onDuplicateOfSet`. Get the URL with `ntn workers webhooks list` from this directory.
Which properties the automation sends doesn't matter: the Worker reads only `data.id` and
then reads both pages fresh.

Notion sends an empty delivery when the automation is first configured; it is skipped (by
value, not key name: `{"name":"","querystring":{}}` is empty too). A non-empty payload with
no page id throws, so a payload change can't pass for "nothing happened".

## Flow

```mermaid
flowchart TD
    A(["Duplicate of edited"]) --> B["Read source page"]
    B --> C{"In trash?"}
    C -- yes --> Z(["No-op"])
    C -- no --> D{"Duplicate of:<br/>exactly one other page?"}
    D -- no --> Z
    D -- yes --> E["Read target page"]
    E --> F{"Target in trash?"}
    F -- yes --> Z
    F -- no --> G{"Target points back<br/>at source?"}
    G -- yes --> H["Comment: mutual,<br/>no survivor"] --> Y(["Nothing copied"])
    G -- no --> I{"Different LinkedIn<br/>profiles?"}
    I -- yes --> J["Comment: two<br/>different people"] --> Y
    I -- no --> Q{"Integration can read every<br/>related database?"}
    Q -- no --> X(["Fail the run,<br/>nothing written"])
    Q -- yes --> L["PATCH target:<br/>fill empties, OR checkboxes,<br/>UNION multi-values"]
    L --> R["Relations over 100:<br/>link from each related<br/>page's reverse side"]
    R --> P{"Source has page content,<br/>is older than target, or a<br/>link could not be added?"}
    P -- no --> M["Comment on source:<br/>what was copied"] --> T(["Move source to trash"])
    P -- yes --> M2["Comment on source:<br/>what was copied, why kept"] --> N(["Source left in place"])
```

## Rules (unchanged from the Zap)

- **When it merges:** `Duplicate of` is set only by a person, so it is the decision. Two
  different LinkedIn profiles decline it, with a comment. Anything else merges.
- **Copy rules:** scalars fill an empty target and never overwrite; checkboxes OR;
  multi-select, people and relations UNION; `Owner` and `Contact Form` (one-entry
  properties, `ONE_ENTRY_PROPERTIES`) fill an empty target with one entry; the source's
  `Primary Email` is added to the target's `Secondary Email`; `Duplicate of`, `Duplicated
  by`, `Possible duplicate of` and `Possible duplicates` are never copied.
- **Relations:** read in full (paged past 25). A union over Notion's 100-per-write limit is
  linked from each related page's reverse side instead, up to 10 links a merge
  (`MAX_REVERSE_LINKS`); over that, nothing is linked that way and the source stays.
- **The source is trashed** after a comment saying what was copied, unless it has page
  content, it is older than the target, or a relation couldn't be fully copied. Then it is
  left in place and the comment says why.
- **One comment per (source, target, outcome)**, with the same `[merge-duplicate-contacts:…]`
  marker the Zap used, so a pair the Zap already commented on isn't commented twice.

## What the port changed

- **Retries.** The Zap's `ctx.step` retries are now a retry loop on 429/5xx in
  `src/notion.ts`. A 4xx is never retried, so Notion's own message reaches the run log.
  If a run fails anyway, the platform redelivers the webhook, and every write replays
  safely: unions and fills land in the same state, comments are once per outcome, and an
  already-trashed source reads as done.
- **No re-reads.** The run plans from the pages it just read. The Zap re-read both inside
  its merge step only so a step retry couldn't patch from stale state.
- **Access check.** Notion leaves links to pages an integration can't see out of a page
  read, so a union on such a relation could drop links. Before writing, the Worker checks
  it can read every database a Contacts relation points at, and fails the run, writing
  nothing, if it can't. The Zap's Zapier connection could see them all.
- **Silent writes.** Page writes send `notifications: { mode: "silent" }` like every
  Worker here. Database automations and integration webhooks still fire.

## Downstream: the email Table

Two things in [`contact-emails-to-zapier-table`](https://github.com/work-flowers/zapier-sdk/tree/main/contact-emails-to-zapier-table)
depend on this merge, and both are driven by Notion, not by who made the edit:

- the `Secondary Email` edit the union produces fires its Contacts email automation, and
- trashing the source fires the `page.deleted` integration webhook, which hands the
  source's addresses to the survivor (read off the trashed page's `Duplicate of`).

## Setup

```bash
npm install                      # from the repo root
./scripts/deploy.sh merge-duplicate-contacts
ntn workers env set NOTION_API_TOKEN=...   # notion-worker-automations integration
ntn workers webhooks list        # URL for the Contacts automation
```

The `notion-worker-automations` integration (1Password item of that name, field
`credential`) must be shared with Contacts and every database a Contacts relation points
at: Companies, Deals, Meeting Notes, Emails, Event attendees, Partner Leads, Newsletter
Engagement, Customer Reviews, Signed Legal Agreements, Memories and the Contact Form
responses. The access check names any that are missing.

## Testing

```bash
npm test --workspace=notion-worker-merge-duplicate-contacts   # offline, fake Notion
curl -X POST -H 'Content-Type: application/json' \
  --data '{"dryRun":true,"pageId":"<contact page id>"}' "<webhook URL>"
ntn workers runs list   # then: ntn workers runs logs <runId>
```

A `dryRun` POST is read-only: it runs the whole decision and plan against real pages
(including the access check) and returns the patch it would send and whether the source
would be trashed, in the run log, without writing anything. Cloud
sessions can't reach the webhook host, so send it from a Mac. A live test means setting `Duplicate of` on a
throwaway contact; check first what else that contact sets off (other Zaps, automations
and Workers on Contacts).

## Cost

No Zapier tasks. Notion Worker credits are $0.01 each and track run time; a merge is
about 10 to 20 REST calls in a few seconds. The first live merge (2026-12-12) ran in about
5 seconds and cost roughly 0.2 to 0.4 credits (usage figures lag, so that is a range).
The Zap it replaced spent about 60 tasks a week. Re-measure with `ntn workers usage`
from this directory.
