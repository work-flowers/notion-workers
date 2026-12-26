/** The space a full turn takes up across, in the same units as `scale`. */
export const SPAN = 11.6;

/** Where the climb's stack may sit, as shares of the block's height: below its top edge and above the title. */
const TOP = 0.09, BOTTOM = 0.75;
/** The space left at the sides, and between the stack and the cover. */
const EDGE = 16;

export const isWide = (width: number) => width >= 1024;
const mix = (from: number, to: number, share: number) => from + (to - from) * share;

/**
 * The climb's view of a stack `tall` so far. It starts close and draws back as the stack grows, so all of it stays in
 * view. The cover never moves: the stack keeps right of its edge, `coverSide`, as soon as it is narrow enough, which on
 * a narrow block is from the start. `share` leads to the last view, of the whole year.
 */
export function climbView(width: number, height: number, tall: number, coverSide: number, share: number) {
  const wide = isWide(width), across = width * (wide ? 0.62 : 0.5), elevation = mix(0.5, 0.3, share);
  const all = height * (BOTTOM - TOP) / (tall * Math.cos(elevation) + 11.2 * Math.sin(elevation));
  const near = Math.min(height / 11, wide ? Infinity : (width - coverSide - EDGE * 2) / SPAN), scale = Math.min(near, all);
  const half = SPAN / 2 * scale, x = Math.max(across, Math.min(width - EDGE - half, coverSide + EDGE + half));
  return {
    elevation, atHeight: tall / 2,
    scale: mix(scale, Math.min(width / SPAN, all), share),
    x: mix(x, across, share),
    y: height * mix(0.5, (TOP + BOTTOM) / 2, Math.min(1, (1 - scale / near) * 2 + share)),
  };
}
