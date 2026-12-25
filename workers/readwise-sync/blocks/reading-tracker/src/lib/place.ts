/** Top edge for a panel centred on `y`, kept between `from` and `to` (the part on screen). Its top wins if it can't fit. */
export function placeNear(y: number, height: number, from: number, to: number, gap: number) {
  return Math.round(Math.max(from + gap, Math.min(y - height / 2, to - height - gap)));
}

/** The part of `el` on screen, in page pixels. An observer is the one way a frame can see how its host page clips it. */
export function onScreen(el: Element, use: (from: number, to: number) => void) {
  const observer = new IntersectionObserver(([entry]) => {
    observer.disconnect();
    const { top, bottom } = entry.intersectionRect;
    if (bottom > top) use(top + window.scrollY, bottom + window.scrollY);
  });
  observer.observe(el);
  return () => observer.disconnect();
}
