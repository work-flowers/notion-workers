/**
 * All the arithmetic, free of React and SDK imports so `test/metrics.test.ts`
 * can exercise it.
 */

export type Post = {
	id: string
	title: string
	status: string | null
	channels: string[]
	/** ISO date or datetime, as Notion stores it. */
	publishedAt: string | null
	impressions: number | null
	reactions: number | null
	comments: number | null
	shares: number | null
	clicks: number | null
	profileViews: number | null
	followersGained: number | null
	reach: number | null
	saves: number | null
	sends: number | null
}

export type MetricKey =
	| "impressions"
	| "engagementRate"
	| "reactions"
	| "comments"
	| "shares"
	| "clicks"
	| "clickRate"
	| "profileViews"
	| "followersGained"
	| "reach"
	| "saves"
	| "sends"

export type MetricDef = { key: MetricKey; label: string; format: "count" | "percent"; headline: boolean }

export const METRICS: MetricDef[] = [
	{ key: "impressions", label: "Impressions", format: "count", headline: true },
	{ key: "engagementRate", label: "Engagement rate", format: "percent", headline: true },
	{ key: "reactions", label: "Reactions", format: "count", headline: true },
	{ key: "comments", label: "Comments", format: "count", headline: true },
	{ key: "shares", label: "Shares", format: "count", headline: true },
	{ key: "clicks", label: "Clicks", format: "count", headline: false },
	{ key: "clickRate", label: "Click-through rate", format: "percent", headline: false },
	{ key: "profileViews", label: "Profile views", format: "count", headline: false },
	{ key: "followersGained", label: "Followers gained", format: "count", headline: false },
	{ key: "reach", label: "Reach", format: "count", headline: false },
	{ key: "saves", label: "Saves", format: "count", headline: false },
	{ key: "sends", label: "Sends", format: "count", headline: false },
]

/**
 * (reactions + comments + shares) / impressions, the same definition as the
 * database's `Engagement` formula. Unknown (null) without impressions: a post
 * nobody saw has no rate, not a 0% one. Missing counts beside real
 * impressions read as 0, as the formula treats them.
 */
export function engagementRate(p: Post): number | null {
	if (!p.impressions || p.impressions <= 0) return null
	return ((p.reactions ?? 0) + (p.comments ?? 0) + (p.shares ?? 0)) / p.impressions
}

export function clickRate(p: Post): number | null {
	if (!p.impressions || p.impressions <= 0 || p.clicks === null) return null
	return p.clicks / p.impressions
}

export function metricValue(p: Post, key: MetricKey): number | null {
	switch (key) {
		case "engagementRate":
			return engagementRate(p)
		case "clickRate":
			return clickRate(p)
		default:
			return p[key]
	}
}

export function median(values: number[]): number | null {
	if (values.length === 0) return null
	const s = [...values].sort((a, b) => a - b)
	const mid = Math.floor(s.length / 2)
	return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

/** Share of peers this value beats, counting ties as half. 0..1. */
export function percentileRank(value: number, peers: number[]): number | null {
	if (peers.length === 0) return null
	let below = 0
	let equal = 0
	for (const v of peers) {
		if (v < value) below++
		else if (v === value) equal++
	}
	return (below + equal / 2) / peers.length
}

function isCanceled(status: string | null): boolean {
	return status !== null && /cancel/i.test(status)
}

/**
 * The posts a post is compared with: other published posts (some impressions,
 * not canceled) sharing at least one channel. A post with no channel is
 * compared with every published post.
 */
export function peersFor(post: Post, all: Post[]): Post[] {
	const channels = new Set(post.channels)
	return all.filter(
		(p) =>
			p.id !== post.id &&
			!isCanceled(p.status) &&
			(p.impressions ?? 0) > 0 &&
			(channels.size === 0 || p.channels.some((c) => channels.has(c))),
	)
}

export type MetricComparison = {
	def: MetricDef
	value: number | null
	median: number | null
	/** value / median − 1; null when either is unknown or the median is 0. */
	delta: number | null
	rank: number | null
	/** Peers that have a value for this metric. */
	peerCount: number
}

export type PostSummary = {
	metrics: MetricComparison[]
	peerCount: number
	hasMetrics: boolean
}

/**
 * Peers missing a metric (null) are left out of that metric's median rather
 * than counted as 0: `Reach`, `Saves` and `Sends` are only filled for some
 * channels, and treating the blanks as zeros would make every post with one
 * look far above the median.
 */
export function summarize(post: Post, all: Post[]): PostSummary {
	const peers = peersFor(post, all)
	const metrics = METRICS.map((def): MetricComparison => {
		const value = metricValue(post, def.key)
		const peerValues = peers.map((p) => metricValue(p, def.key)).filter((v): v is number => v !== null)
		const med = median(peerValues)
		return {
			def,
			value,
			median: med,
			delta: value !== null && med !== null && med !== 0 ? value / med - 1 : null,
			rank: value !== null ? percentileRank(value, peerValues) : null,
			peerCount: peerValues.length,
		}
	})
	return { metrics, peerCount: peers.length, hasMetrics: (post.impressions ?? 0) > 0 }
}

/** Whole days between an ISO date(time) and now; null when unknown or in the future. */
export function daysSince(iso: string | null, nowMs: number): number | null {
	if (!iso) return null
	const t = Date.parse(iso)
	if (Number.isNaN(t) || t > nowMs) return null
	return Math.floor((nowMs - t) / 86_400_000)
}

export function formatValue(value: number | null, format: MetricDef["format"]): string {
	if (value === null) return "—"
	if (format === "percent") return `${(value * 100).toFixed(value < 0.1 ? 1 : 0)}%`
	return Math.round(value).toLocaleString("en-US")
}

export function formatDelta(delta: number | null): string | null {
	if (delta === null) return null
	const pct = Math.round(delta * 100)
	if (pct === 0) return "at median"
	return `${pct > 0 ? "+" : "−"}${Math.abs(pct)}% vs median`
}

/** "Top 12%" / "Bottom 30%" from a percentile rank; "Highest" / "Lowest" at the ends. */
export function formatRank(rank: number | null): string | null {
	if (rank === null) return null
	if (rank === 1) return "Highest"
	if (rank === 0) return "Lowest"
	if (rank >= 0.5) return `Top ${Math.max(1, Math.round((1 - rank) * 100))}%`
	return `Bottom ${Math.max(1, Math.round(rank * 100))}%`
}
