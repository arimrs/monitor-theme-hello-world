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

export function clearSpace(box: LabelBox, occupied: LabelBox[], gap = 2) {
  return occupied.every((other) => !overlaps(box, other, gap))
}

export function placeLabel(
  size: Pick<LabelBox, 'width' | 'height'>,
  candidates: ScreenPoint[],
  safe: LabelBox,
  labelled: LabelBox[],
) {
  if (size.width > safe.width || size.height > safe.height) return
  for (const { x, y } of candidates) {
    const box = {
      ...size,
      x: Math.max(safe.x, Math.min(safe.x + safe.width - size.width, Math.round(x))),
      y: Math.max(safe.y, Math.min(safe.y + safe.height - size.height, Math.round(y))),
    }
    if (!clearSpace(box, labelled)) continue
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
  const sides = [x + 17, x - width - 17]
  if (!rightFirst) sides.reverse()
  return [0, 26, -26, 52, -52, 78, -78].flatMap((dy) =>
    sides.map((left) => ({ x: left, y: y + dy - height / 2 })),
  )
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
