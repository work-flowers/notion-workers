# crm-template-desk

The **CRM Desk** custom block (Contacts, Companies, Deals tabs, stage gating,
pre-filtered contact picker, linked meetings and emails), cut down to fit the
**workFlowers CRM Template** — the Notion Marketplace template under
*Company Home / Notion Marketplace Templates*.

It is a copy of [`crm-deal-desk`](../crm-deal-desk/), which stays bound to the
live workFlowers CRM and is unchanged. Read that worker's README for how the
block works (the rules, the board drag, list filters, the 999-row windows,
linked activity, `?mock`). This file only records what differs.

## Why a separate worker

- The live block declares FX Rates, Deal Currency, Referred by, Lead Source,
  meeting and email summaries, and a **Declined** stage. The template has none
  of them. Since custom-blocks 0.6, a status filter that names an option the
  property lacks fails up front, so the live block's closed-deals window would
  error on the template's `Deal Stage` (no Declined), not just degrade.
- A variant inside `crm-deal-desk` would mean redeploying the live block for
  every template change, and a manifest change prompts every instance to remap.
  A separate worker keeps the two independent.
- The cost is duplicated source. Fixes to the shared logic (`rules.ts`,
  `records.ts`, `linked*.ts`, the components) have to be ported by hand.

## What was cut, and what was added

| | crm-deal-desk (live CRM) | crm-template-desk |
|---|---|---|
| Data sources | Deals, Companies, Contacts, FX Rates, Meeting Notes, Emails | Deals, Companies, Contacts, Meetings, Emails |
| Currency | Deal Currency relation, pipeline converted to SGD | none: values are summed as they are, no currency label |
| Stages | Lead → In signing, Closed Won, Closed Lost, Declined | the same without Declined |
| Deal fields | + Referred by | + **Next action**, **Follow-up date** (the template's "Start here" steps) |
| Contact fields | + Lead Source (field and list filter) | no lead source |
| Meetings / Emails | title, date, type/sender, summary | title, date, type/sender (the template has no summary) |

**Portable on purpose.** The template gets duplicated into other workspaces, so
the block hardcodes no data source, page or user ids, and no workspace
currency or locale. Each key's description in the config panel names the
template property it expects.

## Binding checklist

Insert it as a **custom block on the template page** (not a database view: it
needs five data sources). Then map:

**deals** (Deals) — `name`→Deal Name · `stage`→Deal Stage · `dealType`→Type ·
`value`→Value · `probability`→Probability · `expectedClose`→Expected Close ·
`actualClose`→Actual Close · `company`→Company · `contact`→Contact ·
`lostReason`→Lost Reason · `nextAction`→Next action · `followUp`→Follow-up date ·
`description`→Description · `owner`→Owner · `meetingNotes`→Meetings ·
`emails`→Emails

**companies** (Companies) — `name`→Company Name · `website`→Website ·
`description`→Description · `industry`→Industry · `size`→Size ·
`country`→Country · `contacts`→Contacts · `deals`→Deals ·
`meetingNotes`→Meetings · `emails`→Emails

**contacts** (Contacts) — `name`→Name · `firstName`→First Name ·
`lastName`→Last Name · `jobTitle`→Job Title · `email`→Primary Email ·
`phone`→Primary Phone · `linkedin`→Linkedin · `note`→Note ·
`country`→Country · `owner`→Owner · `company`→Related Company ·
`deals`→Deals · `meetingNotes`→Meetings · `emails`→Emails

**meetingNotes** (Meetings) — `title`→Title · `date`→Date · `type`→Type

**emails** (Emails) — `title`→Subject · `date`→Date Received · `from`→From

The Meetings and Emails bindings are needed for the linked panels: custom-blocks
0.8 only reads pages a binding covers.

## Rules

As in `crm-deal-desk`, minus Declined:

| Stage | Requires |
|---|---|
| Lead | a name |
| Proposal | + company, contact, type, value > 0 |
| Negotiation / In signing | + expected close date |
| Closed Won | name, company, contact, type, value > 0 |
| Closed Lost | name, company, **lost reason** |

Next action and Follow-up date are optional and never gate a stage.

The template has no automation stamping **Actual Close**, so it stays blank
unless someone sets it in Notion; the block shows it read-only and never asks
for it, same as the live block.

## Running it

```bash
npm run dev:block --workspace=notion-worker-crm-template-desk   # then open /?mock
npm run check --workspace=notion-worker-crm-template-desk
npm test --workspace=notion-worker-crm-template-desk
./scripts/deploy.sh crm-template-desk                            # from the repo root
```

The `?mock` fixture is the same fictional CRM as `crm-deal-desk`'s, with types,
sizes and countries mapped onto the template's options.
