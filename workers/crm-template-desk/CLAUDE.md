# crm-template-desk

A **custom block** (Notion alpha): the `crm-deal-desk` block cut down to the
workFlowers CRM Template. See `README.md` for what was cut, why it is a
separate worker, and the binding checklist. For how the block itself works,
read `../crm-deal-desk/CLAUDE.md` and `README.md`; for custom blocks in
general, [`docs/custom-blocks.md`](../../docs/custom-blocks.md).

- **Keep it portable.** It sits on a Marketplace template, so no data source,
  page or user ids, and no workspace-specific currency, locale or option names
  beyond the template's stage names (the rules are per stage).
- **Capability key is `crmTemplateDesk`**, deliberately different from the
  live block's `dealDesk`.
- **Stages are six, not seven.** `OPEN_STAGES` / `CLOSED_STAGES` feed status
  filters, which fail up front if they name an option the bound property lacks,
  so they must stay a subset of the template's `Deal Stage` options.
- **The source is a copy of `crm-deal-desk`'s block**, taken 2026-12-21. A fix
  to shared logic there (rules, records, linked loading, components) needs
  porting here by hand, and vice versa. If the two keep drifting in step,
  extract the shared code into a package rather than copying again.
- Re-measure the audit figures in `test/rules.test.ts` if the fixture changes.
