/**
 * Notion rows → the reading page's book shape.
 *
 * `getPropertyByKey(key)` returns a typed, camelCased value such as
 * `{ type: "select", select: { name } }`, or null for a column that isn't
 * mapped. Every reader tolerates null, so a missing column reads as empty.
 */
import { isGenre } from "./lib/genres.ts"
import type { BookHighlight } from "./lib/highlights.ts"
import type { ReadingBook } from "./types/reading.ts"

export type Value = { type: string; [field: string]: unknown } | null | undefined
export type Getter = (key: string) => Value
export interface Row {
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

/** The page cover, which the worker writes as a direct image address: a block can't follow a redirect to another host. */
export function coverUrl(cover: unknown): string | null {
	return (cover as { external?: { url?: string } } | null)?.external?.url ?? null
}

/** Null for a row that isn't a book to show: private, or not a tracker book. */
export function toBook({ cover, get }: Row, status: ReadingBook["status"]): ReadingBook | null {
	const id = Number(text(get("bookId")))
	if (!id || get("private")?.checkbox === true) return null
	const genre = option(get("genre"))
	return {
		id,
		readwiseId: text(get("readwiseId")),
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

/** A Readwise heading tag, such as ".h1", which marks the passage as a heading rather than saying something about it. */
const HEADING = /^\.h\d$/

/** One text column of highlights, as the worker writes them (record in its src/highlights.ts). */
export function parseHighlights(column: string): Omit<BookHighlight, "id">[] {
	return column.split("⁂").slice(1).map((record) => {
		const [, location = "", body = ""] = record.match(/^ ?(\d*)\n?([^]*)$/) ?? []
		const [words = "", note = ""] = body.split("\n✎ ")
		const heading = HEADING.test(note.trim())
		return {
			text: words.trim(),
			note: heading ? null : note.trim() || null,
			heading,
			location: location ? Number(location) : null,
		}
	})
}

/** A book's highlights, in the order the worker wrote them: reading order. */
export function toHighlights(get: Getter): BookHighlight[] {
	const found: BookHighlight[] = []
	for (let i = 1; ; i++) {
		const column = text(get(`text${i}`))
		if (!column) return found
		for (const h of parseHighlights(column)) if (h.text) found.push({ id: String(found.length), ...h })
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
