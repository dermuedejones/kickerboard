import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

export async function createQrReader(browser) {
  const reader = await browser.newPage()
  await reader.addScriptTag({ path: fileURLToPath(import.meta.resolve('jsqr')) })
  return reader
}

// Decode the entire saved card, including the badge and caption, in a
// blank tab with an independent reader. The Kickerboard encoder is never loaded.
export async function scanDownload(admin, reader) {
  const pending = admin.waitForEvent('download')
  await admin.getByRole('button', { name: 'QR-Code speichern', exact: true }).click()
  const download = await pending
  assert.match(download.suggestedFilename(), /\.png$/i)
  const png = await readFile(await download.path())
  assert.equal(png.subarray(0,8).toString('hex'), '89504e470d0a1a0a')
  const preview = await admin.locator('img.login-qr').getAttribute('src')
  assert.ok(preview === 'data:image/png;base64,' + png.toString('base64'), 'Preview and download must show the same card')
  const decoded = await reader.evaluate(async base64 => {
    const img = new Image()
    img.src = 'data:image/png;base64,' + base64
    await img.decode()
    const canvas = document.createElement('canvas')
    canvas.width = img.naturalWidth
    canvas.height = img.naturalHeight
    const ctx = canvas.getContext('2d')
    ctx.drawImage(img, 0, 0)
    const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height)
    return window.jsQR(data, width, height)?.data
  }, png.toString('base64'))
  assert.ok(decoded, 'The downloaded PNG must scan as a QR code')
  return decoded
}
