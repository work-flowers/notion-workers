import {
	queryDataSource,
	updatePage,
} from "@work-flowers/notion-worker-shared";
import { fetchHighlightBooks } from "./readwise.js";

// Readwise Library (managed by this worker) and the Readwise Highlights
// database written by Readwise's own Notion export integration.
export const LIBRARY_DATA_SOURCE_ID = "41f91b07-11ac-81d1-9128-000b796f69f2";
export const HIGHLIGHTS_DATA_SOURCE_ID = "52791b07-11ac-8314-bade-07f8c9276aa2";

// Hand-added two-way relation on Readwise Library (reverse column on
// Highlights: "Readwise Library"). Deliberately not in the worker schema:
// relations in a managed schema can only target worker databases, and
// declaring it would make it read-only.
export const RELATION_PROPERTY = "Highlights Page";

// Writes per execute call, so one call stays well inside the run time limit.
const MAX_WRITES_PER_CALL = 120;

type Wait = () => Promise<void>;

function plain(prop: any): string {
	const parts = prop?.title ?? prop?.rich_text ?? [];
	return parts.map((p: any) => p.plain_text).join("");
}

function norm(s: string): string {
	return s
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, " ")
		.trim();
}

function asinFromUrl(url: string | null | undefined): string | null {
	const m = url?.match(/\/(?:gp\/product|dp)\/([A-Z0-9]{10})/);
	return m ? m[1] : null;
}

async function queryAll(
	dataSourceId: string,
	body: Record<string, unknown>,
	properties: readonly string[],
	wait: Wait,
): Promise<any[]> {
	const rows: any[] = [];
	let cursor: string | undefined;
	do {
		await wait();
		const res = await queryDataSource(dataSourceId, {
			page_size: 100,
			...body,
			...(cursor ? { start_cursor: cursor } : {}),
		}, properties);
		rows.push(...res.results);
		cursor = res.has_more ? (res.next_cursor ?? undefined) : undefined;
	} while (cursor);
	return rows;
}

function push(map: Map<string, string[]>, key: string, id: string) {
	const list = map.get(key);
	if (list) list.push(id);
	else map.set(key, [id]);
}

/**
 * Points each Readwise Library book that has highlights at its page(s) in
 * Readwise Highlights. The book's highlights record (via its `Readwise ID`)
 * supplies the join: the ASIN in the highlight page's Amazon URL, falling back
 * to normalised title + author (Kobo and manual books have no ASIN). These are
 * the highlights API's own title and author, the same ones Readwise's export
 * writes, so they match better than the tracker's.
 * Only writes rows whose relation differs from the match, and never clears a
 * relation when there is no match, so hand-made links on unmatched books stay.
 * Returns how many rows still differ after this call.
 */
export async function relinkHighlights(wait: Wait): Promise<number> {
	const [highlights, library, highlightBooks] = await Promise.all([
		queryAll(
			HIGHLIGHTS_DATA_SOURCE_ID,
			{ filter: { property: "Category", select: { equals: "Books" } } },
			["URL", "Title", "Author"],
			wait,
		),
		// Rows without a Book ID predate the switch to the tracker and are
		// swept at the end of the cycle; don't spend writes on them.
		queryAll(
			LIBRARY_DATA_SOURCE_ID,
			{
				filter: {
					and: [
						{ property: "Book ID", rich_text: { is_not_empty: true } },
						{ property: "Readwise ID", rich_text: { is_not_empty: true } },
					],
				},
			},
			["Readwise ID", RELATION_PROPERTY],
			wait,
		),
		fetchHighlightBooks(),
	]);
	const bookById = new Map(highlightBooks.map((b) => [String(b.id), b]));

	const byAsin = new Map<string, string[]>();
	const byTitleAuthor = new Map<string, string[]>();
	for (const page of highlights) {
		const p = page.properties;
		const asin = asinFromUrl(p.URL?.url);
		if (asin) push(byAsin, asin, page.id);
		push(byTitleAuthor, `${norm(plain(p.Title))}|${norm(plain(p.Author))}`, page.id);
	}

	const pending: { pageId: string; ids: string[] }[] = [];
	for (const row of library) {
		const p = row.properties;
		const book = bookById.get(plain(p["Readwise ID"]));
		if (!book) continue;
		const ids =
			(book.asin && byAsin.get(book.asin)) ||
			byTitleAuthor.get(`${norm(book.title)}|${norm(book.author ?? "")}`);
		if (!ids) continue;
		const current = (p[RELATION_PROPERTY]?.relation ?? []).map((r: any) => r.id);
		const same =
			current.length === ids.length && ids.every((id) => current.includes(id));
		if (!same) pending.push({ pageId: row.id, ids });
	}

	const batch = pending.slice(0, MAX_WRITES_PER_CALL);
	for (const { pageId, ids } of batch) {
		await wait();
		await updatePage(pageId, {
			properties: {
				[RELATION_PROPERTY]: { relation: ids.map((id) => ({ id })) },
			},
		});
	}
	console.log(
		`relink: ${highlights.length} highlight pages, ${library.length} books with highlights, wrote ${batch.length}, ${pending.length - batch.length} left`,
	);
	return pending.length - batch.length;
}
