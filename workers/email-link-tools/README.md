# email-link-tools

A [Notion Worker](https://developers.notion.com/workers) with one tool, `linkEmail`, for **Dennis' Email Sync Agent** (the Custom Agent that files a labelled Gmail thread as a page in the **Emails** database). After the agent creates the page, it calls `linkEmail` once and the tool links the email to the CRM deterministically: no inference, no Zapier tasks.

It replaces what the [`email-db-updates`](https://github.com/work-flowers/zapier-sdk/tree/main/email-db-updates) Zap does after an Emails page is created. The Zap had to read the Mail block through Notion MCP (it isn't in the public API) and classify unknown addresses with AI by Zapier. The agent already has the thread open, so it passes the headers and makes the one judgement call itself: which unknown addresses are real people, and their names.

No syncs, webhooks or databases. Every read and write uses the Notion token the platform supplies with the agent's own permissions, except one: agent tokens can't list users (`403 Workflow tokens cannot list users`, first live run 2026-12-16), so Internal Recipients needs `USERS_API_TOKEN` on the worker, an integration token with the *read user information including email addresses* capability:

```shell
ntn workers env set USERS_API_TOKEN="$(op read --account work-flowers.1password.com 'op://Employee/notion-worker-automations/credential')"
```

Without it the call still succeeds, leaves Internal Recipients alone, and says so in `warnings`.

## What `linkEmail` does

```mermaid
flowchart TD
  A["Agent: linkEmail(pageId, from, to, cc, people)"] --> B{"Page is in Emails?"}
  B -- no --> X(["fail, nothing written"])
  B -- yes --> C["Parse addresses from From / To / Cc"]
  C --> D["@work.flowers → workspace members<br/>(users.list) → Internal Recipients"]
  C --> E["Drop Email Blocklist matches"]
  E --> F{"Contact with this Primary<br/>or Secondary Email?"}
  F -- yes --> G["Link it"]
  F -- "no, and in people" --> H["Company by domain: none for personal;<br/>first Website match; else create one"]
  H --> I["Create Contact from template<br/>(name, Primary Email, Related Company)"]
  F -- "no, not in people" --> S(["skipped: not_a_person"])
  G --> J["Read each existing contact:<br/>Related Company + Deals"]
  I --> K
  J --> K["Read candidate deals; keep open ones"]
  K --> P["ONE silent PATCH: From, To, Cc, Contacts,<br/>Companies, Deals (all merged),<br/>Internal Recipients, Comment Access"]
```

- **Merges, never replaces** Contacts, Companies and Deals, so a link set by hand or a second call is safe.
- **New contacts** use the Contacts default template. The title is the agent's name for the person, else the header display name, else the address (an empty title shows the template's "New Contact", which enrichment would take for a name). A name that just repeats the mailbox (`support <support@…>`) is dropped.
- **A new contact's Company** follows the [`link-contact-to-company`](../link-contact-to-company/) rule, and the tool creates the Company itself when none matches, *before* the contact. When that worker then fires on the new contact, it finds the same Company with the link already there and does nothing. `PERSONAL_DOMAIN_TOKENS` in `src/link.ts` is a copy of that worker's list: change both together.
- **Deals:** a contact's deal is copied unless its Status is Closed Won, Closed Lost or Declined. A deal that can't be read is linked and reported in `warnings`.
- **Comment Access** is overwritten with the internal recipients, as the Zap does.
- **Capped at 10 new contacts** per call; the rest come back as `cap_reached`.

## Input and output

| Input | |
|---|---|
| `pageId` | Emails page id or URL. Anything outside Emails is refused. |
| `from`, `to[]`, `cc[]` | The latest message's headers as Gmail shows them, display names included. |
| `people[]` | `{ email, name \| null }` for each external address the agent judges to be a real individual. Unknown addresses not listed here are not made Contacts. |

The result has `success`, `message`, `contacts[]` (`email`, `pageId`, `created`, `name`), `skipped[]` (`blocklisted`, `not_a_person`, `cap_reached`, `create_failed`), `companiesAdded`, `dealsAdded`, `internalRecipients` and `warnings[]`.

## Data it touches

| What | Id | Access the agent needs |
|---|---|---|
| Emails | `1e491b07-11ac-80ce-8b86-000b29ba4f68` | edit |
| Contacts | `21991b07-11ac-81a6-a894-000be4a09a67` | edit (create) |
| Companies | `21991b07-11ac-80b0-b787-000b3d3995f6` | edit (create) |
| Deals | `21a91b07-11ac-808d-9657-000b1390d20b` | read |
| Email Blocklist | `43891b07-11ac-815a-8b2c-000b09af0516` | read |
| Internal Email Aliases | `43991b07-11ac-8175-a20e-000ba210546c` | read |
| Workspace members | `users.list` | via `USERS_API_TOKEN`, not the agent |

**Email Blocklist** is a Notion database (Pattern + Match Type `Exact` / `Substring`), seeded on 2026-12-16 from the Zapier Table the Zap uses (`01KQY6RB1TJ9X7BAYBRRRKB35S`). Edit it in Notion; the tool reads it on every call.

**Internal Email Aliases** (Alias title + Person) maps extra work.flowers addresses to the member who receives them, since `users.list` only knows each member's login email (mail to `dchiuten@` matched nobody until 2026-12-17). An internal address that matches neither comes back as a warning. The calling agent needs read access to it, like the Blocklist.

## Side effects of a call

Creating a Contact fires whatever watches Contacts: `link-contact-to-company` (no-op, see above), `enrich-contact-records`, the Zapier mirrors (`contact-emails-to-zapier-table`, `notion-page-deleted-to-zapier-tables`). Creating a Company fires the Companies watchers (`set-company-logo`, `notion-companies-to-zapier-table`). Those are the same chains a Zap-created contact starts today.

While the `email-db-updates` Zap and its Emails automation are still on, both will process each new email. Every write on both sides merges, so the overlap is harmless apart from the Zap's task cost. Retire the Zap once `linkEmail` has been tested.

## Develop

```shell
npm run check --workspace=notion-worker-email-link-tools
npm test --workspace=notion-worker-email-link-tools
./scripts/deploy.sh email-link-tools   # from the repo root
```

`ntn workers exec linkEmail` without an agent has no Notion token. To run it locally, use the `notion-worker-automations` token (`.env.tpl`) with `--local`; that integration must be able to see every database above.


## Guards added 2026-12-17

- **Role addresses** (`ROLE_LOCAL_PARTS` in `src/link.ts`: info@, hello@, support@, noreply@ and so on) are never created as contacts, even when the agent lists them in `people`; they come back as `skipped` with `role_address`. An agent passed hello@cal.com and created a contact named "Cal.com".
- **Company by domain** treats the Website `contains` filter as a pre-filter only and requires the host to equal the domain or be a subdomain of it (`websiteMatchesDomain`). `thomsonmedical.com` contains `cal.com`, so two cal.com contacts were linked to Thomson Medical.
