// Pure helpers for linkEmail: no I/O, so every rule here is unit-tested.

export const INTERNAL_DOMAIN = "@work.flowers";

/**
 * Personal email providers, matched as substrings of the domain. A copy of
 * PERSONAL_DOMAIN_TOKENS in the link-contact-to-company worker, which links a
 * contact to a Company by email domain and skips these. Change both together:
 * this tool links a new contact's Company itself, and that worker then fires
 * on the new contact and must reach the same answer.
 */
export const PERSONAL_DOMAIN_TOKENS = [
	"gmail.com",
	"outlook.com",
	"yahoo.com",
	"hotmail",
	"icloud.com",
	"privaterelay.appleid.com",
];

/**
 * A deal is only copied onto an email while it's open. The closed statuses are
 * listed (not the open ones) so a new pipeline status counts as open without a
 * code change. Same list as the email-db-updates Zap.
 */
export const CLOSED_DEAL_STATUSES = ["closed won", "closed lost", "declined"];

const EMAIL_RE = /[\w.+'-]+@[\w-]+(?:\.[\w-]+)+/;
const UUID_RE = /[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}/i;

export interface Address {
	email: string;
	/** The display name the header carried, when it had a usable one. */
	name?: string;
}

/** Dashed, lowercase page id out of an id or a Notion URL, or null. */
export function normalizeId(raw: string | null | undefined): string | null {
	const m = String(raw ?? "").match(UUID_RE);
	if (!m) return null;
	const h = m[0].replace(/-/g, "").toLowerCase();
	return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Strip escaping, wrapping quotes and repeated whitespace from a display name. */
export function cleanName(raw: string): string {
	return raw
		.replace(/\\/g, "")
		.replace(/\s+/g, " ")
		.replace(/^["'\s]+|["'\s]+$/g, "")
		.trim();
}

/**
 * Whether a name is worth writing to a new Contact. A wrong name is worse than
 * none, because enrichment matches on it, so a name that just repeats the
 * address or its mailbox (`support <support@…>`) is dropped. Same rule as the
 * email-db-updates Zap's isUsableName.
 */
export function isUsableName(name: string, email: string): boolean {
	if (name.length < 2) return false;
	if (name.includes("@")) return false;
	if (!/\p{L}/u.test(name)) return false;
	const lower = name.toLowerCase();
	if (lower === email.toLowerCase()) return false;
	const at = email.indexOf("@");
	if (at > 0 && lower === email.slice(0, at).toLowerCase()) return false;
	return true;
}

/**
 * One header entry to an address: `a@b.com`, `Jane Doe <a@b.com>`,
 * `"Doe, Jane" <a@b.com>` or Notion's escaped `Jane \<a@b.com\>`. Returns null
 * when the entry holds no address.
 */
export function parseAddress(entry: string): Address | null {
	const text = String(entry ?? "").replace(/\\([<>_.])/g, "$1");
	const m = text.match(EMAIL_RE);
	if (!m) return null;
	const email = m[0].toLowerCase();
	const before = text.slice(0, m.index).replace(/<\s*$/, "");
	const name = cleanName(before);
	return isUsableName(name, email) ? { email, name } : { email };
}

/**
 * Header entries to addresses, deduplicated, first name wins. A single entry
 * may itself hold a comma-separated list (`a@x.com, B <b@y.com>`); commas
 * inside a quoted name are kept.
 */
export function parseAddresses(entries: Array<string | null | undefined>): Address[] {
	const out = new Map<string, Address>();
	for (const entry of entries) {
		for (const part of splitList(String(entry ?? ""))) {
			const a = parseAddress(part);
			if (!a) continue;
			const seen = out.get(a.email);
			if (!seen) out.set(a.email, a);
			else if (!seen.name && a.name) seen.name = a.name;
		}
	}
	return [...out.values()];
}

function splitList(s: string): string[] {
	const parts: string[] = [];
	let cur = "";
	let quoted = false;
	for (const ch of s) {
		if (ch === '"') quoted = !quoted;
		if ((ch === "," || ch === ";") && !quoted) {
			parts.push(cur);
			cur = "";
		} else cur += ch;
	}
	parts.push(cur);
	return parts.map((p) => p.trim()).filter(Boolean);
}

export interface Blocklist {
	exact: Set<string>;
	substrings: string[];
}

export function isBlocked(email: string, blocklist: Blocklist): boolean {
	const e = email.toLowerCase();
	return blocklist.exact.has(e) || blocklist.substrings.some((s) => e.includes(s));
}

/**
 * Local parts that are a role, team or machine, never one person. The tool
 * refuses to create a contact for these even when the agent lists them in
 * `people` (2026-12-17: hello@cal.com became a contact named "Cal.com").
 */
export const ROLE_LOCAL_PARTS = [
	"info", "hello", "hi", "contact", "contactus", "support", "help", "helpdesk", "billing", "accounts",
	"accounting", "accountspayable", "ap", "ar", "finance", "invoice", "invoices", "payments", "sales",
	"marketing", "hr", "careers", "jobs", "recruiting", "team", "admin", "office", "enquiries", "inquiries",
	"noreply", "no-reply", "donotreply", "do-not-reply", "notifications", "notification", "alerts",
	"mailer", "mailer-daemon", "postmaster", "newsletter", "news", "updates", "bounce", "bounces",
	"feedback", "hey", "partners", "press", "media", "legal", "privacy", "security", "service",
	"customerservice", "orders", "receipts", "calendar", "events",
];

export function isRoleAddress(email: string): boolean {
	const at = email.lastIndexOf("@");
	const local = (at < 0 ? email : email.slice(0, at)).trim().toLowerCase().split("+")[0];
	return ROLE_LOCAL_PARTS.includes(local);
}

/**
 * True when a Website URL's host is the domain or a subdomain of it. A plain
 * "contains" match is not enough: thomsonmedical.com contains "cal.com", which
 * linked two cal.com addresses to Thomson Medical on 2026-12-17.
 */
export function websiteMatchesDomain(website: string | null | undefined, domain: string): boolean {
	const d = domain.trim().toLowerCase();
	if (!website || !d) return false;
	const host = String(website)
		.trim()
		.toLowerCase()
		.replace(/^[a-z][a-z0-9+.-]*:\/\//, "")
		.split(/[/?#:]/)[0]
		.replace(/^www\./, "");
	return host === d || host.endsWith("." + d);
}

export function isInternal(email: string): boolean {
	return email.toLowerCase().endsWith(INTERNAL_DOMAIN);
}

/** The address's domain, or "" for a personal provider (or no domain). */
export function businessDomain(email: string): string {
	const at = email.lastIndexOf("@");
	const domain = at < 0 ? "" : email.slice(at + 1).trim().toLowerCase();
	if (!domain) return "";
	return PERSONAL_DOMAIN_TOKENS.some((t) => domain.includes(t)) ? "" : domain;
}

export function isClosedDeal(status: string | null | undefined): boolean {
	return CLOSED_DEAL_STATUSES.includes(String(status ?? "").trim().toLowerCase());
}

/** Existing ids first, then new ones not already present (compared dashed). */
export function mergeIds(current: string[], extra: string[]): { ids: string[]; added: number } {
	const ids: string[] = [];
	const seen = new Set<string>();
	for (const raw of current) {
		const id = normalizeId(raw);
		if (id && !seen.has(id)) {
			seen.add(id);
			ids.push(id);
		}
	}
	const before = ids.length;
	for (const raw of extra) {
		const id = normalizeId(raw);
		if (id && !seen.has(id)) {
			seen.add(id);
			ids.push(id);
		}
	}
	return { ids, added: ids.length - before };
}

/**
 * The name to give a new contact: the agent's, else the header's, else none
 * (the caller then titles the page with the address). Both pass isUsableName.
 */
export function contactName(email: string, agentName: string | null | undefined, headerName: string | undefined): string | undefined {
	for (const raw of [agentName, headerName]) {
		const name = cleanName(String(raw ?? ""));
		if (name && isUsableName(name, email)) return name;
	}
	return undefined;
}

/** First/Last split, same convention as enrich-contact-records. */
export function splitName(full: string): { first: string; last: string } {
	const comma = full.match(/^([^,]+),\s*(.+)$/);
	if (comma) return { first: comma[2].trim(), last: comma[1].trim() };
	const parts = full.split(" ").filter(Boolean);
	return { first: parts[0] ?? "", last: parts.slice(1).join(" ") };
}
