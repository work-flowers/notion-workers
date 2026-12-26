import type { Genre } from '@/lib/genres';

export interface ReadingBook {
  id: number;
  /** Its id on the highlights side of Readwise. Empty for a book with no highlights. */
  readwiseId: string;
  title: string;
  author: string | null;
  status: 'finished' | 'currently_reading';
  progress: number | null;
  /** YYYY-MM-DD, in Singapore. */
  finished_reading_at: string | null;
  rating: number | null;
  review: string | null;
  pages: number | null;
  cover: string | null;
  genre: Genre | null;
}
