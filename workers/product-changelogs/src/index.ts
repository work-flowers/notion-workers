import { createHash } from "node:crypto";
import { Worker } from "@notionhq/workers";
import * as Builder from "@notionhq/workers/builder";
import * as Schema from "@notionhq/workers/schema";
import { cleanBody, type Feed, type Item, keyFor, pageToMarkdown, parseRssItems, sliceEntry } from "./feeds.js";

const worker = new Worker();
export default worker;

// Logos live in this (public) repo and are served raw from main, because a
// sync can only set an external image URL as an icon, not a file upload.
const ICON_BASE = "https://raw.githubusercontent.com/work-flowers/notion-workers/main/workers/product-changelogs/assets";

// Page feeds only write items published on or after this. Everything older is
// already in the database (written by the Zap this worker replaced, or skipped
// on purpose, like Claude articles before 2026-12-09), and leaving it alone
// keeps the first cycle from re-fetching 150+ Notion release pages.
const PAGE_FEEDS_SINCE = "2026-12-14";

// To add a feed: an entry here, a Product option below, and a logo in assets/.
export const FEEDS: Feed[] = [
	{
		url: "https://developers.notion.com/page/changelog/rss.xml",
		id: "notion-api",
		product: "Notion API",
		icon: `${ICON_BASE}/notion.com.png`,
		body: { kind: "mintlify", page: "https://developers.notion.com/page/changelog" },
	},
	{
		url: "https://docs.lovable.dev/changelog/rss.xml",
		id: "lovable",
		product: "Lovable",
		icon: `${ICON_BASE}/lovable.dev.png`,
		body: { kind: "mintlify", page: "https://docs.lovable.dev/changelog" },
	},
	{
		url: "https://www.notion.com/releases/rss.xml",
		id: "notion",
		product: "Notion",
		icon: `${ICON_BASE}/notion.com.png`,
		body: {
			kind: "page",
			since: PAGE_FEEDS_SINCE,
			strip: [/ad blocker is preventing the video/, /illustrated-icons/],
		},
	},
	{
		// Claude's blog. claude.com/blog/rss.xml serves the same feed.
		url: "https://claude.com/resources/articles/rss.xml",
		id: "claude",
		product: "Claude",
		icon: `${ICON_BASE}/claude.com.png`,
		body: { kind: "page", since: PAGE_FEEDS_SINCE, strip: [] },
	},
];

/**
 * Product Changelogs (data source 6d311e8f-6533-4dbe-8c86-6c7581b58942),
 * attached so its rows, views and Summary column survive. Bind it with
 * `ntn workers databases attach productChangelogs 6d311e8f-6533-4dbe-8c86-6c7581b58942`.
 * Attaching starts a real sync straight away.
 *
 * Summary is filled in Notion, so it stays out of the schema: declaring a
 * property makes it read-only.
 */
const changelogs = worker.database("productChangelogs", {
	type: "attached",
	initialTitle: "Product Changelogs",
	primaryKeyProperty: "Key",
	schema: {
		properties: {
			Name: Schema.title(),
			Product: Schema.select([
				{ name: "Notion API", color: "gray" },
				{ name: "Lovable", color: "pink" },
				{ name: "Notion", color: "default" },
				{ name: "Claude", color: "orange" },
			]),
			"Entry Date": Schema.date("YYYY/MM/DD"),
			URL: Schema.url(),
			Key: Schema.richText(),
		},
	},
});

const sites = worker.pacer("changelogSites", { allowedRequests: 30, intervalMs: 60_000 });

/**
 * hashes: body hash per Key already written, so an unchanged entry is not
 * rewritten every hour, and an edited Mintlify date (Lovable adds to a day's
 * entry) is. failures: consecutive failed cycles per feed.
 */
type State = { hashes: Record<string, string>; failures: Record<string, number> };

/** A feed failing this many hourly cycles in a row fails the sync, so the health check sees it. */
export const MAX_FEED_FAILURES = 24;

const hash = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);

export async function fetchText(url: string): Promise<string> {
	const res = await fetch(url, { headers: { "User-Agent": "work.flowers product-changelogs (Notion Worker)" } });
	if (!res.ok) throw new Error(`${url} → ${res.status}`);
	return res.text();
}

type Entry = { key: string; date: string; item: Item; body: string };

const pacedGet = async (url: string) => {
	await sites.wait();
	return fetchText(url);
};

/** The feed's entries that are new or changed since the last cycle. */
export async function pendingEntries(feed: Feed, hashes: Record<string, string>, get = pacedGet): Promise<Entry[]> {
	const items = parseRssItems(await get(feed.url));
	if (items.length === 0) throw new Error(`${feed.url}: no <item>s (feed format changed?)`);
	const out: Entry[] = [];
	const source = feed.body;
	if (source.kind === "mintlify") {
		const md = await get(`${source.page}.md`);
		const origin = new URL(source.page).origin;
		for (const item of items) {
			const k = keyFor(feed, item);
			if ("skip" in k) continue;
			const entry = sliceEntry(md, item.title.trim());
			// The feed can list a date a moment before the .md has it: retry next cycle.
			if (entry === null) continue;
			const body = cleanBody(entry, origin);
			if (body && hashes[k.key] !== hash(body)) out.push({ ...k, item, body });
		}
		return out;
	}
	for (const item of items) {
		const k = keyFor(feed, item);
		// Page feeds are written once: a published article doesn't change, and
		// re-reading every page every hour would cost far more than it finds.
		if ("skip" in k || k.date < source.since || hashes[k.key]) continue;
		const body = pageToMarkdown(await get(item.link), item.link, source.strip);
		if (!body) throw new Error(`no article content found at ${item.link}`);
		out.push({ ...k, item, body });
	}
	return out;
}

worker.sync("productChangelogsSync", {
	database: changelogs,
	// Incremental and never deletes: an entry gone from a feed (which only
	// lists the latest items) is still a past entry.
	mode: "incremental",
	schedule: "1h",
	execute: async (state: State | undefined) => {
		const hashes = { ...(state?.hashes ?? {}) };
		const failures = { ...(state?.failures ?? {}) };
		const entries: Array<Entry & { feed: Feed }> = [];

		// One feed being down doesn't hold up the others; a feed that stays down
		// for a day fails the sync so it shows up.
		for (const feed of FEEDS) {
			try {
				for (const e of await pendingEntries(feed, hashes)) entries.push({ ...e, feed });
				failures[feed.id] = 0;
			} catch (err) {
				failures[feed.id] = (failures[feed.id] ?? 0) + 1;
				console.warn(`${feed.id}: failed ${failures[feed.id]} cycle(s) in a row: ${String(err).slice(0, 300)}`);
				if (failures[feed.id] >= MAX_FEED_FAILURES) throw err;
			}
		}

		for (const e of entries) hashes[e.key] = hash(e.body);
		console.log(`${entries.length} new or changed entr${entries.length === 1 ? "y" : "ies"}: ${entries.map((e) => e.key).join(", ")}`);

		return {
			changes: entries.map((e) => ({
				type: "upsert" as const,
				// Byte-identical to the Key property: upserts match existing pages on it.
				key: e.key,
				properties: {
					Name: Builder.title(e.item.title.trim()),
					Product: Builder.select(e.feed.product),
					"Entry Date": Builder.date(e.date),
					URL: Builder.url(e.item.link),
					Key: Builder.richText(e.key),
				},
				icon: Builder.imageIcon(e.feed.icon),
				pageContentMarkdown: e.body,
			})),
			hasMore: false,
			nextState: { hashes, failures },
		};
	},
});
