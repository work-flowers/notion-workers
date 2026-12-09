/**
 * Everything the dashboard shows, as pure functions over plain rows. No React,
 * no SDK: this is the part that matters, and `model.test.ts` holds it to the
 * same figures the BigQuery dashboard computes.
 *
 * Days are `YYYY-MM-DD` strings in the worker's time zone throughout. Date
 * arithmetic goes through UTC midnights, where every day is 24 hours long.
 */

export type UsageRow = {
	day: string;
	workflowId: string;
	zap: string;
	runs: number;
	skipped: number;
	failed: number;
	tasks: number;
	unmatched: number;
	lastRun: string | null;
	timeZone: string | null;
};

export type ZapState = "active" | "disabled" | "deleted";

export type Zap = {
	workflowId: string;
	name: string;
	status: string | null;
	/** The Zap's row in the Zaps database, opened in a side peek on click. */
	pageId: string | null;
};

export type LogKind = "Note" | "Reading" | "Plan";

export type LogEntry = {
	id: string;
	title: string;
	date: string | null;
	kind: LogKind | null;
	ngzTasks: number | null;
	allTasks: number | null;
	planTasks: number | null;
};

export type Period = { start: string; end: string };

export type Settings = {
	/** Tasks included per billing period, or null when no Plan entry exists. */
	plan: number | null;
	/** Day of the month a billing period starts on (1–28 in practice). */
	billingDay: number;
};

// -- Calendar ---------------------------------------------------------------------

const toUtc = (day: string) => Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10));
const fromUtc = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export const addDays = (day: string, n: number) => fromUtc(toUtc(day) + n * 86_400_000);
export const daysBetween = (from: string, to: string) => Math.round((toUtc(to) - toUtc(from)) / 86_400_000);

/** Every day from `start` to `end`, inclusive. */
export function dayRange(start: string, end: string): string[] {
	const out: string[] = [];
	for (let d = start; d <= end; d = addDays(d, 1)) out.push(d);
	return out;
}

const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();

/** The start of the period whose billing day falls in month `m` (0-based) of `y`. */
function startIn(y: number, m: number, billingDay: number): string {
	const yy = y + Math.floor(m / 12);
	const mm = ((m % 12) + 12) % 12;
	const d = Math.min(billingDay, daysInMonth(yy, mm));
	return fromUtc(Date.UTC(yy, mm, d));
}

/** The billing period a day falls in. */
export function periodOf(day: string, billingDay: number): Period {
	const y = +day.slice(0, 4);
	const m = +day.slice(5, 7) - 1;
	let start = startIn(y, m, billingDay);
	let next = startIn(y, m + 1, billingDay);
	if (day < start) {
		next = start;
		start = startIn(y, m - 1, billingDay);
	}
	return { start, end: addDays(next, -1) };
}

export const previousPeriod = (p: Period, billingDay: number) => periodOf(addDays(p.start, -1), billingDay);

export const periodLength = (p: Period) => daysBetween(p.start, p.end) + 1;

/** Periods from the one holding `earliest` to the one holding `today`, newest first. */
export function periodsBetween(earliest: string, today: string, billingDay: number): Period[] {
	const out: Period[] = [];
	let p = periodOf(today, billingDay);
	const floor = periodOf(earliest <= today ? earliest : today, billingDay).start;
	while (p.start >= floor) {
		out.push(p);
		p = previousPeriod(p, billingDay);
	}
	return out;
}

/** Today in a time zone, as `YYYY-MM-DD`. */
export function todayIn(timeZone: string, now = new Date()): string {
	try {
		return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
	} catch {
		return new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
	}
}

// -- Settings and state ---------------------------------------------------------------

/** The newest Plan entry sets the plan and, by its date, the billing day. */
export function settingsFrom(log: LogEntry[]): Settings {
	const plans = log
		.filter((e) => e.kind === "Plan" && e.date && e.planTasks !== null)
		.sort((a, b) => (a.date! < b.date! ? 1 : -1));
	const latest = plans[0];
	return latest
		? { plan: latest.planTasks, billingDay: +latest.date!.slice(8, 10) }
		: { plan: null, billingDay: 1 };
}

/** The time zone the worker counted days in, read off the rows. */
export function timeZoneOf(rows: UsageRow[]): string | null {
	return rows.find((r) => r.timeZone)?.timeZone ?? null;
}

/**
 * Active, disabled, or deleted. A Zap missing from the Zaps database was
 * deleted on Zapier (that sync sweeps). With no Zaps loaded at all, nothing
 * can be told apart, so everything reads as active.
 */
export function zapStates(zaps: Zap[] | null): (workflowId: string) => ZapState {
	if (!zaps || zaps.length === 0) return () => "active";
	const byId = new Map(zaps.map((z) => [z.workflowId, z]));
	return (id) => {
		const z = byId.get(id);
		if (!z) return "deleted";
		return z.status === "Disabled" ? "disabled" : "active";
	};
}

// -- Sums ---------------------------------------------------------------------------

export const inRange = (rows: UsageRow[], start: string, end: string) =>
	rows.filter((r) => r.day >= start && r.day <= end);

const sum = (rows: UsageRow[], f: (r: UsageRow) => number) => rows.reduce((a, r) => a + f(r), 0);

/** Tasks per day over a range, zero-filled. */
export function dailyTasks(rows: UsageRow[], start: string, end: string): { day: string; tasks: number; runs: number }[] {
	const byDay = new Map<string, { tasks: number; runs: number }>();
	for (const r of inRange(rows, start, end)) {
		const d = byDay.get(r.day) ?? { tasks: 0, runs: 0 };
		d.tasks += r.tasks;
		d.runs += r.runs;
		byDay.set(r.day, d);
	}
	return dayRange(start, end).map((day) => ({ day, ...(byDay.get(day) ?? { tasks: 0, runs: 0 }) }));
}

export type Summary = {
	period: Period;
	isCurrent: boolean;
	tasks: number;
	runs: number;
	unmatched: number;
	/** Days of the period with data so far, today included. */
	daysElapsed: number;
	/** Whole days after today, for a current period. */
	daysLeft: number;
	/** Average a day over the last 7 full days, every Zap. */
	rate7: number;
	/** The same, only Zaps still turned on: the projection's rate. */
	rate7Active: number;
	/** The 7 full days before those. */
	ratePrev7: number;
	/** Average a day over the whole of a past period. */
	averagePerDay: number;
	projected: number;
	/** Previous period's tasks over the same number of days from its start. */
	prevSamePoint: number;
	/** True when the previous period's data starts after its first day. */
	prevPartial: boolean;
	plan: number | null;
	perDayBudget: number | null;
	budgetPerDayLeft: number | null;
	pctOfPlan: number | null;
};

export function summarize(
	rows: UsageRow[],
	period: Period,
	today: string,
	settings: Settings,
	state: (id: string) => ZapState,
	earliest: string | null,
): Summary {
	const isCurrent = today >= period.start && today <= period.end;
	const through = isCurrent ? today : period.end;
	const own = inRange(rows, period.start, through);
	const tasks = sum(own, (r) => r.tasks);
	const daysElapsed = daysBetween(period.start, through) + 1;
	const daysLeft = isCurrent ? daysBetween(today, period.end) : 0;

	// "Last 7 days" are full days, so they end yesterday — even when that
	// reaches back into the previous period, early in a new one.
	const last7 = inRange(rows, addDays(today, -7), addDays(today, -1));
	const prev7 = inRange(rows, addDays(today, -14), addDays(today, -8));
	const rate7 = sum(last7, (r) => r.tasks) / 7;
	const rate7Active = sum(last7.filter((r) => state(r.workflowId) === "active"), (r) => r.tasks) / 7;
	const ratePrev7 = sum(prev7, (r) => r.tasks) / 7;

	const prev = previousPeriod(period, settings.billingDay);
	const prevThrough = addDays(prev.start, daysElapsed - 1);
	const prevSamePoint = sum(inRange(rows, prev.start, prevThrough < prev.end ? prevThrough : prev.end), (r) => r.tasks);

	const projected = isCurrent ? tasks + rate7Active * daysLeft : tasks;
	const plan = settings.plan;
	const perDayBudget = plan === null ? null : plan / periodLength(period);
	const budgetPerDayLeft = plan === null || !isCurrent ? null : (plan - tasks) / Math.max(1, daysLeft + 1);

	return {
		period,
		isCurrent,
		tasks,
		runs: sum(own, (r) => r.runs),
		unmatched: sum(own, (r) => r.unmatched),
		daysElapsed,
		daysLeft,
		rate7,
		rate7Active,
		ratePrev7,
		averagePerDay: tasks / daysElapsed,
		projected,
		prevSamePoint,
		prevPartial: earliest !== null && earliest > prev.start,
		plan,
		perDayBudget,
		budgetPerDayLeft,
		pctOfPlan: plan ? tasks / plan : null,
	};
}

/** Running total through a period, with the previous period aligned by day index. */
export function cumulative(rows: UsageRow[], period: Period, billingDay: number, through: string) {
	const prev = previousPeriod(period, billingDay);
	const cur = dailyTasks(rows, period.start, period.end);
	const before = dailyTasks(rows, prev.start, prev.end);
	let a = 0;
	let b = 0;
	return cur.map((d, i) => {
		a += d.tasks;
		if (i < before.length) b += before[i].tasks;
		return {
			day: d.day,
			index: i,
			total: d.day <= through ? a : null,
			previous: i < before.length ? b : null,
		};
	});
}

// -- Per-Zap tables ----------------------------------------------------------------------

export type ZapLine = {
	workflowId: string;
	zap: string;
	state: ZapState;
	tasks: number;
	runs: number;
	tasksPerRun: number | null;
	share?: number;
	prevSamePoint?: number;
	change?: number;
};

function byZap(rows: UsageRow[]): Map<string, { zap: string; tasks: number; runs: number; lastDay: string }> {
	const out = new Map<string, { zap: string; tasks: number; runs: number; lastDay: string }>();
	for (const r of rows) {
		const z = out.get(r.workflowId) ?? { zap: r.zap, tasks: 0, runs: 0, lastDay: "" };
		z.tasks += r.tasks;
		z.runs += r.runs;
		// The newest row's name wins, so a renamed Zap shows its current name.
		if (r.day >= z.lastDay) {
			z.zap = r.zap || z.zap;
			z.lastDay = r.day;
		}
		out.set(r.workflowId, z);
	}
	return out;
}

/** Zap names from the Zaps database win over the names stored on usage rows. */
const nameFor = (zaps: Zap[] | null) => {
	const names = new Map((zaps ?? []).map((z) => [z.workflowId, z.name]));
	return (id: string, fallback: string) => names.get(id) || fallback || id;
};

/** Which Zaps used one day's tasks. */
export function dayBreakdown(rows: UsageRow[], day: string, state: (id: string) => ZapState, zaps: Zap[] | null): ZapLine[] {
	const name = nameFor(zaps);
	const own = rows.filter((r) => r.day === day);
	const total = sum(own, (r) => r.tasks);
	return [...byZap(own)]
		.map(([id, z]) => ({
			workflowId: id,
			zap: name(id, z.zap),
			state: state(id),
			tasks: z.tasks,
			runs: z.runs,
			tasksPerRun: z.runs ? z.tasks / z.runs : null,
			share: total ? z.tasks / total : 0,
		}))
		.filter((z) => z.tasks > 0)
		.sort((a, b) => b.tasks - a.tasks || b.runs - a.runs);
}

/** Every Zap's tasks in a period, against the previous period at the same point. */
export function zapTable(
	rows: UsageRow[],
	summary: Summary,
	billingDay: number,
	state: (id: string) => ZapState,
	zaps: Zap[] | null,
): ZapLine[] {
	const name = nameFor(zaps);
	const through = summary.isCurrent ? addDays(summary.period.start, summary.daysElapsed - 1) : summary.period.end;
	const prev = previousPeriod(summary.period, billingDay);
	const prevThrough = addDays(prev.start, summary.daysElapsed - 1);
	const cur = byZap(inRange(rows, summary.period.start, through));
	const before = byZap(inRange(rows, prev.start, prevThrough < prev.end ? prevThrough : prev.end));
	return [...cur]
		.map(([id, z]) => {
			const p = before.get(id)?.tasks ?? 0;
			return {
				workflowId: id,
				zap: name(id, z.zap),
				state: state(id),
				tasks: z.tasks,
				runs: z.runs,
				tasksPerRun: z.runs ? z.tasks / z.runs : null,
				prevSamePoint: p,
				change: z.tasks - p,
			};
		})
		.sort((a, b) => b.tasks - a.tasks || b.runs - a.runs);
}

export type Mover = { workflowId: string; zap: string; state: ZapState; now: number; before: number; change: number };

/** Tasks a day over the last 7 full days against the 7 before, per Zap. */
export function movers(rows: UsageRow[], today: string, state: (id: string) => ZapState, zaps: Zap[] | null) {
	const name = nameFor(zaps);
	const window = { start: addDays(today, -7), end: addDays(today, -1) };
	const now = byZap(inRange(rows, window.start, window.end));
	const before = byZap(inRange(rows, addDays(today, -14), addDays(today, -8)));
	const ids = new Set([...now.keys(), ...before.keys()]);
	const all: Mover[] = [...ids].map((id) => {
		const n = (now.get(id)?.tasks ?? 0) / 7;
		const b = (before.get(id)?.tasks ?? 0) / 7;
		return { workflowId: id, zap: name(id, now.get(id)?.zap ?? before.get(id)?.zap ?? ""), state: state(id), now: n, before: b, change: n - b };
	});
	return {
		window,
		rising: all.filter((m) => m.change > 0).sort((a, b) => b.change - a.change).slice(0, 8),
		falling: all.filter((m) => m.change < 0).sort((a, b) => a.change - b.change).slice(0, 8),
	};
}

/** The Zaps that cost the most per run in a period. */
export function costliestPerRun(lines: ZapLine[], n = 15): ZapLine[] {
	return lines
		.filter((l) => l.tasks > 0 && l.tasksPerRun !== null)
		.sort((a, b) => b.tasksPerRun! - a.tasksPerRun! || b.tasks - a.tasks)
		.slice(0, n);
}

/** Runs per day for the busiest `n` Zaps, everything else grouped as "Other". */
export function runsByZap(rows: UsageRow[], period: Period, through: string, zaps: Zap[] | null, n = 6) {
	const name = nameFor(zaps);
	const own = inRange(rows, period.start, through);
	const totals = [...byZap(own)].sort((a, b) => b[1].runs - a[1].runs);
	const top = totals.slice(0, n).map(([id, z]) => ({ id, name: name(id, z.zap) }));
	const topIds = new Set(top.map((t) => t.id));
	const series = [...top, ...(totals.length > n ? [{ id: "__other", name: "Other Zaps" }] : [])];
	const days = dayRange(period.start, through).map((day) => {
		const counts: Record<string, number> = Object.fromEntries(series.map((s) => [s.id, 0]));
		for (const r of own) {
			if (r.day !== day) continue;
			counts[topIds.has(r.workflowId) ? r.workflowId : "__other"] += r.runs;
		}
		return { day, counts };
	});
	return { series, days };
}

// -- The log ------------------------------------------------------------------------

export type ReadingLine = LogEntry & { estimate: number; diffPct: number | null };

/** Each reading against the estimate summed from its period's start to its day. */
export function readings(log: LogEntry[], rows: UsageRow[], billingDay: number): ReadingLine[] {
	return log
		.filter((e) => e.kind === "Reading" && e.date)
		.sort((a, b) => (a.date! < b.date! ? 1 : -1))
		.map((e) => {
			const p = periodOf(e.date!, billingDay);
			const estimate = sum(inRange(rows, p.start, e.date!), (r) => r.tasks);
			return { ...e, estimate, diffPct: e.ngzTasks ? (estimate - e.ngzTasks) / e.ngzTasks : null };
		});
}

export const notes = (log: LogEntry[]) =>
	log.filter((e) => e.kind === "Note" && e.date).sort((a, b) => (a.date! < b.date! ? 1 : -1));

/** The newest run counted anywhere in the rows, ISO. */
export const dataThrough = (rows: UsageRow[]) =>
	rows.reduce<string | null>((a, r) => (r.lastRun && (!a || r.lastRun > a) ? r.lastRun : a), null);
