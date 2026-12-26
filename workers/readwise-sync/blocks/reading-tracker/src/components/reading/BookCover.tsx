import { useState } from 'react';
import { BookOpen } from 'lucide-react';
import { genreColor } from '@/lib/genre-colors';
import { genreOf } from '@/lib/reading';
import type { ReadingBook } from '@/types/reading';

/** The width of the page edge, as a share of the cover: thicker for longer books. */
const pageEdge = (pages: number | null) => pages && pages > 0 ? Math.min(13, Math.max(3, pages * 0.018)) : 5;

/** `steady` keeps the front the same size for every book, with the page edge outside it, for a place where one book replaces another. There, a book with no cover shows its title. */
export function BookCover({ book, steady = false }: { book: ReadingBook; steady?: boolean }) {
  const [failed, setFailed] = useState(false);
  const genre = genreColor(genreOf(book));
  const src = failed ? null : book.cover;
  return <span className="reading-cover relative flex aspect-[7/10] w-full items-stretch">
    <span className="flex min-w-0 flex-1 items-center justify-center overflow-hidden rounded-l-sm bg-muted">
      {src ? <img src={src} alt={`${book.title} cover`} loading="lazy" className="h-full w-full object-cover" onError={() => setFailed(true)} />
        : steady ? <span className="h-full w-full overflow-hidden break-words p-3 font-display text-lg leading-tight lg:p-4 lg:text-3xl" style={{ background: genre.fill, color: genre.text }}>{book.title}</span>
        : <BookOpen className="h-8 w-8 text-muted-foreground" />}
    </span>
    <span aria-hidden="true" className={`reading-page-edge ${steady ? 'absolute inset-y-0 left-full' : ''}`} style={{ width: `${pageEdge(book.pages)}%` }} />
  </span>;
}
