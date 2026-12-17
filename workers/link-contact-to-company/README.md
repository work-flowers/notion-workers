# link-contact-to-company

Links a Contact to its Company from the contact's business email domain. It
replaced the Zapier Zap of the same name.

## Trigger

A Notion database automation on **Contacts** sends a webhook to
`onContactEmailUpdated` when a contact's Primary or Secondary Email changes.

Notion automations post a nested envelope, not a flat body. The edited page's
id is at `data.id` and its properties are under `data.properties`. The worker
resolves the contact by that id, so it acts on exactly the edited record even
when two contacts share an email. `extractContactPageId` in `src/index.ts` is
the reference parser that the repo root `CLAUDE.md` points to. A payload with
only an email is still accepted and resolved by looking the email up.

## What it does

1. Resolve the contact page (by page id, else by email lookup in Contacts).
2. Read the contact's emails from the page and pick the first business domain,
   skipping personal providers (Gmail, Outlook, Live, Yahoo, Hotmail, iCloud,
   me.com/mac.com, AOL, Proton, Apple private relay; listed in `src/personal.ts`
   and matched by domain, never by substring).
3. Find a Company whose Website's host is that domain, or a subdomain or parent
   of it (`eu.acme.com` site or `mail.acme.com` sender both match `acme.com`),
   or create one. Scheme, `www.` and path are ignored. Matching is by whole
   labels: before 2026-12-17 it was "Website contains domain", which linked
   `cal.com` senders to `thomsonmedical.com` and `me.com` to `income.com.sg`.
4. Add the company to the contact's `Related Company`, if it isn't already
   linked.

It queries the live Companies data source directly, so the old Zap's Zapier
Table lookup, stale-record handling and delay queue are gone.

## Setup

| Variable | Value |
|---|---|
| `NOTION_API_TOKEN` | integration with access to Contacts and Companies |
| `WEBHOOK_SECRET` | optional; when set, the automation must send it as an `X-Webhook-Token` or `Authorization: Bearer` header |

## Deploy

```shell
./scripts/deploy.sh link-contact-to-company   # from the repo root
```
