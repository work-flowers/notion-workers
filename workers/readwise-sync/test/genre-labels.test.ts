import assert from "node:assert/strict"
import { afterEach, test } from "node:test"

import { SORTED_BY_HAND } from "../src/book-genres.ts"
import { bookGenre, fetchGenreLabels } from "../src/genre-labels.ts"

const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch })

test("hand-sorted beats the label, which beats nothing", async () => {
	const byHand = SORTED_BY_HAND["Tech & AI"][0]
	globalThis.fetch = async () => Response.json({ books: [
		{ id: byHand, genre: "Culture & essays" }, { id: 1, genre: "Mind & science" }, { id: 2, genre: "Fantasy" },
		{ id: 3, genre: "Science & technology" }, { id: 4, genre: null },
	] })
	const labels = await fetchGenreLabels(2026)
	assert.equal(bookGenre(byHand, labels), "Tech & AI")
	assert.equal(bookGenre(1, labels), "Mind & science")
	assert.equal(bookGenre(2, labels), "Sci-fi & fantasy")
	assert.equal(bookGenre(3, labels), null)
	assert.equal(bookGenre(4, labels), null)
})

test("an outage or an odd response gives no labels instead of failing the sync", async () => {
	for (const fail of [
		async () => new Response("no", { status: 503 }),
		async () => Response.json({ error: "x" }),
		async () => { throw new TypeError("network") },
	]) {
		globalThis.fetch = fail as typeof fetch
		assert.equal((await fetchGenreLabels(2026)).size, 0)
	}
})
