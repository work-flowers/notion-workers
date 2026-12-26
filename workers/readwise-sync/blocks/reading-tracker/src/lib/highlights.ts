import { createContext, useContext } from 'react';

export interface BookHighlight {
  id: string;
  text: string;
  note: string | null;
  /** A chapter or section heading, tagged as one in Readwise. */
  heading?: boolean;
  /** Where it is in the book, in whatever unit Readwise has. Only good for comparing within one book. */
  location: number | null;
}

/** How far through the book each highlight sits, 0 to 1. The furthest highlight is 1, because a book's own length in these units isn't known. */
export function marks(highlights: BookHighlight[]): number[] {
  const last = Math.max(...highlights.map(h => h.location ?? 0));
  if (last > 0 && highlights.every(h => h.location !== null)) return highlights.map(h => Math.max(0, h.location!) / last);
  return highlights.map((_, i) => highlights.length === 1 ? 0 : i / (highlights.length - 1));
}

/** The mark closest to `at`. */
export function nearest(positions: number[], at: number): number {
  let best = 0;
  positions.forEach((p, i) => { if (Math.abs(p - at) < Math.abs(positions[best] - at)) best = i; });
  return best;
}

/** Highlights of one book, in reading order. Null while loading, and empty when they can't be read. Supplied by index.tsx, so the components never touch the Notion bridge. */
export type UseHighlights = (readwiseId: string) => BookHighlight[] | null;
export const HighlightSource = createContext<UseHighlights>(() => []);
export const useHighlights = (readwiseId: string) => useContext(HighlightSource)(readwiseId);
