# enrich-contact-records

Enriches Notion Contacts (data source `21991b07-11ac-81a6-a894-000be4a09a67`) from HarvestAPI and Apollo, and searches LinkedIn by name + company when neither has the profile. Port of the zapier-sdk `enrich-contact-records` Zap; that Zap's README is the long-form spec for every rule. See README.md here for triggers, setup and what changed.

- Two webhooks: `onContactEvent` (Contacts automations: page added, Linkedin edited) and `onEnrichButton` (Enrich button). Both accept `{"data":{"id":…},"dryRun":true}`.
- Env: `NOTION_API_TOKEN` (notion-worker-automations integration, read by code). `HARVESTAPI_API_KEY` and `APOLLO_API_KEY` are brokered credentials: never read them from `process.env`.
- Notes from a button press @mention the presser, so that write is deliberately **not** silent (`silent` suppresses mention alerts). Automatic runs mention nobody and stay silent.
- `src/rules.ts` is the Zap's pure logic, ported line for line; change the rules there, with a test in `src/enrich.test.ts`.
- The email -> contact Zapier Table is maintained by the `contact-emails-to-zapier-table` Zap off the Contacts email automation, not by this Worker.
