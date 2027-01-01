import qrcode from 'qrcode-generator'
import type { Branding } from './types'

export type LoginKind = 'player' | 'owner' | 'invite' | 'game'

// Keep the entire login URL, including its secret fragment, on this device.
// Render once at print resolution. The preview and the PNG use the same pixels.
export async function loginQr(url:string, name:string, expiresAt:number|null, branding?:Branding, kind:LoginKind='player') {
  const logo = new Image()
  logo.src = branding?.icon || '/mark.svg'
  await Promise.all([logo.decode(),document.fonts.load('800 48px Manrope'),document.fonts.load('650 48px Inter')])

  const qr = qrcode(0,'H')
  qr.addData(url,'Byte')
  qr.make()
  const count = qr.getModuleCount()
  const unit = 18
  const margin = 4
  const size = (count + margin*2) * unit
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')!
  const green = '#065d40'
  const ink = '#10281f'
  const center = size/2
  // Bound the badge to the inner ~7% of the symbol. Longer names get
  // their own line(s) on the pass instead of covering more QR modules.
  const badgeWidth = (2*Math.floor(count*.15)+1)*unit
  const badgeHeight = (2*Math.floor(count*.12)+1)*unit
  ctx.font = '800 '+unit*2.35+'px Manrope, sans-serif'
  const textWidth = badgeWidth-1.6*unit
  const label = ctx.measureText(name).width <= textWidth ? [name] : name.split(/\s+/)
  const fits = label.length <= 2 && label.every(part=>ctx.measureText(part).width <= textWidth)
  const lines:string[] = []
  if (!fits) {
    ctx.font = '800 '+unit*3.2+'px Manrope, sans-serif'
    let line = ''
    for (const char of name) {
      if (ctx.measureText(line+char).width > size-unit*6) {
        const space = line.lastIndexOf(' ')
        const split = space > line.length/2 ? space : line.length
        lines.push(line.slice(0,split))
        line = line.slice(split).trimStart()
      }
      line+=char
    }
    if (line.trim()) lines.push(line.trim())
  }
  const barY = size + lines.length * unit*4
  canvas.width = size
  canvas.height = barY + unit*8
  ctx.fillStyle = '#fff'
  ctx.fillRect(0,0,size,canvas.height)

  for (let y=0;y<count;y++) for (let x=0;x<count;x++) {
    if (!qr.isDark(y,x)) continue
    const finder = (x<7 && (y<7 || y>=count-7)) || (x>=count-7 && y<7)
    ctx.fillStyle = finder ? green : ink
    ctx.fillRect((x+margin)*unit,(y+margin)*unit,unit,unit)
  }
  const width = fits ? badgeWidth : badgeHeight
  const top = center - badgeHeight/2
  ctx.fillStyle = '#fff'
  ctx.beginPath()
  ctx.roundRect(center-width/2,top,width,badgeHeight,unit*1.65)
  ctx.fill()
  const icon = badgeHeight - unit*(fits ? (label.length === 2 ? 7.5 : 5) : 2)
  ctx.drawImage(logo,center-icon/2,top+unit,icon,icon)
  ctx.textAlign = 'center'
  ctx.fillStyle = ink
  if (fits) {
    ctx.font = '800 '+unit*(label.length === 2 ? 2.5 : 2.95)+'px Manrope, sans-serif'
    label.forEach((text,i)=>ctx.fillText(text,center,top+badgeHeight-unit*(1.15+(label.length-i-1)*2.65),textWidth))
  } else {
    ctx.font = '800 '+unit*3.2+'px Manrope, sans-serif'
    lines.forEach((text,i)=>ctx.fillText(text,center,size+unit*(1.9+i*4),size-unit*6))
  }

  const game = kind === 'player' || kind === 'game'
  ctx.fillStyle = game ? green : '#804308'
  ctx.fillRect(0,barY,size,canvas.height-barY)
  ctx.fillStyle = 'white'
  ctx.textAlign = 'left'
  ctx.font = '800 '+unit*3+'px Manrope, sans-serif'
  ctx.fillText(kind === 'invite' ? 'Admin-Einladung' : branding?.title || 'Kickerboard',unit*3,barY+unit*5,size*.39)
  ctx.fillStyle = game ? '#d1fc96' : '#ffe3b6'
  ctx.textAlign = 'right'
  ctx.font = '650 '+unit*2.35+'px Inter, sans-serif'
  const validity = kind === 'game' ? new URL(url).host : kind === 'owner' ? 'Geheim · Vollzugriff' : expiresAt === null ? 'Unbegrenzt' : 'Bis '+new Date(expiresAt).toLocaleString('de-DE',
    {day:'2-digit',month:'2-digit',year:'2-digit',hour:'2-digit',minute:'2-digit'})
  ctx.fillText(validity,size-unit*3,barY+unit*4.85,size*.48)
  return canvas.toDataURL('image/png')
}
