import { getStroke } from 'perfect-freehand'

export type Brush = 'line' | 'rect' | 'ellipse' | 'arrow' | 'pen'
export type LineStyle = 'solid' | 'dashed' | 'dotted'
export type Paint = { size: number; color: string; fill?: string | null; dash?: LineStyle }
export function dashPattern({ size, dash }: Paint) {
  return dash === 'dashed' ? [size * 3, size * 2] : dash === 'dotted' ? [.01, size * 2] : []
}
export type Mark = Paint & { points: number[][]; brush?: Brush }

// Preview and replay use the same outline, including the nib taper.
export function trace({ points, size, brush }: Mark) {
  if (!points.length) return ''
  if (brush === 'ellipse' && points.length === 2) {
    const [[x, y], [u, v]] = points
    const rx = Math.abs(u - x) / 2, ry = Math.abs(v - y) / 2, cy = (y + v) / 2
    return 'M' + x + ' ' + cy + 'A' + rx + ' ' + ry + ' 0 1 0 ' + u + ' ' + cy +
      'A' + rx + ' ' + ry + ' 0 1 0 ' + x + ' ' + cy + 'Z'
  }
  if (brush === 'rect') return 'M' + points.join(' L') + 'Z'
  if (brush !== 'pen') return 'M' + points.join(' L') + ' l0.01 0'
  const outline = getStroke(points, {
    size: size * 1.45, thinning: .68, smoothing: .6, streamline: .35,
    simulatePressure: points[0].length === 2, last: true,
    start: { taper: points.length > 2 ? size * 1.2 : 0 },
    end: { taper: points.length > 2 ? size * 2.4 : 0 }
  })
  if (!outline.length) return ''
  const mid = (a: number[], b: number[]) => ((a[0] + b[0]) / 2).toFixed(2) + ' ' + ((a[1] + b[1]) / 2).toFixed(2)
  let d = 'M' + mid(outline[outline.length - 1], outline[0]) + ' Q'
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i]
    d += a[0].toFixed(2) + ' ' + a[1].toFixed(2) + ' ' + mid(a, outline[(i + 1) % outline.length]) + ' '
  }
  return d + 'Z'
}

export function shape(brush: Brush, start: number[], end: number[], size: number, snap: boolean) {
  const [x, y] = start
  let dx = end[0] - x, dy = end[1] - y
  if (brush === 'rect' || brush === 'ellipse') {
    if (snap) {
      const side = Math.max(Math.abs(dx), Math.abs(dy))
      dx = dx < 0 ? -side : side
      dy = dy < 0 ? -side : side
    }
    if (brush === 'ellipse') return [start, [x + dx, y + dy]]
    return [start, [x + dx, y], [x + dx, y + dy], [x, y + dy], start]
  }
  const length = Math.hypot(dx, dy)
  let angle = Math.atan2(dy, dx)
  if (snap) angle = Math.round(angle * 4 / Math.PI) * Math.PI / 4
  const tip = [x + length * Math.cos(angle), y + length * Math.sin(angle)]
  if (brush === 'line') return [start, tip]
  const head = Math.min(length * .4, Math.max(12, size * 5))
  const wing = (a: number) => [tip[0] - head * Math.cos(a), tip[1] - head * Math.sin(a)]
  return [start, tip, wing(angle + .52), tip, wing(angle - .52)]
}
