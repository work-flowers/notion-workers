import { useLayoutEffect, useMemo, useRef, useState } from "react"

import {
	RANGES,
	RATE_MIN_IMPRESSIONS,
	UNTYPED,
	applyFilters,
	bucketLabel,
	buckets,
	byChannel,
	byType,
	byWeekday,
	change,
	compact,
	full,
	granularityFor,
	inPeriod,
	pct,
	periodsFor,
	postRate,
	shortDate,
	sortPosts,
	summarize,
	type Bucket,
	type Filters,
	type Granularity,
	type Group,
	type Post,
	type SortKey,
	type Summary,
} from "./model.ts"

export type AppData = {
	status: "loading" | "error" | "ready"
	message?: string
	/** A refresh is in flight; the numbers shown may be about to change. */
	stale?: boolean
	posts: Post[]
	today: string
	/** A year's query hit the host's row cap, so some posts may be missing. */
	truncated: boolean
}

export type Actions = {
	openPost: (id: string) => void
	openUrl: (url: string) => void
}

export function App({ data, actions }: { data: AppData; actions: Actions }) {
	const [filters, setFilters] = useState<Filters>({ range: "90d", channel: null, type: null })

	const earliest = useMemo(() => data.posts.reduce<string | null>((min, p) => (min === null || p.day < min ? p.day : min), null), [data.posts])
	const channels = useMemo(() => [...new Set(data.posts.flatMap((p) => p.channels))].sort(), [data.posts])
	const types = useMemo(() => [...new Set(data.posts.map((p) => p.type ?? UNTYPED))].sort(), [data.posts])

	if (data.status === "error") {
		return (
			<div className="sc-empty" role="alert">
				<strong>The dashboard couldn’t load Social Content.</strong>
				<div>{data.message ?? "Unknown error."}</div>
				<div className="sc-muted">Check the block is bound to the Social Content database and its metric columns are mapped.</div>
			</div>
		)
	}
	if (data.status === "loading" && data.posts.length === 0) {
		return <div className="sc-empty">Loading posts…</div>
	}
	if (data.posts.length === 0) {
		return (
			<div className="sc-empty">
				<strong>No published posts found.</strong>
				<div className="sc-muted">Bind the block to Social Content and map Publication Date (and Status, if you use it).</div>
			</div>
		)
	}

	const { current, previous } = periodsFor(filters.range, data.today, earliest)
	const filtered = applyFilters(data.posts, filters)
	const now = filtered.filter(inPeriod(current))
	const before = previous ? filtered.filter(inPeriod(previous)) : null
	const summary = summarize(now)
	const prior = before ? summarize(before) : null
	const g = granularityFor(current)

	return (
		<div className={`sc-dash${data.stale ? " is-stale" : ""}`}>
			<header className="sc-header">
				<div>
					<h1>Social content</h1>
					<div className="sc-muted">
						{full(summary.posts)} published post{summary.posts === 1 ? "" : "s"} · {shortDate(current.start)} – {shortDate(current.end)}
					</div>
				</div>
				<div className="sc-controls">
					<div className="sc-seg" role="group" aria-label="Date range">
						{RANGES.map((r) => (
							<button
								key={r.key}
								type="button"
								className={filters.range === r.key ? "is-on" : undefined}
								aria-pressed={filters.range === r.key}
								onClick={() => setFilters({ ...filters, range: r.key })}
							>
								{r.label}
							</button>
						))}
					</div>
					<Picker label="Channel" value={filters.channel} options={channels} onChange={(channel) => setFilters({ ...filters, channel })} />
					<Picker label="Type" value={filters.type} options={types} onChange={(type) => setFilters({ ...filters, type })} />
				</div>
			</header>

			<Tiles summary={summary} prior={prior} />

			<section className="sc-card">
				<div className="sc-card-head">
					<h2>Impressions and engagement rate by {g}</h2>
					<Legend />
				</div>
				<TrendChart data={buckets(now, current, g)} granularity={g} />
			</section>

			<div className="sc-grid">
				<Breakdown title="By type" groups={byType(now)} />
				<Breakdown title="By channel" groups={byChannel(now)} />
				<Breakdown title="By day of week" groups={byWeekday(now)} keepOrder />
			</div>

			<TopPosts posts={now} actions={actions} />

			<footer className="sc-foot sc-muted">
				Engagement = reactions + comments + shares. Rates are Σ engagements ÷ Σ impressions over the {full(summary.tracked)} post
				{summary.tracked === 1 ? "" : "s"} with impressions recorded
				{summary.posts > summary.tracked ? `; ${full(summary.posts - summary.tracked)} without impressions count as posts only` : ""}. Metrics
				are Scheduled.so’s LinkedIn counts.
				{data.truncated ? " Some posts may be missing: a year of Social Content passed the 999-row read limit." : ""}
			</footer>
		</div>
	)
}

function Picker({ label, value, options, onChange }: { label: string; value: string | null; options: string[]; onChange: (v: string | null) => void }) {
	return (
		<label className="sc-picker">
			<span className="sc-sr">{label}</span>
			<select value={value ?? ""} onChange={(e) => onChange(e.target.value || null)} aria-label={label}>
				<option value="">All {label.toLowerCase()}s</option>
				{options.map((o) => (
					<option key={o} value={o}>
						{o}
					</option>
				))}
			</select>
		</label>
	)
}

/* ---------- tiles ---------- */

type TileDef = { label: string; value: string; delta: number | null; hint?: string; points?: boolean }

function Tiles({ summary, prior }: { summary: Summary; prior: Summary | null }) {
	const d = (f: (s: Summary) => number | null) => (prior ? change(f(summary), f(prior)) : null)
	const rateDelta = prior && summary.rate !== null && prior.rate !== null ? summary.rate - prior.rate : null
	const tiles: TileDef[] = [
		{ label: "Posts", value: full(summary.posts), delta: d((s) => s.posts) },
		{ label: "Impressions", value: compact(summary.impressions), delta: d((s) => s.impressions), hint: full(summary.impressions) },
		{
			label: "Median per post",
			value: compact(summary.medianImpressions),
			delta: d((s) => s.medianImpressions),
			hint: "Median impressions per post: the typical post, which one viral post can’t skew.",
		},
		{ label: "Engagement rate", value: pct(summary.rate), delta: rateDelta, points: true, hint: "Σ engagements ÷ Σ impressions" },
		{
			label: "Engagements",
			value: compact(summary.engagements),
			delta: d((s) => s.engagements),
			hint: `${full(summary.reactions)} reactions · ${full(summary.comments)} comments · ${full(summary.shares)} shares`,
		},
		{ label: "Clicks", value: compact(summary.clicks), delta: d((s) => s.clicks), hint: `Click-through ${pct(summary.clickRate, 2)}` },
		{ label: "Followers gained", value: full(summary.followersGained), delta: d((s) => s.followersGained) },
	]
	return (
		<div className="sc-tiles">
			{tiles.map((t) => (
				<div className="sc-tile" key={t.label} title={t.hint}>
					<div className="sc-tile-label">{t.label}</div>
					<div className="sc-tile-value">{t.value}</div>
					<Delta value={t.delta} points={t.points} hasPrior={prior !== null} />
				</div>
			))}
		</div>
	)
}

function Delta({ value, points, hasPrior }: { value: number | null; points?: boolean; hasPrior: boolean }) {
	if (!hasPrior) return <div className="sc-delta sc-muted">&nbsp;</div>
	if (value === null) return <div className="sc-delta sc-muted">— vs previous</div>
	const text = points ? `${value >= 0 ? "+" : "−"}${Math.abs(value * 100).toFixed(1)} pts` : `${value >= 0 ? "+" : "−"}${Math.abs(value * 100).toFixed(0)}%`
	return <div className={`sc-delta ${value > 0 ? "is-up" : value < 0 ? "is-down" : ""}`}>{text} vs previous</div>
}

/* ---------- trend chart ---------- */

function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
	const ref = useRef<T>(null)
	const [width, setWidth] = useState(640)
	useLayoutEffect(() => {
		const el = ref.current
		if (!el) return
		const update = () => setWidth(Math.max(280, Math.floor(el.getBoundingClientRect().width)))
		update()
		const ro = new ResizeObserver(update)
		ro.observe(el)
		return () => ro.disconnect()
	}, [])
	return [ref, width]
}

function niceMax(v: number): number {
	if (v <= 0) return 1
	const exp = 10 ** Math.floor(Math.log10(v))
	const f = v / exp
	return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * exp
}

function Legend() {
	return (
		<div className="sc-legend">
			<span>
				<i className="sc-swatch is-bar" /> Impressions
			</span>
			<span>
				<i className="sc-swatch is-line" /> Engagement rate
			</span>
		</div>
	)
}

function TrendChart({ data, granularity }: { data: Bucket[]; granularity: Granularity }) {
	const [ref, width] = useWidth<HTMLDivElement>()
	const [hover, setHover] = useState<number | null>(null)
	const height = 220
	const pad = { top: 12, right: 44, bottom: 26, left: 44 }
	const w = width - pad.left - pad.right
	const h = height - pad.top - pad.bottom
	const maxImp = niceMax(Math.max(...data.map((b) => b.impressions), 0))
	const maxRate = niceMax(Math.max(...data.map((b) => b.rate ?? 0), 0.01))
	const step = w / Math.max(data.length, 1)
	const barW = Math.max(2, Math.min(36, step * 0.7))
	const x = (i: number) => pad.left + step * i + step / 2
	const yImp = (v: number) => pad.top + h - (v / maxImp) * h
	const yRate = (v: number) => pad.top + h - (v / maxRate) * h
	const labelEvery = Math.max(1, Math.ceil(data.length / Math.max(1, Math.floor(w / 56))))

	// The rate line breaks where a bucket has no impressions, rather than diving to 0.
	const segments: string[] = []
	let seg = ""
	data.forEach((b, i) => {
		if (b.rate === null) {
			if (seg) segments.push(seg)
			seg = ""
		} else seg += `${seg ? "L" : "M"}${x(i).toFixed(1)},${yRate(b.rate).toFixed(1)}`
	})
	if (seg) segments.push(seg)

	const hb = hover === null ? null : data[hover]
	return (
		<div className="sc-chart" ref={ref}>
			<svg width={width} height={height} role="img" aria-label={`Impressions and engagement rate by ${granularity}`}>
				{[0, 0.5, 1].map((f) => (
					<g key={f}>
						<line className="sc-grid-line" x1={pad.left} x2={pad.left + w} y1={pad.top + h - f * h} y2={pad.top + h - f * h} />
						<text className="sc-axis" x={pad.left - 6} y={pad.top + h - f * h + 4} textAnchor="end">
							{compact(maxImp * f)}
						</text>
						<text className="sc-axis" x={pad.left + w + 6} y={pad.top + h - f * h + 4}>
							{pct(maxRate * f, maxRate * f < 0.1 && f > 0 ? 1 : 0)}
						</text>
					</g>
				))}
				{data.map((b, i) => (
					<g key={b.start}>
						<rect
							className={`sc-bar${hover === i ? " is-hover" : ""}`}
							x={x(i) - barW / 2}
							y={yImp(b.impressions)}
							width={barW}
							height={Math.max(0, pad.top + h - yImp(b.impressions))}
							rx={2}
						/>
						{i % labelEvery === 0 && (
							<text className="sc-axis" x={x(i)} y={height - 8} textAnchor="middle">
								{bucketLabel(b.start, granularity)}
							</text>
						)}
						<rect
							x={pad.left + step * i}
							y={pad.top}
							width={step}
							height={h}
							fill="transparent"
							onMouseEnter={() => setHover(i)}
							onMouseLeave={() => setHover(null)}
						/>
					</g>
				))}
				{segments.map((d) => (
					<path key={d} className="sc-line" d={d} />
				))}
				{data.map((b, i) =>
					b.rate === null ? null : <circle key={b.start} className="sc-dot" cx={x(i)} cy={yRate(b.rate)} r={hover === i ? 4 : 2.5} />,
				)}
			</svg>
			{hb && hover !== null && (
				<div className="sc-tip" style={{ left: Math.min(Math.max(x(hover) - 90, 0), width - 180) }}>
					<strong>
						{granularity === "week" ? "Week of " : ""}
						{granularity === "week" ? shortDate(hb.start) : bucketLabel(hb.start, granularity)}
					</strong>
					<div>
						{full(hb.posts)} post{hb.posts === 1 ? "" : "s"} · {full(hb.impressions)} impressions
					</div>
					<div>
						{full(hb.engagements)} engagements · {pct(hb.rate)}
					</div>
				</div>
			)}
		</div>
	)
}

/* ---------- breakdowns ---------- */

type GroupMetric = "impressions" | "median" | "rate"
const GROUP_METRICS: { key: GroupMetric; label: string }[] = [
	{ key: "impressions", label: "Impressions" },
	{ key: "median", label: "Median" },
	{ key: "rate", label: "Eng. rate" },
]

function Breakdown({ title, groups, keepOrder }: { title: string; groups: Group[]; keepOrder?: boolean }) {
	const [metric, setMetric] = useState<GroupMetric>("impressions")
	const value = (g: Group) => (metric === "impressions" ? g.impressions : metric === "median" ? g.medianImpressions : g.rate)
	const shown = keepOrder ? groups : [...groups].sort((a, b) => (value(b) ?? -1) - (value(a) ?? -1))
	const max = Math.max(...groups.map((g) => value(g) ?? 0), 0)
	const fmt = (v: number | null) => (metric === "rate" ? pct(v) : compact(v))
	return (
		<section className="sc-card">
			<div className="sc-card-head">
				<h2>{title}</h2>
				<div className="sc-seg is-small" role="group" aria-label={`${title} metric`}>
					{GROUP_METRICS.map((m) => (
						<button key={m.key} type="button" className={metric === m.key ? "is-on" : undefined} aria-pressed={metric === m.key} onClick={() => setMetric(m.key)}>
							{m.label}
						</button>
					))}
				</div>
			</div>
			{groups.every((g) => g.posts === 0) ? (
				<div className="sc-muted">No posts in this range.</div>
			) : (
				<ul className="sc-bars">
					{shown.map((g) => {
						const v = value(g)
						return (
							<li
								key={g.key}
								title={`${g.key}: ${full(g.posts)} posts · ${full(g.impressions)} impressions · median ${full(g.medianImpressions)} · ${pct(g.rate)} engagement`}
							>
								<div className="sc-bar-row">
									<span className="sc-bar-name">{g.key}</span>
									<span className="sc-bar-value">{fmt(v)}</span>
								</div>
								<div className="sc-bar-track">
									<div className="sc-bar-fill" style={{ width: `${max > 0 && v !== null ? (v / max) * 100 : 0}%` }} />
								</div>
								<div className="sc-bar-meta sc-muted">
									{full(g.posts)} post{g.posts === 1 ? "" : "s"}
									{metric !== "rate" ? ` · ${pct(g.rate)} eng.` : ` · ${compact(g.impressions)} impr.`}
								</div>
							</li>
						)
					})}
				</ul>
			)}
		</section>
	)
}

/* ---------- top posts ---------- */

const COLUMNS: { key: SortKey; label: string; numeric: boolean }[] = [
	{ key: "day", label: "Date", numeric: false },
	{ key: "impressions", label: "Impressions", numeric: true },
	{ key: "rate", label: "Eng. rate", numeric: true },
	{ key: "reactions", label: "Reactions", numeric: true },
	{ key: "comments", label: "Comments", numeric: true },
	{ key: "clicks", label: "Clicks", numeric: true },
	{ key: "followersGained", label: "Followers", numeric: true },
]

const PAGE = 15

function TopPosts({ posts, actions }: { posts: Post[]; actions: Actions }) {
	const [sort, setSort] = useState<{ key: SortKey; dir: "desc" | "asc" }>({ key: "impressions", dir: "desc" })
	const [shown, setShown] = useState(PAGE)
	const sorted = sortPosts(posts, sort.key, sort.dir)
	const pick = (key: SortKey) => {
		setSort(sort.key === key ? { key, dir: sort.dir === "desc" ? "asc" : "desc" } : { key, dir: "desc" })
		setShown(PAGE)
	}
	return (
		<section className="sc-card">
			<div className="sc-card-head">
				<h2>Posts</h2>
				<div className="sc-muted">
					{sort.key === "rate" ? `Rate ranks posts with ${RATE_MIN_IMPRESSIONS}+ impressions; others sort last. ` : ""}Click a title to open the post’s page.
				</div>
			</div>
			{posts.length === 0 ? (
				<div className="sc-muted">No posts in this range.</div>
			) : (
				<div className="sc-table-wrap">
					<table className="sc-table">
						<thead>
							<tr>
								<th>Post</th>
								{COLUMNS.map((c) => (
									<th key={c.key} className={c.numeric ? "is-num" : undefined} aria-sort={sort.key === c.key ? (sort.dir === "desc" ? "descending" : "ascending") : undefined}>
										<button type="button" onClick={() => pick(c.key)}>
											{c.label}
											{sort.key === c.key ? (sort.dir === "desc" ? " ↓" : " ↑") : ""}
										</button>
									</th>
								))}
							</tr>
						</thead>
						<tbody>
							{sorted.slice(0, shown).map((p) => {
								const rate = postRate(p)
								return (
									<tr key={p.id}>
										<td className="sc-post">
											<button type="button" className="sc-link" onClick={() => actions.openPost(p.id)} title={p.name}>
												{p.name}
											</button>
											<div className="sc-post-meta sc-muted">
												{[p.channels.join(", "), p.type].filter(Boolean).join(" · ")}
												{p.url && (
													<>
														{" · "}
														<button type="button" className="sc-link is-quiet" onClick={() => actions.openUrl(p.url!)}>
															View post ↗
														</button>
													</>
												)}
											</div>
										</td>
										<td>{shortDate(p.day)}</td>
										<td className="is-num">{full(p.impressions)}</td>
										<td className={`is-num${p.impressions !== null && p.impressions < RATE_MIN_IMPRESSIONS ? " sc-muted" : ""}`}>{pct(rate)}</td>
										<td className="is-num">{full(p.reactions)}</td>
										<td className="is-num">{full(p.comments)}</td>
										<td className="is-num">{full(p.clicks)}</td>
										<td className="is-num">{p.followersGained ? full(p.followersGained) : "—"}</td>
									</tr>
								)
							})}
						</tbody>
					</table>
					{sorted.length > shown && (
						<button type="button" className="sc-more" onClick={() => setShown(shown + PAGE * 2)}>
							Show more ({full(sorted.length - shown)} left)
						</button>
					)}
				</div>
			)}
		</section>
	)
}

