import assert from "node:assert/strict"
import { test } from "node:test"

import { groupBooks, liveBooks, type ExportedBook } from "../src/highlights.ts"
import { publicBooks, type HighlightBook, type TrackerBook } from "../src/readwise.ts"

const highlight = (id: number, is_deleted = false) => ({
	id, is_deleted, text: "An invented passage.", note: "", location: id,
})
const book = (over: Partial<ExportedBook>): ExportedBook => ({
	user_book_id: 1, title: "An Example", category: "books", highlights: [highlight(1)], ...over,
})

test("only books with live highlights are kept, and one split over pages is joined", () => {
	const found = liveBooks([
		{
			results: [
				book({ highlights: [highlight(1), highlight(2, true)] }),
				book({ user_book_id: 2, category: "articles" }),
				book({ user_book_id: 3, is_deleted: true }),
				book({ user_book_id: 4, highlights: [highlight(5, true)] }),
			],
		},
		{ results: [book({ highlights: [highlight(6)] })] },
	])
	assert.deepEqual(found.map((b) => [b.user_book_id, b.highlights.map((h) => h.id)]), [[1, [1, 6]]])
})

test("books are grouped up to the size, and a bigger one stands alone", () => {
	const books = [{ id: 3, num_highlights: 60 }, { id: 1, num_highlights: 50 }, { id: 2, num_highlights: 50 }, { id: 4, num_highlights: 600 }, { id: 5, num_highlights: 1 }]
	assert.deepEqual(groupBooks(books, 100), [[1, 2], [3], [4], [5]])
	assert.deepEqual(groupBooks([], 100), [])
})

test("private books, deleted ones and books outside the tracker are left out", () => {
	const tracked = (id: number, over = {}) =>
		({ id, title: `Example ${id}`, author: "A Writer", status: "finished", is_private: false, product: null, ...over }) as TrackerBook
	const marked = (id: number, num_highlights = 3) =>
		({ id: id * 100, title: `Example ${id}`, author: "A Writer", asin: null, num_highlights }) as HighlightBook
	const found = publicBooks(
		[tracked(1), tracked(2, { is_private: true }), tracked(3, { status: "deleted" }), tracked(4)],
		[marked(1), marked(2), marked(3), marked(4, 0), marked(5)],
	)
	assert.deepEqual(found.map((b) => b.id), [100])
})
