/**
 * Personal email providers to ignore: a personal address tells us nothing
 * about which company a contact belongs to. A dotted entry matches that
 * domain or a subdomain of it, never a mere suffix (`me.com` must not catch
 * `acme.com`). A bare word matches any domain whose first label it is, so
 * "hotmail" covers hotmail.com, hotmail.co.uk, etc.
 */
export const PERSONAL_DOMAINS = [
	"gmail.com",
	"googlemail.com",
	"outlook.com",
	"live.com",
	"msn.com",
	"icloud.com",
	"me.com",
	"mac.com",
	"aol.com",
	"protonmail.com",
	"proton.me",
	"privaterelay.appleid.com",
	"hotmail",
	"yahoo",
];

export function isPersonalDomain(domain: string): boolean {
	const d = domain.toLowerCase();
	const first = d.split(".")[0];
	return PERSONAL_DOMAINS.some((p) =>
		p.includes(".") ? d === p || d.endsWith("." + p) : first === p,
	);
}
