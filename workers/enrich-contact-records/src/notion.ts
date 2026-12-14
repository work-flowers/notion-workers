/**
 * The Notion REST calls enrichment makes, behind one small interface so the
 * logic can be tested against a fake. Copied from merge-duplicate-contacts.
 *
 * Raw fetch, not `context.notion`: the `@notionhq/client` 2.x SDK strips
 * unknown body params, so it can't send `notifications: { mode: "silent" }`
 * (see the repo CLAUDE.md), and it predates the data-source endpoints.
 */

export const NOTION_API = "https://api.notion.com/v1";
export const NOTION_VERSION = "2026-12-01";

export interface NotionResponse {
	status: number;
	ok: boolean;
	/** Parsed JSON when the body is JSON, else {}. */
	json: any;
	/** The raw body, for error messages. */
	text: string;
}

export interface NotionApi {
	request(
		method: "GET" | "POST" | "PATCH",
		path: string,
		body?: unknown,
	): Promise<NotionResponse>;
}

const MAX_ATTEMPTS = 4;

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * A transient failure (429 or 5xx) is retried here, with backoff, up to
 * MAX_ATTEMPTS. This is what the Zap's `ctx.step` retries used to do. Every
 * other answer, including a 4xx, goes back to the caller to judge: a retry
 * would send the same refused request again.
 */
export function restApi(token: string): NotionApi {
	return {
		async request(method, path, body) {
			let last: NotionResponse | null = null;
			for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
				let res: Response;
				try {
					res = await fetch(`${NOTION_API}${path}`, {
						method,
						headers: {
							Authorization: `Bearer ${token}`,
							"Notion-Version": NOTION_VERSION,
							"Content-Type": "application/json",
						},
						body: body === undefined ? undefined : JSON.stringify(body),
					});
				} catch (err) {
					// Network error: no answer at all, so nothing was written that a
					// retry could double. Same treatment as a 5xx.
					if (attempt === MAX_ATTEMPTS) throw err;
					await sleep(500 * 2 ** attempt);
					continue;
				}
				const text = await res.text();
				let json: any = {};
				try {
					json = text ? JSON.parse(text) : {};
				} catch {
					json = {};
				}
				last = { status: res.status, ok: res.ok, json, text };
				if (res.status !== 429 && res.status !== 409 && res.status < 500) return last;
				const retryAfter = Number(res.headers.get("retry-after"));
				await sleep(
					Number.isFinite(retryAfter) && retryAfter > 0
						? Math.min(retryAfter, 30) * 1000
						: 500 * 2 ** attempt,
				);
			}
			throw new Error(
				`Notion ${method} ${path} kept failing (${last?.status}): ${last?.text.slice(0, 300) ?? ""}`,
			);
		},
	};
}
