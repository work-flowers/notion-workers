# enrich-contact-records

Fills in a Notion Contact from LinkedIn and Apollo: work email, job title, bio, city,
country, LinkedIn URL, and the profile photo as page icon and cover. When neither source
knows the person's LinkedIn profile, it searches LinkedIn by name and company, and either
fills the profile in (one clear match) or lists up to 3 candidates in `Enrichment Notes`.

A port of the [`enrich-contact-records` Zap](https://github.com/work-flowers/zapier-sdk/tree/main/enrich-contact-records)
(as of zapier-sdk PR 429) with the same rules. The Zap cost ~300 Zapier tasks a month
(every HarvestAPI, Apollo and Notion call was a task); here every call is a direct request
with our own keys, so a run costs no Zapier tasks, only Notion Worker credits plus the
vendors' own per-call fees, which the Zap paid too. **The Zap's README stays the long-form
spec**: why each rule exists, its incidents and verified cases.

## Triggers

Two webhooks, both on **Contacts**:

| Webhook | Sent by | Behaviour |
|---|---|---|
| `onContactEvent` | Database automations: **Page added**, and **Linkedin edited** → Send webhook | Automatic run: skipped when the contact has no Primary Email and no LinkedIn URL, or when the edit is this Worker's own write coming back; writes nothing when it finds nothing new |
| `onEnrichButton` | The **Enrich** button property → Send webhook | Always runs, always records its outcome in `Enrichment Notes`, opening with an @mention of whoever pressed it (`source.user_id`) |

URLs: `ntn workers webhooks list` from this directory. Which properties the automation
sends doesn't matter: only `data.id` is read, and the page is read fresh (a read is free
here, and automation payloads leave out property-restricted fields anyway).

Notion sends an empty delivery when an automation or button is set up; it is skipped. A
non-empty payload with no page id throws.

## Flow

```mermaid
flowchart TD
    A(["Contact added / Linkedin edited<br/>or Enrich button"]) --> R["Read the contact page"]
    R --> T{"In trash?"}
    T -- yes --> S0(["Skip"])
    T -- no --> EC{"Echo of our own write?<br/>(automatic run, last edit by this<br/>Worker's bot within 5 min of<br/>Last Enriched)"}
    EC -- yes --> S1(["Skip, no lookups"])
    EC -- no --> NI{"Automatic run with no<br/>Primary Email and no LinkedIn?"}
    NI -- yes --> S2(["Skip, no lookups"])
    NI -- no --> L{"LinkedIn URL?"}
    L -- yes --> H["HarvestAPI profile<br/>(email finder on)"]
    H -- "verified email" --> W
    H -- "no verified email,<br/>work Primary already" --> W
    H -- "otherwise" --> AP
    L -- no --> AP["Apollo people/match"]
    AP --> CO{"Apollo match corroborated?"}
    CO -- "no" --> STRIP["Drop its URL + photo;<br/>address to Path U"] --> NS
    CO -- "yes, has a URL and<br/>contact had none" --> HO["HarvestAPI with Apollo's URL<br/>(handoff)"] --> W
    CO -- "yes / no match" --> NS{"Still no LinkedIn URL?"}
    NS -- no --> W
    NS -- "yes, with a name<br/>and a company" --> Q["HarvestAPI profile search<br/>by first + last name"]
    Q -- "exactly one hit at the<br/>contact's company" --> HL["HarvestAPI profile lookup"]
    HL -- "profile confirms<br/>the company" --> W
    HL -- "it doesn't" --> C["Candidate link"]
    Q -- "none / several" --> C["Up to 3 candidate links"]
    C --> W
    W{"Anything to write?<br/>(changed property, photo, Path U<br/>address, candidates, or button)"}
    W -- no --> S3(["Done, no write"])
    W -- yes --> PH["Import photo into Notion<br/>(silhouette filtered)"] --> P["One silent PATCH: properties,<br/>Last Enriched, Enrichment Notes,<br/>icon + cover"]
```

## Rules (unchanged from the Zap)

HarvestAPI first when there is a LinkedIn URL; Apollo as the fallback, skipped when a work
Primary means it could only add a Secondary; the HarvestAPI handoff on Apollo's URL; identity
corroboration before any address is written (Path U names an uncorroborated one in the
notes); the email paths D / G / G-promote; names only fill blanks; `Linkedin` written only
on a real slug change; the photo imported (never linked) with LinkedIn's silhouette
filtered by host and by content; select values without commas and ISO country names
mapped; one PATCH per run; no write when an automatic run finds nothing new. All in
`src/rules.ts` and `src/enrich.ts`, ported line for line.

## LinkedIn name search (new)

When a run ends with no LinkedIn URL at all, and the contact has a first and last name
and a company (the `Company Name` rollup, or the company domain), HarvestAPI's profile
search is asked for the name. A hit counts when its name matches and its current position
names the company (legal forms like "Inc." and "Pte Ltd" ignored). Then:

- **exactly one hit at the company:** its full profile is looked up (with the email
  finder), and if the profile agrees (current employer's website is the contact's domain,
  or its current company names the company), the URL is written and the run enriches from
  it. The address still has to pass identity corroboration like any other;
- **otherwise:** up to 3 hits (company matches first) go into `Enrichment Notes` as links,
  and nothing identity-bearing is written. Pasting the right one into `Linkedin` re-runs
  enrichment through the automation.

An automatic run that finds only candidates still writes the notes, so they're seen.
Search shape: see "Unverified" below.

## What the port changed

- **No Zapier.** HarvestAPI and Apollo are called directly (`src/sources.ts`). Their keys
  are brokered credentials (`worker.credential` in `src/index.ts`): the Workers service
  adds the key header to requests for the vendor's domain, so the keys never enter the
  Worker runtime. Notion is called with the shared `notion-worker-automations`
  integration, so the echo test compares against that integration's bot (read once per
  run from `GET /v1/users/me`) instead of the Zap's hardcoded Zapier bot id.
- **Fresh page read.** The Zap built the contact from its trigger payload to save a task;
  the Worker reads the page (with its `Domain` and `Company Name` rollups).
- **No email Table write.** The Zap upserted each new address into the email → contact
  Zapier Table itself. The Worker leaves that to
  [`contact-emails-to-zapier-table`](https://github.com/work-flowers/zapier-sdk/tree/main/contact-emails-to-zapier-table),
  which the Primary/Secondary Email edit fires anyway (Notion automations still fire on
  silent writes). Check on the first live run that the Table row appears.
- **No 30 s action limit.** The Zap retried a HarvestAPI lookup once when Zapier killed it
  at 30 s; here the request simply has a 60 s timeout.
- **A same-address Primary is no change.** The Zap counted re-setting the Primary it
  already had as "something new" and so wrote on every such run; the Worker doesn't.
- **Silent writes, except with a mention.** The PATCH sends `notifications: { mode: "silent" }`,
  except on a button press, whose notes @mention the person who pressed it: `silent`
  [also suppresses alerts for @mentions](https://developers.notion.com/reference/patch-page).
  A normal write also notifies anyone following the contact page. If Notion refuses the
  mention, the write is retried without it (and silently).
- **Dry run.** `{"data":{"id":"<page id>"},"dryRun":true}` to either webhook runs every
  lookup and logs the PATCH it would send and the photo it would import, writing nothing.

## Unverified (check on the first dry runs)

Written from a cloud session that couldn't reach HarvestAPI's docs or API, so these are
taken from third-party references and coded defensively:

- `GET https://api.harvest-api.com/linkedin/profile?url=…&findEmail=true&skipSmtp=false`
  with `X-API-Key`; the row read from `element`, `data[0]` or `data`. The Zap's private
  Zapier app calls the same API, so the row fields match the Zap's live capture.
- `GET /linkedin/profile-search?firstName&lastName&search=<company>`; hits read from
  `elements` or `data`, company text from any of `position`, `headline`,
  `currentPositions[].companyName`, `experience[]`. HarvestAPI warns that name searches
  can return anonymised "LinkedIn Member" hits, which are ignored.
- `HARVESTAPI_BASE_URL` overrides the host if HarvestAPI has moved (its newer docs show
  `api.harvestapi.io`).
- Notion publishes no time limit for a webhook run. A run makes at most three HarvestAPI
  calls (lookup, search, lookup); the log line gives each run's duration.

## Cost

0 Zapier tasks. Notion Worker credits: the merge Worker uses ~0.2-0.4 credits a run;
enrichment waits on HarvestAPI for longer, so expect a little more, at ~130 runs a month
well under $1. Check with `ntn workers usage --json`. Vendor fees are as before (Apollo
credits per match; HarvestAPI per lookup), plus one HarvestAPI search per contact that
ends a run without a LinkedIn URL.

## Setup

```bash
npm install                                   # from the repo root
./scripts/deploy.sh enrich-contact-records
cd workers/enrich-contact-records
ntn workers env set NOTION_API_TOKEN=...      # notion-worker-automations integration
ntn workers env set APOLLO_API_KEY=...        # Apollo master key (brokered credential)
ntn workers env set HARVESTAPI_API_KEY=...    # HarvestAPI key (brokered credential)
ntn workers webhooks list                     # URLs for the automations and button
```

The integration must be shared with Contacts and Companies (the rollups read through
Companies). It already is, for `merge-duplicate-contacts`.

## Testing

```bash
npm test --workspace=notion-worker-enrich-contact-records   # offline, fakes for all three APIs
curl -X POST -H 'Content-Type: application/json' \
  --data '{"data":{"id":"<contact page id>"},"dryRun":true}' "<onEnrichButton URL>"
ntn workers runs list   # then: ntn workers runs logs <runId>
```

A dry run spends Apollo and HarvestAPI credits but writes nothing to Notion. Cloud
sessions can't reach the webhook host; send it from a Mac.

A live run on a real contact also fires, through its Primary/Secondary Email and
`Linkedin` edits: `contact-emails-to-zapier-table` (Table writes, free) and this Worker's
own `Linkedin edited` automation (skipped as an echo). See the project's test-record rules
before creating a throwaway contact: a new Contact fires every Contacts "page added"
watcher.
