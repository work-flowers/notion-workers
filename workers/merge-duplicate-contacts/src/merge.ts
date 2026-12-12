/**
 * Merge a Contact into the record its `Duplicate of` points at.
 *
 * Ported from the merge-duplicate-contacts Zap
 * (work-flowers/zapier-sdk/merge-duplicate-contacts/workflow.ts), behaviour
 * unchanged. That Zap's README is the long-form spec; the short version:
 *
 *   - `Duplicate of` is set only by a person, so it is the decision. The one
 *     thing that declines it is evidence against it: two different LinkedIn
 *     profiles.
 *   - Copy rules: fill empty target fields, never overwrite; OR checkboxes;
 *     UNION every multi-value property; never copy the four duplicate
 *     relations; the source's Primary Email becomes a target Secondary Email.
 *   - Comment on the source with what was copied, then move it to the trash,
 *     unless it has page content, is older than the target, or a relation
 *     could not be fully copied.
 *
 * What changed in the port: the Zap's `ctx.step` retries became the retry
 * loop in `restApi`, and the run re-reads nothing it already read (the Zap
 * re-read both pages inside its merge step only because a step retry could
 * replay on stale state). A failed webhook run is redelivered by the
 * platform, and every write here is safe to replay: unions and fills land
 * in the same state, comments are once per outcome, and an already-trashed
 * source reads as done.
 */

import type { NotionApi } from "./notion.js";

export const CONTACTS_DS = "21991b07-11ac-81a6-a894-000be4a09a67";

// `Duplicate of` and `Duplicated by` are what trigger the merge, so copying
// them is a self-trigger by construction. The `Possible duplicate` pair is a
// review queue: propagating one contact's unresolved questions onto another
// manufactures the next false positive.
export const NEVER_COPY = new Set([
	"Duplicate of",
	"Duplicated by",
	"Possible duplicate of",
	"Possible duplicates",
]);

// People, files and relation properties Notion limits to ONE entry. A union
// can't apply; fill an empty target with the source's first entry instead.
// Hand-maintained: the REST API doesn't expose the limit (the Notion MCP
// schema shows it as `"limit": 1`). `Duplicate of` is also limited but never
// copied. Checked 2026-12-12: Owner and Contact Form.
export const ONE_ENTRY_PROPERTIES = new Set(["Owner", "Contact Form"]);

// A page write may send at most 100 entries to one relation, and a PATCH
// replaces the whole list. Over that, links are added from the related
// page's reverse side instead (first hit 2026-12-08, Meeting Notes at 151).
export const MAX_RELATION_ENTRIES = 100;

// Links added from the related side per merge. Above this the merge stops
// short and the source stays for a person to finish. Set to 10 in the Zap to
// cap Zapier tasks (Dennis, 2026-12-08); kept as-is in the port.
export const MAX_REVERSE_LINKS = 10;

const READ_ONLY_TYPES = new Set([
	"formula",
	"rollup",
	"created_time",
	"created_by",
	"last_edited_time",
	"last_edited_by",
	"unique_id",
	"button",
	"verification",
]);

// Same marker as the Zap, so comments the Zap already posted still count:
// one comment per (source, target, outcome).
const COMMENT_MARKER = "[merge-duplicate-contacts";
export type CommentKind = "declined" | "mutual" | "merged";
export function commentTag(kind: CommentKind): string {
	return `${COMMENT_MARKER}:${kind}]`;
}

// --- Pure helpers ----------------------------------------------------------

export function firstString(...vals: unknown[]): string | null {
	for (const v of vals) if (typeof v === "string" && v.trim() !== "") return v;
	return null;
}

/** Notion page ids reach us in both hyphenated and bare spellings. */
export function sameId(a: string | null, b: string | null): boolean {
	if (!a || !b) return false;
	return a.replace(/-/g, "").toLowerCase() === b.replace(/-/g, "").toLowerCase();
}

/** Tokens lowercased, punctuation stripped, SORTED: "Sim Lionel" equals
 *  "Lionel Sim". "" for anything under two tokens. */
export function normalizeNameKey(name: string): string {
	const tokens = (name ?? "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, " ")
		.split(" ")
		.filter(Boolean)
		.sort();
	return tokens.length >= 2 ? tokens.join(" ") : "";
}

/** A LinkedIn profile slug, "" when not a profile URL. */
export function linkedinSlug(url: string | null): string {
	const m = (url ?? "").toLowerCase().match(/linkedin\.com\/in\/([^/?#]+)/);
	return m?.[1] ?? "";
}

function plainTitle(prop: any): string {
	return (prop?.title ?? [])
		.map((t: any) => firstString(t?.plain_text))
		.filter(Boolean)
		.join(" ");
}

/**
 * The target's Secondary Email options with the source's Primary Email
 * appended, or null when nothing needs to change. Case-insensitive, never
 * drops an existing option. (Anna Gibaeva's merge, 2026-10-21, lost the
 * source Primary before this.)
 */
export function secondaryWithSourcePrimary(
	sourcePrimary: string | null,
	targetPrimary: string | null,
	targetSecondaries: Array<{ name?: string }> | null,
): Array<{ name: string }> | null {
	if (!sourcePrimary || !targetPrimary) return null;
	const key = sourcePrimary.trim().toLowerCase();
	if (targetPrimary.trim().toLowerCase() === key) return null;
	const current = (targetSecondaries ?? [])
		.map((o) => firstString(o?.name))
		.filter((n): n is string => n !== null);
	if (current.some((n) => n.trim().toLowerCase() === key)) return null;
	return [...current, sourcePrimary.trim()].map((name) => ({ name }));
}

export function isEmptyValue(prop: any): boolean {
	if (!prop) return true;
	switch (prop.type) {
		case "title":
			return plainTitle(prop).trim() === "";
		case "rich_text":
			return (prop.rich_text ?? []).length === 0;
		case "number":
			return prop.number === null || prop.number === undefined;
		case "select":
			return !prop.select;
		case "status":
			return !prop.status;
		case "date":
			return !prop.date;
		case "checkbox":
			return prop.checkbox !== true;
		case "url":
			return !firstString(prop.url);
		case "email":
			return !firstString(prop.email);
		case "phone_number":
			return !firstString(prop.phone_number);
		case "multi_select":
			return (prop.multi_select ?? []).length === 0;
		case "people":
			return (prop.people ?? []).length === 0;
		case "relation":
			return (prop.relation ?? []).length === 0;
		case "files":
			return (prop.files ?? []).length === 0;
		default:
			return true;
	}
}

/** Notion's answer to trashing an already-trashed page: the state we asked
 *  for, so success. Narrow on purpose: status AND message. */
export function isAlreadyTrashed(status: number, body: string): boolean {
	return status === 400 && /archived/i.test(body);
}

/** Why the merged source must NOT be trashed automatically, or null. */
export function archiveBlocker(opts: {
	hasContent: boolean | null;
	sourceOlder: boolean;
	mergeIncomplete?: string | null;
}): string | null {
	if (opts.mergeIncomplete) return opts.mergeIncomplete;
	if (opts.hasContent === null) return "could not check whether it has page content";
	if (opts.hasContent) return "it has page content, which the merge does not copy";
	if (opts.sourceOlder)
		return "it is OLDER than the record it was merged into, so check the survivor is the one you want";
	return null;
}

/** Does a refused patch look like a people/files property over a one-entry
 *  limit? Only adds a pointer to ONE_ENTRY_PROPERTIES to the error. */
export function isEntryLimitError(rejected: string, patch: Record<string, unknown>): boolean {
	if (!/Notion 400/.test(rejected) || !/validation_error/.test(rejected)) return false;
	return Object.values(patch).some(
		(v: any) =>
			(Array.isArray(v?.people) && v.people.length > 1) ||
			(Array.isArray(v?.files) && v.files.length > 1),
	);
}

/** The synced property name of a two-way relation's schema entry. */
export function reverseOf(schemaProp: any): { reverse: string | null; why: string | null } {
	const rel = schemaProp?.relation;
	if (!rel) return { reverse: null, why: "not a relation in the Contacts schema" };
	const synced = firstString(rel?.dual_property?.synced_property_name);
	if (rel.type === "dual_property" && synced) return { reverse: synced, why: null };
	return {
		reverse: null,
		why: "one-way relation, so it can't be written from the related pages' side",
	};
}

export interface Verdict {
	merge: boolean;
	reason: string;
}

/** Carry out a person-set `Duplicate of` unless the records contradict it. */
export function corroborate(source: PageState, target: PageState): Verdict {
	const sName = normalizeNameKey(plainTitle(source.properties["Name"]));
	const tName = normalizeNameKey(plainTitle(target.properties["Name"]));
	const sLi = linkedinSlug(firstString(source.properties["Linkedin"]?.url));
	const tLi = linkedinSlug(firstString(target.properties["Linkedin"]?.url));

	if (sLi && tLi && sLi !== tLi) {
		return {
			merge: false,
			reason: `different LinkedIn profiles (${sLi} vs ${tLi}) — these are two different people`,
		};
	}
	if (sLi && tLi && sLi === tLi) {
		return { merge: true, reason: `same LinkedIn profile (${sLi})` };
	}
	if (sName && tName && sName === tName) {
		return { merge: true, reason: `equivalent names ("${sName}")` };
	}
	return {
		merge: true,
		reason: `set by a person; names differ ("${sName || "?"}" vs "${tName || "?"}") and no LinkedIn conflict`,
	};
}

// --- Notion reads ----------------------------------------------------------

export interface PageState {
	id: string;
	gone: boolean;
	properties: Record<string, any>;
	createdTime: string | null;
}

/** Null when the read fails for a non-transient reason (transient ones are
 *  retried, then thrown, by the api). A 404 reads as gone. */
export async function readPage(api: NotionApi, pageId: string): Promise<PageState | null> {
	const res = await api.request("GET", `/pages/${pageId}`);
	if (res.status === 404) return { id: pageId, gone: true, properties: {}, createdTime: null };
	if (!res.ok) return null;
	const body = res.json;
	if (body?.object !== "page") return null;
	return {
		id: firstString(body?.id) ?? pageId,
		gone: body?.in_trash === true || body?.archived === true || body?.is_archived === true,
		properties: body?.properties ?? {},
		createdTime: firstString(body?.created_time),
	};
}

/**
 * A relation in a page read is capped at 25 entries and flagged `has_more`.
 * Paging it is not optional: a union built from a truncated list would prune
 * everything past the cap on write. Null if the full list can't be read.
 */
async function readFullRelation(
	api: NotionApi,
	pageId: string,
	propertyId: string,
): Promise<string[] | null> {
	const ids: string[] = [];
	let cursor: string | null = null;
	for (let guard = 0; guard < 40; guard++) {
		const path =
			`/pages/${pageId}/properties/${propertyId}?page_size=100` +
			(cursor ? `&start_cursor=${encodeURIComponent(cursor)}` : "");
		const res = await api.request("GET", path);
		if (!res.ok) return null;
		for (const item of res.json?.results ?? []) {
			const id = firstString(item?.relation?.id);
			if (id && !ids.some((x) => sameId(x, id))) ids.push(id);
		}
		if (res.json?.has_more !== true) return ids;
		cursor = firstString(res.json?.next_cursor);
		if (!cursor) return ids;
	}
	return ids;
}

/** Relation ids for a property, paging when the page read was truncated. */
export async function relationIds(
	api: NotionApi,
	page: PageState,
	name: string,
): Promise<string[] | null> {
	const prop = page.properties[name];
	if (!prop || prop.type !== "relation") return [];
	if (prop.has_more === true) {
		const propertyId = firstString(prop.id);
		if (!propertyId) return null;
		return await readFullRelation(api, page.id, propertyId);
	}
	const ids: string[] = [];
	for (const rel of prop.relation ?? []) {
		const id = firstString(rel?.id);
		if (id && !ids.some((x) => sameId(x, id))) ids.push(id);
	}
	return ids;
}

/** Does the page have any body blocks? Null when the read fails. */
async function hasPageContent(api: NotionApi, pageId: string): Promise<boolean | null> {
	const res = await api.request("GET", `/blocks/${pageId}/children?page_size=1`);
	if (!res.ok) return null;
	return (res.json?.results ?? []).length > 0;
}

/**
 * Relations whose related data source this integration can't read. Notion
 * leaves links to pages an integration can't see out of a page read, so a
 * union built on such a relation could silently drop links: the merge refuses
 * instead. The Zap's Zapier connection could see everything; the Worker's
 * integration has to be shared with each related database.
 */
export async function inaccessibleRelations(
	api: NotionApi,
	schema: Record<string, any>,
): Promise<string[]> {
	const byDs = new Map<string, string[]>();
	for (const [name, prop] of Object.entries(schema)) {
		if (prop?.type !== "relation" || NEVER_COPY.has(name)) continue;
		const ds = firstString(prop?.relation?.data_source_id);
		if (!ds || sameId(ds, CONTACTS_DS)) continue;
		byDs.set(ds, [...(byDs.get(ds) ?? []), name]);
	}
	const missing: string[] = [];
	await Promise.all(
		[...byDs.entries()].map(async ([ds, names]) => {
			const res = await api.request("GET", `/data_sources/${ds}`);
			if (!res.ok) missing.push(...names.map((n) => `${n} (${res.status})`));
		}),
	);
	return missing.sort();
}

async function readContactsSchema(api: NotionApi): Promise<Record<string, any>> {
	const res = await api.request("GET", `/data_sources/${CONTACTS_DS}`);
	if (!res.ok) {
		throw new Error(`could not read the Contacts schema (${res.status}): ${res.text.slice(0, 300)}`);
	}
	return res.json?.properties ?? {};
}

// --- Notion writes ---------------------------------------------------------

/** Silent: no page-update or Person-property notifications. Database
 *  automations and integration webhooks still fire. */
const SILENT = { mode: "silent" } as const;

async function patchPage(
	api: NotionApi,
	pageId: string,
	properties: Record<string, unknown>,
): Promise<{ rejected: string | null }> {
	const res = await api.request("PATCH", `/pages/${pageId}`, {
		properties,
		notifications: SILENT,
	});
	if (res.ok) return { rejected: null };
	return { rejected: `Notion ${res.status} patching ${pageId}: ${res.text.slice(0, 400)}` };
}

async function hasPriorComment(
	api: NotionApi,
	pageId: string,
	targetId: string,
	kind: CommentKind,
): Promise<boolean> {
	const res = await api.request("GET", `/comments?block_id=${pageId}&page_size=100`);
	if (!res.ok) return false;
	const bare = targetId.replace(/-/g, "");
	const tag = commentTag(kind);
	for (const c of res.json?.results ?? []) {
		const text = (c?.rich_text ?? []).map((t: any) => t?.plain_text ?? "").join("");
		if (text.includes(tag) && text.replace(/-/g, "").includes(bare)) return true;
	}
	return false;
}

/** Comment once per (source, target, outcome). */
async function commentOnce(
	api: NotionApi,
	pageId: string,
	targetId: string,
	kind: CommentKind,
	message: string,
): Promise<boolean> {
	if (await hasPriorComment(api, pageId, targetId, kind)) return false;
	const res = await api.request("POST", "/comments", {
		parent: { page_id: pageId },
		rich_text: [{ text: { content: `${commentTag(kind)} ${message}` } }],
	});
	if (!res.ok) console.warn(`comment on ${pageId} failed (${res.status}): ${res.text.slice(0, 200)}`);
	return res.ok;
}

// --- The merge plan --------------------------------------------------------

export interface RelationOverflow {
	property: string;
	targetCount: number;
	additions: string[];
}

export interface MergePlan {
	patch: Record<string, unknown>;
	copied: Array<{ property: string; how: string }>;
	skipped: Array<{ property: string; why: string }>;
	overflow: RelationOverflow[];
}

/**
 * Build the target's patch from the source. Text-like values FILL an empty
 * target field and never overwrite; every multi-value field is a UNION. A
 * write that removes an existing value is always a bug.
 */
export async function planMerge(
	api: NotionApi,
	source: PageState,
	target: PageState,
): Promise<MergePlan> {
	const patch: Record<string, unknown> = {};
	const copied: Array<{ property: string; how: string }> = [];
	const skipped: Array<{ property: string; why: string }> = [];
	const overflow: RelationOverflow[] = [];

	for (const [name, sProp] of Object.entries(source.properties)) {
		const type = (sProp as any)?.type;
		if (NEVER_COPY.has(name)) {
			skipped.push({ property: name, why: "never copied (trigger / review queue)" });
			continue;
		}
		if (READ_ONLY_TYPES.has(type)) continue;
		if (isEmptyValue(sProp)) continue;

		const tProp = target.properties[name];
		if (tProp === undefined) {
			skipped.push({ property: name, why: "absent on target" });
			continue;
		}

		switch (type) {
			case "title":
			case "rich_text":
			case "number":
			case "select":
			case "status":
			case "date":
			case "url":
			case "email":
			case "phone_number":
			case "files": {
				if (!isEmptyValue(tProp)) {
					skipped.push({ property: name, why: "target already set" });
					continue;
				}
				if (type === "files" && ONE_ENTRY_PROPERTIES.has(name)) {
					patch[name] = { files: (sProp as any).files.slice(0, 1) };
					copied.push({
						property: name,
						how: "filled empty target field (first file only, one-file property)",
					});
					break;
				}
				patch[name] = { [type]: (sProp as any)[type] };
				copied.push({ property: name, how: "filled empty target field" });
				break;
			}

			case "checkbox": {
				if (tProp.checkbox === true) continue;
				patch[name] = { checkbox: true };
				copied.push({ property: name, how: "OR'd to true" });
				break;
			}

			case "multi_select": {
				const existing: any[] = tProp.multi_select ?? [];
				const names = new Set(existing.map((o: any) => o?.name));
				const additions = (sProp as any).multi_select.filter(
					(o: any) => o?.name && !names.has(o.name),
				);
				if (additions.length === 0) continue;
				patch[name] = {
					multi_select: [...existing, ...additions].map((o: any) => ({ name: o.name })),
				};
				copied.push({ property: name, how: `union, +${additions.length} value(s)` });
				break;
			}

			case "people": {
				if (ONE_ENTRY_PROPERTIES.has(name)) {
					if (!isEmptyValue(tProp)) {
						skipped.push({ property: name, why: "one-person property, target already set" });
						continue;
					}
					const first = (sProp as any).people.find((p: any) => p?.id);
					if (!first) continue;
					patch[name] = { people: [{ id: first.id }] };
					copied.push({ property: name, how: "filled empty target field (one-person property)" });
					break;
				}
				const existing: any[] = tProp.people ?? [];
				const ids = new Set(existing.map((p: any) => p?.id));
				const additions = (sProp as any).people.filter((p: any) => p?.id && !ids.has(p.id));
				if (additions.length === 0) continue;
				patch[name] = {
					people: [...existing, ...additions].map((p: any) => ({ id: p.id })),
				};
				copied.push({ property: name, how: `union, +${additions.length} person` });
				break;
			}

			case "relation": {
				if (ONE_ENTRY_PROPERTIES.has(name)) {
					const tOne = await relationIds(api, target, name);
					if (tOne === null || tOne.length > 0) {
						skipped.push({ property: name, why: "one-entry relation, target already set" });
						continue;
					}
					const sOne = await relationIds(api, source, name);
					const first = (sOne ?? []).find((id) => !sameId(id, target.id));
					if (!first) continue;
					patch[name] = { relation: [{ id: first }] };
					copied.push({ property: name, how: "filled empty target field (one-entry relation)" });
					break;
				}
				const tIds = await relationIds(api, target, name);
				const sIds = await relationIds(api, source, name);
				if (tIds === null || sIds === null) {
					skipped.push({
						property: name,
						why: "relation truncated and could not be paged — refusing a partial union",
					});
					continue;
				}
				const union = [...tIds];
				for (const id of sIds) {
					if (!union.some((x) => sameId(x, id)) && !sameId(id, target.id)) union.push(id);
				}
				if (union.length === tIds.length) continue;
				if (union.length > MAX_RELATION_ENTRIES) {
					overflow.push({
						property: name,
						targetCount: tIds.length,
						additions: union.slice(tIds.length),
					});
					continue;
				}
				patch[name] = { relation: union.map((id) => ({ id })) };
				copied.push({ property: name, how: `union, +${union.length - tIds.length} link(s)` });
				break;
			}

			default:
				skipped.push({ property: name, why: `unhandled type "${type}"` });
		}
	}

	const secondaries = secondaryWithSourcePrimary(
		firstString(source.properties["Primary Email"]?.email),
		firstString(target.properties["Primary Email"]?.email),
		(patch["Secondary Email"] as any)?.multi_select ??
			target.properties["Secondary Email"]?.multi_select ??
			null,
	);
	if (secondaries) {
		patch["Secondary Email"] = { multi_select: secondaries };
		copied.push({ property: "Primary Email", how: "added to Secondary Email" });
	}

	return { patch, copied, skipped, overflow };
}

// --- Relations over the write limit ----------------------------------------

type ReverseOutcome = "linked" | "already" | string;

/** Add `targetId` to one related page's reverse relation, as a union. */
async function linkFromRelatedPage(
	api: NotionApi,
	relatedId: string,
	reverse: string,
	targetId: string,
): Promise<ReverseOutcome> {
	const page = await readPage(api, relatedId);
	if (!page) return "could not read the page";
	if (page.gone) return "page is in the trash";
	if (page.properties[reverse]?.type !== "relation") return `page has no "${reverse}" relation`;
	const ids = await relationIds(api, page, reverse);
	if (ids === null) return `could not read its full "${reverse}" list`;
	if (ids.some((x) => sameId(x, targetId))) return "already";
	if (ids.length + 1 > MAX_RELATION_ENTRIES) {
		return `its "${reverse}" would exceed ${MAX_RELATION_ENTRIES} entries`;
	}
	const { rejected } = await patchPage(api, relatedId, {
		[reverse]: { relation: [...ids, targetId].map((id) => ({ id })) },
	});
	return rejected ?? "linked";
}

export async function writeOverflow(
	api: NotionApi,
	schema: Record<string, any>,
	overflow: RelationOverflow[],
	targetId: string,
): Promise<{
	copied: Array<{ property: string; how: string }>;
	incomplete: Array<{ property: string; why: string }>;
}> {
	const copied: Array<{ property: string; how: string }> = [];
	const incomplete: Array<{ property: string; why: string }> = [];
	if (overflow.length === 0) return { copied, incomplete };

	const totalLinks = overflow.reduce((n, o) => n + o.additions.length, 0);
	if (totalLinks > MAX_REVERSE_LINKS) {
		for (const o of overflow) {
			incomplete.push({
				property: o.property,
				why:
					`${o.additions.length} link(s) to add over Notion's ${MAX_RELATION_ENTRIES}-per-write limit; ` +
					`${totalLinks} in this merge is over the ${MAX_REVERSE_LINKS}-link cap, so add them by hand`,
			});
		}
		return { copied, incomplete };
	}

	for (const o of overflow) {
		const rev = reverseOf(schema[o.property]);
		if (!rev.reverse) {
			incomplete.push({
				property: o.property,
				why: `${o.targetCount + o.additions.length} entries is over Notion's ${MAX_RELATION_ENTRIES}-per-write limit, and ${rev.why}`,
			});
			continue;
		}
		let linked = 0;
		let already = 0;
		const failed: string[] = [];
		for (const relatedId of o.additions) {
			const outcome = await linkFromRelatedPage(api, relatedId, rev.reverse, targetId);
			if (outcome === "linked") linked++;
			else if (outcome === "already") already++;
			else failed.push(`${relatedId}: ${outcome}`);
		}
		if (linked + already > 0) {
			copied.push({
				property: o.property,
				how: `union, +${linked + already} link(s) added from the related pages' "${rev.reverse}" side (over Notion's ${MAX_RELATION_ENTRIES}-per-write limit)`,
			});
		}
		if (failed.length > 0) {
			incomplete.push({
				property: o.property,
				why: `${failed.length} of ${o.additions.length} link(s) could not be added from the related side (${failed.slice(0, 3).join("; ")}${failed.length > 3 ? "; …" : ""})`,
			});
		}
	}
	return { copied, incomplete };
}

// --- The run ---------------------------------------------------------------

export interface MergeOptions {
	/** Read and plan only: no patch, comment or trash. */
	dryRun?: boolean;
}

export async function mergeContact(
	api: NotionApi,
	sourceId: string,
	opts: MergeOptions = {},
): Promise<Record<string, unknown>> {
	const source = await readPage(api, sourceId);
	if (!source) throw new Error(`could not read source page ${sourceId}`);
	if (source.gone) return { sourceId, skipped: true, reason: "source is in the trash" };

	const dupLinks = await relationIds(api, source, "Duplicate of");
	if (dupLinks === null) throw new Error("could not read Duplicate of");

	// Structural non-starters. Silent by design.
	if (dupLinks.length === 0) return { sourceId, skipped: true, reason: "Duplicate of is empty" };
	if (dupLinks.length > 1) {
		return {
			sourceId,
			skipped: true,
			reason: `Duplicate of has ${dupLinks.length} targets; expected one`,
		};
	}
	const targetId = dupLinks[0];
	if (sameId(targetId, sourceId)) {
		return { sourceId, skipped: true, reason: "Duplicate of points at itself" };
	}

	const target = await readPage(api, targetId);
	if (!target) throw new Error(`could not read target page ${targetId}`);
	if (target.gone) return { sourceId, targetId, skipped: true, reason: "target is in the trash" };

	const targetDupLinks = await relationIds(api, target, "Duplicate of");
	if (targetDupLinks === null) throw new Error("could not read target Duplicate of");
	if (targetDupLinks.some((id) => sameId(id, sourceId))) {
		const commented = opts.dryRun
			? false
			: await commentOnce(
					api,
					sourceId,
					targetId,
					"mutual",
					`Not merged: this record and ${targetId} each have "Duplicate of" pointing at ` +
						`the other, which is machine-made and has no survivor. Clear one side to ` +
						`choose which record should be kept.`,
				);
		return { sourceId, targetId, skipped: true, reason: "mutual Duplicate of", commented };
	}

	const verdict = corroborate(source, target);
	if (!verdict.merge) {
		const commented = opts.dryRun
			? false
			: await commentOnce(
					api,
					sourceId,
					targetId,
					"declined",
					`Not merged into ${targetId}: ${verdict.reason}. If these really are the same ` +
						`person, merge them by hand; if not, clear "Duplicate of".`,
				);
		return { sourceId, targetId, merged: false, reason: verdict.reason, commented };
	}

	const schema = await readContactsSchema(api);
	const unreadable = await inaccessibleRelations(api, schema);
	if (unreadable.length > 0) {
		throw new Error(
			`Not merging ${sourceId} into ${targetId}: this Worker's integration can't read the ` +
				`database behind ${unreadable.join(", ")}, so a relation union could drop links. ` +
				`Share those databases with the integration, then set Duplicate of again.`,
		);
	}

	const plan = await planMerge(api, source, target);
	const sourceOlder =
		source.createdTime !== null &&
		target.createdTime !== null &&
		source.createdTime < target.createdTime;
	const hasContent = await hasPageContent(api, sourceId);

	if (opts.dryRun) {
		const overLinkCap =
			plan.overflow.reduce((n, o) => n + o.additions.length, 0) > MAX_REVERSE_LINKS;
		return {
			sourceId,
			targetId,
			dryRun: true,
			reason: verdict.reason,
			patch: plan.patch,
			copied: plan.copied,
			skippedProperties: plan.skipped,
			overflow: plan.overflow,
			sourceOlderThanTarget: sourceOlder,
			wouldArchive:
				archiveBlocker({
					hasContent,
					sourceOlder,
					mergeIncomplete: overLinkCap ? "over the reverse-link cap" : null,
				}) === null,
			archiveBlockedBy: archiveBlocker({ hasContent, sourceOlder }),
		};
	}

	let patched = false;
	if (Object.keys(plan.patch).length > 0) {
		const { rejected } = await patchPage(api, targetId, plan.patch);
		if (rejected) {
			throw new Error(
				`Merging ${sourceId} into ${targetId} was refused, nothing was written: ${rejected}` +
					(isEntryLimitError(rejected, plan.patch)
						? ". A people or files property sent more than one entry; if Notion limits it to one, add it to ONE_ENTRY_PROPERTIES."
						: ""),
			);
		}
		patched = true;
	}

	const overflowResult = await writeOverflow(api, schema, plan.overflow, targetId);
	const copiedAll = [...plan.copied, ...overflowResult.copied];
	const relationLimit = overflowResult.incomplete[0];
	const blocker = archiveBlocker({
		hasContent,
		sourceOlder,
		mergeIncomplete: relationLimit
			? `${relationLimit.property} was not fully copied: ${relationLimit.why}` +
				(overflowResult.incomplete.length > 1
					? ` (and ${overflowResult.incomplete
							.slice(1)
							.map((x) => x.property)
							.join(", ")})`
					: "")
			: null,
	});

	// Posted before the trash: Notion rejects comments on a trashed page.
	const commented = await commentOnce(
		api,
		sourceId,
		targetId,
		"merged",
		(copiedAll.length > 0
			? `Merged into ${targetId} (${verdict.reason}). Copied: ` +
				`${copiedAll.map((c) => `${c.property} (${c.how})`).join(", ")}. `
			: `Already merged into ${targetId} (${verdict.reason}) — the target had ` +
				`nothing left to take from this record. `) +
			(blocker
				? `Left in place: ${blocker}. Archive this record by hand when you are happy with the result.`
				: `Moved this record to the trash; restore it from there within 30 days if the merge was wrong.`),
	);

	// Trashing also hands the source's email Table rows to the survivor:
	// contact-emails-to-zapier-table gets page.deleted and reads Duplicate of.
	let archived = false;
	if (!blocker) {
		const res = await api.request("PATCH", `/pages/${sourceId}`, {
			in_trash: true,
			notifications: SILENT,
		});
		if (!res.ok && !isAlreadyTrashed(res.status, res.text)) {
			throw new Error(
				`Merged into ${targetId}, but trashing source ${sourceId} failed (${res.status}): ${res.text.slice(0, 300)}`,
			);
		}
		archived = true;
	}

	return {
		sourceId,
		targetId,
		merged: patched || overflowResult.copied.length > 0,
		reason: verdict.reason,
		copied: copiedAll,
		skippedProperties: [...plan.skipped, ...overflowResult.incomplete],
		sourceOlderThanTarget: sourceOlder,
		archived,
		archiveBlockedBy: blocker,
		commented,
	};
}
