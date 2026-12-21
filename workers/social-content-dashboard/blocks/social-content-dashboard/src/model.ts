/**
 * All the arithmetic for the social content dashboard. Pure: no React, no SDK,
 * no clock (callers pass `today`), so `node --test` exercises it directly.
 *
 * Two rules carry the whole thing:
 *
 * - **Rates come from summed counts**, never averaged per-post ratios:
 *   engagement rate = Σ (reactions + comments + shares) ÷ Σ impressions, over
 *   the posts that have impressions. Averaging the database's per-post
 *   `Engagement` formula weights a 15-impression post like a 120,000 one.
 * - **Missing is not zero.** A post with no impressions recorded counts as a
 *   post but stays out of every rate and median; a group with no impressions
 *   has a `null` rate, rendered "—".
 */

export type Post = {
	id: string
	name: string
	/** Calendar day in the viewer's time zone, `YYYY-MM-DD`. */
	day: string
	channels: string[]
	type: string | null
	url: string | null
	impressions: number | null
	reactions: number
	comments: number
	shares: number
	clicks: number
	followersGained: number
	profileViews: number
	reach: number | null
	saves: number | null
	sends: number | null
}

export type RangeKey = "30d" | "90d" | "12m" | "all"
export const RANGES: { key: RangeKey; label: string }[] = [
	{ key: "30d", label: "30 days" },
	{ key: "90d", label: "90 days" },
	{ key: "12m", label: "12 months" },
	{ key: "all", label: "All time" },
]

export type Period = { start: string; end: string }

export type Filters = { range: RangeKey; channel: string | null; type: string | null }

export const UNTYPED = "No type"

/* ---------- calendar arithmetic (integer days, no Date) ---------- */

export function daysFromCivil(y: number, m: number, d: number): number {
	y -= m <= 2 ? 1 : 0
	const era = Math.floor(y / 400)
	const yoe = y - era * 400
	const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1
	const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy
	return era * 146097 + doe - 719468
}

export function civilFromDays(z: number): string {
	z += 719468
	const era = Math.floor(z / 146097)
	const doe = z - era * 146097
	const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365)
	const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100))
	const mp = Math.floor((5 * doy + 2) / 153)
	const d = doy - Math.floor((153 * mp + 2) / 5) + 1
	const m = mp + (mp < 10 ? 3 : -9)
	const y = yoe + era * 400 + (m <= 2 ? 1 : 0)
	return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`
}

const parts = (day: string) => day.split("-").map(Number) as [number, number, number]
export const toDays = (day: string) => daysFromCivil(...parts(day))
export const addDays = (day: string, n: number) => civilFromDays(toDays(day) + n)

/** 0 = Monday … 6 = Sunday. */
export function weekday(day: string): number {
	// 1970-01-01 was a Thursday (3 when Monday is 0).
	return (((toDays(day) + 3) % 7) + 7) % 7
}

export function addMonths(day: string, n: number): string {
	const [y, m, d] = parts(day)
	const total = y * 12 + (m - 1) + n
	const ny = Math.floor(total / 12)
	const nm = (total % 12) + 1
	const last = civilFromDays(daysFromCivil(nm === 12 ? ny + 1 : ny, nm === 12 ? 1 : nm + 1, 1) - 1)
	const lastDay = parts(last)[2]
	return `${ny}-${String(nm).padStart(2, "0")}-${String(Math.min(d, lastDay)).padStart(2, "0")}`
}

/* ---------- periods ---------- */

/** The selected window ending today, and the equally long one before it (none for All time). */
export function periodsFor(range: RangeKey, today: string, earliest: string | null): { current: Period; previous: Period | null } {
	if (range === "all") return { current: { start: earliest ?? today, end: today }, previous: null }
	const start = range === "30d" ? addDays(today, -29) : range === "90d" ? addDays(today, -89) : addDays(addMonths(today, -12), 1)
	const length = toDays(today) - toDays(start) + 1
	return { current: { start, end: today }, previous: { start: addDays(start, -length), end: addDays(start, -1) } }
}

export const inPeriod = (p: Period) => (post: Post) => post.day >= p.start && post.day <= p.end

/* ---------- summaries ---------- */

export const engagements = (p: Post) => p.reactions + p.comments + p.shares

export type Summary = {
	posts: number
	/** Posts with impressions recorded: the population every rate and median uses. */
	tracked: number
	impressions: number
	engagements: number
	reactions: number
	comments: number
	shares: number
	clicks: number
	followersGained: number
	profileViews: number
	/** Σ engagements ÷ Σ impressions over tracked posts; null without impressions. */
	rate: number | null
	/** Σ clicks ÷ Σ impressions over tracked posts. */
	clickRate: number | null
	medianImpressions: number | null
}

export function median(values: number[]): number | null {
	if (values.length === 0) return null
	const s = [...values].sort((a, b) => a - b)
	const mid = s.length >> 1
	return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

export function summarize(posts: Post[]): Summary {
	const tracked = posts.filter((p) => p.impressions !== null)
	const sum = (list: Post[], f: (p: Post) => number) => list.reduce((acc, p) => acc + f(p), 0)
	const impressions = sum(tracked, (p) => p.impressions ?? 0)
	const trackedEngagements = sum(tracked, engagements)
	const trackedClicks = sum(tracked, (p) => p.clicks)
	return {
		posts: posts.length,
		tracked: tracked.length,
		impressions,
		engagements: sum(posts, engagements),
		reactions: sum(posts, (p) => p.reactions),
		comments: sum(posts, (p) => p.comments),
		shares: sum(posts, (p) => p.shares),
		clicks: sum(posts, (p) => p.clicks),
		followersGained: sum(posts, (p) => p.followersGained),
		profileViews: sum(posts, (p) => p.profileViews),
		rate: impressions > 0 ? trackedEngagements / impressions : null,
		clickRate: impressions > 0 ? trackedClicks / impressions : null,
		medianImpressions: median(tracked.map((p) => p.impressions ?? 0)),
	}
}

/** Relative change, or null when there is nothing to compare against. */
export function change(current: number | null, previous: number | null): number | null {
	if (current === null || previous === null || previous === 0) return null
	return (current - previous) / previous
}

/* ---------- filtering ---------- */

export function applyFilters(posts: Post[], f: { channel: string | null; type: string | null }): Post[] {
	return posts.filter(
		(p) => (f.channel === null || p.channels.includes(f.channel)) && (f.type === null || (p.type ?? UNTYPED) === f.type),
	)
}

/* ---------- time buckets ---------- */

export type Granularity = "week" | "month"
export const granularityFor = (period: Period): Granularity => (toDays(period.end) - toDays(period.start) <= 120 ? "week" : "month")

/** The bucket a day falls in: the Monday of its week, or the first of its month. */
export function bucketOf(day: string, g: Granularity): string {
	return g === "week" ? addDays(day, -weekday(day)) : `${day.slice(0, 7)}-01`
}

export type Bucket = Summary & { start: string }

/** One bucket per week or month across the period, including empty ones (posts 0, rate null). */
export function buckets(posts: Post[], period: Period, g: Granularity): Bucket[] {
	const byStart = new Map<string, Post[]>()
	for (const p of posts) {
		const k = bucketOf(p.day, g)
		const list = byStart.get(k)
		if (list) list.push(p)
		else byStart.set(k, [p])
	}
	const out: Bucket[] = []
	let cursor = bucketOf(period.start, g)
	const last = bucketOf(period.end, g)
	for (let guard = 0; cursor <= last && guard < 2000; guard++) {
		out.push({ start: cursor, ...summarize(byStart.get(cursor) ?? []) })
		cursor = g === "week" ? addDays(cursor, 7) : addMonths(cursor, 1)
	}
	return out
}

/* ---------- breakdowns ---------- */

export type Group = Summary & { key: string }

/** Posts grouped by a key; a post with several keys (multi-channel) counts in each. Sorted by impressions. */
export function groupBy(posts: Post[], keysOf: (p: Post) => string[]): Group[] {
	const groups = new Map<string, Post[]>()
	for (const p of posts) {
		for (const k of keysOf(p)) {
			const list = groups.get(k)
			if (list) list.push(p)
			else groups.set(k, [p])
		}
	}
	return [...groups.entries()]
		.map(([key, list]) => ({ key, ...summarize(list) }))
		.sort((a, b) => b.impressions - a.impressions || b.posts - a.posts || a.key.localeCompare(b.key))
}

export const byType = (posts: Post[]) => groupBy(posts, (p) => [p.type ?? UNTYPED])
export const byChannel = (posts: Post[]) => groupBy(posts, (p) => (p.channels.length ? p.channels : ["No channel"]))

export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]

/** Always seven rows, Monday first, so an empty weekday shows as empty rather than vanishing. */
export function byWeekday(posts: Post[]): Group[] {
	const found = new Map(groupBy(posts, (p) => [WEEKDAYS[weekday(p.day)]]).map((g) => [g.key, g]))
	return WEEKDAYS.map((key) => found.get(key) ?? { key, ...summarize([]) })
}

/* ---------- top posts ---------- */

export type SortKey = "impressions" | "rate" | "reactions" | "comments" | "clicks" | "followersGained" | "day"

/** A per-post rate needs a floor, or a 3-impression post with one like tops the list at 33%. */
export const RATE_MIN_IMPRESSIONS = 100

export const postRate = (p: Post): number | null =>
	p.impressions !== null && p.impressions > 0 ? engagements(p) / p.impressions : null

export function sortPosts(posts: Post[], key: SortKey, dir: "desc" | "asc" = "desc"): Post[] {
	const value = (p: Post): number | string | null => {
		switch (key) {
			case "impressions":
				return p.impressions
			case "rate":
				return p.impressions !== null && p.impressions >= RATE_MIN_IMPRESSIONS ? postRate(p) : null
			case "day":
				return p.day
			default:
				return p[key]
		}
	}
	const sign = dir === "desc" ? -1 : 1
	return [...posts].sort((a, b) => {
		const va = value(a)
		const vb = value(b)
		// Unknown values always sort last, whichever direction.
		if (va === null && vb === null) return b.day.localeCompare(a.day)
		if (va === null) return 1
		if (vb === null) return -1
		if (va < vb) return -sign
		if (va > vb) return sign
		return b.day.localeCompare(a.day)
	})
}

/* ---------- formatting ---------- */

export function compact(n: number | null): string {
	if (n === null) return "—"
	const abs = Math.abs(n)
	if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(abs >= 10_000_000 ? 0 : 1)}M`
	if (abs >= 10_000) return `${Math.round(n / 1000)}k`
	if (abs >= 1_000) return `${(n / 1000).toFixed(1)}k`
	return String(Math.round(n))
}

export const full = (n: number | null) => (n === null ? "—" : Math.round(n).toLocaleString("en-US"))

export function pct(r: number | null, digits = 1): string {
	return r === null ? "—" : `${(r * 100).toFixed(digits)}%`
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
export function shortDate(day: string): string {
	const [y, m, d] = parts(day)
	return `${d} ${MONTHS[m - 1]} ${y}`
}
export function bucketLabel(start: string, g: Granularity): string {
	const [y, m, d] = parts(start)
	return g === "week" ? `${d} ${MONTHS[m - 1]}` : `${MONTHS[m - 1]} ${String(y).slice(2)}`
}
