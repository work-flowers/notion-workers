/**
 * The two enrichment vendors, called directly with our own API keys (Worker
 * env vars), so no call goes through Zapier and none costs a Zapier task.
 *
 * The keys are brokered credentials (`worker.credential` in index.ts): the
 * Workers service adds the key header to requests bound for the vendor's
 * domain, outside the Worker runtime, so this code never holds a key and
 * sends no auth header itself.
 *
 * - HarvestAPI: the Zap reached it through Dennis's private Zapier app
 *   (App242893CLIAPI `find_profile`, inputs url / findEmail / skipSmtp), which
 *   wraps HarvestAPI's REST API. Here the REST API is called directly:
 *   `GET /linkedin/profile` (lookup by URL, with the email finder) and
 *   `GET /linkedin/profile-search` (by name), key in `X-API-Key`.
 * - Apollo: `POST /api/v1/people/match`, key in `X-Api-Key`, the same call the
 *   Zap made through its API by Zapier connection.
 *
 * Both answer synchronously. Only network and HTTP mechanics live here; what
 * a response means is decided in rules.ts / enrich.ts.
 */

export const HARVESTAPI_BASE_DEFAULT = "https://api.harvest-api.com";
export const APOLLO_MATCH_URL = "https://api.apollo.io/api/v1/people/match";

/** A profile lookup with the SMTP check took 6-25 s through Zapier, and
 *  twice overran Zapier's 30 s action limit. There is no such limit here, but
 *  a hung request must not hold the run forever. */
const HARVEST_TIMEOUT_MS = 60_000;
const APOLLO_TIMEOUT_MS = 30_000;

export interface HttpResult {
	status: number;
	ok: boolean;
	json: any;
	text: string;
}

export interface Sources {
	/** HarvestAPI profile lookup by URL with the email finder on. */
	harvestProfile(url: string): Promise<HttpResult>;
	/** HarvestAPI profile search by name (and company text). */
	harvestSearch(params: { firstName: string; lastName: string; company: string }): Promise<HttpResult>;
	/** Apollo people/match with the given body. */
	apolloMatch(body: Record<string, unknown>): Promise<HttpResult>;
}

async function call(url: string, init: RequestInit, timeoutMs: number): Promise<HttpResult> {
	const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
	const text = await res.text();
	let json: any = {};
	try {
		json = text ? JSON.parse(text) : {};
	} catch {
		json = {};
	}
	return { status: res.status, ok: res.ok, json, text };
}

export function liveSources(env: { harvestBase?: string }): Sources {
	const base = (env.harvestBase || HARVESTAPI_BASE_DEFAULT).replace(/\/+$/, "");
	const harvestHeaders = { Accept: "application/json" };
	return {
		harvestProfile(url) {
			const q = new URLSearchParams({ url, findEmail: "true", skipSmtp: "false" });
			return call(`${base}/linkedin/profile?${q}`, { headers: harvestHeaders }, HARVEST_TIMEOUT_MS);
		},
		harvestSearch({ firstName, lastName, company }) {
			const q = new URLSearchParams({ firstName, lastName });
			// `search` is the free-text query; the company narrows it to people
			// whose profile mentions it. Without one, the name alone.
			q.set("search", company || `${firstName} ${lastName}`);
			return call(`${base}/linkedin/profile-search?${q}`, { headers: harvestHeaders }, HARVEST_TIMEOUT_MS);
		},
		apolloMatch(body) {
			return call(
				APOLLO_MATCH_URL,
				{
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						"Cache-Control": "no-cache",
					},
					body: JSON.stringify(body),
				},
				APOLLO_TIMEOUT_MS,
			);
		},
	};
}

/** The profile row out of a HarvestAPI lookup response, whichever envelope
 *  it comes in (`{element}`, `{data: [...]}`, `{data: {...}}`, bare). */
export function harvestRow(json: any): any {
	if (!json || typeof json !== "object") return null;
	if (json.element && typeof json.element === "object") return json.element;
	if (Array.isArray(json.data)) return json.data[0] ?? null;
	if (json.data && typeof json.data === "object") return json.data;
	if (Array.isArray(json)) return json[0] ?? null;
	return json;
}

/** The hits out of a HarvestAPI search response (`{elements: [...]}` or
 *  `{data: [...]}`). */
export function harvestHits(json: any): any[] {
	if (Array.isArray(json?.elements)) return json.elements;
	if (Array.isArray(json?.data)) return json.data;
	if (Array.isArray(json)) return json;
	return [];
}
