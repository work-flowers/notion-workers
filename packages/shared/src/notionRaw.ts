const NOTION_VERSION = "2026-03-11";
const API_BASE = "https://api.notion.com/v1";

function token(): string {
	const t = process.env.NOTION_API_TOKEN;
	if (!t) throw new Error("NOTION_API_TOKEN is not configured");
	return t;
}

async function call<T>(
	method: "GET" | "POST" | "PATCH",
	path: string,
	body?: unknown,
): Promise<T> {
	const res = await fetch(`${API_BASE}/${path}`, {
		method,
		headers: {
			Authorization: `Bearer ${token()}`,
			"Notion-Version": NOTION_VERSION,
			"Content-Type": "application/json",
		},
		body: body ? JSON.stringify(body) : undefined,
	});
	if (!res.ok) {
		throw new Error(
			`Notion ${method} /${path} failed: ${res.status} ${await res.text()}`,
		);
	}
	return (await res.json()) as T;
}

export interface QueryDataSourceResponse {
	results: any[];
	has_more: boolean;
	next_cursor: string | null;
}

export async function retrieveDataSource(
	dataSourceId: string,
): Promise<{ properties?: Record<string, any> }> {
	return await call("GET", `data_sources/${dataSourceId}`);
}

export async function retrievePage(pageId: string): Promise<any> {
	return await call("GET", `pages/${pageId}`);
}

/**
 * `filter_properties` query string for a data source query: one repeated
 * parameter per property name or id. From Notion-Version 2026-12-01 a query
 * returns only the title property unless the properties it needs are listed,
 * so a property missing from the list reads back as absent, not as an error.
 * On 2026-03-11 the list is already honoured (and title is returned only
 * when listed), which is what lets every caller be checked before the bump.
 */
export function filterPropertiesQuery(properties: readonly string[]): string {
	if (properties.length === 0) {
		throw new Error("filterProperties must list at least one property (use \"title\" for ids only)");
	}
	return properties
		.map((p) => `filter_properties=${encodeURIComponent(p)}`)
		.join("&");
}

/**
 * Query a data source. `filterProperties` names every property the caller
 * reads from the results (names or ids; "title" for the title property). It
 * is required so the type check finds every call site: filters and sorts
 * still work on properties left out of it.
 */
export async function queryDataSource(
	dataSourceId: string,
	body: Record<string, unknown>,
	filterProperties: readonly string[],
): Promise<QueryDataSourceResponse> {
	return await call(
		"POST",
		`data_sources/${dataSourceId}/query?${filterPropertiesQuery(filterProperties)}`,
		body,
	);
}

/**
 * Sent on every page write so worker edits don't notify anyone: Notion skips
 * page-update, @mention and Person-property notifications for the change,
 * while database automations and webhooks still fire. The `@notionhq/client`
 * 2.x SDK strips unknown body params, so `context.notion.pages.update` can't
 * send this — page writes have to go through these raw helpers.
 */
export const SILENT_NOTIFICATIONS = { mode: "silent" } as const;

export async function createPage(body: Record<string, unknown>): Promise<any> {
	return await call("POST", "pages", {
		notifications: SILENT_NOTIFICATIONS,
		...body,
	});
}

export async function updatePage(
	pageId: string,
	body: Record<string, unknown>,
): Promise<any> {
	try {
		return await call("PATCH", `pages/${pageId}`, {
			notifications: SILENT_NOTIFICATIONS,
			...body,
		});
	} catch (err) {
		// Pages in a typed Meetings database are full-page meeting notes, and the
		// API rejects `notifications` on them ("Full-page meeting notes cannot be
		// changed with generic page update fields") while accepting the same
		// `properties` without it. Retry without it — such a write may notify.
		// (Learned 2026-10-18.)
		if (!String((err as Error)?.message).includes(FULL_PAGE_MEETING_NOTE_ERROR)) {
			throw err;
		}
		const { notifications: _omit, ...rest } = body;
		return await call("PATCH", `pages/${pageId}`, rest);
	}
}

const FULL_PAGE_MEETING_NOTE_ERROR =
	"Full-page meeting notes cannot be changed with generic page update fields";
