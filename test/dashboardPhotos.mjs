// node test/dashboardPhotos.mjs — a separate player uploads to the live spectator dashboard.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'

test('the dashboard briefly shows only new photos from its own tournament alongside live scores', async t => {
  const root = 'scratch/dashboard-photos-dist'
  await build({ build: { outDir: root }, logLevel: 'error' })
  const adminKey = crypto.randomUUID()
  const server = createServer({ database: ':memory:', demo: true, root, adminKey })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const baseURL = 'http://127.0.0.1:' + server.address().port
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' })
  t.after(() => browser.close())
  const admin = (await browser.newContext({ baseURL })).request
  const player = (await browser.newContext({ baseURL })).request
  assert.ok((await admin.post('/api/auth/admin', { data: { key: adminKey } })).ok())
  const state = await (await admin.get('/api/state')).json()
  const [cup] = state.tournaments
  const tournamentId = cup.id
  const match = cup.rounds.at(-1).matches.at(-1)
  cup.rounds.push({ id: 'later', date: cup.date, matches: [{ ...match, id: 'next' }] })
  state.tournaments.push({ ...cup, id: 'other', name: 'Zweiter Cup', rounds: [] })
  assert.ok((await admin.put('/api/state', { data: state })).ok())
  const data = { tournamentId, name: 'Mara Wolf', nickname: '', image: '' }
  assert.ok((await player.post('/api/player/register', { data })).ok())
  const path = '/api/gallery/' + tournamentId
  const image = 'data:image/jpeg;base64,' + readFileSync('public/images/lena.jpg', 'base64')
  async function upload(gallery = path) {
    const response = await player.post(gallery, { data: { kind: 'photo', image, text: 'Am Kickertisch' } })
    assert.ok(response.ok())
    return (await response.json()).id
  }
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
  page.setDefaultTimeout(12000)
  await page.clock.install()
  const poll = () => page.waitForResponse(r => r.url() === baseURL + path).then(r => r.finished())
  const settled = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  const board = page.locator('.tv-board')
  const photo = board.locator('.tv-camera .tv-photo')
  const hide = photo.getByRole('button', { name: 'Foto schließen', exact: true })
  async function showNew() {
    const id = await upload()
    await hide.waitFor()
    await photo.locator('img').first().evaluate(img => img.decode())
    assert.match(await photo.textContent(), /Mara Wolf/)
    return id
  }

  await upload()
  await Promise.all([poll(), page.goto(baseURL + '/#dashboard/' + tournamentId)])
  await board.locator('.tv-scorebar').waitFor()
  await upload('/api/gallery/other')
  assert.ok((await player.post(path, { data: { kind: 'entry', text: 'Gut gespielt!' } })).ok())
  await poll()
  await settled()
  assert.ok(await photo.isHidden(), 'existing photos, other tournaments and guestbook posts are ignored')

  await showNew()
  await hide.click()
  await photo.waitFor({ state: 'hidden' })
  const id = await showNew()
  await page.setViewportSize({ width: 360, height: 640 })
  const feed = '/api/camera/'+tournamentId
  const {key} = await (await admin.put(feed)).json()
  const headers = {'x-camera-key':key,'content-type':'image/jpeg'}
  assert.ok((await admin.post(feed, {headers, data:readFileSync('public/images/anna.jpg')})).ok())
  assert.ok((await admin.patch('/api/score', { data: { tournamentId, match, score: [5, 2] } })).ok())
  await board.locator('.tv-live>img').waitFor()
  await board.locator('.tv-result').waitFor()
  await board.locator('.tv-queue [data-match="next"]').waitFor()
  await board.locator('.tv-standings tbody tr').first().waitFor()
  await settled()
  assert.ok(await photo.isVisible())
  assert.equal(await board.evaluate(el=>el.getAnimations({subtree:true}).length),0)
  assert.ok(await photo.evaluate(el => {
    const area = el.closest('.tv-camera').getBoundingClientRect()
    const board = el.closest('.tv-board')
    const camera = board.querySelector('.tv-live>img').getBoundingClientRect()
    const preview = el.getBoundingClientRect()
    const result = board.querySelector('.tv-result').getBoundingClientRect()
    if (camera.right>preview.left+1 || Math.max(camera.bottom,preview.bottom)>result.top+1) return false
    return [el, el.querySelector('img'), el.querySelector('button')].every(node => {
      const box = node.getBoundingClientRect()
      return box.width > 0 && box.height > 0 && box.top >= area.top - 1 && box.bottom <= area.bottom + 1
        && box.left >= area.left - 1 && box.right <= area.right + 1
    }) && board.scrollWidth <= innerWidth && board.scrollHeight <= innerHeight + 1
  }), 'photo, camera, result and close button fit in separate areas on a phone')
  assert.ok((await admin.delete(feed)).ok())
  assert.ok((await player.delete(path + '/' + id)).ok())
  await photo.waitFor({ state: 'hidden', timeout: 5500 })
  await Promise.all([poll(), page.reload()])
  await settled()
  assert.ok(await photo.isHidden(), 'reloading must not replay old photos')
  await showNew()
  await page.clock.fastForward(5000)
  assert.ok(await photo.isVisible())
  await page.clock.fastForward(3000)
  await settled()
  assert.ok(await photo.isHidden(), 'photo is dismissed after seven seconds')
  assert.ok(await board.locator('.tv-scorebar').isVisible())

  // Keep the current picture on screen during a burst and retain the two latest uploads.
  const first = await showNew()
  await upload()
  const second = await upload()
  const third = await upload()
  await poll()
  await settled()
  const current = photo.locator('img')
  assert.equal(await current.getAttribute('src'), path + '/' + first)
  const box = await current.boundingBox()
  await page.mouse.move(box.x + 10, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + 110, box.y + box.height / 2, { steps: 6 })
  await page.mouse.up()
  await photo.locator('img[src="'+path+'/'+second+'"]').waitFor({timeout:1500})
  await hide.click()
  await photo.locator('img[src="'+path+'/'+third+'"]').waitFor()
  await hide.click()
  await photo.waitFor({state:'hidden'})
})
