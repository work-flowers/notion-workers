# worker-readme-sync — worker context


Syncs one row per `workers/<dir>` on GitHub `main` into the managed **Notion Workers** database (`readmeSync`, replace mode, every 12h): README as page body, `workers.json` → Worker ID / Deployed, `src/index.ts` → Capabilities, directory commit history → Created / Last Updated / Updated By.

## No `upstreamUpdatedAt` (removed 2026-10-30)

The upsert used to pass `upstreamUpdatedAt` = the directory's latest commit **author** date. Notion skips any upsert whose timestamp isn't newer than the last one applied to that row, even when the properties differ, and still counts it as an upsert. That silently dropped real updates here:

- Author dates aren't monotonic on `main`: a PR authored earlier but merged after another one carries an *older* date, so its README/capability changes never landed.
- Page content goes through `toNotionMarkdown` in `packages/shared`; a fix there changes every page body without touching any worker directory's commit date.
- Any mapping change in this file (new capability detection, new property) is likewise invisible to the timestamp.

Only one sync writes this database, so the field guarded against nothing. Don't reintroduce it.

## One bad README stalls the whole sync (2026-10-30 to 2026-12-15)

Notion applies the batch as a unit, so a single README its markdown parser rejects fails every row. The run itself still exits 0 with all upserts; the only trace is `lastSystemErrorMessage: "Markdown diff failed during parse_markdown"` in `ntn workers sync status --json`, and the platform retries every ~10 minutes indefinitely (6,489 failures, ~98% of the worker's credits). The culprit was `buttondown-tools/README.md`, an unedited `ntn workers new` scaffold README (raw `<details>`/`<summary>` HTML, `> [!NOTE]` callouts). It only surfaced once `upstreamUpdatedAt` was dropped, because before that Notion skipped almost every body update.

To find a culprit: confirm with a build that sends no `pageContentMarkdown` (a cycle should complete), then bisect by which workers send a body. A temporary env-var allowlist checked in the `pageContentMarkdown` line lets each step be `ntn workers env set` + `sync trigger`, with no redeploy. Fix the README rather than the converter, and never keep a scaffold README in a worker.
