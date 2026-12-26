import { useEffect, useMemo, useRef } from 'react';
import { ArrowUp } from 'lucide-react';
import { SPAN } from '@/lib/climb';
import { drawSpiral, fitCanvas, prefersReducedMotion, stackBooks, stackHeight } from '@/lib/spiral';
import type { ReadingBook } from '@/types/reading';

const TURN_MS = 2600, ELEVATION = 0.36, PER_PAGE = 0.00092;

/** The whole year as one spiral, coloured by genre. It makes one slow turn, then stays still. Opens the climb. */
export function YearSpiral({ books, toGo, onOpen, className = '' }: { books: ReadingBook[]; toGo: number; onOpen: () => void; className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const slabs = useMemo(() => stackBooks(books, PER_PAGE, toGo), [books, toGo]);
  useEffect(() => {
    const el = canvas.current, ctx = el?.getContext('2d');
    if (!el || !ctx) return;
    let raf = 0, begun = 0, turned = prefersReducedMotion() ? 1 : 0;
    const paint = () => {
      const { ratio, width, height } = fitCanvas(el);
      if (!width || !height) return;
      const scale = Math.min(width / SPAN, height / (stackHeight(slabs) * Math.cos(ELEVATION) + 11.2 * Math.sin(ELEVATION)));
      drawSpiral(ctx, slabs, {
        yaw: Math.PI / 2 + 0.5 - (1 - turned) ** 3 * 3, elevation: ELEVATION, scale,
        x: width / 2, y: height - 5.5 * Math.sin(ELEVATION) * scale - 2, atHeight: 0,
      }, ratio);
    };
    const frame = (now: number) => {
      begun ||= now;
      turned = Math.min(1, (now - begun) / TURN_MS);
      paint();
      if (turned < 1) raf = requestAnimationFrame(frame);
    };
    if (turned < 1) raf = requestAnimationFrame(frame); else paint();
    const resized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(paint);
    resized?.observe(el);
    return () => { cancelAnimationFrame(raf); resized?.disconnect(); };
  }, [slabs]);
  return <button type="button" onClick={onOpen} className={`group flex flex-col rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${className}`}>
    <canvas ref={canvas} aria-hidden="true" className="block min-h-0 w-full flex-1" />
    <span className="flex h-8 shrink-0 items-center justify-center gap-1 self-center whitespace-nowrap font-semibold underline-offset-4 group-hover:underline"><ArrowUp aria-hidden="true" className="h-4 w-4" />Climb the year</span>
  </button>;
}
