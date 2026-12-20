import { envelope, rotate, type OrientedBox } from './geometry'
import type { Box, Item } from './ui'

export type Group = { id: string; angle: number }
export function groupPath(o: Item): Group[] {
  return o.group ? [{ id: o.group, angle: o.groupAngle ?? 0 }, ...(o.subgroups ?? [])] : []
}
export function groupAt(o: Item, depth: number) {
  return depth === 0 ? o.group : o.subgroups?.[depth - 1]?.id
}
export function units(items: Item[], depth = 0) {
  const byId = new Map<string, Item[]>()
  for (const item of items) {
    const id = groupAt(item, depth) ?? item.id
    const members = byId.get(id)
    if (members) members.push(item)
    else byId.set(id, [item])
  }
  return [...byId.values()]
}

export function isGroup(items: Item[], depth = 0) {
  const group = items.length && groupAt(items[0], depth)
  return !!group && items.every(o => groupAt(o, depth) === group)
}

export const centerOf = (box: Box) => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 })

// Measure in the group's axes so the pivot and handles survive repeated rotations.
export function selectionFrame(items: Item[], depth = 0): OrientedBox {
  const angle = items.length === 1 ? items[0].angle ?? 0 :
    isGroup(items, depth) ? groupPath(items[0])[depth].angle : 0
  if (!angle) return envelope(items)
  const box = envelope(items.map(o => {
    const p = rotate(centerOf(o), -angle)
    return { x: p.x - o.w / 2, y: p.y - o.h / 2, w: o.w, h: o.h, angle: (o.angle ?? 0) - angle, scale: o.scale }
  }))
  const p = rotate(centerOf(box), angle)
  return { ...box, x: p.x - box.w / 2, y: p.y - box.h / 2, angle }
}

export function scaleLimits(items: Item[]) {
  let min = 0, max = Infinity
  for (const o of items) {
    if (o.type === 'image') {
      min = Math.max(min, 1 / Math.min(o.w, o.h))
      max = Math.min(max, 10000 / Math.max(o.w, o.h))
    } else {
      min = Math.max(min, .01 / (o.scale ?? 1))
      max = Math.min(max, 100 / (o.scale ?? 1))
    }
  }
  return { min, max }
}

// Images resize in board units. Other objects keep their layout and path data
// in local units, so text never reflows and strokes keep their pressure profile.
export function transformMembers(items: Item[], start: Box, end: Box, degrees: number, depth = 0) {
  const a = centerOf(start), b = centerOf(end), ratio = end.w / start.w
  return items.map(o => {
    const p = centerOf(o)
    const d = rotate({ x: p.x - a.x, y: p.y - a.y }, degrees)
    const image = o.type === 'image'
    const w = image ? Math.max(1, Math.min(10000, o.w * ratio)) : o.w
    const h = image ? Math.max(1, Math.min(10000, o.h * ratio)) : o.h
    return {
      id: o.id, revision: o.revision,
      x: b.x + d.x * ratio - w / 2, y: b.y + d.y * ratio - h / 2,
      ...(degrees ? { angle: (o.angle ?? 0) + degrees } : {}),
      ...(degrees && groupAt(o, depth) ? { groups: groupPath(o).map((g, i) =>
        i < depth ? g : { id: g.id, angle: g.angle + degrees }) } : {}),
      ...(image ? { w, h } : { scale: Math.max(.01, Math.min(100, (o.scale ?? 1) * ratio)) })
    }
  })
}
