import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { X } from 'lucide-react';
import { Sky } from '@/components/Sky';
import { BookCover } from '@/components/reading/BookCover';
import { BookDetails } from '@/components/reading/BookDetails';
import { Stars } from '@/components/reading/Stars';
import { finishDate, finishLabel, MONTHS, runningPages } from '@/lib/reading';
import { climbView, isWide } from '@/lib/climb';
import { drawSpiral, fitCanvas, prefersReducedMotion, stackBooks, STEP, type Slab } from '@/lib/spiral';
import type { ReadingBook } from '@/types/reading';

/** How far to scroll for each book, and for the pull back to the whole year at the end. */
const PER_BOOK = 90, PULL_BACK = 700;
const PER_PAGE = 0.0014;
/** The least height the climb gets, when little of the block is on screen. */
const SHORTEST = 600;
/** Covers are fetched only for the books in view, plus a few ahead. */
const COVERS_BELOW = 20, COVERS_AHEAD = 6;
/** A device that needs longer than this per frame gets a coarser picture while it moves. */
const SLOW_FRAME_MS = 24, SLOW_FRAMES = 5;

/** Keeps a small copy of the cover, so drawing it many times a second stays cheap. */
function loadCover(slab: Slab, book: ReadingBook, onReady: () => void) {
  if (slab.image !== undefined) return;
  slab.image = null;
  if (!book.cover) return;
  const image = new Image();
  image.decoding = 'async';
  image.onload = () => {
    const copy = document.createElement('canvas');
    copy.width = 160; copy.height = 240;
    copy.getContext('2d')?.drawImage(image, 0, 0, copy.width, copy.height);
    slab.image = copy;
    onReady();
  };
  image.src = book.cover;
}

/** The year from the first book to the last: scrolling climbs the spiral, which shrinks to stay in view, and ends on the year's totals. */
export function ClimbYear({ books, year, room, onClose }: { books: ReadingBook[]; year: number; /** How much of the block was on screen when this opened, which is the most it can fill. */ room: number; onClose: () => void }) {
  const tallness = Math.max(SHORTEST, Math.floor(room));
  const slabs = useMemo(() => stackBooks(books, PER_PAGE), [books]);
  const pages = useMemo(() => runningPages(books), [books]);
  const [scroller, setScroller] = useState<HTMLElement | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const count = useRef<HTMLDivElement>(null), cover = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(0);
  const [whole, setWhole] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);
  const last = books.length - 1;

  // Without preventScroll the browser would scroll the Notion page to line the panel up.
  useEffect(() => scroller?.focus({ preventScroll: true }), [scroller]);

  useEffect(() => {
    const el = canvas.current, ctx = el?.getContext('2d');
    if (!scroller || !el || !ctx) return;
    const still = prefersReducedMotion();
    let raf = 0, before = 0, slow = 0, stale = true, sharp = true;
    let at = Math.min(last, scroller.scrollTop / PER_BOOK), back = 0;
    const refresh = () => { stale = true; };
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const wantAt = Math.min(last, Math.max(0, scroller.scrollTop / PER_BOOK));
      const wantBack = Math.min(1, Math.max(0, (scroller.scrollTop - last * PER_BOOK) / PULL_BACK));
      const goalAt = still ? Math.round(wantAt) : wantAt, goalBack = still ? Math.round(wantBack) : wantBack;
      const moving = at !== goalAt || back !== goalBack;
      if (!moving && !stale && sharp) { before = 0; return; }
      if (moving && before) slow = now - before > SLOW_FRAME_MS ? slow + 1 : slow < SLOW_FRAMES ? 0 : slow;
      before = now;
      const ease = (from: number, to: number, rate: number) => still || Math.abs(to - from) < 0.002 ? to : from + (to - from) * rate;
      at = ease(at, goalAt, 0.16); back = ease(back, goalBack, 0.12);
      stale = false; sharp = !moving || slow < SLOW_FRAMES;
      const top = Math.round(at), below = Math.floor(at), share = back * back * (3 - 2 * back);
      setCurrent(top); setWhole(share > 0.5);
      for (let i = Math.max(0, top - COVERS_BELOW); i <= Math.min(last, top + COVERS_AHEAD); i++) loadCover(slabs[i], books[i], refresh);
      const { ratio, width, height } = fitCanvas(el, sharp ? 2 : 1);
      // The cover makes way for the stack: beside the number, or smaller and under it where the block is narrow.
      const number = count.current!.getBoundingClientRect(), box = el.getBoundingClientRect(), art = cover.current!;
      const beside = isWide(width), small = beside ? 1 : 0.62, foot = art.offsetTop + art.offsetHeight;
      const left = number.left - box.left + (beside ? number.width + 28 : 0), under = beside ? art.offsetTop : number.bottom - box.top + 20;
      const next = slabs[Math.min(last, below + 1)], tall = slabs[below].y + slabs[below].thick + (at - below) * next.thick;
      const { away, ...view } = climbView(width, height, tall, foot, Math.max(number.right - box.left, left + art.offsetWidth * small), share);
      art.style.translate = `${Math.min(0, left - art.offsetLeft) * away}px ${(under - art.offsetTop) * away}px`;
      art.style.scale = `${1 - (1 - small) * away}`;
      drawSpiral(ctx, slabs.slice(0, top + 1), { yaw: Math.PI / 2 - at * STEP + 0.42, ...view }, ratio);
    };
    raf = requestAnimationFrame(frame);
    window.addEventListener('resize', refresh);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', refresh); };
  }, [scroller, slabs, books, last]);

  const onKeyDown = (event: KeyboardEvent) => {
    if (!scroller || openId !== null) return;
    if (event.key === 'Escape') { event.preventDefault(); onClose(); return; }
    const to = { ArrowDown: current + 1, ArrowUp: whole ? last : current - 1, PageDown: current + 10, PageUp: current - 10, Home: 0, End: last + 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    scroller.scrollTop = to > last ? last * PER_BOOK + PULL_BACK : Math.max(0, to) * PER_BOOK;
  };

  const shown = Math.min(current, last), book = books[shown];
  const month = Number(finishDate(book.finished_reading_at)?.slice(5, 7));
  const hidden = whole ? 'invisible opacity-0' : '';
  return <>
    <section ref={setScroller} tabIndex={0} aria-label={`${year}, book by book`} onKeyDown={onKeyDown} className="overflow-y-auto outline-none [scrollbar-width:none]" style={{ height: tallness }}>
      <div style={{ height: tallness + last * PER_BOOK + PULL_BACK }}><div className="sticky top-0 overflow-hidden" style={{ height: tallness }}>
        <Sky month={month} className="h-full [&>div]:h-full">
          <canvas ref={canvas} aria-hidden="true" className="absolute inset-0 h-full w-full" />
          <div aria-hidden="true" className="absolute inset-x-0 bottom-0 h-64 bg-gradient-to-t from-background via-background/70 to-transparent" />
          <div className="absolute inset-x-0 top-0 mx-auto flex max-w-6xl items-start justify-between p-5 pt-12 sm:px-8">
            <div ref={count} className={hidden}>
              <p className="font-display text-[5.5rem] leading-[.8] lg:text-[9rem]"><span className="sr-only">Book </span>{shown + 1}</p>
              <p className="mt-3 text-lg font-semibold">{MONTHS[month - 1]}</p>
              <p>{pages[shown].toLocaleString()} pages</p>
            </div>
            <button type="button" onClick={onClose} aria-label="Close" className="z-10 flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-background/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><X className="h-5 w-5" /></button>
          </div>
          <div ref={cover} aria-hidden="true" className={`${hidden} absolute left-[47%] top-[10%] w-36 origin-top-left transition-opacity sm:w-40 lg:left-[34%] lg:top-[14%] lg:w-48`}><BookCover key={book.id} book={book} /></div>
          <div className="absolute inset-x-0 bottom-0 mx-auto flex max-w-6xl items-end justify-between gap-4 p-5 pb-8 sm:px-8">
            <div aria-live="polite" className="min-w-0">{whole ? <>
              <h2 className="font-display text-5xl leading-tight lg:text-7xl">{books.length} {books.length === 1 ? 'book' : 'books'}</h2>
              <p className="mt-1 text-lg">{pages[last].toLocaleString()} pages, in the order they were finished</p>
            </> : <>
              {shown === 0 && <p className="mb-2 font-semibold">Scroll to climb</p>}
              <h2 className="line-clamp-2 break-words pb-1 font-display text-[min(2rem,8vw)] leading-tight lg:text-5xl">{book.title}</h2>
              {book.author && <p className="mt-1 text-lg text-muted-foreground">{book.author}</p>}
              <p className="mt-2 flex items-center gap-3">{finishLabel(book.finished_reading_at, 'long')}{book.rating !== null && <Stars rating={book.rating} size={17} />}</p>
            </>}</div>
            {!whole && <button type="button" onClick={() => setOpenId(book.id)} className="h-11 shrink-0 rounded-full border border-foreground/50 bg-background/40 px-5 font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Details</button>}
          </div>
        </Sky>
      </div></div>
    </section>
    <BookDetails books={books} id={openId} onClose={() => setOpenId(null)} />
  </>;
}
