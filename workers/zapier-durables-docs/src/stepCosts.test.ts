import assert from "node:assert/strict";
import { test } from "node:test";
import { estimateStepCosts, paidCallsFor, type StepCost } from "./stepCosts.js";

// The first five cases, and the two after them, are `test_step_costs.py` from fivetran-connectors, kept
// identical so both estimators are held to the same answers.

const byName = (rows: StepCost[]) =>
	Object.fromEntries(rows.map((r) => [r.stepName, [r.estPaidCalls, r.estFreeCalls]]));

const SRC = `
const TABLE = "TableCLIAPI";
const NOTION = "NotionCLIAPI";
async function findRow(sdk) {
  return sdk.runAction({ appKey: TABLE, actionType: "search", actionKey: "find_record" });
}
async function fetchPage(sdk, id) {
  return sdk.fetch(\`https://api.notion.com/v1/pages/\${id}\`);
}
async function prefixed(ctx, prefix) {
  await ctx.step(\`\${prefix}-lookup\`, async () => findRow(sdk));
}
export default defineDurable("x", async (ctx, input) => {
  const row = await ctx.step("find-row", async () => findRow(sdk));
  const page = await ctx.step("fetch-page", async () => {
    // sdk.fetch( in a comment must not count
    return fetchPage(sdk, row.id);
  });
  await ctx.step("write", async () =>
    sdk.runAction({ appKey: NOTION, actionType: "write", actionKey: "update" }));
  await ctx.step("clock", async () => Date.now());
  await prefixed(ctx, "a");
});
`;

test("estimates", () => {
	assert.deepEqual(byName(estimateStepCosts({ "workflow.ts": SRC })), {
		"*-lookup": [0, 1],
		"find-row": [0, 1],
		"fetch-page": [1, 0],
		write: [1, 0],
		clock: [0, 0],
	});
});

test("computed step id", () => {
	const src =
		'async function h(ctx, p) { await ctx.step(stepId(p, "create-mirror"), async () => sdk.fetch("x")); }';
	assert.deepEqual(estimateStepCosts({ "w.ts": src }), [
		{ stepName: "*create-mirror*", estPaidCalls: 1, estFreeCalls: 0 },
	]);
});

test("typed object params", () => {
	const src = `
async function post(parent: { discussion_id: string }, text: string): Promise<X> {
  return sdk.fetch("https://api.notion.com/v1/comments");
}
export default defineDurable("x", async (ctx) => {
  await ctx.step("post-notion-comment", async () => post({ discussion_id: "d" }, "t"));
});
`;
	assert.deepEqual(estimateStepCosts({ "w.ts": src }), [
		{ stepName: "post-notion-comment", estPaidCalls: 1, estFreeCalls: 0 },
	]);
});

test("regex literals do not derail parsing", () => {
	const src = `
function clean(t: string): string {
  return t.replace(/['"{]+/g, "").replace(/\\(/g, "");
}
async function post(t: string) {
  return sdk.fetch("https://api.notion.com/v1/comments", { body: clean(t) });
}
export default defineDurable("x", async (ctx) => {
  await ctx.step("post", async () => post("t"));
});
`;
	assert.deepEqual(estimateStepCosts({ "w.ts": src }), [
		{ stepName: "post", estPaidCalls: 1, estFreeCalls: 0 },
	]);
});

test("step id passed as a parameter", () => {
	const src = `
async function findRow(ctx: Ctx, stepName: string, key: string) {
  return ctx.step(stepName, async () => sdk.runAction({ appKey: "TableCLIAPI" }));
}
async function fetchIt(ctx: Ctx, stepName: string) {
  return ctx.step(stepName, async () => sdk.fetch("x"));
}
export default defineDurable("x", async (ctx) => {
  await findRow(ctx, "find-meeting-note-row", "k");
  await fetchIt(ctx, \`fetch-\${1}\`);
});
`;
	assert.deepEqual(byName(estimateStepCosts({ "w.ts": src })), {
		"find-meeting-note-row": [0, 1],
		"fetch-*": [1, 0],
	});
});

test("generic helper costs the call site's callback", () => {
	// Steps with a loop index go through a pass-through helper (the publish-time
	// analyzer refuses template-literal ids in the workflow body); the paid call
	// is in the callback passed at each call site.
	const src = `
function indexedStep<T>(ctx: DurableContext, id: string, run: () => Promise<T>): Promise<T> {
  return ctx.step(id, run);
}
async function fetchDetail(id: string) {
  return sdk.runAction({ appKey: "XeroCLIAPI", actionType: "search", actionKey: "x" });
}
export default defineDurable("x", async (ctx) => {
  for (const [i, id] of ids.entries()) {
    await indexedStep(ctx, \`fetch-detail-\${i}\`, async () => fetchDetail(id));
    await indexedStep(ctx, \`find-state-\${i}\`, async () => sdk.listTableRecords({ table: "t" }));
  }
});
`;
	const got = Object.fromEntries(
		estimateStepCosts({ "w.ts": src }).map((r) => [r.stepName, r.estPaidCalls]),
	);
	assert.deepEqual(got, { "fetch-detail-*": 1, "find-state-*": 0 });
});

test("options form step", () => {
	const src = `
export default defineDurable("x", async (ctx) => {
  await ctx.step({
    name: "create-esignatures-draft",
    retries: { maxAttempts: 1 },
    run: async () => {
      if (!ok) throw new Error("no");
      return sdk.fetch("https://esignatures.com/api/contracts");
    },
  });
  await ctx.step({ name: \`\${prefix}fetch-entry-content\`, run: async () => sdk.fetch("u") });
});
`;
	const got = Object.fromEntries(
		estimateStepCosts({ "w.ts": src }).map((r) => [r.stepName, r.estPaidCalls]),
	);
	assert.deepEqual(got, { "create-esignatures-draft": 1, "*fetch-entry-content": 1 });
});

test("matching prefers the exact name, then the most specific pattern", () => {
	const costs: StepCost[] = [
		{ stepName: "*", estPaidCalls: 9, estFreeCalls: 0 },
		{ stepName: "fetch-*", estPaidCalls: 2, estFreeCalls: 0 },
		{ stepName: "fetch-*-page", estPaidCalls: 3, estFreeCalls: 0 },
		{ stepName: "fetch-1", estPaidCalls: 1, estFreeCalls: 0 },
	];
	assert.equal(paidCallsFor(costs, "fetch-1"), 1);
	assert.equal(paidCallsFor(costs, "fetch-2"), 2);
	assert.equal(paidCallsFor(costs, "fetch-2-page"), 3);
	assert.equal(paidCallsFor(costs, "other"), 9);
	assert.equal(paidCallsFor(costs.slice(1), "other"), undefined);
	// Regex metacharacters in a step id are literal.
	assert.equal(paidCallsFor([{ stepName: "a.b", estPaidCalls: 1, estFreeCalls: 0 }], "axb"), undefined);
});
