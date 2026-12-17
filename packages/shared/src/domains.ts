/**
 * Matching a company's Website against an email domain.
 *
 * Notion's `url: { contains }` filter is a substring match, so on its own it
 * pairs `cal.com` with `thomsonmedical.com`. Use it only as a cheap pre-filter
 * (see `websiteLookupTerms`) and decide the match with `websiteMatchesDomain`,
 * which compares hostnames label by label.
 */

/**
 * The hostname of a stored Website, lowercased, with any scheme, `www.`,
 * port, path, query and fragment removed. Tolerates values saved without a
 * scheme (`acme.com/about`). "" when nothing host-like is left.
 */
export function websiteHost(website: string | null | undefined): string {
	if (!website) return "";
	return String(website)
		.trim()
		.toLowerCase()
		.replace(/^[a-z][a-z0-9+.-]*:\/\//, "")
		.replace(/^[^/?#@]*@/, "") // userinfo, rare but cheap to drop
		.split(/[/?#:]/)[0]
		.replace(/^www\./, "")
		.replace(/\.$/, "");
}

/**
 * True when the Website's host and the email domain are the same domain, or
 * one is a subdomain of the other (`eu.acme.com` site for an `acme.com`
 * sender, or an `mail.acme.com` sender for an `acme.com` site). A bare suffix
 * that doesn't fall on a label boundary never matches: `thomsonmedical.com`
 * is not `cal.com`. Hosts without a dot (`com`, `localhost`) never match.
 */
export function websiteMatchesDomain(
	website: string | null | undefined,
	domain: string,
): boolean {
	const host = websiteHost(website);
	const d = domain.trim().toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
	if (!host || !d || !host.includes(".") || !d.includes(".")) return false;
	return host === d || host.endsWith("." + d) || d.endsWith("." + host);
}

/**
 * Substrings to pre-filter Companies with (`Website contains <term>`) so that
 * every candidate `websiteMatchesDomain` could accept is fetched: the domain
 * itself, plus each parent domain with at least two labels, so an
 * `mail.acme.com` sender also finds an `acme.com` site.
 */
export function websiteLookupTerms(domain: string): string[] {
	const labels = domain.trim().toLowerCase().replace(/^www\./, "").split(".").filter(Boolean);
	const terms: string[] = [];
	for (let i = 0; i <= labels.length - 2; i++) terms.push(labels.slice(i).join("."));
	return terms;
}

/** How closely a match fits: 0 same host, 1 site is a subdomain, 2 sender is a subdomain. */
export function websiteMatchRank(website: string | null | undefined, domain: string): number {
	const host = websiteHost(website);
	const d = domain.trim().toLowerCase().replace(/^www\./, "");
	if (host === d) return 0;
	if (host.endsWith("." + d)) return 1;
	return 2;
}
