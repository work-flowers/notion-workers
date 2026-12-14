/**
 * LinkedIn name search (new in the Worker, 2026-12-14).
 *
 * The manual loop this replaces: Apollo finds no LinkedIn URL for a contact,
 * Dennis looks the person up on LinkedIn, pastes the URL, and the Linkedin
 * automation re-runs enrichment. About 24 of 60 new contacts between
 * 2026-11-17 and 2026-12-13 went through it.
 *
 * Now, when a run ends with no LinkedIn URL (the contact had none, and Apollo
 * found none it could corroborate), HarvestAPI's profile search is asked for
 * the contact's first + last name. A hit counts only when its current
 * position names the contact's company (the `Company Name` rollup, or the
 * company domain's first label):
 *
 *   - exactly one such hit, whose full profile then confirms the company
 *     (employer website = the contact's domain, or the employer's name
 *     matches) -> its URL is written and the run enriches from it, in the
 *     same run;
 *   - otherwise up to 3 hits (company matches first) go into Enrichment Notes
 *     as links, and nothing identity-bearing is written.
 *
 * A wrong-person write is the failure to avoid, so the bar is "one hit at the
 * contact's own company, and the profile agrees", never "the top hit".
 * Pure functions; the HTTP call lives in sources.ts.
 */
import { firstString, normalizeDomain, normalizeLinkedin } from "./rules.js";

export const MAX_CANDIDATES = 3;

/** Legal-form and filler words dropped before comparing company names. */
const COMPANY_STOPWORDS = new Set([
	"inc", "incorporated", "llc", "llp", "ltd", "limited", "pte", "pty", "plc",
	"co", "corp", "corporation", "company", "gmbh", "ag", "sa", "sas", "bv", "nv",
	"kk", "srl", "spa", "ab", "as", "oy", "the", "and",
]);

/** Lowercase words, accents and punctuation stripped. */
export function words(s: string): string[] {
	return s
		.normalize("NFKD")
		.replace(/[̀-ͯ]/g, "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, " ")
		.trim()
		.split(" ")
		.filter(Boolean);
}

/** The company as word sequences to look for in a search hit: the Company
 *  Name with legal forms dropped, and the domain's first label ("moxa" from
 *  moxa.com) when it is long enough not to match by accident. */
export function companyKeys(companyName: string, domain: string): string[][] {
	const keys: string[][] = [];
	const name = words(companyName).filter((w) => !COMPANY_STOPWORDS.has(w));
	if (name.join("").length >= 3) keys.push(name);
	const label = normalizeDomain(domain).split(".")[0] ?? "";
	// Only when the name doesn't already carry it ("work" from work.flowers
	// would otherwise match any headline with the word "work" in it).
	if (label.length >= 4 && !name.includes(label) && name.join("") !== label) keys.push([label]);
	return keys;
}

/** True when `key` occurs as consecutive whole words in `text`, or the
 *  key's words run together match one word of it ("work flowers" vs
 *  "workflowers"). */
export function containsKey(text: string[], key: string[]): boolean {
	if (!key.length) return false;
	for (let i = 0; i + key.length <= text.length; i++) {
		if (key.every((w, j) => text[i + j] === w)) return true;
	}
	const joined = key.join("");
	return key.length > 1 && text.includes(joined);
}

/** Every company-ish string a search hit or profile carries about the
 *  person's CURRENT role. Field names are taken defensively: HarvestAPI's
 *  search shape was not observable from the cloud session that wrote this,
 *  so anything plausible is read and the dry run confirms which one lands. */
export function currentCompanyText(hit: any): string[] {
	const out: string[] = [];
	const push = (v: unknown) => {
		const s = firstString(v);
		if (s) out.push(s);
	};
	push(hit?.companyName);
	push(hit?.currentCompany);
	push(hit?.company?.name);
	push(hit?.position);
	push(hit?.headline);
	push(hit?.currentJobTitle);
	const lists = [hit?.currentPositions, hit?.currentPosition, hit?.positions];
	for (const list of lists) {
		for (const p of Array.isArray(list) ? list : list ? [list] : []) {
			push(p?.companyName);
			push(p?.company?.name);
			push(p?.title);
		}
	}
	const exp: any[] = Array.isArray(hit?.experience) ? hit.experience : [];
	const current = exp.filter((e) => /present/i.test(String(e?.endDate?.text ?? "")));
	for (const e of current.length ? current : exp.slice(0, 1)) {
		push(e?.companyName);
		push(e?.company?.name);
		push(e?.position);
	}
	return out;
}

/** The profile URL of a hit, or "" for an anonymised "LinkedIn Member". */
export function hitUrl(hit: any): string {
	const url = firstString(hit?.linkedinUrl, hit?.profileUrl, hit?.url) ?? "";
	if (normalizeLinkedin(url)) return url;
	const id = firstString(hit?.publicIdentifier);
	return id ? `https://www.linkedin.com/in/${id}` : "";
}

/** The hit's display name. */
function hitName(hit: any): string {
	return (
		firstString(
			hit?.name,
			[firstString(hit?.firstName), firstString(hit?.lastName)].filter(Boolean).join(" "),
		) ?? ""
	);
}

/** The hit carries the searched first and last name (whole words, accents and
 *  case ignored). An anonymised hit has no usable name and fails. */
export function hitMatchesName(hit: any, firstName: string, lastName: string): boolean {
	const name = words(hitName(hit));
	const first = words(firstName);
	const last = words(lastName);
	if (!first.length || !last.length) return false;
	return containsKey(name, first) && containsKey(name, last);
}

export function hitAtCompany(hit: any, keys: string[][]): boolean {
	const text = words(currentCompanyText(hit).join(" "));
	return keys.some((k) => containsKey(text, k));
}

export interface NameSearchPick {
	/** The one hit at the contact's company, to look up in full. */
	match: string;
	/** Up to MAX_CANDIDATES profile URLs for the notes when there is no
	 *  single match: company matches first, then other name matches. */
	candidates: string[];
}

export function pickNameSearchHit(
	hits: any[],
	firstName: string,
	lastName: string,
	keys: string[][],
): NameSearchPick {
	const seen = new Set<string>();
	const named: { url: string; atCompany: boolean }[] = [];
	for (const hit of hits) {
		const url = hitUrl(hit);
		const slug = normalizeLinkedin(url);
		if (!slug || seen.has(slug)) continue;
		if (!hitMatchesName(hit, firstName, lastName)) continue;
		seen.add(slug);
		named.push({ url, atCompany: keys.length > 0 && hitAtCompany(hit, keys) });
	}
	const atCompany = named.filter((h) => h.atCompany);
	if (atCompany.length === 1) return { match: atCompany[0]!.url, candidates: [] };
	const ordered = [...atCompany, ...named.filter((h) => !h.atCompany)];
	return { match: "", candidates: ordered.slice(0, MAX_CANDIDATES).map((h) => h.url) };
}

/** The full profile agrees the person works at the contact's company: its
 *  current employer's website is the contact's domain, or its current
 *  company text names the company. */
export function profileAtCompany(
	row: any,
	employerDomain: string,
	domain: string,
	keys: string[][],
): boolean {
	if (domain && employerDomain && employerDomain === domain) return true;
	return hitAtCompany(row, keys);
}
