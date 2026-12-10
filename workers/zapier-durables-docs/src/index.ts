import { Worker } from "@notionhq/workers";
import * as Builder from "@notionhq/workers/builder";
import * as Schema from "@notionhq/workers/schema";
import { createBudget } from "./budget.js";
import {
	dirHtmlUrl,
	isDirCached,
	listRepoDirs,
	readRepoDir,
	type RepoDirState,
} from "./github.js";
import { toNotionMarkdown } from "@work-flowers/notion-worker-shared";
import { assertDeclared, SEEDED_APPS, SEEDED_CONNECTION_ALIASES } from "./options.js";
import { createUserResolver } from "./people.js";
import {
	fetchRunDetail,
	formatRunOutput,
	listRunsPage,
	normaliseStatus,
	RUN_STATUS_OPTIONS,
	runDurationSeconds,
	fetchDurableRun,
	type RunDetail,
	runErrorText,
	type WorkflowRun,
} from "./runs.js";
import {
	connectionAliases,
	countActionCallSites,
	countSteps,
	createAppResolver,
	editorUrl,
	formatDependencies,
	getVersionSourceFiles,
	getWorkflowVersion,
	listWorkflowRefs,
	listWorkflows,
	triggerAppName,
	type WorkflowRef,
} from "./workflows.js";
import {
	checkTimeZone,
	costLoader,
	freshCostCache,
	RUN_PRICING_VERSION,
	SETTLE_MS,
	startWalk,
	stepWalk,
	type CostCache,
	type Totals,
	type Walk,
	type WorkflowMark,
	usageKey,
} from "./usage.js";
import {
	contentHash,
	deletedKeys,
	isFullEmitDue,
	rowFingerprint,
} from "./zaps.js";

const worker = new Worker();
export default worker;


// -- Managed database -------------------------------------------------------
// One row per *deployed* durable. The row set is exactly what `listWorkflows`
// returns, so non-deployed repo directories and classic Code-step Zaps never
// appear; GitHub is enrichment only.
//
// "Creator ID" sits alongside "Creator" on purpose: while the People mapping is
// still being backfilled most durables resolve to no Notion user, and keeping
// the raw Zapier id visible makes that obvious rather than silently blank.
const zaps = worker.database("zaps", {
	type: "managed",
	initialTitle: "Zapier Zaps",
	primaryKeyProperty: "Workflow ID",
	schema: {
		properties: {
			Name: Schema.title(),
			"Workflow ID": Schema.richText(),
			Status: Schema.select([
				{ name: "Enabled", color: "green" },
				{ name: "Disabled", color: "red" },
			]),
			Description: Schema.richText(),
			"Trigger App": Schema.richText(),
			"Trigger Event": Schema.richText(),
			"Editor URL": Schema.url(),
			"GitHub URL": Schema.url(),
			"Version ID": Schema.richText(),
			"Durable Version": Schema.richText(),
			// Multi-select rather than comma-separated text, so the database can
			// be filtered and grouped by them. The declared options are the whole
			// allowed set — the platform silently drops anything else — so a new
			// app or alias needs a change in src/options.ts and a deploy.
			Connections: Schema.multiSelect(SEEDED_CONNECTION_ALIASES),
			Apps: Schema.multiSelect(SEEDED_APPS),
			Dependencies: Schema.richText(),
			// Static complexity, counted off source_files (no extra API call).
			// Call sites, not executions — and they nest, so do not sum them.
			Steps: Schema.number(),
			"Action Call Sites": Schema.number(),
			Creator: Schema.people(),
			"Creator ID": Schema.richText(),
			Created: Schema.date(),
			Updated: Schema.date(),
		},
	},
});

// -- Run history ------------------------------------------------------------
// One row per workflow run, related back to its Zap. Two syncs write here:
// `runsBackfill` (manual, walks all history) and `runsDelta` (daily, re-scans
// the recent window). Both are incremental — see the note on runsBackfill for
// why this deliberately departs from the usual replace-mode backfill.
const runs = worker.database("runs", {
	type: "managed",
	initialTitle: "Zapier Zap Runs",
	primaryKeyProperty: "Run ID",
	schema: {
		properties: {
			Name: Schema.title(),
			"Run ID": Schema.richText(),
			// Matches on the Zaps primary key, which is "Workflow ID" — so the
			// relation sets itself with no lookup.
			Zap: Schema.relation("zaps", { twoWay: true, relatedPropertyName: "Runs" }),
			Status: Schema.select(RUN_STATUS_OPTIONS),
			"Workflow ID": Schema.richText(),
			"Version ID": Schema.richText(),
			"Trigger ID": Schema.richText(),
			"Durable Run ID": Schema.richText(),
			Error: Schema.richText(),
			Output: Schema.richText(),
			// Runtime intensity, from the operations journal. Unlike the Zaps
			// database's static call-site counts, these are what actually ran.
			Operations: Schema.number(),
			Retries: Schema.number(),
			Attempts: Schema.number(),
			"Duration (s)": Schema.number(),
			Started: Schema.date(),
			Updated: Schema.date(),
		},
	},
});

// -- Pacers -----------------------------------------------------------------
// GitHub allows 5000 req/hour authenticated. A `zapsSync` cycle is now one
// listing plus two reads per *edited* directory rather than per directory, so a
// quiet cycle is a single call; the ceiling only matters on a cold cycle (first
// after a state reset, or the replace -> incremental switch), when every
// directory is read. Zapier publishes no hard number
// for the workflows API — a cycle is one listing plus one getWorkflow per
// republished durable.
//
// The zapierApi budget is shared across three syncs, which is why the run syncs
// meter themselves against it per execution (see src/budget.ts).
//
// **These were 30/min each and that broke zapsSync.** A pacer's ceiling is also a
// floor on elapsed time, and at 48 repo directories a cold cycle needs ~97 GitHub
// and ~66 Zapier calls: at 30/min that is ~194s + ~132s of pure waiting, past the
// ~300s execution timeout. zapsSync then failed 325 consecutive times over 57
// hours (2026-08-10 to -12), each attempt running to the ceiling and committing
// nothing, because a timed-out handler never returns its `nextState`. Growth
// caused it — the last code change was two days earlier — so the lesson is that a
// conservative pacer is not a free choice, and a per-durable cost multiplied by a
// growing durable count eventually crosses the timeout.
//
// githubApi is now 80/min. Since Dec 2026 only the listing (two calls per
// execution) hits the API; directory reads go to raw.githubusercontent.com,
// which has no API quota, so the pacer mostly bounds raw reads (see github.ts). zapierApi publishes
// no limit, so 60/min is a doubling rather than a tuned figure — if Zapier starts
// returning 429s, this is the first place to look.
const githubApi = worker.pacer("githubApi", { allowedRequests: 80, intervalMs: 60_000 });
const zapierApi = worker.pacer("zapierApi", { allowedRequests: 60, intervalMs: 60_000 });
const notionApi = worker.pacer("notionApi", { allowedRequests: 30, intervalMs: 60_000 });

/**
 * Everything `zapsSync` derives from one `getWorkflow` call, remembered between
 * cycles and keyed by the workflow id.
 *
 * Valid exactly while `current_version_id` still matches `versionId` — a
 * republish moves that id, which is what invalidates the entry. The summary
 * carries the id for free, so validating the cache costs nothing.
 */
type VersionState = {
	versionId: string;
	durableVersion: string;
	connections: string[];
	apps: string[];
	dependencies: string;
	steps: number;
	actionCallSites: number;
};

/**
 * Progress through one in-flight `zapsSync` cycle. Absent means "start fresh".
 *
 * The walk is over **repo directories first**, not workflows, which is what lets
 * the cycle be spread over executions at all: a directory's README is only in
 * memory in the execution that read it, so the rows it belongs to have to be
 * emitted there and then. Caching 48 READMEs in state to decouple the two would
 * be far heavier than caching this.
 *
 * Workflows that no directory claims are emitted afterwards, from `restIndex` —
 * they need no GitHub read, so they can go last.
 */
type ZapsCycle = {
	/** Directory names to walk, fixed at cycle start. */
	dirOrder: string[];
	/** Progress through `dirOrder`. */
	dirIndex: number;
	/** Workflow ids already *visited* this cycle, whether or not their row was
	 *  emitted. Guards the leftover pass, and a duplicate `workflow_id` across two
	 *  zap.json files, from processing a workflow twice — the leftover pass would
	 *  otherwise rebuild a skipped row without its directory and blank its
	 *  GitHub URL. */
	emitted: string[];
	/** Re-emit every row's properties this cycle. Pinned at cycle start so the
	 *  executions of one cycle agree. Absent on a cycle started before it existed. */
	fullEmit?: boolean;
	/** Progress through the leftover workflows, once `dirOrder` is exhausted. */
	restIndex?: number;
	/** Workflow ids in a fixed order for the leftover pass. Pinned at cycle start
	 *  so a durable deployed mid-cycle cannot shift the index and cause a row to
	 *  be skipped — which, in replace mode, would sweep it. */
	order: string[];
};

type SyncState = {
	// Content hashes keyed by workflow id, covering the page body only — see the
	// note at the point of use for why properties are deliberately excluded.
	hashes?: Record<string, string>;
	/** Per-workflow version data, skipping `getWorkflow` until a republish. */
	versions?: Record<string, VersionState>;
	/** Per-directory repo state, skipping the GitHub reads until an edit. */
	dirs?: Record<string, RepoDirState>;
	/** Fingerprint of each row's properties as last emitted, keyed by workflow id.
	 *  Doubles as the set of keys this sync owns, which is what deletes are
	 *  computed against now that the platform no longer sweeps. */
	rows?: Record<string, string>;
	/** When a cycle last re-emitted every row. See `FULL_EMIT_INTERVAL_MS`. */
	fullEmitAt?: string;
	cycle?: ZapsCycle;
};

/** Anything outside a row that changes what Notion stores for it — see
 *  `rowFingerprint`. Declaring a new option therefore re-emits every row. */
const ROW_SEED = { apps: SEEDED_APPS, connections: SEEDED_CONNECTION_ALIASES };

// -- Sync -------------------------------------------------------------------
// **Incremental, with our own deletes — not replace.** Changed 2026-10-03.
//
// It was replace mode, memoised with three caches (`versions` keyed on
// `current_version_id`, `dirs` keyed on each repo directory's tree sha, `hashes`
// on the README body). None of them ever worked across cycles: **the platform
// discards a replace sync's state when the cycle completes** — `sync state get
// zapsSync` reads `null` between cycles. So every daily cycle was cold: ~84
// directory reads, ~93 `getWorkflow`s, 8–10 pacer-bound executions (~395s), and
// every README body re-sent, wiping hand-added blocks daily — exactly what the
// body hash was meant to prevent.
//
// Incremental mode keeps state, so the caches now hold and a quiet cycle is one
// `listWorkflows`, one repo listing and one People query, in one execution. It
// also means a row only has to be emitted when its properties fingerprint moved
// (`rows`), with a periodic full re-emit as a self-heal.
//
// The cost is that nothing sweeps any more. A workflow that disappears from
// `listWorkflows` is deleted explicitly on the execution that completes a cycle
// (`deletedKeys`), behind the same empty-list guard that used to protect the
// sweep.
//
// **The pagination is not optional.** A cold cycle (first after a state reset)
// still reads everything, and doing that in one execution crossed the ~300s
// timeout in August 2026 and failed 325 times in a row. A timed-out handler never
// returns, so `nextState` is never committed and the caches would never fill.
// Progress has to be committable in bounded slices.
//
// Daily since 2026-12-05 (every 6 hours 2026-10-03 to 2026-12-05). Each
// listWorkflows/getWorkflow/GitHub call goes through Zapier and costs a Zapier
// task now that SDK calls are billed, so a quiet cycle every 6h was ~4 tasks a
// day for nothing. A quiet cycle is still 1 execution of ~10s.
worker.sync("zapsSync", {
	database: zaps,
	mode: "incremental",
	schedule: "1d",
	execute: async (state: SyncState | undefined) => {
		const budget = createBudget();
		const github = budget.meter(githubApi);
		const zapier = budget.meter(zapierApi);

		// Accumulated *over* the previous cycle's values, not from empty. A cycle
		// now commits state several times, and a fresh map would drop the hashes and
		// version data of every workflow this execution has not reached — re-sending
		// their page bodies next time and destroying hand-added blocks. Stale entries
		// are pruned when the cycle completes instead.
		const nextHashes: Record<string, string> = { ...(state?.hashes ?? {}) };
		const nextVersions: Record<string, VersionState> = { ...(state?.versions ?? {}) };
		const nextDirs: Record<string, RepoDirState> = { ...(state?.dirs ?? {}) };
		const nextRows: Record<string, string> = { ...(state?.rows ?? {}) };
		const previousHashes = state?.hashes ?? {};
		const previousVersions = state?.versions ?? {};
		const previousRows = state?.rows ?? {};

		const resolveCreatorEmail = createUserResolver(notionApi);
		// Both lookups behind it are cached for this execution: one listConnections,
		// and one getApp per distinct app key.
		const resolveApps = createAppResolver(zapier);

		// A throw fails the run without committing nextState, so the next run
		// retries from the last good state rather than half-writing.
		const workflows = await listWorkflows(zapier);

		// The completing execution deletes every known row missing from this list.
		// An empty list is far more likely to be an upstream blip than a genuine
		// "all Zaps deleted", and acting on it would wipe the database.
		if (workflows.length === 0) {
			throw new Error("listWorkflows returned no durables — refusing to sweep every row");
		}
		const byId = new Map(workflows.map((workflow) => [workflow.id, workflow]));

		const { ref, entries } = await listRepoDirs(github);
		const entryByName = new Map(entries.map((entry) => [entry.name, entry]));

		const cycle: ZapsCycle = state?.cycle ?? {
			dirOrder: entries.map((entry) => entry.name),
			dirIndex: 0,
			emitted: [],
			order: workflows.map((workflow) => workflow.id),
			fullEmit: isFullEmitDue(state?.fullEmitAt, Date.now()),
		};
		const fullEmit = cycle.fullEmit ?? true;
		const emitted = new Set(cycle.emitted);
		const changes = [];

		/**
		 * Build one row and record it as visited. Returns `undefined` when neither
		 * its properties nor its body moved since they were last emitted — the
		 * common case, and the whole saving on a quiet cycle.
		 *
		 * Returns the change rather than pushing it, so the pushes stay in the same
		 * scope as `changes` — TypeScript only infers an evolving array type from
		 * pushes it can see there, not from ones inside this closure.
		 *
		 * `repoDir` is the directory that claims this workflow, if any: `readme`
		 * absent with `unchanged: true` means the directory was skipped on its sha
		 * and the body must be left exactly as it is.
		 */
		const buildRow = async (
			workflow: (typeof workflows)[number],
			repoDir?: { directory: string; readme?: string; unchanged?: boolean },
		) => {
			const trigger = workflow.triggers?.[0];
			const creatorId = workflow.created_by_user_id ?? "";
			const creatorEmail = await resolveCreatorEmail(creatorId);
			const body = repoDir?.readme ? toNotionMarkdown(repoDir.readme) : undefined;

			// -- Version data, from cache when the version has not moved ---------
			const versionId = workflow.current_version_id ?? "";
			const cachedVersion = previousVersions[workflow.id];
			let derived: VersionState;
			if (versionId && cachedVersion?.versionId === versionId) {
				derived = cachedVersion;
				nextVersions[workflow.id] = derived;
			} else {
				const version = await getWorkflowVersion(workflow.id, zapier);
				derived = {
					versionId,
					durableVersion: version?.zapier_durable_version ?? "",
					connections: connectionAliases(version),
					apps: await resolveApps(trigger?.selected_api, version),
					dependencies: formatDependencies(version),
					steps: countSteps(version),
					actionCallSites: countActionCallSites(version),
				};
				// Only cache a *successful* read. `getWorkflowVersion` degrades to
				// `undefined` on failure rather than throwing, so caching that would
				// freeze this row's version columns empty until the next republish
				// happened to move `current_version_id`.
				if (versionId && version) nextVersions[workflow.id] = derived;
			}

			const fields = {
				name: workflow.name,
				status: workflow.enabled ? "Enabled" : "Disabled",
				description: workflow.description ?? "",
				triggerApp: triggerAppName(trigger?.selected_api),
				triggerEvent: trigger?.action ?? "",
				githubUrl: repoDir ? dirHtmlUrl(repoDir.directory) : "",
				versionId,
				durableVersion: derived.durableVersion,
				// Warns rather than filters: an undeclared value is dropped by the
				// platform either way, and the log is what makes it visible. Applied
				// to the cached values too, so a deploy that changes src/options.ts
				// still surfaces every row it would drop, not just republished ones.
				connections: assertDeclared("Connections", derived.connections, workflow.name),
				apps: assertDeclared("Apps", derived.apps, workflow.name),
				dependencies: derived.dependencies,
				steps: derived.steps,
				actionCallSites: derived.actionCallSites,
				creatorId,
				creatorEmail: creatorEmail ?? "",
				created: workflow.created_at ?? "",
				updated: workflow.updated_at ?? "",
				body: body ?? "",
			};

			// Hash the **body alone**, not the whole row.
			//
			// `pageContentMarkdown` replaces the entire page body, and verified
			// 2026-07-26 that includes anything a person added by hand: an
			// appended block is wiped, and a child page is moved to trash.
			//
			// So the body must be re-sent as rarely as possible. Hashing every
			// field meant any property change re-sent it — and `Updated` moves
			// whenever the Zap is edited, `Version ID` / `Durable Version` /
			// `Dependencies` on every republish — so hand-added blocks rarely
			// survived a day. Keyed on the body, they survive until the README
			// itself changes.
			//
			// Properties are emitted separately, only when their own fingerprint
			// moves (see `rows` below).
			//
			// When the repo directory was skipped on its sha the README was never
			// fetched, so there is nothing to hash: carry the previous hash forward
			// untouched. Hashing the absent body instead would record a hash of
			// `undefined` and make the next *changed* cycle look like a body change.
			let bodyUnchanged: boolean;
			if (repoDir?.unchanged) {
				const carried = previousHashes[workflow.id];
				if (carried === undefined) {
					// Skipped on the strength of the sha, but the hash it pairs with is
					// gone — fresh state, or a workflow newly pointed at this directory.
					// Drop the cache entry so the next cycle reads the README and
					// re-establishes the hash, rather than skipping it forever.
					delete nextDirs[repoDir.directory];
				} else {
					nextHashes[workflow.id] = carried;
				}
				bodyUnchanged = true;
			} else {
				const hash = contentHash(fields.body);
				nextHashes[workflow.id] = hash;
				bodyUnchanged = previousHashes[workflow.id] === hash;
			}

			emitted.add(workflow.id);
			const properties = {
				Name: Builder.title(fields.name),
				"Workflow ID": Builder.richText(workflow.id),
				Status: Builder.select(fields.status),
				Description: Builder.richText(fields.description),
				"Trigger App": Builder.richText(fields.triggerApp),
				"Trigger Event": Builder.richText(fields.triggerEvent),
				// The durables editor is safe to publish. `trigger_url` is
				// never synced — it embeds a secret token.
				"Editor URL": Builder.url(editorUrl(workflow.id)),
				"Version ID": Builder.richText(fields.versionId),
				"Durable Version": Builder.richText(fields.durableVersion),
				Connections: Builder.multiSelect(...fields.connections),
				Apps: Builder.multiSelect(...fields.apps),
				Dependencies: Builder.richText(fields.dependencies),
				Steps: Builder.number(fields.steps),
				"Action Call Sites": Builder.number(fields.actionCallSites),
				// `people` takes emails, not user ids. An unresolved creator
				// leaves this empty and "Creator ID" carries the raw id.
				Creator: Builder.people(...(creatorEmail ? [creatorEmail] : [])),
				"Creator ID": Builder.richText(fields.creatorId),
				// These builders reject null, so an absent value omits the
				// property rather than writing a blank one.
				...(fields.githubUrl ? { "GitHub URL": Builder.url(fields.githubUrl) } : {}),
				...(fields.created ? { Created: Builder.dateTime(fields.created) } : {}),
				...(fields.updated ? { Updated: Builder.dateTime(fields.updated) } : {}),
			};
			const sendBody = Boolean(body) && !bodyUnchanged;
			const fingerprint = rowFingerprint(properties, ROW_SEED);
			if (!fullEmit && !sendBody && previousRows[workflow.id] === fingerprint) {
				nextRows[workflow.id] = fingerprint;
				return undefined;
			}
			nextRows[workflow.id] = fingerprint;
			return {
				type: "upsert" as const,
				key: workflow.id,
				properties,
				...(sendBody && body ? { pageContentMarkdown: body } : {}),
			};
		};

		// -- Phase 1: walk repo directories ----------------------------------
		// Each directory's rows are emitted in the same execution that reads it,
		// because that is the only execution holding its README.
		let dirIndex = cycle.dirIndex;
		while (dirIndex < cycle.dirOrder.length) {
			const name = cycle.dirOrder[dirIndex];
			const entry = entryByName.get(name);
			dirIndex++;

			// Vanished mid-cycle. Drop it from the cache and move on; any workflow it
			// claimed falls through to phase 2 and keeps its row.
			if (!entry) {
				delete nextDirs[name];
				continue;
			}

			let workflowIds: string[];
			let readme: string | undefined;
			let unchanged = false;

			const cached = nextDirs[name];
			if (cached && isDirCached(entry, nextDirs)) {
				workflowIds = cached.workflowIds;
				unchanged = true;
			} else {
				const read = await readRepoDir(ref, name, github);
				// Malformed zap.json — deliberately not cached, so the next cycle
				// retries rather than remembering the parse failure.
				if (!read) {
					delete nextDirs[name];
					continue;
				}
				workflowIds = read.workflowIds;
				readme = read.readme;
				if (entry.sha) nextDirs[name] = { sha: entry.sha, workflowIds };
			}

			for (const workflowId of workflowIds) {
				if (emitted.has(workflowId)) continue;
				const workflow = byId.get(workflowId);
				// A directory can name a workflow that is no longer deployed. It gets
				// no row, which is correct — the row set is exactly what listWorkflows
				// returns.
				if (!workflow) continue;
				const change = await buildRow(workflow, { directory: name, readme, unchanged });
				if (change) changes.push(change);
			}

			if (budget.exhausted()) break;
		}

		if (dirIndex < cycle.dirOrder.length) {
			return {
				changes,
				hasMore: true,
				nextState: {
					hashes: nextHashes,
					versions: nextVersions,
					dirs: nextDirs,
					rows: nextRows,
					fullEmitAt: state?.fullEmitAt,
					cycle: { ...cycle, dirIndex, emitted: [...emitted] },
				},
			};
		}

		// -- Phase 2: workflows no directory claimed -------------------------
		// No GitHub read needed, so these go last. Walked over the order pinned at
		// cycle start, so a durable deployed mid-cycle cannot shift the index.
		let restIndex = cycle.restIndex ?? 0;
		while (restIndex < cycle.order.length) {
			const workflowId = cycle.order[restIndex];
			restIndex++;
			if (emitted.has(workflowId)) continue;
			const workflow = byId.get(workflowId);
			// Deleted mid-cycle: the completing execution's fresh listing no longer
			// has it either, so `deletedKeys` removes its row there.
			if (!workflow) continue;
			const change = await buildRow(workflow);
			if (change) changes.push(change);
			if (budget.exhausted()) break;
		}

		if (restIndex < cycle.order.length) {
			return {
				changes,
				hasMore: true,
				nextState: {
					hashes: nextHashes,
					versions: nextVersions,
					dirs: nextDirs,
					rows: nextRows,
					fullEmitAt: state?.fullEmitAt,
					cycle: { ...cycle, dirIndex, restIndex, emitted: [...emitted] },
				},
			};
		}

		// -- Cycle complete --------------------------------------------------
		// Prune what the accumulate-over-previous approach leaves behind: entries
		// for workflows and directories that no longer exist. Safe only here, at the
		// point where every one of them has been seen.
		//
		// Deletes come from this execution's own fresh listing, so a durable deleted
		// mid-cycle goes too. Dropping `cycle` resets the walk for the next cycle;
		// everything else persists, which is the point of incremental mode.
		const liveDirs = new Set(entries.map((entry) => entry.name));
		for (const key of deletedKeys(previousRows, new Set(byId.keys()))) {
			changes.push({ type: "delete" as const, key });
		}
		return {
			changes,
			hasMore: false,
			nextState: {
				hashes: Object.fromEntries(
					Object.entries(nextHashes).filter(([id]) => byId.has(id)),
				),
				versions: Object.fromEntries(
					Object.entries(nextVersions).filter(([id]) => byId.has(id)),
				),
				dirs: Object.fromEntries(
					Object.entries(nextDirs).filter(([name]) => liveDirs.has(name)),
				),
				rows: Object.fromEntries(Object.entries(nextRows).filter(([id]) => byId.has(id))),
				fullEmitAt: fullEmit ? new Date().toISOString() : state?.fullEmitAt,
			},
		};
	},
});

// -- Run history syncs ------------------------------------------------------

/** Zapier reports a run's status ~20s after creating it, and there is no
 * server-side date filter, so the delta re-scans this far back on every cycle
 * and re-upserts. Generous because the cost is a page we would fetch anyway. */
const RUN_OVERLAP_MS = 60 * 60 * 1000;

/** Newest-first pages let us stop early; this bounds one execution's work. */
const RUN_PAGE_SIZE = 100;
const MAX_PAGES_PER_EXECUTION = 20;

/**
 * The backfill fetches run detail for every row, which is one extra call and
 * ~12 KB per run. One modest page per execution keeps each execution well
 * inside its timeout and lets the sync cycle resume from the cursor; the whole
 * history is still covered, just across more executions.
 */
const BACKFILL_PAGE_SIZE = 25;
const BACKFILL_PAGES_PER_EXECUTION = 1;

/**
 * `Output`, `Operations`, `Retries` and `Attempts` all come from one
 * `getDurableRun` call per run.
 *
 * **Per durable, not per execution** — an execution now takes on as many
 * durables as its budget allows (see src/budget.ts). This bounds how expensive
 * a single durable can get, which is the case that caused the original timeout;
 * the budget bounds how many durables are attempted. Both are needed, and this
 * one must not be relaxed on the strength of the budget existing: the budget is
 * only checked *between* durables.
 *
 * When it binds, the newest rows win and the shortfall is logged rather than
 * passing silently.
 */
const MAX_DETAIL_FETCHES_PER_DURABLE = 60;

/**
 * Rows one execution may accumulate before it stops taking new durables.
 *
 * Needed because the budget cannot see this: a run past
 * `MAX_DETAIL_FETCHES_PER_DURABLE` is still emitted but costs no upstream call,
 * so a very busy window could return tens of thousands of changes having spent
 * almost nothing. One durable's worth was the implicit ceiling when an execution
 * handled exactly one durable; this restores it across the budgeted walk.
 *
 * Not a cap on what is synced — the walk resumes at the next durable, so nothing
 * is dropped, it just lands in the next execution.
 */
const MAX_CHANGES_PER_EXECUTION = 2_000;

/**
 * `runsDelta`'s call budget: `zapierApi`'s full minute rate times the 120s time
 * budget, so the time budget is what ends an execution, not the call count.
 *
 * The default of 40 split a daily cycle of ~500 calls into ~13 executions, and
 * billing is mostly per execution (~0.2 credits each, against ~4.4 per
 * execution-hour). The default exists to stop one execution monopolising a pacer
 * that other syncs share, but nothing contends here: `runsBackfill` is manual and
 * `zapsSync` finishes in ~10s before this sync starts. Calls run ~1–2.5s each,
 * so expect ~7–8 executions a cycle. The time budget is untouched, because
 * that is what keeps an execution inside the ~300s timeout.
 */
const RUNS_DELTA_CALL_BUDGET = 120;

type RunsState = {
	watermarks?: Record<string, string>;
	index?: number;
	cursor?: string;
	/** The durable list for this cycle, fetched once at `index === 0`. */
	workflows?: WorkflowRef[];
};

function runRow(run: WorkflowRun, workflowId: string, zapName: string, detail?: RunDetail) {
	const duration = runDurationSeconds(run);
	const errorText = runErrorText(run.error);
	const outputText = formatRunOutput(detail?.output);
	return {
		type: "upsert" as const,
		key: run.id,
		properties: {
			Name: Builder.title(`${zapName} · ${run.created_at}`),
			"Run ID": Builder.richText(run.id),
			// Relates by the Zaps row's primary key value.
			Zap: [Builder.relation(workflowId)],
			Status: Builder.select(normaliseStatus(run.status)),
			"Workflow ID": Builder.richText(workflowId),
			"Version ID": Builder.richText(run.workflow_version_id ?? ""),
			"Trigger ID": Builder.richText(run.trigger_id ?? ""),
			"Durable Run ID": Builder.richText(run.durable_run_id ?? ""),
			Error: Builder.richText(errorText),
			Output: Builder.richText(outputText),
			// Omitted rather than zeroed when detail is unavailable — a real
			// zero (a run that failed before any step) must stay distinguishable
			// from "not fetched".
			...(detail
				? {
						Operations: Builder.number(detail.operations),
						Retries: Builder.number(detail.retries),
						Attempts: Builder.number(detail.attempts),
					}
				: {}),
			...(duration === undefined ? {} : { "Duration (s)": Builder.number(duration) }),
			...(run.created_at ? { Started: Builder.dateTime(run.created_at) } : {}),
			...(run.updated_at ? { Updated: Builder.dateTime(run.updated_at) } : {}),
		},
	};
}

// Backfill: walks every run of every durable, one page per execution.
//
// Unlike the delta this fetches run detail for *every* row, so a one-off
// backfill also populates Output/Operations/Retries/Attempts on historical
// runs. That is ~2 calls and ~12 KB per run, hence the small page size.
//
// Incremental, *not* replace. The usual backfill pattern uses replace mode so
// mark-and-sweep cleans up drift, but Zapier ages runs out of its own history —
// a replace-mode pass would then delete exactly the records this database
// exists to preserve. Nothing here ever emits a delete.
//
// One page per execution is deliberate here and is *not* replaced by the
// budgeted fan-out the delta uses: every row costs a detail fetch, so a page is
// already a full execution's work. It does take the cycle-scoped workflow list,
// because a backfill chains across hundreds of executions and re-listing the
// durables in each one was pure overhead.
//
//   ntn workers sync state reset runsBackfill && ntn workers sync trigger runsBackfill
worker.sync("runsBackfill", {
	database: runs,
	mode: "incremental",
	schedule: "manual",
	execute: async (state: RunsState | undefined) => {
		const index = state?.index ?? 0;
		const workflows = await listWorkflowRefs(index === 0 ? undefined : state?.workflows, zapierApi);
		const watermarks = { ...(state?.watermarks ?? {}) };

		if (index >= workflows.length) {
			return { changes: [], hasMore: false, nextState: { watermarks } };
		}

		const workflow = workflows[index];
		const changes = [];
		let cursor = state?.cursor;
		let pages = 0;
		let highest = watermarks[workflow.id] ?? "";

		do {
			const page = await listRunsPage(
				workflow.id,
				{ cursor, pageSize: BACKFILL_PAGE_SIZE },
				zapierApi,
			);
			for (const run of page.runs) {
				const detail = await fetchRunDetail(run.durable_run_id, zapierApi);
				changes.push(runRow(run, workflow.id, workflow.name, detail));
				if (run.updated_at > highest) highest = run.updated_at;
			}
			cursor = page.nextCursor;
			pages++;
		} while (cursor && pages < BACKFILL_PAGES_PER_EXECUTION);

		watermarks[workflow.id] = highest;

		// Resume mid-workflow if it paged out, otherwise advance to the next.
		return {
			changes,
			hasMore: true,
			nextState: cursor
				? { watermarks, index, cursor, workflows }
				: { watermarks, index: index + 1, cursor: undefined, workflows },
		};
	},
});

// Delta: daily re-scan of the recent window for every durable.
//
// There is no server-side date filter, so this pages newest-first and stops as
// soon as it passes the watermark minus the overlap.
//
// **Daily, not six-hourly.** This database is intensity and analytics data —
// nothing is alerted off it. Failure latency is owned by Zapier's own alert
// emails, which the `zapier-error-email-to-triage` durable turns into triage
// tickets (work-flowers/zapier-sdk). Lengthening the gap is safe by construction: `RUN_OVERLAP_MS` only
// has to cover the ~20s mutation lag, not the schedule gap, because anything
// newer than the watermark is picked up however long it has been. A day of runs
// at observed volume is ~130, comfortably inside one durable's page budget, so
// nothing ages out of Zapier's history unseen.
//
// **Budgeted fan-out**, chaining via hasMore until every durable is covered.
// This used to be one durable per execution, which cost 50 executions a cycle at
// 57 durables — almost all of them finding nothing. See src/budget.ts for why
// that limit was set and why a spend budget replaces it safely. The per-durable
// caps below still bound the expensive single durable that caused the original
// timeout.
worker.sync("runsDelta", {
	database: runs,
	mode: "incremental",
	schedule: "1d",
	execute: async (state: RunsState | undefined) => {
		const budget = createBudget({ callBudget: RUNS_DELTA_CALL_BUDGET });
		const zapier = budget.meter(zapierApi);
		const startIndex = state?.index ?? 0;
		const workflows = await listWorkflowRefs(
			startIndex === 0 ? undefined : state?.workflows,
			zapier,
		);
		const watermarks = { ...(state?.watermarks ?? {}) };

		// Cycle complete. Dropping `index` resets it for the next scheduled run.
		if (startIndex >= workflows.length) {
			return { changes: [], hasMore: false, nextState: { watermarks } };
		}

		const changes = [];
		let index = startIndex;
		let cursor = state?.cursor;

		while (index < workflows.length) {
			const workflow = workflows[index];
			const previous = watermarks[workflow.id];
			// No watermark yet means the backfill has not covered this durable
			// (a Zap created since). Take the first page so it is not invisible
			// until someone remembers to re-run the backfill.
			const floor = previous
				? new Date(Date.parse(previous) - RUN_OVERLAP_MS).toISOString()
				: undefined;

			// A durable with no watermark yields its newest page and nothing more —
			// the backfill owns history here. That has to be tracked explicitly:
			// the page it took can still return a cursor, and treating that cursor as
			// "paused mid-durable" would walk the durable's entire history one
			// execution at a time, which is the backfill's job and not this sync's.
			const firstPageOnly = !floor;

			const pending: WorkflowRun[] = [];
			let pages = 0;
			let highest = previous ?? "";
			let done = false;

			do {
				const page = await listRunsPage(
					workflow.id,
					{ cursor, pageSize: RUN_PAGE_SIZE },
					zapier,
				);
				for (const run of page.runs) {
					if (floor && run.updated_at < floor) {
						done = true; // newest-first, so everything after this is older
						continue;
					}
					pending.push(run);
					if (run.updated_at > highest) highest = run.updated_at;
				}
				cursor = page.nextCursor;
				pages++;
				if (firstPageOnly) break;
			} while (cursor && !done && pages < MAX_PAGES_PER_EXECUTION);

			if (highest) watermarks[workflow.id] = highest;

			// Newest first, so if the cap binds it keeps the runs someone is most
			// likely to be looking at.
			pending.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
			if (pending.length > MAX_DETAIL_FETCHES_PER_DURABLE) {
				console.warn(
					`${workflow.name}: ${pending.length} runs to emit; fetching run detail for the ` +
						`newest ${MAX_DETAIL_FETCHES_PER_DURABLE}. The remainder omit Output and the ` +
						`operation counts until they are re-emitted.`,
				);
			}

			for (const [i, run] of pending.entries()) {
				const detail =
					i < MAX_DETAIL_FETCHES_PER_DURABLE
						? await fetchRunDetail(run.durable_run_id, zapier)
						: undefined;
				changes.push(runRow(run, workflow.id, workflow.name, detail));
			}

			// Paged out mid-durable: resume from this same index and cursor, exactly
			// as the one-per-execution version did. Never break mid-durable for any
			// other reason — the budget is checked below, after the durable is done.
			const walkComplete = firstPageOnly || !cursor || done;
			if (!walkComplete) break;

			// `cursor` is scoped to the durable just finished, so it must be cleared
			// before the next one. Leaving it set would page a fresh durable from
			// another durable's cursor.
			cursor = undefined;
			index++;
			if (budget.exhausted() || changes.length >= MAX_CHANGES_PER_EXECUTION) break;
		}

		const cycleComplete = index >= workflows.length && !cursor;
		return {
			changes,
			hasMore: !cycleComplete,
			nextState: cycleComplete
				? { watermarks }
				: { watermarks, index, cursor, workflows },
		};
	},
});

// -- Daily task usage -----------------------------------------------------------
// Estimated Zapier tasks per Zap per day, for the usage dashboard block below.
// One row per day per Zap; see src/usage.ts for the walk and src/stepCosts.ts
// for the estimate. Incremental, never replace: Zapier ages runs out of its
// history, and a sweep would delete the days this database exists to keep.
//
// It walks run history separately from runsDelta on purpose: runsDelta caps
// journal reads per durable (MAX_DETAIL_FETCHES_PER_DURABLE), and a task
// estimate needs every run's journal. The workflow API reads are not billed as
// Zapier tasks (checked through the Fivetran connector, 2026-12-05); they
// cost only this worker's executions.

/** Calendar days are counted in this zone. Changing it rebuilds the history. */
const usageTimeZone = () => checkTimeZone(process.env.USAGE_TIME_ZONE || "UTC");

/** How far back the first cycle reads. Zapier keeps a limited run history. */
const usageHistoryDays = () => {
	const n = Number(process.env.USAGE_HISTORY_DAYS || 35);
	return Number.isFinite(n) && n > 0 ? Math.min(n, 400) : 35;
};

const usage = worker.database("usage", {
	type: "managed",
	initialTitle: "Zapier Daily Task Usage",
	primaryKeyProperty: "Key",
	schema: {
		properties: {
			Name: Schema.title(),
			/** `<day>/<workflow id>`. Equal to the sync's change key, byte for byte. */
			Key: Schema.richText(),
			Day: Schema.date(),
			Zap: Schema.relation("zaps"),
			/** Kept as text too: a block reads relation ids only, and a deleted Zap
			 *  loses its relation but keeps its history. */
			"Zap Name": Schema.richText(),
			"Workflow ID": Schema.richText(),
			Runs: Schema.number(),
			"Skipped Runs": Schema.number(),
			"Failed Runs": Schema.number(),
			"Est. Tasks": Schema.number(),
			"Unmatched Steps": Schema.number(),
			"Last Run": Schema.date(),
			"Time Zone": Schema.richText(),
		},
	},
});

/** One execution stops taking new pages after this long, inside the ~300s timeout. */
const USAGE_EXECUTION_BUDGET_MS = 150_000;
/** Each run on a page costs one journal read, so pages stay small. */
const USAGE_RUN_PAGE_SIZE = 25;

type UsageState = {
	timeZone: string;
	/** `RUN_PRICING_VERSION` the history was written under; absent means 1. */
	pricing?: number;
	marks: Record<string, WorkflowMark>;
	costs: CostCache;
	/** The cycle in progress, absent between cycles. */
	cycle?: {
		cutoff: string;
		order: Array<{ id: string; name: string }>;
		index: number;
		walk?: Walk;
	};
};

function usageRow(day: string, wf: { id: string; name: string }, t: Totals, zone: string) {
	const key = usageKey(day, wf.id);
	return {
		type: "upsert" as const,
		key,
		properties: {
			Name: Builder.title(`${wf.name} · ${day}`),
			Key: Builder.richText(key),
			Day: Builder.date(day),
			Zap: [Builder.relation(wf.id)],
			"Zap Name": Builder.richText(wf.name),
			"Workflow ID": Builder.richText(wf.id),
			Runs: Builder.number(t.runs),
			"Skipped Runs": Builder.number(t.skipped),
			"Failed Runs": Builder.number(t.failed),
			"Est. Tasks": Builder.number(t.tasks),
			"Unmatched Steps": Builder.number(t.unmatched),
			...(t.last ? { "Last Run": Builder.dateTime(t.last) } : {}),
			"Time Zone": Builder.richText(zone),
		},
	};
}

worker.sync("usageSync", {
	database: usage,
	mode: "incremental",
	// Daily like the run syncs: a cycle lists every durable's runs, so a
	// faster schedule multiplies executions. The projection reads full days.
	schedule: "1d",
	execute: async (previous: UsageState | undefined) => {
		const started = Date.now();
		const zone = usageTimeZone();
		// A new time zone moves every day boundary, and a new pricing rule changes
		// every day's estimate, so either one rebuilds the history. Rows are upserts
		// on the same keys, so a rebuild overwrites them in place.
		const state: UsageState =
			previous && previous.timeZone === zone && (previous.pricing ?? 1) === RUN_PRICING_VERSION
				? { ...previous, costs: freshCostCache(previous.costs) }
				: { timeZone: zone, pricing: RUN_PRICING_VERSION, marks: {}, costs: freshCostCache(undefined) };

		if (!state.cycle) {
			const workflows = await listWorkflows(zapierApi);
			// An empty list is likelier an upstream blip than every Zap deleted,
			// and it would drop every mark.
			if (workflows.length === 0) throw new Error("Zapier listed no workflows; skipping this cycle.");
			const order = workflows.map((wf) => ({ id: wf.id, name: wf.name || wf.id }));
			// Forget marks for deleted Zaps; their rows stay.
			const live = new Set(order.map((w) => w.id));
			for (const id of Object.keys(state.marks)) if (!live.has(id)) delete state.marks[id];
			state.cycle = {
				cutoff: new Date(started - SETTLE_MS).toISOString(),
				order,
				index: 0,
			};
		}
		const cycle = state.cycle;
		const historyFloor = new Date(Date.parse(cycle.cutoff) - usageHistoryDays() * 86_400_000).toISOString();
		const changes: ReturnType<typeof usageRow>[] = [];
		const outOfBudget = () => Date.now() - started > USAGE_EXECUTION_BUDGET_MS;

		while (cycle.index < cycle.order.length) {
			const wf = cycle.order[cycle.index];
			const walk = cycle.walk ?? startWalk(wf.id, state.marks[wf.id], cycle.cutoff, historyFloor);
			const result = await stepWalk(walk, {
				timeZone: zone,
				pageSize: USAGE_RUN_PAGE_SIZE,
				listRuns: (cursor) => listRunsPage(wf.id, { cursor, pageSize: USAGE_RUN_PAGE_SIZE }, zapierApi),
				getDurableRun: (id) => fetchDurableRun(id, zapierApi),
				costsFor: costLoader(state.costs, (version) => getVersionSourceFiles(wf.id, version, zapierApi)),
				outOfBudget,
			});
			for (const [day, totals] of Object.entries(result.finished)) {
				changes.push(usageRow(day, wf, totals, zone));
			}
			if (result.walk) {
				cycle.walk = result.walk;
				break;
			}
			if (result.mark) state.marks[wf.id] = result.mark;
			cycle.walk = undefined;
			cycle.index++;
			if (outOfBudget()) break;
		}

		const done = cycle.index >= cycle.order.length;
		if (done) state.cycle = undefined;
		console.log(
			`usageSync: ${changes.length} day rows, ` +
				(done ? "cycle complete" : `at Zap ${cycle.index + 1}/${cycle.order.length}`),
		);
		return { changes, hasMore: !done, nextState: state };
	},
});


// -- Dashboard ------------------------------------------------------------------

worker.customBlock("usageDashboard", {
	path: "./blocks/usage-dashboard",
	command: "npx vite build",
	output: "dist",
	version: 1,
	// Reads all three sources; writes only new Usage log rows (readings, notes).
	grants: [
		{ action: "page.read", resource: "data_sources" },
		{ action: "page.insert", resource: "data_source:log" },
	],
	dataSources: {
		usage: {
			name: "Daily task usage",
			description:
				"One row per day per Zap, written by this worker's usageSync. Bind the Zapier Daily Task Usage database.",
			icon: { type: "emoji", emoji: "📊" },
			properties: {
				name: { name: "Name", type: "title" },
				day: { name: "Day", description: "The calendar day the runs fall on.", type: "date" },
				zapName: { name: "Zap Name", type: "rich_text" },
				workflowId: { name: "Workflow ID", type: "rich_text" },
				runs: { name: "Runs", type: "number" },
				skipped: { name: "Skipped Runs", type: "number" },
				failed: { name: "Failed Runs", type: "number" },
				tasks: { name: "Est. Tasks", type: "number" },
				unmatched: { name: "Unmatched Steps", type: "number" },
				lastRun: { name: "Last Run", type: "date" },
				timeZone: { name: "Time Zone", type: "rich_text" },
			},
		},
		zaps: {
			name: "Zaps",
			description:
				"One row per Next Gen Zap that still exists. Bind the Zapier Zaps database this worker manages.",
			icon: { type: "emoji", emoji: "⚡" },
			properties: {
				name: { name: "Name", type: "title" },
				workflowId: { name: "Workflow ID", type: "rich_text" },
				status: { name: "Status", description: "Enabled or Disabled.", type: "select" },
			},
		},
		log: {
			name: "Usage log",
			description:
				"A database you edit: your plan, readings from Zapier's usage page, and dated notes. Create it by hand; the dashboard can add rows to it.",
			icon: { type: "emoji", emoji: "🗒️" },
			properties: {
				title: { name: "Note", description: "What happened, or what the reading is.", type: "title" },
				date: {
					name: "Date",
					description: "The note's day, the reading's day, or the day a plan starts (its day of the month is the billing day).",
					type: "date",
				},
				kind: { name: "Type", description: "Note, Reading or Plan.", type: "select" },
				ngzTasks: { name: "Next Gen Zap tasks", description: "A reading: Zapier's figure for Next Gen Zaps.", type: "number" },
				allTasks: { name: "All tasks", description: "A reading: Zapier's figure for everything.", type: "number" },
				planTasks: { name: "Plan tasks", description: "A plan: tasks included per billing period.", type: "number" },
			},
		},
	},
});
