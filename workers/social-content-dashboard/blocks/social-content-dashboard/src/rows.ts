/**
 * Reading Notion rows into `Post`s. Pure, with no runtime SDK import, so
 * `node --test` can load it.
 *
 * `data.getPropertyByKey(key)` returns a typed, camelCased value such as
 * `{ type: "multi_select", multiSelect: [{ name }] }`, or null for a column
 * that isn't bound or that this viewer can't see. Every reader tolerates
 * null, so an unmapped optional column reads as empty, never as a crash.
 */

import type { Post } from "./model.ts"

export type Value = { type: string; [field: string]: unknown } | null
export type Getter = (key: string) => Value

function plain(items: unknown): string {
	if (!Array.isArray(items)) return ""
	let out = ""
	for (const item of items as Record<string, unknown>[]) {
		if (typeof item.plainText === "string") out += item.plainText
		else if (item.text && typeof (item.text as { content?: unknown }).content === "string") {
			out += (item.text as { content: string }).content
		}
	}
	return out
}

export function text(v: Value): string {
	if (!v) return ""
	if (v.type === "title") return plain(v.title)
	if (v.type === "rich_text") return plain(v.richText)
	return ""
}

export function num(v: Value): number | null {
	return v?.type === "number" && typeof v.number === "number" && Number.isFinite(v.number) ? v.number : null
}

const optionName = (o: unknown): string | null =>
	o && typeof (o as { name?: unknown }).name === "string" ? (o as { name: string }).name : null

export function selectName(v: Value): string | null {
	if (v?.type === "select") return optionName(v.select)
	if (v?.type === "status") return optionName(v.status)
	return null
}

export function multiNames(v: Value): string[] {
	if (v?.type !== "multi_select" || !Array.isArray(v.multiSelect)) return []
	return v.multiSelect.map(optionName).filter((n): n is string => n !== null)
}

export function url(v: Value): string | null {
	return v?.type === "url" && typeof v.url === "string" && v.url ? v.url : null
}

export function dateStart(v: Value): string | null {
	if (v?.type !== "date" || !v.date) return null
	const start = (v.date as { start?: unknown }).start
	return typeof start === "string" && start ? start : null
}

/**
 * The calendar day a publication date falls on for the viewer. A date-only
 * value is already a day; a datetime (Scheduled.so writes UTC instants) is
 * converted, so an 08:00 Singapore post doesn't land on the previous day.
 */
export function localDay(start: string, timeZone: string): string {
	if (!start.includes("T")) return start.slice(0, 10)
	const ms = Date.parse(start)
	if (!Number.isFinite(ms)) return start.slice(0, 10)
	try {
		return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(ms)
	} catch {
		return start.slice(0, 10)
	}
}

/** Statuses that count as live. With Status unmapped, every dated post counts. */
export const isPublished = (status: string | null) => status === null || /publish/i.test(status)

/** A post, or null when it isn't published or has no publication date. */
export function toPost(id: string, get: Getter, timeZone: string, today: string): Post | null {
	const start = dateStart(get("publishedAt"))
	if (!start) return null
	const day = localDay(start, timeZone)
	if (day > today) return null
	if (!isPublished(selectName(get("status")))) return null
	return {
		id,
		name: text(get("name")).trim() || "Untitled",
		day,
		channels: multiNames(get("channel")),
		type: selectName(get("type")),
		url: url(get("postUrl")),
		impressions: num(get("impressions")),
		reactions: num(get("reactions")) ?? 0,
		comments: num(get("comments")) ?? 0,
		shares: num(get("shares")) ?? 0,
		clicks: num(get("clicks")) ?? 0,
		followersGained: num(get("followersGained")) ?? 0,
		profileViews: num(get("profileViews")) ?? 0,
		reach: num(get("reach")),
		saves: num(get("saves")),
		sends: num(get("sends")),
	}
}

/**
 * The block reads Social Content one calendar year per query, because the
 * host caps a query at 999 rows and the database already holds ~800 (drafts
 * and cancelled posts included). Always the same number of windows so the
 * hook count never changes; the oldest one is open-ended.
 */
export const YEAR_WINDOWS = 5

export type YearWindow = { onOrAfter: string | null; before: string }

/** `[Jan 1, next Jan 1)` per year, newest first. Half-open, so a row lands in exactly one window. */
export function yearWindows(today: string): YearWindow[] {
	const year = Number(today.slice(0, 4))
	const out: YearWindow[] = []
	for (let i = 0; i < YEAR_WINDOWS; i++) {
		const y = year - i
		out.push({ onOrAfter: i === YEAR_WINDOWS - 1 ? null : `${y}-01-01`, before: `${y + 1}-01-01` })
	}
	return out
}
