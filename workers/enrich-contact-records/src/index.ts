import { CREDENTIAL_VALUE, Worker } from "@notionhq/workers";
import { enrichContact, type Deps } from "./enrich.js";
import { restApi, type NotionApi } from "./notion.js";
import { extractClickerId, extractPageId, isEmptyPing } from "./payload.js";
import { liveSources } from "./sources.js";

const worker = new Worker();
export default worker;

// Vendor API keys as brokered credentials: the Workers service injects each
// into requests for its vendor's domain, so the key never enters the Worker
// runtime. Set the values with `ntn workers env set HARVESTAPI_API_KEY=...` /
// `APOLLO_API_KEY=...`. HarvestAPI's newer docs show a second host, covered in
// case HARVESTAPI_BASE_URL is switched to it.
worker.credential("HARVESTAPI_API_KEY", {
	network: ["api.harvest-api.com", "api.harvestapi.io"].map((domain) => ({
		domain,
		transform: [{ headers: { "X-API-Key": CREDENTIAL_VALUE } }],
	})),
});
worker.credential("APOLLO_API_KEY", {
	network: [{ domain: "api.apollo.io", transform: [{ headers: { "X-Api-Key": CREDENTIAL_VALUE } }] }],
});

/**
 * Enrich Contact Records
 * ----------------------
 * Fills in a Contact's work email, title, bio, location, LinkedIn URL and
 * photo from HarvestAPI (LinkedIn) and Apollo, and finds the LinkedIn profile
 * by name + company when neither source has it.
 *
 * Triggers (Notion, Contacts):
 *   - `onContactEvent`: database automations "Page added" and "Linkedin
 *     edited" -> Send webhook. Automatic runs: skipped when the contact has no
 *     Primary Email and no LinkedIn URL, or when the event is this Worker's
 *     own write coming back.
 *   - `onEnrichButton`: the Enrich button -> Send webhook. Always runs, and
 *     always writes its outcome to Enrichment Notes, @mentioning whoever
 *     pressed it.
 * Either accepts `{"data":{"id":"<page id>"},"dryRun":true}` to look
 * everything up and log what would be written, writing nothing.
 *
 * Replaces the enrich-contact-records Zap (zapier-sdk), ~300 Zapier tasks a
 * month. See README.md.
 */

function requireEnv(name: string): string {
	const v = process.env[name];
	if (!v) throw new Error(`${name} is not configured. Set it with \`ntn workers env set ${name}=...\``);
	return v;
}

function liveDeps(): Deps {
	const notion: NotionApi = restApi(requireEnv("NOTION_API_TOKEN"));
	let bot: Promise<string> | null = null;
	return {
		notion,
		sources: liveSources({ harvestBase: process.env.HARVESTAPI_BASE_URL }),
		now: () => new Date().toISOString(),
		sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
		botUserId: () => {
			bot ??= notion.request("GET", "/users/me").then((r) => {
				if (!r.ok) throw new Error(`GET /users/me failed (${r.status}): ${r.text.slice(0, 200)}`);
				return String(r.json?.id ?? "");
			});
			return bot;
		},
		log: (msg) => console.log(msg),
	};
}

async function handle(events: any[], pressedByUser: boolean): Promise<void> {
	for (const event of events) {
		const tag = `[${event.deliveryId}]`;
		if (isEmptyPing(event.body) && isEmptyPing(event.rawBody)) {
			// Notion sends an empty delivery when an automation or button is
			// configured or tested.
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
		// A Notion automation or button never sends `dryRun`.
		const dryRun = (event.body as any)?.dryRun === true;
		const started = Date.now();
		const clickedBy = pressedByUser ? extractClickerId(event.body) : null;
		if (pressedByUser && !clickedBy) console.log(`${tag} no source.user_id in the button payload; notes will name nobody`);
		const result = await enrichContact(liveDeps(), pageId, { pressedByUser, clickedBy, dryRun });
		console.log(`${tag} ${Date.now() - started}ms ${JSON.stringify(result)}`);
	}
}

worker.webhook("onContactEvent", {
	title: "Contact added or LinkedIn edited",
	description:
		"Enriches a Contact from HarvestAPI and Apollo. Triggered by Notion database automations on Contacts (page added; Linkedin edited).",
	execute: (events) => handle(events, false),
});

worker.webhook("onEnrichButton", {
	title: "Enrich button pressed",
	description:
		"Enriches a Contact on request from its Enrich button, and always records the outcome in Enrichment Notes.",
	execute: (events) => handle(events, true),
});
