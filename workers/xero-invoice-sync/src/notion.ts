/**
 * Minimal Notion REST client calling api.notion.com directly with the shared
 * `notion-worker-automations` integration token (`NOTION_API_TOKEN`).
 *
 * This used to go through the Zapier SDK's `fetch` with a Notion connection,
 * which bills one Zapier task per request (Dec 2026). Direct calls are free.
 * The integration must be shared with the Sales Invoices, Companies and FX
 * Rates databases, or the calls 404.
 *
 * Only the surface this worker actually uses is implemented: querying a data
 * source and updating a page's properties.
 */

// Data-source endpoints require this API version or later.
const NOTION_VERSION = "2026-12-01";

export type NotionQueryParams = {
	data_source_id: string;
	start_cursor?: string;
	page_size?: number;
	filter?: unknown;
	/**
	 * Every property read from the results, sent as `filter_properties`. From
	 * Notion-Version 2026-12-01 a query returns only the title unless properties
	 * are listed, and an unlisted one reads back as absent rather than an error.
	 */
	filter_properties: readonly string[];
};

export type NotionPage = {
	id: string;
	properties: Record<string, any>;
};

export type NotionQueryResponse = {
	results: Array<NotionPage | { id: string }>;
	has_more: boolean;
	next_cursor: string | null;
};

export type NotionClient = {
	dataSources: {
		query(params: NotionQueryParams): Promise<NotionQueryResponse>;
	};
	pages: {
		update(params: { page_id: string; properties: Record<string, unknown> }): Promise<unknown>;
	};
};

/** Anything with an awaitable `wait()` — satisfied by `worker.pacer(...)`. */
export type Pacer = { wait: () => Promise<void> };

function token(): string {
	const t = process.env.NOTION_API_TOKEN;
	if (!t) throw new Error("NOTION_API_TOKEN must be set");
	return t;
}

async function notionFetch<T>(
	path: string,
	init: { method: string; body?: unknown },
	pacer?: Pacer,
): Promise<T> {
	if (pacer) await pacer.wait();
	const res = await fetch(`https://api.notion.com/v1/${path}`, {
		method: init.method,
		headers: {
			Authorization: `Bearer ${token()}`,
			"Content-Type": "application/json",
			"Notion-Version": NOTION_VERSION,
			Accept: "application/json",
		},
		body: init.body === undefined ? undefined : JSON.stringify(init.body),
	});
	if (!res.ok) {
		const body = await res.text().catch(() => "");
		throw new Error(`Notion ${path} failed: ${res.status} ${res.statusText} ${body.slice(0, 200)}`);
	}
	return (await res.json()) as T;
}

export function getNotion(pacer?: Pacer): NotionClient {
	return {
		dataSources: {
			query: ({ data_source_id, filter_properties, ...body }) =>
				notionFetch<NotionQueryResponse>(
					`data_sources/${data_source_id}/query?${filter_properties
						.map((p) => `filter_properties=${encodeURIComponent(p)}`)
						.join("&")}`,
					{ method: "POST", body },
					pacer,
				),
		},
		pages: {
			update: ({ page_id, properties }) =>
				notionFetch(
					`pages/${page_id}`,
					// Silent: suppresses page-update notifications for the change.
					{ method: "PATCH", body: { properties, notifications: { mode: "silent" } } },
					pacer,
				),
		},
	};
}
