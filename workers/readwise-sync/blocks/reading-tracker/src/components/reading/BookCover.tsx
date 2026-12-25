import { useState } from 'react';
import { BookOpen } from 'lucide-react';
import type { ReadingBook } from '@/types/reading';

/** The width of the page edge, as a share of the cover: thicker for longer books. */
const pageEdge = (pages: number | null) => pages && pages > 0 ? Math.min(13, Math.max(3, pages * 0.018)) : 5;

export function BookCover({ book }: { book: ReadingBook }) {
  const [failed, setFailed] = useState(false);
  const src = failed ? null : book.cover;
  return <span className="reading-cover flex aspect-[7/10] w-full items-stretch">
    <span className="flex min-w-0 flex-1 items-center justify-center overflow-hidden rounded-l-sm bg-muted">
      {src ? <img src={src} alt={`${book.title} cover`} loading="lazy" className="h-full w-full object-cover" onError={() => setFailed(true)} /> : <BookOpen className="h-8 w-8 text-muted-foreground" />}
    </span>
    <span aria-hidden="true" className="reading-page-edge" style={{ width: `${pageEdge(book.pages)}%` }} />
  </span>;
}
