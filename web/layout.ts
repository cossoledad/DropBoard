import { units } from './groups'
import { bounds, envelope, type OrientedBox } from './geometry'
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

export function align(items: Item[], mode: number, depth = 0) {
  const all = envelope(items)
  const horizontal = mode < 3 || mode === 6
  const [axis, size] = horizontal ? ['x', 'w'] as const : ['y', 'h'] as const
  const rows = units(items, depth).map(members => ({ members, b: envelope(members) })).sort((a, b) => a.b[axis] - b.b[axis])
  if (rows.length < 2) return []
  const gap = (all[size] - rows.reduce((n, r) => n + r.b[size], 0)) / (rows.length - 1)
  let cursor = all[axis]
  return rows.flatMap(({ members, b }) => {
    const target = mode < 6 ? all[axis] + (all[size] - b[size]) * (mode % 3) / 2 : cursor
    cursor += b[size] + gap
    const delta = target - b[axis]
    return Math.abs(delta) < .0005 ? [] : members.map(o => ({ id: o.id, revision: o.revision, [axis]: o[axis] + delta }))
  })
}

export type Axis = 'x' | 'y'
export type Match = { position: number; delta: number; axis: Axis; spacing?: boolean }
export type Interval = { axis: Axis; from: number; to: number; cross: number; equal: boolean }
const axes = (axis: Axis) => axis === 'x' ? ['w', 'y', 'h'] as const : ['h', 'x', 'w'] as const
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
  // The closest two neighbours on either side are enough to extend a row
  // or column by a matching gap. Compute in linear time per pointer sample.
  function neighbours(box: Box, axis: Axis) {
    const [size, cross, depth] = axes(axis)
    let left: Box | undefined, right: Box | undefined
    for (const o of targets) {
      if (o[cross] >= box[cross] + box[depth] || o[cross] + o[depth] <= box[cross]) continue
      const end = o[axis] + o[size]
      if (end <= box[axis] && (!left || end > left[axis] + left[size])) left = o
      if (o[axis] >= box[axis] + box[size] && (!right || o[axis] < right[axis])) right = o
    }
    return { left, right }
  }
  function moveAxis(box: Box, axis: Axis) {
    let best = closest(axis, stops(box, axis))
    const [size] = axes(axis)
    const { left, right } = neighbours(box, axis)
    const start = (o: Box) => o[axis], end = (o: Box) => o[axis] + o[size]
    function gap(delta: number) {
      if (Math.abs(delta) < (best ? Math.abs(best.delta) : radius))
        best = { axis, position: box[axis] + delta, delta, spacing: true }
    }
    if (left && right) gap((start(right) - end(box) - (start(box) - end(left))) / 2)
    if (left) {
      const previous = neighbours(left, axis).left
      if (previous) gap(start(left) - end(previous) - (start(box) - end(left)))
    }
    if (right) {
      const next = neighbours(right, axis).right
      if (next) gap(end(right) - start(next) + start(right) - end(box))
    }
    return best
  }
  function intervals(box: Box, axis: Axis) {
    const [size, cross, depth] = axes(axis)
    const { left, right } = neighbours(box, axis)
    const result: Interval[] = []
    const distance = (a: Box, b: Box) => b[axis] - a[axis] - a[size]
    function add(a: Box, b: Box, equal: boolean) {
      const middle = (Math.max(a[cross], b[cross]) + Math.min(a[cross] + a[depth], b[cross] + b[depth])) / 2
      result.push({ axis, from: a[axis] + a[size], to: b[axis], cross: middle, equal })
    }
    const centered = !!left && !!right && Math.abs(distance(left, box) - distance(box, right)) < .01
    if (left) {
      const prev = neighbours(left, axis).left
      const repeated = !!prev && Math.abs(distance(prev, left) - distance(left, box)) < .01
      if (prev && repeated) add(prev, left, true)
      add(left, box, repeated || centered)
    }
    if (right) {
      const next = neighbours(right, axis).right
      const repeated = !!next && Math.abs(distance(right, next) - distance(box, right)) < .01
      if (next && repeated) add(right, next, true)
      add(box, right, repeated || centered)
    }
    return result
  }
  function extent(box: Box, match: Match) {
    const [, cross, depth] = axes(match.axis)
    let from = box[cross], to = from + box[depth]
    for (const other of targets) {
      if (stops(other, match.axis).some(n => Math.abs(n - match.position) < .01)) {
        from = Math.min(from, other[cross])
        to = Math.max(to, other[cross] + other[depth])
      }
    }
    return { from, to }
  }
  return {
    point(box: Box) { return [closest('x', [box.x]), closest('y', [box.y])] },
    drag(box: Box) { return [moveAxis(box, 'x'), moveAxis(box, 'y')] },
    intervals, extent,
    resize(obj: OrientedBox, box: Box) {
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
