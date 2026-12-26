import assert from "node:assert/strict"
import { test } from "node:test"

import { bookHighlights, groupBooks, type ExportedBook } from "../src/highlights.ts"

const highlight = (id: number, is_deleted = false) => ({
	id, is_deleted, text: "An invented passage.", note: "", location: id, highlighted_at: null, readwise_url: null,
})
const book = (over: Partial<ExportedBook>): ExportedBook => ({
	user_book_id: 1, title: "An Example", category: "books", highlights: [highlight(1)], ...over,
})

test("only books' highlights are kept, and deletions are marked", () => {
	const found = bookHighlights({
		results: [
			book({ highlights: [highlight(1), highlight(2, true)] }),
			book({ category: "articles" }),
			book({ is_deleted: true, highlights: [highlight(3)] }),
		],
	})
	assert.deepEqual(found.map((f) => [f.highlight.id, f.deleted]), [[1, false], [2, true], [3, true]])
})

test("books are grouped up to the size, and a bigger one stands alone", () => {
	const books = [{ id: 3, num_highlights: 60 }, { id: 1, num_highlights: 50 }, { id: 2, num_highlights: 50 }, { id: 4, num_highlights: 600 }, { id: 5, num_highlights: 1 }]
	assert.deepEqual(groupBooks(books, 100), [[1, 2], [3], [4], [5]])
	assert.deepEqual(groupBooks([], 100), [])
})
