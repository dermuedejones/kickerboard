import { PDFDocument, rgb, type PDFImage } from 'pdf-lib'
import fontkit from '@pdf-lib/fontkit'
import { fontUrls, height, typeface, width, type Mark, type Sheet } from './printPage'

function color(s:string) {
  return rgb(...[1,3,5].map(i=>parseInt(s.slice(i,i+2),16)/255) as [number,number,number])
}

// The embedded Latin fonts cover German text. Preserve unsupported scripts
// and emoji as transparent, high-resolution runs using the device's fonts.
function fallbackText(m: Extract<Mark,{kind:'text'}>) {
  const c=document.createElement('canvas')
  c.width=Math.ceil((m.width+4)*4)
  c.height=Math.ceil(m.size*2*4)
  const ctx=c.getContext('2d')!
  ctx.scale(4,4)
  ctx.font=typeface(m.bold,m.size)
  ctx.fontKerning='none'
  ctx.fillStyle=m.color
  ctx.fillText(m.value,2,m.size*1.35,m.width)
  return c.toDataURL()
}

export async function makePdf(pages:Sheet[],title:string,brand:string) {
  const doc=await PDFDocument.create()
  doc.setTitle(title)
  doc.setCreator(brand)
  doc.registerFontkit(fontkit)
  const fonts=await Promise.all(fontUrls.map(async url=>{
    const response=await fetch(url)
    if (!response.ok) throw new Error('Druckschrift nicht verfügbar')
    const font=await doc.embedFont(await response.arrayBuffer(),{subset:true,features:{liga:false,kern:false}})
    return {font,chars:new Set(font.getCharacterSet())}
  }))
  const pictures=new Map<string,PDFImage>()
  const image=async (src:string)=>{
    const seen=pictures.get(src)
    if (seen) return seen
    const png=await doc.embedPng(src)
    pictures.set(src,png)
    return png
  }
  for (const sheet of pages) {
    const page=doc.addPage([width,height])
    for (const m of sheet.marks) {
      switch (m.kind) {
        case 'line':
          page.drawLine({start:{x:m.x,y:height-m.y},end:{x:m.x2,y:height-m.y2},thickness:m.weight,color:color(m.color)})
          break
        case 'rect':
          page.drawRectangle({x:m.x,y:height-m.y-m.h,width:m.w,height:m.h,color:color(m.color)})
          break
        case 'circle':
          page.drawCircle({x:m.x,y:height-m.y,size:m.r,color:color(m.color)})
          break
        case 'path':
          page.drawSvgPath(m.d,{x:0,y:height,color:color(m.color)})
          break
        case 'image':
          page.drawImage(await image(m.src),{x:m.x,y:height-m.y-m.w,width:m.w,height:m.w})
          break
        case 'text': {
          const {font,chars}=fonts[Number(m.bold)]
          if (Array.from(m.value).every(ch=>chars.has(ch.codePointAt(0)!))) {
            page.drawText(m.value,{x:m.x,y:height-m.y,size:m.size,font,color:color(m.color)})
          } else {
            page.drawImage(await image(fallbackText(m)),{x:m.x-2,y:height-m.y-.65*m.size,width:m.width+4,height:m.size*2})
          }
          break
        }
      }
    }
  }
  const bytes=await doc.save()
  return new Blob([new Uint8Array(bytes)],{type:'application/pdf'})
}
