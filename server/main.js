import { frontend } from '../scripts/frontend.js'
import { assets } from './assets.js'
import { readFileSync } from 'node:fs'
import { settings } from './board.js'
import { app } from './http.js'

const host = process.env.HOST || '127.0.0.1'
const port = Number(process.env.PORT || 3780)
const js = await frontend(true)
const web = assets(name => name === 'app.js' ? js : readFileSync('web/' + name))
const { server } = app({ ...settings(), lan: host === '0.0.0.0' }, web)
server.listen(port, host, () => {
  console.log('DropBoard http://' + (host === '0.0.0.0' ? '127.0.0.1' : host) + ':' + server.address().port + '/b/desk')
})
