import { useState } from 'react';
import { Star } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { BookDetails } from '@/components/reading/BookDetails';
import { BookList } from '@/components/reading/BookList';
import { genreColor, genreName } from '@/lib/genre-colors';
import { finishedInYear, genreShelves, readingBreakdown } from '@/lib/reading';
import { cn } from '@/lib/utils';
import type { ReadingBook } from '@/types/reading';

type Shelf = ReturnType<typeof genreShelves>[number];
const MIN_SPINE = 0.011;
const count = (n: number) => `${n} ${n === 1 ? 'book' : 'books'}`;

function GenreShelf({ shelf, full, onlyFive, onSelect }: { shelf: Shelf; full: number; onlyFive: boolean; onSelect: (id: number) => void }) {
  const [open, setOpen] = useState(false);
  const name = genreName(shelf.genre);
  const total = `${count(shelf.books.length)} · ${shelf.pages.toLocaleString()} pages`;
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger aria-label={`${name}: ${total}. Show books`} className="block w-full rounded-sm text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-background">
      <span className="mb-1 flex items-baseline justify-between gap-3"><span className="font-semibold">{name}</span><span className="text-[0.95rem] text-muted-foreground">{total}</span></span>
      <span className="flex h-12 items-end border-b-[3px] border-border sm:h-16">{shelf.books.map((b, i) => <span key={b.id} title={b.title} className={cn('reading-spine', b.rating === 5 && 'reading-spine-five', onlyFive && b.rating !== 5 && 'opacity-20')} style={{ width: `${Math.max(b.pages || 0, full * MIN_SPINE) / full * 100}%`, height: `${100 - [0, 6, 12, 4, 9][b.id % 5]}%`, backgroundColor: genreColor(shelf.genre).fill, filter: i % 2 ? 'brightness(.82)' : undefined }} />)}</span>
    </PopoverTrigger>
    <PopoverContent align="start" className="w-80 max-w-[calc(100vw-2.5rem)] p-1"><BookList books={shelf.books} onSelect={id => { setOpen(false); onSelect(id); }} /></PopoverContent>
  </Popover>;
}

export function YearMix({ books, year }: { books: ReadingBook[]; year: number }) {
  const [mode, setMode] = useState<'genre' | 'length' | 'rating'>('genre');
  const [onlyFive, setOnlyFive] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const finished = finishedInYear(books, year);
  const shelves = genreShelves(finished);
  // The longest shelf fills the row and sets the scale for the rest, allowing for books too short or unknown to draw to scale.
  const longest = Math.max(1, ...shelves.map(s => s.pages));
  const full = Math.max(...shelves.map(s => s.books.reduce((sum, b) => sum + Math.max(b.pages || 0, longest * MIN_SPINE * 1.1), 0)), 1);
  const five = finished.filter(b => b.rating === 5).length;
  const breakdown = mode === 'genre' ? [] : readingBreakdown(finished, mode);
  const most = Math.max(1, ...breakdown.map(b => b.books));
  return <section aria-labelledby="mix-heading">
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
      <h2 id="mix-heading" className="reading-heading">The year’s mix</h2>
      <div className="flex flex-wrap items-center gap-2">
        {mode === 'genre' && five > 0 && <button type="button" aria-pressed={onlyFive} onClick={() => setOnlyFive(!onlyFive)} className={cn('flex h-11 items-center gap-2 rounded-full border border-star px-4 font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background', onlyFive ? 'bg-star text-background' : 'text-star')}><Star aria-hidden="true" className="h-3.5 w-3.5" fill="currentColor" />Five stars, {five}</button>}
        <Select value={mode} onValueChange={value => setMode(value as typeof mode)}><SelectTrigger className="h-11 w-36 text-base" aria-label="Reading breakdown"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="genre">Genre</SelectItem><SelectItem value="length">Book length</SelectItem><SelectItem value="rating">Rating</SelectItem></SelectContent></Select>
      </div>
    </div>
    {!finished.length ? <p className="py-8 text-muted-foreground">No finished books in {year}.</p>
      : mode === 'genre' ? <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2 lg:gap-x-12">{shelves.map(s => <GenreShelf key={genreName(s.genre)} shelf={s} full={full} onlyFive={onlyFive} onSelect={setSelectedId} />)}</div>
      : <ul className="grid gap-4">{breakdown.map(b => <li key={b.name}><span className="mb-1.5 flex justify-between gap-3"><span className="font-semibold">{b.name}</span><span className="text-muted-foreground">{count(b.books)}</span></span><span aria-hidden="true" className="block h-3 rounded-sm bg-foreground" style={{ width: `${b.books / most * 100}%` }} /></li>)}</ul>}
    <BookDetails books={books} id={selectedId} onClose={() => setSelectedId(null)} />
  </section>;
}
