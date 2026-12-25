import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { BookCover } from '@/components/reading/BookCover';
import { BookDetails } from '@/components/reading/BookDetails';
import { Stars } from '@/components/reading/Stars';
import { genreColor, genreName } from '@/lib/genre-colors';
import { finishLabel, genreOf } from '@/lib/reading';
import { cn } from '@/lib/utils';
import type { ReadingBook } from '@/types/reading';

function CoverButton({ book, onOpen, className }: { book: ReadingBook; onOpen: () => void; className?: string }) {
  return <button type="button" onClick={onOpen} aria-label={`View ${book.title}`} className={cn('block w-full rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-background', className)}><BookCover book={book} /></button>;
}

export function BookShelf({ title, books, current = false }: { title: string; books: ReadingBook[]; current?: boolean }) {
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [expanded, setExpanded] = useState(false);
  const limit = current ? 6 : 12;
  const visible = expanded ? books : books.slice(0, limit);
  return <section>
    <div className="mb-5 flex min-h-11 items-center justify-between gap-3"><h2 className="reading-heading">{title} <span className="ml-1 font-sans text-base font-medium text-muted-foreground">{books.length}</span></h2>{books.length > limit && <Button variant="link" className="h-11 px-0 text-base font-semibold underline" onClick={() => setExpanded(!expanded)}>{expanded ? 'Show less' : 'View all'}</Button>}</div>
    {!books.length ? <p className="py-8 text-muted-foreground">{current ? 'No books currently in progress.' : 'No finished books in this year.'}</p>
      : current ? <div className="grid grid-cols-2 gap-x-5 gap-y-7 sm:grid-cols-3">{visible.map(b => <article key={b.id} className="min-w-0 lg:flex lg:items-end lg:gap-5">
        <CoverButton book={b} onOpen={() => setSelectedId(b.id)} className="lg:w-32 lg:shrink-0" />
        <div className="mt-3 min-w-0 flex-1 lg:mt-0"><h3 className="break-words text-lg font-semibold leading-tight lg:font-display lg:text-2xl lg:font-normal lg:leading-tight">{b.title}</h3><p className="mt-1 break-words text-base leading-tight text-muted-foreground">{b.author}</p>
          {b.progress !== null && <div className="mt-2.5 max-w-40"><Progress value={b.progress * 100} aria-label={`${b.title} progress`} className="h-1.5" /><p className="mt-1.5 text-sm text-muted-foreground">{Math.round(b.progress * 100)}% complete</p></div>}</div>
      </article>)}</div>
      : <div className="grid grid-cols-3 gap-x-4 gap-y-7 sm:grid-cols-4 sm:gap-x-7 lg:grid-cols-6">{visible.map(b => <article key={b.id} className="min-w-0">
        <CoverButton book={b} onOpen={() => setSelectedId(b.id)} />
        <h3 className="mt-3 line-clamp-3 break-words text-base font-semibold leading-tight">{b.title}</h3><p className="mt-1 line-clamp-2 break-words text-sm leading-tight text-muted-foreground">{b.author}</p>
        <p className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-sm text-muted-foreground"><span role="img" aria-label={genreName(genreOf(b))} title={genreName(genreOf(b))} className="h-2 w-2 rounded-full" style={{ background: genreColor(genreOf(b)).fill }} />{finishLabel(b.finished_reading_at)}{b.rating !== null && <Stars rating={b.rating} size={11} />}</p>
      </article>)}</div>}
    <BookDetails books={books} id={selectedId} onClose={() => setSelectedId(null)} />
  </section>;
}
