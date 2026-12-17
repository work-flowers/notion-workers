import { ESTIMATOR_VERSION, estimateStepCosts, paidCallsFor, type StepCost } from "./stepCosts.js";
import type { DurableRun, WorkflowRun } from "./runs.js";

/**
 * Daily task usage per Zap, built by walking each workflow's run history once.
 *
 * Each run is read exactly once: a cycle takes the runs created after the
 * previous cycle's cutoff and up to its own, which is a few minutes in the past
 * so that runs have settled. Day totals are added up as the walk goes and
 * written as one Daily Usage row per (day, Zap).
 *
 * The run listing is newest-first with no date filter, so the walk runs
 * backwards from the cutoff to the previous one. A day is finished once the
 * walk has passed it, so a long first walk (the history backfill) writes each
 * day as it goes and keeps only the newest day in state.
 */

export type Totals = {
	runs: number;
	skipped: number;
	failed: number;
	tasks: number;
	unmatched: number;
	/** Newest run counted, ISO. */
	last: string;
};

export const zeroTotals = (): Totals => ({
	runs: 0,
	skipped: 0,
	failed: 0,
	tasks: 0,
	unmatched: 0,
	last: "",
});

/** Where one workflow's history has been read up to. */
export type WorkflowMark = {
	/** Runs created at or before this instant have been counted. ISO. */
	high: string;
	/** The calendar day `high` falls on, and that day's totals so far. */
	day: string;
	totals: Totals;
};

/** One workflow's walk in progress, carried across executions. */
export type Walk = {
	workflowId: string;
	cursor?: string;
	/** Exclusive lower bound: runs created at or before it were already counted. */
	floor: string;
	/** Inclusive upper bound for this cycle. */
	cutoff: string;
	/** Days touched and not yet written, newest included. */
	acc: Record<string, Totals>;
};

export type CostCache = {
	estimator: number;
	/** versionId -> [stepName, paidCalls][], most recently used last. */
	versions: Record<string, [string, number][]>;
};

/** How many versions' step costs to keep between cycles. */
export const MAX_CACHED_VERSIONS = 200;

/** A cycle stops at this instant minus this much, so runs have settled. */
export const SETTLE_MS = 15 * 60 * 1000;

/** The calendar day an instant falls on in `timeZone`, as YYYY-MM-DD. */
export function dayIn(iso: string, timeZone: string): string {
	return new Intl.DateTimeFormat("en-CA", {
		timeZone,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).format(new Date(iso));
}

/** Throws on a time zone `Intl` does not know, with the setting's name in it. */
export function checkTimeZone(timeZone: string): string {
	try {
		dayIn("2026-01-01T00:00:00Z", timeZone);
		return timeZone;
	} catch {
		throw new Error(`USAGE_TIME_ZONE ${JSON.stringify(timeZone)} is not an IANA time zone.`);
	}
}

/** `output.skipped` as a short string is how these Zaps report a deliberate skip. */
export function isSkipped(output: unknown): boolean {
	return (
		typeof output === "object" &&
		output !== null &&
		typeof (output as { skipped?: unknown }).skipped === "string"
	);
}

/**
 * Bumped whenever `estimateRun`'s rule changes, so `usageSync` rebuilds the
 * history it already wrote instead of mixing two rules in one dashboard.
 * Separate from `ESTIMATOR_VERSION`, which tracks the step-cost port shared
 * with the Fivetran connector. 2: failed calls cost 0 (2026-12-10). 3: an
 * unmatched completed step costs 1, and estimator 3 reads more step patterns
 * (2026-12-17).
 */
export const RUN_PRICING_VERSION = 3;

/** Operation statuses whose calls Zapier did not bill: the step never succeeded. */
const UNBILLED_STATUSES = new Set(["failed", "exhausted"]);

/**
 * Estimated tasks for one run from its step journal. Zapier bills only calls
 * that succeed, so a step that ended failed or exhausted costs nothing, and any
 * other step costs its paid calls once: the attempts before the one that
 * succeeded failed, so they were free. A bulk or batch call is one task, which
 * is what the step costs already count. Waits and other operation types are
 * free. A step whose name the version's source doesn't account for is counted
 * in `unmatched` and, unless it failed, priced at 1 task: most steps make one
 * paid call, and pricing them at 0 let the estimate drift ~150 tasks below
 * Zapier's count by 2026-12-17. The count keeps the gap visible and fixable.
 *
 * Not visible in the journal: a multi-call step whose attempt failed after an
 * earlier call in it succeeded still paid for that call, so failures in such
 * steps are slightly understated. Same rule as the Fivetran connector's
 * `run_task_estimate` view; change both together.
 */
export function estimateRun(
	detail: DurableRun | undefined,
	costs: StepCost[],
): { tasks: number; unmatched: number } {
	let tasks = 0;
	let unmatched = 0;
	for (const op of detail?.execution?.operations ?? []) {
		if (op.type !== "step" || !op.name) continue;
		const paid = paidCallsFor(costs, op.name);
		if (paid === undefined) unmatched++;
		if (!UNBILLED_STATUSES.has(op.status ?? "")) tasks += paid ?? 1;
	}
	return { tasks, unmatched };
}

export function addRun(
	totals: Totals,
	run: WorkflowRun,
	detail: DurableRun | undefined,
	estimate: { tasks: number; unmatched: number },
): void {
	totals.runs++;
	if (run.status === "failed") totals.failed++;
	if (isSkipped(detail?.output)) totals.skipped++;
	totals.tasks += estimate.tasks;
	totals.unmatched += estimate.unmatched;
	if (run.created_at > totals.last) totals.last = run.created_at;
}

/** Read a version's step costs from the cache, refreshing its recency. */
export function cachedCosts(cache: CostCache, versionId: string): StepCost[] | undefined {
	const hit = cache.versions[versionId];
	if (!hit) return undefined;
	delete cache.versions[versionId];
	cache.versions[versionId] = hit;
	return hit.map(([stepName, estPaidCalls]) => ({ stepName, estPaidCalls, estFreeCalls: 0 }));
}

export function storeCosts(cache: CostCache, versionId: string, costs: StepCost[]): void {
	delete cache.versions[versionId];
	cache.versions[versionId] = costs.map((c) => [c.stepName, c.estPaidCalls]);
	const keys = Object.keys(cache.versions);
	for (const key of keys.slice(0, Math.max(0, keys.length - MAX_CACHED_VERSIONS))) {
		delete cache.versions[key];
	}
}

export function freshCostCache(cache: CostCache | undefined): CostCache {
	return cache && cache.estimator === ESTIMATOR_VERSION
		? cache
		: { estimator: ESTIMATOR_VERSION, versions: {} };
}

/** What `stepWalk` needs from the outside world. */
export type WalkDeps = {
	timeZone: string;
	pageSize: number;
	listRuns: (cursor?: string) => Promise<{ runs: WorkflowRun[]; nextCursor?: string }>;
	getDurableRun: (durableRunId: string) => Promise<DurableRun | undefined>;
	costsFor: (versionId: string | null | undefined) => Promise<StepCost[]>;
	/** Checked between pages: true stops the walk where it is, to resume later. */
	outOfBudget: () => boolean;
};

export type WalkResult = {
	/** Days finished during this call, to write now. */
	finished: Record<string, Totals>;
	/** The walk to resume next execution, or undefined when it reached its floor. */
	walk?: Walk;
	/** Set when the walk completed: the workflow's new mark. */
	mark?: WorkflowMark;
};

/** Start a walk for one workflow, from its previous mark (or the history floor). */
export function startWalk(
	workflowId: string,
	mark: WorkflowMark | undefined,
	cutoff: string,
	historyFloor: string,
): Walk {
	return {
		workflowId,
		floor: mark?.high ?? historyFloor,
		cutoff,
		// The previous cycle's newest day is carried in, since runs from earlier
		// in that day are already counted in it.
		acc: mark ? { [mark.day]: { ...mark.totals } } : {},
	};
}

/**
 * Advance a walk page by page until it reaches its floor or the budget runs out.
 *
 * A day is finished, and handed back to be written, once the walk has moved to
 * an earlier day than it, except the cutoff's own day, which becomes the new
 * mark's running total and is written when the walk completes.
 */
export async function stepWalk(walk: Walk, deps: WalkDeps): Promise<WalkResult> {
	const finished: Record<string, Totals> = {};
	const cutoffDay = dayIn(walk.cutoff, deps.timeZone);
	let reachedFloor = false;

	const flushNewerThan = (day: string) => {
		for (const d of Object.keys(walk.acc)) {
			if (d > day && d !== cutoffDay) {
				finished[d] = walk.acc[d];
				delete walk.acc[d];
			}
		}
	};

	do {
		const page = await deps.listRuns(walk.cursor);
		for (const run of page.runs) {
			if (run.created_at > walk.cutoff) continue;
			if (run.created_at <= walk.floor) {
				reachedFloor = true;
				break;
			}
			// Editor test runs: not production traffic. listRunsPage already drops
			// them; this keeps the walk honest if it is ever fed another lister.
			if ((run as { kind?: string }).kind === "draft") continue;
			const detail = run.durable_run_id ? await deps.getDurableRun(run.durable_run_id) : undefined;
			const costs = await deps.costsFor(run.workflow_version_id);
			const day = dayIn(run.created_at, deps.timeZone);
			flushNewerThan(day);
			walk.acc[day] ??= zeroTotals();
			addRun(walk.acc[day], run, detail, estimateRun(detail, costs));
		}
		walk.cursor = page.nextCursor;
		if (!page.nextCursor) reachedFloor = true;
	} while (!reachedFloor && !deps.outOfBudget());

	if (!reachedFloor) return { finished, walk };

	Object.assign(finished, walk.acc);
	return {
		finished,
		mark: {
			high: walk.cutoff,
			day: cutoffDay,
			totals: walk.acc[cutoffDay] ?? zeroTotals(),
		},
	};
}

/** The primary key of a Daily Usage row. Must equal the `Key` property byte for byte. */
export const usageKey = (day: string, workflowId: string) => `${day}/${workflowId}`;

/** Lets a version's step costs be computed once and reused. */
export function costLoader(
	cache: CostCache,
	fetchSource: (versionId: string) => Promise<Record<string, unknown>>,
): (versionId: string | null | undefined) => Promise<StepCost[]> {
	return async (versionId) => {
		if (!versionId) return [];
		const hit = cachedCosts(cache, versionId);
		if (hit) return hit;
		const costs = estimateStepCosts(await fetchSource(versionId));
		storeCosts(cache, versionId, costs);
		return costs;
	};
}
