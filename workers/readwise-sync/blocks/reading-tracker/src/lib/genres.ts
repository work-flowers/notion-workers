// Same list, in the same order, as src/book-genres.ts in this worker (a test compares them).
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
