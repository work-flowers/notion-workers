# email-link-tools

One tool, `linkEmail`, for **Dennis' Email Sync Agent**
(`agent://9607e18f-5d82-4842-8b96-ca0d32e66011/38991b07-11ac-8046-a76d-0092353ee522`,
[Instructions](https://app.notion.com/p/38991b0711ac80c4b5a3c354530ce02b)). See `README.md` for
what it does; the agent's instructions draft is `agent-instructions.md`.

- **Tokens.** Agent tool calls get a Notion token with the agent's permissions in
  `NOTION_API_TOKEN`; the shared `createPage`/`updatePage`/`queryDataSource` read it. Don't set
  that one on the worker. Agent tokens can't call `users.list` (403 "Workflow tokens cannot list
  users"), so `loadWorkspaceUsers` uses `USERS_API_TOKEN` (notion-worker-automations, user-info
  capability), set with `ntn workers env set`. Aliases (non-login work.flowers addresses) come from the Internal Email Aliases database, read with the agent token.
- **Ported from** zapier-sdk `email-db-updates` (`workflow.ts`). Kept from it: open-deal rule
  (`CLOSED_DEAL_STATUSES`), `isUsableName`, address-titled nameless contacts, Comment Access
  overwrite, cap of 10. Dropped: Mail-block parsing (the agent passes headers), AI classification
  (the agent passes `people`), every Zapier Table (Contacts are queried directly, the blocklist is a
  Notion database, internal users come from `users.list`).
- **Personal domains and company-by-domain matching** come from the shared package (`isPersonalDomain`, `websiteMatchesDomain`/`websiteLookupTerms`/`websiteMatchRank`), the same code `link-contact-to-company` uses, so both reach the same Company.
- Pure rules live in `src/link.ts` with tests in `src/link.test.ts`; Notion I/O in `src/notion.ts`.
