import { Worker } from "@notionhq/workers";
import { j } from "@notionhq/workers/schema-builder";
import { lookupExistingContacts, updatePage } from "@work-flowers/notion-worker-shared";
import {
	type Address,
	businessDomain,
	contactName,
	isBlocked,
	isClosedDeal,
	isInternal,
	isRoleAddress,
	mergeIds,
	normalizeId,
	parseAddresses,
	splitName,
} from "./link.js";
import {
	COMPANIES_DS,
	CONTACTS_DS,
	createFromTemplate,
	EMAILS_DS,
	findCompanyByDomain,
	loadAliases,
	loadBlocklist,
	loadWorkspaceUsers,
	relationIds,
	retrievePage,
} from "./notion.js";

const worker = new Worker();
export default worker;

/** New Contacts per call, at most (same cap as the email Zap). */
const NEW_CONTACT_CAP = 10;

function errorMessage(err: unknown): string {
	return err instanceof Error ? err.message : String(err);
}

const linkedContact = j.object({
	email: j.string(),
	pageId: j.string(),
	created: j.boolean().describe("True when this call created the contact."),
	name: j.string().nullable().describe("Name given to a contact created by this call."),
});

const skipped = j.object({
	email: j.string(),
	reason: j.enum("blocklisted", "not_a_person", "role_address", "cap_reached", "create_failed"),
});

worker.tool("linkEmail", {
	title: "Link Email to CRM",
	description:
		"Link a page in the Emails database to the CRM. Call it once, after the page exists, with the " +
		"latest message's From, To and Cc headers exactly as Gmail shows them (display names included). " +
		"The tool finds each external address's Contact (Primary or Secondary Email), creates Contacts " +
		"for the unknown addresses you list in `people`, links each new contact's Company by email " +
		"domain, copies the contacts' Companies and open Deals onto the email, and sets From, To, Cc, " +
		"Contacts, Internal Recipients and Comment Access. It never removes an existing link, so a " +
		"second call is safe. Internal (@work.flowers) and blocklisted addresses are never made Contacts. " +
		"Your only judgement is `people`: which external addresses belong to a real individual rather " +
		"than a role, team or automated mailbox (info@, billing@, noreply@, notifications@ and so on), " +
		"and their full name when the thread states it.",
	schema: j.object({
		pageId: j.string().describe("The Emails page's id or URL."),
		from: j.string().describe("The latest message's From header, e.g. 'Jane Doe <jane@acme.com>'."),
		to: j.array(j.string()).describe("The latest message's To recipients, one per entry, display names included."),
		cc: j.array(j.string()).describe("The latest message's Cc recipients, one per entry. Empty array if none."),
		people: j
			.array(
				j.object({
					email: j.string().describe("An external address from From, To or Cc."),
					name: j
						.string()
						.nullable()
						.describe(
							"Full name as the thread states it (header display name, signature, introduction). Null when the thread never names them; never guess a name from the address.",
						),
				}),
			)
			.describe(
				"Every external address in From, To and Cc that belongs to a real individual. Leave out role, team, group and automated mailboxes. Known contacts can be included or left out: they are linked either way.",
			),
	}),
	outputSchema: j.object({
		success: j.boolean(),
		message: j.string().describe("One-line summary, or the error."),
		contacts: j.array(linkedContact),
		skipped: j.array(skipped).describe("External addresses that were not linked, and why."),
		companiesAdded: j.number(),
		dealsAdded: j.number(),
		internalRecipients: j.number().describe("Workspace members set as Internal Recipients and Comment Access."),
		warnings: j.array(j.string()),
	}),
	execute: async (input) => {
		const warnings: string[] = [];
		const contacts: Array<{ email: string; pageId: string; created: boolean; name: string | null }> = [];
		const skippedOut: Array<{ email: string; reason: "blocklisted" | "not_a_person" | "role_address" | "cap_reached" | "create_failed" }> = [];
		const fail = (message: string) => ({
			success: false,
			message,
			contacts,
			skipped: skippedOut,
			companiesAdded: 0,
			dealsAdded: 0,
			internalRecipients: 0,
			warnings,
		});

		const pageId = normalizeId(input.pageId);
		if (!pageId) return fail(`No page id in "${input.pageId}".`);

		try {
			// The page must be an Emails page: a wrong id would otherwise get
			// Contacts/Companies written onto whatever it names.
			const page = await retrievePage(pageId);
			const parentDs = normalizeId(page?.parent?.data_source_id);
			if (parentDs !== EMAILS_DS) {
				return fail(`Page ${pageId} is not in the Emails database.`);
			}

			const fromAddr = parseAddresses([input.from])[0] ?? null;
			const toAddrs = parseAddresses(input.to ?? []);
			const ccAddrs = parseAddresses(input.cc ?? []);
			const all = parseAddresses([input.from, ...(input.to ?? []), ...(input.cc ?? [])]);
			if (all.length === 0) return fail("No email addresses found in from/to/cc.");

			const people = new Map<string, string | null>();
			for (const p of input.people ?? []) {
				const email = parseAddresses([p.email])[0]?.email;
				if (email) people.set(email, p.name ?? null);
			}

			// Internal recipients, from the workspace's own member list.
			let internalUserIds: string[] = [];
			const internal = all.filter((a) => isInternal(a.email));
			if (internal.length > 0) {
				try {
					const users = await loadWorkspaceUsers();
					try {
						for (const [alias, id] of await loadAliases()) if (!users.has(alias)) users.set(alias, id);
					} catch (err) {
						warnings.push(`Could not read Internal Email Aliases, so only login emails were matched: ${errorMessage(err)}`);
					}
					const unmatched = internal.filter((a) => !users.has(a.email)).map((a) => a.email);
					if (unmatched.length > 0) {
						warnings.push(
							`No workspace member or alias for ${[...new Set(unmatched)].join(", ")}; add it to Internal Email Aliases if it's a person.`,
						);
					}
					internalUserIds = [
						...new Set(internal.map((a) => users.get(a.email)).filter((id): id is string => Boolean(id))),
					];
				} catch (err) {
					warnings.push(`Could not list workspace members, so Internal Recipients was left unchanged: ${errorMessage(err)}`);
				}
			}

			// External addresses, minus the blocklist.
			let blocklist = { exact: new Set<string>(), substrings: [] as string[] };
			try {
				blocklist = await loadBlocklist();
			} catch (err) {
				warnings.push(`Could not read the Email Blocklist, so nothing was filtered by it: ${errorMessage(err)}`);
			}
			const external: Address[] = [];
			for (const a of all) {
				if (isInternal(a.email)) continue;
				if (isBlocked(a.email, blocklist)) skippedOut.push({ email: a.email, reason: "blocklisted" });
				else external.push(a);
			}

			const existing = await lookupExistingContacts(external.map((a) => a.email), CONTACTS_DS);
			const newCompanyByContact = new Map<string, string>();
			let created = 0;
			for (const a of external) {
				const known = existing.get(a.email);
				if (known) {
					contacts.push({ email: a.email, pageId: normalizeId(known) ?? known, created: false, name: null });
					continue;
				}
				if (!people.has(a.email)) {
					skippedOut.push({ email: a.email, reason: "not_a_person" });
					continue;
				}
				if (isRoleAddress(a.email)) {
					skippedOut.push({ email: a.email, reason: "role_address" });
					continue;
				}
				if (created >= NEW_CONTACT_CAP) {
					skippedOut.push({ email: a.email, reason: "cap_reached" });
					continue;
				}
				try {
					const name = contactName(a.email, people.get(a.email), a.name);
					const companyId = await companyForDomain(businessDomain(a.email), warnings);
					const props: Record<string, unknown> = {
						"Primary Email": { email: a.email },
						// With no name the title is the address: left empty, the
						// template's "New Contact" shows through and enrichment
						// takes it for a person's name.
						Name: { title: [{ type: "text", text: { content: name ?? a.email } }] },
					};
					if (name) {
						const { first, last } = splitName(name);
						if (first) props["First Name"] = { rich_text: [{ type: "text", text: { content: first } }] };
						if (last) props["Last Name"] = { rich_text: [{ type: "text", text: { content: last } }] };
					}
					if (companyId) props["Related Company"] = { relation: [{ id: companyId }] };
					const id = await createFromTemplate(CONTACTS_DS, props);
					created++;
					if (companyId) newCompanyByContact.set(id, companyId);
					contacts.push({ email: a.email, pageId: id, created: true, name: name ?? null });
				} catch (err) {
					skippedOut.push({ email: a.email, reason: "create_failed" });
					warnings.push(`Creating a contact for ${a.email} failed: ${errorMessage(err)}`);
				}
			}

			// Companies and open Deals from every linked contact (existing ones are
			// read; a contact made here has only the Company it was created with).
			const contactIds = mergeIds(relationIds(page, "Contacts"), contacts.map((c) => c.pageId)).ids;
			const companyCandidates: string[] = [];
			const dealCandidates: string[] = [];
			for (const id of contactIds) {
				const fresh = newCompanyByContact.get(id);
				if (fresh || contacts.some((c) => c.pageId === id && c.created)) {
					if (fresh) companyCandidates.push(fresh);
					continue;
				}
				try {
					const contact = await retrievePage(id);
					companyCandidates.push(...relationIds(contact, "Related Company"));
					dealCandidates.push(...relationIds(contact, "Deals"));
				} catch (err) {
					warnings.push(`Could not read contact ${id}: ${errorMessage(err)}`);
				}
			}
			const currentDeals = relationIds(page, "Deals");
			const openDeals: string[] = [];
			for (const dealId of mergeIds([], dealCandidates).ids) {
				if (currentDeals.includes(dealId)) continue;
				try {
					const deal = await retrievePage(dealId);
					const status = deal?.properties?.Status;
					if (!isClosedDeal(status?.status?.name ?? status?.select?.name)) openDeals.push(dealId);
				} catch (err) {
					// Can't confirm it's closed: link it, and say so.
					openDeals.push(dealId);
					warnings.push(`Could not read deal ${dealId}, linked it unverified: ${errorMessage(err)}`);
				}
			}

			const companies = mergeIds(relationIds(page, "Companies"), companyCandidates);
			const deals = mergeIds(currentDeals, openDeals);

			const properties: Record<string, unknown> = {};
			if (fromAddr) properties.From = { email: fromAddr.email };
			if (toAddrs.length) properties.To = { multi_select: toAddrs.map((a) => ({ name: a.email })) };
			if (ccAddrs.length) properties.Cc = { multi_select: ccAddrs.map((a) => ({ name: a.email })) };
			if (contactIds.length) properties.Contacts = { relation: contactIds.map((id) => ({ id })) };
			if (companies.added) properties.Companies = { relation: companies.ids.map((id) => ({ id })) };
			if (deals.added) properties.Deals = { relation: deals.ids.map((id) => ({ id })) };
			if (internalUserIds.length) {
				const people = internalUserIds.map((id) => ({ id }));
				properties["Internal Recipients"] = { people };
				// Overwritten on purpose, as the email Zap does: whoever was on the
				// email can comment, replacing Notion's default group.
				properties["Comment Access"] = { people };
			}
			await updatePage(pageId, { properties });

			const newCount = contacts.filter((c) => c.created).length;
			return {
				success: true,
				message:
					`Linked ${contacts.length} contact(s) (${newCount} new), +${companies.added} companies, ` +
					`+${deals.added} deals, ${internalUserIds.length} internal recipient(s).`,
				contacts,
				skipped: skippedOut,
				companiesAdded: companies.added,
				dealsAdded: deals.added,
				internalRecipients: internalUserIds.length,
				warnings,
			};
		} catch (err) {
			return fail(`linkEmail failed: ${errorMessage(err)}`);
		}
	},
});

/**
 * The Company for a new contact, by the link-contact-to-company rule: none for
 * a personal domain; else the first Company whose Website contains the domain;
 * else a new Company with that Website. Created here, before the contact, so
 * that when link-contact-to-company fires on the new contact it finds this
 * Company and the link already in place.
 */
async function companyForDomain(domain: string, warnings: string[]): Promise<string | null> {
	if (!domain) return null;
	try {
		const found = await findCompanyByDomain(domain);
		if (found) return found;
		return await createFromTemplate(COMPANIES_DS, { Website: { url: domain } });
	} catch (err) {
		warnings.push(`Could not find or create a Company for ${domain}: ${errorMessage(err)}`);
		return null;
	}
}
