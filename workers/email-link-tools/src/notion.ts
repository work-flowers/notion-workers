// Notion I/O for linkEmail. Every write goes through the shared createPage /
// updatePage, which send notifications: silent. When a Custom Agent calls the
// tool, the platform sets NOTION_API_TOKEN to a token with the agent's own
// permissions, which is what the shared helpers read.
import {
	createPage,
	queryDataSource,
	retrievePage,
	websiteLookupTerms,
	websiteMatchesDomain,
	websiteMatchRank,
} from "@work-flowers/notion-worker-shared";
import { type Blocklist, normalizeId } from "./link.js";

export const EMAILS_DS = "1e491b07-11ac-80ce-8b86-000b29ba4f68";
export const CONTACTS_DS = "21991b07-11ac-81a6-a894-000be4a09a67";
export const COMPANIES_DS = "21991b07-11ac-80b0-b787-000b3d3995f6";
/** Email Blocklist: Pattern (title) + Match Type (Exact | Substring). */
export const BLOCKLIST_DS = "43891b07-11ac-815a-8b2c-000b09af0516";
/** Internal Email Aliases: alias address (title) -> Person. */
export const ALIASES_DS = "43991b07-11ac-8175-a20e-000ba210546c";

// Resolves @now / @today in a template; tokens default to UTC.
const TEMPLATE_TIMEZONE = "Asia/Singapore";
const NOTION_VERSION = "2026-12-01";

export function relationIds(page: any, prop: string): string[] {
	const rel: Array<{ id?: string }> = page?.properties?.[prop]?.relation ?? [];
	return rel.map((r) => normalizeId(r?.id)).filter((id): id is string => Boolean(id));
}

export async function loadBlocklist(): Promise<Blocklist> {
	const exact = new Set<string>();
	const substrings: string[] = [];
	let cursor: string | null = null;
	do {
		const res = await queryDataSource(
			BLOCKLIST_DS,
			{ page_size: 100, ...(cursor ? { start_cursor: cursor } : {}) },
			["Pattern", "Match Type"],
		);
		for (const page of res.results ?? []) {
			const pattern = (page.properties?.Pattern?.title ?? [])
				.map((t: any) => t?.plain_text ?? "")
				.join("")
				.trim()
				.toLowerCase();
			const type = String(page.properties?.["Match Type"]?.select?.name ?? "").toLowerCase();
			if (!pattern) continue;
			if (type === "exact") exact.add(pattern);
			else if (type === "substring") substrings.push(pattern);
		}
		cursor = res.has_more ? res.next_cursor : null;
	} while (cursor);
	return { exact, substrings };
}

/**
 * Lowercase alias address -> user id, from the Internal Email Aliases database.
 * A member's Notion login is only one of their addresses (dchiuten@ vs dennis@),
 * so mail to an alias matches no user without this.
 */
export async function loadAliases(): Promise<Map<string, string>> {
	const map = new Map<string, string>();
	let cursor: string | null = null;
	do {
		const res = await queryDataSource(
			ALIASES_DS,
			{ page_size: 100, ...(cursor ? { start_cursor: cursor } : {}) },
			["Alias", "Person"],
		);
		for (const page of res.results ?? []) {
			const alias = (page.properties?.Alias?.title ?? [])
				.map((t: any) => t?.plain_text ?? "")
				.join("")
				.trim()
				.toLowerCase();
			const person = (page.properties?.Person?.people ?? [])[0]?.id;
			if (alias && person) map.set(alias, person);
		}
		cursor = res.has_more ? res.next_cursor : null;
	} while (cursor);
	return map;
}

/**
 * Lowercase email -> user id for every person in the workspace (users.list).
 * The workspace's own member list is the source of truth for who is internal,
 * so a new hire needs no table row.
 *
 * The agent's own token can't do this: Notion answers 403 "Workflow tokens
 * cannot list users" (first live run, 2026-12-16). So it uses
 * USERS_API_TOKEN, an integration token with the "read user information
 * including email addresses" capability, set on the worker. It isn't NOTION_API_TOKEN
 * because the platform overwrites that one on agent calls, and it can't start
 * with NOTION_ because `ntn workers env set` reserves that prefix.
 */
export async function loadWorkspaceUsers(): Promise<Map<string, string>> {
	const token = process.env.USERS_API_TOKEN;
	if (!token) throw new Error("USERS_API_TOKEN is not set on the worker");
	const map = new Map<string, string>();
	let cursor: string | null = null;
	do {
		const q = new URLSearchParams({ page_size: "100" });
		if (cursor) q.set("start_cursor", cursor);
		const res = await fetch(`https://api.notion.com/v1/users?${q}`, {
			headers: { Authorization: `Bearer ${token}`, "Notion-Version": NOTION_VERSION },
		});
		if (!res.ok) throw new Error(`users.list failed: ${res.status} ${await res.text()}`);
		const body: any = await res.json();
		for (const u of body.results ?? []) {
			if (u?.type === "person" && u.person?.email) {
				map.set(String(u.person.email).toLowerCase(), u.id);
			}
		}
		cursor = body.has_more ? body.next_cursor : null;
	} while (cursor);
	return map;
}

/**
 * Create a page from the data source's default template. If the data source
 * has none, Notion rejects the request, so retry once without the template.
 */
export async function createFromTemplate(dataSourceId: string, properties: Record<string, unknown>): Promise<string> {
	const parent = { type: "data_source_id", data_source_id: dataSourceId };
	try {
		const page = await createPage({
			parent,
			properties,
			template: { type: "default", timezone: TEMPLATE_TIMEZONE },
		});
		return page.id;
	} catch (err) {
		if (!/template/i.test(String((err as Error)?.message))) throw err;
		const page = await createPage({ parent, properties });
		return page.id;
	}
}

/** First Company whose Website contains the domain (the same query
 *  link-contact-to-company runs), or null. */
export async function findCompanyByDomain(domain: string): Promise<string | null> {
	// "contains" over the domain and its parents is only a pre-filter; the host must
	// then match as the same domain or a subdomain either way (shared helpers).
	const terms = websiteLookupTerms(domain);
	const or = terms.map((term) => ({ property: "Website", url: { contains: term } }));
	const res = await queryDataSource(
		COMPANIES_DS,
		{ filter: or.length === 1 ? or[0] : { or }, page_size: 100 },
		["title", "Website"],
	);
	const hits = (res.results ?? []).filter((p: any) => websiteMatchesDomain(p.properties?.Website?.url, domain));
	hits.sort(
		(a: any, b: any) =>
			websiteMatchRank(a.properties?.Website?.url, domain) - websiteMatchRank(b.properties?.Website?.url, domain),
	);
	return normalizeId(hits[0]?.id);
}

export { retrievePage };
