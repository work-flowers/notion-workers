import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { ArrowLeft } from 'lucide-react';
import { DialogTitle } from '@/components/ui/dialog';
import { Sky } from '@/components/Sky';
import { BookCover } from '@/components/reading/BookCover';
import { marks, nearest, type BookHighlight } from '@/lib/highlights';
import type { ReadingBook } from '@/types/reading';

/** All of a book's highlights on one scrolling page. Above it, the book's page edge has a mark for each one, to see where they fall and jump between them. */
export function BookHighlights({ book, highlights, month, height, onBack }: { book: ReadingBook; highlights: BookHighlight[]; month: number; height: number; onBack: () => void }) {
  const [chosen, setChosen] = useState(0);
  const page = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLOListElement>(null);
  // Where the last jump left the page. Near the end it can't scroll far enough to bring the chosen passage to the top, so that scroll mustn't pick another.
  const jumped = useRef(-1);
  const positions = useMemo(() => marks(highlights), [highlights]);
  const last = highlights.length - 1;
  const index = Math.min(chosen, last);
  // Thinner in a heavily marked book, so the gaps still show.
  const stroke = Math.max(1, Math.min(4, 200 / highlights.length));
  // The button that opened this view is gone, so the keyboard starts on the page, where arrows and Page Down scroll.
  useEffect(() => page.current?.focus({ preventScroll: true }), []);

  const tops = () => [...list.current!.children].map(item => (item as HTMLElement).offsetTop - list.current!.offsetTop);
  const jump = (to: number) => {
    const i = Math.max(0, Math.min(last, to));
    page.current!.scrollTop = tops()[i];
    jumped.current = page.current!.scrollTop;
    setChosen(i);
  };
  const onScroll = () => {
    const { scrollTop, scrollHeight, clientHeight } = page.current!;
    if (scrollTop === jumped.current) return;
    jumped.current = -1;
    setChosen(scrollTop + clientHeight >= scrollHeight - 1 ? last : Math.max(0, tops().filter(top => top <= scrollTop + 40).length - 1));
  };
  const scrub = (event: PointerEvent<HTMLDivElement>) => {
    if (event.type === 'pointermove' && !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const box = event.currentTarget.getBoundingClientRect();
    jump(nearest(positions, (event.clientX - box.left) / box.width));
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const to = { ArrowRight: index + 1, ArrowUp: index + 1, ArrowLeft: index - 1, ArrowDown: index - 1, Home: 0, End: last }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    jump(to);
  };

  return <div className="flex flex-col" style={last > 0 ? { height: Math.max(height, 440) } : { maxHeight: Math.max(height, 440) }}>
    <Sky month={month} className="shrink-0">
      <div className="flex items-center gap-4 px-6 pb-5 pr-16 pt-5">
        <div className="w-14 shrink-0"><BookCover book={book} /></div>
        <div className="min-w-0"><DialogTitle className="line-clamp-2 break-words font-display text-xl font-normal leading-tight">{book.title}</DialogTitle><button type="button" onClick={onBack} className="mt-1 flex min-h-8 items-center gap-1.5 rounded-sm text-base font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"><ArrowLeft className="h-4 w-4" />Book details</button></div>
      </div>
    </Sky>
    {last > 0 && <div className="shrink-0 px-6 pt-5">
      <div role="slider" tabIndex={0} aria-label="Highlights through the book" aria-valuemin={1} aria-valuemax={last + 1} aria-valuenow={index + 1} aria-valuetext={`Highlight ${index + 1} of ${last + 1}`}
        className="reading-fore-edge" onKeyDown={onKeyDown} onPointerMove={scrub}
        onPointerDown={event => { event.currentTarget.setPointerCapture(event.pointerId); scrub(event); }}>
        {positions.map((p, i) => <span key={highlights[i].id} aria-hidden="true" className="reading-mark" style={{ left: `${p * 100}%`, width: stroke }} />)}
        <span aria-hidden="true" className="reading-mark-chosen" style={{ left: `${positions[index] * 100}%` }} />
      </div>
      <div aria-hidden="true" className="mt-2 flex justify-between text-sm text-muted-foreground"><span>Start of the book</span><span className="font-semibold text-foreground">{index + 1} of {last + 1}</span><span>Last highlight</span></div>
    </div>}
    <div ref={page} tabIndex={0} role="region" aria-label="Highlights" onScroll={onScroll} className={`reading-passage m-6 ${last > 0 ? 'mt-3' : ''} min-h-0 flex-1 overflow-y-auto rounded-md bg-paper px-5 py-5 text-background outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background`}>
      <ol ref={list} className="space-y-7">
        {highlights.map(({ id, text, note, heading }) => <li key={id}>
          {heading ? <h3 className="break-words font-display text-xl">{text}</h3> : <p className="whitespace-pre-line break-words text-[1.15rem]"><mark>{text}</mark></p>}
          {note && <p className="mt-2.5 whitespace-pre-line break-words border-l-2 border-paper-muted/40 pl-3 text-base"><span className="block text-sm text-paper-muted">Dennis’ note</span>{note}</p>}
        </li>)}
      </ol>
    </div>
  </div>;
}
