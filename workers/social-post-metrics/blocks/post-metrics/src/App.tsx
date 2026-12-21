import {
	daysSince,
	formatDelta,
	formatRank,
	formatValue,
	summarize,
	type MetricComparison,
	type Post,
} from "./metrics.ts"

export type AppState =
	| { status: "loading" }
	| { status: "error"; message: string }
	/** Not on a page of the bound data source. */
	| { status: "no-post"; detail?: string }
	| { status: "ready"; post: Post; peers: Post[]; peersLoading: boolean; peersError?: string; nowMs: number }

/** Metrics keep moving for a few days after a post goes out. */
const SETTLING_DAYS = 7

export function App(props: AppState) {
	if (props.status === "loading") return <p className="pm-note" role="status">Loading post metrics…</p>
	if (props.status === "error")
		return (
			<p className="pm-note pm-error" role="alert">
				Couldn't load this post's metrics: {props.message}
			</p>
		)
	if (props.status === "no-post")
		return (
			<p className="pm-note">
				Add this block to the page layout of the Social Content database, and each post page will show its own
				metrics here.
				{props.detail && <span className="pm-detail"> ({props.detail})</span>}
			</p>
		)

	const { post, peers, peersLoading, peersError, nowMs } = props
	const summary = summarize(post, peers)
	const age = daysSince(post.publishedAt, nowMs)

	if (!summary.hasMetrics) {
		return (
			<section className="pm-root">
				<Header post={post} age={age} />
				<p className="pm-note">
					{post.status && /publish/i.test(post.status)
						? "No metrics yet. Scheduled.so fills them in after the post goes out; use Refresh Scheduled.so to pull them now."
						: "No metrics yet: this post hasn't been published."}
				</p>
			</section>
		)
	}

	const headline = summary.metrics.filter((m) => m.def.headline)
	// Optional metrics only show when this post has a value. Reach, Saves and
	// Sends exist for a few channels only.
	const secondary = summary.metrics.filter((m) => !m.def.headline && m.value !== null && (m.value !== 0 || m.median))

	return (
		<section className="pm-root" data-stale={peersLoading && peers.length > 0 ? "true" : undefined}>
			<Header post={post} age={age} />
			<div className="pm-tiles">
				{headline.map((m) => (
					<Tile key={m.def.key} m={m} />
				))}
			</div>
			{secondary.length > 0 && (
				<table className="pm-table">
					<thead>
						<tr>
							<th scope="col">Metric</th>
							<th scope="col">This post</th>
							<th scope="col">Median</th>
							<th scope="col">Rank</th>
						</tr>
					</thead>
					<tbody>
						{secondary.map((m) => (
							<tr key={m.def.key}>
								<th scope="row">{m.def.label}</th>
								<td>{formatValue(m.value, m.def.format)}</td>
								<td>{formatValue(m.median, m.def.format)}</td>
								<td>{formatRank(m.rank) ?? "—"}</td>
							</tr>
						))}
					</tbody>
				</table>
			)}
			<p className="pm-foot">
				{peersError
					? `Benchmarks unavailable: ${peersError}`
					: peersLoading && peers.length === 0
						? "Loading benchmarks…"
						: summary.peerCount === 0
							? "No other published posts to compare with yet."
							: `Compared with ${summary.peerCount.toLocaleString("en-US")} other published ${
									summary.peerCount === 1 ? "post" : "posts"
								} ${channelPhrase(post.channels)}.`}
				{age !== null && age < SETTLING_DAYS && " Recent post: its numbers are still climbing."}
			</p>
		</section>
	)
}

function channelPhrase(channels: string[]): string {
	if (channels.length === 0) return "on any channel"
	if (channels.length === 1) return `on ${channels[0]}`
	return `on ${channels.slice(0, -1).join(", ")} or ${channels[channels.length - 1]}`
}

function Header({ post, age }: { post: Post; age: number | null }) {
	return (
		<header className="pm-header">
			<span className="pm-title">Post performance</span>
			<span className="pm-meta">
				{[post.channels.join(" · "), age === null ? null : age === 0 ? "published today" : `${age}d ago`]
					.filter(Boolean)
					.join(" · ")}
			</span>
		</header>
	)
}

function Tile({ m }: { m: MetricComparison }) {
	const delta = formatDelta(m.delta)
	const rank = formatRank(m.rank)
	const tone = m.delta === null || Math.abs(m.delta) < 0.05 ? "flat" : m.delta > 0 ? "up" : "down"
	return (
		<div className="pm-tile">
			<div className="pm-label">{m.def.label}</div>
			<div className="pm-value">{formatValue(m.value, m.def.format)}</div>
			{delta && (
				<div className="pm-delta" data-tone={tone}>
					{delta}
				</div>
			)}
			{m.rank !== null && m.peerCount > 0 && (
				<div className="pm-rank" title={`Median ${formatValue(m.median, m.def.format)} across ${m.peerCount} posts`}>
					<div className="pm-bar" aria-hidden="true">
						<div className="pm-bar-median" />
						<div className="pm-bar-dot" style={{ left: `${Math.round(m.rank * 100)}%` }} />
					</div>
					<span>{rank}</span>
				</div>
			)}
		</div>
	)
}
