import { useState } from 'react';
import { ChartFrame, Columns, SolidBar, type Period } from '@/components/reading/ChartFrame';
import { genreColor } from '@/lib/genre-colors';
import { finishedByMonth, genreOf, monthlyCompletions, MONTHS, yearlyCompletions } from '@/lib/reading';
import type { ReadingBook } from '@/types/reading';

const count = (n: number) => `${n} ${n === 1 ? 'book' : 'books'}`;

/** One block per book, stacked in the order they were finished. */
function Blocks({ books }: { books: ReadingBook[] }) {
  return <span className="flex h-full flex-col-reverse">{books.map(b => <span key={b.id} className="min-h-0 flex-1 pt-[2.5px]"><span className="block h-full rounded-[1.5px]" style={{ background: genreColor(genreOf(b)).fill }} /></span>)}</span>;
}

export function BooksFinishedChart({ books, year, onMonthSelect }: { books: ReadingBook[]; year: number; onMonthSelect: (month: number) => void }) {
  const [period, setPeriod] = useState<Period>('monthly');
  const byMonth = finishedByMonth(books, year);
  return <ChartFrame id="finished-heading" title="Books finished" period={period} onPeriodChange={setPeriod} year={year} unit="One book">
    <Columns columns={period === 'monthly' ? monthlyCompletions(books, year).map((m, i) => ({
      name: m.name, value: m.books, label: String(m.books), previous: m.previous, bar: <Blocks books={byMonth[i]} />,
      description: `${MONTHS[i]}: ${count(m.books)}, ${m.previous} in ${year - 1}. Show in calendar`, onClick: () => onMonthSelect(i + 1),
    })) : yearlyCompletions(books, year).map(y => ({
      name: y.name, value: y.books, label: String(y.books), bar: <SolidBar />, description: `${y.name}: ${count(y.books)}`,
    }))} />
  </ChartFrame>;
}
