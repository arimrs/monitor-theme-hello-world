export type ScreenPoint = { x: number; y: number }
export type LabelBox = ScreenPoint & { width: number; height: number }

export const dotBox = ({ x, y }: ScreenPoint, radius: number): LabelBox => ({
  x: x - radius,
  y: y - radius,
  width: radius * 2,
  height: radius * 2,
})

const overlaps = (a: LabelBox, b: LabelBox, gap: number) =>
  a.x < b.x + b.width + gap && a.x + a.width + gap > b.x &&
  a.y < b.y + b.height + gap && a.y + a.height + gap > b.y

export function clearSpace(box: LabelBox, occupied: LabelBox[], gap = 6) {
  return occupied.every((other) => !overlaps(box, other, gap))
}

export function placeLabel(
  size: Pick<LabelBox, 'width' | 'height'>,
  candidates: ScreenPoint[],
  safe: LabelBox,
  labelled: LabelBox[],
  accepts?: (box: LabelBox) => boolean,
  gap = 6,
) {
  if (size.width > safe.width || size.height > safe.height) return
  for (const { x, y } of candidates) {
    const box = {
      ...size,
      x: Math.max(safe.x, Math.min(safe.x + safe.width - size.width, Math.round(x))),
      y: Math.max(safe.y, Math.min(safe.y + safe.height - size.height, Math.round(y))),
    }
    if (!clearSpace(box, labelled, gap) || (accepts && !accepts(box))) continue
    labelled.push(box)
    return box
  }
}

export function waypointCandidates({ x, y }: ScreenPoint, width: number, height: number) {
  return [10, 24, 38].flatMap((gap) => [
    { x: x - width / 2, y: y - height - gap },
    { x: x - width / 2, y: y + gap },
    { x: x + gap, y: y - height / 2 },
    { x: x - width - gap, y: y - height / 2 },
  ])
}

export function popCandidates({ x, y }: ScreenPoint, width: number, height: number, rightFirst: boolean) {
  return [20, 40].flatMap((gap) => {
    const sides = [x + gap, x - width - gap]
    if (!rightFirst) sides.reverse()
    return [0, 28, -28, 56, -56, 84, -84].flatMap((dy) =>
      sides.map((left) => ({ x: left, y: y + dy - height / 2 })),
    )
  })
}

// Test the visible polyline segments, including the space between sampled vertices.
export function clearsRoute(box: LabelBox, points: readonly (ScreenPoint | null)[], padding: number) {
  const left = box.x - padding
  const right = box.x + box.width + padding
  const top = box.y - padding
  const bottom = box.y + box.height + padding
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]
    const b = points[i]
    if (!a || !b) continue
    if ((a.x < left && b.x < left) || (a.x > right && b.x > right) ||
      (a.y < top && b.y < top) || (a.y > bottom && b.y > bottom)) continue
    const dx = b.x - a.x
    if (!dx) return false
    const start = Math.max(0, Math.min((left - a.x) / dx, (right - a.x) / dx))
    const end = Math.min(1, Math.max((left - a.x) / dx, (right - a.x) / dx))
    const y1 = a.y + (b.y - a.y) * start
    const y2 = a.y + (b.y - a.y) * end
    if (Math.min(y1, y2) <= bottom && Math.max(y1, y2) >= top) return false
  }
  return true
}

export function arcLabelCandidates(
  points: { point: ScreenPoint; normal: ScreenPoint }[],
  width: number,
  height: number,
  offsets: number[],
) {
  if (!points.length) return []
  return [0.5, 0.36, 0.64, 0.25, 0.75].flatMap((fraction) => {
    const { point, normal } = points[Math.round((points.length - 1) * fraction)]
    return offsets.map((offset) => ({
      x: point.x + normal.x * offset - width / 2,
      y: point.y + normal.y * offset - height / 2,
    }))
  })
}
