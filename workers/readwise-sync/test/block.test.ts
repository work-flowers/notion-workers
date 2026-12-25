import assert from "node:assert/strict"
import { test } from "node:test"

import { placeNear } from "../blocks/reading-tracker/src/lib/place.ts"
import { GENRES } from "../blocks/reading-tracker/src/lib/genres.ts"
import { coverUrl, toBook, toGoals, type Value } from "../blocks/reading-tracker/src/rows.ts"
import { GENRES as WORKER_GENRES } from "../src/book-genres.ts"

const rich = (s: string) => ({ type: "rich_text", richText: [{ plainText: s }] })
const row = (over: Record<string, Value> = {}) => {
	const values: Record<string, Value> = {
		title: { type: "title", title: [{ plainText: "An " }, { plainText: "Example" }] },
		bookId: rich("42"),
		author: rich("A. Writer"),
		finished: { type: "date", date: { start: "2026-01-31" } },
		rating: { type: "number", number: 4.25 },
		pages: { type: "number", number: 200 },
		genre: { type: "select", select: { name: "Tech & AI" } },
		private: { type: "checkbox", checkbox: false },
		...over,
	}
	return { pageId: "p1", cover: null, get: (key: string) => values[key] ?? null }
}

test("a row becomes a book, and unmapped columns read as empty", () => {
	assert.deepEqual(toBook(row(), "finished"), {
		id: 42, pageId: "p1", title: "An Example", author: "A. Writer", status: "finished", progress: null,
		finished_reading_at: "2026-01-31", rating: 4.25, review: null, pages: 200, cover: null, genre: "Tech & AI",
	})
})

test("private books and highlight-only rows are left out", () => {
	assert.equal(toBook(row({ private: { type: "checkbox", checkbox: true } }), "finished"), null)
	assert.equal(toBook(row({ bookId: rich("h99") }), "finished"), null)
	assert.equal(toBook(row({ bookId: null }), "finished"), null)
})

test("an unknown or missing genre is unclassified", () => {
	assert.equal(toBook(row({ genre: null }), "finished")?.genre, null)
	assert.equal(toBook(row({ genre: { type: "select", select: { name: "Cookery" } } }), "finished")?.genre, null)
})

test("only Bookwise covers are asked for a smaller width", () => {
	const cover = (url: string) => ({ type: "external", external: { url } })
	assert.equal(coverUrl(cover("https://bookwise.com/product/cover/1/x")), "https://bookwise.com/product/cover/1/x?w=320")
	assert.equal(coverUrl(cover("https://m.media-amazon.com/a.jpg")), "https://m.media-amazon.com/a.jpg")
	assert.equal(coverUrl(null), null)
})

test("goals are keyed by year, skipping blank rows", () => {
	const goal = (year: string, n: number | null) => (key: string): Value =>
		key === "year" ? { type: "title", title: [{ plainText: year }] } : { type: "number", number: n }
	assert.deepEqual([...toGoals([goal("2026", 100), goal("2027", null), goal("", 5)])], [[2026, 100]])
})

test("the details panel stays inside the block", () => {
	assert.equal(placeNear(1000, 600, 2000, 16), 700)
	assert.equal(placeNear(10, 600, 2000, 16), 16)
	assert.equal(placeNear(1990, 600, 2000, 16), 1384)
	assert.equal(placeNear(300, 600, 500, 16), 16)
})

test("the block and the worker list the same genres", () => {
	assert.deepEqual([...GENRES], [...WORKER_GENRES])
})
