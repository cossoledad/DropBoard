import { button, el } from './ui'
import type { Brush, Paint, LineStyle } from './pen'

export const closed = (brush?: Brush) => brush === 'rect' || brush === 'ellipse'

export function paintBar(paint: Paint, brush: Brush, update: (change: Partial<Paint>) => void) {
  const bar = el('div', 'paintBar')
  function color(name: string, value: string, apply: (color: string) => void) {
    const label = el('label')
    const field = el('input')
    field.type = 'color'
    field.title = name
    field.setAttribute('aria-label', name)
    field.value = value
    label.style.setProperty('--swatch', value)
    if (field.type !== 'color') {
      field.maxLength = 7
      field.classList.add('hex')
      field.onfocus = () => field.select()
    }
    field.onchange = () => {
      if (!/^#[0-9a-f]{6}$/i.test(field.value)) { field.value = value; return }
      field.blur()
      apply(field.value)
    }
    label.append(field)
    return label
  }
  function picker(name: string, values: string[][], value: string, apply: (choice: string) => void) {
    const select = el('select')
    select.title = name
    select.setAttribute('aria-label', name)
    for (const [id, label] of values) select.add(new Option(label, id))
    select.value = value
    select.onchange = () => { select.blur(); apply(select.value) }
    return select
  }
  const outline = color('描边颜色', paint.color, color => update({ color }))
  outline.className = 'outlineColor'
  bar.append(outline)
  if (closed(brush)) {
    const fill = color('填充颜色', paint.fill ?? '#e1c985', fill => update({ fill }))
    fill.className = paint.fill ? 'filled' : 'unfilled'
    const toggle = button(paint.fill ? 'X' : 'Plus', paint.fill ? '取消填充' : '启用填充',
      () => update({ fill: paint.fill ? null : '#e1c985' }))
    bar.append(fill, toggle)
  }
  const widths = Array.from({ length: 32 }, (_, i) => [String(i + 1), (i + 1) + ' px'])
  bar.append(picker('粗细', widths, String(paint.size), n => update({ size: +n })))
  if (brush !== 'pen') bar.append(picker('线型', [['solid', '实线'], ['dashed', '虚线'], ['dotted', '点线']],
    paint.dash ?? 'solid', dash => update({ dash: dash as LineStyle })))
  return bar
}
