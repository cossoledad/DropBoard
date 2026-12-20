import { bounds, envelope } from './geometry'
import type { Box, Item } from './ui'

const rank = (o: Item) => o.level ?? o.created * 1024
export function ordered(items: Item[]) {
  return items.filter(o => !o.parent).sort((a, b) => rank(a) - rank(b))
}
export function reorder(items: Item[], chosen: Item[], up: boolean, end: boolean) {
  const stack = ordered(items)
  const ids = new Set(chosen.map(o => o.id))
  const selected = (o: Item) => ids.has(o.id)
  const next = up ? [...stack] : [...stack].reverse()
  if (end) next.sort((a, b) => Number(selected(a)) - Number(selected(b)))
  else for (let i = next.length - 2; i >= 0; i--) {
    if (selected(next[i]) && !selected(next[i + 1])) {
      const other = next[i + 1]
      next[i + 1] = next[i]
      next[i] = other
    }
  }
  if (!up) next.reverse()
  // Reuse occupied ranks so later uploads still appear above the stack.
  let last = -Infinity
  return next.flatMap((o, i) => {
    const level = last = Math.max(rank(stack[i]), last + 1)
    return rank(o) === level ? [] : [{ id: o.id, revision: o.revision, level }]
  })
}

export const alignments = [
  ['Left', '左对齐'], ['Center', '水平居中'], ['Right', '右对齐'],
  ['Top', '顶对齐'], ['Middle', '垂直居中'], ['Bottom', '底对齐'],
  ['Across', '水平等间距'], ['Down', '垂直等间距']
] as const

export function align(items: Item[], mode: number) {
  const all = envelope(items)
  const horizontal = mode < 3 || mode === 6
  const [axis, size] = horizontal ? ['x', 'w'] as const : ['y', 'h'] as const
  const rows = items.map(o => ({ o, b: bounds(o) })).sort((a, b) => a.b[axis] - b.b[axis])
  const gap = (all[size] - rows.reduce((n, r) => n + r.b[size], 0)) / (items.length - 1)
  let cursor = all[axis]
  return rows.flatMap(({ o, b }) => {
    const target = mode < 6 ? all[axis] + (all[size] - b[size]) * (mode % 3) / 2 : cursor
    cursor += b[size] + gap
    const delta = target - b[axis]
    return Math.abs(delta) < .0005 ? [] : [{ id: o.id, revision: o.revision, [axis]: o[axis] + delta }]
  })
}

type Axis = 'x' | 'y'
type Match = { position: number; delta: number; axis: Axis }
const stops = (b: Box, axis: Axis) => {
  const size = axis === 'x' ? b.w : b.h
  return [b[axis], b[axis] + size / 2, b[axis] + size]
}

// Evaluate in world space, with a constant screen-space catch radius.
export function magnets(targets: Box[], radius: number) {
  const lines = { x: targets.flatMap(o => stops(o, 'x')), y: targets.flatMap(o => stops(o, 'y')) }
  function closest(axis: Axis, positions: number[]) {
    let best: Match | undefined
    for (const position of lines[axis]) for (const from of positions) {
      const delta = position - from
      if (Math.abs(delta) < (best ? Math.abs(best.delta) : radius)) best = { position, delta, axis }
    }
    return best
  }
  function moveAxis(box: Box, axis: Axis) {
    const edge = closest(axis, stops(box, axis))
    // Also catch the midpoint of the free space between two neighbours
    // in the same row/column, without comparing every pair on the board.
    const [size, cross, depth] = axis === 'x' ? ['w', 'y', 'h'] as const : ['h', 'x', 'w'] as const
    let before = -Infinity, after = Infinity
    for (const other of targets) {
      if (box[cross] >= other[cross] + other[depth] || other[cross] >= box[cross] + box[depth]) continue
      if (other[axis] + other[size] <= box[axis]) before = Math.max(before, other[axis] + other[size])
      if (other[axis] >= box[axis] + box[size]) after = Math.min(after, other[axis])
    }
    const position = (before + after) / 2
    const delta = position - box[axis] - box[size] / 2
    if (Math.abs(delta) < (edge ? Math.abs(edge.delta) : radius)) {
      return { axis, position, delta, gap: (after - before - box[size]) / 2 }
    }
    return edge
  }
  return {
    drag(box: Box) { return [moveAxis(box, 'x'), moveAxis(box, 'y')] },
    resize(obj: Item, box: Box) {
      // Uniform scale is one degree of freedom. Snap the closest moving edge.
      let best: Match | undefined, factor = 1
      const current = bounds({ ...box, angle: obj.angle })
      // Derive the fixed corner from the rotated diagonal instead of the AABB.
      const rad = (obj.angle ?? 0) * Math.PI / 180
      const fixed = { x: obj.x + (obj.w - obj.w * Math.cos(rad) + obj.h * Math.sin(rad)) / 2,
        y: obj.y + (obj.h - obj.w * Math.sin(rad) - obj.h * Math.cos(rad)) / 2 }
      for (const axis of ['x', 'y'] as const) for (const edge of stops(current, axis)) {
        if (Math.abs(edge - fixed[axis]) < radius * 2) continue
        const match = closest(axis, [edge])
        if (!match || (best && Math.abs(match.delta) >= Math.abs(best.delta))) continue
        factor = 1 + match.delta / (edge - fixed[axis])
        best = match
      }
      const w = box.w * factor, h = box.h * factor
      if (!best || Math.min(w, h) < 1 || Math.max(w, h) > 4000) return { box }
      return { box: { x: fixed.x + (box.x - fixed.x) * factor, y: fixed.y + (box.y - fixed.y) * factor, w, h }, best }
    }
  }
}
