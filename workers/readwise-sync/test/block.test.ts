import assert from "node:assert/strict"
import { test } from "node:test"

import { climbView } from "../blocks/reading-tracker/src/lib/climb.ts"
import { placeNear } from "../blocks/reading-tracker/src/lib/place.ts"
import { marks, nearest } from "../blocks/reading-tracker/src/lib/highlights.ts"
import { GENRES } from "../blocks/reading-tracker/src/lib/genres.ts"
import { coverUrl, toBook, toGoals, toHighlights, type Value } from "../blocks/reading-tracker/src/rows.ts"
import { GENRES as WORKER_GENRES } from "../src/book-genres.ts"

const rich = (s: string) => ({ type: "rich_text", richText: [{ plainText: s }] })
const row = (over: Record<string, Value> = {}) => {
	const values: Record<string, Value> = {
		title: { type: "title", title: [{ plainText: "An " }, { plainText: "Example" }] },
		bookId: rich("42"),
		readwiseId: rich("7"),
		author: rich("A. Writer"),
		finished: { type: "date", date: { start: "2026-01-31" } },
		rating: { type: "number", number: 4.25 },
		pages: { type: "number", number: 200 },
		genre: { type: "select", select: { name: "Tech & AI" } },
		private: { type: "checkbox", checkbox: false },
		...over,
	}
	return { cover: null, get: (key: string) => values[key] ?? null }
}

test("a row becomes a book, and unmapped columns read as empty", () => {
	assert.deepEqual(toBook(row(), "finished"), {
		id: 42, readwiseId: "7", title: "An Example", author: "A. Writer", status: "finished", progress: null,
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

test("a cover is the page cover's address", () => {
	assert.equal(coverUrl({ type: "external", external: { url: "https://m.media-amazon.com/a.jpg" } }), "https://m.media-amazon.com/a.jpg")
	assert.equal(coverUrl(null), null)
})

test("goals are keyed by year, skipping blank rows", () => {
	const goal = (year: string, n: number | null) => (key: string): Value =>
		key === "year" ? { type: "title", title: [{ plainText: year }] } : { type: "number", number: n }
	assert.deepEqual([...toGoals([goal("2026", 100), goal("2027", null), goal("", 5)])], [[2026, 100]])
})

test("the details panel stays on screen, from its top", () => {
	assert.equal(placeNear(1000, 600, 0, 2000, 16), 700)
	assert.equal(placeNear(10, 600, 0, 2000, 16), 16)
	assert.equal(placeNear(1990, 600, 0, 2000, 16), 1384)
	assert.equal(placeNear(1000, 600, 900, 1700, 16), 916)
	assert.equal(placeNear(1000, 600, 900, 1300, 16), 916)
})

test("the block and the worker list the same genres", () => {
	assert.deepEqual([...GENRES], [...WORKER_GENRES])
})

test("highlights are in reading order, without empty rows", () => {
	const row = (id: string, words: string, location: number | null) => ({
		id,
		get: (key: string): Value =>
			key === "text" ? { type: "title", title: [{ plainText: words }] } : key === "location" ? { type: "number", number: location } : null,
	})
	assert.deepEqual(toHighlights([row("b", "Second", 90), row("c", "", 50), row("a", "First", 10)]), [
		{ id: "a", text: "First", note: null, location: 10 },
		{ id: "b", text: "Second", note: null, location: 90 },
	])
})

test("the climb keeps the whole stack in view, and only ever draws back", () => {
	for (const [width, height] of [[1076, 1140], [1280, 690], [390, 650]]) {
		let before = Number.POSITIVE_INFINITY
		for (let tall = 0.3; tall < 60; tall += 0.5) {
			const { y, scale, elevation } = climbView(width, height, tall, 270, 110, 0)
			const half = ((tall * Math.cos(elevation) + 11.2 * Math.sin(elevation)) * scale) / 2
			assert.ok(y - half > 0 && y + half < height * 0.84, `${width} wide, ${tall} tall`)
			assert.ok(scale <= before)
			before = scale
		}
	}
})

test("marks sit at each highlight's place in the book, or evenly without one", () => {
	const at = (...locations: (number | null)[]) => marks(locations.map((location, i) => ({ id: String(i), text: "x", note: null, location })))
	assert.deepEqual(at(50, 100, 200), [0.25, 0.5, 1])
	assert.deepEqual(at(null, null, null), [0, 0.5, 1])
	assert.deepEqual(at(null), [0])
	assert.equal(nearest([0.25, 0.5, 1], 0.7), 1)
	assert.equal(nearest([0.25, 0.5, 1], 0), 0)
})
