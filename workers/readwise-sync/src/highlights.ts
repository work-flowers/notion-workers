// Highlights, one row each, from Readwise's export API. It groups them by book
// (and by article, which are skipped) and pages by an opaque cursor.
import { token } from "./readwise.js";

export interface Highlight {
	id: number;
	is_deleted?: boolean;
	text: string;
	note: string | null;
	location: number | null;
	highlighted_at: string | null;
	readwise_url: string | null;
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

export interface BookHighlight {
	book: Pick<ExportedBook, "user_book_id" | "title">;
	highlight: Highlight;
	deleted: boolean;
}

export async function fetchExport(params: Record<string, string>): Promise<ExportPage> {
	const res = await fetch(`https://readwise.io/api/v2/export/?${new URLSearchParams(params)}`, {
		headers: { Authorization: `Token ${token()}` },
	});
	if (!res.ok) throw new Error(`Readwise export failed: ${res.status} ${await res.text()}`);
	return (await res.json()) as ExportPage;
}

/** Every highlight of the books on a page, with the ones Readwise has since deleted marked. */
export function bookHighlights({ results }: Pick<ExportPage, "results">): BookHighlight[] {
	return results
		.filter((b) => b.category === "books")
		.flatMap((book) =>
			book.highlights.map((highlight) => ({
				book,
				highlight,
				deleted: !!(book.is_deleted || highlight.is_deleted),
			})),
		);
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
