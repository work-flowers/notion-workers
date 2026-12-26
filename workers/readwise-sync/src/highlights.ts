// Each book's highlights, from Readwise's export API. It groups them by book
// (and by article, which are skipped) and pages by an opaque cursor.
import { token } from "./readwise.js";

export interface Highlight {
	id: number;
	is_deleted?: boolean;
	text: string;
	note: string | null;
	location: number | null;
}

export interface ExportedBook {
	user_book_id: number;
	is_deleted?: boolean;
	title: string;
	category: string;
	highlights: Highlight[];
}

export interface ExportPage {
	results: ExportedBook[];
	nextPageCursor: string | number | null;
}

export async function fetchExport(params: Record<string, string>): Promise<ExportPage> {
	const res = await fetch(`https://readwise.io/api/v2/export/?${new URLSearchParams(params)}`, {
		headers: { Authorization: `Token ${token()}` },
	});
	if (!res.ok) throw new Error(`Readwise export failed: ${res.status} ${await res.text()}`);
	return (await res.json()) as ExportPage;
}

/** The books on some pages, each once, with the highlights that still exist. */
export function liveBooks(pages: Pick<ExportPage, "results">[]): ExportedBook[] {
	const books = new Map<number, ExportedBook>();
	for (const b of pages.flatMap((p) => p.results)) {
		if (b.category !== "books" || b.is_deleted) continue;
		const live = b.highlights.filter((h) => !h.is_deleted && h.text.trim());
		const seen = books.get(b.user_book_id);
		books.set(b.user_book_id, { ...b, highlights: [...(seen?.highlights ?? []), ...live] });
	}
	return [...books.values()].filter((b) => b.highlights.length > 0);
}

// One highlight is "⁂ location", its text, then "✎ note". The block reads this
// back (parseHighlights in its rows.ts), so change both together.
const clean = (s: string) => s.replace(/⁂/g, "*").replace(/✎/g, "-").trim();

function record(h: Highlight): string {
	const note = clean(h.note ?? "");
	return `⁂ ${h.location ?? ""}\n${clean(h.text)}${note ? `\n✎ ${note}` : ""}`;
}

/** A book's highlights in reading order as text, split between highlights so no part is longer than `size`. */
export function highlightText(highlights: Highlight[], size: number): string[] {
	const parts: string[] = [];
	for (const r of [...highlights].sort((a, b) => (a.location ?? 0) - (b.location ?? 0)).map(record)) {
		const last = parts.at(-1);
		if (last !== undefined && last.length + r.length + 2 <= size) parts[parts.length - 1] = `${last}\n\n${r}`;
		else parts.push(r);
	}
	return parts;
}

/** Splits books into groups that hold about `size` highlights, so each group is one request. */
export function groupBooks(
	books: { id: number; num_highlights: number }[],
	size: number,
): number[][] {
	const groups: number[][] = [];
	let count = Number.POSITIVE_INFINITY;
	for (const b of [...books].sort((x, y) => x.id - y.id)) {
		if (count + b.num_highlights > size) {
			groups.push([]);
			count = 0;
		}
		groups[groups.length - 1].push(b.id);
		count += b.num_highlights;
	}
	return groups;
}
