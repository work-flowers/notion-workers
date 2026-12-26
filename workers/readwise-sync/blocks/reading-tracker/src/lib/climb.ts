/** The space a full turn takes up across, in the same units as `scale`. */
export const SPAN = 11.6;

/** Where the climb's stack may sit, as shares of the block's height: below its top edge and above the title. */
const TOP = 0.09, BOTTOM = 0.75;
/** The space left at the sides, and between the stack and the cover. */
const EDGE = 16;

export const isWide = (width: number) => width >= 1024;
const mix = (from: number, to: number, share: number) => from + (to - from) * share;
const clamp = (share: number) => Math.min(1, Math.max(0, share));

/**
 * The climb's view of a stack `tall` so far. It starts close and draws back as the stack grows, so all of it stays in
 * view. The cover starts above the stack, down to `coverFoot`, and makes way as `away` goes from 0 to 1, until it and
 * the number end at `coverSide`. `share` leads to the last view, of the whole year.
 */
export function climbView(width: number, height: number, tall: number, coverFoot: number, coverSide: number, share: number) {
  const wide = isWide(width), across = width * (wide ? 0.62 : 0.5), elevation = mix(0.5, 0.3, share);
  const fit = (room: number) => room / (tall * Math.cos(elevation) + 11.2 * Math.sin(elevation));
  const all = fit(height * (BOTTOM - TOP)), middle = height * (TOP + BOTTOM) / 2;
  let scale: number, away: number, start = height / 2;
  if (wide) {
    const near = height / 11;
    scale = Math.min(near, all);
    away = clamp((1 - scale / near) * 2);
  } else {
    // There is no room beside the cover for a close view, so the stack stays under it until it is as small as it would be beside it.
    const under = Math.min(width / 10.4, height / 11, fit(height * BOTTOM - coverFoot - EDGE));
    const beside = Math.min((width - coverSide - EDGE * 2) / SPAN, all);
    scale = Math.max(under, beside);
    away = clamp((1 - under / beside) * 4);
    // A little high, since the first few books are at the front of the spiral, which is the low side.
    start = (coverFoot + EDGE + height * BOTTOM) / 2 - height * 0.04;
  }
  const half = SPAN / 2 * scale, clear = Math.max(across, Math.min(width - EDGE - half, coverSide + EDGE + half));
  return {
    away, elevation, atHeight: tall / 2,
    scale: mix(scale, Math.min(width / SPAN, all), share),
    x: mix(mix(across, clear, wide ? 1 : away), across, share),
    y: mix(mix(start, middle, away), middle, share),
  };
}
