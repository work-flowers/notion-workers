/**
 * custom-blocks 0.8 → 0.1 row conversion, pure. `notion.ts` holds the hook
 * that feeds it; this half has no runtime SDK import so `node --test` can load
 * it (the SDK's React entry pulls in CSS).
 *
 * 0.8 delivers each row as `{ page, data }`, with typed, camelCased property
 * objects read through `data.getPropertiesById()` (`{ type: "rich_text",
 * richText: [...] }`). The readers in `rows.ts` were written against 0.1's
 * flattened values (plain strings, option names, `{ start_date }` dates,
 * `{ id, table }` pointers) on a `{ id, propertiesByKey, update }` row.
 * `flatten` and `toRow` rebuild that shape.
 *
 * Column permissions (0.8): a column hidden from the viewer is simply absent,
 * so it reads like an unmapped key. A visible column whose value the viewer
 * can't read arrives as `restricted: true`; it flattens to `undefined` (the
 * 0.1 shape has no way to say "unknown") and its key is listed in
 * `restrictedKeys`, and `row.update` drops writes to it, since the host
 * rejects writing a restricted value back.
 *
 * Copied byte-for-byte into every block, with `notion.ts`; see there for why.
 */

import type { DataSourceProperty, DataSourceQueryItem, NotionDataSourceSchema } from "@notionhq/custom-blocks/data-sources"
import type {
	NotionPage,
	NotionPageCover,
	NotionPageIcon,
	NotionPagePropertyValue,
	NotionPagePropertyWrites,
	UpdatePageResult,
} from "@notionhq/custom-blocks/pages"

/** The 0.6 name for `NotionPagePropertyWrites`, kept so the blocks' writers didn't change. */
export type NotionPagePropertyInputMap = NotionPagePropertyWrites

/** A date as 0.1 delivered it. Times keep everything after the `T`, offset included. */
export type FlatDate =
	| { type: "date"; start_date: string }
	| { type: "daterange"; start_date: string; end_date: string }
	| { type: "datetime"; start_date: string; start_time: string; time_zone?: string }
	| {
			type: "datetimerange"
			start_date: string
			start_time: string
			end_date: string
			end_time: string
			time_zone?: string
	  }

export type RecordPointer = { id: string; table: string }

/** A property value as 0.1 delivered it. Empty values are `undefined`. */
export type FlatValue = string | number | boolean | FlatDate | string[] | RecordPointer[]

export type PropertySchema = NotionDataSourceSchema["propertiesById"][string]

type UpdateResult = UpdatePageResult

export type RowUpdateArgs = {
	properties?: NotionPagePropertyInputMap
	icon?: NotionPageIcon
	cover?: NotionPageCover
	is_archived?: boolean
}

/** A data-source row in the 0.1 shape. */
export type Row = {
	id: string
	is_archived?: boolean
	in_trash?: boolean
	propertiesById: { [propertyId: string]: FlatValue | undefined }
	propertiesByKey: { [key: string]: FlatValue | undefined }
	/** Manifest keys whose column is visible but whose value this viewer can't read. */
	restrictedKeys: ReadonlySet<string>
	/** Writes by manifest property key, through the row's source binding. Restricted keys are dropped. */
	update(args: RowUpdateArgs): Promise<UpdateResult>
	archive(): Promise<UpdateResult>
	unarchive(): Promise<UpdateResult>
	/** The 0.8 reference, for anything the 0.1 shape doesn't cover. */
	page: NotionPage
}

function splitDateTime(value: string): { date: string; time?: string } {
	const t = value.indexOf("T")
	return t === -1 ? { date: value } : { date: value.slice(0, t), time: value.slice(t + 1) }
}

/** `{ start, end?, timeZone? }` → 0.1's date variants. */
export function flattenDate(input: { start: string; end?: string | null; timeZone?: string | null }): FlatDate {
	const start = splitDateTime(input.start)
	const end = input.end ? splitDateTime(input.end) : undefined
	const zone = input.timeZone ? { time_zone: input.timeZone } : {}
	if (start.time === undefined) {
		return end ? { type: "daterange", start_date: start.date, end_date: end.date } : { type: "date", start_date: start.date }
	}
	if (!end) return { type: "datetime", start_date: start.date, start_time: start.time, ...zone }
	return {
		type: "datetimerange",
		start_date: start.date,
		start_time: start.time,
		end_date: end.date,
		end_time: end.time ?? "00:00",
		...zone,
	}
}

function plainText(items: readonly Record<string, unknown>[]): string {
	let out = ""
	for (const item of items) {
		if (typeof item.plainText === "string") out += item.plainText
		else {
			const text = item.text as { content?: unknown } | undefined
			if (text && typeof text.content === "string") out += text.content
		}
	}
	return out
}

/**
 * A page id in Notion's dashed, lowercase form, or null if `value` holds none.
 * Accepts dashed or bare ids and page URLs (the id is the last 32 hex digits),
 * so ids from query targets, relation values and `data.url` compare equal.
 */
export function normalizePageId(value: string | null | undefined): string | null {
	if (!value) return null
	const hex = value.split(/[?#]/)[0]!.replace(/-/g, "").match(/[0-9a-f]{32}(?=[^0-9a-f]*$)/i)?.[0]?.toLowerCase()
	if (!hex) return null
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** A page reference's id (dashed), or undefined for a named or containing-page reference. */
export function pageIdOf(page: NotionPage | undefined): string | undefined {
	if (!page || !("pageId" in page.target)) return undefined
	return normalizePageId(page.target.pageId) ?? page.target.pageId
}

const nonEmpty = (s: string | null | undefined): string | undefined => (s ? s : undefined)

/** True for a visible column whose value the viewer can't read (0.8 column permissions). */
export function isRestricted(value: NotionPagePropertyValue | null | undefined): boolean {
	return !!value && "restricted" in value && value.restricted === true
}

/** A 0.8 typed property value → the value 0.1 would have delivered for it. */
export function flatten(value: NotionPagePropertyValue | null | undefined): FlatValue | undefined {
	if (!value || value.restricted === true) return undefined
	switch (value.type) {
		case "title":
			return plainText(value.title)
		case "rich_text":
			return plainText(value.richText)
		case "number":
			return value.number ?? undefined
		case "checkbox":
			return value.checkbox
		case "url":
			return nonEmpty(value.url)
		case "email":
			return nonEmpty(value.email)
		case "phone_number":
			return nonEmpty(value.phoneNumber)
		case "select":
			return nonEmpty(value.select?.name)
		case "status":
			return nonEmpty(value.status?.name)
		case "multi_select":
			return value.multiSelect.flatMap((o) => (o.name ? [o.name] : []))
		case "date":
			return value.date ? flattenDate(value.date) : undefined
		case "people":
			return value.people.map((u) => ({ id: u.id, table: u.object === "group" ? "group" : "notion_user" }))
		case "relation":
			return value.relation.map((r) => ({ id: normalizePageId(r.id) ?? r.id, table: "block" }))
		case "created_time":
			return value.createdTime ? flattenDate({ start: value.createdTime }) : undefined
		case "last_edited_time":
			return value.lastEditedTime ? flattenDate({ start: value.lastEditedTime }) : undefined
		case "created_by":
			return value.createdBy ? [{ id: value.createdBy.id, table: value.createdBy.table }] : []
		case "last_edited_by":
			return value.lastEditedBy ? [{ id: value.lastEditedBy.id, table: value.lastEditedBy.table }] : []
		case "files":
			return nonEmpty(value.files.map((f) => f.name ?? "").filter(Boolean).join(", "))
		case "place":
			return nonEmpty(value.place ? (value.place.name ?? value.place.address ?? null) : null)
		case "unique_id":
			return nonEmpty(value.uniqueId)
		case "formula":
			return nonEmpty(value.formula)
		case "rollup":
			return nonEmpty(value.rollup)
		case "button":
			return nonEmpty(value.button)
		case "verification":
			return nonEmpty(value.verification)
		default:
			// `type: "unknown"`: a property type this SDK doesn't recognise.
			return undefined
	}
}

/** Manifest key → raw property id, from a source's mapped properties. */
export function propertyIdsFromSource(byKey: Readonly<Record<string, DataSourceProperty | undefined>>): Record<string, string | undefined> {
	const out: Record<string, string | undefined> = {}
	for (const [key, property] of Object.entries(byKey)) out[key] = property?.id
	return out
}

/**
 * One query item → a 0.1 row. Built-in timestamps and actors are added under
 * their 0.1 ids (`created_time`, …) as well, since they have no manifest key.
 *
 * `propertyIdsByKey` is the source's current mapping; the snapshot's own
 * `getPropertiesByKey()` mapping wins where it has the key, since that's the
 * mapping the values were read with.
 */
export function toRow(item: DataSourceQueryItem, propertyIdsByKey: Record<string, string | undefined>): Row {
	const { page, data } = item
	const propertiesById: Row["propertiesById"] = {}
	if (data.createdTime) propertiesById.created_time = flattenDate({ start: data.createdTime })
	if (data.lastEditedTime) propertiesById.last_edited_time = flattenDate({ start: data.lastEditedTime })
	if (data.createdBy) propertiesById.created_by = [{ id: data.createdBy.id, table: data.createdBy.table }]
	if (data.lastEditedBy) propertiesById.last_edited_by = [{ id: data.lastEditedBy.id, table: data.lastEditedBy.table }]
	const restrictedIds = new Set<string>()
	for (const [id, value] of Object.entries(data.getPropertiesById())) {
		if (!value) continue
		if (isRestricted(value)) restrictedIds.add(id)
		propertiesById[id] = flatten(value)
	}
	const propertiesByKey: Row["propertiesByKey"] = {}
	const restrictedKeys = new Set<string>()
	const ids = { ...propertyIdsByKey }
	for (const [key, value] of Object.entries(data.getPropertiesByKey())) {
		if (value) ids[key] = value.id
	}
	for (const [key, id] of Object.entries(ids)) {
		if (id === undefined) continue
		propertiesByKey[key] = propertiesById[id]
		if (restrictedIds.has(id)) restrictedKeys.add(key)
	}
	const withoutRestricted = (properties: NotionPagePropertyInputMap | undefined) => {
		if (!properties || restrictedKeys.size === 0) return properties
		const kept: NotionPagePropertyInputMap = {}
		for (const [key, value] of Object.entries(properties)) if (!restrictedKeys.has(key)) kept[key] = value
		return kept
	}
	return {
		id: normalizePageId(page.target.pageId) ?? page.target.pageId,
		is_archived: data.isArchived,
		in_trash: data.inTrash,
		propertiesById,
		propertiesByKey,
		restrictedKeys,
		page,
		update: ({ is_archived, properties, ...rest }) => {
			const kept = withoutRestricted(properties)
			return page.updateByKey({
				...rest,
				...(kept === undefined ? {} : { properties: kept }),
				...(is_archived === undefined ? {} : { isArchived: is_archived }),
			})
		},
		archive: () => page.archive(),
		unarchive: () => page.unarchive(),
	}
}
