import { Worker } from "@notionhq/workers";
import * as Builder from "@notionhq/workers/builder";
import * as Schema from "@notionhq/workers/schema";
import type { Genre } from "./book-genres.js";
import { directCovers } from "./covers.js";
import { bookGenre, fetchGenreLabels, type GenreLabels } from "./genre-labels.js";
import { type BookHighlight, bookHighlights, fetchExport, groupBooks } from "./highlights.js";
import {
	fetchGoal,
	fetchHighlightBooks,
	fetchTrackerBooks,
	type HighlightBook,
	matchBooks,
	type TrackerBook,
} from "./readwise.js";
import { relinkHighlights } from "./relink.js";

const worker = new Worker();
export default worker;

// Readwise stores reading dates as local midnight in UTC (16:00Z for
// Singapore). Converting in this zone recovers the calendar date shown in the
// Readwise app; Goodreads imports (00:00Z) land on the same date too.
const READER_TIME_ZONE = "Asia/Singapore";

const SHELVES = {
	unsorted: "Unsorted",
	want_to_read: "Want to Read",
	currently_reading: "Currently Reading",
	finished: "Finished",
	did_not_finish: "Did Not Finish",
} as const;

const SHELF_COLORS = {
	Unsorted: "gray",
	"Want to Read": "blue",
	"Currently Reading": "yellow",
	Finished: "green",
	"Did Not Finish": "red",
} as const;

// The reading page's eight genres (src/book-genres.ts), in its order. The block
// draws its own colours; these are only the select chips in Notion.
const GENRE_COLORS = {
	"Sci-fi & fantasy": "purple",
	"Business & economics": "yellow",
	"Tech & AI": "blue",
	"Fiction & poetry": "orange",
	"Memoir & biography": "green",
	"Mind & science": "pink",
	"History & politics": "red",
	"Culture & essays": "gray",
} as const satisfies Record<Genre, string>;

// Closest built-in display format to ISO 8601: Notion date columns have no
// YYYY-MM-DD option. Every date is written as a calendar date with no time.
const DATE_FORMAT = "YYYY/MM/DD";

// Select options must be declared up front, and an undeclared value would be
// dropped, so anything outside these lists is written as "other".
const ORIGINS = [
	"goodreads",
	"kindle",
	"api",
	"bookstore_ebook",
	"uploaded_ebook",
	"bookwise",
	"other",
] as const;
const SOURCES = [
	"kindle",
	"kobo",
	"bookwise",
	"reader",
	"manual",
	"native",
	"other",
] as const;

const books = worker.database("readwiseBooks", {
	type: "managed",
	initialTitle: "Readwise Library",
	primaryKeyProperty: "Book ID",
	schema: {
		properties: {
			Title: Schema.title(),
			// Tracker book id, or "h<highlights id>" for a highlighted book
			// that isn't in the tracker.
			"Book ID": Schema.richText(),
			Author: Schema.richText(),
			// From the Readwise Books tracker.
			Shelf: Schema.select(
				Object.values(SHELVES).map((name) => ({ name, color: SHELF_COLORS[name] })),
			),
			Started: Schema.date(DATE_FORMAT),
			Finished: Schema.date(DATE_FORMAT),
			Rating: Schema.number(),
			Review: Schema.richText(),
			Progress: Schema.number("percent"),
			Pages: Schema.number(),
			Genre: Schema.select(
				Object.entries(GENRE_COLORS).map(([name, color]) => ({ name, color })),
			),
			Published: Schema.date(DATE_FORMAT),
			ISBN: Schema.richText(),
			ASIN: Schema.richText(),
			Origin: Schema.select(ORIGINS.map((name) => ({ name }))),
			Private: Schema.checkbox(),
			"Book URL": Schema.url(),
			"Updated in Readwise": Schema.date(DATE_FORMAT),
			// From Readwise highlights, when the book has any.
			"Readwise ID": Schema.richText(),
			Highlights: Schema.number(),
			"Last Highlight": Schema.date(DATE_FORMAT),
			Source: Schema.select(SOURCES.map((name) => ({ name }))),
			Tags: Schema.richText(),
			"Document Note": Schema.richText(),
			"Readwise URL": Schema.url(),
			"Source URL": Schema.url(),
		},
	},
});

// One row per year that has a reading goal in Readwise.
const goals = worker.database("readingGoals", {
	type: "managed",
	initialTitle: "Reading Goals",
	primaryKeyProperty: "Year",
	schema: {
		properties: {
			Year: Schema.title(),
			Goal: Schema.number(),
		},
	},
});

// One row per highlight in a book, for the block's highlights view.
const highlights = worker.database("bookHighlights", {
	type: "managed",
	initialTitle: "Book Highlights",
	primaryKeyProperty: "Highlight ID",
	schema: {
		properties: {
			Highlight: Schema.title(),
			"Highlight ID": Schema.richText(),
			Book: Schema.richText(),
			// The highlights book id, as on Readwise Library.
			"Readwise ID": Schema.richText(),
			Location: Schema.number(),
			Note: Schema.richText(),
			Highlighted: Schema.date(DATE_FORMAT),
			"Readwise URL": Schema.url(),
		},
	},
});

const localDate = new Intl.DateTimeFormat("en-CA", {
	timeZone: READER_TIME_ZONE,
	year: "numeric",
	month: "2-digit",
	day: "2-digit",
});

function dateProp(name: string, iso: string | null | undefined) {
	return iso ? { [name]: Builder.date(localDate.format(new Date(iso))) } : {};
}

function oneOf<T extends string>(list: readonly T[], value: string | null | undefined): T {
	return list.find((v) => v === value) ?? list[list.length - 1];
}

function highlightProps(h: HighlightBook) {
	return {
		"Readwise ID": Builder.richText(String(h.id)),
		Highlights: Builder.number(h.num_highlights),
		...dateProp("Last Highlight", h.last_highlight_at),
		Source: Builder.select(oneOf(SOURCES, h.source)),
		Tags: Builder.richText(h.tags.map((t) => t.name).join(", ")),
		"Document Note": Builder.richText(h.document_note ?? ""),
		"Readwise URL": Builder.url(h.highlights_url),
		...(h.source_url ? { "Source URL": Builder.url(h.source_url) } : {}),
	};
}

function coverAndIcon(url: string | null | undefined) {
	return url
		? { cover: Builder.imageCover(url), icon: Builder.imageIcon(url) }
		: { icon: Builder.emojiIcon("📕") };
}

function trackerChange(
	b: TrackerBook,
	h: HighlightBook | undefined,
	labels: GenreLabels,
	cover: string | null | undefined,
) {
	const key = String(b.id);
	const p = b.product;
	const asin = h?.asin ?? p?.asin;
	const pages = p?.page_count ?? b.manual_total_pages;
	const updated = b.updated ?? h?.updated;
	const genre = bookGenre(b.id, labels);
	return {
		type: "upsert" as const,
		key,
		...coverAndIcon(cover),
		properties: {
			Title: Builder.title(b.title || "Untitled"),
			"Book ID": Builder.richText(key),
			Author: Builder.richText(b.author ?? p?.author ?? ""),
			...(b.status in SHELVES
				? { Shelf: Builder.select(SHELVES[b.status as keyof typeof SHELVES]) }
				: {}),
			...dateProp("Started", b.started_reading_at),
			...dateProp("Finished", b.finished_reading_at),
			...(b.rating != null ? { Rating: Builder.number(b.rating) } : {}),
			Review: Builder.richText(b.review ?? ""),
			// Rounded to whole percentage points (0.7936 → 79%); Notion's display
			// rounding can't be set from the SDK.
			...(b.progress != null
				? { Progress: Builder.number(Math.round(b.progress * 100) / 100) }
				: {}),
			...(pages != null ? { Pages: Builder.number(pages) } : {}),
			...(genre ? { Genre: Builder.select(genre) } : {}),
			...(p?.publishing_date ? { Published: Builder.date(p.publishing_date) } : {}),
			ISBN: Builder.richText(p?.isbn ?? ""),
			ASIN: Builder.richText(asin ?? ""),
			Origin: Builder.select(oneOf(ORIGINS, b.creation_origin)),
			Private: Builder.checkbox(b.is_private),
			...(p?.store_url ? { "Book URL": Builder.url(p.store_url) } : {}),
			...dateProp("Updated in Readwise", updated),
			...(h ? highlightProps(h) : {}),
		},
	};
}

function highlightOnlyChange(h: HighlightBook, cover: string | null | undefined) {
	const key = `h${h.id}`;
	return {
		type: "upsert" as const,
		key,
		...coverAndIcon(cover),
		properties: {
			Title: Builder.title(h.title || "Untitled"),
			"Book ID": Builder.richText(key),
			Author: Builder.richText(h.author ?? ""),
			ASIN: Builder.richText(h.asin ?? ""),
			...dateProp("Updated in Readwise", h.updated),
			...highlightProps(h),
		},
	};
}

async function buildChanges(offset: number) {
	const [tracker, highlights, labels] = await Promise.all([
		fetchTrackerBooks(),
		fetchHighlightBooks(),
		fetchGenreLabels(new Date().getUTCFullYear()),
	]);
	const live = tracker
		.filter((b) => b.status !== "deleted")
		.sort((a, b) => a.id - b.id);
	const { byTrackerId, unmatched } = matchBooks(live, highlights);
	type Cover = string | null | undefined;
	const rows = [
		...live.map((b) => {
			const h = byTrackerId.get(b.id);
			return {
				cover: b.product?.cover_url ?? h?.cover_image_url,
				change: (cover: Cover) => trackerChange(b, h, labels, cover),
			};
		}),
		...unmatched
			.sort((a, b) => a.id - b.id)
			.map((h) => ({
				cover: h.cover_image_url,
				change: (cover: Cover) => highlightOnlyChange(h, cover),
			})),
	];
	// Only this call's rows: each cover costs a request.
	const batch = rows.slice(offset, offset + CHUNK);
	const direct = await directCovers(batch.map((r) => r.cover));
	return {
		changes: batch.map((r) => r.change(r.cover && direct.get(r.cover))),
		total: rows.length,
	};
}

// Notion API allows ~3 requests/second per integration.
const notionApi = worker.pacer("notionApi", {
	allowedRequests: 3,
	intervalMs: 1_000,
});

const CHUNK = 250;

// Replace mode. Every call refetches both Readwise lists (3 requests)
// and the genre labels (1 request), and
// returns the next CHUNK of changes, in a stable order, so no call carries
// the whole library in its state. Books missing from the cycle (deleted in
// Readwise, or moved to the "deleted" shelf) are removed at the end.
//
// After the last chunk the cycle continues with `relink` calls that set the
// hand-added "Highlights Page" relation (see relink.ts). A batch's upserts
// are only written after `execute` returns, so relinking has to run in a
// later call than the batch it links, never at the top of the same one.
worker.sync("readwiseBooksSync", {
	database: books,
	mode: "replace",
	schedule: "6h",
	execute: async (state: { offset?: number; relink?: boolean } | undefined) => {
		if (state?.relink) {
			const left = await relinkHighlights(notionApi.wait);
			return {
				changes: [],
				hasMore: left > 0,
				nextState: left > 0 ? { relink: true } : undefined,
			};
		}
		const offset = state?.offset ?? 0;
		const { changes, total } = await buildChanges(offset);
		const next = offset + CHUNK;
		return {
			changes,
			hasMore: true,
			nextState: next < total ? { offset: next } : { relink: true },
		};
	},
});

// Readwise only holds goals from here on: 2025 and earlier were checked and
// have none.
const FIRST_GOAL_YEAR = 2026;

worker.sync("readingGoalsSync", {
	database: goals,
	mode: "replace",
	schedule: "1d",
	execute: async () => {
		const changes = [];
		const thisYear = Number(localDate.format(new Date()).slice(0, 4));
		for (let year = FIRST_GOAL_YEAR; year <= thisYear; year++) {
			const goal = await fetchGoal(year);
			if (goal === null) continue;
			const key = String(year);
			changes.push({
				type: "upsert" as const,
				key,
				properties: { Year: Builder.title(key), Goal: Builder.number(goal) },
			});
		}
		return { changes, hasMore: false };
	},
});

function highlightChange({ book, highlight: h, deleted }: BookHighlight) {
	const key = String(h.id);
	if (deleted) return { type: "delete" as const, key };
	return {
		type: "upsert" as const,
		key,
		properties: {
			Highlight: Builder.title(h.text),
			"Highlight ID": Builder.richText(key),
			Book: Builder.richText(book.title),
			"Readwise ID": Builder.richText(String(book.user_book_id)),
			...(h.location != null ? { Location: Builder.number(h.location) } : {}),
			Note: Builder.richText(h.note ?? ""),
			...dateProp("Highlighted", h.highlighted_at),
			...(h.readwise_url ? { "Readwise URL": Builder.url(h.readwise_url) } : {}),
		},
	};
}

// Readwise allows 240 requests/minute, but only 20 for its list of books.
const readwiseApi = worker.pacer("readwiseApi", { allowedRequests: 15, intervalMs: 60_000 });

// Every highlight of every book. Run by hand: once after the first deploy, and
// again only to repair the database, since the delta sync also handles deletions.
worker.sync("bookHighlightsBackfill", {
	database: highlights,
	mode: "replace",
	schedule: "manual",
	execute: async (state: { groups: number[][]; skip: number } | undefined) => {
		const groups =
			state?.groups ??
			groupBooks((await fetchHighlightBooks()).filter((b) => b.num_highlights > 0), CHUNK);
		const [ids, ...rest] = groups;
		if (!ids) throw new Error("Readwise returned no books with highlights");
		const skip = state?.skip ?? 0;
		const found: BookHighlight[] = [];
		let cursor: string | number | null = null;
		do {
			await readwiseApi.wait();
			const page = await fetchExport({
				ids: ids.join(","),
				...(cursor ? { pageCursor: String(cursor) } : {}),
			});
			found.push(...bookHighlights(page).filter((h) => !h.deleted));
			cursor = page.nextPageCursor;
		} while (cursor);
		const next = skip + CHUNK;
		const nextState =
			next < found.length
				? { groups, skip: next }
				: rest.length
					? { groups: rest, skip: 0 }
					: undefined;
		return {
			changes: found.slice(skip, next).map(highlightChange),
			hasMore: !!nextState,
			nextState,
		};
	},
});

// What changed since the last run, deletions included. The first run starts at
// the time of deploy, so it relies on the backfill for everything older.
type DeltaState = { since: string; until?: string; cursor?: string; skip?: number };

worker.sync("bookHighlightsSync", {
	database: highlights,
	mode: "incremental",
	schedule: "6h",
	execute: async (state: DeltaState | undefined) => {
		// Fixed for the whole run, and a minute behind, so nothing written while
		// it pages is skipped by the next one.
		const until = state?.until ?? new Date(Date.now() - 60_000).toISOString();
		if (!state) return { changes: [], hasMore: false, nextState: { since: until } };
		const { since, cursor, skip = 0 } = state;
		await readwiseApi.wait();
		const page = await fetchExport({
			updatedAfter: since,
			includeDeleted: "true",
			...(cursor ? { pageCursor: cursor } : {}),
		});
		const found = bookHighlights(page);
		const next = skip + CHUNK;
		const nextState: DeltaState =
			next < found.length
				? { since, until, cursor, skip: next }
				: page.nextPageCursor
					? { since, until, cursor: String(page.nextPageCursor) }
					: { since: until };
		return {
			changes: found.slice(skip, next).map(highlightChange),
			hasMore: "until" in nextState,
			nextState,
		};
	},
});

// The Books tab of the reading page (https://reading.chiuten.co) as a custom
// block. See blocks/reading-tracker and this worker's CLAUDE.md.
worker.customBlock("readingTracker", {
	path: "./blocks/reading-tracker",
	command: "npx vite build",
	output: "dist",
	version: 1,
	grants: [
		{ action: "page.read", resource: "data_sources" },
		// Cover images. Bookwise's come from its CloudFront host (see covers.ts).
		// The Amazon and Readwise hosts serve the highlights covers of books
		// Bookwise has none for.
		{ action: "network.fetch", resource: "https://dfzgmkfntut7m.cloudfront.net" },
		{ action: "network.fetch", resource: "https://m.media-amazon.com" },
		{ action: "network.fetch", resource: "https://images-na.ssl-images-amazon.com" },
		{ action: "network.fetch", resource: "https://readwise-assets.s3.amazonaws.com" },
	],
	dataSources: {
		books: {
			name: "Books",
			description: "Readwise Library, kept by this worker. One row per book.",
			icon: { type: "emoji", emoji: "📚" },
			properties: {
				title: { name: "Title", description: "Book title.", type: "title" },
				bookId: { name: "Book ID", description: "Readwise tracker id.", type: "rich_text" },
				author: { name: "Author", description: "Author.", type: "rich_text" },
				shelf: {
					name: "Shelf",
					description: "Only Finished and Currently Reading are shown.",
					type: "select",
				},
				finished: { name: "Finished", description: "Date the book was finished.", type: "date" },
				rating: { name: "Rating", description: "Out of 5, quarters allowed.", type: "number" },
				review: { name: "Review", description: "Shown in a book's details.", type: "rich_text" },
				progress: { name: "Progress", description: "For books being read.", type: "number" },
				pages: { name: "Pages", description: "Page count.", type: "number" },
				genre: { name: "Genre", description: "One of the eight genres.", type: "select" },
				private: { name: "Private", description: "Ticked books are left out.", type: "checkbox" },
				readwiseId: {
					name: "Readwise ID",
					description: "Finds the book's highlights.",
					type: "rich_text",
				},
			},
		},
		goals: {
			name: "Goals",
			description: "Reading Goals, kept by this worker. One row per year with a goal.",
			icon: { type: "emoji", emoji: "🎯" },
			properties: {
				year: { name: "Year", description: "Four-digit year.", type: "title" },
				goal: { name: "Goal", description: "Books to finish that year.", type: "number" },
			},
		},
		highlights: {
			name: "Highlights",
			description: "Book Highlights, kept by this worker. One row per highlight.",
			icon: { type: "emoji", emoji: "🖍️" },
			properties: {
				text: { name: "Highlight", description: "The highlighted passage.", type: "title" },
				readwiseId: {
					name: "Readwise ID",
					description: "Matches the book's Readwise ID.",
					type: "rich_text",
				},
				location: { name: "Location", description: "Where it is in the book.", type: "number" },
				note: { name: "Note", description: "Shown under the passage.", type: "rich_text" },
			},
		},
	},
});
