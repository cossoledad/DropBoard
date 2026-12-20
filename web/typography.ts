import { el, type Item, type Typography } from './ui'

export function styleText(node: HTMLElement, style: Typography) {
  Object.assign(node.style, {
    fontSize: (style.fontSize ?? 16) + 'px', color: style.color ?? '#282f29',
    fontWeight: style.bold ? '700' : '400', fontStyle: style.italic ? 'italic' : 'normal',
    textDecoration: style.underline ? 'underline' : 'none'
  })
  return node
}

export function measureText(text: string, width: number, style: Typography = {}) {
  const body = styleText(el('div', 'textBody measure', text), style)
  body.style.width = width + 'px'
  document.body.append(body)
  const height = Math.min(340, body.scrollHeight)
  body.remove()
  return height
}

export function formatBar(panel: HTMLElement, item: Item, save: (style: Typography) => void) {
  const size = el('select')
  size.title = '字号'
  size.setAttribute('aria-label', size.title)
  for (const value of [10, 12, 14, 16, 18, 20, 24, 28, 32, 36, 42, 48, 56, 64, 72, 96, 120, 144])
    size.add(new Option(String(value), String(value)))
  size.value = String(item.fontSize ?? 16)
  size.onchange = () => save({ fontSize: Number(size.value) })
  const color = el('input')
  color.type = 'color'
  color.title = '文字颜色'
  color.setAttribute('aria-label', color.title)
  color.value = item.color ?? '#282f29'
  color.onchange = () => save({ color: color.value })
  panel.append(size, color)
  for (const [key, name, letter] of [['bold', '加粗', 'B'], ['italic', '斜体', 'I'], ['underline', '下划线', 'U']] as const) {
    const toggle = el('button', key, letter)
    toggle.title = name + ' · Ctrl ' + letter
    toggle.setAttribute('aria-label', name)
    toggle.setAttribute('aria-pressed', String(!!item[key]))
    toggle.onclick = () => save({ [key]: !item[key] })
    panel.append(toggle)
  }
}
