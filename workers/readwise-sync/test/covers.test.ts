import assert from "node:assert/strict"
import { test } from "node:test"

import { directCover, directCovers } from "../src/covers.ts"

const CDN = "https://cdn.example/covers/w640/1.jpg"
const asked: string[] = []
const redirect = (async (url: URL) => {
	asked.push(String(url))
	return String(url).includes("/broken")
		? new Response(null, { status: 503 })
		: new Response(null, { status: 302, headers: { location: CDN } })
}) as unknown as typeof fetch

test("a Bookwise cover becomes the address it redirects to", async () => {
	assert.equal(await directCover("https://bookwise.com/product/cover/1/x", redirect), CDN)
	assert.deepEqual(asked.splice(0), ["https://bookwise.com/product/cover/1/x?w=640"])
})

test("other covers are left alone, and a failure keeps the original", async () => {
	const amazon = "https://m.media-amazon.com/a.jpg", broken = "https://bookwise.com/broken", good = "https://bookwise.com/a"
	const covers = await directCovers([amazon, null, broken, good, good], redirect)
	assert.deepEqual(Object.fromEntries(covers), { [amazon]: amazon, [broken]: broken, [good]: CDN })
	assert.equal(asked.length, 2)
})
