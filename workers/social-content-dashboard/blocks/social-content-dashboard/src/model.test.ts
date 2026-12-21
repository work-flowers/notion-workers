import assert from "node:assert/strict"
import { test } from "node:test"

import {
	addMonths,
	applyFilters,
	bucketOf,
	buckets,
	byChannel,
	byWeekday,
	periodsFor,
	sortPosts,
	summarize,
	weekday,
	type Post,
} from "./model.ts"
import { localDay, toPost, yearWindows, type Getter, type Value } from "./rows.ts"

const post = (over: Partial<Post>): Post => ({
	id: Math.random().toString(36),
	name: "p",
	day: "2026-12-01",
	channels: ["LI@dchiuten"],
	type: null,
	url: null,
	impressions: null,
	reactions: 0,
	comments: 0,
	shares: 0,
	clicks: 0,
	followersGained: 0,
	profileViews: 0,
	reach: null,
	saves: null,
	sends: null,
	...over,
})

test("engagement rate is summed counts over summed impressions, not a mean of post rates", () => {
	const s = summarize([
		post({ impressions: 15, reactions: 3 }), // 20%
		post({ impressions: 10_000, reactions: 100 }), // 1%
	])
	assert.equal(s.rate, 103 / 10_015)
	assert.notEqual(s.rate, (0.2 + 0.01) / 2)
})

test("posts without impressions count as posts but stay out of rates and medians", () => {
	const s = summarize([post({ impressions: null, reactions: 50 }), post({ impressions: 1000, reactions: 10 })])
	assert.equal(s.posts, 2)
	assert.equal(s.tracked, 1)
	assert.equal(s.engagements, 60)
	assert.equal(s.rate, 0.01)
	assert.equal(s.medianImpressions, 1000)
	assert.equal(summarize([post({})]).rate, null)
})

test("calendar helpers", () => {
	assert.equal(weekday("2026-12-21"), 0) // Monday
	assert.equal(weekday("2026-12-20"), 6) // Sunday
	assert.equal(bucketOf("2026-12-20", "week"), "2026-12-14")
	assert.equal(bucketOf("2026-12-20", "month"), "2026-12-01")
	assert.equal(addMonths("2026-03-31", -1), "2026-02-28")
	assert.equal(addMonths("2026-01-15", -12), "2025-01-15")
})

test("periods: the window ends today and the previous one is equally long", () => {
	const { current, previous } = periodsFor("30d", "2026-12-21", null)
	assert.deepEqual(current, { start: "2026-11-22", end: "2026-12-21" })
	assert.deepEqual(previous, { start: "2026-10-23", end: "2026-11-21" })
	assert.equal(periodsFor("all", "2026-12-21", "2024-08-07").previous, null)
	assert.equal(periodsFor("12m", "2026-12-21", null).current.start, "2025-12-22")
})

test("buckets include empty weeks with a null rate", () => {
	const b = buckets([post({ day: "2026-12-01", impressions: 100, reactions: 5 })], { start: "2026-11-23", end: "2026-12-21" }, "week")
	assert.equal(b.length, 5)
	assert.equal(b[0].posts, 0)
	assert.equal(b[0].rate, null)
	assert.equal(b[1].impressions, 100)
})

test("a multi-channel post counts in each channel and once in totals", () => {
	const posts = [post({ channels: ["LI@dchiuten", "X@dtrain_v2"], impressions: 100 }), post({ impressions: 50 })]
	const groups = byChannel(posts)
	assert.equal(groups.find((g) => g.key === "LI@dchiuten")?.posts, 2)
	assert.equal(groups.find((g) => g.key === "X@dtrain_v2")?.posts, 1)
	assert.equal(summarize(posts).impressions, 150)
	assert.equal(applyFilters(posts, { channel: "X@dtrain_v2", type: null }).length, 1)
	assert.equal(applyFilters(posts, { channel: null, type: "No type" }).length, 2)
})

test("weekday breakdown always has seven rows", () => {
	const w = byWeekday([post({ day: "2026-12-21" })])
	assert.equal(w.length, 7)
	assert.equal(w[0].key, "Mon")
	assert.equal(w[0].posts, 1)
})

test("rate ranking ignores posts below the impressions floor; unknowns sort last", () => {
	const tiny = post({ id: "tiny", impressions: 3, reactions: 1 })
	const big = post({ id: "big", impressions: 2000, reactions: 60 })
	const none = post({ id: "none", impressions: null })
	assert.deepEqual(sortPosts([tiny, none, big], "rate").map((p) => p.id), ["big", "tiny", "none"])
	assert.deepEqual(sortPosts([none, tiny, big], "impressions", "asc").map((p) => p.id), ["tiny", "big", "none"])
})

const rows: Record<string, Value> = {
	name: { type: "title", title: [{ plainText: "Oh Jensen (Twitter)" }] },
	publishedAt: { type: "date", date: { start: "2026-12-16T20:21:00.000Z" } },
	status: { type: "status", status: { name: "Published ✅" } },
	channel: { type: "multi_select", multiSelect: [{ name: "X@dtrain_v2" }] },
	type: { type: "select", select: { name: "Humour" } },
	impressions: { type: "number", number: 15 },
	reactions: { type: "number", number: 0 },
}
const get: Getter = (k) => rows[k] ?? null

test("rows: a published post reads, with its day in the viewer's zone", () => {
	const p = toPost("abc", get, "Asia/Singapore", "2026-12-21")
	assert.ok(p)
	assert.equal(p.day, "2026-12-17")
	assert.deepEqual(p.channels, ["X@dtrain_v2"])
	assert.equal(p.type, "Humour")
	assert.equal(p.impressions, 15)
	assert.equal(p.comments, 0)
	assert.equal(localDay("2026-12-16", "Asia/Singapore"), "2026-12-16")
})

test("rows: drafts, cancelled, undated and future posts are left out", () => {
	const withStatus = (name: string): Getter => (k) => (k === "status" ? { type: "status", status: { name } } : get(k))
	assert.equal(toPost("a", withStatus("Canceled ☠️"), "UTC", "2026-12-21"), null)
	assert.equal(toPost("a", withStatus("Ready to schedule 🕑"), "UTC", "2026-12-21"), null)
	assert.equal(toPost("a", (k) => (k === "publishedAt" ? null : get(k)), "UTC", "2026-12-21"), null)
	assert.equal(toPost("a", get, "UTC", "2026-12-15"), null)
	// Status unmapped: every dated post counts.
	assert.ok(toPost("a", (k) => (k === "status" ? null : get(k)), "UTC", "2026-12-21"))
})

test("year windows are half-open and the oldest is open-ended", () => {
	const w = yearWindows("2026-12-21")
	assert.deepEqual(w[0], { onOrAfter: "2026-01-01", before: "2027-01-01" })
	assert.deepEqual(w.at(-1), { onOrAfter: null, before: "2023-01-01" })
})
