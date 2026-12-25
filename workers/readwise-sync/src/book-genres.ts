// The eight genres and how a book gets one.
// COPY of supabase/functions/_shared/book-genres.ts in denchiuten/reader-rhizome (the
// reading page). Correct a genre there first, then copy the file here and redeploy.
// The numbers are Readwise tracker book ids, the same as `Book ID` in Notion.
export const GENRES = [
  'Sci-fi & fantasy',
  'Business & economics',
  'Tech & AI',
  'Fiction & poetry',
  'Memoir & biography',
  'Mind & science',
  'History & politics',
  'Culture & essays',
] as const;

export type Genre = typeof GENRES[number];

export const isGenre = (value: unknown): value is Genre => GENRES.includes(value as Genre);

// Sorted by hand, keyed by Readwise book ID. These always win, so correct an AI choice by adding the book here.
export const SORTED_BY_HAND: Record<Genre, number[]> = {
  'Sci-fi & fantasy': [
    3163994, 3163983, 3163966, 3163963, 3163956, 3163928, 3163941, 3163919, 3163913, 3163854,
    3163860, 3163823, 3163817, 3163813, 3163768, 3163760, 3163732, 3163725, 3163694, 3163688,
    9173104, 3163653, 3178536, 9172966, 3177468,
  ],
  'Business & economics': [
    3164481, 3163924, 3163898, 3163802, 3163797, 3163773, 3163747, 3163720, 3163712, 3163675,
    3163795, 3177349, 3179684, 3177620, 3177176, 9173003, 9065419,
  ],
  'Tech & AI': [
    3164014, 3163970, 3163953, 3163936, 3163909, 3177859, 3163831, 3160593, 3164555, 9173028,
    9172949, 3163633, 3163630, 3160587,
  ],
  'Fiction & poetry': [
    3163980, 3163959, 3163931, 3163903, 3163894, 3164386, 3163806, 3163824, 9173103, 3163744,
    3163699, 3163642, 3179390, 9022820,
  ],
  'Memoir & biography': [
    3164007, 3164001, 3163989, 3163974, 3163834, 3163778, 3163661, 3179562,
  ],
  'Mind & science': [
    3163945, 3164576, 3163886, 3163871, 3164470, 3163843, 3163754, 3163682,
  ],
  'History & politics': [
    3163948, 3163838, 3163810, 3163782, 3163706,
  ],
  'Culture & essays': [
    3163880, 3163850, 3163827, 3163821, 3163786, 3164435, 9065422,
  ],
};

const byHand = new Map<number, Genre>(GENRES.flatMap(genre => SORTED_BY_HAND[genre].map(id => [id, genre] as const)));

export const handSortedGenre = (id: number): Genre | null => byHand.get(id) ?? null;

// Open Library labels that sit clearly inside one of the eight. "Science & technology" and
// "Nonfiction & essays" could each belong to several, so books with those stay unclassified.
const FROM_CATALOG: Record<string, Genre> = {
  'Science fiction': 'Sci-fi & fantasy',
  Fantasy: 'Sci-fi & fantasy',
  'Mystery & thriller': 'Fiction & poetry',
  'Historical fiction': 'Fiction & poetry',
  Romance: 'Fiction & poetry',
  Poetry: 'Fiction & poetry',
  'Literary fiction': 'Fiction & poetry',
  'Biography & memoir': 'Memoir & biography',
  'Business & economics': 'Business & economics',
  'Psychology & growth': 'Mind & science',
  Philosophy: 'Mind & science',
  History: 'History & politics',
};

/** Hand-sorted first, then a saved AI choice, then the catalog. Null means unclassified. */
export function genreOf(book: { id: number; genre?: string | null }): Genre | null {
  return handSortedGenre(book.id) ?? (isGenre(book.genre) ? book.genre : FROM_CATALOG[book.genre ?? ''] ?? null);
}
