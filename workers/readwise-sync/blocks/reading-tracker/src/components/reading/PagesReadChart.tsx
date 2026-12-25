import { useState } from 'react';
import { ChartFrame, Columns, SolidBar, type Period } from '@/components/reading/ChartFrame';
import { monthlyPagesRead, MONTHS, yearlyPagesRead } from '@/lib/reading';
import type { ReadingBook } from '@/types/reading';

const short = (pages: number) => pages >= 9950 ? `${Math.round(pages / 1000)}k` : pages >= 1000 ? `${(pages / 1000).toFixed(1)}k` : String(pages);

export function PagesReadChart({ books, year }: { books: ReadingBook[]; year: number }) {
  const [period, setPeriod] = useState<Period>('monthly');
  return <ChartFrame id="pages-heading" title="Pages read" period={period} onPeriodChange={setPeriod} year={year} unit="Pages">
    <Columns columns={period === 'monthly' ? monthlyPagesRead(books, year).map((m, i) => ({
      name: m.name, value: m.pages, label: short(m.pages), previous: m.previous, bar: <SolidBar />,
      description: `${MONTHS[i]}: ${m.pages.toLocaleString()} pages, ${m.previous.toLocaleString()} in ${year - 1}`,
    })) : yearlyPagesRead(books, year).map(y => ({
      name: y.name, value: y.pages, label: short(y.pages), bar: <SolidBar />, description: `${y.name}: ${y.pages.toLocaleString()} pages`,
    }))} />
  </ChartFrame>;
}
