import type { Box } from './ui'

export type Point = { x: number; y: number }
export type Orientation = { angle?: number; mirror?: boolean; scale?: number }
export type OrientedBox = Box & Orientation

export function rotate({ x, y }: Point, angle = 0) {
  const rad = angle * Math.PI / 180
  const c = Math.cos(rad), s = Math.sin(rad)
  return { x: c * x - s * y, y: s * x + c * y }
}

// Positions and dimensions in storage always refer to the unrotated rectangle.
export function bounds(box: OrientedBox): Box {
  const scale = box.scale ?? 1
  if (!box.angle && scale === 1) return box
  const u = rotate({ x: box.w, y: 0 }, box.angle)
  const v = rotate({ x: 0, y: box.h }, box.angle)
  const w = (Math.abs(u.x) + Math.abs(v.x)) * scale, h = (Math.abs(u.y) + Math.abs(v.y)) * scale
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h }
}

export function localPoint(box: OrientedBox, p: Point) {
  const local = rotate({ x: p.x - box.x - box.w / 2, y: p.y - box.y - box.h / 2 }, -(box.angle ?? 0))
  return { x: box.w / 2 + (box.mirror ? -local.x : local.x), y: box.h / 2 + local.y }
}

export function resized(box: OrientedBox, delta: Point, limits?: { min: number; max: number }): Box {
  const diag = rotate({ x: box.w, y: box.h }, box.angle)
  const factor = 1 + (delta.x * diag.x + delta.y * diag.y) / (box.w ** 2 + box.h ** 2)
  const longest = Math.max(box.w, box.h)
  const min = limits?.min ?? Math.max(1 / Math.min(box.w, box.h), 32 / longest)
  const ratio = Math.min(limits?.max ?? 4000 / longest, Math.max(factor, min))
  const w = box.w * ratio, h = box.h * ratio
  // Keep the opposite corner fixed, even when the axes are rotated.
  const x = box.x + (box.w - w + diag.x * (ratio - 1)) / 2
  const y = box.y + (box.h - h + diag.y * (ratio - 1)) / 2
  return { x, y, w, h }
}

export const full = { x: 0, y: 0, w: 1, h: 1 }

export function envelope(items: OrientedBox[]): Box {
  const boxes = items.map(bounds)
  const x = Math.min(...boxes.map(b => b.x)), y = Math.min(...boxes.map(b => b.y))
  return { x, y, w: Math.max(...boxes.map(b => b.x + b.w)) - x, h: Math.max(...boxes.map(b => b.y + b.h)) - y }
}

// Crop fractions always refer to the original, before rotation or reflection.
export function reframe(obj: OrientedBox & { crop?: Box | null }, crop: Box | null) {
  const old = obj.crop ?? full, next = crop ?? full
  const width = obj.w / old.w, height = obj.h / old.h
  const scale = Math.min(1, 10000 / (width * next.w), 10000 / (height * next.h))
  const w = width * next.w * scale, h = height * next.h * scale
  const delta = rotate({
    x: (next.x - old.x + (next.w - old.w) / 2) * width * (obj.mirror ? -1 : 1),
    y: (next.y - old.y + (next.h - old.h) / 2) * height
  }, obj.angle)
  return { x: obj.x + (obj.w - w) / 2 + delta.x, y: obj.y + (obj.h - h) / 2 + delta.y, w, h, crop }
}
