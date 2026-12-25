/** Top edge for a panel centred on `y`, kept inside a block `room` px tall. */
export function placeNear(y: number, height: number, room: number, gap: number) {
  return Math.round(Math.max(gap, Math.min(y - height / 2, room - height - gap)));
}
