/**
 * Estimate the Zapier tasks each `ctx.step` in a durable's source makes.
 *
 * Billing (from 2026-12-01): each successful app action (`sdk.runAction`) and
 * each successful `sdk.fetch` costs 1 task; Zapier Tables (`TableCLIAPI`) and
 * plain code are free. Zapier reports no task count per run, so we read the
 * published source and count the paid calls each step can make.
 *
 * This is a static estimate: a call inside a loop or a branch counts once, and
 * a call reached through helpers is followed up to a fixed depth. Good enough to
 * rank workflows; reconcile against Zapier's own totals.
 *
 * Ported line for line from `work-flowers/fivetran-connectors`
 * (`zapier-workflow-runs/step_costs.py`, estimator version 3), so the Notion and
 * BigQuery numbers agree. A change to one belongs in the other too, and both
 * test suites share their cases.
 */

export type StepCost = {
	/** The step id as a pattern: literal ids as-is, computed parts as `*`. */
	stepName: string;
	estPaidCalls: number;
	estFreeCalls: number;
};

/** Bump when the estimate changes, so cached version costs are recomputed. */
export const ESTIMATOR_VERSION = 3;

const FREE_APPS = new Set(["TableCLIAPI"]);
const MAX_HELPER_DEPTH = 4;

const STRING_CONST = /\bconst\s+([A-Za-z_$][\w$]*)\s*=\s*["'`]([^"'`]+)["'`]/g;
// `function name<T>(` too: a generic type parameter list sits between the name and `(`.
const FUNC_DECL = /\b(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*(?:<[^()]*?>\s*)?\(/g;
const ARROW_DECL =
	/\bconst\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:<[^()]*?>\s*)?\([^)]*\)\s*(?::\s*[^=]+)?=>\s*\{/g;
const STEP = /\bctx\.step\(/g;
const STR_LIT_FULL = /^(["'`])((?:(?!\1).)*)\1$/s;
const STR_LIT_ALL = /(["'`])((?:(?!\1).)*)\1/g;
const RUN_ACTION = /\bsdk\.runAction\(/g;
const FETCH = /\bsdk\.fetch\(/g;
const APP_KEY = /\bappKey\s*:\s*(?:["'`]([^"'`]+)["'`]|([A-Za-z_$][\w$]*))/;
const NAME_PROP = /^\{\s*name\s*:\s*((["'`])(?:(?!\2).)*\2)/;
const CALL = /\b([A-Za-z_$][\w$]*)\s*\(/g;

/**
 * A regex literal after an operator or `return`; its quotes and braces would
 * otherwise derail the brace matching below.
 */
const REGEX_LITERAL =
	/((?:^|[(,=:[!&|?{};+]|\breturn)\s*)\/(?![/*])(?:\\.|\[(?:\\.|[^\]\n])*\]|[^/\\\n])+\/[dgimsuy]*/gm;

function stripComments(src: string): string {
	let out = src.replace(/\/\*[\s\S]*?\*\//g, "");
	out = out.replace(/(^|[^:"'`])\/\/[^\n]*/g, "$1");
	return out.replace(REGEX_LITERAL, "$1/re/");
}

/** The text of the `{...}` block whose `{` is at `openIdx` (string-aware). */
function blockFrom(src: string, openIdx: number): string {
	let depth = 0;
	let quote: string | null = null;
	let i = openIdx;
	while (i < src.length) {
		const c = src[i];
		if (quote) {
			if (c === "\\") {
				i += 2;
				continue;
			}
			if (c === quote) quote = null;
		} else if (c === '"' || c === "'" || c === "`") {
			quote = c;
		} else if (c === "{") {
			depth++;
		} else if (c === "}") {
			depth--;
			if (depth === 0) return src.slice(openIdx + 1, i);
		}
		i++;
	}
	return src.slice(openIdx + 1);
}

function callArgs(src: string, parenIdx: number): string {
	let depth = 0;
	for (let i = parenIdx; i < src.length; i++) {
		if (src[i] === "(") depth++;
		else if (src[i] === ")") {
			depth--;
			if (depth === 0) return src.slice(parenIdx + 1, i);
		}
	}
	return src.slice(parenIdx + 1);
}

/** [paid, free] app calls made directly in `body`. */
function directCalls(body: string, consts: Map<string, string>): [number, number] {
	let paid = 0;
	let free = 0;
	for (const m of body.matchAll(RUN_ACTION)) {
		const args = callArgs(body, m.index + m[0].length - 1);
		const app = APP_KEY.exec(args);
		const key = app ? (app[1] ?? consts.get(app[2] ?? "")) : undefined;
		if (key && FREE_APPS.has(key)) free++;
		else paid++;
	}
	paid += [...body.matchAll(FETCH)].length;
	return [paid, free];
}

function functions(src: string): Map<string, string> {
	const funcs = new Map<string, string>();
	for (const m of src.matchAll(FUNC_DECL)) {
		// Skip the parameter list (which may hold `{ ... }` types) to the body.
		const end = m.index + m[0].length;
		const params = callArgs(src, end - 1);
		const brace = src.indexOf("{", end + params.length);
		if (brace !== -1 && !funcs.has(m[1])) funcs.set(m[1], blockFrom(src, brace));
	}
	for (const m of src.matchAll(ARROW_DECL)) {
		if (!funcs.has(m[1])) funcs.set(m[1], blockFrom(src, m.index + m[0].length - 1));
	}
	return funcs;
}

/** Top-level comma-separated arguments (string- and bracket-aware). */
function splitArgs(args: string): string[] {
	const out: string[] = [];
	let depth = 0;
	let quote: string | null = null;
	let start = 0;
	for (let i = 0; i < args.length; i++) {
		const c = args[i];
		if (quote) {
			if (c === quote) quote = null;
		} else if (c === '"' || c === "'" || c === "`") quote = c;
		else if ("([{".includes(c)) depth++;
		else if (")]}".includes(c)) depth--;
		else if (c === "," && depth === 0) {
			out.push(args.slice(start, i).trim());
			start = i + 1;
		}
	}
	const tail = args.slice(start).trim();
	if (tail) out.push(tail);
	return out;
}

function paramNames(params: string): string[] {
	return splitArgs(params).map((a) => /^(?:\.\.\.)?\s*([A-Za-z_$][\w$]*)/.exec(a)?.[1] ?? "");
}

function firstArg(args: string): string {
	let depth = 0;
	let quote: string | null = null;
	for (let i = 0; i < args.length; i++) {
		const c = args[i];
		if (quote) {
			if (c === quote) quote = null;
		} else if (c === '"' || c === "'" || c === "`") quote = c;
		else if ("([{".includes(c)) depth++;
		else if (")]}".includes(c)) depth--;
		else if (c === "," && depth === 0) return args.slice(0, i);
	}
	return args;
}

const interpolations = (s: string) => s.replace(/\$\{[^}]*\}/g, "*");

/**
 * The step id as a pattern: literal ids as-is, computed parts as `*`.
 *
 * `"fetch"` -> fetch; `${p}-fetch` -> *-fetch; stepId(p, "fetch") -> *fetch*
 * (a helper may add a prefix or a per-item suffix, so both sides are open);
 * `{ name: "fetch", run }` -> fetch.
 */
function stepName(args: string): string | null {
	let first = firstArg(args).trim();
	if (first.startsWith("{")) {
		// Options form: ctx.step({ name: "id", run: async () => ... }).
		const named = NAME_PROP.exec(first);
		if (!named) return null;
		first = named[1];
	}
	const lit = STR_LIT_FULL.exec(first);
	if (lit) return interpolations(lit[2]) || null;
	const lits = [...first.matchAll(STR_LIT_ALL)];
	if (lits.length) return `*${interpolations(lits[lits.length - 1][2])}*`;
	return null;
}

/** name -> [parameter text, body] for `function` declarations. */
function functionParams(src: string): Map<string, [string, string]> {
	const out = new Map<string, [string, string]>();
	for (const m of src.matchAll(FUNC_DECL)) {
		const end = m.index + m[0].length;
		const params = callArgs(src, end - 1);
		const brace = src.indexOf("{", end + params.length);
		if (brace !== -1 && !out.has(m[1])) out.set(m[1], [params, blockFrom(src, brace)]);
	}
	return out;
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Every `ctx.step` id the source names, with its estimated paid and free calls. */
export function estimateStepCosts(sourceFiles: Record<string, unknown>): StepCost[] {
	const src = Object.values(sourceFiles)
		.filter((s): s is string => typeof s === "string")
		.map(stripComments)
		.join("\n");
	const consts = new Map<string, string>();
	for (const m of src.matchAll(STRING_CONST)) consts.set(m[1], m[2]);
	const funcs = functions(src);
	const memo = new Map<string, [number, number]>();

	function cost(body: string, depth: number, seen: Set<string>): [number, number] {
		let [paid, free] = directCalls(body, consts);
		if (depth >= MAX_HELPER_DEPTH) return [paid, free];
		const names = new Set([...body.matchAll(CALL)].map((m) => m[1]));
		for (const name of names) {
			const fbody = funcs.get(name);
			if (fbody === undefined || seen.has(name)) continue;
			if (!memo.has(name)) memo.set(name, cost(fbody, depth + 1, new Set([...seen, name])));
			const [p, f] = memo.get(name)!;
			paid += p;
			free += f;
		}
		return [paid, free];
	}

	const out = new Map<string, StepCost>();
	function record(name: string, body: string) {
		const [p, f] = cost(body, 0, new Set());
		const prev = out.get(name);
		if (!prev || p > prev.estPaidCalls) {
			out.set(name, { stepName: name, estPaidCalls: p, estFreeCalls: f });
		}
	}

	for (const m of src.matchAll(STEP)) {
		const body = callArgs(src, m.index + m[0].length - 1);
		const name = stepName(body);
		if (name !== null) record(name, body);
	}

	// A helper that takes the step id as a parameter, e.g.
	//   async function findRow(ctx, stepName, key) { return ctx.step(stepName, ...) }
	//   findRow(ctx, "find-meeting-note-row", id)
	// names its step at each call site.
	for (const [fname, [params, fbody]] of functionParams(src)) {
		const pnames = paramNames(params);
		for (const m of fbody.matchAll(STEP)) {
			const body = callArgs(fbody, m.index + m[0].length - 1);
			const first = firstArg(body).trim();
			const idx = pnames.indexOf(first);
			if (idx === -1) continue;
			for (const call of src.matchAll(new RegExp(`\\b${escapeRegExp(fname)}\\s*\\(`, "g"))) {
				if (src.slice(Math.max(0, call.index - 9), call.index).trimEnd().endsWith("function")) {
					continue;
				}
				const args = splitArgs(callArgs(src, call.index + call[0].length - 1));
				if (idx < args.length) {
					const name = stepName(args[idx]);
					if (name !== null) {
						// The work is often the callback passed in at the call site
						// (indexedStep(ctx, `x-${i}`, async () => ...)), so cost the
						// call's other arguments with the helper's step.
						const rest = args.filter((_, i) => i !== idx).join("\n");
						record(name, `${body}\n${rest}`);
					}
				}
			}
		}
	}
	return [...out.values()];
}

/**
 * The estimated paid calls for one executed step, by name.
 *
 * Exact step name first, then the most specific pattern: fewest `*`, then the
 * longest. Mirrors `run_task_estimate.sql`. Undefined means unmatched, which is
 * counted separately so a gap in the estimate stays visible.
 */
export function paidCallsFor(costs: StepCost[], name: string): number | undefined {
	let best: { cost: StepCost; rank: [number, number, number] } | undefined;
	for (const c of costs) {
		let rank: [number, number, number];
		if (c.stepName === name) rank = [0, 0, 0];
		else if (c.stepName.includes("*") && patternMatches(c.stepName, name)) {
			rank = [1, c.stepName.split("*").length - 1, -c.stepName.length];
		} else continue;
		if (!best || compareRank(rank, best.rank) < 0) best = { cost: c, rank };
	}
	return best?.cost.estPaidCalls;
}

function compareRank(a: [number, number, number], b: [number, number, number]): number {
	for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i];
	return 0;
}

function patternMatches(pattern: string, name: string): boolean {
	const re = new RegExp(`^${pattern.split("*").map(escapeRegExp).join(".*")}$`, "s");
	return re.test(name);
}
