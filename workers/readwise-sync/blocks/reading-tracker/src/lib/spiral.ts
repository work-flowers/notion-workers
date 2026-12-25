import { genreColor } from '@/lib/genre-colors';
import { genreOf } from '@/lib/reading';
import type { ReadingBook } from '@/types/reading';

// A year's books stacked around a spiral on a plain 2D canvas. There is no perspective, so every face of a book
// is a parallelogram that one canvas transform can draw, and no 3D library is needed.

/** The turn between one book and the next, in radians. */
export const STEP = 0.36;
const RADIUS = 4.3, COVER_WIDTH = 1.5, COVER_HEIGHT = 2.25;
const UNKNOWN_PAGES = 220, GOAL_PAGES = 300, THINNEST = 0.1;
/** The space a full turn takes up across, in the same units as `scale`. */
export const SPAN = 11.6;

export interface Slab {
  thick: number; y: number; angle: number; tilt: number; color: string;
  /** A book still to be read, drawn as a dashed outline. */
  toGo?: boolean;
  image?: CanvasImageSource | null;
}

export interface SpiralView { yaw: number; elevation: number; scale: number; x: number; y: number; atHeight: number }

/** Each book lies flat on the one before it, as thick as its page count, followed by outlines for books still to go. */
export function stackBooks(books: ReadingBook[], perPage: number, toGo = 0): Slab[] {
  let y = 0;
  const add = (index: number, thick: number, rest: Pick<Slab, 'color' | 'tilt' | 'toGo'>): Slab => {
    const slab = { thick, y, angle: Math.PI / 2 - index * STEP, ...rest };
    y += thick;
    return slab;
  };
  return [
    ...books.map((book, i) => add(i, Math.max(THINNEST, (book.pages && book.pages > 0 ? book.pages : UNKNOWN_PAGES) * perPage), {
      color: genreColor(genreOf(book)).fill, tilt: ((i * 37 % 11) / 11 - 0.5) * 0.12,
    })),
    ...Array.from({ length: Math.max(0, toGo) }, (_, i) => add(books.length + i, GOAL_PAGES * perPage, { color: '', tilt: 0, toGo: true })),
  ];
}

export function stackHeight(slabs: Slab[]) {
  const top = slabs[slabs.length - 1];
  return top ? top.y + top.thick : 0;
}

const shade = (hex: string, k: number) => `rgb(${[1, 3, 5].map(i => Math.round(Math.min(255, parseInt(hex.slice(i, i + 2), 16) * k))).join(',')})`;

/** Draws the slabs from the bottom up, so each book covers the ones beneath it. */
export function drawSpiral(ctx: CanvasRenderingContext2D, slabs: Slab[], view: SpiralView, ratio: number) {
  const sinE = Math.sin(view.elevation), cosE = Math.cos(view.elevation), cosY = Math.cos(view.yaw), sinY = Math.sin(view.yaw);
  const k = view.scale * ratio, height = ctx.canvas.height;
  const screenX = (x: number, z: number) => (x * sinY - z * cosY) * k;
  const screenY = (x: number, y: number, z: number) => ((x * cosY + z * sinY) * sinE - y * cosE) * k;
  const light = (nx: number, nz: number) => 0.62 + 0.3 * Math.max(0, nx * Math.cos(view.yaw + 0.7) + nz * Math.sin(view.yaw + 0.7));
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, ctx.canvas.width, height);
  for (const slab of slabs) {
    const cos = Math.cos(slab.angle), sin = Math.sin(slab.angle);
    const middleX = view.x * ratio + screenX(cos * RADIUS, sin * RADIUS);
    const middleY = view.y * ratio + screenY(cos * RADIUS, slab.y - view.atHeight, sin * RADIUS);
    if (middleY < -4 * k || middleY > height + 4 * k) continue;
    // "Across" runs along the width of the cover and "out" along its height, away from the middle of the spiral.
    const turn = Math.atan2(cos, sin) + slab.tilt;
    const acrossX = Math.cos(turn), acrossZ = -Math.sin(turn), outX = Math.sin(turn), outZ = Math.cos(turn);
    const ax = screenX(acrossX, acrossZ) * COVER_WIDTH, ay = screenY(acrossX, 0, acrossZ) * COVER_WIDTH;
    const bx = screenX(outX, outZ) * COVER_HEIGHT, by = screenY(outX, 0, outZ) * COVER_HEIGHT;
    const up = -slab.thick * cosE * k, x0 = middleX - ax / 2 - bx / 2, y0 = middleY - ay / 2 - by / 2;
    if (slab.toGo) {
      ctx.setTransform(1, 0, 0, 1, 0, up);
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x0 + ax, y0 + ay); ctx.lineTo(x0 + ax + bx, y0 + ay + by); ctx.lineTo(x0 + bx, y0 + by); ctx.closePath();
      ctx.fillStyle = 'rgba(246,239,226,.34)'; ctx.fill();
      ctx.strokeStyle = '#f6efe2'; ctx.lineWidth = 1.6 * ratio; ctx.setLineDash([2.5 * ratio, 2 * ratio]); ctx.stroke(); ctx.setLineDash([]);
      continue;
    }
    // A shadow that falls only on books already drawn, never on the sky.
    ctx.globalCompositeOperation = 'source-atop';
    ctx.setTransform(ax, ay, bx, by, x0 + 0.12 * k, y0 + 0.16 * k);
    ctx.fillStyle = 'rgba(8,8,30,.3)'; ctx.fillRect(-0.08, -0.05, 1.16, 1.1);
    ctx.globalCompositeOperation = 'source-over';
    const side = (x: number, y: number, dx: number, dy: number, lit: number, pages: boolean) => {
      ctx.setTransform(dx, dy, 0, -up, x, y + up);
      ctx.fillStyle = shade(slab.color, lit); ctx.fillRect(0, 0, 1, 1);
      if (pages) { ctx.fillStyle = shade('#f1e7d0', lit + 0.06); ctx.fillRect(0, 0.13, 1, 0.74); }
    };
    // Only the two sides that face the viewer. The spine is the one side without page edges.
    if (acrossX * cosY + acrossZ * sinY > 0) side(x0 + ax, y0 + ay, bx, by, light(acrossX, acrossZ), true);
    else side(x0, y0, bx, by, light(-acrossX, -acrossZ), false);
    if (outX * cosY + outZ * sinY > 0) side(x0 + bx, y0 + by, ax, ay, light(outX, outZ), true);
    else side(x0, y0, ax, ay, light(-outX, -outZ), true);
    ctx.setTransform(ax, ay, bx, by, x0, y0 + up);
    if (slab.image) ctx.drawImage(slab.image, 0, 0, 1, 1);
    else {
      ctx.fillStyle = slab.color; ctx.fillRect(0, 0, 1, 1);
      ctx.fillStyle = 'rgba(255,255,255,.28)'; ctx.fillRect(0.16, 0.16, 0.68, 0.07); ctx.fillRect(0.16, 0.28, 0.42, 0.05);
    }
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

/** Matches the canvas to its box at up to `sharpest` pixels per point, and returns the ratio with the box size. */
export function fitCanvas(canvas: HTMLCanvasElement, sharpest = 2) {
  const ratio = Math.min(sharpest, window.devicePixelRatio || 1), width = canvas.clientWidth, height = canvas.clientHeight;
  const w = Math.round(width * ratio), h = Math.round(height * ratio);
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  return { ratio, width, height };
}

export const prefersReducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
