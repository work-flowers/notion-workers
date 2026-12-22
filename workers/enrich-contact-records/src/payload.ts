const UUID_RE = /[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}/i;

function normalizeUuid(raw: string): string {
	const h = raw.replace(/-/g, "").toLowerCase();
	return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

/**
 * A request that carries no value anywhere: "" (or whitespace), null, {} or
 * [], recursively, or a JSON string that parses to one. Decided on values,
 * never key names: on 2026-12-08 Zapier sent `{"name":"","querystring":{}}`
 * to every catch hook, and a key-name allowlist read `name` as content.
 * `false` and `0` are values.
 */
export function isEmptyPing(value: unknown): boolean {
	if (value === null || value === undefined) return true;
	if (typeof value === "string") {
		const s = value.trim();
		if (s === "") return true;
		if (s.startsWith("{") || s.startsWith("[") || s.startsWith('"')) {
			try {
				return isEmptyPing(JSON.parse(s));
			} catch {
				return false;
			}
		}
		return false;
	}
	if (Array.isArray(value)) return value.every(isEmptyPing);
	if (typeof value === "object") return Object.values(value).every(isEmptyPing);
	return false;
}

/** The body as an object, parsing it first when it arrives as a JSON string. */
function asObject(body: unknown): any | null {
	let b: any = body;
	if (typeof b === "string") {
		try {
			b = JSON.parse(b);
		} catch {
			return null;
		}
	}
	return b && typeof b === "object" ? b : null;
}

/** The Notion user who pressed the button (`source.user_id`), or null when
 *  the payload names nobody. */
export function extractClickerId(body: unknown): string | null {
	const id = asObject(body)?.source?.user_id;
	const m = typeof id === "string" ? id.match(UUID_RE) : null;
	return m ? normalizeUuid(m[0]) : null;
}

/**
 * The triggering page's id. Notion's automation envelope nests the page under
 * `data` (`{ source: {...}, data: { object: "page", id } }`); a custom body
 * may carry `pageId`/`page_id`/`id` at the top level instead.
 */
export function extractPageId(body: unknown): string | null {
	const b = asObject(body);
	if (!b) return null;
	const candidates = [b?.data?.id, b?.data?.page_id, b?.data?.pageId, b?.pageId, b?.page_id, b?.id];
	for (const c of candidates) {
		if (typeof c === "string") {
			const m = c.match(UUID_RE);
			if (m) return normalizeUuid(m[0]);
		}
	}
	return null;
}
