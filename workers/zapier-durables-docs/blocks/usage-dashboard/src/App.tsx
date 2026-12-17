import { useMemo, useState } from "react"

import { DayBars, fmt, fmt1, HBars, LineChart, shortDay, StackedBars } from "./charts.tsx"
import {
	costliestPerRun,
	cumulative,
	dailyTasks,
	dataThrough,
	dayBreakdown,
	dayRange,
	movers,
	notes,
	periodLength,
	periodsBetween,
	previousPeriod,
	readings,
	runsByZap,
	settingsFrom,
	summarize,
	zapStates,
	zapTable,
	type LogEntry,
	type LogKind,
	type Period,
	type UsageRow,
	type Zap,
	type ZapState,
} from "./model.ts"

export type AppData = {
	status: "loading" | "error" | "ready"
	message?: string
	/** Refetching: hold the current render, dimmed. */
	stale?: boolean
	rows: UsageRow[]
	/** Null when the Zaps source is unbound or unreadable: states can't be told apart. */
	zaps: Zap[] | null
	log: LogEntry[]
	logAvailable: boolean
	today: string
	timeZone: string
	earliest: string | null
	period: Period
	/** Some rows weren't loaded (a query hit its cap); totals may be low. */
	truncated: boolean
}

export type NewLogEntry = {
	kind: LogKind
	title: string
	date: string
	ngzTasks: number | null
	allTasks: number | null
	planTasks: number | null
}

export type Actions = {
	pickPeriod: (start: string | null) => void
	openZap: (pageId: string) => void
	/** Resolves to an error message, or null on success. */
	addLog: (entry: NewLogEntry) => Promise<string | null>
}

const SERIES_VARS = ["--series-1", "--series-2", "--series-3", "--series-4", "--series-5", "--series-6", "--series-other"]

const periodLabel = (p: Period) => `${shortDay(p.start)} – ${shortDay(p.end)} ${p.end.slice(0, 4)}`
const pct = (n: number) => `${Math.round(n * 100)}%`
const signed = (n: number, f: (n: number) => string) => (n > 0 ? `+${f(n)}` : n < 0 ? `−${f(-n)}` : f(0))

function Badge({ state }: { state: ZapState }) {
	if (state === "active") return null
	return <span className={`tu-badge is-${state}`}>{state === "disabled" ? "Off" : "Deleted"}</span>
}

function Card({ title, sub, children }: { title: string; sub?: React.ReactNode; children: React.ReactNode }) {
	return (
		<section className="tu-card">
			<div className="tu-card-head">
				<h2>{title}</h2>
				{sub ? <p>{sub}</p> : null}
			</div>
			{children}
		</section>
	)
}

function Tile({ label, value, sub, tone }: { label: string; value: string; sub?: React.ReactNode; tone?: "good" | "bad" }) {
	return (
		<div className="tu-tile">
			<div className="tu-tile-label">{label}</div>
			<div className="tu-tile-value">{value}</div>
			{sub ? <div className={`tu-tile-sub${tone ? ` is-${tone}` : ""}`}>{sub}</div> : null}
		</div>
	)
}

function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
	return (
		<div className="tu-segmented">
			<span className="tu-control-label">{label}</span>
			<div className="tu-segmented-options" role="radiogroup" aria-label={label}>
				{options.map((o) => (
					<button
						key={o.value}
						type="button"
						role="radio"
						aria-checked={o.value === value}
						className={`tu-segment${o.value === value ? " is-active" : ""}`}
						onClick={() => onChange(o.value)}
					>
						{o.label}
					</button>
				))}
			</div>
		</div>
	)
}

function formatLocal(iso: string, timeZone: string): string {
	try {
		return new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso))
	} catch {
		return iso
	}
}

export function App({ data, actions }: { data: AppData; actions: Actions }) {
	if (data.status === "loading") return <div className="tu-dash tu-empty">Loading task usage…</div>
	if (data.status === "error") {
		return (
			<div className="tu-dash tu-empty">
				<strong>Couldn't load task usage.</strong> {data.message}
				<p>Check that this block's Daily task usage source is bound to the Zapier Daily Task Usage database.</p>
			</div>
		)
	}
	if (data.rows.length === 0) {
		return (
			<div className="tu-dash tu-empty">
				<strong>No usage rows yet.</strong> The worker's usage sync writes them; its first run reads the last few weeks
				of run history. Bind this block's Daily task usage source to the Zapier Daily Task Usage database.
			</div>
		)
	}
	return <Dashboard data={data} actions={actions} />
}

function Dashboard({ data, actions }: { data: AppData; actions: Actions }) {
	const [scope, setScope] = useState<"all" | "active">("all")
	const [day, setDay] = useState<string | null>(null)

	const settings = settingsFrom(data.log)
	const state = useMemo(() => zapStates(data.zaps), [data.zaps])
	// The toggle filters every figure except the projection and the budget
	// left, which are about the bill: every Zap's tasks so far plus the rate of
	// Zaps still turned on, whatever the toggle says.
	const rows = useMemo(() => (scope === "active" ? data.rows.filter((r) => state(r.workflowId) === "active") : data.rows), [data.rows, scope, state])
	const links = useMemo(() => new Map((data.zaps ?? []).map((z) => [z.workflowId, z.pageId])), [data.zaps])

	const { today, period } = data
	const summary = summarize(rows, period, today, settings, state, data.earliest)
	const bill = scope === "all" ? summary : summarize(data.rows, period, today, settings, state, data.earliest)
	const through = summary.isCurrent ? today : period.end
	const prev = previousPeriod(period, settings.billingDay)
	const periods = periodsBetween(data.earliest ?? today, today, settings.billingDay)
	const noteDays = new Set(notes(data.log).map((n) => n.date!))

	// -- Running total --------------------------------------------------------------
	const cum = cumulative(rows, period, settings.billingDay, through)
	const todayIndex = cum.findIndex((c) => c.day === today)
	const days = cum.map((c) => c.day)
	const lines = [
		{ key: "cur", label: "This period", cssVar: "--series-1", values: cum.map((c) => c.total) },
		{ key: "prev", label: "Previous period", cssVar: "--series-2", values: cum.map((c) => c.previous), thin: true },
		...(summary.isCurrent && summary.daysLeft > 0
			? [
					{
						key: "proj",
						label: "Projection",
						cssVar: "--series-1",
						dashed: true,
						// From today's total, at the active-Zap rate for each day after it.
						values: cum.map((c) => (c.day < today ? null : bill.tasks + bill.rate7Active * (c.index - todayIndex))),
					},
				]
			: []),
		...(summary.plan !== null
			? [{ key: "pace", label: "Even pace to plan", cssVar: "--ink-muted", thin: true, values: cum.map((c) => (summary.plan! * (c.index + 1)) / periodLength(period)) }]
			: []),
	]

	// -- Daily bars -----------------------------------------------------------------
	const daily = dailyTasks(rows, period.start, period.end)
	const ghost = dailyTasks(rows, prev.start, prev.end)
	const future = new Set(days.filter((d) => d > today))
	const breakdown = day ? dayBreakdown(rows, day, state, data.zaps) : null

	// -- Per-Zap --------------------------------------------------------------------
	const table = zapTable(rows, summary, settings.billingDay, state, data.zaps)
	const mv = movers(rows, today, state, data.zaps)
	const costly = costliestPerRun(table)
	const stacked = runsByZap(rows, period, through, data.zaps)
	const stackSeries = stacked.series.map((s, i) => ({ ...s, cssVar: s.id === "__other" ? "--series-other" : SERIES_VARS[i] }))

	const open = (id: string) => {
		const pageId = links.get(id)
		return pageId ? () => actions.openZap(pageId) : undefined
	}

	const latest = dataThrough(data.rows)

	return (
		<div className={`tu-dash${data.stale ? " is-stale" : ""}`}>
			<header className="tu-header">
				<h1>Zapier task usage</h1>
				<p>
					Estimated Next Gen Zap tasks, counted from each run's steps.
					{latest ? ` Runs through ${formatLocal(latest, data.timeZone)}` : ""} ({data.timeZone}).
					{settings.plan === null ? " Add a Plan entry to the usage log to see the budget." : ""}
				</p>
				{data.truncated ? (
					<p className="tu-warn">Some days hit the 999-row limit of a query, so totals here may be low.</p>
				) : null}
				<div className="tu-filters">
					<label className="tu-select">
						<span className="tu-control-label">Billing period</span>
						<select
							value={period.start}
							onChange={(e) => {
								setDay(null)
								actions.pickPeriod(e.target.value === periods[0]?.start ? null : e.target.value)
							}}
						>
							{periods.map((p, i) => (
								<option key={p.start} value={p.start}>
									{periodLabel(p)}
									{i === 0 ? " (current)" : ""}
								</option>
							))}
						</select>
					</label>
					<Segmented
						label="Zaps"
						value={scope}
						onChange={setScope}
						options={[
							{ value: "all", label: "All" },
							{ value: "active", label: "Turned on only" },
						]}
					/>
				</div>
			</header>

			<div className="tu-tiles">
				<Tile
					label={summary.isCurrent ? "Tasks this period" : "Tasks in period"}
					value={fmt(summary.tasks)}
					sub={
						<>
							{summary.pctOfPlan !== null ? `${pct(summary.pctOfPlan)} of ${fmt(summary.plan!)} · ` : ""}
							{summary.prevPartial ? "no full period to compare" : `${signed(summary.tasks - summary.prevSamePoint, fmt)} on last period at day ${summary.daysElapsed}`}
						</>
					}
					tone={summary.prevPartial ? undefined : summary.tasks > summary.prevSamePoint ? "bad" : "good"}
				/>
				{summary.isCurrent ? (
					<Tile
						label="Projected for the period"
						value={fmt(bill.projected)}
						sub={`${scope === "active" ? "All Zaps · " : ""}${bill.plan !== null ? `${signed(bill.projected - bill.plan, fmt)} against the plan` : `${bill.daysLeft} days left`}`}
						tone={bill.plan === null ? undefined : bill.projected > bill.plan ? "bad" : "good"}
					/>
				) : (
					<Tile label="Average a day" value={fmt1(summary.averagePerDay)} sub={`over ${summary.daysElapsed} days`} />
				)}
				<Tile
					label="Tasks a day, last 7 days"
					value={fmt1(summary.rate7)}
					sub={`${signed(summary.rate7 - summary.ratePrev7, fmt1)} on the 7 before`}
					tone={summary.rate7 > summary.ratePrev7 ? "bad" : "good"}
				/>
				{bill.isCurrent && bill.budgetPerDayLeft !== null ? (
					<Tile
						label="Budget left a day"
						value={fmt1(Math.max(0, bill.budgetPerDayLeft))}
						sub={`${fmt(Math.max(0, bill.plan! - bill.tasks))} left over ${bill.daysLeft + 1} days`}
						tone={bill.budgetPerDayLeft < bill.rate7Active ? "bad" : "good"}
					/>
				) : (
					<Tile label="Runs" value={fmt(summary.runs)} sub={summary.unmatched ? `${fmt(summary.unmatched)} uncosted steps, priced at 1 each` : "every step costed"} />
				)}
			</div>

			<Card title="Running total" sub={`The projection carries on at the last 7 days' rate for Zaps still turned on (${fmt1(bill.rate7Active)} a day).`}>
				<LineChart days={days} series={lines} label="Running total of tasks this period" />
			</Card>

			<Card title="Tasks per day" sub="Pale bars are the same day of the previous period. Dots mark notes. Click a day to see which Zaps used it.">
				<DayBars
					days={days}
					values={daily.map((d) => d.tasks)}
					ghost={days.map((_, i) => ghost[i]?.tasks ?? null)}
					budget={summary.perDayBudget}
					marks={noteDays}
					selected={day}
					future={future}
					onSelect={(d) => setDay(d === day ? null : d)}
				/>
				{breakdown ? (
					<div className="tu-breakdown">
						<div className="tu-breakdown-head">
							<h3>{shortDay(day!)}</h3>
							<button type="button" className="tu-link" onClick={() => setDay(null)}>
								Close
							</button>
						</div>
						<table className="tu-table">
							<thead>
								<tr>
									<th>Zap</th>
									<th className="num">Tasks</th>
									<th className="num">Runs</th>
									<th className="num">Tasks a run</th>
									<th className="num">Share</th>
								</tr>
							</thead>
							<tbody>
								{breakdown.map((z) => (
									<tr key={z.workflowId}>
										<td>
											<ZapName name={z.zap} state={z.state} onOpen={open(z.workflowId)} />
										</td>
										<td className="num">{fmt(z.tasks)}</td>
										<td className="num">{fmt(z.runs)}</td>
										<td className="num">{z.tasksPerRun === null ? "–" : fmt1(z.tasksPerRun)}</td>
										<td className="num">{pct(z.share ?? 0)}</td>
									</tr>
								))}
								{breakdown.length === 0 ? (
									<tr>
										<td colSpan={5}>No tasks that day.</td>
									</tr>
								) : null}
							</tbody>
						</table>
					</div>
				) : null}
			</Card>

			<Card title="What changed" sub={`Tasks a day, ${shortDay(mv.window.start)} – ${shortDay(mv.window.end)} against the 7 days before.`}>
				<div className="tu-two">
					<MoverTable title="Rising" items={mv.rising} open={open} />
					<MoverTable title="Falling" items={mv.falling} open={open} />
				</div>
			</Card>

			<Card title="Tasks per run" sub="The Zaps that cost the most each time they run, this period. Ochre is 5 or more a run.">
				<HBars
					format={fmt1}
					items={costly.map((z) => ({
						key: z.workflowId,
						label: z.zap,
						value: z.tasksPerRun!,
						accent: z.tasksPerRun! >= 5,
						faded: z.state !== "active",
						title: `${z.zap}: ${fmt1(z.tasksPerRun!)} tasks a run over ${fmt(z.runs)} runs${z.state !== "active" ? ` (${z.state === "disabled" ? "turned off" : "deleted"})` : ""}`,
						onClick: open(z.workflowId),
					}))}
				/>
			</Card>

			<Card title="Runs per day" sub="The busiest Zaps this period; the rest are grouped.">
				<StackedBars days={dayRange(period.start, through)} series={stackSeries} counts={stacked.days.map((d) => d.counts)} />
			</Card>

			<Card title="Zaps this period" sub={summary.prevPartial ? "History doesn't reach the start of the previous period, so there's no comparison." : `Against the previous period at the same point (day ${summary.daysElapsed}).`}>
				<table className="tu-table">
					<thead>
						<tr>
							<th>Zap</th>
							<th className="num">Tasks</th>
							<th className="num">Runs</th>
							<th className="num">Tasks a run</th>
							{summary.prevPartial ? null : <th className="num">Change</th>}
						</tr>
					</thead>
					<tbody>
						{table.map((z) => (
							<tr key={z.workflowId}>
								<td>
									<ZapName name={z.zap} state={z.state} onOpen={open(z.workflowId)} />
								</td>
								<td className="num">{fmt(z.tasks)}</td>
								<td className="num">{fmt(z.runs)}</td>
								<td className="num">{z.tasksPerRun === null ? "–" : fmt1(z.tasksPerRun)}</td>
								{summary.prevPartial ? null : (
									<td className={`num ${z.change! > 0 ? "is-bad" : z.change! < 0 ? "is-good" : ""}`}>{signed(z.change!, fmt)}</td>
								)}
							</tr>
						))}
					</tbody>
				</table>
			</Card>

			<LogSection data={data} actions={actions} billingDay={settings.billingDay} />

			<details className="tu-method">
				<summary>How these numbers are worked out</summary>
				<p>
					Zapier bills a Next Gen Zap one task for each app action and each <code>sdk.fetch</code> it makes. Zapier Tables,
					waits and plain code are free. The worker reads every run's step journal and each published version's source, counts
					the paid calls inside each step, and adds them up once for each step that completed. A failed step is free.
				</p>
				<p>
					It is an estimate. A step whose name the source doesn't account for is counted as "uncosted" and priced at one task, the usual cost of a step.
					AI by Zapier steps on a higher tier cost more than one task. Runs still in flight when the sync passes are counted as
					they stood. Compare against Zapier's own figure with a Reading in the usage log.
				</p>
				<p>
					Days run midnight to midnight in {data.timeZone}. A billing period starts on the day of the month of the newest Plan
					entry. The projection is this period's tasks plus the last 7 full days' rate for Zaps still turned on, times the days
					left.
				</p>
			</details>
		</div>
	)
}

function ZapName({ name, state, onOpen }: { name: string; state: ZapState; onOpen?: () => void }) {
	return (
		<span className={`tu-zap${state !== "active" ? " is-faded" : ""}`}>
			{onOpen ? (
				<button type="button" className="tu-link" onClick={onOpen}>
					{name}
				</button>
			) : (
				name
			)}
			<Badge state={state} />
		</span>
	)
}

function MoverTable({ title, items, open }: { title: string; items: ReturnType<typeof movers>["rising"]; open: (id: string) => (() => void) | undefined }) {
	return (
		<div>
			<h3 className="tu-sub">{title}</h3>
			<table className="tu-table">
				<thead>
					<tr>
						<th>Zap</th>
						<th className="num">Now</th>
						<th className="num">Before</th>
						<th className="num">Change</th>
					</tr>
				</thead>
				<tbody>
					{items.map((m) => (
						<tr key={m.workflowId}>
							<td>
								<ZapName name={m.zap} state={m.state} onOpen={open(m.workflowId)} />
							</td>
							<td className="num">{fmt1(m.now)}</td>
							<td className="num">{fmt1(m.before)}</td>
							<td className={`num ${m.change > 0 ? "is-bad" : "is-good"}`}>{signed(m.change, fmt1)}</td>
						</tr>
					))}
					{items.length === 0 ? (
						<tr>
							<td colSpan={4}>Nothing {title.toLowerCase()}.</td>
						</tr>
					) : null}
				</tbody>
			</table>
		</div>
	)
}

// -- The usage log -------------------------------------------------------------------

function LogSection({ data, actions, billingDay }: { data: AppData; actions: Actions; billingDay: number }) {
	const lines = readings(data.log, data.rows, billingDay)
	const noteList = notes(data.log)
	return (
		<>
			<Card title="Readings" sub="Zapier's own figure from its usage page, against this estimate for the same period to date.">
				{lines.length ? (
					<table className="tu-table">
						<thead>
							<tr>
								<th>Date</th>
								<th className="num">Zapier (NGZ)</th>
								<th className="num">Estimate</th>
								<th className="num">Difference</th>
								<th className="num">All tasks</th>
							</tr>
						</thead>
						<tbody>
							{lines.map((r) => (
								<tr key={r.id}>
									<td>{shortDay(r.date!)}</td>
									<td className="num">{r.ngzTasks === null ? "–" : fmt(r.ngzTasks)}</td>
									<td className="num">{fmt(r.estimate)}</td>
									<td className="num">{r.diffPct === null ? "–" : signed(r.diffPct, pct)}</td>
									<td className="num">{r.allTasks === null ? "–" : fmt(r.allTasks)}</td>
								</tr>
							))}
						</tbody>
					</table>
				) : (
					<p className="tu-muted">No readings yet.</p>
				)}
				{data.logAvailable ? <LogForm kind="Reading" today={data.today} actions={actions} /> : null}
			</Card>

			<Card title="Notes" sub="Dated notes, marked on the daily chart: a Zap turned off, a fix shipped, a spike explained.">
				{noteList.length ? (
					<ul className="tu-notes">
						{noteList.map((n) => (
							<li key={n.id}>
								<span className="tu-note-date">{shortDay(n.date!)}</span> {n.title}
							</li>
						))}
					</ul>
				) : (
					<p className="tu-muted">No notes yet.</p>
				)}
				{data.logAvailable ? (
					<LogForm kind="Note" today={data.today} actions={actions} />
				) : (
					<p className="tu-muted">Bind the Usage log source to add readings, notes and your plan from here.</p>
				)}
			</Card>
		</>
	)
}

function LogForm({ kind, today, actions }: { kind: "Reading" | "Note"; today: string; actions: Actions }) {
	const [date, setDate] = useState(today)
	const [title, setTitle] = useState("")
	const [ngz, setNgz] = useState("")
	const [all, setAll] = useState("")
	const [busy, setBusy] = useState(false)
	const [message, setMessage] = useState<string | null>(null)
	const toNum = (s: string) => (s.trim() === "" || !Number.isFinite(+s) ? null : +s)
	const ready = kind === "Note" ? title.trim() !== "" : toNum(ngz) !== null

	return (
		<form
			className="tu-form"
			onSubmit={async (e) => {
				e.preventDefault()
				if (!ready || busy) return
				setBusy(true)
				setMessage(null)
				const error = await actions.addLog({
					kind,
					date,
					title: kind === "Note" ? title.trim() : title.trim() || `Reading ${date}`,
					ngzTasks: kind === "Reading" ? toNum(ngz) : null,
					allTasks: kind === "Reading" ? toNum(all) : null,
					planTasks: null,
				})
				setBusy(false)
				if (error) setMessage(error)
				else {
					setTitle("")
					setNgz("")
					setAll("")
					setMessage("Added.")
				}
			}}
		>
			<input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} aria-label="Date" />
			{kind === "Reading" ? (
				<>
					<input inputMode="numeric" placeholder="Next Gen Zap tasks" value={ngz} onChange={(e) => setNgz(e.target.value)} aria-label="Next Gen Zap tasks" />
					<input inputMode="numeric" placeholder="All tasks (optional)" value={all} onChange={(e) => setAll(e.target.value)} aria-label="All tasks" />
				</>
			) : (
				<input className="tu-grow" placeholder="What happened" value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Note" />
			)}
			<button type="submit" className="tu-button" disabled={!ready || busy}>
				{busy ? "Adding…" : kind === "Reading" ? "Add reading" : "Add note"}
			</button>
			{message ? <span className="tu-muted">{message}</span> : null}
		</form>
	)
}
