import assert from "node:assert/strict"
import { test } from "node:test"

import {
	daysSince,
	engagementRate,
	formatDelta,
	formatRank,
	median,
	peersFor,
	percentileRank,
	summarize,
	type Post,
} from "../blocks/post-metrics/src/metrics.ts"
import { normalizePageId, toPost } from "../blocks/post-metrics/src/rows.ts"

function post(id: string, over: Partial<Post> = {}): Post {
	return {
		id,
		title: id,
		status: "Published ✅",
		channels: ["LI@dchiuten"],
		publishedAt: "2026-12-01",
		impressions: 1000,
		reactions: 10,
		comments: 5,
		shares: 5,
		clicks: null,
		profileViews: null,
		followersGained: null,
		reach: null,
		saves: null,
		sends: null,
		...over,
	}
}

test("engagement rate matches the Engagement formula", () => {
	assert.equal(engagementRate(post("a")), 0.02)
	assert.equal(engagementRate(post("a", { comments: null })), 0.015)
	// No impressions: unknown, not 0%.
	assert.equal(engagementRate(post("a", { impressions: 0 })), null)
	assert.equal(engagementRate(post("a", { impressions: null })), null)
})

test("median and percentile rank", () => {
	assert.equal(median([]), null)
	assert.equal(median([3, 1, 2]), 2)
	assert.equal(median([4, 1, 3, 2]), 2.5)
	assert.equal(percentileRank(5, [1, 2, 3, 4]), 1)
	assert.equal(percentileRank(2, [1, 2, 3, 4]), 0.375)
	assert.equal(percentileRank(1, []), null)
})

test("peers share a channel, are published, and exclude the post itself", () => {
	const me = post("me", { channels: ["LI@dchiuten", "LIPAGE@work-flowers"] })
	const all = [
		me,
		post("li"),
		post("page", { channels: ["LIPAGE@work-flowers"] }),
		post("x", { channels: ["X@dtrain_v2"] }),
		post("canceled", { status: "Canceled ☠️" }),
		post("unseen", { impressions: 0 }),
	]
	assert.deepEqual(
		peersFor(me, all).map((p) => p.id),
		["li", "page"],
	)
	// No channel: compared with every published post.
	assert.equal(peersFor(post("none", { channels: [] }), all).length, 4)
})

test("summarize compares with the channel median and skips blank peer values", () => {
	const me = post("me", { impressions: 3000, reactions: 60, comments: 0, shares: 0, saves: 4 })
	const peers = [
		post("a", { impressions: 1000 }),
		post("b", { impressions: 2000 }),
		post("c", { impressions: 500, saves: 2 }),
	]
	const s = summarize(me, [me, ...peers])
	assert.equal(s.peerCount, 3)
	const impressions = s.metrics.find((m) => m.def.key === "impressions")!
	assert.equal(impressions.median, 1000)
	assert.equal(impressions.delta, 2)
	assert.equal(impressions.rank, 1)
	const rate = s.metrics.find((m) => m.def.key === "engagementRate")!
	assert.equal(rate.value, 0.02)
	// Only one peer has Saves: the blanks are not zeros.
	const saves = s.metrics.find((m) => m.def.key === "saves")!
	assert.equal(saves.median, 2)
	assert.equal(saves.peerCount, 1)
})

test("a post without impressions has no metrics", () => {
	const s = summarize(post("new", { impressions: null }), [post("a")])
	assert.equal(s.hasMetrics, false)
})

test("formatting", () => {
	assert.equal(formatDelta(0.341), "+34% vs median")
	assert.equal(formatDelta(-0.5), "−50% vs median")
	assert.equal(formatDelta(0.001), "at median")
	assert.equal(formatRank(0.9), "Top 10%")
	assert.equal(formatRank(0.2), "Bottom 20%")
	assert.equal(formatRank(1), "Highest")
	assert.equal(daysSince("2026-12-18T00:00:00Z", Date.parse("2026-12-21T06:00:00Z")), 3)
	assert.equal(daysSince(null, 0), null)
})

test("rows: typed values become a Post; restricted values are unknown", () => {
	const p = toPost("id", {
		title: { id: "t", type: "title", title: [{ plainText: "Oh " }, { plainText: "hi" }] },
		status: { id: "s", type: "status", status: { name: "Published ✅" } },
		channel: { id: "c", type: "multi_select", multiSelect: [{ name: "X@dtrain_v2" }] },
		publishedAt: { id: "d", type: "date", date: { start: "2026-12-16T08:21:00.000Z" } },
		impressions: { id: "i", type: "number", number: 15 },
		reactions: { id: "r", type: "number", restricted: true, number: null },
	})
	assert.equal(p.title, "Oh hi")
	assert.equal(p.status, "Published ✅")
	assert.deepEqual(p.channels, ["X@dtrain_v2"])
	assert.equal(p.impressions, 15)
	assert.equal(p.reactions, null)
	assert.equal(p.comments, null)
})

test("page ids from URLs", () => {
	assert.equal(
		normalizePageId("https://app.notion.com/p/work-flowers/Oh-Jensen-Twitter-89891b0711ac8386aa32815394117257?source=copy_link"),
		"89891b07-11ac-8386-aa32-815394117257",
	)
	assert.equal(normalizePageId(null), null)
})
