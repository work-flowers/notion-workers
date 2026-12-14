/**
 * The contact as the enrichment rules see it, read from a Notion page object
 * (`GET /v1/pages/{id}`). The Zap read the same values off its trigger
 * payload; the Worker always reads the page fresh, since a read costs it
 * nothing, so automation, button and dry run all go through this one reader.
 */
import {
	type ContactData,
	firstString,
	isFreemail,
	isPlaceholderTitle,
	matchName,
	normalizeDomain,
	plainText,
} from "./rules.js";

/** Plain strings out of a rollup's `array` (or a `show_unique` rollup's),
 *  whatever the rolled-up property type: url, title, rich_text, email. */
export function rollupStrings(prop: any): string[] {
	const arr: any[] = Array.isArray(prop?.rollup?.array) ? prop.rollup.array : [];
	const out: string[] = [];
	for (const item of arr) {
		const v =
			item?.type === "title" || item?.type === "rich_text"
				? plainText(item[item.type])
				: (firstString(item?.url, item?.email, item?.string, item?.name) ?? "");
		if (v.trim()) out.push(v.trim());
	}
	return out;
}

export function contactFromPage(page: any, pressedByUser: boolean): ContactData {
	const props = page?.properties ?? {};
	const pageId = firstString(page?.id) ?? "";
	if (!pageId) throw new Error("Notion page has no id");

	const primaryEmail = firstString(props["Primary Email"]?.email) ?? "";

	// Domain: the first real corporate host in the Company's Website rollup,
	// else the Primary Email's own host (not for a consumer mailbox). Same
	// rule as the Zap, see its README "What it does" step 4.
	const rollupDomains = rollupStrings(props["Domain"])
		.map((u) => normalizeDomain(u))
		.filter((d) => d !== "" && !isFreemail(`x@${d}`));
	const domain =
		rollupDomains[0] ??
		(isFreemail(primaryEmail)
			? ""
			: normalizeDomain(primaryEmail.slice(primaryEmail.lastIndexOf("@") + 1)));

	let firstName = plainText(props["First Name"]?.rich_text).trim();
	let lastName = plainText(props["Last Name"]?.rich_text).trim();
	let fromTitle = false;
	if (!firstName && !lastName) {
		const title = plainText(props["Name"]?.title).trim();
		if (title && !title.includes("@") && !isPlaceholderTitle(title)) {
			const parts = title.split(/\s+/);
			firstName = parts[0] ?? "";
			lastName = parts.slice(1).join(" ");
			fromTitle = true;
		}
	}
	const match = matchName(firstName, lastName, fromTitle);

	return {
		pageId,
		firstName,
		lastName,
		matchFirstName: match.firstName,
		matchLastName: match.lastName,
		primaryEmail,
		domain,
		companyName: rollupStrings(props["Company Name"])[0] ?? "",
		linkedinUrl: firstString(props["Linkedin"]?.url) ?? "",
		secondaryEmails: (props["Secondary Email"]?.multi_select ?? [])
			.map((s: any) => s?.name)
			.filter(Boolean),
		primaryPhone: firstString(props["Primary Phone"]?.phone_number) ?? "",
		lastEditedBy: firstString(page?.last_edited_by?.id) ?? "",
		lastEditedTime: firstString(page?.last_edited_time) ?? "",
		lastEnriched: firstString(props["Last Enriched"]?.date?.start) ?? "",
		pressedByUser,
		current: {
			Name: plainText(props["Name"]?.title).trim(),
			"Primary Email": primaryEmail,
			"First Name": plainText(props["First Name"]?.rich_text).trim(),
			"Last Name": plainText(props["Last Name"]?.rich_text).trim(),
			"Job Title": plainText(props["Job Title"]?.rich_text).trim(),
			Bio: plainText(props["Bio"]?.rich_text).trim(),
			City: firstString(props["City"]?.select?.name)?.trim() ?? "",
			Country: firstString(props["Country"]?.select?.name)?.trim() ?? "",
		},
	};
}
