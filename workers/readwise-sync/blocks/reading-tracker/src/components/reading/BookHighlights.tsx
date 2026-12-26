import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DialogTitle } from '@/components/ui/dialog';
import { Sky } from '@/components/Sky';
import { BookCover } from '@/components/reading/BookCover';
import { marks, nearest, type BookHighlight } from '@/lib/highlights';
import type { ReadingBook } from '@/types/reading';

/** The book's highlights: its page edge with a mark for each one, and the passage at the chosen mark. */
export function BookHighlights({ book, highlights, month, height, onBack }: { book: ReadingBook; highlights: BookHighlight[]; month: number; height: number; onBack: () => void }) {
  const [chosen, setChosen] = useState(0);
  const passage = useRef<HTMLDivElement>(null);
  const edge = useRef<HTMLDivElement>(null);
  const positions = useMemo(() => marks(highlights), [highlights]);
  const last = highlights.length - 1;
  const index = Math.min(chosen, last);
  // Thinner in a heavily marked book, so the gaps still show.
  const stroke = Math.max(1, Math.min(4, 200 / highlights.length));
  const { text, note } = highlights[index];
  const go = (to: number) => setChosen(Math.max(0, Math.min(last, to)));
  // The button that opened this view is gone, so the keyboard starts on the page edge, or on the passage when it is the only one.
  useEffect(() => (edge.current ?? passage.current)?.focus({ preventScroll: true }), []);
  useEffect(() => { if (passage.current) passage.current.scrollTop = 0; }, [index]);

  const scrub = (event: PointerEvent<HTMLDivElement>) => {
    if (event.type === 'pointermove' && !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const box = event.currentTarget.getBoundingClientRect();
    setChosen(nearest(positions, (event.clientX - box.left) / box.width));
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const to = { ArrowRight: index + 1, ArrowUp: index + 1, ArrowLeft: index - 1, ArrowDown: index - 1, Home: 0, End: last }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    go(to);
  };

  return <div className="flex flex-col" style={{ height: Math.max(height, 440) }}>
    <Sky month={month} className="shrink-0">
      <div className="flex items-center gap-4 px-6 pb-5 pr-16 pt-5">
        <div className="w-14 shrink-0"><BookCover book={book} /></div>
        <div className="min-w-0"><DialogTitle className="line-clamp-2 break-words font-display text-xl font-normal leading-tight">{book.title}</DialogTitle><button type="button" onClick={onBack} className="mt-1 flex min-h-8 items-center gap-1.5 rounded-sm text-base font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"><ArrowLeft className="h-4 w-4" />Book details</button></div>
      </div>
    </Sky>
    {last > 0 && <div className="shrink-0 px-6 pt-5">
      <div ref={edge} role="slider" tabIndex={0} aria-label="Highlights through the book" aria-valuemin={1} aria-valuemax={last + 1} aria-valuenow={index + 1} aria-valuetext={`Highlight ${index + 1} of ${last + 1}`}
        className="reading-fore-edge" onKeyDown={onKeyDown} onPointerMove={scrub}
        onPointerDown={event => { event.currentTarget.setPointerCapture(event.pointerId); scrub(event); }}>
        {positions.map((p, i) => <span key={highlights[i].id} aria-hidden="true" className="reading-mark" style={{ left: `${p * 100}%`, width: stroke }} />)}
        <span aria-hidden="true" className="reading-mark-chosen" style={{ left: `${positions[index] * 100}%` }} />
      </div>
      <div aria-hidden="true" className="mt-2 flex justify-between text-sm text-muted-foreground"><span>Start of the book</span><span>Last highlight</span></div>
    </div>}
    <div ref={passage} tabIndex={0} className="reading-passage mx-6 mt-3 last:my-6 min-h-0 flex-1 overflow-y-auto rounded-md bg-paper px-5 py-5 text-background outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background">
      <p key={highlights[index].id} className={`break-words ${text.length < 260 ? 'text-[1.35rem]' : 'text-[1.15rem]'}`}><mark>{text}</mark></p>
      {note && <p className="mt-4 whitespace-pre-line break-words border-t border-paper-muted/40 pt-3 text-base"><span className="block text-sm text-paper-muted">Dennis’ note</span>{note}</p>}
    </div>
    {last > 0 && <div className="flex shrink-0 items-center justify-between px-6 py-4">
      <Button variant="secondary" size="icon" className="h-11 w-11" aria-label="Previous highlight" disabled={index === 0} onClick={() => go(index - 1)}><ChevronLeft className="!size-5" /></Button>
      <p aria-live="polite" className="text-base font-semibold">{index + 1} of {last + 1}</p>
      <Button variant="secondary" size="icon" className="h-11 w-11" aria-label="Next highlight" disabled={index === last} onClick={() => go(index + 1)}><ChevronRight className="!size-5" /></Button>
    </div>}
  </div>;
}
