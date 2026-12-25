import { Stars } from '@/components/reading/Stars';
import { finishLabel } from '@/lib/reading';
import type { ReadingBook } from '@/types/reading';

/** A plain list of books for popovers, where every title is readable and easy to tap. */
export function BookList({ books, onSelect }: { books: ReadingBook[]; onSelect: (id: number) => void }) {
  return <ul className="max-h-80 overflow-y-auto">{books.map(b => <li key={b.id}>
    <button type="button" onClick={() => onSelect(b.id)} className="flex min-h-11 w-full flex-col justify-center rounded-md px-3 py-2 text-left hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
      <span className="break-words text-base font-semibold leading-tight">{b.title}</span>
      <span className="mt-0.5 flex items-center gap-2 text-sm text-muted-foreground">{finishLabel(b.finished_reading_at)}{b.rating !== null && <Stars rating={b.rating} size={11} />}</span>
    </button>
  </li>)}</ul>;
}
