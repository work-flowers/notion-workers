import { useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Sky } from '@/components/Sky';
import { BookShelf } from '@/components/reading/BookShelf';
import { BooksFinishedChart } from '@/components/reading/BooksFinishedChart';
import { ClimbYear } from '@/components/reading/ClimbYear';
import { FinishCalendar } from '@/components/reading/FinishCalendar';
import { PagesReadChart } from '@/components/reading/PagesReadChart';
import { ReadingSummaryHeader } from '@/components/reading/ReadingSummaryHeader';
import { YearMix } from '@/components/reading/YearMix';
import { YearSpiral } from '@/components/reading/YearSpiral';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { finishedInYear, finishYears, inFinishOrder, pagesInFinishedBooks } from '@/lib/reading';
import { onScreen } from '@/lib/place';
import { currentYear, openingMonth } from '@/lib/sky';
import type { ReadingBook } from '@/types/reading';

export interface AppProps {
  status: 'loading' | 'error' | 'ready';
  message?: string;
  books: ReadingBook[];
  goals: Map<number, number>;
  /** More finished books exist than Notion lets a block read. */
  truncated?: boolean;
}

/** The Books tab of the reading page, laid out for a Notion column. */
export function App({ status, message, books, goals, truncated = false }: AppProps) {
  const thisYear = currentYear();
  const [year, setYear] = useState(thisYear);
  const [month, setMonth] = useState(() => openingMonth(thisYear));
  // While the climb is open, the height it has to fill.
  const [climbing, setClimbing] = useState<number | null>(null);
  const finished = useMemo(() => finishedInYear(books, year), [books, year]);
  const pages = useMemo(() => pagesInFinishedBooks(books, year), [books, year]);
  const climb = useMemo(() => inFinishOrder(books, year), [books, year]);
  const ready = status === 'ready';
  const goal = goals.get(year) ?? null;
  const toGo = goal && year === thisYear ? Math.max(0, goal - finished.length) : 0;
  const rated = finished.filter(b => b.rating !== null);
  const average = rated.length ? (rated.reduce((sum, b) => sum + (b.rating || 0), 0) / rated.length).toFixed(2) : null;
  const earliest = Math.max(2000, Math.min(thisYear - 5, finishYears(books, thisYear)[0]));
  const years = Array.from({ length: thisYear - earliest + 1 }, (_, i) => thisYear - i);
  const selectYear = (value: number) => { setYear(value); setMonth(openingMonth(value)); };
  const calendar = ready && <FinishCalendar books={books} year={year} month={month} onMonthChange={setMonth} />;

  if (climbing !== null && climb.length > 0) return <div className="reading-block"><ClimbYear books={climb} year={year} room={climbing} onClose={() => setClimbing(null)} /></div>;
  return <div className="reading-block">
    <Sky month={openingMonth(year)}>
      <div className="relative mx-auto flex max-w-6xl items-start justify-between gap-8 px-5 pb-7 pt-12 sm:px-8 lg:min-h-[23rem] lg:pb-12">
        <div className="min-w-0 flex-1 space-y-5 lg:space-y-7">
          <div className="flex items-center justify-between gap-3 lg:justify-start lg:gap-5"><h1 className="font-display text-[1.35rem] leading-tight sm:text-3xl lg:whitespace-nowrap lg:text-[2.1rem]">Dennis’ Reading History</h1><Select value={String(year)} onValueChange={v => selectYear(Number(v))}><SelectTrigger className="h-11 w-24 shrink-0 border-foreground/35 bg-background/35 text-lg font-semibold" aria-label="Reading year"><SelectValue /></SelectTrigger><SelectContent>{years.map(y => <SelectItem key={y} value={String(y)}>{y}</SelectItem>)}</SelectContent></Select></div>
          {ready && <ReadingSummaryHeader finished={finished.length} pages={pages} average={average} goal={goal} yearOver={year < thisYear} />}
        </div>
        {ready && climb.length > 0 && <YearSpiral books={climb} toGo={toGo} onOpen={() => onScreen(document.getElementById('root')!, (from, to) => setClimbing(to - from))} className="absolute bottom-4 right-5 top-[7.1rem] w-[8.6rem] sm:right-8 lg:static lg:h-[23rem] lg:w-44 lg:shrink-0" />}
        {calendar && <div className="hidden w-[21.25rem] shrink-0 lg:block">{calendar}</div>}
      </div>
    </Sky>
    <main className="mx-auto max-w-6xl space-y-12 px-5 pb-10 pt-6 sm:px-8 lg:space-y-14 lg:pt-10">
      {status === 'loading' ? <div className="flex min-h-80 items-center justify-center gap-3 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" />Loading reading history…</div>
        : status === 'error' ? <div role="alert" className="space-y-4 py-12"><h2 className="reading-heading">Couldn't load reading history</h2><p className="text-muted-foreground">{message}</p></div> : <>
        <BookShelf title="Currently reading" books={books.filter(b => b.status === 'currently_reading')} current />
        <div className="flex justify-center lg:hidden">{calendar}</div>
        <div className="grid gap-12 lg:grid-cols-2"><BooksFinishedChart books={books} year={year} onMonthSelect={setMonth} /><PagesReadChart books={books} year={year} /></div>
        <YearMix books={books} year={year} />
        <BookShelf title={`Finished in ${year}`} books={finished} />
        <footer className="text-sm text-muted-foreground">Synced from Readwise every 6 hours{truncated && '. Notion shows a block 999 books at most, so the oldest ones are missing'}</footer>
      </>}
    </main>
  </div>;
}
