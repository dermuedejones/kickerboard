// Run with `node test/gallery.mjs`. Desktop and phone use separate browser sessions.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'

const button = (page, name) => page.getByRole('button', { name, exact: true })
const sync = { timeout: 4000 }

async function checkWidth(page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  assert.ok(overflow <= 0, 'Mobile gallery overflows by ' + overflow + ' px')
}

const root = 'scratch/gallery-dist'
test.before(async () => {
  await build({ build: { outDir: root }, logLevel: 'error' })
})

async function setup(t) {
  const adminKey = crypto.randomUUID()
  const server = createServer({ database: ':memory:', demo: true, root, adminKey })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const url = 'http://127.0.0.1:' + server.address().port
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' })
  t.after(() => browser.close())
  return { adminKey, url, browser }
}

test('A mobile guest and desktop admin share photos and guestbook updates without reloading', async t => {
  const { adminKey, url, browser } = await setup(t)
  const admin = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const guest = await browser.newPage({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } })
  const errors = []
  for (const page of [guest, admin]) {
    page.setDefaultTimeout(10000)
    page.on('pageerror', e => errors.push(e.message))
    page.on('response', r => { if (r.status() >= 400) errors.push(r.status() + ' ' + r.url()) })
    await page.goto(page === admin ? url + '/#admin/' + adminKey : url)
    await button(page, 'Galerie').click()
    await page.getByRole('heading', { name: 'Gästebuch' }).waitFor()
  }
  await checkWidth(guest)
  assert.equal(await button(guest, 'Foto aufnehmen').count(), 0)
  const message = 'Danke für die spannenden Doppel und den schönen Abend!'
  await guest.getByLabel('Dein Name (optional)').fill('Nele Wolf')
  await guest.getByLabel('Gästebucheintrag').fill(message)
  await button(guest, 'Spielplan').tap()
  await guest.locator('.album').waitFor({ state: 'detached' })
  await button(guest, 'Galerie').tap()
  assert.equal(await guest.getByLabel('Dein Name (optional)').inputValue(), 'Nele Wolf')
  assert.equal(await guest.getByLabel('Gästebucheintrag').inputValue(), message)
  await button(guest, 'Eintrag senden').tap()
  await admin.getByText(message, { exact: true }).waitFor(sync)
  await admin.getByText(/Nele Wolf/).first().waitFor()
  await guest.getByText(message, { exact: true }).waitFor()

  const photos = guest.locator('.gallery-grid .photo-tile')
  assert.equal(await photos.count(), 0)
  await admin.getByLabel('Fotos auswählen').setInputFiles(['public/images/anna.jpg', 'public/images/tim.jpg'])
  await button(admin, 'Hochladen').click()
  await photos.nth(1).waitFor(sync)
  assert.equal(await photos.count(), 2)
  await checkWidth(guest)
  await photos.first().tap()
  const viewer = guest.getByRole('dialog')
  await viewer.locator('img').first().evaluate(img => img.decode())
  assert.ok(await viewer.evaluate(el => el.scrollWidth <= el.clientWidth))
  await checkWidth(guest)
  await button(viewer, 'Schließen').tap()
  await viewer.waitFor({ state: 'hidden' })

  await button(admin, 'Eintrag löschen').click()
  await button(admin.getByRole('dialog'), 'Löschen').click()
  await guest.getByText(message, { exact: true }).waitFor({ ...sync, state: 'hidden' })
  await admin.getByText(message, { exact: true }).waitFor({ state: 'hidden' })
  assert.equal(await photos.count(), 2)

  // The dialog must follow the photo itself as the live album changes.
  await photos.first().tap()
  await button(viewer, 'Nächstes Foto').tap()
  const image = viewer.locator('.photo-view img')
  const selected = await image.getAttribute('src')
  async function removeFirst() {
    await admin.locator('.gallery-grid .photo-tile').first().click()
    await button(admin, 'Foto löschen').click()
    await button(admin.getByRole('dialog'), 'Löschen').click()
    await admin.getByRole('dialog').waitFor({ state: 'hidden' })
  }
  await removeFirst()
  await viewer.getByRole('heading', { name: 'Foto 1 von 1' }).waitFor(sync)
  assert.equal(await image.getAttribute('src'), selected)
  assert.ok(await button(viewer, 'Nächstes Foto').isHidden())
  await removeFirst()
  await viewer.waitFor({ ...sync, state: 'hidden' })
  assert.equal(await photos.count(), 0)
  await checkWidth(guest)
  assert.deepEqual(errors, [])
})

test('A phone can combine a new camera photo with existing images before explicitly uploading', async t => {
  const { url, browser } = await setup(t)
  const phone = await browser.newPage({ isMobile: true, hasTouch: true, viewport: { width: 360, height: 800 } })
  const guest = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  const errors = []
  for (const page of [phone, guest]) {
    page.setDefaultTimeout(10000)
    page.on('pageerror', e => errors.push(e.message))
    page.on('response', r => { if (r.status() >= 400) errors.push(r.status() + ' ' + r.url()) })
    await page.goto(url)
  }
  await button(guest, 'Galerie').click()
  await guest.getByRole('heading', { name: 'Gästebuch' }).waitFor()
  assert.equal(await button(guest, 'Foto aufnehmen').count(), 0)
  await button(phone, 'Mitspielen').tap()
  await button(phone, 'Registrieren').tap()
  await phone.getByLabel('Benutzername', { exact: true }).fill('Mara Wolf')
  await button(phone.getByRole('dialog'), 'Registrieren').tap()
  await phone.locator('.profile-btn[data-enrolled="true"]').waitFor()
  await button(phone, 'Galerie').tap()
  await button(phone, 'Foto aufnehmen').waitFor()
  await checkWidth(phone)

  const uploads = []
  phone.on('request', request => {
    if (request.method() === 'POST' && request.url().includes('/api/gallery/')) {
      uploads.push(request.postDataJSON().text)
    }
  })
  // Intercept both native pickers. No hardware camera or permission prompt is needed.
  const [camera] = await Promise.all([phone.waitForEvent('filechooser'), button(phone, 'Foto aufnehmen').tap()])
  assert.equal(camera.isMultiple(), false)
  assert.ok(await camera.element().isHidden())
  assert.equal(await camera.element().getAttribute('accept'), 'image/*')
  assert.equal(await camera.element().getAttribute('capture'), 'environment')
  await camera.setFiles('public/images/anna.jpg')
  const caption = 'Direkt am Kickertisch aufgenommen'
  const first = phone.getByLabel('Bildunterschrift 1', { exact: true })
  await first.fill(caption)
  assert.deepEqual(uploads, [])

  const [library] = await Promise.all([phone.waitForEvent('filechooser'), button(phone, 'Fotos hinzufügen').tap()])
  assert.equal(library.isMultiple(), true)
  assert.equal(await library.element().getAttribute('capture'), null)
  await library.setFiles(['public/images/tim.jpg', 'public/images/jonas.jpg'])
  await phone.getByLabel('Bildunterschrift 3', { exact: true }).fill('Drittes Foto')
  const previews = () => phone.locator('.photo-draft img').evaluateAll(images => images.map(img => img.src))
  const originals = await previews()
  assert.equal(originals.length, 3)
  await button(phone, 'Alle Spiele').tap()
  await phone.locator('.album').waitFor({ state: 'detached' })
  await button(phone, 'Galerie').tap()
  assert.equal(await first.inputValue(), caption)
  assert.deepEqual(await previews(), originals)
  await checkWidth(phone)
  assert.deepEqual(uploads, [])
  const photos = guest.locator('.gallery-grid .photo-tile')
  assert.equal(await photos.count(), 0)

  await button(phone, 'Hochladen').tap()
  await photos.nth(2).waitFor(sync)
  assert.equal(await photos.count(), 3)
  assert.deepEqual(uploads, [caption, '', 'Drittes Foto'])
  const captured = photos.filter({ hasText: caption })
  await captured.getByAltText(caption, { exact: true }).evaluate(img => img.decode())
  assert.match(await captured.textContent(), /Mara Wolf/)
  await first.waitFor({ state: 'hidden' })
  const tiles = phone.locator('.gallery-grid .photo-tile')
  await tiles.nth(2).waitFor()
  await tiles.first().tap()
  const viewer = phone.getByRole('dialog')
  const touch = await phone.context().newCDPSession(phone)
  async function swipe(dx, expected) {
    const { x, y, width, height } = await viewer.locator('.photo-view').boundingBox()
    const point = step => ({ x: x + width / 2 + dx * (step - .5), y: y + height / 3 })
    const send = (type, touchPoints) => touch.send('Input.dispatchTouchEvent', { type, touchPoints })
    await send('touchStart', [point(0)])
    for (let i = 1; i <= 5; i++) await send('touchMove', [point(i / 5)])
    await send('touchEnd', [])
    await viewer.getByRole('heading', { name: 'Foto ' + expected + ' von 3' }).waitFor()
    assert.equal(await viewer.locator('.photo-view img').getAttribute('src'), await tiles.nth(expected - 1).locator('img').getAttribute('src'))
  }
  await swipe(-120, 2)
  await swipe(120, 1)
  await swipe(120, 3)
  await checkWidth(phone)
  assert.deepEqual(errors, [])
})
