export const files = {
  'index.html': 'text/html; charset=utf-8',
  'style.css': 'text/css; charset=utf-8',
  'app.js': 'text/javascript; charset=utf-8',
  'mark.svg': 'image/svg+xml'
}

export function assets(read) {
  return Object.fromEntries(Object.entries(files).map(([name, type]) => ['/' + name, { type, body: read(name) }]))
}
