import { Worker } from "@notionhq/workers";
import { j } from "@notionhq/workers/schema-builder";
import { mergeContact } from "./merge.js";
import { restApi } from "./notion.js";
import { extractPageId, isEmptyPing } from "./payload.js";

const worker = new Worker();
export default worker;

/**
 * Merge Duplicate Contacts
 * ------------------------
 * Trigger: a Notion database automation on Contacts, "Duplicate of" edited ->
 * Send webhook to `onDuplicateOfSet`. The page is read fresh, so the
 * automation's property selection doesn't matter: only `data.id` is used.
 *
 * Replaces the merge-duplicate-contacts Zap (zapier-sdk), which cost 5 to 9
 * Zapier tasks per merge. See README.md and src/merge.ts.
 */

function api() {
	const token = process.env.NOTION_API_TOKEN;
	if (!token) {
		throw new Error(
			"NOTION_API_TOKEN is not configured. Set it with `ntn workers env set NOTION_API_TOKEN=...`",
		);
	}
	return restApi(token);
}

worker.webhook("onDuplicateOfSet", {
	title: "Duplicate of set on a Contact",
	description:
		"Merges a Contact into the record its Duplicate of relation points at, then trashes it. Triggered by a Notion database automation on Contacts when Duplicate of is edited.",
	execute: async (events) => {
		for (const event of events) {
			const tag = `[${event.deliveryId}]`;
			if (isEmptyPing(event.body) && isEmptyPing(event.rawBody)) {
				// Notion sends an empty delivery when the automation is configured.
				console.log(`${tag} empty payload, skipping`);
				continue;
			}
			const pageId = extractPageId(event.body);
			if (!pageId) {
				// A real request we can't read is a bug or a schema change: fail
				// loudly rather than look like "nothing happened".
				throw new Error(
					`${tag} no page id in a non-empty payload; keys: ${JSON.stringify(Object.keys(event.body ?? {}))}`,
				);
			}
			const result = await mergeContact(api(), pageId);
			console.log(`${tag} ${JSON.stringify(result)}`);
		}
	},
});

worker.tool("previewContactMerge", {
	title: "Preview a contact merge",
	description:
		"Read-only: shows what merging a Contact into the record its Duplicate of points at would copy, and whether the source would be trashed. Writes nothing.",
	schema: j.object({
		sourcePageId: j.string().describe("The Contact page whose Duplicate of is set."),
	}),
	execute: async ({ sourcePageId }) => {
		return JSON.stringify(await mergeContact(api(), sourcePageId, { dryRun: true }), null, 2);
	},
});
