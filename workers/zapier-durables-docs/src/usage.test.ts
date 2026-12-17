import assert from "node:assert/strict";
import { test } from "node:test";
import type { StepCost } from "./stepCosts.js";
import {
	costLoader,
	dayIn,
	estimateRun,
	freshCostCache,
	MAX_CACHED_VERSIONS,
	startWalk,
	stepWalk,
	type Totals,
	type Walk,
	type WalkDeps,
	type WorkflowMark,
} from "./usage.js";
import type { DurableRun, WorkflowRun } from "./runs.js";

const COSTS: StepCost[] = [
	{ stepName: "find-row", estPaidCalls: 0, estFreeCalls: 1 },
	{ stepName: "update-page", estPaidCalls: 2, estFreeCalls: 0 },
];

function run(id: string, created: string, extra: Partial<WorkflowRun> & { kind?: string } = {}): WorkflowRun {
	return { id, created_at: created, updated_at: created, status: "finished", durable_run_id: `d-${id}`, workflow_version_id: "v1", ...extra };
}

/** A fake API over a fixed history, newest first, `pageSize` per page. */
function deps(
	history: WorkflowRun[],
	details: Record<string, DurableRun>,
	opts: { pageSize?: number; budgetPages?: number; timeZone?: string } = {},
): WalkDeps & { listed: number } {
	const pageSize = opts.pageSize ?? 2;
	let pages = 0;
	const sorted = [...history].sort((a, b) => b.created_at.localeCompare(a.created_at));
	const d = {
		timeZone: opts.timeZone ?? "Asia/Singapore",
		pageSize,
		listed: 0,
		async listRuns(cursor?: string) {
			pages++;
			d.listed++;
			const start = cursor ? Number(cursor) : 0;
			const runs = sorted.slice(start, start + pageSize);
			const next = start + pageSize < sorted.length ? String(start + pageSize) : undefined;
			return { runs, nextCursor: next };
		},
		async getDurableRun(id: string) {
			return details[id];
		},
		async costsFor() {
			return COSTS;
		},
		outOfBudget: () => opts.budgetPages !== undefined && pages >= opts.budgetPages,
	};
	return d;
}

const ops = (...names: string[]): DurableRun => ({
	execution: { operations: names.map((name) => ({ name, type: "step", status: "completed", retry_count: 0 })) },
});

test("days are Singapore calendar days", () => {
	assert.equal(dayIn("2026-12-08T15:59:59Z", "Asia/Singapore"), "2026-12-08");
	assert.equal(dayIn("2026-12-08T16:00:00Z", "Asia/Singapore"), "2026-12-09");
	assert.equal(dayIn("2026-12-08T16:00:00Z", "UTC"), "2026-12-08");
});

test("estimateRun counts each succeeded step once, ignores waits and prices unknown steps at 1", () => {
	const detail: DurableRun = {
		execution: {
			operations: [
				{ name: "find-row", type: "step", status: "completed", retry_count: 0 },
				// Succeeded on its second attempt: the failed first attempt was free.
				{ name: "update-page", type: "step", status: "completed", retry_count: 1 },
				{ name: "pause", type: "wait" },
				// Not in the source: priced at 1 task and counted as unmatched.
				{ name: "mystery", type: "step" },
			],
		},
	};
	assert.deepEqual(estimateRun(detail, COSTS), { tasks: 3, unmatched: 1 });
	assert.deepEqual(estimateRun(undefined, COSTS), { tasks: 0, unmatched: 0 });
});

test("estimateRun prices failed and exhausted steps at 0", () => {
	const detail: DurableRun = {
		execution: {
			operations: [
				{ name: "update-page", type: "step", status: "completed", retry_count: 0 },
				{ name: "update-page", type: "step", status: "exhausted", retry_count: 5 },
				{ name: "update-page", type: "step", status: "failed", retry_count: 0 },
				// Still unmatched when it failed: the gap shows either way.
				{ name: "mystery", type: "step", status: "failed" },
			],
		},
	};
	assert.deepEqual(estimateRun(detail, COSTS), { tasks: 2, unmatched: 1 });
});

test("a first walk covers history back to the floor and splits days", async () => {
	const history = [
		run("a", "2026-12-07T01:00:00Z"), // Dec 7 SGT
		run("b", "2026-12-07T17:00:00Z"), // Dec 8 SGT
		run("c", "2026-12-08T02:00:00Z", { status: "failed" }), // Dec 8
		run("d", "2026-12-08T03:00:00Z", { kind: "draft" }), // ignored
		run("e", "2026-12-08T05:00:00Z"), // after the cutoff
		run("old", "2026-12-01T00:00:00Z"), // below the floor
	];
	const details = {
		"d-a": { ...ops("find-row", "update-page"), output: { skipped: "nope" } },
		"d-b": ops("update-page"),
		"d-c": ops("update-page", "update-page"),
	};
	const walk = startWalk("wf", undefined, "2026-12-08T04:00:00Z", "2026-12-05T00:00:00Z");
	const result = await stepWalk(walk, deps(history, details));
	assert.equal(result.walk, undefined);
	assert.deepEqual(result.finished["2026-12-07"], {
		runs: 1, skipped: 1, failed: 0, tasks: 2, unmatched: 0, last: "2026-12-07T01:00:00Z",
	});
	assert.deepEqual(result.finished["2026-12-08"], {
		runs: 2, skipped: 0, failed: 1, tasks: 6, unmatched: 0, last: "2026-12-08T02:00:00Z",
	});
	assert.deepEqual(result.mark, {
		high: "2026-12-08T04:00:00Z",
		day: "2026-12-08",
		totals: result.finished["2026-12-08"],
	});
});

test("the next cycle adds only newer runs to the carried day", async () => {
	const mark: WorkflowMark = {
		high: "2026-12-08T04:00:00Z",
		day: "2026-12-08",
		totals: { runs: 2, skipped: 0, failed: 1, tasks: 6, unmatched: 0, last: "2026-12-08T02:00:00Z" },
	};
	const history = [
		run("c", "2026-12-08T02:00:00Z"),
		run("e", "2026-12-08T05:00:00Z"),
		run("f", "2026-12-08T17:00:00Z"), // Dec 9 SGT
	];
	const details = { "d-e": ops("update-page"), "d-f": ops("find-row") };
	const result = await stepWalk(startWalk("wf", mark, "2026-12-08T18:00:00Z", "x"), deps(history, details));
	assert.equal(result.finished["2026-12-08"].runs, 3);
	assert.equal(result.finished["2026-12-08"].tasks, 8);
	assert.equal(result.finished["2026-12-09"].runs, 1);
	assert.equal(result.mark?.day, "2026-12-09");
	assert.equal(result.mark?.totals.runs, 1);
});

test("a walk paused by the budget resumes and writes finished days early", async () => {
	const history: WorkflowRun[] = [];
	for (let day = 1; day <= 4; day++) {
		for (let h = 1; h <= 3; h++) {
			history.push(run(`r${day}-${h}`, `2026-12-0${day}T0${h}:00:00Z`));
		}
	}
	const details = Object.fromEntries(history.map((r) => [`d-${r.id}`, ops("update-page")]));
	const walk = startWalk("wf", undefined, "2026-12-05T00:00:00Z", "2026-11-30T00:00:00Z");

	const first = await stepWalk(walk, deps(history, details, { pageSize: 2, budgetPages: 2 }));
	assert.ok(first.walk, "paused");
	assert.deepEqual(Object.keys(first.finished), ["2026-12-04"]);

	const all: Record<string, Totals> = { ...first.finished };
	let current: Walk | undefined = first.walk;
	let resumes = 0;
	while (current) {
		const next = await stepWalk(current, deps(history, details, { pageSize: 2, budgetPages: 2 }));
		Object.assign(all, next.finished);
		current = next.walk;
		resumes++;
	}
	assert.ok(resumes >= 2);
	assert.deepEqual(
		Object.fromEntries(Object.entries(all).map(([d, t]) => [d, [t.runs, t.tasks]])),
		{ "2026-12-01": [3, 6], "2026-12-02": [3, 6], "2026-12-03": [3, 6], "2026-12-04": [3, 6] },
	);
});

test("the cost cache keeps the most recently used versions", async () => {
	const cache = freshCostCache(undefined);
	let fetched = 0;
	const load = costLoader(cache, async () => {
		fetched++;
		return { "workflow.ts": 'await ctx.step("x", async () => sdk.fetch("u"))' };
	});
	assert.deepEqual(await load("v1"), [{ stepName: "x", estPaidCalls: 1, estFreeCalls: 0 }]);
	await load("v1");
	assert.equal(fetched, 1);
	for (let i = 0; i < MAX_CACHED_VERSIONS + 5; i++) await load(`n${i}`);
	assert.equal(Object.keys(cache.versions).length, MAX_CACHED_VERSIONS);
	assert.equal(cache.versions.v1, undefined);
	assert.deepEqual(await load(null), []);
	assert.equal(freshCostCache({ estimator: -1, versions: { a: [] } }).versions.a, undefined);
});
