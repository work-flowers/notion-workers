import { genreOf, type Genre } from "./book-genres.js";

// The reading page's backend (Supabase, project in denchiuten/reader-rhizome).
// It sorts new books into genres with AI once a day and serves its answers with
// the public book list. The key is Supabase's publishable one, which that repo
// also ships to every browser, so it is not a secret.
const READING_API = "https://bvdhiappidkydpnwzkcg.supabase.co/functions/v1/readwise-books";
const PUBLISHABLE_KEY = "sb_publishable_sPg-Rp__ZnvuaIN4H4emQQ_aPmed9ct";

export type GenreLabels = Map<number, string>;

/**
 * Tracker book id → the reading page's genre label. Genres are a nicety on top
 * of the sync, so an outage there must never fail it: on any problem this logs
 * and returns no labels, and only hand-sorted books get a genre in that run.
 */
export async function fetchGenreLabels(year: number): Promise<GenreLabels> {
	const labels: GenreLabels = new Map();
	try {
		const res = await fetch(READING_API, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				apikey: PUBLISHABLE_KEY,
				Authorization: `Bearer ${PUBLISHABLE_KEY}`,
			},
			body: JSON.stringify({ year }),
			signal: AbortSignal.timeout(20_000),
		});
		if (!res.ok) throw new Error(`status ${res.status}`);
		const { books } = (await res.json()) as {
			books: { id: number; genre?: string | null }[];
		};
		for (const b of books) if (b.genre) labels.set(b.id, b.genre);
	} catch (e) {
		console.warn(`Genre labels unavailable: ${e instanceof Error ? e.message : e}`);
	}
	return labels;
}

/** Hand-sorted first, then the reading page's label. Null means unclassified. */
export function bookGenre(id: number, labels: GenreLabels): Genre | null {
	return genreOf({ id, genre: labels.get(id) });
}
