/**
 * Notion rows → the reading page's book shape.
 *
 * `getPropertyByKey(key)` returns a typed, camelCased value such as
 * `{ type: "select", select: { name } }`, or null for a column that isn't
 * mapped. Every reader tolerates null, so a missing column reads as empty.
 */
import { isGenre } from "./lib/genres.ts"
import type { ReadingBook } from "./types/reading.ts"

export type Value = { type: string; [field: string]: unknown } | null | undefined
export type Getter = (key: string) => Value
export interface Row {
	pageId: string
	cover: unknown
	get: Getter
}

function text(v: Value): string {
	const parts = v?.type === "title" ? v.title : v?.type === "rich_text" ? v.richText : null
	if (!Array.isArray(parts)) return ""
	return parts.map((p) => p.plainText ?? p.text?.content ?? "").join("").trim()
}

const number = (v: Value) => (typeof v?.number === "number" ? v.number : null)
const option = (v: Value) => (v?.select as { name?: string } | null | undefined)?.name ?? null
const date = (v: Value) => (v?.date as { start?: string } | null | undefined)?.start?.slice(0, 10) ?? null

/** Bookwise serves full-size covers unless asked for a width; the largest one drawn here is 192 px wide. */
export function coverUrl(cover: unknown): string | null {
	const url = (cover as { external?: { url?: string } } | null)?.external?.url
	if (!url) return null
	return url.startsWith("https://bookwise.com/") && !url.includes("?") ? `${url}?w=320` : url
}

/** Null for a row that isn't a book to show: private, or not a tracker book. */
export function toBook({ pageId, cover, get }: Row, status: ReadingBook["status"]): ReadingBook | null {
	const id = Number(text(get("bookId")))
	if (!id || get("private")?.checkbox === true) return null
	const genre = option(get("genre"))
	return {
		id,
		pageId,
		title: text(get("title")) || "Untitled",
		author: text(get("author")) || null,
		status,
		progress: number(get("progress")),
		finished_reading_at: date(get("finished")),
		rating: number(get("rating")),
		review: text(get("review")) || null,
		pages: number(get("pages")),
		cover: coverUrl(cover),
		genre: isGenre(genre) ? genre : null,
	}
}

export function toGoals(rows: Getter[]): Map<number, number> {
	const goals = new Map<number, number>()
	for (const get of rows) {
		const year = Number(text(get("year")))
		const goal = number(get("goal"))
		if (year && goal) goals.set(year, goal)
	}
	return goals
}
