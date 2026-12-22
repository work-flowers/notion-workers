/**
 * One enrichment run for one Contact: the body of the enrich-contact-records
 * Zap (work-flowers/zapier-sdk, PR 429) with its `ctx.step`s and
 * `sdk.fetch`es replaced by direct calls, plus the LinkedIn name search
 * (namesearch.ts). The Zap's README is the long-form spec; the differences
 * are listed in this worker's README ("What the port changed").
 */
import { contactFromPage } from "./contact.js";
import { companyKeys, pickNameSearchHit, profileAtCompany } from "./namesearch.js";
import type { NotionApi } from "./notion.js";
import { harvestHits, harvestRow, type Sources } from "./sources.js";
import {
	type ContactData,
	type EnrichedData,
	type IdentityCorroboration,
	type WorkflowResult,
	MIN_PHOTO_BYTES,
	NOTES_PROPERTY,
	PHOTO_UPLOAD_POLL_ATTEMPTS,
	PlaceholderPhotoError,
	RICH_TEXT_MAX_CHARS,
	apolloPersonUsable,
	apolloRawEmail,
	asciiUrl,
	corroborateEnrichedIdentity,
	dedupeAddresses,
	extractEnrichedFromApollo,
	extractEnrichedFromHarvest,
	firstString,
	harvestRowUsable,
	hasWorkPrimary,
	isArchivedResponse,
	isFreemail,
	isOwnWriteEchoCandidate,
	lacksIdentifier,
	mergeApolloEmail,
	normalizeLinkedin,
	notesRichText,
	outcomeSummary,
	photoFilename,
	richText,
	sameAddress,
	selectOption,
} from "./rules.js";

export interface Deps {
	notion: NotionApi;
	sources: Sources;
	/** ISO timestamp, for Last Enriched and the notes' date. */
	now: () => string;
	sleep: (ms: number) => Promise<void>;
	/** The bot user of the Worker's Notion integration: the last editor of
	 *  every write this Worker makes, for the echo test. */
	botUserId: () => Promise<string>;
	log: (msg: string) => void;
}

export interface RunOptions {
	/** The run came in on the Enrich button's webhook: an explicit request,
	 *  never skipped as an echo or for lacking an identifier, and always
	 *  writes its outcome. */
	pressedByUser: boolean;
	/** The Notion user who pressed the button, @mentioned at the start of the
	 *  notes. Absent on automatic runs. */
	clickedBy?: string | null;
	/** Look everything up, write nothing (no photo import, no PATCH), and
	 *  return what would have been written. */
	dryRun: boolean;
}

export type RunResult = Record<string, unknown>;

// --- HarvestAPI lookup ---------------------------------------------------------

interface HarvestFound {
	enriched: EnrichedData;
	row: any;
}

/** HarvestAPI profile lookup by URL. Every outcome that is not a profile
 *  with a verified address pushes a reason for the notes; an error never
 *  throws, so a failing vendor falls through to the next source. */
async function findHarvestProfile(
	deps: Deps,
	url: string,
	pageId: string,
	reasons: string[],
): Promise<HarvestFound | null> {
	let row: any = null;
	try {
		const res = await deps.sources.harvestProfile(asciiUrl(url));
		if (res.status === 404) {
			row = null;
		} else if (!res.ok) {
			reasons.push(`harvestapi error: http ${res.status}: ${res.text.slice(0, 300)}`);
			deps.log(`HarvestAPI failed for ${pageId}: ${res.status}`);
			return null;
		} else {
			row = harvestRow(res.json);
		}
	} catch (err) {
		reasons.push(`harvestapi error: ${String((err as Error)?.message ?? err)}`);
		deps.log(`HarvestAPI failed for ${pageId}: ${String(err)}`);
		return null;
	}
	if (!harvestRowUsable(row)) {
		reasons.push("harvestapi returned no result");
		deps.log(`HarvestAPI found no profile for ${pageId} at ${url}`);
		return null;
	}
	const enriched = extractEnrichedFromHarvest(row);
	// Field names only, no values: the raw REST shape differs from the Zapier
	// app's, so this is what to read when a field comes back blank.
	deps.log(
		`HarvestAPI profile keys: ${Object.keys(row).join(",")}; ` +
			`experience[0] keys: ${Object.keys(row?.experience?.[0] ?? {}).join(",")}; ` +
			`employer ${enriched.employerDomain || "blank"}; ` +
			`jobTitle ${enriched.jobTitle ? "found" : "blank"}`,
	);
	if (!enriched.newEmail) {
		const unwritable = firstString(row?.email, row?.emails?.[0]?.email) ?? "";
		reasons.push(
			unwritable
				? `harvestapi found ${unwritable} but could not verify it; not written`
				: "harvestapi found the profile but no email",
		);
	}
	deps.log(
		`HarvestAPI found ${pageId}'s profile` +
			(enriched.newEmail ? " with a verified email" : " without a verified email"),
	);
	return { enriched, row };
}

// --- Apollo (fallback source) --------------------------------------------------

async function enrichViaApollo(
	deps: Deps,
	contact: ContactData,
	reasons: string[],
): Promise<{ data: EnrichedData; identity: IdentityCorroboration } | null> {
	const name = Boolean(contact.matchFirstName && contact.matchLastName);
	if (!contact.primaryEmail && !contact.linkedinUrl && !(name && contact.domain)) {
		const why = !name
			? "skipped — no email, LinkedIn URL or first + last name to match on"
			: "skipped — no email or LinkedIn URL, and no company domain to pair with the name";
		reasons.push(`apollo ${why}`);
		deps.log(`Apollo ${why} for ${contact.pageId}`);
		return null;
	}

	const body: Record<string, unknown> = {
		// Keep credit spend minimal: no phone data, no personal emails.
		reveal_personal_emails: false,
		reveal_phone_number: false,
	};
	if (contact.matchFirstName) body.first_name = contact.matchFirstName;
	if (contact.matchLastName) body.last_name = contact.matchLastName;
	if (contact.domain) body.domain = contact.domain;
	if (contact.primaryEmail) body.email = contact.primaryEmail;
	if (contact.linkedinUrl) body.linkedin_url = asciiUrl(contact.linkedinUrl);

	let person: any = null;
	try {
		const res = await deps.sources.apolloMatch(body);
		if (!res.ok) {
			reasons.push(`apollo error: http ${res.status}: ${res.text.slice(0, 300)}`);
			deps.log(`Apollo failed for ${contact.pageId}: ${res.status}`);
			return null;
		}
		person = res.json?.person ?? null;
	} catch (err) {
		reasons.push(`apollo error: ${String((err as Error)?.message ?? err)}`);
		return null;
	}
	if (!apolloPersonUsable(person)) {
		reasons.push("apollo returned no result");
		deps.log(`Apollo found no match for ${contact.pageId}`);
		return null;
	}

	const data = extractEnrichedFromApollo(person);
	const identity = corroborateEnrichedIdentity(contact, data);
	data.identity = identity;
	if (!identity.verified) {
		// A fuzzy match nothing ties to this contact: keep nothing that carries
		// identity. The address goes to Path U and is named in the notes.
		if (data.linkedinUrl) {
			reasons.push(
				`apollo match not corroborated (${identity.how}); its LinkedIn URL ${data.linkedinUrl} was not used`,
			);
		}
		data.linkedinUrl = "";
		data.profilePicUrl = "";
	}
	if (!data.newEmail) {
		const raw = apolloRawEmail(person?.email);
		reasons.push(
			raw
				? `apollo found ${raw} but its status is ${firstString(person?.email_status) ?? "unknown"}; not written`
				: "apollo found the person but no email",
		);
	}
	deps.log(
		`Apollo matched ${contact.pageId} (${identity.verified ? "corroborated" : "NOT corroborated"}: ${identity.how})`,
	);
	return { data, identity };
}

// --- LinkedIn name search ---------------------------------------------------------

interface NameSearchOutcome {
	/** The confirmed profile, when there was exactly one at the company. */
	found: HarvestFound | null;
	/** Profiles to list in the notes otherwise. */
	candidates: string[];
}

async function linkedinNameSearch(
	deps: Deps,
	contact: ContactData,
	reasons: string[],
): Promise<NameSearchOutcome> {
	const none: NameSearchOutcome = { found: null, candidates: [] };
	const first = contact.matchFirstName;
	const last = contact.matchLastName;
	const keys = companyKeys(contact.companyName, contact.domain);
	if (!first || !last || !keys.length) {
		deps.log(`Name search not tried for ${contact.pageId}: needs first + last name and a company`);
		return none;
	}
	let hits: any[] = [];
	try {
		const res = await deps.sources.harvestSearch({
			firstName: first,
			lastName: last,
			company: contact.companyName,
		});
		if (!res.ok) {
			reasons.push(`linkedin name search error: http ${res.status}: ${res.text.slice(0, 200)}`);
			return none;
		}
		hits = harvestHits(res.json);
	} catch (err) {
		reasons.push(`linkedin name search error: ${String((err as Error)?.message ?? err)}`);
		return none;
	}
	const pick = pickNameSearchHit(hits, first, last, keys);
	deps.log(
		`Name search for ${contact.pageId}: ${hits.length} hits, ` +
			(pick.match ? `one at the company (${pick.match})` : `${pick.candidates.length} candidates`),
	);
	if (!pick.match) {
		reasons.push(
			pick.candidates.length
				? "linkedin name search found no single profile at the contact's company"
				: "linkedin name search found no profile",
		);
		return { found: null, candidates: pick.candidates };
	}
	const lookupReasons: string[] = [];
	const found = await findHarvestProfile(deps, pick.match, contact.pageId, lookupReasons);
	if (!found) {
		reasons.push(...lookupReasons);
		return { found: null, candidates: [pick.match] };
	}
	if (!profileAtCompany(found.row, found.enriched.employerDomain, contact.domain, keys)) {
		reasons.push("linkedin name search's match does not list the contact's company as current employer");
		return { found: null, candidates: [pick.match] };
	}
	reasons.push(...lookupReasons);
	return { found, candidates: [] };
}

// --- Profile photo storage (Path C) ------------------------------------------

/** Hand `photoUrl` to Notion to fetch and store, returning the file upload id
 *  to attach as icon and cover. Throws on failure, `PlaceholderPhotoError`
 *  when the imported file is LinkedIn's silhouette rather than a photo. The
 *  status poll is what reads the file's type and size, so it stays. */
async function storeProfilePhoto(deps: Deps, photoUrl: string): Promise<string> {
	const created = await deps.notion.request("POST", "/file_uploads", {
		mode: "external_url",
		external_url: photoUrl,
		filename: photoFilename(photoUrl),
	});
	if (!created.ok) {
		throw new Error(`file_upload create failed (${created.status}): ${created.text}`);
	}
	const uploadId = firstString(created.json?.id);
	if (!uploadId) throw new Error("file_upload create returned no id");

	let upload: any = created.json;
	let status = firstString(upload?.status) ?? "pending";
	for (let i = 0; i < PHOTO_UPLOAD_POLL_ATTEMPTS && status === "pending"; i++) {
		if (i > 0) await deps.sleep(1000);
		const poll = await deps.notion.request("GET", `/file_uploads/${uploadId}`);
		if (!poll.ok) throw new Error(`file_upload poll failed (${poll.status}): ${poll.text}`);
		upload = poll.json;
		status = firstString(upload?.status) ?? "pending";
	}
	if (status !== "uploaded") {
		throw new Error(`Notion could not import the photo (status: ${status})`);
	}
	const contentType = (firstString(upload?.content_type) ?? "").toLowerCase();
	const contentLength = typeof upload?.content_length === "number" ? upload.content_length : null;
	if (contentType.includes("svg")) {
		throw new PlaceholderPhotoError(`${contentType}, ${contentLength ?? "?"} bytes`);
	}
	if (contentLength !== null && contentLength < MIN_PHOTO_BYTES) {
		throw new PlaceholderPhotoError(`${contentType || "unknown type"}, ${contentLength} bytes`);
	}
	return uploadId;
}

// --- The contact page write ----------------------------------------------------

interface PageWrite {
	properties: Record<string, unknown>;
	stampEnriched: boolean;
	uploadId: string | null;
	notes: string;
	/** Notion user to @mention at the start of the notes. */
	mention?: string | null;
}

/** The PATCH body a write sends. Silent, except when the notes @mention
 *  someone: `silent` also suppresses the alert for a mention. */
function buildPatch(deps: Deps, w: PageWrite): Record<string, any> {
	const now = deps.now();
	const properties: Record<string, unknown> = { ...w.properties };
	if (w.stampEnriched) properties["Last Enriched"] = { date: { start: now } };
	properties[NOTES_PROPERTY] = { rich_text: notesRichText(`${now.slice(0, 10)}: ${w.notes}`, w.mention) };
	const body: Record<string, any> = { properties, notifications: { mode: w.mention ? "default" : "silent" } };
	if (w.uploadId) {
		const file = { type: "file_upload", file_upload: { id: w.uploadId } };
		body.icon = file;
		body.cover = file;
	}
	return body;
}

/** One PATCH of the contact page. A 400 naming the photo or the notes
 *  property is retried once without that part, and a refused write with an
 *  @mention once without the mention, so none can cost the run its property
 *  updates; a trashed page ends the run quietly; anything else
 *  throws (429/409/5xx are already retried in notion.ts). */
async function writeContactPage(
	deps: Deps,
	pageId: string,
	w: PageWrite,
): Promise<{ archived: boolean; iconError?: string; notesError?: string }> {
	const body = buildPatch(deps, w);
	let iconError: string | undefined;
	let notesError: string | undefined;
	let mentioning = Boolean(w.mention);
	for (;;) {
		const res = await deps.notion.request("PATCH", `/pages/${pageId}`, body);
		if (res.ok) return { archived: false, iconError, notesError };
		if (isArchivedResponse(res.status, res.text)) {
			deps.log(`Contact page ${pageId} is archived; skipping update.`);
			return { archived: true };
		}
		const detail = `${res.status}: ${res.text.slice(0, 500)}`;
		if (res.status === 400 && body.icon && /file_upload|icon|cover/i.test(res.text)) {
			deps.log(`Icon/cover rejected for ${pageId}; writing without it (${detail})`);
			delete body.icon;
			delete body.cover;
			iconError = `Notion rejected the stored photo (${detail})`;
			continue;
		}
		// Whatever the message says: how Notion words a user it won't mention
		// isn't documented, and the write is worth more than the mention.
		if (mentioning && (res.status === 400 || res.status === 403 || res.status === 404)) {
			deps.log(`Write with an @mention of ${w.mention} rejected for ${pageId}; writing without the mention (${detail})`);
			const plain = buildPatch(deps, { ...w, mention: null });
			body.properties[NOTES_PROPERTY] = plain.properties[NOTES_PROPERTY];
			body.notifications = plain.notifications;
			mentioning = false;
			continue;
		}
		if (res.status === 400 && body.properties[NOTES_PROPERTY] && res.text.includes(NOTES_PROPERTY)) {
			deps.log(`${NOTES_PROPERTY} rejected for ${pageId}; writing without it (${detail})`);
			delete body.properties[NOTES_PROPERTY];
			notesError = detail;
			continue;
		}
		throw new Error(`Contact page PATCH failed (${detail})`);
	}
}

// --- Update the contact (the Zap's inline sub-Zap) --------------------------------

interface ContactOutcome {
	emailPath: string;
	iconUpdated: boolean;
	iconError?: string;
	unverifiedEmail?: string;
	identity?: string;
	linkedinWritten: boolean;
	pageWritten?: false;
}

async function updateContactRecord(
	deps: Deps,
	opts: RunOptions,
	contact: ContactData,
	enriched: EnrichedData,
	candidates: string[],
	describe: (outcome: ContactOutcome) => string,
): Promise<ContactOutcome & { notesError?: string; plannedPatch?: unknown; photoToImport?: string }> {
	// An enriched name only fills a blank part: it never replaces the CRM's.
	const firstName = contact.firstName || enriched.firstName;
	const lastName = contact.lastName || enriched.lastName;
	const fullName = `${firstName} ${lastName}`.trim();

	// LinkedIn URL: write only a real change (the loop guard's first layer).
	const ownSlug = normalizeLinkedin(contact.linkedinUrl);
	const foundSlug = normalizeLinkedin(enriched.linkedinUrl);
	const linkedinToWrite =
		!foundSlug || foundSlug === ownSlug
			? ""
			: !ownSlug || enriched.source === "harvestapi"
				? enriched.linkedinUrl
				: "";

	// Identity corroboration gates the address before any path sees it.
	const identity = enriched.newEmail
		? (enriched.identity ?? corroborateEnrichedIdentity(contact, enriched))
		: { verified: true, how: "no email returned" };
	const unverifiedEmail = enriched.newEmail && !identity.verified ? enriched.newEmail : "";
	const newEmail = unverifiedEmail ? "" : enriched.newEmail;
	if (unverifiedEmail) {
		deps.log(`Enriched email ${unverifiedEmail} not written to ${contact.pageId} — ${identity.how}`);
	}

	const hasNewEmail = Boolean(newEmail);
	const hasExistingEmail = Boolean(contact.primaryEmail);
	const sameEmail = hasNewEmail && hasExistingEmail && sameAddress(contact.primaryEmail, newEmail);
	const noPriorEmail = hasNewEmail && !hasExistingEmail;
	const differentEmail = hasNewEmail && hasExistingEmail && !sameEmail;

	const properties: Record<string, unknown> = {};
	const written: Record<string, string> = {};
	const setText = (name: string, value: string) => {
		if (value) {
			properties[name] = { rich_text: richText(value) };
			written[name] = value.slice(0, RICH_TEXT_MAX_CHARS).trim();
		}
	};
	const setSelect = (name: string, value: string) => {
		const option = selectOption(value);
		if (option) {
			properties[name] = { select: { name: option } };
			written[name] = option;
		}
	};
	if (fullName) {
		properties["Name"] = { title: richText(fullName) };
		written["Name"] = fullName;
	}
	if (linkedinToWrite) properties["Linkedin"] = { url: linkedinToWrite };
	setText("Job Title", enriched.jobTitle);
	setText("First Name", firstName);
	setText("Last Name", lastName);
	setText("Bio", enriched.bio);
	setSelect("Country", enriched.country);
	setSelect("City", enriched.city);
	const setPrimary = (email: string) => {
		properties["Primary Email"] = { email };
		// Compared like the text properties below, so re-setting the address
		// the contact already holds is not "something new". (The Zap left this
		// out of the comparison, so a same-address Path D run always wrote.)
		written["Primary Email"] = email;
	};
	const setSecondaries = (emails: string[]) => {
		if (emails.length) properties["Secondary Email"] = { multi_select: emails.map((name) => ({ name })) };
	};

	let emailPath: string;
	if (unverifiedEmail) {
		emailPath = "unverified-email"; // Path U
	} else if (sameEmail || noPriorEmail) {
		emailPath = "same-or-no-prior"; // Path D
		setPrimary(newEmail);
	} else if (differentEmail && isFreemail(contact.primaryEmail) && !isFreemail(newEmail)) {
		emailPath = "promote-over-freemail"; // Path G-promote
		setPrimary(newEmail);
		setSecondaries(
			dedupeAddresses([...contact.secondaryEmails, contact.primaryEmail]).filter(
				(e) => !sameAddress(e, newEmail),
			),
		);
	} else if (differentEmail) {
		emailPath = "new-email"; // Path G
		setSecondaries(
			dedupeAddresses([...contact.secondaryEmails, newEmail]).filter(
				(e) => !sameAddress(e, contact.primaryEmail),
			),
		);
	} else {
		emailPath = "no-new-email";
	}

	// Path C: profile photo -> icon and cover, uploaded into Notion.
	let uploadId: string | null = null;
	let iconError: string | undefined;
	let photoToImport: string | undefined;
	if (enriched.profilePicUrl) {
		if (opts.dryRun) {
			photoToImport = enriched.profilePicUrl;
		} else {
			try {
				uploadId = await storeProfilePhoto(deps, enriched.profilePicUrl);
			} catch (err) {
				if (err instanceof PlaceholderPhotoError) {
					deps.log(`Placeholder photo skipped for ${contact.pageId}: ${err.message}`);
				} else {
					iconError = String((err as Error)?.message ?? err);
				}
			}
		}
	}

	const outcome: ContactOutcome = {
		emailPath,
		iconUpdated: Boolean(uploadId),
		iconError,
		unverifiedEmail: unverifiedEmail || undefined,
		identity: unverifiedEmail ? identity.how : undefined,
		linkedinWritten: Boolean(linkedinToWrite),
	};

	// Skip a write with nothing new (Zap, 2026-12-14). Still free here, but it
	// keeps Last Enriched meaning "this run found something".
	const changed = Object.keys(properties).filter(
		(name) => !(name in written) || written[name] !== (contact.current[name] ?? ""),
	);
	if (
		!changed.length &&
		!uploadId &&
		!photoToImport &&
		!unverifiedEmail &&
		!candidates.length &&
		!opts.pressedByUser
	) {
		deps.log(`Nothing new for ${contact.pageId}; page not written.`);
		return { ...outcome, pageWritten: false };
	}

	const write: PageWrite = { properties, stampEnriched: true, uploadId, notes: describe(outcome), mention: opts.clickedBy };
	if (opts.dryRun) {
		return { ...outcome, plannedPatch: buildPatch(deps, write), photoToImport };
	}
	const res = await writeContactPage(deps, contact.pageId, write);
	if (res.archived) return { emailPath: "page-archived", iconUpdated: false, linkedinWritten: false };
	if (res.iconError) {
		outcome.iconUpdated = false;
		outcome.iconError = res.iconError;
	}
	// The email -> contact Zapier Table is NOT written here, unlike the Zap:
	// the Primary/Secondary Email edit fires the Contacts automation that runs
	// contact-emails-to-zapier-table, which indexes every address on the
	// contact. See README "What the port changed".
	return { ...outcome, notesError: res.notesError };
}

// --- The run ---------------------------------------------------------------------

export async function enrichContact(deps: Deps, pageId: string, opts: RunOptions): Promise<RunResult> {
	const read = await deps.notion.request("GET", `/pages/${pageId}`);
	if (!read.ok) {
		throw new Error(
			`Could not read contact ${pageId} (${read.status}): ${read.text.slice(0, 300)}. ` +
				"If 404, the Worker's integration may not have access to Contacts.",
		);
	}
	const page = read.json;
	if (page?.in_trash || page?.archived) {
		deps.log(`Contact ${pageId} is in the trash; skipping.`);
		return { skipped: "in-trash", pageId };
	}
	const contact = contactFromPage(page, opts.pressedByUser);

	// The echo of this Worker's own write (the Zap's "Loop guard").
	if (isOwnWriteEchoCandidate(contact) && contact.lastEditedBy === (await deps.botUserId())) {
		deps.log(
			`Skipping ${pageId}: triggered by this Worker's own write (last edit ${contact.lastEditedTime}, Last Enriched ${contact.lastEnriched}).`,
		);
		return { skipped: "own-write-echo", pageId };
	}
	if (lacksIdentifier(contact)) {
		deps.log(`Skipping ${pageId}: no Primary Email and no LinkedIn URL (automatic run).`);
		return { skipped: "no-email-or-linkedin", pageId };
	}

	deps.log(`Enriching contact ${pageId}: ${contact.firstName} ${contact.lastName}`.trim());

	// 1. HarvestAPI by the contact's own URL. 2. Apollo when that gave no
	// verified address (unless a work Primary means Apollo can't add one).
	// 3. The handoff: Apollo's corroborated URL back to HarvestAPI.
	const reasons: string[] = [];
	let harvest: EnrichedData | null = null;
	let linkedinViaApollo = false;
	let apollo: { data: EnrichedData; identity: IdentityCorroboration } | null = null;

	if (contact.linkedinUrl) {
		harvest = (await findHarvestProfile(deps, contact.linkedinUrl, pageId, reasons))?.enriched ?? null;
	}

	let enrichedData: EnrichedData | null = harvest;
	if (harvest && !harvest.newEmail && hasWorkPrimary(contact)) {
		reasons.push("apollo not asked, the Primary Email is already a work address");
	} else if (!harvest?.newEmail) {
		apollo = await enrichViaApollo(deps, contact, reasons);
		if (apollo && harvest) {
			enrichedData = apollo.data.newEmail ? mergeApolloEmail(harvest, apollo.data, apollo.identity) : harvest;
		} else if (apollo && !contact.linkedinUrl && apollo.data.linkedinUrl) {
			const handoff = (await findHarvestProfile(deps, apollo.data.linkedinUrl, pageId, reasons))?.enriched;
			if (!handoff) {
				enrichedData = apollo.data;
			} else {
				linkedinViaApollo = true;
				enrichedData = handoff.newEmail
					? {
							...handoff,
							identity: {
								verified: true,
								how: `resolved from the LinkedIn URL of an Apollo match that ${apollo.identity.how}`,
							},
						}
					: apollo.data.newEmail
						? mergeApolloEmail(handoff, apollo.data, apollo.identity)
						: handoff;
			}
		} else if (apollo) {
			enrichedData = apollo.data;
		}
	}

	// 4. The LinkedIn name search: still no profile URL at all.
	let linkedinViaNameSearch = false;
	let candidates: string[] = [];
	if (!contact.linkedinUrl && !enrichedData?.linkedinUrl) {
		const search = await linkedinNameSearch(deps, contact, reasons);
		candidates = search.candidates;
		if (search.found) {
			linkedinViaNameSearch = true;
			const profile = search.found.enriched;
			const apolloData = apollo?.data;
			enrichedData =
				!profile.newEmail && apolloData?.newEmail && apollo
					? mergeApolloEmail(profile, apolloData, apollo.identity)
					: profile;
		}
	}

	if (!enrichedData) {
		const result: WorkflowResult = {
			pageId,
			enriched: false,
			reason: reasons.join("; ") || "no result from enrichment",
			reasons,
			linkedinCandidates: candidates.length ? candidates : undefined,
		};
		// An automatic run that found nothing writes nothing; one with name
		// search candidates writes them to the notes, and a button press
		// always records why.
		if (!opts.pressedByUser && !candidates.length) {
			deps.log(`Nothing found for ${pageId}; page not written.`);
			return { ...result, pageWritten: false };
		}
		const write: PageWrite = {
			properties: {},
			stampEnriched: false,
			uploadId: null,
			notes: outcomeSummary(result),
			mention: opts.clickedBy,
		};
		if (opts.dryRun) return { ...result, dryRun: true, plannedPatch: buildPatch(deps, write) };
		const res = await writeContactPage(deps, pageId, write);
		return res.archived ? { ...result, emailPath: "page-archived" } : { ...result, notesError: res.notesError };
	}

	const base: WorkflowResult = {
		pageId,
		enriched: true,
		source: enrichedData.source,
		emailSource:
			enrichedData.emailSource && enrichedData.emailSource !== enrichedData.source
				? enrichedData.emailSource
				: undefined,
		linkedinViaApollo: linkedinViaApollo || undefined,
		linkedinViaNameSearch: linkedinViaNameSearch || undefined,
		linkedinCandidates: candidates.length ? candidates : undefined,
		reasons: reasons.length ? reasons : undefined,
	};
	const update = await updateContactRecord(deps, opts, contact, enrichedData, candidates, (outcome) =>
		outcomeSummary({ ...base, ...outcome }),
	);
	return { ...base, ...update, ...(opts.dryRun ? { dryRun: true } : {}) };
}
