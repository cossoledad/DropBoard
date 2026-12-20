import type { Mark } from './pen'

type Point = number[]
const xy = (p: Point) => p[0].toFixed(3) + ' ' + p[1].toFixed(3)

// Every preview frame starts with the same random sequence. Only the geometry
// changes as the pointer moves. Noise is independent of zoom and translation.
function noise(seed: number) {
  let state = seed || 0x7b475139
  return () => {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    return state / 0x80000000
  }
}

// Smooth interpolating cubics through a handful of irregular pencil positions.
function sweep(points: Point[], closed = false) {
  const n = points.length
  const at = (i: number) => points[closed ? (i + n) % n : Math.max(0, Math.min(n - 1, i))]
  let path = ''
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const a = at(i - 1), b = at(i), c = at(i + 1), d = at(i + 2)
    const u = [b[0] + (c[0] - a[0]) / 6, b[1] + (c[1] - a[1]) / 6]
    const v = [c[0] - (d[0] - b[0]) / 6, c[1] - (d[1] - b[1]) / 6]
    path += 'C' + xy(u) + ' ' + xy(v) + ' ' + xy(c)
  }
  return path
}

function edge(a: Point, b: Point, width: number, random: () => number, light: boolean) {
  const dx = b[0] - a[0], dy = b[1] - a[1]
  const length = Math.hypot(dx, dy) || 1
  const drift = Math.min(length * .028, 1.4 + Math.sqrt(length) * .095)
  const bow = random() * drift
  const offset = light ? Math.min(length * .045, 1.2 + width * .55) * random() : 0
  const point = (t: number, shift: number) =>
    [a[0] + t * dx - dy / length * shift, a[1] + t * dy + dx / length * shift]
  const over = light ? Math.min(.065, (2 + width) / length) : 0
  const start = point(-over * (.7 + random()), offset)
  const trail = [start]
  for (const t of [.18, .39, .65, .86]) {
    const deviation = bow * Math.sin(Math.PI * t) + random() * drift * (light ? .85 : .46)
    trail.push(point(t + .045 * random(), deviation + offset * (1 - t)))
  }
  trail.push(point(1 + over * (.7 + random()), light ? random() * drift : 0))
  return { start, d: sweep(trail) }
}

function oval(a: Point, b: Point, width: number, random: () => number, light: boolean) {
  const cx = (a[0] + b[0]) / 2, cy = (a[1] + b[1]) / 2
  const rx = Math.abs(a[0] - b[0]) / 2, ry = Math.abs(a[1] - b[1]) / 2
  const wobble = Math.min(Math.min(rx, ry) * .078, 2.2 + width * .28)
  const start = random() * Math.PI
  const points = Array.from({ length: 12 }, (_, i) => {
    const t = start + i * Math.PI / 6
    const drift = wobble * (random() * .7 + (light ? .72 : 0))
    return [cx + (rx + drift) * Math.cos(t), cy + (ry + drift) * Math.sin(t)]
  })
  if (light) points.push(points[0], points[1])
  return 'M' + xy(points[0]) + sweep(points, !light) + (light ? '' : 'Z')
}

export function sketch({ points, size, brush, seed = 0 }: Mark, light = false) {
  if (!points.length) return ''
  if (points.length === 1) return light ? '' : 'M' + xy(points[0]) + 'l.01 0'
  const random = noise(seed ^ (light ? 0x3fe327af : 0))
  if (brush === 'ellipse') return oval(points[0], points[1], size, random, light)
  // Legacy free lines may contain many samples. Keep the original polyline.
  if (points.length > 5) return light ? '' : 'M' + points.join(' L')
  let path = ''
  for (let i = 1; i < points.length; i++) {
    // Stored arrows revisit the tip between wings. Do not trace a wing twice.
    if (brush === 'arrow' && i === 3) continue
    const part = edge(points[i - 1], points[i], size, random, light)
    if (!path || light || (brush === 'arrow' && i === 4)) path += 'M' + xy(part.start)
    path += part.d
  }
  return path + (brush === 'rect' && !light ? 'Z' : '')
}

export function retrace(mark: Mark) {
  if (mark.brush === 'pen' || (mark.dash && mark.dash !== 'solid')) return
  return { d: sketch(mark, true), width: Math.max(.65, mark.size * .29), opacity: .64 }
}

// Short, low-contrast pencil runs across the fill. Solve each chord inside
// an inset box/ellipse, without a screen-space texture or a global SVG pattern.
export function hatching({ brush, points, fill, size, seed = 0 }: Mark) {
  if (!fill || (brush !== 'ellipse' && brush !== 'rect')) return
  const a = points[0], b = points[brush === 'ellipse' ? 1 : 2]
  if (!a || !b) return
  const cx = (a[0] + b[0]) / 2, cy = (a[1] + b[1]) / 2
  const rx = Math.abs(a[0] - b[0]) / 2 - size * .5 - 3
  const ry = Math.abs(a[1] - b[1]) / 2 - size * .5 - 3
  if (Math.min(rx, ry) < 4) return
  const random = noise(seed ^ 0x541ef658)
  const angle = .99 + random() * .1
  const x = Math.cos(angle), y = Math.sin(angle)
  const oval = brush === 'ellipse'
  const r = oval ? Math.hypot(x * rx, y * ry) : x * rx + y * ry
  const pitch = Math.max(8.5, r / 96)
  let d = ''
  for (let i = -Math.floor(r / pitch); i <= r / pitch; i++) {
    const k = (i + .22 * random()) * pitch
    // p(t) = center + k * normal + t * tangent
    let low, high
    if (oval) {
      const middle = k * x * y * (1 / ry ** 2 - 1 / rx ** 2) / ((y / rx) ** 2 + (x / ry) ** 2)
      const half = rx * ry / r * Math.sqrt(Math.max(0, 1 - (k / r) ** 2))
      low = middle - half
      high = middle + half
    } else {
      low = Math.max((-rx - k * x) / y, (k * y - ry) / x)
      high = Math.min((rx - k * x) / y, (k * y + ry) / x)
    }
    const point = (t: number, offset = 0) => xy([cx + (k + offset) * x + t * y, cy + (k + offset) * y - t * x])
    low += 2 + random() * 2
    high -= 2 + random() * 2
    if (high > low) d += 'M' + point(low) + 'Q' + point((high + low) / 2, random() * 2.7) + ' ' + point(high)
  }
  return { d, width: 1.1, opacity: .12 }
}
