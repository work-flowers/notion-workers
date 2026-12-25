import { ArrowUpRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Sky } from '@/components/Sky';
import { BookCover } from '@/components/reading/BookCover';
import { Stars } from '@/components/reading/Stars';
import { genreColor, genreName } from '@/lib/genre-colors';
import { finishDate, finishLabel, genreOf } from '@/lib/reading';
import { useOpenBook } from '@/lib/open-book';
import { currentYear, openingMonth } from '@/lib/sky';
import type { ReadingBook } from '@/types/reading';

/** Details for one book, looked up by ID so a refreshed shelf can never leave an outdated copy open. */
export function BookDetails({ books, id, onClose }: { books: ReadingBook[]; id: number | null; onClose: () => void }) {
  const openBook = useOpenBook();
  const book = books.find(b => b.id === id);
  const finished = book && finishDate(book.finished_reading_at);
  const genre = book ? genreOf(book) : null;
  const facts = book ? [
    ['Finished', finishLabel(book.finished_reading_at, 'long')],
    ['Pages', book.pages ? book.pages.toLocaleString() : null],
    ['Progress', book.status !== 'finished' && book.progress !== null ? `${Math.round(book.progress * 100)}%` : null],
  ].filter(([, value]) => value) : [];
  return <Dialog open={!!book} onOpenChange={open => !open && onClose()}>
    <DialogContent aria-describedby={undefined} className="reading-details gap-0 border-border p-0">{book && <>
      <Sky month={finished ? Number(finished.slice(5, 7)) : openingMonth(currentYear())} className="mb-12 h-60 sm:h-64">
        <div className="mx-auto w-44 pt-8 sm:w-48"><BookCover key={book.id} book={book} /></div>
      </Sky>
      <div className="space-y-5 px-6 pb-7 pt-4">
        <div><DialogTitle className="break-words font-display text-3xl font-normal leading-tight tracking-normal">{book.title}</DialogTitle>{book.author && <p className="mt-1.5 text-lg text-muted-foreground">{book.author}</p>}</div>
        <div className="flex flex-wrap items-center gap-3">
          {book.rating !== null && <Stars rating={book.rating} size={19} />}
          {(genre || book.status === 'finished') && <span className="rounded-full px-3 py-1 text-sm font-semibold" style={{ background: genreColor(genre).fill, color: genreColor(genre).text }}>{genreName(genre)}</span>}
          {book.status !== 'finished' && <span className="text-base capitalize text-muted-foreground">{book.status.replace(/_/g, ' ')}</span>}
        </div>
        {facts.length > 0 && <dl className="grid grid-cols-2 gap-x-3 gap-y-4">{facts.map(([label, value]) => <div key={label}><dt className="text-sm text-muted-foreground">{label}</dt><dd className="font-display text-2xl leading-tight">{value}</dd></div>)}</dl>}
        {book.review && <div><h3 className="mb-2 font-display text-xl">Dennis’ review</h3><p className="whitespace-pre-line break-words text-base">{book.review}</p></div>}
        <Button className="h-12 w-full text-base font-semibold" onClick={() => openBook(book.pageId)}><ArrowUpRight />Open in Notion</Button>
      </div>
    </>}</DialogContent>
  </Dialog>;
}
