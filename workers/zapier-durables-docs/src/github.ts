import type { Pacer } from "./zapier.js";

/**
 * READMEs from the Zap source-of-truth repo, read directly from GitHub.
 *
 * These used to go through the Zapier GitHub connection with `sdk.fetch`, but
 * every `sdk.fetch` bills one Zapier task (Dec 2026), and a cold cycle made ~97
 * of them. Now:
 *
 * - The API is used only to pin the cycle to a commit and list the root: two
 *   calls per execution. The repo is public, so these work anonymously (60/hour
 *   per egress IP, which workers share); set `GITHUB_TOKEN` (a fine-grained PAT,
 *   read-only on this repo) for 5000/hour, and it is required if the repo is
 *   ever made private.
 * - File contents come from raw.githubusercontent.com, which is not counted
 *   against the API limit. They are read at the listed commit sha, never at
 *   `main`: the raw CDN caches branch URLs for minutes, and a stale `zap.json`
 *   cached under a directory's new tree sha would stick until it next changed.
 */

const GITHUB_API = "https://api.github.com";
const GITHUB_RAW = "https://raw.githubusercontent.com";

/**
 * `owner/name` of the repo holding one directory per Zap, from
 * `ZAP_DOCS_REPO`. Unset means no repo: the Zaps database is built from Zapier
 * alone, with no README bodies or GitHub URLs. No default, so a client install
 * can never read someone else's repo by accident.
 */
export function configuredRepo(): string | undefined {
	return process.env.ZAP_DOCS_REPO?.trim() || undefined;
}

function repo(): string {
	const slug = configuredRepo();
	if (!slug) throw new Error("ZAP_DOCS_REPO is not set");
	return slug;
}

function authHeaders(): Record<string, string> {
	const token = process.env.GITHUB_TOKEN;
	return token ? { Authorization: `Bearer ${token}` } : {};
}

async function githubFetch(url: string, accept: string, pacer?: Pacer): Promise<Response> {
	if (pacer) await pacer.wait();
	return fetch(url, {
		method: "GET",
		headers: {
			Accept: accept,
			"User-Agent": "notion-worker-zapier-durables-docs",
			"X-GitHub-Api-Version": "2022-11-28",
			...authHeaders(),
		},
	});
}

async function failure(res: Response, url: string): Promise<Error> {
	const body = await res.text().catch(() => "");
	const hint =
		res.status === 403 || res.status === 429
			? " (rate limited? set GITHUB_TOKEN on the worker)"
			: "";
	return new Error(`GitHub ${res.status} on ${url}${hint}: ${body.slice(0, 300)}`);
}

async function githubJson<T>(path: string, pacer?: Pacer): Promise<T> {
	const url = `${GITHUB_API}${path}`;
	const res = await githubFetch(url, "application/vnd.github+json", pacer);
	if (!res.ok) throw await failure(res, url);
	return (await res.json()) as T;
}

/** Raw file contents at a commit, or undefined if the file does not exist (404). */
async function githubRaw(
	ref: string,
	filePath: string,
	pacer?: Pacer,
): Promise<string | undefined> {
	const url = `${GITHUB_RAW}/${repo()}/${ref}/${filePath}`;
	const res = await githubFetch(url, "text/plain", pacer);
	if (res.status === 404) return undefined;
	if (!res.ok) throw await failure(res, url);
	return await res.text();
}

/**
 * What is remembered about one directory between cycles, keyed by directory name.
 *
 * `sha` is the directory's tree sha from the repo listing, which changes whenever
 * anything inside it changes — so it is an exact "has this Zap's docs moved"
 * signal, obtained from a call we make anyway.
 *
 * `workflowIds` has to be cached alongside it because it is the join key onto the
 * deployed durables and is only readable from `zap.json`. It is small; READMEs
 * deliberately are not cached, which is why an unchanged directory reports
 * `unchanged` rather than replaying its body.
 */
export type RepoDirState = {
	sha: string;
	/** Empty means "not a deployed Zap directory" — cached too, so a docs-only
	 *  directory stops costing a `zap.json` fetch every cycle. */
	workflowIds: string[];
};

type ContentEntry = { name: string; type: string; sha?: string };

/**
 * Whether a directory can be taken from the cache instead of re-read.
 *
 * Pulled out as a pure function because the rest of this module needs live
 * credentials to exercise, and this is the part with edges: a listing entry
 * carrying no `sha` must force a re-read rather than matching an
 * `undefined === undefined` cache entry, which would pin the directory to
 * whatever was cached forever.
 */
export function isDirCached(
	entry: { name: string; sha?: string },
	cached: Record<string, RepoDirState> | undefined,
): boolean {
	if (!entry.sha) return false;
	const previous = cached?.[entry.name];
	return previous !== undefined && previous.sha === entry.sha;
}

/** Every `workflow_id` a zap.json declares, across both known shapes. */
function extractWorkflowIds(zapJson: unknown): string[] {
	if (typeof zapJson !== "object" || zapJson === null) return [];
	const record = zapJson as Record<string, unknown>;
	const ids: string[] = [];

	if (typeof record.workflow_id === "string") ids.push(record.workflow_id);

	if (Array.isArray(record.deployments)) {
		for (const deployment of record.deployments) {
			if (typeof deployment === "object" && deployment !== null) {
				const id = (deployment as Record<string, unknown>).workflow_id;
				if (typeof id === "string") ids.push(id);
			}
		}
	}

	return [...new Set(ids)];
}

/** A directory entry from the repo listing: its name and its current tree sha. */
export type RepoDirEntry = { name: string; sha?: string };

/** The listing, and the commit it was taken at, which `readRepoDir` reads from. */
export type RepoListing = { ref: string; entries: RepoDirEntry[] };

/**
 * List the Zap directories at the head of `main`: two API calls, no contents.
 *
 * Split from reading them so `zapsSync` can spread a cold cycle over several
 * executions — reading all 48 directories in one execution is ~97 GitHub calls,
 * which is what put the sync past its timeout. See `readRepoDir`.
 */
export async function listRepoDirs(pacer?: Pacer): Promise<RepoListing> {
	// No repo configured: an empty listing, so every workflow is a leftover.
	if (!configuredRepo()) return { ref: "", entries: [] };
	const slug = repo();
	const head = await githubJson<{ sha: string }>(`/repos/${slug}/commits/main`, pacer);
	const entries = await githubJson<ContentEntry[]>(
		`/repos/${slug}/contents/?ref=${head.sha}`,
		pacer,
	);
	return {
		ref: head.sha,
		entries: entries
			.filter((e) => e.type === "dir" && !e.name.startsWith("."))
			.map((e) => ({ name: e.name, sha: e.sha })),
	};
}

/** The repo URL for a directory. Derived, so it needs no call. */
export function dirHtmlUrl(directory: string): string {
	return `https://github.com/${repo()}/tree/main/${directory}`;
}

/**
 * Read one Zap directory at commit `ref`: its `zap.json`, and its `README.md` if
 * it declares any workflow id. One or two raw-file reads, no API calls.
 *
 * A directory without a `zap.json`, or whose `zap.json` declares no workflow id,
 * yields `workflowIds: []` — it is not a deployed durable, so nothing can join to
 * it. That empty result is still worth caching, so a docs-only directory stops
 * costing a call every cycle. The README is enrichment only; a directory with a
 * workflow id but no README still yields a row with an empty body.
 *
 * Returns `undefined` when `zap.json` is malformed, which must *not* be cached —
 * the next cycle should retry rather than remember a parse failure until someone
 * happens to touch the directory again.
 */
export async function readRepoDir(
	ref: string,
	directory: string,
	pacer?: Pacer,
): Promise<{ workflowIds: string[]; readme?: string } | undefined> {
	const rawZapJson = await githubRaw(ref, `${directory}/zap.json`, pacer);

	let workflowIds: string[] = [];
	if (rawZapJson) {
		try {
			workflowIds = extractWorkflowIds(JSON.parse(rawZapJson));
		} catch {
			return undefined;
		}
	}

	if (workflowIds.length === 0) return { workflowIds };
	return {
		workflowIds,
		readme: await githubRaw(ref, `${directory}/README.md`, pacer),
	};
}

/**
 * `workflowIds` is plural throughout because `luma-event-to-notion/zap.json` uses
 * a `deployments[]` array and maps one directory onto two deployed workflows. Both
 * rows then share the same README body, which is acceptable.
 */
