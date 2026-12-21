/**
 * `?mock` fixtures: synthetic posts shaped like the real Social Content data
 * (checked 2026-12-21: 695 published posts since Aug 2024; LI@dchiuten
 * averages ~3k impressions with a long tail past 100k, the company page ~120,
 * X ~55; about a quarter of posts have no impressions recorded). Titles are
 * made up, since this repo is public. Seeded, so every load looks the same.
 */

import { addDays, type Post } from "./model.ts"

function rng(seed: number) {
	return () => {
		seed = (seed * 1664525 + 1013904223) >>> 0
		return seed / 2 ** 32
	}
}

const CHANNELS: { name: string; weight: number; scale: number }[] = [
	{ name: "LI@dchiuten", weight: 0.68, scale: 1400 },
	{ name: "LIPAGE@work-flowers", weight: 0.26, scale: 110 },
	{ name: "X@dtrain_v2", weight: 0.06, scale: 50 },
]
const TYPES: (string | null)[] = [
	"Article Share",
	"Article Share",
	"Blog Post Reshare",
	"Workflow share",
	"Humour",
	"Book Review",
	"Event Share",
	"Product Announcement",
	"Commentary",
	null,
	null,
]
const TOPICS = ["Notion agents", "Zapier MCP", "Next Gen Zaps", "CRM hygiene", "AI ops", "workflow audits", "Custom blocks", "Q4 planning"]
const FORMS = ["Thoughts on", "What I learned about", "A quick take on", "Why we rebuilt", "Shipping", "Three lessons from"]

export function mockPosts(today: string): Post[] {
	const r = rng(42)
	const posts: Post[] = []
	let day = addDays(today, -500)
	let i = 0
	while (day <= today) {
		const pick = r()
		let acc = 0
		const ch = CHANNELS.find((c) => (acc += c.weight) >= pick) ?? CHANNELS[0]
		const type = TYPES[Math.floor(r() * TYPES.length)]
		const old = day < addDays(today, -300)
		const tracked = !old || r() > 0.5
		// Log-normal-ish: most posts modest, a few that run away.
		const impressions = tracked ? Math.round(ch.scale * Math.exp((r() + r() + r() - 1.5) * 2.2)) : null
		const rate = 0.004 + r() * 0.02 + (type === "Event Share" ? 0.015 : 0)
		const eng = impressions === null ? Math.round(r() * 12) : Math.round(impressions * rate)
		const comments = Math.round(eng * (0.12 + r() * 0.1))
		const shares = Math.round(eng * r() * 0.04)
		posts.push({
			id: `mock-${i}`,
			name: `${FORMS[Math.floor(r() * FORMS.length)]} ${TOPICS[Math.floor(r() * TOPICS.length)]}`,
			day,
			channels: r() > 0.97 ? [ch.name, "X@dtrain_v2"] : [ch.name],
			type,
			url: `https://example.com/post/${i}`,
			impressions,
			reactions: Math.max(0, eng - comments - shares),
			comments,
			shares,
			clicks: Math.round((impressions ?? 0) * r() * 0.003),
			followersGained: ch.name === "LI@dchiuten" && r() > 0.8 ? Math.ceil(r() * 4) : 0,
			profileViews: ch.name === "LI@dchiuten" ? Math.round(r() * 8) : 0,
			reach: tracked && !old ? Math.round((impressions ?? 0) * 0.6) : null,
			saves: tracked && !old ? Math.round(r() * 3) : null,
			sends: tracked && !old ? Math.round(r() * 2) : null,
		})
		i++
		day = addDays(day, 1 + Math.floor(r() * 2))
	}
	return posts
}
