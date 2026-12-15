#!/usr/bin/env node
// Sync health check: pause Worker syncs stuck in a failure loop, and say so.
//
// Why this exists: a Notion Worker sync whose execute() throws is retried about
// every 10 minutes, whatever its schedule, with no limit. The platform has no
// retry cap, backoff setting, auto-pause or failure alert (checked 2026-12-15 on
// ntn 0.23.38 / @notionhq/workers 0.9.14); `sync status` labels 3+ failures
// "ERROR" and notifies nobody. worker-readme-sync failed 6,490 times in a row
// from 2026-10-30 before anyone noticed.
//
// What it does, for every worker under workers/ that has a workers.json:
//   1. reads `ntn workers sync status --json`;
//   2. for each enabled sync with at least THRESHOLD consecutive failures,
//      runs `ntn workers sync pause <key>`;
//   3. files (or updates) a row in the Notion "Worker Sync Alerts" database,
//      assigned to Dennis so Notion notifies him.
// It exits 1 when it paused anything or hit an error, so the scheduled GitHub
// run also fails and GitHub emails about it.
//
// The repo is public and so are Actions logs: print worker and sync names and
// counts only, never an error message. Error text goes to the Notion row.
//
// Usage: node scripts/sync-health-check.mjs [--dry-run] [--threshold N]
// Env:
//   NTN_WORKERS_TOKEN   Workers personal access token, handed to ntn as
//                       NOTION_API_TOKEN (optional: falls back to whatever
//                       NOTION_API_TOKEN ntn would use anyway, e.g. in a cloud
//                       session where the proxy injects the real token).
//   NOTION_WORKSPACE_ID must resolve to work.flowers (checked below).
//   ALERTS_NOTION_TOKEN integration token with access to the Worker Sync Alerts
//                       database (the notion-worker-automations integration).
//                       Required unless --dry-run.

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const WF_WORKSPACE_ID = "9607e18f-5d82-4842-8b96-ca0d32e66011";
// Worker Sync Alerts (Company Home), created 2026-12-15.
const ALERTS_DATA_SOURCE_ID = "43791b07-11ac-81cd-9077-000bf5c9db45";
// Dennis: assigned on every new alert so Notion notifies him.
const ASSIGNEE_USER_ID = "121d872b-594c-810b-ba5a-000206eeef1e";
const NOTION_VERSION = "2026-12-01";
// A failing sync is retried roughly every 10 minutes, so 6 is about an hour:
// long enough to ride out a short upstream outage, short enough that a broken
// sync burns an hour of credits rather than weeks.
const DEFAULT_THRESHOLD = 6;

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const thresholdArg = args.indexOf("--threshold");
const threshold =
	thresholdArg >= 0 ? Number(args[thresholdArg + 1]) : DEFAULT_THRESHOLD;
if (!Number.isInteger(threshold) || threshold < 1) {
	console.error("--threshold must be a positive integer");
	process.exit(2);
}

const ntnEnv = { ...process.env };
if (process.env.NTN_WORKERS_TOKEN) {
	ntnEnv.NOTION_API_TOKEN = process.env.NTN_WORKERS_TOKEN;
}

function ntn(cwd, ...ntnArgs) {
	return execFileSync("ntn", ntnArgs, {
		cwd,
		env: ntnEnv,
		encoding: "utf8",
		stdio: ["ignore", "pipe", "pipe"],
		timeout: 60_000,
	});
}

// --- workspace guard (same rule as scripts/deploy.sh) ----------------------
if (process.env.NOTION_WORKSPACE_ID !== WF_WORKSPACE_ID) {
	console.error(
		"NOTION_WORKSPACE_ID is not the work.flowers workspace; refusing to run.",
	);
	process.exit(2);
}
const alertsToken = process.env.ALERTS_NOTION_TOKEN;
if (!dryRun && !alertsToken) {
	console.error("ALERTS_NOTION_TOKEN is required unless --dry-run.");
	process.exit(2);
}

// --- Notion helpers --------------------------------------------------------
async function notion(method, path, body) {
	const res = await fetch(`https://api.notion.com/v1${path}`, {
		method,
		headers: {
			Authorization: `Bearer ${alertsToken}`,
			"Notion-Version": NOTION_VERSION,
			"Content-Type": "application/json",
		},
		body: body ? JSON.stringify(body) : undefined,
	});
	if (!res.ok) {
		// Status only: the body can echo property values into a public log.
		throw new Error(`Notion ${method} ${path.split("/")[1]} failed: ${res.status}`);
	}
	return res.json();
}

const text = (s) => ({
	rich_text: s ? [{ type: "text", text: { content: String(s).slice(0, 1900) } }] : [],
});
const date = (ms) => ({
	date: ms ? { start: new Date(ms).toISOString() } : null,
});

async function findOpenAlert(worker, key) {
	const res = await notion("POST", `/data_sources/${ALERTS_DATA_SOURCE_ID}/query`, {
		filter: {
			and: [
				{ property: "Worker", rich_text: { equals: worker } },
				{ property: "Sync key", rich_text: { equals: key } },
				{
					or: [
						{ property: "Status", status: { equals: "Open" } },
						{ property: "Status", status: { equals: "Investigating" } },
					],
				},
			],
		},
		page_size: 1,
	});
	return res.results[0];
}

// Deliberately NOT silent: unlike worker writes elsewhere in this repo (see
// CLAUDE.md), the point of this row is that Dennis gets notified.
async function recordAlert({ worker, workerId, sync, pausedAt }) {
	const stats = sync.stats ?? {};
	const props = {
		"Consecutive failures": { number: stats.consecutiveFailureCount ?? null },
		"Failing since": date(stats.failingSince),
		"Paused at": date(pausedAt),
		"Last error": text(stats.lastFailureErrorMessage ?? stats.lastSystemErrorMessage),
	};
	const existing = await findOpenAlert(worker, sync.capabilityKey);
	if (existing) {
		await notion("PATCH", `/pages/${existing.id}`, { properties: props });
		return "updated";
	}
	await notion("POST", "/pages", {
		parent: { type: "data_source_id", data_source_id: ALERTS_DATA_SOURCE_ID },
		properties: {
			Alert: { title: [{ type: "text", text: { content: `${worker} · ${sync.capabilityKey}` } }] },
			Worker: text(worker),
			"Sync key": text(sync.capabilityKey),
			"Worker ID": text(workerId),
			"Resume command": text(
				`cd workers/${worker} && ntn workers sync resume ${sync.capabilityKey}`,
			),
			Assignee: { people: [{ id: ASSIGNEE_USER_ID }] },
			...props,
		},
	});
	return "created";
}

// --- main ------------------------------------------------------------------
const workersDir = join(root, "workers");
const workers = readdirSync(workersDir)
	.filter((w) => existsSync(join(workersDir, w, "workers.json")))
	.sort();

let checked = 0;
const paused = [];
const errors = [];

for (const worker of workers) {
	const cwd = join(workersDir, worker);
	let workerId = "";
	let workspaceId = "";
	try {
		const cfg = JSON.parse(readFileSync(join(cwd, "workers.json"), "utf8"));
		workerId = cfg.workerId ?? "";
		workspaceId = cfg.workspaceId ?? "";
	} catch {
		// fall through: ntn will complain if workers.json is unusable
	}
	if (workspaceId && workspaceId !== WF_WORKSPACE_ID) {
		errors.push(`${worker}: workers.json names another workspace`);
		continue;
	}

	let status;
	try {
		status = JSON.parse(ntn(cwd, "workers", "sync", "status", "--json", "--no-watch"));
	} catch {
		errors.push(`${worker}: could not read sync status`);
		continue;
	}

	for (const sync of Array.isArray(status) ? status : []) {
		if (sync?._tag !== "sync") continue;
		checked++;
		const failures = sync.stats?.consecutiveFailureCount ?? 0;
		if (sync.disabled || failures < threshold) continue;

		const key = sync.capabilityKey;
		if (dryRun) {
			console.log(`[dry run] would pause ${worker}/${key} (${failures} consecutive failures)`);
			paused.push(`${worker}/${key}`);
			continue;
		}
		try {
			ntn(cwd, "workers", "sync", "pause", key);
		} catch {
			errors.push(`${worker}/${key}: pause failed`);
			continue;
		}
		const pausedAt = Date.now();
		console.log(`Paused ${worker}/${key} after ${failures} consecutive failures`);
		paused.push(`${worker}/${key}`);
		try {
			const outcome = await recordAlert({ worker, workerId, sync, pausedAt });
			console.log(`  alert ${outcome} in Worker Sync Alerts`);
		} catch (err) {
			errors.push(`${worker}/${key}: paused, but alert not recorded (${err.message})`);
		}
	}
}

console.log(
	`Checked ${checked} syncs in ${workers.length} workers; ` +
		`${paused.length} ${dryRun ? "would be " : ""}paused, ${errors.length} errors.`,
);
for (const e of errors) console.error(`ERROR ${e}`);

if (process.env.GITHUB_STEP_SUMMARY) {
	const { appendFileSync } = await import("node:fs");
	const lines = [
		"### Worker sync health",
		"",
		`Checked ${checked} syncs in ${workers.length} workers (threshold ${threshold}).`,
		"",
		...paused.map((p) => `- ${dryRun ? "Would pause" : "Paused"} \`${p}\``),
		...errors.map((e) => `- Error: ${e}`),
	];
	appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join("\n")}\n`);
}

if (errors.length || (paused.length && !dryRun)) process.exit(1);
