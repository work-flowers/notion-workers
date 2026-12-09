/**
 * Reading Notion rows into the model's plain shapes, and choosing which date
 * windows to query. Pure, with no runtime SDK import, so `node --test` can load
 * it (the SDK's React entry pulls in CSS).
 *
 * A row arrives as `{ page, data }`; `data.getPropertyByKey(key)` returns a
 * typed, camelCased value such as `{ type: "rich_text", richText: [...] }`, or
 * null for a column that isn't bound or that this viewer can't see. Every
 * reader here tolerates null, so an unmapped column reads as empty, never as a
 * crash.
 */

import { addDays, daysBetween, type LogEntry, type LogKind, type Period, type UsageRow, type Zap } from "./model.ts"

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

/** A date's start: `YYYY-MM-DD`, or a full ISO time when the value has one. */
export function dateStart(v: Value): string | null {
	if (v?.type !== "date" || !v.date) return null
	const start = (v.date as { start?: unknown }).start
	return typeof start === "string" && start ? start : null
}

export function selectName(v: Value): string | null {
	if (v?.type !== "select" || !v.select) return null
	const name = (v.select as { name?: unknown }).name
	return typeof name === "string" ? name : null
}

export function url(v: Value): string | null {
	return v?.type === "url" && typeof v.url === "string" && v.url ? v.url : null
}

/** A usage row, or null when it lacks the day or the Zap it belongs to. */
export function toUsage(get: Getter): UsageRow | null {
	const day = dateStart(get("day"))?.slice(0, 10)
	const workflowId = text(get("workflowId")).trim()
	if (!day || !workflowId) return null
	return {
		day,
		workflowId,
		zap: text(get("zapName")).trim(),
		runs: num(get("runs")) ?? 0,
		skipped: num(get("skipped")) ?? 0,
		failed: num(get("failed")) ?? 0,
		tasks: num(get("tasks")) ?? 0,
		unmatched: num(get("unmatched")) ?? 0,
		lastRun: dateStart(get("lastRun")),
		timeZone: text(get("timeZone")).trim() || null,
	}
}

/**
 * A block can't navigate inside Notion, so a Zap opens through
 * `openExternalUrl` with the row's own page URL, which Notion routes back to
 * the page.
 */
export const notionPageUrl = (pageId: string) => `https://www.notion.so/${pageId.replace(/-/g, "")}`

export function toZap(pageId: string, get: Getter): Zap | null {
	const workflowId = text(get("workflowId")).trim()
	if (!workflowId) return null
	return {
		workflowId,
		name: text(get("name")).trim(),
		status: selectName(get("status")),
		link: pageId ? notionPageUrl(pageId) : null,
	}
}

const KINDS: readonly LogKind[] = ["Note", "Reading", "Plan"]

export function toLog(id: string, get: Getter): LogEntry {
	const kind = selectName(get("kind"))
	return {
		id,
		title: text(get("title")).trim(),
		date: dateStart(get("date"))?.slice(0, 10) ?? null,
		kind: KINDS.includes(kind as LogKind) ? (kind as LogKind) : null,
		ngzTasks: num(get("ngzTasks")),
		allTasks: num(get("allTasks")),
		planTasks: num(get("planTasks")),
	}
}

// -- Query windows ---------------------------------------------------------------

/**
 * A query returns at most 999 rows, and a busy account writes ~40 rows a day,
 * so a whole period can't come back in one query. Rows are loaded in 7-day
 * windows instead, aligned to a fixed Monday so the same week is always the
 * same query: moving between periods reuses the windows already open rather
 * than refetching.
 */
export const WINDOW_DAYS = 7
/** Fixed hook count: the block opens exactly this many window queries. */
export const MAX_WINDOWS = 16
const ANCHOR = "2001-01-01" // a Monday

export function windowsFor(ranges: Period[]): { windows: Period[]; dropped: boolean } {
	const idx = new Set<number>()
	for (const r of ranges) {
		if (r.start > r.end) continue
		const a = Math.floor(daysBetween(ANCHOR, r.start) / WINDOW_DAYS)
		const b = Math.floor(daysBetween(ANCHOR, r.end) / WINDOW_DAYS)
		for (let i = a; i <= b; i++) idx.add(i)
	}
	// Newest first, so a cap drops the oldest weeks (the previous period's
	// start) rather than the ones the tiles are built on.
	const sorted = [...idx].sort((x, y) => y - x)
	const kept = sorted.slice(0, MAX_WINDOWS)
	return {
		windows: kept.map((i) => {
			const start = addDays(ANCHOR, i * WINDOW_DAYS)
			return { start, end: addDays(start, WINDOW_DAYS - 1) }
		}),
		dropped: sorted.length > kept.length,
	}
}
