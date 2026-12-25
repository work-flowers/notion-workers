import { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { BookDetails } from '@/components/reading/BookDetails';
import { BookList } from '@/components/reading/BookList';
import { genreColor, genreName } from '@/lib/genre-colors';
import { finishDate, finishedByMonth, genreOf, MONTHS } from '@/lib/reading';
import type { ReadingBook } from '@/types/reading';

const day = 'flex aspect-square w-[84%] max-w-10 items-center justify-center rounded-full text-lg';
const marked = `${day} font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0d1130] focus-visible:ring-offset-2`;
const arrow = 'flex h-11 w-11 items-center justify-center rounded-md hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white disabled:opacity-35 disabled:hover:bg-transparent';

function DayWithSeveral({ number, label, books, onSelect }: { number: number; label: string; books: ReadingBook[]; onSelect: (id: number) => void }) {
  const [open, setOpen] = useState(false);
  const share = 100 / books.length;
  const ring = `conic-gradient(${books.map((b, i) => `${genreColor(genreOf(b)).fill} ${i * share}% ${(i + 1) * share}%`).join(', ')})`;
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger className={marked} aria-label={label} style={{ background: ring }}><span className="flex h-[68%] w-[68%] items-center justify-center rounded-full bg-paper text-[#0d1130]">{number}</span></PopoverTrigger>
    <PopoverContent className="w-72 p-1"><BookList books={books} onSelect={id => { setOpen(false); onSelect(id); }} /></PopoverContent>
  </Popover>;
}

export function FinishCalendar({ books, year, month, onMonthChange }: { books: ReadingBook[]; year: number; month: number; onMonthChange: (month: number) => void }) {
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const inMonth = finishedByMonth(books, year)[month - 1];
  const blanks = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return <section aria-label={`Books finished in ${MONTHS[month - 1]} ${year}`} className="w-full max-w-[21.25rem] overflow-hidden rounded bg-paper text-paper-muted shadow-[0_14px_28px_rgba(4,6,20,.5)]">
    <div className="flex items-center justify-between bg-calendar px-1.5 py-2 text-[#fff8ec]">
      <button type="button" className={arrow} aria-label="Previous month" disabled={month === 1} onClick={() => onMonthChange(month - 1)}><ChevronLeft className="h-5 w-5" /></button>
      <h2 aria-live="polite" className="font-display text-[1.7rem] leading-none">{MONTHS[month - 1]}</h2>
      <button type="button" className={arrow} aria-label="Next month" disabled={month === 12} onClick={() => onMonthChange(month + 1)}><ChevronRight className="h-5 w-5" /></button>
    </div>
    <div className="grid min-h-[17.5rem] grid-cols-7 content-start items-center justify-items-center gap-y-1.5 px-2.5 pb-3.5 pt-3">
      {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => <span key={i} aria-hidden="true" className="text-sm font-semibold">{d}</span>)}
      {Array.from({ length: days }, (_, i) => {
        const number = i + 1;
        const start = i === 0 ? { gridColumnStart: blanks + 1 } : undefined;
        const onDay = inMonth.filter(b => Number(finishDate(b.finished_reading_at)!.slice(8, 10)) === number);
        const label = `${number} ${MONTHS[month - 1]}: ${onDay.map(b => `${b.title}, ${genreName(genreOf(b))}`).join('; ')}`;
        const { fill, text } = genreColor(onDay.length ? genreOf(onDay[0]) : null);
        return <div key={number} className="flex w-full justify-center" style={start}>
          {onDay.length > 1 ? <DayWithSeveral number={number} label={label} books={onDay} onSelect={setSelectedId} />
            : onDay.length ? <button type="button" className={marked} style={{ background: fill, color: text }} aria-label={label} onClick={() => setSelectedId(onDay[0].id)}>{number}</button>
            : <span className={day}>{number}</span>}
        </div>;
      })}
    </div>
    <BookDetails books={books} id={selectedId} onClose={() => setSelectedId(null)} />
  </section>;
}
