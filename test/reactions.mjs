// Run with `node test/reactions.mjs`. Each device has its own cookies.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'

const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const emojis = ['👍', '❤️', '😂', '🔥', '👏', '😮', '⚽', '🥅', '🎉', '🥳', '🙌', '📣']
const target = (kind, id) => '[data-react="' + kind + '"]' + (id ? '[data-target="' + id + '"]' : '')

async function react(page, kind, emoji, id, scope = page) {
  const trigger = scope.locator(target(kind, id) + ':visible').first()
  const touch = await page.evaluate(() => navigator.maxTouchPoints > 0)
  const press = locator => touch ? locator.tap() : locator.click()
  await press(trigger)
  const picker = scope.locator('.emoji-picker:visible').first()
  await picker.waitFor()
  const options = await picker.locator('button').evaluateAll(buttons => buttons.map(b => {
    const box = b.getBoundingClientRect()
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
    return { emoji: b.getAttribute('aria-label'), x: b.offsetLeft, y: b.offsetTop, usable: !b.disabled && b.contains(hit) }
  }))
  assert.deepEqual(options.map(o => o.emoji), emojis)
  assert.equal(new Set(options.map(o => o.x)).size, 6)
  assert.ok(options[6].y > options[0].y)
  for (const [i, o] of options.entries()) {
    assert.ok(o.usable && o.x === options[i % 6].x && o.y === options[i < 6 ? 0 : 6].y, 'Unusable grid position for ' + o.emoji)
  }
  await press(button(picker, emoji))
}

async function checkCounts(scope, kind, counts, mine, id) {
  const total = Object.values(counts).reduce((sum, count) => sum + count, 0)
  const state = '[data-total="' + total + '"][data-mine="' + mine + '"]'
  const trigger = scope.locator('.reaction' + target(kind, id) + state + ':visible').first()
  await trigger.waitFor()
  // A remote vote can change the breakdown without changing the total or my vote.
  for (const [emoji, count] of Object.entries(counts)) {
    const item = trigger.locator('.reaction-count[data-emoji="' + emoji + '"]')
    await item.locator('b').filter({ hasText: new RegExp('^' + count + '$') }).waitFor()
    const glyph = item.locator('span.emoji')
    assert.ok(await glyph.isVisible())
    assert.equal(await glyph.textContent(), emoji)
  }
  assert.equal(await trigger.locator('.reaction-count').count(), Object.keys(counts).length)
}

async function checkReaction(page, kind, counts, mine, id) {
  await checkCounts(page, kind, counts, mine, id)
  assert.equal(await page.getByRole('dialog').count(), 0, 'Reacting to a ' + kind + ' should not open a dialog')
}

test('Guest and admin reactions stay independent and sync across the tournament, games and gallery', async t => {
  const root = 'scratch/reactions-dist'
  await build({ build: { outDir: root }, logLevel: 'error' })
  const adminKey = crypto.randomUUID()
  const server = createServer({ database: ':memory:', demo: true, root, adminKey })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const url = 'http://127.0.0.1:' + server.address().port
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' })
  t.after(() => browser.close())
  const admin = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const phone = await browser.newPage({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } })
  const errors = []
  for (const page of [phone, admin]) {
    page.setDefaultTimeout(12000)
    page.on('pageerror', e => errors.push(e.message))
    page.on('response', r => { if (r.status() >= 400) errors.push(r.status() + ' ' + r.url()) })
    await page.goto(page === admin ? url + '/#admin/' + adminKey : url)
    await button(page, 'Spielplan').waitFor()
  }
  const visitor = (await browser.newContext({ baseURL: url })).request
  assert.ok((await visitor.get('/api/session')).ok())
  const [tournament] = (await (await visitor.get('/api/state')).json()).tournaments
  const cup = tournament.id
  const details = phone.getByRole('dialog', { name: tournament.name, exact: true })
  const row = phone.locator('.cup-list-row').filter({ hasText: tournament.name })
  let originalDialog, originalUrl
  async function openDetails(fromList = false) {
    originalUrl = phone.url()
    assert.equal(await phone.locator(target('tournament', cup) + ':visible').count(), 0)
    if (fromList) await button(row, 'Turnierdetails für ' + tournament.name).tap()
    else await button(phone, 'Turnierdetails').tap()
    await button(details, 'Dashboard').waitFor()
    originalDialog = await details.elementHandle()
  }
  async function closeDetails() {
    await button(details, 'Schließen').tap()
    await details.waitFor({ state: 'hidden' })
    await originalDialog.dispose()
    assert.equal(await phone.getByRole('dialog').count(), 0)
    assert.equal(phone.url(), originalUrl)
  }
  async function checkTournament(counts, mine) {
    await checkCounts(details, 'tournament', counts, mine, cup)
    assert.equal(await phone.getByRole('dialog').count(), 1)
    assert.ok(await details.evaluate((el, original) => el === original && el.open, originalDialog),
      'Reacting must keep the original tournament details open')
    assert.ok(await button(details, 'Dashboard').isVisible())
    assert.equal(phone.url(), originalUrl)
  }
  const reactToCup = emoji => react(phone, 'tournament', emoji, cup, details)
  const both = (kind, counts, mobile, desktop, id) => Promise.all([
    kind === 'tournament' ? checkTournament(counts, mobile) : checkReaction(phone, kind, counts, mobile, id),
    checkReaction(admin, kind, counts, desktop, id),
  ])
  async function thirdVote(kind, emoji, id) {
    id ??= await phone.locator(target(kind) + ':visible').first().getAttribute('data-target')
    assert.ok((await visitor.post('/api/reactions/' + cup, { data: { kind, id, emoji } })).ok())
  }

  await openDetails()
  await both('tournament', {}, '', '')
  await reactToCup('👍')
  await both('tournament', { '👍': 1 }, '👍', '')
  await react(admin, 'tournament', '❤️')
  await both('tournament', { '👍': 1, '❤️': 1 }, '👍', '❤️')
  await thirdVote('tournament', '👍')
  await both('tournament', { '👍': 2, '❤️': 1 }, '👍', '❤️')
  await reactToCup('😂')
  await both('tournament', { '👍': 1, '❤️': 1, '😂': 1 }, '😂', '❤️')
  await reactToCup('😂')
  await both('tournament', { '👍': 1, '❤️': 1 }, '', '❤️')
  await thirdVote('tournament', null)
  await both('tournament', { '❤️': 1 }, '', '❤️')
  await closeDetails()

  const match = await phone.locator('[data-react="match"]:visible').first().getAttribute('data-target')
  assert.ok(match)
  await react(phone, 'match', '🔥', match)
  await both('match', { '🔥': 1 }, '🔥', '', match)
  await button(phone, 'Alle Spiele').tap()
  await checkReaction(phone, 'match', { '🔥': 1 }, '🔥', match)
  await react(phone, 'match', '👏', match)
  await checkReaction(phone, 'match', { '👏': 1 }, '👏', match)
  await button(phone, 'Spielplan').tap()
  await phone.reload()
  await checkReaction(phone, 'match', { '👏': 1 }, '👏', match)
  await openDetails()
  await checkTournament({ '❤️': 1 }, '')
  await closeDetails()
  // The admin can edit scores, so a click bubbling to the match card would open an editor.
  await thirdVote('match', '👏', match)
  await react(admin, 'match', '⚽', match)
  await both('match', { '👏': 2, '⚽': 1 }, '👏', '⚽', match)
  const gameReactions = admin.locator(target('match', match) + ':visible').first()
  await gameReactions.press('Enter')
  for (const [key, expected] of [['ArrowUp', '👍'], ['ArrowDown', '⚽'], ['ArrowRight', '🥅']]) {
    await admin.keyboard.press(key)
    assert.equal(await admin.locator('.emoji-picker button:focus').getAttribute('aria-label'), expected)
  }
  await admin.keyboard.press('Escape')
  assert.ok(await gameReactions.evaluate(el => el === document.activeElement))
  await react(phone, 'match', '🥅', match)
  await both('match', { '👏': 1, '⚽': 1, '🥅': 1 }, '🥅', '⚽', match)

  for (const page of [phone, admin]) {
    await button(page, 'Galerie').click()
    await page.getByRole('heading', { name: 'Gästebuch' }).waitFor()
  }
  const message = 'Danke für das tolle Turnier!'
  await phone.getByLabel('Dein Name (optional)').fill('Nele Wolf')
  await phone.getByLabel('Gästebucheintrag').fill(message)
  await button(phone, 'Eintrag senden').tap()
  await admin.getByText(message, { exact: true }).waitFor()
  await admin.getByLabel('Fotos auswählen').setInputFiles('public/images/anna.jpg')
  await button(admin, 'Hochladen').click()
  const photo = phone.locator('.gallery-grid .photo-tile').first()
  await photo.waitFor()
  await react(phone, 'photo', '😮')
  await both('photo', { '😮': 1 }, '😮', '')
  await thirdVote('photo', '😮')
  await react(admin, 'photo', '🎉')
  const photoCounts = { '😮': 2, '🎉': 1 }
  await both('photo', photoCounts, '😮', '🎉')
  await react(admin, 'entry', '❤️')
  await both('entry', { '❤️': 1 }, '', '❤️')
  await thirdVote('entry', '❤️')
  await react(phone, 'entry', '🙌')
  await both('entry', { '❤️': 2, '🙌': 1 }, '🙌', '❤️')
  await both('photo', photoCounts, '😮', '🎉')

  // The actual photo tile must still open independently of the reaction control.
  await photo.tap()
  await admin.locator('.gallery-grid .photo-tile').first().click()
  const viewer = phone.getByRole('dialog')
  const desktopViewer = admin.getByRole('dialog')
  await viewer.locator('img').first().evaluate(img => img.decode())
  await checkCounts(viewer, 'photo', photoCounts, '😮')
  await checkCounts(desktopViewer, 'photo', photoCounts, '🎉')
  await viewer.locator('[data-react="photo"]').tap()
  await button(phone.locator('.emoji-picker'), '🥳').tap()
  const changed = { '😮': 1, '🎉': 1, '🥳': 1 }
  await checkCounts(viewer, 'photo', changed, '🥳')
  await checkCounts(desktopViewer, 'photo', changed, '🎉')
  await button(viewer, 'Schließen').tap()
  await button(desktopViewer, 'Schließen').click()
  await viewer.waitFor({ state: 'hidden' })
  await desktopViewer.waitFor({ state: 'hidden' })
  await both('photo', changed, '🥳', '🎉')

  for (const name of ['Turniere', 'Spieler', 'Ranglisten']) {
    assert.ok(await phone.getByRole('link', { name, exact: true }).isVisible())
  }
  await phone.getByRole('link', { name: 'Turniere', exact: true }).tap()
  await row.waitFor()
  await openDetails(true)
  await checkTournament({ '❤️': 1 }, '')
  await reactToCup('📣')
  await checkTournament({ '❤️': 1, '📣': 1 }, '📣')
  await closeDetails()
  await row.locator('.tournament-item').tap()
  await button(phone, 'Spielplan').waitFor()
  await openDetails()
  await checkTournament({ '❤️': 1, '📣': 1 }, '📣')
  // The dialog shows every reaction type, including votes added on other devices.
  await thirdVote('tournament','⚽')
  const extra = (await browser.newContext({ baseURL:url })).request
  await extra.get('/api/session')
  assert.ok((await extra.post('/api/reactions/'+cup, {data:{kind:'tournament',id:cup,emoji:'🎉'}})).ok())
  const complete = { '❤️':1, '📣':1, '⚽':1, '🎉':1 }
  await both('tournament', complete, '📣', '❤️', cup)
  const chip = details.locator(target('tournament', cup))
  assert.equal(await chip.locator('.reaction-more').count(), 0)
  assert.equal(await chip.locator('.is-mine .emoji').textContent(),'📣')
  await chip.tap()
  const all = details.locator('.emoji-picker')
  for (const emoji of ['❤️','📣','⚽','🎉']) {
    assert.equal(await button(all,emoji).locator('b').textContent(),'1')
  }
  assert.equal(await button(all,'📣').getAttribute('aria-pressed'),'true')
  await phone.keyboard.press('Escape')
  await all.waitFor({ state: 'hidden' })
  await checkTournament(complete, '📣')
  await closeDetails()
  assert.deepEqual(errors, [])
})
